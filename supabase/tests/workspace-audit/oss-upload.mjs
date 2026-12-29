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
