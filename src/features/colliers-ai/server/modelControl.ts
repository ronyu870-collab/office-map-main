import { nativeJsonFormat } from '@/src/lib/shared-intelligence/models/structuredJson';
import 'server-only';
import { evaluatePermission } from '@/src/lib/permissions';
import { emergencyPaused, resolvePermissionContext, runtimePermissionSchema } from '@/src/lib/permissions/server';
import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import type { VerifiedQueryIdentity } from '@/src/lib/business-core';
import { controlConfigSchema, modelSchema, type RequestLimits } from '@/src/lib/intelligence/control/config';
import { estimateModelCharge, resolveModelRoute, type DataClassification, type ModelCharge, type ModelUsage } from '@/src/lib/shared-intelligence/models';
import { DEEPSEEK_FLASH_MODELS, DEEPSEEK_PRO_MODEL, DEEPSEEK_PRO_PEAK_RATES, deepSeekModelForMode, environmentModels } from '@/src/lib/shared-intelligence/models/environment';
import { modelTarget } from '@/src/lib/shared-intelligence/models/registry';
import { resolveSdkModel } from '@/src/lib/shared-intelligence/models/sdk';
import type { routeComplexity } from './complexityRouter.mjs';
import { ColliersError } from './errors';
import type { VisionReadiness } from '@/src/lib/intelligence/control/visionReadiness';

const runtimeSchema = z.object({
  permission_context: runtimePermissionSchema.optional(),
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
const BRIEF_IMAGE_OUTPUT_TOKENS = 1200;
const IMAGE_TOKEN_ESTIMATE = 2000;
const MIN_IMAGE_REQUEST_INPUT_TOKENS = IMAGE_TOKEN_ESTIMATE + 512;

function requestBudgetLimits(policy: RequestLimits, maxSteps: number) {
  return { maxRequestTokens: policy.tokens, maxRequestUsd: policy.usd,
    maxTaskTokens: policy.tokens * Math.min(maxSteps, 4), maxTaskUsd: policy.usd, maxOutputTokens: policy.outputTokens };
}

function visionRouteInput(control: Control, actorId: string, dataClassification: DataClassification) {
  if (emergencyPaused() || control.paused || control.permission_context?.budgetExhausted) throw new ColliersError('POLICY_DENIED');
  const { professional, quick } = control.config?.modes ?? {};
  if (control.version && !professional) throw new ColliersError('SERVICE_UNAVAILABLE');
  const policy = professional?.limits;
  const limits = { ...(policy && requestBudgetLimits(policy, 1)),
    maxOutputTokens: Math.min(policy?.outputTokens ?? Infinity, BRIEF_IMAGE_OUTPUT_TOKENS) };
  const budget = { inputTokens: MIN_IMAGE_REQUEST_INPUT_TOKENS, limits };
  const models = control.version ? (control.models ?? []).filter(model => model.verification === 'verified' && model.verifiedAt)
    : environmentModels();
  const visionModels = models.filter(model => model.vision === true && model.model !== DEEPSEEK_PRO_MODEL);
  const preference = (model: (typeof visionModels)[number]) => Number(model.provider === 'deepseek'
    && DEEPSEEK_FLASH_MODELS.includes(model.model)) * 2 + Number(model.id === quick?.model);
  let failure: 'SERVICE_UNAVAILABLE' | 'POLICY_DENIED' | 'BUDGET_EXCEEDED' = 'SERVICE_UNAVAILABLE';
  for (const model of visionModels.sort((a, b) => preference(b) - preference(a))) {
    if (!model.enabled) {
      if (failure === 'SERVICE_UNAVAILABLE') failure = 'POLICY_DENIED';
      continue;
    }
    const route = { role: 'vision.document' as const, actor: { id: actorId }, dataClassification, reasoningEffort: undefined,
      overrideConfig: { liveControl: control, primary: { provider: model.provider, modelId: model.model },
        registeredModels: control.version ? [model] : undefined } };
    const result = resolveModelRoute({ ...route, budget });
    if (result.ok) return { route, policy, budget };
    if (result.code === 'BUDGET_EXCEEDED' || result.code === 'POLICY_DENIED' && failure === 'SERVICE_UNAVAILABLE') failure = result.code;
  }
  throw new ColliersError(failure);
}

function routeInput(control: Control, actorId: string, dataClassification: DataClassification,
  complexity?: ReturnType<typeof routeComplexity>, workload?: 'pitch-writing' | 'lease-extraction') {
  const pitchWriting = workload === 'pitch-writing';
  const leaseExtraction = workload === 'lease-extraction';
  const role = 'chat.agent' as const;
  const base = { actor: { id: actorId }, role, dataClassification };
  const { professional, deep, quick } = control.config?.modes ?? {};
  const environment = modelTarget(role, false, undefined, process.env);
  const deepModel = control.models?.find(model => model.id === deep?.model);
  if (complexity?.mode === 'deep') {
    const registered = deepModel?.reasoning === true && deepModel.continuation
      && (!pitchWriting || deepModel.provider === 'deepseek' && deepModel.model === DEEPSEEK_PRO_MODEL) ? deepModel : undefined;
    const environmentPro = !control.version && environment?.provider === 'deepseek'
      && deepSeekModelForMode('deep').model === DEEPSEEK_PRO_MODEL;
    const primary = registered ? { provider: registered.provider, modelId: registered.model }
      : environmentPro ? { provider: 'deepseek' as const, modelId: DEEPSEEK_PRO_MODEL } : undefined;
    const priced = registered?.provider === 'deepseek' && registered.model === DEEPSEEK_PRO_MODEL ? {
      ...registered, inputRate: Math.max(registered.inputRate, DEEPSEEK_PRO_PEAK_RATES.input),
      outputRate: Math.max(registered.outputRate, DEEPSEEK_PRO_PEAK_RATES.output),
    } : registered;
    const route = { ...base, reasoningEffort: complexity.reasoningEffort,
      overrideConfig: { liveControl: control, primary, registeredModels: priced && [priced] } };
    if (primary && resolveModelRoute(route).ok) {
      // Chat uses the approved deep budget. Keep the separate pitch-writing policy intact.
      const policy = !pitchWriting && registered ? deep?.limits
        : professional && deep && registered ? {
          tokens: Math.min(professional.limits.tokens, deep.limits.tokens), usd: Math.min(professional.limits.usd, deep.limits.usd),
          outputTokens: Math.min(professional.limits.outputTokens, deep.limits.outputTokens), timeoutMs: deep.limits.timeoutMs,
          attempts: Math.min(professional.limits.attempts, deep.limits.attempts), tools: Math.min(professional.limits.tools, deep.limits.tools),
        } : professional?.limits;
      return { route, policy };
    }
  }
  const professionalModel = control.models?.find(model => model.id === professional?.model);
  const quickLookup = !leaseExtraction && !pitchWriting && (!complexity || complexity.mode === 'fast');
  const chosen = quickLookup && quick ? control.models?.find(model => model.id === quick.model) : professionalModel;
  if (control.version && (!chosen || !professional)) throw new ColliersError('SERVICE_UNAVAILABLE');
  const primary = chosen ? { provider: chosen.provider, modelId: chosen.model }
    : leaseExtraction && environment?.provider === 'deepseek' && !environment.modelId
      ? { provider: 'deepseek' as const, modelId: process.env.DEEPSEEK_CHAT_MODEL_PROFESSIONAL?.trim() || DEEPSEEK_PRO_MODEL }
    : quickLookup && environment?.provider === 'deepseek' && !environment.modelId
      ? { provider: 'deepseek' as const, modelId: deepSeekModelForMode('quick').model } : undefined;
  const reasoningEffort = complexity?.mode === 'deep' ? 'low' : complexity?.mode === 'slow' ? complexity.reasoningEffort : undefined;
  return { route: { ...base, reasoningEffort,
    overrideConfig: { liveControl: control, primary, registeredModels: chosen && [chosen] } }, policy: quickLookup ? quick?.limits : professional?.limits } as const;
}

export function modelRoleSummary(control: Control, actorId: string) {
  try {
    const resolved = resolveModelRoute(routeInput(control, actorId, 'internal').route);
    return resolved.ok ? { role: resolved.route.role, available: true, provider: resolved.route.provider }
      : { role: 'chat.agent', available: false, reason: resolved.code };
  } catch (error) {
    if (!(error instanceof ColliersError)) throw error;
    return { role: 'chat.agent', available: false, reason: error.code };
  }
}

export function briefImageModelStatus(control: Control, actorId: string): VisionReadiness {
  try {
    visionRouteInput(control, actorId, 'internal');
    return 'ready';
  } catch (error) {
    if (!(error instanceof ColliersError)) throw error;
    if (error.code === 'POLICY_DENIED') return 'restricted';
    if (error.code === 'BUDGET_EXCEEDED') return 'budget';
    return 'not-configured';
  }
}

export function briefImageModelAvailable(control: Control, actorId: string) {
  return briefImageModelStatus(control, actorId) === 'ready';
}

export function modelReadinessSummary(control: Control, actorId: string) {
  function route(complexity?: Parameters<typeof routeInput>[3]) {
    try {
      return resolveModelRoute(routeInput(control, actorId, 'internal', complexity).route);
    } catch (error) {
      if (!(error instanceof ColliersError)) throw error;
      return null;
    }
  }
  const chat = route();
  const deep = route({ mode: 'deep', reasoningEffort: 'high' });
  const proReady = deep?.ok && deep.route.provider === 'deepseek' && deep.route.modelId === DEEPSEEK_PRO_MODEL;
  const configuredPro = control.version
    ? control.models?.some(model => model.id === control.config?.modes.deep.model
      && model.provider === 'deepseek' && model.model === DEEPSEEK_PRO_MODEL && model.reasoning && model.continuation)
    : deepSeekModelForMode('deep').model === DEEPSEEK_PRO_MODEL;
  return {
    chat: {
      tier: chat?.ok ? chat.route.provider === 'openai' ? 'openai'
        : DEEPSEEK_FLASH_MODELS.includes(chat.route.modelId) ? 'deepseek-flash' : 'deepseek'
        : 'disabled',
    },
    deep: {
      state: proReady ? 'ready' : chat?.ok ? 'fallback' : 'unavailable',
      reason: proReady ? null : control.paused ? 'paused' : configuredPro ? 'route-unavailable' : 'not-configured',
    },
    vision: briefImageModelStatus(control, actorId),
  } as const;
}

// A quantified match across a multi-MB payload can exhaust V8's regexp stack.
// Scan for invalid characters instead, preserving the same alphabet and padding rules.
function isInlineImage(url: string) {
  const header = /^data:image\/[\w.+-]+;base64,/i.exec(url);
  if (!header) return false;
  const end = url.length - (url.endsWith('==') ? 2 : url.endsWith('=') ? 1 : 0);
  return end > header[0].length && !/[^A-Za-z0-9+/]/.test(url.slice(header[0].length, end));
}

export function estimateRequestTokens(body: string) {
  let imageCount = 0;
  if (body.includes(';base64,')) {
    try {
      const parsed = JSON.parse(body);
      if (Array.isArray(parsed?.messages)) {
        for (const message of parsed.messages) {
          if (!Array.isArray(message?.content)) continue;
          for (const part of message.content) {
            const url = part?.image_url?.url;
            if (part?.type === 'image_url' && typeof url === 'string' && isInlineImage(url)) {
              imageCount++;
              part.image_url.url = '';
            }
          }
        }
      }
      if (imageCount) body = JSON.stringify(parsed);
    } catch {
      imageCount = 0;
    }
  }
  let nonCjkBytes = Buffer.byteLength(body, 'utf8');
  let cjkCharacters = 0;
  for (const [run] of body.matchAll(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Bopomofo}]+/gu)) {
    nonCjkBytes -= Buffer.byteLength(run, 'utf8');
    cjkCharacters += Array.from(run).length;
  }
  return cjkCharacters + Math.ceil(nonCjkBytes / 3) + 256 + imageCount * IMAGE_TOKEN_ESTIMATE;
}

export function controlledSdkModel(input: {
  client: SupabaseClient; identity: VerifiedQueryIdentity; requestId: string; classification: DataClassification;
  checkKnowledgeDisclosure?: (signal: AbortSignal, destination: { provider: 'deepseek' | 'openai'; modelId: string }) => Promise<void>;
  control: Control; signal: AbortSignal; checkAuthority: (signal: AbortSignal) => Promise<unknown>;
  complexity?: ReturnType<typeof routeComplexity>;
  workload?: 'pitch-writing' | 'lease-extraction';
  pitchPermissionRevision?: string;
  visionOnly?: boolean;
  nativeJson?: boolean;
}) {
  const { client, identity, control, requestId } = input;
  const assertModelPermission = (state: Control) => {
    if (emergencyPaused() || !state.permission_context || state.paused) throw new ColliersError('POLICY_DENIED');
    const permissions = resolvePermissionContext(state.permission_context, identity.actorId !== identity.effectiveUserId);
    if (permissions.budgetExhausted) throw new ColliersError('BUDGET_EXCEEDED');
    if (!evaluatePermission(permissions, input.workload === 'pitch-writing' ? 'ppt_model' : 'ai_model')) {
      throw new ColliersError('POLICY_DENIED');
    }
  };
  assertModelPermission(control);
  const prepared = input.visionOnly ? visionRouteInput(control, identity.actorId, input.classification)
    : routeInput(control, identity.actorId, input.classification, input.complexity, input.workload);
  const { route, policy } = prepared;
  const maxSteps = input.visionOnly ? 1 : Math.min(policy?.attempts ?? 10, 10);
  const budget = 'budget' in prepared ? prepared.budget : { inputTokens: 0, limits: policy && requestBudgetLimits(policy, maxSteps) };
  let attempt = 0;
  let pending: { attempt: number; reserved: ModelCharge; sent: boolean } | undefined;
  let taskUsed: ModelCharge = { tokens: 0, estimatedUsd: 0 };
  const rpc = async (action: 'reserve' | 'settle', payload: object, signal: AbortSignal) => {
    const { data, error } = await client.rpc(input.workload === 'pitch-writing' ? 'pitch_model_budget' : 'ai_model_budget', { p_actor: identity.actorId, p_session: identity.sessionId,
      p_request_id: requestId, p_action: action, p_input: payload }).abortSignal(AbortSignal.any([signal, AbortSignal.timeout(10000)]));
    if (error || data?.allowed !== true) {
      signal.throwIfAborted();
      throw new ColliersError('BUDGET_EXCEEDED');
    }
  };
  const { workload } = input;
  const deepMode = input.complexity?.mode === 'deep';
  const sdk = resolveSdkModel({ ...route, workload, budget, deepMode }, async (url, init) => {
    const signal = AbortSignal.any([input.signal, ...(init?.signal ? [init.signal] : [])]);
    signal.throwIfAborted();
    if (pending || attempt >= maxSteps || typeof init?.body !== 'string') throw new ColliersError('BUDGET_EXCEEDED');
    const [live] = await Promise.all([readModelControl(client, identity, signal), input.checkAuthority(signal)]);
    assertModelPermission(live);
    if (live.version !== control.version) throw new ColliersError('POLICY_DENIED');
    if (!sdk.ok) throw new ColliersError('POLICY_DENIED');
    const currentRoute = input.visionOnly ? visionRouteInput(live, identity.actorId, input.classification).route
      : routeInput(live, identity.actorId, input.classification, input.complexity, workload).route;
    const body = input.nativeJson
      ? JSON.stringify({ ...JSON.parse(init.body), response_format: nativeJsonFormat(sdk.route.provider) })
      : init.body;
    const estimatedTokens = estimateRequestTokens(body);
    const admission = resolveModelRoute({ ...currentRoute, workload, deepMode,
      budget: { inputTokens: input.visionOnly ? Math.max(estimatedTokens, MIN_IMAGE_REQUEST_INPUT_TOKENS) : estimatedTokens,
        outputTokens: sdk.route.maxOutputTokens, limits: budget.limits, taskUsed } });
    if (!admission.ok || !admission.route.reservation) throw new ColliersError(admission.ok || admission.code === 'BUDGET_EXCEEDED'
      ? 'BUDGET_EXCEEDED' : 'POLICY_DENIED');
    if (admission.route.provider !== sdk.route.provider || admission.route.modelId !== sdk.route.modelId
      || admission.route.registrationId !== sdk.route.registrationId || currentRoute.reasoningEffort !== route.reasoningEffort) throw new ColliersError('POLICY_DENIED');
    const reserved = admission.route.reservation;
    await rpc('reserve', { attempt: ++attempt, provider: admission.route.provider, modelId: admission.route.registrationId,
      configurationVersion: live.version, reserveUsd: reserved.estimatedUsd,
      ...(workload === 'pitch-writing' && { permissionRevision: input.pitchPermissionRevision }) }, signal);
    // Record an acknowledged debit even if the request was cancelled while it was being reserved.
    pending = { attempt, reserved, sent: false };
    signal.throwIfAborted();
    // The request body may carry tool results from multiple steps. Check their
    // live versions and disclosure policies against the admitted destination.
    await input.checkKnowledgeDisclosure?.(signal, admission.route);
    signal.throwIfAborted();
    if (emergencyPaused()) throw new ColliersError('POLICY_DENIED');
    pending.sent = true;
    return fetch(url, { ...init, body, signal });
  });
  if (!sdk.ok) throw new ColliersError(sdk.code === 'POLICY_DENIED' || sdk.code === 'BUDGET_EXCEEDED' ? sdk.code : 'SERVICE_UNAVAILABLE');
  return {
    estimatedUsd: () => taskUsed.estimatedUsd,
    model: sdk.model, destination: sdk.route, maxOutputTokens: sdk.route.maxOutputTokens, providerOptions: sdk.providerOptions,
    timeout: Math.min(sdk.route.timeoutMs, policy?.timeoutMs ?? Infinity),
    maxSteps,
    maxTools: policy?.tools ?? 24,
    async settle(usage?: ModelUsage) {
      if (!pending) return;
      const cost = !pending.sent ? { tokens: 0, estimatedUsd: 0 } : usage ? estimateModelCharge(usage, sdk.route.rates) : pending.reserved;
      await rpc('settle', {
        attempt: pending.attempt,
        usageStatus: !pending.sent ? 'not_sent' : usage ? 'provider_reported' : 'unknown_reserved',
        estimateUsd: cost.estimatedUsd,
        ...(pending.sent && usage ? { inputTokens: usage.inputTokens, outputTokens: usage.outputTokens } : {}),
      }, AbortSignal.timeout(8000));
      taskUsed = { tokens: taskUsed.tokens + cost.tokens, estimatedUsd: taskUsed.estimatedUsd + cost.estimatedUsd };
      pending = undefined;
    },
  };
}
