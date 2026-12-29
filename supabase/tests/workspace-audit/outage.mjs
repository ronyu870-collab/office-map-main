import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';

// Run with node supabase/tests/workspace-audit/run.mjs --hour-outage.
// The harness only connects to an explicitly disposable, Unix-only PG17 cluster.
// No clock changes, artificial timestamps or background drains during the hour.
export async function verifyHourOutage({ as, one, sql, connect, name, owner, other, admin, absent }, rounds = 60, spacing = 60_000) {
  await as(null, 'postgres');
  const marker = (await one('select coalesce(max(id),0) latest from public.audit_logs')).latest;
  assert.equal((await one('select count(*)::int n from private.audit_outbox')).n, 0);
  const actors = [owner, other, admin, admin, null, absent];
  const clients = await Promise.all(actors.map(() => connect(name)));
  const timings = [];
  const waitFor = async end => {
    while (performance.now() < end) await delay(Math.max(1, Math.ceil(end - performance.now())));
  };
  const origin = performance.now();
  try {
    await Promise.all(clients.map(async (c, i) => {
      await c.query("select set_config('test.actor',$1,false)", [actors[i] ?? '']);
      if (i === 3) await c.query("select set_config('request.headers',$1,false)", [JSON.stringify({'x-colliers-impersonate-user':owner})]);
      if (i === 4) await c.query("set app.audit_actor_kind='system'");
      if (actors[i]) await c.query('set role authenticated');
      await c.query("set statement_timeout='3s'");
      for (let tick=0; tick<rounds; tick++) {
        await waitFor(origin + tick * spacing);
        const before = performance.now();
        const building = randomUUID();
        await c.query('begin');
        await c.query('insert into public.buildings(id,name) values($1,$2)', [building,tick % 2 ? '测试楼宇' : null]);
        await c.query("update public.buildings set name='修正' where id=$1",[building]);
        await c.query('insert into public.quarterly_submissions(id,building_id,record_year,record_quarter,asking_rent) select gen_random_uuid(),$1,2026,4,123 from generate_series(1,3)',[building]);
        await c.query('insert into public.future_supply_submissions(id,future_supply_id,record_year,record_quarter) select gen_random_uuid(),$1,2026,3 from generate_series(1,3)',[randomUUID()]);
        await c.query("insert into public.lease_transactions(id,family_id,company,new_building) select gen_random_uuid(),gen_random_uuid(),'合成成交',null from generate_series(1,2)");
        await c.query('commit');
        timings.push(performance.now()-before);
        if (i === 0 && tick % 10 === 0) console.log('停搬运测试',tick,'轮，已提交事务',timings.length);
      }
    }));
  } finally { await Promise.all(clients.map(c => c.end())); }
  await waitFor(origin + rounds * spacing);
  const n = rounds * actors.length;
  assert.equal(timings.length,n);
  const writes = await one(`select (select count(*) from public.buildings)::int buildings,
    (select count(*) from public.quarterly_submissions)::int quarterly,
    (select count(*) from public.future_supply_submissions)::int future,
    (select count(*) from public.lease_transactions)::int leases`);
  assert.deepEqual(writes, {buildings:n,quarterly:3*n,future:3*n,leases:2*n});
  const before = await one(`select count(*)::int total,
    count(*) filter(where actor_snapshot is not null and processed_at is null and attempts=0)::int frozen
    from private.audit_outbox`);
  assert.deepEqual(before,{total:n*10,frozen:n*10});
  assert.equal((await one('select count(*)::int n from public.audit_logs where id>$1',[marker])).n,0);
  const age = Math.floor(rounds*spacing/1000);
  const health = async () => (await one('select private.audit_outbox_health() result')).result;
  let pending = await health();
  if (pending.oldest_pending_age_seconds < age) {
    await delay((age + 1 - pending.oldest_pending_age_seconds)*1000);
    pending = await health();
  }
  assert(pending.oldest_pending_age_seconds >= age);
  assert.equal(pending.pending,n*10);
  await sql("insert into public.buildings(id,name) values(gen_random_uuid(),'积压后继续写入')");
  await as(null,'service_role');
  let drained=0;
  for (let i=0; i<Math.ceil((10*n+1)/250)+3; i++) {
    const count=(await one('select public.audit_drain_outbox(250) n')).n;
    if (!count) break;
    drained+=count;
  }
  assert.equal(drained,10*n+1);
  assert.equal((await one('select public.audit_drain_outbox(250) n')).n,0);
  await as(null,'postgres');
  const done = await one(`select count(*)::int total,count(distinct l.event_id)::int delivered,
    count(*) filter(where o.processed_at is not null and o.dead_lettered_at is null and o.last_error is null)::int ok
    from private.audit_outbox o left join public.audit_logs l on l.event_id=o.event_id and l.id>$1`,[marker]);
  assert.deepEqual(done,{total:drained,delivered:drained,ok:drained});
  assert.equal((await one('select count(*)::int n from public.audit_logs where id>$1',[marker])).n,drained);
  timings.sort((a,b)=>a-b);
  console.log('PASS: offline and verified exactly once',JSON.stringify({writes,tx:n,drained,age:pending.oldest_pending_age_seconds,
    p95_ms:+timings[Math.floor(.95*n)].toFixed(2),max_ms:+timings.at(-1).toFixed(2)}));
}
