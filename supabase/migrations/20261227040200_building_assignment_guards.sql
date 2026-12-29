begin;
set local lock_timeout = '5s';
set local statement_timeout = '45s';

-- A retired assignment is not an undoable change of owner. Preserve the
-- exact rows and open period separately, inaccessible to application roles.
create table if not exists private.retired_supply_assignments (
  id uuid primary key default gen_random_uuid(),
  building_id uuid not null, future_supply_id uuid not null,
  actor_id uuid, archived_at timestamptz not null default clock_timestamp(),
  active_year int not null, active_quarter int not null,
  assignment_rows jsonb not null check (jsonb_array_length(assignment_rows)>0)
);
alter table private.retired_supply_assignments enable row level security;
revoke all on private.retired_supply_assignments from public,anon,authenticated,service_role;

-- The caller holds the shared period lock and the supply row lock used by
-- assignment writes. Historical owners and all submissions stay in place.
create or replace function private.archive_entered_supply_v1(p_building uuid,p_supply uuid)
returns jsonb language plpgsql set search_path='' as $$
declare
  y int; q int; removed jsonb; archive uuid;
begin
  select submission_year,submission_quarter into strict y,q from private.active_submission_period_v1();
  with moved as (
    delete from public.future_supply_assignments a where a.future_supply_id=p_supply
      and (a.record_year,a.record_quarter)>=(y,q) returning a.*
  )
  select jsonb_agg(to_jsonb(moved) order by record_year,record_quarter,id) into removed from moved;
  if removed is null then return jsonb_build_object('count',0); end if;
  insert into private.retired_supply_assignments(building_id,future_supply_id,actor_id,active_year,active_quarter,assignment_rows)
    values(p_building,p_supply,auth.uid(),y,q,removed) returning id into archive;
  return jsonb_build_object('archiveId',archive,'count',jsonb_array_length(removed));
end $$;
revoke all on function private.archive_entered_supply_v1(uuid,uuid) from public,anon,authenticated,service_role;

-- Recover previously stranded rows only for a confirmed linked conversion.
-- Replaying this migration cannot duplicate archives, or release other projects.
do $$
declare linked record;
begin
  perform pg_advisory_xact_lock_shared(71402,1);
  for linked in
    select f.id,f.building_id from public.future_supplies f
    join public.buildings b on b.id=f.building_id
    where f.is_entered_market is true and b.is_entered_market is true and b.project_type='stock'
      and exists (select from public.future_supply_assignments a where a.future_supply_id=f.id)
    order by f.id for update of f
  loop
    perform private.archive_entered_supply_v1(linked.building_id,linked.id);
  end loop;
end $$;

-- Return the reviewed stock assignment version in the same snapshot as
-- the assignee, including exempt and pipeline rows not in the task list.
create or replace function public.admin_buildings_read_v1(p_pipeline boolean, p_id uuid default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  rows jsonb;
begin
  perform private.require_assignment_admin_v1();
  select coalesce(jsonb_agg(to_jsonb(x) order by x.submarket, x.sort_order, x.id), '[]') into rows from (
    select
      b.id, b.name, b.grade, b.submarket, b.project_type, b.quarterly_reporting_enabled, b.former_names,
      b.location_lng, b.location_lat, b.leasable_area,
      b.district, b.city, b.owner,
      coalesce(nullif(btrim(b.property_management), ''), nullif(btrim(h.property_management), '')) as property_management,
      b.completion_year, b.contact_phone, b.sort_order,
      b.xmin::text as revision,
      coalesce((select r.revision from private.assignment_scope_revisions r
        where r.kind='stock' and r.project_id=b.id and r.record_year=0 and r.record_quarter=0),0)::text as assignment_version,
      h.address, h.developer, h.gfa_total, h.building_height, h.building_floors,
      h.standard_floor_area, h.clear_height, h.elevator_passenger, h.parking_total,
      h.hvac_system, h.metro_access,
      coalesce(
        nullif(btrim(h.leed_certification), ''),
        nullif(btrim(b.leed_certification), ''),
        nullif(btrim(h.green_building_standard), '')
      ) as leed_certification,
      h.delivery_standard,
      h.revision as brochure_revision,
      (select total_area from public.building_metrics where building_id = b.id and is_draft is not true
       order by record_year desc, record_quarter desc, id desc limit 1) as total_area,
      (select string_agg(a.user_name, '、' order by a.user_name) from public.building_assignments a where a.building_id = b.id) as assignee,
      case when p_pipeline then 0 else (
        select count(*)::int from public.building_photos p where p.building_id = b.id and p.status = 'ready'
      ) end as photo_count,
      case when p_pipeline then 0 else (
        select count(*)::int from public.building_sales_materials m where m.building_id = b.id and m.status = 'ready'
      ) end as material_count,
      case when p_pipeline then false else exists (
        select 1 from public.building_sales_materials m
        where m.building_id = b.id and m.status = 'ready'
          and coalesce(nullif(btrim(m.markdown_body), ''), nullif(btrim(m.markdown_inline_content), '')) is not null
      ) end as has_markdown,
      case when p_pipeline then '{}'::jsonb else coalesce((
        select jsonb_object_agg(
          fp.field_key,
          jsonb_strip_nulls(jsonb_build_object(
            'source_kind', fp.source_kind,
            'source_note', fp.source_note,
            'source_url', fp.source_url,
            'verified_at', fp.verified_at,
            'pending_value', fp.pending_value,
            'pending_source_kind', fp.pending_source_kind,
            'pending_source_label', fp.pending_source_label,
            'pending_source_url', fp.pending_source_url,
            'pending_evidence', fp.pending_evidence,
            'pending_confidence', fp.pending_confidence,
            'pending_model', fp.pending_model,
            'pending_generated_at', fp.pending_generated_at
          ))
        )
        from public.building_field_provenance fp
        where fp.building_id = b.id
      ), '{}'::jsonb) end as field_provenance
    from public.buildings b
    left join lateral (
      select d.*, d.xmin::text as revision
      from public.building_brochure_data d
      where d.building_id = b.id
      order by d.created_at desc, d.id desc
      limit 1
    ) h on true
    where (p_id is null or b.id = p_id) and b.merged_into_id is null and
      case when p_pipeline then b.project_type in ('future','entering')
        else b.is_active and b.tracking_scope = 'tracked' and b.project_type = 'stock' end
  ) x;
  return jsonb_build_object('buildings', rows, 'people', public.project_assignment_snapshot_v1('people', null, null)->'people');
end $$;

-- Preserve building identity, former names, manual provenance and media
-- audits. Assignment, promotion and archive changes share this transaction.
create or replace function public.admin_save_building_v1(p_action text, p_data jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  b public.buildings;
  h public.building_brochure_data;
  oldtype text;
  prior_name text;
  prior_city text;
  prior_aliases jsonb;
  renamed_from text;
  added boolean := false;
  rev text;
  hr text;
  retired_supply uuid;
  released jsonb;
  assignment jsonb;
  expected_version text := p_data->>'assignment_version';
  target uuid := (p_data->>'id')::uuid;
  assignee uuid := (p_data->>'assignee_id')::uuid;
  reporting_enabled boolean;
  today date := (statement_timestamp() at time zone 'Asia/Shanghai')::date;
  v_key text;
  v_val text;
  v_manual_keys text[] := array[
    'address','completion_year','developer','owner','property_management',
    'leasable_area','gfa_total','building_height','building_floors',
    'standard_floor_area','clear_height','elevator_passenger','parking_total',
    'hvac_system','metro_access','leed_certification','delivery_standard'
  ];
begin
  perform private.require_assignment_admin_v1();
  if p_action not in ('create','promote','edit') or private.baseline_grade_v1(p_data->>'grade') is null
    or coalesce(length(trim(p_data->>'submarket')), 0) = 0 then raise exception 'INVALID_GROUP'; end if;
  if assignee is not null then
    if p_action = 'create' then expected_version := '0';
    elsif coalesce(expected_version,'') !~ '^(0|[1-9][0-9]{0,18})$' then
      raise exception 'ASSIGNMENT_REVIEW_REQUIRED' using errcode='40001';
    end if;
    perform pg_advisory_xact_lock(71409,hashtext(auth.uid()::text));
  end if;
  if p_action = 'promote' then perform pg_advisory_xact_lock_shared(71402,1); end if;
  perform pg_advisory_xact_lock(71415, 1);

  if p_action = 'create' then
    reporting_enabled := case when p_data ? 'quarterly_reporting_enabled' and p_data->>'quarterly_reporting_enabled' is not null
      then (p_data->>'quarterly_reporting_enabled')::boolean
      else not (trim(p_data->>'submarket') in ('四季青','玉渊潭')) end;
    if (reporting_enabled and assignee is null) or (not reporting_enabled and assignee is not null)
      or p_data->>'location_lng' is null or p_data->>'location_lat' is null then raise exception 'INCOMPLETE_BUILDING'; end if;
    insert into public.buildings(name, grade, submarket, tracking_scope, is_active, is_entered_market, project_type, quarterly_reporting_enabled)
      values(p_data->>'name', p_data->>'grade', p_data->>'submarket', 'tracked', true, true, 'stock', reporting_enabled) returning * into b;
    target := b.id;
  else
    select xmin::text, project_type, quarterly_reporting_enabled, name, city, former_names into rev, oldtype, reporting_enabled, prior_name, prior_city, prior_aliases
      from public.buildings where id = target and merged_into_id is null
      and case when p_action = 'promote' then project_type in ('future','entering') else project_type = 'stock' and is_active and tracking_scope = 'tracked' end for update;
    if not found or rev is distinct from p_data->>'revision' then raise exception 'STALE_BUILDING'; end if;
    if p_data ? 'quarterly_reporting_enabled' and p_data->>'quarterly_reporting_enabled' is not null then
      reporting_enabled := (p_data->>'quarterly_reporting_enabled')::boolean;
    elsif p_action = 'promote' then
      reporting_enabled := not (trim(p_data->>'submarket') in ('四季青','玉渊潭'));
    end if;
    if not reporting_enabled and assignee is not null then raise exception 'INVALID_BUILDING'; end if;
    update public.buildings set project_type = 'stock', is_active = true, tracking_scope = 'tracked', is_entered_market = true,
      grade = p_data->>'grade', submarket = p_data->>'submarket', quarterly_reporting_enabled = reporting_enabled where id = target returning * into b;
  end if;

  if p_action = 'promote' then
    update public.future_supplies set is_entered_market = true
      where building_id = target returning id into retired_supply;
    if retired_supply is not null then
      released := private.archive_entered_supply_v1(target,retired_supply);
    end if;
  end if;

  if p_action <> 'promote' then
    b := jsonb_populate_record(b, p_data);
    b.name := btrim(b.name);
    b.city := coalesce(nullif(btrim(b.city),''),nullif(btrim(prior_city),''),'北京');
    if b.city='北京市' then b.city:='北京'; end if;
    if p_action='edit' and b.name is distinct from prior_name then
      renamed_from := btrim(prior_name);
      added := not exists (select from jsonb_array_elements_text(
        case when jsonb_typeof(prior_aliases)='array' then prior_aliases else '[]'::jsonb end) a
        where lower(btrim(a))=lower(renamed_from));
    end if;
    if coalesce(length(trim(b.name)), 0) = 0 or jsonb_typeof(b.former_names) is distinct from 'array'
      or (b.location_lng is null) <> (b.location_lat is null) or abs(b.location_lng) > 180 or abs(b.location_lat) > 90
      or b.leasable_area <= 0 then raise exception 'INVALID_BUILDING'; end if;

    update public.buildings set
      name = b.name,
      former_names = b.former_names,
      city = b.city,
      district = b.district,
      location_lng = b.location_lng,
      location_lat = b.location_lat,
      leasable_area = b.leasable_area,
      owner = b.owner,
      property_management = b.property_management,
      contact_phone = b.contact_phone,
      completion_year = b.completion_year,
      leed_certification = case when p_data ? 'leed_certification' then p_data->>'leed_certification' else b.leed_certification end,
      quarterly_reporting_enabled = reporting_enabled
    where id = target returning * into b;

    select id, xmin::text into h.id, hr from public.building_brochure_data where building_id = target order by created_at desc, id desc limit 1 for update;
    if hr is distinct from p_data->>'brochure_revision' then raise exception 'STALE_BUILDING'; end if;
    if h.id is null then insert into public.building_brochure_data(building_id) values(target) returning id into h.id; end if;

    update public.building_brochure_data set
      name_cn = b.name,
      grade = b.grade,
      submarket = b.submarket,
      district = b.district,
      property_management = b.property_management,
      address = p_data->>'address',
      developer = case when p_data ? 'developer' then p_data->>'developer' else developer end,
      gfa_total = case when p_data ? 'gfa_total' then (p_data->>'gfa_total')::numeric else gfa_total end,
      building_height = (p_data->>'building_height')::numeric,
      building_floors = (p_data->>'building_floors')::int,
      standard_floor_area = (p_data->>'standard_floor_area')::numeric,
      clear_height = (p_data->>'clear_height')::numeric,
      elevator_passenger = (p_data->>'elevator_passenger')::int,
      parking_total = (p_data->>'parking_total')::int,
      hvac_system = p_data->>'hvac_system',
      metro_access = case when p_data ? 'metro_access' then p_data->>'metro_access' else metro_access end,
      leed_certification = case when p_data ? 'leed_certification' then p_data->>'leed_certification' else leed_certification end,
      delivery_standard = case when p_data ? 'delivery_standard' then p_data->>'delivery_standard' else delivery_standard end
    where id = h.id;

    -- Keep field provenance consistent when an admin manually enters or updates values.
    foreach v_key in array v_manual_keys loop
      if p_data ? v_key then
        v_val := nullif(btrim(coalesce(p_data->>v_key, '')), '');
        if v_val is not null then
          update public.building_field_provenance
          set source_kind = case when source_kind in ('ai_legacy','not_applicable') then 'manual' else source_kind end,
              verified_by = coalesce(verified_by, auth.uid()),
              verified_at = coalesce(verified_at, now()),
              pending_value = null,
              pending_source_kind = null,
              pending_source_label = null,
              pending_source_url = null,
              pending_evidence = null,
              pending_confidence = null,
              pending_model = null,
              pending_generated_at = null,
              pending_generated_by = null,
              updated_at = now()
          where building_id = target and field_key = v_key
            and (source_kind in ('ai_legacy','not_applicable') or pending_value is not null);
        end if;
      end if;
    end loop;
  end if;

  if assignee is not null then
    assignment := public.assign_projects_v1('stock',array[target],assignee,
      extract(year from today)::int, extract(quarter from today)::int,
      jsonb_build_object(target::text,expected_version));
  else
    update public.building_assignments set project_name = b.name, grade = b.grade, submarket = b.submarket where building_id = target
      and (project_name,grade,submarket) is distinct from (b.name,b.grade,b.submarket);
  end if;

  perform private.media_audit_v1('buildings', target, p_action, jsonb_build_object(
    'from', oldtype, 'name', b.name, 'grade', b.grade, 'submarket', b.submarket,
    'assignee', assignee, 'sort_order', b.sort_order,
    'quarterly_reporting_enabled', b.quarterly_reporting_enabled, 'future_supply_id', retired_supply,
    'released_assignments',released,'assignment_batch_id',assignment->'batchId'
  ));
  select * into strict b from public.buildings where id=target;
  return jsonb_build_object('id',target,'assignmentBatchId',assignment->'batchId','releasedAssignments',released,'sort_order',b.sort_order,'name',b.name,
    'former_names',coalesce(b.former_names,'[]'::jsonb),'renamed_from',renamed_from,
    'auto_added_former_name',added and exists(select from jsonb_array_elements_text(
      case when jsonb_typeof(b.former_names)='array' then b.former_names else '[]'::jsonb end) a
      where lower(btrim(a))=lower(renamed_from)));
end $$;

revoke all on function public.admin_buildings_read_v1(boolean,uuid),public.admin_save_building_v1(text,jsonb)
  from public,anon,authenticated,service_role;
grant execute on function public.admin_buildings_read_v1(boolean,uuid),public.admin_save_building_v1(text,jsonb) to authenticated;
commit;
