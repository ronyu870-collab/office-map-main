import { readImpersonationView, type ImpersonationState } from './impersonationState';
export type { ImpersonationState } from './impersonationState';

export const IMPERSONATION_REQUEST_HEADER = 'X-Colliers-Impersonate-User';
export const IMPERSONATION_SESSION_HEADER = 'X-Colliers-Impersonate-Session';
export const STORAGE_KEY = '__impersonation_state';

let changing = false;
export function isImpersonationTransition() { return changing; }
export function setImpersonationTransition(value: boolean) {
  changing = value;
}

export function readImpersonationState(): ImpersonationState | null {
  return readImpersonationView(() => sessionStorage.getItem(STORAGE_KEY));
}

export function getImpersonationTargetUserId(): string | null {
  return readImpersonationState()?.targetUserId || (changing ? 'pending' : null);
}

export function getImpersonationSessionId(): string | null {
  return readImpersonationState()?.sessionId || null;
}

export function isImpersonationReadOnly(): boolean {
  return Boolean(changing || readImpersonationState());
}

export function hasImpersonationHeaders(headers: Headers): boolean {
  return headers.has(IMPERSONATION_REQUEST_HEADER) || headers.has(IMPERSONATION_SESSION_HEADER);
}

export function getImpersonationRequestHeaders(): Record<string, string> {
  const state = readImpersonationState();
  if (!state && !changing) return {};
  // An incomplete transition must be rejected, never sent as the real admin.
  return {
    [IMPERSONATION_REQUEST_HEADER]: state?.targetUserId || 'pending',
    [IMPERSONATION_SESSION_HEADER]: state?.sessionId || 'pending',
  };
}

export function withImpersonationHeaders(headers?: HeadersInit): Headers {
  const result = new Headers(headers);
  for (const [name, value] of Object.entries(getImpersonationRequestHeaders())) result.set(name, value);
  return result;
}
