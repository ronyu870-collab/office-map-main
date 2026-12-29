import assert from 'node:assert/strict';
import { read } from './fixture.mjs';

export async function verifyLeaseStart({ query, login, owner, second, value, live }) {
  await query('reset role');
  await query(await read('20261225091000'));
  // The small fixture has the live AI reader but omits T13's generated twin.
  // Reproduce its call shape for the historical fingerprint upgrade. The
  // complete native replay separately installs and checks the actual T13 body.
  await query(`do $fixture$
    declare source_definition text:=pg_get_functiondef('private.ai_lease_research_snapshot(uuid,uuid,uuid,text)'::regprocedure);
    begin
      execute replace(source_definition,'private.ai_lease_research_snapshot(',
        'private.ih_ai_lease_research_snapshot(history_scope jsonb,');
      revoke all on function private.ih_ai_lease_research_snapshot(jsonb,uuid,uuid,uuid,text) from public,anon,authenticated,service_role;
    end $fixture$`);
  const main=await read('20261228021000');
  const forward=await read('20261229021000');
  const stop=forward.indexOf('begin read only;');
  assert(stop>0);
  // P0 draft grants are checked by the second phase in the full native replay.
  const migration=forward.slice(0,stop);
  await login(owner);
  await query("insert into public.lease_transactions(company,submitter_id) values('升级前旧版直写',$1)",[owner]);
  await query('reset role');
  // The existing revision and AI snapshot functions serialize timestamps in UTC.
  await query("set timezone='UTC'");
  const projection = "from public.lease_transactions_read_v1 t where source_record_id=$1";
  const target=await value("select id from public.lease_transactions where company='升级前旧版直写'");
  const old=await value('select to_jsonb(t) '+projection,[target]);
  assert.ok(old);
  const fingerprint=await value("select encode(sha256(convert_to(to_jsonb(t)::text,'UTF8')),'hex') "+projection,[target]);
  const prior=await value('select to_jsonb(t) '+projection,[live]);
  const storageId=()=>value("select pg_relation_filenode('public.lease_transactions'::regclass)");
  const before=await storageId();
  await query(main);
  const fourSites=async()=>value(`select array_agg(cardinality(string_to_array(pg_get_functiondef(fn),
    'private.lease_read_fingerprint_v1(v)'))-1 order by i) from unnest(array[
    'private.ai_lease_research_snapshot(uuid,uuid,uuid,text)'::regprocedure,
    'private.ih_ai_lease_research_snapshot(jsonb,uuid,uuid,uuid,text)'::regprocedure,
    'private.change_lease_version_v1(text,uuid,timestamptz,jsonb,text,text)'::regprocedure]) with ordinality f(fn,i)`);
  assert.deepEqual(await fourSites(),[1,1,2]);
  await second.query('reset role; begin; lock table public.lease_transactions in access exclusive mode');
  try {
    await assert.rejects(query(migration),{code:'55P03'});
    await query('rollback');
  } finally { await second.query('rollback'); }
  // Existing readers and inserts must be able to keep operating throughout
  // the forward change. Mainline performed all column and constraint DDL.
  await login(owner,second);
  await second.query("begin;set local lock_timeout='300ms';set local statement_timeout='1500ms'");
  try {
    await second.query("select id from public.lease_transactions limit 1");
    const concurrent=await second.query("insert into public.lease_transactions(company,submitter_id) values('升级期间并发写入',$1)",[owner]);
    assert.equal(concurrent.rowCount,1);
    await query(migration);
    await query(migration);
  } finally { await second.query('rollback;reset role'); }
  assert.deepEqual(await fourSites(),[1,1,2]);
  assert.equal(await storageId(),before);
  console.log('PASS: immutable mainline upgrade, four UTC hash calls, repeatable forward fix under active readers and writers');
  const legacyView = "select to_jsonb(t)-array['lease_start_month','is_lease_start_unknown'] "+projection;
  assert.deepEqual(await value(legacyView,[live]),prior);
  assert.deepEqual(await value(legacyView,[target]),old);
  assert.equal(await value('select private.lease_read_fingerprint_v1(t) '+projection,[target]),fingerprint);
  const validated=await value(`select count(*)::int from pg_constraint where conrelid='public.lease_transactions'::regclass
    and convalidated and conname in ('lease_start_month_first_day','lease_start_unknown_excludes_month')`);
  assert.equal(validated,2);
  assert.equal(await value("select count(*)::int from public.lease_transactions where company='升级前旧版直写' and lease_start_month is null and not is_lease_start_unknown"),1);
  await login(owner);
  const current=await value('select updated_at::text from public.lease_transactions where id=$1',[target]);
  const revise=(id,at,patch,request)=>value('select public.revise_lease_transaction_v1($1,$2,$3,$4,$5)',
    [id,at,patch,'核实新旧起租时间',request]);
  const pair=(month,unknown=false)=>({lease_start_month:month,is_lease_start_unknown:unknown});
  for (const invalid of ['infinity','-infinity','today','2026-12-02','2026-13','2026-01-01T00:00:00Z']) {
    await assert.rejects(revise(target,current,pair(invalid),'invalid'),{code:'22023'});
  }
  for (const invalid of ['infinity','-infinity','2026-01-02']) {
    await assert.rejects(query('insert into public.lease_transactions(company,submitter_id,lease_start_month) values ($1,$2,$3)',
      ['不应插入',owner,invalid]),{code:'23514'});
  }
  const issued=await revise(target,current,pair('2026-11'),'edition-month');
  assert.equal(issued.lease_start_month,'2026-11-01');
  assert.equal((await revise(target,current,pair('2026-11-01'),'edition-month')).id,issued.id);
  await assert.rejects(revise(target,current,pair('2026-10'),'edition-month'),/REQUEST_PAYLOAD_MISMATCH/);
  await assert.rejects(revise(issued.id,issued.updated_at,pair(null),'invalid'),/LEASE_START_CANNOT_CLEAR/);
  await assert.rejects(revise(issued.id,issued.updated_at,pair('2026-02',true),'invalid'),{code:'22023'});
  const preserved=await revise(issued.id,issued.updated_at,{remarks:'旧页面未发送月份'},'legacy-month');
  assert.equal(preserved.lease_start_month,'2026-11-01');
  const unknown=await revise(preserved.id,preserved.updated_at,pair(null,true),'unknown-month');
  assert.equal(unknown.lease_start_month,null);
  assert.equal(unknown.is_lease_start_unknown,true);
  await query('reset role');
  const readHash='select private.lease_read_fingerprint_v1(t) '+projection;
  assert.equal(await value(readHash,[unknown.id]),await value("select encode(sha256(convert_to(to_jsonb(t)::text,'UTF8')),'hex') "+projection,[unknown.id]));
  await login(owner);
  assert.equal(await value('select is_lease_start_unknown from private.lease_search_rows_v1 where id=$1',[unknown.id]),true);
  const found=await value("select is_lease_start_unknown from public.search_lease_transactions_fuzzy_v1('升级前旧版直写','live') where id=$1",[unknown.id]);
  assert.equal(found,true);
  await query('reset role;reset timezone');
  console.log('PASS: full lease migration, old fingerprints, version replay, strict dates, unknown, legacy revision and non-queued forward upgrade');
}
