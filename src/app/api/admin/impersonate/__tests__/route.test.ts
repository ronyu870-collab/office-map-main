const management = vi.hoisted(() => vi.fn())
vi.mock('@/src/app/api/admin/managementAccess', () => ({ managementClient: management }))
import { NextRequest } from 'next/server'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { GET, POST } from '../route'

const { getUser, getUserById, single, maybeSingle, insert, rpc } = vi.hoisted(() => ({
  getUser: vi.fn(), getUserById: vi.fn(), single: vi.fn(), maybeSingle: vi.fn(), insert: vi.fn(), rpc: vi.fn(),
}))
vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
    auth: { getUser, admin: { getUserById } },
    rpc,
    from: (table: string) => table === 'audit_operation_receipts'
      ? { insert } : { select: () => ({ eq: () => ({ single, maybeSingle }) }) },
  }),
}))

const admin = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const other = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
const profile = { user_id: other, role: 'editor', email: 'other@example.test' }

function get(id: string) {
  return GET(new NextRequest(`https://site.example.test/api/admin/impersonate?user_id=${id}`, {
    headers: { Authorization: 'Bearer test-token' },
  }))
}

function post(id: string, action = 'impersonate_start') {
  return POST(new NextRequest('https://site.example.test/api/admin/impersonate', {
    method: 'POST', headers: { Authorization: 'Bearer test-token' },
    body: JSON.stringify({ action, target_user_id: id, target_email: profile.email }),
  }))
}

beforeEach(() => {
  management.mockResolvedValue({})
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://supabase.example.test')
  vi.stubEnv('SUPABASE_SECRET_KEY', 'test-key')
  getUser.mockResolvedValue({ data: { user: { id: admin, email: 'admin@example.test' } } })
  single.mockResolvedValueOnce({ data: { role: 'admin',session_id:admin } }).mockResolvedValueOnce({ data: profile })
  getUserById.mockResolvedValue({ data: { user: { id: other, email: profile.email } } })
  maybeSingle.mockResolvedValue({ data: { user_id: other } })
  insert.mockImplementation((row: object) => ({select: async () => ({data:[{ ...row,state:'pending' }]})}))
  rpc.mockResolvedValue({data:true})
})
afterEach(() => { vi.resetAllMocks(); vi.unstubAllEnvs() })

it('rejects an offboarded admin with a still valid token before simulation',async()=>{
  single.mockReset().mockResolvedValue({data:{role:'admin',session_id:admin,is_offboarded:true}})
  expect((await get(other)).status).toBe(403)
  expect((await post(other)).status).toBe(403)
  expect(insert).not.toHaveBeenCalled()
})

it('rejects self-simulation even if an administrator calls the audit start route directly', async () => {
  expect((await get(admin.toUpperCase())).status).toBe(400)
  single.mockReset().mockResolvedValue({ data: { role: 'admin',session_id:admin } })
  expect((await post(admin)).status).toBe(400)
  expect(getUserById).not.toHaveBeenCalled()
  expect(insert).not.toHaveBeenCalled()
})

it('rechecks current ban status between reading the target and starting the simulation', async () => {
  expect(await (await get(other)).json()).toMatchObject(profile)
  single.mockResolvedValue({ data: { role: 'admin',session_id:admin } })
  getUserById.mockResolvedValue({ data: { user: { id: other, banned_until: '2099-01-01T00:00:00Z' } } })
  expect((await post(other)).status).toBe(403)
  expect((await get(other)).status).toBe(403)
  expect(insert).not.toHaveBeenCalled()
  expect((await post(other, 'impersonate_end')).status).toBe(200)
  expect(insert).toHaveBeenCalledWith(expect.objectContaining({ action_type: 'impersonate_end' }))
})

it('keeps the role gate and requires a successful audit before starting', async () => {
  single.mockReset().mockResolvedValueOnce({ data: { role: 'viewer' } }).mockResolvedValue({ data: { role: 'admin',session_id:admin } })
  expect((await get(other)).status).toBe(403)
  expect(getUserById).not.toHaveBeenCalled()
  expect((await post(other)).status).toBe(200)
  expect(getUser).toHaveBeenCalledWith('test-token')
  expect(insert).toHaveBeenCalledWith(expect.objectContaining({
    action_type:'impersonate_start', actor_id:'admin@example.test', target_id:other, target_table:'user_roles',
  }))
  expect(rpc).toHaveBeenCalledWith('audit_complete_operation', expect.objectContaining({
    p_id:insert.mock.calls[0][0].id, p_state:'success',
  }))
  vi.spyOn(console, 'error').mockImplementation(() => {})
  insert.mockReturnValueOnce({ select: async () => ({error:{ message:'database unavailable' }}) })
  expect((await post(other)).status).toBe(503)
  expect(rpc).toHaveBeenCalledTimes(1)
  vi.restoreAllMocks()
})

it.each(['impersonate_start','impersonate_end'])('rejects missing and mismatched insert receipts on %s', async action => {
  single.mockReset().mockResolvedValue({ data:{ role:'admin', session_id:admin } })
  for (const fault of ['missing','wrong-id','wrong-action','extra']) {
    insert.mockImplementationOnce((row: Record<string, unknown>) => ({
      select: async () => {
        const receipt = {...row,state:'pending'}
        const altered = fault === 'wrong-action' ? {...receipt, action_type:'other'} : {...receipt, id:'other'}
        return {error:null, data:fault === 'missing' ? [] : fault === 'extra' ? [receipt, receipt] : [altered]}
      },
    }))
    const response = await post(other, action)
    expect(response.status).toBe(503)
    expect(await response.json()).not.toHaveProperty('success')
  }
  expect(insert).toHaveBeenCalledTimes(4)
  expect(rpc).not.toHaveBeenCalled()
})

it.each(['impersonate_start','impersonate_end'])('requires a confirmed terminal receipt on %s', async action => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  try {
    rpc.mockResolvedValueOnce({data:false})
    const response = await post(other, action)
    expect(response.status).toBe(503)
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(await response.json()).not.toHaveProperty('success')
    expect(rpc).toHaveBeenCalledTimes(1)
    expect(insert).toHaveBeenCalledTimes(1)
  } finally { vi.restoreAllMocks() }
})

it('blocks delivery and simulation if manage is removed for an otherwise active admin', async () => {
  management.mockResolvedValueOnce({}).mockResolvedValue(null)
  expect((await get(other)).status).toBe(403)
  single.mockResolvedValue({ data: { role: 'admin',session_id:admin } })
  expect((await post(other)).status).toBe(403)
  expect(insert).not.toHaveBeenCalled()
})
it.each(['impersonate_start', 'impersonate_end'])('拒绝没有回执的 %s，最长等待三秒', async action => {
  vi.useFakeTimers()
  try {
    const abortSignal = vi.fn<(signal: AbortSignal) => Promise<never>>(() => new Promise<never>(() => {}))
    insert.mockReturnValueOnce({select: () => ({abortSignal})})
    const response = post(other, action)
    const settled = vi.fn()
    void response.then(settled)
    await vi.advanceTimersByTimeAsync(2999)
    expect(settled).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(settled).toHaveBeenCalledOnce()
    expect((await response).status).toBe(503)
    expect(abortSignal.mock.calls[0][0].aborted).toBe(true)
    expect(insert).toHaveBeenCalledTimes(1)
  } finally { vi.useRealTimers() }
})
