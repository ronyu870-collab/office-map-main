begin;

-- Record exact per-attempt token counts on budget settlements so per-user
-- consumption analytics cover Colliers AI, PPT Studio and other model callers.
alter table private.ai_model_budget_attempts
  add column if not exists input_tokens bigint check (input_tokens is null or input_tokens >= 0),
  add column if not exists output_tokens bigint check (output_tokens is null or output_tokens >= 0);

create index if not exists ai_model_budget_attempts_actor_time
  on private.ai_model_budget_attempts(actor_id, created_at desc);

create index if not exists ai_model_budget_attempts_created
  on private.ai_model_budget_attempts(created_at desc)
  where not testing;

create or replace function private.studio_model_budget(
  p_actor uuid,
  p_session uuid,
  p_request_id uuid,
  p_action text,
  p_input jsonb,
  p_pitch boolean
) returns jsonb
language plpgsql security definer set search_path='' set statement_timeout='4s' as $$
declare
  s private.ai_control_state;
  cfg jsonb;
  prior private.ai_model_budget_attempts;
  authority jsonb;
  n int;
  provider_id text;
  model_id text;
  version_id uuid;
  testing boolean;
  cost bigint;
  settled bigint;
  delta bigint;
  usage text;
  in_tok bigint;
  out_tok bigint;
  today date := (clock_timestamp() at time zone 'Asia/Shanghai')::date;
  month_first date := date_trunc('month', clock_timestamp() at time zone 'Asia/Shanghai')::date;
  scopes text[];
  scope_id text;
  period_id text;
  start_date date;
  held bigint;
  cap numeric;
  policy jsonb;
  reason text;
begin
  if p_action = 'read' then
    if not coalesce('operations:read' = any(private.ai_management_authority(p_actor, p_session)), false) then
      return jsonb_build_object('allowed', false);
    end if;
    return jsonb_build_object(
      'allowed', true,
      'asOf', clock_timestamp(),
      'totals', coalesce((
        select jsonb_agg(jsonb_build_object(
          'scope', scope,
          'period', period,
          'startsOn', starts_on,
          'occupiedUsd', held_nanos::numeric / 1000000000
        ))
        from private.ai_model_budget_totals
        where (period = 'day' and starts_on = today) or (period = 'month' and starts_on = month_first)
      ), '[]'),
      'unsettledAttempts', (
        select count(*) from private.ai_model_budget_attempts
        where state in ('reserved', 'unknown_reserved') and month_start = month_first
      )
    );
  end if;

  n := (p_input->>'attempt')::int;
  if n is null or n not between 1 and 10 then
    raise exception using errcode='22023', message='invalid budget attempt';
  end if;

  if p_action = 'settle' then
    select * into prior from private.ai_model_budget_attempts
      where request_id = p_request_id and attempt = n for update;
    if not found and p_input->>'usageStatus' = 'not_sent' then
      return jsonb_build_object('allowed', true, 'notReserved', true);
    end if;
    if prior.actor_id is distinct from p_actor or prior.session_id is distinct from p_session then
      return jsonb_build_object('allowed', false);
    end if;
    usage := p_input->>'usageStatus';
    if usage not in ('provider_reported', 'unknown_reserved', 'not_sent')
      or jsonb_typeof(p_input->'estimateUsd') is distinct from 'number'
      or not (p_input->>'estimateUsd')::numeric between 0 and 100000 then
      raise exception using errcode='22023', message='invalid settlement';
    end if;
    in_tok := case
      when jsonb_typeof(p_input->'inputTokens') = 'number' and (p_input->>'inputTokens')::numeric >= 0
        then floor((p_input->>'inputTokens')::numeric)::bigint
      else null
    end;
    out_tok := case
      when jsonb_typeof(p_input->'outputTokens') = 'number' and (p_input->>'outputTokens')::numeric >= 0
        then floor((p_input->>'outputTokens')::numeric)::bigint
      else null
    end;
    settled := case
      when usage = 'unknown_reserved' then prior.reserved_nanos
      when usage = 'not_sent' then 0
      else ceil((p_input->>'estimateUsd')::numeric * 1000000000)::bigint
    end;
    if prior.state <> 'reserved' then
      if prior.state = usage and prior.held_nanos = settled then
        return jsonb_build_object('allowed', true, 'replayed', true);
      end if;
      raise exception using errcode='22023', message='settlement conflict';
    end if;
    delta := settled - prior.held_nanos;
    for scope_id in select unnest(prior.scopes) order by 1 loop
      foreach period_id in array array['day', 'month'] loop
        start_date := case period_id when 'day' then prior.day_start else prior.month_start end;
        update private.ai_model_budget_totals
          set held_nanos = held_nanos + delta
          where scope = scope_id and period = period_id and starts_on = start_date;
      end loop;
    end loop;
    update private.ai_model_budget_attempts
      set state = usage,
          held_nanos = settled,
          input_tokens = coalesce(in_tok, input_tokens),
          output_tokens = coalesce(out_tok, output_tokens),
          settled_at = clock_timestamp()
      where request_id = p_request_id and attempt = n;
    return jsonb_build_object('allowed', true, 'occupiedUsd', settled::numeric / 1000000000);
  elsif p_action <> 'reserve' then
    raise exception using errcode='22023', message='invalid budget action';
  end if;

  provider_id := p_input->>'provider';
  model_id := p_input->>'modelId';
  version_id := (p_input->>'configurationVersion')::uuid;
  testing := coalesce((p_input->>'testing')::boolean, false);
  if testing and p_pitch then
    return jsonb_build_object('allowed', false);
  end if;
  if testing then
    authority := private.ai_control_admin(p_actor, p_session, 'test_check', jsonb_build_object('requestId', p_request_id));
    if authority->>'allowed' is distinct from 'true'
      or n <> 1
      or authority->'model'->>'id' is distinct from model_id
      or authority->'model'->>'provider' is distinct from provider_id
      or (p_input->>'reserveUsd')::numeric > (authority->'test'->>'max_usd')::numeric then
      return jsonb_build_object('allowed', false, 'reason', 'account_admission');
    end if;
  else
    authority := case when p_pitch then private.pitch_query_authority(p_actor, p_actor, p_session)
      else private.ai_query_authority(p_actor, p_actor, p_session) end;
    if p_pitch and (
      not coalesce(authority->'capabilities' ? 'export:internal', false)
      or authority->>'permission_revision' is distinct from p_input->>'permissionRevision'
      or not private.pitch_access(p_actor, p_session, null, null, null, null, 'ai')
    ) then
      return jsonb_build_object('allowed', false, 'reason', 'account_admission');
    end if;
    if authority->>'allowed' is distinct from 'true' then
      return jsonb_build_object('allowed', false, 'reason', 'account_admission');
    end if;
  end if;

  if not exists(
    select 1 from private.ai_query_audit_streams
    where request_id = p_request_id and actor_id = p_actor and effective_user_id = p_actor and state = 'running'
  ) then
    return jsonb_build_object('allowed', false, 'reason', 'account_admission');
  end if;

  if provider_id not in ('deepseek', 'openai')
    or model_id is null
    or model_id !~ '^[a-zA-Z0-9][a-zA-Z0-9._-]{0,119}$'
    or jsonb_typeof(p_input->'reserveUsd') is distinct from 'number'
    or not (p_input->>'reserveUsd')::numeric between 0 and 5 then
    raise exception using errcode='22023', message='invalid reservation';
  end if;

  select * into s from private.ai_control_state where singleton for share;
  if s.paused
    or provider_id = any(s.disabled_providers)
    or model_id = any(s.disabled_models)
    or exists(
      select 1 from private.ai_model_catalog
      where id = model_id
        and (definition->>'enabled' is distinct from 'true' or not testing and definition->>'verification' = 'unverified')
    ) then
    return jsonb_build_object('allowed', false, 'reason', 'account_admission');
  end if;

  select config->'budget' into cfg from private.ai_control_versions where version = s.version;
  select * into prior from private.ai_model_budget_attempts
    where request_id = p_request_id and attempt = n for update;
  if found then
    return jsonb_build_object('allowed', false, 'reason', 'account_admission', 'alreadyReserved', true);
  end if;

  cost := ceil((p_input->>'reserveUsd')::numeric * 1000000000)::bigint;
  scopes := array['global', 'provider:' || provider_id, 'model:' || model_id];
  if testing then scopes := array_append(scopes, 'tests'); end if;

  for scope_id in select unnest(scopes) order by 1 loop
    foreach period_id in array array['day', 'month'] loop
      start_date := case period_id when 'day' then today else month_first end;
      insert into private.ai_model_budget_totals(scope, period, starts_on)
        values(scope_id, period_id, start_date) on conflict do nothing;
      select held_nanos into held from private.ai_model_budget_totals
        where scope = scope_id and period = period_id and starts_on = start_date for update;
      policy := case
        when scope_id = 'global' then cfg
        when scope_id like 'provider:%' then cfg->'providerLimits'->provider_id
        when scope_id like 'model:%' then cfg->'modelLimits'->model_id
        else null
      end;
      cap := case
        when scope_id = 'tests' and period_id = 'day' then coalesce((cfg->>'testDailyUsd')::numeric, 0)
        when period_id = 'day' then (policy->>'dailyUsd')::numeric
        else (policy->>'monthlyUsd')::numeric
      end;
      if cap is not null and (cfg->>'kind' = 'hard' or scope_id = 'tests') and held + cost > floor(cap * 1000000000) then
        reason := case scope_id when 'global' then 'global_' when 'tests' then 'test_' else split_part(scope_id, ':', 1) || '_' end
          || case period_id when 'day' then 'daily' else 'monthly' end;
        return jsonb_build_object('allowed', false, 'reason', reason);
      end if;
    end loop;
  end loop;

  insert into private.ai_model_budget_attempts(
    request_id, attempt, actor_id, session_id, configuration_version,
    provider, model_id, testing, day_start, month_start, scopes, reserved_nanos, held_nanos
  ) values (
    p_request_id, n, p_actor, p_session, version_id,
    provider_id, model_id, testing, today, month_first, scopes, cost, cost
  );
  foreach scope_id in array scopes loop
    update private.ai_model_budget_totals
      set held_nanos = held_nanos + cost
      where scope = scope_id
        and ((period = 'day' and starts_on = today) or (period = 'month' and starts_on = month_first));
  end loop;
  return jsonb_build_object('allowed', true, 'reservedUsd', cost::numeric / 1000000000);
end $$;

-- Read-only per-user and platform AI/DeepSeek consumption summary for real admins.
create or replace function private.admin_ai_usage_summary_v1(
  p_actor uuid,
  p_session uuid,
  p_from timestamptz,
  p_to timestamptz
) returns jsonb
language plpgsql stable security definer set search_path='' set statement_timeout='6s' as $$
declare
  caps text[];
  bucket text;
  step interval;
  today date := (clock_timestamp() at time zone 'Asia/Shanghai')::date;
  month_first date := date_trunc('month', clock_timestamp() at time zone 'Asia/Shanghai')::date;
  now_ts timestamptz := clock_timestamp();
  cfg jsonb;
  answer jsonb;
begin
  caps := private.ai_management_authority(p_actor, p_session);
  if caps is null or not 'operations:read' = any(caps) then
    return jsonb_build_object('allowed', false);
  end if;
  if p_from is null or p_to is null or p_to <= p_from
    or p_to - p_from > interval '31 days'
    or p_to > now_ts + interval '2 minutes' then
    raise exception using errcode='22023', message='invalid usage range';
  end if;

  bucket := case when p_to - p_from <= interval '2 days' then 'hour' else 'day' end;
  step := case bucket when 'hour' then interval '1 hour' else interval '1 day' end;

  select v.config->'budget' into cfg
    from private.ai_control_state s
    left join private.ai_control_versions v on v.version = s.version
    where s.singleton;

  with op_attempt_tokens as (
    select distinct on (e.request_id, (e.metadata->>'attempt')::int)
      e.request_id,
      (e.metadata->>'attempt')::int as attempt,
      coalesce((e.metadata->>'inputTokens')::bigint, 0) as input_tokens,
      coalesce((e.metadata->>'outputTokens')::bigint, 0) as output_tokens,
      coalesce((e.metadata->>'cachedInputTokens')::bigint, 0) as cached_input_tokens,
      coalesce((e.metadata->>'reasoningTokens')::bigint, 0) as reasoning_tokens
    from private.ai_operation_events e
    where e.at >= least(p_from, now_ts - interval '31 days')
      and e.at < p_to
      and e.metadata->>'type' = 'model_attempt'
      and e.metadata->>'usageStatus' = 'provider_reported'
      and (e.metadata->>'attempt') ~ '^[0-9]+$'
    order by e.request_id, (e.metadata->>'attempt')::int, e.sequence desc
  ),
  recent_attempts as (
    select
      a.request_id,
      a.attempt,
      a.actor_id,
      a.provider,
      a.model_id,
      a.day_start,
      a.month_start,
      a.state,
      a.created_at,
      (a.held_nanos::numeric / 1000000000) as usd,
      coalesce(a.input_tokens, t.input_tokens, 0) as input_tokens,
      coalesce(a.output_tokens, t.output_tokens, 0) as output_tokens,
      coalesce(t.cached_input_tokens, 0) as cached_input_tokens,
      coalesce(t.reasoning_tokens, 0) as reasoning_tokens
    from private.ai_model_budget_attempts a
    left join op_attempt_tokens t
      on t.request_id = a.request_id and t.attempt = a.attempt
    where not a.testing
      and a.state <> 'not_sent'
      and (
        (a.created_at >= p_from and a.created_at < p_to)
        or a.month_start = month_first
        or a.day_start = today
        or a.created_at >= now_ts - interval '30 days'
      )
  ),
  range_attempts as (
    select * from recent_attempts where created_at >= p_from and created_at < p_to
  ),
  trace_by_actor as (
    select
      actor_id,
      count(*) filter (where request_kind = 'qa') as qa_runs,
      count(*) filter (where request_kind in ('ppt_generate', 'ppt_refine')) as ppt_runs,
      max(created_at) as last_trace_at
    from public.ai_trace_runs
    where created_at >= p_from and created_at < p_to
    group by actor_id
  ),
  actor_rollup as (
    select
      a.actor_id,
      coalesce(sum(a.usd) filter (where a.created_at >= p_from and a.created_at < p_to), 0) as range_usd,
      count(*) filter (where a.created_at >= p_from and a.created_at < p_to) as range_calls,
      coalesce(sum(a.usd) filter (where a.created_at >= p_from and a.created_at < p_to and a.provider = 'deepseek'), 0) as range_deepseek_usd,
      count(*) filter (where a.created_at >= p_from and a.created_at < p_to and a.provider = 'deepseek') as range_deepseek_calls,
      coalesce(sum(a.input_tokens) filter (where a.created_at >= p_from and a.created_at < p_to), 0) as range_input_tokens,
      coalesce(sum(a.output_tokens) filter (where a.created_at >= p_from and a.created_at < p_to), 0) as range_output_tokens,
      coalesce(sum(a.usd) filter (where a.day_start = today), 0) as today_usd,
      count(*) filter (where a.day_start = today) as today_calls,
      coalesce(sum(a.usd) filter (where a.month_start = month_first), 0) as month_usd,
      count(*) filter (where a.month_start = month_first) as month_calls,
      max(a.created_at) as last_used_at
    from recent_attempts a
    where (a.created_at >= p_from and a.created_at < p_to)
      or a.month_start = month_first
      or a.day_start = today
    group by a.actor_id
  ),
  actor_models as (
    select
      actor_id,
      jsonb_agg(jsonb_build_object(
        'provider', provider,
        'model', model_id,
        'calls', calls,
        'usd', usd,
        'inputTokens', input_tokens,
        'outputTokens', output_tokens
      ) order by usd desc, calls desc) as models
    from (
      select
        actor_id,
        provider,
        model_id,
        count(*) as calls,
        sum(usd) as usd,
        sum(input_tokens) as input_tokens,
        sum(output_tokens) as output_tokens
      from range_attempts
      group by actor_id, provider, model_id
    ) m
    group by actor_id
  ),
  totals as (
    select
      coalesce(sum(usd) filter (where created_at >= p_from and created_at < p_to), 0) as range_usd,
      count(*) filter (where created_at >= p_from and created_at < p_to) as range_calls,
      coalesce(sum(usd) filter (where created_at >= p_from and created_at < p_to and provider = 'deepseek'), 0) as range_deepseek_usd,
      count(*) filter (where created_at >= p_from and created_at < p_to and provider = 'deepseek') as range_deepseek_calls,
      coalesce(sum(input_tokens) filter (where created_at >= p_from and created_at < p_to), 0) as range_input_tokens,
      coalesce(sum(output_tokens) filter (where created_at >= p_from and created_at < p_to), 0) as range_output_tokens,
      coalesce(sum(cached_input_tokens) filter (where created_at >= p_from and created_at < p_to), 0) as range_cached_tokens,
      coalesce(sum(reasoning_tokens) filter (where created_at >= p_from and created_at < p_to), 0) as range_reasoning_tokens,
      coalesce(sum(usd) filter (where day_start = today), 0) as today_usd,
      count(*) filter (where day_start = today) as today_calls,
      coalesce(sum(usd) filter (where month_start = month_first), 0) as month_usd,
      count(*) filter (where month_start = month_first) as month_calls,
      coalesce(sum(usd) filter (where created_at >= now_ts - interval '7 days'), 0) as last_7d_usd,
      coalesce(sum(usd) filter (where created_at >= now_ts - interval '30 days'), 0) as last_30d_usd,
      count(distinct actor_id) filter (where created_at >= p_from and created_at < p_to) as active_users
    from recent_attempts
  ),
  ticks as (
    select generate_series(
      date_trunc(bucket, p_from at time zone 'Asia/Shanghai') at time zone 'Asia/Shanghai',
      p_to - interval '1 microsecond',
      step
    ) as at
  ),
  trend_bins as (
    select
      date_trunc(bucket, created_at at time zone 'Asia/Shanghai') at time zone 'Asia/Shanghai' as at,
      count(*) as calls,
      count(*) filter (where provider = 'deepseek') as deepseek_calls,
      coalesce(sum(usd), 0) as estimated_usd,
      coalesce(sum(input_tokens), 0) as input_tokens,
      coalesce(sum(output_tokens), 0) as output_tokens,
      count(distinct actor_id) as active_users
    from range_attempts
    group by 1
  ),
  model_summary as (
    select
      provider,
      model_id as model,
      count(*) as calls,
      coalesce(sum(usd), 0) as estimated_usd,
      coalesce(sum(input_tokens), 0) as input_tokens,
      coalesce(sum(output_tokens), 0) as output_tokens
    from range_attempts
    group by provider, model_id
  )
  select jsonb_build_object(
    'allowed', true,
    'asOf', now_ts,
    'from', p_from,
    'to', p_to,
    'bucket', bucket,
    'summary', (
      select jsonb_build_object(
        'rangeUsd', range_usd,
        'rangeCalls', range_calls,
        'rangeDeepseekUsd', range_deepseek_usd,
        'rangeDeepseekCalls', range_deepseek_calls,
        'rangeInputTokens', range_input_tokens,
        'rangeOutputTokens', range_output_tokens,
        'rangeCachedTokens', range_cached_tokens,
        'rangeReasoningTokens', range_reasoning_tokens,
        'todayUsd', today_usd,
        'todayCalls', today_calls,
        'monthUsd', month_usd,
        'monthCalls', month_calls,
        'last7dUsd', last_7d_usd,
        'last30dUsd', last_30d_usd,
        'activeUsers', active_users,
        'unsettledAttempts', (
          select count(*) from private.ai_model_budget_attempts
          where state in ('reserved', 'unknown_reserved') and month_start = month_first and not testing
        )
      ) from totals
    ),
    'budget', jsonb_build_object(
      'kind', coalesce(cfg->>'kind', 'observe'),
      'dailyUsd', (cfg->>'dailyUsd')::numeric,
      'monthlyUsd', (cfg->>'monthlyUsd')::numeric,
      'warningPercent', coalesce(cfg->'warningPercent', '[85]'::jsonb),
      'deepseekDailyUsd', (cfg->'providerLimits'->'deepseek'->>'dailyUsd')::numeric,
      'deepseekMonthlyUsd', (cfg->'providerLimits'->'deepseek'->>'monthlyUsd')::numeric,
      'todayGlobalUsd', coalesce((select held_nanos::numeric / 1000000000 from private.ai_model_budget_totals where scope = 'global' and period = 'day' and starts_on = today), 0),
      'monthGlobalUsd', coalesce((select held_nanos::numeric / 1000000000 from private.ai_model_budget_totals where scope = 'global' and period = 'month' and starts_on = month_first), 0),
      'todayDeepseekUsd', coalesce((select held_nanos::numeric / 1000000000 from private.ai_model_budget_totals where scope = 'provider:deepseek' and period = 'day' and starts_on = today), 0),
      'monthDeepseekUsd', coalesce((select held_nanos::numeric / 1000000000 from private.ai_model_budget_totals where scope = 'provider:deepseek' and period = 'month' and starts_on = month_first), 0)
    ),
    'users', coalesce((
      select jsonb_agg(jsonb_build_object(
        'userId', u.actor_id,
        'displayName', coalesce(nullif(trim(r.chinese_name), ''), nullif(trim(r.full_name), ''), nullif(trim(r.email), ''), '未命名成员'),
        'email', r.email,
        'role', coalesce(r.role, 'viewer'),
        'isOffboarded', coalesce(r.is_offboarded, false),
        'rangeUsd', u.range_usd,
        'rangeCalls', u.range_calls,
        'rangeDeepseekUsd', u.range_deepseek_usd,
        'rangeDeepseekCalls', u.range_deepseek_calls,
        'rangeInputTokens', u.range_input_tokens,
        'rangeOutputTokens', u.range_output_tokens,
        'todayUsd', u.today_usd,
        'todayCalls', u.today_calls,
        'monthUsd', u.month_usd,
        'monthCalls', u.month_calls,
        'qaRuns', coalesce(tr.qa_runs, 0),
        'pptRuns', coalesce(tr.ppt_runs, 0),
        'lastUsedAt', greatest(u.last_used_at, tr.last_trace_at),
        'models', coalesce(am.models, '[]'::jsonb)
      ) order by u.range_usd desc, u.month_usd desc, u.range_calls desc, u.actor_id)
      from (select * from actor_rollup order by range_usd desc, month_usd desc, range_calls desc, actor_id limit 200) u
      left join public.user_roles r on r.user_id = u.actor_id
      left join trace_by_actor tr on tr.actor_id = u.actor_id
      left join actor_models am on am.actor_id = u.actor_id
    ), '[]'::jsonb),
    'models', coalesce((
      select jsonb_agg(jsonb_build_object(
        'provider', m.provider,
        'model', m.model,
        'calls', m.calls,
        'estimatedUsd', m.estimated_usd,
        'inputTokens', m.input_tokens,
        'outputTokens', m.output_tokens
      ) order by m.estimated_usd desc, m.calls desc, m.model)
      from model_summary m
    ), '[]'::jsonb),
    'trend', coalesce((
      select jsonb_agg(jsonb_build_object(
        'at', t.at,
        'calls', coalesce(b.calls, 0),
        'deepseekCalls', coalesce(b.deepseek_calls, 0),
        'estimatedUsd', coalesce(b.estimated_usd, 0),
        'inputTokens', coalesce(b.input_tokens, 0),
        'outputTokens', coalesce(b.output_tokens, 0),
        'activeUsers', coalesce(b.active_users, 0)
      ) order by t.at)
      from ticks t left join trend_bins b using(at)
    ), '[]'::jsonb)
  ) into answer;

  return answer;
end $$;

create or replace function public.admin_ai_usage_summary_v1(
  p_actor uuid,
  p_session uuid,
  p_from timestamptz,
  p_to timestamptz
) returns jsonb
language sql stable security invoker set search_path='' as $$
  select private.admin_ai_usage_summary_v1(p_actor, p_session, p_from, p_to)
$$;

revoke all on function private.studio_model_budget(uuid, uuid, uuid, text, jsonb, boolean),
  private.admin_ai_usage_summary_v1(uuid, uuid, timestamptz, timestamptz),
  public.admin_ai_usage_summary_v1(uuid, uuid, timestamptz, timestamptz)
  from public, anon, authenticated, service_role;

grant execute on function private.admin_ai_usage_summary_v1(uuid, uuid, timestamptz, timestamptz),
  public.admin_ai_usage_summary_v1(uuid, uuid, timestamptz, timestamptz)
  to service_role;

commit;
