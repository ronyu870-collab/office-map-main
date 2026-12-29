// @vitest-environment jsdom
import { permissionFixture } from '@/src/lib/permissions/testing';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { PitchEntry } from '../PitchEntry';

const mocks = vi.hoisted(() => ({ enabled: false, impersonating: false, loggedIn: true, token: true, role: 'admin', fetch: vi.fn() }));
vi.mock('@/src/components/SessionProvider', () => ({
  useAppSession: () => mocks.loggedIn
    ? { status: 'authenticated', session: { user: { id: 'staff' }, role: mocks.role } }
    : { status: 'unauthenticated', session: null },
}));
vi.mock('@/src/contexts/ImpersonationContext', () => ({ useImpersonation: () => ({ isImpersonating: mocks.impersonating }) }));
vi.mock('@/src/services/supabaseClient', () => ({
  supabase: { auth: { getSession: async () => ({ data: { session: mocks.token ? { access_token: 'token' } : null } }) } },
}));
vi.mock('@/src/lib/system-config/client', () => ({
  usePermissionContext: () => ({ ...permissionFixture(mocks.role as 'admin' | 'editor', mocks.enabled), isImpersonating: mocks.impersonating }),
}));
vi.mock('../PitchWorkbench', () => ({ PitchWorkbench: ({ canManage }: { canManage: boolean }) => <p data-manage={canManage}>新版编辑区</p> }));

beforeEach(() => {
  window.history.replaceState(null, '', '/intelligence/pitch');
  Object.assign(mocks, { enabled: false, impersonating: false, loggedIn: true, token: true, role: 'admin' });
  mocks.fetch.mockReset();
  vi.stubGlobal('fetch', mocks.fetch);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it.each([
  ['admin', true, true], ['admin', false, false], ['editor', true, false], ['editor', false, false],
] as const)('本机 %s 和实时管理权限 %s 共同决定草稿可见范围', async (role, canManage, expected) => {
  mocks.role = role;
  mocks.enabled = true;
  mocks.fetch.mockResolvedValueOnce(Response.json({ enabled: true, canManage }));
  render(<PitchEntry />);
  expect(await screen.findByText('新版编辑区')).toHaveAttribute('data-manage', String(expected));
});

it('新版无权时保留权限提示，不请求旧版目录', async () => {
  mocks.fetch.mockResolvedValueOnce(new Response(null, { status: 403 }));
  render(<PitchEntry />);
  expect(await screen.findByRole('alert')).toHaveTextContent('当前账号没有使用 PPT Studio 的权限。');
  expect(mocks.fetch).toHaveBeenCalledTimes(1);
});

it('历史工作台入口只发起新版鉴权', async () => {
  window.history.replaceState(null, '', '/intelligence/pitch?classic=1');
  mocks.fetch.mockResolvedValueOnce(Response.json({ enabled: true }));
  render(<PitchEntry />);
  expect(await screen.findByText('新版编辑区')).toBeVisible();
  expect(mocks.fetch).toHaveBeenCalledWith('/api/intelligence/pitch/v2/access', expect.anything());
  expect(mocks.fetch).toHaveBeenCalledOnce();
});

it('区分部署关闭与账号无权', async () => {
  const view = render(<PitchEntry studioEnabled={false} />);
  expect(await screen.findByRole('alert')).toHaveTextContent('PPT Studio 尚未开放');
  view.unmount();

  mocks.role = 'editor';
  render(<PitchEntry studioEnabled={false} />);
  expect(await screen.findByRole('alert')).toHaveTextContent('当前账号没有使用 PPT Studio 的权限');
  expect(mocks.fetch).not.toHaveBeenCalled();
});

it('权限被拒绝时，只显示权限提示和返回首页', async () => {
  mocks.fetch.mockImplementation(async () => new Response('<html>', { status: 403 }));
  render(<PitchEntry />);
  expect(await screen.findByRole('alert')).toHaveTextContent('当前账号没有使用 PPT Studio 的权限。');
  expect(screen.getByRole('link', { name: '返回首页' })).toHaveAttribute('href', '/');
  expect(screen.queryByRole('button', { name: '重试' })).not.toBeInTheDocument();
});

it.each(['local', 'http'])('登录失效提供重新登录，保留访问状态 %s', async source => {
  mocks.token = source !== 'local';
  mocks.fetch.mockResolvedValueOnce(new Response(null, { status: 401 }));
  render(<PitchEntry />);
  expect(await screen.findByRole('alert')).toHaveTextContent('登录已失效');
  expect(screen.getByRole('link', { name: '重新登录' })).toHaveAttribute('href', '/login');
  expect(mocks.fetch).toHaveBeenCalledTimes(source === 'local' ? 0 : 1);
});

it.each(['local', 'http'])('模拟身份直接提示退出 %s', async source => {
  mocks.impersonating = source === 'local';
  mocks.fetch.mockResolvedValueOnce(Response.json({ code: 'PITCH_IMPERSONATION' }, { status: 403 }));
  render(<PitchEntry />);
  expect(await screen.findByRole('alert')).toHaveTextContent('请退出模拟身份');
  expect(mocks.fetch).toHaveBeenCalledTimes(source === 'local' ? 0 : 1);
});

it.each(['service', 'network', 'timeout'])('服务异常留在本页并可重试 %s', async source => {
  if (source === 'service') mocks.fetch.mockResolvedValueOnce(new Response(null, { status: 503 }));
  else mocks.fetch.mockRejectedValueOnce(source === 'timeout' ? new DOMException('timeout', 'TimeoutError') : new TypeError('fetch failed'));
  mocks.fetch.mockResolvedValueOnce(Response.json({ enabled: true }));
  render(<PitchEntry />);
  expect(await screen.findByRole('alert')).toHaveTextContent('暂时无法打开');
  expect(mocks.fetch).toHaveBeenCalledTimes(1);
  await userEvent.click(screen.getByRole('button', { name: '重试' }));
  expect(await screen.findByText('新版编辑区')).toBeVisible();
});

it('opens the standard workbench with a project handoff for an authorized editor', async () => {
  mocks.role = 'editor';
  mocks.enabled = true;
  window.history.replaceState(null, '', '/intelligence/pitch?project=11111111-1111-4111-8111-111111111111');
  mocks.fetch.mockResolvedValueOnce(Response.json({ enabled: true }));
  render(<PitchEntry />);
  expect(await screen.findByText('新版编辑区')).toBeVisible();
  expect(mocks.fetch).toHaveBeenCalledExactlyOnceWith('/api/intelligence/pitch/v2/access', expect.anything());
});

it('denies editors during the trial without requesting a personal scope', async () => {
  mocks.role = 'editor';
  render(<PitchEntry />);
  expect(await screen.findByRole('alert')).toHaveTextContent('当前账号没有使用');
  expect(mocks.fetch).not.toHaveBeenCalled();
});

it('a previous personal tab cannot sync through a changed organization but can archive its own draft', async () => {
  const { createPitchDraftCloud } = await import('@/src/lib/pitch-v2/draft-cloud');
  const cloud = createPitchDraftCloud('staff', async () => ({}), 'org-a');
  mocks.fetch.mockResolvedValueOnce(Response.json({ organizationId: 'org-b', items: [] }));
  await expect(cloud.list()).rejects.toMatchObject({ status: 403 });
  await expect(cloud.read('1', 'org-b')).rejects.toMatchObject({ status: 403 });
  mocks.fetch.mockResolvedValueOnce(Response.json({ id: '1', revision: 2 }));
  await expect(cloud.write({ id: '1', organizationId: 'org-a', operationId: crypto.randomUUID(), revision: 1 }))
    .resolves.toMatchObject({ id: '1', revision: 2 });
  expect(mocks.fetch.mock.calls[1][1].method).toBe('PATCH');
  expect(JSON.parse(mocks.fetch.mock.calls[1][1].body)).toMatchObject({ action: 'archive', id: '1', revision: 1 });
});
