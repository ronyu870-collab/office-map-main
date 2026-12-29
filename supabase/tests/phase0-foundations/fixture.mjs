// Shared only by disposable Postgres and GoTrue fixtures.
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
const migrations = new URL('../../migrations/', import.meta.url);
const names = await readdir(migrations);
export const read = async prefix => readFile(new URL(names.find(n => n.startsWith(prefix)), migrations), 'utf8');
export function section(sql, start, end) {
  const a = sql.indexOf(start);
  const b = sql.indexOf(end, a);
  assert.ok(a >= 0 && b > a, start);
  return sql.slice(a, b);
}

export async function waitForBlockedWriter(query, writer) {
  const deadline = Date.now()+5000;
  while (Date.now()<deadline) {
    const state = await query('select pg_backend_pid()=any(pg_blocking_pids($1)) as waiting',[writer.processID]);
    if (state.rows[0].waiting) return;
    await new Promise(resolve=>setTimeout(resolve,10));
  }
  assert.fail('second connection did not wait for the first writer');
}

// The HTTP proxy checks each login before dispatch, and the admin browser
// checks for a current binding on startup. Load the real RPCs and their
// permissions in the isolated HTTP fixtures before starting PostgREST or reloading it.
export async function installImpersonationChecks(db) {
  const sql = await read('20261227020100');
  await db.query([
    section(sql, 'create table if not exists private.impersonation_sessions', 'revoke update on public.user_roles'),
    section(sql, 'create or replace function private.login_bound_v1', '-- Preserve ordinary sessions'),
    section(sql, 'create or replace function public.bind_login_device_v1', '-- Management RPCs'),
    section(sql, '-- Control requests are authenticated', '-- Expiry is enforced'),
  ].join('\n'));
}

export async function installLeasePrerequisites(db) {
  const query = sql => db.query(sql);
  const parity = await read('20260927045505');
  const unified = await read('20261215060000');
  const audit = await read('20261121105118');
  // Auth owns this table in the real integration. The standalone SQL suite
  // provides its own synthetic schema before installing the shared SQL.
  assert.ok((await query("select to_regclass('auth.sessions') as relation")).rows[0].relation, 'Auth sessions must already exist');
  await query(`
    ${section(audit,'create function private.audit_critical_business_change','create trigger audit_critical_buildings')}
    ${section(await read('20260801181214'),'create table if not exists public.industry_classification','insert into public.industry_classification')}
    ${section(parity,'create or replace function private.can_write_business_data','-- Map / building reads')}
    ${section(await read('20261113023341'),'create table private.ai_query_policy_events','create trigger ai_query_control_changes')}
    ${section(unified,'-- The submission-period','drop trigger if exists site_config_stamp')}
    ${section(unified,'insert into public.site_system_config','create or replace function private.site_config_change')}
    ${section(await read('20261125165826'),'create function private.pitch_session','create function private.pitch_access')}
    create table private.ai_control_state(singleton boolean,version uuid,paused boolean);
    create table private.ai_control_versions(version uuid,config jsonb);
    create table private.ai_query_control(singleton boolean,enabled boolean);
    insert into private.ai_query_control values (true,true);
    insert into private.ai_control_state values (true,null,false);
    ${section(await read('20261008075610'),'create table private.quarterly_submission_requests','-- Classify only')}
    ${section(await read('20261008075610'),'create function public.submit_quarterly_batch_v2','-- Final live-table')}
  `);
  if (!(await query("select to_regclass('public.quarterly_submissions') as relation")).rows[0].relation) {
    await query(section(await read('20260801110130'),'create table public.quarterly_submissions','create table public.quarterly_updates'));
    await query('alter table public.quarterly_submissions enable row level security');
  }
  await query(await read('20260918123000'));
  await query(section(parity,'-- Lease business writes','-- Lease cloud drafts'));
  for (const prefix of ['20261026095401','20261121131205','20261124142812']) await query(await read(prefix));
  await query(section(unified,'-- Login session markers','-- Source-bound drafts'));
  await query(section(unified,'-- Lease review RPCs','-- The management UI'));
  await query(section(unified,'create or replace function private.ai_lease_research_snapshot','commit;'));
}
