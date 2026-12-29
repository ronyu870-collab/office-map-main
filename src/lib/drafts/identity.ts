import { DRAFT_ID, DRAFT_MODULES, DRAFT_ORG, type DraftModule } from './registry';
import type { DraftIdentity, DraftScope, DraftStatus, DraftSummary } from './types';

const USER = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export function draftIdentity(ownerId: string, module: DraftModule, draftId: string, organization = 'colliers-china'): DraftIdentity {
  if (typeof ownerId !== 'string' || !USER.test(ownerId) || typeof module !== 'string' || !Object.hasOwn(DRAFT_MODULES, module)
      || typeof draftId !== 'string' || !DRAFT_ID.test(draftId) || typeof organization !== 'string' || !DRAFT_ORG.test(organization)) {
    throw new Error('DRAFT_INVALID_IDENTITY');
  }
  return Object.freeze({ owner_id: ownerId.toLowerCase(), module, draft_id: draftId, organization_id: organization });
}

export function draftKey({ owner_id, organization_id, module, draft_id }: DraftIdentity): string {
  return JSON.stringify([owner_id, organization_id, module, draft_id]);
}
export function draftScope({ owner_id, organization_id, module }: DraftScope): DraftScope {
  return { owner_id, organization_id, module };
}
export const draftOperationId = () => crypto.randomUUID();

/** A bad list row must not become an editor target. The draft center can
 * request all authorized modules. A picker is always scoped to one module. */
export function validDraftSummary(row: DraftSummary, query: {
  owner_id: string; organization_id?: string; module?: DraftModule; status: DraftStatus;
}) {
  return !!row && typeof row.id === 'string' && USER.test(row.id)
    && row.owner_id === query.owner_id && row.status === query.status
    && typeof row.module === 'string' && Object.hasOwn(DRAFT_MODULES, row.module)
    && (!query.module || row.module === query.module)
    && typeof row.organization_id === 'string' && DRAFT_ORG.test(row.organization_id)
    && (query.organization_id ? row.organization_id === query.organization_id
      : row.organization_id === 'colliers-china' || row.module === 'pitch' || row.module === 'ppt-studio')
    && typeof row.draft_id === 'string' && DRAFT_ID.test(row.draft_id)
    && typeof row.updated_at === 'string' && Number.isFinite(Date.parse(row.updated_at))
    && Number.isSafeInteger(row.version) && row.version > 0
    && Number.isSafeInteger(row.conflict_count) && row.conflict_count >= 0;
}
