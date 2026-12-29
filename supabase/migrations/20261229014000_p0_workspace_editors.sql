begin;
set local lock_timeout='75ms';

-- Start a fresh edit of a stable business object. Only an explicitly observed
-- closed version can be reopened. Late outbox entries still use draft_save.
create or replace function public.draft_restart(p_input jsonb)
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
revoke all on function public.draft_restart(jsonb) from public,anon,authenticated,service_role;
grant execute on function public.draft_restart(jsonb) to authenticated;

-- A business command already holds the editor's row lock and has checked
-- ownership, version, conflicts and its own durable idempotency receipt.
-- Only the optional revision snapshot and draft-side receipt are isolated.
-- Never retry the business mutation as a way to repair a missing archive.
create or replace function private.workspace_archive_confirmed(
  p_owner uuid,p_draft uuid,p_operation uuid,p_version bigint,p_submission uuid
) returns void language plpgsql security definer set search_path='' as $$
declare prior_lock text:=current_setting('lock_timeout');
begin
  if prior_lock='0' or prior_lock::interval>interval '100 milliseconds' then
    perform set_config('lock_timeout','100ms',true);
  else
    prior_lock:=null;
  end if;
  lock table private.workspace_drafts, private.workspace_submission_receipts,
    private.workspace_draft_versions in row exclusive mode nowait;
  perform private.workspace_record_submission(p_owner,p_draft,p_operation,p_version,p_submission);
  if prior_lock is not null then perform set_config('lock_timeout',prior_lock,true); end if;
exception when others then
  -- The subtransaction also restores lock_timeout on error. Do not mask
  -- permission failures, invalid arguments, reused operation IDs or races.
  if sqlstate in ('42501','22023','40001','40P01','23505')
     or sqlerrm='DRAFT_OPERATION_MISMATCH' then raise; end if;
  -- No draft acknowledgement survives a failed archive. A still-active copy
  -- may be recovered, but the same business command cannot be inserted twice.
end $$;
revoke all on function private.workspace_archive_confirmed(uuid,uuid,uuid,bigint,uuid)
  from public, anon, authenticated, service_role;

-- Every category must have a matching, durable business receipt.
-- The existing writer still checks all business permissions, master areas, prior
-- row IDs and request/body equality, including on a replay after a lost reply.
create or replace function public.submit_quarterly_admin_override_draft_v1(
  p_request_id text,p_year int,p_quarter int,p_tab text,p_regular_rows jsonb,p_future_rows jsonb,
  p_draft jsonb,p_reason text default null
) returns jsonb language plpgsql security definer set search_path='' as $$
-- A relation-typed variable can take a draft table lock while compiling the
-- function on a new connection, even when the caller has no draft at all.
declare actor uuid:=auth.uid(); d record; v_receipt jsonb;
  op uuid:=(p_draft->>'operation_id')::uuid; revision bigint:=(p_draft->>'version')::bigint;
  is_final boolean:=coalesce((p_draft->>'final')::boolean,true); prior_lock text;
  item record; entity uuid; current_master jsonb; expected jsonb; v_key text;
  write_notes boolean:=false;
begin
  if actor is null or private.workspace_allowed('admin','colliers-china') is not true
     then raise insufficient_privilege; end if;
  -- SQL NULL means the browser could not persist a draft. This is still a
  -- normal admin write: the same permission, master-before, prior-ID, payload
  -- and request replay checks below apply. Never reinterpret a stale binding.
  if p_draft is not null then
    if op is null or p_request_id is distinct from op::text then raise insufficient_privilege; end if;
    -- Resolve explicit draft dependencies before taking any business locks.
    -- Briefly tolerate a racing save or identical retry on this one revision.
    -- Never shorten the original business writer's lock budget or treat a
    -- contended binding as permission to skip its conflict checks.
    lock table private.workspace_drafts in row share mode nowait;
    lock table private.workspace_draft_conflicts in access share mode nowait;
    lock table private.workspace_submission_receipts in access share mode nowait;
    prior_lock:=current_setting('lock_timeout');
    if prior_lock='0' or prior_lock::interval>interval '250 milliseconds' then
      perform set_config('lock_timeout','250ms',true);
    else
      prior_lock:=null;
    end if;
    select * into d from private.workspace_drafts where owner_id=actor and id=(p_draft->>'draft_pk')::uuid
      and module='admin' and organization_id='colliers-china' for update;
    if prior_lock is not null then perform set_config('lock_timeout',prior_lock,true); end if;
    if d.id is null or d.draft_id !~ ('^(override|import):'||p_year||':Q'||p_quarter||':')
      then raise insufficient_privilege; end if;
    if exists(select from private.workspace_submission_receipts where owner_id=actor and operation_id=op) then
      if not exists(select from private.workspace_submission_receipts where owner_id=actor and draft_pk=d.id
        and operation_id=op and version=revision and submission_id=p_request_id)
        then raise exception 'DRAFT_OPERATION_MISMATCH' using errcode='40001'; end if;
    else
      if d.status<>'active' or revision is distinct from d.version
        or d.data#>>'{form,request,id}' is distinct from p_request_id
        or d.data#>>'{form,request,tab}' is distinct from p_tab
        or coalesce((d.data#>>'{form,request,final}')::boolean,true) is distinct from is_final
        or (d.data#>>'{form,request,body}')::jsonb is distinct from jsonb_build_object(
          'p_year',p_year,'p_quarter',p_quarter,'p_tab',p_tab,'p_regular_rows',p_regular_rows,
          'p_future_rows',p_future_rows,'p_reason',p_reason)
        or exists(select from private.workspace_draft_conflicts where draft_pk=d.id and resolved_at is null)
        then raise exception 'draft_version_conflict' using errcode='40001'; end if;
    end if;
  end if;
  -- Use the original writer's lock order and replay key. Additional master
  -- fields remain part of its exact JSONB payload. Only the nested annotation
  -- is new. Owner/PM, manual verification and brochure propagation stay with
  -- the existing writer. Its permission, target and prior-ID checks are in
  -- this same transaction, so a rejection rolls back the annotation as well.
  if exists(select from jsonb_array_elements(p_regular_rows || p_future_rows) r where r ? 'master') then
    perform private.require_assignment_admin_v1();
    perform pg_advisory_xact_lock_shared(71402,1);
    perform pg_advisory_xact_lock(hashtextextended('override:'||actor::text||p_request_id,0));
    if not exists(select from private.quarterly_override_requests where actor_id=actor and request_id=p_request_id) then
      perform pg_advisory_xact_lock(71405,p_year*10+p_quarter);
      for item in
        select 0 kind,r as row_data,r->>'building_id' as object_id from jsonb_array_elements(p_regular_rows) r where r ? 'master'
        union all
        select 1,r,r->>'future_supply_id' from jsonb_array_elements(p_future_rows) r where r ? 'master'
        order by 1,3
      loop
        entity:=item.object_id::uuid;
        expected:=item.row_data#>'{master,before}';
        if jsonb_typeof(expected) is distinct from 'object' or
            (item.row_data ? 'owner') is distinct from (expected ? 'owner') or
            (item.row_data ? 'property_management') is distinct from (expected ? 'property_management') or
            ((item.row_data->'master') ? 'notes') is distinct from (expected ? 'notes')
           then raise invalid_parameter_value; end if;
        if item.kind=0 then
          select jsonb_build_object('owner',b.owner,'property_management',b.property_management,'notes',b.notes)
            into current_master from public.buildings b where b.id=entity for no key update;
        else
          select jsonb_build_object('owner',f.owner,'property_management',f.property_management,'notes',f.notes)
            into current_master from public.future_supplies f where f.id=entity for no key update;
        end if;
        if not found then raise exception 'master_conflict' using errcode='40001'; end if;
        for v_key in select jsonb_object_keys(expected) loop
          if v_key not in ('owner','property_management','notes') or
             coalesce(current_master->>v_key,'') is distinct from (expected->>v_key)
            then raise exception 'master_conflict' using errcode='40001'; end if;
        end loop;
        if expected ? 'notes' then
          if jsonb_typeof(item.row_data#>'{master,notes}') is distinct from 'string' or
             length(item.row_data#>>'{master,notes}')>20000 then raise invalid_parameter_value; end if;
          -- Changing notes also rotates master_version. Let the guarded writer
          -- verify the reviewed version first, while these row locks are held.
          write_notes:=true;
        end if;
      end loop;
    end if;
  end if;
  v_receipt:=public.submit_quarterly_admin_override_v1(p_request_id,p_year,p_quarter,p_tab,p_regular_rows,p_future_rows,p_reason);
  if v_receipt->>'submitted_at' is null
    or (v_receipt->>'regular_count')::int is distinct from jsonb_array_length(p_regular_rows)
    or (v_receipt->>'future_count')::int is distinct from jsonb_array_length(p_future_rows)
    then raise exception 'submission_count_conflict' using errcode='40001'; end if;
  if not exists(select from private.quarterly_override_requests r
        where r.actor_id=actor and r.request_id=p_request_id and r.receipt=v_receipt
          and r.body=jsonb_build_array(p_year,p_quarter,p_tab,p_regular_rows,p_future_rows,p_reason))
    then raise exception 'override_receipt_not_confirmed' using errcode='55000'; end if;
  -- Identical retries return the original receipt without touching the master,
  -- even if a newer edit has changed the notes since the first commit.
  if write_notes then
    -- Log each changed master once, without a copy of either private note.
    -- The business updates remain outside the audit failure handler.
    for item in
      with stock as (
        update public.buildings b set notes=nullif(r#>>'{master,notes}','')
          from jsonb_array_elements(p_regular_rows) r
          where r->'master' ? 'notes' and b.id=(r->>'building_id')::uuid
            and b.notes is distinct from nullif(r#>>'{master,notes}','')
          returning b.id
      ), future as (
        update public.future_supplies f set notes=nullif(r#>>'{master,notes}','')
          from jsonb_array_elements(p_future_rows) r
          where r->'master' ? 'notes' and f.id=(r->>'future_supply_id')::uuid
            and f.notes is distinct from nullif(r#>>'{master,notes}','')
          returning f.id
      )
      select id,'buildings' as relation,'building' as kind from stock
      union all select id,'future_supplies','future_supply' from future
    loop
      begin
        perform private.audit_business_event(gen_random_uuid()::text,actor::text,jsonb_build_object(
          'action_type','ADMIN_FIELD_CHANGE','request_source','server_rpc','module','update',
          'target_table',item.relation,'target_id',item.id,'object_type',item.kind,'object_id',item.id,
          'quarter',private.audit_quarter(p_year::text,p_quarter::text),'audit_source','admin_override',
          'batch_id',p_request_id,'operation_id',p_request_id,'audit_tier','A',
          'details',jsonb_build_object('notes_changed',true,'is_admin_override',true,'outcome','success')));
      exception when others then
        raise log 'Quarterly note audit unavailable (%)',sqlstate;
      end;
    end loop;
  end if;
  if p_draft is not null and is_final then
    perform private.workspace_archive_confirmed(actor,d.id,op,revision,op);
  end if;
  return v_receipt;
end $$;
revoke all on function public.submit_quarterly_admin_override_draft_v1(text,int,int,text,jsonb,jsonb,jsonb,text)
  from public,anon,authenticated,service_role;
grant execute on function public.submit_quarterly_admin_override_draft_v1(text,int,int,text,jsonb,jsonb,jsonb,text)
  to authenticated;
-- A prepared upload may be interrupted for longer than its one-day storage
-- grant. Renew only the original pending object after the normal operation
-- identity, request fingerprint and live permissions have all been checked.
alter table private.workspace_draft_files add column if not exists upload_renewed_at timestamptz;
create or replace function private.workspace_file_allowed(p_path text,p_write boolean)
returns boolean language sql stable security definer set search_path='' as $$
 select exists(select from private.workspace_draft_files f join private.workspace_drafts d on d.id=f.draft_pk
   where f.object_path=p_path and f.owner_id=auth.uid() and private.workspace_allowed(d.module,d.organization_id)
     and case when p_write then f.completed_at is null and d.status='active'
          and coalesce(f.upload_renewed_at,f.created_at)>now()-interval '1 day'
         else f.completed_at is not null end)
$$;
revoke all on function private.workspace_file_allowed(text,boolean) from public,anon,service_role;
grant execute on function private.workspace_file_allowed(text,boolean) to authenticated;

create or replace function public.draft_file_prepare(p_input jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare result jsonb;
begin
 result:=private.workspace_api('file_prepare',p_input);
 if result->>'replayed'='true' and result->>'file_id' is not null then
   update private.workspace_draft_files f set upload_renewed_at=clock_timestamp()
    from private.workspace_drafts d where d.id=f.draft_pk and d.status='active' and f.owner_id=auth.uid()
      and f.id=(result->>'file_id')::uuid and f.draft_pk=(result->>'id')::uuid and f.completed_at is null
      and coalesce(f.upload_renewed_at,f.created_at)<=now()-interval '23 hours';
   if not exists(select from private.workspace_draft_files f join private.workspace_drafts d on d.id=f.draft_pk
       where f.id=(result->>'file_id')::uuid and f.draft_pk=(result->>'id')::uuid and f.owner_id=auth.uid()
       and f.object_path=result->>'object_path' and (d.status<>'active' or f.completed_at is not null
          or coalesce(f.upload_renewed_at,f.created_at)>now()-interval '23 hours')) then
     raise exception 'DRAFT_WRITE_UNCONFIRMED' using errcode='P0D01';
   end if;
 end if;
 return result;
end $$;
revoke all on function public.draft_file_prepare(jsonb) from public,anon,service_role;
grant execute on function public.draft_file_prepare(jsonb) to authenticated;

-- A creation is keyed by its editor task, never by title or tenant. The key survives
-- a lost response and a change of draft availability in either direction. This table
-- holds only command metadata, has no dependency on a draft or an audit delivery,
-- and cannot be written by the browser. Old direct inserts never enter this path.
create table if not exists private.lease_creation_receipts (
  actor_id uuid not null, task_id uuid not null, submission_id uuid not null unique,
  draft_pk uuid, version bigint, payload_hash bytea not null,
  created_at timestamptz not null default now(),
  primary key (actor_id,task_id),
  check ((draft_pk is null) = (version is null))
);
create or replace trigger reject_impersonation_writes_v1
  before insert or update or delete or truncate on private.lease_creation_receipts
  for each statement execute function private.reject_impersonation_writes_v1();
alter table private.lease_creation_receipts enable row level security;
revoke all on private.lease_creation_receipts from public, anon, authenticated, service_role;

-- SECURITY INVOKER on the command preserves column grants and RLS. This small
-- reader can only recover the caller's own task and never returns a payload.
create or replace function public.lease_creation_receipt_v1(p_task_id uuid,p_transaction jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid(); r record;
begin
  if actor is null or private.workspace_allowed('lease-submission','colliers-china') is not true
    then raise insufficient_privilege; end if;
  lock table private.lease_creation_receipts in access share mode nowait;
  select * into r from private.lease_creation_receipts where actor_id=actor and task_id=p_task_id;
  if not found then return null; end if;
  -- The start-month writer accepts YYYY-MM as well as the first day.
  -- Its industry pair is server-managed. Compare the stored representation
  -- for either spelling, without touching old clients' industry values.
  if p_transaction ?& array['lease_start_month','is_lease_start_unknown'] then
    if p_transaction->>'lease_start_month' ~ '^[0-9]{4}-(0[1-9]|1[0-2])$' then
      p_transaction:=jsonb_set(p_transaction,'{lease_start_month}',to_jsonb((p_transaction->>'lease_start_month')||'-01'));
    end if;
    p_transaction:=p_transaction||jsonb_build_object('industry',null,'sub_industry',null);
  end if;
  if r.payload_hash is distinct from sha256(convert_to(p_transaction::text,'UTF8'))
    then raise exception 'submission_request_payload_mismatch' using errcode='22023'; end if;
  return jsonb_build_object('submission_id',r.submission_id,'draft_pk',r.draft_pk,'version',r.version);
end $$;
revoke all on function public.lease_creation_receipt_v1(uuid,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.lease_creation_receipt_v1(uuid,jsonb) to authenticated;

-- An old direct INSERT cannot inherit a previous connection's intent. Check the
-- current transaction marker before parsing any JSON or touching draft tables.
create or replace function private.workspace_lease_inserted()
returns trigger language plpgsql security definer set search_path='' as $$
-- Resolve draft fields only after an explicit binding passes its NOWAIT locks.
-- A cold unbound insert must not load the private draft table's row type.
declare actor uuid; d record; intent jsonb; task uuid;
  receipt_draft uuid; receipt_version bigint;
  context text:=current_setting('app.workspace_lease_intent',true);
  prefix text:=pg_current_xact_id()::text||':';
begin
  if context is null or not starts_with(context,prefix) then return new; end if;
  begin
    intent:=substr(context,length(prefix)+1)::jsonb;
  exception when data_exception then return new;
  end;
  if intent->>'_workspace_tx' is distinct from pg_current_xact_id()::text then return new; end if;
  actor:=auth.uid();
  if actor is null or private.workspace_allowed('lease-submission','colliers-china') is not true then
    raise insufficient_privilege;
  end if;
  task:=substring(intent->>'draft_id',5)::uuid;
  lock table private.lease_creation_receipts in row exclusive mode nowait;
  if intent->>'draft_pk' is not null then
    -- Row NOWAIT does not guard an AccessExclusiveLock on a relation.
    -- Only bound submissions need any of these locks.
    lock table private.workspace_drafts in row share mode nowait;
    lock table private.workspace_submission_receipts, private.workspace_draft_conflicts in access share mode nowait;
    select * into d from private.workspace_drafts where owner_id=actor and id=(intent->>'draft_pk')::uuid
      and organization_id='colliers-china' and module='lease-submission' and draft_id=intent->>'draft_id' for update nowait;
    if not found or (intent->>'operation_id')::uuid is distinct from d.id
      then raise insufficient_privilege; end if;
    if d.status<>'active' or d.version is distinct from (intent->>'version')::bigint
      or exists(select from private.workspace_draft_conflicts where draft_pk=d.id and resolved_at is null)
      or exists(select from private.workspace_submission_receipts where draft_pk=d.id or (owner_id=actor and operation_id=d.id))
      then raise exception 'draft_version_conflict' using errcode='40001'; end if;
    receipt_draft:=d.id;
    receipt_version:=d.version;
  elsif (intent->>'owner_id')::uuid is distinct from actor or (intent->>'operation_id')::uuid is distinct from task then
    raise insufficient_privilege;
  end if;
  insert into private.lease_creation_receipts(actor_id,task_id,submission_id,draft_pk,version,payload_hash)
    values(actor,task,new.id,receipt_draft,receipt_version,decode(intent->>'_payload_hash','hex'));
  if not found then raise exception 'lease_receipt_not_confirmed' using errcode='55000'; end if;
  if receipt_draft is not null then
    perform private.workspace_archive_confirmed(actor,receipt_draft,receipt_draft,receipt_version,new.id);
  end if;
  return new;
end $$;
revoke all on function private.workspace_lease_inserted() from public,anon,authenticated,service_role;
create or replace trigger workspace_lease_creation_receipt after insert on public.lease_transactions
  for each row when (nullif(current_setting('app.workspace_lease_intent',true),'') is not null)
  execute function private.workspace_lease_inserted();

create or replace function public.submit_lease_transaction_draft_v1(p_transaction jsonb,p_draft jsonb)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare actor uuid:=auth.uid(); item public.lease_transactions; saved jsonb; status jsonb;
  pk uuid:=(p_draft->>'draft_pk')::uuid;
  task uuid; prior jsonb; ctx jsonb; prior_lock text;
  previous_intent text:=current_setting('app.workspace_lease_intent',true);
begin
  if actor is null or jsonb_typeof(p_transaction) is distinct from 'object'
    or coalesce(p_draft->>'draft_id','') !~ '^new:[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
    or p_transaction ?| array['id','family_id','supersedes_id','record_status','version_no']
    then raise invalid_parameter_value; end if;
  task:=substring(p_draft->>'draft_id',5)::uuid;
  if pk is null then
    if p_draft ?| array['draft_pk','version'] or (p_draft->>'operation_id')::uuid is distinct from task
      or (p_draft->>'owner_id')::uuid is distinct from actor then raise insufficient_privilege; end if;
  elsif (p_draft->>'operation_id')::uuid is distinct from pk or (p_draft->>'version')::bigint is null then
    raise invalid_parameter_value;
  end if;
  -- A legacy client sends neither field. Preserve its industry values and the
  -- distinction between a missing answer and an explicit "unknown" selection.
  if (p_transaction ? 'lease_start_month') <> (p_transaction ? 'is_lease_start_unknown')
     or (p_transaction ? 'is_lease_start_unknown' and jsonb_typeof(p_transaction->'is_lease_start_unknown') <> 'boolean')
     then raise exception 'INVALID_LEASE_START_PAIR' using errcode='22023'; end if;
  if p_transaction->>'lease_start_month' ~ '^[0-9]{4}-[0-9]{2}$' then
    p_transaction:=jsonb_set(p_transaction,'{lease_start_month}',to_jsonb((p_transaction->>'lease_start_month')||'-01'));
  end if;
  if p_transaction ? 'lease_start_month' then
    if p_transaction->>'lease_start_month' is not null and
      (p_transaction->>'lease_start_month' !~ '^[0-9]{4}-(0[1-9]|1[0-2])-01$' or (p_transaction->>'is_lease_start_unknown')::boolean)
      then raise exception 'INVALID_LEASE_START_PAIR' using errcode='22023'; end if;
    p_transaction:=p_transaction||jsonb_build_object('industry',null,'sub_industry',null);
  end if;
  -- The deployed table has four NOT NULL flags with false defaults. An
  -- explicit column list bypasses those defaults for sparse legacy requests.
  -- Apply the defaults only to missing fields, without changing the receipt body.
  item:=jsonb_populate_record(null::public.lease_transactions,
    jsonb_build_object('is_manual_building',false,'is_manual_old_building',false,
      'is_face_rent_estimated',false,'is_effective_rent_estimated',false)||p_transaction);
  item.is_lease_start_unknown:=coalesce(item.is_lease_start_unknown,false);
  perform pg_advisory_xact_lock(hashtextextended('lease-create:'||actor::text||':'||task::text,0));
  prior:=public.lease_creation_receipt_v1(task,p_transaction);
  -- Also recognize receipts produced by the original bound-only writer.
  if prior is null and pk is not null then
    -- The original submission-status RPC has no NOWAIT clause. Bound its
    -- private reads only, preserving any shorter caller timeout and restoring
    -- normal lock behavior before touching the business row.
    prior_lock:=current_setting('lock_timeout');
    if prior_lock='0' or prior_lock::interval>interval '100 milliseconds' then
      perform set_config('lock_timeout','100ms',true);
    end if;
    status:=public.draft_submission_status(jsonb_build_object('owner_id',actor,'organization_id','colliers-china',
      'module','lease-submission','draft_id',p_draft->>'draft_id','operation_id',pk));
    perform set_config('lock_timeout',prior_lock,true);
    if status ? 'error' then raise insufficient_privilege; end if;
    if status->>'submitted'='true' then prior:=status->'receipt'||jsonb_build_object('draft_pk',pk); end if;
  end if;
  if prior is not null then
    if pk is not null and prior->>'draft_pk' is not null and
       ((prior->>'draft_pk')::uuid is distinct from pk or (prior->>'version')::bigint is distinct from (p_draft->>'version')::bigint)
      then raise exception 'draft_version_conflict' using errcode='40001'; end if;
    select to_jsonb(t) into saved from public.lease_transactions t where t.id=(prior->>'submission_id')::uuid;
    if saved is null or exists(select from jsonb_object_keys(p_transaction) k
      where saved->k is distinct from to_jsonb(item)->k) then
      raise exception 'submission_request_payload_mismatch' using errcode='22023';
    end if;
    return saved;
  end if;
  if p_transaction ? 'lease_start_month' then
    if item.lease_start_month is null and not item.is_lease_start_unknown
      then raise exception 'LEASE_START_REQUIRED' using errcode='22023'; end if;
  end if;
  ctx:=p_draft||jsonb_build_object('_workspace_tx',pg_current_xact_id()::text,
    '_payload_hash',encode(sha256(convert_to(p_transaction::text,'UTF8')),'hex'));
  perform set_config('app.workspace_lease_intent',pg_current_xact_id()::text||':'||ctx::text,true);
  insert into public.lease_transactions as t(
    company,suspected_company_fullname,enterprise_type,industry,sub_industry,
    demand_type,relocation_area_change,new_building,floor_info,floor,
    sub_market,district,building_grade,old_address,old_district,
    old_sub_market,old_building_grade,area_sqm,face_rent,lease_term_months,
    fit_out_months,rent_free_months,effective_rent,transaction_date,is_manual_building,
    is_manual_old_building,is_face_rent_estimated,is_effective_rent_estimated,transaction_year,transaction_quarter,
    lease_start_month,is_lease_start_unknown,
    remarks,submitter_id,submitter_name,original_submitter_id,original_submitter_name)
  values (
    item.company,item.suspected_company_fullname,item.enterprise_type,item.industry,item.sub_industry,
    item.demand_type,item.relocation_area_change,item.new_building,item.floor_info,item.floor,
    item.sub_market,item.district,item.building_grade,item.old_address,item.old_district,
    item.old_sub_market,item.old_building_grade,item.area_sqm,item.face_rent,item.lease_term_months,
    item.fit_out_months,item.rent_free_months,item.effective_rent,item.transaction_date,item.is_manual_building,
    item.is_manual_old_building,item.is_face_rent_estimated,item.is_effective_rent_estimated,item.transaction_year,item.transaction_quarter,
    item.lease_start_month,item.is_lease_start_unknown,
    item.remarks,item.submitter_id,item.submitter_name,item.original_submitter_id,item.original_submitter_name)
  returning to_jsonb(t) into saved;
  perform set_config('app.workspace_lease_intent',coalesce(previous_intent,''),true);
  if saved->>'id' is null then raise exception 'lease_insert_not_confirmed' using errcode='40001'; end if;
  -- RETURNING on the business row cannot attest that its AFTER trigger ran.
  -- Check the durable business receipt even if a trigger silently skipped it.
  prior:=public.lease_creation_receipt_v1(task,p_transaction);
  if prior->>'submission_id' is distinct from saved->>'id'
     or (prior->>'draft_pk')::uuid is distinct from pk
     or (prior->>'version')::bigint is distinct from (p_draft->>'version')::bigint then
    raise exception 'lease_receipt_not_confirmed' using errcode='55000';
  end if;
  return saved;
end $$;

revoke all on function public.submit_lease_transaction_draft_v1(jsonb,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.submit_lease_transaction_draft_v1(jsonb,jsonb) to authenticated;
commit;
