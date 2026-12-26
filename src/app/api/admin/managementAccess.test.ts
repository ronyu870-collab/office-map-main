import { NextRequest } from 'next/server'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { permissionFixture } from '@/src/lib/permissions/testing'
import { POST as create } from './create-user/route'
import { POST as reset } from './reset-password/route'
import { PATCH as patch } from './users/route'

const mock = vi.hoisted(() => ({
  rpc: vi.fn(), updateUserById: vi.fn(), createUser: vi.fn(), insert: vi.fn(), upsert: vi.fn(),
  role: 'admin', offboarded: false, resolvedTarget: 'target',
}))
vi.mock('@supabase/supabase-js', () => ({
  createClient: (_url: string, key: string) => ({
    rpc: key === 'public' ? mock.rpc : () => Promise.resolve({ data:true }),
    auth: {
      getUser: async () => ({data:{user:{id:'operator'}}}),
      admin: { createUser:mock.createUser, updateUserById:mock.updateUserById,
        getUserById: async () => ({data:{user:{id:'target',app_metadata:{}}}}) },
    },
    from: () => ({
      insert: mock.insert, upsert: mock.upsert,
      select: () => ({eq: (_key:string,id:string) => ({maybeSingle: async () => ({data:{
        role:mock.role, session_id:'device', user_id:mock.resolvedTarget, is_offboarded:id!=='operator' && mock.offboarded,
      }})})}),
    }),
  }),
}))
function req(body: object, headers: Record<string,string> = {}) {
  return new NextRequest('https://example.test/api/admin/users',{method:'POST', headers:{Authorization:'Bearer synthetic',...headers}, body:JSON.stringify(body)})
}
beforeEach(() => {
  mock.resolvedTarget = 'target'
  mock.offboarded = false
  mock.role = 'admin'
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL','https://synthetic.invalid')
  vi.stubEnv('SUPABASE_SECRET_KEY','private')
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY','public')
  mock.rpc.mockImplementation(name => Promise.resolve({data:name==='unified_permission_context'?permissionFixture():{stockCount:5,futureCount:2}}))
  mock.updateUserById.mockResolvedValue({})
  mock.createUser.mockResolvedValue({data:{user:{id:'target'}}})
  mock.insert.mockResolvedValue({})
  mock.upsert.mockResolvedValue({})
})
afterEach(() => { vi.resetAllMocks(); vi.unstubAllEnvs() })

it('generates distinct strong credentials on the server, forces rotation and excludes secrets from receipts',async () => {
  const created = await create(req({email:'example@test.invalid',phone:'13000000000',role:'viewer',password:'weak'}))
  const changed = await reset(req({userId:'target'}))
  expect(created.status).toBe(200)
  expect(changed.status).toBe(200)
  const passwords = []
  for (const response of [created,changed]) {
    expect(response.headers.get('cache-control')).toContain('no-store')
    const { temporaryPassword } = await response.json()
    expect(temporaryPassword).toMatch(/^(?=.*\d)(?=.*[a-z])(?=.*[A-Z])(?=.*[^\w]|.*_).{20,}$/)
    passwords.push(temporaryPassword)
    expect(JSON.stringify(mock.insert.mock.calls)).not.toContain(temporaryPassword)
  }
  expect(passwords[0]).not.toEqual(passwords[1])
  expect(mock.createUser).toHaveBeenCalledWith(expect.objectContaining({password:passwords[0],app_metadata:{must_change_password:true}}))
  expect(mock.updateUserById).toHaveBeenCalledWith('target',{password:passwords[1],app_metadata:{must_change_password:true}})
  expect(mock.upsert).toHaveBeenCalledWith(expect.objectContaining({role:'viewer'}),{onConflict:'user_id'})
})

const expectedImpact = { stock_assignment_count: 5, future_assignment_count: 2, review_version: 'a'.repeat(32) }
const offboard = { action: 'offboard', userId: 'target', expectedImpact }
it('atomically bans and releases using the real operator JWT and never bypasses audit with dryRun', async () => {
  expect((await patch(req({...offboard, dryRun:true}))).status).toBe(400)
  expect(mock.updateUserById).not.toHaveBeenCalled()
  const result = await patch(req(offboard))
  expect(await result.json()).toMatchObject({stockCount:5,futureCount:2})
  expect(mock.insert).toHaveBeenCalledOnce()
  expect(mock.updateUserById).not.toHaveBeenCalled()
  expect(mock.rpc).toHaveBeenLastCalledWith('offboard_user_and_release_assignments_v1',expect.objectContaining({p_target_user_id:'target', p_expected_impact:expectedImpact}))
})
it('blocks self, simulation, revoked access and departed-account reactivation before auth writes',async () => {
  expect((await patch(req({...offboard,userId:'OPERATOR'}))).status).toBe(400)
  expect((await patch(req(offboard,{'x-colliers-impersonate-user':'target'}))).status).toBe(403)
  mock.rpc.mockResolvedValueOnce({data:permissionFixture('editor')})
  expect((await patch(req(offboard))).status).toBe(403)
  mock.offboarded = true
  expect((await patch(req({action:'set_status',disabled:false,userId:'target'}))).status).toBe(409)
  expect(mock.updateUserById).not.toHaveBeenCalled()
})
it('returns a conflict when offboarding wins after status lookup and never unbans via Auth', async () => {
  const enable = {action:'set_status',disabled:false,userId:'target'}
  mock.rpc.mockResolvedValueOnce({data:permissionFixture()}).mockResolvedValueOnce({error:{code:'40001'}})
  expect((await patch(req(enable))).status).toBe(409)
  expect(mock.rpc).toHaveBeenLastCalledWith('set_user_status_v1',{p_target_user_id:'target',p_disabled:false})
  mock.rpc.mockResolvedValueOnce({data:permissionFixture()}).mockResolvedValueOnce({data:{disabled:false}})
  expect((await patch(req(enable))).status).toBe(200)
  expect(mock.updateUserById).not.toHaveBeenCalled()
})
it('does not claim a ban when the atomic departure result is unknown',async () => {
  mock.rpc.mockResolvedValueOnce({data:permissionFixture()}).mockRejectedValueOnce(new Error('timeout'))
  const response = await patch(req(offboard))
  expect(response.status).toBe(503)
  expect((await response.json()).error).toMatch(/未确认离职.*重试/)
  expect(mock.updateUserById).not.toHaveBeenCalled()
})

it('checks the canonical database ID before banning an alternative representation of the caller ID', async () => {
  mock.resolvedTarget = 'operator'
  expect((await patch(req({...offboard, userId: 'operator-alias'}))).status).toBe(400)
  expect(mock.updateUserById).not.toHaveBeenCalled()
})

const roleOnly = { action: 'update_role', userId: 'target', role: 'viewer', expectedRole: 'editor' }

it('uses only the checked role RPC and never copies profile fields or modifies Auth', async () => {
  mock.rpc.mockResolvedValueOnce({ data: permissionFixture() }).mockResolvedValueOnce({ data: { user_id: 'target', role: 'viewer' } })
  expect((await patch(req(roleOnly))).status).toBe(200)
  expect(mock.rpc).toHaveBeenLastCalledWith('admin_update_user_role_v1', {
    p_target_user_id: 'target', p_role: 'viewer', p_expected_role: 'editor',
  })
  expect(mock.updateUserById).not.toHaveBeenCalled()
  expect(mock.upsert).not.toHaveBeenCalled()
})

it.each([{ email: 'old@example.test' }, { phone: '13000000000' }, { chinese_name: '过时姓名' },
  { role: 'admin' }, { expectedRole: null }])('rejects stale profile or invalid role input %j', async extra => {
  expect((await patch(req({ ...roleOnly, ...extra }))).status).toBe(400)
  expect(mock.rpc.mock.calls.some(([name]) => name === 'admin_update_user_role_v1')).toBe(false)
  expect(mock.updateUserById).not.toHaveBeenCalled()
})

it('refuses self, simulation, changed role and pending assignment conflicts', async () => {
  mock.resolvedTarget = 'operator'
  expect((await patch(req(roleOnly))).status).toBe(400)
  mock.resolvedTarget = 'target'
  expect((await patch(req(roleOnly, { 'x-colliers-impersonate-user': 'target' }))).status).toBe(403)
  for (const message of ['USER_CHANGED', 'ASSIGNMENT_HANDOVER_REQUIRED']) {
    mock.rpc.mockResolvedValueOnce({ data: permissionFixture() }).mockResolvedValueOnce({ error: { code: '40001', message } })
    const response = await patch(req(roleOnly))
    expect(response.status).toBe(409)
    expect((await response.json()).error).toMatch(message === 'USER_CHANGED' ? /状态已变化/ : /交接/)
  }
  expect(mock.updateUserById).not.toHaveBeenCalled()
})

it('blocks full profile demotion before writing any Auth fields when projects remain', async () => {
  mock.rpc.mockResolvedValueOnce({ data: permissionFixture() }).mockResolvedValueOnce({
    data: { period: { year: 2026, quarter: 4 }, assignments: [{ user_id: 'target', ...expectedImpact }] },
  })
  const result = await patch(req({
    ...roleOnly, expectedRole: 'admin', action: 'update_profile', email: 'new@example.test', phone: '13000000000',
  }))
  expect(result.status).toBe(409)
  expect((await result.json()).error).toMatch(/交接/)
  expect(mock.updateUserById).not.toHaveBeenCalled()
})

it('requires exact release counts and a version before offboarding and handles a simultaneous reassignment', async () => {
  for (const impact of [undefined, {}, { ...expectedImpact, review_version: '' }, { ...expectedImpact, stock_assignment_count: -1 }]) {
    expect((await patch(req({ ...offboard, expectedImpact: impact }))).status).toBe(409)
  }
  expect(mock.rpc.mock.calls.some(([name]) => name === 'offboard_user_and_release_assignments_v1')).toBe(false)
  mock.rpc.mockResolvedValueOnce({ data: permissionFixture() }).mockResolvedValueOnce({ error: { code: '40001' } })
  expect((await patch(req(offboard))).status).toBe(409)
  mock.rpc.mockResolvedValueOnce({ data: permissionFixture() }).mockResolvedValueOnce({ data: { stockCount: 6, futureCount: 2 } })
  expect((await patch(req(offboard))).status).toBe(503)
})
