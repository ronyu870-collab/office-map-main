import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { AdminOperatorContext } from '@/src/app/admin/adminOperatorEmail'
import { adminReturnUrl, rememberAdminLocation } from '@/src/services/impersonationReturn'
import { UserManager, userProfileFields } from '../UserManager'

vi.mock('@/src/lib/system-config/client', async () => {
  const { adminPermissions } = await import('@/src/lib/permissions/testing')
  return { usePermissionContext: () => adminPermissions }
})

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
const period = { year: 2026, quarter: 4 }
const impact = (id: string) => ({
  stock_assignment_count: id === ids.alpha ? 3 : 0,
  future_assignment_count: id === ids.alpha ? 2 : 0,
  review_version: 'a'.repeat(32),
})
const snapshot = (rows: Array<{ user_id: string }>) => ({
  period, assignments: rows.map(({ user_id }) => ({ user_id, ...impact(user_id) })),
})
const account = (user_id: string, chinese_name: string, role = 'editor', disabled = false, extra: Record<string, unknown> = {}) => ({
  user_id, chinese_name, full_name: user_id === ids.alpha ? 'Qing Zhou' : null, role, disabled, is_offboarded: false,
  isDormant: user_id === ids.alpha, must_change_password: false, has_active_session: !disabled,
  gender: user_id === ids.alpha ? 'F' : null, title: user_id === ids.alpha ? 'Senior Associate' : null,
  phone: '13000000000', email: `${user_id[0]}@example.test`, last_sign_in_at: null, created_at: '2026-01-10T00:00:00Z',
  ...extra,
})
const login = (id: string, created_at: string, result: string) => ({ id, action: 'login', created_at, result })
const business = (id: number, name: string, at: string) => ({
  id, action_type: 'PITCH_EXPORT', occurred_at: at, module: 'pitch', target_name: name, request_source: 'server', outcome: 'success',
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
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
    if (init.method === 'POST') return Response.json({ success: true, userId: ids.alpha, temporaryPassword: 'Synthetic-Only-42!' })
    if (init.method === 'PATCH') {
      const body = JSON.parse(String(init.body))
      mocks.patch(body)
      rows = rows.map(row => row.user_id !== body.userId ? row
        : body.action === 'offboard' ? { ...row, disabled: true, is_offboarded: true, has_active_session: false }
        : body.action === 'force_logout' ? { ...row, has_active_session: false }
        : body.action === 'update_role' ? { ...row, role: body.role }
        : body.action === 'set_status' ? { ...row, disabled: body.disabled } : { ...row, chinese_name: body.chinese_name, gender: body.gender ?? row.gender })
      return Response.json({ success: true, message: body.action === 'force_logout' ? '已强制下线' : '账号状态已更新' })
    }
    if (url.includes('view=user_assignments')) {
      return Response.json({
        period, stockBuildings: [{ id: 'b-1', name: '国贸三期A座', grade: '甲级', submarket: 'CBD', district: '朝阳区' }],
        futureSupplies: [{ id: 'f-1', name: 'CBD Z6 项目', grade: '甲级', submarket: 'CBD', district: '朝阳区', record_year: 2027, record_quarter: 1 }],
      })
    }
    if (url.endsWith('view=assignments')) return Response.json(snapshot(rows))
    return Response.json({ users: rows })
  }))
})
afterEach(() => { cleanup(); history.replaceState(null, '', '/'); vi.resetAllMocks(); vi.restoreAllMocks(); vi.unstubAllGlobals() })

it('shows a dismissible error and allows a second simulation from the directory', async () => {
  vi.spyOn(window, 'confirm').mockReturnValue(true)
  mocks.start.mockRejectedValueOnce(new Error('当前会话已过期')).mockRejectedValueOnce(new Error('请重试'))
  mount()
  const quick = await screen.findByRole('button', { name: '模拟 周青' })
  fireEvent.click(quick)
  expect(await screen.findByRole('alert')).toHaveTextContent('当前会话已过期')
  fireEvent.click(screen.getByRole('button', { name: '关闭模拟错误' }))
  expect(screen.queryByRole('alert')).toBeNull()
  fireEvent.click(quick)
  expect(await screen.findByRole('alert')).toHaveTextContent('请重试')
  expect(mocks.start).toHaveBeenCalledTimes(2)
})

it('restores a profile or list with private search, filters and ordering after leaving simulation', async () => {
  history.replaceState(null, '', '/admin?section=users#directory')
  const view = mount()
  await screen.findByText('周青')
  fireEvent.click(screen.getByRole('button', { name: /^在职/ }))
  fireEvent.change(screen.getByLabelText('按角色筛选'), { target: { value: 'editor' } })
  fireEvent.click(screen.getByRole('button', { name: '姓名' }))
  const search = screen.getByPlaceholderText(/搜索姓名/)
  fireEvent.change(search, { target: { value: '2@example.test' } })
  expect(location.href).not.toContain('example.test')
  expect(screen.queryByText('李航')).toBeNull()
  await select('周青')
  const params = new URLSearchParams(location.search)
  expect(Object.fromEntries(params)).toMatchObject({
    filter: 'active', role: 'editor', sort: 'name', direction: 'asc', userId: ids.alpha, search: 'local',
  })
  rememberAdminLocation(ids.operator, ids.alpha)
  view.unmount()
  history.replaceState(null, '', adminReturnUrl(ids.operator))
  const restored = mount()
  await screen.findByRole('article', { name: '周青' })
  fireEvent.click(screen.getByRole('button', { name: '返回用户列表' }))
  expect(location.search).not.toContain('userId')
  rememberAdminLocation(ids.operator, ids.alpha)
  restored.unmount()
  history.replaceState(null, '', adminReturnUrl(ids.operator))
  mount()
  await screen.findByText('周青')
  expect(screen.queryByRole('article')).toBeNull()
  expect(screen.getByPlaceholderText(/搜索姓名/)).toHaveValue('2@example.test')
  expect(screen.getByLabelText('按角色筛选')).toHaveValue('editor')
  expect(screen.getByRole('button', { name: /^在职/ })).toHaveAttribute('aria-pressed', 'true')
  expect(screen.getByRole('button', { name: '姓名' })).toHaveClass('text-[#003e7e]')
  fireEvent.click(screen.getByRole('button', { name: '重置筛选' }))
  expect(location.search + location.hash).toBe('?section=users#directory')
  expect(screen.getByText('李航')).toBeVisible()
})

it('keeps a previously restored private search after a new filter is applied', async () => {
  history.replaceState(null, '', '/admin?section=users')
  sessionStorage.setItem(`admin:user-search:${ids.operator}:${ids.operator}`, '周青')
  mount()
  await screen.findByText('周青')
  fireEvent.click(screen.getByRole('button', { name: /^在职/ }))
  expect(new URLSearchParams(location.search).get('search')).toBe('local')
  expect(screen.getByPlaceholderText(/搜索姓名/)).toHaveValue('周青')
  expect(screen.queryByText('李航')).toBeNull()
})

it('keeps the mobile sorting control and desktop table on the same URL state', async () => {
  history.replaceState(null, '', '/admin?section=users')
  mount()
  await screen.findByText('周青')
  const sorting = screen.getByLabelText('目录排序')
  fireEvent.change(sorting, { target: { value: 'buildings:desc' } })
  expect(location.search).toContain('sort=buildings&direction=desc')
  fireEvent.click(screen.getByRole('button', { name: '姓名' }))
  expect(sorting).toHaveValue('name:asc')
  fireEvent.change(sorting, { target: { value: 'smart' } })
  expect(location.search).toBe('?section=users')
})

it('offers a way back when a linked account no longer exists', async () => {
  history.replaceState(null, '', '/admin?section=users&role=editor&userId=missing')
  mount()
  await screen.findByText(/当前目录中未找到该用户/)
  fireEvent.click(screen.getByRole('button', { name: '返回用户列表' }))
  expect(location.search).toBe('?section=users&role=editor')
  expect(screen.queryByText(/当前目录中未找到该用户/)).toBeNull()
})

it('keeps the English name and a labelled details control with the user row', async () => {
  mount()
  const name = await screen.findByText('Qing Zhou')
  expect(name).toHaveAttribute('data-user-english-name')
  const row = within(name.closest('tr')!)
  expect(row.getByText('详情', { selector: 'summary' })).toHaveClass('min-h-11')
  expect(row.getByText('详情', { selector: 'summary' }).closest('details')).toHaveTextContent('2@example.test')
})

it('confirms the named account in read-only mode, blocks duplicate submissions and releases a failed attempt', async () => {
  const request = defer<void>()
  mocks.start.mockReturnValueOnce(request.promise).mockRejectedValueOnce(new Error('模拟未能开始'))
  const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValue(true)
  mount()
  const profile = await select('周青')
  fireEvent.click(profile.getByRole('button', { name: '模拟该用户视角' }))
  expect(confirm.mock.calls[0][0]).toMatch(/周青[\s\S]*只读/)
  expect(mocks.start).not.toHaveBeenCalled()
  fireEvent.click(profile.getByRole('button', { name: '模拟该用户视角' }))
  fireEvent.click(profile.getByRole('button', { name: '正在进入…' }))
  expect(mocks.start).toHaveBeenCalledExactlyOnceWith(ids.alpha, ids.operator, expect.any(AbortSignal))
  await act(async () => request.resolve())
  expect(profile.getByRole('button', { name: '正在进入…' })).toBeDisabled()
  fireEvent.click(screen.getByRole('button', { name: /^李航/ }))
  expect(mocks.start.mock.calls[0][2].aborted).toBe(true)
  const next = within(screen.getByRole('article', { name: '李航' }))
  fireEvent.click(next.getByRole('button', { name: '模拟该用户视角' }))
  expect(await next.findByRole('alert')).toHaveTextContent('模拟未能开始')
  expect(next.getByRole('button', { name: '模拟该用户视角' })).toBeEnabled()
})

it.each(['林管理员', '王瑜'])('suppresses simulation for %s', async name => {
  mount()
  await screen.findByText('周青')
  const profile = await select(name)
  expect(profile.queryByRole('button', { name: '模拟该用户视角' })).toBeNull()
  expect(mocks.start).not.toHaveBeenCalled()
})

it('discards old permission and audit replies and points both timelines to the selected UUID', async () => {
  const oldBusiness = defer<unknown>()
  const oldAuth = defer<unknown>()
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
  for (const request of [mocks.business]) expect(request.mock.calls[0].at(-1)?.aborted).toBe(true)
  expect(mocks.auth.mock.calls.slice(0, 2).every(([, signal]) => signal.aborted)).toBe(true)
  expect(mocks.business).toHaveBeenLastCalledWith([ids.beta, '3@example.test'], expect.any(AbortSignal))
  await act(async () => {
    oldBusiness.resolve({ data: [business(100, '过期的周青提案', '2026-12-11T23:00:00Z')], error: null })
    oldAuth.resolve({ data: [], error: null })
  })
  expect(await profile.findByText('登录了系统')).toBeVisible()
  expect(await profile.findByText(/李航提案 1/)).toBeVisible()
  expect(profile.getByText('登录失败')).toBeVisible()
  expect(profile.getAllByRole('listitem')).toHaveLength(10)
  expect(profile.queryByText(/过期的周青提案/)).toBeNull()
  const href = `/admin?section=logs&userId=${ids.beta}`
  expect(profile.getByRole('link', { name: '查看全部审计' })).toHaveAttribute('href', href)
  expect(profile.getByRole('link', { name: /在审计中心查看完整轨迹/ })).toHaveAttribute('href', href)
  expect(profile.queryByRole('link', { name: /调整细项权限/ })).toBeNull()
  expect(mocks.grants).not.toHaveBeenCalled()
})

it('keeps saving and disabling usable when permission and audit reads fail', async () => {
  mocks.business.mockRejectedValue(new Error('audit unavailable'))
  mocks.auth.mockRejectedValue(new Error('audit unavailable'))
  vi.spyOn(window, 'confirm').mockReturnValue(true)
  mount()
  let profile = await select('周青')
  expect(await profile.findByText('暂时无法读取近期操作。')).toBeVisible()
  fireEvent.change(profile.getByLabelText('中文名'), { target: { value: '周青新名' } })
  fireEvent.click(profile.getByRole('button', { name: '保存资料' }))
  expect(await screen.findByText('用户资料和角色已更新')).toBeVisible()
  profile = within(screen.getByRole('article', { name: '周青新名' }))
  fireEvent.click(profile.getByText('账号安全'))
  fireEvent.click(profile.getByRole('button', { name: '标记已离职' }))
  await profile.findByText('已离职')
  expect(profile.queryByRole('button', { name: '模拟该用户视角' })).toBeNull()
  expect(mocks.patch.mock.calls.map(([body]) => [body.userId, body.action])).toEqual([[ids.alpha, 'update_profile'], [ids.alpha, 'offboard']])
})

function changeDirectoryOnRefresh(changes: Record<string, string>) {
  const base = vi.mocked(fetch).getMockImplementation()!
  vi.mocked(fetch).mockImplementation(async (url, init) => {
    const response = await base(url, init)
    if (!String(url).includes('view=directory')) return response
    const { users } = await response.json()
    return Response.json({ users: users.map((row: { user_id: string }) =>
      row.user_id === ids.beta ? { ...row, ...changes } : row) })
  })
}

it.each([
  ['强制下线', '角色', 'viewer', { role: 'viewer' }],
  ['生成临时密码', '邮箱 *', 'new@example.test', { email: 'new@example.test' }],
  ['临时停用账号', '手机号 *', '13100000000', { phone: '13100000000' }],
] as const)('blocks saving a stale profile after %s and preserves the original draft until confirmed reload',
  async (action, field, value, changes) => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)
    mount()
    const profile = await select('李航')
    changeDirectoryOnRefresh(changes)
    fireEvent.change(profile.getByLabelText('职位'), { target: { value: '本地修改' } })
    fireEvent.click(profile.getByRole('button', { name: action }))
    if (action === '生成临时密码') fireEvent.click(await screen.findByText('我已保存'))
    expect(await profile.findByText(/已保留当前草稿/)).toBeVisible()
    expect(profile.getByLabelText('职位')).toHaveValue('本地修改')
    expect(profile.getByLabelText('角色')).toHaveValue('editor')
    expect(profile.getByLabelText('邮箱 *')).toHaveValue('3@example.test')
    const save = profile.getByRole('button', { name: '保存资料' })
    expect(save).toBeDisabled()
    fireEvent.submit(save.closest('form')!)
    expect(mocks.patch.mock.calls.some(([request]) => request.action.startsWith('update_'))).toBe(false)
    const reload = profile.getByRole('button', { name: '载入最新资料' })
    confirm.mockReturnValueOnce(false)
    fireEvent.click(reload)
    expect(profile.getByLabelText('职位')).toHaveValue('本地修改')
    expect(save).toBeDisabled()
    fireEvent.click(reload)
    expect(profile.getByLabelText(field)).toHaveValue(value)
    expect(profile.queryByText(/已保留当前草稿/)).toBeNull()
    expect(save).toBeDisabled()
    fireEvent.change(profile.getByLabelText('职位'), { target: { value: '重新核对' } })
    expect(save).toBeEnabled()
  })

it('takes the whole refreshed profile when clean, but keeps an in-progress edit after a status-only refresh', async () => {
  vi.spyOn(window, 'confirm').mockReturnValue(true)
  mount()
  const profile = await select('李航')
  changeDirectoryOnRefresh({ email: 'new@example.test', role: 'viewer' })
  fireEvent.click(profile.getByRole('button', { name: '强制下线' }))
  await waitFor(() => expect(profile.getByLabelText('邮箱 *')).toHaveValue('new@example.test'))
  expect(profile.getByLabelText('角色')).toHaveValue('viewer')
  expect(profile.queryByText('有未保存修改')).toBeNull()
  fireEvent.change(profile.getByLabelText('职位'), { target: { value: '草稿职务' } })
  fireEvent.click(profile.getByRole('button', { name: '临时停用账号' }))
  await profile.findByText('重新启用账号')
  expect(profile.getByLabelText('职位')).toHaveValue('草稿职务')
  expect(profile.getByRole('button', { name: '保存资料' })).toBeEnabled()
  expect(profile.queryByText(/已保留当前草稿/)).toBeNull()
})

it('blocks an unverified refresh and rechecks the baseline before allowing a retained draft to save', async () => {
  vi.spyOn(window, 'confirm').mockReturnValue(true)
  mount()
  const profile = await select('李航')
  const base = vi.mocked(fetch).getMockImplementation()!
  let offline = true
  vi.mocked(fetch).mockImplementation(async (url, init) => {
    if (offline && String(url).includes('view=directory')) return Response.json({ error: 'offline' }, { status: 503 })
    return base(url, init)
  })
  fireEvent.change(profile.getByLabelText('职位'), { target: { value: '草稿' } })
  fireEvent.click(profile.getByRole('button', { name: '强制下线' }))
  expect(await profile.findByText(/未能核对该用户的最新资料/)).toBeVisible()
  expect(profile.getByRole('button', { name: '保存资料' })).toBeDisabled()
  offline = false
  fireEvent.click(profile.getByRole('button', { name: '重试读取' }))
  await waitFor(() => expect(profile.getByRole('button', { name: '保存资料' })).toBeEnabled())
  expect(profile.getByLabelText('职位')).toHaveValue('草稿')
})

it('sends only the expected and requested roles for individual viewer and editor changes', async () => {
  vi.spyOn(window, 'confirm').mockReturnValue(true)
  mount()
  const profile = await select('李航')
  for (const [expectedRole, role] of [['editor', 'viewer'], ['viewer', 'editor']]) {
    fireEvent.change(profile.getByLabelText('角色'), { target: { value: role } })
    const save = profile.getByRole('button', { name: /保存并设为/ })
    await waitFor(() => expect(save).toBeEnabled())
    fireEvent.click(save)
    await profile.findByRole('button', { name: '保存资料' })
    expect(mocks.patch).toHaveBeenLastCalledWith({ action: 'update_role', userId: ids.beta, expectedRole, role })
  }
})

it('creates an account without password entry or assignment and offers one-click copy after creation and reset', async () => {
  const writeText = vi.fn().mockResolvedValue(undefined)
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
  vi.spyOn(window, 'confirm').mockReturnValue(true)
  mount()
  fireEvent.click(await screen.findByRole('button', { name: '新增用户' }))
  const form = within(await screen.findByRole('dialog'))
  expect(form.queryByLabelText(/初始密码|楼宇/)).toBeNull()
  expect(form.getAllByRole('option').map(item => item.getAttribute('value'))).toEqual(['viewer','editor','admin'])
  fireEvent.change(form.getByLabelText('邮箱 *'), { target: { value: 'new@example.test' } })
  fireEvent.change(form.getByLabelText('手机号 *'), { target: { value: '13000000000' } })
  fireEvent.click(form.getByText('创建用户'))
  fireEvent.click(await screen.findByText('一键复制'))
  expect(writeText).toHaveBeenCalledWith(expect.stringContaining('Synthetic-Only-42!'))
  const create = vi.mocked(fetch).mock.calls.find(([url]) => url === '/api/admin/create-user')
  expect(JSON.parse(String(create?.[1]?.body))).not.toHaveProperty('password')
  fireEvent.click(screen.getByText('我已保存'))
  const profile = await select('周青')
  fireEvent.click(profile.getByText('账号安全'))
  fireEvent.click(profile.getByText('生成临时密码'))
  fireEvent.click(await screen.findByText('一键复制'))
  expect(writeText).toHaveBeenCalledTimes(2)
  Reflect.deleteProperty(navigator, 'clipboard')
})

it('previews both counts, honours cancellation, then marks a departed user without a handover', async () => {
  const confirm = vi.spyOn(window,'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true)
  mount()
  const profile = await select('周青')
  const offboard = profile.getByRole('button',{name:'标记已离职'})
  fireEvent.click(offboard)
  await waitFor(() => expect(confirm).toHaveBeenCalledWith(expect.stringMatching(/周青[\s\S]*存量楼宇 3 栋[\s\S]*未来供应 2 项/)))
  expect(mocks.patch).not.toHaveBeenCalled()
  fireEvent.click(offboard)
  await profile.findByText('已离职')
  expect(mocks.patch).toHaveBeenCalledExactlyOnceWith({ action:'offboard', userId:ids.alpha, expectedImpact: impact(ids.alpha) })
  expect(profile.queryByText('重新启用账号')).toBeNull()
  expect(profile.queryByText('标记已离职')).toBeNull()
})

it('supports the dormant landing filter and restores all users when cleared', async () => {
  render(<UserManager initialDormant />);
  expect(await screen.findByText('周青')).toBeVisible();
  expect(screen.queryByText('李航')).toBeNull();
  expect(screen.getByText('超180天未登录', { selector: 'span' })).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: /取消筛选/ }));
  expect(screen.getByText('李航')).toBeVisible();
});

it('filters by status and role, displays assigned buildings, normalizes gender selector, and supports force logout', async () => {
  vi.spyOn(window, 'confirm').mockReturnValue(true)
  mount()
  await screen.findByText('周青')

  const statusGroup = within(screen.getByRole('group', { name: '按账号状态筛选' }))
  fireEvent.click(statusGroup.getByRole('button', { name: /^临时停用/ }))
  expect(screen.getByText('王瑜')).toBeVisible()
  expect(screen.queryByText('周青')).toBeNull()

  fireEvent.click(statusGroup.getByRole('button', { name: /^全部/ }))
  fireEvent.change(screen.getByLabelText('按角色筛选'), { target: { value: 'admin' } })
  expect(screen.getByText('林管理员')).toBeVisible()
  expect(screen.queryByText('周青')).toBeNull()

  fireEvent.click(screen.getByRole('button', { name: '重置筛选' }))
  const profile = await select('周青')

  expect(await profile.findByText('国贸三期A座')).toBeVisible()
  expect(profile.getByText('CBD Z6 项目')).toBeVisible()
  expect(profile.getByRole('link', { name: /前往任务分配交接/ })).toHaveAttribute('href', `/admin?section=submissions&tab=assign&ownerId=${ids.alpha}&kind=stock&returnYear=2026&returnQuarter=4`)
  expect(profile.getByRole('link', { name: /交接 2027/ })).toHaveAttribute('href',
    `/admin?section=submissions&tab=assign&ownerId=${ids.alpha}&kind=future&returnYear=2027&returnQuarter=1`)

  expect(profile.getByRole('button', { name: '女' })).toHaveAttribute('aria-pressed', 'true')
  fireEvent.click(profile.getByRole('button', { name: '强制下线' }))
  await waitFor(() => expect(mocks.patch).toHaveBeenCalledWith({ action: 'force_logout', userId: ids.alpha }))
});

it('sorts active before disabled, folds offboarded users at the bottom until expanded, and supports batch actions', async () => {
  vi.spyOn(window, 'confirm').mockReturnValue(true)
  const offboardedId = '55555555-5555-4555-8555-555555555555'
  const baseFetch = vi.mocked(fetch).getMockImplementation()!
  vi.mocked(fetch).mockImplementation(async (url, init) => {
    if (String(url).includes('view=directory')) {
      const res = await baseFetch(url, init)
      const json = await res.json()
      return Response.json({
        users: [
          account(offboardedId, '离职同事', 'editor', true, { is_offboarded: true }),
          ...json.users,
        ],
      })
    }
    return baseFetch(url, init)
  })

  mount()
  await screen.findByText('周青')
  // A temporary suspension must stay visible with its reactivation entry point.
  expect(screen.queryByText('离职同事')).toBeNull()
  expect(screen.getByText('王瑜')).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: /已离职人员（1 人/ }))
  expect(screen.getByText('离职同事')).toBeVisible()
  expect(screen.getByText('王瑜')).toBeVisible()

  // Batch select two active users and batch force logout
  fireEvent.click(screen.getByLabelText('选择 周青'))
  fireEvent.click(screen.getByLabelText('选择 李航'))
  expect(screen.getByText('已选 2 人')).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: '批量下线' }))
  await waitFor(() => expect(mocks.patch).toHaveBeenCalledWith({ action: 'force_logout', userId: ids.alpha }))
  expect(mocks.patch).toHaveBeenCalledWith({ action: 'force_logout', userId: ids.beta })
});

it('auto-opens a requested user from notification deep link and shows pending temporary password notice after reset', async () => {
  vi.spyOn(window, 'confirm').mockReturnValue(true)
  render(<UserManager initialUserId={ids.alpha} />)
  const article = await screen.findByRole('article')
  expect(within(article).getByRole('heading', { name: '周青' })).toBeVisible()
  fireEvent.click(within(article).getByText('生成临时密码'))
  fireEvent.click(await screen.findByText('我已保存'))
  expect(within(article).getByText(/该账号已有待使用的临时密码/)).toBeVisible()
})

it('新建与编辑仅保留用户资料，旧稿夹带的认证、重置和确认字段不会进入表单', () => {
  const fields = { role: 'editor' as const, chinese_name: '演示甲', full_name: 'Example',
    email: 'sample@example.invalid', phone: '', gender: '', title: '顾问', internal_number: '12' }
  const legacy = { ...fields, password: 'discard', auth: {}, otp: 'discard', admin_confirmed: true,
    force_logout: true, resetPassword: true, encrypted_password: 'discard', app_metadata: {} }
  expect(userProfileFields(legacy)).toEqual(fields)
})

it('blocks demotion while assignments remain and sends role-only payloads for eligible colleagues', async () => {
  vi.spyOn(window, 'confirm').mockReturnValue(true)
  mount()
  const profile = await select('周青')
  fireEvent.change(profile.getByLabelText('角色'), { target: { value: 'viewer' } })
  expect(profile.getByRole('button', { name: /保存并设为/ })).toBeDisabled()
  expect(profile.getByText(/名下仍有项目/)).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: '返回用户列表' }))
  fireEvent.click(screen.getByLabelText('全选可操作用户'))
  expect(screen.getByText('已选 2 人')).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: '设为查看' }))
  const result = within(await screen.findByRole('dialog', { name: '批量操作结果' }))
  expect(result.getByText(/名下仍有项目/)).toBeVisible()
  expect(mocks.patch).toHaveBeenCalledExactlyOnceWith({
    action: 'update_role', userId: ids.beta, role: 'viewer', expectedRole: 'editor',
  })
  fireEvent.click(result.getByRole('button', { name: '仅保留失败项重试' }))
  expect(screen.getByLabelText('选择 周青')).toBeChecked()
  expect(screen.getByLabelText('选择 李航')).not.toBeChecked()
})

it('reviews every visible active user and release count before sending the reviewed snapshot', async () => {
  mount()
  await screen.findByText('周青')
  expect(screen.queryByLabelText('选择 王瑜')).toBeNull()
  expect(screen.queryByLabelText('选择 林管理员')).toBeNull()
  fireEvent.click(screen.getByLabelText('全选可操作用户'))
  fireEvent.click(screen.getByText('批量标记离职'))
  const dialog = within(screen.getByRole('dialog', { name: '确认批量离职' }))
  expect(dialog.getByText('周青').closest('li')).toHaveTextContent('存量 3 栋 · 未来供应 2 项')
  expect(dialog.getByText('李航').closest('li')).toHaveTextContent('存量 0 栋 · 未来供应 0 项')
  expect(dialog.getAllByRole('listitem')).toHaveLength(2)
  fireEvent.click(dialog.getByText('取消'))
  expect(mocks.patch).not.toHaveBeenCalled()
  fireEvent.change(screen.getByPlaceholderText('搜索姓名、邮箱、电话或角色'), { target: { value: '周青' } })
  expect(screen.queryByText('批量标记离职')).toBeNull()
  fireEvent.click(screen.getByLabelText('全选可操作用户'))
  fireEvent.click(screen.getByText('批量标记离职'))
  const current = within(screen.getByRole('dialog', { name: '确认批量离职' }))
  expect(current.queryByText('李航')).toBeNull()
  fireEvent.click(current.getByText('确认 1 人离职'))
  await waitFor(() => expect(mocks.patch).toHaveBeenCalledExactlyOnceWith({
    action: 'offboard', userId: ids.alpha, expectedImpact: impact(ids.alpha),
  }))
})

it('keeps export and departure unavailable for a partial snapshot instead of exporting missing counts as zero', async () => {
  const baseFetch = vi.mocked(fetch).getMockImplementation()!
  vi.mocked(fetch).mockImplementation(async (url, init) => String(url).endsWith('view=assignments')
    ? Response.json(snapshot([{ user_id: ids.beta }])) : baseFetch(url, init))
  mount()
  await screen.findByText('任务统计加载失败')
  fireEvent.click(screen.getByLabelText('全选可操作用户'))
  expect(screen.getByText('批量标记离职')).toBeDisabled()
  expect(screen.getByText('导出选中')).toBeDisabled()
  expect(screen.getByText('设为查看')).toBeDisabled()
  expect(mocks.patch).not.toHaveBeenCalled()
})

it('reactivates a temporarily disabled account and reports actual permission availability', async () => {
  vi.spyOn(window, 'confirm').mockReturnValue(true)
  mount()
  const profile = await select('王瑜')
  expect(profile.getAllByText('账号临时停用').length).toBeGreaterThan(0)
  expect(profile.queryByText('已开放')).toBeNull()
  fireEvent.click(profile.getByText('重新启用账号'))
  await waitFor(() => expect(mocks.patch).toHaveBeenCalledExactlyOnceWith({
    action: 'set_status', userId: ids.disabled, disabled: false,
  }))
  expect(await profile.findByText('临时停用账号')).toBeVisible()
  expect(profile.getAllByText('已开放').length).toBeGreaterThan(0)
  expect(profile.queryByText('账号临时停用')).toBeNull()
})

it('requires explicit confirmation for creating an administrator', async () => {
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
  mount()
  fireEvent.click(await screen.findByRole('button', { name: '新增用户' }))
  const form = within(await screen.findByRole('dialog'))
  fireEvent.change(form.getByLabelText('邮箱 *'), { target: { value: 'admin@example.test' } })
  fireEvent.change(form.getByLabelText('手机号 *'), { target: { value: '13000000000' } })
  fireEvent.change(form.getByRole('combobox'), { target: { value: 'admin' } })
  fireEvent.click(form.getByText('创建用户'))
  expect(confirm).toHaveBeenCalledWith(expect.stringMatching(/admin@example.test.*管理员/))
  expect(vi.mocked(fetch).mock.calls.some(([url]) => url === '/api/admin/create-user')).toBe(false)
  expect(form.getByLabelText('邮箱 *')).toHaveValue('admin@example.test')
})

it('displays every failure with the affected account and allows retrying just visible failures', async () => {
  vi.spyOn(window, 'confirm').mockReturnValue(true)
  const baseFetch = vi.mocked(fetch).getMockImplementation()!
  const rows = [account(ids.alpha, '周青'), account(ids.beta, '李航'), account('5', '王瑜'), account('6', '何雨')]
  vi.mocked(fetch).mockImplementation(async (url, init) => {
    if (String(url).endsWith('view=directory')) return Response.json({ users: rows })
    if (String(url).endsWith('view=assignments')) return Response.json(snapshot(rows))
    if (init?.method === 'PATCH') {
      const { userId } = JSON.parse(String(init.body))
      if (userId !== '6') return Response.json({ error: '更新失败 ' + userId[0] }, { status: 409 })
    }
    return baseFetch(url, init)
  })
  mount()
  await screen.findByText('周青')
  fireEvent.click(screen.getByLabelText('全选可操作用户'))
  fireEvent.click(screen.getByText('批量下线'))
  const result = within(await screen.findByRole('dialog', { name: '批量操作结果' }))
  expect(result.getAllByRole('listitem')).toHaveLength(3)
  expect(result.getByText('更新失败 5').closest('li')).toHaveTextContent('王瑜')
  fireEvent.click(result.getByText('仅保留失败项重试'))
  expect(screen.getByText('已选 3 人')).toBeVisible()
  expect(screen.getByLabelText('选择 何雨')).not.toBeChecked()
})

it('labels projects outside assignment scope and only offers handover links for eligible periods', async () => {
  const baseFetch = vi.mocked(fetch).getMockImplementation()!
  vi.mocked(fetch).mockImplementation(async (url, init) => String(url).includes('view=user_assignments')
    ? Response.json({
      period, stockBuildings: [{ id: 'archived', name: '旧楼宇', handover_block: '免填报' }],
      futureSupplies: [
        { id: 'entered', name: '新楼宇', record_year: 2026, record_quarter: 4, handover_block: '项目已入市' },
        { id: 'next', name: '明年项目', record_year: 2027, record_quarter: 1, handover_block: null },
      ],
    }) : baseFetch(url, init))
  mount()
  const profile = await select('周青')
  expect(await profile.findByText(/有 2 项不在任务分配范围/)).toBeVisible()
  expect(profile.getByText('旧楼宇 · 免填报')).toBeVisible()
  expect(profile.getByText('新楼宇 · 2026Q4 · 项目已入市')).toBeVisible()
  expect(profile.queryByRole('link', { name: '交接 2026Q4' })).toBeNull()
  expect(profile.getByRole('link', { name: /前往任务分配交接/ })).toHaveAttribute('href',
    `/admin?section=submissions&tab=assign&ownerId=${ids.alpha}&kind=future&returnYear=2027&returnQuarter=1`)
})
