import { readImpersonationTarget } from './impersonationState';

export const IMPERSONATION_REQUEST_HEADER = 'X-Colliers-Impersonate-User';
const STORAGE_KEY = '__impersonation_state';

export function getImpersonationTargetUserId(): string | null {
  return readImpersonationTarget(() => sessionStorage.getItem(STORAGE_KEY));
}

export function getImpersonationRequestHeaders(): Record<string, string> {
  const targetUserId = getImpersonationTargetUserId();
  return targetUserId ? { [IMPERSONATION_REQUEST_HEADER]: targetUserId } : {};
}

export function withImpersonationHeaders(headers?: HeadersInit): Headers {
  const result = new Headers(headers);
  const targetUserId = getImpersonationTargetUserId();
  if (targetUserId) result.set(IMPERSONATION_REQUEST_HEADER, targetUserId);
  return result;
}
