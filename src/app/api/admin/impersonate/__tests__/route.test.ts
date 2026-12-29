const control = vi.hoisted(() => vi.fn())
vi.mock('@/src/lib/system-config/service', () => ({ configClient: () => ({ rpc: control }) }))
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
const session = '33333333-3333-4333-8333-333333333333'
const profile = { user_id: other, role: 'editor', email: 'other@example.test' }

function get(id: string) {
  return GET(new NextRequest(`https://site.example.test/api/admin/impersonate?user_id=${id}`, {
    headers: { Authorization: 'Bearer test-token' },
  }))
}

function post(id: string, action = 'impersonate_start', binding?: string, projected = other) {
  return POST(new NextRequest('https://site.example.test/api/admin/impersonate', {
    method: 'POST', headers: { Authorization: 'Bearer test-token', ...(binding && {
      'X-Colliers-Impersonate-Session': binding, 'X-Colliers-Impersonate-User': projected,
    }) },
    body: JSON.stringify({ action, operation_id: admin, operation_seq: 1, target_user_id: id, session_id: binding, target_email: 'ignored@example.invalid' }),
  }))
}

beforeEach(() => {
  management.mockResolvedValue({})
  control.mockImplementation(async (_rpc, params) => {
    if (params.p_action === 'end') return { data: { ended: true, session_id: params.p_session } }
    return { data: {
      active: true, session_id: params.p_action === 'switch' ? '44444444-4444-4444-8444-444444444444' : session,
      admin_user_id: admin, user_id: params.p_target, operation_seq: params.p_operation_seq,
    } }
  })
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
  expect((await post(other, 'impersonate_end')).status).toBe(403)
  expect(control).not.toHaveBeenCalled()
  expect((await post(other, 'impersonate_end', session)).status).toBe(200)
  expect(control).toHaveBeenCalledWith('impersonation_control_v1', { p_action: 'end', p_session: session, p_target: other })
})

it('keeps the role gate and requires a successful audit before starting', async () => {
  single.mockReset().mockResolvedValueOnce({ data: { role: 'viewer' } }).mockResolvedValue({ data: { role: 'admin',session_id:admin } })
  expect((await get(other)).status).toBe(403)
  expect(getUserById).not.toHaveBeenCalled()
  expect((await post(other)).status).toBe(200)
  expect(getUser).toHaveBeenCalledWith('test-token')
  expect(control).toHaveBeenCalledWith('impersonation_control_v1', { p_action: 'start', p_operation_id: admin, p_operation_seq: 1, p_session: null, p_target: other })
  expect(insert).not.toHaveBeenCalled()
  control.mockResolvedValueOnce({ error: { message: 'database unavailable' } })
  expect((await post(other)).status).toBe(503)
})

it('passes an interrupted operation through the same awaited transaction even before a session exists', async () => {
  control.mockResolvedValueOnce({ data: { ended: true, operation_id: admin } })
  expect(await (await post(other, 'impersonate_cancel')).json()).toEqual({ ended: true, operation_id: admin })
  expect(control).toHaveBeenCalledWith('impersonation_control_v1', {
    p_action: 'cancel', p_operation_id: admin, p_operation_seq: 1, p_session: null, p_target: null,
  })
  control.mockResolvedValueOnce({ error: { code: '40001' } })
  expect((await post(other, 'impersonate_cancel', session)).status).toBe(409)
  expect(getUserById).not.toHaveBeenCalled()
})

it('tells a pre-upgrade login to sign in again when the trusted device is missing', async () => {
  control.mockResolvedValueOnce({ error: { code: '42501', message: 'LOGIN_REVOKED' } })
  const result = await post(other)
  expect(result.status).toBe(403)
  expect((await result.json()).error).toContain('重新登录')
})

it('requires the old target and session before switching and reports concurrent changes', async () => {
  const next = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'
  single.mockReset().mockResolvedValue({ data: { role: 'admin', session_id: admin } })
  expect((await post(next, 'impersonate_switch')).status).toBe(403)
  expect(control).not.toHaveBeenCalled()
  expect((await post(next, 'impersonate_switch', session)).status).toBe(200)
  expect(control).toHaveBeenNthCalledWith(1, 'impersonation_control_v1', { p_action: 'current', p_session: session, p_target: other })
  expect(control).toHaveBeenNthCalledWith(2, 'impersonation_control_v1', { p_action: 'switch', p_operation_id: admin, p_operation_seq: 1, p_session: session, p_target: next })
  control.mockResolvedValueOnce({ error: { code: '40001' } })
  expect((await post(next, 'impersonate_switch', session)).status).toBe(409)
  expect(control).toHaveBeenCalledTimes(3)
})

it('returns neither profiles nor a directory to an unbound tab', async () => {
  single.mockReset().mockResolvedValue({ data: { role: 'admin', session_id: admin } })
  const req = (view: string) => new NextRequest('https://site.example.test/api/admin/impersonate?view=' + view,
    { headers: { Authorization: 'Bearer test-token' } })
  expect((await GET(req('directory'))).status).toBe(403)
  expect(control).not.toHaveBeenCalled()
  control.mockResolvedValueOnce({ data: { user_id: other, session_id: session } })
  const binding = await GET(req('binding'))
  expect(await binding.json()).toEqual({ user_id: other, session_id: session })
  expect(binding.headers.get('Cache-Control')).toBe('private, no-store')
  expect(getUserById).not.toHaveBeenCalled()
})

it('allows a demoted owner to close their exact login binding but cannot expose profiles or switch', async () => {
  single.mockReset().mockResolvedValue({ data: { role: 'viewer', session_id: admin } })
  const req = (view: string) => new NextRequest('https://site.example.test/api/admin/impersonate?view=' + view,
    { headers: { Authorization: 'Bearer test-token' } })
  expect((await GET(req('current'))).status).toBe(403)
  expect((await GET(req('directory'))).status).toBe(403)
  expect((await post(other, 'impersonate_switch', session)).status).toBe(403)
  expect((await post(other, 'impersonate_end')).status).toBe(403)
  expect(control).not.toHaveBeenCalled()
  control.mockResolvedValueOnce({ data: { user_id: other, session_id: session } })
  expect((await GET(req('binding'))).status).toBe(200)
  control.mockResolvedValueOnce({ data: { ended: true, session_id: session } })
  expect((await post(other, 'impersonate_end', session)).status).toBe(200)
  expect(control).toHaveBeenLastCalledWith('impersonation_control_v1', { p_action: 'end', p_session: session, p_target: other })
  expect(getUserById).not.toHaveBeenCalled()
  getUser.mockResolvedValue({ data: { user: null }, error: { status: 401 } })
  expect((await GET(req('binding'))).status).toBe(401)
  expect((await post(other, 'impersonate_end', session)).status).toBe(401)
  expect(control).toHaveBeenCalledTimes(2)
})

it('rejects a target restricted to password change and disallows cross-origin requests', async () => {
  getUserById.mockResolvedValue({ data: { user: { id: other, app_metadata: { must_change_password: true } } } })
  expect((await post(other)).status).toBe(403)
  expect((await POST(new NextRequest('https://site.example.test/api/admin/impersonate', {
    method: 'POST', headers: { Origin: 'https://other.example.test' },
  }))).status).toBe(403)
  expect(control).not.toHaveBeenCalled()
})

it('can close only a timed-out binding before rechecking management and starting again', async () => {
  management.mockResolvedValueOnce(null).mockResolvedValueOnce({})
  control.mockResolvedValueOnce({ data: { expired: true } })
  expect((await post(other)).status).toBe(200)
  expect(management).toHaveBeenCalledTimes(2)
  expect(control.mock.calls.map(([, args]) => args.p_action)).toEqual(['expire', 'start'])
})

it('cannot use expiry to bypass lost management access', async () => {
  management.mockResolvedValue(null)
  control.mockResolvedValueOnce({ data: { expired: true } })
  expect((await post(other)).status).toBe(403)
  expect(getUserById).not.toHaveBeenCalled()
  expect(control).toHaveBeenCalledExactlyOnceWith('impersonation_control_v1', { p_action: 'expire', p_target: null, p_session: null })
})

it('blocks delivery and simulation if manage is removed for an otherwise active admin', async () => {
  management.mockResolvedValueOnce({}).mockResolvedValue(null)
  expect((await get(other)).status).toBe(403)
  single.mockResolvedValue({ data: { role: 'admin',session_id:admin } })
  expect((await post(other)).status).toBe(403)
  expect(insert).not.toHaveBeenCalled()
})

it.each(['impersonate_start', 'impersonate_end', 'impersonate_cancel'])(
  'rejects a missing, incorrect or ambiguous transaction result for %s', async action => {
    single.mockReset().mockResolvedValue({ data: { role: 'admin', session_id: admin } })
    const malformed = action === 'impersonate_start'
      ? [{ active: 'true' }, { admin_user_id: other }, { user_id: admin }, { operation_seq: 0 }, { session_id: '' }]
      : [{ ended: 'true' }, action === 'impersonate_end' ? { session_id: other } : { operation_id: other }]
    const receipt = { active: true, session_id: session, admin_user_id: admin, user_id: other, operation_seq: 1,
      ended: true, operation_id: admin }
    for (const data of [null, {}, [receipt], ...malformed.map(fields => ({ ...receipt, ...fields }))]) {
      control.mockResolvedValueOnce({ data })
      const response = await post(other, action, action === 'impersonate_end' ? session : undefined)
      expect(response.status).toBe(503)
      expect(response.headers.get('cache-control')).toContain('no-store')
      expect(await response.json()).not.toHaveProperty('active')
    }
    expect(insert).not.toHaveBeenCalled()
  })

it.each(['impersonate_start', 'impersonate_end'])('拒绝没有回执的 %s，最长等待三秒', async action => {
  vi.useFakeTimers()
  try {
    const abortSignal = vi.fn<(signal: AbortSignal) => Promise<never>>(() => new Promise<never>(() => {}))
    control.mockReturnValueOnce({ abortSignal })
    const response = post(other, action, action === 'impersonate_end' ? session : undefined)
    const settled = vi.fn()
    void response.then(settled)
    await vi.advanceTimersByTimeAsync(2999)
    expect(settled).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(settled).toHaveBeenCalledOnce()
    expect((await response).status).toBe(503)
    expect(abortSignal.mock.calls[0][0].aborted).toBe(true)
    expect(control).toHaveBeenCalledTimes(1)
  } finally { vi.useRealTimers() }
})
