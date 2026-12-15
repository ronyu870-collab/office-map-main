import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import { read, waitForBlockedWriter } from './fixture.mjs';

export async function buildingSort({ query, value, login, actor, viewer, second }) {
  await query('reset role');
  const [a,b,c,d,e,f,g,h,i] = Array.from({length:9}, () => randomUUID());
  await query(`insert into buildings(id,name,grade,submarket,sort_order,project_type) values
    ($1,'A','A','CBD',50,'stock'),($2,'B','P','CBD',50,'stock'),($3,'C','A','CBD',70,'stock'),
    ($4,'D','B','CBD',60,'stock'),($5,'E','BP','CBD',50,'stock'),($6,'F','P','CBD',0,'future'),
    ($7,'G','A','西区',0,'stock')`,[a,b,c,d,e,f,g]);
  const migration = await read('20261215110000');
  await query(migration);
  await query(migration);
  const group = (grade='A',market='CBD') => value(`select jsonb_agg(jsonb_build_array(id,sort_order) order by sort_order)
    from private.building_baseline_v1 where grade_group=$1 and submarket=$2`,[grade,market]);
  const numbered = (...ids) => ids.map((id,index)=>[id,index+1]);
  assert.deepEqual(await group(),numbered(a,b,c));
  assert.deepEqual(await group('B'),numbered(d));
  assert.deepEqual(await group('BP'),numbered(e));
  assert.deepEqual(await group('A','西区'),numbered(g));
  const insert = "insert into buildings(id,name,grade,submarket,sort_order) values($1,'新楼','A','CBD',0)";
  await second.query('reset role');
  await query('begin');
  await query(insert,[h]);
  const waiting = second.query(insert,[i]);
  await query('commit');
  await waiting;
  await query("update buildings set project_type='stock' where id=$1",[f]);
  assert.deepEqual(await group(),numbered(a,b,c,h,i,f));
  await query("update buildings set submarket='西区',sort_order=0 where id=$1",[b]);
  await query("update buildings set grade='B' where id=$1",[c]);
  assert.deepEqual(await group(),numbered(a,h,i,f));
  assert.deepEqual(await group('A','西区'),numbered(g,b));
  assert.deepEqual(await group('B'),numbered(d,c));
  await query("update buildings set grade='P' where id=$1",[g]);
  assert.deepEqual(await group('A','西区'),numbered(b,g));
  await query("update buildings set is_active=false where id=$1",[b]);
  assert.deepEqual(await group('A','西区'),numbered(g));
  await query("update buildings set is_active=true where id=$1",[b]);
  assert.deepEqual(await group('A','西区'),numbered(g,b));
  const sql = "select save_building_sort_group_v1('A','CBD',$1,$2,$3)";
  const save = (ids,key=null,expected=[a,h,i,f]) => value(sql,[ids,expected,key]);
  const load = (groups,key=null) => value('select import_building_baseline_sort_v1($1,$2)',[JSON.stringify(groups),key]);
  const partial = (grade_group,expected_ordered_ids,...ordered_building_ids) =>
    ({grade_group,submarket:'CBD',ordered_building_ids,expected_ordered_ids});
  await login(viewer);
  await assert.rejects(save([f,a,i,h]),{code:'42501'});
  await login(actor);
  await query(`set request.headers = '{"x-colliers-impersonate-user":"other"}'`);
  await assert.rejects(load([partial('A',[a,h,i,f],a)]),{code:'42501'});
  await query("set request.headers='{}'");
  await assert.rejects(save([a]),/SORT_GROUP_CHANGED/);
  await assert.rejects(save([a,a,h,i]),/INVALID_SORT_IDS/);
  await assert.rejects(save([a,f,h,d]),/SORT_GROUP_CHANGED/);
  await login(actor,second);
  await query('begin');
  const result = await save([f,a,i,h],'one');
  const stale = assert.rejects(second.query(sql,[[h,a,f,i],[a,h,i,f],'stale']),{code:'40001',message:'SORT_ORDER_CHANGED'});
  await waitForBlockedWriter(query,second);
  await query('commit');
  await stale;
  await assert.rejects(save([h,a,f,i]),/SORT_ORDER_CHANGED/);
  console.log('PASS concurrent same-members reorder rejected with SQLSTATE 40001');
  await assert.rejects(save([a,f,h,i],'one'),/REQUEST_PAYLOAD_MISMATCH/);
  await assert.rejects(load([partial('A',undefined,h)]),/SORT_ORDER_CHANGED/);
  await assert.rejects(load([partial('A',[h],h)]),/SORT_ORDER_CHANGED/);
  await assert.rejects(load([partial('A',[f,a,i,h],h),partial('B',[d,c],a)]),/SORT_GROUP_CHANGED/);
  await query('reset role');
  assert.deepEqual(await group(),numbered(f,a,i,h));
  await login(actor);
  const validImport = [partial('A',[f,a,i,h],i,h),partial('B',[d,c],c)];
  const receipt = await load(validImport,'two');
  assert.deepEqual(await load(validImport,'two'),receipt);
  assert.deepEqual(await save([f,a,i,h],'one'),result);
  await query('reset role');
  assert.deepEqual(await group(),numbered(i,h,f,a));
  assert.deepEqual(await group('B'),numbered(c,d));
  assert.equal(await value("select count(*)::int from audit_logs where action_type in ('BUILDING_SORT_REORDER','BUILDING_SORT_IMPORT')"),2);
  // The preview imports only one building per group. Another administrator
  // moves two omitted members of the second group before confirmation.
  const snapshot = async grade => (await group(grade)).map(([id])=>id);
  const preview = [partial('B',await snapshot('B'),d),partial('A',await snapshot('A'),a)];
  const competitor = randomUUID();
  await query('insert into auth.users(id) values($1)',[competitor]);
  await query('insert into auth.sessions(id,user_id) values($1,$1)',[competitor]);
  await query("insert into user_roles(user_id,role,email,session_id) values($1,'admin',$2,$1)",[competitor,competitor+'@test.invalid']);
  await login(competitor);
  await query('begin');
  await save([h,i,f,a],'other-admin',[i,h,f,a]);
  await login(actor,second);
  const confirmation = assert.rejects(second.query('select import_building_baseline_sort_v1($1,$2)',
    [JSON.stringify(preview),'stale-import']),{code:'40001',message:'SORT_ORDER_CHANGED'});
  await waitForBlockedWriter(query,second);
  await query('commit');
  await confirmation;
  await query('reset role');
  assert.deepEqual(await group('B'),numbered(c,d));
  assert.deepEqual(await group(),numbered(h,i,f,a));
  assert.equal(await value("select count(*)::int from private.building_sort_receipts_v1 where request_id='stale-import'"),0);
  assert.equal(await value("select count(*)::int from audit_logs where action_type='BUILDING_SORT_IMPORT'"),1);
  console.log('PASS concurrent admin reorder after import preview: SQLSTATE 40001, first group rolled back, no new audit or receipt');
  await query(`create function private.reject_sort_log() returns trigger language plpgsql as $$
    begin raise exception 'AUDIT_FAILURE'; end $$;
    create trigger reject_sort_log before insert on audit_logs for each row
      when (new.action_type='BUILDING_SORT_REORDER') execute function private.reject_sort_log()`);
  await login(actor);
  await assert.rejects(save([a,f,h,i],null,[h,i,f,a]),/AUDIT_FAILURE/);
  await query('reset role');
  assert.deepEqual(await group(),numbered(h,i,f,a));
  console.log('PASS baseline sort, concurrent append, conversion, relocation, atomic import, replay, audit rollback and authorization');
}
