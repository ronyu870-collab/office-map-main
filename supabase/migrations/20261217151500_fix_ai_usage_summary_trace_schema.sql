begin;

-- Fix schema reference: ai_trace_runs lives in private schema after 20261216010000_rls_unify_and_kb_default.sql.
create or replace function private.admin_ai_usage_summary_v1(
  p_actor uuid,
  p_session uuid,
  p_from timestamptz,
  p_to timestamptz
) returns jsonb
language plpgsql security definer set search_path='' set statement_timeout='6s' as $$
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
    from private.ai_trace_runs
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

commit;
