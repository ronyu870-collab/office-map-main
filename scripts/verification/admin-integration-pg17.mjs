import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { setTimeout as pause } from 'node:timers/promises';
import pg from 'pg';

async function value(client, sql, params = []) {
  const result = await client.query(sql, params);
  return Object.values(result.rows[0])[0];
}

async function until(check, limit, message) {
  const deadline = Date.now() + limit;
  do {
    if (await check()) return;
    await pause(50);
  } while (Date.now() < deadline);
  assert.fail(message);
}

// Called only from the freshly initialized, loopback-disabled replay cluster.
export async function verifyAdminTransactions(socket, cron, verifyBackup) {
  assert.match(socket, /^\/tmp\/colliers-replay-pg17-[a-zA-Z0-9]+$/);
  const options = { host: socket, port: 5432, database: 'postgres', user: 'postgres', ssl: false,
    password: 'synthetic-only', statement_timeout: 10000 };
  const clients = Array.from({ length: 6 }, () => new pg.Client(options));
  const [setup, first, second, service, autosave, transfer] = clients;
  const actor = randomUUID(), login = randomUUID(), target = randomUUID(), other = randomUUID();
  const start = (client, id) => value(client, "select public.impersonation_control_v1('start',$1,null,(public.impersonation_control_v1('binding')->>'operation_seq')::bigint+1,gen_random_uuid())", [id]);
  const budget = () => value(service, `select public.ai_control_manage($1,$2,'read','{"admit":true}')`, [actor, login]);
  try {
    await Promise.all(clients.map(client => client.connect()));
    assert.equal(await value(setup, 'show listen_addresses'), '');
    await setup.query(`insert into auth.users(id,email) values
      ($1,'reviewer@example.invalid'),($2,'employee@example.invalid'),($3,'viewer@example.invalid')`, [actor, target, other]);
    await setup.query('insert into auth.sessions(id,user_id) values ($1,$2)', [login, actor]);
    await setup.query(`insert into public.user_roles(user_id,role,session_id,chinese_name) values
      ($1,'admin',gen_random_uuid(),'模拟管理员'),($2,'editor',null,'合成编辑'),($3,'viewer',null,'合成只读用户')
      on conflict(user_id) do update set role=excluded.role,session_id=excluded.session_id`, [actor, target, other]);
    for (const client of [first, second]) {
      await client.query('set role authenticated');
      await client.query("select set_config('request.jwt.claims',$1,false)",
        [{ sub: actor, session_id: login, role: 'authenticated' }]);
    }
    for (const db of [service, autosave, transfer]) {
      await db.query(`set role service_role; set request.jwt.claims='{"role":"service_role"}'`);
    }
    await setup.query("update public.user_roles set phone='13000000000' where user_id=$1", [actor]);
    await first.query("select public.bind_login_device_v1('13000000000')");
    await first.query('begin');
    const binding = await start(first, target);
    // The second tab and a service action that cleared the earlier HTTP gate
    // must both wait on the same login lock before checking the new binding.
    const request = randomUUID();
    const waiting = Promise.allSettled([start(second, other), budget(),
      autosave.query(`select public.pitch_v2_draft_save($1,$2,'colliers-china','late',$3,0,
        '{"id":"late","title":"late"}')`,[actor,login,request]),
      transfer.query('select public.transfer_lease_submission_v1($1,$2,$3,$4,null,null,$5)',
        [request,actor,randomUUID(),target,login])]);
    try {
      await until(() => value(setup, `select count(*)=4 from pg_stat_activity
        where pid=any($1) and cardinality(pg_blocking_pids(pid))>0`, [[second.processID, service.processID, autosave.processID, transfer.processID]]),
      3000, 'Expected competing start, budget, autosave and transfer to wait on the login');
    } finally { await first.query('commit'); }
    const [conflict, blocked, ...late] = await waiting;
    for (const item of late) {
      assert.equal(item.status, 'rejected');
      assert.equal(item.reason.code, '42501');
      assert.equal(item.reason.message, 'IMPERSONATION_READ_ONLY');
    }
    assert.equal(await value(setup, 'select count(*) from private.pitch_v2_draft_operations where operation_id=$1',[request]),'0');
    assert.equal(await value(setup, "select count(*) from public.pitch_v2_drafts where draft_id='late'"),'0');
    assert.equal(await value(setup, `select has_function_privilege('service_role',
      'public.transfer_lease_submission_v1(uuid,uuid,uuid,uuid,text,timestamptz)','EXECUTE')`),false);
    console.log('Validated delayed PPT autosave and transfer rejected under login lock');
    assert.equal(conflict.status, 'rejected');
    assert.equal(conflict.reason.code, '40001');
    assert.deepEqual(blocked, { status: 'fulfilled', value: { allowed: false } });
    assert.equal(await value(setup, 'select count(*) from private.ai_management_windows where actor_id=$1', [actor]), '0');
    assert.equal(await value(setup, 'select count(*) from private.impersonation_sessions where login_id=$1 and ended_at is null', [login]), '1');
    await first.query("select public.impersonation_control_v1('end',$1,$2)", [target, binding.session_id]);
    assert.equal((await budget()).allowed, true);
    assert.equal(await value(setup, `select count(*) from public.audit_logs where auth_session_id=$1
      and action_type in ('impersonate_start','impersonate_end')`, [login]), '2');
    console.log('Validated concurrent start, service-role quota isolation and paired audit receipts');

    await verifyInterruptedStart(setup, first, second, target);
    await verifyNormalWriters(setup, autosave, transfer, actor, login, target);
    await verifyAccountRaces(setup, first, second, actor, login);
    await verifyBuildingDependency(setup, service, actor);
    await verifyQuarterlyReview(setup, first, second, actor);
    await verifyBuildingAssignments(setup, first, second, actor, target);

    await verifyManagedGrants(setup, cron, verifyBackup);
    if (cron) {
      assert.equal(await value(setup, `select count(*) from cron.job
        where jobname='close-expired-impersonations-v1' and active and schedule='* * * * *'`), '1');
      const timed = await start(first, target);
      await setup.query(`update private.impersonation_sessions set started_at=clock_timestamp()-interval '31 minutes',
        expires_at=clock_timestamp()-interval '1 minute' where session_id=$1`, [timed.session_id]);
      await until(() => value(setup, `select count(*)=1 from public.audit_logs where auth_session_id=$1
        and action_type='impersonate_end' and details->>'reason'='timeout'`, [login]),
      75000, 'Expected a scheduled timeout receipt');
      assert.equal(await value(setup, 'select private.close_expired_impersonations_v1()'), 0);
      console.log('Validated pg_cron scheduled expiry, unique job and exactly one timeout receipt');
    }
  } finally { await Promise.all(clients.map(client => client.end())); }
}

// Run the checked-in blocks under restricted roles, independently of the
// superuser replay. The final grantor case commits the actual migration so
// the independent backup connection can see both the fix and the residual ACL.
async function verifyManagedGrants(db, cron, verifyBackup) {
  const sessions = readFileSync('supabase/migrations/20261227020100_true_impersonation_session_and_rls.sql','utf8');
  const permissions = readFileSync('supabase/migrations/20261227040100_backup_definer_permissions.sql','utf8');
  const schedule = sessions.match(/do \$schedule\$[\s\S]+?end \$schedule\$;/)[0];
  const logGuard = permissions.match(/do \$cron_log\$[\s\S]+?end \$cron_log\$;/)[0];
  const acl = permissions.slice(permissions.indexOf('grant execute'),permissions.lastIndexOf('commit;'));
  const messages = [];
  const collect = notice => messages.push([notice.severity,notice.message]);
  async function check(sql, verify) {
    await db.query('begin');
    try {
      await db.query(sql);
      messages.length = 0;
      await verify();
    } finally { await db.query('rollback'); }
  }
  db.on('notice',collect);
  try {
    await check(`create role inherited_backup_access;
      grant execute on function private.ledger_source_v1() to inherited_backup_access;
      grant inherited_backup_access to colliers_backup`,
    () => assert.rejects(db.query(acl),/BACKUP_DEFINER_ACL_MISMATCH/));
    await check('alter role colliers_backup rename to absent_backup', () => db.query(acl));
    if (!cron) {
      await check('select 1', async () => {
        await db.query(schedule);
        assert.ok(messages.some(([level,text]) => level==='NOTICE' && text.includes('30 分钟')));
      });
      console.log('Validated missing extension, absent backup login and strict inherited definer checks');
      return;
    }

    const limited = 'create role managed_migrator; ';
    const runLimited = 'set local role managed_migrator';
    async function expectNotice(reason) {
      await db.query(schedule);
      assert.ok(messages.some(([level,text]) => level==='NOTICE' && text.includes(reason)
        && text.includes('close_expired_impersonations_v1')),JSON.stringify(messages));
    }
    await check(limited+'revoke usage on schema cron from public; '+runLimited,
      () => expectNotice('架构使用权限'));
    await check(limited+`grant usage on schema cron to managed_migrator;
      revoke execute on function cron.schedule(text,text,text) from public; `+runLimited,
    () => expectNotice('无执行权限'));
    const hide = 'alter function cron.schedule(text,text,text) rename to original_schedule; ';
    await check(hide, () => expectNotice('缺失'));
    for (const code of ['42501','42883']) {
      await check(hide+`create function cron.schedule(text,text,text) returns bigint language plpgsql as $$
        begin raise exception 'restricted' using errcode='${code}'; end $$`, () => expectNotice(code));
    }
    const canDelete = () => value(db,`select has_table_privilege('colliers_backup','cron.job_run_details','DELETE')`);
    await check(limited+'grant delete on cron.job_run_details to public; '+runLimited, async () => {
      await db.query(logGuard);
      assert.ok(messages.some(([level,text]) => level==='WARNING' && text.includes('SQL Editor')
        && text.includes('REVOKE DELETE') && text.includes('colliers_backup')));
      await db.query('reset role');
      assert.equal(await canDelete(),true);
    });
    await check('grant delete on cron.job_run_details to colliers_backup,authenticated', async () => {
      await db.query(logGuard);
      assert.equal(await canDelete(),false);
      assert.equal(await value(db,`select has_table_privilege('authenticated','cron.job_run_details','DELETE')`),true);
    });
    await check(`grant delete on cron.job_run_details to public;
      alter role colliers_backup rename to absent_backup`, async () => {
      await db.query(logGuard);
      assert.equal(await value(db,`select has_table_privilege('absent_backup','cron.job_run_details','DELETE')`),true);
    });
    await db.query(`create role hosted_grantor;
      grant usage on schema cron to hosted_grantor;
      grant delete on cron.job_run_details to hosted_grantor with grant option;
      set role hosted_grantor;
      grant delete on cron.job_run_details to public, colliers_backup;
      reset role;
      grant execute on function private.ledger_source_v1(), private.pitch_personal_org(uuid,uuid) to public`);
    const callable = () => value(db,`select count(*) from unnest(array[
      'private.ledger_source_v1()'::regprocedure,'private.pitch_personal_org(uuid,uuid)'::regprocedure
    ]) f where has_function_privilege('colliers_backup',f,'EXECUTE')`);
    assert.equal(await callable(),'2');
    messages.length = 0;
    await db.query(permissions);
    assert.equal(await callable(),'0');
    assert.equal(await canDelete(),true);
    for (const grantee of ['PUBLIC','colliers_backup']) {
      assert.ok(messages.some(([level,text]) => level==='WARNING' && text.includes('hosted_grantor')
        && text.includes(`REVOKE DELETE ON cron.job_run_details FROM ${grantee};`)),JSON.stringify(messages));
    }
    await assert.rejects(verifyBackup(),/BACKUP_ROLE_PRIVILEGES_REJECTED/);
    await db.query(`set role hosted_grantor;
      revoke delete on cron.job_run_details from public, colliers_backup;
      reset role;
      revoke delete on cron.job_run_details from hosted_grantor`);
    await verifyBackup();
    console.log('Verified third-party grants warn without rolling back both function ACLs; backup blocked until grantor cleanup');
    await check(`create role inherited_delete;
      grant delete on cron.job_run_details to inherited_delete;
      grant inherited_delete to colliers_backup`,
    async () => {
      await db.query(logGuard);
      assert.equal(await canDelete(),true);
      assert.ok(messages.some(([level,text]) => level==='WARNING' && text.includes('colliers_backup')
        && text.includes('REVOKE DELETE ON cron.job_run_details FROM inherited_delete;')));
    });
    console.log('Validated restricted scheduler, missing overload, 42501/42883 and owner-only log ACL recovery');
  } finally { db.off('notice',collect); }
}

async function verifyInterruptedStart(setup, first, second, target) {
  // Force a late start to arrive while the cancellation is still uncommitted.
  const nonce = randomUUID();
  const seq = await value(first, "select (public.impersonation_control_v1('binding')->>'operation_seq')::int+1");
  await first.query('begin');
  const cancel = await value(first,
    "select public.impersonation_control_v1('cancel',null,null,$1,$2)", [seq, nonce]);
  assert.equal(cancel.ended, true);
  const late = assert.rejects(second.query(
    "select public.impersonation_control_v1('start',$1,null,$2,$3)", [target, seq, nonce]),
  { code: '40001', message: 'IMPERSONATION_CHANGED' });
  try {
    await until(() => value(setup, 'select $1=any(pg_blocking_pids($2))', [first.processID, second.processID]),
      3000, 'Late start did not wait for cancellation');
  } finally { await first.query('commit'); }
  await late;
  assert.equal(await value(second, "select public.impersonation_control_v1('binding')->>'session_id'"), null);
  console.log('Validated offline exit fences a competing late start on the same login');
}

async function verifyNormalWriters(setup, autosave, transfer, actor, login, target) {
  // After exit, ordinary service requests from the same verified login must
  // still save normally and return the original receipt on an identical retry.
  const draftId = randomUUID(), transferId = randomUUID(), submission = randomUUID();
  await setup.query('update private.ai_query_control set enabled=true where singleton');
  const draft = () => value(autosave, `select public.pitch_v2_draft_save(
    $1,$2,'colliers-china','normal',$3,0,'{"id":"normal","title":"普通草稿"}')`, [actor, login, draftId]);
  assert.deepEqual(await draft(), { id: 'normal', revision: 1 });
  assert.deepEqual(await draft(), { id: 'normal', revision: 1 });
  await setup.query("update public.user_roles set email='employee@example.invalid',chinese_name='合成编辑' where user_id=$1", [target]);
  const updated = await value(setup, `insert into public.lease_transactions(id,company,submitter_id)
    values ($1,'合成成交记录',$2) returning updated_at::text`, [submission, actor]);
  const give = () => value(transfer, `select public.transfer_lease_submission_v1($1,$2,$3,$4,$5,$6,$7)`,
    [transferId, actor, submission, target, actor, updated, login]);
  assert.equal((await give()).replayed, false);
  assert.equal((await give()).replayed, true);
  assert.equal(await value(setup, 'select submitter_id from public.lease_transactions where id=$1', [submission]), target);
  console.log('Validated normal PPT saves and lease transfers with idempotent receipts after exit');
}

async function verifyBuildingDependency(setup, service, actor) {
  const id = randomUUID();
  await setup.query("insert into public.buildings(id,name,grade) values ($1,'合成并发楼','A')", [id]);
  await service.query('reset role; reset request.jwt.claims; begin');
  try {
    await service.query("insert into public.building_field_provenance(building_id,field_key,verified_by) values ($1,'owner',$2)", [id, actor]);
    const deletion = assert.rejects(setup.query('delete from public.buildings where id=$1', [id]),
      { code: '23503', message: /该楼宇仍有关联记录/ });
    try {
      await until(() => value(service, 'select pg_backend_pid()=any(pg_blocking_pids($1))', [setup.processID]),
        3000, 'Expected delete to wait for the concurrent building reference');
    } finally { await service.query('commit'); }
    await deletion;
    assert.equal(await value(setup, 'select count(*) from public.building_field_provenance where building_id=$1', [id]), '1');
    console.log('Validated concurrent building reference preservation');
  } finally { await service.query('rollback'); }
}

async function verifyBuildingAssignments(setup, first, second, actor, editor) {
  const read = (id, pipeline=false) => value(first,
    "select public.admin_buildings_read_v1($2,$1)->'buildings'->0", [id,pipeline]);
  const assign = (id, owner, version, kind='stock') => value(second,
    'select public.assign_projects_v1($1,$2,$3,2031,2,$4)',[kind,[id],owner,{[id]:version}]);
  const save = (action,body) => value(first,'select public.admin_save_building_v1($1,$2)', [action,body]);
  const base = { name:'合成测试楼一座',grade:'A',submarket:'测试商圈',assignee_id:actor,
    city:'北京',former_names:[],location_lng:116.25,location_lat:39.82 };
  const { id } = await save('create',base);
  const original = await read(id);
  assert.match(original.assignment_version,/^\d+$/);
  const changes = { ...base, id, name:'合成更名后的一座', revision:original.revision, brochure_revision:original.brochure_revision };
  await assert.rejects(save('edit',changes), {code:'40001',message:'ASSIGNMENT_REVIEW_REQUIRED'});
  await assign(id,editor,original.assignment_version);
  await assert.rejects(save('edit',{ ...changes,assignment_version:original.assignment_version }),
    {code:'40001',message:'ASSIGNMENT_CHANGED'});
  const current = await read(id);
  assert.equal(current.name,base.name);
  assert.notEqual(current.assignment_version,original.assignment_version);
  const saved = await save('edit',{ ...changes,assignment_version:current.assignment_version });
  const snapshot = await value(first,"select public.project_assignment_snapshot_v1('stock',null,null)");
  assert.equal(snapshot.latestBatch.batchId,saved.assignmentBatchId);
  await first.query("select public.undo_project_assignment_batch_v1($1)",[saved.assignmentBatchId]);
  const owner = await value(setup, 'select to_jsonb(a) from public.building_assignments a where building_id=$1',[id]);
  assert.equal(owner.user_id,editor);
  assert.equal(owner.project_name,changes.name);
  await assign(id,actor,(await read(id)).assignment_version);
  console.log('Validated stale building reassignments, atomic rename and reversible owner changes');

  // Intentionally different from the system calendar.
  await setup.query(`insert into public.app_settings(key,value) values
    ('current_submission_year','2031'),('current_submission_quarter','2')
    on conflict(key) do update set value=excluded.value`);
  const pipeline = randomUUID(), supply = randomUUID();
  await setup.query(`insert into public.buildings(id,name,city,grade,submarket,project_type,is_entered_market)
    values ($1,'合成未来项目','北京','A','测试商圈','future',false)`,[pipeline]);
  await setup.query(`insert into public.future_supplies(id,building_id,name,grade,submarket,location_lng,location_lat)
    values ($1,$2,'合成未来项目','A','测试商圈',116,39)`,[supply,pipeline]);
  await setup.query(`insert into public.future_supply_assignments(future_supply_id,user_id,record_year,record_quarter)
    values ($1,$2,2031,1),($1,$2,2031,2),($1,$2,2032,4)`,[supply,editor]);
  await setup.query(`insert into public.future_supply_submissions(future_supply_id,user_id,record_year,record_quarter)
    values ($1,$2,2031,2)`,[supply,editor]);
  const active = await read(pipeline,true);
  const conversion = { id:pipeline, revision:active.revision, grade:'A', submarket:base.submarket, assignee_id:actor };
  const count = () => value(setup,'select count(*) from public.future_supply_assignments where future_supply_id=$1',[supply]);
  const demote = () => value(first,"select public.admin_update_user_role_v1($1,'viewer','editor')",[editor]);
  await assert.rejects(demote(),{message:'ASSIGNMENT_HANDOVER_REQUIRED'});
  await assert.rejects(save('promote',{ ...conversion,assignment_version:'999999' }),{code:'40001'});
  assert.equal(await count(),'3');
  assert.equal(await value(setup,'select count(*) from private.retired_supply_assignments where future_supply_id=$1',[supply]),'0');
  assert.equal(await value(setup,'select is_entered_market from public.future_supplies where id=$1',[supply]),false);
  await first.query('begin');
  try {
    const result = await save('promote',{ ...conversion,assignment_version:active.assignment_version });
    assert.equal(result.releasedAssignments.count,2);
    const blocked = assert.rejects(assign(supply,editor,'1','future'),{message:'INVALID_SELECTION'});
    await until(() => value(setup,'select $1=any(pg_blocking_pids($2))',[first.processID,second.processID]),3000,
      'Concurrent assignment did not wait for the conversion');
    await first.query('commit');
    await blocked;
    const archived = await value(setup,'select assignment_rows from private.retired_supply_assignments where id=$1',
      [result.releasedAssignments.archiveId]);
    assert.deepEqual(archived.map(a=>[a.record_year,a.record_quarter,a.user_id]), [[2031,2,editor],[2032,4,editor]]);
  } catch (error) { await first.query('rollback'); throw error; }
  assert.equal(await count(),'1');
  assert.equal(await value(setup,'select record_quarter from public.future_supply_assignments where future_supply_id=$1',[supply]),1);
  assert.equal(await value(setup,'select count(*) from public.future_supply_submissions where future_supply_id=$1',[supply]),'1');
  assert.equal((await demote()).role,'viewer');
  console.log('Validated conversion rollback, historical retention, release, concurrent assignment and former-owner demotion');
}

async function verifyQuarterlyReview(setup, first, second, actor) {
  const building = randomUUID(), submission = randomUUID();
  const insert = (id, area, source) => setup.query(`insert into public.quarterly_submissions
    (id,building_id,user_id,user_name,record_year,record_quarter,total_area,vacant_area,vacancy_rate,asking_rent,net_effective_rent,submission_source)
    values ($1,$2,$3,'合成管理员',2026,4,1000,$4,$4::numeric/10,135,120,$5)`, [id, building, actor, area, source]);
  await setup.query(`insert into public.buildings(id,name,city,submarket,grade)
    values ($1,'集成验证楼','北京','CBD','A')`, [building]);
  await insert(submission, 125, 'self');
  const status = () => value(first, 'select public.quarterly_publish_status_v2(2026,4)');
  const publish = state => value(first, `select public.apply_quarterly_review_v1(2026,4,'publish',null,null,null,$1,null,$2,$3)`,
    [[submission],state.snapshots[0]?.id ?? null,state.metricsFingerprint]);
  const empty = await status();
  assert.match(empty.metricsFingerprint, /^[a-f0-9]{64}$/);
  await assert.rejects(publish({ ...empty, metricsFingerprint: null }), { code: '40001' });
  const lateSupplement = async (sql, action) => {
    await setup.query('begin');
    let stale;
    try {
      await setup.query('select pg_advisory_xact_lock(71405,20264)');
      await setup.query(sql, [building]);
      stale = assert.rejects(action(), { code: '40001' });
      await until(() => value(setup, 'select pg_backend_pid()=any(pg_blocking_pids($1))', [first.processID]),
        3000,'Expected quarterly confirmation to wait for the supplement transaction');
    } finally { await setup.query('commit'); }
    await stale;
  };
  await lateSupplement(`insert into public.building_metrics(building_id,record_year,record_quarter,is_locked,is_draft,net_effective_rent)
    values ($1,2026,4,false,true,95)`, () => publish(empty));
  const previous = await status();
  assert.notEqual(previous.metricsFingerprint, empty.metricsFingerprint);
  assert.equal(previous.snapshots.length,0);
  await setup.query(`insert into public.building_metrics(building_id,record_year,record_quarter,is_locked,is_draft,net_effective_rent)
    values ($1,2026,3,false,true,97)`,[building]);
  const full = (await publish(previous)).snapshotIds[0];
  await assert.rejects(publish(previous), { code: '40001' });
  const source = await value(first, "select public.quarterly_research_source_v1('2026Q4')");
  const seed = await value(first, `insert into public.quarterly_research_drafts(quarter_key,title,source_snapshot_id,snapshot_payload)
    values ('2026Q4','待发布季报',$1,$2) returning to_jsonb(quarterly_research_drafts)`,
  [full, { edition: '2026Q4', sourceVersion: source.sourceFingerprint }]);
  const draft = await value(first, `update public.quarterly_research_drafts set title='审定季报'
    where quarter_key='2026Q4' returning to_jsonb(quarterly_research_drafts)`);
  const release = (client, revision, live = null) => value(client,
    "select public.release_quarterly_research_v1('2026Q4',$1,$2,'all')", [revision, live]);
  await assert.rejects(release(first, seed.updated_at), { code: '40001' });
  const outcomes = await Promise.allSettled([release(first, draft.updated_at), release(second, draft.updated_at)]);
  const live = outcomes.find(result => result.status === 'fulfilled')?.value;
  assert.equal(live?.title, '审定季报');
  assert.equal(outcomes.filter(result => result.status === 'rejected' && result.reason.code === '40001').length, 1);
  await insert(randomUUID(), 175, 'admin_override');
  const pending = (await status()).pending[0];
  assert.equal(pending.building_id, building);
  const patch = row => value(first, `select public.apply_quarterly_review_v1(2026,4,'patch_buildings',$1,'增量修订',$2,$3,$4,null,null)`,
    [full, [building], [row.submission_id], [row.revision]]);
  await setup.query('update public.building_metrics set net_effective_rent=118 where building_id=$1 and record_quarter=4', [building]);
  await assert.rejects(patch(pending), { code: '40001' });
  await patch((await status()).pending[0]);
  const corrected = await status();
  assert.equal(corrected.pending.length, 0);
  assert.equal(corrected.summary.live.sourceChanged, true);
  await assert.rejects(release(first, draft.updated_at, live.updated_at), { code: 'P0001' });
  const rollback = state => value(first, `select public.apply_quarterly_review_v1(2026,4,'rollback',$1,'撤销发布',null,null,null,$2,$3)`,
    [full, state.snapshots[0].id, state.metricsFingerprint]);
  await assert.rejects(rollback({ ...corrected, snapshots:[{id:full}] }), { code: '40001' });
  await lateSupplement('update public.building_metrics set net_effective_rent=119 where building_id=$1 and record_quarter=4',
    () => rollback(corrected));
  assert.equal(Number(await value(setup, 'select net_effective_rent from public.building_metrics where building_id=$1 and record_quarter=4',[building])),119);
  const newer = await status();
  assert.equal(newer.snapshots[0].id,corrected.snapshots[0].id);
  await rollback(newer);
  const rolledBack = await status();
  await assert.rejects(publish({ ...rolledBack, snapshots:[] }), { code: '40001' });
  assert.equal(Number(await value(setup, 'select net_effective_rent from public.building_metrics where building_id=$1 and record_quarter=4',[building])),95);
  assert.equal((await status()).summary.lockedCount, 0);
  console.log('Validated concurrent release, stale draft/live revisions, single correction and reviewed rollback');
}

async function verifyAccountRaces(setup, first, second, admin, login) {
  const signIn = (client, id, active = id) => client.query("select set_config('request.jwt.claims',$1,false)",
    [{ sub: id, session_id: active, role: 'authenticated' }]);
  try {
    for (const action of ['demote', 'disable', 'offboard']) {
      const a = randomUUID(), b = randomUUID();
      await setup.query(`insert into auth.users(id,email) values ($1,$3),($2,$4)`,
        [a, b, a + '@example.invalid', b + '@example.invalid']);
      await setup.query('insert into auth.sessions(id,user_id) values ($1,$1),($2,$2)', [a, b]);
      await setup.query(`insert into public.user_roles(user_id,role,phone) values
        ($1,'admin','13000000000'),($2,'admin','13000000000') on conflict(user_id)
        do update set role=excluded.role,phone=excluded.phone`, [a,b]);
      await signIn(first, a);
      await signIn(second, b);
      for (const db of [first,second]) await db.query("select public.bind_login_device_v1('13000000000')");
      const impact = await value(first,"select (public.admin_user_assignment_impact_v1($1)->'assignments'->0)-'user_id'",[b]);
      await first.query('begin');
      try {
        if (action === 'demote') await first.query("select public.admin_update_user_role_v1($1,'editor','admin')",[b]);
        if (action === 'disable') await first.query("select public.set_user_status_v1($1,true)",[b]);
        if (action === 'offboard') await first.query("select public.offboard_user_and_release_assignments_v1($1,null,$2,$3)",[b,randomUUID(),impact]);
        const blocked = assert.rejects(second.query("select public.admin_update_user_role_v1($1,'editor','admin')",[a]), { code: '42501' });
        await until(() => value(setup, 'select $1=any(pg_blocking_pids($2))',[first.processID,second.processID]),3000,
          'Account operations did not queue on the account lock');
        await first.query('commit');
        await blocked;
        assert.equal(await value(setup,`select count(*) from public.user_roles r join auth.users u on u.id=r.user_id
          where r.user_id in ($1,$2) and role='admin' and not is_offboarded and banned_until is null`,[a,b]),'1');
      } catch (error) {
        await first.query('rollback');
        throw error;
      }
    }
    console.log('Validated reciprocal demotion, disable and offboard under the shared account lock');
  } finally {
    await signIn(first, admin, login);
    await signIn(second, admin, login);
  }
}
