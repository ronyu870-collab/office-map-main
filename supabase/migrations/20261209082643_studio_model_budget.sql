begin;

-- Preserve the shared provider controls, reservations, accounting and audit receipts.

create function private.studio_model_budget(p_actor uuid,p_session uuid,p_request_id uuid,p_action text,p_input jsonb,p_pitch boolean) returns jsonb
language plpgsql security definer set search_path='' set statement_timeout='4s' as $$
declare s private.ai_control_state; cfg jsonb; prior private.ai_model_budget_attempts; authority jsonb;
  n int; provider_id text; model_id text; version_id uuid; testing boolean; cost bigint; settled bigint; delta bigint; usage text;
  today date:=(clock_timestamp() at time zone 'Asia/Shanghai')::date;
  month_first date:=date_trunc('month',clock_timestamp() at time zone 'Asia/Shanghai')::date;
  scopes text[]; scope_id text; period_id text; start_date date; held bigint; cap numeric; policy jsonb; reason text;
begin
  if p_action='read' then
    if not coalesce('operations:read'=any(private.ai_management_authority(p_actor,p_session)),false) then return jsonb_build_object('allowed',false);end if;
    return jsonb_build_object('allowed',true,'asOf',clock_timestamp(),'totals',coalesce((select jsonb_agg(jsonb_build_object('scope',scope,'period',period,'startsOn',starts_on,'occupiedUsd',held_nanos::numeric/1000000000))
      from private.ai_model_budget_totals where (period='day' and starts_on=today) or (period='month' and starts_on=month_first)),'[]'),
      'unsettledAttempts',(select count(*) from private.ai_model_budget_attempts where state in ('reserved','unknown_reserved') and month_start=month_first));
  end if;
  n:=(p_input->>'attempt')::int;
  if n is null or n not between 1 and 10 then raise exception using errcode='22023',message='invalid budget attempt';end if;
  if p_action='settle' then
    select * into prior from private.ai_model_budget_attempts where request_id=p_request_id and attempt=n for update;
    -- A preflight refusal has no reservation to settle. It never consumes global budget.
    if not found and p_input->>'usageStatus'='not_sent' then return jsonb_build_object('allowed',true,'notReserved',true);end if;
    if prior.actor_id is distinct from p_actor or prior.session_id is distinct from p_session then return jsonb_build_object('allowed',false);end if;
    usage:=p_input->>'usageStatus';
    if usage not in ('provider_reported','unknown_reserved','not_sent') or jsonb_typeof(p_input->'estimateUsd') is distinct from 'number'
      or not (p_input->>'estimateUsd')::numeric between 0 and 100000 then raise exception using errcode='22023',message='invalid settlement';end if;
    settled:=case when usage='unknown_reserved' then prior.reserved_nanos when usage='not_sent' then 0 else ceil((p_input->>'estimateUsd')::numeric*1000000000)::bigint end;
    if prior.state<>'reserved' then
      if prior.state=usage and prior.held_nanos=settled then return jsonb_build_object('allowed',true,'replayed',true);end if;
      raise exception using errcode='22023',message='settlement conflict';
    end if;
    delta:=settled-prior.held_nanos;
    -- Preserve attribution to the period at admission, even when settlement crosses midnight/month.
    for scope_id in select unnest(prior.scopes) order by 1 loop
      foreach period_id in array array['day','month'] loop
        start_date:=case period_id when 'day' then prior.day_start else prior.month_start end;
        update private.ai_model_budget_totals set held_nanos=held_nanos+delta where scope=scope_id and period=period_id and starts_on=start_date;
      end loop;
    end loop;
    update private.ai_model_budget_attempts set state=usage,held_nanos=settled,settled_at=clock_timestamp() where request_id=p_request_id and attempt=n;
    return jsonb_build_object('allowed',true,'occupiedUsd',settled::numeric/1000000000);
  elsif p_action<>'reserve' then raise exception using errcode='22023',message='invalid budget action';end if;
  provider_id:=p_input->>'provider';model_id:=p_input->>'modelId';version_id:=(p_input->>'configurationVersion')::uuid;
  testing:=coalesce((p_input->>'testing')::boolean,false);
  if testing and p_pitch then return jsonb_build_object('allowed',false);end if;
  if testing then
    authority:=private.ai_control_admin(p_actor,p_session,'test_check',jsonb_build_object('requestId',p_request_id));
    if authority->>'allowed' is distinct from 'true' or n<>1 or authority->'model'->>'id' is distinct from model_id or authority->'model'->>'provider' is distinct from provider_id
      or (p_input->>'reserveUsd')::numeric>(authority->'test'->>'max_usd')::numeric then return jsonb_build_object('allowed',false,'reason','account_admission');end if;
  else
    authority:=case when p_pitch then private.pitch_query_authority(p_actor,p_actor,p_session)
      else private.ai_query_authority(p_actor,p_actor,p_session) end;
    if p_pitch and (not coalesce(authority->'capabilities' ? 'export:internal',false)
      or authority->>'permission_revision' is distinct from p_input->>'permissionRevision'
      or not private.pitch_access(p_actor,p_session,null,null,null,null,'ai')) then
      return jsonb_build_object('allowed',false,'reason','account_admission');
    end if;
    if authority->>'allowed' is distinct from 'true' then return jsonb_build_object('allowed',false,'reason','account_admission');end if;
  end if;
  if not exists(select 1 from private.ai_query_audit_streams where request_id=p_request_id and actor_id=p_actor and effective_user_id=p_actor and state='running')
    then return jsonb_build_object('allowed',false,'reason','account_admission');end if;
  if provider_id not in ('deepseek','openai') or model_id is null or model_id !~ '^[a-zA-Z0-9][a-zA-Z0-9._-]{0,119}$'
    or jsonb_typeof(p_input->'reserveUsd') is distinct from 'number' or not (p_input->>'reserveUsd')::numeric between 0 and 5
    then raise exception using errcode='22023',message='invalid reservation';end if;
  select * into s from private.ai_control_state where singleton for share;
  if s.paused or provider_id=any(s.disabled_providers) or model_id=any(s.disabled_models)
    or exists(select 1 from private.ai_model_catalog where id=model_id and (definition->>'enabled' is distinct from 'true' or not testing and definition->>'verification'='unverified'))
    then return jsonb_build_object('allowed',false,'reason','account_admission');end if;
  select config->'budget' into cfg from private.ai_control_versions where version=s.version;
  select * into prior from private.ai_model_budget_attempts where request_id=p_request_id and attempt=n for update;
  -- Never authorize a duplicate send after an ambiguous admission/worker interruption.
  if found then return jsonb_build_object('allowed',false,'reason','account_admission','alreadyReserved',true);end if;
  cost:=ceil((p_input->>'reserveUsd')::numeric*1000000000)::bigint;
  scopes:=array['global','provider:'||provider_id,'model:'||model_id];
  if testing then scopes:=array_append(scopes,'tests');end if;
  for scope_id in select unnest(scopes) order by 1 loop
    foreach period_id in array array['day','month'] loop
      start_date:=case period_id when 'day' then today else month_first end;
      insert into private.ai_model_budget_totals(scope,period,starts_on) values(scope_id,period_id,start_date) on conflict do nothing;
      select held_nanos into held from private.ai_model_budget_totals where scope=scope_id and period=period_id and starts_on=start_date for update;
      policy:=case when scope_id='global' then cfg when scope_id like 'provider:%' then cfg->'providerLimits'->provider_id when scope_id like 'model:%' then cfg->'modelLimits'->model_id else null end;
      cap:=case when scope_id='tests' and period_id='day' then coalesce((cfg->>'testDailyUsd')::numeric,0)
        when period_id='day' then (policy->>'dailyUsd')::numeric else (policy->>'monthlyUsd')::numeric end;
      if cap is not null and (cfg->>'kind'='hard' or scope_id='tests') and held+cost>floor(cap*1000000000) then
        reason:=case scope_id when 'global' then 'global_' when 'tests' then 'test_' else split_part(scope_id,':',1)||'_' end||case period_id when 'day' then 'daily' else 'monthly' end;
        return jsonb_build_object('allowed',false,'reason',reason);
      end if;
    end loop;
  end loop;
  insert into private.ai_model_budget_attempts(request_id,attempt,actor_id,session_id,configuration_version,provider,model_id,testing,day_start,month_start,scopes,reserved_nanos,held_nanos)
    values(p_request_id,n,p_actor,p_session,version_id,provider_id,model_id,testing,today,month_first,scopes,cost,cost);
  foreach scope_id in array scopes loop
    update private.ai_model_budget_totals set held_nanos=held_nanos+cost where scope=scope_id and ((period='day' and starts_on=today) or (period='month' and starts_on=month_first));
  end loop;
  return jsonb_build_object('allowed',true,'reservedUsd',cost::numeric/1000000000);
end $$;

create or replace function private.ai_model_budget(p_actor uuid,p_session uuid,p_request_id uuid,p_action text,p_input jsonb)
returns jsonb language sql security definer set search_path='' as $$
  select private.studio_model_budget(p_actor,p_session,p_request_id,p_action,p_input,false)
$$;

create function public.pitch_model_budget(p_actor uuid,p_session uuid,p_request_id uuid,p_action text,p_input jsonb)
returns jsonb language sql security definer set search_path='' as $$
  select case when p_action in ('reserve','settle')
    then private.studio_model_budget(p_actor,p_session,p_request_id,p_action,p_input,true)
    else jsonb_build_object('allowed',false) end
$$;

revoke all on function private.studio_model_budget(uuid,uuid,uuid,text,jsonb,boolean),
  private.ai_model_budget(uuid,uuid,uuid,text,jsonb), public.pitch_model_budget(uuid,uuid,uuid,text,jsonb)
  from public,anon,authenticated,service_role;
grant execute on function private.ai_model_budget(uuid,uuid,uuid,text,jsonb),
  public.pitch_model_budget(uuid,uuid,uuid,text,jsonb) to service_role;

commit;
