import { createJiti } from 'jiti';
import { resolve } from 'node:path';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { randomUUID, createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import JSZip from 'jszip';
import {PDFDocument} from 'pdf-lib';
import XLSX from 'xlsx';
import {JSDOM} from 'jsdom';

const dir = '/tmp/colliers-overhaul-state/phase4b-evidence';
mkdirSync(dir,{recursive:true});
const save = (file, data) => writeFileSync(dir + '/' + file + '.json', JSON.stringify(data,null,2));
// Route boundary only. The application handles the request schema, page generation and chained source receipts.
process.env.SUPABASE_SECRET_KEY = randomUUID();
const boundary = dir + '/isolated-pitch-http.cjs';
writeFileSync(boundary, `module.exports = {
  withPitchRequest: handler => handler,
  pitchWriting: () => undefined,
  pitchJson: (body, status=200) => Response.json(body,{status}),
};`);
const load = createJiti(import.meta.url,{fsCache:false, alias:{'@/src/lib/pitch-v2/http':boundary,'@':resolve('.'),'server-only':resolve('node_modules/next/dist/compiled/server-only/empty.js')}});
const lib = name => load(resolve('src/lib/pitch-v2/'+name+'.ts'));
const {createPitchDraftCloud,draftSaveSchema} = lib('draft-cloud');
const {unpackDraft} = lib('draft-packing');
const {readPitchBriefDocument} = lib('brief-files');
const {planPitchOutline} = lib('planner');
const {POST} = load(resolve('src/app/api/intelligence/pitch/v2/generate-slide/route.ts'));
const {plannedSlideRequest,runPerSlide} = lib('per-slide-runner');
const {pitchSlideImageUrls,pitchMediaIdentity} = lib('image-source');
const {DAYS_PER_RENT_MONTH} = lib('cost-model');
const {planRequestSchema} = lib('outline-types');
const snapshot = JSON.parse(readFileSync(process.env.PITCH_BUILDING_SNAPSHOT ?? '../tmp/2026Q3_最新源数据.json'));
const {pack} = JSON.parse(readFileSync('private/quarterly-research/source/2026Q3/季度内容包/q3.json'));
const photoPath = process.env.PITCH_CITIC_PHOTO ?? dir+'/citic.jpg';
const original = 'https://upload.wikimedia.org/wikipedia/commons/b/ba/China_Zun_in_2020_%28cropped%29.jpg';
if (!existsSync(photoPath)) {
  const response = await fetch(original,{signal:AbortSignal.timeout(45000)});
  assert.equal(response.status,200,'Provide an offline copy of the referenced image via PITCH_CITIC_PHOTO');
  writeFileSync(dir+'/citic.jpg',new Uint8Array(await response.arrayBuffer()));
}
const photo = await sharp(existsSync(photoPath)?photoPath:dir+'/citic.jpg').rotate().resize({height:1200}).webp({quality:82}).toBuffer();
const photoSrc = 'data:image/webp;base64,'+photo.toString('base64');
const buildings = ['中信大厦','环球金融中心','世纪财富中心西塔'].map(name => {
  const {id,grade,submarket} = snapshot.buildings.find(row => row.name === name);
  const row = snapshot.submissions.find(row => row.building_id === id && +row.record_year===2026 && +row.record_quarter===3);
  assert(row && row.asking_rent && row.management_fee);
  return {id,name,grade,submarket,quarterLabel:'2026-Q3',effectiveRent:row.net_effective_rent, managementFee:row.management_fee,
    rentPerSqmDay:row.asking_rent / DAYS_PER_RENT_MONTH,totalArea:row.total_area,vacantArea:row.vacant_area,vacancyRate:row.vacancy_rate / 100,
    ...(name==='中信大厦' && {photoSrc})};
});
const series = ['CBD','全市'].map(name => {
  const rows = [...pack.prior_disclosed, ...pack.metrics].filter(row=>row.area===name && row.rent).sort((a,b)=>a.period.localeCompare(b.period));
  return {name,metric:'rent',categories:rows.map(row=>row.period.replace('Q','-Q')),values:rows.map(row=>Number(row.rent))};
});
const ports = {
  readBuildingPhotos:async ids=>ids.includes(buildings[0].id)?[{buildingId:buildings[0].id,buildingName:'中信大厦',caption:'北京中信大厦',dataUrl:photoSrc}]:[],
  searchBuildings:async query => buildings.filter(row=>(!query.buildingIds || query.buildingIds.includes(row.id)) && (!query.keyword || row.name.includes(query.keyword))),
  getMarketTrends:async()=>({quarterLabel:'2026-Q3',series,headlineMetrics:[],sourceNote:'高力国际北京甲级写字楼季度研究'}),
  searchBrochureHighlights:async()=>[],readTopic:async()=>undefined,readAiReference:async()=>undefined,
};
const prompt = '北京 CBD 办公选址提案，面积 2,000 平方米，租期 36 个月。对比中信大厦、环球金融中心和世纪财富中心西塔，分析季度租金走势、全租期成本和楼宇特点。';
const input = {prompt,commercialSources:true,scenario:'site-selection',authoring:'guided',language:'zh',themeId:'colliers-official',pageCount:12,pinnedBuildingIds:buildings.map(row=>row.id)};
const report = {mode:'生产规划函数及逐页 POST 路由，本机进程内独立请求。隔离鉴权和数据端口，真实云客户端写入、回读隔离存储。',liveModel:false,liveCloud:false,
  sources:{market:pack.source_version,building:'北京 2026Q3 本地收数快照，报价按月转日',photo:'https://commons.wikimedia.org/wiki/File:China_Zun_in_2020_(cropped).jpg',
    photoSha256:createHash('sha256').update(photo).digest('hex')},cases:[]};
// Exercise the real cloud client, compression, revision check and decoding without writing a user's draft.
const originalFetch = globalThis.fetch;
const organizationId = 'verification';
const cloud = createPitchDraftCloud('verification',async()=>({}));
const rows = new Map();
async function transport(url, options) {
  const parsed = new URL(url,'http://localhost');
  assert.equal(parsed.pathname,'/api/intelligence/pitch/v2/drafts');
  if (options.method === 'GET') return Response.json({organizationId,item:rows.get(parsed.searchParams.get('id'))});
  assert.equal(options.method,'PUT');
  const body = JSON.parse(options.body);
  const {id,revision} = draftSaveSchema.parse({...body,draft:await unpackDraft(body.draft)});
  assert.equal(revision,rows.get(id)?.revision??0);
  rows.set(id,{draft_id:id,updated_at:new Date().toISOString(),payload:body.draft,revision:revision+1});
  return Response.json({id,revision:revision+1});
}
async function generate(name, request) {
  const plan = await planPitchOutline(planRequestSchema.parse(request),ports);
  const calls = [], writes = [];
  const pages = [];
  const deck = await runPerSlide({plan, signal:new AbortController().signal,generate:async raw => {
    const {index,pageId,prior} = plannedSlideRequest.parse(JSON.parse(JSON.stringify(raw)));
    assert.equal(index,writes.length);
    const start = performance.now();
    const endpoint = '/api/intelligence/pitch/v2/generate-slide';
    const response = await POST({request:new Request('http://localhost'+endpoint,{
      method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(raw),
    }),ports:()=>ports, actor:{actorId:'verification'}});
    assert.equal(response.status,200);
    const result = await response.json();
    const [page] = result.slides;
    calls.push({index,pageId,http:response.status,priorPages:prior?.slideIds.length??0,signed:!!result.sourceReceipt,kind:page.kind,title:page.title,status:page.generationStatus ?? 'completed', elapsedMs:Math.round(performance.now()-start),error:page.failureMessage});
    pages.push(result);
    return result;
  },checkpoint:async (partial,index)=>{
    const draft = {id:name, title:partial.title, prompt:request.prompt, step:'deck',scenario:plan.scenario,
      plan, generatedFrom:plan, deck:partial, updatedAt:Date.now(),slideCount:index+1};
    globalThis.fetch = transport;
    try {
      const receipt = await cloud.write({id:name,organizationId,operationId:randomUUID(),revision:index,draft});
      assert.equal(receipt.revision,index+1,JSON.stringify(receipt));
      const copy = await cloud.read(name,organizationId);
      assert.equal(copy.revision,receipt.revision);
      assert.deepEqual(copy.payload.deck.slides.map(p=>p.id),partial.slides.map(p=>p.id));
      assert.equal(copy.payload.deck.slides.length,index+1);
      writes.push({revision:copy.revision,readBackPages:copy.payload.deck.slides.length});
    } finally { globalThis.fetch = originalFetch; }
  }});
  const urls = deck.slides.flatMap(pitchSlideImageUrls).map(pitchMediaIdentity);
  const properties = deck.slides.filter(row=>row.kind==='spotlight').map(row=>({building:row.buildingName,variant:row.variant,
    hasPhoto:!!row.image,matched:row.image ? row.image.src===photoSrc && row.buildingName==='中信大厦':row.variant==='data-only'}));
  const result = {name,requests:calls,checkpoints:writes,properties,images:urls.length,duplicates:urls.length-new Set(urls).size,
    timeouts:calls.filter(x=>/超时|timed out/i.test(x.error)).length,failed:calls.filter(x=>x.status==='failed').length,
    banned:JSON.stringify(deck.slides).match(/数据待核验|带看核验|形成取舍/g)??[]};
  report.cases.push(result);
  save('deck-e2e-report',report);
  save(name,{request,plan,deck,pages});
  console.log(name,calls.map(r=>r.kind),result.failed,result.banned,properties);
}
await generate('beijing',input);
await generate('english',{...input,language:'en',prompt:'Compare Beijing CBD offices for a multinational headquarters. We need 2,000 sqm for 36 months. Present rent trends, total lease costs and a shortlist to our CFO in English.'});
await generate('wechat',{...input,prompt:'李经理 2026-12-14 17:30\n北京CBD选址，租期36个月\n[图片]\n[17:31] 小陈：总部要2000平，比较三栋楼的租金和物业费。'});
await generate('short',{authoring:'guided',scenario:'site-selection',pageCount:8,prompt:'做一份北京办公选址提案。',commercialSources:true});

const word = new JSZip(), excel = XLSX.utils.book_new(), pdf = await PDFDocument.create();
const paragraphs = [];
for(let i=1;i<=30;i++) {
  const line = 'Section '+i+' Beijing CBD office search. Area 2000 sqm. Term 36 months. Compare rent, vacancy and fees.';
  paragraphs.push('<w:p><w:r>'+(i===1?'':'<w:br w:type="page"/>')+'<w:t>'+line+'</w:t></w:r></w:p>');
  XLSX.utils.book_append_sheet(excel,XLSX.utils.aoa_to_sheet([['Section','Brief'],[i,line]]),'Section '+i);
  pdf.addPage().drawText(line,{x:32,y:740,size:10});
}
word.file('[Content_Types].xml','<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>');
word.file('_rels/.rels','<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>');
word.file('word/document.xml','<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>'+paragraphs.join('')+'</w:body></w:document>');
const docs = {docx:await word.generateAsync({type:'nodebuffer'}),pdf:await pdf.save(),xlsx:XLSX.write(excel,{bookType:'xlsx',type:'buffer'})};
globalThis.DOMParser = new JSDOM().window.DOMParser;
report.documents = [];
const materials = [];
for (const [ext,content] of Object.entries(docs)) {
  const name = 'brief-30.'+ext;
  writeFileSync(dir+'/'+name,content);
  const {text,truncated} = await readPitchBriefDocument(new File([content],name));
  const found = new Set([...text.matchAll(/Section (\d+) Beijing/g)].map(m=>m[1]));
  report.documents.push({name,bytes:content.length,characters:text.length,sections:found.size,truncated});
  save('deck-e2e-report',report);
  assert.equal(found.size,30,name+' '+text.slice(0,240));
  materials.push({name,text});
}
await generate('documents',{...input,intake:{materials,answers:[]}});
for (const item of report.cases) {
  assert.equal(item.requests.length,item.name==='short'?8:12,item.name);
  assert.equal(item.checkpoints.length,item.requests.length);
  assert.equal(item.failed+item.timeouts+item.duplicates+item.banned.length,0,item.name);
  assert(item.properties.every(p=>p.matched));
  assert(item.requests.some(p=>p.signed));
}
assert.deepEqual(report.cases[0].properties.map(p=>p.hasPhoto),[true,false,false]);
report.passed = true;
save('deck-e2e-report',report);
