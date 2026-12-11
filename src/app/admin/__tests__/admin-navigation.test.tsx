import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';

import { AdminEditProtection } from '@/src/components/admin/AdminEditProtection';
import { noticeDraftKey } from '@/src/components/admin/noticeDraftStorage';
import { AdminOperatorContext } from '../adminOperatorEmail';
import AdminPage from '../page';
import DisplayOverridesPage from '../display-overrides/page';

const routing = vi.hoisted(() => ({
  query: '',
  router: { push: vi.fn(), replace: vi.fn() },
  redirect: vi.fn(),
}));
vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(routing.query),
  useRouter: () => routing.router,
  redirect: routing.redirect,
}));
vi.mock('@/src/components/SessionProvider', () => ({
  useAppSession: () => ({
    status: 'authenticated',
    session: { user: { id: 'admin-id' }, role: 'admin', session: { user: { id: 'admin-id' } } },
  }),
}));
vi.mock('@/src/components/admin/AuditLogPage', () => ({
  AuditLogPage: ({ initialUserId }: { initialUserId?: string }) => <div>审计人员 {initialUserId}</div>,
}));
vi.mock('@/src/components/admin/ai-management/AiManagementWorkspace', () => ({
  AiManagementWorkspace: ({ initialGrantsSearch }: { initialGrantsSearch?: string }) => <div>检索资格 {initialGrantsSearch}</div>,
}));
vi.mock('@/src/components/admin/DatabaseManagerEntry', () => ({ DatabaseManagerEntry: () => <div>数据表内容</div> }));
vi.mock('@/src/components/admin/UserManager', () => ({ UserManager: () => <div>账号列表</div> }));
vi.mock('@/src/components/admin/ImpersonationPanel', () => ({ ImpersonationPanel: () => <div>模拟用户目录</div> }));
vi.mock('@/src/components/admin/DataDebugPanel', () => ({ DataDebugPanel: () => <div>口径核查内容</div> }));
vi.mock('@/src/components/admin/DisplayOverridesPanel', () => ({ DisplayOverridesPanel: () => <div>覆盖规则列表</div> }));
vi.mock('@/src/components/admin/SchemaMap', () => ({ default: () => <div>数据字典内容</div> }));
vi.mock('@/src/components/admin/IssueManager', () => ({ default: () => <div>反馈列表</div> }));
vi.mock('@/src/services/apiClient', () => ({
  MAX_ACTIVE_NOTICES: 3,
  getActiveNoticeSummaries: async () => [],
}));
vi.mock('@/src/services/adminApi', () => ({ publishNotice: vi.fn(), deactivateNotice: vi.fn() }));
vi.mock('@/src/utils/audit', () => ({ logAction: vi.fn() }));
vi.mock('@/src/components/demo', () => ({ MaskedText: () => null }));

const operator = { userId: 'admin-id', sessionId: 'session-id', email: 'admin@example.test' };

function workspace() {
  return (
    <AdminEditProtection>
      <AdminOperatorContext.Provider value={operator}><AdminPage /></AdminOperatorContext.Provider>
    </AdminEditProtection>
  );
}

beforeEach(() => {
  routing.query = '';
  vi.clearAllMocks();
  sessionStorage.clear();
});

it('shows three groups with eight current destinations and opens database tables by default', async () => {
  render(workspace());
  const sidebar = within(screen.getByRole('navigation', { name: '管理后台导航' }));
  expect(sidebar.getAllByRole('heading').map(node => node.textContent)).toEqual(['日常管理', '安全与治理', '产品与运营']);
  expect(sidebar.getAllByRole('button').map(node => node.textContent)).toEqual([
    '用户管理', '数据库管理', '填报管理', '资料库管理', '审计中心', 'AI 管理', '项目管理', '运营与反馈',
  ]);
  expect(sidebar.getByRole('button', { name: '数据库管理' })).toHaveAttribute('aria-current', 'page');
  expect(screen.getAllByRole('tab').map(node => node.textContent)).toEqual(['数据表管理', '口径核查', '显示覆盖', '表结构说明']);
  expect(await screen.findByText('数据表内容')).toBeInTheDocument();
});

it.each([
  ['impersonate', 'users&tab=impersonate', '用户管理', '用户模拟', '模拟用户目录'],
  ['schema', 'database&tab=schema', '数据库管理', '表结构说明', '数据字典内容'],
  ['debug', 'database&tab=debug', '数据库管理', '口径核查', '口径核查内容'],
  ['display-overrides', 'database&tab=display-overrides', '数据库管理', '显示覆盖', '覆盖规则列表'],
  ['issues', 'operations&tab=feedback', '运营与反馈', '用户反馈', '反馈列表'],
  ['notice', 'operations&tab=notice', '运营与反馈', '首页公告', '首页公告'],
  ['memo', 'database', '数据库管理', '数据表管理', '数据表内容'],
  ['changelog', 'database', '数据库管理', '数据表管理', '数据表内容'],
])('opens the correct current panel from legacy section %s', async (oldSection, destination, section, tab, content) => {
  routing.query = `section=${oldSection}`;
  render(workspace());
  expect(screen.getByRole('button', { name: section })).toHaveAttribute('aria-current', 'page');
  expect(screen.getByRole('tab', { name: tab, selected: true })).toBeInTheDocument();
  expect(await within(screen.getByRole('tabpanel', { name: tab })).findByText(content)).toBeInTheDocument();
  expect(routing.router.replace).toHaveBeenCalledWith(`/admin?section=${destination}`, { scroll: false });
});

it('redirects the standalone display rules route to the embedded panel', () => {
  DisplayOverridesPage();
  expect(routing.redirect).toHaveBeenCalledWith('/admin?section=database&tab=display-overrides');
});

it('switches from accounts to user simulation by keyboard with one activation', async () => {
  routing.query = 'section=users';
  const { rerender } = render(workspace());
  const accounts = screen.getByRole('tab', { name: '账号管理', selected: true });
  const simulation = screen.getByRole('tab', { name: '用户模拟' });
  expect(await screen.findByText('账号列表')).toBeInTheDocument();
  accounts.focus();
  fireEvent.keyDown(accounts, { key: 'ArrowRight' });
  expect(simulation).toHaveFocus();
  expect(routing.router.push).not.toHaveBeenCalled();
  fireEvent.click(simulation);
  expect(routing.router.push).toHaveBeenCalledWith('/admin?section=users&tab=impersonate', { scroll: false });
  routing.query = 'section=users&tab=impersonate';
  rerender(workspace());
  expect(await screen.findByText('模拟用户目录')).toBeInTheDocument();
  expect(simulation).toHaveFocus();
});

it('keeps the actual notice draft when either tab or section navigation is cancelled', async () => {
  routing.query = 'section=operations&tab=notice';
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
  try {
    render(workspace());
    const input = (await screen.findAllByRole('textbox'))[0];
    const storageKey = noticeDraftKey(operator.userId, operator.sessionId);
    fireEvent.change(input, { target: { value: '下周工作安排' } });
    expect(sessionStorage.getItem(storageKey)).toContain('下周工作安排');

    fireEvent.click(screen.getByRole('tab', { name: '用户反馈' }));
    await waitFor(() => expect(confirm).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole('button', { name: '数据库管理' }));
    await waitFor(() => expect(confirm).toHaveBeenCalledTimes(2));
    expect(routing.router.push).not.toHaveBeenCalled();
    expect(input).toHaveValue('下周工作安排');

    confirm.mockReturnValue(true);
    fireEvent.click(screen.getByRole('tab', { name: '用户反馈' }));
    await waitFor(() => expect(routing.router.push).toHaveBeenCalledWith('/admin?section=operations&tab=feedback', { scroll: false }));
    expect(sessionStorage.getItem(storageKey)).toBeNull();
  } finally {
    confirm.mockRestore();
  }
});

it.each([
  ['section=logs&userId=target-user', '审计人员 target-user'],
  ['section=ai-management&tab=grants&q=target-user', '检索资格 target-user'],
])('forwards personal profile navigation parameters for %s', async (query, content) => {
  routing.query = query;
  render(workspace());
  expect(await screen.findByText(content)).toBeInTheDocument();
});
