import 'server-only';
import { randomUUID } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { IMPERSONATION_REQUEST_HEADER } from '@/src/lib/server/impersonationAuth';
import { isQuerySameOrigin } from '../query/sameOrigin';
import { verifyQueryIdentity } from '../query/serverAuthority';
import { fetchDeepSeekLiveBalance } from './deepseekBalance';
import { deepSeekUsageResponseSchema, type DeepSeekUsageResponse } from './deepseekUsageView';
import { managementReadSchema } from './managementView';
import { budgetReadSchema } from './administrationView';

const querySchema = z.strictObject({
  from: z.iso.datetime({ offset: true }).optional(),
  to: z.iso.datetime({ offset: true }).optional(),
});

const rpcUsageSchema = z.object({
  allowed: z.literal(true),
  asOf: z.iso.datetime({ offset: true }),
  from: z.iso.datetime({ offset: true }),
  to: z.iso.datetime({ offset: true }),
  bucket: z.enum(['hour', 'day']),
  summary: deepSeekUsageResponseSchema.shape.summary,
  budget: deepSeekUsageResponseSchema.shape.budget,
  users: deepSeekUsageResponseSchema.shape.users,
  models: deepSeekUsageResponseSchema.shape.models,
  trend: deepSeekUsageResponseSchema.shape.trend,
});

export function usageJson(body: unknown, status = 200) {
  return Response.json(body, {
    status,
    headers: {
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
      Vary: `Authorization, ${IMPERSONATION_REQUEST_HEADER}`,
    },
  });
}

function defaultRange(): { from: string; to: string } {
  const now = Date.now();
  return {
    from: new Date(now - 7 * 86_400_000).toISOString(),
    to: new Date(now).toISOString(),
  };
}

async function respondWithFallback(
  client: SupabaseClient,
  actorId: string,
  sessionId: string,
  from: string,
  to: string,
  config: z.infer<typeof managementReadSchema>['config'],
  balance: DeepSeekUsageResponse['balance'],
  signal: AbortSignal,
) {
  const degraded = await loadFallbackUsage(
    client,
    actorId,
    sessionId,
    from,
    to,
    config,
    signal,
  );
  return usageJson(deepSeekUsageResponseSchema.parse({
    ...degraded,
    usageSource: 'fallback',
    balance,
  }));
}

async function loadFallbackUsage(
  client: SupabaseClient,
  actorId: string,
  sessionId: string,
  from: string,
  to: string,
  config: z.infer<typeof managementReadSchema>['config'],
  signal: AbortSignal,
): Promise<Omit<DeepSeekUsageResponse, 'balance' | 'usageSource'>> {
  const nowIso = new Date().toISOString();
  const bucket = Date.parse(to) - Date.parse(from) <= 2 * 86_400_000 ? 'hour' : 'day';
  let todayGlobalUsd = 0;
  let monthGlobalUsd = 0;
  let todayDeepseekUsd = 0;
  let monthDeepseekUsd = 0;
  let unsettledAttempts = 0;

  try {
    const budgetResult = await client.rpc('ai_model_budget', {
      p_actor: actorId,
      p_session: sessionId,
      p_request_id: randomUUID(),
      p_action: 'read',
      p_input: {},
    }).abortSignal(AbortSignal.any([signal, AbortSignal.timeout(4500)]));
    if (!budgetResult.error && budgetResult.data?.allowed === true) {
      const parsed = budgetReadSchema.safeParse(budgetResult.data);
      if (parsed.success) {
        unsettledAttempts = parsed.data.unsettledAttempts;
        for (const row of parsed.data.totals) {
          if (row.scope === 'global' && row.period === 'day') todayGlobalUsd = row.occupiedUsd;
          if (row.scope === 'global' && row.period === 'month') monthGlobalUsd = row.occupiedUsd;
          if (row.scope === 'provider:deepseek' && row.period === 'day') todayDeepseekUsd = row.occupiedUsd;
          if (row.scope === 'provider:deepseek' && row.period === 'month') monthDeepseekUsd = row.occupiedUsd;
        }
      }
    }
  } catch {
    signal.throwIfAborted();
  }

  return {
    asOf: nowIso,
    from,
    to,
    bucket,
    summary: {
      rangeUsd: monthGlobalUsd,
      rangeCalls: 0,
      rangeDeepseekUsd: monthDeepseekUsd,
      rangeDeepseekCalls: 0,
      rangeInputTokens: 0,
      rangeOutputTokens: 0,
      rangeCachedTokens: 0,
      rangeReasoningTokens: 0,
      todayUsd: todayGlobalUsd,
      todayCalls: 0,
      monthUsd: monthGlobalUsd,
      monthCalls: 0,
      last7dUsd: 0,
      last30dUsd: monthGlobalUsd,
      activeUsers: 0,
      unsettledAttempts,
    },
    budget: {
      kind: config?.budget.kind ?? 'observe',
      dailyUsd: config?.budget.dailyUsd ?? null,
      monthlyUsd: config?.budget.monthlyUsd ?? null,
      warningPercent: config?.budget.warningPercent ?? [85],
      deepseekDailyUsd: config?.budget.providerLimits.deepseek?.dailyUsd ?? null,
      deepseekMonthlyUsd: config?.budget.providerLimits.deepseek?.monthlyUsd ?? null,
      todayGlobalUsd,
      monthGlobalUsd,
      todayDeepseekUsd,
      monthDeepseekUsd,
    },
    users: [],
    models: [],
    trend: [],
  };
}

export async function handleDeepSeekUsage(
  request: Request,
  client: SupabaseClient,
  options?: {
    env?: Record<string, string | undefined>;
    fetcher?: typeof fetch;
  },
): Promise<Response> {
  if (request.headers.has(IMPERSONATION_REQUEST_HEADER)) {
    return usageJson({ status: 'denied' }, 403);
  }
  if (!isQuerySameOrigin(request)) {
    return usageJson({ status: 'rejected' }, 400);
  }

  const url = new URL(request.url);
  const parsedQuery = querySchema.safeParse(Object.fromEntries(url.searchParams));
  if (!parsedQuery.success) {
    return usageJson({ status: 'rejected' }, 400);
  }

  const fallback = defaultRange();
  const from = parsedQuery.data.from ?? fallback.from;
  const to = parsedQuery.data.to ?? fallback.to;
  const span = Date.parse(to) - Date.parse(from);
  if (!Number.isFinite(span) || span <= 0 || span > 31 * 86_400_000 || Date.parse(to) > Date.now() + 120_000) {
    return usageJson({ status: 'rejected' }, 400);
  }

  const identity = await verifyQueryIdentity(request, client, { requireAdmin: true }).catch(() => null);
  if (!identity || identity.actorId !== identity.effectiveUserId || identity.expiresAt <= Date.now()) {
    return usageJson({ status: 'denied' }, 401);
  }

  const signal = AbortSignal.any([request.signal, AbortSignal.timeout(9000)]);
  const controlRes = await client.rpc('ai_control_manage', {
    p_actor: identity.actorId,
    p_session: identity.sessionId,
    p_action: 'read',
    p_input: {},
  }).abortSignal(AbortSignal.any([signal, AbortSignal.timeout(5000)]));

  if (controlRes.error) {
    return usageJson({ status: 'unavailable' }, 503);
  }
  if (controlRes.data?.allowed !== true) {
    return usageJson({ status: 'denied' }, 403);
  }
  const control = managementReadSchema.safeParse(controlRes.data);
  if (!control.success || !control.data.capabilities.includes('operations:read')) {
    return usageJson({ status: 'denied' }, 403);
  }

  const [balance, usageRpc] = await Promise.all([
    fetchDeepSeekLiveBalance(signal, options?.env ?? process.env, options?.fetcher ?? fetch),
    client.rpc('admin_ai_usage_summary_v1', {
      p_actor: identity.actorId,
      p_session: identity.sessionId,
      p_from: from,
      p_to: to,
    }).abortSignal(AbortSignal.any([signal, AbortSignal.timeout(6500)])),
  ]);

  if (identity.expiresAt <= Date.now()) {
    return usageJson({ status: 'denied' }, 401);
  }

  if (usageRpc.error) {
    return respondWithFallback(
      client,
      identity.actorId,
      identity.sessionId,
      from,
      to,
      control.data.config,
      balance,
      signal,
    );
  }

  if (usageRpc.data?.allowed === false) {
    return usageJson({ status: 'denied' }, 403);
  }

  const parsedUsage = rpcUsageSchema.safeParse(usageRpc.data);
  if (!parsedUsage.success) {
    return respondWithFallback(
      client,
      identity.actorId,
      identity.sessionId,
      from,
      to,
      control.data.config,
      balance,
      signal,
    );
  }

  const payload = deepSeekUsageResponseSchema.parse({
    asOf: parsedUsage.data.asOf,
    from: parsedUsage.data.from,
    to: parsedUsage.data.to,
    bucket: parsedUsage.data.bucket,
    usageSource: 'ledger',
    balance,
    summary: parsedUsage.data.summary,
    budget: parsedUsage.data.budget,
    users: parsedUsage.data.users,
    models: parsedUsage.data.models,
    trend: parsedUsage.data.trend,
  });

  return usageJson(payload);
}
