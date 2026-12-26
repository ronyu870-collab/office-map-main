import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { AdminEditProtection, useAdminDirtyGuard } from '../admin/AdminEditProtection';
import { WorkspaceTrail, useWorkspaceOrigin } from '../WorkspaceTrail';

const app = vi.hoisted(() => ({ account: 'alice', path: '/map', push: vi.fn() }));
vi.mock('next/navigation', () => ({ usePathname: () => app.path, useRouter: () => app }));
vi.mock('../SessionProvider', () => ({
  useAppSession: () => ({ session: { user: { id: app.account }, role: 'admin' } }),
}));
vi.mock('@/src/contexts/ImpersonationContext', () => ({
  useImpersonation: () => ({ targetUserId: null }),
}));

afterEach(() => { cleanup(); history.replaceState(null, '', '/'); });

function Screen() {
  const origin = useWorkspaceOrigin();
  return <div onClick={event => event.preventDefault()}>
    <a href="/oss">资料库</a><a href="/occupier-insights">洞察</a>
    <a href={origin.href}>{origin.label}</a><a href={origin.mapHref}>地图核验</a>
  </div>;
}

it('returns through the real module chain with the selected buildings and report section, isolated to the account', () => {
  app.account = 'alice';
  app.path = '/map';
  history.replaceState(null, '', '/map?candidate=west&candidate=east&caseProject=8fa5b1c6-b577-432b-949b-9232dba3eafa&access_token=private');
  const tree = () => <WorkspaceTrail><Screen /></WorkspaceTrail>;
  const view = render(tree());
  const visit = (label: string, path: string, hash = '') => {
    const link = screen.getByRole('link', { name: label });
    fireEvent.click(link);
    history.pushState(null, '', link.getAttribute('href') + hash);
    app.path = path;
    view.rerender(tree());
  };
  visit('洞察', '/occupier-insights', '#cost');
  expect(screen.getByText('返回地图')).toHaveAttribute('href', '/map?candidate=west&candidate=east&caseProject=8fa5b1c6-b577-432b-949b-9232dba3eafa');
  visit('资料库', '/oss');
  expect(screen.getByText('返回企业选址洞察')).toHaveAttribute('href', '/occupier-insights#cost');
  expect(screen.getByText('地图核验')).toHaveAttribute('href', '/map?candidate=west&candidate=east&caseProject=8fa5b1c6-b577-432b-949b-9232dba3eafa');
  visit('返回企业选址洞察', '/occupier-insights');
  expect(screen.getByText('返回地图')).toBeInTheDocument();
  app.account = 'bob';
  view.rerender(tree());
  expect(screen.getByText('返回首页')).toHaveAttribute('href', '/');
  expect(screen.getByText('地图核验')).toHaveAttribute('href', '/map');
});

it('keeps the selected quarterly chart in the return link and drops unrelated query parameters', () => {
  app.account = 'alice';
  app.path = '/quarterly-research/v2';
  history.replaceState(null, '', '/quarterly-research/v2?section=scene-history&chart=rent-vacancy&point=2026Q2&access_token=private');
  const tree = () => <WorkspaceTrail><Screen /></WorkspaceTrail>;
  const view = render(tree());
  fireEvent.click(screen.getByRole('link', { name: '资料库' }));
  history.pushState(null, '', '/oss');
  app.path = '/oss';
  view.rerender(tree());
  expect(screen.getByText('返回季度研报')).toHaveAttribute('href', '/quarterly-research/v2?section=scene-history&chart=rent-vacancy&point=2026Q2');
});

it('retains only business parameters across a confirmed exit from admin', () => {
  app.account = 'alice';
  app.path = '/admin';
  const source = '/admin?section=logs&view=auth&userId=operator&filter=failed&minutes=15';
  history.replaceState(null, '', source + '&sessionId=omit&ip=omit&deviceId=omit&returnTo=omit');
  const tree = () => <WorkspaceTrail><Screen /><button>放弃修改</button></WorkspaceTrail>;
  const view = render(tree());
  fireEvent.click(screen.getByRole('link', { name: '资料库' }));
  fireEvent.click(screen.getByRole('button', { name: '放弃修改' }));
  history.pushState(null, '', '/oss');
  app.path = '/oss';
  view.rerender(tree());
  expect(screen.getByText('返回系统管理')).toHaveAttribute('href', source);
});

it('does not leave a stale admin return path after cancellation', async () => {
  app.account = 'alice';
  app.path = '/admin';
  history.replaceState(null, '', '/admin?section=settings');
  const tree = () => <WorkspaceTrail><Screen /></WorkspaceTrail>;
  const view = render(tree());
  fireEvent.click(screen.getByRole('link', { name: '资料库' }));
  const guard = Promise.resolve(false);
  window.dispatchEvent(new CustomEvent('navigation-progress-guard', { detail: guard }));
  await guard;
  history.pushState(null, '', '/oss');
  app.path = '/oss';
  view.rerender(tree());
  expect(screen.getByText('返回首页')).toHaveAttribute('href', '/');
});

function DirtyEditor() {
  useAdminDirtyGuard(true);
  return <Screen />;
}

it('captures a confirmed link before the nested admin guard handles it', async () => {
  app.path = '/admin';
  const source = '/admin?section=submissions&tab=review&quarter=2026Q3&view=audit&kind=future&grade=A&log=admin&sort=1';
  history.replaceState(null, '', source + '&sessionId=private');
  const tree = () => <WorkspaceTrail>
    {app.path === '/admin' ? <AdminEditProtection><DirtyEditor /></AdminEditProtection> : <Screen />}
  </WorkspaceTrail>;
  const view = render(tree());
  fireEvent.click(screen.getByRole('link', { name: '资料库' }));
  expect(app.push).not.toHaveBeenCalled();
  fireEvent.click(await screen.findByRole('button', { name: '放弃修改' }));
  await waitFor(() => expect(app.push).toHaveBeenCalledWith('/oss'));
  history.pushState(null, '', '/oss');
  app.path = '/oss';
  view.rerender(tree());
  expect(screen.getByText('返回系统管理')).toHaveAttribute('href', source);
});
