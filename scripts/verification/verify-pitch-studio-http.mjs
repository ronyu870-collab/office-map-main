// Actual GoTrue, PostgREST, Storage and production-built Next route. This accepts
// only the disposable localhost stack; keys never enter argv or printed output.
import assert from 'node:assert/strict';
import { loadPitchMigrations } from '../../supabase/tests/pitch-studio/migrations.mjs';
import { ensurePitchExecutionMigrations } from '../../supabase/tests/pitch-studio/business-data-fixture.mjs';
import { randomUUID, randomBytes } from 'node:crypto';
import { readFile, mkdir, open } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createClient } from '@supabase/supabase-js';
import pg from 'pg';
import { verifyPersonalPitch } from './pitch-personal-http.mjs';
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
 await db.query('insert into public.user_roles(user_id,role) values($1,$2) on conflict(user_id) do update set role=excluded.role',[id,role]);
 const client=createClient(settings.API_URL,settings.ANON_KEY,{auth:{persistSession:false,autoRefreshToken:false}});
 const signed=await client.auth.signInWithPassword({email,password});assert.equal(signed.error,null);
 return {id,email,token:signed.data.session.access_token,client};
}
async function call(who,input,write=false,extra={}){
 const res=await fetch(app+'/api/intelligence/pitch/v2/projects'+(write?'':'?'+new URLSearchParams(input)),{method:write?'POST':'GET',headers:{...(who?{Authorization:'Bearer '+who.token}:{}),...(write?{'Content-Type':'application/json'}:{}),...extra},...(write?{body:JSON.stringify(input)}:{})});
 const body=res.headers.get('content-type')?.includes('application/json')?await res.json():new Uint8Array(await res.arrayBuffer());
 return {status:res.status,body,headers:res.headers};
}
try {
 await db.query(`create schema if not exists private;
   create table if not exists public.user_roles(user_id uuid primary key references auth.users(id),role text not null,email text,chinese_name text,full_name text);
   grant select on public.user_roles to service_role;
 `);
 await loadPitchMigrations(db);
 await ensurePitchExecutionMigrations(db);
 await db.query("notify pgrst,'reload schema'");
 const owner=await person('editor'),other=await person('editor'),viewer=await person('viewer'),admin=await person('admin');
 const env={...process.env,NEXT_PUBLIC_SUPABASE_URL:settings.API_URL,NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY:settings.ANON_KEY,SUPABASE_SECRET_KEY:settings.SERVICE_ROLE_KEY,PITCH_STUDIO_ENABLED:'true',PITCH_STUDIO_V2_ENABLED:'true',DEEPSEEK_API_KEY:'',OPENAI_API_KEY:'',NEXT_PUBLIC_AMAP_KEY:'syntheticfixture'};
 if(process.env.PITCH_TEST_REUSE_BUILD!=='true'){
   const build=spawn('npm',['run','build'],{env,stdio:['ignore',log.fd,log.fd]});assert.equal((await once(build,'exit'))[0],0,'Production build');
 }
 server=spawn(process.execPath,['node_modules/next/dist/bin/next','start','--hostname','127.0.0.1','--port','3291'],{env,stdio:['ignore',log.fd,log.fd]});
 await until(async()=>{try{return (await call(null,{action:'list_projects'})).status===401;}catch{return false;}},'Next startup');
 await check('real Auth denies anonymous, malformed, forged and simulated identities',async()=>{
   assert.equal((await call(null,{action:'list_projects'})).status,401);
   assert.equal((await call({token:'invalid'},{action:'list_projects'})).status,401);
   for (const actor of [owner,admin]) {
     const simulated=await call(actor,{action:'list_projects'},false,{'x-colliers-impersonate-user':owner.id});
     assert.equal(simulated.status,403);
   }
 });
 await check('default closed pilot and ungranted role ignore forged user_metadata admin',async()=>{
   assert.equal((await call(owner,{action:'list_projects'})).status,403);await db.query('update private.pitch_control set enabled=true');
   assert.equal((await call(owner,{action:'list_projects'})).status,403);
 });
 await verifyPersonalPitch({ person,db,admin,app,check });
 for(const who of [owner,other,viewer,admin])await db.query(`insert into private.pitch_grants(user_id,organization_id,region,city,business_line,can_generate,maintainer,valid_until,granted_by)
   values($1,'synthetic-org',$2,'test-city','test-line',true,false,now()+interval '1 day',$3)`,[who.id,who===other?'other-region':'test-region',admin.id]);
 await check('editor private draft CRUD, RLS, source separation, replay, conflict, revocation',async()=>{
   const id=randomUUID(),organizationId='synthetic-org';
   const draft={id,title:'本人的演示',scenario:'site-selection',step:'brief',prompt:'预算 72 万元',updatedAt:Date.now(),slideCount:0};
   const body={id,organizationId,draft,operationId:randomUUID(),revision:0};
   const route=(user,method='GET',input,header=user.id,query='')=>fetch(app+'/api/intelligence/pitch/v2/drafts'+query,{
     method,headers:{Authorization:'Bearer '+user.token,'Content-Type':'application/json','x-pitch-draft-owner':header},body:JSON.stringify(input)});
   const detail='?id='+id+'&organizationId='+organizationId;
   assert.equal((await route(owner,'GET',undefined,other.id)).status,403);
   assert.equal((await route(viewer,'PUT',body)).status,403);
   assert.equal((await route(owner,'PUT',{...body,draft:{...draft,projectId:randomUUID()}})).status,403);
   for(let i=0;i<2;i++)assert.deepEqual(await (await route(owner,'PUT',body)).json(),{id,revision:1});
   assert.equal((await (await route(owner)).json()).items[0].draft_id,id);
   assert.equal((await (await route(owner,'GET',undefined,owner.id,detail)).json()).item.payload.prompt,draft.prompt);
   assert.equal((await (await route(other,'GET',undefined,other.id,detail)).json()).item,null);
   assert.equal((await route(owner,'PUT',{...body,operationId:randomUUID()})).status,409);
   await db.query('update private.pitch_grants set enabled=false where user_id=$1',[owner.id]);
   try {assert.equal((await route(owner)).status,403);}
   finally {await db.query('update private.pitch_grants set enabled=true where user_id=$1',[owner.id]);}
   assert.deepEqual(await (await route(owner,'PUT',{...body,operationId:randomUUID(),revision:1,draft:{...draft,title:'新版本'}})).json(),{id,revision:2});
   assert.equal((await route(owner,'DELETE',{id,organizationId,revision:2,operationId:randomUUID()})).status,200);
   assert.equal((await (await route(owner)).json()).items.length,0);
 });
 await check('real PostgREST permissions/RLS hide raw writes and private storage',async()=>{
   const catalog=await call(owner,{action:'list_projects'});assert.equal(catalog.status,200,JSON.stringify(catalog.body));
   const mutation=await owner.client.from('pitch_content_assets').insert({});assert.ok(mutation.error);
   const direct=await owner.client.rpc('pitch_studio_access',{p_actor:owner.id,p_session:randomUUID(),p_input:{action:'list_projects'}});assert.ok(direct.error);
   assert.match(catalog.headers.get('cache-control'),/no-store/);
 });
 await check('project access is rechecked after grant revocation',async()=>{
   await db.query('update private.pitch_grants set enabled=false where user_id=$1',[owner.id]);
   assert.equal((await call(owner,{action:'list_projects'})).status,403);
 });
 console.log(`PASS ${count} real Auth/PostgREST/Storage/production Next HTTP scenarios; isolated synthetic data only`);
}finally{
 if(server&&server.exitCode===null){const stopped=once(server,'exit');server.kill('SIGTERM');await stopped;}
 await log.close();await db.end();
}
