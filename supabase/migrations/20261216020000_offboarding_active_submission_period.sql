begin;

-- Read both settings in one snapshot. A missing or invalid pair falls back
-- to the same Shanghai calendar quarter for both assignment operations.
create or replace function private.active_submission_period_v1()
returns table (submission_year integer, submission_quarter integer)
language sql stable set search_path = '' as $$
  with configured as (
    select max(case when key = 'current_submission_year' and value ~ '^[0-9]{4}$'
                    then value::integer end) as year,
           max(case when key = 'current_submission_quarter' and value ~ '^[1-4]$'
                    then value::integer end) as quarter
    from public.app_settings
    where key in ('current_submission_year', 'current_submission_quarter')
  ), calendar as (
    select statement_timestamp() at time zone 'Asia/Shanghai' as shanghai_now
  )
  select case when year between 2000 and 2100 and quarter is not null then year
              else extract(year from shanghai_now)::integer end,
         case when year between 2000 and 2100 and quarter is not null then quarter
              else extract(quarter from shanghai_now)::integer end
  from configured cross join calendar
$$;

revoke all on function private.active_submission_period_v1() from public, anon, authenticated, service_role;

create or replace function public.offboard_user_and_release_assignments_v1(
  p_target_user_id uuid, p_reason text default null, p_request_id text default null
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  active_year integer;
  active_quarter integer;
  stock_count integer;
  future_count integer;
  already_left boolean;
  prior_result jsonb;
  result jsonb;
begin
  perform private.require_assignment_admin_v1();
  if p_target_user_id = auth.uid() then
    raise exception 'SELF_OFFBOARD_FORBIDDEN' using errcode = '42501';
  end if;

  -- Keep the period stable through release and any concurrent rollover.
  perform pg_catalog.pg_advisory_xact_lock_shared(71402, 1);
  select is_offboarded into already_left from public.user_roles
    where user_id = p_target_user_id for update;
  if not found then raise exception 'USER_NOT_FOUND'; end if;

  update auth.users set banned_until = now() + interval '100 years'
    where id = p_target_user_id and deleted_at is null
      and (not already_left or banned_until is null or banned_until <= now());
  if not found and not already_left then raise exception 'USER_NOT_FOUND'; end if;
  if already_left then
    update public.user_roles set session_id = null
      where user_id = p_target_user_id and session_id is not null;
  else
    update public.user_roles set is_offboarded = true, offboarded_at = now(),
      offboarded_by = auth.uid(), session_id = null where user_id = p_target_user_id;
  end if;

  select submission_year, submission_quarter into active_year, active_quarter
    from private.active_submission_period_v1();
  delete from public.building_assignments where user_id = p_target_user_id::text;
  get diagnostics stock_count = row_count;
  delete from public.future_supply_assignments where user_id = p_target_user_id
    and (record_year, record_quarter) >= (active_year, active_quarter);
  get diagnostics future_count = row_count;

  if already_left then
    select details into prior_result from public.audit_logs
      where action_type = 'USER_OFFBOARDED_AND_RELEASED'
        and target_table = 'user_roles' and target_id = p_target_user_id::text
      order by id desc limit 1;
    result := jsonb_build_object(
      'stockCount', coalesce((prior_result->>'stockCount')::integer, 0) + stock_count,
      'futureCount', coalesce((prior_result->>'futureCount')::integer, 0) + future_count,
      'alreadyOffboarded', true);
    if stock_count = 0 and future_count = 0 then return result; end if;
  else
    result := jsonb_build_object('stockCount', stock_count, 'futureCount', future_count);
  end if;

  insert into public.audit_logs(user_id, action_type, module, request_source, target_table, target_id, details)
    values(auth.uid()::text, 'USER_OFFBOARDED_AND_RELEASED', 'admin', 'server', 'user_roles',
      p_target_user_id::text, result || jsonb_build_object(
        'reason', left(p_reason, 500), 'request_id', left(p_request_id, 128),
        'releasedStockCount', stock_count, 'releasedFutureCount', future_count,
        'year', active_year, 'quarter', active_quarter));
  return result;
end $$;

create or replace function public.assign_projects_v1(
  p_kind text, p_ids uuid[], p_user_id uuid, p_year integer, p_quarter integer
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  owner_name text;
  n integer;
  active_year integer;
  active_quarter integer;
begin
  perform private.require_assignment_admin_v1();
  if coalesce(cardinality(p_ids),0) < 1 or p_year is null or p_quarter is null
    or p_year not between 2000 and 2100 or p_quarter not between 1 and 4 then
    raise exception 'INVALID_SELECTION';
  end if;
  if p_kind = 'future' then
    -- Acquire the same shared lock as offboarding before taking row locks.
    perform pg_catalog.pg_advisory_xact_lock_shared(71402, 1);
    select submission_year, submission_quarter into active_year, active_quarter
      from private.active_submission_period_v1();
    if (p_year, p_quarter) < (active_year, active_quarter) then
      raise exception 'HISTORICAL_ASSIGNMENT';
    end if;
  end if;
  -- Serialize with offboarding. Recheck eligibility under the lock.
  select coalesce(nullif(r.chinese_name,''),nullif(r.full_name,''),r.email,r.user_id::text)
    into owner_name from public.user_roles r join auth.users u on u.id = r.user_id
    where r.user_id = p_user_id and r.role in ('admin','editor') and not r.is_offboarded
      and u.deleted_at is null and (u.banned_until is null or u.banned_until <= now()) for share of r,u;
  if not found then raise exception 'INVALID_OWNER'; end if;
  if p_kind = 'stock' then
    perform 1 from public.buildings where id = any(p_ids) and is_active
      and tracking_scope = 'tracked' and project_type = 'stock' order by id for update;
    get diagnostics n = row_count;
    if n <> cardinality(p_ids) then raise exception 'INVALID_SELECTION'; end if;
    delete from public.building_assignments where building_id = any(p_ids);
    insert into public.building_assignments(building_id,project_name,grade,submarket,user_id,user_name)
      select id,name,grade,submarket,p_user_id::text,owner_name from public.buildings where id = any(p_ids);
  elsif p_kind = 'future' then
    perform 1 from public.future_supplies where id = any(p_ids) and is_entered_market is not true order by id for update;
    get diagnostics n = row_count;
    if n <> cardinality(p_ids) then raise exception 'INVALID_SELECTION'; end if;
    delete from public.future_supply_assignments where future_supply_id = any(p_ids)
      and record_year = p_year and record_quarter = p_quarter;
    insert into public.future_supply_assignments(future_supply_id,user_id,user_name,record_year,record_quarter)
      select unnest(p_ids), p_user_id, owner_name,p_year,p_quarter;
  else raise exception 'INVALID_KIND'; end if;
  insert into public.audit_logs(user_id,action_type,module,request_source,target_table,target_id,details)
    values(auth.uid()::text,'PROJECTS_ASSIGNED','admin','server',
      case when p_kind = 'stock' then 'building_assignments' else 'future_supply_assignments' end,
      p_user_id::text,jsonb_build_object('project_ids',p_ids,'count',n,'year',p_year,'quarter',p_quarter));
  return jsonb_build_object('count',n);
end $$;

revoke all on function public.offboard_user_and_release_assignments_v1(uuid,text,text),
  public.assign_projects_v1(text,uuid[],uuid,integer,integer) from public, anon, service_role;
grant execute on function public.offboard_user_and_release_assignments_v1(uuid,text,text),
  public.assign_projects_v1(text,uuid[],uuid,integer,integer) to authenticated;

commit;
