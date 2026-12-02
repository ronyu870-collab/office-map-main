begin;

-- Narrow, opt-in access to dated owner availability for internal proposals.
-- No account receives this grant as a side effect of migration.
create table private.pitch_proposal_inventory_grants (
  user_id uuid primary key references auth.users(id) on delete cascade,
  enabled boolean not null default true,
  valid_until timestamptz not null,
  granted_by uuid not null references auth.users(id),
  max_age_days integer not null check (max_age_days between 0 and 365),
  revision uuid not null default gen_random_uuid()
);
alter table private.pitch_proposal_inventory_grants enable row level security;
revoke all on private.pitch_proposal_inventory_grants from public,anon,authenticated,service_role;

create function private.pitch_inventory_scope_allowed(p_actor uuid,p_session uuid,p_scope jsonb)
returns boolean language sql security definer set search_path='' as $$
  select case when jsonb_typeof(p_scope)='object' then coalesce(
    p_scope-array['organizationId','region','city','businessLine']='{}'::jsonb
    and not exists (
      select 1 from unnest(array['organizationId','region','city','businessLine']) k
      where jsonb_typeof(p_scope->k) is distinct from 'string' or length(btrim(p_scope->>k)) not between 1 and 100
    )
    and private.pitch_access(p_actor,p_session,p_scope->>'organizationId',p_scope->>'region',
      p_scope->>'city',p_scope->>'businessLine','generate'),false) else false end
$$;

create function private.pitch_inventory_authority(p_actor uuid,p_session uuid,p_scope jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  authority jsonb;
  grant_row private.pitch_proposal_inventory_grants;
begin
  if current_setting('transaction_read_only')='on'
    or not private.pitch_inventory_scope_allowed(p_actor,p_session,p_scope)
    or to_regprocedure('private.ai_query_authority(uuid,uuid,uuid)') is null then return null; end if;
  -- Avoid touching the broader authority when the actor has no inventory grant.
  if not exists (select 1 from private.pitch_proposal_inventory_grants
    where user_id=p_actor and enabled and valid_until>clock_timestamp()) then return null; end if;
  authority:=private.ai_query_authority(p_actor,p_actor,p_session);
  if authority->>'allowed' is distinct from 'true'
    or not coalesce(authority->'capabilities' ?& array['query:catalog','export:internal'],false) then return null; end if;
  select * into grant_row from private.pitch_proposal_inventory_grants
    where user_id=p_actor and enabled and valid_until>clock_timestamp() for share;
  if grant_row.user_id is null then return null; end if;
  return authority||jsonb_build_object('inventoryAge',grant_row.max_age_days,'inventoryRevision',
    encode(sha256(convert_to(jsonb_build_array('pitch-inventory/1',p_scope,authority->>'permission_revision',
      grant_row.revision,extract(epoch from grant_row.valid_until),grant_row.max_age_days)::text,'UTF8')),'hex'));
end $$;

-- Accept a dated as-of/confirmation value with its stated basis. Receipt time
-- and import time do not establish the business status of a unit.
create function private.pitch_inventory_evidence_date(p_evidence jsonb)
returns date language sql stable set search_path='' as $$
  select case
    when nullif(btrim(p_evidence->>'evidence'),'') is null then null
    when p_evidence->>'value' ~ '^\d{4}-\d{2}-\d{2}$'
      and pg_input_is_valid(p_evidence->>'value','date') then
        case when (p_evidence->>'value')::date <= (statement_timestamp() at time zone 'Asia/Shanghai')::date
          then (p_evidence->>'value')::date end
    when p_evidence->>'value' ~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?(Z|[+-]\d{2}:\d{2})$'
      and pg_input_is_valid(p_evidence->>'value','timestamptz') then
        case when (p_evidence->>'value')::timestamptz <= statement_timestamp()
          then ((p_evidence->>'value')::timestamptz at time zone 'Asia/Shanghai')::date end
  end
$$;

create function private.pitch_inventory_city(p_city text)
returns text language sql immutable set search_path='' as $$
  select case when lower(btrim(p_city)) in ('北京','北京市','beijing') then '北京' else lower(btrim(p_city)) end
$$;

create function private.pitch_inventory_rows(p_actor uuid,p_authority jsonb,p_scope jsonb,p_building_ids uuid[])
returns setof jsonb language plpgsql security definer set search_path='' as $$
declare
  old_sub text:=current_setting('request.jwt.claim.sub',true);
  old_claims text:=current_setting('request.jwt.claims',true);
  observed_on date:=(statement_timestamp() at time zone 'Asia/Shanghai')::date;
begin
  if p_authority is null then return; end if;
  perform set_config('request.jwt.claim.sub',p_actor::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',p_actor,'role','authenticated')::text,true);
  return query
    with allowed as materialized (
      select b.id from public.buildings b where b.id=any(p_building_ids)
        and b.is_active and b.tracking_scope='tracked' and b.merged_into_id is null
        and b.project_type is distinct from 'future'
        and private.pitch_inventory_city(b.city)=private.pitch_inventory_city(p_scope->>'city')
        and (p_authority->>'all_submarkets'='true' or p_authority->'submarkets' ? b.submarket)
        and (p_authority->>'all_buildings'='true' or p_authority->'building_ids' ? b.id::text)
        and private.map_building_visible(b.id)
      order by b.id for share of b
    ), sources as materialized (
      select m.*,coalesce(timing.as_of,timing.last_row_date,
        case when nullif(btrim(m.extraction->'source_timing'->>'document_date_evidence'),'') is not null
          then m.document_date end) as sheet_date,timing.as_of as sheet_as_of
      from public.building_sales_materials m join allowed on allowed.id=m.building_id
      cross join lateral (
        select private.pitch_inventory_evidence_date(m.extraction->'source_timing'->'as_of') as as_of,
          (select max(greatest(private.pitch_inventory_evidence_date(r->'timing'->'as_of'),
            private.pitch_inventory_evidence_date(r->'timing'->'confirmed')))
            from jsonb_array_elements(m.details) r) as last_row_date
      ) timing
      where m.status in ('ready','archived') and m.published_at is not null
        and m.association_status='confirmed' and m.historical_context is null and 'availability'=any(m.content_types)
      order by m.id for share of m
    ), latest as (
      -- A withdrawn latest publication supersedes earlier rows in its series.
      select distinct on (m.building_id,m.series_key) m.* from sources m
      order by m.building_id,m.series_key,m.sheet_date desc nulls last,m.created_at desc,m.id desc
    ), dated as (
      -- Explicit row timing takes precedence even when both row dates are unknown.
      select m.*,detail.row,detail.ordinality,case when detail.row ? 'timing' then greatest(
        private.pitch_inventory_evidence_date(detail.row->'timing'->'as_of'),
        private.pitch_inventory_evidence_date(detail.row->'timing'->'confirmed')) else m.sheet_as_of end as row_date
      from latest m cross join lateral jsonb_array_elements(m.details) with ordinality detail(row,ordinality)
      where m.status='ready' and m.archived_at is null
        and m.extraction->'schema_version'='2'::jsonb
        and m.extraction->'extraction'->'user_date_confirmed'='true'::jsonb
        and m.extraction->'extraction'->'reviewed'='true'::jsonb
        and m.extraction->'extraction'->'uncertainties'='[]'::jsonb
        and jsonb_typeof(detail.row->'floor_unit')='string' and length(btrim(detail.row->>'floor_unit')) between 1 and 100
        and detail.ordinality between 1 and 200
    )
    select jsonb_build_object(
      'buildingId',d.building_id,'materialId',d.id,'rowIndex',d.ordinality,
      'dataAsOf',d.row_date,'validThrough',d.row_date+(p_authority->>'inventoryAge')::integer,
      'version',encode(sha256(convert_to(jsonb_build_array('pitch-inventory-row/1',d.id,d.building_id,d.series_key,
        d.source_sha256,d.extraction_sha256,d.sheet_date,d.row_date,d.ordinality,d.row)::text,'UTF8')),'hex'),
      'sourceLabel','业主销控','floorUnit',d.row->>'floor_unit',
      'areaSqm',case when jsonb_typeof(d.row->'area_sqm')='number' then
        case when (d.row->'area_sqm')::numeric > 0 and (d.row->'area_sqm')::numeric <= 1000000 then d.row->'area_sqm' end end,
      'areaBasis',left(d.row->>'area_basis',40),
      'askingRent',case when jsonb_typeof(d.row->'asking_rent')='number' then
        case when (d.row->'asking_rent')::numeric between 0 and 1000000 then d.row->'asking_rent' end end,
      'managementFee',case when jsonb_typeof(d.row->'management_fee')='number' then
        case when (d.row->'management_fee')::numeric between 0 and 100000 then d.row->'management_fee' end end,
      'rentBasis',case when d.row->>'rent_basis' in ('day','month','unspecified') then d.row->>'rent_basis' end,
      'rentUnit',case when d.row->>'rent_unit' in ('sqm','workstation','unspecified') then d.row->>'rent_unit' end,
      'availabilityStatus',left(d.row->>'availability_status',60),'priceNote',left(d.row->>'price_note',200)
    ) from dated d where d.row_date <= observed_on and d.row_date+(p_authority->>'inventoryAge')::integer >= observed_on
    order by d.building_id,d.id,d.ordinality;
  perform set_config('request.jwt.claim.sub',coalesce(old_sub,''),true);
  perform set_config('request.jwt.claims',coalesce(old_claims,''),true);
end $$;

create function private.pitch_inventory_read(p_actor uuid,p_session uuid,p_input jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  proposal_scope jsonb:=p_input->'scope';
  project_id uuid:=(p_input->>'projectId')::uuid;
  building_ids uuid[];
  authority jsonb;
  rows jsonb;
  observed_on date:=(statement_timestamp() at time zone 'Asia/Shanghai')::date;
begin
  if not private.pitch_inventory_scope_allowed(p_actor,p_session,proposal_scope) then
    raise exception 'PITCH_DENIED' using errcode='42501';
  end if;
  if project_id is not null and not exists (
    select 1 from public.pitch_projects p where p.id=project_id and p.created_by=p_actor
      and (p.organization_id,p.region,p.city,p.business_line)=(proposal_scope->>'organizationId',
        proposal_scope->>'region',proposal_scope->>'city',proposal_scope->>'businessLine')
      and not exists (select 1 from public.pitch_workspace_states w where w.project_id=p.id and w.deleted_at is not null)
      and private.pitch_project_visible(p_actor,p_session,p.id,'generate')
  ) then raise exception 'PITCH_DENIED' using errcode='42501'; end if;
  if jsonb_typeof(p_input->'buildingIds') is distinct from 'array'
    or jsonb_array_length(p_input->'buildingIds') not between 1 and 500 then
    raise exception 'PITCH_INVALID' using errcode='22023';
  end if;
  select array_agg(value::uuid order by value) into building_ids from jsonb_array_elements_text(p_input->'buildingIds');
  if array_position(building_ids,null) is not null or cardinality(building_ids) is distinct from
    (select count(distinct id)::integer from unnest(building_ids) id) then
    raise exception 'PITCH_INVALID' using errcode='22023';
  end if;
  authority:=private.pitch_inventory_authority(p_actor,p_session,proposal_scope);
  select coalesce(jsonb_agg(row order by row->>'buildingId',row->>'materialId',(row->>'rowIndex')::integer),'[]'::jsonb) into rows
    from private.pitch_inventory_rows(p_actor,authority,proposal_scope,building_ids) row;
  return jsonb_build_object('permissionRevision',authority->>'inventoryRevision','observedOn',observed_on,'rows',rows);
end $$;

create function private.pitch_inventory_refs(p_sources jsonb)
returns setof jsonb language sql immutable set search_path='' as $$
  select value from jsonb_array_elements(p_sources)
    where starts_with(value->>'locator','building_sales_materials/')
$$;

create function private.pitch_inventory_ref_bound(p_ref jsonb,p_snapshots jsonb)
returns boolean language sql set search_path='' as $$
  select coalesce(p_ref->>'kind'='record' and not (p_ref ?| array['visual','documentId','pageId'])
    and (not p_ref?'sha256' or p_ref->>'sha256'=p_ref->>'version')
    and exists(select 1 from jsonb_array_elements(p_snapshots) s
      where s->'binding'->>'policyVersion'='pitch-inventory/1'
        and p_ref->>'recordId'=s->'inventory'->>'materialId'
        and p_ref->>'locator'='building_sales_materials/'||(s->'inventory'->>'materialId')||'/'||(s->'inventory'->>'rowIndex')
        and p_ref->>'version'=s->'inventory'->>'version'
        and p_ref->>'dataAsOf'=s->'inventory'->>'dataAsOf'),false)
$$;

create function private.pitch_inventory_pins_valid(p_actor uuid,p_session uuid,p_pins jsonb)
returns boolean language plpgsql security definer set search_path='' as $$
declare
  proposal_scope jsonb;
  authority jsonb;
  building_ids uuid[];
begin
  if p_pins='[]'::jsonb then return true; end if;
  if jsonb_typeof(p_pins) is distinct from 'array' or jsonb_array_length(p_pins)>100 then return false; end if;
  proposal_scope:=p_pins->0->'inventory'->'scope';
  authority:=private.pitch_inventory_authority(p_actor,p_session,proposal_scope);
  if authority is null then return false; end if;
  if exists(select 1 from jsonb_array_elements(p_pins) s
    where s->>'id' is distinct from 'proposal-inventory'
      or not coalesce(pg_input_is_valid(s->>'entityId','uuid'),false)
      or s->'inventory'->'scope' is distinct from proposal_scope
      or s->'binding'->>'domain' is distinct from 'business'
      or s->'binding'->>'disclosure' is distinct from 'internal'
      or s->'binding'->>'permissionRevision' is distinct from authority->>'inventoryRevision'
      or s->'binding'->'dataVersion' is distinct from s->'inventory'->'version'
      or s->'binding'->'dataAsOf' is distinct from s->'inventory'->'dataAsOf'
      or s->'results' is distinct from '[]'::jsonb) then return false; end if;
  select array_agg(distinct (s->>'entityId')::uuid) into building_ids from jsonb_array_elements(p_pins) s;
  return not exists(
    with current_rows as materialized (
      select row from private.pitch_inventory_rows(p_actor,authority,proposal_scope,building_ids) row
    )
    select 1 from jsonb_array_elements(p_pins) s where not exists(select 1 from current_rows r
      where r.row->>'buildingId'=s->>'entityId'
        and r.row->'materialId'=s->'inventory'->'materialId' and r.row->'rowIndex'=s->'inventory'->'rowIndex'
        and r.row->'dataAsOf'=s->'inventory'->'dataAsOf' and r.row->'validThrough'=s->'inventory'->'validThrough'
        and r.row->'version'=s->'inventory'->'version'));
end $$;

alter function private.pitch_business_data_allowed(uuid,uuid,jsonb) rename to pitch_data_allowed_before_inventory;
create function private.pitch_business_data_allowed(p_actor uuid,p_session uuid,p_snapshots jsonb)
returns boolean language plpgsql security definer set search_path='' as $$
declare existing_pins jsonb; inventory_pins jsonb;
begin
  if jsonb_typeof(p_snapshots) is distinct from 'array' then return false; end if;
  select coalesce(jsonb_agg(s) filter (where s->'binding'->>'policyVersion' is distinct from 'pitch-inventory/1'),'[]'),
    coalesce(jsonb_agg(s) filter (where s->'binding'->>'policyVersion'='pitch-inventory/1'),'[]')
    into existing_pins,inventory_pins from jsonb_array_elements(p_snapshots) s;
  return private.pitch_data_allowed_before_inventory(p_actor,p_session,existing_pins)
    and private.pitch_inventory_pins_valid(p_actor,p_session,inventory_pins);
end $$;

-- Source rows may appear only on internal generated pages with live pins. This
-- keeps library reuse and older preview/export entry points on the same boundary.
do $$begin
  execute replace(pg_get_functiondef('private.pitch_version_visible(uuid,uuid,uuid,integer,text)'::regprocedure),
    'FUNCTION private.pitch_version_visible(', 'FUNCTION private.pitch_version_visible_before_inventory(');
end$$;
create or replace function private.pitch_version_visible(p_user uuid,p_session uuid,p_id uuid,p_version integer,p_cap text default 'read')
returns boolean language sql security definer set search_path='' as $$
  select private.pitch_version_visible_before_inventory(p_user,p_session,p_id,p_version,p_cap)
    and not exists (
      select 1 from public.pitch_asset_versions v
      join public.pitch_content_assets a on a.id=v.asset_id
      left join public.pitch_business_generations g on g.project_id=a.generated_project_id
      cross join lateral private.pitch_inventory_refs(v.content->'sources') ref
      where v.asset_id=p_id and v.version=p_version
        and (p_cap in ('client','ai') or v.content->>'disclosure' is distinct from 'internal'
          or not private.pitch_inventory_ref_bound(ref,g.snapshots))
    )
$$;

alter function private.pitch_recovery_page_visible(uuid,uuid,public.pitch_project_slides) rename to pitch_recovery_page_before_inventory;
create function private.pitch_recovery_page_visible(p_actor uuid,p_session uuid,s public.pitch_project_slides)
returns boolean language sql security definer set search_path='' as $$
  select private.pitch_recovery_page_before_inventory(p_actor,p_session,s)
    and not exists (
      select 1 from private.pitch_inventory_refs(s.content->'sources') ref
      where s.content->>'disclosure' is distinct from 'internal' or not exists (
        select 1 from public.pitch_content_assets a join public.pitch_business_generations g on g.project_id=a.generated_project_id
        where a.id=s.asset_id and private.pitch_inventory_ref_bound(ref,g.snapshots)
      )
    )
$$;

alter function private.pitch_delivery_dependencies(public.pitch_project_slides,boolean) rename to pitch_delivery_dependencies_before_inventory;
create function private.pitch_delivery_dependencies(s public.pitch_project_slides,manual boolean)
returns jsonb language sql stable set search_path='' as $$
  select private.pitch_delivery_dependencies_before_inventory(s,manual)||coalesce((
    select jsonb_build_object('inventoryRefs',jsonb_agg(ref))
    from private.pitch_inventory_refs(s.content->'sources') ref having count(*)>0
  ),'{}'::jsonb)
$$;

alter function private.pitch_delivery_blockers(uuid,uuid,text,jsonb) rename to pitch_delivery_blockers_before_inventory;
create function private.pitch_delivery_blockers(p_actor uuid,p_session uuid,audience text,dependencies jsonb)
returns text[] language plpgsql security definer set search_path='' as $$
declare reasons text[]:=private.pitch_delivery_blockers_before_inventory(p_actor,p_session,audience,dependencies);
begin
  if not ('source_permission'=any(reasons)) and exists(
    select 1 from jsonb_array_elements(dependencies->'inventoryRefs') ref
    where audience is distinct from 'internal' or dependencies->>'disclosure' is distinct from 'internal' or not exists (
      select 1 from public.pitch_content_assets a join public.pitch_business_generations g on g.project_id=a.generated_project_id
      where a.id=(dependencies->>'assetId')::uuid
        and private.pitch_inventory_ref_bound(ref,g.snapshots)
        and private.pitch_business_data_allowed(p_actor,p_session,g.snapshots)
    )
  ) then reasons:=array_append(reasons,'source_permission'); end if;
  return reasons;
end $$;

alter function private.pitch_share_page_allowed(uuid,uuid,uuid,public.pitch_project_slides,boolean) rename to pitch_share_page_before_inventory;
create function private.pitch_share_page_allowed(p_actor uuid,p_session uuid,p_owner uuid,s public.pitch_project_slides,quarter_allowed boolean)
returns boolean language sql security definer set search_path='' as $$
  select not exists(select 1 from private.pitch_inventory_refs(s.content->'sources'))
    and private.pitch_share_page_before_inventory(p_actor,p_session,p_owner,s,quarter_allowed)
$$;

alter function private.pitch_studio_access(uuid,uuid,jsonb) rename to pitch_studio_access_before_inventory;
create function private.pitch_studio_access(p_actor uuid,p_session uuid,p_input jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  op text:=p_input->>'action';
begin
  if op='proposal_inventory_read' then return private.pitch_inventory_read(p_actor,p_session,p_input); end if;
  if op='business_generate_commit' then
    if exists(select 1 from jsonb_array_elements(p_input->'snapshots') s
      where s->'binding'->>'policyVersion'='pitch-inventory/1'
        and s->'inventory'->'scope' is distinct from p_input->'scope') or exists(
      with pages as (
        select value from jsonb_array_elements(p_input->'generated')
        union all select value from jsonb_array_elements(p_input->'slides')
      )
      select 1 from pages cross join lateral private.pitch_inventory_refs(value->'content'->'sources') ref
      where value->'content'->>'disclosure' is distinct from 'internal'
        or not private.pitch_inventory_ref_bound(ref,p_input->'snapshots')
    ) then raise exception 'PITCH_DENIED' using errcode='42501'; end if;
  end if;
  return private.pitch_studio_access_before_inventory(p_actor,p_session,p_input);
end $$;

revoke all on function private.pitch_inventory_scope_allowed(uuid,uuid,jsonb),
  private.pitch_inventory_authority(uuid,uuid,jsonb),private.pitch_inventory_evidence_date(jsonb),
  private.pitch_inventory_city(text),private.pitch_inventory_rows(uuid,jsonb,jsonb,uuid[]),
  private.pitch_inventory_read(uuid,uuid,jsonb),private.pitch_inventory_refs(jsonb),
  private.pitch_inventory_ref_bound(jsonb,jsonb),private.pitch_inventory_pins_valid(uuid,uuid,jsonb),
  private.pitch_data_allowed_before_inventory(uuid,uuid,jsonb),private.pitch_business_data_allowed(uuid,uuid,jsonb),
  private.pitch_version_visible_before_inventory(uuid,uuid,uuid,integer,text),
  private.pitch_version_visible(uuid,uuid,uuid,integer,text),
  private.pitch_recovery_page_before_inventory(uuid,uuid,public.pitch_project_slides),
  private.pitch_recovery_page_visible(uuid,uuid,public.pitch_project_slides),
  private.pitch_delivery_dependencies_before_inventory(public.pitch_project_slides,boolean),
  private.pitch_delivery_dependencies(public.pitch_project_slides,boolean),
  private.pitch_delivery_blockers_before_inventory(uuid,uuid,text,jsonb),
  private.pitch_delivery_blockers(uuid,uuid,text,jsonb),
  private.pitch_share_page_before_inventory(uuid,uuid,uuid,public.pitch_project_slides,boolean),
  private.pitch_share_page_allowed(uuid,uuid,uuid,public.pitch_project_slides,boolean),
  private.pitch_studio_access_before_inventory(uuid,uuid,jsonb),private.pitch_studio_access(uuid,uuid,jsonb)
  from public,anon,authenticated,service_role;
grant execute on function private.pitch_version_visible(uuid,uuid,uuid,integer,text) to authenticated;

create or replace function public.pitch_studio_access(p_actor uuid,p_session uuid,p_input jsonb) returns jsonb
language sql security invoker set search_path='' as $$select private.pitch_studio_access(p_actor,p_session,p_input)$$;
revoke all on function public.pitch_studio_access(uuid,uuid,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.pitch_studio_access(uuid,uuid,jsonb),private.pitch_studio_access(uuid,uuid,jsonb) to service_role;

commit;
