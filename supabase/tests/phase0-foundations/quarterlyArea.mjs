import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { read } from './fixture.mjs'

export async function quarterlyArea({ query, value, login, actor, owner, a, f }) {
  await query('reset role')
  const migration = await read('20261228001000')
  await query(migration)
  await query(migration)
  const admin = async (id, patch) => {
    await login(actor)
    return value("select submit_quarterly_admin_override_v1($1,2026,4,'GradeA',$2,'[]','核对面积')",
      [id, JSON.stringify([{ building_id: a, ...patch }])])
  }
  const master = async () => {
    await query('reset role')
    return (await query('select owner,property_management from buildings where id=$1', [a])).rows[0]
  }
  const setArea = async area => {
    await query('reset role')
    await query('update buildings set leasable_area=$2 where id=$1', [a, area])
  }
  const stale = { code: '22023', message: 'quarterly_master_area_changed' }
  // First admin edit and first workbook import: the defaults visible at
  // analysis time are already stale by the time the two requests arrive.
  const [first, gradeA, gradeB] = [randomUUID(), randomUUID(), randomUUID()]
  await query(`insert into buildings(id,name,grade,is_active,leasable_area,owner,property_management)
    values ($1,'代填','A',true,100,'默认业主','默认物业'),
           ($2,'导入甲','A',true,100,'默认业主','默认物业'),
           ($3,'导入乙','B',true,100,'默认业主','默认物业')`, [first, gradeA, gradeB])
  await query(`update buildings set owner='最新业主',property_management='最新物业',
    leasable_area=case when id=$3 then 80 else 100 end where id in ($1,$2,$3)`, [first, gradeA, gradeB])
  const importRow = async (request, tab, id, area) => {
    await login(actor)
    const rows = [{ building_id: id, total_area: area, asking_rent: 200, expected_id: null }]
    return value("select submit_quarterly_admin_override_v1($1,2026,4,$2,$3,'[]','首次填报')",
      [request, tab, JSON.stringify(rows)])
  }
  await importRow('first-admin', 'GradeA', first, 100)
  await importRow('excel-a', 'GradeA', gradeA, 100)
  await assert.rejects(importRow('excel-b', 'GradeB', gradeB, 100), stale)
  await query('reset role')
  assert.equal(await value("select count(*)::int from private.quarterly_override_requests where request_id='excel-b'"), 0)
  assert.equal(await value("select count(*)::int from quarterly_submissions where building_id=$1", [gradeA]), 1)
  await importRow('excel-b-retry', 'GradeB', gradeB, 80)
  await query('reset role')
  for (const id of [first, gradeA, gradeB]) {
    assert.deepEqual((await query(`select b.owner,b.property_management,s.owner as snapshot_owner,
      s.property_management as snapshot_pm from buildings b join quarterly_submissions s on b.id=s.building_id
      where b.id=$1`, [id])).rows, [
      { owner: '最新业主', property_management: '最新物业', snapshot_owner: '最新业主', snapshot_pm: '最新物业' },
    ])
  }
  assert.equal(await value(`select count(*)::int from audit_logs where details->>'request_id'
    in ('first-admin','excel-a','excel-b-retry') and details->'master_synced_fields'='{}'::jsonb`), 3)
  console.log('PASS sparse first edits preserve locked defaults and Grade B retry leaves Grade A at one version')

  await setArea(120)
  await admin('before-area', { total_area: 120, vacant_area: 12, vacancy_rate: 10, owner: '旧业主', property_management: '旧物业' })
  await query('reset role')
  await query("update buildings set leasable_area=100, owner='新业主',property_management='新物业' where id=$1", [a])
  await assert.rejects(admin('inherited', { asking_rent: 10 }), stale)
  const correction = { total_area: 100, vacancy_rate: 12 }
  const receipt = await admin('correction', correction)
  assert.deepEqual(await master(), { owner: '新业主', property_management: '新物业' })
  assert.deepEqual(await value("select details->'master_synced_fields' from audit_logs where details->>'request_id'='correction'"), {})
  assert.equal(await value('select owner from quarterly_submissions where building_id=$1 order by created_at desc limit 1', [a]), '旧业主')
  console.log('PASS area-only correction preserves master and submission metadata')
  const correctedId = await value('select id from quarterly_submissions where building_id=$1 order by created_at desc,id desc limit 1', [a])
  await login(owner)
  const synced = { building_id: a, seen_override_id: correctedId, total_area: 100, vacant_area: 12, vacancy_rate: 12,
    asking_rent: 201, owner: '旧业主', property_management: '旧物业', owner_edited: false, property_management_edited: false }
  await query("select * from submit_quarterly_batch_v2($1,$2,'原同事',2026,4,'GradeA',$3)",
    [randomUUID(), owner, JSON.stringify([synced])])
  assert.deepEqual(await master(), { owner: '新业主', property_management: '新物业' })
  const latest = (await query(`select id,owner,property_management,asking_rent::float8 from quarterly_submissions
    where building_id=$1 order by created_at desc,id desc limit 1`, [a])).rows[0]
  assert.deepEqual([latest.owner,latest.property_management,latest.asking_rent], ['旧业主','旧物业',201])
  console.log('PASS quote-only submission after accepting an area override retains historical labels without master sync')

  await setArea(80)
  const restore = { expected_id: latest.id, total_area: 80, vacant_area: 12, vacancy_rate: 15, asking_rent: 190 }
  await assert.rejects(admin('old-restore', { ...restore, total_area: 120, vacancy_rate: 10 }), stale)
  await assert.rejects(admin('over-limit', { ...restore, vacant_area: 81 }), /vacant_area_exceeds_total/)
  await admin('restore', restore)
  assert.deepEqual(await master(), { owner: '新业主', property_management: '新物业' })
  assert.deepEqual(await value(`select jsonb_build_array(total_area,vacant_area,vacancy_rate)
    from quarterly_submissions where building_id=$1 order by created_at desc,id desc limit 1`, [a]), [80,12,15])
  await setArea(100)
  await admin('reset-denominator', correction)
  console.log('PASS restore accepts reviewed master area and recalculated percentage with expected_id')

  await admin('owner-only', { owner: '指定业主' })
  assert.deepEqual(await master(), { owner: '指定业主', property_management: '新物业' })
  await admin('pm-only', { property_management: '指定物业' })
  const expected = { owner: '指定业主', property_management: '指定物业' }
  assert.deepEqual(await master(), expected)
  console.log('PASS explicitly edited owner and management sync independently')

  let seen = await value('select id from quarterly_submissions where building_id=$1 order by created_at desc limit 1', [a])
  const batch = async (id, area, fields = {}) => {
    await login(owner)
    return (await query("select * from submit_quarterly_batch_v2($1,$2,'原同事',2026,4,'GradeA',$3)",
      [id, owner, JSON.stringify([{ building_id: a, total_area: area, seen_override_id: seen, ...fields }])])).rows[0]
  }
  const count = async () => {
    await query('reset role')
    return value('select count(*)::int from quarterly_submissions where building_id=$1', [a])
  }
  const before = await count()
  const key = randomUUID()
  for (const area of [120, null]) {
    await assert.rejects(admin('stale', { total_area: area }), stale)
    await assert.rejects(batch(key, area), stale)
  }
  assert.equal(await count(), before)
  assert.equal(await value("select count(*)::int from private.quarterly_override_requests where request_id='stale'"), 0)
  assert.equal(await value('select count(*)::int from private.quarterly_submission_requests where request_id=$1', [key]), 0)
  console.log('PASS stale or null areas rejected by both RPCs without inserts or receipts')
  const selfReceipt = await batch(key, 100)
  assert.deepEqual(await master(), expected)
  await setArea(90)
  assert.deepEqual(await batch(key, 100), selfReceipt)
  assert.deepEqual(await admin('correction', correction), receipt)
  await assert.rejects(batch(key, 90), /submission_request_payload_mismatch/)
  await assert.rejects(admin('correction', { total_area: 90 }), /submission_request_payload_mismatch/)
  assert.equal(await count(), before + 1)
  console.log('PASS both receipts replay after master changes without duplicate rows')
  await batch(randomUUID(), 90, {
    owner: '旧默认业主', owner_from_master: true,
    property_management: '旧默认物业', property_management_from_master: true,
  })
  assert.deepEqual(await master(), expected)
  await batch(randomUUID(), 90, { owner: '旧业主', property_management: '旧物业' })
  assert.deepEqual(await master(), expected)
  await batch(randomUUID(), 90, { owner: '手填业主', owner_edited: true, property_management: '旧物业' })
  assert.deepEqual(await master(), { owner: '手填业主', property_management: '指定物业' })
  await batch(randomUUID(), 90, { owner: '旧业主', property_management: '手填物业', property_management_edited: true })
  assert.deepEqual(await master(), { owner: '手填业主', property_management: '手填物业' })
  console.log('PASS batch defaults do not overwrite master but explicit edits sync')
  for (const area of [null, 0, -1]) {
    await setArea(area)
    assert.equal((await batch(randomUUID(), 120)).regular_count, 1)
    assert.equal((await admin('fallback-' + area, { total_area: 120 })).regular_count, 1)
    await query('reset role')
    // Use the current override id on the next self-submission.
    seen = await value('select id from quarterly_submissions where building_id=$1 order by created_at desc limit 1', [a])
  }
  await login(actor)
  const future = JSON.stringify([{ future_supply_id: f, total_area: 4321 }])
  assert.equal((await value("select submit_quarterly_admin_override_v1('future',2026,4,'GradeA','[]',$1)", [future])).future_count, 1)
  await query('reset role')
  const futureSeen = await value('select id from future_supply_submissions where future_supply_id=$1 order by created_at desc,id desc limit 1', [f])
  await login(owner)
  assert.equal(await value("select future_count from submit_quarterly_batch_v2($1,$2,'原同事',2026,4,'GradeA','[]',$3)",
    [randomUUID(), owner, JSON.stringify([{ future_supply_id: f, total_area: 1234, seen_override_id: futureSeen }])]), 1)
  await query('reset role')
  await query('delete from quarterly_submissions where building_id = any($1)', [[first, gradeA, gradeB]])
  await query('delete from buildings where id = any($1)', [[first, gradeA, gradeB]])
  console.log('PASS missing/nonpositive master permits historical area and future supply stays independent')
}
