import { draftIdentity, draftKey } from './identity';
import type { DraftIdentity, DraftSummary } from './types';

// A short-lived, single-tab handoff is created only by an explicit "continue" click.
// It never carries user input, a business command or a confirmation checkpoint.
const key = 'colliers.workspace.resume.v1';
type Target = DraftIdentity & { version: number; until: number };

export function rememberDraft(item: DraftSummary) {
  try {
    if (!Number.isSafeInteger(item.version) || item.version < 0 || typeof item.organization_id !== 'string') return false;
    const target: Target = { ...draftIdentity(item.owner_id, item.module, item.draft_id, item.organization_id),
      version: item.version, until: Date.now() + 120_000 };
    sessionStorage.setItem(key, JSON.stringify(target));
    return true;
  } catch { return false; }
}
export function readDraftTarget(owner?: string | null): Target | null {
  if (!owner || typeof window === 'undefined' || location.hash !== '#my-draft') return null;
  try {
    const target = JSON.parse(sessionStorage.getItem(key) ?? 'null') as Target | null;
    if (!target || target.owner_id !== owner || typeof target.organization_id !== 'string'
      || !Number.isSafeInteger(target.version) || target.version < 0 ||
      !Number.isFinite(target.until) || target.until < Date.now() || target.until > Date.now() + 120_000) return null;
    const identity = draftIdentity(owner, target.module, target.draft_id, target.organization_id);
    // Restore only the allowlisted handoff fields, never arbitrary old cache contents.
    return { ...identity, version: target.version, until: target.until };
  } catch { return null; }
}
export function consumeDraftTarget(item: DraftIdentity, version?: number) {
  const target = readDraftTarget(item.owner_id);
  if (!target || draftKey(item) !== draftKey(target) || (target.version > 0 && target.version !== version)) return false;
  try {
    sessionStorage.removeItem(key);
    history.replaceState(history.state, '', location.pathname + location.search);
  } catch { return false; }
  return true;
}
