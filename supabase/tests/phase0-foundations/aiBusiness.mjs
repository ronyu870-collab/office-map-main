import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { read, section } from './fixture.mjs'

// Exercise the real knowledge writer and visibility join on a disposable pgvector cluster.
export async function aiBusiness({ query, value, actor, viewer, owner, pdf, id }) {
  if (!await value("select exists(select from pg_available_extensions where name='vector')")) return
  await query('begin')
  try {
    await checkBusiness({ query, value, actor, viewer, owner, pdf, id })
  } finally {
    await query('rollback')
  }
}

async function checkBusiness({ query, value, actor, viewer, owner, pdf, id }) {
  const insideTransaction = sql => sql.replace(/^begin;/i, '').replace(/commit;\s*$/i, '')
  const unified = await read('20261215060000')
  const business = await read('20261121142158')
  await query(section(business, 'create table private.ai_business_research_grants', 'create trigger ai_business_research_changes'))
  await query(section(business, 'create function private.ai_business_evidence', 'create function private.ai_business_research_snapshot'))
  await query(section(unified, 'create or replace function private.ai_business_research_snapshot', 'create or replace function private.ai_lease_research_snapshot'))
  await query(insideTransaction(await read('20261202190000')).replace('create function private.ai_hybrid_authority', 'create or replace function private.ai_hybrid_authority'))
  await query("set local search_path = public;")
  await query(insideTransaction(await read('20261203143500')))
  await query(section(unified, 'create or replace function private.ai_hybrid_authority', 'create or replace function private.ai_knowledge_access'))
  await query(insideTransaction(await read('20261215160000')))
  await query(`create or replace function public.ai_query_authority(uuid,uuid,uuid) returns jsonb language sql as $$
      select private.ai_query_authority($1,$2,$3) $$;
    create or replace function private.map_building_visible(p_building_id uuid) returns boolean language sql as $$
      select exists (select from public.buildings where id=p_building_id and is_active) $$`)
  await query(`insert into building_metrics(building_id,record_year,record_quarter,is_locked,is_draft,total_area,vacant_area,vacancy_rate)
    values($1,2025,1,true,false,100,10,0.1),($1,2025,2,false,false,100,10,0.1),($1,2025,3,false,true,100,10,0.1)`, [id])
  const caps = await value('select private.ai_business_research_snapshot($1,$1,$1,$2)', [actor,{tool:'capabilities'}])
  assert.equal(caps.profileFields.length,31)
  const dossier = await value('select private.ai_business_research_snapshot($1,$1,$1,$2)',
    [actor,{tool:'query_building_dossier',buildingIds:[id],fields:caps.profileFields}])
  assert.deepEqual(dossier.records[0].data.flatMap(row => row.values.availablePeriods ?? []), ['2025Q1'])
  const vector = Array(1024).fill(0)
  vector[0] = 1
  const lookup = user => value("select public.ai_knowledge_hybrid_search($1,$1,$1,'空调',$2,'local-test','{}',10)", [user,JSON.stringify(vector)])
  assert.equal((await lookup(actor)).candidates.length,0)
  assert.equal((await lookup(viewer)).allowed,false)
  await query("update building_sales_materials set ai_enabled=true,ai_visibility='admin_only',markdown_inline_content='## 空调' where id=$1",[pdf])
  const backlog = () => value("select public.ai_knowledge_pending_sync_documents($1,$1,$1,'local-text/1','local-test','{}',20)",[actor])
  await query("update building_sales_materials set markdown_inline_content=null where id=$1",[pdf])
  assert.ok(!(await backlog()).documents.some(row => row.documentId === pdf))
  await query("update building_sales_materials set markdown_inline_content='## 空调' where id=$1",[pdf])
  const pending = await value("select public.ai_knowledge_pending_sync_documents($1,$1,$1,'local-text/1','local-test','{}',1)",[actor])
  assert.equal(pending.documents[0].documentId,pdf)
  const { expectedSourceSha256, expectedSourceVersion } = pending.documents[0]
  const write = (chunks, revision) => value(`select public.ai_knowledge_upsert_chunk_embeddings(
    $1,$1,$1,$2,$3,$4,'local-text/1','local-test',$5,$6,'internal')`,
    [actor,pdf,expectedSourceSha256,expectedSourceVersion,chunks && JSON.stringify(chunks),revision])
  const access = await write(null,null)
  const text = '空调'
  assert.equal((await write([{ ordinal:0,text,page:null,location:'空调',tokens:[text],embedding:vector,
    chunkSha256:createHash('sha256').update(text).digest('hex') }],access.permission_revision)).count,1)
  assert.equal((await write(null,null)).indexed_count,1)
  assert.ok(!(await backlog()).documents.some(row => row.documentId === pdf))
  assert.equal(await value('select ai_index_status from building_sales_materials where id=$1',[pdf]),'indexed')
  assert.equal((await lookup(actor)).candidates[0].sectionLabel,'空调')
  assert.equal((await lookup(owner)).candidates.length,0)
  await query("update building_sales_materials set ai_visibility='all' where id=$1",[pdf])
  assert.equal((await lookup(owner)).candidates[0].excerpt,text)
  await query('update building_sales_materials set ai_enabled=false where id=$1',[pdf])
  assert.equal((await lookup(owner)).candidates.length,0)
  assert.equal((await lookup(actor)).candidates.length,0)
  console.log('PASS 4A locked quarters and pgvector Markdown, admin-only/all/disabled views and ledger receipt')
}
