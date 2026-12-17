begin;

-- Separate quarterly reporting participation from map/tracked inventory.
-- Exempt non-Grade-A Sijiqing and Yuyuantan projects stay visible on the map
-- without polluting quarterly assignments, progress denominators, health checks,
-- or submission reminders, while existing assigned/submitted projects remain tracked.
alter table public.buildings
  add column if not exists quarterly_reporting_enabled boolean not null default true;

alter table public.future_supplies
  add column if not exists quarterly_reporting_enabled boolean not null default true;

comment on column public.buildings.quarterly_reporting_enabled is
  'Whether this building participates in quarterly data reporting, assignment, progress tracking, and reminders. Independent of map visibility (is_active + tracking_scope).';

comment on column public.future_supplies.quarterly_reporting_enabled is
  'Whether this future supply participates in quarterly data reporting, assignment, progress tracking, and reminders. Independent of map visibility.';

update public.buildings b
set quarterly_reporting_enabled = false
where b.submarket in ('四季青', '玉渊潭')
  and b.quarterly_reporting_enabled is true
  and not exists (
    select 1 from public.building_assignments a where a.building_id = b.id
  )
  and not exists (
    select 1 from public.quarterly_submissions s where s.building_id = b.id
  );

update public.future_supplies f
set quarterly_reporting_enabled = false
where f.submarket in ('四季青', '玉渊潭')
  and f.quarterly_reporting_enabled is true
  and not exists (
    select 1 from public.future_supply_assignments a where a.future_supply_id = f.id
  )
  and not exists (
    select 1 from public.future_supply_submissions s where s.future_supply_id = f.id
  );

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
      and tracking_scope = 'tracked' and project_type = 'stock'
      and quarterly_reporting_enabled order by id for update;
    get diagnostics n = row_count;
    if n <> cardinality(p_ids) then raise exception 'INVALID_SELECTION'; end if;
    lock table public.building_assignments in share row exclusive mode nowait;
  elsif p_kind = 'future' then
    perform 1 from public.future_supplies where id = any(p_ids) and is_entered_market is not true
      and quarterly_reporting_enabled order by id for update;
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
      (coalesce(b.leasable_area,0)<=0 or (b.quarterly_reporting_enabled and coalesce(m.total_area,0)<=0)) as area,
      (b.quarterly_reporting_enabled and not exists(select from public.building_assignments a join public.user_roles r on r.user_id::text=a.user_id
        join auth.users u on u.id=r.user_id where a.building_id=b.id and r.role in ('admin','editor')
        and not r.is_offboarded and u.deleted_at is null and (u.banned_until is null or u.banned_until<=now()))) as unassigned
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
            and b.quarterly_reporting_enabled
            and not exists(select from public.quarterly_submissions s where s.building_id=b.id
              and s.record_year=y and s.record_quarter=q)
        union all
        select distinct f.id,f.name,'future'
          from public.future_supply_assignments a join public.future_supplies f on f.id=a.future_supply_id
          where a.user_id=actor and a.record_year=y and a.record_quarter=q and f.is_entered_market is not true
            and f.quarterly_reporting_enabled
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

create or replace function public.submit_quarterly_batch_v2(
  p_request_id uuid,
  p_user_id uuid,
  p_user_name text,
  p_year integer,
  p_quarter integer,
  p_tab text,
  p_regular_rows jsonb default '[]'::jsonb,
  p_future_rows jsonb default '[]'::jsonb
)
returns table(regular_count integer, future_count integer, submitted_at timestamptz)
language plpgsql security definer set search_path = ''
as $function$
declare
  v_payload jsonb;
  v_request private.quarterly_submission_requests%rowtype;
  v_rows jsonb;
  v_row jsonb;
  v_field text;
  v_value text;
  v_number numeric;
  v_id_key text;
  v_kind integer;
  v_now timestamptz;
  v_name text;
begin
  if auth.uid() is null or p_user_id is distinct from auth.uid() then
    raise exception using message = 'submission_owner_mismatch', errcode = '42501';
  end if;
  if private.can_write_business_data() is not true then
    raise exception using message = 'business_write_forbidden', errcode = '42501';
  end if;
  if p_request_id is null then
    raise exception using message = 'submission_request_id_required', errcode = '22023';
  end if;
  if p_tab is null or p_tab not in ('GradeA', 'GradeB', 'BP') then
    raise exception using message = 'invalid_submission_tab', errcode = '22023';
  end if;
  perform pg_catalog.pg_advisory_xact_lock_shared(71402, 1);
  v_payload := jsonb_build_object(
    'user_name', p_user_name, 'year', p_year, 'quarter', p_quarter,
    'tab', p_tab, 'regular_rows', coalesce(p_regular_rows, '[]'::jsonb),
    'future_rows', coalesce(p_future_rows, '[]'::jsonb)
  );
  perform pg_catalog.pg_advisory_xact_lock(71404, pg_catalog.hashtext(p_user_id::text || ':' || p_request_id::text));
  select * into v_request from private.quarterly_submission_requests r
  where r.user_id = p_user_id and r.request_id = p_request_id;
  if found then
    if v_request.payload is distinct from v_payload then
      raise exception using message = 'submission_request_payload_mismatch', errcode = '22023';
    end if;
    return query select v_request.regular_count, v_request.future_count, v_request.submitted_at;
    return;
  end if;

  if private.is_current_submission_period(p_year, p_quarter) is not true then
    raise exception using message = 'submission_period_changed', errcode = '22023';
  end if;

  if jsonb_typeof(coalesce(p_regular_rows, '[]'::jsonb)) <> 'array'
    or jsonb_typeof(coalesce(p_future_rows, '[]'::jsonb)) <> 'array' then
    raise exception using message = 'invalid_submission_payload', errcode = '22023';
  end if;
  for v_kind in 0..1 loop
    v_rows := case when v_kind = 0 then coalesce(p_regular_rows, '[]'::jsonb)
      else coalesce(p_future_rows, '[]'::jsonb) end;
    v_id_key := case when v_kind = 0 then 'building_id' else 'future_supply_id' end;
    for v_row in select value from jsonb_array_elements(v_rows) loop
      if jsonb_typeof(v_row) <> 'object' or v_row->>v_id_key is null then
        raise exception using message = 'invalid_submission_row', errcode = '22023';
      end if;
      begin
        perform (v_row->>v_id_key)::uuid;
      exception when invalid_text_representation then
        raise exception using message = 'invalid_submission_row_id', errcode = '22023';
      end;
      foreach v_field in array array['total_area', 'vacant_area', 'vacancy_rate',
        'asking_rent', 'management_fee', 'face_rent', 'rent_free_period', 'net_effective_rent'] loop
        if v_row->v_field is null or v_row->v_field = 'null'::jsonb then continue; end if;
        v_value := trim(v_row->>v_field);
        if jsonb_typeof(v_row->v_field) not in ('number', 'string')
          or v_value !~ '^[+-]?([0-9]+(\.[0-9]*)?|\.[0-9]+)([eE][+-]?[0-9]+)?$' then
          raise exception using message = 'invalid_submission_numeric:' || v_field, errcode = '22023';
        end if;
        begin
          v_number := v_value::numeric;
        exception when numeric_value_out_of_range or invalid_text_representation then
          raise exception using message = 'invalid_submission_numeric:' || v_field, errcode = '22023';
        end;
        if v_number < 0
          or (v_field = 'vacancy_rate' and v_number > 100)
          or (v_field = 'rent_free_period' and v_number > 36) then
          raise exception using message = 'invalid_submission_numeric_range:' || v_field, errcode = '22023';
        end if;
      end loop;
      if (v_row->>'vacant_area')::numeric > (v_row->>'total_area')::numeric then
        raise exception using message = 'vacant_area_exceeds_total', errcode = '22023';
      end if;
    end loop;
    if exists(select 1 from jsonb_array_elements(v_rows) r
      group by (r->>v_id_key)::uuid having count(*) > 1) then
      raise exception using message = 'duplicate_submission_row', errcode = '22023';
    end if;
  end loop;

  if exists(
    select 1 from jsonb_array_elements(coalesce(p_regular_rows, '[]'::jsonb)) r
    left join public.buildings b on b.id = (r->>'building_id')::uuid
    where b.id is null or not b.quarterly_reporting_enabled
      or private.quarterly_category_for_grade(b.grade) <> p_tab
      or not exists(select 1 from public.building_assignments a
        where a.building_id = b.id and a.user_id::text = p_user_id::text)
  ) then
    raise exception using message = 'regular_submission_assignment_or_category_mismatch', errcode = '42501';
  end if;
  if exists(
    select 1 from jsonb_array_elements(coalesce(p_future_rows, '[]'::jsonb)) r
    left join public.future_supplies fs on fs.id = (r->>'future_supply_id')::uuid
    where fs.id is null or coalesce(fs.is_entered_market, false)
      or not fs.quarterly_reporting_enabled
      or private.quarterly_category_for_grade(fs.grade) <> p_tab
      or not exists(select 1 from public.future_supply_assignments a
        where a.future_supply_id = fs.id and a.user_id = p_user_id
          and a.record_year = p_year and a.record_quarter = p_quarter)
  ) then
    raise exception using message = 'future_submission_assignment_or_category_mismatch', errcode = '42501';
  end if;

  perform pg_advisory_xact_lock(71405,p_year*10+p_quarter);
  v_now:=clock_timestamp();
  select coalesce(nullif(chinese_name,''),nullif(full_name,''),user_id::text) into v_name
    from public.user_roles where user_id=auth.uid();
  if exists (
    select from jsonb_array_elements(p_regular_rows) r
    join lateral (select id,submission_source from public.quarterly_submissions
      where building_id=(r->>'building_id')::uuid and record_year=p_year and record_quarter=p_quarter
        and user_id=p_user_id order by created_at desc,id desc limit 1) s on true
    where s.submission_source='admin_override' and s.id::text is distinct from r->>'seen_override_id'
    union all
    select from jsonb_array_elements(p_future_rows) r
    join lateral (select id,submission_source from public.future_supply_submissions
      where future_supply_id=(r->>'future_supply_id')::uuid and record_year=p_year and record_quarter=p_quarter
        and user_id=p_user_id order by created_at desc,id desc limit 1) s on true
    where s.submission_source='admin_override' and s.id::text is distinct from r->>'seen_override_id'
  ) then raise exception 'quarterly_override_conflict' using errcode='22023'; end if;

  with inserted as (
    insert into public.quarterly_submissions (
    building_id, user_id, user_name, record_year, record_quarter,
    total_area, vacant_area, vacancy_rate, asking_rent, management_fee,
    face_rent, rent_free_period, net_effective_rent, owner,
    property_management, notes, created_at, updated_at,
    owner_user_id,owner_user_name,actual_operator_id,actual_operator_name,submission_source
  )
  select
    r.building_id,
    p_user_id,
    coalesce(nullif(trim(p_user_name), ''), p_user_id::text),
    p_year,
    p_quarter,
    r.total_area,
    r.vacant_area,
    r.vacancy_rate,
    r.asking_rent,
    r.management_fee,
    r.face_rent,
    r.rent_free_period,
    r.net_effective_rent,
    r.owner,
    r.property_management,
    r.notes,
    v_now, v_now, p_user_id, v_name, auth.uid(), v_name, 'self'
  from jsonb_to_recordset(coalesce(p_regular_rows, '[]'::jsonb)) as r(
    building_id uuid,
    total_area numeric,
    vacant_area numeric,
    vacancy_rate numeric,
    asking_rent numeric,
    management_fee numeric,
    face_rent numeric,
    rent_free_period numeric,
    net_effective_rent numeric,
    owner text,
    property_management text,
    notes text
  )
    returning id, building_id
  )
  insert into public.quarterly_submission_provenance(
    user_id, request_id, entity_kind, entity_id, submission_id, record_year, record_quarter,
    source, submitted_payload, submitted_at
  )
  select p_user_id, p_request_id, 'regular', i.building_id, i.id, p_year, p_quarter,
    'user_confirmed_submission', r, v_now
  from inserted i
  join jsonb_array_elements(coalesce(p_regular_rows, '[]'::jsonb)) r
    on (r->>'building_id')::uuid = i.building_id;
  get diagnostics regular_count = row_count;

  with inserted as (
    insert into public.future_supply_submissions (
    future_supply_id, user_id, user_name, record_year, record_quarter,
    total_area, vacant_area, vacancy_rate, asking_rent, management_fee,
    face_rent, rent_free_period, net_effective_rent, owner,
    property_management, notes, created_at, updated_at,
    owner_user_id,owner_user_name,actual_operator_id,actual_operator_name,submission_source
  )
  select
    r.future_supply_id,
    p_user_id,
    coalesce(nullif(trim(p_user_name), ''), p_user_id::text),
    p_year,
    p_quarter,
    r.total_area,
    r.vacant_area,
    r.vacancy_rate,
    r.asking_rent,
    r.management_fee,
    r.face_rent,
    r.rent_free_period,
    r.net_effective_rent,
    r.owner,
    r.property_management,
    r.notes,
    v_now, v_now, p_user_id, v_name, auth.uid(), v_name, 'self'
  from jsonb_to_recordset(coalesce(p_future_rows, '[]'::jsonb)) as r(
    future_supply_id uuid,
    total_area numeric,
    vacant_area numeric,
    vacancy_rate numeric,
    asking_rent numeric,
    management_fee numeric,
    face_rent numeric,
    rent_free_period numeric,
    net_effective_rent numeric,
    owner text,
    property_management text,
    notes text
  )
    returning id, future_supply_id
  )
  insert into public.quarterly_submission_provenance(
    user_id, request_id, entity_kind, entity_id, submission_id, record_year, record_quarter,
    source, submitted_payload, submitted_at
  )
  select p_user_id, p_request_id, 'future', i.future_supply_id, i.id, p_year, p_quarter,
    'user_confirmed_submission', r, v_now
  from inserted i
  join jsonb_array_elements(coalesce(p_future_rows, '[]'::jsonb)) r
    on (r->>'future_supply_id')::uuid = i.future_supply_id;
  get diagnostics future_count = row_count;

  submitted_at := v_now;
  insert into private.quarterly_submission_requests(
    user_id, request_id, payload, regular_count, future_count, submitted_at
  ) values (p_user_id, p_request_id, v_payload, regular_count, future_count, submitted_at);
  return next;
end;
$function$;

create or replace function public.submit_quarterly_admin_override_v1(
 p_request_id text,p_year int,p_quarter int,p_tab text,p_regular_rows jsonb,p_future_rows jsonb,p_reason text default null
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
 actor public.user_roles:=private.foundation_actor_v1(true);
 actor_name text:=coalesce(nullif(actor.chinese_name,''),nullif(actor.full_name,''),actor.user_id::text);
 payload jsonb:=jsonb_build_array(p_year,p_quarter,p_tab,p_regular_rows,p_future_rows,p_reason);
 prior private.quarterly_override_requests;
 v_kind integer; v_rows jsonb; v_id_key text; v_row jsonb; v_field text; v_number numeric; v_value text;
 entity uuid; title text; assigned uuid; assigned_name text; changed jsonb; previous jsonb; saved jsonb;
 stamp timestamptz; receipt jsonb; item public.quarterly_submissions;
begin
 perform private.require_assignment_admin_v1();
 if nullif(trim(p_request_id),'') is null or length(p_request_id)>256 or p_tab is null or p_tab not in ('GradeA','GradeB','BP')
   then raise exception 'invalid_submission_request' using errcode='22023'; end if;
 perform pg_advisory_xact_lock_shared(71402,1);
 perform pg_advisory_xact_lock(hashtextextended('override:'||actor.user_id::text||p_request_id,0));
 select * into prior from private.quarterly_override_requests where actor_id=actor.user_id and request_id=p_request_id;
 if found then
   if prior.body is distinct from payload then raise exception 'submission_request_payload_mismatch' using errcode='22023'; end if;
   return prior.receipt;
 end if;
 if private.is_current_submission_period(p_year,p_quarter) is not true then
   raise exception 'submission_period_changed' using errcode='22023'; end if;
 if coalesce(p_regular_rows,'[]')='[]' and coalesce(p_future_rows,'[]')='[]' then
   raise exception 'empty_submission' using errcode='22023'; end if;
  if jsonb_typeof(coalesce(p_regular_rows, '[]'::jsonb)) <> 'array'
    or jsonb_typeof(coalesce(p_future_rows, '[]'::jsonb)) <> 'array' then
    raise exception using message = 'invalid_submission_payload', errcode = '22023';
  end if;
  for v_kind in 0..1 loop
    v_rows := case when v_kind = 0 then coalesce(p_regular_rows, '[]'::jsonb)
      else coalesce(p_future_rows, '[]'::jsonb) end;
    v_id_key := case when v_kind = 0 then 'building_id' else 'future_supply_id' end;
    for v_row in select value from jsonb_array_elements(v_rows) loop
      if jsonb_typeof(v_row) <> 'object' or v_row->>v_id_key is null then
        raise exception using message = 'invalid_submission_row', errcode = '22023';
      end if;
      begin
        perform (v_row->>v_id_key)::uuid;
      exception when invalid_text_representation then
        raise exception using message = 'invalid_submission_row_id', errcode = '22023';
      end;
      foreach v_field in array array['total_area', 'vacant_area', 'vacancy_rate',
        'asking_rent', 'management_fee', 'face_rent', 'rent_free_period', 'net_effective_rent'] loop
        if v_row->v_field is null or v_row->v_field = 'null'::jsonb then continue; end if;
        v_value := trim(v_row->>v_field);
        if jsonb_typeof(v_row->v_field) not in ('number', 'string')
          or v_value !~ '^[+-]?([0-9]+(\.[0-9]*)?|\.[0-9]+)([eE][+-]?[0-9]+)?$' then
          raise exception using message = 'invalid_submission_numeric:' || v_field, errcode = '22023';
        end if;
        begin
          v_number := v_value::numeric;
        exception when numeric_value_out_of_range or invalid_text_representation then
          raise exception using message = 'invalid_submission_numeric:' || v_field, errcode = '22023';
        end;
        if v_number < 0
          or (v_field = 'vacancy_rate' and v_number > 100)
          or (v_field = 'rent_free_period' and v_number > 36) then
          raise exception using message = 'invalid_submission_numeric_range:' || v_field, errcode = '22023';
        end if;
      end loop;
      if (v_row->>'vacant_area')::numeric > (v_row->>'total_area')::numeric then
        raise exception using message = 'vacant_area_exceeds_total', errcode = '22023';
      end if;
    end loop;
    if exists(select 1 from jsonb_array_elements(v_rows) r
      group by (r->>v_id_key)::uuid having count(*) > 1) then
      raise exception using message = 'duplicate_submission_row', errcode = '22023';
    end if;
  end loop;

 perform pg_advisory_xact_lock(71405,p_year*10+p_quarter);
 stamp:=clock_timestamp();
 for v_kind in 0..1 loop
   v_rows:=case when v_kind=0 then p_regular_rows else p_future_rows end;
   v_id_key:=case when v_kind=0 then 'building_id' else 'future_supply_id' end;
   for v_row in select value from jsonb_array_elements(v_rows) order by value->>v_id_key loop
     if not v_row ?| array['total_area','vacant_area','vacancy_rate','asking_rent','management_fee','face_rent',
        'rent_free_period','net_effective_rent','owner','property_management','notes'] then
       raise exception 'empty_submission_row' using errcode='22023';
     end if;
     entity:=(v_row->>v_id_key)::uuid;
     if v_kind=0 then
       select name into title from public.buildings where id=entity and is_active and tracking_scope='tracked'
         and project_type='stock' and quarterly_reporting_enabled
         and private.quarterly_category_for_grade(grade)=p_tab for share;
       if not found then raise exception 'invalid_stock' using errcode='22023'; end if;
       select r.user_id,coalesce(nullif(r.chinese_name,''),nullif(r.full_name,''),a.user_name)
         into assigned,assigned_name from public.building_assignments a join public.user_roles r on r.user_id::text=a.user_id
         join auth.users u on u.id=r.user_id
         where a.building_id=entity and not r.is_offboarded and r.role in ('editor','admin')
           and u.deleted_at is null and (u.banned_until is null or u.banned_until<=now()) order by a.created_at desc,a.id desc limit 1 for share of a;
       select to_jsonb(s) into previous from public.quarterly_submissions s
         where building_id=entity and record_year=p_year and record_quarter=p_quarter order by created_at desc,id desc limit 1;
     else
       select name into title from public.future_supplies where id=entity and is_entered_market is not true
         and quarterly_reporting_enabled
         and private.quarterly_category_for_grade(grade)=p_tab for share;
       if not found then raise exception 'invalid_future' using errcode='22023'; end if;
       select r.user_id,coalesce(nullif(r.chinese_name,''),nullif(r.full_name,''),a.user_name,r.user_id::text)
         into assigned,assigned_name from public.future_supply_assignments a join public.user_roles r on r.user_id=a.user_id
         join auth.users u on u.id=r.user_id
         where r.role in ('editor','admin') and u.deleted_at is null and (u.banned_until is null or u.banned_until<=now())
           and a.future_supply_id=entity and a.record_year=p_year and a.record_quarter=p_quarter and not r.is_offboarded
         order by a.created_at desc,a.id desc limit 1 for share of a;
       select to_jsonb(s) into previous from public.future_supply_submissions s
         where future_supply_id=entity and record_year=p_year and record_quarter=p_quarter order by created_at desc,id desc limit 1;
     end if;
     if v_row ? 'expected_id' and previous->>'id' is distinct from v_row->>'expected_id' then
       raise exception 'quarterly_override_conflict' using errcode='22023'; end if;
     item:=jsonb_populate_record(null::public.quarterly_submissions,
       (coalesce(previous,'{}')||v_row)-array['id','user_id','owner_user_id','actual_operator_id','record_year','record_quarter','created_at','updated_at','building_id']);
     if item.vacant_area>item.total_area then raise exception 'vacant_area_exceeds_total' using errcode='22023'; end if;
     if v_kind=0 then
       insert into public.quarterly_submissions as s(building_id,record_year,record_quarter,user_id,user_name,
         owner_user_id,owner_user_name,actual_operator_id,actual_operator_name,submission_source,
         total_area,vacant_area,vacancy_rate,asking_rent,management_fee,face_rent,rent_free_period,net_effective_rent,
         owner,property_management,notes,created_at,updated_at)
       values(entity,p_year,p_quarter,coalesce(assigned,actor.user_id),coalesce(assigned_name,actor_name),
         assigned,assigned_name,actor.user_id,actor_name,'admin_override',
         item.total_area,item.vacant_area,item.vacancy_rate,item.asking_rent,item.management_fee,item.face_rent,
         item.rent_free_period,item.net_effective_rent,item.owner,item.property_management,item.notes,stamp,stamp)
       returning to_jsonb(s) into saved;
     else
       insert into public.future_supply_submissions as s(future_supply_id,record_year,record_quarter,user_id,user_name,
         owner_user_id,owner_user_name,actual_operator_id,actual_operator_name,submission_source,
         total_area,vacant_area,vacancy_rate,asking_rent,management_fee,face_rent,rent_free_period,net_effective_rent,
         owner,property_management,notes,created_at,updated_at)
       values(entity,p_year,p_quarter,coalesce(assigned,actor.user_id),coalesce(assigned_name,actor_name),
         assigned,assigned_name,actor.user_id,actor_name,'admin_override',
         item.total_area,item.vacant_area,item.vacancy_rate,item.asking_rent,item.management_fee,item.face_rent,
         item.rent_free_period,item.net_effective_rent,item.owner,item.property_management,item.notes,stamp,stamp)
       returning to_jsonb(s) into saved;
     end if;
     select coalesce(jsonb_object_agg(k,jsonb_build_object('old',previous->k,'new',v)),'{}') into changed
       from jsonb_each(saved) e(k,v) where k in ('total_area','vacant_area','vacancy_rate','asking_rent',
       'management_fee','face_rent','rent_free_period','net_effective_rent','owner','property_management','notes')
       and coalesce(previous->k,'null') is distinct from v;
     insert into public.audit_logs(user_id,action_type,module,request_source,target_table,target_id,target_name,
       old_values,new_values,details,event_id,occurred_at)
     values(actor.user_id::text,'ADMIN_QUARTERLY_OVERRIDE','update','server_rpc',
       case when v_kind=0 then 'quarterly_submissions' else 'future_supply_submissions' end,entity::text,title,
       previous,saved,jsonb_build_object('request_id',p_request_id,'is_admin_override',true,'owner_user_id',assigned,
       'owner_user_name',assigned_name,'actual_operator_id',actor.user_id,'actual_operator_name',actor_name,
       'reason',p_reason,'year',p_year,'quarter',p_quarter,'changed_fields',changed),gen_random_uuid()::text,stamp);
   end loop;
 end loop;
 receipt:=jsonb_build_object('submitted_at',stamp,'regular_count',coalesce(jsonb_array_length(p_regular_rows),0),
   'future_count',coalesce(jsonb_array_length(p_future_rows),0));
 insert into private.quarterly_override_requests values(actor.user_id,p_request_id,payload,receipt);
 return receipt;
end $$;

create or replace function public.admin_buildings_read_v1(p_pipeline boolean,p_id uuid default null)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare rows jsonb;
begin
  perform private.require_assignment_admin_v1();
  select coalesce(jsonb_agg(to_jsonb(x) order by x.submarket,x.sort_order,x.id),'[]') into rows from (
    select b.id,b.name,b.grade,b.submarket,b.project_type,b.quarterly_reporting_enabled,b.former_names,
      b.location_lng,b.location_lat,b.leasable_area,
      b.district,b.city,b.owner,b.property_management,b.completion_year,b.contact_phone,b.sort_order,
      b.xmin::text as revision, h.address,h.building_height,h.building_floors,h.standard_floor_area,h.clear_height,
      h.elevator_passenger,h.parking_total,h.hvac_system,h.revision as brochure_revision,
      (select total_area from public.building_metrics where building_id=b.id and is_draft is not true
       order by record_year desc,record_quarter desc,id desc limit 1) as total_area,
      (select string_agg(a.user_name,'、' order by a.user_name) from public.building_assignments a where a.building_id=b.id) assignee
    from public.buildings b left join lateral (
      select d.*,d.xmin::text as revision from public.building_brochure_data d where d.building_id=b.id order by d.created_at desc,d.id desc limit 1
    ) h on true
    where (p_id is null or b.id=p_id) and b.merged_into_id is null and
      case when p_pipeline then b.project_type in ('future','entering')
        else b.is_active and b.tracking_scope='tracked' and b.project_type='stock' end
  ) x;
  return jsonb_build_object('buildings',rows,'people',public.project_assignment_snapshot_v1('people',null,null)->'people');
end $$;

create or replace function public.admin_save_building_v1(p_action text,p_data jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare b public.buildings; h public.building_brochure_data; oldtype text; rev text; hr text; retired_supply uuid;
  target uuid:=(p_data->>'id')::uuid; assignee uuid:=(p_data->>'assignee_id')::uuid;
  reporting_enabled boolean;
  today date:=(statement_timestamp() at time zone 'Asia/Shanghai')::date;
begin
  perform private.require_assignment_admin_v1();
  if p_action not in ('create','promote','edit') or private.baseline_grade_v1(p_data->>'grade') is null
    or coalesce(length(trim(p_data->>'submarket')),0)=0 then raise exception 'INVALID_GROUP'; end if;
  perform pg_advisory_xact_lock(71415,1);
  if p_action='create' then
    reporting_enabled:=case when p_data ? 'quarterly_reporting_enabled' and p_data->>'quarterly_reporting_enabled' is not null
      then (p_data->>'quarterly_reporting_enabled')::boolean
      else not (trim(p_data->>'submarket') in ('四季青','玉渊潭')) end;
    if (reporting_enabled and assignee is null) or (not reporting_enabled and assignee is not null)
      or p_data->>'location_lng' is null or p_data->>'location_lat' is null then raise exception 'INCOMPLETE_BUILDING'; end if;
    insert into public.buildings(name,grade,submarket,tracking_scope,is_active,is_entered_market,project_type,quarterly_reporting_enabled)
      values(p_data->>'name',p_data->>'grade',p_data->>'submarket','tracked',true,true,'stock',reporting_enabled) returning * into b;
    target:=b.id;
  else
    select xmin::text,project_type,quarterly_reporting_enabled into rev,oldtype,reporting_enabled
      from public.buildings where id=target and merged_into_id is null
      and case when p_action='promote' then project_type in ('future','entering') else project_type='stock' and is_active and tracking_scope='tracked' end for update;
    if not found or rev is distinct from p_data->>'revision' then raise exception 'STALE_BUILDING'; end if;
    if p_data ? 'quarterly_reporting_enabled' and p_data->>'quarterly_reporting_enabled' is not null then
      reporting_enabled:=(p_data->>'quarterly_reporting_enabled')::boolean;
    elsif p_action='promote' then
      reporting_enabled:=not (trim(p_data->>'submarket') in ('四季青','玉渊潭'));
    end if;
    if not reporting_enabled and assignee is not null then raise exception 'INVALID_BUILDING'; end if;
    update public.buildings set project_type='stock',is_active=true,tracking_scope='tracked',is_entered_market=true,
      grade=p_data->>'grade',submarket=p_data->>'submarket',quarterly_reporting_enabled=reporting_enabled where id=target returning * into b;
  end if;
  if p_action='promote' then
    -- Reporting has its own future inventory. Only a verified canonical link
    -- may retire a row; keep historic quarterly assignments and submissions.
    update public.future_supplies set is_entered_market=true
      where building_id=target and is_entered_market is not true returning id into retired_supply;
  end if;
  if p_action<>'promote' then
    b:=jsonb_populate_record(b,p_data);
    if coalesce(length(trim(b.name)),0)=0 or jsonb_typeof(b.former_names) is distinct from 'array'
      or (b.location_lng is null)<>(b.location_lat is null) or abs(b.location_lng)>180 or abs(b.location_lat)>90
      or b.leasable_area<=0 then raise exception 'INVALID_BUILDING'; end if;
    update public.buildings set name=b.name,former_names=b.former_names,city=b.city,district=b.district,
      location_lng=b.location_lng,location_lat=b.location_lat,leasable_area=b.leasable_area,
      owner=b.owner,property_management=b.property_management,contact_phone=b.contact_phone,
      completion_year=b.completion_year,quarterly_reporting_enabled=reporting_enabled where id=target returning * into b;
    select id,xmin::text into h.id,hr from public.building_brochure_data where building_id=target order by created_at desc,id desc limit 1 for update;
    if hr is distinct from p_data->>'brochure_revision' then raise exception 'STALE_BUILDING'; end if;
    if h.id is null then insert into public.building_brochure_data(building_id) values(target) returning id into h.id; end if;
    update public.building_brochure_data set name_cn=b.name,grade=b.grade,submarket=b.submarket,district=b.district,
      property_management=b.property_management,address=p_data->>'address',building_height=(p_data->>'building_height')::numeric,
      building_floors=(p_data->>'building_floors')::int,standard_floor_area=(p_data->>'standard_floor_area')::numeric,
      clear_height=(p_data->>'clear_height')::numeric,elevator_passenger=(p_data->>'elevator_passenger')::int,
      parking_total=(p_data->>'parking_total')::int,hvac_system=p_data->>'hvac_system' where id=h.id;
  end if;
  if assignee is not null then
    perform public.assign_projects_v1('stock',array[target],assignee,extract(year from today)::int,extract(quarter from today)::int);
  else
    update public.building_assignments set project_name=b.name,grade=b.grade,submarket=b.submarket where building_id=target;
  end if;
  perform private.media_audit_v1('buildings',target,p_action,jsonb_build_object('from',oldtype,'name',b.name,
    'grade',b.grade,'submarket',b.submarket,'assignee',assignee,'sort_order',b.sort_order,
    'quarterly_reporting_enabled',b.quarterly_reporting_enabled,'future_supply_id',retired_supply));
  return jsonb_build_object('id',target,'sort_order',b.sort_order);
end $$;

revoke all on function public.project_assignment_snapshot_v1(text,integer,integer),
  public.assign_projects_v1(text,uuid[],uuid,integer,integer,jsonb),
  public.undo_project_assignment_batch_v1(uuid),
  public.admin_health_v1(text),
  public.submit_quarterly_admin_override_v1(text,int,int,text,jsonb,jsonb,text),
  public.admin_buildings_read_v1(boolean,uuid),
  public.admin_save_building_v1(text,jsonb) from public,anon,service_role;
grant execute on function public.project_assignment_snapshot_v1(text,integer,integer),
  public.assign_projects_v1(text,uuid[],uuid,integer,integer,jsonb),
  public.undo_project_assignment_batch_v1(uuid),
  public.admin_health_v1(text),
  public.submit_quarterly_admin_override_v1(text,int,int,text,jsonb,jsonb,text),
  public.admin_buildings_read_v1(boolean,uuid),
  public.admin_save_building_v1(text,jsonb) to authenticated;

revoke all on function public.submit_quarterly_batch_v2(uuid, uuid, text, integer, integer, text, jsonb, jsonb)
  from public, anon;
grant execute on function public.submit_quarterly_batch_v2(uuid, uuid, text, integer, integer, text, jsonb, jsonb)
  to authenticated, service_role;

revoke all on function private.refresh_quarter_notification_v1()
  from public,anon,authenticated,service_role;

commit;
