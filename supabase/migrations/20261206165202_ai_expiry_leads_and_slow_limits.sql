begin;

create or replace function private.ai_control_validate(p_config jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare mode text; policy jsonb; model_key text; model private.ai_model_catalog; ids text[]:='{}'; models jsonb;
begin
  if p_config is null or jsonb_typeof(p_config)<>'object' or octet_length(p_config::text)>32768
    or p_config->>'protocol' is distinct from 'ai-control-config/1'
    or (select count(*) from jsonb_object_keys(p_config))<>5
    or not p_config ?& array['protocol','modes','purposes','budget','disabledTools']
    or jsonb_typeof(p_config->'modes') is distinct from 'object'
    or (select count(*) from jsonb_object_keys(p_config->'modes'))<>3
    or not (p_config->'modes') ?& array['quick','professional','deep']
    or jsonb_typeof(p_config->'purposes') is distinct from 'object'
    or (select count(*) from jsonb_object_keys(p_config->'purposes'))<>2
    or not (p_config->'purposes') ?& array['semantic_intent','synthesis']
    or jsonb_typeof(p_config->'budget') is distinct from 'object'
    or (select count(*) from jsonb_object_keys(p_config->'budget'))<>7
    or not (p_config->'budget') ?& array['kind','dailyUsd','monthlyUsd','testDailyUsd','warningPercent','providerLimits','modelLimits']
    or jsonb_typeof(p_config->'disabledTools') is distinct from 'array'
    or jsonb_array_length(p_config->'disabledTools')>80
    or exists(select 1 from jsonb_array_elements(p_config->'disabledTools') x where jsonb_typeof(x)<>'string' or not (x#>>'{}') ~ '^[a-z_]{1,100}$')
    then raise exception using errcode='22023',message='invalid control config'; end if;
  foreach mode in array array['quick','professional','deep'] loop
    policy:=p_config->'modes'->mode;
    if jsonb_typeof(policy) is distinct from 'object' or (select count(*) from jsonb_object_keys(policy))<>3
      or not policy ?& array['model','fallback','limits'] or jsonb_typeof(policy->'limits') is distinct from 'object'
      or (select count(*) from jsonb_object_keys(policy->'limits'))<>6
      or not (policy->'limits') ?& array['tokens','usd','outputTokens','timeoutMs','attempts','tools']
      or not (policy->'limits'->>'tokens')::numeric between 1000 and 60000
      or not (policy->'limits'->>'usd')::numeric between 0.000001 and 5
      or not (policy->'limits'->>'outputTokens')::numeric between 256 and 8192
      or not (policy->'limits'->>'timeoutMs')::numeric between 1000 and 35000
      or not (policy->'limits'->>'attempts')::numeric between 1 and 10
      or not (policy->'limits'->>'tools')::numeric between 1 and 12
      then raise exception using errcode='22023',message='invalid mode policy'; end if;
    ids:=array_append(ids,policy->>'model');
    if policy->>'fallback' is not null then ids:=array_append(ids,policy->>'fallback');end if;
  end loop;
  for model_key in select value from jsonb_each_text(p_config->'purposes') where value is not null loop ids:=array_append(ids,model_key);end loop;
  if p_config->'budget'->>'kind' not in ('observe','soft','hard')
    or not (p_config->'budget'->>'dailyUsd')::numeric between 0.000001 and 10000
    or not (p_config->'budget'->>'monthlyUsd')::numeric between 0.000001 and 100000
    or not (p_config->'budget'->>'testDailyUsd')::numeric between 0 and 100
    then raise exception using errcode='22023',message='invalid budget'; end if;
  for model_key in select distinct unnest(ids) loop
    select * into model from private.ai_model_catalog where id=model_key for share;
    if not found or model.definition->>'enabled' is distinct from 'true'
      or model.definition->>'verification' not in ('verified','environment_legacy')
      then raise exception using errcode='22023',message='model not approved'; end if;
    if exists(select 1 from jsonb_each(p_config->'modes') m where (m.value->>'model'=model_key or m.value->>'fallback'=model_key)
      and model.definition->>'tools' is distinct from 'true') then raise exception using errcode='22023',message='model capability mismatch';end if;
  end loop;
  select jsonb_agg(definition order by id) into models from private.ai_model_catalog where id=any(ids);
  return models;
end $$;

-- The expiry timeline supplies the date/quarter proxy and overlap convention.
-- Constrain the underlying records before selecting any identifiable details.
create function private.ai_lease_expiry_leads(
  p_actor uuid, p_effective uuid, p_session uuid, p_as_of date, p_months integer,
  p_submarkets text[], p_industries text[], p_building_ids uuid[],
  p_min_area numeric, p_max_area numeric, p_limit integer
) returns jsonb
language plpgsql security definer set search_path='' set statement_timeout='5s' as $$
declare a jsonb; g private.ai_lease_research_grants; window_end date; items jsonb;
begin
  a:=public.ai_query_authority(p_actor,p_effective,p_session);
  if a->>'allowed' is distinct from 'true' or p_actor<>p_effective
    or not (a->'capabilities' ? 'query:catalog') then return jsonb_build_object('allowed',false); end if;
  select * into g from private.ai_lease_research_grants where user_id=p_actor for share;
  if not found or not g.enabled or not g.allow_details or g.valid_until<=clock_timestamp() or cardinality(g.sources)=0
    then return jsonb_build_object('allowed',false); end if;
  if p_as_of is null or p_as_of not between date '2000-01-01' and date '2100-12-31'
    or p_months is null or p_months not between 1 and 12 or p_limit is null or p_limit not between 1 and 50
    or coalesce(cardinality(p_submarkets),0)>20 or coalesce(cardinality(p_industries),0)>20
    or coalesce(cardinality(p_building_ids),0)>20 or p_min_area<0 or p_max_area<0
    or p_min_area>p_max_area then raise exception using errcode='22023',message='invalid lease expiry search'; end if;
  if exists(select 1 from unnest(p_submarkets) name where (not g.all_submarkets and not name=any(g.submarkets))
      or (not (a->>'all_submarkets')::boolean and not (a->'submarkets' ? name)))
    or exists(select 1 from unnest(p_building_ids) id where (not g.all_buildings and not id=any(g.building_ids))
      or (not (a->>'all_buildings')::boolean and not (a->'building_ids' ? id::text)))
    then return jsonb_build_object('allowed',false); end if;

  window_end:=(p_as_of+make_interval(months=>p_months))::date;
  with scoped as (
    select v.record_source, v.source_record_id, v.sub_market, v.industry, v.sub_industry,
      v.building_id, v.area_sqm,
      case when v.lease_term_months between 1 and 120 and v.lease_term_months=trunc(v.lease_term_months)
        then (v.transaction_period_start+make_interval(months=>v.lease_term_months::int))::date end as expiry_start,
      case when v.lease_term_months between 1 and 120 and v.lease_term_months=trunc(v.lease_term_months)
        then (v.transaction_period_end+make_interval(months=>v.lease_term_months::int))::date end as expiry_end
    from public.lease_transactions_read_v1 v
    where v.record_source=any(g.sources)
      and (g.all_submarkets or v.sub_market=any(g.submarkets))
      and ((a->>'all_submarkets')::boolean or a->'submarkets' ? v.sub_market)
      and (g.all_buildings or (v.building_match_scope in ('exact','reference') and v.building_id=any(g.building_ids)))
      and ((a->>'all_buildings')::boolean or (v.building_match_scope in ('exact','reference') and a->'building_ids' ? v.building_id::text))
      and (p_submarkets is null or v.sub_market=any(p_submarkets))
      and (p_industries is null or v.industry=any(p_industries) or v.sub_industry=any(p_industries))
      and (p_building_ids is null or (v.building_match_scope in ('exact','reference') and v.building_id=any(p_building_ids)))
      and (p_min_area is null or v.area_sqm>=p_min_area)
      and (p_max_area is null or v.area_sqm<=p_max_area)
      and v.lease_term_months between 1 and 120 and v.lease_term_months=trunc(v.lease_term_months)
      and v.transaction_time_precision in ('date','quarter')
  ), selected as (
    select * from scoped
    where expiry_start<window_end and expiry_end>=p_as_of
    order by expiry_start,record_source,source_record_id limit p_limit+1
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'sourceKind',s.record_source,'sourceId',s.source_record_id,
    'fingerprint',encode(sha256(convert_to(jsonb_build_array(origin.snapshot,s.sub_market,s.industry,s.sub_industry,s.area_sqm,s.building_id)::text,'UTF8')),'hex'),
    'tenant',origin.snapshot->>'company','building',origin.snapshot->>'building',
    'buildingId',s.building_id,'submarket',s.sub_market,'industry',coalesce(s.industry,s.sub_industry),
    'area',s.area_sqm::text,'expiryStart',s.expiry_start,'expiryEnd',s.expiry_end,
    'sourceDate',origin.snapshot->>'source_info_date','sourceFile',origin.snapshot->>'source_file',
    'sourceSheet',origin.snapshot->>'source_sheet','sourceRow',origin.snapshot->'source_row'
  ) order by s.expiry_start,s.record_source,s.source_record_id),'[]'::jsonb) into items
  from selected s cross join lateral (select private.lease_expiry_source_v2(s.record_source,s.source_record_id) snapshot) origin;
  return jsonb_build_object('allowed',true,'items',items,'windowEnd',window_end,
    'leaseRevision',encode(sha256(convert_to(jsonb_build_array(a->>'permission_revision',to_jsonb(g))::text,'UTF8')),'hex'));
end $$;

create function public.ai_lease_expiry_leads(
  p_actor uuid, p_effective uuid, p_session uuid, p_as_of date, p_months integer,
  p_submarkets text[], p_industries text[], p_building_ids uuid[],
  p_min_area numeric, p_max_area numeric, p_limit integer
) returns jsonb language sql security invoker set search_path='' as $$
  select private.ai_lease_expiry_leads(p_actor,p_effective,p_session,p_as_of,p_months,
    p_submarkets,p_industries,p_building_ids,p_min_area,p_max_area,p_limit);
$$;
revoke all on function private.ai_lease_expiry_leads(uuid,uuid,uuid,date,integer,text[],text[],uuid[],numeric,numeric,integer),
  public.ai_lease_expiry_leads(uuid,uuid,uuid,date,integer,text[],text[],uuid[],numeric,numeric,integer) from public,anon,authenticated;
grant execute on function private.ai_lease_expiry_leads(uuid,uuid,uuid,date,integer,text[],text[],uuid[],numeric,numeric,integer),
  public.ai_lease_expiry_leads(uuid,uuid,uuid,date,integer,text[],text[],uuid[],numeric,numeric,integer) to service_role;
notify pgrst,'reload schema';
commit;
