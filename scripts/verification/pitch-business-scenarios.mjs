// Actual HTTP + GoTrue + PostgREST + private Storage, synthetic sources only.
import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import JSZip from 'jszip';
import {PDFDocument} from 'pdf-lib';
import {businessFixture,dynamicFixture,PRIVATE_CLIENT} from '../../supabase/tests/pitch-studio/business-fixtures.mjs';
import {installPitchDataFixture} from '../../supabase/tests/pitch-studio/business-data-fixture.mjs';
import {grantQuery} from '../../supabase/tests/ai-query-authority/database.mjs';
export async function verifyPitchBusiness({app,db,owner,other,admin,scope,call,library,check,until}) {
 const business=async(who,input,write=false)=>{const res=await fetch(app+'/api/intelligence/pitch/business'+(write?'':'?'+new URLSearchParams(input)),{method:write?'POST':'GET',headers:{Authorization:'Bearer '+who.token,...(write?{'Content-Type':'application/json'}:{})},...(write?{body:JSON.stringify(input)}:{})});return {status:res.status,body:await res.json()};};
 const ids={},category=(await call(owner,{action:'catalog'})).body.categories.find(c=>c.system_code==='general').id;
 await check('business HTTP imports actual sources, maintains profiles and requires explicit publication',async()=>{
  for(const [key,kind,index] of [['corporate','corporate',0],['team','team',0],['team2','team',2],['case','case',0],['case2','case',2],['research','research',0]]) {
   const f=businessFixture(kind,index),bytes=Buffer.from(f.content.title+'\n隔离业务模板 HTTP 测试，不是实际企业资料。');
   const prepared=await library(owner,{action:'prepare',requestId:randomUUID(),filename:f.content.title+'.txt',mime:'text/plain',size:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex'),metadata:{scope,categoryId:category,tags:['隔离'],language:'zh',dataAsOf:f.content.dataAsOf,source:'隔离 HTTP 工程测试',visibility:'organization',isTestData:true,allowClientExport:false,validFrom:null,validUntil:null}},true);assert.equal(prepared.status,200,JSON.stringify(prepared.body));
   const {job,documentId}=prepared.body;
   const uploaded=await fetch(app+`/api/intelligence/pitch/library?jobId=${job.id}&position=0`,{method:'PUT',headers:{Authorization:'Bearer '+owner.token,'Content-Type':'application/octet-stream'},body:bytes});assert.equal(uploaded.status,200);
   assert.equal((await library(owner,{action:'finish',jobId:job.id},true)).status,202);
   await until(async()=>{const s=await library(owner,{action:'status',jobId:job.id});assert.notEqual(s.body.job.state,'failed',JSON.stringify(s.body));if(s.body.job.state==='queued')await library(owner,{action:'step',jobId:job.id},true);return s.body.job.state==='completed';},'business parse');
   const pages=await library(owner,{action:'search',kind:'pages',documentId}),assetId=pages.body.items[0].asset_id,original=(await library(owner,{action:'asset',assetId})).body;
   for(const c of [f.profile.display,f.profile.briefDisplay,f.profile.content].filter(Boolean)){c.sources=original.version.content.sources;for(const b of c.blocks)b.sourceIds=c.sources.map(s=>s.id);}
   const saved=await business(owner,{action:'profile_save',assetId,expectedVersion:1,profile:f.profile},true);assert.equal(saved.status,200,JSON.stringify(saved.body));
   assert.equal((await library(owner,{action:'confirm',items:[{assetId,expectedVersion:2}],acknowledgePartial:true},true)).status,200);ids[key]=assetId;
  }
  const search=await business(admin,{action:'search',kind:'case'});assert.equal(search.status,200);assert.equal(search.body.items.length,2);assert.doesNotMatch(JSON.stringify(search.body),new RegExp(PRIVATE_CLIENT));
  assert.equal((await business(other,{action:'profile',assetId:ids.case})).status,403);
 });
 let projectId,exportId;
 await check('business HTTP composes corporate, multiple team members, cases, research and actual formal data into editable PPTX',async()=>{
  if(!(await db.query("select to_regprocedure('private.ai_query_authority(uuid,uuid,uuid)') fn")).rows[0].fn)await installPitchDataFixture({setup:db});
  await db.query('update private.ai_query_control set enabled=true');await grantQuery({setup:db},admin.id,{capabilities:['query:catalog','query:brochure','query:quarter','export:internal'],fields:['height','floors','parking','totalArea','vacantArea','netEffectiveRent']});
  await db.query("notify pgrst,'reload schema'");
  const part=(templateId,assetIds)=>({mode:assetIds.length>1?'semi-dynamic':'static',templateId,assetIds,length:'detailed',allowFallback:false,variant:'standard'});
  projectId=randomUUID();const input={action:'generate',projectId,title:'隔离业务混合提案 · HTTP',scope,language:'zh',themeId:'colliers-default-v1',themeVersion:2,parts:[part('corporate-overview',[ids.corporate]),part('team-multiple',[ids.team,ids.team2]),part('case-portfolio',[ids.case,ids.case2]),part('research-page',[ids.research]),{mode:'dynamic',parameters:dynamicFixture,researchAssetId:ids.research}]};
  assert.equal((await business(owner,input,true)).status,403);
  const out=await business(admin,input,true);assert.equal(out.status,200,JSON.stringify(out.body));assert.ok(out.body.pages>=8);
  assert.equal((await business(admin,input,true)).body.projectId,projectId);
  exportId=randomUUID();assert.equal((await call(admin,{action:'export_start',projectId,exportId,audience:'internal',format:'pptx'},true)).status,202);
  await until(async()=>{const s=await call(admin,{action:'export_status',projectId,exportId});assert.notEqual(s.body.state,'failed',JSON.stringify(s.body));return s.body.state==='ready';},'business mixed PPTX');
  const file=await call(admin,{action:'download',projectId,exportId,audience:'internal'});assert.equal(file.status,200);const zip=await JSZip.loadAsync(file.body),xml=(await Promise.all(Object.values(zip.files).filter(f=>!f.dir&&f.name.endsWith('.xml')).map(f=>f.async('string')))).join('');assert.match(xml,/<c:chart/);assert.match(xml,/测试成员/);assert.doesNotMatch(xml,new RegExp(PRIVATE_CLIENT));
  const receipt=await business(admin,{action:'generation',projectId});assert.equal(receipt.status,200);assert.ok(receipt.body.bindings.length>=6);assert.ok(receipt.body.snapshots.length===1);
  assert.equal((await call(admin,{action:'export_start',projectId,exportId:randomUUID(),audience:'client',format:'pptx'},true)).status,403);
 });
 await check('business HTTP revalidates independent data permissions before old preview, RLS and download',async()=>{
  await db.query('update private.ai_query_grants set enabled=false where user_id=$1',[admin.id]);
  assert.equal((await call(admin,{action:'download',projectId,exportId,audience:'internal'})).status,403);assert.equal((await call(admin,{action:'preview',projectId,page:0},true)).status,403);assert.equal((await business(admin,{action:'generation',projectId})).status,403);const raw=await admin.client.from('pitch_business_generations').select('project_id');assert.equal(raw.error,null,JSON.stringify(raw.error));assert.equal(raw.data.length,0);
 });
 await check('Chinese client proposal delivers PPTX and PDF, settles a failed worker, and revokes downloads',async()=>{
  const workspace=async(who,input)=>{
   const response=await fetch(app+'/api/intelligence/pitch/workspace',{method:'POST',headers:{Authorization:'Bearer '+who.token,'Content-Type':'application/json'},body:JSON.stringify(input)});
   return {status:response.status,body:await response.json()};
  };
  const parent=randomUUID(), id=randomUUID(), sourceId=randomUUID();
  const created=await workspace(owner,{action:'create',projectId:parent,title:'隔离中文对客提案',scope,themeId:'colliers-default-v1',themeVersion:2,
   context:{language:'zh',buildingIds:[],client:'',business:'',period:'',notes:''}});
  assert.equal(created.status,200,JSON.stringify(created.body));
  assert.equal((await business(owner,{action:'client_plan',projectId:parent})).status,403);
  await db.query('update private.pitch_grants set can_client_export=true where user_id=$1',[owner.id]);
  try {
   const title='经审批的隔离顾问服务';
   const content={protocol:'colliers-pitch/1',locale:'zh',title,disclosure:'client_approved',isTestData:false,dataAsOf:'2026-09-30',
    sources:[{id:sourceId,kind:'record',label:'隔离审批记录',locator:'1',version:'1',dataAsOf:'2026-09-30'}],
    blocks:[{kind:'paragraph',text:'已经审批的办公楼顾问服务说明。',sourceIds:[sourceId]}]};
   const saved=await call(owner,{action:'asset_save',assetId:id,expectedVersion:0,asset:{scope,categoryId:category,tags:[],names:{zh:title},content,
    state:'published',visibility:'organization',allowInternalGeneration:true,allowClientExport:true,allowExternalAi:false,validFrom:null,validUntil:null}},true);
   assert.equal(saved.status,200,JSON.stringify(saved.body));
   assert.equal((await business(other,{action:'client_plan',projectId:parent})).status,403);
   let approved, projectVersion, before;
   do {
    const plan=await business(owner,{action:'client_plan',projectId:parent,...(before?{before}:{})});
    assert.equal(plan.status,200,JSON.stringify(plan.body));
    approved=plan.body.materials.find(material=>material.id===id);
    ({projectVersion,next:before}=plan.body);
   } while(!approved&&before);
   assert.ok(approved);
   const childId=randomUUID(),{version,sha256}=approved;
   const command={action:'client_generate',projectId:parent,childId,expectedVersion:projectVersion,materials:[{id,version,sha256}]};
   assert.equal((await business(owner,{...command,materials:[{id,version,sha256:'a'.repeat(64)}]},true)).status,409);
   const child=await business(owner,command,true);assert.equal(child.status,200,JSON.stringify(child.body));assert.equal(child.body.projectId,childId);
   const exportRequest=(format)=>({projectId:childId,exportId:randomUUID(),audience:'client',format});
   const startExport=async request=>{
    const start=await call(owner,{...request,action:'export_start'},true);
    assert.equal(start.status,202,JSON.stringify(start.body));
    assert.equal(start.body.exportId,request.exportId);
   };
   const pollExport=async({projectId,exportId,format},expectedState)=>{
    let status;
    await until(async()=>{
     const response=await call(owner,{action:'export_status',projectId,exportId});
     assert.equal(response.status,200,JSON.stringify(response.body));
     status=response.body;
     assert.equal(status.id,exportId);
     assert.equal(status.format,format);
     if(status.state==='pending')return false;
     assert.equal(status.state,expectedState,JSON.stringify(status));
     return true;
    },'client '+format+' '+expectedState);
    return status;
   };

   const failed=exportRequest('pptx');
   await db.query(`create function private.pitch_http_inject_export_failure() returns trigger
    language plpgsql as $$begin raise exception 'isolated export claim failure'; end$$;
    create trigger pitch_http_inject_export_failure before update on public.pitch_jobs
    for each row when (new.id='${failed.exportId}' and new.state='running')
    execute function private.pitch_http_inject_export_failure();`);
   try {
    await startExport(failed);
    const status=await pollExport(failed,'failed');
    assert.equal(status.stage,'failed');
    assert.equal(status.error_code,'PITCH_UNAVAILABLE');
    const persisted=await db.query('select state from pitch_exports where id=$1',[failed.exportId]);
    assert.equal(persisted.rows[0].state,'failed');
   } finally {
    await db.query('drop trigger pitch_http_inject_export_failure on public.pitch_jobs; drop function private.pitch_http_inject_export_failure()');
   }

   const artifacts=[];
   for(const format of ['pptx','pdf']) {
    const request=exportRequest(format);
    await startExport(request);
    const status=await pollExport(request,'ready');
    assert.equal(status.progress,100);
    const req={action:'download',projectId:childId,exportId:request.exportId,audience:'client'};
    const file=await call(owner,req);assert.equal(file.status,200,file.body instanceof Uint8Array?undefined:JSON.stringify(file.body));
    if(format==='pptx')assert.match(await (await JSZip.loadAsync(file.body)).file('ppt/slides/slide1.xml').async('string'),new RegExp(title));
    else assert.equal((await PDFDocument.load(file.body)).getPageCount(),1);
    artifacts.push(req);
   }
   await db.query('update pitch_content_assets set allow_client_export=false where id=$1',[id]);
   for(const request of artifacts)assert.equal((await call(owner,request)).status,403);
  } finally {
   await db.query('update private.pitch_grants set can_client_export=false where user_id=$1',[owner.id]);
  }
 });
 return {ids,projectId,exportId};
}
