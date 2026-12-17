import { REGISTERED_AGENT_TOOL_NAMES } from '../agent/toolRegistry';
import { COLLIERS_AI_TOOL_NAMES } from '@/src/features/colliers-ai/tool-labels';
import { environmentModels } from '@/src/lib/shared-intelligence/models/environment';
import { deepDeploymentTimeout, deploymentLimits } from './config';

export const GOVERNABLE_TOOL_NAMES = new Set<string>([
  ...REGISTERED_AGENT_TOOL_NAMES,
  ...COLLIERS_AI_TOOL_NAMES,
]);
/** Exact deployed identities and existing planning upper rates. No discovery or paid probe. */
export function environmentControl(env: NodeJS.ProcessEnv = process.env) {
  let hard: ReturnType<typeof deploymentLimits> | null = null;
  try { hard = deploymentLimits(env); } catch { /* Keep emergency management available; never fabricate valid hard limits. */ }
  const models = environmentModels(env);
  return {
    models,
    tools: [...GOVERNABLE_TOOL_NAMES].sort(),
    limits: hard && { ...hard, deepTimeoutMs: deepDeploymentTimeout(env, hard) },
    invalid: hard === null,
    providers: {
      deepseek: { credentials: !!env.DEEPSEEK_API_KEY?.trim(), enabled: !!env.DEEPSEEK_API_KEY?.trim() },
      openai: { credentials: !!env.OPENAI_API_KEY?.trim(), enabled: env.AI_OPENAI_ENABLED === 'true' },
    },
    fallback: env.AI_MODEL_FALLBACK_ENABLED === 'true',
  };
}
