begin;

-- Pitch-only default. Explicit AI grants always use the unchanged AI evaluator.
create function private.pitch_query_authority(p_actor uuid,p_effective uuid,p_session uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare control_revision uuid; control_version text; pitch_enabled boolean; pitch_revision uuid; pitch_grants jsonb;
begin
  if p_actor is null or p_actor is distinct from p_effective then
    return jsonb_build_object('allowed',false);
  end if;
  select c.enabled,c.revision into pitch_enabled,pitch_revision from private.pitch_control c where c.singleton for share;
  select c.revision,c.policy_version into control_revision,control_version
    from private.ai_query_control c where c.singleton and c.enabled for share;
  if not found then return jsonb_build_object('allowed',false); end if;
  perform 1 from auth.users u join public.user_roles r on r.user_id=u.id
    where u.id=p_actor and u.deleted_at is null
      and (u.banned_until is null or u.banned_until<=clock_timestamp()) and r.role='admin' for share of u,r;
  if not found then return jsonb_build_object('allowed',false); end if;
  perform 1 from auth.sessions s where s.id=p_session and s.user_id=p_actor
    and (s.not_after is null or s.not_after>clock_timestamp()) for share;
  if not found then return jsonb_build_object('allowed',false,'reason','session'); end if;
  perform 1 from private.pitch_grants g where g.user_id=p_actor order by g.id for share;
  if pitch_enabled is distinct from true
    or not private.pitch_access(p_actor,p_session,null,null,null,null,'generate') then
    return jsonb_build_object('allowed',false);
  end if;
  perform 1 from private.ai_query_grants g where g.user_id=p_actor for share;
  if found then return private.ai_query_authority(p_actor,p_effective,p_session); end if;
  if not private.pitch_access(p_actor,p_session,null,null,'北京',null,'generate') then
    return jsonb_build_object('allowed',false);
  end if;
  select jsonb_agg(jsonb_build_array(to_jsonb(g),g.valid_until>clock_timestamp()) order by g.id)
    into pitch_grants from private.pitch_effective_grants(p_actor) g;
  return jsonb_build_object('allowed',true,'access_policy','pitch-admin-default/1',
    'actor_id',p_actor,'effective_user_id',p_effective,'session_id',p_session,
    'policy_version','pitch-admin-default/1',
    'permission_revision',encode(sha256(convert_to(jsonb_build_array(
      'pitch-admin-default/1',control_revision,control_version,p_actor,pitch_enabled,pitch_revision,pitch_grants)::text,'UTF8')),'hex'),
    'capabilities',array['query:catalog','query:quarter','export:internal'],
    'fields',array['totalArea','vacantArea','netEffectiveRent'],
    'all_submarkets',true,'submarkets','[]'::jsonb,'all_buildings',true,'building_ids','[]'::jsonb);
end $$;

create function public.pitch_query_authority(p_actor uuid,p_effective uuid,p_session uuid)
returns jsonb language sql security definer set search_path='' as $$
  select private.pitch_query_authority(p_actor,p_effective,p_session)
$$;

-- The two public paths share the same validated formal-source implementation.
-- Only the server-owned wrapper selects which authority the reader enforces.


create function private.studio_snapshot_read(
  p_actor uuid,p_effective uuid,p_session uuid,p_permission_revision text,
  p_fields text[],p_periods jsonb,p_inventory text,p_submarkets text[],p_building_ids uuid[],p_pitch boolean
) returns jsonb language plpgsql security definer set search_path='' set statement_timeout='20s' as $$
declare a jsonb; result jsonb; old_sub text; old_claims text;
begin
  a:=case when p_pitch then private.pitch_query_authority(p_actor,p_effective,p_session)
    else private.ai_query_authority(p_actor,p_effective,p_session) end;
  if a->>'reason'='session' then raise exception using errcode='PT401',message='QUERY_UNAUTHENTICATED'; end if;
  if a->>'allowed' is distinct from 'true' or a->>'permission_revision' is distinct from p_permission_revision
    then raise exception using errcode='42501',message='QUERY_DENIED'; end if;
  if p_fields is null or cardinality(p_fields)>6 or array_position(p_fields,null) is not null
    or not (p_fields <@ array['height','floors','parking','totalArea','vacantArea','netEffectiveRent'])
    or p_inventory is null or p_inventory not in ('tracked','all_authorized')
    or coalesce(cardinality(p_submarkets),0)>30 or coalesce(cardinality(p_building_ids),0)>500
    or array_position(p_submarkets,null) is not null or array_position(p_building_ids,null) is not null
    or jsonb_typeof(p_periods) is distinct from 'array' or jsonb_array_length(p_periods)>40
    then raise exception using errcode='22023',message='INVALID_QUERY_SCOPE'; end if;
  if not (to_jsonb(p_fields) <@ (a->'fields'))
    or (p_fields && array['height','floors','parking'] and not (a->'capabilities' ? 'query:brochure'))
    or (p_fields && array['totalArea','vacantArea','netEffectiveRent'] and not (a->'capabilities' ? 'query:quarter'))
    or (p_submarkets is not null and not (a->>'all_submarkets')::boolean and not (to_jsonb(p_submarkets)<@(a->'submarkets')))
    or (p_building_ids is not null and not (a->>'all_buildings')::boolean and not (to_jsonb(p_building_ids)<@(a->'building_ids')))
    then raise exception using errcode='42501',message='QUERY_DENIED'; end if;
  if exists(select 1 from jsonb_array_elements(p_periods) x where jsonb_typeof(x)<>'object' or x-array['year','quarter']<>'{}'::jsonb)
    or exists(select 1 from jsonb_to_recordset(p_periods) as p(year integer,quarter integer) where year is null or year not between 1900 and 2200 or quarter is null or quarter not between 1 and 4)
    or (select count(*)<>count(distinct (year,quarter)) from jsonb_to_recordset(p_periods) as p(year integer,quarter integer))
    or (p_fields && array['totalArea','vacantArea','netEffectiveRent'] and jsonb_array_length(p_periods)=0)
    then raise exception using errcode='22023',message='INVALID_QUERY_PERIOD'; end if;
  -- Invoke the same protected row predicate used by map RLS under the verified
  -- effective identity. Restore claims before returning; callers are service-only.
  old_sub:=current_setting('request.jwt.claim.sub',true);old_claims:=current_setting('request.jwt.claims',true);
  perform set_config('request.jwt.claim.sub',p_effective::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',p_effective,'role','authenticated')::text,true);
  with inventory as materialized (
    select b.id,b.name,b.submarket,b.grade,b.is_active,b.tracking_scope
    from public.buildings b
    where b.merged_into_id is null and private.map_building_visible(b.id)
      and (a->>'access_policy' is distinct from 'pitch-admin-default/1' or b.city in ('北京','北京市','Beijing','BEIJING','beijing'))
      and (p_inventory='all_authorized' or (b.is_active and b.tracking_scope='tracked'))
      and ((a->>'all_submarkets')::boolean or a->'submarkets' ? b.submarket)
      and ((a->>'all_buildings')::boolean or a->'building_ids' ? b.id::text)
      and (p_submarkets is null or b.submarket=any(p_submarkets))
      and (p_building_ids is null or b.id=any(p_building_ids))
  ), total as (select count(*) n from inventory), records as (
    select jsonb_build_object('id',b.id,'name',b.name,'submarket',b.submarket,'grade',b.grade,'is_active',b.is_active,'tracking_scope',b.tracking_scope,
      'version',encode(sha256(convert_to(to_jsonb(b)::text,'UTF8')),'hex'),
      'metrics',coalesce((
        select jsonb_agg(jsonb_build_object('id',m.id::text,'year',m.record_year,'quarter',m.record_quarter,'recorded_at',m.updated_at,
          'version',encode(sha256(convert_to(jsonb_build_array(m.id,m.record_year,m.record_quarter,m.updated_at,
            (select jsonb_object_agg(f,case f when 'totalArea' then m.total_area::text when 'vacantArea' then m.vacant_area::text when 'netEffectiveRent' then m.net_effective_rent::text end) from unnest(p_fields) f where f in ('totalArea','vacantArea','netEffectiveRent')))::text,'UTF8')),'hex'),
          'values',(select jsonb_object_agg(f,case f when 'totalArea' then m.total_area::text when 'vacantArea' then m.vacant_area::text when 'netEffectiveRent' then m.net_effective_rent::text end)
            from unnest(p_fields) f where f in ('totalArea','vacantArea','netEffectiveRent'))) order by m.record_year,m.record_quarter,m.id)
        from public.building_metrics m where m.building_id=b.id and m.is_draft is not true and m.is_locked is true
          and p_fields && array['totalArea','vacantArea','netEffectiveRent']
          and exists(select 1 from jsonb_to_recordset(p_periods) as p(year integer,quarter integer) where p.year=m.record_year and p.quarter=m.record_quarter)
      ),'[]'::jsonb),
      'brochures',coalesce((
        select jsonb_agg(jsonb_build_object('id',d.id::text,'recorded_at',d.updated_at,
          'version',encode(sha256(convert_to(jsonb_build_array(d.id,d.updated_at,
            (select jsonb_object_agg(f,case f when 'height' then d.building_height::text when 'floors' then d.building_floors::text when 'parking' then d.parking_total::text end) from unnest(p_fields) f where f in ('height','floors','parking')))::text,'UTF8')),'hex'),
          'values',(select jsonb_object_agg(f,case f when 'height' then d.building_height::text when 'floors' then d.building_floors::text when 'parking' then d.parking_total::text end)
            from unnest(p_fields) f where f in ('height','floors','parking'))) order by d.id)
        from public.building_brochure_data d where d.building_id=b.id and p_fields && array['height','floors','parking']
      ),'[]'::jsonb)) body
    from inventory b cross join total where total.n<=20000
  ) select jsonb_build_object('snapshot_id',gen_random_uuid(),'database_snapshot',pg_current_snapshot()::text,'read_at',clock_timestamp(),
    'expected_count',total.n,'complete',total.n<=20000,'periods',p_periods,'fields',p_fields,
    'inventory_time','current_catalog','brochure_selection','all_unresolved_record_candidates',
    'rows',coalesce((select jsonb_agg(body order by body->>'id') from records),'[]'::jsonb)) into result from total;
  perform set_config('request.jwt.claim.sub',coalesce(old_sub,''),true);
  perform set_config('request.jwt.claims',coalesce(old_claims,''),true);
  if (result->>'complete')::boolean is not true then raise exception using errcode='54000',message='QUERY_SCOPE_REQUIRES_BACKGROUND_JOB'; end if;
  return result;
end $$;

create or replace function private.ai_query_snapshot_read(p_actor uuid,p_effective uuid,p_session uuid,p_permission_revision text,p_fields text[],p_periods jsonb,p_inventory text,p_submarkets text[],p_building_ids uuid[])
returns jsonb language sql security definer set search_path='' as $$
  select private.studio_snapshot_read(p_actor,p_effective,p_session,p_permission_revision,p_fields,p_periods,p_inventory,p_submarkets,p_building_ids,false)
$$;

create function public.pitch_query_snapshot_read(p_actor uuid,p_effective uuid,p_session uuid,p_permission_revision text,p_fields text[],p_periods jsonb,p_inventory text,p_submarkets text[],p_building_ids uuid[])
returns jsonb language sql security definer set search_path='' as $$
  select private.studio_snapshot_read(p_actor,p_effective,p_session,p_permission_revision,p_fields,p_periods,p_inventory,p_submarkets,p_building_ids,true)
$$;

create function private.studio_available_periods(
  p_actor uuid,p_effective uuid,p_session uuid,p_permission_revision text,
  p_fields text[],p_inventory text,p_submarkets text[],p_building_ids uuid[],p_pitch boolean
) returns jsonb language plpgsql security definer set search_path='' set statement_timeout='10s' as $$
declare a jsonb; result jsonb; old_sub text; old_claims text;
begin
  a:=case when p_pitch then private.pitch_query_authority(p_actor,p_effective,p_session)
    else private.ai_query_authority(p_actor,p_effective,p_session) end;
  if a->>'reason'='session' then raise exception using errcode='PT401',message='QUERY_UNAUTHENTICATED'; end if;
  if a->>'allowed' is distinct from 'true' or a->>'permission_revision' is distinct from p_permission_revision
    or not (a->'capabilities' ? 'query:quarter') then
    raise exception using errcode='42501',message='QUERY_DENIED';
  end if;
  if p_fields is null or cardinality(p_fields) not between 1 and 3 or array_position(p_fields,null) is not null
    or not (p_fields <@ array['totalArea','vacantArea','netEffectiveRent'])
    or p_inventory is null or p_inventory not in ('tracked','all_authorized')
    or coalesce(cardinality(p_submarkets),0)>30 or coalesce(cardinality(p_building_ids),0)>500
    or array_position(p_submarkets,null) is not null or array_position(p_building_ids,null) is not null then
    raise exception using errcode='22023',message='INVALID_QUERY_SCOPE';
  end if;
  if not (to_jsonb(p_fields)<@(a->'fields'))
    or (p_submarkets is not null and not (a->>'all_submarkets')::boolean and not (to_jsonb(p_submarkets)<@(a->'submarkets')))
    or (p_building_ids is not null and not (a->>'all_buildings')::boolean and not (to_jsonb(p_building_ids)<@(a->'building_ids'))) then
    raise exception using errcode='42501',message='QUERY_DENIED';
  end if;
  old_sub:=current_setting('request.jwt.claim.sub',true);old_claims:=current_setting('request.jwt.claims',true);
  perform set_config('request.jwt.claim.sub',p_effective::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',p_effective,'role','authenticated')::text,true);
  with periods as materialized (
    select distinct m.record_year as year,m.record_quarter as quarter
    from public.buildings b join public.building_metrics m on m.building_id=b.id
    where b.merged_into_id is null and private.map_building_visible(b.id)
      and (a->>'access_policy' is distinct from 'pitch-admin-default/1' or b.city in ('北京','北京市','Beijing','BEIJING','beijing'))
      and (p_inventory='all_authorized' or (b.is_active and b.tracking_scope='tracked'))
      and ((a->>'all_submarkets')::boolean or a->'submarkets' ? b.submarket)
      and ((a->>'all_buildings')::boolean or a->'building_ids' ? b.id::text)
      and (p_submarkets is null or b.submarket=any(p_submarkets))
      and (p_building_ids is null or b.id=any(p_building_ids))
      and m.is_draft is not true and m.is_locked is true and m.record_year between 1900 and 2200 and m.record_quarter between 1 and 4
      and (not ('totalArea'=any(p_fields)) or (m.total_area>0 and m.total_area<'Infinity'::float8))
      and (not ('netEffectiveRent'=any(p_fields)) or (m.net_effective_rent>0 and m.net_effective_rent<'Infinity'::float8))
      and (not ('vacantArea'=any(p_fields)) or (m.vacant_area>=0 and m.vacant_area<'Infinity'::float8
        and (not ('totalArea'=any(p_fields)) or m.vacant_area<=m.total_area)))
  ), bounded as (select * from periods order by year desc,quarter desc limit 40)
  select jsonb_build_object('version','authorized-periods/1','permission_revision',p_permission_revision,
    'read_at',clock_timestamp(),'inventory_time','current_catalog','fields',p_fields,
    'truncated',(select count(*)>40 from periods),
    'periods',coalesce((select jsonb_agg(jsonb_build_object('year',year,'quarter',quarter) order by year,quarter) from bounded),'[]'::jsonb)) into result;
  perform set_config('request.jwt.claim.sub',coalesce(old_sub,''),true);
  perform set_config('request.jwt.claims',coalesce(old_claims,''),true);
  return result;
end $$;

create or replace function private.ai_query_available_periods(p_actor uuid,p_effective uuid,p_session uuid,p_permission_revision text,p_fields text[],p_inventory text,p_submarkets text[],p_building_ids uuid[])
returns jsonb language sql security definer set search_path='' as $$
  select private.studio_available_periods(p_actor,p_effective,p_session,p_permission_revision,p_fields,p_inventory,p_submarkets,p_building_ids,false)
$$;

create function public.pitch_query_available_periods(p_actor uuid,p_effective uuid,p_session uuid,p_permission_revision text,p_fields text[],p_inventory text,p_submarkets text[],p_building_ids uuid[])
returns jsonb language sql security definer set search_path='' as $$
  select private.studio_available_periods(p_actor,p_effective,p_session,p_permission_revision,p_fields,p_inventory,p_submarkets,p_building_ids,true)
$$;

-- Only formal-quarter receipts use Pitch authority. Lease sources keep their original gate.
create or replace function private.pitch_data_allowed_before_reviewed_proposal(p_user uuid,p_session uuid,p_snapshots jsonb) returns boolean
language plpgsql security definer set search_path='' as $$
declare s jsonb;a jsonb;g jsonb;rev text;
begin
 -- PostgREST table GET uses a read-only transaction. Canonical data authority
 -- deliberately locks grants; never weaken it for a raw table read. Dynamic
 -- snapshots are accessible only through the server's authenticated POST RPC,
 -- which reuses that exact authority and its revocation serialization.
 if jsonb_array_length(p_snapshots)>0 and current_setting('transaction_read_only')='on' then return false;end if;
 for s in select value from jsonb_array_elements(p_snapshots) loop
  if s->'binding'->>'domain'='quarter' then
   a:=private.pitch_query_authority(p_user,p_user,p_session);
   if a->>'allowed' is distinct from 'true' then return false;end if;
   if not(a->'capabilities' ? 'export:internal') or a->>'permission_revision' is distinct from s->'binding'->>'permissionRevision' or a->>'policy_version' is distinct from s->'binding'->>'policyVersion' then return false;end if;
  elsif s->'binding'->>'domain'='lease' then
   a:=private.ai_query_authority(p_user,p_user,p_session);
   if a->>'allowed' is distinct from 'true' then return false;end if;
   if to_regclass('private.ai_lease_research_grants') is null then return false;end if;
   execute 'select to_jsonb(g) from private.ai_lease_research_grants g where user_id=$1 and enabled and valid_until>clock_timestamp() and allow_export for share' into g using p_user;
   if g is null then return false;end if;
   rev:=encode(sha256(convert_to(jsonb_build_array(a->>'permission_revision',g)::text,'UTF8')),'hex');
   if rev is distinct from s->'binding'->>'permissionRevision' then return false;end if;
  else return false;end if;
 end loop;return true;
end $$;

revoke all on function
  private.pitch_data_allowed_before_reviewed_proposal(uuid,uuid,jsonb),
  private.pitch_query_authority(uuid,uuid,uuid),
  public.pitch_query_authority(uuid,uuid,uuid),
  private.studio_snapshot_read(uuid,uuid,uuid,text,text[],jsonb,text,text[],uuid[],boolean),
  public.pitch_query_snapshot_read(uuid,uuid,uuid,text,text[],jsonb,text,text[],uuid[]),
  private.ai_query_snapshot_read(uuid,uuid,uuid,text,text[],jsonb,text,text[],uuid[]),
  private.studio_available_periods(uuid,uuid,uuid,text,text[],text,text[],uuid[],boolean),
  public.pitch_query_available_periods(uuid,uuid,uuid,text,text[],text,text[],uuid[]),
  private.ai_query_available_periods(uuid,uuid,uuid,text,text[],text,text[],uuid[])
  from public,anon,authenticated,service_role;

grant execute on function
  public.pitch_query_authority(uuid,uuid,uuid),
  public.pitch_query_snapshot_read(uuid,uuid,uuid,text,text[],jsonb,text,text[],uuid[]),
  private.ai_query_snapshot_read(uuid,uuid,uuid,text,text[],jsonb,text,text[],uuid[]),
  public.pitch_query_available_periods(uuid,uuid,uuid,text,text[],text,text[],uuid[]),
  private.ai_query_available_periods(uuid,uuid,uuid,text,text[],text,text[],uuid[])
  to service_role;

commit;
