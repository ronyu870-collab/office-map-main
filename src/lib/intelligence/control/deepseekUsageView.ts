import { z } from 'zod';

const timestamp = z.iso.datetime({ offset: true });
const count = z.number().int().nonnegative();
const money = z.number().finite().nonnegative();

export const deepSeekBalanceInfoSchema = z.object({
  currency: z.string().min(1).max(16),
  totalBalance: money,
  toppedUpBalance: money,
  grantedBalance: money,
});

export const deepSeekLiveBalanceSchema = z.object({
  status: z.enum(['connected', 'not_configured', 'unauthorized', 'unavailable']),
  isAvailable: z.boolean().nullable(),
  balances: z.array(deepSeekBalanceInfoSchema).max(10),
  fetchedAt: timestamp,
  latencyMs: count.nullable(),
  errorCode: z.enum([
    'missing_key',
    'invalid_config',
    'unauthorized',
    'rate_limited',
    'timeout',
    'provider_unavailable',
    'invalid_response',
  ]).optional(),
});

export const userModelUsageSchema = z.object({
  provider: z.string().max(40),
  model: z.string().max(120),
  calls: count,
  usd: money,
  inputTokens: count.default(0),
  outputTokens: count.default(0),
});

export const userQuotaUsageSchema = z.object({
  userId: z.uuid(),
  displayName: z.string().max(120),
  email: z.string().max(200).nullable().optional(),
  role: z.string().max(40),
  isOffboarded: z.boolean().default(false),
  rangeUsd: money,
  rangeCalls: count,
  rangeDeepseekUsd: money,
  rangeDeepseekCalls: count,
  rangeInputTokens: count,
  rangeOutputTokens: count,
  todayUsd: money,
  todayCalls: count,
  monthUsd: money,
  monthCalls: count,
  qaRuns: count.default(0),
  pptRuns: count.default(0),
  lastUsedAt: timestamp.nullable().optional(),
  models: z.array(userModelUsageSchema).max(30).default([]),
});

export const usageModelSummarySchema = z.object({
  provider: z.string().max(40),
  model: z.string().max(120),
  calls: count,
  estimatedUsd: money,
  inputTokens: count,
  outputTokens: count,
});

export const usageTrendPointSchema = z.object({
  at: timestamp,
  calls: count,
  deepseekCalls: count,
  estimatedUsd: money,
  inputTokens: count,
  outputTokens: count,
  activeUsers: count,
});

export const deepSeekUsageResponseSchema = z.object({
  asOf: timestamp,
  from: timestamp,
  to: timestamp,
  bucket: z.enum(['hour', 'day']),
  usageSource: z.enum(['ledger', 'fallback']),
  balance: deepSeekLiveBalanceSchema,
  summary: z.object({
    rangeUsd: money,
    rangeCalls: count,
    rangeDeepseekUsd: money,
    rangeDeepseekCalls: count,
    rangeInputTokens: count,
    rangeOutputTokens: count,
    rangeCachedTokens: count.default(0),
    rangeReasoningTokens: count.default(0),
    todayUsd: money,
    todayCalls: count,
    monthUsd: money,
    monthCalls: count,
    last7dUsd: money,
    last30dUsd: money,
    activeUsers: count,
    unsettledAttempts: count,
  }),
  budget: z.object({
    kind: z.enum(['observe', 'soft', 'hard']).default('observe'),
    dailyUsd: money.nullable(),
    monthlyUsd: money.nullable(),
    warningPercent: z.array(z.number().finite().positive().max(100)).default([85]),
    deepseekDailyUsd: money.nullable(),
    deepseekMonthlyUsd: money.nullable(),
    todayGlobalUsd: money,
    monthGlobalUsd: money,
    todayDeepseekUsd: money,
    monthDeepseekUsd: money,
  }),
  users: z.array(userQuotaUsageSchema).max(200),
  models: z.array(usageModelSummarySchema).max(100),
  trend: z.array(usageTrendPointSchema).max(1500),
});

export type DeepSeekLiveBalance = z.infer<typeof deepSeekLiveBalanceSchema>;
export type UserQuotaUsage = z.infer<typeof userQuotaUsageSchema>;
export type DeepSeekUsageResponse = z.infer<typeof deepSeekUsageResponseSchema>;
