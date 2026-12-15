import { beforeEach, expect, it, vi } from 'vitest'
import { POST } from './route'
import { matchBaseline } from '@/src/lib/buildings/baselineImport'
const mocks = vi.hoisted(() => ({ access: vi.fn(), rpc: vi.fn() }))
vi.mock('../managementAccess',()=>({managementClient:mocks.access}))
const requestId = '00000000-0000-4000-8000-000000000010'
const group = {grade_group:'A',submarket:'CBD',ordered_building_ids:['00000000-0000-4000-8000-000000000020']}
const send = (body:unknown) => POST(new Request('http://localhost/api/admin/building-sort',{method:'POST',body:JSON.stringify(body)}))
beforeEach(()=>{
  mocks.access.mockReset().mockResolvedValue({rpc:mocks.rpc})
  mocks.rpc.mockReset().mockResolvedValue({data:{requestId,count:1},error:null})
})
it('requires management access before checking payload and never accepts duplicate IDs',async()=>{
  mocks.access.mockResolvedValueOnce(null)
  expect((await send({})).status).toBe(403)
  expect((await send({action:'save',requestId,expectedOrderedIds:group.ordered_building_ids,group:{...group,ordered_building_ids:[requestId,requestId]}})).status).toBe(400)
  expect((await send({action:'save',requestId,group})).status).toBe(400)
  expect(mocks.rpc).not.toHaveBeenCalled()
})
it('sends one mutation for a group or import, then checks its receipt',async()=>{
  expect((await send({action:'save',requestId,expectedOrderedIds:group.ordered_building_ids,group})).ok).toBe(true)
  expect(mocks.rpc).toHaveBeenCalledWith('save_building_sort_group_v1',{p_request_id:requestId,p_expected_ordered_ids:group.ordered_building_ids,p_submarket:'CBD',p_grade_group:'A',p_ordered_building_ids:group.ordered_building_ids})
  const expectedOrderedIdsForImport = group.ordered_building_ids
  expect((await send({action:'import',requestId,groups:[{...group,expectedOrderedIds:expectedOrderedIdsForImport}]})).ok).toBe(true)
  expect(mocks.rpc).toHaveBeenCalledWith('import_building_baseline_sort_v1',{p_request_id:requestId,p_groups:[{...group,expected_ordered_ids:expectedOrderedIdsForImport}]})
  mocks.rpc.mockResolvedValueOnce({data:{count:1}})
  expect((await send({action:'save',requestId,expectedOrderedIds:group.ordered_building_ids,group})).status).toBe(503)
  mocks.rpc.mockResolvedValueOnce({error:{code:'40001',message:'SORT_ORDER_CHANGED'}})
  const expectedOrderedIds=[...group.ordered_building_ids,requestId]
  const response=await send({action:'save',requestId,expectedOrderedIds,
    group:{...group,ordered_building_ids:[...expectedOrderedIds].reverse()}})
  expect(response.status).toBe(409)
  expect((await response.json()).error).toMatch(/顺序.*刷新.*合并/)
  expect(mocks.rpc).toHaveBeenLastCalledWith('save_building_sort_group_v1',expect.objectContaining({
    p_expected_ordered_ids:expectedOrderedIds,p_ordered_building_ids:[...expectedOrderedIds].reverse(),
  }))
})

it('requires a complete, nonempty, unique snapshot on every import group',async()=>{
  const valid = {...group,expectedOrderedIds:group.ordered_building_ids}
  for (const expectedOrderedIds of [undefined,[],[requestId,requestId],['invalid']]) {
    const response = await send({action:'import',requestId,groups:[valid,{...group,grade_group:'B',expectedOrderedIds}]})
    expect(response.status).toBe(400)
  }
  expect(mocks.rpc).not.toHaveBeenCalled()
})

it('returns 409 for the whole import when another admin saves after preview',async()=>{
  const [a,b,c,d] = [1,2,3,4].map(n=>'00000000-0000-4000-8000-00000000000'+n)
  const rows = [
    {id:b,name:'乙楼',grade:'P',submarket:'CBD',sort_order:2},
    {id:a,name:'甲楼',grade:'A',submarket:'CBD',sort_order:1},
    {id:c,name:'丙楼',grade:'B',submarket:'西区',sort_order:1},
    {id:d,name:'丁楼',grade:'B',submarket:'西区',sort_order:2},
  ]
  const {groups} = matchBaseline([[['乙楼'],['丁楼']]],rows)
  rows[2].sort_order = 2
  rows[3].sort_order = 1
  mocks.rpc.mockResolvedValueOnce({error:{code:'40001',message:'SORT_ORDER_CHANGED'}})
  const response = await send({action:'import',requestId,groups})
  expect(response.status).toBe(409)
  expect((await response.json()).error).toMatch(/顺序.*刷新.*合并/)
  expect(mocks.rpc).toHaveBeenCalledOnce()
  expect(mocks.rpc).toHaveBeenCalledWith('import_building_baseline_sort_v1',{p_request_id:requestId,p_groups:[
    {grade_group:'A',submarket:'CBD',ordered_building_ids:[b],expected_ordered_ids:[a,b]},
    {grade_group:'B',submarket:'西区',ordered_building_ids:[d],expected_ordered_ids:[c,d]},
  ]})
})
