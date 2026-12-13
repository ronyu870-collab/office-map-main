import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import pg from 'pg';
import { createPitchDatabase, OWNER, OTHER, ADMIN, VIEWER, sessionFor } from './database.mjs';

export async function verifyPersonalWorkspace(check) {
  const db = await createPitchDatabase();
  const org = 'personal-test';
  const sql = (query, args) => db.setup.query(query, args);
  const scope = async (id, sid = sessionFor(id)) =>
    (await sql('select public.pitch_personal_scope($1,$2) org', [id,sid])).rows[0].org;
  const denied = { code: '42501' };
  const id = randomUUID();
  const args = [OWNER,sessionFor(OWNER),org,id,randomUUID(),0];
  const payload = {id,title:'个人稿',personalWorkspace:true,draftAccessRevision:'personal'};
  const save = 'select public.pitch_v2_draft_save($1,$2,$3,$4,$5,$6,$7) receipt';
  const list = 'select * from public.pitch_v2_visible_drafts()';
  try {
    await check('personal access is opt-in, editor-only, bound to a live session and independent of team grants', async () => {
      await sql(await readFile(new URL('../../migrations/20261213140243_pitch_personal_workspace.sql',import.meta.url),'utf8'));
      await sql('update private.pitch_control set enabled=true');
      assert.equal(await scope(OWNER),null);
      for (const actor of [OWNER,OTHER,VIEWER]) {
        await sql("insert into private.pitch_personal_grants(user_id,organization_id,granted_by,approval,valid_until) values($1,$2,$3,'local',now()+interval '7 days')",[actor,org,ADMIN]);
      }
      assert.equal(await scope(OWNER),org);
      assert.equal(await scope(VIEWER),null);
      assert.equal(await scope(OWNER,sessionFor(OTHER)),null);
      assert.equal((await sql('select public.pitch_v2_team_has_access($1,$2) ok',args.slice(0,2))).rows[0].ok,false);
      await assert.rejects(db.rpc(OWNER,{action:'catalog'}),denied);
      await assert.rejects(db.asUser(OWNER,'select * from private.pitch_personal_grants'),denied);
      await assert.rejects(db.asUser(OWNER,'select public.pitch_personal_scope($1,$2)',args.slice(0,2)),denied);
      await assert.rejects(db.asUser(OWNER,save,[...args,payload]),denied);
      await assert.rejects(sql(save,[...args,{...payload,personalWorkspace:undefined}]),denied);
      await assert.rejects(sql(save,[...args,{...payload,draftAccessRevision:'enterprise'}]),denied);
      await assert.rejects(sql(save,[...args.slice(0,2),'another',...args.slice(3),payload]),denied);
    });
    await check('personal saves are replay safe, private and cannot replace old team or source drafts', async () => {
      for (let i=0;i<2;i++) assert.deepEqual((await sql(save,[...args,payload])).rows[0].receipt,{id,revision:1});
      await assert.rejects(sql(save,[...args.slice(0,4),randomUUID(),0,payload]),{code:'23505'});
      await assert.rejects(sql('select public.pitch_v2_draft_remove($1,$2,$3,$4,$5,$6)',[...args.slice(0,4),randomUUID(),1]),denied);
      for (const flag of ['personal','enterprise']) {
        const foreign = randomUUID();
        await sql('insert into public.pitch_v2_drafts(owner_id,organization_id,draft_id,revision,title,payload) values($1,$2,$3,1,$4,$5)',[OWNER,org,foreign,payload.title,{id:foreign,title:payload.title,draftAccessRevision:flag}]);
        await assert.rejects(sql(save,[...args.slice(0,3),foreign,randomUUID(),1,{...payload,id:foreign}]),denied);
      }
      for (const query of [list,'select * from public.pitch_v2_drafts']) {
        assert.deepEqual((await db.asUser(OWNER,query)).rows.map(row=>row.draft_id),[id]);
        for (const actor of [OTHER,VIEWER,ADMIN]) assert.equal((await db.asUser(actor,query)).rowCount,0);
      }
      await sql("update private.pitch_personal_grants set valid_from=now()-interval '2 days',valid_until=now()-interval '1 day' where user_id=$1",[OWNER]);
      assert.equal(await scope(OWNER),null);
      assert.equal((await db.asUser(OWNER,list)).rowCount,0);
      await sql("update private.pitch_personal_grants set valid_until=now()+interval '1 day' where user_id=$1",[OWNER]);
    });
    await check('a new general grant cannot see, overwrite or delete the personal namespace',async()=>{
      await db.grant(OWNER);
      await sql('update private.pitch_grants set organization_id=$1 where user_id=$2',[org,OWNER]);
      assert.equal(await scope(OWNER),null);
      assert.ok(!(await db.asUser(OWNER,list)).rows.some(row=>row.draft_id===id));
      const mutation=[...args.slice(0,4),randomUUID(),1];
      await assert.rejects(sql(save,[...mutation,{id,title:'一般稿'}]),denied);
      await assert.rejects(sql('select public.pitch_v2_draft_remove($1,$2,$3,$4,$5,$6)',mutation),denied);
      await sql('delete from private.pitch_grants where user_id=$1',[OWNER]);
    });
    await check('revoking personal access while saving also denies replay and direct reads',async()=>{
      const writer=new pg.Client({...db.config,database:db.database});
      await writer.connect();
      try {
        await sql('begin');
        await sql("select pg_advisory_xact_lock(hashtextextended(jsonb_build_array('pitch-v2-draft',$1::text,$2::uuid)::text,0))",[org,OWNER]);
        const pending=assert.rejects(writer.query(save,[...args.slice(0,4),randomUUID(),1,payload]),denied);
        for(let n=0;;n++){
          if ((await sql("select from pg_locks where pid=$1 and not granted and locktype='advisory'",[writer.processID])).rowCount) break;
          assert.ok(n<200); await delay(10);
        }
        await sql('update private.pitch_personal_grants set revoked_at=now() where user_id=$1',[OWNER]);
        await sql('commit');
        await pending;
        await assert.rejects(sql(save,[...args,payload]),denied);
        assert.equal((await db.asUser(OWNER,list)).rowCount,0);
      } finally {await sql('rollback');await writer.end();}
    });
  } finally {await db.close();}
}
