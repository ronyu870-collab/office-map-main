// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { readPitchHandoff } from '@/src/lib/pitch/handoff-navigation';
import { PitchEntry } from '../PitchEntry';

const mocks = vi.hoisted(() => ({ impersonating: false, loggedIn: true, token: true, role: 'admin', fetch: vi.fn() }));
vi.mock('@/src/components/SessionProvider', () => ({
  useAppSession: () => mocks.loggedIn
    ? { status: 'authenticated', session: { user: { id: 'staff' }, role: mocks.role } }
    : { status: 'unauthenticated', session: null },
}));
vi.mock('@/src/contexts/ImpersonationContext', () => ({ useImpersonation: () => ({ isImpersonating: mocks.impersonating }) }));
vi.mock('@/src/services/supabaseClient', () => ({
  supabase: { auth: { getSession: async () => ({ data: { session: mocks.token ? { access_token: 'token' } : null } }) } },
}));
vi.mock('../PitchWorkbench', () => ({ PitchWorkbench: () => <p>新版编辑区</p> }));
vi.mock('@/src/components/pitch/PitchWorkspace', () => ({ PitchWorkspace: () => <p>旧版编辑区</p> }));

beforeEach(() => {
  window.history.replaceState(null, '', '/intelligence/pitch');
  Object.assign(mocks, { impersonating: false, loggedIn: true, token: true, role: 'admin' });
  mocks.fetch.mockReset();
  vi.stubGlobal('fetch', mocks.fetch);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('新版无权时保留权限提示，不请求旧版目录', async () => {
  mocks.fetch.mockResolvedValueOnce(new Response(null, { status: 403 }));
  render(<PitchEntry />);
  expect(await screen.findByRole('alert')).toHaveTextContent('当前账号没有使用 PPT Studio 的权限。');
  expect(screen.queryByText('旧版编辑区')).not.toBeInTheDocument();
  expect(mocks.fetch).toHaveBeenCalledTimes(1);
});

it('仅显式旧版入口继续检查并打开旧版', async () => {
  window.history.replaceState(null, '', '/intelligence/pitch?classic=1');
  mocks.fetch.mockResolvedValueOnce(Response.json({ scopes: [{ organizationId: 'colliers-china' }] }));
  render(<PitchEntry studioEnabled={false} />);
  expect(await screen.findByText('旧版编辑区')).toBeVisible();
  expect(mocks.fetch).toHaveBeenCalledOnce();
});

it('区分部署关闭与账号无权', async () => {
  const view = render(<PitchEntry studioEnabled={false} />);
  expect(await screen.findByRole('alert')).toHaveTextContent('新版 PPT Studio 尚未开放');
  expect(screen.getByRole('link', { name: '打开旧版工作台' })).toHaveAttribute('href', '/intelligence/pitch?classic=1');
  view.unmount();

  mocks.role = 'editor';
  render(<PitchEntry studioEnabled={false} />);
  expect(await screen.findByRole('alert')).toHaveTextContent('当前账号没有使用 PPT Studio 的权限');
  expect(mocks.fetch).not.toHaveBeenCalled();
});

it('选择旧版继续时保留原提案资料及指定项目', async () => {
  const handoff = {
    source: { kind: 'submarket', key: '金融街' },
    period: '2026-Q2',
    caseProject: '33333333-3333-4333-8333-333333333333',
  };
  window.history.replaceState(null, '', '/intelligence/pitch#add-to-pitch=' + encodeURIComponent(JSON.stringify(handoff)));
  render(<PitchEntry studioEnabled={false} />);
  const link = await screen.findByRole<HTMLAnchorElement>('link', { name: '打开旧版工作台' });
  const destination = new URL(link.href);
  expect(destination.searchParams.get('classic')).toBe('1');
  expect(destination.searchParams.get('project')).toBe(handoff.caseProject);
  expect(readPitchHandoff(destination.hash)).toEqual(handoff);
  expect(mocks.fetch).not.toHaveBeenCalled();
});

it('两个工作台都没有权限时，只显示权限提示和返回首页', async () => {
  mocks.fetch.mockImplementation(async () => new Response('<html>', { status: 403 }));
  render(<PitchEntry />);
  expect(await screen.findByRole('alert')).toHaveTextContent('当前账号没有使用 PPT Studio 的权限。');
  expect(screen.getByRole('link', { name: '返回首页' })).toHaveAttribute('href', '/');
  expect(screen.queryByText('旧版编辑区')).not.toBeInTheDocument();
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
