import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import type { VerifiedQueryIdentity } from '@/src/lib/business-core';
import { controlConfigSchema, modelSchema } from '@/src/lib/intelligence/control/config';
import { estimateModelCharge, resolveModelRoute, type DataClassification, type ModelCharge, type ModelUsage } from '@/src/lib/shared-intelligence/models';
import { resolveSdkModel } from '@/src/lib/shared-intelligence/models/sdk';
import type { routeComplexity } from './complexityRouter.mjs';
import { ColliersError } from './errors';

const runtimeSchema = z.object({
  allowed: z.literal(true), version: z.uuid().nullable(), revision: z.uuid(), paused: z.boolean(),
  disabledProviders: z.array(z.enum(['openai', 'deepseek'])), disabledModels: z.array(z.string()),
  config: controlConfigSchema.nullable(), models: z.array(modelSchema).nullable(),
});

export async function readModelControl(client: SupabaseClient, identity: VerifiedQueryIdentity, signal: AbortSignal) {
  const { data, error } = await client.rpc('ai_control_runtime', { p_actor: identity.actorId, p_session: identity.sessionId }).abortSignal(signal);
  signal.throwIfAborted();
  if (data?.allowed === false) throw new ColliersError('FORBIDDEN');
  const parsed = runtimeSchema.safeParse(data);
  if (error || !parsed.success) throw new ColliersError('SERVICE_UNAVAILABLE');
  return parsed.data;
}
type Control = Awaited<ReturnType<typeof readModelControl>>;

function routeInput(control: Control, actorId: string, dataClassification: DataClassification) {
  const policy = control.config?.modes.professional;
  const chosen = control.models?.find(model => model.id === policy?.model);
  if (control.version && (!chosen || !policy)) throw new ColliersError('SERVICE_UNAVAILABLE');
  return {
    actor: { id: actorId }, role: 'chat.agent', dataClassification,
    overrideConfig: { liveControl: control, ...(chosen && {
      primary: { provider: chosen.provider, modelId: chosen.model }, registeredModels: control.models ?? [],
    }) },
  } as const;
}

export function modelRoleSummary(control: Control, actorId: string) {
  const resolved = resolveModelRoute(routeInput(control, actorId, 'internal'));
  return resolved.ok ? { role: resolved.route.role, available: true, provider: resolved.route.provider }
    : { role: 'chat.agent', available: false, reason: resolved.code };
}

export function estimateRequestTokens(body: string) {
  let nonCjkBytes = Buffer.byteLength(body, 'utf8');
  let cjkCharacters = 0;
  for (const [run] of body.matchAll(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Bopomofo}]+/gu)) {
    nonCjkBytes -= Buffer.byteLength(run, 'utf8');
    cjkCharacters += Array.from(run).length;
  }
  return cjkCharacters + Math.ceil(nonCjkBytes / 3) + 256;
}

export function controlledSdkModel(input: {
  client: SupabaseClient; identity: VerifiedQueryIdentity; requestId: string; classification: DataClassification;
  checkKnowledgeDisclosure?: (signal: AbortSignal, destination: { provider: 'deepseek' | 'openai'; modelId: string }) => Promise<void>;
  control: Control; signal: AbortSignal; checkAuthority: (signal: AbortSignal) => Promise<unknown>;
  complexity?: ReturnType<typeof routeComplexity>;
  workload?: 'pitch-writing';
}) {
  const { client, identity, control, requestId } = input;
  const policy = control.config?.modes.professional.limits;
  const limits = policy && { maxRequestTokens: policy.tokens, maxRequestUsd: policy.usd,
    maxTaskTokens: policy.tokens * Math.max(1, Math.min(policy.attempts, 4)),
    maxTaskUsd: policy.usd, maxOutputTokens: policy.outputTokens };
  let attempt = 0;
  let pending: { attempt: number; reserved: ModelCharge; sent: boolean } | undefined;
  let taskUsed: ModelCharge = { tokens: 0, estimatedUsd: 0 };
  const rpc = async (action: 'reserve' | 'settle', payload: object, signal: AbortSignal) => {
    const { data, error } = await client.rpc('ai_model_budget', { p_actor: identity.actorId, p_session: identity.sessionId,
      p_request_id: requestId, p_action: action, p_input: payload }).abortSignal(AbortSignal.any([signal, AbortSignal.timeout(4500)]));
    signal.throwIfAborted();
    if (error || data?.allowed !== true) throw new ColliersError('BUDGET_EXCEEDED');
  };
  const reasoningEffort = input.complexity?.mode === 'slow' ? input.complexity.reasoningEffort : undefined;
  const { workload } = input;
  const route = { ...routeInput(control, identity.actorId, input.classification), reasoningEffort, workload };
  const sdk = resolveSdkModel({ ...route, budget: { inputTokens: 0, limits } }, async (url, init) => {
    const signal = AbortSignal.any([input.signal, ...(init?.signal ? [init.signal] : [])]);
    signal.throwIfAborted();
    if (pending || attempt >= Math.min(policy?.attempts ?? 10, 10) || typeof init?.body !== 'string') throw new ColliersError('BUDGET_EXCEEDED');
    const [live] = await Promise.all([readModelControl(client, identity, signal), input.checkAuthority(signal)]);
    if (live.version !== control.version) throw new ColliersError('POLICY_DENIED');
    if (!sdk.ok) throw new ColliersError('POLICY_DENIED');
    const admission = resolveModelRoute({ ...routeInput(live, identity.actorId, input.classification), reasoningEffort, workload,
      budget: { inputTokens: estimateRequestTokens(init.body), outputTokens: sdk.route.maxOutputTokens, limits, taskUsed } });
    if (!admission.ok || !admission.route.reservation) throw new ColliersError(admission.ok || admission.code === 'BUDGET_EXCEEDED'
      ? 'BUDGET_EXCEEDED' : 'POLICY_DENIED');
    if (admission.route.provider !== sdk.route.provider || admission.route.modelId !== sdk.route.modelId) throw new ColliersError('POLICY_DENIED');
    const reserved = admission.route.reservation;
    await rpc('reserve', { attempt: ++attempt, provider: admission.route.provider, modelId: admission.route.registrationId,
      configurationVersion: live.version, reserveUsd: reserved.estimatedUsd }, signal);
    pending = { attempt, reserved, sent: false };
    await input.checkKnowledgeDisclosure?.(signal, admission.route);
    signal.throwIfAborted();
    pending.sent = true;
    return fetch(url, { ...init, signal });
  });
  if (!sdk.ok) throw new ColliersError(sdk.code === 'POLICY_DENIED' || sdk.code === 'BUDGET_EXCEEDED' ? sdk.code : 'SERVICE_UNAVAILABLE');
  return {
    model: sdk.model, destination: sdk.route, maxOutputTokens: sdk.route.maxOutputTokens, providerOptions: sdk.providerOptions,
    timeout: Math.min(sdk.route.timeoutMs, policy?.timeoutMs ?? Infinity),
    maxSteps: Math.min(policy?.attempts ?? 10, 10),
    maxTools: policy?.tools ?? 24,
    async settle(usage?: ModelUsage) {
      if (!pending) return;
      const cost = !pending.sent ? { tokens: 0, estimatedUsd: 0 } : usage ? estimateModelCharge(usage, sdk.route.rates) : pending.reserved;
      await rpc('settle', { attempt: pending.attempt, usageStatus: !pending.sent ? 'not_sent' : usage ? 'provider_reported' : 'unknown_reserved',
        estimateUsd: cost.estimatedUsd }, AbortSignal.timeout(5000));
      taskUsed = { tokens: taskUsed.tokens + cost.tokens, estimatedUsd: taskUsed.estimatedUsd + cost.estimatedUsd };
      pending = undefined;
    },
  };
}
