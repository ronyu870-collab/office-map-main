// @vitest-environment node
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, readFileSync, readdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { it } from 'vitest'

// Explicit opt-in only. A fresh local cluster, two connections on its private socket, no TCP or database URL.
const bin = process.env.T12_TEST_PG_BIN
const migrations = 'supabase/migrations'
function source(stamp) {
  const files = readdirSync(migrations).filter(name => name.startsWith(stamp + '_') && name.endsWith('.sql'))
  assert.equal(files.length, 1, 'Expected one migration at ' + stamp)
  return readFileSync(join(migrations, files[0]), 'utf8')
}
function section(stamp, start, end) {
  const sql = source(stamp)
  const begin = sql.indexOf(start)
  const finish = sql.indexOf(end, begin)
  assert(begin >= 0 && finish > begin, start)
  return sql.slice(begin, finish)
}

const admin = randomUUID()
const operator = randomUUID()
const regular = randomUUID()
const future = randomUUID()
const legacy = randomUUID()

// Use the original writer, sync helper, provenance and baseline tables. Stub only the local
// identity/configuration dependencies and never open an existing Supabase database.
async function seed(query) {
  await query(`
    create role authenticated; create role anon; create role service_role;
    create schema auth; create schema private;
    create table auth.users(id uuid primary key, banned_until timestamptz,deleted_at timestamptz);
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
    grant usage on schema auth,private to authenticated;
    ${section('20260730043721', 'create table public.buildings', 'create table public.building_metrics')}
    ${section('20260730043721', 'create table public.user_roles', 'create table public.messages')}
    ${section('20260730043721', 'create table public.audit_logs', 'create index buildings_active_name_idx')}
    ${section('20260801110130', 'create table public.building_assignments', 'create table public.quarterly_updates')}
    ${section('20260801110130', 'create table public.future_supplies', 'create table public.building_current_data')}
    alter table public.buildings add column quarterly_reporting_enabled boolean default true,add column tracking_scope text default 'tracked',add column merged_into_id uuid;
    alter table public.user_roles add column is_offboarded boolean not null default false;
    alter table public.future_supplies add column quarterly_reporting_enabled boolean default true;
    alter table public.audit_logs add column occurred_at timestamptz default now();
    create table public.site_system_config(key text);
    ${section('20261215060000', 'create or replace function private.unified_allowed', 'create or replace function public.unified_permission_context')}
    create function public.unified_permission_context() returns jsonb language sql stable security definer set search_path='' as $$
      select jsonb_build_object('role', r.role, 'active', true, 'is_offboarded', r.is_offboarded,
        'config', '{"role_ai_policy":{"admin":{"manage":true,"business_write":true},"editor":{"business_write":true}}}'::jsonb)
        from public.user_roles r where r.user_id=auth.uid()
    $$;
    ${section('20261215060000', 'create or replace function private.resolve_unified_role_permission', 'revoke all on function private.unified_context')}
    ${section('20261215060000', 'create or replace function private.can_write_business_data', 'create or replace function private.service_business_write')}
    ${section('20261215100000', 'create or replace function private.is_admin', '-- The legacy dictionary policy')}
    create function private.is_current_submission_period(int,int) returns boolean language sql as $$ select $1=2026 and $2=4 $$;
    ${section('20261008075610', 'create table private.quarterly_submission_requests', '-- Classify only')}
    ${section('20261008075610', 'create function private.quarterly_category_for_grade', '-- Expansion does not')}
    ${section('20261215063000', 'create or replace function private.foundation_actor_v1', 'create table if not exists public.quarterly_publish_snapshots')}
    ${section('20261215100000', 'create or replace function private.require_assignment_admin_v1', '-- Status changes')}
    ${section('20261215103000', 'alter table public.quarterly_submissions', 'create or replace function public.get_quarterly_submission_summary')}
    ${section('20261215103000', 'create table if not exists private.quarterly_override_requests', 'create or replace function public.submit_quarterly_admin_override_v1')}
    ${source('20260910160000')}
    ${section('20261217202000', 'create or replace function private.sync_quarterly_owner_pm_to_master_v1', 'create or replace function public.submit_quarterly_batch_v2')}
    ${section('20261217202000', 'create or replace function public.submit_quarterly_admin_override_v1', 'revoke all on function public.submit_quarterly_batch_v2')}
  `)
  await query(source('20261217143000'))
  await query('insert into auth.users(id) values ($1),($2)', [admin, operator])
  await query("insert into user_roles(user_id,role,chinese_name) values ($1,'admin','管理员'),($2,'editor','编辑员')", [admin, operator])
  await query("insert into buildings(id,name,grade,owner,property_management) values ($1,'测试甲','A','现业主','现物业'),($2,'基线楼','A','现业主','现物业')", [regular, legacy])
  await query("insert into future_supplies(id,name,grade,owner,property_management,location_lng,location_lat) values ($1,'测试乙','A','现业主','现物业',116,40)", [future])
  await query("insert into building_brochure_data(building_id,property_management) values ($1,'现物业')", [regular])
  await query("insert into building_assignments(building_id,project_name,user_id,user_name) values ($1,'测试甲',$2,'编辑员')", [regular, operator])
  for (const [table, idKey, entity] of [['quarterly_submissions', 'building_id', regular], ['future_supply_submissions', 'future_supply_id', future]]) {
    await query(`insert into ${table}(${idKey},user_id,user_name,record_year,record_quarter,total_area,vacant_area,vacancy_rate,asking_rent,management_fee,face_rent,rent_free_period,net_effective_rent,owner,property_management,created_at)
      values($1,$2,'编辑员',2026,4,100,4,4,0,3,55,2,43.270000000000000001,'历史业主',$3,'2026-11-15'),
            ($1,$2,'编辑员',2026,4,100,5,5,50,4,56,2,44,'填报业主','填报物业','2026-11-16')`, [entity, operator, entity === regular ? '历史物业' : null])
  }
}

async function verifyGuards(db, concurrent) {
  const query = (sql, args) => db.query(sql, args)
  const row = async (sql, args) => (await query(sql, args)).rows[0]
  const value = async (sql, args) => Object.values(await row(sql, args))[0]
  const login = async (id = admin) => {
    await query('reset role')
    await query("select set_config('request.jwt.claim.sub', $1, false)", [id])
    await query('set role authenticated')
  }
  const adminQuery = async (sql, args) => (await concurrent.query(sql, args)).rows[0]
  const readMaster = () => adminQuery('select owner, property_management from buildings where id=$1', [regular])
  const historyIds = async (table = 'quarterly_submissions', id = 'building_id', entity = regular) => {
    const result = await concurrent.query(`select id from ${table} where ${id}=$1 order by created_at desc,id desc`, [entity])
    return result.rows.map(record => record.id)
  }
  const futureIds = () => historyIds('future_supply_submissions', 'future_supply_id', future)
  const restore = (key, history, historicalId, latest, sync = false, snapshot = null, quarter = 4) => {
    const stock = !!history.building_id
    const items = JSON.stringify([{ ...history, expected_id: latest }])
    return value("select public.submit_quarterly_admin_override_v1($1,2026,$7,'GradeA',$2,$3,'选择历史版本',$4,$5,$6)",
      [key, stock ? items : '[]', stock ? '[]' : items, historicalId, sync, snapshot, quarter])
  }
  const stage = (building, fields) => value('select public.admin_building_enrichment_stage_v1($1,$2)',
    [building, JSON.stringify(Object.entries(fields).map(([field_key, value]) => ({ field_key, value, source_kind: 'ai_public' })))])
  const versions = async (building, fields) => (await adminQuery(`
    select jsonb_object_agg(field_key,jsonb_build_object('pending_value',pending_value,'pending_generated_at',pending_generated_at)) as versions
    from public.building_field_provenance where building_id=$1 and field_key=any($2)
  `, [building, fields])).versions
  const review = (fields, snapshots, overrides = {}, action = 'accept') =>
    value('select public.admin_building_enrichment_review_v1($1,$2,$3,$4,null,$5)', [regular, action, fields, overrides, snapshots])
  // Observe the lock itself instead of assuming a timing window between two requests.
  async function proveBlocking(operation) {
    const result = operation.then(() => 'unexpected success', error => error.message)
    let waiting = false
    for (let i = 0; i < 200; i++) {
      const state = await adminQuery('select pg_backend_pid()=any(pg_blocking_pids($1)) as waiting', [db.processID])
      if (state.waiting) { waiting = true; break }
      await new Promise(resolve => setTimeout(resolve, 10))
    }
    await concurrent.query('commit')
    assert.equal(waiting, true)
    return result
  }

  await seed(query)
  const expected = { owner: '现业主', property_management: '现物业' }
  const oldHistory = {
    total_area: 100, vacant_area: 4, vacancy_rate: 4, asking_rent: 0, management_fee: 3,
    face_rent: 55, rent_free_period: 2, net_effective_rent: 43.27, owner: '历史业主', property_management: '历史物业', notes: null,
  }
  const stockHistory = { ...oldHistory, building_id: regular }
  const futureHistory = { ...oldHistory, future_supply_id: future, property_management: null }

  await login()
  const direct = () => value("select public.submit_quarterly_admin_override_v1('old',2026,4,'GradeA',$1,'[]','复核')", [JSON.stringify([{ building_id: legacy, owner: '旧值' }])])
  const baseline = await direct()
  assert.equal((await adminQuery('select owner from buildings where id=$1', [legacy])).owner, '旧值')
  await stage(legacy, { owner: '不应写入' })
  await value("select public.admin_building_enrichment_review_v1($1,'accept',array['owner'],'{}',null)", [legacy])
  assert.equal((await adminQuery('select owner from buildings where id=$1', [legacy])).owner, '不应写入')

  // The ordinary override replay remains valid, but the unguarded AI writer is no longer callable.
  await query('reset role')
  await query(source('20261227010200'))
  await query(source('20261227010200'))
  await query(source('20261228001000'))
  await query(source('20261228002000'))
  await query(source('20261228002000'))
  await login()
  assert.deepEqual(await direct(), baseline)
  const readVersion = (id, table = 'buildings') => adminQuery(
    `select owner,property_management,master_version from ${table} where id=$1`,[id])
  const edit = (key,entry) => value("select public.submit_quarterly_admin_override_v1($1,2026,4,'GradeA',$2,$3,'编辑')",
    [key,entry.building_id ? JSON.stringify([entry]) : '[]',entry.future_supply_id ? JSON.stringify([entry]) : '[]'])
  const firstStock = randomUUID(), firstFuture = randomUUID()
  await concurrent.query("insert into buildings(id,name,grade,owner,property_management) values ($1,'首填甲','A','现业主','现物业')",[firstStock])
  await concurrent.query("insert into future_supplies(id,name,grade,owner,property_management,location_lng,location_lat) values ($1,'首填乙','A','现业主','现物业',117,40)",[firstFuture])
  for (const [entity, field, table, projects] of [[firstStock, 'building_id', 'quarterly_submissions', 'buildings'],
    [firstFuture, 'future_supply_id', 'future_supply_submissions', 'future_supplies']]) {
    const snapshot = await readVersion(entity, projects)
    await edit(`first-${field}`, { [field]: entity, expected_id: null, notes: '首次仅改备注' })
    assert.deepEqual(await adminQuery(`select owner,property_management from ${table} where ${field}=$1`,[entity]), expected)
    assert.deepEqual(await readVersion(entity, projects), snapshot)
  }
  const stockVersion = await readVersion(regular)
  await assert.rejects(edit('legacy-restore',{ ...stockHistory,expected_id:(await historyIds())[0] }),/quarterly_master_intent_required/)
  await assert.rejects(value("select public.admin_building_enrichment_review_v1($1,'accept',array['owner'],'{}',null)", [legacy]), { code: '42501' })
  const [latest, old] = await historyIds()
  const [futureLatest, futureOld] = await futureIds()
  await login(operator)
  await assert.rejects(restore('unauth', stockHistory, old, latest), { code: '42501' })
  await assert.rejects(review(['owner'], {}), { code: '42501' })
  await login()
  await query(`set request.headers='{"x-colliers-impersonate-user":"fixture"}'`)
  await assert.rejects(restore('simulated', stockHistory, old, latest), { code: '42501' })
  await assert.rejects(review(['owner'], {}), { code: '42501' })
  await query("set request.headers='{}'")
  await assert.rejects(restore('wrong-quarter', stockHistory, old, latest, false, null, 3), /submission_period_changed/)

  // A restore appends a new quarterly row without changing the master, pending AI values or brochure.
  await stage(regular, { owner: '候选业主', property_management: '候选物业' })
  const priorPending = await versions(regular, ['owner', 'property_management'])
  const receipt = await restore('stock-default', stockHistory, old, latest)
  assert.equal(receipt.regular_count, 1)
  assert.deepEqual(await restore('stock-default', stockHistory, old, latest), receipt)
  await assert.rejects(restore('stock-default', stockHistory, old, latest, true, expected), /payload_mismatch/)
  assert.deepEqual(await readMaster(), expected)
  assert.deepEqual(await versions(regular, ['owner', 'property_management']), priorPending)
  assert.equal((await adminQuery("select property_management from building_brochure_data where building_id=$1", [regular])).property_management, '现物业')
  assert.deepEqual((await adminQuery("select details from audit_logs where details->>'request_id'='stock-default'")).details.master_synced_fields, {})
  let [saved] = await historyIds()
  const reflected = await adminQuery('select user_id,actual_operator_id,asking_rent,net_effective_rent,owner,property_management from quarterly_submissions where id=$1', [saved])
  assert.deepEqual(reflected, { user_id: operator, actual_operator_id: admin, asking_rent: '0', net_effective_rent: '43.270000000000000001', owner: '历史业主', property_management: '历史物业' })
  await assert.rejects(restore('stale', stockHistory, old, latest), /quarterly_override_conflict/)
  await assert.rejects(restore('wrong-target', stockHistory, futureOld, saved), /quarterly_restore_source_conflict/)
  await assert.rejects(restore('wrong-values', { ...stockHistory, owner: '假冒业主' }, old, saved, true, expected), /quarterly_restore_source_conflict/)
  assert.equal((await historyIds()).length, 3)

  const note = { building_id:regular, expected_id:saved, notes:'仅改备注' }
  await edit('notes-stock',note)
  saved = (await historyIds())[0]
  assert.deepEqual(await readVersion(regular),stockVersion)
  assert.deepEqual(await adminQuery('select owner,property_management,notes from quarterly_submissions where id=$1',[saved]),
    {owner:'历史业主',property_management:'历史物业',notes:'仅改备注'})
  await assert.rejects(edit('notes-stock',{...note,owner:'不同意图',master_expected:stockVersion}),/payload_mismatch/)
  await edit('stock-owner', {building_id:regular, expected_id:saved, owner:'仅更新业主', master_expected:stockVersion})
  saved = (await historyIds())[0]
  assert.deepEqual(await readMaster(),{owner:'仅更新业主',property_management:'现物业'})
  assert.equal((await adminQuery('select property_management from building_brochure_data where building_id=$1',[regular])).property_management,'现物业')
  await concurrent.query("update buildings set owner='现业主' where id=$1",[regular])
  await assert.rejects(edit('stale-version', {building_id:regular,expected_id:saved,owner:'禁止覆盖',master_expected:stockVersion}),/quarterly_master_conflict/)
  await stage(regular,{owner:'候选业主'})
  const pendingBeforeFailure = await versions(regular,['owner','property_management'])
  const beforeChange = await readVersion(regular)
  // Opt-in sync must check both the stock master and the brochure after the concurrent writer commits.
  await concurrent.query('begin')
  await concurrent.query("update buildings set owner='并发修改' where id=$1", [regular])
  const conflict = await proveBlocking(restore('stale-master', stockHistory, old, saved, true, beforeChange))
  assert.equal(conflict, 'quarterly_master_conflict')
  assert.equal((await historyIds()).length, 5)
  const beforeSync = await readVersion(regular)
  const readBrochure = () => adminQuery(
    'select id, property_management, master_version from building_brochure_data where building_id = $1 order by created_at desc, id desc limit 1',
    [regular],
  )
  await assert.rejects(restore('no-brochure-snapshot', stockHistory, old, saved, true, beforeSync), /quarterly_master_conflict/)
  const checked = { ...beforeSync, latest_brochure: await readBrochure() }
  await concurrent.query('begin')
  await concurrent.query("update building_brochure_data set property_management='楼书刚更新' where building_id=$1", [regular])
  assert.equal(await proveBlocking(restore('stale-brochure', stockHistory, old, saved, true, checked)),
    'quarterly_master_conflict')
  assert.equal((await historyIds()).length, 5)
  assert.deepEqual(await readVersion(regular), beforeSync)
  assert.deepEqual(await versions(regular, ['owner', 'property_management']), pendingBeforeFailure)
  const then = { ...beforeSync, latest_brochure: await readBrochure() }
  await concurrent.query('begin')
  await concurrent.query("insert into building_brochure_data(building_id,property_management) values ($1,'楼书刚更新')",[regular])
  assert.equal(await proveBlocking(edit('new-brochure', {building_id:regular,expected_id:saved,property_management:'新物业',master_expected:then})),
    'quarterly_master_conflict')
  const latestBrochure = await readBrochure()
  await restore('sync-opt-in', stockHistory, old, saved, true, { ...beforeSync, latest_brochure: latestBrochure })
  assert.deepEqual(await readMaster(), { owner: '历史业主', property_management: '历史物业' })
  assert.equal((await adminQuery("select property_management from building_brochure_data where id=$1", [latestBrochure.id])).property_management, '历史物业')
  assert.equal((await versions(regular, ['owner'])).owner.pending_value, null)
  const audit = (await adminQuery("select details from audit_logs where details->>'request_id'='sync-opt-in'")).details
  assert.deepEqual(audit.master_synced_fields.owner, { old: '并发修改', new: '历史业主' })
  assert.deepEqual(audit.master_synced_fields.brochure_property_management, {
    id: latestBrochure.id, old: '楼书刚更新', new: '历史物业',
  })
  assert.equal(audit.restore_version_id, old)
  assert.equal(audit.sync_master, true)

  const beforeArea = (await historyIds())[0]
  await concurrent.query('update buildings set leasable_area=120 where id=$1', [regular])
  await assert.rejects(edit('area-notes', {building_id:regular,expected_id:beforeArea,notes:'仅改备注'}), /quarterly_master_area_changed/)
  await assert.rejects(restore('area-stale', stockHistory, old, beforeArea), /quarterly_master_area_changed/)
  const recomputed = { ...stockHistory, total_area:120, vacancy_rate:3.33 }
  await assert.rejects(restore('area-forged', { ...recomputed, vacancy_rate:4 }, old, beforeArea), /quarterly_restore_source_conflict/)
  const areaReceipt = await restore('area-current', recomputed, old, beforeArea)
  const areaRow = await adminQuery('select total_area,vacancy_rate from quarterly_submissions where id=$1', [(await historyIds())[0]])
  assert.equal(Number(areaRow.total_area), 120)
  assert.equal(Number(areaRow.vacancy_rate), 3.33)
  await concurrent.query('update buildings set leasable_area=130 where id=$1', [regular])
  assert.deepEqual(await restore('area-current', recomputed, old, beforeArea), areaReceipt)

  // Future supply has no brochure, and a blank PM should never clear the current value.
  await restore('future-default', futureHistory, futureOld, futureLatest)
  assert.deepEqual(await adminQuery('select owner,property_management from future_supplies where id=$1', [future]), expected)
  const futureVersion = await readVersion(future,'future_supplies')
  await edit('notes-future',{future_supply_id:future,expected_id:(await futureIds())[0],notes:'仅改未来备注'})
  const [futureNext] = await futureIds()
  assert.deepEqual(await readVersion(future,'future_supplies'),futureVersion)
  await restore('future-sync', futureHistory, futureOld, futureNext, true, futureVersion)
  assert.deepEqual(await adminQuery('select owner,property_management from future_supplies where id=$1', [future]), { owner: '历史业主', property_management: '现物业' })
  await edit('direct',{ building_id: legacy, expected_id:(await historyIds('quarterly_submissions','building_id',legacy))[0],
    owner: '常规编辑',master_expected:await readVersion(legacy) })
  assert.equal((await adminQuery('select owner from buildings where id=$1', [legacy])).owner, '常规编辑')

  // Explicitly checked absence is allowed for a stock project without a brochure.
  const { id: archived } = await adminQuery(
    "insert into quarterly_submissions(building_id,user_id,user_name,record_year,record_quarter,property_management,created_at) " +
    "values($1,$2,'编辑员',2026,4,'曾用物业','2026-01-01') returning id", [legacy, operator])
  const [current] = await historyIds('quarterly_submissions', 'building_id', legacy)
  const historical = Object.fromEntries(Object.keys(oldHistory).map(key => [key, null]))
  await restore('without-brochure', { ...historical, building_id: legacy, property_management: '曾用物业' }, archived, current, true,
    { ...await readVersion(legacy), latest_brochure: null })
  assert.equal((await adminQuery('select property_management from buildings where id=$1', [legacy])).property_management, '曾用物业')
  assert.equal(await adminQuery('select id from building_brochure_data where building_id=$1', [legacy]), undefined)

  // Explicit clear skips the field. The other two cover an edited and an untouched candidate.
  const fields = ['owner', 'property_management', 'building_height']
  await stage(regular, { owner: '候选业主', property_management: '候选物业', building_height: '155' })
  const snapshot = await versions(regular, fields)
  const mixed = await review(fields, snapshot, { owner: '   ', property_management: ' 人工物业 ' })
  assert.equal(mixed.count, 2)
  assert.deepEqual(mixed.fields, ['property_management', 'building_height'])
  assert.deepEqual(await readMaster(), { owner: '历史业主', property_management: '人工物业' })
  assert.equal((await adminQuery('select building_height from building_brochure_data where id=$1', [latestBrochure.id])).building_height, '155')
  assert.equal((await versions(regular, ['owner'])).owner.pending_value, '候选业主')
  const one = { owner: snapshot.owner }
  const skip = await review(['owner'], one, { owner: null })
  assert.equal(skip.count, 0)
  assert.equal((await versions(regular, ['owner'])).owner.pending_value, '候选业主')
  await assert.rejects(review(['owner'], one, { property_management: '越界' }), /INVALID_REVIEW_FIELDS/)
  await assert.rejects(review(['owner', 'owner'], one), /INVALID_REVIEW_FIELDS/)
  await assert.rejects(review(['owner'], {}), /INVALID_REVIEW_FIELDS/)

  // Same value, newer generation. Even a delayed rejection must not consume the new suggestion.
  await concurrent.query('begin')
  await concurrent.query("update building_field_provenance set pending_generated_at=clock_timestamp() where building_id=$1 and field_key='owner'", [regular])
  const stale = await proveBlocking(review(['owner'], one))
  assert.equal(stale, 'STALE_ENRICHMENT')
  await assert.rejects(review(['owner'], one, {}, 'reject'), /STALE_ENRICHMENT/)
  await assert.rejects(review(['owner'], one, {}, 'mark_na'), /STALE_ENRICHMENT/)
  const fresh = await versions(regular, ['owner'])
  const valid = await review(['owner'], fresh, {}, 'reject')
  assert.equal(valid.count, 1)
  await assert.rejects(review(['owner'], fresh, { owner: '重放' }), /STALE_ENRICHMENT/)

  // A bad numeric field rolls back the entire review.
  await stage(regular, { owner: '禁止部分写入', building_floors: '10', building_height: '155' })
  const invalidFields = ['owner', 'building_floors', 'building_height']
  const next = await versions(regular, invalidFields)
  await assert.rejects(review(invalidFields, next, { building_floors: '2.5' }), /INVALID_ENRICHMENT_VALUE/)
  await assert.rejects(review(invalidFields, next, { building_height: '-1' }), /INVALID_ENRICHMENT_VALUE/)
  assert.equal((await readMaster()).owner, '历史业主')
  assert.deepEqual(await versions(regular, invalidFields), next)
  const metaOnly = { metro_access: { pending_value: null, pending_generated_at: null } }
  const leed = { leed_certification: {pending_value:null,pending_generated_at:null} }
  await assert.rejects(review(['owner'],await versions(regular,['owner']),{},'mark_na'),/INVALID_REVIEW_FIELDS/)
  await concurrent.query('begin')
  await concurrent.query("update building_brochure_data set metro_access='刚录入' where id=$1",[latestBrochure.id])
  assert.equal(await proveBlocking(review(['metro_access'],metaOnly,{},'mark_na')),'STALE_ENRICHMENT')
  await concurrent.query("update buildings set leed_certification='已认证' where id=$1",[regular])
  await assert.rejects(review(['leed_certification'],leed,{},'mark_na'),/STALE_ENRICHMENT/)
  await concurrent.query("update buildings set leed_certification='' where id=$1",[regular])
  await concurrent.query('begin')
  await concurrent.query("insert into building_brochure_data(building_id,green_building_standard,metro_access) values($1,'认证后备',' 　')",[regular])
  assert.equal(await proveBlocking(review(['leed_certification'],leed,{},'mark_na')),'STALE_ENRICHMENT')
  assert.equal((await review(['metro_access'], metaOnly, {}, 'mark_na')).count, 1)
}

it.runIf(bin)('replays quarterly and enrichment guards and checks stale master, brochure and suggestion races', async () => {
  const { Client } = createRequire(import.meta.url)('pg')
  const dir = mkdtempSync(process.platform === 'darwin' ? '/private/tmp/t12-history-' : '/tmp/t12-history-')
  const run = (tool, ...args) => execFileSync(join(bin, tool), ['-D', join(dir, 'db'), ...args], { stdio: 'pipe' })
  const config = { host: dir, port: 56123, user: 'postgres', database: 'postgres', ssl: false, connectionTimeoutMillis: 3000 }
  const db = new Client(config)
  const concurrent = new Client(config)
  let started = false
  try {
    run('initdb', '-U', 'postgres', '--auth-local=trust', '--auth-host=reject', '--no-locale', '-E', 'UTF8')
    run('pg_ctl', '-l', join(dir, 'server.log'), '-o', `-h '' -k ${dir} -p 56123`, '-w', 'start')
    started = true
    await Promise.all([db.connect(), concurrent.connect()])
    assert.equal((await db.query('show listen_addresses')).rows[0].listen_addresses, '')
    assert.equal((await db.query('show unix_socket_directories')).rows[0].unix_socket_directories, dir)
    await db.query("set statement_timeout='6s'")
    await concurrent.query("set statement_timeout='6s'")
    await verifyGuards(db, concurrent)
  } finally {
    try { await Promise.allSettled([db.end(), concurrent.end()]) }
    finally { if (started) run('pg_ctl', '-m', 'fast', '-w', 'stop') }
  }
}, 45000)
