begin;

-- Existing rows retain their source and identity. Each operation owns one new
-- source receipt and adds its audit record inside the same transaction.
create or replace function public.stacking_plan_initialize_v1(p_building_id uuid, p_request jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  source_key text := 'initialize-' || gen_random_uuid()::text;
  operation text := p_request->>'action';
  tower_name text;
  tower_row public.stacking_plan_towers%rowtype;
  floor_row public.stacking_plan_floors%rowtype;
  first_level integer;
  last_level integer;
  skipped integer[];
  requested_level integer;
  floor_label text;
  floor_size numeric;
  max_floor_size numeric;
  added_towers integer := 0;
  added_floors integer := 0;
  added_spaces integer := 0;
  item record;
begin
  if actor is null or private.has_unified_permission('manage') is not true then
    raise exception 'ADMIN_REQUIRED' using errcode = '42501';
  end if;
  if operation is null or operation not in ('create_tower', 'import_units') then
    raise exception 'INVALID_OPERATION' using errcode = '22023';
  end if;
  perform 1 from public.buildings where id = p_building_id for update;
  if not found then raise exception 'BUILDING_NOT_FOUND' using errcode = 'P0002'; end if;

  -- After the building lock, check permission again before writing.
  if private.has_unified_permission('manage') is not true then
    raise exception 'ADMIN_REQUIRED' using errcode = '42501';
  end if;
  insert into public.stacking_plan_sources(id, building_id, title, source_note)
    values(source_key, p_building_id,
      case operation when 'create_tower' then '楼座初始化' else '楼层单元导入' end,
      '管理员录入，资料日期未确认');

  if operation = 'create_tower' then
    tower_name := btrim(p_request->>'tower');
    first_level := (p_request->>'start')::integer;
    last_level := (p_request->>'end')::integer;
    floor_size := (p_request->>'floorArea')::numeric;
    select coalesce(array_agg(value::integer), '{}'::integer[]) into skipped
      from jsonb_array_elements_text(coalesce(p_request->'skip', '[]'::jsonb)) as x(value);
    if length(tower_name) not between 1 and 20 or tower_name is null or tower_name ~ '[[:cntrl:]]'
      or first_level is null or last_level is null or first_level < -20 or last_level > 200
      or first_level > last_level or first_level = 0 or last_level = 0
      or floor_size is null or not (floor_size between 0.01 and 1000000)
      or floor_size <> round(floor_size, 2) or cardinality(skipped) > 200
      or exists(select 1 from unnest(skipped) k where k is null or k = 0 or k not between first_level and last_level)
      then raise exception 'INVALID_TOWER' using errcode = '22023';
    end if;
    if exists(select 1 from public.stacking_plan_towers t
      where t.building_id = p_building_id and lower(tower_name) in (lower(t.code), lower(t.display_name))) then
      raise exception 'TOWER_ALREADY_EXISTS' using errcode = '23505';
    end if;
    insert into public.stacking_plan_towers(building_id, code, display_name)
      values(p_building_id, tower_name, tower_name) returning * into tower_row;
    insert into public.stacking_plan_floors(tower_id, floor_code, level_order, floor_area_sqm, source_id)
      select tower_row.id, case when level < 0 then 'B' || (-level)::text else level::text end,
        level, floor_size, source_key
      from generate_series(first_level, last_level) as levels(level)
      where level <> 0 and level <> all(skipped);
    get diagnostics added_floors = row_count;
    if added_floors = 0 then raise exception 'NO_FLOORS' using errcode = '22023'; end if;
    added_towers := 1;
  else
    if jsonb_typeof(p_request->'rows') is distinct from 'array' then
      raise exception 'INVALID_ROWS' using errcode = '22023';
    end if;
    if jsonb_array_length(p_request->'rows') not between 1 and 500 then
      raise exception 'INVALID_ROWS' using errcode = '22023';
    end if;
    for item in select * from jsonb_to_recordset(p_request->'rows')
      as x(tower text, level integer, "floorArea" numeric, unit text, area numeric, status text, tenant text, notes text)
    loop
      tower_name := btrim(item.tower);
      requested_level := item.level;
      if tower_name is null or length(tower_name) not between 1 and 20 or tower_name ~ '[[:cntrl:]]'
        or requested_level is null or requested_level not between -20 and 200 or requested_level = 0
        or item.unit is null or length(btrim(item.unit)) not between 1 and 50
        or item.status is null or item.status not in ('occupied', 'vacant', 'other', 'unknown')
        or length(coalesce(item.tenant, '')) > 200 or length(coalesce(item.notes, '')) > 1000
        or (item.area is not null and (not (item.area between 0.01 and 1000000) or item.area <> round(item.area, 2)))
        or (item."floorArea" is not null and (not (item."floorArea" between 0.01 and 1000000)
          or item."floorArea" <> round(item."floorArea", 2)))
        then raise exception 'INVALID_UNIT' using errcode = '22023';
      end if;

      select * into tower_row from public.stacking_plan_towers t where t.building_id = p_building_id
        and lower(tower_name) in (lower(t.code), lower(t.display_name)) order by (lower(t.code) = lower(tower_name)) desc, t.id limit 1;
      if not found then
        insert into public.stacking_plan_towers(building_id, code, display_name)
          values(p_building_id, tower_name, tower_name) returning * into tower_row;
        added_towers := added_towers + 1;
      end if;
      floor_label := case when requested_level < 0 then 'B' || (-requested_level)::text else requested_level::text end;
      select * into floor_row from public.stacking_plan_floors f
        where f.tower_id = tower_row.id and f.floor_code = floor_label;
      if not found then
        -- Take a later row's area when the first row has it blank. Conflicting
        -- supplied areas cause the entire accepted batch to roll back.
        select min(x."floorArea"), max(x."floorArea") into floor_size, max_floor_size
          from jsonb_to_recordset(p_request->'rows') as x(tower text, level integer, "floorArea" numeric)
          where x.level = requested_level and lower(btrim(x.tower)) in (lower(tower_row.code), lower(tower_row.display_name));
        if floor_size <> max_floor_size then raise exception 'FLOOR_AREA_CHANGED' using errcode = '40001'; end if;
        insert into public.stacking_plan_floors(tower_id, floor_code, level_order, floor_area_sqm, source_id)
          values(tower_row.id, floor_label, requested_level, floor_size, source_key) returning * into floor_row;
        added_floors := added_floors + 1;
      end if;
      if item."floorArea" is not null and item."floorArea" is distinct from floor_row.floor_area_sqm then
        raise exception 'FLOOR_AREA_CHANGED' using errcode = '40001';
      end if;
      if exists(select 1 from public.stacking_plan_spaces
        where floor_id = floor_row.id and lower(unit_code) = lower(btrim(item.unit))) then
        raise exception 'UNIT_ALREADY_EXISTS' using errcode = '23505';
      end if;
      insert into public.stacking_plan_spaces(floor_id, unit_code, occupancy_status, tenant_name, area_sqm, notes, source_id, updated_by)
        values(floor_row.id, btrim(item.unit), item.status, nullif(btrim(item.tenant), ''),
          item.area, coalesce(btrim(item.notes), ''), source_key, actor);
      added_spaces := added_spaces + 1;
    end loop;
  end if;

  insert into public.audit_logs(user_id, auth_session_id, action_type, module, request_source, target_table, target_id, details)
    values(actor::text, private.pitch_session(), 'ADMIN_DATA_OPERATION', 'stacking-plan', 'server', 'buildings',
      p_building_id::text, jsonb_build_object('operation', operation, 'source_id', source_key,
        'towers', added_towers, 'floors', added_floors, 'spaces', added_spaces));
  return jsonb_build_object('towers', added_towers, 'floors', added_floors,
    'spaces', added_spaces, 'towerCode', tower_row.code);
end
$$;

revoke all on function public.stacking_plan_initialize_v1(uuid, jsonb) from public, anon, service_role;
grant execute on function public.stacking_plan_initialize_v1(uuid, jsonb) to authenticated;
-- The latest non-patch event determines whether a locked quarter is still published.
-- Keep historical locked quarters that predate the snapshot ledger.
create or replace function public.stacking_plan_quarterly_reference_v1(p_building_id uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('record_year', m.record_year, 'record_quarter', m.record_quarter,
    'vacant_area', m.vacant_area, 'vacancy_rate', m.vacancy_rate)
  from public.building_metrics m
  where m.building_id = p_building_id and m.is_locked is true and m.is_draft is false
    and m.record_year between 1900 and 2200 and m.record_quarter between 1 and 4
    and (select e.snapshot_kind from public.quarterly_publish_snapshots e
         where e.record_year = m.record_year and e.record_quarter = m.record_quarter
           and e.snapshot_kind <> 'single_patch'
         order by e.published_at desc, e.id desc limit 1) is distinct from 'rollback'
  order by m.record_year desc, m.record_quarter desc, m.locked_at desc nulls last, m.created_at desc, m.id desc
  limit 1
$$;
revoke all on function public.stacking_plan_quarterly_reference_v1(uuid) from public, anon, authenticated, service_role;
grant execute on function public.stacking_plan_quarterly_reference_v1(uuid) to service_role;
commit;
