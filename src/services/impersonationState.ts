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

export interface ImpersonationState extends ImpersonationStoredState {
  sessionId: string;
  operationSeq?: number;
  operationId?: string;
  previousSessionId?: string;
  loginId: string;
  expiresAt: number;
}

// This view is scoped to the mounted tab, never shared by server renders.
// Existing users must still be able to submit if storage becomes unavailable.
let mountedView: ImpersonationState | null = null;
export function bindImpersonationView(value: ImpersonationStoredState | null) {
  const state = value && normalize(value);
  mountedView = state;
  return () => { if (mountedView === state) mountedView = null; };
}
export function clearImpersonationView() { mountedView = null; }

export function readImpersonationView(read: () => string | null): ImpersonationState | null {
  if (typeof window === 'undefined') return null;
  let raw: string | null;
  try { raw = read(); } catch { return mountedView; }
  // Storage can disappear without throwing. Only a verified exit, a new
  // login or unmount releases a projection that is still on screen.
  if (!raw) return mountedView;
  try { return normalize(JSON.parse(raw)) ?? mountedView; }
  catch { return mountedView ?? normalize({}); }
}

const text = (field: unknown) => typeof field === 'string' ? field : '';
const identifier = (field: unknown) => typeof field === 'string' && /^[a-z0-9_-]{1,100}$/i.test(field) ? field : '';
const number = (field: unknown) => typeof field === 'number' && Number.isSafeInteger(field) && field >= 0 ? field : 0;

function normalize(input: unknown): ImpersonationState | null {
  const value = (input && typeof input === 'object' ? input : {}) as Partial<Record<keyof ImpersonationState, unknown>>;
  const target = identifier(value.targetUserId);
  const email = text(value.targetEmail);
  // Discard only an unusable legacy hint with no session or operator data.
  // Pending transitions have an empty email but a valid login and sequence.
  const legacyHint = 'targetUserId' in value && Object.keys(value).every(key => key === 'targetUserId' || key === 'targetEmail');
  if (legacyHint && ('targetEmail' in value ? !value.targetEmail : !target)) return null;
  const identified = target && (email.trim() || !('targetEmail' in value) || identifier(value.loginId));
  return {
    targetUserId: identified ? target : '!',
    targetEmail: email,
    targetDisplayName: text(value.targetDisplayName).trim() || email.split('@')[0],
    targetRole: identified ? parseUserRole(value.targetRole) ?? 'viewer' : 'viewer',
    adminUserId: identifier(value.adminUserId),
    adminEmail: text(value.adminEmail),
    startedAt: number(value.startedAt),
    loginId: identifier(value.loginId),
    sessionId: identifier(value.sessionId),
    expiresAt: number(value.expiresAt),
    operationSeq: number(value.operationSeq) || undefined,
    operationId: identifier(value.operationId) || undefined,
    previousSessionId: identifier(value.previousSessionId) || undefined,
  };
}
