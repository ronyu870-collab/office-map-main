import { aiBusiness } from './aiBusiness.mjs'
import { randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'
import { read, section } from './fixture.mjs'

export async function mediaLedger({ query, value, login, actor, viewer, owner }) {
  await query('reset role')
  await query(`create schema storage;
    create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
    alter table buildings add column if not exists merged_into_id uuid;
    alter table future_supplies add column if not exists building_id uuid unique references buildings(id);`)
  for (const prefix of ['20260910160000','20261030025403','20261030080736','20261105073001','20261105153236']) await query(await read(prefix))
  const ai = await read('20261121154026')
  await query(section(ai,'create table private.ai_document_indexes','create function private.ai_knowledge_access'))
  await query('create table private.ai_knowledge_grants(enabled boolean,valid_until timestamptz,document_ids uuid[])')
  await query(section(await read('20261215060000'),'drop trigger if exists ai_document_source_changed','-- Never accept a role'))
  const unified = await read('20261215060000')
  await query(section(unified,'create or replace function private.unified_source_revision','-- Recompute both old signatures'))
  await query(section(unified,'create or replace function private.unified_data_authority','-- Organization is a data boundary'))
  await query(section(unified,'create or replace function private.ai_hybrid_authority','create or replace function private.ai_hybrid_live_documents'))
  await query(section(unified,'create or replace function private.ai_knowledge_access','create or replace function private.ai_business_research_snapshot'))
  await query(await read('20261215080000'))
  const migration = await read('20261215123000')
  await query(migration)
  await query(migration)
  const save = (action, input) => value('select admin_save_building_v1($1,$2)',[action,input])
  const buildings = async (pipeline=false) => (await value('select admin_buildings_read_v1($1)',[pipeline])).buildings
  const ledger = async id => (await value('select admin_ledger_read_v1(null,$1)',[id])).items[0]
  const write = (action,id,data) => value('select admin_ledger_write_v1($1,$2,$3)',[action,id,data])
  const cover = (b,id) => value('select set_building_cover_photo_v1($1,$2)',[b,id])
  const original = randomUUID(), future = randomUUID(), entering = randomUUID()
  await query(`insert into buildings(id,name,grade,submarket,project_type) values($1,'原有','A','测试商圈','stock'),
    ($2,'未来','B','别处','future'),($3,'待加入','B','别处','entering')`,[original,future,entering])
  const linked=randomUUID(), unrelated=randomUUID()
  await query(`insert into future_supplies(id,name,building_id,location_lng,location_lat)
    values($1,'未来',$2,116,39),($3,'未来',null,116,39)`,[linked,future,unrelated])
  for (const user of [viewer,owner]) {
    await login(user)
    for (const op of [()=>buildings(),()=>buildings(true),()=>save('create',{}),()=>cover(original,randomUUID()),
      ()=>ledger(original),()=>write('access',original,{})]) await assert.rejects(op(),{code:'42501'})
  }
  await login(actor)
  const group = { grade:'A', submarket:'测试商圈', assignee_id:owner }
  const create = { ...group, name:'新增', former_names:['原名'], address:'一号路', city:'北京',location_lng:116.2,location_lat:39.8,parking_total:122 }
  await assert.rejects(save('create',{...create,assignee_id:viewer}),/INVALID_OWNER/)
  const {id,sort_order} = await save('create',create)
  assert.equal(sort_order,2)
  const row = (await buildings()).find(b=>b.id===id)
  assert.deepEqual([row.address,row.parking_total,row.location_lat,row.former_names],['一号路',122,39.8,['原名']])
  const edit = { ...create, id, revision:row.revision, brochure_revision:row.brochure_revision, parking_total:130 }
  await save('edit',edit)
  await assert.rejects(save('edit',edit),/STALE_BUILDING/)
  for (const [target,n] of [[future,3],[entering,4]]) {
    const revision = (await buildings(true)).find(b=>b.id===target).revision
    assert.equal((await save('promote',{...group,id:target,revision})).sort_order,n)
    await assert.rejects(save('promote',{...group,id:target,revision}),/STALE_BUILDING/)
  }
  const futureList=await value("select project_assignment_snapshot_v1('future',2026,4)")
  assert.equal(futureList.projects.some(p=>p.id===linked),false)
  assert.equal(futureList.projects.some(p=>p.id===unrelated),true)
  const snapshot=await value("select project_assignment_snapshot_v1('stock',null,null)")
  for (const target of [id, future, entering]) assert.deepEqual(snapshot.projects.find(b=>b.id===target).owners,[owner])
  console.log('PASS 2.3 stock creation, invalid-owner rollback, stale edit, both conversions at tail and reporting assignments')
  const [a,b] = [randomUUID(),randomUUID()]
  const photo = (pid,file) => value('select admin_building_photo_v1($1,$2,$3)',[id,pid,file])
  for (const pid of [a,b]) {
    await photo(pid,{url:'https://images.example.com/'+pid,caption:'外观',width:50,height:50,size:600,sha256:'a'.repeat(64),
      path:'building-photos/v1/'+id+'/'+pid+'/a.webp'})
    await cover(id,pid)
  }
  await assert.rejects(cover(future,b),/INVALID_PHOTO/)
  await query('reset role')
  await assert.rejects(query('update building_photos set is_cover=true where id=$1',[a]),{code:'23505'})
  assert.equal(await value('select id from building_photos where is_cover'),b)
  await login(actor)
  await photo(b,null)
  await cover(id,a)
  await query('reset role')
  assert.equal(await value('select id from building_photos where is_cover'),a)
  assert.equal(await value("select count(*)::int from audit_logs where details->>'operation'='set_cover'"),3)
  console.log('PASS 2.3 exclusive cover, cross-building refusal, archived photo, audit receipt')
  const pdf=randomUUID(),md=randomUUID()
  await query(`insert into building_sales_materials(id,building_id,title,source,original_name,storage_path,mime_type,file_size,
    source_sha256,extraction_sha256,extraction,project_facts,status,published_at)
    values($1,$2,'楼书','业主','楼书.pdf',$2::uuid::text||'/'||$1::uuid::text||'/original.pdf','application/pdf',100,
    repeat('a',64),repeat('a',64),jsonb_build_object('extraction',jsonb_build_object('method','codex-document','reviewed',true,
    'source_sha256',repeat('a',64))),'[{}]','ready',now())`,[pdf,id])
  await login(actor)
  const change = async (action,data) => write(action,pdf,{revision:(await ledger(pdf)).revision,...data})
  assert.equal((await ledger(pdf)).linked,false)
  await assert.rejects(change('index',{}),/INDEX_UNAVAILABLE/)
  await write('standalone',md,{building_id:id,content:'# 独立\n正文',filename:'独立.md'})
  assert.equal((await ledger(md)).ai_visibility,'admin_only')
  await change('markdown',{filename:'楼书.md',content:'正文'})
  await change('access',{ai_enabled:true,ai_visibility:'admin_only'})
  assert.equal((await ledger(pdf)).ai_index_status,'not_indexed')
  const lease=await change('index',{})
  assert.equal((await ledger(pdf)).ai_index_status,'indexing')
  await assert.rejects(write('finish',pdf,{job:lease.job,count:1}),/INDEX_UNAVAILABLE/)
  await query('reset role')
  const knowledge=(user,action,extra={})=>value('select ai_knowledge_access($1,$1,$1,$2)',[user,{action,documentIds:[pdf],...extra}])
  const prepared=await knowledge(actor,'prepare')
  assert.equal(prepared.documents[0].markdownBody,'正文')
  assert.equal(prepared.documents[0].version,lease.version)
  assert.equal((await knowledge(actor,'store',{version:lease.version,chunks:[{ordinal:0,text:'正文',location:'第 1 行',page:null,tokens:['正文']}]})).allowed,true)
  assert.equal((await knowledge(actor,'search',{terms:['正文'],tokens:['正文'],limit:5})).search.total,1)
  await query(`update site_system_config set value=jsonb_set(value,'{editor,ai_chat}','true') where key='role_ai_policy';
    update site_system_config set value=jsonb_set(value,'{ai_entry}','"role_based"') where key='module_flags'`)
  assert.equal((await knowledge(owner,'prepare')).allowed,false)
  await login(actor)
  await write('finish',pdf,{job:lease.job,count:1})
  await change('access',{ai_visibility:'all'})
  await query('reset role')
  assert.equal((await knowledge(owner,'prepare')).documents[0].markdownBody,'正文')
  await login(actor)
  await change('access',{ai_enabled:false})
  await query('reset role')
  assert.equal((await knowledge(owner,'prepare')).allowed,false)
  await login(actor)
  const result=await ledger(pdf)
  assert.deepEqual([result.ai_index_status,result.ai_chunk_count,result.ai_index_source,result.ai_enabled,result.ai_visibility],
    ['indexed',1,'markdown_direct',false,'all'])
  assert.ok(result.ai_last_synced_at)
  await change('markdown',{filename:'替换.md',content:'新正文'})
  const updated=await ledger(pdf)
  assert.deepEqual([updated.markdown_inline_content,updated.markdown_filename,updated.ai_index_status,updated.ai_chunk_count],
    ['新正文','替换.md','not_indexed',0])
  await change('publish',{published:false})
  assert.equal((await ledger(pdf)).status,'archived')
  await change('publish',{published:true})
  assert.equal((await ledger(pdf)).status,'ready')
  await query('reset role')
  assert.equal(await value('select count(*)::int from private.ai_document_chunks'),0)
  assert.equal(await value('select count(*)::int from building_sales_materials where is_attachment'),1)
  await aiBusiness({ query, value, actor, viewer, owner, pdf, id })
  console.log('PASS 2.3 standalone Markdown, PDF binding, index lease and source, permissions, replacement invalidation and publication')
}
