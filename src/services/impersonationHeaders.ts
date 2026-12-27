export const IMPERSONATION_REQUEST_HEADER = 'X-Colliers-Impersonate-User';
export const IMPERSONATION_SESSION_HEADER = 'X-Colliers-Impersonate-Session';
export const STORAGE_KEY = '__impersonation_state';

export interface ImpersonationState {
  sessionId: string;
  operationSeq?: number;
  operationId?: string;
  previousSessionId?: string;
  loginId: string;
  adminUserId: string;
  adminEmail: string;
  targetUserId: string;
  targetDisplayName: string;
  targetEmail: string;
  targetRole: string;
  startedAt: number;
  expiresAt: number;
}

let changing = false;
let storageBlocked = false;
export function isImpersonationTransition() { return changing; }
export function setImpersonationTransition(value: boolean) {
  changing = value;
}

export function readImpersonationState(): ImpersonationState | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    if (!raw) { storageBlocked = false; return null; }
    const state = JSON.parse(raw);
    storageBlocked = !state || typeof state.targetUserId !== 'string' || !state.targetUserId.trim();
    return storageBlocked ? null : state;
  } catch {
    storageBlocked = true;
    return null;
  }
}

export function getImpersonationTargetUserId(): string | null {
  return readImpersonationState()?.targetUserId.trim() || null;
}

export function getImpersonationSessionId(): string | null {
  const value = readImpersonationState()?.sessionId;
  return typeof value === 'string' && value.trim() || null;
}

export function isImpersonationReadOnly(): boolean {
  return Boolean(changing || readImpersonationState() || storageBlocked);
}

export function hasImpersonationHeaders(headers: Headers): boolean {
  return headers.has(IMPERSONATION_REQUEST_HEADER) || headers.has(IMPERSONATION_SESSION_HEADER);
}

export function getImpersonationRequestHeaders(): Record<string, string> {
  const target = getImpersonationTargetUserId();
  if (!target && !isImpersonationReadOnly()) return {};
  // An incomplete transition must be rejected, never sent as the real admin.
  return {
    [IMPERSONATION_REQUEST_HEADER]: target ?? 'pending',
    [IMPERSONATION_SESSION_HEADER]: getImpersonationSessionId() ?? 'pending',
  };
}

export function withImpersonationHeaders(headers?: HeadersInit): Headers {
  const result = new Headers(headers);
  for (const [name, value] of Object.entries(getImpersonationRequestHeaders())) result.set(name, value);
  return result;
}
