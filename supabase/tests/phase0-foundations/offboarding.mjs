import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import { read, section, waitForBlockedWriter } from './fixture.mjs';

export async function offboarding({ query, value, login, actor, viewer, owner, other, second }) {
  await query('reset role');
  const base = await read('20260801110130');
  const audit = await read('20261121105118');
  await query(`
    ${section(base,'create table public.building_assignments','create table public.quarterly_submissions')}
    ${section(base,'create table public.future_supplies','create table public.building_current_data')}
    ${section(audit,'create trigger audit_building_assignment_permissions','create trigger audit_future_supply_values')}
  `);
  const migration = await read('20261215100000');
  await query(migration);
  await query(migration);
  const [a,b,f] = [randomUUID(),randomUUID(),randomUUID()];
  await query("insert into buildings(id,name,is_active) values($1,'甲',true),($2,'乙',true)",[a,b]);
  await query("insert into future_supplies(id,name,location_lng,location_lat) values($1,'产业园',1,1)",[f]);
  const { year, quarter } = await value(`select jsonb_build_object('year',extract(year from d),'quarter',extract(quarter from d))
    from (select now() at time zone 'Asia/Shanghai' d) s`);
  const assign = (kind, ids, user, y = year) => value('select assign_projects_v1($1,$2,$3,$4,$5)',[kind,ids,user,y,quarter]);
  const release = id => value("select offboard_user_and_release_assignments_v1($1,'离职','req-1')",[id]);
  const snapshot = kind => value('select project_assignment_snapshot_v1($1,$2,$3)',[kind,year,quarter]);
  const denied = {code:'42501'};
  await login(owner);
  await assert.rejects(release(other),denied);
  await assert.rejects(assign('stock',[a],owner),denied);
  await login(actor);
  await assert.rejects(release(actor),denied);
  const setStatus = disabled => value('select set_user_status_v1($1,$2)',[owner,disabled]);
  await assert.rejects(query('select set_user_status_v1($1,false)',[actor]),{code:'22023'});
  assert.deepEqual(await setStatus(true),{disabled:true});
  assert.ok(!(await snapshot('stock')).people.some(p=>p.id===owner));
  assert.deepEqual((await snapshot('people')).people,(await snapshot('stock')).people);
  assert.ok(!(await snapshot('people')).people.some(p=>[viewer,owner].includes(p.id)));
  assert.deepEqual(await setStatus(false),{disabled:false});
  await query(`set request.headers = '{"x-colliers-impersonate-user":"abc"}'`);
  await assert.rejects(release(owner),/ADMIN_REQUIRED/);
  await assert.rejects(snapshot('stock'),denied);
  await query("set request.headers = '{}'");
  await assert.rejects(assign('stock',[a],viewer),/INVALID_OWNER/);
  await assert.rejects(assign('stock',[a,randomUUID()],owner),/INVALID_SELECTION/);
  assert.deepEqual(await assign('stock',[a,b],owner),{count:2});
  await assign('stock',[b],other);
  await assign('future',[f],owner);
  await assign('future',[f],owner,year+1);
  await assert.rejects(assign('future',[f],other,year-1),/HISTORICAL_ASSIGNMENT/);
  assert.deepEqual((await snapshot('stock')).projects.find(r=>r.id===b).owners,[other]);
  await query('reset role');
  await query("update user_roles set session_id=user_id where user_id=$1",[owner]);
  await query("insert into future_supply_assignments(future_supply_id,user_id,record_year,record_quarter) values($1,$2,$3,1)",[f,owner,year-1]);
  await query("insert into future_supply_submissions(future_supply_id,user_id,record_year,record_quarter) values($1,$2,$3,1)",[f,owner,year-1]);
  await query("insert into quarterly_submissions(building_id,user_id,user_name,record_year,record_quarter) values($1,$2,'测试',$3,1)",[a,owner,year-1]);
  await query("update user_roles set role='admin' where user_id=$1",[owner]);
  const history = async () => {
    const rows = [];
    for (const table of ['lease_transactions','quarterly_submissions','future_supply_submissions']) {
      rows.push(await value('select jsonb_agg(to_jsonb(t) order by id) from '+table+' t'));
    }
    return rows;
  };
  const before = await history();
  const logs = await value('select jsonb_agg(to_jsonb(t) order by id) from audit_logs t');
  await query(`create function private.fail_release() returns trigger language plpgsql as $$
      begin raise exception 'AUDIT_FAILURE'; end $$;
    create trigger fail_release before insert on audit_logs for each row
      when (new.action_type='USER_OFFBOARDED_AND_RELEASED') execute function private.fail_release()`);
  await login(actor);
  await assert.rejects(release(owner),/AUDIT_FAILURE/);
  await query('reset role');
  assert.equal(await value('select not is_offboarded and session_id is not null from user_roles where user_id=$1',[owner]),true);
  assert.equal(await value('select count(*)::int from building_assignments where user_id=$1',[owner]),1);
  assert.equal(await value('select banned_until is null from auth.users where id=$1',[owner]),true);
  await query('drop trigger fail_release on audit_logs');
  await login(actor);
  await login(actor,second);
  await query('begin');
  assert.deepEqual(await release(owner),{stockCount:1,futureCount:2});
  const enable = assert.rejects(second.query('select set_user_status_v1($1,false)',[owner]),
    {code:'40001',message:'USER_OFFBOARDED'});
  await waitForBlockedWriter(query,second);
  await query('commit');
  await enable;
  await assert.rejects(setStatus(false),{code:'40001'});
  assert.equal((await release(owner)).alreadyOffboarded,true);
  const result = await snapshot('stock');
  assert.ok(!result.people.some(p=>[owner,viewer].includes(p.id)));
  assert.deepEqual(result.projects.find(r=>r.id===a).owners,[]);
  assert.deepEqual(result.projects.find(r=>r.id===b).owners,[other]);
  assert.deepEqual((await snapshot('future')).projects.find(r=>r.id===f).owners,[]);
  await query('reset role');
  assert.equal(await value('select is_offboarded and offboarded_at is not null and offboarded_by=$2 and session_id is null from user_roles where user_id=$1',[owner,actor]),true);
  assert.deepEqual(await history(),before);
  assert.deepEqual(await value('select jsonb_agg(to_jsonb(t) order by id) from audit_logs t where id <= $1',[logs.at(-1).id]),logs);
  assert.deepEqual(await value("select jsonb_agg(details) from audit_logs where action_type='USER_OFFBOARDED_AND_RELEASED'"),
    [{stockCount:1,futureCount:2,reason:'离职',request_id:'req-1'}]);
  assert.equal(await value('select record_year from future_supply_assignments where user_id=$1',[owner]),year-1);
  assert.equal(await value('select banned_until>now() from auth.users where id=$1',[owner]),true);
  // Same unexpired JWT/session. Test each independent invalidation condition too.
  for (const [left,session,banned] of [[true,null,true],[true,owner,false],[false,null,false],[false,owner,true]]) {
    await query("update auth.users set banned_until=case when $2 then now()+interval '1 day' end where id=$1",[owner,banned]);
    await query('update user_roles set is_offboarded=$2,session_id=$3 where user_id=$1',[owner,left,session]);
    await login(owner);
    assert.equal(await value('select private.is_admin()'),false);
    assert.equal(await value('select private.can_write_business_data()'),false);
    assert.equal(await value("select private.resolve_unified_role_permission('manage')"),false);
    assert.equal(await value('select unified_permission_context()'),null);
    assert.equal((await query("update site_system_config set value=value where key='module_flags'")).rowCount,0);
    await assert.rejects(query("insert into industry_classification(industry_level1,sub_industry) values('失效','拒绝')"),denied);
    await assert.rejects(snapshot('stock'),denied);
    await assert.rejects(assign('stock',[a],other),denied);
    await assert.rejects(release(other),denied);
    await assert.rejects(query('select set_user_status_v1($1,false)',[other]),denied);
    await assert.rejects(query('insert into lease_transactions(submitter_id) values($1)',[owner]),denied);
    await assert.rejects(query("select submit_quarterly_batch_v2(null,$1,'离职',2026,4,'GradeA')",[owner]),denied);
    await query('reset role');
  }
  await query('update user_roles set is_offboarded=true,session_id=null where user_id=$1',[owner]);
  await query('update auth.users set banned_until=null where id=$1',[owner]);
  console.log('PASS concurrent re-enable rejected, stale admin JWT blocked independently by departure, session and ban');
  await login(actor);
  await assert.rejects(assign('stock',[a],owner),/INVALID_OWNER/);
  console.log('PASS phase 1.1 assignment scope, admin gate, offboarding, audit rollback, idempotency and preserved history');
}
