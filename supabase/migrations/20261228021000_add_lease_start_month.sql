begin;
set local lock_timeout='100ms';
-- Never queue an ACCESS EXCLUSIVE lock behind a running query. Retry the
-- migration later if a reader or writer is active. Adding constant defaults is
-- metadata-only. Validation scans run after this short transaction commits.
lock table public.lease_transactions in access exclusive mode nowait;
alter table public.lease_transactions
  add column if not exists lease_start_month date,
  add column if not exists is_lease_start_unknown boolean not null default false;
do $constraints$
begin
  if not exists (select from pg_constraint where conrelid='public.lease_transactions'::regclass
      and conname='lease_start_month_first_day') then
    alter table public.lease_transactions add constraint lease_start_month_first_day check (
      lease_start_month is null or (isfinite(lease_start_month) and extract(day from lease_start_month)=1)
    ) not valid;
  end if;
  if not exists (select from pg_constraint where conrelid='public.lease_transactions'::regclass
      and conname='lease_start_unknown_excludes_month') then
    alter table public.lease_transactions add constraint lease_start_unknown_excludes_month check (
      not (is_lease_start_unknown and lease_start_month is not null)
    ) not valid;
  end if;
end $constraints$;

grant insert(lease_start_month,is_lease_start_unknown) on public.lease_transactions to authenticated;

-- Both new columns are appended to the base table and hence the active view.
create or replace view public.lease_transactions_active_v1 with (security_invoker=true) as
  select * from public.lease_transactions where record_status='active';

-- Keep the v19 mappings and the active-only live branch installed in phase 0.
create or replace view public.lease_transactions_read_v1
with (security_invoker=true)
as
select
  'live:'::text||l.id::text as read_id,
  'live'::text as record_source,
  l.id as source_record_id,
  null::text as source_uid,
  'BJ'::text as market_code,
  m.building_id,
  l.company,l.suspected_company_fullname,l.enterprise_type,l.industry,l.sub_industry,l.demand_type,
  l.new_building,l.sub_market,l.district,l.building_grade,l.floor,l.floor_info,
  l.old_address,l.old_sub_market,l.old_district,l.old_building_grade,
  l.area_sqm,l.face_rent,l.lease_term_months,l.fit_out_months,l.rent_free_months,l.effective_rent,
  null::numeric as management_fee,
  l.transaction_date,l.transaction_year,l.transaction_quarter::text as transaction_quarter,
  concat(l.transaction_year::text,l.transaction_quarter::text) as transaction_period,
  case when l.transaction_date is not null then 'date'
       when l.transaction_year is not null and l.transaction_quarter is not null then 'quarter'
       when l.transaction_year is not null then 'year'
       else 'unknown' end as transaction_time_precision,
  case when l.transaction_date is not null then l.transaction_date
       when l.transaction_year is not null and l.transaction_quarter::text='Q1' then make_date(l.transaction_year,1,1)
       when l.transaction_year is not null and l.transaction_quarter::text='Q2' then make_date(l.transaction_year,4,1)
       when l.transaction_year is not null and l.transaction_quarter::text='Q3' then make_date(l.transaction_year,7,1)
       when l.transaction_year is not null and l.transaction_quarter::text='Q4' then make_date(l.transaction_year,10,1)
       when l.transaction_year is not null then make_date(l.transaction_year,1,1)
       else null::date end as transaction_period_start,
  case when l.transaction_date is not null then l.transaction_date
       when l.transaction_year is not null and l.transaction_quarter::text='Q1' then make_date(l.transaction_year,3,31)
       when l.transaction_year is not null and l.transaction_quarter::text='Q2' then make_date(l.transaction_year,6,30)
       when l.transaction_year is not null and l.transaction_quarter::text='Q3' then make_date(l.transaction_year,9,30)
       when l.transaction_year is not null and l.transaction_quarter::text='Q4' then make_date(l.transaction_year,12,31)
       when l.transaction_year is not null then make_date(l.transaction_year,12,31)
       else null::date end as transaction_period_end,
  l.remarks,
  null::text as agency_company,
  null::text as agency_person,
  l.submitter_id,l.submitter_name,l.data_source::text as data_source,
  'OPERATIONAL'::text as quality_status,
  'broker_submitted_period'::text as period_source,
  l.created_at,l.updated_at,null::timestamptz as imported_at,
  case
    when m.building_id is not null and mb.tracking_scope='reference_only' then 'reference'
    when m.building_id is not null then 'exact'
    when coalesce(cardinality(pm.related_building_ids),0)>0 then 'project'
    else 'unmapped'
  end as building_match_scope,
  case when m.building_id is not null then array[m.building_id]
       else coalesce(pm.related_building_ids,'{}'::uuid[]) end as related_building_ids,
  l.lease_start_month, l.is_lease_start_unknown
from public.lease_transactions_active_v1 l
left join public.lease_building_name_map m
  on m.market_code='BJ' and m.alias_name=trim(l.new_building)
left join public.buildings mb on mb.id=m.building_id
left join lateral (
  select array_agg(distinct p.building_id order by p.building_id) related_building_ids
  from public.lease_building_project_map p
  where p.market_code='BJ' and p.alias_name=trim(l.new_building)
) pm on true

union all

select
  'history:'::text||h.source_uid as read_id,
  'history'::text as record_source,
  h.id as source_record_id,
  h.source_uid,
  'BJ'::text as market_code,
  coalesce(rm.building_id,m.building_id) as building_id,
  h.company,h.suspected_company_fullname,h.enterprise_type,h.industry,h.sub_industry,h.demand_type,
  h.new_building,h.sub_market,h.district,h.building_grade,h.floor,h.floor_info,
  h.old_address,h.old_sub_market,h.old_district,h.old_building_grade,
  h.area_sqm,h.face_rent,h.lease_term_months,h.fit_out_months,h.rent_free_months,h.effective_rent,h.management_fee,
  h.transaction_date,h.transaction_year,h.transaction_quarter::text as transaction_quarter,
  concat(h.transaction_year::text,h.transaction_quarter::text) as transaction_period,
  case when h.transaction_date is not null then 'date'
       when h.transaction_year is not null and h.transaction_quarter is not null then 'quarter'
       when h.transaction_year is not null then 'year'
       else 'unknown' end as transaction_time_precision,
  case when h.transaction_date is not null then h.transaction_date
       when h.transaction_year is not null and h.transaction_quarter::text='Q1' then make_date(h.transaction_year,1,1)
       when h.transaction_year is not null and h.transaction_quarter::text='Q2' then make_date(h.transaction_year,4,1)
       when h.transaction_year is not null and h.transaction_quarter::text='Q3' then make_date(h.transaction_year,7,1)
       when h.transaction_year is not null and h.transaction_quarter::text='Q4' then make_date(h.transaction_year,10,1)
       when h.transaction_year is not null then make_date(h.transaction_year,1,1)
       else null::date end as transaction_period_start,
  case when h.transaction_date is not null then h.transaction_date
       when h.transaction_year is not null and h.transaction_quarter::text='Q1' then make_date(h.transaction_year,3,31)
       when h.transaction_year is not null and h.transaction_quarter::text='Q2' then make_date(h.transaction_year,6,30)
       when h.transaction_year is not null and h.transaction_quarter::text='Q3' then make_date(h.transaction_year,9,30)
       when h.transaction_year is not null and h.transaction_quarter::text='Q4' then make_date(h.transaction_year,12,31)
       when h.transaction_year is not null then make_date(h.transaction_year,12,31)
       else null::date end as transaction_period_end,
  h.remarks,h.agency_company,h.agency_person,
  h.submitter_id,h.submitter_name,h.data_source::text as data_source,
  h.quality_status,h.period_source,h.created_at,h.updated_at,h.imported_at,
  case
    when coalesce(rm.building_id,m.building_id) is not null
         and rb.tracking_scope='reference_only' then 'reference'
    when rm.building_id is not null or m.building_id is not null then 'exact'
    when coalesce(cardinality(pm.related_building_ids),0)>0 then 'project'
    else 'unmapped'
  end as building_match_scope,
  case when rm.building_id is not null then array[rm.building_id]
       when m.building_id is not null then array[m.building_id]
       else coalesce(pm.related_building_ids,'{}'::uuid[]) end as related_building_ids,
  null::date as lease_start_month, false as is_lease_start_unknown
from public.lease_transactions_history h
left join public.lease_building_record_map rm
  on rm.source_uid=h.source_uid and rm.market_code='BJ'
left join public.lease_building_name_map m
  on m.market_code='BJ' and m.alias_name=trim(h.new_building)
left join public.buildings rb
  on rb.id=coalesce(rm.building_id,m.building_id)
left join lateral (
  select array_agg(distinct p.building_id order by p.building_id) related_building_ids
  from public.lease_building_project_map p
  where p.market_code='BJ' and p.alias_name=trim(h.new_building)
) pm on true;

-- Search embeds the read projection to avoid granting access to its mapping tables.
do $view$
begin
  execute format($sql$create or replace view private.lease_search_rows_v1 with (security_barrier=true) as
  select source_record_id as id, read_id,record_source,building_id,building_match_scope,related_building_ids,
    company,industry,sub_industry,demand_type,new_building,sub_market,district,area_sqm,face_rent,effective_rent,
    lease_term_months,transaction_year,transaction_quarter,transaction_period,transaction_time_precision,
    remarks,agency_company,agency_person,quality_status,submitter_id,lease_start_month,is_lease_start_unknown
  from (%s) as projected
  where (select private.has_unified_permission('business_read'))
    and (record_source='live' or (record_source='history' and (select private.is_admin())))$sql$,
      rtrim(pg_get_viewdef('public.lease_transactions_read_v1'::regclass,true),'; '));
end $view$;

-- Preserve the v1 JSON shape for legacy live rows and every imported history row.
-- Recorded months and explicit unknowns participate in new identity fingerprints.
create or replace function private.lease_read_fingerprint_v1(v public.lease_transactions_read_v1)
returns text language sql stable strict set search_path='' set timezone='UTC' as $$
  select encode(sha256(convert_to((
    case when (v).lease_start_month is null and not (v).is_lease_start_unknown
      then to_jsonb(v) - array['lease_start_month','is_lease_start_unknown']
      else to_jsonb(v) end
  )::text,'UTF8')),'hex');
$$;
revoke all on function private.lease_read_fingerprint_v1(public.lease_transactions_read_v1)
  from public,anon,authenticated,service_role;
grant execute on function private.lease_read_fingerprint_v1(public.lease_transactions_read_v1) to service_role;

-- Preserve the installed audit, manual-building flags, permissions and request receipts.
-- Fail atomically if any of the three hash sites or the editable list has drifted.
do $migration$
declare
  snapshot text:=pg_get_functiondef('private.ai_lease_research_snapshot(uuid,uuid,uuid,text)'::regprocedure);
  revision text:=pg_get_functiondef('private.change_lease_version_v1(text,uuid,timestamptz,jsonb,text,text)'::regprocedure);
  old_hash constant text:=$hash$encode(sha256(convert_to(to_jsonb(v)::text,'UTF8')),'hex')$hash$;
  new_hash constant text:='private.lease_read_fingerprint_v1(v)';
  merge_step constant text:='current_row:=jsonb_populate_record(prior,patch);';
  entry_step constant text:='if source_id_arg is null or op not in';
  anchor constant text:=$fields$'relocation_area_change','floor','old_district'$fields$;
begin
  if cardinality(string_to_array(snapshot,new_hash))=2
    and cardinality(string_to_array(revision,new_hash))=3
    and position('LEASE_START_CANNOT_CLEAR' in revision)>0
    and position('INVALID_LEASE_START_PAIR' in revision)>0 then return; end if;
  if cardinality(string_to_array(snapshot,old_hash)) <> 2
    or cardinality(string_to_array(revision,old_hash)) <> 3
    or cardinality(string_to_array(revision,entry_step)) <> 2
    or cardinality(string_to_array(revision,merge_step)) <> 2
    or cardinality(string_to_array(revision,anchor)) <> 2 then
    raise exception 'LEASE_START_MIGRATION_CONTRACT_MISMATCH';
  end if;
  revision:=replace(revision,anchor,anchor||$fields$,'lease_start_month','is_lease_start_unknown'$fields$);
  -- Normalize before comparing the immutable request body as well as before
  -- creating a new version. YYYY-MM and YYYY-MM-01 identify the same month.
  revision:=replace(revision,entry_step,$normalize$
    if op='revise' and patch->>'lease_start_month' ~ '^[0-9]{4}-(0[1-9]|1[0-2])$' then
      patch:=jsonb_set(patch,'{lease_start_month}',to_jsonb((patch->>'lease_start_month')||'-01'));
    end if;
    $normalize$||entry_step);
  revision:=replace(revision,merge_step,$guard$
    if (patch ? 'lease_start_month') <> (patch ? 'is_lease_start_unknown')
      or (patch ? 'is_lease_start_unknown' and jsonb_typeof(patch->'is_lease_start_unknown') <> 'boolean')
      or (patch->>'lease_start_month' is not null and patch->>'lease_start_month' !~ '^[0-9]{4}-(0[1-9]|1[0-2])-01$')
      then raise exception 'INVALID_LEASE_START_PAIR' using errcode='22023'; end if;
    current_row:=jsonb_populate_record(prior,patch);
    if current_row.lease_start_month is not null and current_row.is_lease_start_unknown
      then raise exception 'INVALID_LEASE_START_PAIR' using errcode='22023'; end if;
    if current_row.lease_start_month is null and not current_row.is_lease_start_unknown
      and (prior.lease_start_month is not null or prior.is_lease_start_unknown)
      then raise exception 'LEASE_START_CANNOT_CLEAR' using errcode='22023'; end if;
  $guard$);
  execute replace(snapshot,old_hash,new_hash);
  execute replace(revision,old_hash,new_hash);
end $migration$;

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
  item:=jsonb_populate_record(null::public.lease_transactions,p_transaction);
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

-- SHARE UPDATE EXCLUSIVE permits ordinary INSERT, UPDATE and DELETE.
begin;
set local lock_timeout='100ms';
lock table public.lease_transactions in share update exclusive mode nowait;
alter table public.lease_transactions
  validate constraint lease_start_month_first_day,
  validate constraint lease_start_unknown_excludes_month;
commit;
