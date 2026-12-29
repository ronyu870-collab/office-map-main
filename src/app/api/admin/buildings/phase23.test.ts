// @vitest-environment node
import { randomUUID } from 'node:crypto'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import sharp from 'sharp'
import { permissionFixture } from '@/src/lib/permissions/testing'
import * as buildings from './route'
import * as photos from './photos/route'
import * as pipeline from './pipeline/route'
import * as ledger from '../knowledge-ledger/route'

const mock=vi.hoisted(()=>({rpc:vi.fn(),download:vi.fn(),upload:vi.fn(),remove:vi.fn(),identity:vi.fn()}))
vi.mock('@/src/lib/system-config/service',()=>({configClient:()=>({rpc:mock.rpc,storage:{from:()=>mock}})}))
vi.mock('@/src/lib/intelligence/query/serverAuthority',()=>({verifyQueryIdentity:mock.identity}))
const id=randomUUID(),building=randomUUID(),revision='42'
function request(body?:object,query='',impersonate=false) {
  return new Request('https://example.test/api/admin/buildings'+query,{method:body?'POST':'GET',
    headers:{authorization:'Bearer fixture',...(impersonate?{'X-Colliers-Impersonate-User':id}:{})},
    body:body instanceof FormData?body:JSON.stringify(body)})
}
beforeEach(()=>{
  vi.stubEnv('KNOWLEDGE_EMBEDDING_API_URL','')
  vi.stubEnv('AMAP_SERVER_KEY','')
  vi.stubEnv('AMAP_WEB_SERVICE_KEY','')
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL','https://office.example.com')
  mock.rpc.mockImplementation(name=>({data:name==='unified_permission_context'?permissionFixture():null}))
})
afterEach(()=>{vi.resetAllMocks();vi.unstubAllEnvs()})

it.each(['viewer','editor','simulation'] as const)('denies every method for %s before accessing data or files',async role=>{
  mock.rpc.mockReturnValue({data:permissionFixture(role==='simulation'?'admin':role)})
  for(const handler of [buildings.GET,buildings.POST,buildings.PATCH,photos.GET,photos.POST,photos.PATCH,
    photos.DELETE,pipeline.GET,pipeline.POST,ledger.GET,ledger.PATCH,ledger.POST]){
    expect((await handler(request(undefined,'',role==='simulation'))).status).toBe(403)
  }
  expect(mock.rpc.mock.calls.every(([name])=>name==='unified_permission_context')).toBe(true)
  expect(mock.upload).not.toHaveBeenCalled()
})
it('keeps manual coordinates available without a server geocoding key',async()=>{
  const res=await buildings.GET(request(undefined,'?address=CBD'))
  expect(res.status).toBe(503)
  expect((await res.json()).error).toContain('手动填写')
})
it('rejects non-images and uploads a real webp before binding the scoped cover',async()=>{
  const form=new FormData()
  form.set('building_id',building)
  form.set('file',new File(['bad'],'false.jpg'))
  expect((await photos.POST(request(form))).status).toBe(400)
  const bytes=await sharp({create:{width:24,height:12,channels:3,background:'#555'}}).png().toBuffer()
  form.set('file',new File([new Uint8Array(bytes)],'real.png'))
  mock.upload.mockResolvedValue({error:null})
  mock.rpc.mockImplementation((name,args)=>({data:name==='unified_permission_context'?permissionFixture():args.p_photo_id}))
  const res=await photos.POST(request(form))
  expect(res.status).toBe(200)
  const target=await res.json()
  expect(mock.upload.mock.calls[0][0]).toContain(building+'/'+target.id+'/exterior.webp')
  expect((await sharp(mock.upload.mock.calls[0][1]).metadata()).format).toBe('webp')
  expect((await photos.PATCH(request({...target,building_id:building}))).status).toBe(200)
  expect(mock.rpc).toHaveBeenLastCalledWith('set_building_cover_photo_v1',{p_building_id:building,p_photo_id:target.id})
})
it('parses and embeds the version-bound Markdown using the real phase 0.8 pipeline without downloading a PDF',async()=>{
  const hash='a'.repeat(64)
  const actorId=randomUUID()
  mock.identity.mockResolvedValue({actorId,effectiveUserId:actorId,sessionId:randomUUID(),expiresAt:Date.now()+60000})
  const transitions:string[]=[]
  let chunks: {text:string;embedding:number[]}[]=[]
  mock.rpc.mockImplementation((name,args)=>{
    if(name==='unified_permission_context')return {data:permissionFixture()}
    if(name==='admin_ledger_read_v1')return {data:{items:[{id,revision,linked:true}]}}
    if(name==='admin_ledger_write_v1'){
      transitions.push(args.p_action)
      return {data:{id,version:hash,sha256:hash,job:id}}
    }
    if(name==='ai_knowledge_access')return {abortSignal:()=>({data:{allowed:true,revision:hash,documents:[{
      id,buildingId:building,version:hash,sha256:hash,mime:'application/pdf',size:200,title:'招商手册',date:null,
      updatedAt:'2026-12-10',online:true,indexed:false,storagePath:building+'/'+id+'/original.pdf',
      markdownBody:'# 招商手册\n正文一\n## 楼层\n标准层两千平方米',
    }]}})}
    if(args.p_chunks)chunks=args.p_chunks
    return {abortSignal:()=>({data:{allowed:true,permission_revision:hash,...(args.p_chunks?{count:chunks.length}:{classification:'internal'})}})}
  })
  const res=await ledger.PATCH(request({action:'index',id,revision}))
  expect(await res.json()).toEqual({id,count:2})
  expect(transitions).toEqual(['index','finish'])
  expect(chunks[1].text).toContain('标准层两千平方米')
  expect(chunks[0].embedding).toHaveLength(1024)
  expect(mock.download).not.toHaveBeenCalled()
})
it('refuses to start an indexing job for a PDF without Markdown', async () => {
  mock.rpc.mockImplementation(name => ({ data: name === 'unified_permission_context' ? permissionFixture()
    : { items: [{ id, revision, linked: false, mime_type: 'application/pdf' }] } }))
  const result = await ledger.PATCH(request({ action: 'index', id, revision }))
  expect(result.status).toBe(409)
  expect((await result.json()).error).toMatch(/请先关联 Markdown/)
  expect(mock.rpc.mock.calls.map(([name]) => name)).toEqual(['unified_permission_context', 'admin_ledger_read_v1'])
  expect(mock.identity).not.toHaveBeenCalled()
  expect(mock.download).not.toHaveBeenCalled()
  mock.rpc.mockClear()
  const forged = await ledger.PATCH(request({ action: 'index', id, revision, mode: 'offline' }))
  expect(forged.status).toBe(400)
  expect(mock.rpc.mock.calls.map(([name]) => name)).toEqual(['unified_permission_context'])
})
it('refuses cross-document Markdown reads and supports a scoped storage preview',async()=>{
  const detail={id,building_id:building,markdown_storage_path:building+'/'+randomUUID()+'/notes.md'}
  mock.rpc.mockImplementation(name=>({data:name==='unified_permission_context'?permissionFixture():{items:[detail]}}))
  expect((await ledger.GET(request(undefined,'?id='+id))).status).toBe(400)
  expect(mock.download).not.toHaveBeenCalled()
  detail.markdown_storage_path=building+'/'+id+'/notes.md'
  mock.download.mockResolvedValue({data:new Blob(['正文'])})
  const res=await ledger.GET(request(undefined,'?id='+id))
  expect((await res.json()).markdown_inline_content).toBe('正文')
  expect((await ledger.PATCH(request({action:'markdown',id,revision,filename:'错.pdf',content:'正文'}))).status).toBe(400)
})
it('allows creating quarterly-exempt buildings without an assignee and rejects mismatched assignee state',async()=>{
  const base={name:'四季青产业园',former_names:[],grade:'BP',submarket:'四季青',city:'北京',district:'海淀区',address:null,
    completion_year:null,owner:null,property_management:null,contact_phone:null,hvac_system:null,leasable_area:10000,
    building_height:null,building_floors:null,standard_floor_area:null,clear_height:null,elevator_passenger:null,parking_total:null,
    location_lng:116.27,location_lat:39.94}
  mock.rpc.mockImplementation(name=>({data:name==='unified_permission_context'?permissionFixture():{id:building,sort_order:1}}))
  expect((await buildings.POST(request({...base,quarterly_reporting_enabled:true,assignee_id:null}))).status).toBe(400)
  expect((await buildings.POST(request({...base,quarterly_reporting_enabled:false,assignee_id:id}))).status).toBe(400)
  const exemptRes=await buildings.POST(request({...base,quarterly_reporting_enabled:false,assignee_id:null}))
  expect(exemptRes.status).toBe(200)
  expect(mock.rpc).toHaveBeenLastCalledWith('admin_save_building_v1',{
    p_action:'create',
    p_data:expect.objectContaining({quarterly_reporting_enabled:false,assignee_id:null}),
  })
})

it('names the invalid field, and never forwards raw database diagnostics',async()=>{
  const res=await buildings.PATCH(request({name:''}))
  expect(res.status).toBe(400)
  expect((await res.json()).error).toMatch(/楼宇等级|楼宇名称/)
  const {problem}=await import('./common')
  const name='名称「平安中心C座」已是其他楼宇的曾用名，请核对后重试。'
  expect((await problem({code:'23505',message:name}).json()).error).toBe(name)
  expect((await problem({code:'23505',message:'raw_internal'}).json()).error).not.toContain('raw_internal')
  expect(problem({code:'22023'}).status).toBe(400)
  expect(problem({code:'40001'}).status).toBe(409)
  expect(problem({message:'STALE_BUILDING'}).status).toBe(409)
  expect(problem({code:'42501'}).status).toBe(403)
})

it('returns the saved identity from the admin RPC and preserves its specific conflict response', async () => {
  const payload = {
    id: building, revision, brochure_revision: null, grade: 'A', submarket: '丽泽', assignee_id: null,
    name: '平安中心C座', former_names: ['锐中心'], city: ' 北京市 ', district: null, address: null,
    completion_year: null, owner: null, property_management: null, contact_phone: null, hvac_system: null,
    leasable_area: null, building_height: null, building_floors: null, standard_floor_area: null,
    clear_height: null, elevator_passenger: null, parking_total: null, location_lng: null, location_lat: null,
  }
  const saved = { id: building, sort_order: 12, name: payload.name, former_names: ['锐中心', '远洋锐中心'],
    renamed_from: '远洋锐中心', auto_added_former_name: true }
  mock.rpc.mockImplementation(name => ({ data: name === 'unified_permission_context' ? permissionFixture() : saved }))
  expect(await (await buildings.PATCH(request(payload))).json()).toEqual(saved)
  expect(mock.rpc).toHaveBeenCalledWith('admin_save_building_v1', { p_action: 'edit', p_data: { ...payload, city: '北京市' } })
  const reassign = { ...payload, assignee_id: id }
  expect((await buildings.PATCH(request(reassign))).status).toBe(409)
  expect((await buildings.PATCH(request({ ...reassign, assignment_version: '8' }))).status).toBe(200)
  expect(mock.rpc).toHaveBeenLastCalledWith('admin_save_building_v1', {
    p_action: 'edit', p_data: expect.objectContaining({ assignee_id: id, assignment_version: '8' }),
  })
  const conversion = { id: building, revision, assignee_id: id, submarket: '丽泽', grade: 'A' }
  expect((await pipeline.POST(request(conversion))).status).toBe(409)
  expect((await pipeline.POST(request({ ...conversion, assignment_version: '0' }))).status).toBe(200)
  expect(mock.rpc).toHaveBeenLastCalledWith('admin_save_building_v1', {
    p_action: 'promote', p_data: expect.objectContaining({ assignee_id: id, assignment_version: '0' }),
  })
  const message = '名称「锐中心」已是其他楼宇的曾用名，请核对后重试。'
  mock.rpc.mockImplementation(name => name === 'unified_permission_context' ? { data: permissionFixture() } : { error: { code: '23505', message } })
  const denied = await buildings.PATCH(request(payload))
  expect(denied.status).toBe(409)
  expect(await denied.json()).toEqual({ error: message })
})

it('独立 Markdown 丢回执后以同一主键核对，既不二次写入也不覆盖不同正文', async () => {
  const input = { action: 'standalone', building_id: building, operation_id: id, filename: '资料.md', content: '文档摘要' }
  const writes: string[] = []
  mock.upload.mockResolvedValue({ error: null })
  mock.rpc.mockImplementation((name, args) => {
    if (name === 'unified_permission_context') return { data: permissionFixture() }
    if (name === 'admin_ledger_read_v1') return { data: { items: writes.length ? [{
      id, building_id: building, original_name: input.filename, storage_path: building + '/' + id + '/original.md',
      markdown_inline_content: input.content,
    }] : [] } }
    if (name === 'admin_ledger_write_v1') {
      writes.push(args.p_id)
      return { error: { code: 'PGRST_TIMEOUT' } }
    }
    throw new Error('unexpected write')
  })
  expect((await ledger.POST(request(input))).status).toBe(200)
  expect((await ledger.POST(request(input))).status).toBe(200)
  expect((await ledger.POST(request({ ...input, content: '新正文' }))).status).toBe(409)
  expect(writes).toEqual([id])
  expect(mock.upload).toHaveBeenCalledTimes(1)
  expect(mock.remove).not.toHaveBeenCalled()
})
