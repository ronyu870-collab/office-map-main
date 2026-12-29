begin;
set local lock_timeout='75ms';
-- A failed concurrent build can leave an invisible index that IF NOT EXISTS
-- would silently skip on retry. Never mark that installation complete.
do $$
begin
 if exists(select from pg_catalog.pg_index i where i.indexrelid=any(array[
        to_regclass('public.audit_logs_module_time'),
        to_regclass('public.audit_logs_action_time'),
        to_regclass('public.audit_logs_object_time'),
        to_regclass('public.audit_logs_batch_time'),
        to_regclass('public.audit_logs_operation_time')])
      and not (i.indisready and i.indisvalid)) then
   raise exception 'AUDIT_INDEX_REBUILD_REQUIRED';
 end if;
end $$;

-- Drafts deliberately have no cascading FK to auth.users. Offboarding removes access,
-- not the owner's unsent work or the history needed for an authorized recovery.
create table if not exists private.workspace_drafts (
 id uuid primary key default gen_random_uuid(),
 owner_id uuid not null, organization_id text not null, module text not null,
 draft_id text not null check (draft_id ~ '^[a-zA-Z0-9:_-]{1,128}$'),
 version bigint not null default 0 check(version>=0),
 data jsonb not null default '{}' check(jsonb_typeof(data)='object'),
 field_versions jsonb not null default '{}',
 status text not null default 'active' check(status in ('active','archived','discarded','submitted')),
 created_at timestamptz not null default clock_timestamp(),
 updated_at timestamptz not null default clock_timestamp(),
 unique(owner_id,organization_id,module,draft_id),
 unique(id,owner_id)
);
create table if not exists private.workspace_draft_versions (
 draft_pk uuid not null, owner_id uuid not null, version bigint not null, data jsonb not null,
 status text not null, reason text not null, actor_id uuid not null,
 created_at timestamptz not null default clock_timestamp(),
 primary key(draft_pk,version),
 foreign key(draft_pk,owner_id) references private.workspace_drafts(id,owner_id)
);
create table if not exists private.workspace_draft_operations (
 actor_id uuid not null, operation_id uuid not null, owner_id uuid not null, draft_pk uuid not null,
 action text not null, fingerprint text not null, receipt jsonb not null, consumed_at timestamptz,
 created_at timestamptz not null default clock_timestamp(),
 primary key(actor_id,operation_id),
 foreign key(draft_pk,owner_id) references private.workspace_drafts(id,owner_id)
);
create table if not exists private.workspace_draft_conflicts (
 id uuid primary key default gen_random_uuid(), draft_pk uuid not null, owner_id uuid not null, operation_id uuid not null,
 path text[] not null, base_version bigint not null, cloud_version bigint not null,
 local_value jsonb not null, cloud_value jsonb, created_at timestamptz not null default clock_timestamp(),
 resolved_at timestamptz, resolution text check(resolution in ('cloud','local','merged')),
 unique(draft_pk,operation_id,path),
 foreign key(draft_pk,owner_id) references private.workspace_drafts(id,owner_id)
);
create table if not exists private.workspace_draft_files (
 id uuid primary key, draft_pk uuid not null, owner_id uuid not null,
 object_path text not null unique, file_name text not null, media_type text not null,
 byte_count bigint not null check(byte_count between 1 and 26214400),
 created_at timestamptz not null default clock_timestamp(), completed_at timestamptz,
 foreign key(draft_pk,owner_id) references private.workspace_drafts(id,owner_id)
);
create table if not exists private.workspace_submission_receipts (
 owner_id uuid not null, operation_id uuid not null, draft_pk uuid not null, version bigint not null,
 submission_id text not null, submitted_at timestamptz not null default clock_timestamp(),
 primary key(owner_id,operation_id),
 foreign key(draft_pk,owner_id) references private.workspace_drafts(id,owner_id)
);
create index if not exists workspace_drafts_recent on private.workspace_drafts(owner_id,organization_id,module,status,updated_at desc,id desc);
create index if not exists workspace_versions_recent on private.workspace_draft_versions(owner_id,draft_pk,version desc);
create index if not exists workspace_operations_recent on private.workspace_draft_operations(draft_pk,created_at desc);
create index if not exists workspace_operations_owner on private.workspace_draft_operations(owner_id,created_at desc);
create index if not exists workspace_conflicts_open on private.workspace_draft_conflicts(owner_id,draft_pk,created_at) where resolved_at is null;
create index if not exists workspace_conflicts_health on private.workspace_draft_conflicts(created_at) where resolved_at is null;
create index if not exists workspace_files_recent on private.workspace_draft_files(owner_id,draft_pk,created_at desc);
create index if not exists workspace_files_pending on private.workspace_draft_files(created_at) where completed_at is null;
create index if not exists workspace_receipts_recent on private.workspace_submission_receipts(draft_pk,submitted_at desc);

-- Even a future broad grant cannot turn a DELETE into an irreversible loss.
create or replace function private.workspace_no_delete() returns trigger language plpgsql set search_path='' as $$
begin raise exception 'DRAFT_ARCHIVE_REQUIRED' using errcode='42501'; end $$;
do $$
declare t text;
begin
 foreach t in array array['workspace_drafts','workspace_draft_versions','workspace_draft_operations',
    'workspace_draft_conflicts','workspace_draft_files','workspace_submission_receipts'] loop
    execute format('alter table private.%I enable row level security',t);
    execute format('create or replace trigger reject_impersonation_writes_v1
      before insert or update or delete or truncate on private.%I
      for each statement execute function private.reject_impersonation_writes_v1()',t);
    execute format('revoke all on private.%I from public,anon,authenticated,service_role',t);
    -- Direct writes have no policy or grants. Only the checked functions below can mutate data.
    execute format('drop policy if exists own_workspace_rows on private.%I',t);
    execute format('create policy own_workspace_rows on private.%I for select to authenticated using(owner_id=(select auth.uid()))',t);
    execute format('drop trigger if exists no_physical_removal on private.%I',t);
    execute format('create trigger no_physical_removal before delete on private.%I for each row execute function private.workspace_no_delete()',t);
    execute format('drop trigger if exists no_physical_truncate on private.%I',t);
    execute format('create trigger no_physical_truncate before truncate on private.%I for each statement execute function private.workspace_no_delete()',t);
 end loop;
end $$;

-- Ordinary business data has exactly the organization's current scope. Pitch may also
-- retain a legacy personal namespace, which must never authorize other modules.
create or replace function private.workspace_allowed(p_module text,p_org text)
returns boolean language plpgsql stable security definer set search_path='' as $$
declare capability text;
begin
 if auth.uid() is null or p_org is null or public.impersonation_readonly_v1() is not false or
   coalesce(nullif(current_setting('request.headers',true),'')::jsonb,'{}') ? 'x-colliers-impersonate-user' then return false; end if;
 capability:=case
   when p_module in ('update','quarterly','backfill','lease-submission','lease','buildings','future-supply','research','feedback','map','stacking-plan') then 'business_write'
   when p_module in ('admin','notice','settings','assignments') then 'manage'
   when p_module='lease-expiry' then 'lease_expiry'
   when p_module in ('pitch','ppt-studio') then 'ppt_studio'
   when p_module in ('ai','colliers-ai') then 'ai_chat' end;
 if capability is null or private.has_unified_permission(capability) is not true then return false; end if;
 return coalesce(p_org=case when capability='ppt_studio' then private.unified_draft_org() else 'colliers-china' end,false);
end $$;

-- Never include the draft key, payload, filenames, conflicting values or exception text in audit.
create or replace function private.workspace_audit(p_action text,p_actor uuid,p_draft uuid,p_module text,p_operation uuid,
  p_version bigint,p_outcome text default 'success',p_owner uuid default null)
returns void language plpgsql security definer set search_path='' as $$
begin
 if p_actor is null then return; end if;
 perform private.audit_business_event(gen_random_uuid()::text,p_actor::text,
    jsonb_build_object('request_source','server_rpc','action_type',p_action,
      'module',coalesce(p_module,'drafts'),'target_table','workspace_drafts','target_id',p_draft,
      'object_type','workspace_draft','object_id',p_draft,'object_name','工作草稿',
      'batch_id',p_operation,'operation_id',p_operation,
      'on_behalf_of',case when p_owner is distinct from p_actor then p_owner end,
      'audit_source',case when p_owner is not null and p_actor<>p_owner then 'admin_override' else 'web_edit' end,
      'details',jsonb_strip_nulls(jsonb_build_object('version',p_version,'outcome',p_outcome,'operation_id',p_operation))));
end $$;

create or replace function private.workspace_snapshot(d private.workspace_drafts,reason text,actor uuid)
returns void language plpgsql security definer set search_path='' as $$
begin
 -- Different actions may capture the same revision. An existing exact copy is
 -- valid, but a suppressed insert must never count as a recoverable snapshot.
 insert into private.workspace_draft_versions(draft_pk,owner_id,version,data,status,reason,actor_id)
   values(d.id,d.owner_id,d.version,d.data,d.status,reason,actor) on conflict(draft_pk,version) do nothing;
 if not exists(select from private.workspace_draft_versions v
     where v.draft_pk=d.id and v.owner_id=d.owner_id and v.version=d.version and v.status=d.status and v.data=d.data) then
   raise exception 'DRAFT_WRITE_UNCONFIRMED' using errcode='P0D01';
 end if;
end $$;

-- Path segments are arrays, never dot-separated strings. A literal "a.b" is not ["a","b"].
-- Arrays and scalar/null values are atomic. Empty objects produce no accidental clears.
create or replace function private.workspace_leaves(p_patch jsonb,p_prefix text[] default '{}')
returns table(path text[],val jsonb) language plpgsql immutable set search_path='' as $$
declare f record;
begin
 for f in select * from jsonb_each(p_patch) loop
   if length(f.key) not between 1 and 160 or octet_length((p_prefix||f.key)::text)>1600 or f.key ~ '[[:cntrl:]]' then raise exception 'DRAFT_INVALID_FIELD' using errcode='22023'; end if;
   if jsonb_typeof(f.value)='object' then return query select * from private.workspace_leaves(f.value,p_prefix||f.key);
   else path:=p_prefix||f.key; val:=f.value; return next; end if;
 end loop;
end $$;
create or replace function private.workspace_put(doc jsonb,path text[],val jsonb)
returns jsonb language plpgsql immutable set search_path='' as $$
declare i int;
begin
 for i in 1..cardinality(path)-1 loop
   if jsonb_typeof(doc#>path[1:i]) is distinct from 'object' then doc:=jsonb_set(doc,path[1:i],'{}'); end if;
 end loop;
 return jsonb_set(doc,path,val);
end $$;
create or replace function private.workspace_changed(stamps jsonb,path text[],expected bigint)
returns boolean language sql immutable set search_path='' as $$
 select exists (
    select from jsonb_each_text(stamps) s
    cross join lateral (select array(select jsonb_array_elements_text(s.key::jsonb)) parts) x
    where s.value::bigint>expected and (cardinality(x.parts)=0 or x.parts[1:cardinality(path)]=path
        or path[1:cardinality(x.parts)]=x.parts))
$$;

create or replace function private.workspace_document(d private.workspace_drafts,full_data boolean default true)
returns jsonb language sql stable security definer set search_path='' as $$
 select jsonb_build_object('id',d.id,'owner_id',d.owner_id,'organization_id',d.organization_id,
    'module',d.module,'draft_id',d.draft_id,'status',d.status,'version',d.version,'updated_at',d.updated_at,
    'conflict_count',(select count(*) from private.workspace_draft_conflicts c
      where c.owner_id=d.owner_id and c.draft_pk=d.id and c.resolved_at is null))
 ||case when not full_data then '{}'::jsonb else jsonb_build_object('data',d.data,
    'conflicts',coalesce((select jsonb_agg(jsonb_build_object('id',c.id,'path',c.path,'cloud_value',c.cloud_value,
      'cloud_present',c.cloud_value is not null,'local_value',c.local_value,'cloud_version',c.cloud_version,
      'base_version',c.base_version,'created_at',c.created_at) order by c.created_at,c.id)
      from private.workspace_draft_conflicts c where c.draft_pk=d.id and c.owner_id=d.owner_id and c.resolved_at is null),'[]'),
    'files',coalesce((select jsonb_agg(jsonb_build_object('file_id',f.id,'name',f.file_name,'size',f.byte_count,
       'media_type',f.media_type,'object_path',f.object_path) order by f.created_at,f.id)
      from private.workspace_draft_files f where f.draft_pk=d.id and f.owner_id=d.owner_id and f.completed_at is not null),'[]')) end
$$;

create or replace function private.workspace_read(p_action text,p_input jsonb,p_owner uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 d private.workspace_drafts; result jsonb; org text:=p_input->>'organization_id'; m text:=p_input->>'module';
 v_limit integer:=least(greatest(coalesce((p_input->>'limit')::integer,30),1),100);
begin
 if p_action='list' then
    if coalesce(p_input->>'status','active') not in ('active','archived','discarded','submitted') then
       raise exception 'DRAFT_INVALID_STATUS' using errcode='22023'; end if;
    select jsonb_build_object('drafts',coalesce(jsonb_agg(private.workspace_document(q.item,false) order by (q.item).updated_at desc,(q.item).id desc),'[]'))
      into result from (select w as item from private.workspace_drafts w
       where w.owner_id=p_owner and w.organization_id=org and w.module=m and w.status=coalesce(p_input->>'status','active')
        and (p_input->>'before' is null or (w.updated_at,w.id)<((p_input->>'before')::timestamptz,(p_input->>'before_id')::uuid))
       order by w.updated_at desc,w.id desc limit v_limit) q;
    return result;
 end if;
 select * into d from private.workspace_drafts where owner_id=p_owner and organization_id=org and module=m and draft_id=p_input->>'draft_id';
 if p_action='get' then
    return jsonb_build_object('draft',case when found then private.workspace_document(d) end);
 end if;
 if p_action='submission_status' then
    select jsonb_build_object('version',r.version,'submitted_at',r.submitted_at,'submission_id',r.submission_id,'operation_id',r.operation_id)
    into result from private.workspace_submission_receipts r
      where r.owner_id=p_owner and r.draft_pk=d.id and r.operation_id=(p_input->>'operation_id')::uuid;
    return jsonb_build_object('submitted',found,'receipt',result);
 end if;
 if d.id is null then return jsonb_build_object('error','DRAFT_NOT_FOUND'); end if;
 if p_action='versions' then
    select jsonb_build_object('versions',coalesce(jsonb_agg(to_jsonb(s) order by s.version desc),'[]')) into result
    from (select v.version,v.status,v.reason,v.created_at,v.actor_id,
      case when p_input->>'version' is not null then v.data end data from private.workspace_draft_versions v
      where v.draft_pk=d.id and v.owner_id=p_owner
       and (p_input->>'version' is null or v.version=(p_input->>'version')::bigint)
       and (p_input->>'before_version' is null or v.version<(p_input->>'before_version')::bigint)
      order by v.version desc limit v_limit) s;
    return result;
 end if;
 raise exception 'DRAFT_INVALID_ACTION' using errcode='22023';
end $$;

-- PostgreSQL cannot set a nested path through a scalar. Detect that as a conflict
-- at the parent, so both copies are visible to the person resolving it.
create or replace function private.workspace_apply_patch(d private.workspace_drafts,p_patch jsonb,expected bigint,op uuid)
returns private.workspace_drafts language plpgsql security definer set search_path='' as $$
declare
 entry record; focus text[]; changed boolean:=false; conflicted boolean:=false; i int;
 original jsonb:=d.data; stamps jsonb:=d.field_versions; persisted boolean;
begin
 if jsonb_typeof(p_patch) is distinct from 'object' or expected is null or expected<0 or expected>d.version then
    raise exception 'DRAFT_INVALID_VERSION' using errcode='22023'; end if;
 if d.status<>'active' then raise exception 'DRAFT_ARCHIVED' using errcode='40001'; end if;
 for entry in select * from private.workspace_leaves(p_patch) loop
   if original#>entry.path is not distinct from entry.val then continue; end if;
   focus:=entry.path;
   for i in 1..cardinality(entry.path)-1 loop
     if original#>entry.path[1:i] is not null and jsonb_typeof(original#>entry.path[1:i])<>'object' then
       focus:=entry.path[1:i]; exit; end if;
   end loop;
   if (expected<d.version and private.workspace_changed(stamps,focus,expected))
      or exists(select from private.workspace_draft_conflicts c where c.draft_pk=d.id and c.owner_id=d.owner_id
        and c.resolved_at is null and (c.path[1:cardinality(focus)]=focus or focus[1:cardinality(c.path)]=c.path)) then
     insert into private.workspace_draft_conflicts(draft_pk,owner_id,operation_id,path,base_version,cloud_version,local_value,cloud_value)
     values(d.id,d.owner_id,op,focus,expected,d.version,p_patch#>focus,original#>focus)
     on conflict(draft_pk,operation_id,path) do nothing;
     -- Several leaves may share one conflicting parent. Keep that single
     -- exact conflict, never acknowledge a missing local copy.
     if not exists(select from private.workspace_draft_conflicts c where c.draft_pk=d.id
         and c.operation_id=op and c.owner_id=d.owner_id and c.path=focus and c.resolved_at is null
         and c.base_version=expected and c.cloud_version=d.version and c.local_value=p_patch#>focus
         and c.cloud_value is not distinct from original#>focus) then
       raise exception 'DRAFT_WRITE_UNCONFIRMED' using errcode='P0D01';
     end if;
     conflicted:=true;
   else
     d.data:=private.workspace_put(d.data,entry.path,entry.val);
     d.field_versions:=d.field_versions||jsonb_build_object(to_jsonb(entry.path)::text,d.version+1);
     changed:=true;
   end if;
 end loop;
 if changed or d.version=0 or conflicted then
   if octet_length(d.data::text)>2097152 then raise exception 'DRAFT_SIZE_LIMIT' using errcode='22023'; end if;
   if conflicted then perform private.workspace_snapshot((select w from private.workspace_drafts w where w.id=d.id),'before_conflict',d.owner_id); end if;
   d.version:=d.version+1; d.updated_at:=clock_timestamp();
   update private.workspace_drafts set data=d.data,field_versions=d.field_versions,version=d.version,updated_at=d.updated_at
    where id=d.id returning id=d.id and owner_id=d.owner_id and status=d.status and version=d.version
      and field_versions=d.field_versions and data=d.data into persisted;
   if persisted is not true then raise exception 'DRAFT_WRITE_UNCONFIRMED' using errcode='P0D01'; end if;
   if d.version=1 or d.version%10=0 or not exists(select from private.workspace_draft_versions v
       where v.draft_pk=d.id and v.created_at>clock_timestamp()-interval '5 minutes') then
     perform private.workspace_snapshot(d,case when d.version=1 then 'created' else 'periodic' end,d.owner_id);
   end if;
   if d.version=1 then perform private.workspace_audit('DRAFT_CREATE',d.owner_id,d.id,d.module,op,d.version); end if;
   if conflicted then perform private.workspace_audit('DRAFT_CONFLICT',d.owner_id,d.id,d.module,op,d.version,'partial'); end if;
 end if;
 return d;
end $$;

-- Private storage never accepts paths from request bodies. A pending upload must match
-- a server-generated path, and a completed file must actually exist in storage.objects.
create or replace function private.workspace_file_allowed(p_path text,p_write boolean)
returns boolean language sql stable security definer set search_path='' as $$
 select exists(select from private.workspace_draft_files f join private.workspace_drafts d on d.id=f.draft_pk
   where f.object_path=p_path and f.owner_id=auth.uid() and private.workspace_allowed(d.module,d.organization_id)
     and case when p_write then f.completed_at is null and d.status='active' and f.created_at>now()-interval '1 day'
         else f.completed_at is not null end)
$$;
revoke all on function private.workspace_file_allowed(text,boolean) from public,anon,service_role;
grant execute on function private.workspace_file_allowed(text,boolean) to authenticated;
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
       ('image/jpeg','image/png','image/webp','application/pdf','text/plain','text/csv',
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

-- One public call owns one transaction. The operation lock also covers draft creation:
-- a replay after a lost response cannot append a second version or a second conflict.
create or replace function private.workspace_execute(p_action text,p_input jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 actor uuid:=auth.uid(); own uuid:=(p_input->>'owner_id')::uuid; org text:=p_input->>'organization_id';
 m text:=p_input->>'module'; draft_key text:=p_input->>'draft_id'; op uuid:=(p_input->>'operation_id')::uuid;
 expected bigint:=(p_input->>'expected_version')::bigint; target bigint:=(p_input->>'version')::bigint;
 d private.workspace_drafts; prior private.workspace_draft_operations; c private.workspace_draft_conflicts;
 written private.workspace_drafts; applied boolean;
 fingerprint text; receipt jsonb:='{}'; event text; resolution_choice text; chosen jsonb; snapshot jsonb; admin uuid;
begin
 if actor is null or own is null or (own<>actor and (p_action<>'restore' or private.has_unified_permission('manage') is not true))
   or private.workspace_allowed(m,org) is not true then raise insufficient_privilege; end if;
 if p_action<>'list' and (draft_key is null or draft_key !~ '^[a-zA-Z0-9:_-]{1,128}$' or draft_key ~* '^(eyJ|sk-|ghp_|github_pat_)') then
   raise exception 'DRAFT_INVALID_KEY' using errcode='22023'; end if;
 if p_action in ('list','get','versions','submission_status') then return private.workspace_read(p_action,p_input,own); end if;
 if op is null then raise exception 'DRAFT_OPERATION_REQUIRED' using errcode='22023'; end if;
 fingerprint:=encode(sha256(convert_to(p_input::text,'UTF8')),'hex');
 perform pg_advisory_xact_lock(71409,hashtext(actor::text||':'||op::text));
 select * into prior from private.workspace_draft_operations o where o.actor_id=actor and o.operation_id=op;
 if found then
    if prior.action<>p_action or prior.fingerprint<>fingerprint then
      raise exception 'DRAFT_OPERATION_MISMATCH' using errcode='40001'; end if;
    if actor=own and p_action in ('save','restore','resolve_conflict','archive') then
      select * into d from private.workspace_drafts where id=prior.draft_pk;
      return prior.receipt||jsonb_build_object('draft',private.workspace_document(d),'replayed',true);
    end if;
    return prior.receipt||'{"replayed":true}'::jsonb;
 end if;
 if p_action='save' then
   insert into private.workspace_drafts(owner_id,organization_id,module,draft_id) values(own,org,m,draft_key)
     on conflict(owner_id,organization_id,module,draft_id) do nothing;
 end if;
 select * into d from private.workspace_drafts where owner_id=own and organization_id=org and module=m and draft_id=draft_key for update;
 if not found then
    if actor<>own then raise insufficient_privilege; end if;
    if p_action='save' then raise exception 'DRAFT_WRITE_UNCONFIRMED' using errcode='P0D01'; end if;
    raise exception 'DRAFT_NOT_FOUND' using errcode='22023';
 end if;
 if p_action='save' then
   receipt:=jsonb_build_object('previous_version',d.version);
   d:=private.workspace_apply_patch(d,p_input->'patch',expected,op);
 elsif p_action in ('file_prepare','file_complete') then
   receipt:=private.workspace_file(p_action,d,p_input); event:='DRAFT_'||upper(p_action);
 elsif p_action in ('restore','archive','resolve_conflict','authorize_restore') then
   if actor<>own then
      -- An explicit, short-lived grant binds the exact draft and version to one admin.
      -- No admin RPC returns the owner's contents. Validate the grant before revealing any version.
      update private.workspace_draft_operations g set consumed_at=clock_timestamp()
       where g.actor_id=own and g.owner_id=own and g.draft_pk=d.id and g.operation_id=(p_input->>'grant_id')::uuid
         and g.action='authorize_restore' and g.consumed_at is null and g.receipt->>'admin_id'=actor::text
         and g.receipt->>'authorized_version'=target::text and g.receipt->>'version'=expected::text
         and (g.receipt->>'expires_at')::timestamptz>clock_timestamp()
       returning g.consumed_at is not null into applied;
      if not found then raise insufficient_privilege; end if;
      if applied is not true then raise exception 'DRAFT_WRITE_UNCONFIRMED' using errcode='P0D01'; end if;
   end if;
   if expected is distinct from d.version then raise exception 'DRAFT_VERSION_CHANGED' using errcode='40001'; end if;
   if p_action in ('restore','authorize_restore') then
     select v.data into snapshot from private.workspace_draft_versions v where v.draft_pk=d.id and v.owner_id=own and v.version=target;
     if not found then raise exception 'DRAFT_VERSION_NOT_FOUND' using errcode='22023'; end if;
   end if;
   if p_action='authorize_restore' then
     admin:=(p_input->>'admin_id')::uuid;
     if admin is null or admin=own or not exists(select from public.user_roles r
           where r.user_id=admin and r.role='admin' and r.is_offboarded is not true) then raise insufficient_privilege; end if;
     receipt:=jsonb_build_object('grant_id',op,'admin_id',admin,'authorized_version',target,'expires_at',clock_timestamp()+interval '15 minutes');
     event:='DRAFT_AUTHORIZE_RESTORE';
   else
     perform private.workspace_snapshot(d,'before_'||p_action,actor);
     if p_action='restore' then
       d.data:=private.workspace_clean(snapshot); d.status:='active';
       d.field_versions:=jsonb_build_object('[]',d.version+1);
       event:=case when actor=own then 'DRAFT_RESTORE' else 'DRAFT_ADMIN_RESTORE' end;
     elsif p_action='archive' then
       if d.status<>'active' then raise exception 'DRAFT_ARCHIVED' using errcode='40001'; end if;
       d.status:=case when (p_input->>'discard')::boolean is true then 'discarded' else 'archived' end;
       event:=case d.status when 'discarded' then 'DRAFT_DISCARD' else 'DRAFT_ARCHIVE' end;
     else
       if d.status<>'active' then raise exception 'DRAFT_ARCHIVED' using errcode='40001'; end if;
       select * into c from private.workspace_draft_conflicts
          where id=(p_input->>'conflict_id')::uuid and owner_id=own and draft_pk=d.id and resolved_at is null for update;
       if not found then raise exception 'DRAFT_CONFLICT_CLOSED' using errcode='40001'; end if;
       resolution_choice:=p_input->>'resolution';
       if resolution_choice='local' then chosen:=c.local_value;
       elsif resolution_choice='merged' and p_input ? 'value' then chosen:=p_input->'value';
       elsif resolution_choice is distinct from 'cloud' then raise exception 'DRAFT_INVALID_RESOLUTION' using errcode='22023'; end if;
       if chosen is not null then d.data:=private.workspace_put(d.data,c.path,chosen); end if;
       d.field_versions:=d.field_versions||jsonb_build_object(to_jsonb(c.path)::text,d.version+1);
       update private.workspace_draft_conflicts set resolved_at=clock_timestamp(),resolution=resolution_choice where id=c.id
         returning resolved_at is not null and resolution=resolution_choice into applied;
       if applied is not true then raise exception 'DRAFT_WRITE_UNCONFIRMED' using errcode='P0D01'; end if;
       event:='DRAFT_RESOLVE_CONFLICT';
     end if;
     if octet_length(d.data::text)>2097152 then raise exception 'DRAFT_SIZE_LIMIT' using errcode='22023'; end if;
     update private.workspace_drafts set data=d.data,field_versions=d.field_versions,status=d.status,version=d.version+1,
       updated_at=clock_timestamp() where id=d.id returning * into written;
     if not found or written.id<>d.id or written.owner_id<>own or written.version<>d.version+1
       or written.status<>d.status or written.data<>d.data or written.field_versions<>d.field_versions then
       raise exception 'DRAFT_WRITE_UNCONFIRMED' using errcode='P0D01';
     end if;
     d:=written;
     perform private.workspace_snapshot(d,p_action,actor);
   end if;
 else raise exception 'DRAFT_INVALID_ACTION' using errcode='22023';
 end if;
 receipt:=receipt||jsonb_build_object('id',d.id,'operation_id',op,'version',d.version,'saved_at',d.updated_at,'status',d.status);
 insert into private.workspace_draft_operations(actor_id,operation_id,owner_id,draft_pk,action,fingerprint,receipt)
    values(actor,op,own,d.id,p_action,fingerprint,receipt) returning * into prior;
 if not found or prior.operation_id<>op or prior.actor_id<>actor or prior.owner_id<>own
    or prior.draft_pk<>d.id or prior.action<>p_action or prior.fingerprint<>fingerprint or prior.receipt<>receipt then
   raise exception 'DRAFT_WRITE_UNCONFIRMED' using errcode='P0D01';
 end if;
 if event is not null then perform private.workspace_audit(event,actor,d.id,d.module,op,d.version,'success',own); end if;
 if actor=own and p_action in ('save','restore','resolve_conflict','archive') then
   receipt:=receipt||jsonb_build_object('draft',private.workspace_document(d));
 end if;
 return receipt;
end $$;

create or replace function private.workspace_api(p_action text,p_input jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare cleaned jsonb; item record; replies jsonb:='{}'; actor uuid:=auth.uid();
begin
 if actor is null then raise insufficient_privilege; end if;
 if jsonb_typeof(p_input) is distinct from 'object' or octet_length(p_input::text)>2097152 then
   raise exception 'DRAFT_SIZE_LIMIT' using errcode='22023'; end if;
 cleaned:=private.workspace_clean(p_input);
 if p_action='save_batch' then
    if jsonb_typeof(cleaned->'items') is distinct from 'array' or jsonb_array_length(cleaned->'items') not between 1 and 32 then
      raise exception 'DRAFT_INVALID_BATCH' using errcode='22023'; end if;
    -- Lock in a deterministic order. Replies preserve caller order.
    for item in select value,ordinality from jsonb_array_elements(cleaned->'items') with ordinality
                order by value->>'operation_id' loop
       perform pg_advisory_xact_lock(71409,hashtext(actor::text||':'||((item.value->>'operation_id')::uuid)::text));
    end loop;
    for item in select value,ordinality from jsonb_array_elements(cleaned->'items') with ordinality
                order by value->>'organization_id',value->>'module',value->>'draft_id',ordinality loop
       replies:=replies||jsonb_build_object(item.ordinality::text,private.workspace_execute('save',item.value));
    end loop;
    return jsonb_build_object('results',(select jsonb_agg(value order by key::int) from jsonb_each(replies)));
 end if;
 return private.workspace_execute(p_action,cleaned);
exception
 -- A successful RPC envelope retains the denial event. Throwing it after the insert
 -- would roll back the evidence along with the rejected operation.
 when insufficient_privilege then
   perform private.workspace_audit('DRAFT_PERMISSION_DENIED',actor,null,'drafts',null,null,'denied');
   return '{"error":"DRAFT_FORBIDDEN"}'::jsonb;
 when serialization_failure or data_exception then
   if p_action in ('save','save_batch') then perform private.workspace_audit('DRAFT_SAVE_FAILED',actor,null,'drafts',null,null,'failed'); end if;
   return jsonb_build_object('error',case when sqlerrm ~ '^DRAFT_[A-Z_]+$' then sqlerrm else 'DRAFT_INVALID_INPUT' end);
end $$;

-- Only a trusted business transaction can confirm submission. A late acknowledgement
-- belongs to its original revision, never to edits made while the request was in flight.
create or replace function private.workspace_record_submission(p_owner uuid,p_draft uuid,p_operation uuid,p_version bigint,p_submission uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare d private.workspace_drafts; r private.workspace_submission_receipts; archived boolean;
begin
 if p_operation is null or p_submission is null or p_version is null or p_version<1 then raise invalid_parameter_value; end if;
 select * into d from private.workspace_drafts where owner_id=p_owner and id=p_draft for update;
 if not found or p_version>d.version then raise insufficient_privilege; end if;
 insert into private.workspace_submission_receipts(owner_id,operation_id,draft_pk,version,submission_id)
  values(p_owner,p_operation,p_draft,p_version,p_submission::text) on conflict(owner_id,operation_id) do nothing returning * into r;
 if not found then
   select * into r from private.workspace_submission_receipts where owner_id=p_owner and operation_id=p_operation;
   -- ON CONFLICT and a BEFORE trigger returning NULL both skip RETURNING.
   -- Only a real earlier receipt for this exact submission is a replay.
   if not found then raise exception 'DRAFT_WRITE_UNCONFIRMED' using errcode='P0D01'; end if;
   if r.draft_pk<>p_draft or r.version<>p_version or r.submission_id<>p_submission::text then raise exception 'DRAFT_OPERATION_MISMATCH'; end if;
 else
   if r.owner_id<>p_owner or r.operation_id<>p_operation or r.draft_pk<>p_draft
      or r.version<>p_version or r.submission_id<>p_submission::text or r.submitted_at is null then
     raise exception 'DRAFT_WRITE_UNCONFIRMED' using errcode='P0D01';
   end if;
   if d.version=p_version and d.status='active' and not exists(select from private.workspace_draft_conflicts c
       where c.draft_pk=d.id and c.resolved_at is null) then
      perform private.workspace_snapshot(d,'before_submit',p_owner);
      update private.workspace_drafts set status='submitted',version=version+1,updated_at=clock_timestamp() where id=d.id
        returning id=p_draft and owner_id=p_owner and version=p_version+1 and status='submitted' and data=d.data into archived;
      if archived is not true then raise exception 'DRAFT_WRITE_UNCONFIRMED' using errcode='P0D01'; end if;
   end if;
   perform private.workspace_audit('DRAFT_SUBMIT',p_owner,d.id,d.module,p_operation,p_version);
 end if;
 return jsonb_build_object('submitted',true,'operation_id',r.operation_id,'version',r.version,'submitted_at',r.submitted_at);
end $$;
create or replace function public.draft_record_submission(p_owner uuid,p_draft uuid,p_operation uuid,p_version bigint,p_submission uuid)
returns jsonb language sql security definer set search_path='' as $$
 select private.workspace_record_submission(p_owner,p_draft,p_operation,p_version,p_submission)
$$;
revoke all on function public.draft_record_submission(uuid,uuid,uuid,bigint,uuid) from public,anon,authenticated;
grant execute on function public.draft_record_submission(uuid,uuid,uuid,bigint,uuid) to service_role;

revoke all on function private.workspace_no_delete(),private.workspace_allowed(text,text),
 private.workspace_audit(text,uuid,uuid,text,uuid,bigint,text,uuid),private.workspace_snapshot(private.workspace_drafts,text,uuid),
 private.workspace_leaves(jsonb,text[]),private.workspace_put(jsonb,text[],jsonb),private.workspace_changed(jsonb,text[],bigint),
 private.workspace_document(private.workspace_drafts,boolean),private.workspace_read(text,jsonb,uuid),
 private.workspace_apply_patch(private.workspace_drafts,jsonb,bigint,uuid),private.workspace_file(text,private.workspace_drafts,jsonb),
 private.workspace_execute(text,jsonb),private.workspace_api(text,jsonb),private.workspace_record_submission(uuid,uuid,uuid,bigint,uuid)
 from public,anon,authenticated,service_role;

-- The whitelist is fixed by the migration. No action, schema or identifier comes from a caller.
do $$
declare action text;
begin
 foreach action in array array['get','list','save','save_batch','versions','restore','resolve_conflict','archive',
      'submission_status','file_prepare','file_complete','authorize_restore'] loop
    execute format('create or replace function public.%I(p_input jsonb) returns jsonb language sql security definer set search_path=''''
       as %L','draft_'||action,format('select private.workspace_api(%L,p_input)',action));
    execute format('revoke all on function public.%I(jsonb) from public,anon,authenticated,service_role','draft_'||action);
    execute format('grant execute on function public.%I(jsonb) to authenticated','draft_'||action);
 end loop;
end $$;
-- Take Storage's policy lock last, just before commit. CASE also keeps
-- unrelated buckets independent of draft availability and policy ordering.
do $$
begin
 if to_regclass('storage.buckets') is not null and to_regclass('storage.objects') is not null then
   lock table storage.buckets in row exclusive mode nowait;
   insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
   values('workspace-drafts','workspace-drafts',false,26214400,array['image/jpeg','image/png','image/webp',
    'application/pdf','text/plain','text/csv','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation'])
   on conflict(id) do update set public=false,file_size_limit=excluded.file_size_limit,allowed_mime_types=excluded.allowed_mime_types;
   -- Storage policies from unrelated modules are permissive (OR). The restrictive
   -- guards below apply only to this bucket and survive a future broad policy.
   lock table storage.objects in access exclusive mode nowait;
   drop policy if exists workspace_guard_anonymous on storage.objects;
   create policy workspace_guard_anonymous on storage.objects as restrictive for all to anon
     using (bucket_id is distinct from 'workspace-drafts') with check (bucket_id is distinct from 'workspace-drafts');
   drop policy if exists workspace_guard_read on storage.objects;
   create policy workspace_guard_read on storage.objects as restrictive for select to authenticated
     using (case when bucket_id='workspace-drafts' then private.workspace_file_allowed(name,false) else true end);
   drop policy if exists workspace_guard_insert on storage.objects;
   create policy workspace_guard_insert on storage.objects as restrictive for insert to authenticated
     with check (case when bucket_id='workspace-drafts' then
       owner_id::text=(select auth.uid())::text and private.workspace_file_allowed(name,true) else true end);
   drop policy if exists workspace_guard_update on storage.objects;
   create policy workspace_guard_update on storage.objects as restrictive for update to authenticated
     using (bucket_id is distinct from 'workspace-drafts') with check (bucket_id is distinct from 'workspace-drafts');
   drop policy if exists workspace_guard_delete on storage.objects;
   create policy workspace_guard_delete on storage.objects as restrictive for delete to authenticated
     using (bucket_id is distinct from 'workspace-drafts');
   drop policy if exists workspace_file_insert on storage.objects;
   create policy workspace_file_insert on storage.objects for insert to authenticated
     with check (case when bucket_id='workspace-drafts' then private.workspace_file_allowed(name,true) else false end);
   drop policy if exists workspace_file_read on storage.objects;
   create policy workspace_file_read on storage.objects for select to authenticated
     using (case when bucket_id='workspace-drafts' then private.workspace_file_allowed(name,false) else false end);
 end if;
end $$;
commit;
