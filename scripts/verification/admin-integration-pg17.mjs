import assert from 'node:assert/strict';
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
export async function verifyAdminTransactions(socket, cron) {
  assert.match(socket, /^\/tmp\/colliers-replay-pg17-[a-zA-Z0-9]+$/);
  const options = { host: socket, port: 5432, database: 'postgres', user: 'postgres', ssl: false,
    password: 'synthetic-only', statement_timeout: 10000 };
  const clients = Array.from({ length: 4 }, () => new pg.Client(options));
  const [setup, first, second, service] = clients;
  const actor = randomUUID(), login = randomUUID(), target = randomUUID(), other = randomUUID();
  const start = (client, id) => value(client, "select public.impersonation_control_v1('start',$1)", [id]);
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
    await service.query(`set role service_role; set request.jwt.claims='{"role":"service_role"}'`);
    await first.query('begin');
    const binding = await start(first, target);
    // The second tab and a service action that cleared the earlier HTTP gate
    // must both wait on the same login lock before checking the new binding.
    const waiting = Promise.allSettled([start(second, other), budget()]);
    try {
      await until(() => value(setup, `select count(*)=2 from pg_stat_activity
        where pid=any($1) and cardinality(pg_blocking_pids(pid))>0`, [[second.processID, service.processID]]),
      3000, 'Expected a competing start and budget admission to wait on the login');
    } finally { await first.query('commit'); }
    const [conflict, blocked] = await waiting;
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

    await verifyBuildingDependency(setup, service, actor);
    await verifyQuarterlyReview(setup, first, second, actor);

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

async function verifyQuarterlyReview(setup, first, second, actor) {
  const building = randomUUID(), submission = randomUUID();
  const insert = (id, area, source) => setup.query(`insert into public.quarterly_submissions
    (id,building_id,user_id,user_name,record_year,record_quarter,total_area,vacant_area,vacancy_rate,asking_rent,net_effective_rent,submission_source)
    values ($1,$2,$3,'合成管理员',2026,4,1000,$4,$4::numeric/10,135,120,$5)`, [id, building, actor, area, source]);
  await setup.query(`insert into public.buildings(id,name,city,submarket,grade)
    values ($1,'集成验证楼','北京','CBD','A')`, [building]);
  await insert(submission, 125, 'self');
  const publish = () => value(first, `select public.apply_quarterly_review_v1(2026,4,'publish',null,null,null,$1,null)`,
    [[submission]]);
  const status = () => value(first, 'select public.quarterly_publish_status_v2(2026,4)');
  const full = (await publish()).snapshotIds[0];
  await assert.rejects(publish(), { code: '40001' });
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
  const patch = row => value(first, `select public.apply_quarterly_review_v1(2026,4,'patch_buildings',$1,'增量修订',$2,$3,$4)`,
    [full, [building], [row.submission_id], [row.revision]]);
  await setup.query('update public.building_metrics set net_effective_rent=118 where building_id=$1', [building]);
  await assert.rejects(patch(pending), { code: '40001' });
  await patch((await status()).pending[0]);
  const corrected = await status();
  assert.equal(corrected.pending.length, 0);
  assert.equal(corrected.summary.live.sourceChanged, true);
  await assert.rejects(release(first, draft.updated_at, live.updated_at), { code: 'P0001' });
  const rollback = latest => value(first, `select public.apply_quarterly_review_v1(2026,4,'rollback',$1,'撤销发布',null,$2,null)`,
    [full, [latest]]);
  await assert.rejects(rollback(full), { code: '40001' });
  await rollback(corrected.snapshots[0].id);
  assert.equal((await status()).summary.lockedCount, 0);
  console.log('Validated concurrent release, stale draft/live revisions, single correction and reviewed rollback');
}
