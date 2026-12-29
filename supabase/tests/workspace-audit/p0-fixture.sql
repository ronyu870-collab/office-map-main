-- Minimum schema for the deployed override + owner/PM propagation functions.
-- Applied only after the deliberately failing synthetic writer has been tested.
alter table private.quarterly_override_requests add column if not exists receipt jsonb;
alter table auth.users add column deleted_at timestamptz, add column banned_until timestamptz;
alter table public.buildings
  add column grade text default 'A', add column leasable_area numeric,
  add column quarterly_reporting_enabled boolean default true,
  add column is_active boolean default true, add column tracking_scope text default 'tracked',
  add column project_type text default 'stock';
alter table public.future_supplies
  add column grade text default 'A', add column quarterly_reporting_enabled boolean default true,
  add column is_entered_market boolean default false;
create table public.building_brochure_data(
  id uuid primary key default gen_random_uuid(), building_id uuid, created_at timestamptz default now(), property_management text);
create table public.building_assignments(
  id uuid primary key default gen_random_uuid(), building_id uuid, user_id text, user_name text, created_at timestamptz default now());
create table public.future_supply_assignments(
  id uuid primary key default gen_random_uuid(), future_supply_id uuid, user_id uuid, user_name text,
  record_year int, record_quarter int, created_at timestamptz default now());
do $$
declare tbl text;
begin
  foreach tbl in array array['quarterly_submissions','future_supply_submissions'] loop
    execute format('alter table public.%I alter column id set default gen_random_uuid(),
      add column user_id uuid, add column user_name text, add column owner_user_id uuid,
      add column owner_user_name text, add column actual_operator_id uuid, add column actual_operator_name text,
      add column submission_source text, add column total_area numeric, add column vacant_area numeric,
      add column vacancy_rate numeric, add column management_fee numeric, add column face_rent numeric,
      add column rent_free_period numeric, add column net_effective_rent numeric, add column owner text,
      add column property_management text, add column notes text, add column created_at timestamptz,
      add column updated_at timestamptz',tbl);
  end loop;
end $$;
create function private.foundation_actor_v1(boolean) returns public.user_roles language sql stable as $$
  select * from public.user_roles where user_id=auth.uid() and not is_offboarded
$$;
create function private.is_current_submission_period(int,int) returns boolean language sql stable as $$
  select $1=2026 and $2=4
$$;
create function private.quarterly_category_for_grade(text) returns text language sql immutable as $$
  select case when $1='A' then 'GradeA' when $1='B' then 'GradeB' else 'BP' end
$$;

-- Mirror the real table's column-limited creation grant. In particular, the
-- caller must not be able to insert id or other revision-management columns.
alter table public.lease_transactions alter column transaction_quarter type varchar,
  alter column id set default gen_random_uuid(),
  alter column family_id set default gen_random_uuid(),
  add column suspected_company_fullname text,
  add column enterprise_type text,
  add column industry text,
  add column sub_industry text,
  add column demand_type text,
  add column relocation_area_change text,
  add column floor_info text,
  add column floor text,
  add column sub_market text,
  add column district text,
  add column building_grade text,
  add column old_address text,
  add column old_district text,
  add column old_sub_market text,
  add column old_building_grade text,
  add column area_sqm numeric,
  add column face_rent numeric,
  add column lease_term_months numeric,
  add column fit_out_months numeric,
  add column rent_free_months numeric,
  add column effective_rent numeric,
  add column transaction_date text,
  add column is_manual_building boolean,
  add column is_manual_old_building boolean,
  add column is_face_rent_estimated boolean,
  add column is_effective_rent_estimated boolean,
  add column remarks text,
  add column submitter_id text,
  add column submitter_name text,
  add column original_submitter_id text,
  add column original_submitter_name text;
revoke insert on public.lease_transactions from authenticated;
grant insert(company,suspected_company_fullname,enterprise_type,industry,sub_industry,
    demand_type,relocation_area_change,new_building,floor_info,floor,
    sub_market,district,building_grade,old_address,old_district,
    old_sub_market,old_building_grade,area_sqm,face_rent,lease_term_months,
    fit_out_months,rent_free_months,effective_rent,transaction_date,is_manual_building,
    is_manual_old_building,is_face_rent_estimated,is_effective_rent_estimated,transaction_year,transaction_quarter,
    remarks,submitter_id,submitter_name,original_submitter_id,original_submitter_name) on public.lease_transactions to authenticated;
alter table public.lease_transactions enable row level security;
create policy lease_actor_read on public.lease_transactions for select to authenticated
  using(submitter_id=auth.uid()::text or private.is_admin());
create policy lease_actor_write on public.lease_transactions for insert to authenticated
  with check(submitter_id=auth.uid()::text or private.is_admin());
