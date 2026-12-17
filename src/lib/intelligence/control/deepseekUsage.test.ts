import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { IMPERSONATION_REQUEST_HEADER } from '@/src/lib/server/impersonationAuth';

const { identity } = vi.hoisted(() => ({ identity: vi.fn() }));
vi.mock('../query/serverAuthority', () => ({ verifyQueryIdentity: identity }));

import { handleDeepSeekUsage } from './deepseekUsage';

const actorId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const sessionId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const userId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const now = new Date().toISOString();
const from = new Date(Date.now() - 86_400_000).toISOString();

const controlState = {
  version: null,
  revision: crypto.randomUUID(),
  paused: false,
  disabled_providers: [],
  disabled_models: [],
  changed_at: now,
};

function makeClient(handler: (name: string, args: Record<string, unknown>) => { data: unknown; error: unknown }) {
  return {
    rpc: vi.fn((name: string, args: Record<string, unknown>) => ({
      abortSignal: async () => handler(name, args),
    })),
  } as unknown as SupabaseClient;
}

function makeRequest(query = `?from=${encodeURIComponent(from)}&to=${encodeURIComponent(now)}`, headers: Record<string, string> = {}) {
  return new Request(`https://example.invalid/api/intelligence/management/deepseek-usage${query}`, {
    method: 'GET',
    headers: { Authorization: 'Bearer token', ...headers },
  });
}

beforeEach(() => {
  identity.mockReset().mockResolvedValue({
    actorId,
    effectiveUserId: actorId,
    sessionId,
    expiresAt: Date.now() + 3_600_000,
  });
});

describe('DeepSeek live usage HTTP handler', () => {
  it('blocks impersonation, cross-origin, oversized ranges, and non-operations admins', async () => {
    const client = makeClient(() => ({ data: { allowed: true, capabilities: ['models:write'], state: controlState, config: null, models: [], drafts: [] }, error: null }));

    expect((await handleDeepSeekUsage(makeRequest(undefined, { [IMPERSONATION_REQUEST_HEADER]: userId }), client)).status).toBe(403);
    expect((await handleDeepSeekUsage(makeRequest(undefined, { Origin: 'https://other.invalid' }), client)).status).toBe(400);
    expect((await handleDeepSeekUsage(makeRequest('?from=2025-01-01T00:00:00Z&to=2026-01-01T00:00:00Z'), client)).status).toBe(400);
    expect((await handleDeepSeekUsage(makeRequest(), client)).status).toBe(403);
  });

  it('combines live DeepSeek balance with per-user consumption summary', async () => {
    const client = makeClient(name => {
      if (name === 'ai_control_manage') {
        return {
          data: { allowed: true, capabilities: ['operations:read'], state: controlState, config: null, models: [], drafts: [] },
          error: null,
        };
      }
      if (name === 'admin_ai_usage_summary_v1') {
        return {
          data: {
            allowed: true,
            asOf: now,
            from,
            to: now,
            bucket: 'hour',
            summary: {
              rangeUsd: 0.42,
              rangeCalls: 18,
              rangeDeepseekUsd: 0.42,
              rangeDeepseekCalls: 18,
              rangeInputTokens: 42000,
              rangeOutputTokens: 12000,
              rangeCachedTokens: 8000,
              rangeReasoningTokens: 1500,
              todayUsd: 0.12,
              todayCalls: 6,
              monthUsd: 1.85,
              monthCalls: 72,
              last7dUsd: 0.95,
              last30dUsd: 1.85,
              activeUsers: 2,
              unsettledAttempts: 0,
            },
            budget: {
              kind: 'soft',
              dailyUsd: 5,
              monthlyUsd: 50,
              warningPercent: [80],
              deepseekDailyUsd: null,
              deepseekMonthlyUsd: null,
              todayGlobalUsd: 0.12,
              monthGlobalUsd: 1.85,
              todayDeepseekUsd: 0.12,
              monthDeepseekUsd: 1.85,
            },
            users: [{
              userId,
              displayName: '林悦',
              email: 'lin.yue@colliers.example',
              role: 'editor',
              isOffboarded: false,
              rangeUsd: 0.30,
              rangeCalls: 12,
              rangeDeepseekUsd: 0.30,
              rangeDeepseekCalls: 12,
              rangeInputTokens: 30000,
              rangeOutputTokens: 9000,
              todayUsd: 0.08,
              todayCalls: 4,
              monthUsd: 1.20,
              monthCalls: 45,
              qaRuns: 8,
              pptRuns: 2,
              lastUsedAt: now,
              models: [{ provider: 'deepseek', model: 'deepseek-v4-pro', calls: 12, usd: 0.30, inputTokens: 30000, outputTokens: 9000 }],
            }],
            models: [{ provider: 'deepseek', model: 'deepseek-v4-pro', calls: 18, estimatedUsd: 0.42, inputTokens: 42000, outputTokens: 12000 }],
            trend: [{ at: now, calls: 18, deepseekCalls: 18, estimatedUsd: 0.42, inputTokens: 42000, outputTokens: 12000, activeUsers: 2 }],
          },
          error: null,
        };
      }
      return { data: null, error: null };
    });

    const fetcher = vi.fn(async () => new Response(JSON.stringify({
      is_available: true,
      balance_infos: [{ currency: 'CNY', total_balance: '256.80', topped_up_balance: '200.00', granted_balance: '56.80' }],
    }), { status: 200 }));

    const response = await handleDeepSeekUsage(makeRequest(), client, {
      env: { DEEPSEEK_API_KEY: 'sk-live-test' },
      fetcher: fetcher as unknown as typeof fetch,
    });

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.usageSource).toBe('ledger');
    expect(body.balance.status).toBe('connected');
    expect(body.balance.balances[0].totalBalance).toBe(256.8);
    expect(body.users[0].displayName).toBe('林悦');
    expect(body.users[0].monthUsd).toBe(1.2);
  });

  it('degrades gracefully when the usage summary RPC has not yet been migrated', async () => {
    const client = makeClient(name => {
      if (name === 'ai_control_manage') {
        return {
          data: { allowed: true, capabilities: ['operations:read'], state: controlState, config: null, models: [], drafts: [] },
          error: null,
        };
      }
      if (name === 'admin_ai_usage_summary_v1') {
        return { data: null, error: { code: 'PGRST202', message: 'Could not find the function public.admin_ai_usage_summary_v1' } };
      }
      if (name === 'ai_model_budget') {
        return {
          data: {
            allowed: true,
            asOf: now,
            totals: [{ scope: 'global', period: 'day', startsOn: '2026-12-17', occupiedUsd: 0.25 }],
            unsettledAttempts: 1,
          },
          error: null,
        };
      }
      return { data: null, error: null };
    });

    const fetcher = vi.fn(async () => new Response(JSON.stringify({
      is_available: true,
      balance_infos: [{ currency: 'CNY', total_balance: '88.00', topped_up_balance: '88.00', granted_balance: '0.00' }],
    }), { status: 200 }));

    const response = await handleDeepSeekUsage(makeRequest(), client, {
      env: { DEEPSEEK_API_KEY: 'sk-live-test' },
      fetcher: fetcher as unknown as typeof fetch,
    });

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.usageSource).toBe('fallback');
    expect(body.balance.status).toBe('connected');
    expect(body.balance.balances[0].totalBalance).toBe(88);
    expect(body.budget.todayGlobalUsd).toBe(0.25);
  });

  it('keeps live DeepSeek balance visible on unexpected RPC errors and preserves Postgres timestamp offsets', async () => {
    const failingClient = makeClient(name => {
      if (name === 'ai_control_manage') {
        return {
          data: { allowed: true, capabilities: ['operations:read'], state: controlState, config: null, models: [], drafts: [] },
          error: null,
        };
      }
      if (name === 'admin_ai_usage_summary_v1') {
        return { data: null, error: { code: '42P01', message: 'relation "public.ai_trace_runs" does not exist' } };
      }
      if (name === 'ai_model_budget') {
        return {
          data: {
            allowed: true,
            asOf: '2026-12-17T07:14:33.375048+00:00',
            totals: [{ scope: 'provider:deepseek', period: 'month', startsOn: '2026-12-01', occupiedUsd: 1.63 }],
            unsettledAttempts: 0,
          },
          error: null,
        };
      }
      return { data: null, error: null };
    });

    const fetcher = vi.fn(async () => new Response(JSON.stringify({
      is_available: true,
      balance_infos: [{ currency: 'CNY', total_balance: '198.50', topped_up_balance: '198.50', granted_balance: '0.00' }],
    }), { status: 200 }));

    const degradedRes = await handleDeepSeekUsage(makeRequest(), failingClient, {
      env: { DEEPSEEK_API_KEY: 'sk-live-test' },
      fetcher: fetcher as unknown as typeof fetch,
    });
    expect(degradedRes.status).toBe(200);
    const degradedBody = await degradedRes.json();
    expect(degradedBody.usageSource).toBe('fallback');
    expect(degradedBody.balance.status).toBe('connected');
    expect(degradedBody.balance.balances[0].totalBalance).toBe(198.5);
    expect(degradedBody.budget.monthDeepseekUsd).toBe(1.63);

    const deniedClient = makeClient(name => {
      if (name === 'ai_control_manage') {
        return {
          data: { allowed: true, capabilities: ['operations:read'], state: controlState, config: null, models: [], drafts: [] },
          error: null,
        };
      }
      if (name === 'admin_ai_usage_summary_v1') {
        return { data: { allowed: false }, error: null };
      }
      return { data: null, error: null };
    });
    const deniedRes = await handleDeepSeekUsage(makeRequest(), deniedClient, {
      env: { DEEPSEEK_API_KEY: 'sk-live-test' },
      fetcher: fetcher as unknown as typeof fetch,
    });
    expect(deniedRes.status).toBe(403);
  });
});
