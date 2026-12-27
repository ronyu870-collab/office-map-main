import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';

import { AdminEditProtection } from '@/src/components/admin/AdminEditProtection';
import { noticeDraftKey } from '@/src/components/admin/noticeDraftStorage';
import { AdminOperatorContext } from '../adminOperatorEmail';
import AdminPage from '../page';
import DisplayOverridesPage from '../display-overrides/page';

const routing = vi.hoisted(() => ({
  query: '',
  crash: false,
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
  AiManagementWorkspace: () => <div>模型与路由</div>,
}));
vi.mock('@/src/components/admin/DatabaseManagerEntry', () => ({ DatabaseManagerEntry: () => <div>数据表内容</div> }));
vi.mock('@/src/components/admin/UserManager', () => ({ UserManager: () => {
  if (routing.crash) throw new Error('panel');
  return <div>账号列表</div>;
} }));
vi.mock('@/src/components/admin/AdminHealthCheckCard', () => ({ AdminHealthCheckCard: () => null }));
vi.mock('@/src/utils/errorLogger', () => ({ logErrorToService: vi.fn() }));
vi.mock('@/src/components/admin/SubmissionManager', () => ({ SubmissionManager: () => <div>填报总览</div> }));
vi.mock('@/src/components/admin/BuildingsAndMaterialsWorkspace', () => ({
  BuildingsAndMaterialsWorkspace: ({ tab, filter, quarter }: { tab: string; filter: string | null; quarter?: string | null }) =>
    <div>档案入口 {tab} {filter || quarter}</div>,
}));
vi.mock('@/src/components/pitch-v2/ShareAndBookingManager', () => ({
  ShareAndBookingManager: ({ requestId }: { requestId?: string }) => <div>预约接单 {requestId}</div>,
}));
vi.mock('@/src/components/admin/adminRequest', () => ({ authFetch: vi.fn() }));
vi.mock('@/src/components/admin/DataDebugPanel', () => ({ DataDebugPanel: () => <div>口径核查内容</div> }));
vi.mock('@/src/components/admin/DisplayOverridesPanel', () => ({ DisplayOverridesPanel: () => <div>覆盖规则列表</div> }));
vi.mock('@/src/components/admin/SchemaMap', () => ({ default: () => <div>数据字典内容</div> }));
vi.mock('@/src/components/admin/IssueManager', () => ({ default: ({ issueId }: { issueId?: string }) => <div>反馈列表{issueId}</div> }));
vi.mock('@/src/services/apiClient', () => ({
  MAX_ACTIVE_NOTICES: 3,
  getActiveNoticeSummaries: async () => [],
}));
vi.mock('@/src/services/adminApi', () => ({ updateNotice: vi.fn(), publishNotice: vi.fn(), deactivateNotice: vi.fn() }));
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
  routing.crash = false;
  vi.clearAllMocks();
  sessionStorage.clear();
});

it('defaults to submissions with five primary destinations and collapsed maintenance', async () => {
  render(workspace());
  const sidebar = within(screen.getByRole('navigation', { name: '管理后台导航' }));
  expect(sidebar.getAllByRole('link').map(node => node.textContent)).toEqual([
    '填报管理', '用户与权限', '楼宇与资料', '系统设置与业务字典', '审计中心', 'AI 管理', '运营与反馈',
  ]);
  expect(await screen.findByText('填报总览')).toBeInTheDocument();
  fireEvent.click(sidebar.getByRole('button', { name: '高级维护（技术排查）' }));
  expect(sidebar.getByRole('link', { name: '数据库管理' })).toBeVisible();
  expect(sidebar.getByRole('link', { name: '项目管理' })).toBeVisible();
});

it('opens share and booking management inside existing operations tabs', async () => {
  routing.query = 'section=operations&tab=pitch-shares&requestId=appointment-id';
  render(workspace());
  expect(screen.getByRole('tab', { name: '分享与看房预约' })).toHaveAttribute('aria-selected', 'true');
  expect(await within(screen.getByRole('tabpanel')).findByText('预约接单 appointment-id')).toBeVisible();
});

it.each([
  ['schema', 'database&tab=schema', '数据库管理', '表结构说明', '数据字典内容'],
  ['debug', 'database&tab=debug', '数据库管理', '口径核查', '口径核查内容'],
  ['display-overrides', 'buildings-materials&tab=display-overrides', '楼宇与资料', '显示覆盖', '覆盖规则列表'],
  ['issues', 'operations&tab=feedback', '运营与反馈', '用户反馈', '反馈列表'],
  ['notice', 'operations&tab=notice', '运营与反馈', '首页公告', '公告发布后，所有用户都能在首页查看。'],
  ['memo', 'database', '数据库管理', '数据表管理', '数据表内容'],
  ['changelog', 'database', '数据库管理', '数据表管理', '数据表内容'],
])('opens the correct current panel from legacy section %s', async (oldSection, destination, section, tab, content) => {
  routing.query = `section=${oldSection}`;
  render(workspace());
  expect(screen.getByRole('link', { name: section })).toHaveAttribute('aria-current', 'page');
  expect(screen.getByRole('tab', { name: tab, selected: true })).toBeInTheDocument();
  expect(await within(screen.getByRole('tabpanel', { name: tab })).findByText(content)).toBeInTheDocument();
  expect(routing.router.replace).toHaveBeenCalledWith(`/admin?section=${destination}`, { scroll: false });
});

it('redirects the standalone display rules route to the embedded panel', () => {
  DisplayOverridesPage();
  expect(routing.redirect).toHaveBeenCalledWith('/admin?section=database&tab=display-overrides');
});

it.each(['section=impersonate', 'section=users&tab=impersonate'])('opens the user directory for %s', async query => {
  routing.query = query;
  render(workspace());
  expect(await screen.findByText('账号列表')).toBeVisible();
  expect(screen.queryByRole('tab', { name: '用户模拟' })).toBeNull();
  expect(routing.router.replace).toHaveBeenCalledWith('/admin?section=users', { scroll: false });
});

it('keeps the actual notice draft when either tab or section navigation is cancelled', async () => {
  routing.query = 'section=operations&tab=notice';
  render(workspace());
  const input = (await screen.findAllByRole('textbox'))[0];
  const storageKey = noticeDraftKey(operator.userId, operator.sessionId);
  fireEvent.change(input, { target: { value: '下周工作安排' } });
  expect(sessionStorage.getItem(storageKey)).toContain('下周工作安排');

  fireEvent.click(screen.getByRole('tab', { name: '用户反馈' }));
  fireEvent.click(await screen.findByRole('button', { name: '继续编辑' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  fireEvent.click(screen.getByRole('button', { name: '高级维护（技术排查）' }));
  fireEvent.click(screen.getByRole('link', { name: '数据库管理' }));
  fireEvent.click(await screen.findByRole('button', { name: '继续编辑' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(routing.router.push).not.toHaveBeenCalled();
  expect(input).toHaveValue('下周工作安排');

  fireEvent.click(screen.getByRole('tab', { name: '用户反馈' }));
  fireEvent.click(await screen.findByRole('button', { name: '放弃修改' }));
  await waitFor(() => expect(routing.router.push).toHaveBeenCalledWith('/admin?section=operations&tab=feedback', { scroll: false }));
  expect(sessionStorage.getItem(storageKey)).toBeNull();
});

it.each([
  ['section=logs&userId=target-user', '审计人员 target-user'],
  ['section=ai-management&tab=grants&q=target-user', '模型与路由'],
])('forwards personal profile navigation parameters for %s', async (query, content) => {
  routing.query = query;
  render(workspace());
  expect(await screen.findByText(content)).toBeInTheDocument();
});

it.each([
  ['section=oss', 'library'],
  ['section=oss&tab=buildings&filter=coordinates', 'buildings coordinates'],
  ['section=buildings-materials', 'buildings'],
  ['section=buildings-materials&tab=pipeline', 'pipeline'],
  ['section=buildings-materials&filter=missing_area', 'buildings missing_area'],
  ['filter=missing_coords', 'buildings missing_coords'],
])('opens the right building and document workspace for %s', async (query, target) => {
  routing.query = query;
  render(workspace());
  expect(await screen.findByText('档案入口 ' + target)).toBeInTheDocument();
  expect(screen.getByRole('link', { name: '楼宇与资料' })).toHaveAttribute('aria-current', 'page');
});

it('routes the quarterly publishing shortcut into the independent library tab with the selected quarter', async () => {
  routing.query = 'section=buildings-materials&tab=quarterly-reports&quarter=2026Q4';
  render(workspace());
  expect(screen.getByRole('link', { name: '楼宇与资料' })).toHaveAttribute('aria-current', 'page');
  expect(screen.getByRole('tab', { name: '季报发布管理', selected: true })).toBeInTheDocument();
  expect(await within(screen.getByRole('tabpanel', { name: '季报发布管理' })).findByText('档案入口 quarterly-reports 2026Q4')).toBeVisible();
});

it('preserves the old standalone link, business query, and migration hint', async () => {
  routing.query = 'section=database&tab=display-overrides&quarter=2026Q2';
  render(workspace());
  expect(await screen.findByText('覆盖规则列表')).toBeVisible();
  expect(screen.getByText('「显示覆盖」已移至「楼宇与资料」。')).toBeVisible();
  expect(screen.getByRole('tab', { name: '显示覆盖' })).toHaveAttribute('href', '/admin?section=buildings-materials&tab=display-overrides&quarter=2026Q2');
  expect(routing.router.replace).toHaveBeenCalledWith('/admin?section=buildings-materials&tab=display-overrides&quarter=2026Q2', { scroll: false });
});
it('automatically expands advanced destinations on history changes and remembers the last real tab', async () => {
  routing.query = 'section=buildings-materials&tab=pipeline&quarter=2026Q2';
  const view = render(workspace());
  const toggle = screen.getByRole('button', { name: /高级维护/ });
  expect(toggle).toHaveAttribute('aria-expanded', 'false');
  const tab = screen.getByRole('tab', { name: '季报发布管理' });
  expect(tab.tagName).toBe('A');
  expect(tab).toHaveAttribute('href', '/admin?section=buildings-materials&tab=quarterly-reports&quarter=2026Q2');
  routing.query = 'section=database&tab=debug';
  view.rerender(workspace());
  expect(toggle).toHaveAttribute('aria-expanded', 'true');
  expect(screen.getByRole('link', { name: '楼宇与资料' })).toHaveAttribute('href', '/admin?section=buildings-materials&tab=pipeline');
  fireEvent.click(toggle);
  routing.query = 'section=database&tab=schema';
  view.rerender(workspace());
  expect(toggle).toHaveAttribute('aria-expanded', 'true');
  expect(await screen.findByText('数据字典内容')).toBeVisible();
});
it('keeps sidebar navigation available when a content panel fails and retries it locally', async () => {
  const error = vi.spyOn(console, 'error').mockImplementation(() => {});
  try {
    routing.crash = true;
    routing.query = 'section=users';
    render(workspace());
    expect(await screen.findByText('用户与权限加载失败')).toBeVisible();
    expect(screen.getByRole('link', { name: '审计中心' })).toHaveAttribute('href', '/admin?section=logs');
    routing.crash = false;
    fireEvent.click(screen.getByRole('button', { name: '重新加载' }));
    expect(await screen.findByText('账号列表')).toBeVisible();
  } finally { error.mockRestore(); }
});

it('forwards each feedback notification target without leaving the workspace', async () => {
  routing.query = 'section=operations&tab=feedback&issueId=one';
  const view = render(workspace());
  expect(await screen.findByText('反馈列表one')).toBeVisible();
  routing.query = 'section=operations&tab=feedback&issueId=two';
  view.rerender(workspace());
  expect(await screen.findByText('反馈列表two')).toBeVisible();
});

it('provides a clean user-directory address when leaving a health deep link', async () => {
  routing.query = 'section=users&filter=dormant';
  render(workspace());
  const reset = screen.getByRole('link', { name: '清除体检筛选' });
  expect(reset).toHaveAttribute('href', '/admin?section=users');
  fireEvent.click(reset);
  expect(routing.router.push).toHaveBeenCalledWith('/admin?section=users', { scroll: false });
});

it.each([
  ['section=logs&tab=stacking-history&userId=user', 'section=logs&userId=user&view=stacking'],
  ['section=stacking-export-history&buildingId=building', 'section=logs&buildingId=building&view=stacking'],
  ['section=logs&view=stacking-exports&userId=user', 'section=logs&view=stacking&userId=user'],
])('canonicalizes old export history locations, preserving user and building context for %s', async (query, expected) => {
  routing.query = query;
  render(workspace());
  expect(routing.router.replace).toHaveBeenCalledWith('/admin?' + expected, { scroll: false });
  expect(screen.getByText(/「叠楼导出历史」已移至/)).toBeVisible();
});

it('does not override an explicit destination with a stale building health filter', async () => {
  routing.query = 'section=database&tab=schema&filter=missing_area';
  render(workspace());
  expect(screen.getByRole('tab', { name: '表结构说明', selected: true })).toBeVisible();
  expect(routing.router.replace).not.toHaveBeenCalled();
});
