import { after } from 'next/server';
import { AuditBudget } from './protectedDelivery';

/** Only for server-observed business results. Never authorize an action with this helper. */
export function scheduleOrdinaryReceipt(context: string, write: (budget: AuditBudget) => Promise<boolean>) {
  try {
    after(async () => {
      try {
        if (await write(new AuditBudget())) return;
      } catch { /* Log only the static operation, never the application data. */ }
      console.error('[audit][server] receipt unavailable', { context });
    });
  } catch {
    // No request lifecycle in some local adapters. Never rerun a business effect.
    console.error('[audit][server] lifecycle unavailable', { context });
  }
}
