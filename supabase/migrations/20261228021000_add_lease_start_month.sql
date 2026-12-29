begin;

alter table public.lease_transactions
  add column lease_start_month date,
  add column is_lease_start_unknown boolean not null default false,
  add constraint lease_start_month_first_day check (
    lease_start_month is null or (isfinite(lease_start_month) and date_trunc('month', lease_start_month)::date = lease_start_month)
  ),
  add constraint lease_start_unknown_excludes_month check (
    not (is_lease_start_unknown and lease_start_month is not null)
  );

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
create function private.lease_read_fingerprint_v1(v public.lease_transactions_read_v1)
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
-- Fail atomically if any of the four hash sites or the editable list has drifted.
do $migration$
declare
  snapshot text:=pg_get_functiondef('private.ai_lease_research_snapshot(uuid,uuid,uuid,text)'::regprocedure);
  ih_snapshot text:=pg_get_functiondef('private.ih_ai_lease_research_snapshot(jsonb,uuid,uuid,uuid,text)'::regprocedure);
  revision text:=pg_get_functiondef('private.change_lease_version_v1(text,uuid,timestamptz,jsonb,text,text)'::regprocedure);
  old_hash constant text:=$hash$encode(sha256(convert_to(to_jsonb(v)::text,'UTF8')),'hex')$hash$;
  new_hash constant text:='private.lease_read_fingerprint_v1(v)';
  merge_step constant text:='current_row:=jsonb_populate_record(prior,patch);';
  anchor constant text:=$fields$'relocation_area_change','floor','old_district'$fields$;
begin
  if cardinality(string_to_array(snapshot,old_hash)) <> 2
    or cardinality(string_to_array(ih_snapshot,old_hash)) <> 2
    or cardinality(string_to_array(revision,old_hash)) <> 3
    or cardinality(string_to_array(revision,merge_step)) <> 2
    or cardinality(string_to_array(revision,anchor)) <> 2 then
    raise exception 'LEASE_START_MIGRATION_CONTRACT_MISMATCH';
  end if;
  revision:=replace(revision,anchor,anchor||$fields$,'lease_start_month','is_lease_start_unknown'$fields$);
  revision:=replace(revision,merge_step,$guard$
    if (patch ? 'lease_start_month') <> (patch ? 'is_lease_start_unknown')
      or (patch ? 'is_lease_start_unknown' and jsonb_typeof(patch->'is_lease_start_unknown') <> 'boolean')
      then raise exception 'INVALID_LEASE_START_PAIR' using errcode='22023'; end if;
    current_row:=jsonb_populate_record(prior,patch);
    if current_row.lease_start_month is not null and current_row.is_lease_start_unknown
      then raise exception 'INVALID_LEASE_START_PAIR' using errcode='22023'; end if;
    if current_row.lease_start_month is null and not current_row.is_lease_start_unknown
      and (prior.lease_start_month is not null or prior.is_lease_start_unknown)
      then raise exception 'LEASE_START_CANNOT_CLEAR' using errcode='22023'; end if;
  $guard$);
  execute replace(snapshot,old_hash,new_hash);
  execute replace(ih_snapshot,old_hash,new_hash);
  execute replace(revision,old_hash,new_hash);
end $migration$;

commit;
