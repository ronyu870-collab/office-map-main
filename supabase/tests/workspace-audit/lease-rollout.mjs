import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';

// This fixture intentionally lacks search/AI projections. Their complete view,
// revision and fingerprint upgrade is exercised by phase0-foundations/leaseStart.
export async function verifyLeaseRollout({ sql, one, as, owner, other, viewer, connect, name, drain }) {
  const payload = {company:'兼容回查',new_building:'测试楼',industry:'原有行业',sub_industry:'原有子行业',
    area_sqm:400,submitter_id:owner,submitter_name:'编辑甲',transaction_year:2026,transaction_quarter:'Q4'};
  const unknown = { ...payload, is_lease_start_unknown:true, lease_start_month:null };
  const month = { ...payload, is_lease_start_unknown:false, lease_start_month:'2026-09' };
  const unbound = (id=randomUUID()) => ({ owner_id:owner,draft_id:'new:'+id,operation_id:id });
  const rpc = 'select public.submit_lease_transaction_draft_v1($1,$2) result';
  const create = async (input, intent) => (await one(rpc,[input,intent])).result;
  const bind = async (task) => {
    const scope={owner_id:owner,organization_id:'colliers-china',module:'lease-submission',draft_id:task.draft_id};
    const draft = (await one('select public.draft_save($1) saved', [{
      ...scope,expected_version:0,operation_id:randomUUID(),patch:{form:{values:payload}},
    }])).saved;
    assert.equal(draft.version,1);
    return {draft_pk:draft.id,version:draft.version,draft_id:task.draft_id,operation_id:draft.id};
  };
  await as(owner);
  const old = await bind(unbound());
  const prior = await create(payload,old);
  const inProgress = await bind(unbound());
  // Both deployed shapes must work as soon as P0 is installed.
  const monthIntent = await bind(unbound());
  const initialPayload = { ...month, company:'P0 起租年月回执' };
  const firstMonth = await create(initialPayload,monthIntent);
  assert.equal(firstMonth.lease_start_month,'2026-09-01');
  assert.equal((await create({...initialPayload,lease_start_month:'2026-09-01'},monthIntent)).id,firstMonth.id);
  await as(null,'postgres');
  const peer = await connect(name);
  try {
    // The optional personal revision is not the business idempotency key.
    // Scope fault injectors to this disposable session and keep direct INSERTs live.
    await peer.query(`
      create function private.lease_rollout_fault() returns trigger language plpgsql as $$
      declare fault text:=current_setting('test.lease_rollout_fault',true);
      begin
        if tg_table_name='lease_creation_receipts' then
          if fault='lost' then return null; end if;
          if fault='wrong' then new.submission_id:=gen_random_uuid(); end if;
        else
          if fault='snapshot-error' then raise exception 'synthetic archive unavailable'; end if;
          if fault='snapshot-silent' then return null; end if;
        end if;
        return new;
      end $$;
      create trigger lease_rollout_fault before insert on private.lease_creation_receipts
        for each row execute function private.lease_rollout_fault();
      create trigger lease_rollout_fault before insert on private.workspace_submission_receipts
        for each row execute function private.lease_rollout_fault();
    `);
    const fault = mode => sql("select set_config('test.lease_rollout_fault',$1,false)", [mode]);
    const count = async company => (await one('select count(*)::int n from public.lease_transactions where company=$1',[company])).n;
    async function verifyProof(input, stage) {
      await as(owner);
      for (const mode of ['lost','wrong','disabled']) {
        const business={...input,company:stage+'-回执-'+mode};
        const task=unbound(),binding=await bind(task);
        if (mode==='disabled') await peer.query('alter table public.lease_transactions disable trigger workspace_lease_creation_receipt');
        try {
          await fault(mode);
          for (const intent of [binding,task]) {
            await assert.rejects(create(business,intent), {code:'55000',message:'lease_receipt_not_confirmed'});
          }
          assert.equal(await count(business.company),0);
          assert.equal((await peer.query('select from private.workspace_submission_receipts where draft_pk=$1',[binding.draft_pk])).rowCount,0);
          await sql("insert into public.lease_transactions(company,submitter_id) values('兼容直写不走新建回执',$1)",[owner]);
        } finally {
          await fault('');
          if (mode==='disabled') await peer.query('alter table public.lease_transactions enable trigger workspace_lease_creation_receipt');
        }
        const confirmed=await create(business,binding);
        assert.equal((await create(business,task)).id,confirmed.id);
        assert.equal(await count(business.company),1);
      }
      for (const mode of ['snapshot-error','snapshot-silent']) {
        const business={...input,company:stage+'-归档-'+mode};
        const task=unbound(),binding=await bind(task);
        await fault(mode);
        try {
          const posted=await create(business,binding);
          assert.ok(posted.id);
          assert.equal((await create(business,task)).id,posted.id);
          assert.equal(await count(business.company),1);
          const {rows:[scope]}=await peer.query(`select d.status,d.version,r.submission_id receipt,
            b.submission_id posted from private.workspace_drafts d left join private.workspace_submission_receipts r on r.draft_pk=d.id
            join private.lease_creation_receipts b on b.draft_pk=d.id where d.id=$1`,[binding.draft_pk]);
          assert.equal(scope.status,'active');
          assert.equal(Number(scope.version),binding.version);
          assert.equal(scope.receipt,null);
          assert.equal(scope.posted,posted.id);
          await assert.rejects(create(business,{...binding,version:2}),{code:'40001'});
        } finally { await fault(''); }
      }
      await as(null,'postgres');
    }
    await verifyProof(payload,'旧页面');
    await verifyProof(month,'起租月份');
    await as(owner);
    assert.equal((await create(payload,old)).id,prior.id);
    const legacy = await create(payload,inProgress);
    assert.equal(legacy.industry,payload.industry);
    assert.equal(legacy.sub_industry,payload.sub_industry);
    assert.equal(legacy.lease_start_month,null);
    assert.equal(legacy.is_lease_start_unknown,false);
    const oldToNew=unbound();
    const a=await create(month,oldToNew);
    assert.equal(a.lease_start_month,'2026-09-01');
    assert.equal(a.industry,null);
    const lookup = (data) => one('select public.lease_creation_receipt_v1($1,$2) result',[oldToNew.operation_id,data]);
    assert.equal((await lookup(month)).result.submission_id,a.id);
    assert.equal((await lookup({...month,lease_start_month:'2026-09-01',industry:null})).result.submission_id,a.id);
    for (const invalid of [{area_sqm:800},{lease_start_month:'2026-02'},{is_lease_start_unknown:true}]) {
      await assert.rejects(lookup({...month,...invalid}),{code:'22023'});
    }
    const boundAgain=await bind(oldToNew);
    assert.equal((await create({...month,lease_start_month:'2026-09-01'},boundAgain)).id,a.id);
    const fallback=unbound();
    const bound=await bind(fallback);
    const b=await create(unknown,bound);
    assert.equal(b.is_lease_start_unknown,true);
    assert.equal((await create(unknown,fallback)).id,b.id);
    for (const changed of [{company:'另一笔'},{area_sqm:401},{new_building:'别处'},month]) {
      await assert.rejects(create({...unknown,...changed},fallback),{code:'22023'});
    }
    for(const invalid of [{lease_start_month:null},{is_lease_start_unknown:false},
      {lease_start_month:'2026-09-02',is_lease_start_unknown:false},
      {lease_start_month:'2026-09-01',is_lease_start_unknown:true},{lease_start_month:null,is_lease_start_unknown:false}]) {
      await assert.rejects(create({...payload,...invalid},unbound()),{code:'22023'});
    }
    const parallel=unbound();
    await peer.query("select set_config('test.actor',$1,false)",[owner]);
    await peer.query('set role authenticated');
    const [x,y]=await Promise.all([create(unknown,parallel),peer.query(rpc,[unknown,parallel])]);
    assert.equal(x.id,y.rows[0].result.id);
    await peer.query('reset role');
    await as(other);
    await assert.rejects(create(unknown,parallel),{code:'42501'});
    await as(viewer);
    await assert.rejects(create({...unknown,submitter_id:viewer},{...unbound(),owner_id:viewer}),{code:'42501'});
    await as(owner);
    await sql("select set_config('request.headers',$1,false)",[JSON.stringify({'x-colliers-impersonate-user':other})]);
    await assert.rejects(create(unknown,unbound()),{code:'42501'});
    await sql('reset request.headers');
    // This connection has no cached draft row type or compiled trigger plan.
    // An unbound create must not touch the draft relations even on its first call.
    const cold=await connect(name);
    try {
      await cold.query("select set_config('test.actor',$1,false)",[owner]);
      await cold.query("set role authenticated;set statement_timeout='1200ms';set lock_timeout='180ms'");
      await peer.query('begin;lock table private.workspace_drafts,private.workspace_submission_receipts,private.workspace_draft_conflicts in access exclusive mode');
      const coldPayload={...month,company:'首笔无绑定成交'};
      const coldIntent=unbound();
      const coldCreate=async ()=>(await cold.query(rpc,[coldPayload,coldIntent])).rows[0].result;
      const created=await coldCreate();
      assert.ok(created.id);
      assert.equal((await coldCreate()).id,created.id);
      assert.equal(await count(coldPayload.company),1);
    } finally { await peer.query('rollback'); await cold.end(); }
    const stale=await bind(unbound());
    await sql("set statement_timeout='1200ms';set lock_timeout='780ms'");
    for (const table of ['workspace_drafts','workspace_submission_receipts','workspace_draft_conflicts']) {
      await peer.query('begin;lock table private.'+table+' in access exclusive mode');
      try {
        const started=performance.now();
        await assert.rejects(create(unknown,stale),{code:'55P03'});
        assert.ok(performance.now()-started < 550, 'draft table lock did not fail promptly');
        assert.equal((await one('show lock_timeout')).lock_timeout,'780ms');
        const free=await create({...unknown,company:'无草稿维护并发'},unbound());
        assert.ok(free.id);
      } finally { await peer.query('rollback'); }
    }
    for (const [table,mode] of [['workspace_drafts','share'],['workspace_submission_receipts','share'],
      ['workspace_draft_versions','access exclusive']]) {
      const task=unbound(),binding=await bind(task);
      const deal={...unknown,company:'归档写被占用-'+table};
      await peer.query('begin;lock table private.'+table+' in '+mode+' mode');
      try {
        const started=performance.now();
        const saved=await create(deal,binding);
        assert.ok(performance.now()-started<550, 'optional archive held up a verified submission');
        assert.equal((await create(deal,task)).id,saved.id);
        assert.equal(await count(deal.company),1);
        assert.equal((await one('show lock_timeout')).lock_timeout,'780ms');
        assert.equal((await peer.query('select from private.workspace_submission_receipts where draft_pk=$1',[binding.draft_pk])).rowCount,0);
      } finally { await peer.query('rollback'); }
    }
    for (const mode of ['share','access exclusive']) {
      const task=unbound(),deal={...unknown,company:'业务回执维护-'+mode};
      await peer.query('begin;lock table private.lease_creation_receipts in '+mode+' mode');
      try {
        const started=performance.now();
        await assert.rejects(create(deal,task),{code:'55P03'});
        if (mode==='share') assert.equal((await lookup(month)).result.submission_id,a.id);
        else await assert.rejects(lookup(month),{code:'55P03'});
        assert.ok(performance.now()-started<550,'business receipt lock did not fail promptly');
        assert.equal(await count(deal.company),0);
        await sql("insert into public.lease_transactions(company,submitter_id) values('旧页面不依赖新业务回执',$1)",[owner]);
      } finally { await peer.query('rollback'); }
      const posted=await create(deal,task);
      assert.equal((await create(deal,task)).id,posted.id);
      assert.equal(await count(deal.company),1);
    }
    await sql("set lock_timeout='25ms'");
    const timed=await bind(unbound());
    assert.ok((await create({...unknown, company:'不延长原锁时限'},timed)).id);
    assert.equal((await one('show lock_timeout')).lock_timeout,'25ms');
    await sql('reset lock_timeout;reset statement_timeout');
    for(const raw of ['{','{}','null',JSON.stringify(stale)]){
      await sql("select set_config('app.workspace_lease_intent',$1,false)",[raw]);
      await sql("insert into public.lease_transactions(company,submitter_id) values('旧界面直写',$1)",[owner]);
    }
    await sql('reset app.workspace_lease_intent');
    await as(null,'postgres');
    assert.equal((await one('select count(*)::int n from private.workspace_submission_receipts where draft_pk=$1',[stale.draft_pk])).n,0);
    assert.equal((await one('select count(*)::int n from public.lease_transactions where company=$1',[payload.company])).n,5);
    await drain();
  } finally { await peer.end(); await as(null,'postgres'); }
  console.log('PASS: P0 legacy and month-aware lost/incorrect receipts, disabled trigger, suppressed drafts, archive locks and one business row after retry');
  console.log('PASS: legacy, in-flight and new lease submissions, month validation, idempotency across draft outages, role checks and lock avoidance');
}
