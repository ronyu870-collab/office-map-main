const management = vi.hoisted(() => vi.fn())
vi.mock('@/src/app/api/admin/managementAccess', () => ({ managementClient: management }))
import { NextRequest } from 'next/server'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { GET, POST } from '../route'

const { getUser, getUserById, single, maybeSingle, insert } = vi.hoisted(() => ({
  getUser: vi.fn(), getUserById: vi.fn(), single: vi.fn(), maybeSingle: vi.fn(), insert: vi.fn(),
}))
vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
    auth: { getUser, admin: { getUserById } },
    from: () => ({ select: () => ({ eq: () => ({ single, maybeSingle }) }), insert }),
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
  insert.mockResolvedValue({})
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
  expect(insert).toHaveBeenCalledWith(expect.objectContaining({ action_type: 'impersonate_start', user_id: 'admin@example.test' }))
  vi.spyOn(console, 'error').mockImplementation(() => {})
  insert.mockResolvedValueOnce({ error: { message: 'database unavailable' } })
  expect((await post(other)).status).toBe(500)
  vi.restoreAllMocks()
})

it('blocks delivery and simulation if manage is removed for an otherwise active admin', async () => {
  management.mockResolvedValueOnce({}).mockResolvedValue(null)
  expect((await get(other)).status).toBe(403)
  single.mockResolvedValue({ data: { role: 'admin',session_id:admin } })
  expect((await post(other)).status).toBe(403)
  expect(insert).not.toHaveBeenCalled()
})