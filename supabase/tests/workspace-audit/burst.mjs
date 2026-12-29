import assert from 'node:assert/strict';

// Six independent writers, three independent consumers. Only run from the
// local-only disposable database harness. No production scheduler is invoked.
export async function verifyAuditBurst({ one, sql, connect, name, owner, other, admin, absent }) {
  const actors=[owner,other,admin,admin,null,absent];
  const clients=await Promise.all(actors.map(()=>connect(name)));
  const consumers=await Promise.all([0,1,2].map(()=>connect(name)));
  const holder=await connect(name);
  const wrote=async()=>Number((await one('select count(*) as n from public.buildings')).n);
  const queued=async()=>Number((await one('select count(*) as n from private.audit_outbox')).n);
  const delivered=async()=>Number((await one("select count(*) as n from public.audit_logs where action_type='BUILDING_INSERT'")).n);
  const timings=[];
  const write=()=>Promise.all(clients.map(async client=>{
    for(let group=0;group<10;group++){
      const start=performance.now();
      const result=await client.query(`insert into public.buildings(id,name)
        select gen_random_uuid(),case when i%2=0 then null else '合成测试楼' end from generate_series(1,50) i`);
      assert.equal(result.rowCount,50);
      timings.push(performance.now()-start);
    }
  }));
  try {
    await Promise.all(clients.map(async(client,i)=>{
      await client.query("set statement_timeout='5s'");
      await client.query("select set_config('test.actor',$1,false)",[actors[i]??'']);
      if(i===3) await client.query("select set_config('request.headers',$1,false)",[JSON.stringify({'x-colliers-impersonate-user':owner})]);
      if(i===4) await client.query("set app.audit_actor_kind='system'");
      if(actors[i]) await client.query('set role authenticated');
    }));
    assert.equal(await wrote(),0);
    const start=await delivered();
    // The private queue is locked, but the direct fallback is healthy.
    await holder.query('begin;lock table private.audit_outbox in access exclusive mode');
    await write();
    await holder.query('rollback');
    assert.equal(await wrote(),3000);
    assert.equal(await queued(),0);
    assert.equal(await delivered(),start+3000);
    // Both destinations offline. No missing business transaction and no
    // claimed delivery, even though this cohort leaves an honest audit gap.
    await holder.query('begin;lock table private.audit_outbox,public.audit_logs in access exclusive mode');
    await write();
    await holder.query('rollback');
    assert.equal(await wrote(),6000);
    assert.equal(await queued(),0);
    assert.equal(await delivered(),start+3000);
    await sql(`insert into private.audit_outbox(event_id,actor_id,payload) values(
      'invalid-legacy-session','unknown','{"action_type":"DATA_UPDATE","auth_session_id":"damaged"}')`);
    // A damaged row may not starve any normal traffic. Keep each claim in
    // its own transaction to exercise SKIP LOCKED across worker connections.
    const workers=async()=>Promise.all(consumers.map(async client=>{
      await client.query('set role service_role');
      let delivered=0;
      for(let i=0;i<100;i++){
        const {rows:[{n}]}=await client.query('select public.audit_drain_outbox(100) n');
        if(n===0) break;
        delivered+=Math.max(0,n);
      }
      return delivered;
    }));
    const writing=write();
    const first=await workers();
    await writing;
    const last=await workers();
    assert.equal(first.concat(last).reduce((n,count)=>n+count,0),3000);
    assert.equal(await wrote(),9000);
    assert.equal(await queued(),3001);
    assert.equal(await delivered(),start+6000);
    const result=await one(`select count(distinct l.event_id)::int delivered,
      count(*) filter(where o.processed_at is not null)::int confirmed,
      count(*) filter(where o.attempts>0 and o.processed_at is null)::int failed
      from private.audit_outbox o left join public.audit_logs l on o.event_id=l.event_id`);
    assert.deepEqual(result,{delivered:3000,confirmed:3000,failed:1});
    const item=await one("select attempts,processed_at from private.audit_outbox where event_id='invalid-legacy-session'");
    assert(item.attempts>=1 && item.processed_at===null);
    timings.sort((a,b)=>a-b);
    console.log('PASS burst',JSON.stringify({writers:clients.length,workers:consumers.length,business:9000,
      direct:3000,bothUnavailable:3000,...result,batches:timings.length,batchP95ms:+timings[Math.floor(.95*timings.length)].toFixed(2)}));
  } finally {
    await holder.query('rollback').catch(()=>{});
    await Promise.all([holder,...clients,...consumers].map(client=>client.end()));
  }
}
