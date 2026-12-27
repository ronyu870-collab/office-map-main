import { installImpersonationChecks, read, section } from '../../supabase/tests/phase0-foundations/fixture.mjs';
import { verifyQueryHomeDependencies } from './ai-query-home-dependencies.mjs';
import { verifyAiControlCenter } from './ai-control-center-scenarios.mjs';
import { installKnowledgeFixture } from '../../supabase/tests/ai-knowledge-retrieval/fixture.mjs';
import { installBusinessFixture } from '../../supabase/tests/ai-business-research/fixture.mjs';
import { installLeaseResearchFixture } from '../../supabase/tests/ai-lease-research/fixture.mjs';
import { setupCompanyAdmin, verifyCompanyAdmin } from './ai-company-admin-scenarios.mjs';
// Actual local GoTrue + Data API + PostgreSQL 17 + production-built Next HTTP route.
// No mocked authentication, production URL or external-model calls.
import assert from 'node:assert/strict';
import { randomUUID, randomBytes } from 'node:crypto';
import { readFile, mkdir, writeFile, open } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import path from 'node:path';
import { createRequire, registerHooks } from 'node:module';
import pg from 'pg';
import { createClient } from '@supabase/supabase-js';
import { grantQuery } from '../../supabase/tests/ai-query-authority/database.mjs';
import { verifyAuditExport } from './ai-audit-export-scenarios.mjs';
import { verifyAuditPeople } from './ai-audit-people-scenarios.mjs';
import { verifyAdminOnly } from './ai-admin-only-scenarios.mjs';
import { waitForPostgrestAuth } from './postgrest-auth-readiness.mjs';
import { setupP2Buildings } from './ai-query-p2-building-scenarios.mjs';
import { verifyAuditConsole } from './ai-audit-console-scenarios.mjs';
import { addSnapshotFixture } from '../../supabase/tests/ai-query-authority/snapshot-fixture.mjs';
import { installAi5QuarterlyFixture } from '../../supabase/tests/ai-query-authority/ai5-fixture.mjs';

assert.equal(process.env.AI_QUERY_AUTH_ALLOW_LOCAL,'disposable');
const settings=JSON.parse(await readFile(process.env.AI_QUERY_AUTH_STATUS,'utf8'));
const apiUrl=new URL(settings.API_URL),dbUrl=new URL(settings.DB_URL);
assert.equal(apiUrl.hostname,'127.0.0.1');assert.equal(apiUrl.port,process.env.AI_QUERY_AUTH_API_PORT??'55991');
assert.equal(dbUrl.hostname,'127.0.0.1');assert.equal(dbUrl.port,process.env.AI_QUERY_AUTH_DB_PORT??'55992');
const root=process.cwd(),output=path.join(root,'verification/ai-query-auth'),app='http://127.0.0.1:3289';
await mkdir(output,{recursive:true});
const db=new pg.Client({connectionString:settings.DB_URL});await db.connect();
const blocker=new pg.Client({connectionString:settings.DB_URL});await blocker.connect();
const withdrawal=new pg.Client({connectionString:settings.DB_URL});await withdrawal.connect();
const load=file=>readFile(path.join(root,'supabase/migrations',file),'utf8');
const service=createClient(settings.API_URL,settings.SERVICE_ROLE_KEY,{auth:{persistSession:false,autoRefreshToken:false}});
const people=[],results=[];let server,log,companyFixture;
const encryptionKey=randomBytes(32),digestKey=randomBytes(32),keyId='isolated-http-v1';
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function until(fn,label,timeout=30000){const start=Date.now();while(!await fn()){if(Date.now()-start>timeout)throw new Error('Timed out: '+label);await pause(100);}}
async function check(name,fn){await fn();results.push({scenario:name,status:'passed'});console.log('PASS '+name);}
async function person(role,label){
  const email=`ai-query-${label}-${randomUUID().slice(0,8)}@example.invalid`,password=randomBytes(24).toString('base64url')+'aA1!';
  const created=await service.auth.admin.createUser({email,password,email_confirm:true,user_metadata:{role:'admin',full_name:'合成查询 '+label}});assert.equal(created.error,null);
  const entry={id:created.data.user.id,email,password};people.push(entry);
  await db.query('update public.user_roles set role=$1 where user_id=$2',[role,entry.id]);
  entry.client=createClient(settings.API_URL,settings.ANON_KEY,{auth:{persistSession:false,autoRefreshToken:false}});
  const signed=await entry.client.auth.signInWithPassword({email,password});assert.equal(signed.error,null);entry.token=signed.data.session.access_token;
  entry.sessionId=JSON.parse(Buffer.from(entry.token.split('.')[1],'base64url')).session_id;
  assert.ok((await db.query('select id from auth.sessions where id=$1 and user_id=$2',[entry.sessionId,entry.id])).rowCount);
  assert.equal((await db.query('update public.user_roles set session_id=$1 where user_id=$2',[entry.sessionId,entry.id])).rowCount,1);
  await waitForPostgrestAuth(() => entry.client.from('user_roles').select('role').eq('user_id',entry.id).limit(1));
  return entry;
}
const rank={operation:'rank',scope:{inventory:'tracked',submarkets:['CBD']},field:'height',period:null,direction:'desc',limit:1};
const input=(plan=rank)=>({idempotencyKey:randomUUID(),question:'CBD最高的楼是什么？',plan});
// Seed encrypted historical records through the production audit writer.
// HTTP assertions below target only the live audit and management endpoints.
const require = createRequire(import.meta.url);
// Use Next's server condition for the real permission evaluator in the Node
// fixture. The production Next child uses its own resolver.
const serverImports = registerHooks({
  resolve(specifier, context, nextResolve) {
    return nextResolve(specifier === 'server-only' ? 'next/dist/compiled/server-only/empty.js' : specifier, context);
  },
});
require('../../supabase/tests/pitch-studio/load-app.cjs');
const {createRpcAuditPort} = require('../../src/lib/intelligence/query/auditStore.ts');
const {recordQueryIntake} = require('../../src/lib/intelligence/query/intake.ts');
const {readQueryBody} = require('../../src/lib/intelligence/query/httpBody.ts');
const {loadDataAuthority} = require('../../src/lib/intelligence/query/serverAuthority.ts');
const {runAuditedSubmission} = require('../../src/lib/intelligence/query/admission.ts');
const {readQuerySnapshots} = require('../../src/lib/intelligence/query/snapshotReader.ts');
const {executeQueryPlan} = require('../../src/lib/intelligence/query/executePlan.ts');
const {decryptAuditContent,encryptAuditContent,auditPayloadDigest} = require('../../src/lib/intelligence/query/auditCrypto.ts');
serverImports.deregister();
async function seedArchive(who, submitted=input(), {legacyStream=false}={}) {
  const requestId=submitted.idempotencyKey;
  const identity={actorId:who.id,effectiveUserId:who.id,sessionId:who.sessionId,expiresAt:Date.now()+60000};
  const keys={keyId,encryptionKey,digestKey};
  const body=await readQueryBody(new Request(app,{method:'POST',body:JSON.stringify(submitted)}),digestKey);
  // Historical execution streams predate the intake ledger. Only that fixture omits intake.
  if (!legacyStream) await recordQueryIntake(service,keys,{requestId,body,identity,entry:'query_submission',impersonationDenied:false});
  const audit=createRpcAuditPort(service,identity,keys);
  const signal=AbortSignal.timeout(30000);
  const freshAuthority=()=>loadDataAuthority(service,identity,signal);
  try {
    const response=await runAuditedSubmission({
      requestId,submittedText:submitted.question,plan:submitted.plan,signal,
      authority:{actorId:who.id,effectiveUserId:who.id,sessionActive:false,policyVersion:'fixture',permissionRevision:'pending',grants:[],fields:[]},
      metadata:{rawRequest:body.text,conversationId:requestId,turnId:requestId,relation:'initial_structured_submission'},
    },audit,{freshAuthority,execute:async plan=>executeQueryPlan(plan,await readQuerySnapshots(service,identity,await freshAuthority(),plan,signal))});
    return {status:response.status==='ready'?200:403,body:{requestId,...response}};
  } catch (error) {
    if (error.message==='AUDIT_IDEMPOTENCY_CONFLICT') return {status:409,body:{requestId}};
    if (error.message==='AUDIT_PERSISTENCE_UNAVAILABLE') return {status:503,body:{requestId}};
    throw error;
  }
}
try{
  const version=(await db.query('select version() v')).rows[0].v;assert.match(version,/PostgreSQL 17\./);
  if(!(await db.query("select to_regclass('private.ai_query_ingress_events') r")).rows[0].r){
    assert.equal((await db.query("select to_regclass('public.user_roles') r")).rows[0].r,null,'Only a dedicated EMPTY local project may be initialized');
    await db.query(await load('20260730043721_create_colliers_lite_schema.sql'));
    await db.query(await load('20261113003933_ai_query_audit_foundation.sql'));
    await db.query(await load('20261113023341_ai_query_authority.sql'));
    await addSnapshotFixture({setup:db},{existingTables:true});
    await db.query(await load('20261113032515_ai_query_http_security.sql'));
  }
  if(!(await db.query("select to_regclass('private.ai_query_result_access') r")).rows[0].r)await db.query(await load('20261113042352_ai_query_result_recovery.sql'));
  await db.query(await load('20261113063257_ai_query_internal_export_grant.sql'));
  if(!(await db.query("select 1 from information_schema.columns where table_schema='private' and table_name='ai_query_ingress_events' and column_name='cipher'")).rowCount)await db.query(await load('20261113084732_ai_query_atomic_intake.sql'));
  if(!(await db.query("select to_regclass('private.ai_audit_console_access') r")).rows[0].r)await db.query(await load('20261113090954_ai_audit_console_read.sql'));
  await db.query(await load('20261113123123_ai_admin_only_access.sql'));
  await db.query(await load('20261113130012_ai_audit_actor_directory.sql'));
  await db.query(await load('20261113132136_ai_audit_controlled_export.sql'));
  await db.query(await load('20261113145743_ai_query_group_dimensions.sql'));
  if (!(await db.query("select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname='ai_query_available_periods'")).rowCount) {
    await db.query(await load('20261115103701_ai_query_available_periods.sql'));
  }
  await setupP2Buildings(db, load);
  await installAi5QuarterlyFixture(db, load);
  if (!(await db.query("select to_regclass('private.ai_query_history_threads') r")).rows[0].r) {
    await db.query(await load('20261115173338_ai_query_own_history.sql'));
  }
  await installLeaseResearchFixture(db);
  await installBusinessFixture(db);
  await installKnowledgeFixture(db);
  if(!(await db.query("select to_regclass('private.ai_control_state') r")).rows[0].r)await db.query(await load('20261125152942_ai_control_center.sql'));
  // The next CI step installs Pitch on this same database. Load only the
  // production SQL used by Query/Company, leaving Pitch and audit-grant
  // migrations to their dedicated suites.
  const unified = await load('20261215060000_unified_system_config_and_role_permissions.sql');
  await db.query([
    section(await read('20261125165826'), 'create function private.pitch_session', 'create function private.pitch_access'),
    section(unified, '-- The submission-period', 'alter table public.industry_classification'),
    section(unified, 'insert into public.site_system_config', 'create or replace function private.site_config_change'),
    section(unified, '-- Login session markers', '-- Session-bearing browser writes'),
    section(unified, 'create or replace function private.unified_source_revision', '-- Recompute both old signatures'),
    section(unified, 'create or replace function private.unified_data_authority', 'create or replace function private.pitch_query_authority'),
    section(unified, 'create or replace function private.ai_control_runtime', '-- Lease review RPCs'),
  ].join('\n'));
  await installImpersonationChecks(db);
  companyFixture = await setupCompanyAdmin(db, load);
  await db.query('update private.ai_query_control set enabled=false');
  await db.query("notify pgrst,'reload schema'");
  await until(async()=>{const p=await service.rpc('ai_query_authority',{p_actor:randomUUID(),p_effective:randomUUID(),p_session:randomUUID()});if(p.error&&p.error.code!=='PGRST202')throw new Error(p.error.message);return !p.error;},'RPC schema cache');
  const queryAdmin=await person('admin','query-admin'),admin=await person('admin','admin'),other=await person('admin','audit-admin');
  results.push({scenario:'真实Auth创建、密码登录和会话落库',status:'passed'});
  log=await open(path.join(output,'next-local.log'),'w',0o600);
  const env={...process.env,NEXT_PUBLIC_SUPABASE_URL:settings.API_URL,NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY:settings.ANON_KEY,SUPABASE_SECRET_KEY:settings.SERVICE_ROLE_KEY,
    NEXT_PUBLIC_INTELLIGENCE_PREVIEW:'true',AI_QUERY_HTTP_ENABLED:'true',AI_AUDIT_HTTP_ENABLED:'true',AI_QUERY_AUDIT_KEY_ID:keyId,AI_QUERY_AUDIT_ENCRYPTION_KEY:encryptionKey.toString('hex'),AI_QUERY_AUDIT_DIGEST_KEY:digestKey.toString('hex'),
    AI_PUBLIC_SEARCH_PROVIDER:'',BRAVE_SEARCH_API_KEY:'',DEEPSEEK_API_KEY:'',OPENAI_API_KEY:'',NEXT_PUBLIC_AMAP_KEY:'',NEXT_PUBLIC_AMAP_SECURITY_CODE:'',...companyFixture.env};
  const types=spawn('npm',['run','typecheck'],{cwd:root,env,stdio:['ignore',log.fd,log.fd]});
  assert.equal((await once(types,'exit'))[0],0,'Typecheck must pass before the production build');
  const build=spawn('npm',['run','build'],{cwd:root,env,stdio:['ignore',log.fd,log.fd]});
  assert.equal((await once(build,'exit'))[0],0,'Actual Next production build must pass');
  const startApp=async()=>{
    server=spawn(process.execPath,['--require',path.join(root,'scripts/verification/synthetic-provider-preload.cjs'),'node_modules/next/dist/bin/next','start','--hostname','127.0.0.1','--port','3289'],{cwd:root,env:{...env,AI_QUERY_TEST_PROVIDER_TARGET:companyFixture.providerTarget},stdio:['ignore',log.fd,log.fd]});
    await until(async()=>{try{return (await fetch(app+'/api/intelligence/audit')).status===405;}catch{return false;}},'Next route startup');
  };
  await startApp();
  await verifyQueryHomeDependencies({db,load,check,person,app,until});
  await check('企业AI：全局关闭时禁止管理员评估，开启后重新读取统一权限', async () => {
    const context = async () => {
      const response = await admin.client.rpc('unified_permission_context');
      assert.equal(response.error, null);
      assert.equal(response.data.role, 'admin');
      return response.data;
    };
    assert.equal((await context()).aiPaused, true);
    const blocked = await fetch(app + '/api/lease-transactions/read?company_lookup=assess', {
      method: 'POST', headers: { Authorization: 'Bearer ' + admin.token, 'Content-Type': 'application/json' },
      body: JSON.stringify({ company: '准入证券' }),
    });
    assert.equal(blocked.status, 403);
    assert.equal(companyFixture.calls(), 0);
    await db.query('update private.ai_query_control set enabled=true');
    assert.equal((await context()).aiPaused, false);
  });
  await check('管理权限和可信查询拒绝持有有效会话的离职用户', async () => {
    const who=await person('admin','offboarding');
    const authority=()=>service.rpc('ai_query_authority',{p_actor:who.id,p_effective:who.id,p_session:who.sessionId});
    const before=await authority();
    assert.equal(before.error,null);
    assert.equal(before.data.allowed,true);
    await db.query('update public.user_roles set is_offboarded=true where user_id=$1',[who.id]);
    const context=await who.client.rpc('unified_permission_context');
    assert.equal(context.error,null);
    assert.equal(context.data,null);
    const after=await authority();
    assert.equal(after.error,null);
    assert.equal(after.data.allowed,false);
  });
  await verifyCompanyAdmin({db,blocker,withdrawal,service,app,check,person,until,fixture:companyFixture,logPath:path.join(output,'next-local.log')});
  await grantQuery({setup:db},queryAdmin.id);
  const successful=await seedArchive(queryAdmin);
  assert.equal(successful.status,200);
  await verifyAuditConsole({db,service,app,check,person,queryAdmin,other,admin,call:seedArchive,input,successful,encryptAuditContent,decryptAuditContent,auditPayloadDigest,keyId,encryptionKey,digestKey});
  await verifyAuditPeople({db,service,app,check,person,other,call:seedArchive,input,encryptAuditContent,decryptAuditContent,auditPayloadDigest,keyId,encryptionKey,digestKey});
  await verifyAuditExport({db,app,check,person,successful});
  const exportCaps=['query:catalog','query:brochure','query:quarter','export:internal'];
  await verifyAdminOnly({db,app,check,person,exportCaps});
  await verifyAiControlCenter({db,app,check,person});
  await check('已认证客户端无法直读审计/入口表或直接调用服务端RPC',async()=>{
    const direct=await other.client.rpc('ai_query_authority',{p_actor:other.id,p_effective:other.id,p_session:other.sessionId});assert.ok(direct.error);
    for(const table of ['ai_query_audit_streams','ai_query_ingress_events','ai_query_result_access'])assert.ok((await other.client.schema('private').from(table).select('*')).error);
    assert.ok((await other.client.rpc('ai_query_result_read',{p_actor:queryAdmin.id,p_effective:queryAdmin.id,p_session:queryAdmin.sessionId,p_request_id:successful.body.requestId,p_action:'archive'})).error);
    assert.ok((await other.client.rpc('ai_query_result_sources_allowed',{p_actor:other.id,p_effective:other.id,p_session:other.sessionId,p_request_id:successful.body.requestId,p_permission_revision:'0'.repeat(64),p_sources:[]})).error);
    const functions=(await db.query("select n.nspname,p.prosecdef,p.proconfig,has_function_privilege('anon',p.oid,'execute') anon,has_function_privilege('authenticated',p.oid,'execute') authenticated,has_function_privilege('service_role',p.oid,'execute') service from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in ('public','private') and p.proname in ('ai_query_result_read','ai_query_result_sources_allowed')")).rows;
    assert.equal(functions.length,4);
    for(const fn of functions){assert.equal(fn.anon,false);assert.equal(fn.authenticated,false);assert.equal(fn.service,true);assert.equal(fn.prosecdef,fn.nspname==='private');assert.ok(fn.proconfig.includes('search_path=""'));}
    assert.equal((await db.query("select relrowsecurity from pg_class where oid='private.ai_query_result_access'::regclass")).rows[0].relrowsecurity,true);
  });
  // Pitch installs its own identical private helper in the next CI step.
  await db.query('drop function private.pitch_session()');
  await writeFile(path.join(output,'results.json'),JSON.stringify({suite:'audit-and-management',database:version,scenarios:results,production:false,modelCalls:false,
    modelProvider:'isolated_synthetic_fixture',browserValidation:false,browserVisualReview:false,realDeviceReview:false},null,2)+'\n');
  console.log(`PASS ${results.length} real Auth/HTTP scenarios; no external model or production calls`);
}finally{
  companyFixture?.release();
  if(server&&server.exitCode===null){const stopped=once(server,'exit');server.kill('SIGTERM');await stopped;}
  await companyFixture?.close();
  await log?.close();
  for(const entry of people)await service.auth.admin.deleteUser(entry.id).catch(()=>{});
  await blocker.end();await withdrawal.end();await db.end();
}
