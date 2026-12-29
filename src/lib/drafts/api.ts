import { getImpersonationTargetUserId } from '@/src/services/impersonationHeaders';
import { getSessionIdFromAccessToken } from '@/src/utils/authSession';
import { withRequestTimeout } from '../requestTimeout';
import { cleanDraft } from './security';
import type { DraftData, DraftRequest, DraftRequestOptions } from './types';
import { DRAFT_BODY_LIMIT, type DraftAction } from './registry';

export class DraftError extends Error {
  constructor(code: string, readonly status: number) { super(code); }
  get permanent() { return [400, 401, 403, 404, 409, 413, 415].includes(this.status); }
}

async function sessionFor(actor: string) {
  if (getImpersonationTargetUserId()) throw new DraftError('DRAFT_FORBIDDEN', 403);
  const { getSessionFast } = await import('@/src/services/Auth');
  const account = await getSessionFast();
  const session = account?.session;
  if (!actor || getImpersonationTargetUserId() || session?.user.id !== actor || account?.user?.id !== actor || !session.access_token) {
    throw new DraftError('DRAFT_ACCOUNT_CHANGED', 401);
  }
  // A refresh keeps both bindings. Signing in again as the same account
  // must not hand a stale draft or submission receipt to the new login.
  return { session, device: account.sessionId, login: getSessionIdFromAccessToken(session.access_token) };
}

/** Never attach a new account's session to an earlier user's pending work. */
export const draftRequest: DraftRequest = async <T>(action: DraftAction, input: DraftData, options: DraftRequestOptions = {}) => {
  const owner = action === 'save-batch' && Array.isArray(input.items) ? input.items[0]?.owner_id : input.owner_id;
  const actor = options.actorId ?? String(owner ?? '');
  if (actor !== owner && action !== 'restore') throw new DraftError('DRAFT_ACCOUNT_CHANGED', 401);
  if (Array.isArray(input.items) && input.items.some(item => item.owner_id !== actor)) throw new DraftError('DRAFT_ACCOUNT_CHANGED', 401);
  const body = JSON.stringify(cleanDraft(input));
  if (body.length > DRAFT_BODY_LIMIT / 3 && new TextEncoder().encode(body).length > DRAFT_BODY_LIMIT)
    throw new DraftError('DRAFT_SIZE_LIMIT', 413);
  // One deadline includes both identity checks, headers and the response body.
  return withRequestTimeout(20_000, options.signal, async signal => {
    const { session, device, login } = await sessionFor(actor);
    if (getImpersonationTargetUserId()) throw new DraftError('DRAFT_FORBIDDEN', 403);
    signal.throwIfAborted();
    const response = await fetch('/api/drafts/' + action, {
      method: 'POST', body, cache: 'no-store', credentials: 'omit', redirect: 'error',
      signal,
      keepalive: options.keepalive === true && new TextEncoder().encode(body).length < 60 * 1024,
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + session.access_token },
    });
    signal.throwIfAborted();
    // A denial is conclusive as soon as headers arrive, even if the error
    // body never finishes or the second identity check would stall.
    if (response.status === 401 || response.status === 403) {
      void response.body?.cancel().catch(() => {});
      throw new DraftError(response.status === 401 ? 'DRAFT_UNAUTHENTICATED' : 'DRAFT_FORBIDDEN', response.status);
    }
    if (response.status === 409) {
      const refusal = await withRequestTimeout(100, signal, () => response.json()).catch(() => null);
      throw new DraftError(typeof refusal?.error === 'string' && /^DRAFT_[A-Z_]+$/.test(refusal.error)
        ? refusal.error : 'DRAFT_CONFLICT', 409);
    }
    const result = await response.json().catch(() => null);
    signal.throwIfAborted();
    const current = await sessionFor(actor);
    if (current.device !== device || current.login !== login || getImpersonationTargetUserId()) {
      throw new DraftError('DRAFT_ACCOUNT_CHANGED', 401);
    }
    if (!response.ok || !result || result.error) {
      throw new DraftError(typeof result?.error === 'string' && /^DRAFT_[A-Z_]+$/.test(result.error)
        ? result.error : 'DRAFT_UNAVAILABLE', response.status);
    }
    return result as T;
  });
};
