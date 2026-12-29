begin;
set local lock_timeout='75ms';
-- A failed concurrent build can leave an invisible index that IF NOT EXISTS
-- would silently skip on retry. Never mark that installation complete.
do $$
begin
 if exists(select from pg_catalog.pg_index i where i.indexrelid=any(array[
        to_regclass('public.pitch_v2_drafts_audit_id'),
        to_regclass('public.pitch_v2_drafts_archived')])
      and not (i.indisready and i.indisvalid)) then
   raise exception 'AUDIT_INDEX_REBUILD_REQUIRED';
 end if;
end $$;

-- Keep the direct RPC boundary aligned with drafts/security.ts and the audit redactor.
create or replace function private.workspace_clean(p_value jsonb, p_depth int default 0, p_audit boolean default false)
returns jsonb language plpgsql immutable set search_path='' as $$
declare out_value jsonb; sensitive constant text := '([?&](?:x-(?:amz|oss|goog)-signature|signature|sig|ossaccesskeyid|x-amz-credential|x-oss-credential|x-goog-credential|access_token|refresh_token)=|/(?:pitch/)?shared/[a-z0-9_-]{16,}|(sk-|sb_secret_|ghp_|github_pat_)[a-z0-9_-]{12,}|[a-z][a-z0-9+.~-]*://[^/[:space:]:]+:[^@[:space:]]+@|-----BEGIN [A-Z ]*PRIVATE KEY-----|bearer[[:space:]]+[a-z0-9_.+/-]+|eyJ[a-z0-9_-]+\.[a-z0-9_-]+\.[a-z0-9_-]+|(password|passwd|passcode|passphrase|pwd|token|api[_ -]?key|access[_ -]?key|credential|secret|authorization|cookie|verification[_ -]?code|otp|口令|密码|验证码|短信码|动态码|安全码|密钥|令牌)[[:space:]]*["'']?[[:space:]]*[:=：])';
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
     and not (p_audit and normalized.k ~ '^(drafts?|draft(data|content|payload|body|text|values?|snapshot|patch)|workspacedraft|raw(payload|body)|formdata|localvalue|cloudvalue|conflictcopy|snapshotpayload|contacts?|contact(?:phone|name|info|email)|phone(?:number)?|mobile(?:number)?|we(?:chat|ixin)(?:id)?|tour(?:data|form|contact|request|client)|visitor(?:name|phone|company|email)|(?:personal|user|contact|client|visitor|recipient|customer|tour)?email(?:address)?|(?:customer|client|visitor|user|contact|tour)(?:mobile|phone)(?:number)?|手机号(?:码)?|电子邮箱|邮箱地址|authsessionid|clientdeviceid|share(?:url|link|id)|(?:signed|presigned|upload|download)(?:url|link)|privateurl|联系电话|联系方式|手机号|微信号)$')
     and normalized.k !~ '^(?:confirmed|approved|confirmation|consent|confirmtext|approval|checkedfinal|finalcheck|emergency|emergencyaction|unlockconfirm|auth|otp|pin|pass|clientapproved|execution|isapproved|isconfirmed|confirmedfinal|approvalaccepted|executionapproved|executionconfirmed|confirmexecution|finalacknowledgement|finalacknowledgment|finalack|(?:old|new|confirm|current|repeat|user|login|shared?|reset|verify|temp)pwd|(?:otp|verification|sms|mfa|oneuse)pin|(?:access|refresh|auth|identity|id|api|session)token(?:id|hash|key|data)?|clientauthorization|serviceaccountkey|connectionstring|dburl|databaseurl|credentials?|sessionid|session|accesscode|signedurl|signeduploadurl|apikeyhint|codeverifier|mfa|2fa|passwordhash)$|(?:final|cleanup|clean|purge|emergency|execute|approval|publish|delete|submit|unlock|lock|rollback|restore|revoke)(?:confirmed|confirmation|consent|approved|acknowledged|checked|approval|confirm|acknowledge)|(?:confirm|approved|final)(?:cleanup|clean|purge|emergency|execute|unlock|lock|rollback|restore|revoke)|(?:清理|紧急|回滚|解锁|授权|审批|同意)(?:确认|勾选)|确认(?:清理|紧急|回滚|解锁|审批)|(?:api|client|service|private|secret|auth|access|provider|signing|supabase|encryption)(?:key|credential|password|secret)|(?:短信|动态|安全|认证|校验)码|password|passwd|passcode|passphrase|verificationcode|verifycode|smscode|securitycode|authcode|captcha|onetimecode|phonecode|emailcode|twofactorcode|mfacode|2facode|otp(?:code|input|value)?$|apikey|privatekey|accesskey|secret|credential|cookie|authorization|authtoken|token(?:value|text|input)?$|sharepin|sharepwd|^pwd$|sessionkey|signingkey|authkey|accesscode|recoverycode|final(?:publish|delete|approve|submit)|(?:publish|delete|approve|approval|submit|execute)(?:confirm|checked|consent|acknowledg)|confirm(?:publish|delete|approv|submit|execute)|(?:发布|删除|批准|执行|提交)(?:确认|勾选)|确认(?:发布|删除|批准|执行|提交)|finalconsent|finalapproval|finalauth|finalconfirm|authorizechecked|authorised|isauthorized|authorized$|approvedforshare|confirmauthoriz|consentchecked|shareconsent|密码|口令|验证码|密钥|令牌|最终授权|授权勾选|授权确认|确认授权';
   return out_value;
 elsif jsonb_typeof(p_value)='string' and normalize(p_value#>>'{}',NFKC) ~* sensitive
    then return '"[REDACTED]"'::jsonb;
 end if;
 return p_value;
end $$;

revoke all on function private.workspace_clean(jsonb,int,boolean) from public,anon,authenticated,service_role;

-- Check only changed leaves of an accepted patch. Objects in array entries are
-- replacements, unlike sparse object patches handled by workspace_leaves.
create or replace function private.workspace_value_cleared(prior jsonb,following jsonb)
returns boolean language plpgsql immutable set search_path='' as $$
begin
 if prior is null or prior in ('null','""','[]','{}') then return false; end if;
 if following is null or following in ('null','""','[]','{}') then return true; end if;
 if jsonb_typeof(prior)='array' and jsonb_typeof(following)='array' then
   if jsonb_array_length(following)<jsonb_array_length(prior) then return true; end if;
   return exists(select from jsonb_array_elements(prior) with ordinality a
     join jsonb_array_elements(following) with ordinality b using (ordinality)
     where case when a.value<>b.value then private.workspace_value_cleared(a.value,b.value) else false end);
 elsif jsonb_typeof(prior)='object' and jsonb_typeof(following)='object' then
   return exists(select from jsonb_each(prior) a
     where case when a.value is distinct from following->a.key
       then private.workspace_value_cleared(a.value,following->a.key) else false end);
 end if;
 return false;
end $$;
revoke all on function private.workspace_value_cleared(jsonb,jsonb) from public,anon,authenticated,service_role;

-- The pre-clear checkpoint is a private version, never a new audit event.
-- Keep the original optimistic merge, replay, conflict and periodic snapshot rules.
create or replace function private.workspace_apply_patch(d private.workspace_drafts,p_patch jsonb,expected bigint,op uuid)
returns private.workspace_drafts language plpgsql security definer set search_path='' as $$
declare
 entry record; focus text[]; changed boolean:=false; conflicted boolean:=false; i int;
 original jsonb:=d.data; stamps jsonb:=d.field_versions; persisted boolean; clearing boolean:=false;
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
     if not clearing and (entry.val in ('null','""') or jsonb_typeof(entry.val)='array') then
       clearing:=private.workspace_value_cleared(original#>entry.path,entry.val);
     end if;
     d.data:=private.workspace_put(d.data,entry.path,entry.val);
     d.field_versions:=d.field_versions||jsonb_build_object(to_jsonb(entry.path)::text,d.version+1);
     changed:=true;
   end if;
 end loop;
 if changed or d.version=0 or conflicted then
   if octet_length(d.data::text)>2097152 then raise exception 'DRAFT_SIZE_LIMIT' using errcode='22023'; end if;
   if conflicted or clearing then
     perform private.workspace_snapshot((select w from private.workspace_drafts w where w.id=d.id),
       case when conflicted then 'before_conflict' else 'before_clear' end,d.owner_id);
   end if;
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
revoke all on function private.workspace_apply_patch(private.workspace_drafts,jsonb,bigint,uuid)
 from public,anon,authenticated,service_role;

-- One indexed keyset page across the caller's currently permitted modules.
-- No projections of form content, attachment names, storage paths or conflict values.
create index if not exists workspace_center_page
  on private.workspace_drafts(owner_id,status,updated_at desc,id desc);
create or replace function public.draft_center(p_input jsonb)
returns jsonb language plpgsql security definer stable set search_path='' as $$
declare
 actor uuid:=auth.uid(); result jsonb;
 state text:=p_input->>'status'; selected text:=p_input->>'module';
begin
 if actor is null or actor::text is distinct from lower(p_input->>'owner_id') or
   coalesce(nullif(current_setting('request.headers',true),'')::jsonb,'{}') ? 'x-colliers-impersonate-user'
   then return '{"error":"DRAFT_FORBIDDEN"}'::jsonb; end if;
 if state is null or state not in ('active','submitted','archived','discarded') or
    ((p_input->>'before' is null)<>(p_input->>'before_id' is null)) or
    (coalesce((p_input->>'conflicts')::boolean,false) and state<>'active') then
    return '{"error":"DRAFT_INVALID_INPUT"}'::jsonb;
 end if;
 select jsonb_build_object('drafts',coalesce(jsonb_agg(to_jsonb(page) order by page.updated_at desc,page.id desc),'[]'))
 into result from (
   select d.id,d.owner_id,d.organization_id,d.module,d.draft_id,d.status,d.version,d.updated_at,c.conflict_count
   from private.workspace_drafts d
   cross join lateral (select count(*) as conflict_count from private.workspace_draft_conflicts f
     where f.owner_id=actor and f.draft_pk=d.id and f.resolved_at is null) c
   where d.owner_id=actor and d.status=state and (selected is null or d.module=selected)
    and (p_input->>'before' is null or (d.updated_at,d.id)<((p_input->>'before')::timestamptz,(p_input->>'before_id')::uuid))
    and (not coalesce((p_input->>'conflicts')::boolean,false) or c.conflict_count>0)
    and private.workspace_allowed(d.module,d.organization_id) is true
   order by d.updated_at desc,d.id desc limit least(100,greatest(1,coalesce((p_input->>'limit')::int,30)))
 ) page;
 return result;
exception when data_exception then return '{"error":"DRAFT_INVALID_INPUT"}'::jsonb;
end $$;
revoke all on function public.draft_center(jsonb) from public,anon,authenticated,service_role;
grant execute on function public.draft_center(jsonb) to authenticated;

-- Minute buckets in a fixed 24-hour ring. Sharding keeps unrelated writers
-- off the same counter during reporting peaks. No raw event or content journal.
create table if not exists private.workspace_sync_minutes (
  slot integer not null, shard integer not null, minute timestamptz not null,
  saves bigint not null, saved bigint not null, elapsed_ms numeric not null,
  restores bigint not null, restored bigint not null, primary key(slot,shard)
);
create or replace trigger reject_impersonation_writes_v1
  before insert or update or delete or truncate on private.workspace_sync_minutes
  for each statement execute function private.reject_impersonation_writes_v1();
create table if not exists private.workspace_sync_issues (
  draft_pk uuid not null references private.workspace_drafts(id),
  kind text not null check(kind in ('sync','file','receipt')), reference uuid not null,
  first_seen timestamptz not null default clock_timestamp(), primary key(draft_pk,kind,reference)
);
create or replace trigger reject_impersonation_writes_v1
  before insert or update or delete or truncate on private.workspace_sync_issues
  for each statement execute function private.reject_impersonation_writes_v1();
-- A draft id can be reused. An inactive snapshot closes the previous cycle.
create index if not exists workspace_closed_cycles on private.workspace_draft_versions(draft_pk,created_at)
 where status<>'active';
alter table private.workspace_sync_minutes enable row level security;
alter table private.workspace_sync_issues enable row level security;
revoke all on private.workspace_sync_minutes,private.workspace_sync_issues from public,anon,authenticated,service_role;

-- Keep restart's optimistic concurrency and the original replay contract.
create or replace function private.workspace_restart(p_input jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid(); d private.workspace_drafts; input jsonb;
  op uuid:=(p_input->>'operation_id')::uuid; result jsonb;
begin
  if actor is null or actor is distinct from (p_input->>'owner_id')::uuid or
     private.workspace_allowed(p_input->>'module',p_input->>'organization_id') is not true then
    raise insufficient_privilege;
  end if;
  if octet_length(p_input::text)>2097152 then raise exception 'DRAFT_SIZE_LIMIT' using errcode='22023'; end if;
  if op is null or jsonb_typeof(p_input->'patch') is distinct from 'object'
    then raise invalid_parameter_value; end if;
  input:=private.workspace_clean(p_input);
  perform pg_advisory_xact_lock(71409,hashtext(actor::text||':'||op::text));
  if exists(select from private.workspace_draft_operations where actor_id=actor and operation_id=op) then
    return private.workspace_execute('save',input);
  end if;
  select * into d from private.workspace_drafts where owner_id=actor
    and organization_id=input->>'organization_id' and module=input->>'module' and draft_id=input->>'draft_id' for update;
  if not found or d.status='active' or d.version is distinct from (input->>'expected_version')::bigint
    or exists(select from private.workspace_draft_conflicts where draft_pk=d.id and resolved_at is null)
    then raise exception 'DRAFT_VERSION_CHANGED' using errcode='40001'; end if;
  perform private.workspace_snapshot(d,'before_restart',actor);
  update private.workspace_drafts set status='active',data='{}',field_versions=jsonb_build_object('[]',d.version+1)
    where id=d.id returning * into d;
  if not found or d.status<>'active' or d.data<>'{}' or d.version is distinct from (input->>'expected_version')::bigint then
    raise exception 'DRAFT_WRITE_UNCONFIRMED' using errcode='P0D01';
  end if;
  result:=private.workspace_execute('save',input);
  select * into d from private.workspace_drafts where id=d.id;
  if d.version is not distinct from (input->>'expected_version')::bigint then raise invalid_parameter_value; end if;
  perform private.workspace_snapshot(d,'restart',actor);
  perform private.workspace_audit('DRAFT_CREATE',actor,d.id,d.module,op,d.version);
  return result;
exception
  when insufficient_privilege then
    perform private.workspace_audit('DRAFT_PERMISSION_DENIED',actor,null,'drafts',null,null,'denied');
    return '{"error":"DRAFT_FORBIDDEN"}'::jsonb;
  when serialization_failure or data_exception then
    perform private.workspace_audit('DRAFT_SAVE_FAILED',actor,null,'drafts',null,null,'failed');
    return jsonb_build_object('error',case when sqlerrm ~ '^DRAFT_[A-Z_]+$' then sqlerrm else 'DRAFT_INVALID_INPUT' end);
end $$;

revoke all on function private.workspace_restart(jsonb) from public,anon,authenticated,service_role;

-- Record only outcomes the database can observe. The existing save and receipt
-- calls carry all signals. This code runs after their authorization and never
-- issues a second request or writes high-frequency events to the main audit.
create or replace function private.workspace_measured(p_action text,p_input jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 actor uuid:=auth.uid(); started timestamptz:=clock_timestamp(); result jsonb;
 bucket timestamptz; input jsonb; draft_pk_id uuid; ref uuid; succeeded boolean;
 saving boolean:=p_action in ('save','save_batch','restart');
 prior_lock text;
begin
 if p_action='restart' then result:=private.workspace_restart(p_input);
 else result:=private.workspace_api(p_action,p_input); end if;
 if actor is null or result->>'error'='DRAFT_FORBIDDEN' then return result; end if;
 succeeded:=not (result ? 'error');
 begin
   -- The edit is already verified. Statistics must not keep its transaction
   -- open behind schema maintenance or a contended counter row.
   prior_lock:=current_setting('lock_timeout');
   if prior_lock='0' or prior_lock::interval>interval '40 milliseconds' then
     perform set_config('lock_timeout','40ms',true);
   end if;
   lock table private.workspace_sync_issues in row exclusive mode nowait;
   if saving or p_action='restore' then
     lock table private.workspace_sync_minutes in row exclusive mode nowait;
     bucket:=date_trunc('minute',clock_timestamp());
     insert into private.workspace_sync_minutes as b(slot,shard,minute,saves,saved,elapsed_ms,restores,restored)
     values(floor(extract(epoch from bucket)/60)::bigint%1441,hashtext(actor::text)&63,bucket,
       saving::int,(saving and succeeded)::int,
       case when saving and succeeded then greatest(0,extract(epoch from clock_timestamp()-started)*1000) else 0 end,
       (not saving)::int,(not saving and succeeded)::int)
     on conflict(slot,shard) do update set
       minute=excluded.minute,
       saves=excluded.saves+case when b.minute=excluded.minute then b.saves else 0 end,
       saved=excluded.saved+case when b.minute=excluded.minute then b.saved else 0 end,
       elapsed_ms=excluded.elapsed_ms+case when b.minute=excluded.minute then b.elapsed_ms else 0 end,
       restores=excluded.restores+case when b.minute=excluded.minute then b.restores else 0 end,
       restored=excluded.restored+case when b.minute=excluded.minute then b.restored else 0 end
       where b.minute<=excluded.minute;
   end if;
   if p_action='restart' and succeeded and not coalesce((result->>'replayed')::boolean,false) then
     -- A replay of an older restart must never clear the current cycle's failures.
     delete from private.workspace_sync_issues i where i.draft_pk=(result->>'id')::uuid and i.first_seen<=started;
   elsif saving and succeeded then
     -- Remove a prior failure only for the same document after a later successful write.
     if p_action='save_batch' then
       delete from private.workspace_sync_issues i using jsonb_array_elements(result->'results') r
        where i.draft_pk=(r->>'id')::uuid and i.kind='sync' and i.first_seen<=started;
     else
       delete from private.workspace_sync_issues i where i.draft_pk=(result->>'id')::uuid and i.kind='sync'
        and i.first_seen<=started;
     end if;
   elsif (saving and not succeeded) or p_action in ('file_complete','submission_status') then
     for input in select value from jsonb_array_elements(
       case when p_action='save_batch' then p_input->'items' else jsonb_build_array(p_input) end) limit 32 loop
       select d.id into draft_pk_id from private.workspace_drafts d where d.owner_id=actor
         and d.organization_id=input->>'organization_id' and d.module=input->>'module'
         and d.draft_id=input->>'draft_id' and d.status='active';
       if not found then continue; end if;
       if saving then
         insert into private.workspace_sync_issues as previous(draft_pk,kind,reference) values(draft_pk_id,'sync',draft_pk_id)
           on conflict(draft_pk,kind,reference) do update set first_seen=excluded.first_seen
           where exists(select from private.workspace_draft_versions v where v.draft_pk=draft_pk_id
             and v.status<>'active' and v.created_at>=previous.first_seen);
       elsif p_action='file_complete' then
         ref:=(input->>'file_id')::uuid;
         if succeeded then
           delete from private.workspace_sync_issues i where i.draft_pk=draft_pk_id and i.kind='file' and i.reference=ref;
         elsif exists(select from private.workspace_draft_files f where f.id=ref and f.draft_pk=draft_pk_id
           and f.owner_id=actor and f.completed_at is null) then
           insert into private.workspace_sync_issues(draft_pk,kind,reference) values(draft_pk_id,'file',ref)
             on conflict do nothing;
         end if;
       elsif succeeded then
         ref:=(input->>'operation_id')::uuid;
         if (result->>'submitted')::boolean then
           delete from private.workspace_sync_issues i where i.draft_pk=draft_pk_id and i.kind='receipt' and i.reference=ref;
         else
           -- One outstanding observation per draft; any formal receipt closes
           -- the corresponding item even when the browser loses the response.
           delete from private.workspace_sync_issues i where i.draft_pk=draft_pk_id and i.kind='receipt' and i.reference<>ref;
           insert into private.workspace_sync_issues(draft_pk,kind,reference) values(draft_pk_id,'receipt',ref)
             on conflict do nothing;
         end if;
       end if;
     end loop;
   end if;
   perform set_config('lock_timeout',prior_lock,true);
 exception when others then
   -- The exception subtransaction also restores lock_timeout.
   -- Telemetry cannot change the outcome of an edit or of a receipt check.
   null;
 end;
 return result;
end $$;
revoke all on function private.workspace_measured(text,jsonb) from public,anon,authenticated,service_role;
do $$
declare action text;
begin
 foreach action in array array['save','save_batch','restart','restore','file_complete','submission_status'] loop
    execute format('create or replace function public.%I(p_input jsonb) returns jsonb language sql security definer set search_path=''''
       as %L','draft_'||action,format('select private.workspace_measured(%L,p_input)',action));
    execute format('revoke all on function public.%I(jsonb) from public,anon,authenticated,service_role','draft_'||action);
    execute format('grant execute on function public.%I(jsonb) to authenticated','draft_'||action);
 end loop;
end $$;

create or replace function private.workspace_safety()
returns jsonb language sql stable security definer set search_path='' as $$
 with totals as (
   select coalesce(sum(saves),0) as save_attempts,coalesce(sum(saved),0) as save_successes,
    round(sum(elapsed_ms)/nullif(sum(saved),0),1) as save_mean_ms,
    coalesce(sum(restores),0) as restore_attempts,coalesce(sum(restored),0) as restore_successes
   from private.workspace_sync_minutes where minute>date_trunc('minute',now())-interval '24 hours'
 ), issues as (
   select count(*) filter(where i.kind='sync' and i.first_seen<now()-interval '1 hour') as stale_sync,
     count(*) filter(where i.kind='file' and f.id is not null and f.completed_at is null) as failed_files,
     count(distinct i.draft_pk) filter(where i.kind='receipt' and r.operation_id is null) as pending_submissions
   from private.workspace_sync_issues i join private.workspace_drafts d on d.id=i.draft_pk and d.status='active'
   left join private.workspace_draft_files f on i.kind='file' and f.draft_pk=i.draft_pk and f.id=i.reference
   left join private.workspace_submission_receipts r on i.kind='receipt' and r.draft_pk=i.draft_pk
     and r.owner_id=d.owner_id and r.operation_id=i.reference
   where not exists(select from private.workspace_draft_versions v where v.draft_pk=d.id
     and v.status<>'active' and v.created_at>=coalesce(f.created_at,i.first_seen))
 ) select to_jsonb(totals)||to_jsonb(issues) from totals,issues
$$;
revoke all on function private.workspace_safety() from public,anon,authenticated,service_role;
-- Use the same enrichment and permissions as the existing Auth reader. Apply
-- both bounds before LIMIT so activity in later sessions cannot hide a match.
-- No authentication identifiers, raw error reasons or provider metadata are
-- returned. A time-window match is never described as proof of the same session.
create or replace function private.audit_auth_window(p_limit integer,p_offset integer,p_from timestamptz,
 p_user_id uuid,p_action text,p_exclude_admins boolean,p_to timestamptz)
 RETURNS TABLE(id uuid, created_at timestamp with time zone, user_id uuid, user_email text, action text, result text, ip_address text, user_agent text, auth_session_id uuid, metadata jsonb)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if (select auth.uid()) is null or (select private.is_admin()) is not true
      or coalesce(nullif(current_setting('request.headers',true),'')::jsonb,'{}') ? 'x-colliers-impersonate-user' then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  return query
  with parsed as (
    select
      a.id,
      a.created_at,
      a.ip_address::text as ip_address,
      a.payload::jsonb as payload,
      coalesce(
        a.payload::jsonb ->> 'user_id',
        a.payload::jsonb ->> 'actor_id',
        a.payload::jsonb #>> '{actor,id}',
        a.payload::jsonb #>> '{traits,user_id}'
      ) as user_id_text,
      coalesce(
        a.payload::jsonb ->> 'session_id',
        a.payload::jsonb #>> '{traits,session_id}'
      ) as session_id_text
    from auth.audit_log_entries a
    where (p_from is null or a.created_at >= p_from) and (p_to is null or a.created_at <= p_to)
  ), normalized as (
    select
      p.id,
      p.created_at,
      p.ip_address,
      p.payload,
      case
        when p.user_id_text ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
          then p.user_id_text::uuid
        else null
      end as user_id,
      case
        when p.session_id_text ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
          then p.session_id_text::uuid
        else null
      end as auth_session_id
    from parsed p
  )
  select
    n.id,
    n.created_at,
    n.user_id,
    private.workspace_clean(to_jsonb(coalesce(
      ur.email,
      n.payload ->> 'actor_username',
      n.payload #>> '{traits,email}'
    )),0,true)#>>'{}' as user_email,
    case when coalesce(n.payload ->> 'action', n.payload ->> 'action_type') ~ '^[A-Za-z_][A-Za-z0-9_.-]{0,63}$'
      then private.workspace_clean(to_jsonb(coalesce(n.payload ->> 'action', n.payload ->> 'action_type')),0,true)#>>'{}'
      else 'unknown' end as action,
    case
      when lower(coalesce(n.payload ->> 'result', n.payload #>> '{traits,result}', n.payload ->> 'status', n.payload #>> '{traits,status}', '')) in ('failed', 'failure', 'error', 'denied') then 'failed'
      when lower(coalesce(n.payload ->> 'result', n.payload #>> '{traits,result}', n.payload ->> 'status', n.payload #>> '{traits,status}', '')) in ('success', 'succeeded', 'ok') then 'success'
      when coalesce(n.payload ->> 'error', n.payload #>> '{traits,error}', n.payload #>> '{traits,reason}') is not null then 'failed'
      else null
    end as result,
    private.workspace_clean(to_jsonb(coalesce(
      nullif(n.ip_address, ''),
      live_session.ip_address,
      snapshot.auth_ip_address,
      snapshot.application_ip_address
    )),0,true)#>>'{}' as ip_address,
    private.workspace_clean(to_jsonb(left(coalesce(
      n.payload ->> 'user_agent',
      n.payload #>> '{traits,user_agent}',
      n.payload #>> '{traits,userAgent}',
      live_session.user_agent,
      snapshot.auth_user_agent,
      snapshot.application_user_agent
    ),500)),0,true)#>>'{}' as user_agent,
    null::uuid as auth_session_id,
    jsonb_strip_nulls(jsonb_build_object(
      'context_source', case
        when nullif(n.ip_address, '') is not null then 'auth_audit'
        when live_session.ip_address is not null then 'auth_session'
        when snapshot.auth_ip_address is not null then 'session_snapshot_auth'
        when snapshot.application_ip_address is not null then 'session_snapshot_application'
        else null
      end
    )) as metadata
  from normalized n
  left join public.user_roles ur on ur.user_id = n.user_id
  left join lateral (
    select
      s.id,
      nullif(s.ip::text, '') as ip_address,
      nullif(s.user_agent, '') as user_agent,
      s.created_at,
      s.updated_at
    from auth.sessions s
    where s.user_id = n.user_id
      and (
        (n.auth_session_id is not null and s.id = n.auth_session_id)
        or (
          n.auth_session_id is null
          and (
            abs(extract(epoch from (coalesce(s.updated_at, s.created_at) - n.created_at))) <= 600
            or s.created_at between n.created_at - interval '2 minutes' and n.created_at + interval '2 minutes'
          )
        )
      )
    order by
      case when n.auth_session_id is not null and s.id = n.auth_session_id then 0 else 1 end,
      least(
        abs(extract(epoch from (coalesce(s.updated_at, s.created_at) - n.created_at))),
        abs(extract(epoch from (s.created_at - n.created_at)))
      )
    limit 1
  ) live_session on true
  left join lateral (
    select c.*
    from public.auth_session_audit_context c
    where c.user_id = n.user_id
      and (
        (n.auth_session_id is not null and c.auth_session_id = n.auth_session_id)
        or (
          n.auth_session_id is null
          and c.first_seen_at <= n.created_at + interval '5 minutes'
          and c.last_seen_at between n.created_at - interval '7 days' and n.created_at + interval '7 days'
        )
      )
    order by
      case when n.auth_session_id is not null and c.auth_session_id = n.auth_session_id then 0 else 1 end,
      abs(extract(epoch from (c.last_seen_at - n.created_at)))
    limit 1
  ) snapshot on true
  where (p_from is null or n.created_at >= p_from)
    and (p_user_id is null or n.user_id = p_user_id)
    and (not coalesce(p_exclude_admins, false) or ur.role is distinct from 'admin')
    and (p_action is null or case when p_action = 'audit_failed_login'
      then private.is_failed_audit_login(n.payload)
      else coalesce(n.payload ->> 'action', n.payload ->> 'action_type', 'unknown') = p_action end)
  order by n.created_at desc, n.id desc
  limit greatest(1, least(coalesce(p_limit, 50), 100))
  offset greatest(0, coalesce(p_offset, 0));
end;
$function$;
revoke all on function private.audit_auth_window(integer,integer,timestamptz,uuid,text,boolean,timestamptz) from public,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.admin_get_auth_audit_logs(p_limit integer DEFAULT 50, p_offset integer DEFAULT 0, p_from timestamp with time zone DEFAULT NULL::timestamp with time zone, p_user_id uuid DEFAULT NULL::uuid, p_action text DEFAULT NULL::text, p_exclude_admins boolean DEFAULT false)
 RETURNS TABLE(id uuid, created_at timestamp with time zone, user_id uuid, user_email text, action text, result text, ip_address text, user_agent text, auth_session_id uuid, metadata jsonb)
 language sql security definer set search_path='' as $$
  select * from private.audit_auth_window(p_limit,p_offset,p_from,p_user_id,p_action,p_exclude_admins,null)
$$;
revoke all on function public.admin_get_auth_audit_logs(integer,integer,timestamptz,uuid,text,boolean) from public,anon;
grant execute on function public.admin_get_auth_audit_logs(integer,integer,timestamptz,uuid,text,boolean) to authenticated,service_role;

create or replace function public.admin_auth_timeline(p_user_id uuid,p_at timestamptz,p_limit integer,p_offset integer)
 RETURNS TABLE(id uuid, created_at timestamp with time zone, user_id uuid, user_email text, action text, result text, ip_address text, user_agent text, auth_session_id uuid, metadata jsonb)
 language plpgsql security definer set search_path='' as $$
begin
 if p_user_id is null or p_at is null or not isfinite(p_at) then raise invalid_parameter_value; end if;
 return query select * from private.audit_auth_window(p_limit,p_offset,p_at-interval '30 minutes',
    p_user_id,null,false,p_at+interval '30 minutes');
end $$;
revoke all on function public.admin_auth_timeline(uuid,timestamptz,integer,integer) from public,anon,service_role;
grant execute on function public.admin_auth_timeline(uuid,timestamptz,integer,integer) to authenticated;

-- Same permissions, audit window and sampling as the preceding health panel.
create or replace function public.admin_audit_health() returns jsonb
language plpgsql security definer set search_path='' as $$
declare result jsonb; auth_summary jsonb;
begin
 if (select auth.uid()) is null or (select private.is_admin()) is not true
    or coalesce(nullif(current_setting('request.headers',true),'')::jsonb,'{}') ? 'x-colliers-impersonate-user' then raise exception 'forbidden' using errcode='42501'; end if;
 insert into public.audit_storage_observations(day,bytes,estimated_rows)
 select (now() at time zone 'UTC')::date,pg_total_relation_size('public.audit_logs'),greatest(0,reltuples::bigint) from pg_class where oid='public.audit_logs'::regclass
 on conflict(day) do nothing;
 if to_regclass('auth.audit_log_entries') is not null then
   execute $query$with sample as (
    select payload::jsonb from auth.audit_log_entries where created_at>=now()-interval '15 minutes' order by created_at desc limit 1000
   ) select jsonb_build_object('window','latest_1000_within_15m','inspected',count(*),'failed_logins',count(*) filter(where private.is_failed_audit_login(payload))) from sample$query$ into auth_summary;
 end if;
 with recent as materialized (
   select action_type,user_id,actor_kind,request_source,occurred_at,created_at,target_table,target_id,
    coalesce(operation_id,details->>'operation_id') as op,
    case when action_type in ('ACCESS_DENIED','CLIENT_ACCESS_DENIED') then 'denied'
      when action_type='CLIENT_MUTATION_FAILED' then 'failed'
      when request_source='frontend' then 'observed'
      else coalesce(audit_outcome,case
        when details->>'blocked'='true' then 'denied'
        when error_message is not null or details->>'success'='false' or details->>'outcome' in ('failed','failure','error') then 'failed'
        else coalesce(details->>'business_outcome',details->>'outcome') end) end as outcome,
    action_type in ('DB_DELETE','DATA_DELETE','DELETE_PROJECT','OSS_BATCH_DELETE','OSS_DELETE','DELETE_FILE','DELETE_NOTICE',
     'DELETE_USER','BUILDING_DELETE','LEASE_TRANSACTION_DELETE','METRICS_DELETE','QUARTERLY_RECORD_DELETE',
     'PPT_TEAM_SLIDE_DELETE','PITCH_WORKSPACE_DELETE','DEV_PLAN_DELETE') as is_delete,
    action_type in ('EXPORT_DATA','EXPORT_LEASE_TRANSACTIONS','EXPORT_BACKUP','EXPORT_MAP_DATA','EXPORT_REPORT','EXPORT_TABLE',
     'EXPORT_CHART','EXPORT_BUILDING_COMPARISON','AUDIT_EXPORT','AI_AUDIT_EXPORT','OSS_FILE_DOWNLOAD',
     'SALES_MATERIAL_DOWNLOAD','BUILDING_PHOTO_DOWNLOAD','STACKING_PLAN_EXPORT','STACKING_PLAN_ORIGINAL_DOWNLOAD',
     'PPT_STUDIO_EXPORT','PITCH_EXPORT','RESEARCH_REPORT_EXPORT','AI_ARTIFACT_DOWNLOAD') as is_export
   from public.audit_logs where occurred_at>=now()-interval '24 hours' order by occurred_at desc,id desc limit 1000
 ), summary as (
   select count(*) as inspected,count(*) filter(where outcome in ('failed','partial')) as failures,
    count(*) filter(where actor_kind='unknown') as unknown_actors,
    count(*) filter(where outcome='denied') as denied,
    count(*) filter(where is_delete) as deletes,
    count(*) filter(where is_export) as exports,
    count(*) filter(where is_delete and occurred_at >= now()-interval '15 minutes') as recent_deletes,
    count(*) filter(where is_export and occurred_at >= now()-interval '15 minutes') as recent_exports,
    max(created_at) as last_write,percentile_cont(0.95) within group(order by greatest(0,extract(epoch from(created_at-occurred_at))*1000)) as lag_p95_ms
   from recent
 )
 select jsonb_build_object('window','latest_1000_within_24h','sampled_at',now(),'summary',to_jsonb(summary),
   'auth',auth_summary,
   'drafts',private.workspace_safety()||jsonb_build_object(
     'open_conflicts',(select count(*) from private.workspace_draft_conflicts c join private.workspace_drafts d
       on d.id=c.draft_pk and d.status='active' where c.resolved_at is null),
     'pending_files',(select count(*) from private.workspace_draft_files f join private.workspace_drafts d
       on d.id=f.draft_pk and d.status='active' where f.completed_at is null and f.created_at<now()-interval '1 hour'
       and not exists(select from private.workspace_sync_issues i where i.draft_pk=f.draft_pk and i.kind='file' and i.reference=f.id)
       and not exists(select from private.workspace_draft_versions v where v.draft_pk=f.draft_pk
         and v.status<>'active' and v.created_at>=f.created_at)),
     'denied_24h',(select count(*) from public.audit_logs where action_type='DRAFT_PERMISSION_DENIED' and occurred_at>=now()-interval '24 hours'),
     'failures_24h',(select count(*) from public.audit_logs where action_type='DRAFT_SAVE_FAILED' and occurred_at>=now()-interval '24 hours'),
     'admin_restores_24h',(select count(*) from public.audit_logs where action_type='DRAFT_ADMIN_RESTORE' and occurred_at>=now()-interval '24 hours')),
   'outbox',private.audit_outbox_health(),
   'repeated_operations',(select count(*) from (select action_type,target_table,target_id,user_id,op from recent where request_source<>'frontend' and op is not null and target_id is not null group by 1,2,3,4,5 having count(*)>1) duplicates),
   'permission_changes',(select count(*) from recent where action_type in ('CREATE_USER','UPDATE_USER','DELETE_USER','USER_PERMISSION_CHANGE','AUDIT_ACCESS_CHANGE','AI_GRANT_UPDATE')),
   'pending_sample',(select coalesce(jsonb_agg(to_jsonb(p)),'[]'::jsonb) from (select id,actor_id,action_type,target_table,target_id,created_at from public.audit_operation_receipts where state='pending' and created_at<now()-interval '5 minutes' order by created_at limit 20) p),
   'pending_operations',(select count(*) from public.audit_operation_receipts where state='pending' and created_at<now()-interval '5 minutes'),
   'storage_history',(select coalesce(jsonb_agg(to_jsonb(h) order by day),'[]'::jsonb) from (select day,bytes,estimated_rows,observed_at from public.audit_storage_observations order by day desc limit 30)h),
   'storage_bytes',pg_total_relation_size('public.audit_logs'),
   'outbox_storage_bytes',pg_total_relation_size('private.audit_outbox'),
   'estimated_rows',(select greatest(0,reltuples::bigint) from pg_class where oid='public.audit_logs'::regclass),
   'retention',(select to_jsonb(p) from public.audit_retention_policy p where id)) into result from summary;
 return result;
end $$;
revoke all on function public.admin_audit_health() from public,anon,service_role;
grant execute on function public.admin_audit_health() to authenticated;


-- Formal lock reasons are recorded only after the original business writer
-- succeeds. No modal state, confirmation text or draft is included.
create or replace function private.workspace_lock_audit(p_operation text,p_target text,p_reason text,p_count bigint)
returns void language plpgsql security definer set search_path='' as $$
declare op uuid:=gen_random_uuid();
begin
 if auth.uid() is null or private.is_admin() is not true or private.workspace_allowed('admin','colliers-china') is not true
   then raise insufficient_privilege; end if;
 if nullif(trim(p_reason),'') is null or length(p_reason)>500 or
    private.workspace_clean(to_jsonb(trim(p_reason))) is distinct from to_jsonb(trim(p_reason))
   then raise invalid_parameter_value; end if;
 perform private.audit_business_event(op::text,auth.uid()::text,jsonb_build_object('request_source','server_rpc','action_type','ADMIN_DATA_OPERATION',
   'module','admin','target_table','building_metrics','target_id',p_target,
   'object_type','building_metrics','object_id',p_target,'operation_id',op,'batch_id','tx:'||txid_current()::text,
   'details',jsonb_build_object('operation',p_operation,'reason',trim(p_reason),'affected_count',p_count,'outcome','success')));
end $$;
revoke all on function private.workspace_lock_audit(text,text,text,bigint) from public,anon,authenticated,service_role;

create or replace function public.lock_quarter_with_reason(p_year integer,p_quarter integer,p_reason text)
returns table(locked_count bigint) language plpgsql security definer set search_path='' as $$
begin
 if auth.uid() is null or private.is_admin() is not true or private.workspace_allowed('admin','colliers-china') is not true
   then raise insufficient_privilege; end if;
 select r.locked_count into locked_count from public.lock_quarter(p_year,p_quarter) r;
 perform private.workspace_lock_audit('lock_quarter',p_year::text||'Q'||p_quarter,p_reason,locked_count);
 return next;
end $$;
create or replace function public.unlock_quarter_with_reason(p_year integer,p_quarter integer,p_reason text)
returns table(unlocked_count bigint) language plpgsql security definer set search_path='' as $$
begin
 if auth.uid() is null or private.is_admin() is not true or private.workspace_allowed('admin','colliers-china') is not true
   then raise insufficient_privilege; end if;
 select r.unlocked_count into unlocked_count from public.unlock_quarter(p_year,p_quarter,p_reason) r;
 perform private.workspace_lock_audit('unlock_quarter',p_year::text||'Q'||p_quarter,p_reason,unlocked_count);
 return next;
end $$;
create or replace function public.unlock_row_with_reason(p_id bigint,p_reason text)
returns void language plpgsql security definer set search_path='' as $$
begin
 if auth.uid() is null or private.is_admin() is not true or private.workspace_allowed('admin','colliers-china') is not true
   then raise insufficient_privilege; end if;
 perform 1 from public.building_metrics where id=p_id for update;
 if not found then raise no_data_found; end if;
 perform public.unlock_row(p_id);
 perform private.workspace_lock_audit('unlock_row',p_id::text,p_reason,1);
end $$;
revoke all on function public.lock_quarter_with_reason(integer,integer,text),
 public.unlock_quarter_with_reason(integer,integer,text),public.unlock_row_with_reason(bigint,text)
 from public,anon,authenticated,service_role;
grant execute on function public.lock_quarter_with_reason(integer,integer,text),
 public.unlock_quarter_with_reason(integer,integer,text),public.unlock_row_with_reason(bigint,text)
 to authenticated;
-- One explicit resume resolves the current page under the same snapshot as
-- the existing trace review. Never page through a user's feedback in the browser.
create or replace function public.admin_ai_trace_draft_v1(
  p_feedback_id uuid,p_actor uuid,p_days integer,p_run_page integer,p_job_page integer
) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare target_page integer;
begin
 if auth.uid() is null or private.is_admin() is not true or private.workspace_allowed('admin','colliers-china') is not true
 then raise exception 'ACCESS_DENIED' using errcode='42501'; end if;
 perform private.require_assignment_admin_v1();
 select (select count(*) / 5 from private.ai_turn_feedback f
         where f.rating='needs_fix' and (p_actor is null or f.actor_id=p_actor)
           and (f.created_at,f.id) > (t.created_at,t.id))::integer into target_page
   from private.ai_turn_feedback t
   where t.id=p_feedback_id and t.rating='needs_fix' and (p_actor is null or t.actor_id=p_actor);
 if target_page is null then raise exception 'FEEDBACK_UNAVAILABLE' using errcode='P0002'; end if;
 return public.admin_ai_trace_review_v1(p_days,null::text,null::text,p_run_page,target_page,p_actor,p_job_page)
   || jsonb_build_object('feedback_page',target_page);
end $$;
revoke all on function public.admin_ai_trace_draft_v1(uuid,uuid,integer,integer,integer) from public,anon,service_role;
grant execute on function public.admin_ai_trace_draft_v1(uuid,uuid,integer,integer,integer) to authenticated;

-- Upload verification is a business precondition. Its account-scoped manifest
-- must be available even when audit receipt storage is down. Never store file
-- bytes, upload policies or signing material here. Existing UUIDs remain valid.
create table if not exists private.oss_upload_intents (
  id uuid primary key,
  actor_id uuid not null,
  target_id text not null check (length(btrim(target_id)) between 1 and 1024 and right(target_id,1) <> '/'),
  expected_bytes integer not null check (expected_bytes between 1 and 104857600),
  version_evidence boolean not null,
  created_at timestamptz not null default clock_timestamp(),
  confirmed_at timestamptz
);
create or replace trigger reject_impersonation_writes_v1
  before insert or update or delete or truncate on private.oss_upload_intents
  for each statement execute function private.reject_impersonation_writes_v1();
alter table private.oss_upload_intents enable row level security;
revoke all on private.oss_upload_intents from public, anon, authenticated, service_role;
create index if not exists oss_upload_intent_expiry on private.oss_upload_intents(created_at);

-- Per-worker path reservations belong to storage, not to the audit service.
-- No browser role can inspect object names or alter an active transfer.
create table if not exists public.oss_operation_claims (
  id uuid primary key,
  actor_id uuid not null,
  action_type text not null check (action_type in ('OSS_UPLOAD','OSS_MOVE','OSS_DELETE','OSS_CREATE_FOLDER')),
  target_table text not null default 'oss_objects' check (target_table='oss_objects'),
  target_id text not null check (length(target_id) between 1 and 1024),
  details jsonb not null,
  state text not null default 'pending' check (state in ('pending','failed','success')),
  created_at timestamptz not null default clock_timestamp()
);
create or replace trigger reject_impersonation_writes_v1
  before insert or update or delete or truncate on public.oss_operation_claims
  for each statement execute function private.reject_impersonation_writes_v1();
alter table public.oss_operation_claims enable row level security;
revoke all on public.oss_operation_claims from public,anon,authenticated,service_role;
grant select,insert,update(details,state) on public.oss_operation_claims to service_role;
do $$ begin
  if not exists(select from pg_policy where polrelid='public.oss_operation_claims'::regclass and polname='storage_workers') then
    create policy storage_workers on public.oss_operation_claims to service_role using (true) with check (true);
  end if;
end $$;
create index if not exists oss_pending_claims on public.oss_operation_claims(id) where state='pending';
create index if not exists oss_claim_retention on public.oss_operation_claims(created_at);

-- During a rolling deploy a worker on the previous release still presents
-- the receipt as its reservation. This bridge runs only for those old writes.
-- A new worker never needs to scan, update or wait for the audit table.
create or replace function private.oss_legacy_claim_v1() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if tg_op='INSERT' then
    if exists (
      select from public.oss_operation_claims c
      cross join lateral (values(c.target_id),(c.details->>'targetPath')) a(path)
      cross join lateral (values(new.target_id),(new.details->>'targetPath')) b(path)
      where c.state='pending' and c.details->>'reservation' is distinct from new.details->>'reservation'
        and (c.created_at >= clock_timestamp()-interval '15 minutes' or c.action_type='OSS_UPLOAD')
        and coalesce(c.details->>'upload_lease_until','') <> '0'
        and (a.path=b.path or right(a.path,1)='/' and starts_with(b.path,a.path)
             or right(b.path,1)='/' and starts_with(a.path,b.path))
    ) then raise lock_not_available; end if;
    insert into public.oss_operation_claims(id,actor_id,action_type,target_id,details,state,created_at)
    values(new.id,new.actor_id::uuid,new.action_type,new.target_id,new.details,new.state,new.created_at);
  else
    -- A stale old worker cannot revive a released upload or overwrite a
    -- renewal observed by a new worker during the release.
    update public.oss_operation_claims set state=new.state, details=details || new.details
     where id=new.id and state='pending' and (new.state <> 'pending' or
       (details->>'upload_lease_until') is not distinct from (old.details->>'upload_lease_until'));
    if not found and new.state='pending' then raise lock_not_available; end if;
  end if;
  return new;
end $$;
revoke all on function private.oss_legacy_claim_v1() from public,anon,authenticated,service_role;
create or replace trigger bridge_legacy_oss_claims after insert or update on public.audit_operation_receipts
  for each row when (new.target_table='oss_objects' and new.details ? 'reservation'
    and new.action_type in ('OSS_UPLOAD','OSS_MOVE','OSS_DELETE','OSS_CREATE_FOLDER'))
  execute function private.oss_legacy_claim_v1();

insert into public.oss_operation_claims(id,actor_id,action_type,target_id,details,state,created_at)
select id,actor_id::uuid,action_type,target_id,details,state,created_at from public.audit_operation_receipts
 where target_table='oss_objects' and state='pending' and details ? 'reservation'
   and action_type in ('OSS_UPLOAD','OSS_MOVE','OSS_DELETE','OSS_CREATE_FOLDER')
   and (created_at>=now()-interval '15 minutes' or action_type='OSS_UPLOAD')
   and pg_input_is_valid(actor_id,'uuid') and length(target_id) between 1 and 1024
on conflict(id) do nothing;

create or replace function public.oss_upload_prepare_v1(p_actor uuid, p_files jsonb)
returns integer language plpgsql security definer set search_path='' as $$
declare inserted integer;
begin
  if not exists(select from public.user_roles where user_id=p_actor and role='admin' and not is_offboarded)
    then raise insufficient_privilege; end if;
  if jsonb_typeof(p_files) is distinct from 'array' or jsonb_array_length(p_files) not between 1 and 100
    then raise invalid_parameter_value; end if;
  insert into private.oss_upload_intents(id,actor_id,target_id,expected_bytes,version_evidence)
    select f.id,p_actor,f.target_id,f.expected_bytes,f.version_evidence
      from jsonb_to_recordset(p_files) f(id uuid,target_id text,expected_bytes integer,version_evidence boolean);
  get diagnostics inserted = row_count;
  insert into public.oss_operation_claims(id,actor_id,action_type,target_id,details,created_at)
    select i.id,p_actor,'OSS_UPLOAD',i.target_id,jsonb_build_object(
             'expected_bytes',i.expected_bytes,'version_evidence',1,'reservation',f.reservation,
             'upload_expires_at',f.upload_expires_at),i.created_at
      from jsonb_to_recordset(p_files) f(id uuid,reservation uuid,upload_expires_at bigint)
      join private.oss_upload_intents i on i.id=f.id
     where f.reservation is not null and f.upload_expires_at is not null and i.version_evidence;

  -- Permits expire in ten minutes. Keep a month for interrupted transfers,
  -- retiring at most a small batch per new manifest without waiting on retries.
  begin
    delete from public.oss_operation_claims where id in (
      select id from public.oss_operation_claims
       where (action_type <> 'OSS_UPLOAD' and created_at < now()-interval '15 minutes')
          or (action_type='OSS_UPLOAD' and created_at < now()-interval '30 days'
             and coalesce(details->>'upload_lease_until','0')::bigint < extract(epoch from now())*1000)
       order by created_at limit 128 for update skip locked);
    delete from private.oss_upload_intents where id in (
      select id from private.oss_upload_intents
       where created_at < now()-interval '30 days'
       order by created_at limit 128 for update skip locked);
  exception when others then
    raise warning 'OSS manifest retention deferred (%)', sqlstate;
  end;
  return inserted;
end $$;

-- The server alone may confirm after checking object metadata. A lost HTTP
-- response can be replayed even after the confirmed file is renamed.
create or replace function public.oss_upload_lookup_v1(p_actor uuid,p_id uuid,p_confirm boolean default false)
returns jsonb language plpgsql security definer set search_path='' as $$
declare item private.oss_upload_intents; claim public.oss_operation_claims;
begin
  if not exists(select from public.user_roles where user_id=p_actor and role='admin' and not is_offboarded)
    then raise insufficient_privilege; end if;
  if p_confirm then
    update public.oss_operation_claims set state='success'
      where id=p_id and actor_id=p_actor and action_type='OSS_UPLOAD' and state='pending';
  end if;
  select * into claim from public.oss_operation_claims
    where id=p_id and actor_id=p_actor and action_type='OSS_UPLOAD';
  if p_confirm and claim.state is distinct from 'failed' then
    update private.oss_upload_intents set confirmed_at=clock_timestamp()
      where id=p_id and actor_id=p_actor and confirmed_at is null;
  end if;
  select * into item from private.oss_upload_intents where id=p_id and actor_id=p_actor;
  if not found then return case when claim.id is not null then to_jsonb(claim) end; end if;
  return jsonb_build_object(
    'id',item.id, 'actor_id',item.actor_id, 'target_id',item.target_id, 'created_at',item.created_at,
    'state',coalesce(claim.state,case when item.confirmed_at is null then 'pending' else 'success' end),
    'details',coalesce(claim.details,'{}'::jsonb) || jsonb_strip_nulls(jsonb_build_object('expected_bytes',item.expected_bytes,
      'version_evidence',case when item.version_evidence then 1 end)));
end $$;

revoke all on function public.oss_upload_prepare_v1(uuid,jsonb), public.oss_upload_lookup_v1(uuid,uuid,boolean)
  from public, anon, authenticated;
grant execute on function public.oss_upload_prepare_v1(uuid,jsonb), public.oss_upload_lookup_v1(uuid,uuid,boolean)
  to service_role;

commit;
