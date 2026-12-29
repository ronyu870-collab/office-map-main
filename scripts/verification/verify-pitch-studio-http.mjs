// Actual GoTrue, PostgREST, Storage and production-built Next route. This accepts
// only the disposable localhost stack; keys never enter argv or printed output.
import assert from 'node:assert/strict';
import { installPitchArchive } from '../../supabase/tests/workspace-audit/auth-fixture.mjs';
import { loadPitchMigrations } from '../../supabase/tests/pitch-studio/migrations.mjs';
import { ensurePitchExecutionMigrations } from '../../supabase/tests/pitch-studio/business-data-fixture.mjs';
import { read, section } from '../../supabase/tests/phase0-foundations/fixture.mjs';
import { randomUUID, randomBytes } from 'node:crypto';
import { readFile, mkdir, open } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createClient } from '@supabase/supabase-js';
import pg from 'pg';
import { verifyPitchDraftDelivery } from './pitch-personal-http.mjs';
assert.equal(process.env.PITCH_TEST_ALLOW_LOCAL,'disposable');
const settings=JSON.parse(await readFile(process.env.PITCH_AUTH_STATUS,'utf8'));
for(const value of [settings.API_URL,settings.DB_URL])assert.equal(new URL(value).hostname,'127.0.0.1');
const service=createClient(settings.API_URL,settings.SERVICE_ROLE_KEY,{auth:{persistSession:false,autoRefreshToken:false}});
const db=new pg.Client({connectionString:settings.DB_URL});await db.connect();
assert.equal(Math.floor(Number((await db.query("select current_setting('server_version_num') n")).rows[0].n)/10000),17);
const app='http://127.0.0.1:3291';
await mkdir('tmp',{recursive:true});const log=await open('tmp/pitch-http.log','w',0o600);let server;let count=0;
const check=async(name,fn)=>{await fn();count++;console.log('PASS '+name);};
const pause=ms=>new Promise(r=>setTimeout(r,ms));
async function until(fn,label){const start=Date.now();while(!await fn()){assert.ok(Date.now()-start<60000,'Timeout: '+label);await pause(200);}}
async function person(role){
 const email=`pitch-${randomUUID()}@example.invalid`,password=randomBytes(24).toString('base64url')+'aA1!';
 const created=await service.auth.admin.createUser({email,password,email_confirm:true,user_metadata:{role:'admin'}});assert.equal(created.error,null);
 const id=created.data.user.id;
 const phone='19900000002';
 assert.equal((await db.query('update public.user_roles set role=$1,phone=$2 where user_id=$3',[role,phone,id])).rowCount,1);
 const client=createClient(settings.API_URL,settings.ANON_KEY,{auth:{persistSession:false,autoRefreshToken:false}});
 const signed=await client.auth.signInWithPassword({email,password});assert.equal(signed.error,null);
 const token=signed.data.session.access_token;
 const sessionId=JSON.parse(Buffer.from(token.split('.')[1],'base64url')).session_id;
 assert.equal((await db.query('select id from auth.sessions where id=$1 and user_id=$2',[sessionId,id])).rowCount,1);
 const binding=await client.rpc('bind_login_device_v1',{p_phone:phone});
 assert.equal(binding.error,null);
 assert.equal((await db.query('select private.login_bound_v1($1,$2) as bound',[id,sessionId])).rows[0].bound,true);
 return {id,email,token,client};
}
async function call(who,input,write=false,extra={}){
 const res=await fetch(app+'/api/intelligence/pitch/v2/projects'+(write?'':'?'+new URLSearchParams(input)),{method:write?'POST':'GET',headers:{...(who?{Authorization:'Bearer '+who.token}:{}),...(write?{'Content-Type':'application/json'}:{}),...extra},...(write?{body:JSON.stringify(input)}:{})});
 const body=res.headers.get('content-type')?.includes('application/json')?await res.json():new Uint8Array(await res.arrayBuffer());
 return {status:res.status,body,headers:res.headers};
}
try {
 assert.ok((await db.query("select to_regprocedure('private.unified_data_authority(uuid,uuid,uuid,boolean)') as authority")).rows[0].authority,
   'Run the trusted query Auth fixture first on this disposable database');
 await loadPitchMigrations(db);
 await ensurePitchExecutionMigrations(db);
 const unified=await read('20261215060000');
 await db.query(section(unified,'create or replace function private.pitch_query_authority','create or replace function private.ai_control_runtime'));
 await installPitchArchive(db);
 await db.query("notify pgrst,'reload schema'");
 const owner=await person('admin'),other=await person('admin'),viewer=await person('viewer'),editor=await person('editor');
 const env={...process.env,NEXT_PUBLIC_SUPABASE_URL:settings.API_URL,NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY:settings.ANON_KEY,SUPABASE_SECRET_KEY:settings.SERVICE_ROLE_KEY,WYSIWYG_PDF_ADAPTER:'local_chrome',DEEPSEEK_API_KEY:'',OPENAI_API_KEY:'',NEXT_PUBLIC_AMAP_KEY:'syntheticfixture'};
 if(process.env.PITCH_TEST_REUSE_BUILD!=='true'){
   const build=spawn('npm',['run','build'],{env,stdio:['ignore',log.fd,log.fd]});assert.equal((await once(build,'exit'))[0],0,'Production build');
 }
 server=spawn(process.execPath,['node_modules/next/dist/bin/next','start','--hostname','127.0.0.1','--port','3291'],{env,stdio:['ignore',log.fd,log.fd]});
 await until(async()=>{try{return (await call(null,{action:'list_projects'})).status===401;}catch{return false;}},'Next startup');
 await check('real Auth denies anonymous, malformed, forged and simulated identities',async()=>{
   assert.equal((await call(null,{action:'list_projects'})).status,401);
   assert.equal((await call({token:'invalid'},{action:'list_projects'})).status,401);
   for (const actor of [owner,editor]) {
     const simulated=await call(actor,{action:'list_projects'},false,{'x-colliers-impersonate-user':owner.id});
     assert.equal(simulated.status,403);
   }
 });
 await check('default admin-only policy rejects editor and viewer despite forged user metadata',async()=>{
   assert.equal((await call(editor,{action:'list_projects'})).status,403);
   assert.equal((await call(viewer,{action:'list_projects'})).status,403);
   const personal=app+'/api/intelligence/pitch/v2/personal';
   const headers={Authorization:'Bearer '+editor.token,'Content-Type':'application/json','x-pitch-personal':'1'};
   assert.equal((await fetch(personal,{headers})).status,403);
   assert.equal((await fetch(personal+'?operation=plan',{method:'POST',headers,body:'{}'})).status,403);
   const flag=(await db.query("select value->>'ppt_studio' as mode from public.site_system_config where key='module_flags'")).rows[0].mode;
   assert.equal(flag,'admin_only');
   assert.equal((await call(owner,{action:'list_projects'})).status,200);
 });
 await verifyPitchDraftDelivery({ owner,other,app,check });
 const sourceId=randomUUID();
 await check('private draft CRUD, RLS, source separation, replay, conflict and role revocation',async()=>{
   const id=randomUUID(),organizationId='colliers-china';
   const draft={id,title:'本人的演示',scenario:'site-selection',step:'brief',prompt:'预算 72 万元',updatedAt:Date.now(),slideCount:0};
   const body={id,organizationId,draft,operationId:randomUUID(),revision:0};
   const route=(user,method='GET',input,header=user.id,query='')=>fetch(app+'/api/intelligence/pitch/v2/drafts'+query,{
     method,headers:{Authorization:'Bearer '+user.token,'Content-Type':'application/json','x-pitch-draft-owner':header},body:JSON.stringify(input)});
   const detail='?id='+id+'&organizationId='+organizationId;
   assert.equal((await route(owner,'GET',undefined,other.id)).status,403);
   assert.equal((await route(viewer,'PUT',body)).status,403);
   const sourceDraft={...body,id:sourceId,operationId:randomUUID(),draft:{...draft,id:sourceId,projectId:randomUUID()}};
   assert.equal((await route(editor,'PUT',sourceDraft)).status,403);
   assert.equal((await route(owner,'PUT',sourceDraft)).status,200);
   const storedSource=(await db.query("select payload->>'draftAccessRevision' as revision from public.pitch_v2_drafts where owner_id=$1 and draft_id=$2",[owner.id,sourceId])).rows[0];
   assert.match(storedSource.revision,/^[a-f0-9]{64}$/);
   assert.equal((await (await route(other,'GET',undefined,other.id,'?id='+sourceId+'&organizationId='+organizationId)).json()).item,null);
   for(let i=0;i<2;i++)assert.deepEqual(await (await route(owner,'PUT',body)).json(),{id,revision:1});
   assert.ok((await (await route(owner)).json()).items.some(item=>item.draft_id===id));
   assert.equal((await (await route(owner,'GET',undefined,owner.id,detail)).json()).item.payload.prompt,draft.prompt);
   assert.equal((await (await route(other,'GET',undefined,other.id,detail)).json()).item,null);
   assert.equal((await route(owner,'PUT',{...body,operationId:randomUUID()})).status,409);
   await db.query("update public.user_roles set role='editor' where user_id=$1",[owner.id]);
   try {assert.equal((await route(owner)).status,403);}
   finally {await db.query("update public.user_roles set role='admin' where user_id=$1",[owner.id]);}
   assert.deepEqual(await (await route(owner,'PUT',{...body,operationId:randomUUID(),revision:1,draft:{...draft,title:'新版本'}})).json(),{id,revision:2});
   assert.equal((await route(owner,'DELETE',{id,organizationId,revision:2,operationId:randomUUID()})).status,200);
   assert.equal((await (await route(owner,'GET',undefined,owner.id,detail)).json()).item,null);
 });
 await check('real PostgREST permissions/RLS hide raw writes and private storage',async()=>{
   const catalog=await call(owner,{action:'list_projects'});assert.equal(catalog.status,200,JSON.stringify(catalog.body));
   const mutation=await owner.client.from('pitch_content_assets').insert({});assert.ok(mutation.error);
   const direct=await owner.client.rpc('pitch_studio_access',{p_actor:owner.id,p_session:randomUUID(),p_input:{action:'list_projects'}});assert.ok(direct.error);
   assert.match(catalog.headers.get('cache-control'),/no-store/);
   const bucket='pitch-studio-private';
   const path='synthetic/'+randomUUID()+'.pdf';
   const storage=service.storage.from(bucket);
   const bytes=Buffer.from('%PDF-1.4\n%%EOF\n');
   const uploaded=await storage.upload(path,bytes,{contentType:'application/pdf'});
   assert.equal(uploaded.error,null);
   try {
     const protectedFile=await owner.client.storage.from(bucket).download(path);
     assert.ok(protectedFile.error);
     const actual=await storage.download(path);
     assert.equal(actual.error,null);
     assert.deepEqual(Buffer.from(await actual.data.arrayBuffer()),bytes);
   } finally {await storage.remove([path]);}
 });
 await check('project access is rechecked on existing JWT after module shutdown and offboarding',async()=>{
   const setModule=(mode)=>db.query("update public.site_system_config set value=jsonb_set(value,'{ppt_studio}',to_jsonb($1::text)) where key='module_flags'",[mode]);
   const visible=()=>owner.client.rpc('pitch_v2_visible_drafts').select('draft_id').eq('draft_id',sourceId);
   const before=await visible();
   assert.equal(before.error,null);
   assert.deepEqual(before.data,[{draft_id:sourceId}]);
   await setModule('off');
   try {assert.equal((await call(owner,{action:'list_projects'})).status,403);}
   finally {await setModule('admin_only');}
   await db.query('update public.user_roles set is_offboarded=true where user_id=$1',[owner.id]);
   try {
     assert.equal((await call(owner,{action:'list_projects'})).status,401);
     const offboarded=await visible();
     assert.equal(offboarded.error,null);
     assert.deepEqual(offboarded.data,[]);
   } finally {await db.query('update public.user_roles set is_offboarded=false where user_id=$1',[owner.id]);}
 });
 console.log(`PASS ${count} real Auth/PostgREST/Storage/production Next HTTP scenarios; isolated synthetic data only`);
}finally{
 if(server&&server.exitCode===null){const stopped=once(server,'exit');server.kill('SIGTERM');await stopped;}
 await log.close();await db.end();
}
