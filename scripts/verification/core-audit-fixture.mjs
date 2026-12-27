import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

export async function installCoreAuditFixture(db) {
  const migration = new URL('../../supabase/migrations/20260909065734_extend_audit_log_context.sql', import.meta.url);
  const source = await readFile(migration, 'utf8');
  const end = source.indexOf('\ndo $$');
  assert.ok(end > 0, 'The audit context columns and timestamp defaults must precede the device constraint');
  await db.query(source.slice(0, end));
  // The lease fixture omits the base columns used by browser audit batches.
  await db.query(`alter table public.audit_logs
    add column ip_address text, add column user_agent text, add column page_url text,
    add column duration_ms integer, add column error_message text;`);
  // The disposable Supabase and PostgREST fixtures omit default service grants.
  // ON CONFLICT (event_id) DO NOTHING also checks SELECT on the conflict column.
  await db.query(`grant insert, select (event_id) on public.audit_logs to service_role;
    grant usage on sequence public.audit_logs_id_seq to service_role`);
}
