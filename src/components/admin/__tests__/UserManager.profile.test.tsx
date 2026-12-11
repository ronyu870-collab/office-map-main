import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { AdminOperatorContext } from '@/src/app/admin/adminOperatorEmail'
import { ManagementError } from '@/src/services/aiManagementClient'
import { UserManager } from '../UserManager'

const mocks = vi.hoisted(() => ({
  start: vi.fn(), grants: vi.fn(), business: vi.fn(), auth: vi.fn(), patch: vi.fn(),
}))
vi.mock('@/src/contexts/ImpersonationContext', () => ({ useImpersonation: () => ({ startImpersonation: mocks.start, isImpersonating: false }) }))
vi.mock('@/src/services/aiManagementClient', async load => ({
  ...await load<typeof import('@/src/services/aiManagementClient')>(), requestAiManagement: mocks.grants,
}))
vi.mock('@/src/services/supabaseClient', () => ({
  supabase: {
    auth: { getSession: async () => ({ data: { session: { access_token: 'test-session' } } }) },
    from: () => {
      let users: string[]
      const query = {
        select: () => query, order: () => query, limit: () => query, not: () => query,
        in: (_attribute: string, value: string[]) => { users = value; return query },
        abortSignal: (signal: AbortSignal) => mocks.business(users!, signal),
      }
      return query
    },
    rpc: (_name: string, input: { p_user_id: string; p_action: string }) => ({
      select: () => ({ abortSignal: (signal: AbortSignal) => mocks.auth(input, signal) }),
    }),
  },
}))

const ids = {
  operator: '11111111-1111-4111-8111-111111111111',
  alpha: '22222222-2222-4222-8222-222222222222',
  beta: '33333333-3333-4333-8333-333333333333',
  disabled: '44444444-4444-4444-8444-444444444444',
}
const account = (user_id: string, chinese_name: string, role = 'editor', disabled = false) => ({
  user_id, chinese_name, role, disabled, phone: '13000000000', email: `${user_id[0]}@example.test`, last_sign_in_at: null,
})
const login = (id: string, created_at: string, result: string) => ({ id, action: 'login', created_at, result })
const business = (id: number, name: string, at: string) => ({
  id, action_type: 'PITCH_EXPORT', occurred_at: at, module: 'pitch', target_name: name, request_source: 'server', outcome: 'success',
})
const grant = (userId: string) => ({
  allowed: true, users: [{
    id: userId, name: '合成同事', role: 'editor', query: { enabled: true, valid_until: '2099-01-01T12:00:00Z' },
    management: null, lease: { enabled: true, valid_until: '2020-01-01T12:00:00Z' },
    business: { enabled: false, valid_until: '2099-01-01T12:00:00Z' }, knowledge: null, audit_read: null, audit_export: null,
  }],
})

function defer<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(done => { resolve = done })
  return { promise, resolve }
}

function mount() {
  return render(<AdminOperatorContext.Provider value={{ userId: ids.operator, sessionId: ids.operator, email: '1@example.test' }}>
    <UserManager />
  </AdminOperatorContext.Provider>)
}

async function select(name: string) {
  const row = (await screen.findByText(name, { selector: 'td > div' })).closest('tr')!
  fireEvent.click(within(row).getByRole('button', { name: '管理' }))
  return within(screen.getByRole('article', { name }))
}

beforeEach(() => {
  let rows = [account(ids.operator, '林管理员', 'admin'), account(ids.alpha, '周青'), account(ids.beta, '李航'), account(ids.disabled, '王瑜', 'editor', true)]
  sessionStorage.clear()
  mocks.business.mockResolvedValue({ data: [], error: null })
  mocks.auth.mockResolvedValue({ data: [], error: null })
  mocks.grants.mockImplementation(async (_scope, { search }) => grant(search))
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
    if (init.method === 'PATCH') {
      const body = JSON.parse(String(init.body))
      mocks.patch(body)
      rows = rows.map(row => row.user_id !== body.userId ? row
        : body.action === 'set_status' ? { ...row, disabled: body.disabled } : { ...row, chinese_name: body.chinese_name })
      return Response.json({ success: true, message: '账号状态已更新' })
    }
    if (url.endsWith('view=assignments')) return Response.json({ assignments: [] })
    return Response.json({ users: rows })
  }))
})
afterEach(() => { cleanup(); vi.resetAllMocks(); vi.restoreAllMocks(); vi.unstubAllGlobals() })

it('confirms the named account in read-only mode, blocks duplicate submissions and releases a failed attempt', async () => {
  const request = defer<void>()
  mocks.start.mockReturnValueOnce(request.promise).mockRejectedValueOnce(new Error('模拟未能开始'))
  const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValue(true)
  mount()
  const profile = await select('周青')
  fireEvent.click(profile.getByRole('button', { name: '模拟该用户' }))
  expect(confirm.mock.calls[0][0]).toMatch(/周青[\s\S]*只读/)
  expect(mocks.start).not.toHaveBeenCalled()
  fireEvent.click(profile.getByRole('button', { name: '模拟该用户' }))
  fireEvent.click(profile.getByRole('button', { name: '正在进入…' }))
  expect(mocks.start).toHaveBeenCalledExactlyOnceWith(ids.alpha, ids.operator, expect.any(AbortSignal))
  await act(async () => request.resolve())
  expect(profile.getByRole('button', { name: '正在进入…' })).toBeDisabled()
  fireEvent.click(screen.getByRole('button', { name: /^李航/ }))
  expect(mocks.start.mock.calls[0][2].aborted).toBe(true)
  const next = within(screen.getByRole('article', { name: '李航' }))
  fireEvent.click(next.getByRole('button', { name: '模拟该用户' }))
  expect(await next.findByRole('alert')).toHaveTextContent('模拟未能开始')
  expect(next.getByRole('button', { name: '模拟该用户' })).toBeEnabled()
})

it.each(['林管理员', '王瑜'])('suppresses simulation for %s', async name => {
  mount()
  const profile = await select(name)
  expect(profile.queryByRole('button', { name: '模拟该用户' })).toBeNull()
  expect(mocks.start).not.toHaveBeenCalled()
})

it('discards old permission and audit replies and points both timelines to the selected UUID', async () => {
  const oldGrant = defer<unknown>()
  const oldBusiness = defer<unknown>()
  const oldAuth = defer<unknown>()
  mocks.grants.mockImplementation(async (_scope, { search }) => search === ids.alpha ? oldGrant.promise : grant(ids.beta))
  mocks.business.mockImplementation(async ([userId]) => userId === ids.alpha ? oldBusiness.promise : ({
    data: Array.from({ length: 10 }, (_, i) => business(i, `李航提案 ${i + 1}`, `2026-12-11T00:${String(20-i).padStart(2, '0')}:00Z`)), error: null,
  }))
  mocks.auth.mockImplementation(async ({ p_user_id, p_action }) => p_user_id === ids.alpha ? oldAuth.promise : ({
    data: p_action === 'audit_failed_login' ? [login('two', '2026-12-11T01:00:00Z', 'failed')] : [login('one', '2026-12-11T02:00:00Z', 'success')],
    error: null,
  }))
  mount()
  await select('周青')
  await waitFor(() => expect(mocks.auth).toHaveBeenCalledTimes(2))
  fireEvent.click(screen.getByRole('button', { name: /^李航/ }))
  const profile = within(screen.getByRole('article', { name: '李航' }))
  for (const request of [mocks.grants, mocks.business]) expect(request.mock.calls[0].at(-1)?.aborted).toBe(true)
  expect(mocks.auth.mock.calls.slice(0, 2).every(([, signal]) => signal.aborted)).toBe(true)
  expect(mocks.business).toHaveBeenLastCalledWith([ids.beta, '3@example.test'], expect.any(AbortSignal))
  await act(async () => {
    oldGrant.resolve({ allowed: true, users: [] })
    oldBusiness.resolve({ data: [business(100, '过期的周青提案', '2026-12-11T23:00:00Z')], error: null })
    oldAuth.resolve({ data: [], error: null })
  })
  expect(await profile.findByText('登录了系统')).toBeVisible()
  expect(await profile.findByText(/李航提案 1/)).toBeVisible()
  expect(profile.getByText('登录失败')).toBeVisible()
  expect(profile.getAllByRole('listitem')).toHaveLength(10)
  expect(profile.queryByText(/过期的周青提案/)).toBeNull()
  expect(profile.getByText(/有效 · 2099/)).toBeInTheDocument()
  expect(profile.getByText(/已到期 · 2020/)).toBeInTheDocument()
  const href = `/admin?section=logs&userId=${ids.beta}`
  expect(profile.getByRole('link', { name: '查看全部审计' })).toHaveAttribute('href', href)
  expect(profile.getByRole('link', { name: /在审计中心查看完整轨迹/ })).toHaveAttribute('href', href)
  expect(profile.getByRole('link', { name: '去 AI 管理调整细项权限' })).toHaveAttribute('href', `/admin?section=ai-management&tab=grants&q=${ids.beta}`)
})

it('keeps saving and disabling usable when permission and audit reads fail', async () => {
  mocks.grants.mockRejectedValue(new ManagementError('denied'))
  mocks.business.mockRejectedValue(new Error('audit unavailable'))
  mocks.auth.mockRejectedValue(new Error('audit unavailable'))
  vi.spyOn(window, 'confirm').mockReturnValue(true)
  mount()
  let profile = await select('周青')
  expect(await profile.findByText('当前账号没有查看 AI 资格的权限。')).toBeVisible()
  expect(await profile.findByText('暂时无法读取近期操作。')).toBeVisible()
  fireEvent.change(profile.getByLabelText('中文名'), { target: { value: '周青新名' } })
  fireEvent.click(profile.getByRole('button', { name: '保存资料' }))
  expect(await screen.findByText('用户资料和角色已更新')).toBeVisible()
  profile = within(screen.getByRole('article', { name: '周青新名' }))
  fireEvent.click(profile.getByText('账号安全'))
  fireEvent.click(profile.getByRole('button', { name: '停用账号' }))
  await profile.findByRole('button', { name: '重新启用账号' })
  expect(profile.queryByRole('button', { name: '模拟该用户' })).toBeNull()
  expect(mocks.patch.mock.calls.map(([body]) => [body.userId, body.action])).toEqual([[ids.alpha, 'update_profile'], [ids.alpha, 'set_status']])
})
