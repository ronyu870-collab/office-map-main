begin;

create table if not exists private.assignment_batch_undo_archive (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid not null,
  kind text not null check (kind in ('stock','future')),
  project_ids uuid[] not null,
  record_year integer not null,
  record_quarter integer not null,
  is_batch boolean not null,
  before_rows jsonb not null,
  before_owners jsonb not null,
  applied_versions jsonb,
  created_at timestamptz not null default clock_timestamp(),
  undone_at timestamptz,
  undone_by uuid
);

create index if not exists assignment_batch_undo_archive_latest_actor
  on private.assignment_batch_undo_archive(actor_id,kind,created_at desc) where is_batch;

create table if not exists private.inactive_cleanup_archive (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid not null,
  building_ids uuid[] not null,
  assignment_rows jsonb not null,
  assignment_owners jsonb not null,
  draft_rows jsonb not null,
  cleanup_versions jsonb,
  cleaned_count integer not null,
  created_at timestamptz not null default clock_timestamp(),
  restored_at timestamptz,
  restored_by uuid
);
create index if not exists inactive_cleanup_archive_pending_actor
  on private.inactive_cleanup_archive(actor_id,created_at desc);

-- Track writes even when a scope returns to an empty assignment set.
-- Both direct table edits and RPC changes advance the same per-project version.
create table if not exists private.assignment_scope_revisions (
  kind text not null,
  project_id uuid not null,
  record_year integer not null,
  record_quarter integer not null,
  revision bigint not null,
  primary key(kind,project_id,record_year,record_quarter)
);

alter table private.assignment_batch_undo_archive enable row level security;
alter table private.inactive_cleanup_archive enable row level security;
alter table private.assignment_scope_revisions enable row level security;
revoke all on private.assignment_batch_undo_archive, private.inactive_cleanup_archive,
  private.assignment_scope_revisions from public,anon,authenticated,service_role;

create or replace function private.advance_assignment_scope_revision_v1() returns trigger
language plpgsql security definer set search_path='' as $$
declare scope_kind text; old_key jsonb; new_key jsonb; project_key text; key_row jsonb;
begin
  scope_kind := case when tg_table_name='building_assignments' then 'stock' else 'future' end;
  project_key := case when scope_kind='stock' then 'building_id' else 'future_supply_id' end;
  if tg_op <> 'INSERT' then old_key:=to_jsonb(old); end if;
  if tg_op <> 'DELETE' then new_key:=to_jsonb(new); end if;
  for key_row in
    select to_jsonb(k) from (
      select distinct (row_data->>project_key)::uuid id,
        coalesce((row_data->>'record_year')::integer,0) y,
        coalesce((row_data->>'record_quarter')::integer,0) q
      from (values(old_key),(new_key)) as rows(row_data)
      where row_data->>project_key is not null order by id,y,q
    ) k
  loop
    insert into private.assignment_scope_revisions as r(kind,project_id,record_year,record_quarter,revision)
      values(scope_kind,(key_row->>'id')::uuid,(key_row->>'y')::integer,(key_row->>'q')::integer,1)
      on conflict(kind,project_id,record_year,record_quarter) do update set revision=r.revision+1;
  end loop;
  return null;
end $$;
revoke all on function private.advance_assignment_scope_revision_v1() from public,anon,authenticated,service_role;
create or replace trigger advance_assignment_scope_revision
  after insert or update or delete on public.building_assignments
  for each row execute function private.advance_assignment_scope_revision_v1();
create or replace trigger advance_assignment_scope_revision
  after insert or update or delete on public.future_supply_assignments
  for each row execute function private.advance_assignment_scope_revision_v1();

create or replace function private.assignment_scope_versions_v1(p_kind text,p_ids uuid[],p_year integer,p_quarter integer)
returns jsonb language sql stable set search_path='' as $$
  select coalesce(jsonb_object_agg(ids.id,coalesce(r.revision,0)::text),'{}'::jsonb)
    from unnest(p_ids) as ids(id) left join private.assignment_scope_revisions r
      on r.kind=p_kind and r.project_id=ids.id
      and r.record_year=case when p_kind='stock' then 0 else p_year end
      and r.record_quarter=case when p_kind='stock' then 0 else p_quarter end
$$;

create or replace function private.assignment_scope_rows_v1(p_kind text,p_ids uuid[],p_year integer,p_quarter integer)
returns jsonb language sql stable set search_path='' as $$
  select coalesce(jsonb_agg(a.row_data order by a.id),'[]'::jsonb) from (
    select id,to_jsonb(b) row_data from public.building_assignments b
      where p_kind='stock' and building_id=any(p_ids)
    union all
    select id,to_jsonb(f) from public.future_supply_assignments f
      where p_kind='future' and future_supply_id=any(p_ids)
        and record_year=p_year and record_quarter=p_quarter
  ) a
$$;

create or replace function private.assignment_archive_owner_states_v1(p_rows jsonb,p_lock boolean)
returns jsonb language plpgsql set search_path='' as $$
declare owner_ids text[]; states jsonb;
begin
  select array_agg(distinct row_data->>'user_id') into owner_ids from jsonb_array_elements(p_rows) as t(row_data);
  if p_lock then
    -- Match the offboarding lock order: profile before Auth, owners ordered by id.
    perform 1 from public.user_roles r where r.user_id::text=any(owner_ids) order by r.user_id for share;
    perform 1 from auth.users u where u.id::text=any(owner_ids) order by u.id for share;
  end if;
  select coalesce(jsonb_object_agg(a.id,jsonb_build_array(
    r.role,r.is_offboarded,r.offboarded_at,u.id,u.banned_until,u.deleted_at
  )),'{}'::jsonb) into states
    from unnest(owner_ids) a(id)
    left join public.user_roles r on r.user_id::text=a.id
    left join auth.users u on u.id::text=a.id;
  return states;
end $$;

revoke all on function private.assignment_scope_versions_v1(text,uuid[],integer,integer),
  private.assignment_scope_rows_v1(text,uuid[],integer,integer),
  private.assignment_archive_owner_states_v1(jsonb,boolean) from public,anon,authenticated,service_role;

create or replace function public.project_assignment_snapshot_v1(p_kind text, p_year integer, p_quarter integer)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare people jsonb; projects jsonb; latest_batch jsonb;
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
      select b.id,b.name,b.grade,b.submarket,array_remove(array_agg(distinct a.user_id),null) owners,
        coalesce(r.revision,0)::text as review_version,
        coalesce(array_agg(distinct coalesce(nullif(a.user_name,''),'姓名未登记')) filter(where a.id is not null),array[]::text[]) as owner_names
      from public.buildings b left join public.building_assignments a on a.building_id = b.id
      left join private.assignment_scope_revisions r
        on r.kind='stock' and r.project_id=b.id and r.record_year=0 and r.record_quarter=0
      where b.is_active and b.tracking_scope = 'tracked' and b.project_type = 'stock'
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
      where f.is_entered_market is not true group by f.id,r.revision
    ) project;
  else raise exception 'INVALID_KIND'; end if;
  select case when a.undone_at is null then jsonb_build_object('batchId',a.id,'count',cardinality(a.project_ids)) end
    into latest_batch from private.assignment_batch_undo_archive a
    where a.actor_id=auth.uid() and a.kind=p_kind and a.is_batch
      and (p_kind='stock' or (a.record_year,a.record_quarter)=(p_year,p_quarter))
    order by a.created_at desc,a.id desc limit 1;
  return jsonb_build_object('people',people,'projects',projects,'latestBatch',latest_batch);
end $$;

create or replace function public.assign_projects_v1(
  p_kind text, p_ids uuid[], p_user_id uuid, p_year integer, p_quarter integer, p_expected_versions jsonb
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  owner_name text;
  n integer;
  active_year integer;
  active_quarter integer;
  old_rows jsonb;
  archive_id uuid;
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
    lock table public.building_assignments in share row exclusive mode nowait;
  elsif p_kind = 'future' then
    perform 1 from public.future_supplies where id = any(p_ids) and is_entered_market is not true order by id for update;
    get diagnostics n = row_count;
    if n <> cardinality(p_ids) then raise exception 'INVALID_SELECTION'; end if;
    lock table public.future_supply_assignments in share row exclusive mode nowait;
  else raise exception 'INVALID_KIND'; end if;

  if p_expected_versions is not null and p_expected_versions is distinct from
      private.assignment_scope_versions_v1(p_kind,p_ids,p_year,p_quarter) then
    raise exception 'ASSIGNMENT_CHANGED' using errcode='40001';
  end if;
  old_rows:=private.assignment_scope_rows_v1(p_kind,p_ids,p_year,p_quarter);
  insert into private.assignment_batch_undo_archive(actor_id,kind,project_ids,record_year,record_quarter,is_batch,before_rows,before_owners)
    values(auth.uid(),p_kind,p_ids,p_year,p_quarter,p_expected_versions is not null,old_rows,private.assignment_archive_owner_states_v1(old_rows,false))
    returning id into archive_id;

  if p_kind='stock' then
    delete from public.building_assignments where building_id = any(p_ids);
    insert into public.building_assignments(building_id,project_name,grade,submarket,user_id,user_name)
      select id,name,grade,submarket,p_user_id::text,owner_name from public.buildings where id = any(p_ids);
  else
    delete from public.future_supply_assignments where future_supply_id = any(p_ids)
      and record_year = p_year and record_quarter = p_quarter;
    insert into public.future_supply_assignments(future_supply_id,user_id,user_name,record_year,record_quarter)
      select unnest(p_ids), p_user_id, owner_name,p_year,p_quarter;
  end if;
  update private.assignment_batch_undo_archive
    set applied_versions=private.assignment_scope_versions_v1(p_kind,p_ids,p_year,p_quarter)
    where id=archive_id;
  insert into public.audit_logs(user_id,action_type,module,request_source,target_table,target_id,details)
    values(auth.uid()::text,'PROJECTS_ASSIGNED','admin','server',
      case when p_kind = 'stock' then 'building_assignments' else 'future_supply_assignments' end,
      p_user_id::text,jsonb_build_object('project_ids',p_ids,'count',n,'year',p_year,'quarter',p_quarter,'batchId',archive_id));
  return jsonb_build_object('count',n,'batchId',archive_id);
end $$;

-- Keep the existing RPC signature available to single-project and older clients.
create or replace function public.assign_projects_v1(
  p_kind text, p_ids uuid[], p_user_id uuid, p_year integer, p_quarter integer
) returns jsonb language sql set search_path='' as $$
  select public.assign_projects_v1(p_kind,p_ids,p_user_id,p_year,p_quarter,null::jsonb)
$$;

create or replace function public.undo_project_assignment_batch_v1(p_batch_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  batch private.assignment_batch_undo_archive%rowtype;
  active_year integer; active_quarter integer; project_count integer;
begin
  perform private.require_assignment_admin_v1();
  select * into batch from private.assignment_batch_undo_archive where id=p_batch_id for update;
  if not found then raise exception 'ASSIGNMENT_BATCH_NOT_FOUND' using errcode='P0002'; end if;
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
      and tracking_scope='tracked' and project_type='stock' order by id for update;
    get diagnostics project_count=row_count;
    lock table public.building_assignments in share row exclusive mode nowait;
  else
    perform 1 from public.future_supplies where id=any(batch.project_ids)
      and is_entered_market is not true order by id for update;
    get diagnostics project_count=row_count;
    lock table public.future_supply_assignments in share row exclusive mode nowait;
  end if;
  if project_count <> cardinality(batch.project_ids) or batch.applied_versions is distinct from
      private.assignment_scope_versions_v1(batch.kind,batch.project_ids,batch.record_year,batch.record_quarter) then
    raise exception 'ASSIGNMENT_CHANGED' using errcode='40001';
  end if;

  if batch.kind='stock' then
    delete from public.building_assignments where building_id=any(batch.project_ids);
    insert into public.building_assignments select *
      from jsonb_populate_recordset(null::public.building_assignments,batch.before_rows);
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
  public.assign_projects_v1(text,uuid[],uuid,integer,integer,jsonb),
  public.undo_project_assignment_batch_v1(uuid) from public,anon,service_role;
grant execute on function public.assign_projects_v1(text,uuid[],uuid,integer,integer),
  public.assign_projects_v1(text,uuid[],uuid,integer,integer,jsonb),
  public.undo_project_assignment_batch_v1(uuid) to authenticated;

create or replace function private.inactive_cleanup_versions_v1(p_buildings uuid[],p_drafts jsonb)
returns jsonb language sql stable set search_path='' as $$
  select jsonb_build_object(
    'assignments',private.assignment_scope_versions_v1('stock',p_buildings,0,0),
    'buildings',coalesce((select jsonb_object_agg(b.id,jsonb_build_array(b.xmin::text,b.is_active))
      from public.buildings b where b.id=any(p_buildings)),'{}'::jsonb),
    'drafts',coalesce((select jsonb_object_agg(d.id,jsonb_build_array(d.xmin::text,d.revision,d.updated_at))
      from public.update_drafts d where d.id in (
        select (old_row->>'id')::bigint from jsonb_array_elements(p_drafts) as t(old_row)
      )),'{}'::jsonb))
$$;
revoke all on function private.inactive_cleanup_versions_v1(uuid[],jsonb) from public,anon,authenticated,service_role;

create or replace function private.inactive_building_items_v1()
returns jsonb language sql stable security definer set search_path = '' as $$
  with items as (
    select b.id, b.name, a.id::text as item, 'assignment' as kind, a.user_id, null::bigint as revision, a.xmin::text as row_version
      from public.buildings b join public.building_assignments a on a.building_id=b.id where b.is_active is false
    union all
    select b.id, b.name, d.id::text, 'draft', d.user_id::text, d.revision, d.xmin::text
      from public.update_drafts d
      cross join lateral jsonb_object_keys(case when jsonb_typeof(d.draft_data)='object' then d.draft_data else '{}'::jsonb end) k(key)
      join public.buildings b on b.id::text=k.key and b.is_active is false
  )
  select coalesce(jsonb_agg(to_jsonb(items) order by id, kind, item),'[]') from items
$$;
revoke all on function private.inactive_building_items_v1() from public,anon,authenticated,service_role;

create or replace function public.admin_health_v1(p_confirm text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  items jsonb; scope jsonb; affected uuid[]; affected_keys text[]; snapshot text; gaps jsonb; dormant integer;
  old_assignment_rows jsonb; old_draft_rows jsonb; archive_id uuid; recovery jsonb;
begin
  perform private.require_assignment_admin_v1();
  if p_confirm is not null then
    lock table public.buildings, public.building_assignments, public.update_drafts in share row exclusive mode nowait;
  end if;
  items := private.inactive_building_items_v1();
  snapshot := md5(items::text);
  select coalesce(jsonb_agg(to_jsonb(s) order by s.name,s.id),'[]'), array_agg(s.id::uuid), array_agg(s.id) into scope, affected, affected_keys
  from (
    select item->>'id' as id, item->>'name' as name,
      count(*) filter (where item->>'kind'='assignment') as assignments,
      count(*) filter (where item->>'kind'='draft') as drafts
    from jsonb_array_elements(items) item group by 1,2
  ) s;
  if p_confirm is not null then
    if p_confirm <> snapshot or affected is null then raise exception 'SCOPE_CHANGED' using errcode='40001'; end if;
    old_assignment_rows:=private.assignment_scope_rows_v1('stock',affected,0,0);
    select coalesce(jsonb_agg(to_jsonb(d) order by d.id),'[]'::jsonb) into old_draft_rows
      from public.update_drafts d where jsonb_typeof(d.draft_data)='object' and d.draft_data ?| affected_keys;
    insert into private.inactive_cleanup_archive(
      actor_id,building_ids,assignment_rows,assignment_owners,draft_rows,cleaned_count)
      values(auth.uid(),affected,old_assignment_rows,private.assignment_archive_owner_states_v1(old_assignment_rows,false),
        old_draft_rows,jsonb_array_length(items)) returning id into archive_id;

    delete from public.building_assignments where building_id=any(affected);
    update public.update_drafts d set
      draft_data=jsonb_set(d.draft_data - affected_keys,'{__quarterly_meta__,revision}',to_jsonb(d.revision+1)),
      revision=d.revision+1, updated_at=clock_timestamp()
      where jsonb_typeof(d.draft_data)='object' and d.draft_data ?| affected_keys;
    update private.inactive_cleanup_archive
      set cleanup_versions=private.inactive_cleanup_versions_v1(affected,old_draft_rows)
      where id=archive_id;
    insert into public.audit_logs(user_id,action_type,request_source,module,target_table,details)
      values(auth.uid()::text,'ADMIN_DATA_OPERATION','server','admin','buildings',
        jsonb_build_object('operation','clear_inactive_assignments_and_drafts','scope',scope,'items',items,'cleanupId',archive_id));
    return jsonb_build_object('cleared',jsonb_array_length(items),'cleanupId',archive_id);
  end if;
  select count(*) into dormant from public.user_roles r join auth.users u on u.id=r.user_id
    where not r.is_offboarded and u.deleted_at is null and (u.banned_until is null or u.banned_until <= now())
      and coalesce(u.last_sign_in_at,u.created_at,r.created_at) < now() - interval '180 days';
  select case when a.restored_at is null then
    jsonb_build_object('cleanupId',a.id,'count',a.cleaned_count,'createdAt',a.created_at) end into recovery
    from private.inactive_cleanup_archive a where a.actor_id=auth.uid()
    order by a.created_at desc,a.id desc limit 1;
  with projects as (
    select b.id,b.name,
      (coalesce(abs(b.location_lng),0) not between 0.000001 and 180 or coalesce(abs(b.location_lat),0) not between 0.000001 and 90) as coordinates,
      (coalesce(b.leasable_area,0)<=0 or coalesce(m.total_area,0)<=0) as area,
      not exists(select from public.building_assignments a join public.user_roles r on r.user_id::text=a.user_id
        join auth.users u on u.id=r.user_id where a.building_id=b.id and r.role in ('admin','editor')
        and not r.is_offboarded and u.deleted_at is null and (u.banned_until is null or u.banned_until<=now())) as unassigned
    from public.buildings b left join lateral (
      select total_area from public.building_metrics where building_id=b.id and is_draft is not true
        order by record_year desc,record_quarter desc,id desc limit 1
    ) m on true
    where b.is_active and b.project_type='stock' and b.tracking_scope='tracked'
  )
  select jsonb_build_object(
    'coordinates',coalesce(jsonb_agg(to_jsonb(p) order by name) filter(where coordinates),'[]'),
    'area',coalesce(jsonb_agg(to_jsonb(p) order by name) filter(where area),'[]'),
    'unassigned',count(*) filter(where unassigned),'dormant',dormant,
    'inactive',scope,'snapshot',snapshot,'recovery',recovery
  ) into gaps from projects p;
  return gaps;
end $$;
revoke all on function public.admin_health_v1(text) from public,anon,service_role;
grant execute on function public.admin_health_v1(text) to authenticated;

create or replace function public.restore_inactive_cleanup_v1(p_cleanup_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare cleanup private.inactive_cleanup_archive%rowtype;
begin
  perform private.require_assignment_admin_v1();
  select * into cleanup from private.inactive_cleanup_archive where id=p_cleanup_id for update;
  if not found then raise exception 'INACTIVE_CLEANUP_NOT_FOUND' using errcode='P0002'; end if;
  if cleanup.restored_at is not null then raise exception 'INACTIVE_CLEANUP_ALREADY_RESTORED' using errcode='40001'; end if;
  if cleanup.assignment_owners is distinct from
      private.assignment_archive_owner_states_v1(cleanup.assignment_rows,true) then
    raise exception 'INACTIVE_CLEANUP_OWNER_CHANGED' using errcode='40001';
  end if;

  lock table public.buildings,public.building_assignments,public.update_drafts in share row exclusive mode nowait;
  if cleanup.cleanup_versions is distinct from private.inactive_cleanup_versions_v1(cleanup.building_ids,cleanup.draft_rows) then
    raise exception 'INACTIVE_CLEANUP_CHANGED' using errcode='40001';
  end if;

  insert into public.building_assignments select *
    from jsonb_populate_recordset(null::public.building_assignments,cleanup.assignment_rows);
  -- Restore the original payload and keep the revision monotonic for connected editors.
  update public.update_drafts d set
    draft_data=jsonb_set(old.draft_data,'{__quarterly_meta__,revision}',to_jsonb(d.revision+1)),
    revision=d.revision+1,updated_at=clock_timestamp()
    from jsonb_populate_recordset(null::public.update_drafts,cleanup.draft_rows) old where d.id=old.id;
  update private.inactive_cleanup_archive set restored_at=clock_timestamp(),restored_by=auth.uid() where id=cleanup.id;
  insert into public.audit_logs(user_id,action_type,module,request_source,target_table,target_id,details)
    values(auth.uid()::text,'ADMIN_DATA_OPERATION','admin','server','buildings',cleanup.id::text,
      jsonb_build_object('operation','restore_inactive_assignments_and_drafts','project_ids',cleanup.building_ids,
        'count',cleanup.cleaned_count));
  return jsonb_build_object('restored',cleanup.cleaned_count,'cleanupId',cleanup.id);
end $$;
revoke all on function public.restore_inactive_cleanup_v1(uuid) from public,anon,service_role;
grant execute on function public.restore_inactive_cleanup_v1(uuid) to authenticated;

alter table public.user_notifications
  add column if not exists quarter_buildings jsonb not null default '[]'::jsonb;

-- The inbox RPC refreshes this cache against current assignments and permissions.
-- A direct table read cannot safely expose cached names, including after reassignment.
drop policy if exists quarter_notifications_via_inbox on public.user_notifications;
create policy quarter_notifications_via_inbox on public.user_notifications
  as restrictive for all to authenticated
  using (category <> 'quarter_open') with check (category <> 'quarter_open');

-- Refresh the summary and its destinations without resetting same-quarter read receipts.
create or replace function private.refresh_quarter_notification_v1() returns void
language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid(); y int; q int; pending int:=0; k text; shortlist jsonb; href text;
begin
  if private.has_unified_permission('business_write') then
    select max(value::int) filter(where key='current_submission_year'),
      max(value::int) filter(where key='current_submission_quarter') into y,q
      from public.app_settings where key in ('current_submission_year','current_submission_quarter')
        and value ~ '^[0-9]{1,4}$';
    if y is not null and q between 1 and 4 and private.is_current_submission_period(y,q) then
      with remaining as (
        select distinct b.id,b.name,'stock' as kind
          from public.building_assignments a join public.buildings b on b.id=a.building_id
          where a.user_id=actor::text and b.is_active and b.tracking_scope='tracked' and b.project_type='stock'
            and not exists(select from public.quarterly_submissions s where s.building_id=b.id
              and s.record_year=y and s.record_quarter=q)
        union all
        select distinct f.id,f.name,'future'
          from public.future_supply_assignments a join public.future_supplies f on f.id=a.future_supply_id
          where a.user_id=actor and a.record_year=y and a.record_quarter=q and f.is_entered_market is not true
            and not exists(select from public.future_supply_submissions s where s.future_supply_id=f.id
              and s.record_year=y and s.record_quarter=q)
      ), ranked as (
        select *,row_number() over(order by name,kind,id) position from remaining
      )
      select count(*),coalesce(jsonb_agg(jsonb_build_object('id',id,'name',name,'target_href',
        '/update?buildingId='||id::text||'&kind='||kind) order by position) filter(where position<=3),'[]'::jsonb)
        into pending,shortlist from ranked;
      k:='quarter:'||y||':'||q;
    end if;
  end if;
  update public.user_notifications set is_read=true,read_at=coalesce(read_at,now()),
      summary=null,target_href='/update',quarter_buildings='[]'::jsonb
    where user_id=actor and category='quarter_open' and dedupe_key is distinct from k
      and (not is_read or summary is not null or target_href<>'/update' or quarter_buildings<>'[]'::jsonb);
  if pending=0 then
    update public.user_notifications set is_read=true,read_at=now()
      where user_id=actor and category='quarter_open' and not is_read and dedupe_key=k;
  end if;
  if pending=0 and k is not null then
    update public.user_notifications set summary='本季度已无待交楼宇',target_href='/update',quarter_buildings='[]'::jsonb
      where user_id=actor and dedupe_key=k and
        (summary,target_href,quarter_buildings) is distinct from ('本季度已无待交楼宇'::text,'/update'::text,'[]'::jsonb);
  end if;
  if pending>0 then
    href:=shortlist#>>'{0,target_href}';
    insert into public.user_notifications(user_id,category,title,summary,target_href,dedupe_key,quarter_buildings)
      values(actor,'quarter_open',concat(y,' Q',q,' 季度填报已开放'),concat('名下还有 ',pending,' 栋楼宇待提交'),href,k,shortlist)
      on conflict(user_id,dedupe_key) do update set
        summary=excluded.summary,target_href=excluded.target_href,quarter_buildings=excluded.quarter_buildings
        where (user_notifications.summary,user_notifications.target_href,user_notifications.quarter_buildings)
          is distinct from (excluded.summary,excluded.target_href,excluded.quarter_buildings);
  end if;
end $$;
revoke all on function private.refresh_quarter_notification_v1() from public,anon,authenticated,service_role;

create or replace function public.user_inbox_v1(p_id uuid default null,p_all boolean default false)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  actor uuid:=auth.uid();
  admin boolean:=private.has_unified_permission('manage');
  can_read_expiry boolean:=private.has_unified_permission('lease_expiry');
  changed int:=0;
begin
  if actor is null or not private.has_unified_permission('business_read') or
    coalesce(nullif(current_setting('request.headers',true),'')::jsonb,'{}') ? 'x-colliers-impersonate-user'
    then raise exception 'INBOX_DENIED' using errcode='42501'; end if;
  if p_all and p_id is not null then raise exception 'INVALID_INBOX_ACTION' using errcode='22023'; end if;
  perform private.refresh_quarter_notification_v1();
  if p_id is not null and not exists(select from public.user_notifications
    where user_id=actor and id=p_id and (admin or (category<>'admin_feedback' and source_scope='shared'))
      and (category<>'lease_expiry_assignment' or can_read_expiry)) then
    raise exception 'NOTIFICATION_NOT_FOUND' using errcode='P0002';
  end if;
  if p_all or p_id is not null then
    with marked as (
      update public.user_notifications set is_read=true,read_at=now()
        where user_id=actor and not is_read and (admin or (category<>'admin_feedback' and source_scope='shared'))
          and (category<>'lease_expiry_assignment' or can_read_expiry) and (p_all or id=p_id)
        returning dedupe_key
    ), mentions as (
      update public.message_notifications m set read_at=now() from marked
        where m.recipient_user_id=actor and m.read_at is null and marked.dedupe_key='mention:'||m.message_id
    ) select count(*) into changed from marked;
    if changed>0 then
      insert into public.audit_logs(user_id,action_type,module,request_source,target_table,target_id,details)
        values(actor::text,'NOTIFICATIONS_READ','notifications','server_rpc','user_notifications',p_id::text,
          jsonb_build_object('all',p_all,'count',changed));
    end if;
  end if;
  return jsonb_build_object('unreadCount',(select count(*) from public.user_notifications
      where user_id=actor and not is_read and (admin or (category<>'admin_feedback' and source_scope='shared'))
      and (category<>'lease_expiry_assignment' or can_read_expiry)),
    'notifications',coalesce((select jsonb_agg(to_jsonb(n) order by n.is_read,n.created_at desc,n.id)
      from (select id,category,title,summary,target_href,quarter_buildings,is_read,read_at,created_at from public.user_notifications
        where user_id=actor and (admin or (category<>'admin_feedback' and source_scope='shared'))
          and (category<>'lease_expiry_assignment' or can_read_expiry)
        order by is_read,created_at desc,id limit 30) n),'[]'::jsonb));
end $$;
revoke all on function public.user_inbox_v1(uuid,boolean) from public,anon,service_role;
grant execute on function public.user_inbox_v1(uuid,boolean) to authenticated;
commit;
