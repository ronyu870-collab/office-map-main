import type { ModelProvider } from './policy';
import { deploymentLimits } from '../../intelligence/control/config';

export type ModelRates = Readonly<{ inputUsdPerMillion: number; outputUsdPerMillion: number; basis: string }>;
export type ModelUsage = Readonly<{ inputTokens: number; outputTokens: number }>;
export type ModelCharge = Readonly<{ tokens: number; estimatedUsd: number }>;
export type ModelBudgetLimits = Readonly<{
  maxRequestTokens: number;
  maxRequestUsd: number;
  maxOutputTokens: number;
  maxTaskTokens: number;
  maxTaskUsd: number;
}>;
export type ModelBudgetInput = Readonly<{
  inputTokens: number;
  outputTokens?: number;
  taskUsed?: ModelCharge;
  limits?: Partial<ModelBudgetLimits>;
}>;

const tokens = (value: number) => Number.isSafeInteger(value) && value >= 0;
const usd = (value: number) => Number.isFinite(value) && value >= 0;

export function estimateModelCharge(usage: ModelUsage, rates: ModelRates): ModelCharge {
  const total = usage.inputTokens + usage.outputTokens;
  if (!tokens(usage.inputTokens) || !tokens(usage.outputTokens) || !tokens(total)
    || !usd(rates.inputUsdPerMillion) || !usd(rates.outputUsdPerMillion)) throw new Error('MODEL_BUDGET_INVALID');
  const estimate = (usage.inputTokens * rates.inputUsdPerMillion + usage.outputTokens * rates.outputUsdPerMillion) / 1e6;
  if (!usd(estimate)) throw new Error('MODEL_BUDGET_INVALID');
  return { tokens: total, estimatedUsd: estimate };
}

/** Request overrides can tighten deployment caps. Task caps may span multiple requests. */
export function modelBudgetLimits(roleOutput: number, modelOutputLimit: number | null, override: Partial<ModelBudgetLimits> = {},
  env: NodeJS.ProcessEnv = process.env): ModelBudgetLimits & { timeoutMs: number } {
  const hard = deploymentLimits(env);
  const hardTaskTokens = hard.tokens * 4;
  const limits = {
    maxRequestTokens: Math.min(hard.tokens, override.maxRequestTokens ?? hard.tokens),
    maxRequestUsd: Math.min(hard.usd, override.maxRequestUsd ?? hard.usd),
    maxOutputTokens: Math.min(hard.outputTokens, modelOutputLimit ?? hard.outputTokens, roleOutput, override.maxOutputTokens ?? roleOutput),
    maxTaskTokens: Math.min(hardTaskTokens, override.maxTaskTokens ?? hardTaskTokens),
    maxTaskUsd: Math.min(hard.usd, override.maxTaskUsd ?? hard.usd),
  };
  if (!tokens(limits.maxRequestTokens) || !usd(limits.maxRequestUsd) || !tokens(limits.maxOutputTokens)
    || !tokens(limits.maxTaskTokens) || !usd(limits.maxTaskUsd)) throw new Error('MODEL_BUDGET_INVALID');
  return { ...limits, timeoutMs: hard.timeoutMs };
}

export function assessModelBudget(input: ModelBudgetInput, limits: ModelBudgetLimits, rates: ModelRates): ModelCharge | null {
  const outputTokens = input.outputTokens ?? limits.maxOutputTokens;
  const spent = input.taskUsed ?? { tokens: 0, estimatedUsd: 0 };
  if (outputTokens <= 0 || outputTokens > limits.maxOutputTokens || !tokens(spent.tokens) || !usd(spent.estimatedUsd)) return null;
  const charge = estimateModelCharge({ inputTokens: input.inputTokens, outputTokens }, rates);
  return charge.tokens > limits.maxRequestTokens || charge.estimatedUsd > limits.maxRequestUsd
    || charge.tokens + spent.tokens > limits.maxTaskTokens || charge.estimatedUsd + spent.estimatedUsd > limits.maxTaskUsd ? null : charge;
}

/** The implementation must atomically enforce account, provider, model and task caps across workers.
 * Reuse idempotencyKey for the same paid attempt. Reserve again before a different provider attempt. */
export interface ModelBudgetLedger {
  reserve(input: Readonly<{ idempotencyKey: string; taskId: string; actorId: string;
    provider: ModelProvider; modelId: string; charge: ModelCharge; limits: ModelBudgetLimits }>,
    signal: AbortSignal): Promise<{ allowed: true; reservationId: string } | { allowed: false; reason: string }>;
  settle(input: Readonly<{ reservationId: string } & (
    { status: 'not_sent' | 'usage_unknown' } | { status: 'reported'; usage: ModelUsage }
  )>, signal: AbortSignal): Promise<void>;
}
