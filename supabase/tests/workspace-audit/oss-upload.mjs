import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';

export async function testOssUpload({sql,one,as,owner,other,admin,viewer}) {
  const id = randomUUID();
  const file = {id,target_id:'research/fixture.pdf',expected_bytes:8,version_evidence:true};
  const save = (actor, files) => one('select public.oss_upload_prepare_v1($1,$2) n', [actor,JSON.stringify(files)]);
  const read = async (actor,confirm=false) =>
    (await one('select public.oss_upload_lookup_v1($1,$2,$3) item', [actor,id,confirm])).item;
  await as(null,'postgres');
  await sql('begin');
  const denied = async (call, code='42501') => {
    await sql('savepoint expected_error');
    await assert.rejects(call, error => error.code === code);
    await sql('rollback to savepoint expected_error');
  };
  try {
    const expired = randomUUID();
    await sql(`insert into private.oss_upload_intents(id,actor_id,target_id,expected_bytes,version_evidence,created_at)
                 values($1,$2,'old.pdf',1,false,now()-interval '31 days')`,[expired,admin]);
    for (const identity of [admin,owner,viewer]) {
      await as(identity);
      await denied(() => save(admin,[file]));
      await denied(() => read(admin,true));
      await denied(() => sql('select id from private.oss_upload_intents'));
      await denied(() => sql('select id from public.oss_operation_claims'));
      await denied(() => sql("update public.oss_operation_claims set state='success'"));
    }
    await as(null,'service_role');
    await denied(() => save(owner,[file]));
    await denied(() => read(viewer));
    await denied(() => save(admin,[file,{...file,id:randomUUID(),expected_bytes:0}]), '23514');
    assert.equal(await read(admin), null);
    assert.equal((await save(admin,[file])).n, 1);
    await denied(() => save(admin,[file]), '23505');
    const pending = await read(admin);
    assert.equal(pending.state,'pending');
    assert.equal(pending.actor_id, admin);
    assert.equal(pending.target_id, file.target_id);
    assert.deepEqual(pending.details,{expected_bytes:8,version_evidence:1});
    await as(null,'postgres');
    await sql("update public.user_roles set role='admin' where user_id=$1",[other]);
    assert.equal((await one("select count(*)::int n from private.oss_upload_intents where id=$1",[expired])).n,0);
    await as(null,'service_role');
    assert.equal(await read(other,true),null);
    assert.equal((await read(admin)).state,'pending');
    const confirmed = await read(admin,true);
    assert.equal(confirmed.state,'success');
    assert.deepEqual(await read(admin,true),confirmed);

    // A prepared upload must reserve its path against previous-version workers
    // using the old receipt table as well as workers reading the new claims.
    const next={...file,id:randomUUID(),reservation:randomUUID(),upload_expires_at:Date.now()+600000};
    const claim = key => one('select * from public.oss_operation_claims where id=$1',[key]);
    const legacy = (key,path,details,action='OSS_UPLOAD') =>
      sql(`insert into public.audit_operation_receipts(id,actor_id,action_type,target_table,target_id,created_at,state,details)
           values($1,$2,$3,'oss_objects',$4,clock_timestamp(),'pending',$5)`,[key,admin,action,path,details]);
    const lookup = async (key,confirm=false) =>
      (await one('select public.oss_upload_lookup_v1($1,$2,$3) item',[admin,key,confirm])).item;
    await save(admin,[next]);
    assert.equal((await claim(next.id)).details.reservation,next.reservation);
    await denied(() => sql("update public.oss_operation_claims set actor_id=$1 where id=$2",[other,next.id]));
    await denied(() => sql("delete from public.oss_operation_claims where id=$1",[next.id]));
    await as(null,'postgres');
    const oldId=randomUUID(), oldDetails={reservation:randomUUID(),upload_lease_until:10};
    await denied(() => legacy(oldId,'research/',oldDetails,'OSS_DELETE'),'55P03');
    await denied(() => legacy(oldId,'another/',{...oldDetails,targetPath:'research/'},'OSS_MOVE'),'55P03');
    await as(null,'service_role');
    assert.equal((await lookup(next.id,true)).state,'success');
    assert.equal((await claim(next.id)).state,'success');
    await as(null,'postgres');
    await legacy(oldId,file.target_id,oldDetails);
    await as(null,'service_role');
    assert.equal((await lookup(oldId)).details.reservation,oldDetails.reservation);
    const release = async expected => (await sql(`update public.oss_operation_claims
       set details=details||'{"upload_lease_until":0}'::jsonb where id=$1 and state='pending'
       and details->>'upload_lease_until'=$2 returning id`,[oldId,expected])).length;
    assert.equal(await release('9'),0);
    assert.equal(await release('10'),1);
    await as(null,'postgres');
    await denied(() => sql(`update public.audit_operation_receipts set details=details||'{"upload_lease_until":20}'::jsonb
      where id=$1`,[oldId]),'55P03');
    await sql("update public.audit_operation_receipts set state='success' where id=$1",[oldId]);
    assert.equal((await claim(oldId)).state,'success');
    await as(null,'service_role');
    assert.equal((await lookup(oldId,true)).state,'success');
    console.log('PASS: storage claims, service scope, legacy folder and move conflicts, stale renewal rejection and replay');
    await as(null,'postgres');
    await sql("update public.user_roles set is_offboarded=true where user_id=$1",[admin]);
    await as(null,'service_role');
    await denied(() => read(admin));
  } finally {
    await sql('rollback');
    await as(null,'postgres');
  }
  console.log('PASS: independent upload manifests, service-only access, actor binding, replay, batch rollback and expiry');
}
