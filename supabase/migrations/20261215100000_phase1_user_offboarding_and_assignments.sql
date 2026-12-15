begin;

alter table public.user_roles
  add column if not exists is_offboarded boolean not null default false,
  add column if not exists offboarded_at timestamptz,
  add column if not exists offboarded_by uuid references auth.users(id);

-- All three paths (admin RLS, business writes, unified permissions) use
-- unified_context, which also checks the Auth session, ban and employment.
create or replace function private.is_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select private.resolve_unified_role_permission('manage')
$$;
revoke all on function private.is_admin() from public,anon,service_role;
grant execute on function private.is_admin() to authenticated;

-- The legacy dictionary policy checked the role directly, bypassing account status.
drop policy if exists "admins can manage industry classification" on public.industry_classification;
create policy "admins can manage industry classification" on public.industry_classification
  for all to authenticated using ((select private.is_admin())) with check ((select private.is_admin()));

create or replace function private.require_assignment_admin_v1() returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null or private.has_unified_permission('manage') is not true
    or not exists (select 1 from public.user_roles
      where user_id = auth.uid() and role = 'admin' and not is_offboarded) then
    raise exception 'ADMIN_REQUIRED' using errcode = '42501';
  end if;
end $$;
revoke all on function private.require_assignment_admin_v1() from public, anon, authenticated;

-- Status changes and departures lock the same profile before touching Auth.
create or replace function public.set_user_status_v1(p_target_user_id uuid, p_disabled boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare departed boolean;
begin
  perform private.require_assignment_admin_v1();
  if p_target_user_id=auth.uid() or p_disabled is null then
    raise exception 'INVALID_STATUS_CHANGE' using errcode='22023';
  end if;
  select is_offboarded into departed from public.user_roles where user_id=p_target_user_id for update;
  if not found then raise exception 'USER_NOT_FOUND'; end if;
  if departed then raise exception 'USER_OFFBOARDED' using errcode='40001'; end if;
  update auth.users set banned_until=case when p_disabled then now()+interval '100 years' end
    where id=p_target_user_id and deleted_at is null;
  if not found then raise exception 'USER_NOT_FOUND'; end if;
  if p_disabled then
    update public.user_roles set session_id=null where user_id=p_target_user_id;
  end if;
  insert into public.audit_logs(user_id,action_type,module,request_source,target_table,target_id,details)
    values(auth.uid()::text,'ADMIN_DATA_OPERATION','admin','server','user_roles',p_target_user_id::text,
      jsonb_build_object('operation','set_status','disabled',p_disabled));
  return jsonb_build_object('disabled',p_disabled);
end $$;
revoke all on function public.set_user_status_v1(uuid,boolean) from public,anon,service_role;
grant execute on function public.set_user_status_v1(uuid,boolean) to authenticated;

create or replace function public.offboard_user_and_release_assignments_v1(
  p_target_user_id uuid, p_reason text default null, p_request_id text default null
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  today date := (statement_timestamp() at time zone 'Asia/Shanghai')::date;
  stock_count integer;
  future_count integer;
  already_left boolean;
  result jsonb;
begin
  perform private.require_assignment_admin_v1();
  if p_target_user_id = auth.uid() then
    raise exception 'SELF_OFFBOARD_FORBIDDEN' using errcode = '42501';
  end if;
  select is_offboarded into already_left from public.user_roles
    where user_id = p_target_user_id for update;
  if not found then raise exception 'USER_NOT_FOUND'; end if;
  update auth.users set banned_until=now()+interval '100 years'
    where id=p_target_user_id and deleted_at is null;
  if not found then raise exception 'USER_NOT_FOUND'; end if;
  if already_left then
    select details into result from public.audit_logs
      where action_type = 'USER_OFFBOARDED_AND_RELEASED' and target_id = p_target_user_id::text
      order by id desc limit 1;
    return jsonb_build_object('stockCount', coalesce((result->>'stockCount')::integer,0),
      'futureCount', coalesce((result->>'futureCount')::integer,0), 'alreadyOffboarded', true);
  end if;
  update public.user_roles set is_offboarded = true, offboarded_at = now(),
    offboarded_by = auth.uid(), session_id = null where user_id = p_target_user_id;

  delete from public.building_assignments where user_id = p_target_user_id::text;
  get diagnostics stock_count = row_count;
  delete from public.future_supply_assignments where user_id = p_target_user_id
    and (record_year, record_quarter) >= (extract(year from today), extract(quarter from today));
  get diagnostics future_count = row_count;

  result := jsonb_build_object('stockCount',stock_count,'futureCount',future_count);
  insert into public.audit_logs(user_id, action_type, module, request_source, target_table, target_id, details)
    values(auth.uid()::text, 'USER_OFFBOARDED_AND_RELEASED', 'admin', 'server', 'user_roles',
      p_target_user_id::text, result || jsonb_build_object('reason', left(p_reason,500), 'request_id',left(p_request_id,128)));
  return result;
end $$;

-- One snapshot avoids PostgREST row caps and never exposes other Auth attributes.
create or replace function public.project_assignment_snapshot_v1(p_kind text, p_year integer, p_quarter integer)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare people jsonb; projects jsonb;
begin
  perform private.require_assignment_admin_v1();
  select coalesce(jsonb_agg(jsonb_build_object('id',r.user_id,
    'name',coalesce(nullif(r.chinese_name,''),nullif(r.full_name,''),r.email,r.user_id::text))
    order by r.chinese_name,r.user_id),'[]') into people
    from public.user_roles r join auth.users u on u.id = r.user_id
    where r.role in ('editor','admin') and not r.is_offboarded and u.deleted_at is null
      and (u.banned_until is null or u.banned_until <= now());
  if p_kind = 'people' then
    return jsonb_build_object('people',people,'projects','[]'::jsonb);
  end if;
  if p_kind = 'stock' then
    select coalesce(jsonb_agg(to_jsonb(project)),'[]') into projects from (
      select b.id,b.name,b.grade,b.submarket,array_remove(array_agg(distinct a.user_id),null) owners
      from public.buildings b left join public.building_assignments a on a.building_id = b.id
      where b.is_active and b.tracking_scope = 'tracked' and b.project_type = 'stock'
      group by b.id
    ) project;
  elsif p_kind = 'future' then
    select coalesce(jsonb_agg(to_jsonb(project)),'[]') into projects from (
      select f.id,f.name,f.grade,f.submarket,array_remove(array_agg(distinct a.user_id),null) owners
      from public.future_supplies f left join public.future_supply_assignments a on a.future_supply_id = f.id
        and a.record_year = p_year and a.record_quarter = p_quarter
      where f.is_entered_market is not true group by f.id
    ) project;
  else raise exception 'INVALID_KIND'; end if;
  return jsonb_build_object('people',people,'projects',projects);
end $$;

create or replace function public.assign_projects_v1(
  p_kind text, p_ids uuid[], p_user_id uuid, p_year integer, p_quarter integer
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  owner_name text;
  n integer;
  today date := (statement_timestamp() at time zone 'Asia/Shanghai')::date;
begin
  perform private.require_assignment_admin_v1();
  if coalesce(cardinality(p_ids),0) < 1 or p_year is null or p_quarter is null
    or p_year not between 2000 and 2100 or p_quarter not between 1 and 4 then
    raise exception 'INVALID_SELECTION';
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
    if (p_year,p_quarter) < (extract(year from today), extract(quarter from today)) then
      raise exception 'HISTORICAL_ASSIGNMENT';
    end if;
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
  public.project_assignment_snapshot_v1(text,integer,integer),
  public.assign_projects_v1(text,uuid[],uuid,integer,integer) from public,anon;
grant execute on function public.offboard_user_and_release_assignments_v1(uuid,text,text),
  public.project_assignment_snapshot_v1(text,integer,integer),
  public.assign_projects_v1(text,uuid[],uuid,integer,integer) to authenticated;
commit;
