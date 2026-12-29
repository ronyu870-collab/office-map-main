import { withRequestTimeout } from '../src/lib/requestTimeout';
import { schedules } from '@trigger.dev/sdk';
import { createClient } from '@supabase/supabase-js';

function auditWorkerClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY;
  if (!url || !key) throw new Error('AUDIT_WORKER_UNAVAILABLE');
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

const batchSizes = [500, 100, 25, 5, 1];

function batchCancelled(error: unknown) {
  if (!error || typeof error !== 'object') return false;
  const { code, name, message } = error as { code?: string; name?: string; message?: string };
  return code === '57014' || name === 'TimeoutError' || name === 'AbortError'
    || /^(?:TimeoutError|AbortError):|canceling statement due to (?:statement timeout|user request)/i.test(message ?? '');
}

/** Backstop for database-only mutations and timed-out requests. No frontend polling. */
export const drainAuditOutbox = schedules.task({
  id: 'drain-business-audit-outbox',
  cron: '* * * * *',
  maxDuration: 50,
  queue: { concurrencyLimit: 1 },
  run: async () => {
    const client = auditWorkerClient();
    let delivered = 0, deferred = 0;
    const started = Date.now();
    let step = 0;
    while (Date.now() - started < 38_000) {
      try {
        const { data, error } = await withRequestTimeout(8_000, undefined, async signal =>
          await client.rpc('audit_drain_outbox', { p_limit: batchSizes[step] }).abortSignal(signal));
        if (error) throw error;
        if (!data) break;
        if (Number(data) < 0) deferred++;
        else {
          delivered += Number(data);
          step = Math.max(0, step - 1);
        }
      } catch (error) {
        if (!batchCancelled(error) || step === batchSizes.length - 1) throw new Error('AUDIT_OUTBOX_DRAIN_FAILED');
        step++;
      }
    }
    return { delivered, deferred };
  },
});

// Separate schedule and timeout so retention work never consumes a drain slot.
export const compactAuditOutbox = schedules.task({
  id: 'compact-processed-audit-outbox',
  cron: '*/10 * * * *',
  maxDuration: 20,
  queue: { concurrencyLimit: 1 },
  run: async () => {
    const client = auditWorkerClient();
    const { data, error } = await client.rpc('audit_compact_outbox').abortSignal(AbortSignal.timeout(8_000));
    if (error) throw new Error('AUDIT_OUTBOX_COMPACTION_FAILED');
    return { compacted: Number(data) };
  },
});
