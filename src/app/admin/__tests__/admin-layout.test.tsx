import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import AdminLayout from '../layout'

const mocks = vi.hoisted(() => ({ session: vi.fn(), role: vi.fn(), simulate: false }))
vi.mock('next/navigation', () => ({ useRouter: () => ({}) }))
vi.mock('@/src/components/SessionProvider', () => ({ useAppSession: () => ({ status: 'authenticated', session: { user: { id: 'local' } } }) }))
vi.mock('@/src/contexts/ImpersonationContext', () => ({ useImpersonation: () => ({ isImpersonating: mocks.simulate }) }))
vi.mock('@/src/components/notifications/NotificationBell', () => ({ NotificationBell: () => null }))
vi.mock('@/src/services/Auth', () => ({ getSession: mocks.session, signOut: vi.fn() }))
vi.mock('@/src/services/supabaseClient', () => ({
  supabase: { from: () => ({ select: () => ({ eq: () => ({ maybeSingle: mocks.role }) }) }) },
}))
const admin = { role: 'admin', user: { id: 'local', email: 'local@example.test' }, session: {} }
const layout = () => <AdminLayout><div>管理内容</div></AdminLayout>
beforeEach(() => {
  mocks.session.mockResolvedValue(admin)
  mocks.simulate = false
})
afterEach(() => { cleanup(); vi.resetAllMocks() })

it.each([
  [null, '登录状态已失效'],
  [{ ...admin, role: 'viewer', sessionId: 'actor' }, '没有管理权限'],
  [{ ...admin, role: 'viewer', sessionId: '' }, '暂时无法核实'],
] as const)('fails closed with an actionable reason and retries in place %#', async (session, message) => {
  mocks.session.mockResolvedValueOnce(session)
  mocks.role.mockResolvedValueOnce({ error: new Error('offline') })
  render(layout())
  expect(await screen.findByRole('alert')).toHaveTextContent(message)
  expect(screen.queryByText('管理内容')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: '重新校验' }))
  expect(await screen.findByText('管理内容')).toBeVisible()
})

it('does not report a network failure as a denial', async () => {
  mocks.session.mockRejectedValueOnce(new Error('offline'))
  render(layout())
  expect(await screen.findByRole('alert')).toHaveTextContent('暂时无法核实')
  expect(screen.queryByText('管理内容')).toBeNull()
})
it('does not render admin functions while impersonating', async () => {
  mocks.simulate = true
  const view = render(layout())
  expect(screen.getByRole('alert')).toHaveTextContent('退出模拟')
  expect(mocks.session).not.toHaveBeenCalled()
  mocks.simulate = false
  view.rerender(layout())
  expect(await screen.findByText('管理内容')).toBeVisible()
})
