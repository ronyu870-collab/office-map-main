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
      or not (policy->'limits'->>'tokens')::numeric between 1000 and 128000
      or not (policy->'limits'->>'usd')::numeric between 0.000001 and 5
      or not (policy->'limits'->>'outputTokens')::numeric between 256 and 16384
      or not (policy->'limits'->>'timeoutMs')::numeric between 1000 and (case when mode='deep' then 110000 else 90000 end)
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

commit;
