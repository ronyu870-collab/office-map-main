begin;
set local lock_timeout='75ms';
create schema if not exists private;

-- Preserve target_* and details for historical readers, including SubmissionManager.
-- New projections never infer an operator for an old row.
lock table public.audit_logs, public.quarterly_submission_provenance in access exclusive mode nowait;
alter table public.audit_logs
  add column if not exists object_type text,
  add column if not exists object_id text,
  add column if not exists object_name text,
  add column if not exists quarter text,
  add column if not exists batch_id text,
  add column if not exists operation_id text,
  add column if not exists on_behalf_of text,
  add column if not exists audit_source text,
  add column if not exists audit_tier text,
  add column if not exists audit_outcome text,
  add column if not exists evidence text,
  add column if not exists is_admin_override boolean;

-- Large-table indexes follow separately in 20261229011500.

-- The durable event key survives retries and worker restarts. No public read/write policy.
create table if not exists private.audit_outbox (
  event_id text primary key,
  tx_id bigint not null default txid_current(),
  actor_id text not null,
  actor_snapshot jsonb,
  payload jsonb not null check (jsonb_typeof(payload)='object'),
  occurred_at timestamptz not null default clock_timestamp(),
  available_at timestamptz not null default now(),
  attempts integer not null default 0,
  last_error text,
  processed_at timestamptz,
  dead_lettered_at timestamptz,
  compacted_at timestamptz,
  superseded_by text
);
create or replace trigger reject_impersonation_writes_v1
  before insert or update or delete or truncate on private.audit_outbox
  for each statement execute function private.reject_impersonation_writes_v1();
alter table private.audit_outbox enable row level security;
revoke all on private.audit_outbox from public,anon,authenticated,service_role;
create index if not exists audit_outbox_fresh on private.audit_outbox(available_at,event_id)
 where processed_at is null and dead_lettered_at is null and attempts=0;
create index if not exists audit_outbox_retry_due on private.audit_outbox(available_at,event_id)
 where processed_at is null and dead_lettered_at is null and attempts>0;
create index if not exists audit_outbox_tx on private.audit_outbox(tx_id,actor_id) where processed_at is null;
create index if not exists audit_outbox_compaction on private.audit_outbox(processed_at,event_id)
 where processed_at is not null and compacted_at is null and dead_lettered_at is null and superseded_by is null;

-- current_user is the definer, never use it as proof that the invoker is trusted.
-- Even a forged GUC from a user RPC cannot set a name, skip a trigger or override auth.uid().
create or replace function private.audit_trusted_session() returns boolean
language sql stable set search_path='' as $$
  select case coalesce(nullif(current_setting('role',true),''),'none')
    when 'service_role' then true
    when 'postgres' then true
    when 'none' then session_user in ('postgres','supabase_admin','service_role')
    else false end
$$;
create or replace function private.audit_context() returns jsonb
language sql stable set search_path='' as $$
 select case when private.audit_trusted_session() and auth.uid() is null then
   jsonb_strip_nulls(jsonb_build_object(
    'id',nullif(current_setting('app.audit_actor_id',true),''),
    'name',nullif(left(btrim(current_setting('app.audit_actor_name',true)),180),''),
    'role',nullif(left(current_setting('app.audit_actor_role',true),40),''),
    'kind',nullif(current_setting('app.audit_actor_kind',true),''),
    'source',nullif(current_setting('app.audit_source',true),''),
    'module',nullif(current_setting('app.audit_module',true),''),
    'batch_id',nullif(current_setting('app.audit_batch_id',true),''),
    'operation_id',nullif(current_setting('app.audit_operation_id',true),''),
    'on_behalf_of',nullif(current_setting('app.audit_on_behalf_of',true),''),
    'suppress',coalesce(current_setting('app.audit_suppress_row_trigger',true) in ('on','true','1'),false)))
 else '{}'::jsonb end
$$;

create or replace function private.audit_resolve_actor(p_id text, p_source text, p_context jsonb default '{}')
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare uid uuid; snapshot_name text; snapshot_role text; resolved boolean:=false;
  kind text:='unknown'; given_kind text:=p_context->>'kind';
begin
  if p_id ~* '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$' then
    uid:=p_id::uuid;
    select coalesce(nullif(btrim(r.chinese_name),''),nullif(btrim(r.full_name),''),nullif(btrim(r.email),''),
                    nullif(btrim(u.raw_user_meta_data->>'full_name'),''),nullif(btrim(u.email),'')),r.role
      into snapshot_name,snapshot_role
      from (select uid as id) a left join public.user_roles r on r.user_id=a.id
      left join auth.users u on u.id=a.id where r.user_id is not null or u.id is not null;
    resolved:=found;
  elsif position('@' in coalesce(p_id,''))>0 then
    select coalesce(nullif(btrim(r.chinese_name),''),nullif(btrim(r.full_name),''),nullif(btrim(r.email),''),
                    nullif(btrim(u.raw_user_meta_data->>'full_name'),''),u.email),r.role
    into snapshot_name,snapshot_role from auth.users u left join public.user_roles r on r.user_id=u.id
      where lower(r.email)=lower(p_id) or lower(u.email)=lower(p_id) order by (lower(r.email)=lower(p_id)) desc nulls last,u.id limit 1;
    resolved:=found;
  end if;
  if resolved or (uid is not null and auth.uid()=uid) then
    kind:='user';
    snapshot_name:=coalesce(snapshot_name,p_context->>'name','用户 · '||left(p_id,8));
  elsif given_kind in ('tool','system','user') and (p_context->>'id'=p_id or (given_kind='tool' and p_id='authorized-tool') or (given_kind='system' and p_id='system')) and p_id<>'unknown' then
    kind:=given_kind;
    snapshot_name:=coalesce(p_context->>'name',case kind when 'system' then '系统任务' when 'tool' then '授权工具' else '用户' end||' · '||left(p_id,8));
    snapshot_role:=p_context->>'role';
  elsif p_id='system' then kind:='system'; snapshot_name:='系统任务';
  elsif p_id='codex' then kind:='tool'; snapshot_name:='Codex（工具执行）';
  elsif p_source in ('server','chatgpt_mcp','authorized_tool') and p_id in
       ('chatgpt','tool:chatgpt_submarket_research','assistant:authorized-auto-publication') then
    kind:='tool';
    snapshot_name:=case p_id when 'chatgpt' then 'ChatGPT（工具执行）'
      when 'tool:chatgpt_submarket_research' then 'ChatGPT（子市场研究）' else 'AI 助手（资料发布）' end;
  end if;
  return jsonb_strip_nulls(jsonb_build_object('kind',kind,'name',snapshot_name,'role',snapshot_role));
end $$;

create or replace function private.audit_quarter(y text,q text) returns text
language sql immutable set search_path='' as $$
 select case when y ~ '^[12][0-9]{3}$' and upper(btrim(q)) ~ '^Q?[1-4]$'
        then y||' Q'||right(btrim(q),1) end
$$;

-- Safe storage boundary for JSON at every nesting level. Arrays retain element order.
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
     and normalized.k !~ '(password|passwd|passcode|passphrase|verificationcode|verifycode|smscode|securitycode|authcode|captcha|onetimecode|phonecode|emailcode|twofactorcode|mfacode|2facode|otp(?:code|input|value)?$|apikey|privatekey|accesskey|secret|credential|cookie|authorization|authtoken|token(?:value|text|input)?$|sharepin|sharepwd|^pwd$|sessionkey|signingkey|authkey|accesscode|recoverycode|finalconsent|finalapproval|finalauth|finalconfirm|authorizechecked|authorised|isauthorized|authorized$|approvedforshare|confirmauthoriz|consentchecked|shareconsent|密码|口令|验证码|密钥|令牌|最终授权|授权勾选|授权确认|确认授权)';
   return out_value;
 elsif jsonb_typeof(p_value)='string' and normalize(p_value#>>'{}',NFKC) ~* sensitive
    then return '"[REDACTED]"'::jsonb;
 end if;
 return p_value;
end $$;

-- One deferred set-based lookup for the whole transaction. Names are frozen before commit,
-- so renaming a building or removing an account while the worker is offline cannot relabel history.
create or replace function private.freeze_audit_outbox() returns trigger
language plpgsql security definer set search_path='' set lock_timeout='40ms' as $$
begin
 if current_setting('app.audit_freeze_pending',true) is distinct from 'on' then return null; end if;
 -- Clear before the savepoint. One failed lookup must not be retried by
 -- every deferred row in a large transaction. Unresolved events are delivered
 -- with their original ID and unknown label, never a later owner's name.
 perform set_config('app.audit_freeze_pending','off',true);
 begin
 lock table public.user_roles,auth.users,public.buildings,public.future_supplies in access share mode nowait;
 with pending as materialized (
    select event_id,actor_id,payload,payload->'context' ctx,payload->>'request_source' source,
      payload->>'object_type' kind,payload->>'object_id' oid
    from private.audit_outbox where tx_id=txid_current() and processed_at is null and actor_snapshot is null
 ), actors as materialized (
    select actor_id,source,ctx,private.audit_resolve_actor(actor_id,source,ctx) snapshot
    from (select distinct actor_id,source,ctx from pending) a
 ), objects as materialized (
    select d.kind,d.oid,coalesce(b.name,f.name) label
    from (select distinct kind,oid,case when oid ~* '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$' then oid::uuid end uid
      from pending where kind in ('building','future_supply')) d
    left join public.buildings b on d.kind='building' and b.id=d.uid
    left join public.future_supplies f on d.kind='future_supply' and f.id=d.uid
 )
 update private.audit_outbox o set actor_snapshot=a.snapshot,
   payload=(p.payload-'context')||jsonb_strip_nulls(jsonb_build_object('object_name',coalesce(nullif(p.payload->>'object_name',''),obj.label)))
 from pending p join actors a on a.actor_id=p.actor_id and a.source is not distinct from p.source and a.ctx is not distinct from p.ctx
 left join objects obj on obj.kind=p.kind and obj.oid=p.oid
 where o.event_id=p.event_id;
 exception when others then
   raise log 'Audit enrichment unavailable (%)',sqlstate;
 end;
 return null;
end $$;
create or replace function private.mark_audit_pending() returns trigger
language plpgsql set search_path='' as $$
begin
 perform set_config('app.audit_freeze_pending','on',true);
 return new;
exception when others then
 raise log 'Audit enrichment scheduling unavailable (%)',sqlstate;
 return new;
end $$;
drop trigger if exists audit_outbox_mark on private.audit_outbox;
create trigger audit_outbox_mark before insert on private.audit_outbox for each row execute function private.mark_audit_pending();
drop trigger if exists audit_outbox_freeze on private.audit_outbox;
create constraint trigger audit_outbox_freeze after insert on private.audit_outbox
deferrable initially deferred for each row execute function private.freeze_audit_outbox();

-- Only for side effects of ordinary business actions. Never use this path to
-- authorize an account change, impersonation, backup or protected file delivery.
-- A busy queue must not put a business writer behind a maintenance lock. On
-- failure try the historical destination, under the same redaction trigger.
create or replace function private.audit_business_event(p_event text,p_actor text,payload jsonb)
returns void language plpgsql security definer set search_path='' set lock_timeout='40ms' as $$
begin
 begin
   lock table private.audit_outbox in row exclusive mode nowait;
   insert into private.audit_outbox(event_id,actor_id,payload) values(p_event,p_actor,payload);
   if found then return; end if;
 exception when others then
   raise log 'Ordinary audit queue unavailable (%)',sqlstate;
 end;
 begin
   lock table public.audit_logs in row exclusive mode nowait;
   insert into public.audit_logs(event_id,user_id,occurred_at,action_type,request_source,module,target_table,target_id,
     target_name,old_values,new_values,details,object_type,object_id,object_name,quarter,batch_id,operation_id,
     on_behalf_of,audit_source,audit_tier)
   values(p_event,p_actor,clock_timestamp(),payload->>'action_type',payload->>'request_source',payload->>'module',
     payload->>'target_table',payload->>'target_id',payload->>'object_name',nullif(payload->'old_values','null'),
     nullif(payload->'new_values','null'),payload->'details',payload->>'object_type',payload->>'object_id',
     payload->>'object_name',payload->>'quarter',payload->>'batch_id',payload->>'operation_id',
     payload->>'on_behalf_of',payload->>'audit_source',payload->>'audit_tier');
   if not found then raise log 'Ordinary audit fallback not recorded'; end if;
 exception when others then
   -- No user data or error text in server diagnostics.
   raise log 'Ordinary audit fallback unavailable (%)',sqlstate;
 end;
end $$;
revoke all on function private.audit_business_event(text,text,jsonb) from public,anon,authenticated,service_role;

create or replace function private.audit_critical_business_change() returns trigger
language plpgsql security definer set search_path='' set lock_timeout='40ms' as $$
declare before_row jsonb:='{}'; after_row jsonb:='{}'; row_data jsonb;
  before_diff jsonb:='{}'; after_diff jsonb:='{}'; k text; action text;
  ctx jsonb; actor text; batch text; source_name text;
  business_type text; business_id text; business_name text; record_id text;
  event_module text; y text; q text;
begin
 ctx:=private.audit_context();
 if (ctx->>'suppress')::boolean is true then return coalesce(new,old); end if;
 if tg_op<>'INSERT' then before_row:=to_jsonb(old); end if;
 if tg_op<>'DELETE' then after_row:=to_jsonb(new); end if;
 row_data:=before_row||after_row;
 if tg_op='UPDATE' and tg_table_name='buildings' and
    (before_row->'name' is distinct from after_row->'name' or before_row->'former_names' is distinct from after_row->'former_names')
    and exists(select from pg_trigger where tgrelid=tg_relid and tgname='buildings_finish_identity_update' and tgenabled in ('O','A'))
 then return new; end if;
 foreach k in array tg_argv[0]::text[] loop
   if coalesce(before_row->k,'null'::jsonb) is distinct from coalesce(after_row->k,'null'::jsonb) then
     before_diff:=before_diff||jsonb_build_object(k,before_row->k);
     after_diff:=after_diff||jsonb_build_object(k,after_row->k);
   end if;
 end loop;
 if tg_op='UPDATE' and tg_table_name='future_supplies' and pg_trigger_depth()>1
   and to_regprocedure('private.finish_building_identity_update()') is not null and coalesce(after_row->>'building_id','')<>'' then
   before_diff:=before_diff-'name'; after_diff:=after_diff-'name';
 end if;
 if tg_op='UPDATE' and after_diff='{}' then return new; end if;
 actor:=coalesce(auth.uid()::text,ctx->>'id',case ctx->>'kind' when 'system' then 'system' when 'tool' then 'authorized-tool' end,'unknown');
 batch:=coalesce(ctx->>'batch_id',ctx->>'operation_id','tx:'||txid_current()::text);
 record_id:=coalesce(row_data->>'id',row_data->>'key',row_data->>'user_id',row_data->>'building_id');
 y:=coalesce(row_data->>'record_year',row_data->>'transaction_year',row_data->>'delivery_year',row_data->>'launch_year');
 q:=coalesce(row_data->>'record_quarter',row_data->>'transaction_quarter',row_data->>'delivery_quarter',row_data->>'launch_quarter');
 action:=case tg_table_name
   when 'user_roles' then 'USER_PERMISSION_CHANGE' when 'app_settings' then 'CONFIG_CHANGE'
   when 'building_metrics' then 'METRICS_'||tg_op when 'lease_transactions' then 'LEASE_TRANSACTION_'||tg_op
   when 'buildings' then 'BUILDING_'||tg_op when 'quarterly_submissions' then 'QUARTERLY_RECORD_'||tg_op
   when 'future_supply_submissions' then 'QUARTERLY_RECORD_'||tg_op else 'ADMIN_FIELD_CHANGE' end;
 business_type:=case
   when tg_table_name in ('future_supplies','future_supply_submissions','future_supply_assignments') then 'future_supply'
   when tg_table_name='lease_transactions' then 'lease_transaction'
   when tg_table_name='buildings' or row_data ? 'building_id' then 'building'
   when tg_table_name='user_roles' then 'user' else tg_table_name end;
 business_id:=coalesce(case business_type when 'future_supply' then row_data->>'future_supply_id'
   when 'building' then row_data->>'building_id' when 'lease_transaction' then row_data->>'family_id' end,record_id);
 business_name:=case when tg_table_name='lease_transactions' then
   nullif(concat_ws(' · ',nullif(row_data->>'company',''),nullif(row_data->>'new_building','')),'')
   when tg_table_name='user_roles' then coalesce(row_data->>'chinese_name',row_data->>'full_name')
   else coalesce(row_data->>'name',row_data->>'title',row_data->>'project_name') end;
 event_module:=coalesce(ctx->>'module',case
   when tg_table_name in ('quarterly_submissions','future_supply_submissions','building_metrics') then 'update'
   when tg_table_name='lease_transactions' then 'lease-submission'
   when tg_table_name in ('buildings','building_current_data','building_display_overrides','building_brochure_data') then 'buildings'
   when tg_table_name='future_supplies' then 'future-supply'
   when tg_table_name in ('building_assignments','future_supply_assignments') then 'assignments'
   when tg_table_name='notices' then 'notice' when tg_table_name='changelog' then 'changelog'
   when tg_table_name='user_roles' then 'users' when tg_table_name='app_settings' then 'settings'
   else tg_table_name end);
 source_name:=coalesce(ctx->>'source',case
   when ctx->>'kind'='system' or actor='system' then 'system_task'
   when ctx->>'kind'='tool' or actor='codex' then 'authorized_tool'
   when auth.uid() is not null and tg_table_name in ('quarterly_submissions','future_supply_submissions','lease_transactions') then 'web_submission'
   when auth.uid() is not null then 'web_edit' else 'database' end);
 perform private.audit_business_event(gen_random_uuid()::text,actor,jsonb_build_object(
   'context',ctx,'action_type',action,'request_source','database_trigger','module',event_module,
   'target_table',tg_table_name,'target_id',record_id,'object_type',business_type,'object_id',business_id,
   'object_name',private.workspace_clean(to_jsonb(business_name)),'quarter',private.audit_quarter(y,q),'audit_source',source_name,
   'batch_id',batch,'operation_id',coalesce(ctx->>'operation_id',batch),'on_behalf_of',ctx->>'on_behalf_of',
   'audit_tier','A','old_values',private.workspace_clean(before_diff,0,true),'new_values',private.workspace_clean(after_diff,0,true),
   'details',jsonb_strip_nulls(jsonb_build_object('schema_version',4,'outcome','success','evidence','server_authoritative',
     'record_id',record_id,'building_id',row_data->>'building_id','future_supply_id',row_data->>'future_supply_id',
     'record_year',row_data->'record_year','record_quarter',row_data->'record_quarter',
     'change_count',(select count(*) from jsonb_object_keys(after_diff))))));
 return coalesce(new,old);
exception when others then
 -- Also isolate malformed optional metadata before it reaches the queue.
 raise log 'Audit row projection unavailable (%)',sqlstate;
 return coalesce(new,old);
end $$;

-- Provenance is inserted after both entry types, with the real request ID and exact record IDs.
create or replace function private.audit_quarterly_request() returns trigger
language plpgsql security definer set search_path='' set lock_timeout='40ms' as $$
begin
 lock table private.audit_outbox in row exclusive mode nowait;
 update private.audit_outbox o set payload=o.payload||jsonb_build_object(
   'operation_id',r.request_id::text,'batch_id',r.request_id::text,'audit_source','web_submission')
 from added r where o.tx_id=txid_current() and o.processed_at is null and o.actor_id=r.user_id::text
   and o.payload->>'target_table'=case r.entity_kind when 'regular' then 'quarterly_submissions' else 'future_supply_submissions' end
   and o.payload->>'target_id'=r.submission_id::text and o.payload->>'object_id'=r.entity_id::text;
 return null;
exception when others then
 raise log 'Audit request attribution unavailable (%)',sqlstate;
 return null;
end $$;
drop trigger if exists audit_link_quarterly_request on public.quarterly_submission_provenance;
create trigger audit_link_quarterly_request after insert on public.quarterly_submission_provenance
referencing new table as added for each statement execute function private.audit_quarterly_request();

-- BEFORE INSERT triggers run in name order. The impersonation validator
-- must verify the original linkage BEFORE the snapshot sanitizes the payload.
-- Keep the existing trigger's function, role, enabled state and privileges.
do $order$
begin
  if exists(select from pg_trigger where tgrelid='public.audit_logs'::regclass
    and tgname='audit_logs_snapshot_actor' and tgfoid='private.snapshot_audit_actor()'::regprocedure)
    and exists(select from pg_trigger where tgrelid='public.audit_logs'::regclass
    and tgname='validate_impersonation_receipt_v1' and tgenabled in ('O','A')) then
    alter trigger audit_logs_snapshot_actor on public.audit_logs rename to workspace_audit_snapshot_actor;
  end if;
end $order$;

-- Normalize authoritative events from existing RPCs as well as worker deliveries.
create or replace function private.snapshot_audit_actor() returns trigger
language plpgsql security definer set search_path='' set lock_timeout='40ms' as $$
declare ctx jsonb; identity_snapshot jsonb; d jsonb;
  actor uuid;
  via_worker boolean:=private.audit_trusted_session() and current_setting('app.audit_flushing',true)='on';
  front boolean:=coalesce(new.request_source='frontend',false); rec text; y text; q text;
begin
 d:=case when jsonb_typeof(new.details)='object' then new.details else '{}'::jsonb end;
 begin
   actor:=auth.uid();
   ctx:=private.audit_context();
 exception when invalid_text_representation then
   -- A bad legacy identity is never entitled to a trusted delivery receipt.
   if d->>'_delivery'='audit_outbox' then raise; end if;
   actor:=null;
   ctx:='{}';
 end;
 new.target_name:=private.workspace_clean(to_jsonb(new.target_name))#>>'{}';
 new.object_name:=private.workspace_clean(to_jsonb(new.object_name))#>>'{}';
 new.error_message:=private.workspace_clean(to_jsonb(new.error_message))#>>'{}';
 if coalesce(new.action_type,'') ~* '^(DRAFT_|QUARTERLY_BACKFILL_DRAFT$)' or coalesce(new.target_table,'') ~* '(^|_)draft(s|_|$)' then
   new.old_values:=null; new.new_values:=null; new.error_message:=null;
   new.object_name:='工作草稿'; new.target_name:='工作草稿';
   d:=jsonb_strip_nulls(jsonb_build_object(
      'version',case when jsonb_typeof(d->'version')='number' then d->'version' end,
      'operation_id',case when d->>'operation_id' ~* '^[a-f0-9-]{36}$' then d->>'operation_id' end,
      'outcome',case when d->>'outcome' in ('success','partial','failed','denied') then d->>'outcome' end,
      '_delivery',case when d->>'_delivery'='audit_outbox' then 'audit_outbox' end));
   -- Preserve the report editor's typed change indicators only. No title,
   -- commentary, cover location or snapshot payload can enter the audit log.
   if new.action_type='QUARTERLY_RESEARCH_DRAFT_CHANGE' and new.request_source='server'
      and new.target_table='quarterly_research_drafts' then
     d:=d||jsonb_strip_nulls(jsonb_build_object(
       'operation',case when new.details->>'operation' in ('INSERT','UPDATE') then new.details->>'operation' end,
       'quarter_key',case when new.details->>'quarter_key' ~ '^[0-9]{4}Q[1-4]$' then new.details->>'quarter_key' end,
       'updated_at',case when new.details->>'updated_at' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T'
         and pg_input_is_valid(new.details->>'updated_at','timestamptz') then (new.details->>'updated_at')::timestamptz end,
       'source_snapshot_before',case when pg_input_is_valid(new.details->>'source_snapshot_before','uuid')
         then (new.details->>'source_snapshot_before')::uuid end,
       'source_snapshot_after',case when pg_input_is_valid(new.details->>'source_snapshot_after','uuid')
         then (new.details->>'source_snapshot_after')::uuid end,
       'editorial_changed',case when jsonb_typeof(new.details->'editorial_changed')='boolean' then new.details->'editorial_changed' end,
       'cover_changed',case when jsonb_typeof(new.details->'cover_changed')='boolean' then new.details->'cover_changed' end,
       'data_changed',case when jsonb_typeof(new.details->'data_changed')='boolean' then new.details->'data_changed' end));
   end if;
 elsif not coalesce(via_worker,false) then
   d:=private.workspace_clean(d,0,true);
   new.old_values:=private.workspace_clean(new.old_values,0,true);
   new.new_values:=private.workspace_clean(new.new_values,0,true);
 end if;
 if not coalesce(via_worker,false) then
   -- Only a trusted service insert can request a receipt. The REST endpoint and its
   -- minimal-return contract stay backward compatible if the application rolls back.
   if new.request_source='server' and d->>'_delivery'='audit_outbox' and private.audit_trusted_session()
      and actor is null then
     -- Protected deliveries must still fail closed (including a suppressed insert).
     lock table private.audit_outbox in row exclusive mode nowait;
     new.event_id:=coalesce(new.event_id,gen_random_uuid()::text);
     insert into private.audit_outbox(event_id,actor_id,payload,occurred_at)
       values(new.event_id,new.user_id,jsonb_build_object(
         'action_type',new.action_type,'request_source','server','module',new.module,'target_table',new.target_table,
         'target_id',new.target_id,'target_name',new.target_name,'object_name',new.target_name,
         'object_id',new.target_id,'object_type',new.target_table,'auth_session_id',new.auth_session_id,
         'details',private.workspace_clean(d-'_delivery',0,true),'audit_tier','A','context',ctx),
         coalesce(new.occurred_at,clock_timestamp())) on conflict(event_id) do nothing;
     if not found and not exists(select from private.audit_outbox q where q.event_id=new.event_id
         and q.actor_id=new.user_id and q.payload->>'action_type'=new.action_type
         and q.payload->>'target_table' is not distinct from new.target_table
         and q.payload->>'target_id' is not distinct from new.target_id) then
       raise exception 'AUDIT_RECEIPT_MISSING';
     end if;
     return null;
   end if;
   -- A forced logout can be initiated by a different administrator. The
   -- already-validated start/end pair belongs to the original simulation.
   if new.request_source='server' and new.action_type in ('impersonate_start','impersonate_end')
       and pg_trigger_depth() in (2,3) and new.event_id=new.action_type||':'||(new.details->>'session_id')
       and pg_input_is_valid(new.details->>'session_id','uuid') then
     -- This is the non-authenticating simulation key already present in
     -- event_id, not the Auth login. Keep the original join for audit pairs.
     d:=jsonb_strip_nulls(jsonb_build_object(
       'admin_user_id',new.user_id,'target_user_id',new.target_id,
       'timestamp',d->'timestamp','expires_at',d->'expires_at','reason',d->'reason',
       'session_id',(new.details->>'session_id')::uuid,
       'previous_session_id',case when pg_input_is_valid(new.details->>'previous_session_id','uuid')
         then (new.details->>'previous_session_id')::uuid end));
   elsif not front then
     new.user_id:=coalesce(actor::text,ctx->>'id',new.user_id);
   end if;
   if new.action_type='ADMIN_QUARTERLY_OVERRIDE' and new.request_source='server_rpc'
     and d->>'actual_operator_id'=new.user_id and nullif(d->>'actual_operator_name','') is not null then
     -- The protected RPC has already resolved its administrator once for the whole batch.
     identity_snapshot:=jsonb_build_object('kind','user','name',d->>'actual_operator_name','role','admin');
   else
     begin
       lock table public.user_roles,auth.users in access share mode nowait;
       identity_snapshot:=private.audit_resolve_actor(new.user_id,new.request_source,ctx);
     exception when others then
       identity_snapshot:='{"kind":"unknown"}'::jsonb;
     end;
   end if;
   new.actor_kind:=identity_snapshot->>'kind';
   new.actor_name:=identity_snapshot->>'name';
   new.actor_role:=identity_snapshot->>'role';
   if not front then
     new.module:=coalesce(ctx->>'module',new.module);
     new.audit_source:=coalesce(ctx->>'source',new.audit_source);
     new.batch_id:=coalesce(ctx->>'batch_id',new.batch_id);
     new.operation_id:=coalesce(ctx->>'operation_id',new.operation_id);
     new.on_behalf_of:=coalesce(ctx->>'on_behalf_of',new.on_behalf_of);
   end if;
 end if;
 if front then
   new.audit_source:='web_client'; new.on_behalf_of:=null; new.is_admin_override:=false;
   new.batch_id:=null; new.operation_id:=null;
 end if;
 new.evidence:=case when front then 'client_observed' else 'server_authoritative' end;
 new.is_admin_override:=coalesce(new.is_admin_override,new.action_type in ('ADMIN_QUARTERLY_OVERRIDE','DRAFT_ADMIN_RESTORE') or d->>'is_admin_override'='true',false);
 new.audit_source:=coalesce(new.audit_source,case
   when new.actor_kind='tool' then 'authorized_tool' when new.actor_kind='system' then 'system_task'
   when new.action_type like 'QUARTERLY_BACKFILL%' then 'historical_backfill'
   when new.is_admin_override then 'admin_override' when new.action_type like '%IMPORT%' then 'bulk_import'
   when new.action_type like 'LEASE_TRANSACTION_%' then 'web_submission'
   else coalesce(new.request_source,'server') end);
 if new.is_admin_override then new.on_behalf_of:=coalesce(new.on_behalf_of,d->>'owner_user_id',d->>'submitter_id',d->>'original_submitter_id'); end if;
 if new.action_type in ('QUARTERLY_BACKFILL','QUARTERLY_BACKFILL_SYNC') and not front then
   new.batch_id:=new.target_id;
   -- The old backfill RPC also uses submission_source=admin_override. Preserve its per-object diffs.
   begin
   lock table private.audit_outbox in row exclusive mode nowait;
   update private.audit_outbox o set payload=o.payload||jsonb_build_object(
     'audit_source','historical_backfill','module','update','batch_id',new.target_id,'operation_id',new.target_id)
   where o.tx_id=txid_current() and o.actor_id=new.user_id and o.processed_at is null
     and exists(select from jsonb_array_elements(case when jsonb_typeof(d->'saved')='array' then d->'saved' else '[]'::jsonb end) s where s->>'building'=o.payload->>'object_id'
       and ((o.payload->>'target_table'='quarterly_submissions' and s->>'submission'=o.payload->>'target_id')
        or (new.action_type='QUARTERLY_BACKFILL_SYNC' and o.payload->>'target_table'='building_metrics')));
   exception when others then
     raise log 'Backfill audit attribution unavailable (%)',sqlstate;
   end;
 end if;
 if new.action_type='ADMIN_QUARTERLY_OVERRIDE' and new.request_source='server_rpc' then
   new.event_id:=coalesce(new.event_id,gen_random_uuid()::text);
   begin
   lock table private.audit_outbox in row exclusive mode nowait;
   update private.audit_outbox o set processed_at=clock_timestamp(),superseded_by=new.event_id
   where o.tx_id=txid_current() and o.actor_id=new.user_id and o.processed_at is null
     and o.payload->>'target_table'=new.target_table and o.payload->>'object_id'=new.target_id
     and o.payload->>'target_id'=new.new_values->>'id' and o.payload->>'action_type'='QUARTERLY_RECORD_INSERT';
   exception when others then
     raise log 'Override audit attribution unavailable (%)',sqlstate;
   end;
 end if;
 -- The legacy lease transfer RPC appends both an UPDATE and a TRANSFER receipt.
 -- Preserve both facts, using the revision id only in record_id and retaining the request id.
 if new.action_type='TRANSFER_SUBMISSION' and new.target_table='lease_transactions'
    and new.request_source='server_rpc' then
   new.batch_id:=coalesce(new.batch_id,'tx:'||txid_current()::text);
   new.operation_id:=coalesce(new.operation_id,d->>'request_id');
   if new.target_id ~* '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$' then
     begin
       lock table public.lease_transactions in access share mode nowait;
       select coalesce(l.family_id,l.id)::text,private.audit_quarter(l.transaction_year::text,l.transaction_quarter::text)
         into new.object_id,new.quarter from public.lease_transactions l where l.id=new.target_id::uuid;
     exception when others then
       raise log 'Transfer audit label unavailable (%)',sqlstate;
     end;
   end if;
 end if;
 if not front then
   new.batch_id:=coalesce(new.batch_id,d->>'batch_id',d->>'request_id',d->>'operation_id',d->>'event_group',
     case when new.request_source in ('database_trigger','server_rpc') then 'tx:'||txid_current()::text end);
 end if;
 new.operation_id:=coalesce(new.operation_id,d->>'operation_id',d->>'request_id',d->>'correlation_id',d->>'event_group',new.batch_id);
 rec:=coalesce(d->>'record_id',new.new_values->>'id',new.old_values->>'id',new.target_id);
 new.object_type:=coalesce(new.object_type,case
   when new.action_type in ('QUARTERLY_BACKFILL','QUARTERLY_BACKFILL_SYNC') then 'quarterly_batch'
   when new.target_table in ('buildings','building_metrics','quarterly_submissions') then 'building'
   when new.target_table in ('future_supplies','future_supply_submissions') then 'future_supply'
   when new.target_table='lease_transactions' then 'lease_transaction'
   else coalesce(new.target_table,new.module,'event') end);
 new.object_id:=coalesce(new.object_id,case new.object_type
   when 'lease_transaction' then coalesce(d->>'family_id',new.new_values->>'family_id',new.old_values->>'family_id')
   when 'building' then coalesce(d->>'building_id',new.new_values->>'building_id',new.old_values->>'building_id')
   when 'future_supply' then coalesce(d->>'future_supply_id',new.new_values->>'future_supply_id',new.old_values->>'future_supply_id') end,
   new.target_id,d->>'record_id',new.event_id);
 new.object_name:=coalesce(nullif(new.object_name,''),nullif(new.target_name,''),nullif(d->>'building_name',''),
   nullif(d->>'project_name',''),nullif(d->>'display_name',''));
 new.target_name:=coalesce(new.target_name,new.object_name);
 y:=coalesce(d->>'record_year',d->>'year',new.new_values->>'transaction_year',new.old_values->>'transaction_year',new.new_values->>'record_year');
 q:=coalesce(d->>'record_quarter',d->>'quarter',new.new_values->>'transaction_quarter',new.old_values->>'transaction_quarter',new.new_values->>'record_quarter');
 new.quarter:=coalesce(new.quarter,private.audit_quarter(y,q));
 new.audit_outcome:=case when front then 'observed'
    when d->>'business_outcome' in ('failed','partial','denied') then d->>'business_outcome'
    when new.action_type='ACCESS_DENIED' or d->>'blocked'='true' then 'denied'
    when new.error_message is not null or d->>'success'='false' or d->>'outcome' in ('failed','failure','error') then 'failed'
    when d->>'outcome' in ('partial','denied') then d->>'outcome'
    when d->>'outcome' in ('success','succeeded') or new.request_source='database_trigger' then 'success' else 'recorded' end;
 new.audit_tier:=coalesce(new.audit_tier,private.audit_action_tier(new.action_type));
 new.details:=d||jsonb_strip_nulls(jsonb_build_object('record_id',rec,'batch_id',new.batch_id,'operation_id',new.operation_id,'_evidence',new.evidence));
 return new;
end $$;

-- The caller locks these rows first. A failed group is split without charging
-- any member for the group failure. Only individual failures consume attempts.
create or replace function private.deliver_audit_claim(picked text[])
returns integer language plpgsql set search_path='' as $$
declare n integer;
begin
   insert into public.audit_logs(event_id,user_id,occurred_at,actor_kind,actor_name,actor_role,action_type,
     request_source,module,target_table,target_id,target_name,old_values,new_values,details,auth_session_id,
     object_type,object_id,object_name,quarter,batch_id,operation_id,on_behalf_of,audit_source,audit_tier)
   select event_id,actor_id,occurred_at,coalesce(actor_snapshot->>'kind','unknown'),actor_snapshot->>'name',actor_snapshot->>'role',
     payload->>'action_type',coalesce(payload->>'request_source','database_trigger'),payload->>'module',payload->>'target_table',
     payload->>'target_id',coalesce(payload->>'target_name',payload->>'object_name'),
     nullif(payload->'old_values','null'),nullif(payload->'new_values','null'),payload->'details',
     (payload->>'auth_session_id')::uuid,payload->>'object_type',payload->>'object_id',payload->>'object_name',
     payload->>'quarter',payload->>'batch_id',payload->>'operation_id',payload->>'on_behalf_of',
     payload->>'audit_source',payload->>'audit_tier'
   from private.audit_outbox where event_id=any(picked) order by occurred_at,event_id on conflict(event_id) do nothing;
   -- A BEFORE INSERT trigger may suppress a row without raising. Count only
   -- events with an actual receipt, including legitimate duplicate delivery.
   -- The exception subtransaction rolls back a partial group before isolation.
   -- A BEFORE UPDATE returning OLD also counts as an affected row. Count
   -- the confirmed state, not the number of attempted marker updates.
   with marked as (
     update private.audit_outbox o set processed_at=clock_timestamp(),last_error=null
      where o.event_id=any(picked) and exists (
        select 1 from public.audit_logs l where l.event_id=o.event_id
      )
      returning o.event_id,o.processed_at,o.last_error,o.dead_lettered_at
   )
   select count(*) into n from marked where event_id=any(picked)
     and processed_at is not null and last_error is null and dead_lettered_at is null;
   if n<>cardinality(picked) then
     raise exception 'AUDIT_DELIVERY_UNCONFIRMED' using errcode='P0001';
   end if;
   return n;
exception when others then
   if cardinality(picked)=1 then
     update private.audit_outbox set attempts=attempts+1,last_error=sqlstate,
       dead_lettered_at=case when attempts+1>=10 then clock_timestamp() end,
       available_at=clock_timestamp()+make_interval(secs=>least(300,2^least(attempts+1,9)))
     where event_id=picked[1];
   end if;
   return -1;
end $$;
revoke all on function private.deliver_audit_claim(text[]) from public,anon,authenticated,service_role;

create or replace function private.process_audit_outbox(p_limit integer default 250)
returns integer language plpgsql security definer set search_path='' as $$
declare
 capacity int:=least(greatest(coalesce(p_limit,250),1),1000);
 retry_quota int:=least(25,greatest(1,capacity/5));
 fresh text[]; retries text[]; item text; delivered int:=0;
 previous text:=current_setting('app.audit_flushing',true);
begin
 if not private.audit_trusted_session() or auth.uid() is not null then raise insufficient_privilege; end if;
 -- Committed rows lacking a snapshot (including pre-upgrade rows) remain
 -- deliverable. Do not consume our own uncommitted work before its freeze.
 -- Keep at least one fresh slot. With a one-row budget pick fresh first.
 -- Unused retry slots go straight to fresh work, never behind the retry queue.
 select coalesce(array_agg(event_id),'{}') into retries from (
   select event_id from private.audit_outbox
    where processed_at is null and dead_lettered_at is null
      and (actor_snapshot is not null or tx_id is distinct from txid_current_if_assigned())
      and available_at<=now() and attempts>0
    order by available_at,event_id limit least(retry_quota,capacity-1) for update skip locked
 ) q;
 select coalesce(array_agg(event_id),'{}') into fresh from (
   select event_id from private.audit_outbox
    where processed_at is null and dead_lettered_at is null
      and (actor_snapshot is not null or tx_id is distinct from txid_current_if_assigned())
      and available_at<=now() and attempts=0
    order by available_at,event_id limit capacity-cardinality(retries) for update skip locked
 ) q;
 if capacity=1 and cardinality(fresh)=0 then
   select array[event_id] into retries from private.audit_outbox
    where processed_at is null and dead_lettered_at is null
      and (actor_snapshot is not null or tx_id is distinct from txid_current_if_assigned())
      and available_at<=now() and attempts>0
    order by available_at,event_id limit 1 for update skip locked;
   if not found then return 0; end if;
 end if;
 if cardinality(fresh)+cardinality(retries)=0 then return 0; end if;
 perform set_config('app.audit_flushing','on',true);
 if cardinality(fresh)>0 then
   delivered:=private.deliver_audit_claim(fresh);
   if delivered<0 then
     delivered:=0;
     if cardinality(fresh)>1 then retries:=fresh||retries; end if;
   end if;
 end if;
 foreach item in array retries loop
   delivered:=delivered+greatest(0,private.deliver_audit_claim(array[item]));
 end loop;
 perform set_config('app.audit_flushing',coalesce(previous,''),true);
 return case when delivered>0 then delivered else -1 end;
end $$;
create or replace function public.audit_drain_outbox(p_limit integer default 250)
returns integer language sql security definer set search_path='' as $$
  select private.process_audit_outbox(p_limit)
$$;
revoke all on function public.audit_drain_outbox(integer) from public,anon,authenticated;
grant execute on function public.audit_drain_outbox(integer) to service_role;

-- Retain the durable event key. Never compact queued, failed or superseded
-- receipts. A bounded, skip-locked batch can safely overlap the consumer.
create or replace function private.compact_processed_audit_outbox(
 retention_interval interval default interval '14 days', batch_limit int default 500
) returns integer language plpgsql security definer set search_path='' as $$
declare n int;
begin
 if not private.audit_trusted_session() or auth.uid() is not null then raise insufficient_privilege; end if;
 if retention_interval is null or retention_interval<=interval '0' or batch_limit is null or batch_limit<1 then
   raise exception 'INVALID_COMPACTION_LIMIT' using errcode='22023';
 end if;
 with expired as (
   select event_id from private.audit_outbox
   where processed_at is not null and processed_at<now()-retention_interval and compacted_at is null
     and dead_lettered_at is null and superseded_by is null and last_error is null
   order by processed_at,event_id limit least(batch_limit,1000) for update skip locked
 )
 update private.audit_outbox o set payload='{}'::jsonb,actor_snapshot=null,compacted_at=clock_timestamp()
 from expired e where o.event_id=e.event_id;
 get diagnostics n=row_count;
 return n;
end $$;
revoke all on function private.compact_processed_audit_outbox(interval,int) from public,anon,authenticated,service_role;
-- The worker cannot shorten retention or change the maximum batch size.
create or replace function public.audit_compact_outbox()
returns integer language sql security definer set search_path='' as $$
 select private.compact_processed_audit_outbox()
$$;
revoke all on function public.audit_compact_outbox() from public,anon,authenticated;
grant execute on function public.audit_compact_outbox() to service_role;

-- Restore the existing safe autosave RPC unchanged except for the per-save main log write.
create or replace function public.save_quarterly_backfill_drafts_v1(
  p_year int,p_quarter int,p_admin boolean,p_actor uuid,p_revision int,p_drafts jsonb
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  actor_row public.user_roles; mine private.quarterly_backfill_drafts;
  allowed jsonb; entry record; b jsonb; field record; stamps jsonb:='{}';
begin
  perform pg_advisory_xact_lock_shared(71402,1);
  actor_row:=private.backfill_actor_v1(p_year,p_quarter,p_admin);
  if actor_row.user_id is distinct from p_actor then raise exception 'BACKFILL_ACTOR_CHANGED'; end if;
  if jsonb_typeof(p_drafts) is distinct from 'object' or octet_length(p_drafts::text)>2000000
    then raise exception 'BACKFILL_INVALID_DRAFT'; end if;
  perform pg_advisory_xact_lock_shared(71405,p_year*10+p_quarter);
  insert into private.quarterly_backfill_drafts(actor,y,q,manager)
    values(p_actor,p_year,p_quarter,p_admin) on conflict do nothing;
  select * into strict mine from private.quarterly_backfill_drafts
    where actor=p_actor and y=p_year and q=p_quarter and manager=p_admin for update;
  if mine.revision is distinct from p_revision and mine.drafts is distinct from p_drafts
    then raise exception 'BACKFILL_DRAFT_CONFLICT'; end if;
  select jsonb_object_agg(rowdata->>'id',rowdata) into allowed
    from jsonb_array_elements(private.backfill_rows_v1(p_year,p_quarter,p_admin,p_actor)) rowdata;
  for entry in select * from jsonb_each(p_drafts) loop
    b:=allowed->entry.key;
    if b is null or jsonb_typeof(entry.value->'version') is distinct from 'string'
      or jsonb_typeof(entry.value->'patch') is distinct from 'object' or entry.value->'patch'='{}'::jsonb
      or entry.value-'{version,patch}'::text[] <> '{}'::jsonb
      then raise exception 'BACKFILL_INVALID_DRAFT'; end if;
    if (entry.value->>'version')::jsonb is distinct from jsonb_build_array(b->'submission',b->'total',
      b->'values'->'qQuote',b->'values'->'qProp',b->'values'->'qFace',b->'values'->'qFree',b->'values'->'qVacArea')
      then raise exception 'BACKFILL_DRAFT_CONFLICT'; end if;
    for field in select * from jsonb_each(entry.value->'patch') loop
      if field.key not in ('total','qQuote','qProp','qFace','qFree','qVacArea')
        or jsonb_typeof(field.value)<>'string' or length(field.value::text)>128
        or (not p_admin and (field.key='total' or b->'values'->>field.key is not null))
        then raise exception 'BACKFILL_INVALID_DRAFT'; end if;
    end loop;
    stamps:=stamps||jsonb_build_object(entry.key,case when mine.drafts->entry.key=entry.value
      then coalesce(mine.modified->entry.key,to_jsonb(clock_timestamp())) else to_jsonb(clock_timestamp()) end);
  end loop;
  if mine.drafts is distinct from p_drafts then
    update private.quarterly_backfill_drafts set revision=revision+1,drafts=p_drafts,modified=stamps
      where actor=p_actor and y=p_year and q=p_quarter and manager=p_admin returning * into mine;
  end if;
  return jsonb_build_object('revision',mine.revision);
end $$;

revoke all on function public.save_quarterly_backfill_drafts_v1(int,int,boolean,uuid,int,jsonb) from public,anon,service_role;
grant execute on function public.save_quarterly_backfill_drafts_v1(int,int,boolean,uuid,int,jsonb) to authenticated;

-- The historical reader runs as the validated actor. A damaged JSON value
-- must never take down the whole worksheet or another editor's progress.
-- Leave the stored copy untouched. Only validated field/value pairs may reach
-- old browsers, where a missing .patch or non-string cell used to throw.
create or replace function private.readable_backfill_drafts(value_json jsonb)
returns jsonb language sql immutable set search_path='' as $$
 select coalesce(jsonb_object_agg(row_entry.key,
   jsonb_build_object('version',row_entry.value->'version','patch',p.cells)),'{}'::jsonb)
 from jsonb_each(case when jsonb_typeof(value_json)='object' then value_json else '{}'::jsonb end) row_entry
 cross join lateral (
   select jsonb_object_agg(cell.key,cell.value#>>'{}') cells
   from jsonb_each(case when jsonb_typeof(row_entry.value->'patch')='object'
                       then row_entry.value->'patch' else '{}'::jsonb end) cell
   where cell.key in ('total','qQuote','qProp','qFace','qFree','qVacArea')
     and jsonb_typeof(cell.value) in ('number','string') and length(cell.value::text)<=128
 ) p
 where jsonb_typeof(row_entry.value->'version')='string' and p.cells is not null
$$;
revoke all on function private.readable_backfill_drafts(jsonb) from public,anon,authenticated,service_role;

-- Preserve the exact installed RPCs and their existing ACLs. Only guard the
-- historical JSON inputs, including invalid timestamps in manager progress.
do $backfill_compat$
declare
 reader regprocedure:=to_regprocedure('public.read_quarterly_backfill_v1(integer,integer,boolean)');
 history regprocedure:=to_regprocedure('private.read_quarterly_backfill_v1(integer,integer,boolean)');
 writer regprocedure:=to_regprocedure('public.submit_quarterly_backfill_v2(integer,integer,boolean,uuid,uuid,jsonb,text,integer)');
 definition text;
begin
 if history is not null then
   definition:=pg_get_functiondef(history);
   if position('jsonb_array_elements(t.body->3)' in definition)>0 then
     definition:=replace(definition,'jsonb_array_elements(t.body->3)',
       $expr$jsonb_array_elements(case when jsonb_typeof(t.body->3)='array' then t.body->3 else '[]'::jsonb end)$expr$);
     definition:=replace(definition,$expr$b.id=(item->>'id')::uuid$expr$,
       $expr$b.id=case when pg_input_is_valid(item->>'id','uuid') then (item->>'id')::uuid end$expr$);
     execute definition;
   end if;
 end if;
 if reader is not null then
   definition:=pg_get_functiondef(reader);
   if position('private.readable_backfill_drafts(' in definition)=0 then
     if position('jsonb_each(mine.drafts)' in definition)=0 or position('jsonb_each(d.drafts)' in definition)=0
        or position('(d.modified->>s.bid)::timestamptz dt' in definition)=0 then
       raise exception 'BACKFILL_READER_CONTRACT_MISMATCH';
     end if;
     definition:=replace(definition,'jsonb_each(mine.drafts)','jsonb_each(private.readable_backfill_drafts(mine.drafts))');
     definition:=replace(definition,'jsonb_each(d.drafts)','jsonb_each(private.readable_backfill_drafts(d.drafts))');
     definition:=replace(definition,'(d.modified->>s.bid)::timestamptz dt',
       $expr$case when pg_input_is_valid(d.modified->>s.bid,'timestamptz') then (d.modified->>s.bid)::timestamptz end dt$expr$);
     definition:=replace(definition,'order by s.bid,dt desc','order by s.bid,dt desc nulls last');
     definition:=replace(definition,$expr$jsonb_array_elements(t.receipt->'saved')$expr$,
       $expr$jsonb_array_elements(case when jsonb_typeof(t.receipt->'saved')='array' then t.receipt->'saved' else '[]'::jsonb end)$expr$);
     execute definition;
   end if;
 end if;
 if writer is not null then
   definition:=pg_get_functiondef(writer);
   if position('private.readable_backfill_drafts(' in definition)=0 then
     if position('drafts=drafts-touched,modified=modified-touched' in definition)=0
        or position($expr$mine.drafts<>'{}'$expr$ in definition)=0 then
       raise exception 'BACKFILL_WRITER_CONTRACT_MISMATCH';
     end if;
     -- Preserve review/revision checks for every recoverable draft. A scalar
     -- cannot contain a per-building entry and cannot be a target of jsonb -.
     definition:=replace(definition,$expr$mine.drafts<>'{}'$expr$,
       $expr$private.readable_backfill_drafts(mine.drafts)<>'{}'$expr$);
     definition:=replace(definition,'drafts=drafts-touched,modified=modified-touched',
       $expr$drafts=case when jsonb_typeof(drafts)='object' then drafts-touched else drafts end,
       modified=case when jsonb_typeof(modified)='object' then modified-touched else modified end$expr$);
     execute definition;
   end if;
 end if;
end $backfill_compat$;

-- Existing RPCs retain their exact argument names, defaults, execution mode,
-- ACLs and business statements. Only the reviewed INSERTs into audit_logs are
-- wrapped. A missing writer in a partial install is harmless; unfamiliar
-- statement shapes must not be rewritten. Account and operation-receipt RPCs
-- are deliberately not on this list.
do $ordinary_audit$
declare
 f record; definition text; body text; guarded text; strict_action text;
 statement_pattern constant text:='(insert[[:space:]]+into[[:space:]]+public\.audit_logs[[:space:]]*\([^;]+;)';
begin
 for f in
   select p.oid,p.prosrc,n.nspname||'.'||p.proname as writer,l.lanname
     from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid=p.pronamespace
     join pg_catalog.pg_language l on l.oid=p.prolang
     where p.prokind='f' and pg_catalog.pg_get_userbyid(p.proowner) in (current_user,'postgres','supabase_admin')
       and n.nspname||'.'||p.proname=any(array[
         'private.audit_lease_transaction_update','private.finish_building_identity_update',
         'private.merge_verified_buildings','private.lease_expiry_save_v2','public.lease_expiry_review_save',
         'public.post_market_message','public.transfer_lease_submission_v1','public.update_submarket_cover',
         'public.admin_dev_plan_action','private.core_pitch_audit_projection','private.core_ai_management_audit_projection',
         'public.ai_knowledge_upsert_chunk_embeddings','public.admin_project_roadmap_save','private.site_config_change',
         'private.write_quarterly_metrics_v1','private.change_lease_version_v1','public.assign_projects_v1','private.assign_projects_v1',
         'public.submit_quarterly_admin_override_v1','private.write_building_sort_v1','private.media_audit_v1',
         'public.admin_health_v1','public.admin_industry_v1','public.user_inbox_v1','public.admin_update_ai_feedback_v1',
         'public.confirm_standard_company_registry_v1','private.audit_quarterly_research_publication',
         'private.audit_quarterly_research_draft',
         'public.pitch_v2_share_revoke_v1','public.pitch_v2_tour_request_update_v1','public.stacking_plan_initialize_v1',
         'public.undo_project_assignment_batch_v1','public.restore_inactive_cleanup_v1',
         'public.admin_building_enrichment_stage_v1','public.admin_building_enrichment_review_v1',
         'private.submit_quarterly_backfill_v1','public.submit_quarterly_backfill_v1',
         'public.submit_quarterly_backfill_v2'])
       and p.prosrc ~* 'insert[[:space:]]+into[[:space:]]+public\.audit_logs\M'
       and position('/* ordinary-audit-v1 */' in p.prosrc)=0
 loop
   definition:=pg_catalog.pg_get_functiondef(f.oid);
   body:=f.prosrc;
   if f.lanname='sql' and f.writer='private.media_audit_v1' then
     -- This helper consists of a single SQL INSERT, with no return columns.
     definition:=replace(definition,'LANGUAGE sql','LANGUAGE plpgsql');
     body:='begin '||rtrim(body,E'\n\t ;')||'; end';
   elsif f.lanname<>'plpgsql' then
     raise exception 'AUDIT_WRITER_LANGUAGE_MISMATCH: %',f.writer;
   end if;
   if regexp_count(body,statement_pattern,1,'i')<>(case when f.writer='private.finish_building_identity_update' then 2 else 1 end)
      or body ~* 'insert[[:space:]]+into[[:space:]]+public\.audit_logs[^;]*(returning|on[[:space:]]+conflict)\M' then
     raise exception 'AUDIT_WRITER_CONTRACT_MISMATCH: %',f.writer;
   end if;
   if f.writer='private.finish_building_identity_update' then
     -- This legacy function synchronizes aliases and the linked future supply.
     -- Keep all validation, conflicts and both writes outside the exception.
     -- The actor is only used in the two audit INSERTs.
     if position($actor$actor text := coalesce(auth.uid()::text,'system');$actor$ in body)=0
       or regexp_count(body,'values[(]actor,')<>2 then
       raise exception 'AUDIT_WRITER_CONTRACT_MISMATCH: %',f.writer;
     end if;
     body:=replace(replace(body,$actor$actor text := coalesce(auth.uid()::text,'system');$actor$,''),
       'values(actor,',$actor$values(coalesce(auth.uid()::text,'system'),$actor$);
   end if;
   strict_action:=case f.writer
     when 'public.admin_dev_plan_action' then $condition$p_action='export'$condition$
     when 'private.core_pitch_audit_projection' then $condition$new.action in ('export_complete','export_reuse','export_fail','export_timeout')$condition$
     when 'private.core_ai_management_audit_projection' then $condition$new.action='grant'$condition$
     else 'false' end;
   guarded:=regexp_replace(body,statement_pattern,
      $block$begin /* ordinary-audit-v1 */
        lock table public.audit_logs in row exclusive mode nowait;
        \1
        if not found and ($block$||strict_action||$block$) then raise exception 'AUDIT_RECEIPT_MISSING'; end if;
      exception when others then
        if $block$||strict_action||$block$ then raise; end if;
        raise log 'Ordinary audit insert unavailable (%)',sqlstate;
      end;$block$,'gi');
   if f.writer in ('private.audit_lease_transaction_update','private.core_pitch_audit_projection') then
     -- Only these AFTER triggers do untrusted conversion or auxiliary lookups
     -- before their INSERT. They have no business write or permission check.
     -- Never apply this outer handler to a mixed business/audit function.
     definition:=replace(definition,'LANGUAGE plpgsql','LANGUAGE plpgsql SET lock_timeout=''40ms''');
     guarded:='begin '||rtrim(guarded,E'\n\t ;')||$block$;
       exception when others then
         if $block$||strict_action||$block$ then raise; end if;
         raise log 'Ordinary audit projection unavailable (%)',sqlstate;
         return new;
       end;$block$;
   end if;
   execute replace(definition,f.prosrc,guarded);
 end loop;
end $ordinary_audit$;

-- These protected functions MUST fail if a required receipt cannot be
-- stored. Keep the exact checks, return types, idempotency and transaction.
-- In particular, don't wait behind an audit table rebuild while holding a
-- user's profile, assignments, Auth row or a shared export authorization.
do $required_audit$
declare
 f record; guarded text;
 statement_pattern constant text:='(insert[[:space:]]+into[[:space:]]+public\.audit_logs[[:space:]]*\([^;]+;)';
begin
 for f in
   select p.oid,p.proname,p.prosrc from pg_catalog.pg_proc p
   where p.oid in (
     to_regprocedure('public.set_user_status_v1(uuid,boolean)'),
     to_regprocedure('public.admin_update_user_role_v1(uuid,text,text)'),
     to_regprocedure('public.offboard_user_and_release_assignments_v1(uuid,text,text)'),
     to_regprocedure('public.audit_complete_operation(uuid,text,jsonb)'))
     and pg_catalog.pg_get_userbyid(p.proowner) in (current_user,'postgres','supabase_admin')
     and position('/* required-audit-v1 */' in p.prosrc)=0
 loop
   if regexp_count(f.prosrc,statement_pattern,1,'i')<>1 then
     raise exception 'REQUIRED_AUDIT_CONTRACT_MISMATCH: %',f.proname;
   end if;
   guarded:=regexp_replace(f.prosrc,statement_pattern,
     $block$/* required-audit-v1 */
       lock table public.audit_logs in row exclusive mode nowait;
       \1
       if not found then raise exception 'AUDIT_RECEIPT_MISSING'; end if;$block$,'i');
   if f.proname='offboard_user_and_release_assignments_v1' then
     -- Repeated departures recover the previous counts from the journal.
     guarded:=replace(guarded,'select details into prior_result from public.audit_logs',
       'lock table public.audit_logs in access share mode nowait;
        select details into prior_result from public.audit_logs');
   end if;
   execute replace(pg_catalog.pg_get_functiondef(f.oid),f.prosrc,guarded);
 end loop;
end $required_audit$;

-- Registry parity is exercised by the phase-one database tests.
create or replace function private.audit_action_tier(p_action text) returns text
language sql immutable set search_path='' as $$
 select case
  when upper(p_action)=any(array['EXPORT_REPORT','EXPORT_TEMPLATE']) then 'B'
  when upper(p_action)=any(array['DRAFT_RESTORE','DRAFT_AUTHORIZE_RESTORE','DRAFT_ADMIN_RESTORE','DRAFT_ARCHIVE','DRAFT_DISCARD',
    'DRAFT_SUBMIT','DRAFT_PERMISSION_DENIED','QUARTERLY_BACKFILL','QUARTERLY_BACKFILL_SYNC','PPT_STUDIO_EXPORT',
    'PITCH_EXPORT','PITCH_SHARE_CREATE','PITCH_SHARE_UPDATE','PITCH_SHARE_REVOKE','PPT_TEAM_SLIDE_DELETE',
    'PITCH_WORKSPACE_DELETE','RESEARCH_REPORT_EXPORT','AI_FEEDBACK_REVIEW_UPDATE','AI_CONFIG_UPDATE','AI_GRANT_UPDATE',
    'AI_ARTIFACT_DOWNLOAD','DB_INSERT','DB_UPDATE','DB_DELETE','ADMIN_FIELD_CHANGE',
    'QUARTERLY_RECORD_INSERT','QUARTERLY_RECORD_UPDATE','QUARTERLY_RECORD_DELETE','BUILDING_INSERT','BUILDING_UPDATE',
    'BUILDING_DELETE','METRICS_INSERT','METRICS_UPDATE','METRICS_DELETE','LEASE_TRANSACTION_INSERT',
    'LEASE_TRANSACTION_DELETE','USER_PERMISSION_CHANGE','EXPORT_LEASE_TRANSACTIONS','AI_FIELD_FILL','BUILDING_PHOTO_STORAGE_BACKFILL',
    'BUILDING_PHOTO_STORAGE_BACKFILL_RECEIPT','BUILDING_PHOTO_STORAGE_BACKFILL_BACKUP','BUILDING_PHOTO_IMPORT','SALES_MATERIAL_IMPORT','SALES_MATERIAL_DOWNLOAD',
    'PROJECT_MATERIAL_LIBRARY_IMPORT','PROJECT_MATERIAL_PAGE_IMPORT','EXPORT_DATA','EXPORT_MAP_DATA','EXPORT_BUILDING_COMPARISON',
    'CHANGELOG_DELETE','DELETE_NOTICE','OSS_CREATE_FOLDER','OSS_FILE_DOWNLOAD','CREATE_USER',
    'UPDATE_USER','DELETE_USER','CHANGE_PASSWORD','PASSWORD_RESET_REQUEST','CONFIG_CHANGE',
    'IMPERSONATE_START','IMPERSONATE_END','DATA_DELETE','DELETE_PROJECT','SYSTEM_CONFIG_UPDATE',
    'IMPORT_DATA','ADMIN_DATA_OPERATION','SUBMIT_QUARTERLY_DATA','SUBMIT_DATA','SUBMIT_LEASE_TRANSACTION',
    'LEASE_TRANSACTION_UPDATE','USER_OFFBOARDED_AND_RELEASED','BUILDING_SORT_REORDER','BUILDING_SORT_IMPORT','PROJECTS_ASSIGNED',
    'QUARTERLY_PUBLISH','QUARTERLY_PATCH','QUARTERLY_ROLLBACK','ADMIN_QUARTERLY_OVERRIDE','LEASE_TRANSACTION_REVISE',
    'LEASE_TRANSACTION_VOID','LEASE_TRANSACTION_RESTORE','LEASE_EXPIRY_REVIEW_SAVE','OSS_UPLOAD','OSS_DELETE',
    'OSS_BATCH_DELETE','OSS_MOVE','EXPORT_BACKUP','AUDIT_EXPORT','AUDIT_ACCESS_CHANGE',
    'AI_AUDIT_EXPORT','BUILDING_PHOTO_DOWNLOAD','STACKING_PLAN_EXPORT','STACKING_PLAN_ORIGINAL_DOWNLOAD']) or upper(p_action) ~ 'DELETE|PERMISSION|GRANT|REVOKE|IMPORT|PASSWORD|BACKUP|CONFIG|ROLE|EXPORT' then 'A'
  when upper(p_action) in ('DRAFT_AUTOSAVE','QUARTERLY_BACKFILL_DRAFT','DRAFT_SAVE_BATCH','MAP_MOVE','MAP_ZOOM','HOVER','SCROLL','INPUT_CHANGE','POINTER_MOVE') then 'C'
  else 'B' end
$$;
revoke all on function private.audit_trusted_session(),private.audit_context(),
 private.audit_resolve_actor(text,text,jsonb),private.audit_quarter(text,text),private.workspace_clean(jsonb,int,boolean),
 private.freeze_audit_outbox(),private.mark_audit_pending(),private.audit_critical_business_change(),
 private.audit_quarterly_request(),private.snapshot_audit_actor(),private.process_audit_outbox(int),
 private.audit_action_tier(text) from public,anon,authenticated,service_role;
commit;
