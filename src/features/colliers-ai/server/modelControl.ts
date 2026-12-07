import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import type { VerifiedQueryIdentity } from '@/src/lib/business-core';
import { controlConfigSchema, modelSchema, type RequestLimits } from '@/src/lib/intelligence/control/config';
import { estimateModelCharge, resolveModelRoute, type DataClassification, type ModelCharge, type ModelUsage } from '@/src/lib/shared-intelligence/models';
import { DEEPSEEK_PRO_MODEL, DEEPSEEK_PRO_PEAK_RATES, DEFAULT_AGENT_MODEL } from '@/src/lib/shared-intelligence/models/environment';
import { modelTarget, targetModelId } from '@/src/lib/shared-intelligence/models/registry';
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

function routeInput(control: Control, actorId: string, dataClassification: DataClassification,
  complexity?: ReturnType<typeof routeComplexity>) {
  const role = 'chat.agent' as const;
  const base = { actor: { id: actorId }, role, dataClassification };
  const { professional, deep, quick } = control.config?.modes ?? {};
  const environment = modelTarget(role, false, undefined, process.env);
  const deepModel = control.models?.find(model => model.id === deep?.model);
  if (complexity?.mode === 'deep') {
    const registered = deepModel?.reasoning === true && deepModel.continuation ? deepModel : undefined;
    const environmentPro = !control.version && environment?.provider === 'deepseek'
      && process.env.DEEPSEEK_CHAT_MODEL_DEEP?.trim() === DEEPSEEK_PRO_MODEL;
    const primary = registered ? { provider: registered.provider, modelId: registered.model }
      : environmentPro ? { provider: 'deepseek' as const, modelId: DEEPSEEK_PRO_MODEL } : undefined;
    const priced = registered?.provider === 'deepseek' && registered.model === DEEPSEEK_PRO_MODEL ? {
      ...registered, inputRate: Math.max(registered.inputRate, DEEPSEEK_PRO_PEAK_RATES.input),
      outputRate: Math.max(registered.outputRate, DEEPSEEK_PRO_PEAK_RATES.output),
    } : registered;
    const route = { ...base, reasoningEffort: complexity.reasoningEffort,
      overrideConfig: { liveControl: control, primary, registeredModels: priced && [priced] } };
    if (primary && resolveModelRoute(route).ok) {
      // Apply tighter deep settings while retaining the existing chat caps.
      const limits: RequestLimits | undefined = professional && deep && registered
        ? { tokens: Math.min(professional.limits.tokens, deep.limits.tokens), usd: Math.min(professional.limits.usd, deep.limits.usd),
          outputTokens: Math.min(professional.limits.outputTokens, deep.limits.outputTokens), timeoutMs: Math.min(professional.limits.timeoutMs, deep.limits.timeoutMs),
          attempts: Math.min(professional.limits.attempts, deep.limits.attempts), tools: Math.min(professional.limits.tools, deep.limits.tools) }
        : professional?.limits;
      return { route, limits };
    }
  }
  const professionalModel = control.models?.find(model => model.id === professional?.model);
  const chosen = professionalModel?.model === DEEPSEEK_PRO_MODEL
    ? control.models?.find(model => model.id === quick?.model && model.provider === 'deepseek' && model.model !== DEEPSEEK_PRO_MODEL)
    : professionalModel;
  if (control.version && (!chosen || !professional)) throw new ColliersError('SERVICE_UNAVAILABLE');
  const environmentPro = environment?.provider === 'deepseek' && targetModelId(environment, role, process.env) === DEEPSEEK_PRO_MODEL;
  const primary = chosen ? { provider: chosen.provider, modelId: chosen.model }
    : environmentPro ? { provider: 'deepseek' as const, modelId: DEFAULT_AGENT_MODEL } : undefined;
  const reasoningEffort = complexity?.mode === 'deep' ? 'low' : complexity?.mode === 'slow' ? complexity.reasoningEffort : undefined;
  return { route: { ...base, reasoningEffort,
    overrideConfig: { liveControl: control, primary, registeredModels: chosen && [chosen] } }, limits: professional?.limits } as const;
}

export function modelRoleSummary(control: Control, actorId: string) {
  const resolved = resolveModelRoute(routeInput(control, actorId, 'internal').route);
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
  const { route, limits: policy } = routeInput(control, identity.actorId, input.classification, input.complexity);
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
  const { workload } = input;
  const sdk = resolveSdkModel({ ...route, workload, budget: { inputTokens: 0, limits } }, async (url, init) => {
    const signal = AbortSignal.any([input.signal, ...(init?.signal ? [init.signal] : [])]);
    signal.throwIfAborted();
    if (pending || attempt >= Math.min(policy?.attempts ?? 10, 10) || typeof init?.body !== 'string') throw new ColliersError('BUDGET_EXCEEDED');
    const [live] = await Promise.all([readModelControl(client, identity, signal), input.checkAuthority(signal)]);
    if (live.version !== control.version) throw new ColliersError('POLICY_DENIED');
    if (!sdk.ok) throw new ColliersError('POLICY_DENIED');
    const currentRoute = routeInput(live, identity.actorId, input.classification, input.complexity).route;
    const admission = resolveModelRoute({ ...currentRoute, workload,
      budget: { inputTokens: estimateRequestTokens(init.body), outputTokens: sdk.route.maxOutputTokens, limits, taskUsed } });
    if (!admission.ok || !admission.route.reservation) throw new ColliersError(admission.ok || admission.code === 'BUDGET_EXCEEDED'
      ? 'BUDGET_EXCEEDED' : 'POLICY_DENIED');
    if (admission.route.provider !== sdk.route.provider || admission.route.modelId !== sdk.route.modelId
      || admission.route.registrationId !== sdk.route.registrationId || currentRoute.reasoningEffort !== route.reasoningEffort) throw new ColliersError('POLICY_DENIED');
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
