import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFile,readdir} from 'node:fs/promises';
import {createPitchDatabase,sessionFor,OWNER,OTHER,ADMIN,VIEWER} from './database.mjs';
import {installKnowledgeFixture,seedDocument,grantKnowledge,DOCUMENTS} from '../ai-knowledge-retrieval/fixture.mjs';

const path = new URL('../../migrations/',import.meta.url);
const files=await readdir(path);
const source=prefix=>readFile(new URL(files.find(f=>f.startsWith(prefix)),path),'utf8');
const db=await createPitchDatabase();
const {setup}=db;
const q=async(sql,args)=>(await setup.query(sql,args)).rows;
const result=async(sql,args)=>(await q(sql,args))[0].v;
const perm=async(user,cap)=>(await db.asUser(user,'select private.has_unified_permission($1) v',[cap])).rows[0].v;
const authority=(id,pitch=true)=>result('select public.'+(pitch?'pitch':'ai')+'_query_authority($1,$1,$2) v',[id,sessionFor(id)]);
try {
 await q(`create table public.industry_classification(id uuid);
 create function private.is_admin() returns boolean language sql security definer as $$select exists(select from public.user_roles where user_id=auth.uid() and role='admin')$$;
 grant usage on schema private to authenticated;
 create table public.audit_logs(user_id text not null,action_type text not null,request_source text,module text,target_table text,target_id text,old_values jsonb,new_values jsonb,details jsonb);
 create table public.buildings(id uuid primary key,name text,submarket text,former_names text[],is_active boolean,tracking_scope text,merged_into_id uuid);
 create table private.ai_query_audit_streams(request_id uuid primary key,actor_id uuid,effective_user_id uuid,state text);`);
 await q(await source('20261113023341'));
 await q("update private.ai_query_control set enabled=true,change_reference='synthetic'");
 const control=await source('20261125152942');
 await q(control.slice(0,control.indexOf('create table private.ai_operation_requests'))+'commit;');
 await q(control.slice(control.indexOf('create table private.ai_model_budget_totals'),control.indexOf('create function private.ai_model_budget(')));
 await q(await source('20261209082014'));
 await q(await source('20261209082643'));
 for(const name of ['20261121142158','20261121131205']) {
  const src=await source(name);
  await q(src.slice(src.indexOf('create table'),src.indexOf(');')+2));
 }
 await q(`create table public.lease_transactions_read_v1(
   record_source text,source_record_id uuid,building_id uuid,sub_market text,building_match_scope text,
   new_building text,industry text,sub_industry text,transaction_period_start date,transaction_period_end date,
   transaction_time_precision text,area_sqm numeric,quality_status text,face_rent numeric,effective_rent numeric,
   management_fee numeric,lease_term_months numeric,fit_out_months numeric,rent_free_months numeric);
   create table private.ai_lease_verified_duplicates(
     live_id uuid,history_id uuid,live_fingerprint text,history_fingerprint text,revision uuid);
   insert into public.lease_transactions_read_v1(record_source,source_record_id) values('live',gen_random_uuid()),('history',gen_random_uuid());
   insert into private.ai_lease_verified_duplicates
     select l.source_record_id,h.source_record_id,'synthetic','synthetic',gen_random_uuid()
     from public.lease_transactions_read_v1 l,public.lease_transactions_read_v1 h
     where l.record_source='live' and h.record_source='history';`);
 await installKnowledgeFixture(setup);
 await q(await source('20261202190000'));
 const buildingId=randomUUID();
 await q("insert into public.buildings values($1,'楼宇','CBD','{}',true,'tracked',null)",[buildingId]);
 await seedDocument(setup,{buildingId});
 await seedDocument(setup,{buildingId,id:DOCUMENTS[1],bytes:Buffer.from('other')});
 await grantKnowledge(setup,ADMIN,[DOCUMENTS[0]]);
 const version=()=>result("select private.ai_document_version(m) v from building_sales_materials m where id=$1",[DOCUMENTS[0]]);
 const before=await version();
 await q(await source('20261214073000'));
 await q('update private.pitch_control set enabled=true');
 const old=(await authority(ADMIN)).permission_revision;
 assert.match(old,/^[a-f0-9]{64}$/);
 const visible=async()=> (await db.asUser(ADMIN,'select draft_id,revision,payload from public.pitch_v2_visible_drafts()')).rows;
 for(const [id,stamp] of [['legacy',old],['revoked','f'.repeat(64)]]){
   await q("insert into pitch_v2_drafts values($1,$2,'colliers-china','原草稿',3,$3,now())",
     [id,ADMIN,{id,title:'原草稿',format:'packed',draftAccessRevision:stamp}]);
 }
 assert.deepEqual((await visible()).map(row=>row.draft_id),['legacy']);
 await q('alter table public.user_roles add column session_id uuid; update public.user_roles set session_id=user_id');
 const migration=await source('20261215060000');
 await q(migration);
 const upgraded=await visible();
 assert.deepEqual(upgraded.map(row=>row.draft_id),['legacy']);
 assert.equal(upgraded[0].revision,3);
 assert.equal(upgraded[0].payload.draftAccessRevision,(await authority(ADMIN)).permission_revision);
 await db.asUser(ADMIN,`update site_system_config set value=jsonb_set(value,'{ppt_studio}','"off"') where key='module_flags'`);
 assert.equal((await visible()).length,0);
 await db.asUser(ADMIN,`update site_system_config set value=jsonb_set(value,'{ppt_studio}','"admin_only"') where key='module_flags'`);
 assert.equal((await visible()).length,1);
 assert.equal(await version(),before);
 assert.equal(await result('select count(*)::int v from site_system_config'),6);
 assert.equal(await perm(VIEWER,'business_read'),true);
 assert.equal(await perm(VIEWER,'business_write'),false);
 assert.equal(await perm(OWNER,'ai_chat'),false);
 await assert.rejects(q('select private.lease_expiry_assert_admin($1)',[OWNER]),{code:'42501'});
 await q('select private.lease_expiry_assert_admin($1)',[ADMIN]);
 assert.equal((await authority(OWNER)).allowed,false);
 assert.equal((await authority(ADMIN)).allowed,true);
 await q('update private.ai_query_control set enabled=false');
 assert.equal(await perm(ADMIN,'ai_model'),false);
 assert.equal(await perm(ADMIN,'manage'),true);
 await q('update private.ai_query_control set enabled=true');
 assert.equal((await db.asUser(VIEWER,'select * from site_system_config')).rowCount,6);
 assert.equal((await db.asUser(OWNER,"update site_system_config set value=value where key='module_flags'")).rowCount,0);
 await db.asUser(ADMIN,`update site_system_config set value=value||'{"ai_entry":"role_based","ppt_studio":"role_based","lease_expiry":"role_based"}' where key='module_flags';
 update site_system_config set value=jsonb_set(value,'{editor}',(value->'editor')||'{"ai_chat":true,"ppt_studio":true}') where key='role_ai_policy'`);
 assert.equal(await result("select count(*)::int v from audit_logs where action_type='SYSTEM_CONFIG_UPDATE' and user_id=$1",[ADMIN]),4);
 for(const id of [OWNER,OTHER,ADMIN]){
  await q('select private.lease_expiry_assert_admin($1)',[id]);
  assert.equal(await perm(id,'ppt_model'),true);
  assert.equal(await perm(id,'ai_model'),true);
  assert.equal((await authority(id)).allowed,true);
  const capabilities=await result('select private.ai_business_research_snapshot($1,$1,$2,$3) v',[id,sessionFor(id),{tool:'capabilities'}]);
  assert.equal(capabilities.profileFields.includes('availablePeriods'),true);
  const transactions=await result('select private.ai_lease_research_snapshot($1,$1,$2) v',[id,sessionFor(id)]);
  assert.deepEqual(transactions.sources,['live']);
  assert.equal(transactions.rows.length,1);
  assert.equal(transactions.links.length,0);
  const combined=await result("select private.ai_lease_research_snapshot($1,$1,$2,'combined') v",[id,sessionFor(id)]);
  assert.equal(combined.allowed,id===ADMIN);
  if(id===ADMIN){
   assert.deepEqual(combined.sources,['live','history']);
   assert.equal(combined.rows.length,2);
   assert.equal(combined.links.length,1);
  }
  assert.equal((await authority(id,false)).allowed,true);
  assert.equal(await result('select (private.ai_control_runtime($1,$2)->>\'allowed\')::boolean v',[id,sessionFor(id)]),true);
 }
 assert.equal(await result("select (public.pitch_query_authority($1,$2,$3)->>'allowed')::boolean v",[ADMIN,OWNER,sessionFor(ADMIN)]),false);
 const docs=id=>result("select count(*)::int v from private.ai_hybrid_live_documents(private.ai_hybrid_authority($1,$1,$2),'{}')",[id,sessionFor(id)]);
 assert.equal(await docs(OWNER),1);
 await q("update building_sales_materials set ai_visibility='admin_only' where id=$1",[DOCUMENTS[0]]);
 assert.equal(await docs(OWNER),0);assert.equal(await docs(ADMIN),1);
 await q("update building_sales_materials set ai_enabled=false where id=$1",[DOCUMENTS[0]]);
 await q(migration);
 assert.equal(await docs(ADMIN),0);
 await q("update building_sales_materials set ai_enabled=true where id=$1",[DOCUMENTS[1]]);
 assert.equal(await docs(OWNER),1);
 const legacy=await result("select public.ai_knowledge_access($1,$1,$2,$3) v",[OWNER,sessionFor(OWNER),{action:'metadata',documentIds:[DOCUMENTS[1]]}]);
 assert.equal(legacy.allowed,true);
 const org='colliers-china';
 for(const id of ['own','foreign']){
  const args=[OWNER,sessionFor(OWNER),org,id,randomUUID(),0,{id,title:'草稿',draftAccessRevision:'personal'}];
  assert.equal((await result('select public.pitch_v2_draft_save($1,$2,$3,$4,$5,$6,$7) v',args)).revision,1);
  assert.equal((await db.asUser(OWNER,'select * from public.pitch_v2_visible_drafts()')).rowCount,1);
  assert.equal((await db.asUser(OTHER,'select * from public.pitch_v2_visible_drafts()')).rowCount,0);
  const del=(actor,operation=randomUUID())=>result('select public.pitch_v2_admin_draft_remove($1,$2,$3,$4,$5,1,$6) v',[actor,sessionFor(actor),org,id,operation,OWNER]);
  await assert.rejects(del(OTHER),e=>e.code==='42501');
  if(id==='own') assert.equal((await result('select public.pitch_v2_draft_remove($1,$2,$3,$4,$5,1) v',[OWNER,sessionFor(OWNER),org,id,randomUUID()])).revision,2);
  else {const op=randomUUID();assert.equal((await del(ADMIN,op)).revision,2);assert.equal((await del(ADMIN,op)).revision,2);}
 }
 assert.deepEqual(await visible(),upgraded);
 const modelRequest=randomUUID();
 await q("insert into private.ai_query_audit_streams values($1,$2,$2,'running')",[modelRequest,ADMIN]);
 const budget=(action,payload)=>result('select private.ai_model_budget($1,$2,$3,$4,$5) v',[ADMIN,sessionFor(ADMIN),modelRequest,action,payload]);
 const admission={attempt:1,provider:'deepseek',modelId:'test',reserveUsd:0.01};
 for(const setting of ["disabled_providers=array['deepseek']","disabled_models=array['test']","paused=true"]){
   await q('update private.ai_control_state set '+setting);
   assert.equal((await budget('reserve',admission)).allowed,false);
   await q("update private.ai_control_state set disabled_providers='{}',disabled_models='{}',paused=false");
 }
 assert.equal((await budget('reserve',admission)).allowed,true);
 assert.equal((await budget('settle',{attempt:1,usageStatus:'provider_reported',estimateUsd:0.001})).occupiedUsd,0.001);
 const rid=randomUUID();
 await q("insert into private.ai_query_audit_streams values($1,$2,$2,'running')",[rid,OWNER]);
 const args=[OWNER,sessionFor(OWNER),rid,{attempt:1,provider:'deepseek',modelId:'test',reserveUsd:0.01,permissionRevision:(await authority(OWNER)).permission_revision}];
 assert.equal((await result("select public.pitch_model_budget($1,$2,$3,'reserve',$4) v",args)).allowed,true);
 await q("update private.ai_control_state set paused=true");
 assert.equal(await perm(ADMIN,'ai_model'),false);assert.equal((await authority(OWNER)).allowed,false);
 await q(`with cfg as (insert into private.ai_control_versions(config,models,actor_id,session_id,reason)
 values('{"budget":{"kind":"hard","dailyUsd":0.01,"monthlyUsd":10}}','[]',$1,$2,'test') returning version)
 update private.ai_control_state set paused=false,version=cfg.version from cfg`,[ADMIN,sessionFor(ADMIN)]);
 assert.equal(await perm(ADMIN,'ppt_model'),false);assert.equal(await perm(OWNER,'ai_chat'),false);
 assert.equal(await perm(ADMIN,'manage'),true);
 console.log('PASS PostgreSQL 17 / admin RLS + audit / role gates / live document scope + replay / draft ownership + receipt / model reservation + pause + budget');
} finally {await db.close();}
