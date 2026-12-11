import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { ADMIN, OWNER, createLeaseTestDatabase } from '../lease-change-history/database.mjs';

const migration = name => readFile(new URL(`../../migrations/${name}`, import.meta.url), 'utf8');
const db = await createLeaseTestDatabase();
const query = (sql, params) => db.setup.query(sql, params);
const health = async () => (await db.asUser(ADMIN, 'select public.admin_audit_health() as health')).rows[0].health;
const authEvents = async (actor, action = null, offset = 0, excludeAdmins = false) => (await db.asUser(
  actor, "select * from public.admin_get_auth_audit_logs(1, $1, now()-interval '15 minutes', null, $2, $3)",
  [offset, action, excludeAdmins],
)).rows;

try {
  await query(`
    alter table public.audit_logs add column if not exists actor_kind text, add column if not exists error_message text;
    alter table public.user_roles add column if not exists email text;
    create table auth.audit_log_entries
      (id uuid primary key default gen_random_uuid(), created_at timestamptz not null, payload jsonb, ip_address inet);
    create table if not exists auth.sessions (id uuid primary key, user_id uuid, ip inet, user_agent text,
      created_at timestamptz, updated_at timestamptz);
    alter table auth.sessions add column if not exists ip inet, add column if not exists user_agent text,
      add column if not exists created_at timestamptz, add column if not exists updated_at timestamptz;
    create table public.auth_session_audit_context (
      auth_session_id uuid primary key, user_id uuid, first_seen_at timestamptz, last_seen_at timestamptz,
      application_ip_address text, application_user_agent text, auth_ip_address text, auth_user_agent text
    );
    create table public.audit_storage_observations (day date primary key, bytes bigint, estimated_rows bigint, observed_at timestamptz default now());
    create table public.audit_retention_policy (id boolean primary key, ordinary_days integer, automatic_cleanup boolean);
    insert into public.audit_retention_policy values (true,90,false);
    create table public.audit_operation_receipts (
      id uuid default gen_random_uuid() primary key, actor_id uuid, action_type text,
      target_table text, target_id text, created_at timestamptz, state text
    );
  `);
  const baseHealth = await migration('20261121105118_audit_2_query_and_session_governance.sql');
  const start = baseHealth.indexOf('create function public.admin_audit_health()');
  await query(baseHealth.slice(start, baseHealth.indexOf('grant execute on function public.admin_audit_health() to authenticated;', start) + 'grant execute on function public.admin_audit_health() to authenticated;'.length));
  await query(await migration('20260923061646_auth_audit_exclude_admin_filter.sql'));
  await query(`
    insert into auth.audit_log_entries(created_at,payload)
    values (now()-interval '1 minute',jsonb_build_object('action','login','result','success','user_id',$1::text)),
      (now()-interval '2 minutes',jsonb_build_object('action','login','traits',jsonb_build_object('status','denied'),'user_id',$1::text)),
      (now()-interval '3 minutes',jsonb_build_object('action','login_failed','user_id',$2::text)),
      (now()-interval '4 minutes',jsonb_build_object('action','logout','result','failed','user_id',$2::text)),
      (now()-interval '25 minutes',jsonb_build_object('action','sign_in','result','failed','user_id',$2::text))
  `, [ADMIN, OWNER]);
  await query(`
    insert into public.audit_logs(user_id,action_type,occurred_at,actor_kind,request_source,details)
    values ($1,'PPT_STUDIO_EXPORT',now()-interval '1 minute','user','server','{"outcome":"success"}'),
      ($1,'RESEARCH_REPORT_EXPORT',now()-interval '25 minutes','user','server','{"outcome":"success"}'),
      ($1,'PPT_TEAM_SLIDE_DELETE',now()-interval '2 minutes','user','server','{"outcome":"success"}'),
      ($1,'AI_GRANT_UPDATE',now()-interval '2 minutes','user','server','{"outcome":"success"}'),
      ($1,'API_CHECK',now()-interval '2 minutes','unknown','server','{"outcome":"denied"}')
  `, [ADMIN]);
  await query("insert into public.audit_operation_receipts(actor_id,action_type,created_at,state) values ($1,'PITCH_EXPORT',now()-interval '6 minutes','pending'),($1,'PITCH_EXPORT',now(),'pending')", [ADMIN]);
  assert.equal((await health()).auth.failed_logins, 1);
  assert.equal((await authEvents(ADMIN, 'audit_failed_login')).length, 0);

  await query(await migration('20261211042011_audit_center_health_drilldowns.sql'));
  const result = await health();
  assert.equal(result.auth.failed_logins, 2);
  assert.equal(result.summary.exports, 2);
  assert.equal(result.summary.recent_exports, 1);
  assert.equal(result.summary.recent_deletes, 1);
  assert.equal(result.summary.denied, 1);
  assert.equal(result.summary.unknown_actors, 1);
  assert.equal(result.permission_changes, 1);
  assert.equal(result.pending_operations, 1);
  assert.equal(result.pending_sample[0].action_type, 'PITCH_EXPORT');
  assert.ok(Number.isFinite(Date.parse(result.sampled_at)));
  assert.equal((await authEvents(ADMIN))[0].result, 'success');
  assert.equal((await authEvents(ADMIN, 'audit_failed_login'))[0].user_id, ADMIN);
  assert.equal((await authEvents(ADMIN, 'audit_failed_login', 1))[0].user_id, OWNER);
  assert.equal((await authEvents(ADMIN, 'audit_failed_login', 0, true))[0].user_id, OWNER);
  assert.equal((await authEvents(ADMIN, 'audit_failed_login', 2)).length, 0);
  await assert.rejects(authEvents(OWNER, 'audit_failed_login'), error => error.code === '42501');
  await assert.rejects(db.asUser(OWNER, 'select public.admin_audit_health()'), error => error.code === '42501');
  assert.equal((await query("select has_function_privilege('authenticated','private.is_failed_audit_login(jsonb)','execute') as exposed")).rows[0].exposed, false);
  console.log('PASS PostgreSQL 17 audit-center health windows, failed-login pagination, identity and administrator-only access.');
} finally {
  await db.close();
}
