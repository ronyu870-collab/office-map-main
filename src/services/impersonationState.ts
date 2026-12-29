import { parseUserRole } from '@/src/types/auth';

export interface ImpersonationStoredState {
  targetUserId: string;
  targetEmail: string;
  targetDisplayName: string;
  targetRole: string;
  adminUserId: string;
  adminEmail: string;
  startedAt: number;
}

// Only the mounted tab may supply a fallback when storage starts throwing.
// An accessible but empty store is authoritative, e.g. on sign-out.
let mountedView: ImpersonationStoredState | null = null;
export function bindImpersonationView(state: ImpersonationStoredState | null) {
  mountedView = state;
  return () => { if (mountedView === state) mountedView = null; };
}
export function clearImpersonationView() { mountedView = null; }
export function readImpersonationView(read: () => string | null): ImpersonationStoredState | null {
  if (typeof window === 'undefined') return null;
  try { return parseImpersonationState(read()); }
  catch { return mountedView; }
}

export function readImpersonationTarget(read: () => string | null): string | null {
  if (typeof window === 'undefined') return null;
  let raw: string | null;
  try { raw = read(); } catch { return mountedView?.targetUserId ?? null; }
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    // Legacy helpers can provide the ID alone. An explicitly empty email,
    // however, is a broken full record, not a target-only header.
    if (!('targetEmail' in parsed) && 'targetUserId' in parsed) {
      const target = parsed.targetUserId;
      return typeof target === 'string' && /^[a-z0-9_-]{1,100}$/i.test(target) ? target : null;
    }
    return normalize(parsed)?.targetUserId ?? null;
  } catch { return null; }
}

// Old tabs need not contain a display name or a start time. A damaged label
// must not become a React child, a more privileged role or an HTTP header.
export function parseImpersonationState(raw: string | null): ImpersonationStoredState | null {
  if (!raw) return null;
  try { return normalize(JSON.parse(raw)); } catch { return null; }
}

function normalize(input: unknown): ImpersonationStoredState | null {
  const value = input as Partial<Record<keyof ImpersonationStoredState, unknown>> | null;
  if (!value?.targetUserId || !value.targetEmail) return null;
  const text = (field: unknown) => typeof field === 'string' ? field : '';
  const targetUserId = text(value.targetUserId);
  const targetEmail = text(value.targetEmail);
  const identified = /^[a-z0-9_-]{1,100}$/i.test(targetUserId) && !!targetEmail.trim();
  // An existing simulation with damaged identity data must stay read-only.
  // The server rechecks the target against the authenticated administrator.
  return {
    targetUserId: identified ? targetUserId : '!',
    targetEmail,
    targetDisplayName: text(value.targetDisplayName).trim() || targetEmail.split('@')[0],
    targetRole: identified ? parseUserRole(value.targetRole) ?? 'viewer' : 'viewer',
    adminUserId: text(value.adminUserId),
    adminEmail: text(value.adminEmail),
    startedAt: typeof value.startedAt === 'number' && Number.isSafeInteger(value.startedAt) ? value.startedAt : 0,
  };
}
