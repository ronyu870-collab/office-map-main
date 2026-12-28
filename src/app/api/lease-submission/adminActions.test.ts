import {it,expect,vi,beforeEach} from 'vitest'
import {permissionFixture} from '@/src/lib/permissions/testing'
import {POST as revise} from './revise/route'
import {POST as voidRecord} from './void/route'
import {POST as restore} from './restore/route'
import {POST as override} from '../update/admin-override/route'
import {GET as versions} from './versions/route'

const rpc=vi.hoisted(()=>vi.fn())
vi.mock('@/src/lib/system-config/service',()=>({configClient:()=>({rpc})}))
const id='11111111-1111-4111-8111-111111111111'
const token={authorization:'Bearer synthetic'}
function req(body?:unknown,headers:Record<string,string>=token) {
  return new Request('https://test.invalid/api?status=voided',{method:body?'POST':'GET',headers,body:JSON.stringify(body)})
}
beforeEach(()=>{
  rpc.mockReset().mockImplementation(async(name:string)=>{
    if(name==='unified_permission_context') return {data:permissionFixture()}
    if(name==='admin_lease_versions_v1')return {data:[{id,record_status:'voided'}]}
    if(name==='submit_quarterly_admin_override_v1')return {data:{regular_count:1,future_count:0,submitted_at:'2026-12-01T00:00:00Z'}}
    return {data:{id,record_status:name==='void_lease_transaction_v1'?'voided':'active'}}
  })
})
it.each([revise,voidRecord,restore,versions,override])('拒绝模拟身份、普通用户与未登录请求',async action=>{
  expect((await action(req(undefined,{}))).status).toBe(403)
  expect((await action(req(undefined,{...token,'X-Colliers-Impersonate-User':id}))).status).toBe(403)
  expect(rpc).not.toHaveBeenCalled()
  rpc.mockResolvedValueOnce({data:permissionFixture('editor')})
  expect((await action(req())).status).toBe(403)
  expect(rpc).toHaveBeenCalledOnce()
})
it('拒绝空白作废原因、身份注入和未确认回执',async()=>{
  for (const p_patch of [{},{modified_by:id},{area_sqm:'-1'},{area_sqm:-1},{transaction_year:1999},{transaction_year:2051},{transaction_quarter:'Q5'},
    {lease_start_month:'2027-01-01'}, {lease_start_month:null}, {is_lease_start_unknown:true}, {is_lease_start_unknown:false},
    {industry:'金融'}, {sub_industry:'银行'}, {lease_start_month:'2027-01-02'},
    {lease_start_month:'2027-01-01',is_lease_start_unknown:true}, {is_lease_start_unknown:'false'}]) {
    expect((await revise(req({p_request_id:'key',p_source_id:id,p_expected_updated_at:'2026-12-10T10:00:00Z',p_patch}))).status).toBe(400)
  }
  expect((await voidRecord(req({p_id:id,p_reason:'  ',p_request_id:'key'}))).status).toBe(400)
  expect((await restore(req({p_id:id,p_request_id:'key',actor:id}))).status).toBe(400)
  expect(rpc.mock.calls.every(([name])=>name==='unified_permission_context')).toBe(true)
  rpc.mockResolvedValueOnce({data:permissionFixture()}).mockResolvedValueOnce({data:null})
  expect((await restore(req({p_id:id,p_request_id:'key'}))).status).toBe(503)
})
it('成交日期与季度不一致时不发起修订，季末当天可提交',async()=>{
  const send=(transaction_date:string)=>revise(req({p_request_id:'date',p_source_id:id,p_expected_updated_at:'2026-12-10T10:00:00Z',
    p_patch:{transaction_year:2026,transaction_quarter:'Q2',transaction_date}}))
  expect((await send('2026-07-01')).status).toBe(400)
  expect((await send('2025-04-01')).status).toBe(400)
  expect(rpc.mock.calls.every(([name])=>name==='unified_permission_context')).toBe(true)
  expect((await send('2026-06-30')).status).toBe(200)
})
it('管理员只纠正面积时将新总面积和重算空置率原样交给季度代改函数', async () => {
  const payload = {
    p_request_id: 'area-only', p_year: 2026, p_quarter: 4, p_tab: 'GradeA',
    p_regular_rows: [{ building_id: id, expected_id: id, total_area: 100000, vacancy_rate: 11 }],
    p_future_rows: [],
  }
  expect((await override(req(payload))).status).toBe(200)
  expect(rpc).toHaveBeenLastCalledWith('submit_quarterly_admin_override_v1', payload)
})

it.each([
  ['22023', 'quarterly_master_area_changed', 409],
  ['22023', 'invalid_submission_numeric', 400],
  ['XX000', 'quarterly_master_area_changed', 503],
] as const)('只透传明确的主档面积拒绝 %s %s', async (code, message, status) => {
  rpc.mockResolvedValueOnce({data:permissionFixture()}).mockResolvedValueOnce({error:{code,message}})
  const response = await override(req({
    p_request_id:'race', p_year:2026, p_quarter:4, p_tab:'GradeA',
    p_regular_rows:[{building_id:id,total_area:100}], p_future_rows:[],
  }))
  expect(response.status).toBe(status)
  const body = await response.json()
  if (status === 409) expect(body).toMatchObject({code, reason:message})
  else expect(body).not.toHaveProperty('reason')
})

it('使用同一登录客户端调用五个受保护的 RPC',async()=>{
  const key={p_request_id:'req'}
  for (const [action,payload,name] of [
    [override,{...key,p_year:2026,p_quarter:4,p_tab:'GradeA',p_regular_rows:[{building_id:id,asking_rent:78}],p_future_rows:[]},'submit_quarterly_admin_override_v1'],
    [revise,{...key,p_source_id:id,p_expected_updated_at:'2026-12-10T10:00:00+00:00',p_patch:{area_sqm:123}},'revise_lease_transaction_v1'],
    [voidRecord,{...key,p_id:id,p_reason:'重复'},'void_lease_transaction_v1'],
    [restore,{...key,p_id:id},'restore_lease_transaction_v1'],
  ] as const) {
    expect((await action(req(payload))).status).toBe(200)
    expect(rpc).toHaveBeenLastCalledWith(name,payload)
  }
  expect((await versions(req())).status).toBe(200)
  expect(rpc).toHaveBeenLastCalledWith('admin_lease_versions_v1',{p_family_id:null,p_source_id:null,p_voided:true})
})

it.each([[2000,'Q1'],[2023,'Q2'],[2024,'Q4'],[2025,'Q1'],[2050,'Q4']] as const)('历史成交修订完整传递 %i %s', async (transaction_year,transaction_quarter)=>{
  const payload={p_request_id:'period',p_source_id:id,p_expected_updated_at:'2026-12-10T10:00:00Z',p_patch:{transaction_year,transaction_quarter}}
  expect((await revise(req(payload))).status).toBe(200)
  expect(rpc).toHaveBeenCalledWith('revise_lease_transaction_v1',payload)
})

it('数据库尚未应用手工楼宇标记迁移时，自动剥离新字段后重试修订', async () => {
  rpc
    .mockResolvedValueOnce({ data: permissionFixture() })
    .mockResolvedValueOnce({ data: null, error: { code: 'P0001', message: 'INVALID_LEASE_PATCH' } })
    .mockResolvedValueOnce({ data: { id, record_status: 'active' }, error: null })
  const payload = {
    p_request_id: 'legacy-fallback',
    p_source_id: id,
    p_expected_updated_at: '2026-12-10T10:00:00Z',
    p_patch: { lease_term_months: 4, is_manual_building: false, is_manual_old_building: false },
  }
  expect((await revise(req(payload))).status).toBe(200)
  expect(rpc).toHaveBeenLastCalledWith('revise_lease_transaction_v1', {
    ...payload,
    p_patch: { lease_term_months: 4 },
  })
})
