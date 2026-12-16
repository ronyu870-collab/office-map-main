import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { SWRConfig } from 'swr'
import { DEFAULT_SYSTEM_CONFIG } from '@/src/lib/system-config'
import { permissionFixture } from '@/src/lib/permissions/testing'
import { AdminOperatorContext } from '@/src/app/admin/adminOperatorEmail'
import { AdminHealthCheckCard } from '../AdminHealthCheckCard'
import { RolePermissionPanel } from '../RolePermissionPanel'
import { SystemSettingsWorkspace } from '../SystemSettingsWorkspace'
import { BackupModal } from '../BackupModal'

const mocks = vi.hoisted(() => ({ fetch: vi.fn(), role: 'admin' as 'admin' | 'viewer' | 'editor', simulation: false }))
vi.mock('../adminRequest', () => ({ authFetch: mocks.fetch }))
vi.mock('next/navigation', () => ({ useRouter: () => ({}) }))
vi.mock('@/src/lib/system-config/client', () => ({
  useSystemConfig: () => DEFAULT_SYSTEM_CONFIG,
  usePermissionContext: () => ({ ...permissionFixture(mocks.role), isImpersonating: mocks.simulation }),
}))
const operator = { userId: 'actor', email: 'operator@test.example', sessionId: 'session' }
const health = { coordinates: [], area: [], unassigned: 3, dormant: 4, snapshot: 'a'.repeat(32),
  inactive: [{ id: 'off', name: '已停用大厦', assignments: 1, drafts: 2 }] }
function mount(node: React.ReactNode) {
  return render(<SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0 }}>
    <AdminOperatorContext.Provider value={operator}>{node}</AdminOperatorContext.Provider>
  </SWRConfig>)
}
beforeEach(() => {
  mocks.role = 'admin'
  mocks.simulation = false
  mocks.fetch.mockImplementation(async (url, init) => {
    if (init?.method === 'PATCH') return JSON.parse(init.body)
    if (url.includes('backup')) return { tables: ['buildings'] }
    if (url.includes('industry')) return { rows: [], config: DEFAULT_SYSTEM_CONFIG.industry_dictionary, snapshot: 'x'.repeat(32) }
    if (url.includes('users')) return { users: [{ user_id: '12345678-1234-4123-8123-123456789012', chinese_name: '甲', email: 'a@example.test' }] }
    return health
  })
})
afterEach(() => { cleanup(); vi.resetAllMocks(); vi.restoreAllMocks() })

it.each(['viewer', 'editor', 'simulation'] as const)('renders no health card and reads no admin data in %s', role => {
  mocks.simulation = role === 'simulation'
  mocks.role = role === 'simulation' ? 'admin' : role
  mount(<><AdminHealthCheckCard /><RolePermissionPanel /></>)
  expect(screen.queryByText('全站数据健康体检')).toBeNull()
  expect(screen.queryByText('角色权限规则')).toBeNull()
  expect(mocks.fetch).not.toHaveBeenCalled()
})
it('starts the compact health summary collapsed and keeps the repair controls reachable', async () => {
  mount(<AdminHealthCheckCard />)
  const count = await screen.findByText(/8 项待处理/)
  const expand = screen.getByRole('button', { name: '展开体检' })
  const controls = document.getElementById(expand.getAttribute('aria-controls')!)
  expect(count.closest('h2')).toHaveTextContent('全站健康体检 · 8 项待处理')
  expect(expand).toHaveAttribute('aria-expanded', 'false')
  expect(controls).toHaveClass('max-sm:hidden')
  fireEvent.click(expand)
  expect(screen.getByRole('button', { name: '收起体检' })).toHaveAttribute('aria-expanded', 'true')
  expect(controls).not.toHaveClass('max-sm:hidden')
  expect(screen.getByRole('link', { name: /未分配负责人/ })).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: '收起体检' }))
  expect(expand).toHaveAttribute('aria-expanded', 'false')
})
it('links to repair filters and requires a second confirmation after scope review', async () => {
  const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true)
  mount(<AdminHealthCheckCard />)
  expect(await screen.findByRole('link', { name: /超180天/ })).toHaveAttribute('href', '/admin?section=users&filter=dormant')
  expect(screen.getByRole('link', { name: /未分配/ })).toHaveAttribute('href', '/admin?section=submissions&tab=assign&filter=unassigned')
  fireEvent.click(screen.getByRole('button', { name: /停用楼宇/ }))
  expect(screen.getByText('已停用大厦')).toBeVisible()
  fireEvent.click(screen.getByText('清理这些记录'))
  expect(confirm).toHaveBeenCalledOnce()
  expect(mocks.fetch.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(false)
  fireEvent.click(screen.getByText('清理这些记录'))
  await waitFor(() => expect(mocks.fetch).toHaveBeenCalledWith('/api/admin/health-check', expect.objectContaining({ method: 'POST' })))
})

it('offers one-click recovery for a completed cleanup and handles changed data', async () => {
  vi.spyOn(window, 'confirm').mockReturnValue(true)
  const cleanupId = '12345678-1234-4123-8123-123456789012'
  let cleared = false
  let attempts = 0
  mocks.fetch.mockImplementation(async (_url, init) => {
    if (init?.method === 'POST') {
      cleared = true
      return { cleared: 3, cleanupId }
    }
    if (init?.method === 'PATCH') {
      if (attempts++ === 0) throw new Error('记录已变化，请刷新后核对。')
      cleared = false
      return { restored: 3, cleanupId }
    }
    return cleared ? { ...health, inactive: [], recovery: { cleanupId, count: 3 } } : health
  })
  mount(<AdminHealthCheckCard />)
  fireEvent.click(await screen.findByRole('button', { name: /停用楼宇/ }))
  fireEvent.click(screen.getByRole('button', { name: '清理这些记录' }))
  expect(await screen.findByText('已清理 3 条记录')).toBeVisible()
  fireEvent.click(await screen.findByRole('button', { name: '恢复最近一次清理' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('记录已变化，请刷新后核对。')
  expect(mocks.fetch).toHaveBeenCalledWith('/api/admin/health-check', {
    method: 'PATCH', body: JSON.stringify({ cleanupId }),
  })
  fireEvent.click(screen.getByRole('button', { name: '恢复最近一次清理' }))
  expect(await screen.findByText('已恢复 3 条记录')).toBeVisible()
  expect(screen.queryByRole('button', { name: '恢复最近一次清理' })).not.toBeInTheDocument()
})

it('has three unified roles, one editor AI action and no individual override', async () => {
  mount(<RolePermissionPanel />)
  fireEvent.click(screen.getByText('角色权限规则'))
  expect(screen.getByText(/Viewer.*Admin/)).toBeVisible()
  expect(screen.getByText('编辑（Editor）')).toBeVisible()
  expect(screen.getByText('AI 仅管理员可用')).toBeVisible()
  fireEvent.click(screen.getByText('向全体编辑开放 AI'))
  await waitFor(() => expect(mocks.fetch).toHaveBeenCalledWith('/api/system-config', { method: 'PATCH', body: JSON.stringify({ editorAi: true }) }))
})
it('opens an admin-only page to the editor role with one click', async () => {
  mount(<RolePermissionPanel />)
  fireEvent.click(screen.getByText('角色权限规则'))
  const page = screen.getByLabelText('租约到期')
  expect(page).not.toBeChecked()
  fireEvent.click(page)
  await waitFor(() => expect(mocks.fetch).toHaveBeenCalledWith('/api/system-config', {
    method: 'PATCH', body: JSON.stringify({ editorPage: 'lease_expiry', enabled: true }),
  }))
})
it('shows the current operator and actual table list without a password', async () => {
  mount(<BackupModal onClose={() => {}} />)
  expect(screen.getByRole('dialog', { name: '业务表快照导出（ZIP）' })).toBeVisible()
  expect(await screen.findByText('楼宇基础信息')).toBeVisible()
  expect(screen.getByText(/全库事务级灾备需另行配置/)).toBeVisible()
  expect(screen.getByText(/operator@test.example/)).toBeVisible()
  expect(document.querySelector('input[type=password]')).toBeNull()
})
it('keeps user filter focus and caret while correcting text and switching directory matches', async () => {
  mocks.fetch.mockResolvedValueOnce({ users: [
    { user_id: '12345678-1234-4123-8123-123456789012', chinese_name: '林顾问', email: 'lin@example.test' },
    { user_id: '12345678-1234-4123-8123-123456789013', chinese_name: '李顾问', email: 'li@example.test' },
  ] })
  const user = userEvent.setup()
  mount(<SystemSettingsWorkspace />)
  await user.click(screen.getByRole('button', { name: '团队监控排除名单' }))
  expect(await screen.findByRole('checkbox', { name: /林顾问/ })).toBeVisible()
  expect(screen.getByRole('checkbox', { name: /李顾问/ })).toBeVisible()

  const input = screen.getByRole<HTMLInputElement>('searchbox', { name: '筛选用户' })
  await user.click(input)
  await user.keyboard('林问')
  expect(screen.queryByRole('checkbox', { name: /顾问/ })).not.toBeInTheDocument()

  input.setSelectionRange(1, 1)
  await user.keyboard('顾')
  expect(screen.getByRole('searchbox', { name: '筛选用户' })).toBe(input)
  expect(input).toHaveValue('林顾问')
  expect(input).toHaveFocus()
  expect([input.selectionStart, input.selectionEnd]).toEqual([2, 2])
  expect(screen.getByRole('checkbox', { name: /林顾问/ })).toBeVisible()
  expect(screen.queryByRole('checkbox', { name: /李顾问/ })).not.toBeInTheDocument()

  input.setSelectionRange(0, 1)
  await user.keyboard('李')
  expect(input).toHaveValue('李顾问')
  expect(input).toHaveFocus()
  expect([input.selectionStart, input.selectionEnd]).toEqual([1, 1])
  expect(screen.getByRole('checkbox', { name: /李顾问/ })).toBeVisible()
  expect(screen.queryByRole('checkbox', { name: /林顾问/ })).not.toBeInTheDocument()
})

it('saves all five settings with linked grade A order and user IDs', async () => {
  mount(<SystemSettingsWorkspace />)
  const save = async (key: string) => {
    fireEvent.click(screen.getByText('保存设置'))
    await screen.findByText('已保存')
    const [, init] = mocks.fetch.mock.calls.filter(([, options]) => options?.method === 'PATCH').at(-1)!
    const body = JSON.parse(init.body)
    if (key === 'industry_dictionary') return body.config
    expect(body.key).toBe(key)
    return body.value
  }
  fireEvent.change(screen.getByLabelText(/租约到期/), { target: { value: 'role_based' } })
  expect((await save('module_flags')).lease_expiry).toBe('role_based')
  fireEvent.click(screen.getByText('商圈与顺序'))
  fireEvent.click(screen.getByRole('button', { name: 'CBD下移' }))
  const order = await save('submarket_order')
  expect(order.P).toEqual(order.A)
  expect(order.A[1]).toBe('CBD')
  fireEvent.click(screen.getByText('成交字典'))
  fireEvent.click(await screen.findByLabelText('允许填报人自定义子行业'))
  expect((await save('industry_dictionary')).custom_sub_industry_allowed).toBe(false)
  fireEvent.click(screen.getByText('团队监控排除名单'))
  fireEvent.click(await screen.findByLabelText(/a@example.test/))
  expect((await save('team_monitor_exclusions')).user_ids).toEqual(['12345678-1234-4123-8123-123456789012'])
  fireEvent.click(screen.getByText('季度异常提醒'))
  fireEvent.change(screen.getByLabelText(/租金环比/), { target: { value: '18' } })
  expect((await save('anomaly_thresholds')).rent_qoq_pct).toBe(18)
})
