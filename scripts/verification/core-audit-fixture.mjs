import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

export async function installCoreAuditFixture(db) {
  const migration = new URL('../../supabase/migrations/20260909065734_extend_audit_log_context.sql', import.meta.url);
  const source = await readFile(migration, 'utf8');
  const end = source.indexOf('create or replace function public.admin_get_auth_audit_logs(');
  assert.ok(end > 0, 'The audit context table migration must precede the Auth log RPC');
  await db.query(source.slice(0, end));
  // The disposable Supabase and PostgREST fixtures omit default service grants.
  await db.query(`grant insert on public.audit_logs to service_role;
    grant usage on sequence public.audit_logs_id_seq to service_role`);
}
