import 'server-only';
import type { EvidenceAccessPolicy } from '@/src/lib/business-core';

export type DisclosureMode = 'open' | 'strict';

export function conversationDisclosureMode(): DisclosureMode {
  return process.env.COLLIERS_AI_DISCLOSURE_MODE === 'open' ? 'open' : 'strict';
}

export function mayDiscloseEvidenceToModel({ classification, externalModel }: Pick<EvidenceAccessPolicy, 'classification' | 'externalModel'>) {
  return externalModel !== 'prohibited' && (classification === 'public' || classification === 'internal');
}
