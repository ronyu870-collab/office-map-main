const LEGACY_PROPOSAL_DRAFT_KEY = 'colliers:intelligence-proposal-draft:v1';
const LEGACY_OWNED_DRAFT_KEY = 'colliers:intelligence-proposal-draft:v2';

export function getProposalDraftStorage(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.sessionStorage;
  } catch {
    return null;
  }
}

export function clearUnownedProposalDraft(target: Storage) {
  // v1 has no recorded owner, so it cannot safely be attributed.
  target.removeItem(LEGACY_PROPOSAL_DRAFT_KEY);
}

export const proposalDraftStorageKey = (scope: string) =>
  `colliers:intelligence-proposal-draft:v3:${encodeURIComponent(scope)}`;

/** Promote the older single-slot record using its original verified scope. */
export function migrateLegacyProposalDraft(target: Storage) {
  clearUnownedProposalDraft(target);
  const raw = target.getItem(LEGACY_OWNED_DRAFT_KEY);
  if (!raw) return;

  try {
    const record = JSON.parse(raw);
    const scope: unknown = typeof record?.scope === 'string' ? JSON.parse(record.scope) : null;
    if (Array.isArray(scope) && scope.length === 4 && scope.every(value => typeof value === 'string' && value)) {
      const key = proposalDraftStorageKey(record.scope);
      if (target.getItem(key) === null) target.setItem(key, raw);
    }
  } catch (error) {
    // Keep a recoverable legacy record if the new key could not be written.
    if (!(error instanceof SyntaxError)) throw error;
  }
  target.removeItem(LEGACY_OWNED_DRAFT_KEY);
}
