import { after } from 'next/server';
import { AuditBudget } from './protectedDelivery';

// One Response may pass through an inner route or a transaction receipt.
// A heap flag keeps this metadata off the wire and out of the business body.
const covered = new WeakSet<Response>();
export function auditedResponse<T extends Response>(response: T): T {
  covered.add(response);
  return response;
}

function observeFailure(request: Request, entry: string, status: number) {
  // No request body, URL parameters, exception string, user-supplied IDs or
  // client-supplied outcomes enter the ordinary audit. Include only a static
  // handler name and the server's own method/status for an authenticated actor.
  try {
    if (!request || request.signal?.aborted || !request.headers?.has('authorization') || !/^[a-z0-9_/-]{1,96}$/.test(entry)) return;
    const method = request.method?.toUpperCase();
    if (!['GET', 'POST', 'PATCH', 'PUT', 'DELETE'].includes(method)) return;
    const denied = status === 401 || status === 403;
    const occurred_at = new Date().toISOString();
    after(async function recordAuditOutcome() {
      try {
        const bearer = request.headers.get('authorization')?.match(/^Bearer\s+(\S{1,16377})$/i)?.[1];
        if (!bearer) return;
        const { configClient } = await import('@/src/lib/system-config/service');
        const client = configClient();
        const budget = new AuditBudget();
        const { data, error } = await budget.wait(() => client.auth.getUser(bearer));
        if (error || !data?.user?.id) return;
        const write = client.from('audit_logs').insert({
          user_id: data.user.id, event_id: crypto.randomUUID(), occurred_at,
          request_source: 'server', action_type: denied ? 'BUSINESS_ACCESS_DENIED' : 'BUSINESS_REQUEST_FAILED',
          module: entry.split('/')[0], target_name: entry,
          details: { outcome: denied ? 'denied' : 'failed', operation: method, http_status: status },
        });
        const { error: failed } = await budget.wait(async signal =>
          typeof write.abortSignal === 'function' ? write.abortSignal(signal) : write);
        if (failed) console.error('[audit] operation outcome unavailable', { entry, status });
      } catch {
        console.error('[audit] operation outcome unavailable', { entry, status });
      }
    });
  } catch { /* No request lifecycle in offline adapters. Never detach a database write. */ }
}

/** Supplement existing authoritative successes and receipts. No scheduling,
 * session reads or network work on successful responses. Never wrap the draft,
 * Auth, anonymous share or audit ingestion endpoints. */
export function withAuditOutcome<R extends Request, A extends unknown[], T extends Response>(
  entry: string, run: (request: R, ...args: A) => Promise<T>,
) {
  return async (request: R, ...args: A): Promise<T> => {
    let response: T;
    try {
      response = await run(request, ...args);
    } catch (error) {
      try {
        if (!(!!error && typeof error === 'object' && 'name' in error && error.name === 'AbortError')) observeFailure(request, entry, 500);
      } catch { /* Even inspecting a thrown value can fail. */ }
      throw error;
    }
    try {
      const status = response.status;
      if (status >= 400 && !covered.has(response)) {
        auditedResponse(response);
        observeFailure(request, entry, status);
      }
    } catch { /* Always return the handler's own response, including adapter objects. */ }
    return response;
  };
}
