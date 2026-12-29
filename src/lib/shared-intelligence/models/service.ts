import 'server-only';
import { deepDeploymentTimeout, SLOW_CHAT_OUTPUT_TOKENS, SLOW_CHAT_TIMEOUT_MS } from '../../intelligence/control/config';
import { assessModelBudget, modelBudgetLimits, type ModelBudgetInput } from './budget';
import { DATA_CLASSIFICATIONS, mayDiscloseToModel, type ConfidentialDisclosureApproval, type DataClassification, type ModelActor } from './policy';
import { configuredModel, modelTarget, targetModelId, type RoleRoutingConfig } from './registry';
import { modelRoles, type ModelRole } from './roles';

export type ModelRouteFailure = 'POLICY_DENIED' | 'PROVIDER_UNCONFIGURED' | 'BUDGET_EXCEEDED' | 'CAPABILITY_MISMATCH';
const failure = (code: ModelRouteFailure) => ({ ok: false, code }) as const;

export type ResolveModelRouteInput = Readonly<{
  role: ModelRole;
  actor: ModelActor;
  dataClassification: DataClassification;
  disclosureApproval?: ConfidentialDisclosureApproval;
  externalModelForbidden?: boolean;
  overrideConfig?: RoleRoutingConfig;
  attempt?: 'primary' | 'fallback';
  budget?: ModelBudgetInput;
  reasoningEffort?: 'low' | 'high';
  workload?: 'pitch-writing' | 'lease-extraction';
  deepMode?: boolean;
}>;

/** Resolve on the server for each attempt. Execution must admit/reserve before any provider call. */
export function resolveModelRoute(input: ResolveModelRouteInput, env: NodeJS.ProcessEnv = process.env) {
  const { role, actor, dataClassification, disclosureApproval, externalModelForbidden, overrideConfig, budget } = input;
  if (!Object.hasOwn(modelRoles, role)) return failure('CAPABILITY_MISMATCH');
  if (externalModelForbidden || overrideConfig?.liveControl?.paused || !actor.id.trim()
    || !DATA_CLASSIFICATIONS.includes(dataClassification) || dataClassification === 'restricted') return failure('POLICY_DENIED');
  const target = modelTarget(role, input.attempt === 'fallback', overrideConfig, env);
  if (!target || target.provider !== 'deepseek' && target.provider !== 'openai') return failure('PROVIDER_UNCONFIGURED');
  const { provider } = target;
  const modelId = targetModelId(target, role, env);
  if (overrideConfig?.liveControl?.disabledProviders.includes(provider) || overrideConfig?.liveControl?.disabledModels.includes(modelId)
    || !mayDiscloseToModel({ actor, role, dataClassification, provider, modelId, approval: disclosureApproval, now: Date.now() }, env)) {
    return failure('POLICY_DENIED');
  }
  const settings = configuredModel(provider, modelId, overrideConfig, env);
  if (!settings) return failure('PROVIDER_UNCONFIGURED');
  if (overrideConfig?.liveControl?.disabledModels.includes(settings.registrationId)) return failure('POLICY_DENIED');
  const roleProfile = modelRoles[role];
  if (roleProfile.supportsTools && !settings.capabilities.supportsTools
    || roleProfile.supportsStructuredOutput && !settings.capabilities.supportsStructuredOutput
    || roleProfile.supportsVision && !settings.capabilities.supportsVision) return failure('CAPABILITY_MISMATCH');
  try {
    const deepChat = role === 'chat.agent' && !!input.reasoningEffort && provider === 'deepseek';
    const pitchWriting = role === 'chat.agent' && input.workload === 'pitch-writing';
    const deepWriting = roleProfile.mode === 'deep' || (role === 'chat.agent' && !!input.deepMode && provider === 'deepseek');
    const outputLimit = deepWriting || deepChat || pitchWriting ? SLOW_CHAT_OUTPUT_TOKENS
      : role === 'chat.agent' && input.workload === 'lease-extraction' ? 6144 : roleProfile.defaultMaxOutputTokens;
    const { timeoutMs: deploymentTimeoutMs, ...limits } = modelBudgetLimits(outputLimit, settings.outputLimit, budget?.limits, env);
    const timeoutMs = role === 'pitch.slide' ? Math.min(deploymentTimeoutMs, 45_000)
      : deepWriting ? deepDeploymentTimeout(env, { timeoutMs: deploymentTimeoutMs })
      : Math.min(deploymentTimeoutMs, SLOW_CHAT_TIMEOUT_MS);
    const maxOutputTokens = budget?.outputTokens ?? limits.maxOutputTokens;
    const reservation = budget ? assessModelBudget(budget, limits, settings.rates) : null;
    if (maxOutputTokens <= 0 || budget && (!reservation || settings.contextLimit !== null && reservation.tokens > settings.contextLimit)) {
      return failure('BUDGET_EXCEEDED');
    }
    return { ok: true, route: { ...settings, role, maxOutputTokens, timeoutMs, maxRetries: 0, limits, reservation } } as const;
  } catch {
    return failure('BUDGET_EXCEEDED');
  }
}
