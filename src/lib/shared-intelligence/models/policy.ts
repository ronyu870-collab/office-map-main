import type { ModelRole } from './roles';

export type ModelProvider = 'deepseek' | 'openai';
export const DATA_CLASSIFICATIONS = ['public', 'internal', 'confidential', 'restricted'] as const;
export type DataClassification = typeof DATA_CLASSIFICATIONS[number];
export type ModelActor = Readonly<{ id: string }>;
/** Issued by trusted server disclosure logic after checking the payload scope. */
export type ConfidentialDisclosureApproval = Readonly<{
  actorId: string;
  provider: ModelProvider;
  role: ModelRole;
  modelId: string;
  expiresAt: number;
}>;

export function mayDiscloseToModel(input: {
  actor: ModelActor;
  dataClassification: DataClassification;
  provider: ModelProvider;
  role: ModelRole;
  modelId: string;
  approval?: ConfidentialDisclosureApproval;
  externalModelForbidden?: boolean;
  now: number;
}, env: NodeJS.ProcessEnv): boolean {
  const { actor, dataClassification, provider, role, modelId, approval, now } = input;
  if (!actor.id.trim() || input.externalModelForbidden || !DATA_CLASSIFICATIONS.includes(dataClassification)
    || dataClassification === 'restricted') return false;
  if (provider === 'openai' && (env.AI_OPENAI_ENABLED !== 'true'
    || !(env.AI_OPENAI_ACTOR_IDS ?? '').split(',').some(id => id.trim() === actor.id))) return false;
  if (dataClassification !== 'confidential') return true;
  return !!approval && approval.actorId === actor.id && approval.provider === provider && approval.role === role
    && approval.modelId === modelId && Number.isFinite(approval.expiresAt) && approval.expiresAt > now;
}
