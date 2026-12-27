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
  await batch(randomUUID(), 90, { owner: '手填业主', property_management: '手填物业' })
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
  console.log('PASS missing/nonpositive master permits historical area and future supply stays independent')
}
