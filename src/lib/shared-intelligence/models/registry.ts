import 'server-only';
import { deepSeekModelForMode } from '../../intelligence/agent/modelProvider';
import { modelSchema, type LiveControl, type RegisteredModel } from '../../intelligence/control/config';
import { environmentControl } from '../../intelligence/control/environment';
import type { ModelProvider } from './policy';
import { modelRoles, type ModelRole } from './roles';

export type ModelTarget = Readonly<{ provider: ModelProvider; modelId?: string }>;
export type VerifiedRoleModel = RegisteredModel & { vision?: boolean };
/** Trusted runtime configuration. A role override can select a model, never issue a disclosure grant. */
export type RoleRoutingConfig = Readonly<{
  primary?: ModelTarget;
  fallback?: ModelTarget;
  registeredModels?: readonly VerifiedRoleModel[];
  liveControl?: LiveControl;
}>;

export function modelTarget(role: ModelRole, fallback: boolean, config: RoleRoutingConfig | undefined, env: NodeJS.ProcessEnv): ModelTarget | null {
  const mode = modelRoles[role].mode.toUpperCase();
  if (fallback && env.AI_MODEL_FALLBACK_ENABLED !== 'true') return null;
  const primary = config?.primary ?? (() => {
    const variable = 'V2_MODEL_ROLE_' + role.replaceAll('.', '_').toUpperCase();
    const value = env[variable]?.trim();
    if (!value && env[variable] !== undefined) return null;
    const [provider, modelId, ...extra] = value?.split(':') ?? [env['AI_PROVIDER_' + mode] ?? 'deepseek'];
    if (provider !== 'deepseek' && provider !== 'openai' || extra.length || modelId === '') return null;
    return { provider, modelId };
  })();
  if (!primary || !fallback) return primary;
  const secondary = config?.fallback ?? { provider: primary.provider === 'deepseek' ? 'openai' : 'deepseek' };
  return secondary.provider === primary.provider ? null : secondary;
}

export function targetModelId(target: ModelTarget, role: ModelRole, env: NodeJS.ProcessEnv) {
  const mode = modelRoles[role].mode;
  return target.modelId ?? (target.provider === 'deepseek' ? deepSeekModelForMode(mode, env).model
    : env['OPENAI_AGENT_MODEL_' + mode.toUpperCase()]?.trim() || env.OPENAI_AGENT_MODEL?.trim() || '');
}

function deepSeekBaseUrl(env: NodeJS.ProcessEnv): string | null {
  try {
    const url = new URL(env.DEEPSEEK_API_BASE_URL?.trim() || 'https://api.deepseek.com');
    if (url.origin !== 'https://api.deepseek.com' || url.username || url.password || url.search || url.hash
      || !['/', '/v1', '/v1/'].includes(url.pathname)) return null;
    return url.href.replace(/\/$/, '');
  } catch {
    return null;
  }
}

export function configuredModel(provider: ModelProvider, modelId: string, config: RoleRoutingConfig | undefined, env: NodeJS.ProcessEnv) {
  const apiKeyEnv = provider === 'openai' ? 'OPENAI_API_KEY' : 'DEEPSEEK_API_KEY';
  const baseUrl = provider === 'openai' ? 'https://api.openai.com/v1' : deepSeekBaseUrl(env);
  if (!env[apiKeyEnv]?.trim() || !baseUrl || !modelId) return null;
  const registration = config?.registeredModels?.find(entry => entry.provider === provider && entry.model === modelId);
  if (!registration && provider === 'openai' && (!env.OPENAI_AGENT_INPUT_USD_PER_MILLION?.trim()
    || !env.OPENAI_AGENT_OUTPUT_USD_PER_MILLION?.trim())) return null;
  const parsed = registration && modelSchema.safeParse(Object.fromEntries(Object.entries(registration).filter(([key]) => key !== 'vision')));
  const model = registration
    ? parsed?.success && parsed.data.enabled && parsed.data.verification === 'verified' && parsed.data.verifiedAt ? parsed.data : null
    : environmentControl(env).models.find(entry => entry.provider === provider && entry.model === modelId);
  if (!model) return null;
  return {
    provider, modelId, registrationId: model.id, baseUrl, apiKeyEnv, contextLimit: model.contextLimit, outputLimit: model.outputLimit,
    capabilities: { supportsTools: model.tools, supportsStructuredOutput: model.structured, supportsVision: registration?.vision === true },
    rates: { inputUsdPerMillion: model.inputRate, outputUsdPerMillion: model.outputRate, basis: model.priceSource },
  } as const;
}
