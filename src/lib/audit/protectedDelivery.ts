import { withRequestTimeout } from '../requestTimeout';

// Charge only time spent awaiting receipts. Rendering a file and checking
// source permissions are governed by the business operation's own deadlines.
export class AuditBudget {
  private remaining = 3_000;

  async release(response: Response) {
    const start = performance.now();
    await cancelDelivery(response, undefined, Math.max(0, Math.min(100, Math.floor(this.remaining))));
    this.remaining -= performance.now() - start;
  }

  async wait<T>(run: (signal: AbortSignal) => Promise<T>): Promise<T> {
    if (this.remaining <= 0) throw new Error('AUDIT_TIMEOUT');
    const start = performance.now();
    try {
      return await withRequestTimeout(Math.ceil(this.remaining), undefined, run);
    } catch (error) {
      if (error instanceof Error && error.name === 'TimeoutError') this.remaining = 0;
      throw error;
    } finally {
      this.remaining -= performance.now() - start;
    }
  }
}

// A prepared Pitch attachment may still need its enclosing export receipt.
const budgets = new WeakMap<Response, AuditBudget>();
export function deliveryBudget(response: Response) {
  return budgets.get(response) ?? new AuditBudget();
}
export function retainBudget(response: Response, budget: AuditBudget) {
  budgets.set(response, budget);
}

export async function cancelDelivery(response: Response, reason?: unknown, limit = 100) {
  // Initiate cancellation synchronously. Never let a stuck source replace or delay a denial.
  try {
    const body = response.body;
    if (!body || response.bodyUsed) return;
    const cancelling = body.cancel(reason);
    if (!limit) { void cancelling.catch(() => undefined); return; }
    await withRequestTimeout(limit, undefined, () => cancelling);
  } catch { /* A closed or locked stream must not replace the denial. */ }
}

export function auditUnavailable(error = '暂时无法确认操作记录，请稍后重试。') {
  return Response.json({ error }, { status: 503, headers: { 'Cache-Control': 'no-store' } });
}
