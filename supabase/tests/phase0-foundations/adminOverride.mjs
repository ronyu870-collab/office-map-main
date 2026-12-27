import { quarterlyArea } from './quarterlyArea.mjs'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { read, section } from './fixture.mjs'

export async function adminOverride({query, value, login, actor, owner, viewer, live}) {
  await query('reset role')
  await query("create function private.is_current_submission_period(y integer,q integer) returns boolean language sql as $$ select y=2026 and q=4 $$")
  const original=await read('20261008075610')
  await query(section(original,'create table public.quarterly_submission_provenance','create policy "owners read'))
  await query(section(original,'create function private.quarterly_category_for_grade','-- Expansion does not'))
  await query(`grant insert,update,delete on quarterly_submissions,future_supply_submissions to authenticated;
    create policy "business writers insert own quarterly submissions" on quarterly_submissions for insert to authenticated with check(true);
    create policy "business writers insert own future submissions" on future_supply_submissions for insert to authenticated with check(true);
    create function public.submit_quarterly_batch(uuid,text,integer,integer,text,jsonb,jsonb) returns int language sql as $$select 1$$;`)
  const migration=await read('20261215103000')
  await query(migration)
  await query(migration)
  assert.equal(await value("select count(*)::int from quarterly_submissions where owner_user_id is distinct from user_id or actual_operator_id is distinct from user_id"),0)
  const [a,b,f]=[randomUUID(),randomUUID(),randomUUID()]
  await query("insert into buildings(id,name,is_active) values($1,'甲',true),($2,'乙',true)",[a,b])
  await query("insert into future_supplies(id,name,location_lng,location_lat) values($1,'丙',1,1)",[f])
  await query("insert into building_assignments(building_id,project_name,user_id,user_name) values($1,'甲',$2,'原同事')",[a,owner])
  await query("insert into future_supply_assignments(future_supply_id,user_id,record_year,record_quarter) values($1,$2,2026,4)",[f,owner])
  const override=(pct=15,id='req')=>value("select submit_quarterly_admin_override_v1($1,2026,4,'GradeA',$2,$3,'核实')",
    [id,JSON.stringify([{building_id:a,vacancy_rate:pct,asking_rent:78},{building_id:b,asking_rent:80}]),JSON.stringify([{future_supply_id:f,asking_rent:85}])])
  const versions=()=>value('select admin_lease_versions_v1($1)',[live])
  const departed=await value("select user_id from user_roles where role='admin' and is_offboarded limit 1")
  assert.ok(departed)
  await login(departed)
  await assert.rejects(override(),{code:'42501'})
  await assert.rejects(versions(),{code:'42501'})
  await assert.rejects(query("select submit_quarterly_batch_v2(null,$1,'离职',2026,4,'GradeA')",[departed]),{code:'42501'})
  await login(viewer)
  await assert.rejects(versions(),{code:'42501'})
  await login(owner)
  await assert.rejects(override(),{code:'42501'})
  const self=seen=>query("select * from submit_quarterly_batch_v2($1,$2,'原同事',2026,4,'GradeA',$3)",[randomUUID(),owner,JSON.stringify([{building_id:a,asking_rent:72,seen_override_id:seen}])])
  for (const [table,key,id] of [['quarterly_submissions','building_id',a],['future_supply_submissions','future_supply_id',f]]) {
    for (const sql of [`insert into ${table}(${key},user_id,record_year,record_quarter) values($1,$2,2026,4)`,
      `update ${table} set user_id=$2 where ${key}=$1`,`delete from ${table} where ${key}=$1 and user_id=$2`]) {
      await assert.rejects(query(sql,[id,owner]),{code:'42501'})
    }
  }
  await assert.rejects(query('select submit_quarterly_batch(null,null,null,null,null,null,null)'),{code:'42501'})
  await self()
  console.log('PASS authenticated direct INSERT/UPDATE/DELETE and legacy submission RPC rejected; v2 succeeds')
  await login(actor)
  await query(`set request.headers='{"x-colliers-impersonate-user":"test"}'`)
  await assert.rejects(override(),{code:'42501'})
  await query("set request.headers='{}'")
  await assert.rejects(override(101),/numeric_range/)
  await assert.rejects(override('NaN'),/numeric/)
  const receipt=await override()
  assert.deepEqual(await override(),receipt)
  await assert.rejects(override(18),/payload_mismatch/)
  assert.equal(receipt.regular_count,2)
  assert.equal(receipt.future_count,1)
  // The preceding concurrency test deliberately leaves a synthetic voided rival.
  const family=await versions()
  assert.deepEqual(family.filter(r=>r.record_status!=='voided').map(r=>r.version_no),[3,2,1])
  assert.equal(family.filter(r=>r.record_status==='active').length,1)
  const current=family.find(r=>r.record_status==='active')
  for (const patch of [{transaction_date:'2026-07-01',transaction_year:2026,transaction_quarter:'Q2'},
    {transaction_year:2026},{transaction_quarter:'Q2'},{transaction_date:'2025-04-01'}]) {
    await assert.rejects(query('select revise_lease_transaction_v1($1,$2,$3)',[current.id,current.updated_at,patch]),/LEASE_DATE_PERIOD_MISMATCH/)
  }
  await assert.rejects(query("select submit_quarterly_admin_override_v1('old',2026,2,'GradeA',$1,'[]','核实')",[JSON.stringify([{building_id:a,asking_rent:1}])]),/submission_period_changed/)
  const revised=await value("select revise_lease_transaction_v1($1,$2,$3,'复核','override-v4')",[current.id,current.updated_at,{area_sqm:400,transaction_year:2026,transaction_quarter:'Q2',transaction_date:'2026-06-30'}])
  assert.equal(revised.transaction_quarter,'Q2')
  assert.equal(revised.transaction_date,'2026-06-30')
  assert.equal(revised.version_no,4)
  await assert.rejects(query("select void_lease_transaction_v1($1,'  ')",[revised.id]),/VOID_REASON_REQUIRED/)
  await query("select void_lease_transaction_v1($1,'重复')",[revised.id])
  assert.equal((await value('select admin_lease_versions_v1(null,null,true)')).some(r=>r.id===revised.id&&r.void_reason==='重复'),true)
  await query('select restore_lease_transaction_v1($1)',[revised.id])
  await query('reset role')
  assert.equal(await value("select count(*)::int from audit_logs where action_type='LEASE_TRANSACTION_REVISE' and details->>'is_admin_override'='true'"),1)
  const row=await value("select to_jsonb(s) from quarterly_submissions s where building_id=$1 and submission_source='admin_override'",[a])
  assert.equal(row.actual_operator_id,actor)
  assert.equal(row.owner_user_id,owner)
  assert.equal(row.user_id,owner)
  assert.equal(await value("select owner_user_id from future_supply_submissions where future_supply_id=$1",[f]),owner)
  assert.equal(await value("select user_id from get_quarterly_submission_summary(2026,4) where building_id=$1",[a]),owner)
  assert.equal(await value("select count(*)::int from audit_logs where action_type='ADMIN_QUARTERLY_OVERRIDE'"),3)
  assert.deepEqual(await value("select details->'changed_fields'->'asking_rent' from audit_logs where action_type='ADMIN_QUARTERLY_OVERRIDE' and target_id=$1",[a]),{old:72,new:78})
  await login(owner)
  await assert.rejects(self(),/quarterly_override_conflict/)
  await assert.rejects(self(randomUUID()),/quarterly_override_conflict/)
  await self(row.id)
  await query('reset role')
  assert.equal(await value("select count(*)::int from quarterly_submissions where building_id=$1 and actual_operator_id=$2 and owner_user_id=$2 and submission_source='self'",[a,owner]),2)
  const source=randomUUID()
  await query(`insert into lease_transactions(id,company,new_building,submitter_id,submitter_name,original_submitter_id,
    original_submitter_name,updated_at,transaction_date,lease_term_months,transaction_year,transaction_quarter)
    values($1,'租户','甲楼',$2,'经办',$2,'经办','2026-01-01','2025-01-15',12,2025,'Q1')`,[source,owner])
  await query(`select lease_expiry_review_save($1,$2,0,md5(private.lease_expiry_source_v2('live',$2)::text),
    $3,'missing_info','跟进原文','证据页','live')`,[owner,source,randomUUID()])
  const followUp=id=>value("select to_jsonb(r)-'source_id'-'live_source_id' from lease_expiry_reviews r where source_kind='live' and source_id=$1 and live_source_id=$1",[id])
  const newFamily=await value("select family_id from lease_transactions where id=$1",[source])
  const before=await followUp(source)
  assert.ok(before)
  await login(actor)
  const activeCount=()=>value('select count(*)::int from lease_transactions_active_v1 where family_id=$1',[newFamily])
  const next=await value("select revise_lease_transaction_v1($1,'2026-01-01',$2,'核实面积','admin-v2')",[source,{area_sqm:456}])
  assert.deepEqual([next.version_no,next.family_id,next.original_submitter_id,next.modified_by],[2,newFamily,owner,actor])
  assert.equal(await activeCount(),1)
  await query("select void_lease_transaction_v1($1,'重复')",[next.id])
  assert.equal(await activeCount(),0)
  await query("select restore_lease_transaction_v1($1)",[next.id])
  assert.equal(await activeCount(),1)
  await query('reset role')
  assert.deepEqual(await followUp(next.id),before)
  assert.equal(await value("select count(*)::int from lease_expiry_review_events where source_id=$1 and source_kind='live'",[next.id]),1)
  console.log('PASS admin V1 to V2 retained original reporter, follow-up and event, active count 1 -> 0 -> 1')

  // Verify owner & property_management master sync migration on real PostgreSQL 17
  await query('reset role')
  await query('alter table public.buildings add column if not exists quarterly_reporting_enabled boolean not null default true')
  await query('alter table public.future_supplies add column if not exists quarterly_reporting_enabled boolean not null default true')
  const syncMigration = await read('20261217202000')
  await query(syncMigration)
  await query(syncMigration)
  const latestAdminRowId = await value("select id::text from quarterly_submissions where building_id=$1 and record_year=2026 and record_quarter=4 order by created_at desc,id desc limit 1", [a])
  await login(owner)
  await query("select * from submit_quarterly_batch_v2($1,$2,'原同事',2026,4,'GradeA',$3)", [
    randomUUID(), owner,
    JSON.stringify([{ building_id: a, asking_rent: 76, owner: '同事新业主', property_management: '同事新物业', seen_override_id: latestAdminRowId }]),
  ])
  await query('reset role')
  assert.deepEqual(
    (await query('select owner, property_management from buildings where id=$1', [a])).rows[0],
    { owner: '同事新业主', property_management: '同事新物业' },
  )
  await login(actor)
  await value("select submit_quarterly_admin_override_v1($1,2026,4,'GradeA',$2,$3,'同步主档案与恢复验证')", [
    'sync-req-1',
    JSON.stringify([{ building_id: a, asking_rent: 82, owner: '管理员同步业主', property_management: '管理员同步物业' }]),
    JSON.stringify([{ future_supply_id: f, asking_rent: 90, owner: '未来新业主', property_management: '未来新物业' }]),
  ])
  // Empty owner/pm should NOT wipe master values
  await value("select submit_quarterly_admin_override_v1($1,2026,4,'GradeA',$2,'[]','空值不覆盖主档')", [
    'sync-req-2',
    JSON.stringify([{ building_id: a, asking_rent: 83, owner: null, property_management: '   ' }]),
  ])
  await query('reset role')
  assert.deepEqual(
    (await query('select owner, property_management from buildings where id=$1', [a])).rows[0],
    { owner: '管理员同步业主', property_management: '管理员同步物业' },
  )
  assert.deepEqual(
    (await query('select owner, property_management from future_supplies where id=$1', [f])).rows[0],
    { owner: '未来新业主', property_management: '未来新物业' },
  )
  const syncedAudit = await value("select details->'master_synced_fields' from audit_logs where action_type='ADMIN_QUARTERLY_OVERRIDE' and target_id=$1 and details->>'request_id'='sync-req-1'", [a])
  assert.deepEqual(syncedAudit, {
    owner: { old: '同事新业主', new: '管理员同步业主' },
    property_management: { old: '同事新物业', new: '管理员同步物业' },
  })
  await quarterlyArea({ query, value, login, actor, owner, a, f })
  console.log('PASS quarterly owner/property_management syncs back to buildings & future_supplies without blanking master fields')
  console.log('PASS real admin, unassigned/assigned stock and future, dual attribution, progress, stale draft lock, retry, diffs and family access')
}
