begin;
set local lock_timeout = '5s';
set local statement_timeout = '45s';

create table if not exists public.building_field_provenance (
  building_id uuid not null references public.buildings(id) on delete cascade,
  field_key text not null check (field_key in (
    'address','completion_year','developer','owner','property_management',
    'leasable_area','gfa_total','building_height','building_floors',
    'standard_floor_area','clear_height','elevator_passenger','parking_total',
    'hvac_system','metro_access','leed_certification','delivery_standard'
  )),
  source_kind text not null default 'manual'
    check (source_kind in ('manual','brochure_extract','ai_verified','ai_legacy','not_applicable')),
  source_note text,
  source_url text check (source_url is null or source_url ~* '^https?://'),
  verified_by uuid,
  verified_at timestamptz,
  pending_value text,
  pending_source_kind text
    check (pending_source_kind is null or pending_source_kind in ('brochure_extract','ai_public')),
  pending_source_label text,
  pending_source_url text check (pending_source_url is null or pending_source_url ~* '^https?://'),
  pending_evidence text,
  pending_confidence text
    check (pending_confidence is null or pending_confidence in ('high','medium','low')),
  pending_model text,
  pending_generated_at timestamptz,
  pending_generated_by uuid,
  updated_at timestamptz not null default now(),
  primary key (building_id, field_key)
);

create index if not exists building_field_provenance_pending_idx
  on public.building_field_provenance (building_id)
  where pending_value is not null;

create index if not exists building_field_provenance_legacy_idx
  on public.building_field_provenance (building_id)
  where source_kind = 'ai_legacy';

alter table public.building_field_provenance enable row level security;
revoke all on public.building_field_provenance from public, anon, authenticated;

drop policy if exists "admin read building field provenance" on public.building_field_provenance;
create policy "admin read building field provenance"
on public.building_field_provenance
for select
to authenticated
using (private.is_admin());

-- Backfill historical 2026-11-24 AI_FIELD_FILL entries from audit_logs into field provenance
-- as ai_legacy (pending human verification) without altering original audit_logs.
do $$
begin
  if exists (
    select 1 from information_schema.tables
    where table_schema = 'public' and table_name = 'audit_logs'
  ) then
    insert into public.building_field_provenance (
      building_id, field_key, source_kind, source_note, verified_at, updated_at
    )
    select distinct on (target_building_id, field_name)
      target_building_id,
      field_name,
      'ai_legacy',
      coalesce(
        nullif(btrim(a.details->>'source'), ''),
        nullif(btrim(a.details->>'source_note'), ''),
        '历史 AI 批量补齐（待人工复核）'
      ),
      a.created_at,
      now()
    from (
      select
        a.*,
        case
          when (a.details->>'building_id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
            then (a.details->>'building_id')::uuid
          when a.target_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
            then coalesce(
              (select d.building_id from public.building_brochure_data d where d.id = a.target_id::uuid limit 1),
              (select b.id from public.buildings b where b.id = a.target_id::uuid limit 1)
            )
          else null
        end as target_building_id,
        nullif(btrim(a.details->>'field_name'), '') as field_name
      from public.audit_logs a
      where a.action_type = 'AI_FIELD_FILL'
        and a.target_table in ('building_brochure_data', 'buildings')
    ) a
    join public.buildings b on b.id = a.target_building_id
    where a.field_name in (
      'address','completion_year','developer','owner','property_management',
      'leasable_area','gfa_total','building_height','building_floors',
      'standard_floor_area','clear_height','elevator_passenger','parking_total',
      'hvac_system','metro_access','leed_certification','delivery_standard'
    )
    order by target_building_id, field_name, a.created_at desc
    on conflict (building_id, field_key) do nothing;
  end if;
end $$;

-- Helper to apply a validated enrichment value onto buildings / building_brochure_data.
create or replace function private.apply_building_enrichment_value_v1(
  p_building_id uuid,
  p_field_key text,
  p_value text
) returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_trim text := nullif(btrim(coalesce(p_value, '')), '');
  v_num numeric;
  v_int integer;
  v_brochure_id uuid;
begin
  if v_trim is null then
    raise exception 'INVALID_ENRICHMENT_VALUE';
  end if;

  if p_field_key in ('leasable_area','gfa_total','building_height','standard_floor_area','clear_height') then
    begin
      v_num := v_trim::numeric;
    exception when others then
      raise exception 'INVALID_ENRICHMENT_VALUE';
    end;
    if v_num is null or v_num <= 0 or v_num > 100000000 then
      raise exception 'INVALID_ENRICHMENT_VALUE';
    end if;
  elsif p_field_key in ('building_floors','elevator_passenger','parking_total') then
    begin
      v_int := round(v_trim::numeric)::integer;
    exception when others then
      raise exception 'INVALID_ENRICHMENT_VALUE';
    end;
    if v_int is null or v_int <= 0 or v_int > 100000 then
      raise exception 'INVALID_ENRICHMENT_VALUE';
    end if;
  elsif length(v_trim) > 300 then
    raise exception 'INVALID_ENRICHMENT_VALUE';
  end if;

  if p_field_key in ('completion_year','owner','property_management','leasable_area','leed_certification') then
    if p_field_key = 'completion_year' then
      update public.buildings set completion_year = v_trim where id = p_building_id;
    elsif p_field_key = 'owner' then
      update public.buildings set owner = v_trim where id = p_building_id;
    elsif p_field_key = 'property_management' then
      update public.buildings set property_management = v_trim where id = p_building_id;
    elsif p_field_key = 'leasable_area' then
      update public.buildings set leasable_area = v_num where id = p_building_id;
    elsif p_field_key = 'leed_certification' then
      update public.buildings set leed_certification = v_trim where id = p_building_id;
    end if;
  end if;

  if p_field_key in (
    'address','developer','property_management','gfa_total','building_height','building_floors',
    'standard_floor_area','clear_height','elevator_passenger','parking_total',
    'hvac_system','metro_access','leed_certification','delivery_standard'
  ) then
    select id into v_brochure_id
    from public.building_brochure_data
    where building_id = p_building_id
    order by created_at desc, id desc
    limit 1
    for update;

    if v_brochure_id is null then
      insert into public.building_brochure_data (building_id, name_cn, grade, submarket, district)
      select id, name, grade, submarket, district
      from public.buildings
      where id = p_building_id
      returning id into v_brochure_id;
    end if;

    if p_field_key = 'address' then
      update public.building_brochure_data set address = v_trim where id = v_brochure_id;
    elsif p_field_key = 'developer' then
      update public.building_brochure_data set developer = v_trim where id = v_brochure_id;
    elsif p_field_key = 'property_management' then
      update public.building_brochure_data set property_management = v_trim where id = v_brochure_id;
    elsif p_field_key = 'gfa_total' then
      update public.building_brochure_data set gfa_total = v_num where id = v_brochure_id;
    elsif p_field_key = 'building_height' then
      update public.building_brochure_data set building_height = v_num where id = v_brochure_id;
    elsif p_field_key = 'building_floors' then
      update public.building_brochure_data set building_floors = v_int where id = v_brochure_id;
    elsif p_field_key = 'standard_floor_area' then
      update public.building_brochure_data set standard_floor_area = v_num where id = v_brochure_id;
    elsif p_field_key = 'clear_height' then
      update public.building_brochure_data set clear_height = v_num where id = v_brochure_id;
    elsif p_field_key = 'elevator_passenger' then
      update public.building_brochure_data set elevator_passenger = v_int where id = v_brochure_id;
    elsif p_field_key = 'parking_total' then
      update public.building_brochure_data set parking_total = v_int where id = v_brochure_id;
    elsif p_field_key = 'hvac_system' then
      update public.building_brochure_data set hvac_system = v_trim where id = v_brochure_id;
    elsif p_field_key = 'metro_access' then
      update public.building_brochure_data set metro_access = v_trim where id = v_brochure_id;
    elsif p_field_key = 'leed_certification' then
      update public.building_brochure_data set leed_certification = v_trim where id = v_brochure_id;
    elsif p_field_key = 'delivery_standard' then
      update public.building_brochure_data set delivery_standard = v_trim where id = v_brochure_id;
    end if;
  end if;
end $$;
revoke all on function private.apply_building_enrichment_value_v1(uuid, text, text) from public, anon, authenticated;

-- Upgrade admin_buildings_read_v1 to expose the 18 core enrichment parameters, media counts, and provenance map.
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

-- Upgrade admin_save_building_v1 to save the expanded brochure fields and keep manual provenance in sync.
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
  rev text;
  hr text;
  retired_supply uuid;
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
    select xmin::text, project_type, quarterly_reporting_enabled into rev, oldtype, reporting_enabled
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
      where building_id = target and is_entered_market is not true returning id into retired_supply;
  end if;

  if p_action <> 'promote' then
    b := jsonb_populate_record(b, p_data);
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
    perform public.assign_projects_v1('stock', array[target], assignee, extract(year from today)::int, extract(quarter from today)::int);
  else
    update public.building_assignments set project_name = b.name, grade = b.grade, submarket = b.submarket where building_id = target;
  end if;

  perform private.media_audit_v1('buildings', target, p_action, jsonb_build_object(
    'from', oldtype, 'name', b.name, 'grade', b.grade, 'submarket', b.submarket,
    'assignee', assignee, 'sort_order', b.sort_order,
    'quarterly_reporting_enabled', b.quarterly_reporting_enabled, 'future_supply_id', retired_supply
  ));
  return jsonb_build_object('id', target, 'sort_order', b.sort_order);
end $$;

-- Stage AI enrichment candidates into the pending review queue (never mutates official building fields).
create or replace function public.admin_building_enrichment_stage_v1(
  p_building_id uuid,
  p_candidates jsonb
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_item jsonb;
  v_key text;
  v_val text;
  v_source_kind text;
  v_label text;
  v_url text;
  v_evidence text;
  v_confidence text;
  v_model text;
  v_staged text[] := array[]::text[];
begin
  perform private.require_assignment_admin_v1();
  if jsonb_typeof(p_candidates) <> 'array' then
    raise exception 'INVALID_CANDIDATES';
  end if;

  perform 1 from public.buildings
  where id = p_building_id and merged_into_id is null and is_active and tracking_scope = 'tracked'
  for share;
  if not found then
    raise exception 'INVALID_BUILDING';
  end if;

  for v_item in select * from jsonb_array_elements(p_candidates) loop
    v_key := nullif(btrim(coalesce(v_item->>'field_key', '')), '');
    v_val := nullif(btrim(coalesce(v_item->>'value', '')), '');
    v_source_kind := coalesce(nullif(btrim(v_item->>'source_kind'), ''), 'ai_public');
    v_label := left(nullif(btrim(coalesce(v_item->>'source_label', '')), ''), 200);
    v_url := nullif(btrim(coalesce(v_item->>'source_url', '')), '');
    v_evidence := left(nullif(btrim(coalesce(v_item->>'evidence', '')), ''), 600);
    v_confidence := coalesce(nullif(btrim(v_item->>'confidence'), ''), 'medium');
    v_model := left(nullif(btrim(coalesce(v_item->>'model', '')), ''), 120);

    if v_key is null or v_val is null or length(v_val) > 300 then
      continue;
    end if;
    if v_key not in (
      'address','completion_year','developer','owner','property_management',
      'leasable_area','gfa_total','building_height','building_floors',
      'standard_floor_area','clear_height','elevator_passenger','parking_total',
      'hvac_system','metro_access','leed_certification','delivery_standard'
    ) then
      continue;
    end if;
    if v_source_kind not in ('brochure_extract','ai_public') then
      v_source_kind := 'ai_public';
    end if;
    if v_confidence not in ('high','medium','low') then
      v_confidence := 'medium';
    end if;
    if v_url is not null and v_url !~* '^https?://' then
      v_url := null;
    end if;

    insert into public.building_field_provenance (
      building_id, field_key, source_kind,
      pending_value, pending_source_kind, pending_source_label, pending_source_url,
      pending_evidence, pending_confidence, pending_model,
      pending_generated_at, pending_generated_by, updated_at
    )
    values (
      p_building_id, v_key, 'manual',
      v_val, v_source_kind, v_label, v_url,
      v_evidence, v_confidence, v_model,
      now(), auth.uid(), now()
    )
    on conflict (building_id, field_key) do update set
      pending_value = excluded.pending_value,
      pending_source_kind = excluded.pending_source_kind,
      pending_source_label = excluded.pending_source_label,
      pending_source_url = excluded.pending_source_url,
      pending_evidence = excluded.pending_evidence,
      pending_confidence = excluded.pending_confidence,
      pending_model = excluded.pending_model,
      pending_generated_at = excluded.pending_generated_at,
      pending_generated_by = excluded.pending_generated_by,
      updated_at = now();

    v_staged := array_append(v_staged, v_key);
  end loop;

  insert into public.audit_logs (user_id, action_type, module, request_source, target_table, target_id, details)
  values (
    auth.uid()::text,
    'AI_FIELD_FILL',
    'admin',
    'server',
    'building_field_provenance',
    p_building_id::text,
    jsonb_build_object(
      'operation', 'stage_enrichment_candidates',
      'building_id', p_building_id,
      'fields', to_jsonb(v_staged),
      'count', coalesce(array_length(v_staged, 1), 0)
    )
  );

  return jsonb_build_object(
    'building_id', p_building_id,
    'staged_fields', to_jsonb(v_staged),
    'count', coalesce(array_length(v_staged, 1), 0)
  );
end $$;

-- Review staged AI candidates, mark N/A, or confirm historical AI annotations.
create or replace function public.admin_building_enrichment_review_v1(
  p_building_id uuid,
  p_action text,
  p_fields text[],
  p_overrides jsonb default '{}'::jsonb,
  p_note text default null
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_key text;
  v_row public.building_field_provenance;
  v_final_value text;
  v_next_source text;
  v_processed text[] := array[]::text[];
  v_clean_note text := left(nullif(btrim(coalesce(p_note, '')), ''), 300);
begin
  perform private.require_assignment_admin_v1();
  if p_action not in ('accept','reject','mark_na','confirm_legacy') then
    raise exception 'INVALID_REVIEW_ACTION';
  end if;
  if p_fields is null or array_length(p_fields, 1) is null then
    raise exception 'INVALID_REVIEW_FIELDS';
  end if;

  perform 1 from public.buildings
  where id = p_building_id and merged_into_id is null and is_active and tracking_scope = 'tracked'
  for update;
  if not found then
    raise exception 'INVALID_BUILDING';
  end if;

  foreach v_key in array p_fields loop
    if v_key not in (
      'address','completion_year','developer','owner','property_management',
      'leasable_area','gfa_total','building_height','building_floors',
      'standard_floor_area','clear_height','elevator_passenger','parking_total',
      'hvac_system','metro_access','leed_certification','delivery_standard'
    ) then
      raise exception 'INVALID_REVIEW_FIELDS';
    end if;

    if p_action = 'accept' then
      select * into v_row
      from public.building_field_provenance
      where building_id = p_building_id and field_key = v_key
      for update;

      v_final_value := nullif(btrim(coalesce(p_overrides->>v_key, v_row.pending_value, '')), '');
      if v_final_value is null then
        continue;
      end if;

      perform private.apply_building_enrichment_value_v1(p_building_id, v_key, v_final_value);

      v_next_source := case
        when v_row.pending_source_kind = 'brochure_extract' then 'brochure_extract'
        when v_row.pending_source_kind = 'ai_public' then 'ai_verified'
        else 'manual'
      end;

      insert into public.building_field_provenance (
        building_id, field_key, source_kind, source_note, source_url,
        verified_by, verified_at, updated_at
      )
      values (
        p_building_id, v_key, v_next_source,
        coalesce(v_clean_note, v_row.pending_source_label, v_row.source_note),
        coalesce(v_row.pending_source_url, v_row.source_url),
        auth.uid(), now(), now()
      )
      on conflict (building_id, field_key) do update set
        source_kind = excluded.source_kind,
        source_note = excluded.source_note,
        source_url = excluded.source_url,
        verified_by = auth.uid(),
        verified_at = now(),
        pending_value = null,
        pending_source_kind = null,
        pending_source_label = null,
        pending_source_url = null,
        pending_evidence = null,
        pending_confidence = null,
        pending_model = null,
        pending_generated_at = null,
        pending_generated_by = null,
        updated_at = now();

      v_processed := array_append(v_processed, v_key);

    elsif p_action = 'reject' then
      update public.building_field_provenance
      set pending_value = null,
          pending_source_kind = null,
          pending_source_label = null,
          pending_source_url = null,
          pending_evidence = null,
          pending_confidence = null,
          pending_model = null,
          pending_generated_at = null,
          pending_generated_by = null,
          updated_at = now()
      where building_id = p_building_id and field_key = v_key and pending_value is not null;
      if found then
        v_processed := array_append(v_processed, v_key);
      end if;

    elsif p_action = 'mark_na' then
      insert into public.building_field_provenance (
        building_id, field_key, source_kind, source_note,
        verified_by, verified_at, updated_at
      )
      values (
        p_building_id, v_key, 'not_applicable',
        coalesce(v_clean_note, '管理员已确认无此项'),
        auth.uid(), now(), now()
      )
      on conflict (building_id, field_key) do update set
        source_kind = 'not_applicable',
        source_note = coalesce(v_clean_note, '管理员已确认无此项'),
        verified_by = auth.uid(),
        verified_at = now(),
        pending_value = null,
        pending_source_kind = null,
        pending_source_label = null,
        pending_source_url = null,
        pending_evidence = null,
        pending_confidence = null,
        pending_model = null,
        pending_generated_at = null,
        pending_generated_by = null,
        updated_at = now();

      v_processed := array_append(v_processed, v_key);

    elsif p_action = 'confirm_legacy' then
      update public.building_field_provenance
      set source_kind = 'ai_verified',
          source_note = coalesce(v_clean_note, source_note, '历史 AI 补齐已人工复核'),
          verified_by = auth.uid(),
          verified_at = now(),
          updated_at = now()
      where building_id = p_building_id and field_key = v_key and source_kind = 'ai_legacy';
      if found then
        v_processed := array_append(v_processed, v_key);
      end if;
    end if;
  end loop;

  insert into public.audit_logs (user_id, action_type, module, request_source, target_table, target_id, details)
  values (
    auth.uid()::text,
    'AI_FIELD_FILL',
    'admin',
    'server',
    'building_field_provenance',
    p_building_id::text,
    jsonb_build_object(
      'operation', 'review_enrichment_' || p_action,
      'building_id', p_building_id,
      'fields', to_jsonb(v_processed),
      'count', coalesce(array_length(v_processed, 1), 0),
      'note', v_clean_note
    )
  );

  return jsonb_build_object(
    'building_id', p_building_id,
    'action', p_action,
    'fields', to_jsonb(v_processed),
    'count', coalesce(array_length(v_processed, 1), 0)
  );
end $$;

revoke all on function
  public.admin_buildings_read_v1(boolean, uuid),
  public.admin_save_building_v1(text, jsonb),
  public.admin_building_enrichment_stage_v1(uuid, jsonb),
  public.admin_building_enrichment_review_v1(uuid, text, text[], jsonb, text)
from public, anon, authenticated;

grant execute on function
  public.admin_buildings_read_v1(boolean, uuid),
  public.admin_save_building_v1(text, jsonb),
  public.admin_building_enrichment_stage_v1(uuid, jsonb),
  public.admin_building_enrichment_review_v1(uuid, text, text[], jsonb, text)
to authenticated;

commit;
