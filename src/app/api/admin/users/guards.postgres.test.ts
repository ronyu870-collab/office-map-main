// @vitest-environment node
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { expect, it } from 'vitest'

// Opt in with T12_TEST_PG_BIN pointing to a local PostgreSQL bin directory.
// Never use a database URL. Both sessions connect only to the fresh private socket.
const bin = process.env.T12_TEST_PG_BIN
const read = (name: string) => readFileSync(join('supabase/migrations', name + '.sql'), 'utf8')
const admin = '11111111-1111-4111-8111-111111111111'
const owner = '22222222-2222-4222-8222-222222222222'
const editor = '33333333-3333-4333-8333-333333333333'
const stock = '44444444-4444-4444-8444-444444444444'
const other = '55555555-5555-4555-8555-555555555555'
const future = '66666666-6666-4666-8666-666666666666'
function baseline() {
  const users = read('20260730043721_create_colliers_lite_schema')
  const projects = read('20260801110130_restore_quarterly_oss_admin')
  const undo = read('20261216040000_admin_undo_recovery_and_notifications')
  const quarterly = read('20261217120000_quarterly_reporting_scope')
  return `
    create role anon;
    create role authenticated;
    create role service_role;
    create schema private;
    create schema auth;
    create table auth.users(id uuid primary key,email text,banned_until timestamptz,deleted_at timestamptz);
    create function auth.uid() returns uuid language sql stable as $$ select current_setting('test.actor',true)::uuid $$;
    create function private.has_unified_permission(text) returns boolean language sql stable as $$
      select $1='manage' and auth.uid()='${admin}'::uuid
    $$;
    create function private.resolve_unified_role_permission(text) returns boolean language sql stable as $$
      select private.has_unified_permission($1)
    $$;
    create table public.buildings(id uuid primary key, name text, grade text, submarket text, district text,
      is_active boolean default true, tracking_scope text default 'tracked',project_type text default 'stock',
      quarterly_reporting_enabled boolean default true);
    create table public.industry_classification(id uuid);
    create table public.audit_logs(id serial, user_id text, action_type text, module text, request_source text,
      target_table text, target_id text, details jsonb);
    ${users.slice(users.indexOf('create table public.user_roles'), users.indexOf('create table public.messages'))}
    ${projects.slice(projects.indexOf('create table public.app_settings'), projects.indexOf('create table public.quarterly_submissions'))}
    ${projects.slice(projects.indexOf('create table public.future_supplies'), projects.indexOf('create table public.future_supply_submissions'))}
    alter table public.future_supplies add column quarterly_reporting_enabled boolean default true;
    ${read('20261215100000_phase1_user_offboarding_and_assignments')}
    ${read('20261216020000_offboarding_active_submission_period')}
    ${undo.split('create or replace function public.project_assignment_snapshot_v1')[0]}
    commit;
    ${quarterly.slice(quarterly.indexOf('create or replace function public.project_assignment_snapshot_v1'),
      quarterly.indexOf('create or replace function public.admin_health_v1'))}
    insert into auth.users(id,email) values ('${admin}','admin@example.test'), ('${owner}','a@example.test'), ('${editor}','b@example.test');
    insert into user_roles(user_id,role,chinese_name,phone,email) select id,case when id='${admin}' then 'admin' else 'editor' end,
      '同名用户','13000000000',email from auth.users;
    insert into app_settings(key,value) values ('current_submission_year','2026'),('current_submission_quarter','4');
    insert into buildings(id,name) values ('${stock}','存量甲'),('${other}','存量乙');
    insert into future_supplies(id,name,location_lng,location_lat) values ('${future}','未来供应',116,39);
    insert into building_assignments(building_id,user_id,project_name,user_name) values ('${stock}','${owner}','存量甲','同名用户');
    insert into future_supply_assignments(future_supply_id,user_id,record_year,record_quarter) values
      ('${future}','${owner}',2026,3),('${future}','${owner}',2026,4),('${future}','${owner}',2027,1);
  `
}

it.runIf(bin)('replays the migration twice and checks role, release, assignment and undo transactions', async () => {
  const { Client } = createRequire(import.meta.url)('pg')
  const dir = mkdtempSync('/tmp/t12-user-')
  const run = (tool: string, ...args: string[]) =>
    execFileSync(join(bin!, tool), ['-D', join(dir, 'db'), ...args], { stdio: 'pipe' })
  const config = { host: dir, port: 55472, user: 'postgres', database: 'postgres', ssl: false }
  const db = new Client(config)
  const second = new Client(config)
  let started = false
  try {
    run('initdb', '-U', 'postgres', '-A', 'trust', '--no-locale', '-E', 'UTF8')
    run('pg_ctl', '-l', join(dir, 'server.log'), '-o', `-h '' -k ${dir} -p 55472`, '-w', 'start')
    started = true
    await Promise.all([db.connect(), second.connect()])
    await db.query(baseline())
    const guards = read('20261227010100_p0_user_and_assignment_guards')
    await db.query(guards)
    await db.query(guards)
    const asAdmin = `set role authenticated; set test.actor='${admin}'; set statement_timeout='4s'`
    await db.query(asAdmin)
    await second.query(asAdmin)
    const sql = async (query: string, params: unknown[] = []) => (await db.query(query, params)).rows[0]
    const snapshot = async () => (await sql("select project_assignment_snapshot_v1('stock',2026,4) as snap")).snap
    const review = async () => (await sql(
      "select (admin_user_assignment_impact_v1($1)->'assignments'->0) - 'user_id'::text as impact", [owner],
    )).impact
    const release = (impact: object) => sql(
      'select offboard_user_and_release_assignments_v1($1,null,null,$2) as result', [owner, impact])
    const role = (target: string, next: string, previous: string) => sql(
      'select admin_update_user_role_v1($1,$2,$3) as result', [target, next, previous])
    const assign = (target: string, versions: object | null) => sql(
      "select assign_projects_v1('stock',$1,$2,2026,4,$3) as result", [[stock], target, versions])

    expect(await sql('show listen_addresses')).toEqual({ listen_addresses: '' })
    await db.query(`set test.actor='${owner}'`)
    await expect(snapshot()).rejects.toMatchObject({ code: '42501' })
    await expect(review()).rejects.toMatchObject({ code: '42501' })
    await db.query(asAdmin)
    await expect(sql("select assign_projects_v1('stock',$1,$2,2026,4)", [[stock], editor])).rejects.toMatchObject({ code: '42501' })
    await expect(sql('select offboard_user_and_release_assignments_v1($1,null,null)', [owner])).rejects.toMatchObject({ code: '42501' })
    await expect(assign(editor, null)).rejects.toMatchObject({ code: '40001' })
    await expect(assign(editor, {})).rejects.toMatchObject({ code: '40001' })
    await expect(role(admin, 'viewer', 'admin')).rejects.toMatchObject({ code: '42501' })
    await expect(role(editor, 'viewer', 'viewer')).rejects.toMatchObject({ code: '40001' })
    await expect(role(owner, 'viewer', 'editor')).rejects.toMatchObject({ message: 'ASSIGNMENT_HANDOVER_REQUIRED' })
    await db.query('reset role')
    await expect(sql("update user_roles set role='viewer' where user_id=$1", [owner]))
      .rejects.toMatchObject({ message: 'ASSIGNMENT_HANDOVER_REQUIRED' })
    await db.query(asAdmin)
    await role(editor, 'viewer', 'editor')
    await role(editor, 'editor', 'viewer')
    await db.query('reset role')
    expect(await sql('select email,phone,chinese_name from user_roles where user_id=$1', [editor]))
      .toEqual({ email: 'b@example.test', phone: '13000000000', chinese_name: '同名用户' })
    await db.query(asAdmin)
    await db.query("reset role; update buildings set quarterly_reporting_enabled=false; update future_supplies set is_entered_market=true")
    await db.query(asAdmin)
    const detail = (await sql('select admin_user_assignment_impact_v1($1) as detail', [owner])).detail
    expect(detail.stockBuildings).toMatchObject([{ handover_block: '免填报' }])
    expect(detail.futureSupplies).toMatchObject([{ handover_block: '项目已入市' }, { handover_block: '项目已入市' }])
    await expect(role(owner, 'viewer', 'editor')).rejects.toMatchObject({ message: 'ASSIGNMENT_HANDOVER_REQUIRED' })
    await db.query("reset role; update buildings set quarterly_reporting_enabled=true; update future_supplies set is_entered_market=false")
    await db.query(asAdmin)
    const initial = await review()
    expect(initial).toMatchObject({ stock_assignment_count: 1, future_assignment_count: 2 })
    await sql('select set_user_status_v1($1,true)', [owner])
    await expect(release(initial)).rejects.toMatchObject({ code: '40001' })
    await expect(role(owner, 'viewer', 'editor')).rejects.toMatchObject({ message: 'USER_DISABLED' })
    await sql('select set_user_status_v1($1,false)', [owner])

    const original = await snapshot()
    expect(original.people).toContainEqual(expect.objectContaining({ id: owner, email: 'a@example.test' }))
    const versions = { [stock]: original.projects.find((row: { id: string }) => row.id === stock).review_version }
    const { result: receipt } = await assign(editor, versions)
    await expect(assign(owner, versions)).rejects.toMatchObject({ code: '40001' })
    expect((await snapshot()).latestBatch).toMatchObject({ batchId: receipt.batchId, count: 1, projectIds: [stock] })
    await sql('select undo_project_assignment_batch_v1($1)', [receipt.batchId])
    await expect(sql('select undo_project_assignment_batch_v1($1)', [receipt.batchId])).rejects.toMatchObject({ code: '40001' })
    expect((await snapshot()).projects).toContainEqual(expect.objectContaining({ id: stock, owners: [owner] }))

    // A subsequent checked batch on another project invalidates the old undo.
    const newVersions = { [stock]: (await snapshot()).projects.find((row: { id: string }) => row.id === stock).review_version }
    const previous = await assign(owner, newVersions)
    const newest = await sql("select assign_projects_v1('stock',$1,$2,2026,4,$3) as result",
      [[other], editor, { [other]: '0' }])
    await expect(sql('select undo_project_assignment_batch_v1($1)', [previous.result.batchId]))
      .rejects.toMatchObject({ message: 'NEWER_ASSIGNMENT_BATCH' })
    await sql('select undo_project_assignment_batch_v1($1)', [newest.result.batchId])

    // One admin keeps a replacement uncommitted. A second sees the old count,
    // but cannot release based on either a locked scope or a same-count swap.
    const beforeSwap = await review()
    await second.query('reset role; begin')
    await second.query('update building_assignments set building_id=$1 where building_id=$2', [other, stock])
    await expect(release(beforeSwap)).rejects.toMatchObject({ code: '55P03' })
    await second.query('commit')
    await expect(release(beforeSwap)).rejects.toMatchObject({ code: '40001' })
    const afterSwap = await review()
    expect(afterSwap.review_version).not.toBe(beforeSwap.review_version)
    await second.query("update app_settings set value='3' where key='current_submission_quarter'")
    await expect(release(afterSwap)).rejects.toMatchObject({ code: '40001' })
    await second.query("update app_settings set value='4' where key='current_submission_quarter'")
    expect((await release(await review())).result).toMatchObject({ stockCount: 1, futureCount: 2 })
    await expect(sql('select set_user_status_v1($1,false)', [owner])).rejects.toMatchObject({ code: '40001' })
    expect((await second.query('select record_year,record_quarter from future_supply_assignments')).rows)
      .toEqual([{ record_year: 2026, record_quarter: 3 }])
    expect((await second.query('select count(*) from building_assignments')).rows[0].count).toBe('0')
  } finally {
    try { await Promise.allSettled([db.end(), second.end()]) }
    finally { if (started) run('pg_ctl', '-m', 'fast', '-w', 'stop') }
  }
}, 30000)
