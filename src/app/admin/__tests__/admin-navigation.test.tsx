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
  AiManagementWorkspace: () => <div>模型与路由</div>,
}));
vi.mock('@/src/components/admin/DatabaseManagerEntry', () => ({ DatabaseManagerEntry: () => <div>数据表内容</div> }));
vi.mock('@/src/components/admin/UserManager', () => ({ UserManager: () => <div>账号列表</div> }));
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

it('defaults to submissions with five primary destinations and collapsed maintenance', async () => {
  render(workspace());
  const sidebar = within(screen.getByRole('navigation', { name: '管理后台导航' }));
  expect(sidebar.getAllByRole('button').map(node => node.textContent)).toEqual([
    '填报管理', '用户与权限', '楼宇与资料', '系统设置与业务字典', '审计中心', 'AI 管理', '运营与反馈', '高级维护（技术排查）',
  ]);
  expect(await screen.findByText('填报总览')).toBeInTheDocument();
  fireEvent.click(sidebar.getByRole('button', { name: '高级维护（技术排查）' }));
  expect(sidebar.getByRole('button', { name: '数据库管理' })).toBeVisible();
  expect(sidebar.getByRole('button', { name: '项目管理' })).toBeVisible();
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

it.each(['section=impersonate', 'section=users&tab=impersonate'])('opens the user directory for %s', async query => {
  routing.query = query;
  render(workspace());
  expect(await screen.findByText('账号列表')).toBeVisible();
  expect(screen.queryByRole('tab', { name: '用户模拟' })).toBeNull();
  expect(routing.router.replace).toHaveBeenCalledWith('/admin?section=users', { scroll: false });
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
    fireEvent.click(screen.getByRole('button', { name: '高级维护（技术排查）' }));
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
  expect(screen.getByRole('button', { name: '楼宇与资料' })).toHaveAttribute('aria-current', 'page');
});

it('routes the quarterly publishing shortcut into the independent library tab with the selected quarter', async () => {
  routing.query = 'section=buildings-materials&tab=quarterly-reports&quarter=2026Q4';
  render(workspace());
  expect(screen.getByRole('button', { name: '楼宇与资料' })).toHaveAttribute('aria-current', 'page');
  expect(screen.getByRole('tab', { name: '季报发布管理', selected: true })).toBeInTheDocument();
  expect(await within(screen.getByRole('tabpanel', { name: '季报发布管理' })).findByText('档案入口 quarterly-reports 2026Q4')).toBeVisible();
});
