// Same disposable localhost-only PostgreSQL 17 fixture as test:db:building-renames.
// LEASE_TEST_ALLOW_LOCAL=disposable LEASE_TEST_PG_PORT=<port> node supabase/tests/backfill-cloud/run.mjs
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { OWNER, OTHER, ADMIN, VIEWER } from '../lease-change-history/database.mjs';
import { openDatabase, install } from './fixture.mjs';

const db = await openDatabase();
const test = async (label, run) => { await run(); console.log('PASS ' + label); };
const query = async (text, args) => (await db.setup.query(text, args)).rows;
const rpc = async (who, text, args) => (await db.asUser(who, 'select public.' + text + ' as result', args)).rows[0].result;
const read = (who = OWNER, q = 3) => rpc(who, 'read_quarterly_backfill_v1(2026,$1,$2)', [q, who === ADMIN]);
const makeDraft = ({id, submission, total, values:v}, patch) => ({
  [id]: {version: JSON.stringify([submission, total, v.qQuote, v.qProp, v.qFace, v.qFree, v.qVacArea]), patch},
});
const save = (drafts, revision, who = OWNER, actor = who, manager = who === ADMIN) =>
  rpc(who, 'save_quarterly_backfill_drafts_v1(2026,3,$1,$2,$3,$4)', [manager,actor,revision,JSON.stringify(drafts)]);
const change = ({id, submission, total, values}, patch) => ({id,submission,total,before:values,patch});
const send = (rows, revision, {who=OWNER, reason=null, key=randomUUID(), legacy=false}={}) => {
  const args = [who===ADMIN, who, key, JSON.stringify(rows), reason];
  if (legacy) return rpc(who, 'submit_quarterly_backfill_v1(2026,3,$1,$2,$3,$4,$5)', args);
  return rpc(who, 'submit_quarterly_backfill_v2(2026,3,$1,$2,$3,$4,$5,$6)', [...args, revision]);
};
const metric = async id => (await query('select * from public.building_metrics where building_id=$1 and record_year=2026 and record_quarter=3',[id]))[0];
const patch = {qQuote:180,qProp:24,qFace:150,qFree:5,qVacArea:1234};
const stringPatch = Object.fromEntries(Object.entries(patch).map(([k,v]) => [k,String(v)]));

try {
  const [a,b,c,d,e,f,g] = (await read()).rows;
  const [other] = (await read(OTHER)).rows;
  const oldKey = randomUUID();
  const legacyRows = [change(g,patch)];
  await test('original submission reproduced the missing metric', async () => {
    await send(legacyRows,0,{key:oldKey,legacy:true});
    assert.equal(await metric(g.id), undefined);
  });
  await install(db);
  const drafts = {...makeDraft(a,stringPatch), ...makeDraft(b,{qProp:'12'})};
  const next = [change(a,patch)];
  const key = randomUUID();
  await test('scope, role, period, field and identity restrictions also apply to drafts', async () => {
    const base = await read();
    assert.equal(base.revision,0);
    assert.deepEqual(base.drafts,{});
    assert.ok(!base.progress);
    assert.equal((await read(ADMIN)).progress[g.id].submittedBy,'Synthetic owner');
    assert.equal(await metric(g.id), undefined); // Do not publish old receipts during installation.
    await assert.rejects(read(VIEWER), /FORBIDDEN/);
    await assert.rejects(read(OWNER,2), /PERIOD_CHANGED/);
    await assert.rejects(save(drafts,0,OWNER,OTHER),/ACTOR_CHANGED/);
    await assert.rejects(save(drafts,0,OWNER,OWNER,true),/FORBIDDEN/);
    await assert.rejects(save(makeDraft(other,{qProp:'24'}),0),/INVALID_DRAFT/);
    await assert.rejects(save(makeDraft(a,{total:'100'}),0),/INVALID_DRAFT/);
    await assert.rejects(save(makeDraft(a,{other:'1'}),0),/INVALID_DRAFT/);
    await assert.rejects(db.asUser(OWNER,'select * from private.quarterly_backfill_drafts'),e=>e.code==='42501');
    await assert.rejects(db.asUser(OWNER,'select private.read_quarterly_backfill_v1(2026,3,false)'),e=>e.code==='42501');
    assert.equal((await read()).revision,0);
  });
  await test('restore own work across sessions, show only activity to managers, reject stale saves', async () => {
    assert.equal((await save(drafts,0)).revision,1);
    assert.equal((await save(drafts,0)).revision,1);
    const mine = await read();
    assert.deepEqual(mine.drafts,drafts);
    assert.equal(mine.revision,1);
    assert.ok(!mine.progress);
    assert.deepEqual((await read(OTHER)).drafts,{});
    const manager = await read(ADMIN);
    assert.deepEqual(manager.drafts,{});
    assert.equal(manager.progress[a.id].draftBy,'Synthetic owner');
    assert.ok(Date.parse(manager.progress[a.id].draftAt));
    assert.deepEqual(Object.keys(manager.progress[a.id]).sort(),['draftAt','draftBy']);
    assert.deepEqual((await read(ADMIN,2)).progress,{});
    assert.equal(await metric(a.id),undefined);
    await assert.rejects(save({},0),/DRAFT_CONFLICT/);
    await assert.rejects(send(next,0),/DRAFT_CONFLICT/);
    await assert.rejects(send(next,0,{legacy:true}),/DRAFT_CONFLICT/);
    assert.deepEqual((await read()).drafts,drafts);
  });
  await test('a rejected metric write rolls back the entire batch, drafts, receipt and audit', async () => {
    await db.setup.query('alter table public.building_metrics add constraint simulated_failure check (management_fee <> 12)');
    const count = async () => (await query(`
      select (select count(*) from public.quarterly_submissions) submissions,
        (select count(*) from public.building_metrics) metrics,
        (select count(*) from private.quarterly_backfill_receipts) receipts,
        (select count(*) from public.audit_logs) audits`))[0];
    const before = await count();
    await assert.rejects(send([...next,change(b,{qProp:12})],1,{key}),/simulated_failure/);
    assert.deepEqual(await count(),before);
    assert.deepEqual((await read()).drafts,drafts);
    await db.setup.query('alter table public.building_metrics drop constraint simulated_failure');
  });
  await test('sync and lock the selected row exactly once, preserving all unrelated drafts', async () => {
    const receipt = await send(next,1,{key});
    assert.equal(receipt.synced,1);
    assert.equal(receipt.count,1);
    assert.deepEqual(await send(next,1,{key}),receipt);
    await assert.rejects(send([change(a,{qQuote:190})],1,{key}),/REQUEST_CONFLICT/);
    const [sub] = await query('select *,vacancy_rate::float8 pct from public.quarterly_submissions where building_id=$1',[a.id]);
    const m = await metric(a.id);
    assert.equal(receipt.saved[0].submission,sub.id);
    assert.equal(m.data_source,'quarterly_submissions:'+sub.id);
    assert.equal(m.locked_by,OWNER);
    assert.ok(m.is_locked && m.locked_at && !m.is_draft);
    assert.equal(sub.pct,12.34);
    assert.deepEqual([m.total_area,m.asking_rent,m.management_fee,m.face_rent,m.rent_free_period,
      m.net_effective_rent,m.vacant_area,m.vacancy_rate],[10000,180,24,150,5,129.17,1234,0.1234]);
    const mine = await read();
    assert.deepEqual(mine.drafts,makeDraft(b,{qProp:'12'}));
    assert.equal(mine.revision,2);
    const progress = (await read(ADMIN)).progress;
    assert.equal(progress[a.id].submittedBy,'Synthetic owner');
    assert.ok(Date.parse(progress[a.id].submittedAt));
    assert.equal(progress[a.id].draftBy,undefined);
    assert.equal(progress[b.id].draftBy,'Synthetic owner');
    assert.equal((await query('select 1 from public.audit_logs where target_id=$1 and action_type=$2',[key,'QUARTERLY_BACKFILL_SYNC'])).length,1);
    await assert.rejects(save(drafts,1),/DRAFT_CONFLICT/);
  });
  await test('locked fields require explicit manager corrections; retries keep the latest correction', async () => {
    const row = (await read()).rows.find(r=>r.id===a.id);
    const correction = [change(row,{total:20000,qFace:180})];
    await assert.rejects(send(correction,2),/BACKFILL_LOCKED/);
    await assert.rejects(send(correction,0,{who:ADMIN}),/BACKFILL_LOCKED/);
    await save(makeDraft(row,{total:'20000',qFace:'180'}),0,ADMIN);
    await send(correction,1,{who:ADMIN,reason:'Synthetic correction'});
    await send(next,1,{key});
    const m = await metric(a.id);
    assert.equal(m.total_area,20000);
    assert.equal(m.vacancy_rate,0.0617);
    assert.equal(m.net_effective_rent,155);
    assert.equal(m.locked_by,ADMIN);
    assert.equal((await read(ADMIN)).progress[a.id].submittedBy,'Synthetic admin');
    assert.deepEqual((await read(ADMIN)).drafts,{});
    const [latest] = await query('select * from public.quarterly_submissions where building_id=$1 order by created_at desc',[a.id]);
    assert.equal(latest.actual_operator_id,ADMIN);
    assert.equal(latest.owner_user_id,OWNER);
    assert.deepEqual((await read()).drafts,makeDraft(b,{qProp:'12'}));
  });
  await test('unsubmitted fields stay null; legacy clients sync too, and existing receipts are never replayed', async () => {
    await send([change(b,{qProp:12})],2);
    const m = await metric(b.id);
    assert.equal(m.management_fee,12);
    assert.equal(m.vacancy_rate,null);
    assert.equal(m.vacant_area,null);
    assert.equal(m.net_effective_rent,null);
    await send([change(c,{qVacArea:0})],null,{legacy:true});
    assert.equal((await metric(c.id)).vacancy_rate,0);
    await send(legacyRows,null,{key:oldKey,legacy:true});
    assert.equal(await metric(g.id),undefined);
    assert.deepEqual((await read()).drafts,{});
  });
  await test('filling a missing field preserves separately corrected official values and change ratios', async () => {
    await query(`insert into public.building_metrics
      (building_id,record_year,record_quarter,total_area,vacant_area,vacancy_rate,is_locked,
       management_fee,net_effective_rent,rent_qoq_change,vacant_area_qoq_change)
      values ($1,2026,3,10000,50,0.005,true,30,150,0.12,0.15)`,[d.id]);
    await query(`insert into public.quarterly_submissions
      (building_id,user_id,user_name,record_year,record_quarter,total_area,vacant_area,vacancy_rate,management_fee)
      values ($1,$2,'Synthetic owner',2026,3,10000,500,5,20)`,[d.id,OWNER]);
    const state = await read();
    const row = state.rows.find(r=>r.id===d.id);
    await send([change(row,{qQuote:160})],state.revision);
    const m = await metric(d.id);
    assert.deepEqual([m.asking_rent,m.vacant_area,m.vacancy_rate,m.management_fee,m.net_effective_rent],[160,50,0.005,30,150]);
    assert.equal(Number(m.rent_qoq_change),0.12);
    assert.equal(Number(m.vacant_area_qoq_change),0.15);
    const admin = await read(ADMIN);
    const stale = admin.rows.find(r=>r.id===d.id);
    if (stale.values.qProp!==m.management_fee) {
      await assert.rejects(send([change(stale,{qProp:32})],admin.revision,{who:ADMIN,reason:'Unseen change'}),/METRIC_CONFLICT/);
      assert.deepEqual(await metric(d.id),m);
    }
  });
  await test('reassignment hides stale drafts without giving their content to the next editor', async () => {
    const mine = await read();
    const draft = makeDraft(e,{qFace:'145'});
    await save(draft,mine.revision);
    await query('update public.building_assignments set user_id=$2 where building_id=$1',[e.id,OTHER]);
    assert.deepEqual((await read()).drafts,{});
    assert.deepEqual((await read(OTHER)).drafts,{});
    assert.equal((await read(ADMIN)).progress[e.id],undefined);
    await assert.rejects(save(draft,mine.revision+1),/INVALID_DRAFT/);
    await assert.rejects(send([change(e,{qFace:145})],mine.revision+1),/CONFLICT/);
    assert.equal(await metric(e.id),undefined);
  });
  await test('two simultaneous device saves from one revision have one winner', async () => {
    const revision = (await read()).revision;
    const peer = new pg.Client({host:'127.0.0.1',port:Number(process.env.LEASE_TEST_PG_PORT),
      database:db.database,user:'postgres',password:'synthetic_ci_only',connectionTimeoutMillis:5000});
    await peer.connect();
    try {
      await peer.query("set statement_timeout='5s'");
      await peer.query("select set_config('request.jwt.claim.sub',$1,false)",[OWNER]);
      await peer.query('set role authenticated');
      const left = makeDraft(f,{qProp:'32'});
      const right = makeDraft(f,{qProp:'37'});
      const results = await Promise.allSettled([
        save(left,revision),
        peer.query('select public.save_quarterly_backfill_drafts_v1(2026,3,false,$1,$2,$3)',[OWNER,revision,JSON.stringify(right)]),
      ]);
      assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
      assert.match(results.find(r=>r.status==='rejected').reason.message,/DRAFT_CONFLICT/);
      const state = await read();
      assert.equal(state.revision,revision+1);
      assert.deepEqual(state.drafts,results[0].status==='fulfilled'?left:right);
      const cleared = await save({},state.revision);
      assert.equal(cleared.revision,revision+2);
      await assert.rejects(save(left,revision),/DRAFT_CONFLICT/);
      assert.deepEqual((await read()).drafts,{});
      assert.equal((await read(ADMIN)).progress[f.id],undefined);
    } finally {
      await peer.end();
    }
  });
  await test('concurrent submissions from two operators sync without lock-upgrade deadlock', async () => {
    const ownerState = await read(OWNER);
    const otherState = await read(OTHER);
    const peer = new pg.Client({host:'127.0.0.1',port:Number(process.env.LEASE_TEST_PG_PORT),
      database:db.database,user:'postgres',password:'synthetic_ci_only',connectionTimeoutMillis:5000});
    await peer.connect();
    try {
      await peer.query("set statement_timeout='5s'");
      await peer.query("select set_config('request.jwt.claim.sub',$1,false)",[OTHER]);
      await peer.query('set role authenticated');
      const [ownerRes, otherRes] = await Promise.all([
        send([change(f,{qQuote:210,qProp:25,qFace:190,qFree:3,qVacArea:500})],ownerState.revision,{who:OWNER}),
        peer.query(
          'select public.submit_quarterly_backfill_v2(2026,3,false,$1,$2,$3,null,$4) as result',
          [OTHER, randomUUID(), JSON.stringify([change(other,{qQuote:220,qProp:26,qFace:200,qFree:2,qVacArea:600})]), otherState.revision],
        ),
      ]);
      assert.equal(ownerRes.synced,1);
      assert.equal(otherRes.rows[0].result.synced,1);
      assert.equal((await metric(f.id)).asking_rent,210);
      assert.equal((await metric(other.id)).asking_rent,220);
    } finally {
      await peer.end();
    }
  });
  await test('banned or deleted user drafts are excluded from manager progress', async () => {
    const otherState = await read(OTHER);
    const otherRow = otherState.rows.find(r=>r.id===e.id);
    await save(makeDraft(otherRow,{qQuote:'175'}),otherState.revision,OTHER);
    assert.equal((await read(ADMIN)).progress[e.id].draftBy,'Synthetic colleague');
    await query("update auth.users set banned_until=now()+interval '1 day' where id=$1",[OTHER]);
    assert.equal((await read(ADMIN)).progress[e.id],undefined);
    await query('update auth.users set banned_until=null where id=$1',[OTHER]);
    assert.equal((await read(ADMIN)).progress[e.id].draftBy,'Synthetic colleague');
  });
} finally {
  await db.close();
}
