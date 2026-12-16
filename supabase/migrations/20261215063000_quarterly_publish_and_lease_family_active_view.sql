begin;
set local search_path = pg_catalog;

-- A full rollback reinserts the original snapshot, even when its legacy values
-- fail today's contract. A function-local setting restores the guard on return.
alter table public.building_metrics drop constraint if exists building_metrics_valid_vacancy;
create or replace function private.validate_building_metric_vacancy() returns trigger
language plpgsql set search_path='' as $$
declare tolerance numeric;
begin
  -- Lock metadata may change on an archived snapshot with legacy values.
  if tg_op='UPDATE' and not (
    new.vacancy_rate is distinct from old.vacancy_rate or
    new.vacant_area is distinct from old.vacant_area or
    new.total_area is distinct from old.total_area
  ) then return new; end if;
  if tg_op='INSERT' and current_setting('app.quarterly_publish_rollback',true)='on'
    and current_user=pg_get_userbyid((select proowner from pg_proc
      where oid='public.rollback_quarterly_publish_v1(uuid,text)'::regprocedure))
    then return new; end if;
  if new.vacancy_rate not between 0 and 1 or new.vacant_area<0 or new.vacant_area>new.total_area
    then raise exception 'INVALID_BUILDING_METRIC_VACANCY' using errcode='23514'; end if;
  if new.total_area>0 and new.vacant_area is not null and new.vacancy_rate is not null then
    select (value->>'vacancy_area_mismatch_pp')::numeric into tolerance
      from public.site_system_config where key='anomaly_thresholds';
    if abs(new.vacancy_rate::numeric*100-new.vacant_area::numeric*100/new.total_area::numeric)>coalesce(tolerance,0.011)
      then raise exception 'VACANCY_AREA_MISMATCH' using errcode='23514'; end if;
  end if;
  return new;
end $$;
revoke all on function private.validate_building_metric_vacancy() from public,anon,authenticated,service_role;
drop trigger if exists building_metrics_valid_vacancy on public.building_metrics;
create trigger building_metrics_valid_vacancy before insert or update on public.building_metrics
  for each row execute function private.validate_building_metric_vacancy();

-- Publication is separate from submission, period rollover and future supply.
-- Lock the authenticated profile for the duration of the write, including retries.
create or replace function private.foundation_actor_v1(admin_only boolean)
returns public.user_roles language plpgsql set search_path='' as $$
declare actor public.user_roles;
begin
  if auth.uid() is null or
    coalesce(nullif(current_setting('request.headers',true),'')::jsonb,'{}') ? 'x-colliers-impersonate-user'
    then raise exception 'REAL_ACTOR_REQUIRED' using errcode='42501'; end if;
  select r.* into actor from public.user_roles r join auth.users u on u.id=r.user_id
    where r.user_id=auth.uid() and u.deleted_at is null
      and (u.banned_until is null or u.banned_until<=clock_timestamp())
      and coalesce(to_jsonb(u)->'raw_app_meta_data'->>'must_change_password','false')<>'true'
      and (r.role='admin' or (not admin_only and r.role='editor'))
    for share of r,u;
  if not found then raise exception 'ACTOR_FORBIDDEN' using errcode='42501'; end if;
  perform 1 from public.site_system_config where key='role_ai_policy' for share;
  if not private.can_write_business_data() then raise exception 'BUSINESS_WRITE_DENIED' using errcode='42501'; end if;
  return actor;
end $$;
revoke all on function private.foundation_actor_v1(boolean) from public,anon,authenticated,service_role;

create table if not exists public.quarterly_publish_snapshots (
  id uuid primary key default gen_random_uuid(),
  record_year int not null, record_quarter int not null check(record_quarter between 1 and 4),
  snapshot_kind text not null check(snapshot_kind in ('full_publish','single_patch','rollback')),
  published_by uuid not null, published_at timestamptz not null default clock_timestamp(),
  building_count int not null check(building_count>=0),
  previous_metrics jsonb not null check(jsonb_typeof(previous_metrics)='array'), notes text
);
create index if not exists quarterly_publish_period_idx on public.quarterly_publish_snapshots
  (record_year,record_quarter,published_at desc);
create table if not exists public.building_metric_change_history (
  id uuid primary key default gen_random_uuid(),
  snapshot_id uuid not null references public.quarterly_publish_snapshots(id),
  building_id uuid not null, submission_id uuid, changed_by uuid not null,
  changed_at timestamptz not null default clock_timestamp(),
  old_values jsonb, new_values jsonb, unique(snapshot_id,building_id)
);
create index if not exists metric_history_building_idx on public.building_metric_change_history(building_id,changed_at desc);
alter table public.quarterly_publish_snapshots enable row level security;
alter table public.building_metric_change_history enable row level security;
revoke all on public.quarterly_publish_snapshots,public.building_metric_change_history from public,anon,authenticated,service_role;
grant select on public.quarterly_publish_snapshots,public.building_metric_change_history to authenticated,service_role;
drop policy if exists snapshot_admin_read on public.quarterly_publish_snapshots;
create policy snapshot_admin_read on public.quarterly_publish_snapshots for select to authenticated using ((select private.is_admin()));
drop policy if exists metric_history_admin_read on public.building_metric_change_history;
create policy metric_history_admin_read on public.building_metric_change_history for select to authenticated using ((select private.is_admin()));

-- One materialised set of submissions per call. Concurrent edits cannot give
-- validation and publication different inputs. Serialize with other metric writes,
-- including legacy administrative imports that do not take advisory locks.
create or replace function private.write_quarterly_metrics_v1(
  p_year int,p_quarter int,p_building_id uuid,p_notes text,p_rollback uuid
) returns uuid language plpgsql set search_path='' as $$
declare
  actor public.user_roles := private.foundation_actor_v1(true);
  kind text := case when p_rollback is not null then 'rollback'
                    when p_building_id is null then 'full_publish' else 'single_patch' end;
  snap uuid; prior jsonb; restore_rows jsonb; inputs jsonb; n int;
  s public.quarterly_submissions; tolerance numeric;
begin
  if kind='rollback' then
    if nullif(btrim(p_notes),'') is null then raise exception 'ROLLBACK_REASON_REQUIRED'; end if;
    select record_year,record_quarter,previous_metrics into p_year,p_quarter,restore_rows
    from public.quarterly_publish_snapshots where id=p_rollback and snapshot_kind='full_publish';
    if not found then raise exception 'FULL_PUBLISH_SNAPSHOT_REQUIRED'; end if;
  end if;
  if p_year is null or p_year not between 1 and 9999 or p_quarter is null or p_quarter not between 1 and 4
    then raise exception 'INVALID_QUARTER'; end if;
  lock table public.building_metrics in share row exclusive mode;
  if kind='single_patch' and not exists (
    select from public.building_metrics where record_year=p_year and record_quarter=p_quarter
      and is_locked and not is_draft
  ) then raise exception 'QUARTER_NOT_PUBLISHED'; end if;

  select coalesce(jsonb_agg(to_jsonb(m) order by m.building_id),'[]') into prior
    from public.building_metrics m where m.record_year=p_year and m.record_quarter=p_quarter
    and (p_building_id is null or m.building_id=p_building_id);
  if kind='rollback' then
    n:=jsonb_array_length(restore_rows);
  else
    select jsonb_agg(to_jsonb(t) order by t.building_id) into inputs from (
      select distinct on (q.building_id) q.* from public.quarterly_submissions q
      where q.record_year=p_year and q.record_quarter=p_quarter
        and (p_building_id is null or q.building_id=p_building_id)
      order by q.building_id,q.created_at desc nulls last,q.updated_at desc nulls last,q.id desc
    ) t;
    if inputs is null then raise exception 'NO_QUARTERLY_SUBMISSIONS'; end if;
    n:=jsonb_array_length(inputs);
    select (value->>'vacancy_area_mismatch_pp')::numeric into tolerance
      from public.site_system_config where key='anomaly_thresholds';
    for s in select * from jsonb_populate_recordset(null::public.quarterly_submissions,inputs) loop
      if s.vacancy_rate is null or s.vacancy_rate not between 0 and 100
        then raise exception 'INVALID_VACANCY_PERCENT building=%',s.building_id; end if;
      if s.total_area is null or s.total_area<=0 or s.total_area>='Infinity'::numeric
        then raise exception 'INVALID_TOTAL_AREA building=%',s.building_id; end if;
      if s.vacant_area is null or s.vacant_area not between 0 and s.total_area
        then raise exception 'INVALID_VACANT_AREA building=%',s.building_id; end if;
      if abs(s.vacancy_rate - s.vacant_area*100.0/s.total_area)>coalesce(tolerance,0.011)
        then raise exception 'VACANCY_AREA_MISMATCH building=%',s.building_id; end if;
      if exists(select from unnest(array[s.asking_rent,s.face_rent,s.management_fee,s.net_effective_rent]) r
        where r<0 or r>='Infinity'::numeric) then raise exception 'INVALID_RENT building=%',s.building_id; end if;
      if s.rent_free_period not between 0 and 36
        then raise exception 'INVALID_RENT_FREE_PERIOD building=%',s.building_id; end if;
    end loop;
  end if;

  insert into public.quarterly_publish_snapshots(record_year,record_quarter,snapshot_kind,published_by,building_count,previous_metrics,notes)
    values(p_year,p_quarter,kind,actor.user_id,n,prior,p_notes) returning id into snap;
  if kind='rollback' then
    -- Replace only changed rows. Reinsert complete snapshots to preserve original
    -- identity, timestamps, flags and all optional values despite the UPDATE trigger.
    with original as materialized (
      select (x->>'id')::bigint id,x as saved from jsonb_array_elements(restore_rows) x
    )
    delete from public.building_metrics m where m.record_year=p_year and m.record_quarter=p_quarter
      and not exists(select from original o where o.id=m.id and o.saved=to_jsonb(m));
    insert into public.building_metrics
      select r.* from jsonb_populate_recordset(null::public.building_metrics,restore_rows) r
      where not exists(select from public.building_metrics m where m.id=r.id
        and m.record_year=p_year and m.record_quarter=p_quarter);
  else
    insert into public.building_metrics as m
      (building_id,record_year,record_quarter,total_area,vacant_area,vacancy_rate,asking_rent,management_fee,
       face_rent,rent_free_period,net_effective_rent,is_locked,is_draft,data_source,locked_at,locked_by)
    select q.building_id,p_year,p_quarter,q.total_area,q.vacant_area,q.vacancy_rate / 100.0,
      q.asking_rent,q.management_fee,q.face_rent,q.rent_free_period,q.net_effective_rent,
      true,false,'quarterly_publish_v1',now(),auth.uid()
    from jsonb_populate_recordset(null::public.quarterly_submissions,inputs) q
    on conflict(building_id,record_year,record_quarter) do update set
      total_area=excluded.total_area,vacant_area=excluded.vacant_area,vacancy_rate=excluded.vacancy_rate,
      asking_rent=excluded.asking_rent,management_fee=excluded.management_fee,face_rent=excluded.face_rent,
      rent_free_period=excluded.rent_free_period,net_effective_rent=excluded.net_effective_rent,
      is_locked=true,is_draft=false,data_source=excluded.data_source,locked_at=excluded.locked_at,locked_by=excluded.locked_by,
      rent_qoq_change=case when m.net_effective_rent is not distinct from excluded.net_effective_rent then m.rent_qoq_change end,
      rent_yoy_change=case when m.net_effective_rent is not distinct from excluded.net_effective_rent then m.rent_yoy_change end,
      vacant_area_qoq_change=case when m.vacant_area is not distinct from excluded.vacant_area then m.vacant_area_qoq_change end;
  end if;
  with before_rows as (select * from jsonb_populate_recordset(null::public.building_metrics,prior)),
  after_rows as (select * from public.building_metrics m where m.record_year=p_year and m.record_quarter=p_quarter
      and (p_building_id is null or m.building_id=p_building_id))
  insert into public.building_metric_change_history(snapshot_id,building_id,submission_id,changed_by,old_values,new_values)
    select snap,coalesce(b.building_id,a.building_id),q.id,actor.user_id,to_jsonb(b),to_jsonb(a)
    from before_rows b full join after_rows a using(building_id)
    left join jsonb_populate_recordset(null::public.quarterly_submissions,inputs) q using(building_id)
    where to_jsonb(b) is distinct from to_jsonb(a);
  insert into public.audit_logs(user_id,action_type,request_source,module,target_table,target_id,details)
    values(actor.user_id::text,case kind when 'full_publish' then 'QUARTERLY_PUBLISH' when 'single_patch' then 'QUARTERLY_PATCH'
      else 'QUARTERLY_ROLLBACK' end,'server_rpc','update','building_metrics',coalesce(p_building_id,snap)::text,
      jsonb_build_object('snapshot_id',snap,'record_year',p_year,'record_quarter',p_quarter,'building_count',n,
        'building_id',p_building_id,'reason',p_notes,'rollback_of',p_rollback));
  return snap;
end $$;
revoke all on function private.write_quarterly_metrics_v1(int,int,uuid,text,uuid) from public,anon,authenticated,service_role;

create or replace function public.publish_quarterly_metrics_v1(p_year int,p_quarter int,p_notes text default null)
returns uuid language sql security definer set search_path='' as $$
  select private.write_quarterly_metrics_v1(p_year,p_quarter,null,p_notes,null);
$$;
create or replace function public.patch_published_building_metric_v1(p_building_id uuid,p_year int,p_quarter int,p_reason text default null)
returns uuid language plpgsql security definer set search_path='' as $$
begin
  if p_building_id is null then raise exception 'BUILDING_REQUIRED'; end if;
  return private.write_quarterly_metrics_v1(p_year,p_quarter,p_building_id,p_reason,null);
end $$;
create or replace function public.rollback_quarterly_publish_v1(p_snapshot_id uuid,p_reason text)
returns uuid language plpgsql security definer set search_path='' as $$
declare
  result uuid;
begin
  if p_snapshot_id is null then raise exception 'FULL_PUBLISH_SNAPSHOT_REQUIRED'; end if;
  perform set_config('app.quarterly_publish_rollback','on',true);
  result := private.write_quarterly_metrics_v1(null,null,null,p_reason,p_snapshot_id);
  perform set_config('app.quarterly_publish_rollback','off',true);
  return result;
exception when others then
  perform set_config('app.quarterly_publish_rollback','off',true);
  raise;
end $$;

alter table public.lease_transactions
  add column if not exists family_id uuid,
  add column if not exists version_no integer not null default 1 check(version_no>=1),
  add column if not exists record_status text not null default 'active' check(record_status in ('active','superseded','voided')),
  add column if not exists supersedes_id uuid references public.lease_transactions(id),
  add column if not exists modified_by uuid,
  add column if not exists modified_by_name text,
  add column if not exists modification_reason text,
  add column if not exists voided_at timestamptz,
  add column if not exists voided_by uuid,
  add column if not exists voided_by_name text,
  add column if not exists void_reason text;

-- Metadata backfill must not change the optimistic lock token or invent broker edits.
alter table public.lease_transactions disable trigger lease_transactions_set_updated_at;
alter table public.lease_transactions disable trigger lease_transactions_audit_update;
update public.lease_transactions set family_id=id where family_id is null;
alter table public.lease_transactions enable trigger lease_transactions_audit_update;
alter table public.lease_transactions enable trigger lease_transactions_set_updated_at;
alter table public.lease_transactions alter column family_id set default gen_random_uuid(),
  alter column family_id set not null;
create unique index if not exists uq_lease_transactions_family_active
  on public.lease_transactions(family_id) where record_status='active';
create index if not exists idx_lease_transactions_family_version on public.lease_transactions(family_id,version_no desc);
create index if not exists idx_lease_transactions_status_created on public.lease_transactions(record_status,created_at desc);
create index if not exists idx_lease_transactions_supersedes on public.lease_transactions(supersedes_id) where supersedes_id is not null;

-- Enforce the same classification contract for API, grid and direct INSERTs.
-- Revisions of unrelated fields may retain a previously valid retired label.
create or replace function private.lease_industry_check() returns trigger
language plpgsql security definer set search_path='' as $$
declare cfg jsonb; canonical text; matches int;
begin
  if new.industry is null and new.sub_industry is null then return new; end if;
  if new.supersedes_id is not null and exists(select from public.lease_transactions t
    where t.id=new.supersedes_id and t.industry is not distinct from new.industry
      and t.sub_industry is not distinct from new.sub_industry) then return new; end if;
  select value into cfg from public.site_system_config where key='industry_dictionary' and schema_version=1 for share;
  new.industry:=coalesce(cfg->'aliases'->>btrim(new.industry),btrim(new.industry));
  new.sub_industry:=coalesce(cfg->'aliases'->>btrim(new.sub_industry),btrim(new.sub_industry));
  if nullif(new.sub_industry,'') is null or not exists(select from public.industry_classification
    where is_active and industry_level1=new.industry and sub_industry is not null)
    then raise exception 'INVALID_LEASE_INDUSTRY' using errcode='23514'; end if;
  if exists(select from public.industry_classification where is_active and industry_level1=new.industry
    and sub_industry=new.sub_industry) then return new; end if;
  select min(sub_industry),count(*) into canonical,matches from public.industry_classification
    where is_active and industry_level1=new.industry and new.sub_industry=any(aliases);
  if matches=1 then new.sub_industry:=canonical;
  elsif matches>1 or cfg->'custom_sub_industry_allowed' is distinct from 'true'::jsonb
    or exists(select from public.industry_classification where industry_level1=new.industry
      and not is_active and (sub_industry=new.sub_industry or new.sub_industry=any(aliases)))
    then raise exception 'INVALID_LEASE_SUB_INDUSTRY' using errcode='23514';
  end if;
  return new;
end $$;
revoke all on function private.lease_industry_check() from public,anon,authenticated,service_role;
drop trigger if exists lease_industry_check on public.lease_transactions;
create trigger lease_industry_check before insert or update of industry,sub_industry on public.lease_transactions
  for each row execute function private.lease_industry_check();

-- Legacy and dynamic browser reads are also scoped. Only the definer RPCs may
-- choose a family, change a version or transfer ownership. Retain original INSERT RLS.
drop policy if exists "business writers delete own lease transactions" on public.lease_transactions;
drop policy if exists "authenticated users delete own lease transactions" on public.lease_transactions;
drop policy if exists "business writers and admins update lease transactions" on public.lease_transactions;
drop policy if exists lease_active_read on public.lease_transactions;
create policy lease_active_read on public.lease_transactions as restrictive for select to authenticated
  using(record_status='active' and (select private.has_unified_permission('business_read')));
revoke insert,update,delete,truncate on public.lease_transactions from public,anon,authenticated;
grant insert(company,suspected_company_fullname,enterprise_type,industry,sub_industry,demand_type,
  new_building,sub_market,district,building_grade,floor_info,old_address,old_sub_market,old_building_grade,
  area_sqm,face_rent,lease_term_months,fit_out_months,rent_free_months,effective_rent,transaction_date,
  transaction_year,transaction_quarter,remarks,data_source,submitter_id,submitter_name,is_face_rent_estimated,
  is_effective_rent_estimated,relocation_area_change,floor,original_submitter_id,original_submitter_name,old_district)
  on public.lease_transactions to authenticated;

create or replace view public.lease_transactions_active_v1 with (security_invoker=true) as
  select * from public.lease_transactions where record_status='active';
revoke all on public.lease_transactions_active_v1 from public,anon,authenticated,service_role;
grant select on public.lease_transactions_active_v1 to authenticated,service_role;

-- Rebind only the live branch, retaining the installed alias/period/history
-- projection. lease_expiry_source_v2, ai_lease_research_snapshot and
-- ai_lease_expiry_leads all read this security-invoker UNION view.
do $$
declare definition text;
begin
  select pg_get_viewdef('public.lease_transactions_read_v1'::regclass,true) into definition;
  if definition !~ '\mlease_transactions_active_v1\M' then
    definition:=regexp_replace(definition,'\mFROM (public\.)?lease_transactions\M','FROM public.lease_transactions_active_v1','gi');
    if definition !~ '\mlease_transactions_active_v1\M' then raise exception 'LIVE_READ_BRANCH_MISSING'; end if;
    execute 'create or replace view public.lease_transactions_read_v1 with(security_invoker=true) as '||definition;
  end if;
end $$;

-- Lock only current records in pre-existing transfer and expiry-save RPCs.
-- Preserve their existing grants, checks, retry receipts and source fingerprints.
do $$
declare proc regprocedure; definition text; rewritten text;
begin
  foreach proc in array array[
    'public.transfer_lease_submission_v1(uuid,uuid,uuid,uuid,text,timestamptz)'::regprocedure,
    to_regprocedure('private.lease_expiry_save_v2(uuid,uuid,integer,text,uuid,text,text,text,text)')
  ] loop
    if proc is null then continue; end if;
    definition:=pg_get_functiondef(proc);
    rewritten:=regexp_replace(definition,'\mfrom public\.lease_transactions\M','from public.lease_transactions_active_v1','gi');
    if rewritten !~ '\mlease_transactions_active_v1\M' then raise exception 'LIVE_LOCK_BRANCH_MISSING %',proc; end if;
    if rewritten<>definition then execute rewritten; end if;
  end loop;
end $$;

-- Changing both parts of the live reference in one UPDATE moves all event
-- foreign keys, while immutable request/result JSON retains the original evidence.
alter table public.lease_expiry_review_events drop constraint if exists lease_expiry_events_source_fk;
alter table public.lease_expiry_review_events add constraint lease_expiry_events_source_fk
  foreign key(source_kind,source_id) references public.lease_expiry_reviews(source_kind,source_id) on update cascade;

create table if not exists private.lease_version_requests (
  actor_id uuid not null, request_id text not null, request_body jsonb not null,
  result jsonb not null, created_at timestamptz not null default now(), primary key(actor_id,request_id)
);
alter table private.lease_version_requests enable row level security;
revoke all on private.lease_version_requests from public,anon,authenticated,service_role;

-- A version change already appends a single field-level business event.
-- Ordinary inserts and ownership transfers still pass through these triggers.
drop trigger if exists lease_transactions_audit_update on public.lease_transactions;
create trigger lease_transactions_audit_update after update on public.lease_transactions
  for each row when (current_setting('app.lease_rpc_audit_handled',true) is distinct from 'on')
  execute function private.audit_lease_transaction_update();
drop trigger if exists audit_critical_lease_lifecycle on public.lease_transactions;
create trigger audit_critical_lease_lifecycle after insert or delete on public.lease_transactions
  for each row when (current_setting('app.lease_rpc_audit_handled',true) is distinct from 'on')
  execute function private.audit_critical_business_change('{company,new_building,area_sqm,face_rent,effective_rent,submitter_id,transaction_year,transaction_quarter}');

create or replace function private.change_lease_version_v1(
  op text,source_id_arg uuid,expected_at timestamptz,patch jsonb,reason text,request_key text
) returns jsonb language plpgsql set search_path='' set timezone='UTC' as $$
declare
  actor public.user_roles := private.foundation_actor_v1(op<>'revise');
  actor_name text := coalesce(nullif(btrim(actor.chinese_name),''),nullif(btrim(actor.full_name),''),actor.user_id::text);
  prior public.lease_transactions; current_row public.lease_transactions; receipt private.lease_version_requests;
  body jsonb; changes jsonb; action text; prior_live_fingerprint text;
  editable constant text[]:=array['company','suspected_company_fullname','enterprise_type','industry','sub_industry',
    'demand_type','new_building','sub_market','district','building_grade','floor_info','old_address','old_sub_market',
    'old_building_grade','area_sqm','face_rent','lease_term_months','fit_out_months','rent_free_months','effective_rent',
    'transaction_date','transaction_year','transaction_quarter','remarks','is_face_rent_estimated',
    'is_effective_rent_estimated','relocation_area_change','floor','old_district'];
begin
  if source_id_arg is null or op not in ('revise','void','restore') then raise exception 'INVALID_LEASE_OPERATION'; end if;
  if request_key is not null then
    if btrim(request_key)='' or length(request_key)>256 then raise exception 'INVALID_REQUEST_ID'; end if;
    body:=jsonb_build_array(op,source_id_arg,expected_at,patch,reason);
    perform pg_advisory_xact_lock(hashtextextended('lease-version:'||actor.user_id::text||':'||request_key,0));
    select * into receipt from private.lease_version_requests
      where actor_id=actor.user_id and request_id=request_key;
    if found then
      if receipt.request_body is distinct from body then raise exception 'REQUEST_PAYLOAD_MISMATCH'; end if;
      return receipt.result;
    end if;
  end if;
  select * into prior from public.lease_transactions where id=source_id_arg for update;
  if not found then raise exception 'LEASE_NOT_FOUND'; end if;
  if actor.role<>'admin' and prior.submitter_id::text is distinct from actor.user_id::text
    then raise exception 'LEASE_NOT_OWNER' using errcode='42501'; end if;
  if prior.record_status<>(case when op='restore' then 'voided' else 'active' end)
    then raise exception 'LEASE_VERSION_CONFLICT'; end if;
  if op='revise' then
    if expected_at is null or prior.updated_at is distinct from expected_at then raise exception 'LEASE_VERSION_CONFLICT'; end if;
    if jsonb_typeof(patch) is distinct from 'object' or patch='{}' or patch-editable<>'{}'
      then raise exception 'INVALID_LEASE_PATCH'; end if;
    current_row:=jsonb_populate_record(prior,patch);
    if current_row.transaction_date is not null and (
      current_row.transaction_year is distinct from extract(year from current_row.transaction_date)::int
      or current_row.transaction_quarter is distinct from 'Q'||extract(quarter from current_row.transaction_date)::int
    ) then raise exception 'LEASE_DATE_PERIOD_MISMATCH' using errcode='22023'; end if;
    if exists(select from unnest(array[current_row.area_sqm,current_row.face_rent,current_row.effective_rent,
        current_row.lease_term_months,current_row.fit_out_months,current_row.rent_free_months]) n
        where n>='Infinity'::numeric) then raise exception 'INVALID_LEASE_NUMBER'; end if;
    if current_row is not distinct from prior then
      -- A no-op acknowledges the request without adding a revision or a fake audit.
      if request_key is not null then
        insert into private.lease_version_requests(actor_id,request_id,request_body,result)
          values(actor.user_id,request_key,body,to_jsonb(prior));
      end if;
      return to_jsonb(prior);
    end if;
    current_row.id:=gen_random_uuid();
    current_row.version_no:=prior.version_no+1;
    current_row.supersedes_id:=prior.id;
    current_row.modified_by:=actor.user_id;
    current_row.modified_by_name:=actor_name;
    current_row.modification_reason:=nullif(btrim(reason),'');
    current_row.updated_at:=clock_timestamp();
    current_row.voided_at:=null; current_row.voided_by:=null;
    current_row.voided_by_name:=null; current_row.void_reason:=null;
    -- Capture the same projection as AI before the old row leaves the active view.
    if exists(select 1 from private.ai_lease_verified_duplicates where live_id=prior.id) then
      select encode(sha256(convert_to(to_jsonb(v)::text,'UTF8')),'hex') into prior_live_fingerprint
      from public.lease_transactions_read_v1 v
      where v.record_source='live' and v.source_record_id=prior.id;
    end if;
    -- Keep the original creation date so a correction never counts as a new weekly submission.
    update public.lease_transactions set record_status='superseded' where id=prior.id;
    insert into public.lease_transactions select current_row.* returning * into current_row;
    update public.lease_expiry_reviews set source_id=current_row.id,live_source_id=current_row.id
      where source_kind='live' and (source_id=prior.id or live_source_id=prior.id);
    -- Carry forward a verified identity only if its live fingerprint is still current.
    -- The replacement fingerprint includes the new ID.
    update private.ai_lease_verified_duplicates d set live_id=current_row.id,
      live_fingerprint=encode(sha256(convert_to(to_jsonb(v)::text,'UTF8')),'hex')
      from public.lease_transactions_read_v1 v
      where d.live_id=prior.id and d.live_fingerprint=prior_live_fingerprint
        and v.record_source='live' and v.source_record_id=current_row.id;
    action:='LEASE_TRANSACTION_UPDATE';
  elsif op='void' then
    if nullif(btrim(reason),'') is null then raise exception 'VOID_REASON_REQUIRED'; end if;
    update public.lease_transactions set record_status='voided',voided_at=clock_timestamp(),
      voided_by=actor.user_id,voided_by_name=actor_name,void_reason=btrim(reason)
      where id=prior.id returning * into current_row;
    action:='LEASE_TRANSACTION_VOID';
  else
    if exists(select from public.lease_transactions_active_v1 where family_id=prior.family_id)
      then raise exception 'LEASE_FAMILY_ALREADY_ACTIVE'; end if;
    -- The unique index also arbitrates two concurrent restores.
    update public.lease_transactions set record_status='active',voided_at=null,voided_by=null,
      voided_by_name=null,void_reason=null where id=prior.id returning * into current_row;
    action:='LEASE_TRANSACTION_RESTORE';
  end if;
  select coalesce(jsonb_object_agg(k,jsonb_build_object('old',to_jsonb(prior)->k,'new',v)),'{}')
    into changes from jsonb_each(to_jsonb(current_row)) e(k,v)
    where (op<>'revise' or k=any(editable)) and to_jsonb(prior)->k is distinct from v;
  insert into public.audit_logs(user_id,action_type,request_source,module,target_table,target_id,target_name,
    old_values,new_values,details,event_id,occurred_at)
    values(actor.user_id::text,action,'server_rpc','lease-submission','lease_transactions',current_row.id::text,
      concat_ws(' · ',current_row.company,current_row.new_building),to_jsonb(prior),to_jsonb(current_row),
      jsonb_build_object('operation',op,'request_id',request_key,'family_id',prior.family_id,
        'source_id',prior.id,'result_id',current_row.id,'version_no',current_row.version_no,
        'original_submitter_id',prior.original_submitter_id,'original_submitter_name',prior.original_submitter_name,
        'submitter_id',prior.submitter_id,'modified_by',actor.user_id,'modified_by_name',actor_name,
        'is_admin_override',actor.role='admin' and prior.submitter_id::text is distinct from actor.user_id::text,
        'reason',reason,'changed_fields',changes,'change_count',(select count(*) from jsonb_object_keys(changes))),
      gen_random_uuid()::text,clock_timestamp());
  if request_key is not null then
    insert into private.lease_version_requests(actor_id,request_id,request_body,result)
      values(actor.user_id,request_key,body,to_jsonb(current_row));
  end if;
  return to_jsonb(current_row);
end $$;
revoke all on function private.change_lease_version_v1(text,uuid,timestamptz,jsonb,text,text) from public,anon,authenticated,service_role;

create or replace function public.revise_lease_transaction_v1(
  p_source_id uuid,p_expected_updated_at timestamptz,p_patch jsonb,p_reason text default null,p_request_id text default null
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  result jsonb;
begin
  perform set_config('app.lease_rpc_audit_handled','on',true);
  result := private.change_lease_version_v1('revise',p_source_id,p_expected_updated_at,p_patch,p_reason,p_request_id);
  perform set_config('app.lease_rpc_audit_handled','off',true);
  return result;
exception when others then
  perform set_config('app.lease_rpc_audit_handled','off',true);
  raise;
end $$;
create or replace function public.void_lease_transaction_v1(p_id uuid,p_reason text,p_request_id text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  result jsonb;
begin
  perform set_config('app.lease_rpc_audit_handled','on',true);
  result := private.change_lease_version_v1('void',p_id,null,null,p_reason,p_request_id);
  perform set_config('app.lease_rpc_audit_handled','off',true);
  return result;
exception when others then
  perform set_config('app.lease_rpc_audit_handled','off',true);
  raise;
end $$;
create or replace function public.restore_lease_transaction_v1(p_id uuid,p_reason text default null,p_request_id text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  result jsonb;
begin
  perform set_config('app.lease_rpc_audit_handled','on',true);
  result := private.change_lease_version_v1('restore',p_id,null,null,p_reason,p_request_id);
  perform set_config('app.lease_rpc_audit_handled','off',true);
  return result;
exception when others then
  perform set_config('app.lease_rpc_audit_handled','off',true);
  raise;
end $$;

revoke all on function public.publish_quarterly_metrics_v1(int,int,text),
  public.patch_published_building_metric_v1(uuid,int,int,text),public.rollback_quarterly_publish_v1(uuid,text),
  public.revise_lease_transaction_v1(uuid,timestamptz,jsonb,text,text),
  public.void_lease_transaction_v1(uuid,text,text),public.restore_lease_transaction_v1(uuid,text,text)
  from public,anon,authenticated,service_role;
grant execute on function public.publish_quarterly_metrics_v1(int,int,text),
  public.patch_published_building_metric_v1(uuid,int,int,text),public.rollback_quarterly_publish_v1(uuid,text),
  public.revise_lease_transaction_v1(uuid,timestamptz,jsonb,text,text),
  public.void_lease_transaction_v1(uuid,text,text),public.restore_lease_transaction_v1(uuid,text,text)
  to authenticated;
commit;
