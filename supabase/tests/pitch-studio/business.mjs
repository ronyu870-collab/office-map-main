import './load-app.cjs';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {randomUUID} from 'node:crypto';
import {mkdir,writeFile,readFile} from 'node:fs/promises';
import {installLeaseResearchFixture,grantLeaseResearch,seedLeaseResearch} from '../ai-lease-research/fixture.mjs';
import JSZip from 'jszip';
import {createPitchDatabase,OWNER,OTHER,ADMIN,VIEWER,sessionFor} from './database.mjs';
import {businessFixture,TEST_SCOPE as scope,PRIVATE_CLIENT,dynamicFixture} from './business-fixtures.mjs';
import {installPitchDataFixture} from './business-data-fixture.mjs';
import { installPitchInventoryFixture, grantPitchInventory, insertPitchInventoryBuilding, insertPitchInventoryMaterial } from './inventory-fixture.mjs';
import {grantQuery} from '../ai-query-authority/database.mjs';
import {BUILDINGS} from '../ai-query-authority/snapshot-fixture.mjs';
const require=createRequire(import.meta.url),workflow=require('../../../src/lib/pitch/business/workflow.ts'),library=require('../../../src/lib/pitch/library/workflow.ts'),render=require('../../../src/lib/pitch/data/renderWorkflow.ts'),{digest}=require('../../../src/lib/pitch-shared/data/store.ts');
const db=await createPitchDatabase(),files=new Map();let count=0;
const check=async(name,fn)=>{await fn();count++;console.log('PASS '+name);};
const rpcOrder={ai_lease_research_snapshot:['p_actor','p_effective','p_session'],ai_query_authority:['p_actor','p_effective','p_session'],ai_query_snapshot_read:['p_actor','p_effective','p_session','p_permission_revision','p_fields','p_periods','p_inventory','p_submarkets','p_building_ids'],
  ai_query_audit_receive: ['p_request_id','p_event_id','p_actor','p_effective','p_policy_version','p_payload_digest','p_cipher'],
  ai_query_audit_append: ['p_request_id','p_event_id','p_kind','p_payload_digest','p_cipher'],
  ai_query_result_read: ['p_actor','p_effective','p_session','p_request_id','p_action'],
  ai_query_result_sources_allowed: ['p_actor','p_effective','p_session','p_request_id','p_permission_revision','p_sources']};
function ctx(uid){return {identity:{actorId:uid,effectiveUserId:uid,sessionId:sessionFor(uid),expiresAt:Date.now()+600000},signal:new AbortController().signal,client:{rpc(name,args){return {async abortSignal(){try{if(name==='pitch_studio_access')return {data:await db.rpc(uid,args.p_input),error:null};if(name.endsWith('_operational'))return {data:null,error:{code:'PGRST202',message:name+' is unavailable in the audit fixture'}};const keys=rpcOrder[name.replace(/^pitch_query_/, 'ai_query_')];assert.ok(keys);const query=`select public.${name}(${keys.map((_,i)=>'$'+(i+1)).join(',')}) result`;const result=await db.setup.query(query,keys.map(k=>['p_periods','p_sources'].includes(k)?JSON.stringify(args[k]):args[k]));return {data:result.rows[0].result,error:null};}catch(e){return {data:null,error:{code:e.code,message:e.message}};}}};},storage:{from(){return {async upload(path,bytes){if(files.has(path))return {error:{message:'exists'}};files.set(path,new Uint8Array(bytes));return {error:null};},async download(path){const bytes=files.get(path);return bytes?{data:new Blob([bytes]),error:null}:{data:null,error:{message:'missing'}};}};}}}};}
const owner=ctx(OWNER),ordinary=ctx(OTHER),admin=ctx(ADMIN);let category;const ids={};
async function asset(kind,index=0,who=owner,language='zh') {
 const fixture=businessFixture(kind,index,language),bytes=new TextEncoder().encode(fixture.content.title+'\n隔离合成资料，不代表真实业务事实。');
 const receipt=await library.prepareImport(who,{action:'prepare',requestId:randomUUID(),filename:fixture.content.title+'.txt',mime:'text/plain',size:bytes.length,sha256:digest(bytes),metadata:{scope,categoryId:category,tags:['隔离'],language,dataAsOf:fixture.content.dataAsOf,source:'隔离合成工程测试',visibility:'organization',isTestData:true,allowClientExport:false,validFrom:null,validUntil:null}});
 await library.uploadPart(who,receipt.job.id,0,bytes);await library.finishUpload(who,receipt.job.id);await library.runParseSlice(who,receipt.job.id);
 const assetId=(await db.setup.query('select asset_id from pitch_source_pages where document_id=$1',[receipt.documentId])).rows[0].asset_id;
 const actual=await library.assetContext(who,assetId);const embedded=fixture.profile.display??fixture.profile.content;
 for(const display of [embedded,fixture.profile.briefDisplay].filter(Boolean)){display.sources=actual.version.content.sources;for(const block of display.blocks)block.sourceIds=display.sources.map(s=>s.id);}
 await workflow.saveBusinessProfile(who,{assetId,expectedVersion:1,profile:fixture.profile});
 await library.confirmAssets(who,{action:'confirm',items:[{assetId,expectedVersion:2}],acknowledgePartial:true});return assetId;
}
const staticPart=(templateId,assetIds)=>({mode:assetIds.length===1?'static':'semi-dynamic',templateId,assetIds,length:'detailed',allowFallback:false,variant:'standard'});
const command=parts=>({action:'generate',projectId:randomUUID(),title:'隔离企业业务提案 · 非真实案例',scope,language:'zh',themeId:'colliers-default-v1',themeVersion:2,parts});
let mixed,exported,dynamicProject,visualProject;
try {
 await db.setup.query('update private.pitch_control set enabled=true');for(const user of [OWNER,OTHER,ADMIN,VIEWER])await db.grant(user,'test-region',{maintainer:user===OWNER||user===ADMIN});
 category=(await db.rpc(OWNER,{action:'catalog'})).categories.find(c=>c.system_code==='general').id;
 await check('real profiles use immutable asset versions, review and extensible business recipes',async()=>{for(const kind of ['corporate','team','case','research','custom'])ids[kind]=await asset(kind);ids.team2=await asset('team',2);ids.case2=await asset('case',2);const c=await db.rpc(OTHER,{action:'business_catalog'});assert.equal(c.recipes.length,95);const search=await db.rpc(OTHER,{action:'business_search',kind:'case',q:'匿名'});assert.equal(search.length,2);assert.doesNotMatch(JSON.stringify(search),new RegExp(PRIVATE_CLIENT));assert.equal((await db.rpc(OWNER,{action:'business_profile',assetId:ids.corporate})).asset.current_version,3);assert.equal((await db.asUser(OTHER,'select * from pitch_business_profiles')).rowCount,0);await assert.rejects(db.rpc(OTHER,{action:'business_profile',assetId:ids.case}),e=>e.code==='42501');});
 await check('company, team, case portfolio, research and custom content form one actual editable PPTX',async()=>{
   mixed=command([staticPart('corporate-overview',[ids.corporate]),staticPart('corporate-metrics',[ids.corporate]),staticPart('team-multiple',[ids.team,ids.team2]),staticPart('case-portfolio',[ids.case,ids.case2]),staticPart('research-page',[ids.research]),staticPart('custom-content',[ids.custom])]);
   const result=await workflow.generateBusinessProject(ordinary,mixed);assert.ok(result.pages>=8);const project=await db.rpc(OTHER,{action:'get_project',projectId:mixed.projectId});assert.ok(project.slides.some(s=>s.scene.elements.some(e=>e.kind==='chart')));assert.doesNotMatch(JSON.stringify(project),new RegExp(PRIVATE_CLIENT));
   exported={action:'export_start',projectId:mixed.projectId,exportId:randomUUID(),audience:'internal',format:'pptx'};await render.prepareRenderExport(ordinary,exported);await render.runRenderExport(ordinary,exported);const file=await render.downloadArtifact(ordinary,exported);const zip=await JSZip.loadAsync(file.bytes);assert.ok(zip.file('ppt/charts/chart1.xml'));const all=await Promise.all(Object.values(zip.files).filter(f=>!f.dir&&f.name.endsWith('.xml')).map(f=>f.async('string')));assert.doesNotMatch(all.join('\n'),new RegExp(PRIVATE_CLIENT));for(const embedded of Object.values(zip.files).filter(f=>f.name.endsWith('.xlsx'))){const workbook=await JSZip.loadAsync(await embedded.async('uint8array'));for(const xml of Object.values(workbook.files).filter(f=>!f.dir&&f.name.endsWith('.xml')))assert.doesNotMatch(await xml.async('string'),new RegExp(PRIVATE_CLIENT));}assert.match(all.join('\n'),/测试成员/);assert.ok(zip.file('ppt/slides/slide1.xml'));await mkdir('tmp/pitch-business-fixtures',{recursive:true});await writeFile('tmp/pitch-business-fixtures/隔离企业资产_混合提案.pptx',file.bytes);
 });
 await check('Chinese client copy delivers approved PPTX and PDF while refusing internal, unverified and revoked inputs', async () => {
   const { generateClientProposal, readClientProposalPlan } = require('../../../src/lib/pitch/business/client-proposal.ts');
   const { getWorkspace, saveWorkspace } = require('../../../src/lib/pitch/workspace/workflow.ts');
   const parentId = mixed.projectId;
   await assert.rejects(readClientProposalPlan(ordinary, { projectId: parentId }), /PITCH_DENIED/);
   await db.setup.query('update private.pitch_grants set can_client_export=true where user_id=$1',[OTHER]);
   try {
     const sourceId = randomUUID();
     const content = {
       protocol: 'colliers-pitch/1', locale: 'zh', title: '经核验的对客服务范围',
       dataAsOf: '2026-09-30', disclosure: 'client_approved', isTestData: false,
       sources: [{ id: sourceId, kind: 'record', label: '隔离的审批夹具', locator: '审查记录',
         version: 'approval-1', dataAsOf: '2026-09-30' }],
       blocks: [{ kind: 'paragraph', text: '包含已确认的顾问服务。', sourceIds: [sourceId] }],
     };
     const createAsset = async value => {
       const id = randomUUID(), sha256 = digest(Buffer.from(JSON.stringify(value)));
       await db.rpc(OWNER, { action: 'asset_save', assetId: id, expectedVersion: 0, sha256, asset: {
         scope, categoryId: category, tags: [], names: { zh: value.title }, content: value,
         state: 'published', visibility: 'organization', allowInternalGeneration: true, allowClientExport: true,
         allowExternalAi: false, validFrom: null, validUntil: null,
       } });
       return { id, version: 1, sha256 };
     };
     const approved = await createAsset(content);
     const documentId = randomUUID(), pageId = randomUUID(), documentHash = 'c'.repeat(64);
     await db.setup.query(`insert into pitch_source_documents(id,filename,mime,storage_path,sha256,size_bytes,language,visibility,
       created_by,updated_by,organization_id,region,city,business_line,state,data_as_of,allow_client_export,library_managed)
       values($1,'隔离已审阅原件.txt','text/plain',$1::uuid::text,$2,1,'zh','organization',$3,$3,$4,$5,$6,$7,'published','2026-09-30',true,true)`,
       [documentId,documentHash,OWNER,scope.organizationId,scope.region,scope.city,scope.businessLine]);
     await db.setup.query(`insert into pitch_source_pages(id,document_id,ordinal,locator,extracted_text,parser_version)
       values($1,$2,1,'1','仅文本已审阅资料','fixture')`, [pageId,documentId]);
     const textReference = { ...content.sources[0], id: randomUUID(), kind: 'document', documentId, pageId, version: '1', sha256: documentHash };
     const textSource = await createAsset({ ...content, title: '只在来源页获权时可选的文本',
       sources: [textReference], blocks: [{ ...content.blocks[0], sourceIds: [textReference.id] }] });
     const wrongReceipts = [];
     for (const mismatch of [{ version: '2' }, { sha256: 'd'.repeat(64) }]) {
       const reference = { ...textReference, id: randomUUID(), ...mismatch };
       wrongReceipts.push(await createAsset({ ...content, title: '原件凭据不一致',
         sources: [reference], blocks: [{ ...content.blocks[0], sourceIds: [reference.id] }] }));
     }
     const originPage = randomUUID(), mediaId = randomUUID();
     await db.setup.query(`insert into pitch_source_pages(id,document_id,ordinal,locator,extracted_text,parser_version,hidden)
       values($1,$2,2,'2','同一图片的隐藏原始页','fixture',true)`, [originPage,documentId]);
     await db.setup.query(`insert into pitch_media_assets(id,version,source_page_id,storage_path,mime,sha256,
       size_bytes,alt,created_by,updated_by,organization_id,region,city,business_line,state,data_as_of)
       values($1,1,$2,$1::uuid::text,'image/png',repeat('b',64),1,'可见页复用的图片',$3,$3,$4,$5,$6,$7,'published','2026-09-30')`,
       [mediaId,originPage,OWNER,scope.organizationId,scope.region,scope.city,scope.businessLine]);
     const withImage = await createAsset({ ...content, title: '可见页复用去重图片',
       sources: [textReference], blocks: [{ kind: 'image', mediaAssetId: mediaId, mediaVersion: 1, alt: '可见页复用的图片',
         sourceIds: [textReference.id] }] });
     await db.setup.query('update pitch_source_pages set asset_id=$2 where id=$1', [pageId,withImage.id]);
     await db.setup.query(`insert into pitch_media_occurrences(page_id,media_id,media_version,position,placement)
       values($1,$3,1,0,'{}'),($2,$3,1,0,'{}')`, [originPage,pageId,mediaId]);
     const visiblePlan = await readClientProposalPlan(ordinary, { projectId: parentId });
     assert.ok(visiblePlan.materials.some(item => item.id === textSource.id));
     assert.ok(visiblePlan.materials.some(item => item.id === withImage.id));
     assert.ok(wrongReceipts.every(pin => !visiblePlan.materials.some(item => item.id === pin.id)));
     const readFixed = ({ id, version, sha256 }) => db.rpc(OTHER, {
       action: 'client_proposal_asset', projectId: parentId, assetId: id, version, sha256,
     });
     assert.equal((await readFixed(textSource)).content.sources[0].sha256, documentHash);
     assert.equal((await readFixed(withImage)).media[0].id, mediaId);
     const recoveryMediaVisible = async actor => (await db.setup.query(
       'select private.pitch_recovery_media_visible($1,$2,$3,1) allowed', [actor,sessionFor(actor),mediaId])).rows[0].allowed;
     assert.equal(await recoveryMediaVisible(OTHER), true);
     await db.setup.query('delete from pitch_media_occurrences where page_id=$1 and media_id=$2',[pageId,mediaId]);
     assert.equal(await recoveryMediaVisible(OWNER), false);
     assert.ok(!(await readClientProposalPlan(ordinary, { projectId: parentId })).materials.some(item => item.id === withImage.id));
     await assert.rejects(readFixed(withImage), error => error.code === '42501');
     for (const pin of wrongReceipts) {
       await assert.rejects(readFixed(pin), error => error.code === '42501');
       await assert.rejects(db.rpc(OTHER, { action: 'business_generate_commit', clientProposal: 'client-proposal/1',
         projectId: randomUUID(), parentProjectId: parentId, expectedParentVersion: visiblePlan.projectVersion,
         scope, language: 'zh', bindings: [pin], snapshots: [], recipes: [], requestKey: 'e'.repeat(64) }),
       error => error.code === '42501');
     }
     await db.setup.query('update pitch_source_pages set hidden=true where id=$1',[pageId]);
     const map = await createAsset({ ...content, title: '不得进入副本的未核验图件',
       blocks: [{ kind: 'map', mapId: 'internal-map', snapshotVersion: 'internal', buildingIds: [], sourceIds: [sourceId] }] });
     const legacy = { projectId: parentId, exportId: randomUUID(), audience: 'client', format: 'pptx' };
     await assert.rejects(render.prepareRenderExport(ordinary, legacy), /PITCH_DENIED/);
     await assert.rejects(readClientProposalPlan(owner, { projectId: parentId }), /PITCH_DENIED/);
     const plan = await readClientProposalPlan(ordinary, { projectId: parentId });
     assert.ok(plan.materials.some(item => item.id === approved.id && item.version === approved.version));
     assert.ok(!plan.materials.some(item => [map.id,ids.corporate].includes(item.id)));
     assert.ok(!plan.materials.some(item => item.id === textSource.id));
     assert.ok(plan.excluded.not_approved > 0 && plan.excluded.unverified > 0);
     assert.doesNotMatch(JSON.stringify(plan), /不得进入副本/);
     const command = { action: 'client_generate', projectId: parentId, childId: randomUUID(),
       expectedVersion: plan.projectVersion, materials: [approved] };
     await assert.rejects(generateClientProposal(ordinary, { ...command, materials: [map] }), /PITCH_DENIED/);
     await assert.rejects(generateClientProposal(ordinary, { ...command, materials: [textSource] }), /PITCH_DENIED/);
     await assert.rejects(generateClientProposal(ordinary, { ...command, materials: [{ ...approved, sha256: 'e'.repeat(64) }] }), /PITCH_CONFLICT/);
     const child = await generateClientProposal(ordinary, command);
     assert.equal(child.projectId, command.childId);
     await db.setup.query('update pitch_projects set version=version+1 where id=$1',[parentId]);
     assert.deepEqual(await generateClientProposal(ordinary, command), child);
     await assert.rejects(generateClientProposal(ordinary, { ...command, childId: randomUUID() }), /PITCH_CONFLICT/);
     await assert.rejects(generateClientProposal(ordinary, { ...command, expectedVersion: command.expectedVersion + 1 }), /PITCH_CONFLICT/);
     await assert.rejects(generateClientProposal(owner, command), /PITCH_DENIED/);
     const parentage = (await db.setup.query('select parent_project_id from pitch_projects where id=$1',[child.projectId])).rows[0];
     assert.equal(parentage.parent_project_id, parentId);
     const saved = await db.rpc(OTHER, { action: 'business_generation', projectId: child.projectId });
     assert.deepEqual(saved.snapshots, []);
     assert.deepEqual(saved.bindings, [approved]);

     const exported = [];
     for (const format of ['pptx','pdf']) {
       const request = { projectId: child.projectId, exportId: randomUUID(), audience: 'client', format };
       const { projectId, exportId } = request;
       const status = () => db.rpc(OTHER, { action: 'export_status', projectId, exportId });
       assert.equal((await render.prepareRenderExport(ordinary, request)).state, 'pending');
       assert.equal((await status()).stage, 'queued');
       // Status polling can recover a queued export using only the stored IDs.
       await render.runRenderExport(ordinary, { projectId, exportId });
       assert.equal((await status()).state, 'ready');
       const file = await render.downloadArtifact(ordinary, request);
       if (format === 'pptx') {
         const zip = await JSZip.loadAsync(file.bytes);
         const slide = await zip.file('ppt/slides/slide1.xml').async('string');
         assert.match(slide, /经核验的对客服务范围/);
         assert.doesNotMatch(slide, /仅内部|不得进入副本/);
       } else {
         assert.equal(file.mime, 'application/pdf');
         const { PDFDocument } = require('pdf-lib');
         assert.equal((await PDFDocument.load(file.bytes)).getPageCount(), 1);
       }
       exported.push(request);
     }

     const failure = { projectId: child.projectId, exportId: randomUUID(), audience: 'client', format: 'pdf', page: 0 };
     const queuedFailure = { ...failure, exportId: randomUUID() };
     assert.equal((await render.prepareRenderExport(ordinary, failure)).state, 'pending');
     assert.equal((await render.prepareRenderExport(ordinary, queuedFailure)).state, 'pending');
     const worker = { projectId: failure.projectId, exportId: failure.exportId, workerToken: randomUUID() };
     assert.deepEqual(await db.rpc(OTHER, { ...worker, action: 'export_claim' }), { claimed: true });
     const markFailed = { ...worker, action: 'export_fail', errorCode: 'PITCH_DENIED' };
     await assert.rejects(db.rpc(OWNER, markFailed), error => error.code === '42501');
     await assert.rejects(db.rpc(OTHER, { ...markFailed, workerToken: randomUUID() }), error => error.code === '23505');
     await assert.rejects(db.asUser(OTHER, 'select public.pitch_studio_access($1,$2,$3)', [OTHER, sessionFor(OTHER), markFailed]),
       error => error.code === '42501');
     await db.setup.query('update private.pitch_grants set can_client_export=false where user_id=$1',[OTHER]);
     await assert.rejects(db.rpc(OTHER, { ...worker, action: 'export_context' }), error => error.code === '42501');
     const queueFailure = { ...markFailed, exportId: queuedFailure.exportId, workerToken: randomUUID(), beforeClaim: true };
     await assert.rejects(db.rpc(OTHER, queueFailure), error => error.code === '42501');
     // A committed claim can still fail if its acknowledgement was lost.
     assert.deepEqual(await db.rpc(OTHER, { ...markFailed, beforeClaim: true }), { state: 'failed' });
     const receipt = async exportId => (await db.setup.query(`select e.state,j.state job_state,j.error_code
       from pitch_exports e join pitch_jobs j on j.id=e.job_id where e.id=$1`, [exportId])).rows[0];
     assert.deepEqual(await receipt(failure.exportId), { state: 'failed', job_state: 'failed', error_code: 'PITCH_DENIED' });
     assert.deepEqual(await receipt(queuedFailure.exportId), { state: 'pending', job_state: 'queued', error_code: null });
     await db.setup.query('update private.pitch_grants set can_client_export=true where user_id=$1',[OTHER]);
     const status = await db.rpc(OTHER, { action: 'export_status', projectId: failure.projectId, exportId: failure.exportId });
     assert.equal(status.state, 'failed');
     assert.equal(status.error_code, 'PITCH_DENIED');

     await db.setup.query('update pitch_content_assets set allow_client_export=false where id=$1',[approved.id]);
     await assert.rejects(generateClientProposal(ordinary, command), /PITCH_DENIED/);
     for (const request of exported) await assert.rejects(render.downloadArtifact(ordinary, request), /PITCH_DENIED/);
     await db.setup.query('update pitch_content_assets set allow_client_export=true where id=$1',[approved.id]);

     const workspace = await getWorkspace(ordinary, child.projectId);
     await saveWorkspace(ordinary, { action: 'save', projectId: child.projectId, expectedVersion: workspace.project.version,
       themeId: workspace.project.theme_id, themeVersion: workspace.project.theme_version, title: workspace.project.title,
       pages: [{ id: workspace.slides[0].id, manualNote: '改写未经披露审核' }] });
     const report = await db.rpc(OTHER, { action: 'export_eligibility', projectId: child.projectId, audience: 'client' });
     assert.ok(report.pages[0].reasons.includes('manual_review_required'));
     await assert.rejects(render.prepareRenderExport(ordinary, { ...exported[0], exportId: randomUUID() }), /PITCH_DENIED/);
   } finally {
     await db.setup.query('update private.pitch_grants set can_client_export=false where user_id=$1',[OTHER]);
   }
 });
 await check('confirmed proposals reject parent changes at commit and replay an already saved receipt',async()=>{
   const parts=[staticPart('corporate-overview',[ids.corporate])];
   const parent=command(parts);
   await workflow.generateBusinessProject(ordinary,parent);
   const parentRevision=async()=> (await db.setup.query('select version from pitch_projects where id=$1',[parent.projectId])).rows[0].version;
   const updateParent=async()=> db.setup.query('update pitch_projects set version=version+1 where id=$1',[parent.projectId]);
   const child={...command(parts),parentProjectId:parent.projectId,expectedParentVersion:await parentRevision()};
   const stale=await workflow.prepareBusinessProject(ordinary,child);
   await updateParent();
   await assert.rejects(db.rpc(OTHER,stale.input),e=>e.code==='23505'&&e.message.includes('PITCH_CONFLICT'));
   assert.equal((await db.setup.query('select id from pitch_projects where id=$1',[child.projectId])).rowCount,0);
   const current=await workflow.prepareBusinessProject(ordinary,{...child,expectedParentVersion:await parentRevision()});
   await assert.rejects(db.rpc(OWNER,current.input),e=>e.code==='42501');
   assert.equal((await db.rpc(OTHER,current.input)).projectId,child.projectId);
   await updateParent();
   assert.equal((await db.rpc(OTHER,current.input)).replayed,true);
 });
 await check('a pinned photo reused by multiple pages is downloaded once during actual generation', async () => {
   const { createSample } = require('../../../src/lib/pitch/data/workflow.ts');
   const sample = await createSample(owner, randomUUID(), scope);
   const { media: [photo] } = await db.rpc(OWNER, { action: 'get_asset', assetId: sample.assetId });
   const team = await asset('team', 9);
   const current = await db.rpc(OWNER, { action: 'business_profile', assetId: team });
   await workflow.saveBusinessProfile(owner, { assetId: team, expectedVersion: current.asset.current_version,
     profile: { ...current.profile, photo: { id: photo.id, version: photo.version } } });
   await library.confirmAssets(owner, { action: 'confirm', items: [{ assetId: team, expectedVersion: current.asset.current_version + 1 }],
     acknowledgePartial: true });

   const downloads = [];
   const context = { ...owner, client: { ...owner.client, storage: { from(bucket) {
     const storage = owner.client.storage.from(bucket);
     return { ...storage, async download(path) { downloads.push(path); return storage.download(path); } };
   } } } };
   const member = staticPart('team-single', [team]);
   const generation = command([{ ...member, title: '团队介绍' }, { ...member, title: '项目分工' }]);
   await workflow.generateBusinessProject(context, generation);
   const { slides } = await db.rpc(OWNER, { action: 'get_project', projectId: generation.projectId });
   assert.ok(slides.filter(page => page.scene.elements.some(element => element.kind === 'image' && element.mediaAssetId === photo.id)).length >= 2);
   assert.deepEqual(downloads, [photo.storage_path]);
 });
 await check('physical gallery pages keep exact photo versions and order in a signed selection', async () => {
   const { layoutAuthorizedPhotoPage } = require('../../../src/lib/pitch/visual-data/photo-pages.ts');
   const { STUDIO_THEME } = require('../../../src/lib/pitch/design/theme.ts');
   const { buildProposalPageReview, selectedProposalPageIndexes } = require('../../../src/lib/pitch/ai/proposal-page-selection.ts');
   const { createProposalPageSelection } = require('../../../src/lib/pitch/ai/proposal-page-protocol.ts');
   const dataAsOf = '2026-11-18';
   const photos = Array.from({ length: 4 }, (_, index) => ({
     id: randomUUID(), kind: 'photo', buildingIds: [BUILDINGS[index]], version: index + 1,
     versionHash: 'a'.repeat(64), contentHash: 'b'.repeat(64),
     origin: { type: 'building-photo', buildingId: BUILDINGS[index], photoId: randomUUID() },
   }));
   const sources = photos.map((photo, index) => ({ id: randomUUID(), kind: 'record',
     label: '照片' + (index + 1) + ' ' + '完整摄影授权署名'.repeat(4), locator: '隔离照片授权',
     recordId: photo.origin.photoId, version: photo.versionHash, sha256: photo.contentHash, dataAsOf, visual: photo }));
   const blocks = photos.map((photo, index) => ({ kind: 'image', alt: '楼宇' + (index + 1),
     mediaAssetId: photo.id, mediaVersion: photo.version, sourceIds: [sources[index].id] }));
   const content = { protocol: 'colliers-pitch/1', locale: 'zh', title: '候选楼宇建筑实景', subtitle: '已取得实景照片 4/4',
     dataAsOf, disclosure: 'internal', isTestData: true, sources,
     blocks: [...blocks, ...blocks.map(block => ({ kind: 'paragraph', text: block.alt, sourceIds: block.sourceIds }))] };
   const layout = () => layoutAuthorizedPhotoPage(content, STUDIO_THEME, 'photo-gallery');
   const review = pages => buildProposalPageReview('a'.repeat(64), pages.flatMap(({ content, scenes }) =>
     scenes.map(scene => ({ id: 'gallery', pageKind: 'gallery', content, scene }))));
   const physical = await layout();
   assert.equal(physical.length, 2);
   const offered = review(physical);
   assert.deepEqual(review(await layout()), offered);
   assert.deepEqual(offered.pages.map(page => [page.key, page.photos.map(photo => [photo.id, photo.version])]),
     [['page-01', photos.slice(0, 2).map(photo => [photo.id, photo.version])], ['page-02', photos.slice(2).map(photo => [photo.id, photo.version])]]);
   assert.deepEqual(offered.pages.map(page => page.photos.map(photo => photo.preview?.source.visual)),
     [photos.slice(0, 2), photos.slice(2)]);
   const changedPhoto = { ...photos[2], origin: { ...photos[2].origin, photoId: randomUUID() },
     versionHash: 'c'.repeat(64), contentHash: 'd'.repeat(64) };
   const replacedContent = { ...physical[1].content, sources: physical[1].content.sources.map(source =>
     source.visual.id === changedPhoto.id ? { ...source, recordId: changedPhoto.origin.photoId, visual: changedPhoto,
       sha256: changedPhoto.contentHash, version: changedPhoto.versionHash } : source) };
   const replaced = review([physical[0], { ...physical[1], content: replacedContent }]);
   assert.deepEqual(replaced.pages[0].photos, offered.pages[0].photos);
   assert.deepEqual(replaced.pages[1].photos[0].preview.source.visual, changedPhoto);
   assert.notEqual(replaced.paginationFingerprint, offered.paginationFingerprint);
   const bound = async (content, photo) => (await db.setup.query(
     'select private.pitch_visual_image_bound($1::jsonb,$2::uuid,$3::integer) bound',
     [content, photo.id, photo.version])).rows[0].bound;
   assert.equal(await bound(replacedContent, changedPhoto), true);
   assert.equal(await bound(physical[0].content, changedPhoto), false);
   const selection = await createProposalPageSelection(offered.paginationFingerprint, ['page-02']);
   const retained = selectedProposalPageIndexes(offered, selection).flatMap(index => physical[index].content.sources);
   assert.deepEqual(retained, sources.slice(2));
   const validity = await db.setup.query('select private.pitch_proposal_page_selection_valid($1) valid', [selection]);
   assert.equal(validity.rows[0].valid, true);
 });
 await check('unpublished assets, wrong regions, languages and private customer display are rejected',async()=>{await assert.rejects(workflow.generateBusinessProject(ordinary,{...command([staticPart('corporate-overview',[ids.corporate])]),scope:{...scope,city:'unrelated'}}),/PITCH_BUSINESS_CONTENT/);await assert.rejects(workflow.generateBusinessProject(ordinary,{...command([staticPart('corporate-overview',[ids.corporate])]),language:'en'}),/PITCH_BUSINESS_CONTENT/);const current=await library.assetContext(owner,ids.case),p=(await db.rpc(OWNER,{action:'business_profile',assetId:ids.case})).profile;p.display.title=PRIVATE_CLIENT;await assert.rejects(workflow.saveBusinessProfile(owner,{assetId:ids.case,expectedVersion:3,profile:p}),/PITCH_BUSINESS_CONTENT/);const input=library.assetInput(current.asset,current.version.content);input.state='draft';await library.saveLibraryAsset(owner,{action:'save_asset',assetId:ids.case,expectedVersion:3,asset:input,acknowledgePartial:true});await assert.rejects(render.downloadArtifact(ordinary,exported),/PITCH_DENIED/);await library.confirmAssets(owner,{action:'confirm',items:[{assetId:ids.case,expectedVersion:4}],acknowledgePartial:true});});
 await check('all fifteen recipes execute their supported contracts and confirmed brief cases remain distinct',async()=>{
  const recipes=(await db.rpc(OWNER,{action:'business_catalog'})).recipes;const named=await asset('case',8);const n=(await db.rpc(OWNER,{action:'business_profile',assetId:named})).profile;n.disclosureMode='named';n.internalClientName=null;await workflow.saveBusinessProfile(owner,{assetId:named,expectedVersion:3,profile:n});await library.confirmAssets(owner,{action:'confirm',items:[{assetId:named,expectedVersion:4}],acknowledgePartial:true});
  for(const recipe of recipes.filter(r=>require('../../../src/lib/pitch/business/recipes.ts').LEGACY_BUSINESS_RECIPES.some(legacy=>legacy.id===r.id))){
   if(recipe.id==='case-public-projects'){await assert.rejects(workflow.generateBusinessProject(ordinary,command([staticPart(recipe.id,[ids.case])])),/PITCH_BUSINESS_CONTENT/);await workflow.generateBusinessProject(ordinary,command([staticPart(recipe.id,[named])]));continue;}
   const chosen=recipe.accepts[0],assetIds=recipe.maxAssets>1&&chosen==='team'?[ids.team,ids.team2]:[ids[chosen]];
   const r=await workflow.generateBusinessProject(ordinary,command([staticPart(recipe.id,assetIds)]));assert.ok(r.pages>=1,recipe.id);
  }
  const p=await library.assetContext(owner,ids.case),profile=(await db.rpc(OWNER,{action:'business_profile',assetId:ids.case})).profile;
  assert.notDeepEqual(profile.display.blocks,profile.briefDisplay.blocks);assert.equal(p.asset.state,'published');
 });
 await check('template descriptions, extension recipes and optimistic revisions are actually maintained',async()=>{const base=await db.rpc(ADMIN,{action:'business_recipe',templateId:'custom-content'}),recipe={...base,id:'synthetic-service-plan',revision:0,names:{zh:'隔离服务方案'},description:'仅用于测试扩展，不包含生产业务事实'};await assert.rejects(db.rpc(OTHER,{action:'business_recipe_save',recipe}),e=>e.code==='42501');await db.rpc(ADMIN,{action:'business_recipe_save',recipe});await assert.rejects(db.rpc(ADMIN,{action:'business_recipe_save',recipe}),e=>e.code==='23505');await workflow.generateBusinessProject(ordinary,command([staticPart(recipe.id,[ids.custom])]));});
 await check('real current authority and formal quarterly database feed the shared dynamic adapter',async()=>{
   await installPitchDataFixture(db);await db.setup.query('update private.ai_query_control set enabled=true');await grantQuery(db,ADMIN,{capabilities:['query:catalog','query:brochure','query:quarter','export:internal'],fields:['height','floors','parking','totalArea','vacantArea','netEffectiveRent']});
   dynamicProject=command([{mode:'dynamic',parameters:dynamicFixture}]);dynamicProject.parts[0].researchAssetId=ids.research;const generated=await workflow.generateBusinessProject(admin,dynamicProject);assert.ok(generated.pages>=2);const receipt=await db.rpc(ADMIN,{action:'business_generation',projectId:dynamicProject.projectId});assert.ok(receipt.bindings.some(b=>b.id===ids.research));assert.ok(receipt.snapshots[0].content.some(c=>c.blocks.some(b=>b.kind==='chart')&&c.blocks.some(b=>b.kind==='insight')));await db.setup.query('begin read only');try{await db.setup.query("select set_config('request.jwt.claims',$1,true)",[JSON.stringify({sub:ADMIN,session_id:sessionFor(ADMIN)})]);await db.setup.query('set local role authenticated');assert.equal((await db.setup.query('select * from pitch_business_generations where project_id=$1',[dynamicProject.projectId])).rowCount,0);}finally{await db.setup.query('rollback');}assert.equal(receipt.snapshots[0].results[0].operation,'trend');assert.equal(receipt.snapshots[0].dataAsOf,'2026-09-30');assert.equal(receipt.snapshots[0].parameters.period.quarter,3);assert.ok(receipt.snapshots[0].results[0].sources.every(s=>s.table==='building_metrics'||s.table==='buildings'));await assert.rejects(workflow.generateBusinessProject(ordinary,command([{mode:'dynamic',parameters:dynamicFixture}])),/QUERY_DENIED/);
 });
 await check('the reviewed generation transaction preserves a referenced catalog image through reopen and export preparation', async () => {
   const { getWorkspace, saveWorkspace } = require('../../../src/lib/pitch/workspace/workflow.ts');
   const { pinVisual } = require('../../../src/lib/pitch/visual-data/reference.ts');
   const { layoutSlides } = require('../../../src/lib/pitch/layout/engine.ts');
   const { STUDIO_THEME } = require('../../../src/lib/pitch/design/theme.ts');
   const parent = await getWorkspace(admin, dynamicProject.projectId);
   const receipt = await db.rpc(ADMIN, { action: 'business_generation', projectId: dynamicProject.projectId });
   const reference = pinVisual({ id: randomUUID(), kind: 'map', buildingIds: [BUILDINGS[0]],
     origin: { type: 'building-locations', buildingIds: [BUILDINGS[0]] }, contentHash: 'c'.repeat(64),
     disclosure: 'internal', dimensions: { width: 1600, height: 900 }, businessDate: null, sourceDateBasis: 'catalog-observed',
     rights: { scope: 'internal', holder: null, attribution: '隔离楼宇目录', licenseName: null, sourceUrl: null,
       licenseUrl: null, cropAllowed: false, clientDistribution: false, externalAi: false },
     source: { kind: 'record', label: '隔离目录', recordId: BUILDINGS[0], locator: '隔离区位图', dataAsOf: '2026-09-30' } }, 'isolated-map');
   const content = { protocol: 'colliers-pitch/1', locale: 'zh', title: '隔离区位图', disclosure: 'internal', isTestData: true,
     dataAsOf: reference.source.dataAsOf, sources: [reference.source], blocks: [
       { kind: 'image', mediaAssetId: reference.id, mediaVersion: reference.version, alt: '隔离点位', sourceIds: [reference.source.id] },
       { kind: 'paragraph', text: '隔离生成事务回归', sourceIds: [reference.source.id] },
     ] };
   const [scene] = await layoutSlides(content, STUDIO_THEME, 'hero-caption');
   const projectId = randomUUID(), assetId = randomUUID(), slideId = randomUUID();
   const commit = { action: 'business_generate_commit', projectId, parentProjectId: parent.project.id,
     expectedParentVersion: parent.project.version, title: '隔离提案', scope, themeId: STUDIO_THEME.id, themeVersion: STUDIO_THEME.version,
     requestKey: 'a'.repeat(64), reviewedPlanId: randomUUID(), proposalContext: { buildingIds: [BUILDINGS[0]], period: '2026-Q3' },
     snapshots: receipt.snapshots, bindings: [], recipes: [], changes: [],
     generated: [{ id: assetId, content, sha256: digest(Buffer.from(JSON.stringify(content))) }],
     slides: [{ slideId, assetId, assetVersion: 1, content, scene }] };
   const mismatched = structuredClone(commit);
   mismatched.projectId = randomUUID();
   mismatched.slides[0].content.blocks[0].sourceIds = [randomUUID()];
   await assert.rejects(db.rpc(ADMIN, mismatched), error => error.code === '42501');
   assert.equal((await db.rpc(ADMIN, commit)).projectId, projectId);
   let workspace = await getWorkspace(admin, projectId);
   assert.deepEqual(workspace.slides[0].content.sources[0].visual, reference.source.visual);
   assert.deepEqual(workspace.workspace.context.buildingIds, [BUILDINGS[0]]);
   assert.equal(workspace.workspace.active_slide, slideId);
   await assert.rejects(getWorkspace(ordinary, projectId), /PITCH_DENIED/);
   workspace = await saveWorkspace(admin, { action: 'save', projectId, expectedVersion: workspace.project.version,
     title: '已改名隔离提案', themeId: STUDIO_THEME.id, themeVersion: STUDIO_THEME.version, pages: [{ id: slideId }] });
   assert.deepEqual(workspace.slides[0].content.sources[0].visual, reference.source.visual);
   const exportId = randomUUID();
   await render.prepareRenderExport(admin, { action: 'export_start', projectId, exportId, audience: 'internal', format: 'pdf' });
   const stored = await db.setup.query('select visual_source_snapshot from pitch_exports where id=$1',[exportId]);
   assert.deepEqual(stored.rows[0].visual_source_snapshot, [reference.source]);
 });
 await check('Colliers AI handoff reopens an encrypted archive and saves its actual grouped and comparative query scope', async () => {
   for (const file of ['20261113042352_ai_query_result_recovery.sql', '20261113145743_ai_query_group_dimensions.sql'])
     await db.setup.query(await readFile(new URL('../../migrations/' + file, import.meta.url), 'utf8'));
   const { parseQueryPlan } = require('../../../src/lib/intelligence/query/plan.ts');
   const { executeQueryPlan } = require('../../../src/lib/intelligence/query/executePlan.ts');
   const { loadDataAuthority } = require('../../../src/lib/intelligence/query/serverAuthority.ts');
   const { readQuerySnapshots } = require('../../../src/lib/intelligence/query/snapshotReader.ts');
   const { createRpcAuditPort } = require('../../../src/lib/intelligence/query/auditStore.ts');
   const { queryHttpDependencies } = require('../../../src/lib/intelligence/query/dependencies.ts');
   const { reviewHandoff, startHandoff } = require('../../../src/lib/pitch/workspace/handoff.ts');
   const { runWorkspaceTask, getWorkspace } = require('../../../src/lib/pitch/workspace/workflow.ts');
   const { readDocumentBindings, previewDataRefresh, applyDataRefresh } = require('../../../src/lib/pitch/workspace/documentBindings.ts');
   const { runPitchDataAdapter, quarterPlans } = require('../../../src/lib/pitch/business/adapter.ts');
   const fixtureEnv = {
     NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:9', SUPABASE_SECRET_KEY: 'synthetic-pitch-test',
     AI_QUERY_AUDIT_KEY_ID: 'pitch-business-fixture', AI_QUERY_AUDIT_ENCRYPTION_KEY: 'ab'.repeat(32),
     AI_QUERY_AUDIT_DIGEST_KEY: 'cd'.repeat(32), AI_QUERY_HTTP_ENABLED: 'true',
   };
   const inherited = Object.fromEntries(Object.keys(fixtureEnv).map(key => [key, process.env[key]]));
   Object.assign(process.env, fixtureEnv);
   await db.setup.query("update public.buildings set submarket='燕莎' where id=$1", [BUILDINGS[1]]);
   try {
     const { keys } = queryHttpDependencies();
     const audit = createRpcAuditPort(admin.client, admin.identity, keys);
     const authority = await loadDataAuthority(admin.client, admin.identity, admin.signal);
     const dataScope = { inventory: 'tracked', submarkets: ['CBD', '燕莎'] };
     const filter = { operator: 'gte', field: 'totalArea', value: '10000' };
     const period = { year: 2026, quarter: 3 }, base = { year: 2026, quarter: 2 };
     const archive = async input => {
       const plan = parseQueryPlan(input), id = randomUUID();
       const facts = await readQuerySnapshots(admin.client, admin.identity, authority, plan, admin.signal);
       const result = executeQueryPlan(plan, facts);
       await audit.receive({ requestId: id, authority, plan, submittedText: '隔离分析交接回归' });
       await audit.append(id, 'running', { phase: 'execute' });
       await audit.append(id, 'response_generated', { result });
       await audit.append(id, 'succeeded', { delivery: 'not_yet_sent' });
       return { handoff: { source: { kind: 'analysis-result', id, resultId: result.resultId } }, plan, result };
     };
     const grouped = await archive({ operation: 'group_aggregate', scope: dataScope, period,
       metric: 'rent', metrics: ['rent', 'vacancy'], groupBy: 'submarket', filter });
     const review = await reviewHandoff(admin, { action: 'review_handoff', handoff: grouped.handoff });
     assert.equal(review.period, '2026-Q3');
     assert.deepEqual(review.submarkets, dataScope.submarkets);
     assert.deepEqual(review.parameters.analysisResult, { requestId: grouped.handoff.source.id, resultId: grouped.result.resultId, plan: grouped.plan });
     const previews = review.pages[0].blocks.filter(block => block.kind === 'table');
     assert.ok(previews.length > 1 && previews.every(block => block.rows.length === 2 && block.columns.length <= 6));
     assert.ok(grouped.result.table.columns.every(column => previews.some(block => block.columns.some(label => label.startsWith(column.label)))));
     await assert.rejects(reviewHandoff(ordinary, { action: 'review_handoff', handoff: grouped.handoff }), /QUERY_DENIED/);
     await assert.rejects(reviewHandoff(admin, { action: 'review_handoff', handoff: { ...grouped.handoff, period: '2026-Q2' } }), /PITCH_HANDOFF_CHANGED/);
     await assert.rejects(reviewHandoff(admin, { action: 'review_handoff', handoff: { source: { ...grouped.handoff.source, resultId: randomUUID() } } }), /QUERY_DENIED/);
     await assert.rejects(runPitchDataAdapter(admin, { ...review.parameters,
       analysisResult: { ...review.parameters.analysisResult, plan: { ...grouped.plan, groupBy: 'grade' } } }, 'zh'), /PITCH_HANDOFF_CHANGED/);

     const target = { mode: 'create', projectId: randomUUID(), scope, title: '隔离获权分组分析',
       themeId: 'colliers-default-v1', themeVersion: 2 };
     const submit = { action: 'add_to_pitch', taskId: randomUUID(), handoff: grouped.handoff, fingerprint: review.fingerprint, target };
     await startHandoff(admin, submit);
     await runWorkspaceTask(admin, target.projectId, submit.taskId);
     const saved = await getWorkspace(admin, target.projectId);
     assert.equal(saved.workspace.context.period, review.period);
     assert.equal((await startHandoff(admin, submit)).state, 'completed');
     const bindings = (await readDocumentBindings(admin, target.projectId)).pages;
     const binding = bindings.flatMap(page => page.objects).find(object => object.kind === 'table');
     assert.ok(bindings.some(page => page.audit.results.some(result =>
       result.notes.some(note => /缺失 \d+、无效/.test(note)) && result.tables.includes('building_metrics'))));
     assert.doesNotMatch(JSON.stringify(saved.slides.map(page => page.content.blocks)), /候选覆盖|缺失 \d+、无效/);
     assert.ok(binding, 'the saved project retains its native table binding');
     assert.equal(binding.valueOrigin, 'business');
     assert.deepEqual(binding.query.analysisResult.plan, grouped.plan);
     const delivery = { action: 'export_start', projectId: target.projectId, exportId: randomUUID(), audience: 'internal', format: 'pptx' };
     await render.prepareRenderExport(admin, delivery);
     await render.runRenderExport(admin, delivery);
     const artifactBefore = (await render.downloadArtifact(admin, delivery)).bytes;
     const asset = await JSZip.loadAsync(artifactBefore);
     assert.match(await asset.file('ppt/slides/slide1.xml').async('string'), /<a:tbl>/);
     await assert.rejects(render.prepareRenderExport(admin, { ...delivery, exportId: randomUUID(), audience: 'client' }), /PITCH_DENIED/);

     const selectedTable = saved.slides.find(page => page.content.blocks.some(block => block.kind === 'table'));
     const refresh = { projectId: target.projectId, slideId: selectedTable.id, expectedVersion: saved.project.version, period: base };
     const difference = await previewDataRefresh(admin, { action: 'preview_data_refresh', ...refresh });
     assert.equal(difference.changed, true);
     assert.deepEqual(difference.period, base);
     const updated = await applyDataRefresh(admin, { action: 'apply_data_refresh', ...refresh, fingerprint: difference.fingerprint });
     assert.ok(updated.project.version > saved.project.version);
     assert.ok(updated.slides.some(page => page.content.dataAsOf === '2026-06-30' && page.content.blocks.some(block => block.kind === 'table')));
     assert.deepEqual((await render.downloadArtifact(admin, delivery)).bytes, artifactBefore);

     const compare = await archive({ operation: 'compare', scope: dataScope, base, current: period, metric: 'rent', mode: 'paired', filter });
     const compared = await reviewHandoff(admin, { action: 'review_handoff', handoff: compare.handoff });
     assert.equal(compared.period, '2026-Q3');
     assert.deepEqual(quarterPlans(compared.parameters), [compare.plan]);
     assert.deepEqual(quarterPlans({ ...compared.parameters, period: { year: 2027, quarter: 1 } })[0],
       { ...compare.plan, base: { year: 2026, quarter: 4 }, current: { year: 2027, quarter: 1 } });
     assert.ok(compared.pages[0].blocks.some(block => block.kind === 'table'));

     const pending = { ...submit, taskId: randomUUID(), target: { ...target, projectId: randomUUID() } };
     await startHandoff(admin, pending);
     await db.setup.query('update building_metrics set is_draft=true where building_id=$1 and record_year=2026 and record_quarter=3', [BUILDINGS[1]]);
     try {
       await runWorkspaceTask(admin, pending.target.projectId, pending.taskId);
       assert.equal((await db.rpc(ADMIN, { action: 'workspace_task_status', projectId: pending.target.projectId, taskId: pending.taskId })).state, 'failed');
       assert.equal((await getWorkspace(admin, pending.target.projectId)).slides.length, 0);
     } finally {
       await db.setup.query('update building_metrics set is_draft=false where building_id=$1 and record_year=2026 and record_quarter=3', [BUILDINGS[1]]);
     }
   } finally {
     await db.setup.query("update public.buildings set submarket='CBD' where id=$1", [BUILDINGS[1]]);
     for (const [key, value] of Object.entries(inherited)) {
       if (value === undefined) delete process.env[key];
       else process.env[key] = value;
     }
   }
 });
 await check('reviewed query receipts bind their actual objects and preserve independent human notes', async () => {
   const { captureReviewedQuery } = require('../../../src/lib/pitch-shared/business/document-version.ts');
   const { layoutSlides } = require('../../../src/lib/pitch/layout/engine.ts');
   const { STUDIO_THEME } = require('../../../src/lib/pitch/design/theme.ts');
   const workspace = require('../../../src/lib/pitch/workspace/workflow.ts');
   const { readDocumentBindings } = require('../../../src/lib/pitch/workspace/documentBindings.ts');
   const captured = (await db.rpc(ADMIN,{action:'business_generation',projectId:dynamicProject.projectId})).snapshots[0];
   const [result] = captured.results;
   const snapshot = { id:'trend:rent', entityId:scope.city,
     binding:{...captured.binding,dataVersion:captured.dataVersion,dataAsOf:captured.dataAsOf,disclosure:'internal'},
     dataVersion:captured.dataVersion,dataAsOf:captured.dataAsOf,results:[captureReviewedQuery(result)] };
   const official = { id:result.resultId,kind:'record',recordId:result.resultId,label:'正式季度库',
     locator:snapshot.id+' · '+result.resultId,version:captured.dataVersion,dataAsOf:captured.dataAsOf };
   const draft = { id:randomUUID(),kind:'record',recordId:'workspace:test-note',label:'项目组说明',
     locator:'隔离人工备注',version:'1',dataAsOf:captured.dataAsOf };
   const unrelated = {...official,id:randomUUID(),locator:'另一个归档记录'};
   const content = { protocol:'colliers-pitch/1',locale:'zh',title:'已审阅的季度说明',
     disclosure:'internal',dataAsOf:captured.dataAsOf,isTestData:false,sources:[official,draft,unrelated],
     blocks:[{kind:'paragraph',text:'项目组说明',sourceIds:[draft.id]},
       {kind:'paragraph',text:'按正式季度口径展示趋势。',sourceIds:[official.id]},
       {kind:'paragraph',text:'其他资料说明',sourceIds:[unrelated.id]}] };
   const [scene] = await layoutSlides(content,STUDIO_THEME,'two-columns');
   const base = command([]);
   const projectId=base.projectId, assetId=randomUUID(), slideId=randomUUID();
   await db.rpc(ADMIN,{action:'business_generate_commit',projectId,title:base.title,
     themeId:base.themeId,themeVersion:base.themeVersion,scope,language:'zh',requestKey:'a'.repeat(64),
     reviewedPlanId:randomUUID(),generated:[{id:assetId,content,sha256:digest(Buffer.from(JSON.stringify(content)))}],
     slides:[{slideId,assetId,assetVersion:1,content,scene}],changes:[],bindings:[],recipes:[],snapshots:[snapshot]});
   const first = await workspace.getWorkspace(admin,projectId);
   assert.deepEqual(await db.rpc(ADMIN,{action:'workspace_document_bindings',projectId,expectedVersion:first.project.version}),[]);
   const bound = (await readDocumentBindings(admin,projectId)).pages[0];
   assert.deepEqual(bound.objects.map(object=>object.valueOrigin),['manual','business','asset']);
   assert.deepEqual(bound.objects[1].receipts[0],{sourceId:official.id,generationId:projectId,receiptId:snapshot.id,
     resultId:result.resultId,entityId:scope.city,binding:snapshot.binding,
     query:{operation:result.operation,parameters:result.parameters,scopeFingerprint:result.scopeFingerprint,
       registryVersion:result.registryVersion,fields:snapshot.results[0].fields}});
   assert.equal('table' in bound.objects[1].receipts[0],false);
   await assert.rejects(readDocumentBindings(ordinary,projectId),/PITCH_DENIED/);
   const save = { action:'save',projectId,expectedVersion:first.project.version,title:first.project.title,
     themeId:base.themeId,themeVersion:base.themeVersion,context:first.workspace.context,activeSlide:slideId };
   const reportParagraphs=content.blocks.map(block=>block.text);
   await assert.rejects(workspace.saveWorkspace(admin,{...save,pages:[{id:slideId,
     paragraphs:[reportParagraphs[0],'未经确认的正式数值 999',reportParagraphs[2]]}]}),/PITCH_BOUND_VALUE_EDIT/);
   const objectIndex = scene.elements.findIndex(item=>item.kind==='text' && item.text.includes('按正式季度'));
   assert.ok(objectIndex>=0);
   await assert.rejects(workspace.saveWorkspace(admin,{...save,pages:[{id:slideId,
     objectTexts:[{id:'object-'+(objectIndex+1),text:'未经确认的数值 999'}]}]}),/PITCH_BOUND_VALUE_EDIT/);
   const updated=await workspace.saveWorkspace(admin,{...save,pages:[{id:slideId,manualNote:'已核对项目背景',
      paragraphs:['人工说明已更新',...reportParagraphs.slice(1)]}]});
   assert.equal(updated.slides[0].content.blocks[1].text,reportParagraphs[1]);
   const current=(await readDocumentBindings(admin,projectId)).pages[0];
   assert.equal(current.manualNote,'已核对项目背景');
   assert.deepEqual(current.objects[1],bound.objects[1]);
   assert.equal(current.objects[0].valueOrigin,'manual');
   const restored=await workspace.restoreWorkspace(admin,{action:'restore',projectId,expectedVersion:updated.project.version,
     revision:first.project.version});
   assert.deepEqual(restored.slides[0].content,first.slides[0].content);
   assert.deepEqual((await readDocumentBindings(admin,projectId)).pages[0].objects[1],bound.objects[1]);
 });
 await check('matching chapter queries share one official snapshot without mixing research and plain text', async () => {
   let snapshotsRead = 0;
   const ctx = { ...admin, client: { ...admin.client, rpc(name, args) {
     if (name.endsWith('_query_snapshot_read')) snapshotsRead++;
     return admin.client.rpc(name, args);
   } } };
   const section = { mode: 'dynamic', parameters: dynamicFixture };
   const c = command([
     { ...section, title: '租金趋势事实' },
     { ...section, title: '同一趋势附录' },
     { ...section, title: '获准研究说明', researchAssetId: ids.research },
     { ...section, title: '不同统计范围', parameters: { ...dynamicFixture, buildingIds: [BUILDINGS[0]] } },
   ]);
   let checked;
   await workflow.generateBusinessProject(ctx, c, undefined, undefined, false, snapshots => {
     checked = snapshots;
   });
   assert.equal(snapshotsRead, 2);
   assert.equal(checked.length, 4);
   assert.equal(checked[0].results[0].resultId, checked[2].results[0].resultId);
   assert.notEqual(checked[0].results[0].resultId, checked[3].results[0].resultId);
   const receipt = await db.rpc(ADMIN, { action: 'business_generation', projectId: c.projectId });
   assert.equal(receipt.snapshots.length, 2);
   assert.equal(receipt.snapshots[0].results.length, 1);
   assert.equal(receipt.snapshots[0].content.length, checked[0].content.length + 1);
   const { slides } = await db.rpc(ADMIN, { action: 'get_project', projectId: c.projectId });
   const plain = slides.find(page => page.content.title === '租金趋势事实' && page.content.blocks.some(block => block.kind === 'chart'));
   const repeat = slides.find(page => page.content.title === '同一趋势附录' && page.content.blocks.some(block => block.kind === 'chart'));
   const research = slides.find(page => page.content.title === '获准研究说明' && page.content.blocks.some(block => block.kind === 'insight'));
   assert.deepEqual(plain.content.blocks, repeat.content.blocks);
   assert.ok(plain.content.blocks.every(block => block.kind !== 'insight'));
   const { readDocumentBindings } = require('../../../src/lib/pitch/workspace/documentBindings.ts');
   const bindings = await readDocumentBindings(ctx, c.projectId);
   const chartBinding = id => bindings.pages.find(page => page.id === id).objects.find(object => object.kind === 'chart');
   assert.equal(chartBinding(plain.id).valueOrigin, 'business');
   assert.deepEqual(chartBinding(plain.id).binding, chartBinding(research.id).binding);
   const [original, distinct] = receipt.snapshots;
   assert.equal(workflow.compareBusinessSnapshots({ snapshots: [original, original, distinct] }, receipt).changed, false);
 });
 await check('zero vacancy differs from missing/invalid data and comparison keeps the verified formula',async()=>{
   await db.setup.query('update building_metrics set vacant_area=0 where building_id=$1 and record_year=2026 and record_quarter=3',[BUILDINGS[0]]);
   const c=command([{mode:'dynamic',parameters:{...dynamicFixture,templateId:'vacancy-comparison',buildingIds:BUILDINGS,targetBuildingId:BUILDINGS[0],chart:'bar'}}]);await workflow.generateBusinessProject(admin,c);const receipt=await db.rpc(ADMIN,{action:'business_generation',projectId:c.projectId});const chart=receipt.snapshots[0].content[0].blocks[0];assert.equal(chart.kind,'chart');assert.ok(chart.series[0].values.includes(0));assert.equal(chart.series[0].values.filter(v=>v===null).length,2);assert.ok(chart.categories.some(s=>s.includes('目标')));assert.ok(receipt.snapshots[0].results[0].table.rows.find(r=>r.entityId===BUILDINGS[3]).cells.vacancyRatio.kind==='unknown');
 });
 await check('all available quarterly templates execute canonical plans rather than placeholder pages',async()=>{
  for(const templateId of ['building-profile','project-comparison','rent-comparison','vacancy-trend','building-submarket']){
   const parameters={...dynamicFixture,templateId,buildingIds:templateId==='building-profile'?[BUILDINGS[0]]:['vacancy-trend','building-submarket'].includes(templateId)?[]:BUILDINGS,targetBuildingId:BUILDINGS[0],chart:templateId==='rent-comparison'?'bar':'table'};
   const c=command([{mode:'dynamic',parameters}]);const generated=await workflow.generateBusinessProject(admin,c);assert.ok(generated.pages>0,templateId);const receipt=await db.rpc(ADMIN,{action:'business_generation',projectId:c.projectId});assert.ok(receipt.snapshots[0].results[0].sources.length,templateId);
  }
 });
 await check('authorized business generation commits, reopens and previews a real catalogue location image without duplicating its bytes',async()=>{
  await db.setup.query('alter table public.buildings add column if not exists location_lat double precision, add column if not exists location_lng double precision, add column if not exists city text');
  await db.setup.query('update public.buildings set location_lat=39.91, location_lng=116.45, city=$1 where id=$2',[scope.city,BUILDINGS[0]]);
  await db.setup.query('update public.buildings set location_lat=39.92, location_lng=116.47, city=$1 where id=$2',[scope.city,BUILDINGS[1]]);
  admin.client.from=table=>{
   assert.equal(table,'buildings');let ids;
   const query={select:()=>query,in(column,value){assert.equal(column,'id');ids=value;return query;},eq:()=>query,is:()=>query,or:()=>query,
    async abortSignal(){return {data:(await db.setup.query('select id,name,submarket,location_lat,location_lng,city from public.buildings where id=any($1::uuid[])',[ids])).rows,error:null};}};
   return query;
  };
  const parameters={...dynamicFixture,templateId:'competition-map',buildingIds:BUILDINGS.slice(0,2),targetBuildingId:BUILDINGS[0]};
  const input=command([{mode:'dynamic',parameters}]);
  visualProject=input.projectId;
  assert.equal((await db.rpc(ADMIN,{action:'workspace_capabilities'})).allowedDynamic.includes('competition-map'),true);
  assert.equal((await workflow.generateBusinessProject(admin,input)).pages,1);
  const reopened=await db.rpc(ADMIN,{action:'workspace_get',projectId:input.projectId});
  const visual=reopened.slides[0].content.sources[0].visual;
  assert.equal(visual.kind,'map');assert.deepEqual(visual.buildingIds,parameters.buildingIds);
  assert.equal(reopened.slides[0].content.blocks[0].mediaAssetId,visual.id);
  assert.equal((await db.setup.query('select count(*)::int n from pitch_media_assets where id=$1',[visual.id])).rows[0].n,0);
  assert.equal((await db.setup.query('select * from private.pitch_content_media($1)',[reopened.slides[0].content])).rowCount,0);
  const mismatched={...reopened.slides[0].content,sources:[{...reopened.slides[0].content.sources[0],sha256:'0'.repeat(64)}]};
  assert.deepEqual((await db.setup.query('select * from private.pitch_content_media($1)',[mismatched])).rows,[{id:visual.id,version:visual.version}]);
  assert.match((await render.previewPage(admin,{action:'preview',projectId:input.projectId,page:0})).svg,/data:image\/png;base64,/);
  {
   const exportCommand={action:'export_start',projectId:input.projectId,exportId:randomUUID(),audience:'internal',format:'pptx'};
   await render.prepareRenderExport(admin,exportCommand);
   await render.runRenderExport(admin,exportCommand);
   const exported=await render.downloadArtifact(admin,exportCommand);
   const zip=await JSZip.loadAsync(exported.bytes);
   const objects=Object.values(zip.files).filter(file=>file.name.startsWith('ppt/media/')&&!file.dir);
   assert.ok((await Promise.all(objects.map(async file=>digest(await file.async('uint8array'))))).includes(visual.contentHash));
   await db.setup.query('update public.buildings set location_lat=39.93 where id=$1',[BUILDINGS[0]]);
   await assert.rejects(render.downloadArtifact(admin,exportCommand),/PITCH_SOURCE_CHANGED/);
  }
  assert.equal((await db.rpc(OTHER,{action:'workspace_capabilities'})).allowedDynamic.includes('competition-map'),false);
  await assert.rejects(workflow.generateBusinessProject(ordinary,command([{mode:'dynamic',parameters}])),/QUERY_DENIED/);
  await assert.rejects(db.asUser(ADMIN,'select private.pitch_content_media($1)',
    [reopened.slides[0].content]),e=>e.code==='42501');
 });
 await check('refresh changes only the new snapshot, old pages are reproducible and historical restore is exact',async()=>{
   const before=await db.rpc(ADMIN,{action:'get_project',projectId:dynamicProject.projectId});await db.setup.query('update building_metrics set net_effective_rent=net_effective_rent+10 where record_year=2026 and record_quarter=3');
   const next={...dynamicProject,projectId:randomUUID(),parentProjectId:dynamicProject.projectId};await workflow.generateBusinessProject(admin,next);const old=await db.rpc(ADMIN,{action:'get_project',projectId:dynamicProject.projectId});assert.deepEqual(old.slides,before.slides);const a=await db.rpc(ADMIN,{action:'business_generation',projectId:old.project.id}),b=await db.rpc(ADMIN,{action:'business_generation',projectId:next.projectId});assert.equal(workflow.compareBusinessSnapshots(a,b).changed,true);const id=randomUUID();await workflow.restoreBusinessProject(admin,{projectId:id,sourceProjectId:dynamicProject.projectId,title:'隔离历史恢复'});const restored=await db.rpc(ADMIN,{action:'get_project',projectId:id});assert.deepEqual(restored.slides.map(s=>s.content),old.slides.map(s=>s.content));
 });
 await check('document refresh compares pinned data, rejects a stale review, saves one new revision, and restores the previous facts',async()=>{
   const workspace=require('../../../src/lib/pitch/workspace/workflow.ts');
   const bindings=require('../../../src/lib/pitch/workspace/documentBindings.ts');
   const part = { mode: 'dynamic', parameters: { ...dynamicFixture, templateId: 'building-profile',
     buildingIds: [BUILDINGS[0]], chart: 'table' } };
   const c=command([{ ...part, title: '楼宇快照' }, { ...part, title: '同一快照附录' }]);
   await workflow.generateBusinessProject(admin,c);
   const initial=await workspace.getWorkspace(admin,c.projectId);
   const custom=await workspace.customWorkspace(admin,{action:'custom',projectId:c.projectId,expectedVersion:initial.project.version,
     title:'人工说明',body:'此页由用户维护。'});
   const firstTable=custom.slides.find(s=>s.content.blocks.some(b=>b.kind==='table'));
   const appendix=custom.slides.find(s=>s.content.title==='同一快照附录' && s.content.blocks.some(b=>b.kind==='table'));
   const noted=await workspace.applyDocumentModification(admin,{action:'apply_modification',scope:'selected',
     plan:{id:randomUUID(),projectId:c.projectId,expectedVersion:custom.project.version,
       basePageVersions:[{id:firstTable.id,version:firstTable.version}],
       pages:[{id:firstTable.id,manualNote:'面积口径由团队复核。'}]}});
   const page=noted.slides.find(s=>s.id===firstTable.id);
   assert.match(page.content.subtitle,/人工说明：面积口径由团队复核/);
   assert.deepEqual(page.content.blocks,firstTable.content.blocks);
   assert.equal(page.content.disclosure,'internal');
   const unrelated=noted.slides.at(-1);
   const request={projectId:c.projectId,expectedVersion:noted.project.version,slideId:page.id};
   const pinned=await bindings.readDocumentBindings(admin,c.projectId);
   const table=pinned.pages.find(p=>p.id===page.id).objects.find(b=>b.kind==='table');
   assert.equal(table.valueOrigin,'business');
   assert.equal(pinned.pages.find(p=>p.id===page.id).manualNote,'面积口径由团队复核。');
   assert.deepEqual(table.query.buildingIds,[BUILDINGS[0]]);
   assert.equal(table.binding.dataAsOf,'2026-09-30');
   assert.equal(pinned.pages.find(p=>p.id===unrelated.id).objects[0].valueOrigin,'manual');
   assert.equal((await bindings.previewDataRefresh(admin,{...request,action:'preview_data_refresh'})).changed,false);
   await assert.rejects(bindings.readDocumentBindings(ordinary,c.projectId),/PITCH_DENIED/);
   const bump=()=>db.setup.query('update building_metrics set net_effective_rent=net_effective_rent+5 where building_id=$1 and record_year=2026 and record_quarter=3',[BUILDINGS[0]]);
   await bump();
   const first=await bindings.previewDataRefresh(admin,{...request,action:'preview_data_refresh'});
   assert.equal(first.changed,true);
   assert.equal(first.changes.find(change => change.slideId === appendix.id)?.changed, true);
   assert.notDeepEqual(first.changes[0].before.blocks,first.changes[0].after.blocks);
   assert.deepEqual((await workspace.getWorkspace(admin,c.projectId)).slides.find(p=>p.id===page.id).content,page.content);
   await bump();
   await assert.rejects(bindings.applyDataRefresh(admin,{...request,action:'apply_data_refresh',fingerprint:first.fingerprint}),/PITCH_DATA_REFRESH_CHANGED/);
   const fresh=await bindings.previewDataRefresh(admin,{...request,action:'preview_data_refresh'});
   const updated=await bindings.applyDataRefresh(admin,{...request,action:'apply_data_refresh',fingerprint:fresh.fingerprint});
   assert.equal(updated.project.version,noted.project.version+1);
   const newPage=updated.slides.find(p=>p.id===page.id);
   assert.notDeepEqual(newPage.content.blocks,page.content.blocks);
   assert.equal(newPage.scene.layoutId,page.scene.layoutId);
   assert.equal(newPage.content.subtitle,page.content.subtitle);
   assert.deepEqual(updated.slides.find(p=>p.id===appendix.id).content.blocks,newPage.content.blocks);
   assert.deepEqual(updated.slides.find(p=>p.id===unrelated.id).content,unrelated.content);
   const previous=await workspace.restoreWorkspace(admin,{action:'restore',projectId:c.projectId,
     expectedVersion:updated.project.version,revision:noted.project.version});
   assert.deepEqual(previous.slides.find(p=>p.id===page.id).content,page.content);
   const quarter={year:2026,quarter:2};
   const reperiod={projectId:c.projectId,expectedVersion:previous.project.version,slideId:page.id,period:quarter};
   const quarterReview=await bindings.previewDataRefresh(admin,{action:'preview_data_refresh',...reperiod});
   assert.deepEqual(quarterReview.period,quarter);
   const earlier=await bindings.applyDataRefresh(admin,{action:'apply_data_refresh',...reperiod,fingerprint:quarterReview.fingerprint});
   const earlierPage=earlier.slides.find(s=>s.id===page.id);
   assert.equal(earlierPage.content.dataAsOf,'2026-06-30');
   assert.match(earlierPage.content.subtitle,/面积口径由团队复核/);
 });
 await check('reviewed rebinding and selected AI edits form one revision and roll back together',async()=>{
   const workspace=require('../../../src/lib/pitch/workspace/workflow.ts');
   const {previewDataRefresh}=require('../../../src/lib/pitch/workspace/documentBindings.ts');
   const {workspaceCommandSchema}=require('../../../src/lib/pitch/workspace/protocol.ts');
   const part={mode:'dynamic',parameters:{...dynamicFixture,templateId:'building-profile',buildingIds:[BUILDINGS[0]],chart:'table'}};
   const c=command([{...part,title:'企业楼宇档案'},{...part,title:'楼宇档案附录'}]);
   await workflow.generateBusinessProject(admin,c);
   const generated=await workspace.getWorkspace(admin,c.projectId);
   const start=await workspace.customWorkspace(admin,{action:'custom',projectId:c.projectId,expectedVersion:generated.project.version,
     title:'无关人工页',body:'这是独立保留的项目说明。'});
   const projectId=c.projectId,expectedVersion=start.project.version;
   const anchor=start.slides.find(page=>page.content.blocks.some(block=>block.kind==='table'));
   const unrelated=start.slides.at(-1);
   const period={year:2026,quarter:2};
   const review=await previewDataRefresh(admin,{action:'preview_data_refresh',projectId,expectedVersion,slideId:anchor.id,period});
   const affected=new Set(review.changes.map(change=>change.slideId));
   const reviewedPages=start.slides.filter(page=>affected.has(page.id));
   const methodology=reviewedPages.find(page=>(page.scene.pagination?.count??1)===1&&page.content.blocks.every(block=>block.kind==='paragraph'));
   assert.ok(review.changed&&reviewedPages.length>1&&methodology);
   const plan={id:randomUUID(),projectId,expectedVersion,
     basePageVersions:reviewedPages.map(page=>({id:page.id,version:page.version})),
     refresh:{kind:'reviewed-data',slideId:anchor.id,period,fingerprint:review.fingerprint},
     pages:[{id:anchor.id,manualNote:'同一版本保留这条人工备注。'}]};
   const apply=(changes=plan,ctx=admin)=>workspace.applyDocumentModification(ctx,workspaceCommandSchema.parse({
     action:'apply_modification',scope:'selected',plan:changes,
   }));
   const childCount=async()=>(await db.setup.query('select count(*)::int as count from pitch_projects where parent_project_id=$1',[projectId])).rows[0].count;
   const children=await childCount();
   await assert.rejects(apply({...plan,basePageVersions:[{id:anchor.id,version:anchor.version}]}),/PITCH_DATA_REFRESH_SCOPE/);
   await assert.rejects(apply({...plan,refresh:{...plan.refresh,fingerprint:'0'.repeat(64)}}),/PITCH_DATA_REFRESH_CHANGED/);
   await assert.rejects(apply(plan,ordinary),/PITCH_DENIED/);
   const paragraphs=methodology.content.blocks.map(block=>block.text);
   paragraphs[0]='将业务口径替换为人工输入';
   await assert.rejects(apply({...plan,pages:[...plan.pages,{id:methodology.id,paragraphs}]}),/PITCH_BOUND_VALUE_EDIT/);
   assert.equal(await childCount(),children);

   await db.setup.query(`create function private.reject_test_refresh_audit() returns trigger language plpgsql as
     $$ begin if new.action='workspace_data_refresh_commit' then raise exception 'synthetic audit failure'; end if; return new; end $$;
     create trigger reject_test_refresh_audit before insert on private.pitch_events
     for each row execute function private.reject_test_refresh_audit()`);
   try {
     await assert.rejects(apply(),/PITCH_UNAVAILABLE/);
     const afterFailure=await workspace.getWorkspace(admin,projectId);
     assert.equal(afterFailure.project.version,expectedVersion);
     assert.deepEqual(afterFailure.slides,start.slides);
     assert.equal(await childCount(),children);
   } finally {
     await db.setup.query('drop trigger reject_test_refresh_audit on private.pitch_events; drop function private.reject_test_refresh_audit()');
   }

   const updated=await apply();
   assert.equal(updated.project.version,expectedVersion+1);
   assert.equal(await childCount(),children+1);
   const changed=updated.slides.find(page=>page.id===anchor.id);
   assert.equal(changed.content.dataAsOf,'2026-06-30');
   assert.match(changed.content.subtitle,/同一版本保留这条人工备注/);
   assert.notDeepEqual(changed.content.blocks,anchor.content.blocks);
   assert.deepEqual(updated.slides.at(-1).content,unrelated.content);
   assert.deepEqual(updated.slides.at(-1).scene,unrelated.scene);
   await assert.rejects(apply(),/PITCH_CONFLICT/);
   const sameFacts=await previewDataRefresh(admin,{action:'preview_data_refresh',projectId,expectedVersion:updated.project.version,slideId:anchor.id,period});
   assert.equal(sameFacts.changed,false);
   const withNote=await apply({...plan,expectedVersion:updated.project.version,basePageVersions:[{id:changed.id,version:changed.version}],
     refresh:{...plan.refresh,fingerprint:sameFacts.fingerprint},pages:[{id:changed.id,manualNote:'仅更新人工备注。'}]});
   assert.deepEqual(withNote.slides.find(page=>page.id===anchor.id).content.blocks,changed.content.blocks);
   assert.equal(await childCount(),children+1);
   const restored=await workspace.restoreWorkspace(admin,{action:'restore',projectId,expectedVersion:withNote.project.version,revision:expectedVersion});
   assert.deepEqual(restored.slides.map(page=>page.content),start.slides.map(page=>page.content));
 });
 await check('AI chart presentation changes retain bound values, refresh the series, and export the selected native chart',async()=>{
   const workspace=require('../../../src/lib/pitch/workspace/workflow.ts');
   const bindings=require('../../../src/lib/pitch/workspace/documentBindings.ts');
   const c=command([{mode:'dynamic',parameters:dynamicFixture}]);
   await workflow.generateBusinessProject(admin,c);
   const initial=await workspace.getWorkspace(admin,c.projectId);
   const page=initial.slides.find(s=>s.content.blocks.some(b=>b.kind==='chart'));
   const blockIndex=page.content.blocks.findIndex(block=>block.kind==='chart');
   const original=page.content.blocks[blockIndex];
   const update={action:'apply_modification',scope:'selected',plan:{id:randomUUID(),projectId:c.projectId,
     expectedVersion:initial.project.version,basePageVersions:[{id:page.id,version:page.version}],
     pages:[{id:page.id, chartPresentation:[{blockIndex,type:'column'}]}]}};
   const { workspaceCommandSchema }=require('../../../src/lib/pitch/workspace/protocol.ts');
   assert.equal(workspaceCommandSchema.safeParse({...update,plan:{...update.plan,
     pages:[{id:page.id, chartPresentation:[{blockIndex,type:'column',series:[0]}]}]}}).success,false);
   const changed=await workspace.applyDocumentModification(admin,workspaceCommandSchema.parse(update));
   const edited=changed.slides.find(s=>s.id===page.id);
   assert.deepEqual(edited.content.blocks[blockIndex],{...original,chartType:'column'});
   await db.setup.query('update building_metrics set net_effective_rent=net_effective_rent+3 where record_year=2026 and record_quarter=3');
   const refresh={projectId:c.projectId,expectedVersion:changed.project.version,slideId:page.id};
   const review=await bindings.previewDataRefresh(admin,{action:'preview_data_refresh',...refresh});
   const current=await bindings.applyDataRefresh(admin,{action:'apply_data_refresh',...refresh,fingerprint:review.fingerprint});
   const refreshed=current.slides.find(s=>s.id===page.id).content.blocks[blockIndex];
   assert.equal(refreshed.chartType,'column');
   assert.notDeepEqual(refreshed.series,original.series);
   const exp={action:'export_start',projectId:c.projectId,exportId:randomUUID(),audience:'internal',format:'pptx',
     page:current.slides.findIndex(slide=>slide.id===page.id)};
   await render.prepareRenderExport(admin,exp);
   await render.runRenderExport(admin,exp);
   const file=await render.downloadArtifact(admin,exp);
   const zip=await JSZip.loadAsync(file.bytes);
   assert.ok(current.slides.find(slide=>slide.id===page.id).scene.elements.some(element=>element.kind==='chart'));
   const chart=Object.values(zip.files).find(file=>/^ppt\/charts\/chart\d+\.xml$/.test(file.name));
   assert.ok(chart,'selected page contains a native Open XML chart');
   assert.match(await chart.async('string'),/barDir val="col"/);
 });
 await check('Add to Pitch validates formal project IDs and atomically creates and queues a private project',async()=>{
   const workspace=require('../../../src/lib/pitch/workspace/workflow.ts');
   const handoff=require('../../../src/lib/pitch/workspace/handoff.ts');
   const input={source:{kind:'buildings',buildingIds:[BUILDINGS[0]]},period:'2026-Q3'};
   assert.equal((await handoff.reviewHandoff(admin,{action:'review_handoff',handoff:{source:input.source}})).status,'period_required');
   await assert.rejects(handoff.reviewHandoff(ordinary,{action:'review_handoff',handoff:input}),/QUERY_DENIED/);
   const review=await handoff.reviewHandoff(admin,{action:'review_handoff',handoff:input});
   assert.equal(review.status,'ready');
   const c={action:'add_to_pitch',handoff:input,fingerprint:review.fingerprint,taskId:randomUUID(),
     target:{mode:'create',projectId:randomUUID(),title:'业务模块交接',scope,themeId:'colliers-default-v1',themeVersion:2}};
   await assert.rejects(handoff.startHandoff(admin,{...c,fingerprint:'0'.repeat(64)}),/PITCH_HANDOFF_CHANGED/);
   assert.equal((await db.setup.query('select 1 from pitch_projects where id=$1',[c.target.projectId])).rowCount,0);
   const queued=await handoff.startHandoff(admin,c);
   await workspace.runWorkspaceTask(admin,c.target.projectId,c.taskId);
   await db.setup.query('update building_metrics set net_effective_rent=net_effective_rent+1 where building_id=$1 and record_year=2026 and record_quarter=3',[BUILDINGS[0]]);
   assert.notEqual((await handoff.reviewHandoff(admin,{action:'review_handoff',handoff:input})).fingerprint,review.fingerprint);
   const complete=await handoff.startHandoff(admin,c);
   await assert.rejects(handoff.startHandoff(admin,{...c,target:{...c.target,title:'不同的项目'}}),/PITCH_CONFLICT/);
   assert.equal(complete.state,'completed');
   assert.equal(complete.source_project_id,queued.source_project_id);
   const opened=await workspace.getWorkspace(admin,c.target.projectId);
   assert.equal(opened.project.version,2);
   assert.ok(opened.slides.length>0);
   const generated=await db.rpc(ADMIN,{action:'business_generation',projectId:queued.source_project_id});
   assert.deepEqual(generated.snapshots[0].parameters.buildingIds,[BUILDINGS[0]]);
   const bindings=require('../../../src/lib/pitch/workspace/documentBindings.ts');
   const bound=await bindings.readDocumentBindings(admin,c.target.projectId);
   assert.ok(bound.pages.some(page=>page.objects.some(object=>object.valueOrigin==='business')));
   assert.deepEqual(opened.workspace.context.buildingIds,[BUILDINGS[0]]);
 });
 await check('a submarket Add to Pitch saves exactly one formal quarter and refreshes as a market aggregate', async () => {
   const workspace = require('../../../src/lib/pitch/workspace/workflow.ts');
   const handoff = require('../../../src/lib/pitch/workspace/handoff.ts');
   const bindings = require('../../../src/lib/pitch/workspace/documentBindings.ts');
   const { runPitchDataAdapter } = require('../../../src/lib/pitch/business/adapter.ts');
   const selected = { source: { kind: 'submarket', key: 'CBD' }, period: '2026-Q3' };
   const reviewCommand = { action: 'review_handoff', handoff: selected };
   await assert.rejects(handoff.reviewHandoff(ordinary, reviewCommand), /QUERY_DENIED/);
   const review = await handoff.reviewHandoff(admin, reviewCommand);
   assert.equal(review.status, 'ready');
   assert.equal(review.parameters.templateId, 'quarter-market-summary');
   assert.equal(review.pages[0].blocks[0].columns.length, 2);
   assert.equal(review.pages[0].blocks[0].rows.length, 6);
   assert.doesNotMatch(JSON.stringify(review.pages[0].blocks), /候选覆盖|缺失 \d+、无效/);
   const projectId = randomUUID(), taskId = randomUUID();
   await handoff.startHandoff(admin, { action: 'add_to_pitch', handoff: selected, fingerprint: review.fingerprint, taskId,
     target: { mode: 'create', projectId, title: '隔离季度市场交接', scope, themeId: 'colliers-default-v1', themeVersion: 2 } });
   await workspace.runWorkspaceTask(admin, projectId, taskId);
   assert.equal((await db.rpc(ADMIN, { action: 'workspace_task_status', projectId, taskId })).state, 'completed');
   const initial = await workspace.getWorkspace(admin, projectId);
   const first = initial.slides.find(page => page.content.blocks.some(block => block.kind === 'table'));
   assert.equal(first.content.dataAsOf, '2026-09-30');
   const source = (await bindings.readDocumentBindings(admin, projectId)).pages.find(page => page.id === first.id);
   assert.deepEqual(source.objects[0].query.submarkets, ['CBD']);
   assert.equal(source.objects[0].valueOrigin, 'business');
   assert.ok(source.audit.results.some(result => result.tables.includes('building_metrics')
     && result.notes.some(note => note.includes('未核验')) && result.verification.some(item => item.state === 'database_only')));
   assert.doesNotMatch(JSON.stringify(first.scene), /building_metrics|未经业务数据核验|缺失 \d+、无效/);
   const method = initial.slides.find(page => page.content.blocks.every(block => block.kind === 'paragraph'));
   assert.match(JSON.stringify(method.scene), /有效总面积加权/);
   assert.doesNotMatch(JSON.stringify(method.scene), /获权样本 \d+ 栋|部分数据仅关联/);
   const filtered = await runPitchDataAdapter(admin, { ...review.parameters, aggregateMetrics: ['rent'],
     aggregateFilter: { field: 'netEffectiveRent', operator: 'gt', value: '110' } }, 'zh');
   assert.equal(filtered.results[0].operation, 'aggregate');
   assert.equal(filtered.results[0].parameters.executedPlan.metric, 'rent');
   assert.equal(filtered.results[0].parameters.executedPlan.filter.value, '110');
   assert.equal(filtered.results[0].table.columns.length, 1);
   const refresh = { projectId, expectedVersion: initial.project.version, slideId: first.id, period: { year: 2026, quarter: 2 } };
   const preview = await bindings.previewDataRefresh(admin, { ...refresh, action: 'preview_data_refresh' });
   const updated = await bindings.applyDataRefresh(admin, { ...refresh, action: 'apply_data_refresh', fingerprint: preview.fingerprint });
   assert.equal(updated.slides.find(page => page.id === first.id).content.dataAsOf, '2026-06-30');
   const previous = await workspace.restoreWorkspace(admin, { action: 'restore', projectId,
     expectedVersion: updated.project.version, revision: initial.project.version });
   assert.deepEqual(previous.slides.find(page => page.id === first.id).content, first.content);
 });
 await check('a quarterly research handoff uses the authorized Beijing Grade A cohort and pins the selected edition', async () => {
   const workspace = require('../../../src/lib/pitch/workspace/workflow.ts');
   const handoff = require('../../../src/lib/pitch/workspace/handoff.ts');
   const { workspaceCommandSchema } = require('../../../src/lib/pitch/workspace/protocol.ts');
   const { readDocumentBindings, previewDataRefresh, applyDataRefresh } = require('../../../src/lib/pitch/workspace/documentBindings.ts');
   const marketScope = { ...scope, city: '北京' };
   const ordinaryQuarter = BUILDINGS[0], foreign = BUILDINGS[1], gradeB = BUILDINGS[2], untracked = BUILDINGS[3];
   const members = Array.from({ length: 21 }, () => randomUUID());
   await db.setup.query("update public.buildings set city='北京' where id=any($1::uuid[])", [BUILDINGS]);
   await db.setup.query("update public.buildings set city='上海' where id=$1", [foreign]);
   await db.setup.query("update public.buildings set grade='B' where id=$1", [gradeB]);
   await db.setup.query("update public.buildings set tracking_scope='untracked' where id=$1", [untracked]);
   await db.setup.query(`insert into public.buildings(id,name,submarket,city,grade)
     select id,'合成市场样本 '||n,'CBD','北京','A' from unnest($1::uuid[]) with ordinality sample(id,n)`, [members]);
   await db.setup.query(`insert into public.building_metrics(building_id,record_year,record_quarter,total_area,net_effective_rent,
     vacant_area,is_draft,is_locked,locked_at,locked_by)
     select id,2026,quarter,10000,quarter*100,1000,false,true,now(),$2
     from unnest($1::uuid[]) id cross join (values (2),(3)) periods(quarter)`, [members, ADMIN]);
   await db.setup.query(`insert into private.pitch_grants(user_id,organization_id,region,city,business_line,can_generate,valid_until,granted_by)
     values($1,$2,$3,'北京',$4,true,now()+interval '1 day',$1)`, [ADMIN, scope.organizationId, scope.region, scope.businessLine]);

   const selected = { source: { kind: 'quarterly-research', edition: '2026Q2' } };
   const request = workspaceCommandSchema.parse({ action: 'review_handoff', handoff: selected });
   assert.equal(workspaceCommandSchema.safeParse({ action: 'review_handoff', handoff: { ...selected, period: '2026-Q3' } }).success, false);
   assert.equal(workspaceCommandSchema.safeParse({ action: 'review_handoff', handoff: { source: { ...selected.source, values: [999] } } }).success, false);
   await assert.rejects(handoff.reviewHandoff(ordinary, request), /QUERY_DENIED/);
   const review = await handoff.reviewHandoff(admin, request);
   assert.equal(review.period, '2026-Q2');
   assert.equal(review.binding.dataAsOf, '2026-06-30');
   assert.equal(review.sourceCity, '北京');
   assert.equal(review.parameters.researchScope, 'beijing-office-grade-a');
   assert.match(review.pages[0].title, /北京甲级写字楼/);
   const projectId = randomUUID(), taskId = randomUUID();
   const target = { mode: 'create', projectId, title: '北京甲级写字楼研究选期交接', scope: marketScope,
     themeId: 'colliers-default-v1', themeVersion: 2 };
   const confirm = { action: 'add_to_pitch', handoff: selected, taskId, fingerprint: review.fingerprint, target };
   await assert.rejects(handoff.startHandoff(admin, { ...confirm, target: { ...target, scope } }), /QUERY_DENIED/);
   const queued = await handoff.startHandoff(admin, confirm);
   await workspace.runWorkspaceTask(admin, projectId, taskId);
   assert.equal((await db.rpc(ADMIN, { action: 'workspace_task_status', projectId, taskId })).state, 'completed');
   const generation = await db.rpc(ADMIN, { action: 'business_generation', projectId: queued.source_project_id });
   const [snapshot] = generation.snapshots;
   const result = snapshot.results[0];
   assert.deepEqual(result.parameters.executedPlan.scope.buildingIds, [ordinaryQuarter, ...members].sort());
   assert.deepEqual(result.parameters.executedPlan.period, { year: 2026, quarter: 2 });
   assert.ok(result.sources.every(source => source.entityId === ordinaryQuarter || members.includes(source.entityId)));
   const metrics = result.sources.filter(source => source.table === 'building_metrics');
   assert.ok(metrics.length > 0);
   assert.ok(metrics.every(source => source.period?.year === 2026 && source.period.quarter === 2));

   const opened = await workspace.getWorkspace(admin, projectId);
   const table = opened.slides.find(page => page.content.blocks.some(block => block.kind === 'table'));
   assert.ok(table.scene.elements.some(element => element.kind === 'table'));
   const bindings = await readDocumentBindings(admin, projectId);
   assert.ok(bindings.pages.some(page => page.objects.some(block => block.query?.researchScope === 'beijing-office-grade-a')));
   const append = { ...selected, projectId };
   const reviewAppend = await handoff.reviewHandoff(admin, { action: 'review_handoff', handoff: append });
   await db.setup.query('update public.buildings set city=$1 where id=$2', ['上海', members[0]]);
   await assert.rejects(handoff.startHandoff(admin, { action: 'add_to_pitch', handoff: append, taskId: randomUUID(),
     fingerprint: reviewAppend.fingerprint, target: { mode: 'append', expectedVersion: opened.project.version } }), /PITCH_HANDOFF_CHANGED/);
   await db.setup.query('update public.buildings set city=$1 where id=$2', ['北京', members[0]]);

   const refresh = { projectId, slideId: table.id, expectedVersion: opened.project.version, period: { year: 2026, quarter: 3 } };
   const preview = await previewDataRefresh(admin, { action: 'preview_data_refresh', ...refresh });
   const next = await applyDataRefresh(admin, { action: 'apply_data_refresh', ...refresh, fingerprint: preview.fingerprint });
   assert.equal(next.slides.find(page => page.id === table.id).content.dataAsOf, '2026-09-30');
   const restored = await workspace.restoreWorkspace(admin, { action: 'restore', projectId, expectedVersion: next.project.version,
     revision: opened.project.version });
   assert.deepEqual(restored.slides.find(page => page.id === table.id).content, table.content);

   const limitedReader = randomUUID();
   await db.setup.query("insert into auth.users(id) values($1)", [limitedReader]);
   await db.setup.query("insert into public.user_roles(user_id,role) values($1,'admin')", [limitedReader]);
   await db.setup.query("insert into auth.sessions values($1,$2,now()+interval '1 day')", [sessionFor(limitedReader), limitedReader]);
   await grantQuery(db, limitedReader, { allBuildings: false, buildingIds: [members[1], foreign],
     capabilities: ['query:catalog','query:quarter','export:internal'], fields: ['totalArea','vacantArea','netEffectiveRent'] });
   const limited = await handoff.reviewHandoff(ctx(limitedReader), request);
   assert.notEqual(limited.fingerprint, review.fingerprint);
   const cohort = await db.rpc(limitedReader, { action: 'business_quarterly_research_snapshot',
     period: { year: 2026, quarter: 2 }, permissionRevision: limited.binding.permissionRevision });
   assert.deepEqual(cohort.buildingIds, [members[1]]);
   await assert.rejects(db.asUser(ADMIN, 'select public.pitch_studio_access($1,$2,$3)',
     [ADMIN, sessionFor(ADMIN), { action: 'business_quarterly_research_snapshot' }]), error => error.code === '42501');
   await db.setup.query("delete from public.building_metrics where building_id=any($1::uuid[])", [members]);
   await db.setup.query("delete from public.buildings where id=any($1::uuid[])", [members]);
   await db.setup.query("update public.buildings set city='北京',grade='A',tracking_scope='tracked' where id=any($1::uuid[])", [BUILDINGS]);
 });
 await check('corrected facts within one quarter require fresh evidence and save an isolated edition', async () => {
   const workspace = require('../../../src/lib/pitch/workspace/workflow.ts');
   const { prepareProposalEdition, probeQuarterCorrection, readEditionBaseline } =
     require('../../../src/lib/pitch/workspace/proposal-edition.ts');
   const { startProposalTask, runProposalTask } = require('../../../src/lib/pitch/workspace/proposal-tasks.ts');
   const { captureReviewedQuery } = require('../../../src/lib/pitch-shared/business/document-version.ts');
   const { studioRegistry } = require('../../../src/lib/pitch/data/renderWorkflow.ts');
   const { layoutSlides } = require('../../../src/lib/pitch/layout/engine.ts');
   const { projectContextSchema } = require('../../../src/lib/pitch/workspace/protocol.ts');
   const context = projectContextSchema.parse({ business: 'market-report', language: 'zh', period: '2026-Q3' });
   const root = command([{ mode: 'dynamic', parameters: { ...dynamicFixture, templateId: 'quarter-market-summary', chart: 'table' } }]);
   await workflow.generateBusinessProject(admin, root);
   const base = command([{ mode: 'dynamic', parameters: { ...dynamicFixture, templateId: 'quarter-market-summary', chart: 'table' } }]);
   const sourceId = base.projectId;
   const build = async (ctx, projectId, parentProjectId = root.projectId, expectedParentVersion = 1) => {
     const { input } = await workflow.prepareBusinessProject(ctx, { ...base, projectId, parentProjectId });
     const snapshots = input.snapshots.map(s => ({ ...s, id: 'market-quarter', entityId: scope.city,
       binding: { ...s.binding, disclosure: 'internal' }, results: s.results.map(captureReviewedQuery) }));
     const keys = Object.fromEntries(input.slides.map((slide, i) => [slide.slideId, 'market:' + i]));
     return { ...input, expectedParentVersion, snapshots, proposalContext: context, reviewedSlideKeys: keys, reviewedPlanId: randomUUID() };
   };
   const original = await build(admin, sourceId);
   await db.rpc(ADMIN, original);
   const initial = await workspace.getWorkspace(admin, sourceId);
   const first = initial.slides[0].id;
   const authored = await workspace.saveWorkspace(admin, { action: 'save', projectId: sourceId,
     expectedVersion: initial.project.version, title: initial.project.title, themeId: base.themeId,
     themeVersion: base.themeVersion, context, activeSlide: first,
     pages: initial.slides.map(page => page.id === first ? { id: first, title: '保留人工标题', manualNote: '继续复核样本口径' } : { id: page.id }),
   });
   const identical = await build(admin, randomUUID(), sourceId, authored.project.version);
   assert.notEqual(identical.snapshots[0].results[0].resultId, original.snapshots[0].results[0].resultId);
   assert.equal(await probeQuarterCorrection(admin, authored, identical.snapshots), 'unchanged');
   await assert.rejects(probeQuarterCorrection(ordinary, authored, identical.snapshots), /PITCH_DENIED/);
   await assert.rejects(probeQuarterCorrection(admin, initial, identical.snapshots), /PITCH_CONFLICT/);

   const transient = structuredClone(identical.snapshots);
   transient[0].results[0].parameters.executedPlan.scope.submarkets = ['燕莎'];
   assert.equal(await probeQuarterCorrection(admin, authored, transient), 'scope_changed');
   const sourceVersion = structuredClone(identical.snapshots);
   sourceVersion[0].results[0].sourceFingerprint = 'f'.repeat(64);
   assert.equal(await probeQuarterCorrection(admin, authored, sourceVersion), 'changed');

   const queryEnvelope = structuredClone(identical.snapshots);
   queryEnvelope[0].results[0].parameters = { period: { year: 2026, quarter: 3 }, metric: 'rent',
     scope: { pitchScope: scope.city, buildingIds: BUILDINGS, readAt: '2026-11-27T08:00:00Z' } };
   const stableVersion = async snapshots => (await db.setup.query(
     'select private.pitch_quarter_edition_evidence($1::jsonb) evidence', [JSON.stringify(snapshots)])).rows[0].evidence;
   const savedEnvelope = await stableVersion(queryEnvelope);
   assert.ok(savedEnvelope);
   queryEnvelope[0].results[0].parameters.scope.readAt = '2026-11-27T10:00:00Z';
   assert.deepEqual(await stableVersion(queryEnvelope), savedEnvelope);
   queryEnvelope[0].results[0].parameters.scope.buildingIds = [BUILDINGS[0]];
   assert.notDeepEqual((await stableVersion(queryEnvelope)).intent, savedEnvelope.intent);

   await db.setup.query('update building_metrics set net_effective_rent=net_effective_rent+19 where building_id=$1 and record_year=2026 and record_quarter=3', [BUILDINGS[0]]);
   const prepare = (oldSnapshot, invalidAsset) => async (actor, confirmed, target, assemble) => {
     await assemble();
     const payload = await build(actor, target, sourceId);
     const overlay = await prepareProposalEdition({ current: authored, baseline: await readEditionBaseline(actor, authored),
       nextPeriod: context.period, recipeKeys: payload.reviewedSlideKeys,
       fresh: payload.slides.map(page => ({ id: page.slideId, asset_id: page.assetId, asset_version: page.assetVersion,
         template_id: 'business-content', template_version: 1, content: page.content, scene: page.scene })),
       async render(content, previous) {
         const { theme } = await studioRegistry(actor, previous.themeId, previous.themeVersion);
         const slides = await layoutSlides(content, theme.definition, previous.layoutId, previous.variant);
         return slides[previous.pagination?.index ?? 0];
       } });
     const editionSave = await workspace.commitPayload(actor, { ...authored, project: { ...authored.project, id: target, version: 1 } },
       overlay.pages, overlay.settings, { activeSlide: overlay.activeSlide, context });
     if (invalidAsset) editionSave.slides[0].assetId = randomUUID();
     return { ...payload, snapshots: oldSnapshot ? identical.snapshots : payload.snapshots,
       expectedParentVersion: confirmed.expectedVersion, reviewedPlanId: confirmed.planId, quarterCorrection: true, editionSave };
   };
   const run = async (oldSnapshot, invalidAsset) => {
     const target = randomUUID();
     const confirmation = { projectId: sourceId, expectedVersion: authored.project.version, taskId: randomUUID(),
       planId: randomUUID(), contextFingerprint: '4'.repeat(64), request: { projectId: sourceId, editionMode: 'market-refresh' } };
     await startProposalTask(admin, confirmation, target);
     await runProposalTask(admin, sourceId, confirmation.taskId, prepare(oldSnapshot, invalidAsset));
     return { target, task: await db.rpc(ADMIN, { action: 'workspace_task_status', projectId: sourceId, taskId: confirmation.taskId }) };
   };
   const stale = await run(true, false), invalid = await run(false, true);
   for (const rejected of [stale, invalid]) {
     assert.equal(rejected.task.state, 'failed');
     await assert.rejects(workspace.getWorkspace(admin, rejected.target), /PITCH_DENIED/);
   }
   const applied = await run(false, false);
   assert.equal(applied.task.state, 'completed', JSON.stringify(applied.task));
   const revised = await workspace.getWorkspace(admin, applied.target);
   assert.equal(revised.workspace.context.period, context.period);
   assert.equal(revised.project.parent_project_id, sourceId);
   assert.equal(revised.slides[0].content.title, '保留人工标题');
   assert.equal(revised.workspace.page_settings[revised.slides[0].id].note.text, '继续复核样本口径');
   assert.notDeepEqual(revised.slides[0].content.blocks, authored.slides[0].content.blocks);
   assert.deepEqual((await workspace.getWorkspace(admin, sourceId)).slides, authored.slides);
   const changed = await build(admin, randomUUID(), applied.target);
   assert.equal(await probeQuarterCorrection(admin, revised, changed.snapshots), 'unchanged');
 });
 await check('a named recipient can present frozen quarterly values within their own fields and buildings', async()=>{
   const {getWorkspace,saveWorkspace}=require('../../../src/lib/pitch/workspace/workflow.ts');
   const {renderSharedSlide}=require('../../../src/lib/pitch/workspace/sharing.ts');
   const ownerScope={capabilities:['query:catalog','query:brochure','query:quarter','export:internal'],
     fields:['totalArea','vacantArea','netEffectiveRent','height']};
   const readerScope={capabilities:['query:catalog','query:quarter'],fields:['netEffectiveRent'],allBuildings:false,buildingIds:[BUILDINGS[0]]};
   await db.setup.query("update public.user_roles set role='admin' where user_id=$1",[OWNER]);
   await grantQuery(db,OWNER,ownerScope);
   const metricsScope=[BUILDINGS[0]];
   const metricBefore=(await db.setup.query("select net_effective_rent from building_metrics where building_id=$1 and record_year=2026 and record_quarter=3",metricsScope)).rows[0].net_effective_rent;
   try {
     const c=command([{mode:'dynamic',parameters:{...dynamicFixture,templateId:'building-profile',
       buildingIds:[BUILDINGS[0]],fields:['netEffectiveRent'],chart:'table'}}]);
     await workflow.generateBusinessProject(owner,c);
     const doc=await getWorkspace(owner,c.projectId);
     const table=doc.slides.find(page=>page.content.blocks.some(block=>block.kind==='table'));
     assert.ok(table);
     const request={action:'workspace_share_create',projectId:c.projectId,expectedVersion:doc.project.version,
       shareId:randomUUID(),recipientId:OTHER,slideIds:[table.id]};
     const denied=error=>error.code==='42501';
     await assert.rejects(db.rpc(OWNER,request),denied);
     await db.setup.query("update public.user_roles set role='admin' where user_id=$1",[OTHER]);
     await grantQuery(db,OTHER,{...readerScope,fields:['totalArea']});
     await assert.rejects(db.rpc(OWNER,request),denied);
     await grantQuery(db,OTHER,{...readerScope,buildingIds:[BUILDINGS[1]]});
     await assert.rejects(db.rpc(OWNER,request),denied);
     await grantQuery(db,OTHER,readerScope);
     const share=await db.rpc(OWNER,request);
     assert.deepEqual(share.pageIds,[table.id]);
     assert.deepEqual(await db.rpc(OWNER,request),share);
     const open={action:'workspace_shared_presentation',shareId:share.id};
     const input={shareId:share.id,slideId:table.id};
     const presented=await db.rpc(OTHER,open);
     assert.deepEqual(presented.pages,[{id:table.id,title:table.content.title}]);
     await assert.rejects(db.rpc(ADMIN,open),denied);
     await assert.rejects(getWorkspace(ordinary,c.projectId),/PITCH_DENIED/);
     const opened=await renderSharedSlide(ordinary,input);
     assert.match(opened.svg,/<svg/);
     const {captureReviewedQuery}=require('../../../src/lib/pitch-shared/business/document-version.ts');
     const {layoutSlides}=require('../../../src/lib/pitch/layout/engine.ts');
     const {STUDIO_THEME}=require('../../../src/lib/pitch/design/theme.ts');
     const [formal]=(await db.rpc(OWNER,{action:'business_generation',projectId:c.projectId})).snapshots;
     const [result]=formal.results;
     const archived={id:'reviewed-building',entityId:BUILDINGS[0],dataVersion:formal.dataVersion,dataAsOf:formal.dataAsOf,
       binding:{...formal.binding,dataVersion:formal.dataVersion,dataAsOf:formal.dataAsOf,disclosure:'internal'},
       results:[captureReviewedQuery(result)]};
     const source={id:result.resultId,kind:'record',recordId:result.resultId,label:'已审阅正式楼宇来源',
       version:formal.dataVersion,locator:archived.id+' · '+result.resultId,dataAsOf:formal.dataAsOf};
     const publishReviewed=async evidence=>{
       const projectId=randomUUID(),assetId=randomUUID(),slideId=randomUUID();
       const content={...table.content,sources:[evidence],blocks:table.content.blocks.map(block=>({...block,sourceIds:[evidence.id]}))};
       const [scene]=await layoutSlides(content,STUDIO_THEME,table.scene.layoutId,table.scene.variant);
       await db.rpc(OWNER,{action:'business_generate_commit',projectId,title:'隔离已审阅正式提案',
         themeId:STUDIO_THEME.id,themeVersion:STUDIO_THEME.version,scope,language:'zh',requestKey:digest(Buffer.from(projectId)),
         parentProjectId:c.projectId,expectedParentVersion:doc.project.version,
         reviewedPlanId:randomUUID(),proposalContext:doc.workspace.context,snapshots:[archived],bindings:[],recipes:[],changes:[],
         generated:[{id:assetId,content,sha256:digest(Buffer.from(JSON.stringify(content)))}],
         slides:[{slideId,assetId,assetVersion:1,content,scene}]});
       const version=(await getWorkspace(owner,projectId)).project.version;
       return {action:'workspace_share_create',projectId,expectedVersion:version,shareId:randomUUID(),recipientId:OTHER,slideIds:[slideId]};
     };
     const linked=await publishReviewed(source);
     const linkedShare=await db.rpc(OWNER,linked);
     assert.match((await renderSharedSlide(ordinary,{shareId:linkedShare.id,slideId:linked.slideIds[0]})).svg,/<svg/);
     const unlinked=await publishReviewed({...source,version:'unverified-source-version'});
     await assert.rejects(db.rpc(OWNER,unlinked),denied);
     await db.setup.query("update auth.sessions set not_after=now()-interval '1 second' where id=$1",[sessionFor(OTHER)]);
     try {
       await assert.rejects(db.rpc(OTHER,open),denied);
     } finally {
       await db.setup.query("update auth.sessions set not_after=now()+interval '1 day' where id=$1",[sessionFor(OTHER)]);
     }
     await db.setup.query("update building_metrics set net_effective_rent=net_effective_rent+1 where building_id=$1 and record_year=2026 and record_quarter=3",metricsScope);
     await saveWorkspace(owner,{action:'save',projectId:c.projectId,expectedVersion:doc.project.version,title:'修改后的隔离项目',
       themeId:doc.project.theme_id,themeVersion:doc.project.theme_version,context:doc.workspace.context,
       activeSlide:table.id,pages:doc.slides.map(page=>({id:page.id,title:page.id===table.id?'修改后的隔离页':undefined}))});
     assert.deepEqual(await renderSharedSlide(ordinary,input),opened);
     await db.setup.query("update private.ai_query_grants set enabled=false where user_id=$1",[OTHER]);
     await assert.rejects(db.rpc(OTHER,open),denied);
     await assert.rejects(renderSharedSlide(ordinary,input),/PITCH_DENIED/);
     await grantQuery(db,OTHER,readerScope);
     assert.deepEqual(await renderSharedSlide(ordinary,input),opened);
     await db.setup.query("update private.pitch_grants set enabled=false where user_id=$1",[OWNER]);
     await assert.rejects(db.rpc(OTHER,open),denied);
     await db.setup.query("update private.pitch_grants set enabled=true where user_id=$1",[OWNER]);
     await db.setup.query("update private.ai_query_grants set enabled=false where user_id=$1",[OWNER]);
     await assert.rejects(db.rpc(OTHER,open),denied);
     await grantQuery(db,OWNER,ownerScope);
     await assert.rejects(renderSharedSlide(ordinary,input),/PITCH_DENIED/);
   } finally {
     await db.setup.query("update building_metrics set net_effective_rent=$2 where building_id=$1 and record_year=2026 and record_quarter=3",[...metricsScope,metricBefore]);
     await db.setup.query("update private.pitch_grants set enabled=true where user_id=$1",[OWNER]);
     await db.setup.query("delete from private.ai_query_grants where user_id=any($1::uuid[])",[[OWNER,OTHER]]);
     await db.setup.query("update public.user_roles set role='editor' where user_id=any($1::uuid[])",[[OWNER,OTHER]]);
   }
 });
 await check('dynamic snapshots cannot be client-exported or reused after independent data permission revocation',async()=>{
   const c={action:'export_start',projectId:dynamicProject.projectId,exportId:randomUUID(),audience:'internal',format:'pptx'};await render.prepareRenderExport(admin,c);await render.runRenderExport(admin,c);const file=await render.downloadArtifact(admin,c);await writeFile('tmp/pitch-business-fixtures/隔离正式数据_原生趋势.pptx',file.bytes);const zip=await JSZip.loadAsync(file.bytes);const chart=Object.values(zip.files).find(f=>/^ppt\/charts\/chart\d+\.xml$/.test(f.name));assert.ok(chart);assert.match(await chart.async('string'),/lineChart/);await assert.rejects(render.prepareRenderExport(admin,{...c,exportId:randomUUID(),audience:'client'}),/PITCH_DENIED/);
   const p=await db.rpc(ADMIN,{action:'get_project',projectId:dynamicProject.projectId});
   await assert.rejects(db.rpc(ADMIN,{action:'workspace_share_create',projectId:p.project.id,expectedVersion:p.project.version,
     shareId:randomUUID(),recipientId:OTHER}),error=>error.code==='42501');
   await db.setup.query('update private.ai_query_grants set enabled=false where user_id=$1',[ADMIN]);await assert.rejects(render.downloadArtifact(admin,c),/PITCH_DENIED/);assert.equal((await db.asUser(ADMIN,'select * from pitch_business_generations where project_id=$1',[dynamicProject.projectId])).rowCount,0);await assert.rejects(db.rpc(ADMIN,{action:'get_asset',assetId:p.slides[0].asset_id}),e=>e.code==='42501');
   await assert.rejects(render.previewPage(admin,{action:'preview',projectId:visualProject,page:0}),/QUERY_DENIED/);
 });
 await check('an unavailable data source and unauthorized history both fail without generated pages',async()=>{
  await assert.rejects(workflow.generateBusinessProject(admin,command([{mode:'dynamic',parameters:{...dynamicFixture,templateId:'lease-area-distribution'}}])),/PITCH_DATA_UNAVAILABLE/);
  const parameters={...dynamicFixture,templateId:'stacking-plan',buildingIds:[BUILDINGS[0]],targetBuildingId:BUILDINGS[0]};
  await assert.rejects(workflow.generateBusinessProject(ordinary,command([{mode:'dynamic',parameters}])),/QUERY_DENIED/);
 });
 await check('actual lease adapter requires independent grants, keeps protected customers out and denies old export after revocation',async()=>{
  const ddl=await readFile(new URL('../lease-expiry/fixture.sql',import.meta.url),'utf8');await db.setup.query(ddl.slice(ddl.indexOf('create table public.lease_transactions('),ddl.indexOf('create table public.lease_transactions_history(')));
  await db.setup.query('alter table public.lease_transactions alter column submitter_id type varchar using submitter_id::text');await installLeaseResearchFixture(db.setup);await seedLeaseResearch(db.setup,BUILDINGS);await grantQuery(db,ADMIN,{capabilities:['query:catalog','query:brochure','query:quarter','export:internal'],fields:['totalArea','vacantArea','netEffectiveRent']});
  const workspace=require('../../../src/lib/pitch/workspace/workflow.ts');
  const handoff=require('../../../src/lib/pitch/workspace/handoff.ts');
  const { workspaceCommandSchema }=require('../../../src/lib/pitch/workspace/protocol.ts');
  const leaseInput={source:{kind:'lease-search',dataset:'combined',from:dynamicFixture.from,to:dynamicFixture.to,
    buildingIds:[],submarkets:dynamicFixture.submarkets,view:'transactions'},language:'zh'};
  const leaseReviewCommand=workspaceCommandSchema.parse({action:'review_handoff',handoff:leaseInput});
  assert.equal(workspaceCommandSchema.safeParse({action:'review_handoff',handoff:{...leaseInput,
    source:{...leaseInput.source,to:'2020-01-01'}}}).success,false);
  assert.equal(workspaceCommandSchema.safeParse({action:'review_handoff',handoff:{...leaseInput,
    source:{...leaseInput.source,rows:[{area:123}]}}}).success,false);
  await assert.rejects(handoff.reviewHandoff(admin,leaseReviewCommand),/QUERY_DENIED/);
  const input=command([{mode:'dynamic',parameters:{...dynamicFixture,templateId:'lease-industry-distribution',chart:'bar',measure:'area'}}]);await assert.rejects(workflow.generateBusinessProject(admin,input),/QUERY_DENIED/);await grantLeaseResearch(db.setup,ADMIN);await workflow.generateBusinessProject(admin,input);const details=await workflow.generateBusinessProject(admin,command([{mode:'dynamic',parameters:{...dynamicFixture,templateId:'lease-representatives',chart:'table'}}]));assert.ok(details.pages);
  const receipt=await db.rpc(ADMIN,{action:'business_generation',projectId:input.projectId});assert.equal(receipt.snapshots[0].binding.domain,'lease');assert.ok(receipt.snapshots[0].content.some(c=>c.blocks.some(b=>b.kind==='chart')));assert.doesNotMatch(JSON.stringify(receipt),/合成保密客户/);
  const current=await workspace.getWorkspace(admin,input.projectId);
  const appendHandoff={...leaseReviewCommand.handoff,projectId:input.projectId};
  const preview=await handoff.reviewHandoff(admin,{action:'review_handoff',handoff:appendHandoff});
  assert.equal(preview.binding.domain,'lease');
  assert.equal(preview.period,'');
  assert.equal(preview.parameters.from,leaseInput.source.from);
  assert.deepEqual(preview.parameters.submarkets,leaseInput.source.submarkets);
  assert.doesNotMatch(JSON.stringify(preview.pages),/合成保密客户/);
  const append=workspaceCommandSchema.parse({action:'add_to_pitch',handoff:appendHandoff,taskId:randomUUID(),
    target:{mode:'append',expectedVersion:current.project.version},fingerprint:preview.fingerprint});
  const queued=await handoff.startHandoff(admin,append);
  await workspace.runWorkspaceTask(admin,input.projectId,append.taskId);
  const saved=await workspace.getWorkspace(admin,input.projectId);
  assert.equal(saved.project.version,current.project.version+1);
  assert.ok(saved.slides.length>current.slides.length);
  const appendedReceipt=await db.rpc(ADMIN,{action:'business_generation',projectId:queued.source_project_id});
  assert.equal(appendedReceipt.snapshots[0].binding.domain,'lease');
  assert.deepEqual(appendedReceipt.snapshots[0].plans[0].submarkets,leaseInput.source.submarkets);
  assert.doesNotMatch(JSON.stringify(appendedReceipt),/合成保密客户/);
  const exp={action:'export_start',projectId:input.projectId,exportId:randomUUID(),audience:'internal',format:'pptx'};await render.prepareRenderExport(admin,exp);await render.runRenderExport(admin,exp);assert.ok((await render.downloadArtifact(admin,exp)).bytes.length>1000);
  const mixedSources=command([
    {mode:'dynamic',title:'单楼正式季度指标',parameters:{...dynamicFixture,templateId:'building-profile',
      buildingIds:[BUILDINGS[0]],fields:['netEffectiveRent'],chart:'table'}},
    {...input.parts[0],title:'独立租赁分析'},
  ]);
  await workflow.generateBusinessProject(admin,mixedSources);
  const mixedDoc=await workspace.getWorkspace(admin,mixedSources.projectId);
  const quarterly=mixedDoc.slides.find(page=>page.content.title==='单楼正式季度指标'&&page.content.blocks.some(block=>block.kind==='table'));
  const leases=mixedDoc.slides.find(page=>page.content.title==='独立租赁分析');
  assert.ok(quarterly&&leases);
  await db.setup.query("update public.user_roles set role='admin' where user_id=$1",[OTHER]);
  await grantQuery(db,OTHER,{capabilities:['query:catalog','query:quarter'],fields:['netEffectiveRent'],allBuildings:false,buildingIds:[BUILDINGS[0]]});
  try {
    const base={action:'workspace_share_create',projectId:mixedDoc.project.id,expectedVersion:mixedDoc.project.version,
      shareId:randomUUID(),recipientId:OTHER};
    await assert.rejects(db.rpc(ADMIN,{...base,slideIds:[quarterly.id,leases.id]}),error=>error.code==='42501');
    const selection=await db.rpc(ADMIN,{...base,slideIds:[quarterly.id]});
    assert.deepEqual((await db.rpc(OTHER,{action:'workspace_shared_presentation',shareId:selection.id})).pages.map(page=>page.id),[quarterly.id]);
    await assert.rejects(db.rpc(OTHER,{action:'workspace_shared_slide',shareId:selection.id,slideId:leases.id}),error=>error.code==='42501');
  } finally {
    await db.setup.query("delete from private.ai_query_grants where user_id=$1",[OTHER]);
    await db.setup.query("update public.user_roles set role='editor' where user_id=$1",[OTHER]);
  }
  await db.setup.query('update private.ai_lease_research_grants set enabled=false where user_id=$1',[ADMIN]);await assert.rejects(render.downloadArtifact(admin,exp),/PITCH_DENIED/);
  await assert.rejects(handoff.startHandoff(admin,append),/PITCH_DENIED/);
 });
 await check('a separately confirmed English asset renders using the same business templates',async()=>{
  const id=await asset('corporate',9,owner,'en');const input={...command([staticPart('corporate-overview',[id])]),language:'en'};const r=await workflow.generateBusinessProject(ordinary,input);assert.ok(r.pages);const p=await db.rpc(OTHER,{action:'get_project',projectId:input.projectId});assert.equal(p.slides[0].content.locale,'en');
 });
 await check('published research receipts still require the original independent export grant and revision', async () => {
   const migration = await readFile(new URL('../../migrations/20261121142158_ai_business_research.sql', import.meta.url), 'utf8');
   const grantTable = migration.slice(migration.indexOf('create table private.ai_business_research_grants'), migration.indexOf('-- Fixed evidence envelope'));
   assert.ok(grantTable.includes('ai_business_research_changes'));
   await db.setup.query(grantTable);
   await db.setup.query(`insert into private.ai_business_research_grants(user_id, enabled, valid_until, modules, allow_export, change_reference)
     values($1,true,now()+interval '1 day',array['submarket'],true,'isolated proposal test')`, [ADMIN]);
   const { rows: [{ revision }] } = await db.setup.query(`select encode(sha256(convert_to(jsonb_build_array(
     public.ai_query_authority($1,$1,$2)->>'permission_revision',to_jsonb(g))::text,'UTF8')),'hex') revision
     from private.ai_business_research_grants g where g.user_id=$1`, [ADMIN,sessionFor(ADMIN)]);
   const source = { domain: 'business', permissionRevision: revision, policyVersion: 'business-research/1' };
   const allowed = async binding => (await db.setup.query('select private.pitch_business_data_allowed($1,$2,$3::jsonb) allowed',
     [ADMIN,sessionFor(ADMIN),JSON.stringify([{ binding }])])).rows[0].allowed;
   assert.equal(await allowed(source), true);
   assert.equal(await allowed({ ...source, permissionRevision: 'different' }), false);
   await db.setup.query('update private.ai_business_research_grants set allow_export=false where user_id=$1',[ADMIN]);
   assert.equal(await allowed(source), false);
 });
 await check('inventory requires independent live authority and reads only eligible dated owner rows in catalog scope', async () => {
   await installPitchInventoryFixture(db);
   const eligible = await insertPitchInventoryBuilding(db, scope.city);
   const otherCity = await insertPitchInventoryBuilding(db, '上海');
   const otherMarket = await insertPitchInventoryBuilding(db, scope.city, '燕莎');
   const inactive = await insertPitchInventoryBuilding(db, scope.city);
   await db.setup.query('update public.buildings set is_active=false where id=$1', [inactive]);
   const superseded = await insertPitchInventoryMaterial(db, eligible, { ageDays: 4 });
   const current = await insertPitchInventoryMaterial(db, eligible, { ageDays: 1 });
   await insertPitchInventoryMaterial(db, eligible, { status: 'pending' });
   await insertPitchInventoryMaterial(db, eligible, { series: 'unconfirmed_date', dateConfirmed: false });
   await insertPitchInventoryMaterial(db, eligible, { series: 'received_only', asOf: false });
   const { rows: [dates] } = await db.setup.query(`select today::text, (today-3)::text prior, (today+1)::text future
     from (select (statement_timestamp() at time zone 'Asia/Shanghai')::date today) d`);
   const datedRow = { floor_unit: '10B', area_sqm: 650, availability_status: '空置' };
   await insertPitchInventoryMaterial(db, eligible, { series: 'undated_row', details: [
     { ...datedRow, timing: null },
     { ...datedRow, timing: { as_of: null, confirmed: null } },
     { ...datedRow, timing: { as_of: { value: dates.future, evidence: '隔离未到生效日' }, confirmed: null } },
   ] });
   await insertPitchInventoryMaterial(db, eligible, { series: 'stale', ageDays: 40 });
   await insertPitchInventoryMaterial(db, eligible, { series: 'archived', ageDays: 3 });
   await insertPitchInventoryMaterial(db, eligible, { series: 'archived', ageDays: 1, status: 'archived' });
   for (const building of [otherCity, otherMarket, inactive]) await insertPitchInventoryMaterial(db, building);
   const input = { action: 'proposal_inventory_read', scope, buildingIds: [eligible, otherCity, otherMarket, inactive] };
   await grantQuery(db, ADMIN, { capabilities: ['query:catalog', 'export:internal'], allSubmarkets: false, submarkets: ['CBD'] });
   assert.deepEqual((await db.rpc(ADMIN, input)).rows, []);
   await grantPitchInventory(db, OTHER);
   assert.deepEqual((await db.rpc(OTHER, input)).rows, []);
   await grantPitchInventory(db);
   await assert.rejects(db.asUser(ADMIN, 'select public.pitch_studio_access($1,$2,$3)', [ADMIN, sessionFor(ADMIN), input]),
     error => error.code === '42501');
   await db.setup.query('set role service_role');
   try {
     await assert.rejects(db.setup.query('select public.pitch_studio_access($1,$2,$3)', [ADMIN, sessionFor(OTHER), input]),
       error => error.code === '42501');
   } finally { await db.setup.query('reset role'); }
   await assert.rejects(db.rpc(ADMIN, { ...input, scope: { ...scope, region: 'ungranted' } }), error => error.code === '42501');
   const data = await db.rpc(ADMIN, input);
   assert.match(data.permissionRevision, /^[a-f0-9]{64}$/);
   assert.match(data.observedOn, /^\d{4}-\d{2}-\d{2}$/);
   assert.deepEqual(data.rows.map(row => [row.buildingId, row.materialId, row.rowIndex]), [[eligible, current, 1]]);
   assert.doesNotMatch(JSON.stringify(data), new RegExp(superseded + '|storage_path|synthetic.pdf|隔离资料收到日期'));
   assert.equal(data.rows[0].managementFee, 0);
   // Earlier tests intentionally rotate the quarterly grant behind this project.
   await assert.rejects(db.rpc(ADMIN, { ...input, projectId: dynamicProject.projectId }), error => error.code === '42501');
   const projectId = randomUUID();
   await db.rpc(ADMIN, { action: 'workspace_create', projectId, title: '隔离销控核对', scope,
     themeId: 'colliers-default-v1', themeVersion: 2,
     context: { business: 'occupier', language: 'zh', client: '', buildingIds: [eligible], period: '2026-Q3', notes: '' } });
   assert.deepEqual(await db.rpc(ADMIN, { ...input, projectId }), data);
   await assert.rejects(db.rpc(OTHER, { ...input, projectId }), error => error.code === '42501');
   const latestConfirmation = await insertPitchInventoryMaterial(db, eligible, { series: 'latest_confirmation', details: [
     { ...datedRow, timing: { as_of: { value: dates.prior, evidence: '隔离较早截至日' },
       confirmed: { value: dates.today, evidence: '隔离业主核验日期' } } },
     { ...datedRow, timing: { as_of: { value: dates.future, evidence: '隔离未到生效日' },
       confirmed: { value: dates.prior, evidence: '隔离较早确认日期' } } },
   ] });
   assert.deepEqual((await db.rpc(ADMIN, input)).rows.filter(row => row.materialId === latestConfirmation)
     .map(row => row.dataAsOf), [dates.today, dates.prior]);
   const leasingArrangements = await insertPitchInventoryMaterial(db, eligible, { series: 'leasing_arrangements', details: [
     { ...datedRow, inventory_relation: { kind: 'component', group_key: 'A-10' } },
     { ...datedRow, floor_unit: '10层组合', delivery_condition: '精装修交付',
       inventory_relation: { kind: 'combined_option', group_key: 'A-10' } },
     { ...datedRow, inventory_relation: { kind: 'component', group_key: ' ' } },
     datedRow,
   ] });
   const annotated = await db.rpc(ADMIN, input);
   const rows = annotated.rows.filter(row => row.materialId === leasingArrangements);
   assert.deepEqual(rows.map(row => [row.inventoryRelation, row.deliveryCondition]), [
     [{ kind: 'component', groupKey: 'A-10' }, null],
     [{ kind: 'combined_option', groupKey: 'A-10' }, '精装修交付'],
     [{ kind: 'unverified' }, null],
     [null, null],
   ]);
   const { rows: [{ legacy }] } = await db.setup.query(`select private.pitch_inventory_read_before_relations($1,$2,$3) legacy`,
     [ADMIN, sessionFor(ADMIN), input]);
   assert.equal(annotated.permissionRevision, legacy.permissionRevision);
   assert.deepEqual(annotated.rows.map(row => Object.fromEntries(Object.entries(row)
     .filter(([key]) => key !== 'inventoryRelation' && key !== 'deliveryCondition'))), legacy.rows);
   for (const role of ['anon', 'authenticated', 'service_role']) {
     const { rows } = await db.setup.query(`select has_function_privilege($1::name, entry, 'EXECUTE') allowed from unnest($2::text[]) entry`,
       [role, ['private.pitch_inventory_read(uuid,uuid,jsonb)', 'private.pitch_inventory_read_before_relations(uuid,uuid,jsonb)']]);
     assert.ok(rows.every(row => !row.allowed));
   }
   await db.setup.query('update private.ai_query_grants set building_ids=$2,all_buildings=false where user_id=$1', [ADMIN, [otherCity]]);
   assert.deepEqual((await db.rpc(ADMIN, input)).rows, []);
   await db.setup.query('update private.pitch_proposal_inventory_grants set enabled=false where user_id in ($1,$2)', [ADMIN, OTHER]);
   assert.deepEqual((await db.rpc(ADMIN, input)).rows, []);
 });
 console.log(`PASS ${count} business asset/template/real quarterly PostgreSQL closure groups; isolated synthetic data only`);
}finally{await db.close();}
