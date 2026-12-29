-- Run the statements in order without an outer transaction. Release the
-- metadata lock before updating existing rows. The default affects new rows only.
begin;
set local lock_timeout = '75ms';
lock table public.pitch_v2_drafts, private.pitch_v2_draft_operations in access exclusive mode nowait;
alter table public.pitch_v2_drafts add column if not exists archived_at timestamptz;
alter table public.pitch_v2_drafts add column if not exists audit_draft_id uuid;
alter table public.pitch_v2_drafts alter column audit_draft_id set default gen_random_uuid();
-- Like workspace drafts, the retained owner UUID is historical identity,
-- not a dependency on an active account. Detach only these two owner cascades.
-- Old wrappers and new callers still check the live actor before every write.
do $detach_owner$
declare fk record;
begin
 for fk in
   select c.conrelid::regclass as relation,c.conname
     from pg_catalog.pg_constraint c join pg_catalog.pg_attribute a
       on a.attrelid=c.conrelid and a.attname='owner_id' and c.conkey=array[a.attnum]
   where c.contype='f' and c.confdeltype='c' and c.confrelid='auth.users'::regclass
     and c.conrelid in ('public.pitch_v2_drafts'::regclass,'private.pitch_v2_draft_operations'::regclass)
 loop
   execute format('alter table %s drop constraint %I',fk.relation,fk.conname);
 end loop;
end $detach_owner$;
-- Keep the session-bound history reader in sync with the owner's active list.
-- No simulation can restore drafts or open an archived payload by its old id.
create or replace function private.ih_drafts(h jsonb,q jsonb)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare
  owner uuid:=(h->>'target')::uuid;
  org text;
  rows jsonb;
begin
  -- Same legacy namespace selection as pitch_v2_draft_scope. A revision-bound
  -- source that the employee could no longer open cannot appear in the index.
  select coalesce((select d.organization_id from public.pitch_v2_drafts d where d.owner_id=owner
    order by (d.organization_id='colliers-china') desc,d.updated_at desc limit 1),'colliers-china') into org;
  if q ? 'id' then
    if q->>'organizationId' is distinct from org then raise exception 'PITCH_DENIED' using errcode='42501'; end if;
    select jsonb_build_object('draft_id',d.draft_id,'revision',d.revision,'updated_at',d.updated_at,'payload',d.payload)
    into rows from public.pitch_v2_drafts d where d.owner_id=owner and d.archived_at is null and d.organization_id=org and d.draft_id=q->>'id'
      and coalesce(d.payload->>'draftAccessRevision','personal') in ('personal',h->>'pitchRevision');
    return jsonb_build_object('organizationId',org,'item',rows);
  end if;
  select coalesce(jsonb_agg(to_jsonb(x) order by x.updated_at desc,x.draft_id),'[]') into rows from (
    select d.draft_id,d.revision,d.updated_at,d.title from public.pitch_v2_drafts d
      where d.owner_id=owner and d.archived_at is null and d.organization_id=org
        and coalesce(d.payload->>'draftAccessRevision','personal') in ('personal',h->>'pitchRevision')
      order by d.updated_at desc,d.draft_id limit 100
  ) x;
  return jsonb_build_object('organizationId',org,'items',rows);
end $$;

revoke all on function private.ih_drafts(jsonb,jsonb) from public,anon,authenticated,service_role;

-- Guard old delete paths before unlocking the table for the first batch.
drop trigger if exists no_physical_removal on public.pitch_v2_drafts;
create trigger no_physical_removal before delete on public.pitch_v2_drafts
  for each row execute function private.workspace_no_delete();
drop trigger if exists no_physical_truncate on public.pitch_v2_drafts;
create trigger no_physical_truncate before truncate on public.pitch_v2_drafts
  for each statement execute function private.workspace_no_delete();

-- Upgrade the existing wrappers' writer in this same transaction. An old
-- remove request arriving before the backfill must archive with a snapshot.
create table if not exists private.pitch_v2_draft_snapshots (
  draft_pk uuid not null, owner_id uuid not null, organization_id text not null,
  draft_id text not null, revision integer not null, payload jsonb not null,
  prior_archived_at timestamptz, action text not null check (action in ('archive','restore')),
  actor_id uuid not null, operation_id uuid not null, created_at timestamptz not null default clock_timestamp(),
  primary key (draft_pk,revision), unique(owner_id,organization_id,operation_id)
);
create or replace trigger reject_impersonation_writes_v1
  before insert or update or delete or truncate on private.pitch_v2_draft_snapshots
  for each statement execute function private.reject_impersonation_writes_v1();
alter table private.pitch_v2_draft_snapshots enable row level security;
revoke all on private.pitch_v2_draft_snapshots from public,anon,authenticated,service_role;
drop trigger if exists no_physical_removal on private.pitch_v2_draft_snapshots;
create trigger no_physical_removal before delete on private.pitch_v2_draft_snapshots
  for each row execute function private.workspace_no_delete();
drop trigger if exists no_physical_truncate on private.pitch_v2_draft_snapshots;
create trigger no_physical_truncate before truncate on private.pitch_v2_draft_snapshots
  for each statement execute function private.workspace_no_delete();

create or replace function private.pitch_draft_snapshot(d public.pitch_v2_drafts,actor uuid,operation uuid,reason text)
returns void language plpgsql security definer set search_path='' as $$
declare saved boolean;
begin
  insert into private.pitch_v2_draft_snapshots
    (draft_pk,owner_id,organization_id,draft_id,revision,payload,prior_archived_at,action,actor_id,operation_id)
  values(d.audit_draft_id,d.owner_id,d.organization_id,d.draft_id,d.revision,d.payload,d.archived_at,reason,actor,operation)
  returning draft_pk=d.audit_draft_id and owner_id=d.owner_id and organization_id=d.organization_id
    and draft_id=d.draft_id and revision=d.revision and payload=d.payload and action=reason
    and actor_id=actor and operation_id=operation and prior_archived_at is not distinct from d.archived_at into saved;
  if saved is not true then raise exception 'DRAFT_WRITE_UNCONFIRMED' using errcode='P0D01'; end if;
end
$$;
revoke all on function private.pitch_draft_snapshot(public.pitch_v2_drafts,uuid,uuid,text) from public,anon,authenticated,service_role;

create or replace function private.pitch_v2_draft_write(
  p_actor uuid,p_session uuid,p_org text,p_id text,p_operation uuid,p_expected integer,p_payload jsonb,p_owner uuid
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  op text := case when p_payload is null then 'delete' else 'save' end;
  fingerprint bytea;
  receipt private.pitch_v2_draft_operations;
  prior_revision integer;
  prior public.pitch_v2_drafts;
  saved boolean;
  next_revision integer;
begin
  perform private.assert_live_writer_v1(p_actor,p_session);
  if p_org is null or p_owner is null or (p_owner is distinct from p_actor and
    (op<>'delete' or not private.unified_allowed(private.unified_context(p_actor,p_session),'manage'))) then
    raise exception 'PITCH_DENIED' using errcode='42501';
  end if;
  if p_id is null or p_id !~ '^[A-Za-z0-9_-]{1,128}$' or p_operation is null or p_expected is null or p_expected < 0 then
    raise exception 'PITCH_DRAFT_INVALID' using errcode='22023';
  end if;
  if op='save' and (jsonb_typeof(p_payload)<>'object' or jsonb_typeof(p_payload->'id') is distinct from 'string'
    or p_payload->>'id' is distinct from p_id
    or jsonb_typeof(p_payload->'title') is distinct from 'string'
    or length(btrim(p_payload->>'title')) not between 1 and 240 or octet_length(p_payload::text)>4194304) then
    raise exception 'PITCH_DRAFT_INVALID' using errcode='22023';
  end if;

  -- One account transaction orders drafts, idempotency receipts and the cloud
  -- quota. Revalidate both organization and write access after waiting for the
  -- lock, including before returning an idempotency receipt.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    jsonb_build_array('pitch-v2-draft',p_org,p_owner)::text,0));
  if not exists(select from auth.users where id=p_actor)
    or (private.pitch_query_authority(p_actor,p_actor,p_session)->>'allowed') is distinct from 'true'
    or (p_owner=p_actor and p_org is distinct from public.pitch_v2_draft_scope(p_actor,p_session)
      and not exists(select from private.pitch_v2_draft_operations where owner_id=p_owner and organization_id=p_org and operation_id=p_operation))
    or (p_owner<>p_actor and not private.unified_allowed(private.unified_context(p_actor,p_session),'manage')) then
    raise exception 'PITCH_DENIED' using errcode='42501';
  end if;

  fingerprint := pg_catalog.sha256(pg_catalog.convert_to(jsonb_build_array(op,p_id,p_expected,p_payload)::text,'UTF8'));
  select * into receipt from private.pitch_v2_draft_operations
    where owner_id=p_owner and organization_id=p_org and operation_id=p_operation;
  if found then
    if receipt.request_fingerprint is distinct from fingerprint then
      raise exception 'PITCH_DRAFT_REPLAY_MISMATCH' using errcode='23505';
    end if;
    return jsonb_build_object('id',receipt.draft_id,'revision',receipt.response_revision);
  end if;

  select * into prior from public.pitch_v2_drafts
    where owner_id=p_owner and organization_id=p_org and draft_id=p_id for update;
  prior_revision := prior.revision;
  if prior.archived_at is not null or coalesce(prior_revision,0)<>p_expected or (op='delete' and prior_revision is null)
    or (prior_revision is null and exists (
      select 1 from private.pitch_v2_draft_operations where owner_id=p_owner and organization_id=p_org
        and draft_id=p_id and action='delete'
    )) then
    raise exception 'PITCH_DRAFT_CONFLICT' using errcode='23505';
  end if;

  next_revision := coalesce(prior_revision,0)+1;
  if op='delete' then
    -- Preserve the historical 'delete' fingerprint for already queued operations.
    -- Backfill this row under its existing write lock if it has not been reached yet.
    prior.audit_draft_id:=coalesce(prior.audit_draft_id,gen_random_uuid());
    perform private.pitch_draft_snapshot(prior,p_actor,p_operation,'archive');
    update public.pitch_v2_drafts set audit_draft_id=prior.audit_draft_id,archived_at=clock_timestamp(), revision=next_revision, updated_at=clock_timestamp()
      where owner_id=p_owner and organization_id=p_org and draft_id=p_id
      returning owner_id=p_owner and organization_id=p_org and draft_id=p_id and audit_draft_id=prior.audit_draft_id
        and revision=next_revision and payload=prior.payload and archived_at is not null into saved;
  elsif prior_revision is null then
    if (select count(*) from public.pitch_v2_drafts where owner_id=p_owner and organization_id=p_org and archived_at is null)>=100 then
      raise exception 'PITCH_DRAFT_LIMIT' using errcode='P0001';
    end if;
    insert into public.pitch_v2_drafts (draft_id,owner_id,organization_id,title,revision,payload)
      values (p_id,p_owner,p_org,p_payload->>'title',next_revision,p_payload)
      returning owner_id=p_owner and organization_id=p_org and draft_id=p_id
        and revision=next_revision and payload=p_payload and archived_at is null into saved;
  else
    update public.pitch_v2_drafts
      set title=p_payload->>'title',revision=next_revision,payload=p_payload,updated_at=clock_timestamp()
      where owner_id=p_owner and organization_id=p_org and draft_id=p_id
      returning owner_id=p_owner and organization_id=p_org and draft_id=p_id
        and revision=next_revision and payload=p_payload and archived_at is null into saved;
  end if;
  -- A trigger may suppress or retain the prior row. Do not mint a replay
  -- receipt unless the requested draft revision was actually persisted.
  if saved is not true then raise exception 'DRAFT_WRITE_UNCONFIRMED' using errcode='P0D01'; end if;

  insert into private.pitch_v2_draft_operations
    (owner_id,organization_id,operation_id,draft_id,action,request_fingerprint,response_revision)
    values (p_owner,p_org,p_operation,p_id,op,fingerprint,next_revision)
    returning owner_id=p_owner and organization_id=p_org and operation_id=p_operation and draft_id=p_id
      and action=op and request_fingerprint=fingerprint and response_revision=next_revision into saved;
  if saved is not true then raise exception 'DRAFT_WRITE_UNCONFIRMED' using errcode='P0D01'; end if;
  if op='delete' then
    perform private.workspace_audit('DRAFT_ARCHIVE',p_actor,prior.audit_draft_id,'pitch',p_operation,next_revision,'success',p_owner);
  end if;
  insert into private.pitch_events (actor_id,session_id,action,target_id,before_value,after_value)
    values (p_actor,p_session,case when op='delete' then 'v2_draft_archive' else 'v2_draft_save' end,p_id,
      case when prior_revision is not null then jsonb_build_object('organizationId',p_org,'ownerId',p_owner,'revision',prior_revision) end,
      case when op='save' then jsonb_build_object('organizationId',p_org,'revision',next_revision) end);
  return jsonb_build_object('id',p_id,'revision',next_revision);
end
$$;

revoke all on function private.pitch_v2_draft_write(uuid,uuid,text,text,uuid,integer,jsonb,uuid)
  from public,anon,authenticated,service_role;

commit;

-- statement-breakpoint
-- Top-level DO. Commit every 500 rows. Page by the existing primary key to
-- avoid rescanning the beginning of a large table. A restart skips filled IDs.
do $backfill$
declare
 last_owner uuid:='00000000-0000-0000-0000-000000000000';
 last_org text:=''; last_draft text:='';
begin
 loop
   set local lock_timeout = '75ms';
   with batch as (
     select owner_id,organization_id,draft_id from public.pitch_v2_drafts
     where audit_draft_id is null and (owner_id,organization_id,draft_id)>(last_owner,last_org,last_draft)
     order by owner_id,organization_id,draft_id limit 500 for update
   ), filled as (
     update public.pitch_v2_drafts d set audit_draft_id=gen_random_uuid()
     from batch b where (d.owner_id,d.organization_id,d.draft_id)=(b.owner_id,b.organization_id,b.draft_id)
       and d.audit_draft_id is null
     returning d.owner_id,d.organization_id,d.draft_id
   )
   select owner_id,organization_id,draft_id into last_owner,last_org,last_draft from filled
   order by owner_id desc,organization_id desc,draft_id desc limit 1;
   exit when not found;
   commit;
 end loop;
end $backfill$;

-- statement-breakpoint
-- Release the short constraint-installation lock before scanning for validation.
begin;
set local lock_timeout = '75ms';
lock table public.pitch_v2_drafts in access exclusive mode nowait;
do $$ begin
 if not exists(select 1 from pg_constraint where conrelid='public.pitch_v2_drafts'::regclass
                and conname='pitch_v2_drafts_audit_id_present') then
   alter table public.pitch_v2_drafts add constraint pitch_v2_drafts_audit_id_present
     check (audit_draft_id is not null) not valid;
 end if;
end $$;
commit;

-- statement-breakpoint
begin;
set local lock_timeout = '75ms';
alter table public.pitch_v2_drafts validate constraint pitch_v2_drafts_audit_id_present;
commit;

-- statement-breakpoint
-- Historical receipts may also be large. Validate after releasing the DDL lock.
begin;
set local lock_timeout = '75ms';
lock table private.pitch_v2_draft_operations in access exclusive mode nowait;
alter table private.pitch_v2_draft_operations drop constraint if exists pitch_v2_draft_operations_action_check;
alter table private.pitch_v2_draft_operations add constraint pitch_v2_draft_operations_action_check
  check (action in ('save','delete','restore')) not valid;
commit;

-- statement-breakpoint
begin;
set local lock_timeout = '75ms';
alter table private.pitch_v2_draft_operations validate constraint pitch_v2_draft_operations_action_check;
commit;

-- statement-breakpoint
-- Extend only the private draft bucket. Keep its size, ownership and completion checks.
begin;
set local lock_timeout = '75ms';

-- Signed-in readers may already submit feedback, join internal discussions and
-- use client calculators. Their draft access does not grant Pitch authoring.
create or replace function private.workspace_allowed(p_module text,p_org text)
returns boolean language plpgsql stable security definer set search_path='' as $$
declare capability text;
begin
 if auth.uid() is null or p_org is null or public.impersonation_readonly_v1() is not false or
   coalesce(nullif(current_setting('request.headers',true),'')::jsonb,'{}') ? 'x-colliers-impersonate-user' then return false; end if;
 capability:=case
   when p_module in ('update','quarterly','backfill','lease-submission','lease','buildings','future-supply','research','map','stacking-plan','pitch-management') then 'business_write'
   when p_module in ('admin','notice','settings','assignments') then 'manage'
   when p_module in ('feedback','pitch-trial') then 'business_read'
   when p_module='lease-expiry' then 'lease_expiry'
   when p_module in ('pitch','ppt-studio') then 'ppt_studio'
   when p_module in ('ai','colliers-ai') then 'ai_chat' end;
 if capability is null or private.has_unified_permission(capability) is not true then return false; end if;
 return coalesce(p_org=case when capability='ppt_studio' then private.unified_draft_org() else 'colliers-china' end,false);
end $$;

create or replace function private.workspace_clean(p_value jsonb, p_depth int default 0, p_audit boolean default false)
returns jsonb language plpgsql immutable set search_path='' as $$
declare out_value jsonb; sensitive constant text := '((sk-|sb_secret_|ghp_|github_pat_)[a-z0-9_-]{12,}|[a-z][a-z0-9+.~-]*://[^/[:space:]:]+:[^@[:space:]]+@|-----BEGIN [A-Z ]*PRIVATE KEY-----|bearer[[:space:]]+[a-z0-9_.+/-]+|eyJ[a-z0-9_-]+\.[a-z0-9_-]+\.[a-z0-9_-]+|(password|passcode|token|api[_ -]?key|secret|authorization|cookie|verification[_ -]?code|otp|密码|验证码|密钥|令牌)[[:space:]]*["'']?[[:space:]]*[:=：])';
begin
 if p_depth>24 and p_audit then return 'null'::jsonb; end if;
 if p_depth>24 then raise exception 'DRAFT_TOO_DEEP' using errcode='22023'; end if;
 if jsonb_typeof(p_value)='array' then
   select coalesce(jsonb_agg(private.workspace_clean(value,p_depth+1,p_audit) order by ordinality),'[]') into out_value
   from jsonb_array_elements(p_value) with ordinality;
   return out_value;
 elsif jsonb_typeof(p_value)='object' then
   -- Aggregate once. Appending one key at a time repeatedly copied every prior key in large forms.
   select coalesce(jsonb_object_agg(field.key,private.workspace_clean(field.value,p_depth+1,p_audit)),'{}')
     into out_value from jsonb_each(p_value) field
     cross join lateral (select regexp_replace(lower(normalize(field.key,NFKC)),'[^a-z0-9一-龥]','','g') as k) normalized
   where field.key not in ('__proto__','prototype','constructor')
     and normalize(field.key,NFKC) !~* sensitive
     and not (p_audit and normalized.k ~ '^(drafts?|draft(data|content|payload|body|text|values?|snapshot|patch)|workspacedraft|raw(payload|body)|formdata|localvalue|cloudvalue|conflictcopy|snapshotpayload)$')
     and normalized.k !~ '(password|passwd|passcode|passphrase|verificationcode|verifycode|smscode|securitycode|authcode|captcha|onetimecode|phonecode|emailcode|twofactorcode|mfacode|2facode|otp(?:code|input|value)?$|apikey|privatekey|accesskey|secret|credential|cookie|authorization|authtoken|token(?:value|text|input)?$|sharepin|sharepwd|^pwd$|sessionkey|signingkey|authkey|accesscode|recoverycode|final(?:publish|delete|approve|submit)|(?:publish|delete|approve|approval|submit|execute)(?:confirm|checked|consent|acknowledg)|confirm(?:publish|delete|approv|submit|execute)|(?:发布|删除|批准|执行|提交)(?:确认|勾选)|确认(?:发布|删除|批准|执行|提交)|finalconsent|finalapproval|finalauth|finalconfirm|authorizechecked|authorised|isauthorized|authorized$|approvedforshare|confirmauthoriz|consentchecked|shareconsent|密码|口令|验证码|密钥|令牌|最终授权|授权勾选|授权确认|确认授权)';
   return out_value;
 elsif jsonb_typeof(p_value)='string' and normalize(p_value#>>'{}',NFKC) ~* sensitive
    then return '"[REDACTED]"'::jsonb;
 end if;
 return p_value;
end $$;


do $$ begin
 if to_regclass('storage.buckets') is not null then
   lock table storage.buckets in row exclusive mode nowait;
   update storage.buckets set allowed_mime_types=array(
     select distinct mime from unnest(allowed_mime_types || array['image/gif','image/heic','image/heif','image/bmp','text/markdown',
       'application/msword','application/vnd.ms-excel','application/vnd.ms-powerpoint']) as mime order by mime
   ) where id='workspace-drafts';
 end if;
end $$;

create or replace function private.workspace_file(p_action text,d private.workspace_drafts,p_input jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare f private.workspace_draft_files; verified boolean;
begin
 if d.status<>'active' then raise exception 'DRAFT_ARCHIVED' using errcode='40001'; end if;
 if p_action='file_prepare' then
    f.id:=gen_random_uuid(); f.file_name:=btrim(p_input->>'name');
    f.media_type:=p_input->>'media_type'; f.byte_count:=(p_input->>'size')::bigint;
    if f.file_name is null or length(f.file_name) not between 1 and 180 or f.file_name ~ '[[:cntrl:]/\\]'
       or f.file_name='[REDACTED]' or f.media_type is null or f.media_type not in
       ('image/jpeg','image/png','image/webp','image/gif','image/heic','image/heif','image/bmp','text/markdown','application/msword',
        'application/vnd.ms-excel','application/vnd.ms-powerpoint','application/pdf','text/plain','text/csv',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        'application/vnd.openxmlformats-officedocument.presentationml.presentation')
       or f.byte_count is null or f.byte_count not between 1 and 26214400
       then raise exception 'DRAFT_INVALID_FILE' using errcode='22023'; end if;
    f.object_path:=d.owner_id::text||'/'||d.id::text||'/'||f.id::text;
    insert into private.workspace_draft_files(id,draft_pk,owner_id,object_path,file_name,media_type,byte_count)
       values(f.id,d.id,d.owner_id,f.object_path,f.file_name,f.media_type,f.byte_count)
       returning id=f.id and draft_pk=d.id and owner_id=d.owner_id and object_path=f.object_path
         and file_name=f.file_name and media_type=f.media_type and byte_count=f.byte_count and completed_at is null into verified;
 else
    select * into f from private.workspace_draft_files
      where id=(p_input->>'file_id')::uuid and draft_pk=d.id and owner_id=d.owner_id for update;
    if not found then raise insufficient_privilege; end if;
    if to_regclass('storage.objects') is not null then
       select exists(select from storage.objects o where o.bucket_id='workspace-drafts' and o.name=f.object_path
         and o.owner_id=d.owner_id::text and o.metadata->>'size'=f.byte_count::text and o.metadata->>'mimetype'=f.media_type)
       into verified;
    end if;
    if verified is not true then raise exception 'DRAFT_UPLOAD_INCOMPLETE' using errcode='40001'; end if;
    update private.workspace_draft_files set completed_at=coalesce(completed_at,clock_timestamp()) where id=f.id
       returning id=f.id and draft_pk=d.id and owner_id=d.owner_id and completed_at is not null into verified;
 end if;
 if verified is not true then raise exception 'DRAFT_WRITE_UNCONFIRMED' using errcode='P0D01'; end if;
 return jsonb_build_object('file_id',f.id,'object_path',f.object_path,'bucket','workspace-drafts');
end $$;

create or replace function public.pitch_v2_visible_drafts()
returns setof public.pitch_v2_drafts language sql volatile security invoker set search_path='' as $$
  select * from public.pitch_v2_drafts where owner_id=(select auth.uid()) and archived_at is null
$$;
create or replace function public.pitch_v2_archived_drafts()
returns table(owner_id uuid,organization_id text,draft_id text,title text,revision integer,updated_at timestamptz)
language sql volatile security invoker set search_path='' as $$
  select d.owner_id,d.organization_id,d.draft_id,d.title,d.revision,d.updated_at
    from public.pitch_v2_drafts d where d.owner_id=(select auth.uid()) and d.archived_at is not null
$$;
revoke all on function public.pitch_v2_visible_drafts(), public.pitch_v2_archived_drafts() from public,anon,authenticated,service_role;
grant execute on function public.pitch_v2_visible_drafts(), public.pitch_v2_archived_drafts() to authenticated;

-- All removal wrappers from older clients still delegate to the same checked
-- function above. The new app calls this RPC so an unupgraded database fails closed.
create or replace function public.pitch_v2_draft_archive(
  p_actor uuid,p_session uuid,p_org text,p_id text,p_operation uuid,p_expected integer,p_owner uuid
) returns jsonb language sql security definer set search_path='' as $$
  select private.pitch_v2_draft_write(p_actor,p_session,p_org,p_id,p_operation,p_expected,null,p_owner)
$$;
revoke all on function public.pitch_v2_draft_archive(uuid,uuid,text,text,uuid,integer,uuid) from public,anon,authenticated;
grant execute on function public.pitch_v2_draft_archive(uuid,uuid,text,text,uuid,integer,uuid) to service_role;

-- Restoration always runs with the original owner's authenticated session.
-- Recheck source visibility under the lock, including during idempotent replay.
create or replace function public.pitch_v2_draft_restore(p_org text,p_id text,p_operation uuid,p_expected integer)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  actor uuid := auth.uid(); sess uuid := private.pitch_session();
  d public.pitch_v2_drafts; receipt private.pitch_v2_draft_operations; fingerprint bytea; next_revision integer;
  saved boolean;
begin
  if actor is null or sess is null or not exists(select from auth.users where id=actor)
     or private.workspace_allowed('pitch',p_org) is not true then
    raise insufficient_privilege;
  end if;
  perform private.assert_live_writer_v1(actor,sess);
  if p_id is null or p_id !~ '^[A-Za-z0-9_-]{1,128}$' or p_operation is null or p_expected is null or p_expected < 1 then
    raise exception 'PITCH_DRAFT_INVALID' using errcode='22023';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    jsonb_build_array('pitch-v2-draft',p_org,actor)::text,0));
  select * into d from public.pitch_v2_drafts
    where owner_id=actor and organization_id=p_org and draft_id=p_id for update;
  if not found or private.workspace_allowed('pitch',p_org) is not true
     or (private.pitch_query_authority(actor,actor,sess)->>'allowed') is distinct from 'true'
     or private.has_unified_permission('draft_write') is not true
     or private.pitch_draft_source_visible(d.payload) is not true then
    raise insufficient_privilege;
  end if;
  fingerprint:=pg_catalog.sha256(pg_catalog.convert_to(jsonb_build_array('restore',p_id,p_expected)::text,'UTF8'));
  select * into receipt from private.pitch_v2_draft_operations
    where owner_id=actor and organization_id=p_org and operation_id=p_operation;
  if found then
    if receipt.request_fingerprint is distinct from fingerprint then
      raise exception 'PITCH_DRAFT_REPLAY_MISMATCH' using errcode='23505';
    end if;
    return jsonb_build_object('id',receipt.draft_id,'revision',receipt.response_revision);
  end if;
  if d.archived_at is null or d.revision<>p_expected then
    raise exception 'PITCH_DRAFT_CONFLICT' using errcode='23505';
  end if;
  if (select count(*) from public.pitch_v2_drafts where owner_id=actor and organization_id=p_org and archived_at is null)>=100 then
    raise exception 'PITCH_DRAFT_LIMIT' using errcode='P0001';
  end if;
  perform private.pitch_draft_snapshot(d,actor,p_operation,'restore');
  next_revision:=d.revision+1;
  update public.pitch_v2_drafts set archived_at=null, revision=next_revision, updated_at=clock_timestamp()
    where owner_id=actor and organization_id=p_org and draft_id=p_id
    returning owner_id=actor and organization_id=p_org and draft_id=p_id and audit_draft_id=d.audit_draft_id
      and revision=next_revision and payload=d.payload and archived_at is null into saved;
  if saved is not true then raise exception 'DRAFT_WRITE_UNCONFIRMED' using errcode='P0D01'; end if;
  insert into private.pitch_v2_draft_operations
    (owner_id,organization_id,operation_id,draft_id,action,request_fingerprint,response_revision)
    values (actor,p_org,p_operation,p_id,'restore',fingerprint,next_revision)
    returning owner_id=actor and organization_id=p_org and operation_id=p_operation and draft_id=p_id
      and action='restore' and request_fingerprint=fingerprint and response_revision=next_revision into saved;
  if saved is not true then raise exception 'DRAFT_WRITE_UNCONFIRMED' using errcode='P0D01'; end if;
  perform private.workspace_audit('DRAFT_RESTORE',actor,d.audit_draft_id,'pitch',p_operation,next_revision,'success',actor);
  return jsonb_build_object('id',p_id,'revision',next_revision);
end $$;
revoke all on function public.pitch_v2_draft_restore(text,text,uuid,integer) from public,anon,authenticated,service_role;
grant execute on function public.pitch_v2_draft_restore(text,text,uuid,integer) to authenticated;

-- Keep the historical admin reply / reopen transactions intact. Serializing
-- on the user's exact private version makes their status change replay-safe.
create table if not exists private.feedback_draft_receipts (
  draft_pk uuid not null, owner_id uuid not null, version bigint not null,
  request_hash bytea not null, committed_at timestamptz not null default clock_timestamp(),
  primary key(draft_pk, version),
  foreign key(draft_pk,owner_id) references private.workspace_drafts(id,owner_id)
);
create or replace trigger reject_impersonation_writes_v1
  before insert or update or delete or truncate on private.feedback_draft_receipts
  for each statement execute function private.reject_impersonation_writes_v1();
alter table private.feedback_draft_receipts enable row level security;
revoke all on private.feedback_draft_receipts from public,anon,authenticated,service_role;

create or replace function public.feedback_submit_draft_once(
  p_draft uuid, p_version bigint, p_issue uuid, p_content text, p_images text[], p_next_status text, p_reopen boolean
) returns boolean language plpgsql security definer set search_path='' as $$
declare d private.workspace_drafts; fingerprint bytea; existing bytea;
  -- Match String.trim() on multiline and full-width Chinese input.
  whitespace constant text:=U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF';
begin
  if auth.uid() is null or p_issue is null or p_reopen is null or p_version is null or p_content is null
    or p_images is null or (p_reopen and (cardinality(p_images)<>0 or p_next_status is not null)) then
    raise exception 'DRAFT_FORBIDDEN' using errcode='42501';
  end if;
  select * into d from private.workspace_drafts where id=p_draft and owner_id=auth.uid() for update;
  if not found or private.workspace_allowed(d.module,d.organization_id) is not true
    or d.module<>(case when p_reopen then 'feedback' else 'admin' end)
    or d.draft_id<>('reply:'||p_issue::text||case when p_reopen then ':reopen' else '' end)
    or (not p_reopen and private.is_admin() is not true)
  then raise exception 'DRAFT_FORBIDDEN' using errcode='42501'; end if;
  fingerprint:=sha256(convert_to(jsonb_build_array(p_issue,p_content,p_images,p_next_status,p_reopen)::text,'UTF8'));
  select request_hash into existing from private.feedback_draft_receipts where draft_pk=d.id and version=p_version;
  if found then
    if existing<>fingerprint then raise exception 'DRAFT_ACTION_CHANGED' using errcode='40001'; end if;
    return true;
  end if;
  if d.version<>p_version or d.status<>'active' or btrim(coalesce(d.data#>>'{form,reply}',''),whitespace)<>p_content
    or exists(select from private.workspace_draft_conflicts c where c.draft_pk=d.id and c.resolved_at is null)
  then raise exception 'DRAFT_STALE' using errcode='40001'; end if;
  if p_reopen then perform public.feedback_reopen(p_issue,p_content);
  else perform public.feedback_admin_reply(p_issue,p_content,p_images,p_next_status); end if;
  insert into private.feedback_draft_receipts(draft_pk,owner_id,version,request_hash)
    values(d.id,auth.uid(),p_version,fingerprint);
  return true;
end $$;
revoke all on function public.feedback_submit_draft_once(uuid,bigint,uuid,text,text[],text,boolean)
  from public,anon,authenticated,service_role;
grant execute on function public.feedback_submit_draft_once(uuid,bigint,uuid,text,text[],text,boolean) to authenticated;

-- The historical writer already checks patch/order. Keep its authorization,
-- cleanup and audit together with the expected version for image actions.
create or replace function public.admin_dev_plan_versioned_action(
  p_actor uuid, p_action text, p_plan uuid, p_input jsonb, p_expected_updated_at timestamptz
) returns jsonb language plpgsql security invoker set search_path='' as $$
declare
  current_version timestamptz;
begin
  if p_action is null or p_action not in ('complete','delete_image','delete') then
    raise invalid_parameter_value;
  end if;
  perform 1 from public.user_roles where user_id=p_actor and role='admin' and not is_offboarded for share;
  if not found then raise insufficient_privilege; end if;
  select updated_at into current_version from public.admin_dev_plans where id=p_plan for update;
  if not found then raise no_data_found; end if;
  if current_version is distinct from p_expected_updated_at then raise serialization_failure; end if;
  return public.admin_dev_plan_action(p_actor,p_action,p_plan,p_input);
end $$;
revoke all on function public.admin_dev_plan_versioned_action(uuid,text,uuid,jsonb,timestamptz)
  from public,anon,authenticated,service_role;
grant execute on function public.admin_dev_plan_versioned_action(uuid,text,uuid,jsonb,timestamptz) to service_role;

commit;
