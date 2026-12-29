import { runAbortable, withRequestTimeout } from '@/src/lib/requestTimeout';
import { configClient } from '@/src/lib/system-config/service';
import { isQuerySameOrigin } from '@/src/lib/intelligence/query/sameOrigin';
import { IMPERSONATION_REQUEST_HEADER } from '@/src/services/impersonationHeaders';
import { DRAFT_ACTIONS, DRAFT_BODY_LIMIT } from '@/src/lib/drafts/registry';
import { normalizeDraftAction, validateDraftInput } from '@/src/lib/drafts/validation';

const reply = (data: unknown, status = 200) => Response.json(data, {
  status, headers: { 'Cache-Control': 'private, no-store', Vary: 'Authorization, X-Colliers-Impersonate-User' },
});
const reject = (error: string, status: number) => reply({ error }, status);
const conflicts = new Set(['DRAFT_OPERATION_MISMATCH','DRAFT_ARCHIVED','DRAFT_VERSION_CHANGED',
  'DRAFT_UPLOAD_INCOMPLETE','DRAFT_CONFLICT_CLOSED','DRAFT_INVALID_VERSION']);

async function readBody(request: Request) {
  const reader = request.body?.getReader();
  if (!reader) throw new Error('DRAFT_INVALID_INPUT');
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let total = 0, body = '';
  const signal = AbortSignal.any([request.signal, AbortSignal.timeout(10000)]);
  const cancel = () => { void reader.cancel().catch(() => {}); };
  signal.addEventListener('abort', cancel, { once: true });
  try {
    for (;;) {
      const { value, done } = await runAbortable(signal, () => reader.read());
      if (done) break;
      total += value.byteLength;
      if (total > DRAFT_BODY_LIMIT) { cancel(); throw new Error('DRAFT_SIZE_LIMIT'); }
      body += decoder.decode(value, { stream: true });
    }
    signal.throwIfAborted();
    return JSON.parse(body + decoder.decode());
  } finally {
    signal.removeEventListener('abort', cancel);
    try { reader.releaseLock(); } catch { /* Some streams retain a cancelled read. */ }
  }
}

/** The caller's session reaches Postgres directly. The RPC checks auth.uid(), active
 * organization and module permission before returning or mutating any row. */
export async function POST(request: Request, { params }: { params: Promise<{ action: string }> }) {
  const action = normalizeDraftAction((await params).action);
  if (!action) return reject('DRAFT_NOT_FOUND', 404);
  const bearer = request.headers.get('authorization')?.match(/^Bearer\s+(\S{1,16377})$/i)?.[1];
  if (!bearer) return reject('DRAFT_UNAUTHENTICATED', 401);
  if (!isQuerySameOrigin(request) || request.headers.has(IMPERSONATION_REQUEST_HEADER)) return reject('DRAFT_FORBIDDEN', 403);
  if (request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json') return reject('DRAFT_INVALID_INPUT', 415);
  if (Number(request.headers.get('content-length')) > DRAFT_BODY_LIMIT) return reject('DRAFT_SIZE_LIMIT', 413);
  let input;
  try { input = validateDraftInput(action, await readBody(request)); }
  catch (error) {
    if (error instanceof Error && error.message === 'DRAFT_SIZE_LIMIT') return reject('DRAFT_SIZE_LIMIT', 413);
  }
  if (!input) return reject('DRAFT_INVALID_INPUT', 400);
  try {
    const client = configClient(bearer);
    const { data, error } = await withRequestTimeout(8000, request.signal, async signal =>
      client.rpc(DRAFT_ACTIONS[action], { p_input: input }).abortSignal(signal));
    if (error || !data) {
      if (error?.code === 'PGRST301' || error?.code === 'PGRST303') return reject('DRAFT_UNAUTHENTICATED', 401);
      if (error?.code === '42501') return reject('DRAFT_FORBIDDEN', 403);
      return reject('DRAFT_UNAVAILABLE', 503);
    }
    if (typeof data.error === 'string') {
      const code = /^DRAFT_[A-Z_]{1,48}$/.test(data.error) ? data.error : 'DRAFT_INVALID_INPUT';
      return reject(code, code === 'DRAFT_FORBIDDEN' ? 403 : code.endsWith('_NOT_FOUND') ? 404
        : code === 'DRAFT_SIZE_LIMIT' ? 413 : conflicts.has(code) ? 409 : 400);
    }
    return reply(data);
  } catch { return reject('DRAFT_UNAVAILABLE', 503); }
}
