begin;

-- The count and detail views use the same open period and release scope as
-- offboarding. The version also changes on an equal-count swap or a rollover.
create or replace function private.user_assignment_impact_v1(p_id uuid, p_year integer, p_quarter integer)
returns jsonb language sql stable set search_path = '' as $$
  with account as (
    select r.role,r.is_offboarded,(u.banned_until is not null and u.banned_until>now()) as disabled
    from public.user_roles r left join auth.users u on u.id=r.user_id where r.user_id=p_id
  ), stock as (
    select count(*) as n, jsonb_agg(jsonb_build_array(a.id,a.building_id) order by a.id) as items
    from public.building_assignments a where a.user_id=p_id::text
  ), future as (
    select count(*) as n, jsonb_agg(jsonb_build_array(a.id,a.future_supply_id,a.record_year,a.record_quarter) order by a.id) as items
    from public.future_supply_assignments a where a.user_id=p_id
      and (a.record_year,a.record_quarter)>=(p_year,p_quarter)
  )
  select jsonb_build_object('stock_assignment_count',stock.n,'future_assignment_count',future.n,
    'review_version',md5(jsonb_build_array(p_id,p_year,p_quarter,account.role,account.is_offboarded,
      account.disabled,stock.items,future.items)::text))
  from account cross join stock cross join future
$$;
revoke all on function private.user_assignment_impact_v1(uuid,integer,integer) from public,anon,authenticated,service_role;

create or replace function public.admin_user_assignment_impact_v1(p_target_user_id uuid default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare y integer; q integer; result jsonb; stock jsonb; future jsonb;
begin
  perform private.require_assignment_admin_v1();
  select submission_year,submission_quarter into strict y,q from private.active_submission_period_v1();
  select jsonb_build_object('period',jsonb_build_object('year',y,'quarter',q),
    'assignments',coalesce(jsonb_agg(jsonb_build_object('user_id',r.user_id)
      || private.user_assignment_impact_v1(r.user_id,y,q) order by r.user_id),'[]'::jsonb))
    into result from public.user_roles r where p_target_user_id is null or r.user_id=p_target_user_id;
  if p_target_user_id is null then return result; end if;
  if jsonb_array_length(result->'assignments')<>1 then
    raise exception 'USER_NOT_FOUND' using errcode='P0002';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object('id',a.building_id,
    'name',coalesce(nullif(b.name,''),nullif(a.project_name,''),'未命名楼宇'),
    'grade',coalesce(b.grade,a.grade),'submarket',coalesce(b.submarket,a.submarket),'district',b.district,
    'handover_block',case
      when b.id is null then '未关联楼宇档案'
      when b.is_active is not true then '楼宇已停用'
      when b.tracking_scope is distinct from 'tracked' then '未纳入跟踪范围'
      when b.project_type is distinct from 'stock' then '已不属于存量楼宇'
      when b.quarterly_reporting_enabled is not true then '免填报'
    end)
    order by coalesce(b.submarket,a.submarket),coalesce(b.name,a.project_name),a.id),'[]'::jsonb)
    into stock from public.building_assignments a left join public.buildings b on b.id=a.building_id
    where a.user_id=p_target_user_id::text;
  select coalesce(jsonb_agg(jsonb_build_object('id',a.future_supply_id,'name',coalesce(nullif(f.name,''),'未命名项目'),
    'grade',f.grade,'submarket',f.submarket,'district',f.district,
    'record_year',a.record_year,'record_quarter',a.record_quarter,
    'handover_block',case
      when f.id is null then '未关联未来供应档案'
      when f.is_entered_market is true then '项目已入市'
      when f.quarterly_reporting_enabled is not true then '免填报'
    end)
    order by a.record_year,a.record_quarter,f.name,a.id),'[]'::jsonb)
    into future from public.future_supply_assignments a left join public.future_supplies f on f.id=a.future_supply_id
    where a.user_id=p_target_user_id and (a.record_year,a.record_quarter)>=(y,q);
  return result || jsonb_build_object('stockBuildings',stock,'futureSupplies',future);
end $$;

-- Check the reviewed snapshot after locking the user and the same period used
-- by the release routine. Revoke its unguarded public entry point below.
-- Admission must happen after the previous account mutation has committed.
-- In particular two admins cannot disable, demote or offboard one another.
create or replace function private.lock_account_change_v1(p_target uuid,p_reduces boolean)
returns void language plpgsql security definer set search_path='' as $$
begin
  perform pg_advisory_xact_lock(71412,1);
  perform private.require_assignment_admin_v1();
  if not exists(select from auth.users u join public.user_roles r on r.user_id=u.id
    where u.id=auth.uid() and r.role='admin' and not r.is_offboarded and u.deleted_at is null
      and (u.banned_until is null or u.banned_until<=clock_timestamp())
      and coalesce(to_jsonb(u)->'raw_app_meta_data'->>'must_change_password','false')<>'true') then
    raise exception 'ADMIN_REQUIRED' using errcode='42501';
  end if;
  if p_reduces and p_target=auth.uid() then raise exception 'SELF_ROLE_FORBIDDEN' using errcode='42501'; end if;
  if p_reduces and not exists(select from public.user_roles r join auth.users u on r.user_id=u.id
    where r.user_id<>p_target and r.role='admin' and not r.is_offboarded and u.deleted_at is null
      and (u.banned_until is null or u.banned_until<=clock_timestamp())
      and coalesce(to_jsonb(u)->'raw_app_meta_data'->>'must_change_password','false')<>'true') then
    raise exception 'LAST_ACTIVE_ADMIN' using errcode='40001';
  end if;
end $$;
revoke all on function private.lock_account_change_v1(uuid,boolean) from public,anon,authenticated,service_role;

create or replace function public.set_user_status_v1(p_target_user_id uuid, p_disabled boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare departed boolean;
begin
  perform private.lock_account_change_v1(p_target_user_id,p_disabled);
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
  p_target_user_id uuid,p_reason text,p_request_id text,p_expected_impact jsonb
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare y integer; q integer; departed boolean; impact jsonb; result jsonb;
begin
  perform private.lock_account_change_v1(p_target_user_id,true);
  if p_target_user_id=auth.uid() then raise exception 'SELF_OFFBOARD_FORBIDDEN' using errcode='42501'; end if;
  perform pg_catalog.pg_advisory_xact_lock_shared(71402,1);
  select is_offboarded into departed from public.user_roles where user_id=p_target_user_id for update;
  if not found then raise exception 'USER_NOT_FOUND' using errcode='P0002'; end if;
  if departed then raise exception 'USER_OFFBOARDED' using errcode='40001'; end if;
  perform 1 from auth.users where id=p_target_user_id and deleted_at is null for update;
  if not found then raise exception 'USER_NOT_FOUND' using errcode='P0002'; end if;
  lock table public.building_assignments,public.future_supply_assignments in share row exclusive mode nowait;
  select submission_year,submission_quarter into strict y,q from private.active_submission_period_v1();
  impact:=private.user_assignment_impact_v1(p_target_user_id,y,q);
  if p_expected_impact is distinct from impact then
    raise exception 'ASSIGNMENT_CHANGED' using errcode='40001';
  end if;
  result:=public.offboard_user_and_release_assignments_v1(p_target_user_id,p_reason,p_request_id);
  if result->'stockCount' is distinct from impact->'stock_assignment_count'
    or result->'futureCount' is distinct from impact->'future_assignment_count' then
    raise exception 'ASSIGNMENT_CHANGED' using errcode='40001';
  end if;
  return result;
end $$;

-- Cover both the dedicated role RPC and the full profile writer.
create or replace function private.require_handover_before_demotion_v1()
returns trigger language plpgsql security definer set search_path = '' as $$
declare y integer; q integer;
begin
  perform pg_catalog.pg_advisory_xact_lock_shared(71402,1);
  select submission_year,submission_quarter into strict y,q from private.active_submission_period_v1();
  lock table public.building_assignments,public.future_supply_assignments in share mode nowait;
  if exists (select 1 from public.building_assignments where user_id=old.user_id::text)
    or exists (select 1 from public.future_supply_assignments where user_id=old.user_id
      and (record_year,record_quarter)>=(y,q)) then
    raise exception 'ASSIGNMENT_HANDOVER_REQUIRED' using errcode='40001';
  end if;
  return new;
end $$;
revoke all on function private.require_handover_before_demotion_v1() from public,anon,authenticated,service_role;
create or replace trigger require_handover_before_demotion
  before update of role on public.user_roles for each row
  when (old.role in ('admin','editor') and new.role='viewer')
  execute function private.require_handover_before_demotion_v1();

create or replace function public.admin_update_user_role_v1(p_target_user_id uuid,p_role text,p_expected_role text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare profile public.user_roles%rowtype;
begin
  perform private.lock_account_change_v1(p_target_user_id,true);
  if p_target_user_id=auth.uid() then raise exception 'SELF_ROLE_FORBIDDEN' using errcode='42501'; end if;
  if p_role is null or p_role not in ('viewer','editor') or p_expected_role is null
    or p_expected_role not in ('viewer','editor','admin') then
    raise exception 'INVALID_ROLE' using errcode='22023';
  end if;
  perform pg_catalog.pg_advisory_xact_lock_shared(71402,1);
  select * into profile from public.user_roles where user_id=p_target_user_id for update;
  if not found or profile.is_offboarded or profile.role is distinct from p_expected_role then
    raise exception 'USER_CHANGED' using errcode='40001';
  end if;
  perform 1 from auth.users where id=p_target_user_id and deleted_at is null
    and (banned_until is null or banned_until<=now()) for share;
  if not found then raise exception 'USER_DISABLED' using errcode='40001'; end if;
  update public.user_roles set role=p_role where user_id=p_target_user_id and role=p_expected_role and not is_offboarded;
  if not found then raise exception 'USER_CHANGED' using errcode='40001'; end if;
  insert into public.audit_logs(user_id,action_type,module,request_source,target_table,target_id,details)
    values(auth.uid()::text,'ADMIN_DATA_OPERATION','admin','server','user_roles',p_target_user_id::text,
      jsonb_build_object('operation','update_role','previous_role',p_expected_role,'role',p_role));
  return jsonb_build_object('user_id',p_target_user_id,'role',p_role);
end $$;

-- The profile revision covers the editable fields only. A new device login
-- must not invalidate a form, but a self-service phone edit must.
alter table public.user_roles add column if not exists profile_version uuid not null default gen_random_uuid();
create or replace function private.bump_user_profile_revision_v1()
returns trigger language plpgsql set search_path='' as $$
begin
  if (new.role,new.email,new.phone,new.chinese_name,new.full_name,new.gender,new.title,new.internal_number,new.is_offboarded)
    is distinct from
     (old.role,old.email,old.phone,old.chinese_name,old.full_name,old.gender,old.title,old.internal_number,old.is_offboarded)
  then new.profile_version:=gen_random_uuid(); else new.profile_version:=old.profile_version; end if;
  return new;
end $$;
revoke all on function private.bump_user_profile_revision_v1() from public,anon,authenticated,service_role;
create or replace trigger bump_user_profile_revision before update on public.user_roles
  for each row execute function private.bump_user_profile_revision_v1();

-- Supabase Auth email confirmation uses the Admin SDK outside Postgres.
-- Reserve the exact reviewed version before that call. A competing editor
-- cannot touch Auth or invalidate a newer save with a compensating email.
create table if not exists private.profile_edit_claims (
  target uuid primary key, actor uuid not null, revision uuid not null,
  claim uuid not null default gen_random_uuid(), expires_at timestamptz not null
);
alter table private.profile_edit_claims add column if not exists compensating boolean not null default false;
alter table private.profile_edit_claims enable row level security;
revoke all on private.profile_edit_claims from public,anon,authenticated,service_role;
create or replace function public.admin_claim_user_profile_v1(
  p_target uuid, p_revision uuid, p_expected_role text, p_expected_email text
) returns uuid language plpgsql security definer set search_path='' as $$
declare nonce uuid;
begin
  perform private.lock_account_change_v1(p_target,false);
  perform 1 from public.user_roles r join auth.users u on u.id=r.user_id
    where r.user_id=p_target and not r.is_offboarded and r.profile_version=p_revision
      and r.role=p_expected_role and u.deleted_at is null and u.email=p_expected_email for update of r;
  if not found then raise exception 'PROFILE_CHANGED' using errcode='40001'; end if;
  insert into private.profile_edit_claims(target,actor,revision,expires_at)
    values (p_target,auth.uid(),p_revision,clock_timestamp()+interval '5 minutes')
    on conflict(target) do update set actor=excluded.actor,revision=excluded.revision,claim=excluded.claim,
      expires_at=excluded.expires_at,compensating=false where profile_edit_claims.expires_at<clock_timestamp()
    returning claim into nonce;
  if nonce is null then raise exception 'PROFILE_CHANGED' using errcode='40001'; end if;
  return nonce;
end $$;

create or replace function public.admin_save_user_profile_v1(p_target uuid,p_claim uuid,p_profile jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare tier text:=p_profile->>'role'; v_revision uuid; saved public.user_roles%rowtype;
begin
  perform private.lock_account_change_v1(p_target,tier<>'admin');
  if tier is null or tier not in ('admin','editor','viewer') or (auth.uid()=p_target and tier<>'admin')
    or coalesce(p_profile->>'phone','')!~'^[0-9]{11}$'
    or not (p_profile ?& array['email','phone','chinese_name','full_name','gender','title','internal_number'])
  then raise exception 'INVALID_PROFILE' using errcode='22023'; end if;
  select revision into v_revision from private.profile_edit_claims
    where target=p_target and actor=auth.uid() and claim=p_claim and not compensating and expires_at>clock_timestamp() for update;
  if not found then raise exception 'PROFILE_CHANGED' using errcode='40001'; end if;
  update public.user_roles r set role=tier, email=u.email, phone=p_profile->>'phone',
    chinese_name=p_profile->>'chinese_name',full_name=p_profile->>'full_name',gender=p_profile->>'gender',
    title=p_profile->>'title',internal_number=p_profile->>'internal_number'
    from auth.users u where r.user_id=p_target and r.profile_version=v_revision and not r.is_offboarded
      and u.id=p_target and u.deleted_at is null and lower(u.email)=lower(p_profile->>'email')
    returning r.* into saved;
  if not found then raise exception 'PROFILE_CHANGED' using errcode='40001'; end if;
  delete from private.profile_edit_claims where target=p_target and claim=p_claim;
  return jsonb_build_object('user_id',saved.user_id,'role',saved.role,'profile_version',saved.profile_version);
end $$;

-- A lost RPC response may conceal a committed save. Only a still-held
-- claim may compensate the Auth change, then release that same nonce.
create or replace function public.admin_profile_claim_cleanup_v1(p_target uuid,p_claim uuid,p_release boolean)
returns boolean language plpgsql security definer set search_path='' as $$
begin
  if p_release then
    delete from private.profile_edit_claims where target=p_target and claim=p_claim;
  else
    -- The save and the compensator compete for the same row. Whichever
    -- acquires it first fences the other, even if a prior HTTP call timed out.
    update private.profile_edit_claims set compensating=true,expires_at=clock_timestamp()+interval '5 minutes'
      where target=p_target and claim=p_claim and not compensating and expires_at>clock_timestamp();
  end if;
  return found;
end $$;
revoke all on function public.admin_claim_user_profile_v1(uuid,uuid,text,text),
  public.admin_save_user_profile_v1(uuid,uuid,jsonb), public.admin_profile_claim_cleanup_v1(uuid,uuid,boolean)
  from public,anon,authenticated,service_role;
grant execute on function public.admin_claim_user_profile_v1(uuid,uuid,text,text),
  public.admin_save_user_profile_v1(uuid,uuid,jsonb) to authenticated;
grant execute on function public.admin_profile_claim_cleanup_v1(uuid,uuid,boolean) to service_role;

-- Keep the existing transactional write/archive implementation, but expose
-- only the checked signature. The five-argument helper is used internally by
-- the security-definer building save routine when registering an assignment.
do $$
begin
  if to_regprocedure('private.assign_projects_v1(text,uuid[],uuid,integer,integer,jsonb)') is null then
    alter function public.assign_projects_v1(text,uuid[],uuid,integer,integer,jsonb) set schema private;
  end if;
end $$;
revoke all on function private.assign_projects_v1(text,uuid[],uuid,integer,integer,jsonb)
  from public,anon,authenticated,service_role;

create or replace function public.assign_projects_v1(
  p_kind text,p_ids uuid[],p_user_id uuid,p_year integer,p_quarter integer,p_expected_versions jsonb
) returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_assignment_admin_v1();
  if jsonb_typeof(p_expected_versions) is distinct from 'object' then
    raise exception 'ASSIGNMENT_REVIEW_REQUIRED' using errcode='40001';
  end if;
  -- Serialize this actor's checked batches with their latest-batch undo check.
  perform pg_catalog.pg_advisory_xact_lock(71409,pg_catalog.hashtext(auth.uid()::text));
  return private.assign_projects_v1(p_kind,p_ids,p_user_id,p_year,p_quarter,p_expected_versions);
end $$;
create or replace function public.assign_projects_v1(
  p_kind text,p_ids uuid[],p_user_id uuid,p_year integer,p_quarter integer
) returns jsonb language sql security definer set search_path = '' as $$
  select private.assign_projects_v1(p_kind,p_ids,p_user_id,p_year,p_quarter,null::jsonb)
$$;

create or replace function public.project_assignment_snapshot_v1(p_kind text, p_year integer, p_quarter integer)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare people jsonb; projects jsonb; latest_batch jsonb;
begin
  perform private.require_assignment_admin_v1();
  select coalesce(jsonb_agg(jsonb_build_object('id',r.user_id,
    'email',case when p_kind <> 'people' then coalesce(nullif(r.email,''),u.email) end,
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
      select b.id,b.name,b.grade,b.submarket,array_remove(array_agg(distinct a.user_id),null) owners,
        coalesce(r.revision,0)::text as review_version,
        coalesce(array_agg(distinct coalesce(nullif(a.user_name,''),'姓名未登记')) filter(where a.id is not null),array[]::text[]) as owner_names
      from public.buildings b left join public.building_assignments a on a.building_id = b.id
      left join private.assignment_scope_revisions r
        on r.kind='stock' and r.project_id=b.id and r.record_year=0 and r.record_quarter=0
      where b.is_active and b.tracking_scope = 'tracked' and b.project_type = 'stock'
        and b.quarterly_reporting_enabled
      group by b.id,r.revision
    ) project;
  elsif p_kind = 'future' then
    select coalesce(jsonb_agg(to_jsonb(project)),'[]') into projects from (
      select f.id,f.name,f.grade,f.submarket,array_remove(array_agg(distinct a.user_id),null) owners,
        coalesce(r.revision,0)::text as review_version,
        coalesce(array_agg(distinct coalesce(nullif(a.user_name,''),'姓名未登记')) filter(where a.id is not null),array[]::text[]) as owner_names
      from public.future_supplies f left join public.future_supply_assignments a on a.future_supply_id = f.id
        and a.record_year = p_year and a.record_quarter = p_quarter
      left join private.assignment_scope_revisions r on r.kind='future' and r.project_id=f.id
        and r.record_year=p_year and r.record_quarter=p_quarter
      where f.is_entered_market is not true and f.quarterly_reporting_enabled
      group by f.id,r.revision
    ) project;
  else raise exception 'INVALID_KIND'; end if;
  select case when a.undone_at is null then jsonb_build_object('batchId',a.id,'count',cardinality(a.project_ids),
      'projectIds',a.project_ids,'createdAt',a.created_at) end
    into latest_batch from private.assignment_batch_undo_archive a
    where a.actor_id=auth.uid() and a.kind=p_kind and a.is_batch
      and (p_kind='stock' or (a.record_year,a.record_quarter)=(p_year,p_quarter))
    order by a.created_at desc,a.id desc limit 1;
  return jsonb_build_object('people',people,'projects',projects,'latestBatch',latest_batch);
end $$;

create or replace function public.undo_project_assignment_batch_v1(p_batch_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  batch private.assignment_batch_undo_archive%rowtype;
  active_year integer; active_quarter integer; project_count integer;
begin
  perform private.require_assignment_admin_v1();
  perform pg_catalog.pg_advisory_xact_lock(71409,pg_catalog.hashtext(auth.uid()::text));
  select * into batch from private.assignment_batch_undo_archive where id=p_batch_id
    and actor_id=auth.uid() and is_batch for update;
  if not found then raise exception 'ASSIGNMENT_BATCH_NOT_FOUND' using errcode='P0002'; end if;
  if exists (
    select 1 from private.assignment_batch_undo_archive a
    where a.actor_id=batch.actor_id and a.kind=batch.kind and a.is_batch
      and (batch.kind='stock' or (a.record_year,a.record_quarter)=(batch.record_year,batch.record_quarter))
      and (a.created_at,a.id)>(batch.created_at,batch.id)
  ) then raise exception 'NEWER_ASSIGNMENT_BATCH' using errcode='40001'; end if;
  if batch.undone_at is not null then raise exception 'ASSIGNMENT_ALREADY_UNDONE' using errcode='40001'; end if;

  if batch.kind='future' then
    perform pg_catalog.pg_advisory_xact_lock_shared(71402,1);
    select submission_year,submission_quarter into active_year,active_quarter from private.active_submission_period_v1();
    if (batch.record_year,batch.record_quarter)<(active_year,active_quarter) then
      raise exception 'HISTORICAL_ASSIGNMENT' using errcode='40001';
    end if;
  end if;
  if batch.before_owners is distinct from private.assignment_archive_owner_states_v1(batch.before_rows,true) then
    raise exception 'ASSIGNMENT_OWNER_CHANGED' using errcode='40001';
  end if;

  if batch.kind='stock' then
    perform 1 from public.buildings where id=any(batch.project_ids) and is_active
      and tracking_scope='tracked' and project_type='stock' and quarterly_reporting_enabled order by id for update;
    get diagnostics project_count=row_count;
    lock table public.building_assignments in share row exclusive mode nowait;
  else
    perform 1 from public.future_supplies where id=any(batch.project_ids)
      and is_entered_market is not true and quarterly_reporting_enabled order by id for update;
    get diagnostics project_count=row_count;
    lock table public.future_supply_assignments in share row exclusive mode nowait;
  end if;
  if project_count <> cardinality(batch.project_ids) or batch.applied_versions is distinct from
      private.assignment_scope_versions_v1(batch.kind,batch.project_ids,batch.record_year,batch.record_quarter) then
    raise exception 'ASSIGNMENT_CHANGED' using errcode='40001';
  end if;

  if batch.kind='stock' then
    delete from public.building_assignments where building_id=any(batch.project_ids);
    -- Undo only the owner. An audited rename/grade change in the same
    -- building save must not be undone by restoring stale cached labels.
    insert into public.building_assignments
      select (jsonb_populate_record(null::public.building_assignments,entry ||
        jsonb_build_object('project_name',b.name,'grade',b.grade,'submarket',b.submarket))).*
      from jsonb_array_elements(batch.before_rows) as rows(entry)
      join public.buildings b on b.id=(entry->>'building_id')::uuid;
  else
    delete from public.future_supply_assignments where future_supply_id=any(batch.project_ids)
      and record_year=batch.record_year and record_quarter=batch.record_quarter;
    insert into public.future_supply_assignments select *
      from jsonb_populate_recordset(null::public.future_supply_assignments,batch.before_rows);
  end if;
  update private.assignment_batch_undo_archive set undone_at=clock_timestamp(),undone_by=auth.uid() where id=batch.id;
  insert into public.audit_logs(user_id,action_type,module,request_source,target_table,target_id,details)
    values(auth.uid()::text,'ADMIN_DATA_OPERATION','admin','server',
      case when batch.kind='stock' then 'building_assignments' else 'future_supply_assignments' end,batch.id::text,
      jsonb_build_object('operation','undo_project_assignment_batch','project_ids',batch.project_ids,
        'count',project_count,'year',batch.record_year,'quarter',batch.record_quarter));
  return jsonb_build_object('count',project_count,'batchId',batch.id);
end $$;

revoke all on function public.assign_projects_v1(text,uuid[],uuid,integer,integer),
  public.offboard_user_and_release_assignments_v1(uuid,text,text)
  from public,anon,authenticated,service_role;
revoke all on function public.admin_user_assignment_impact_v1(uuid),
  public.offboard_user_and_release_assignments_v1(uuid,text,text,jsonb),
  public.admin_update_user_role_v1(uuid,text,text),
  public.project_assignment_snapshot_v1(text,integer,integer),
  public.assign_projects_v1(text,uuid[],uuid,integer,integer,jsonb),
  public.undo_project_assignment_batch_v1(uuid) from public,anon,service_role;
grant execute on function public.admin_user_assignment_impact_v1(uuid),
  public.offboard_user_and_release_assignments_v1(uuid,text,text,jsonb),
  public.admin_update_user_role_v1(uuid,text,text),
  public.project_assignment_snapshot_v1(text,integer,integer),
  public.assign_projects_v1(text,uuid[],uuid,integer,integer,jsonb),
  public.undo_project_assignment_batch_v1(uuid) to authenticated;

commit;
