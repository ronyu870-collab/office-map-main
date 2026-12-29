import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AdminEditProtection, useAdminDirtyGuard } from '../admin/AdminEditProtection';
import { WorkspaceTrail, useWorkspaceOrigin } from '../WorkspaceTrail';

const app = vi.hoisted(() => ({ account: 'alice', path: '/map', router: { push: vi.fn() } }));
vi.mock('next/navigation', () => ({ usePathname: () => app.path, useRouter: () => app.router }));
vi.mock('../SessionProvider', () => ({
  useAppSession: () => ({ session: { user: { id: app.account }, role: 'admin' } }),
}));
vi.mock('@/src/contexts/ImpersonationContext', () => ({
  useImpersonation: () => ({ targetUserId: null }),
}));

// 模拟 Next Link 在工作区捕获点击后接管导航，避免 jsdom 发起整页跳转。
const interceptLink = (event: MouseEvent) => event.preventDefault();
beforeEach(() => window.addEventListener('click', interceptLink));
afterEach(() => {
  window.removeEventListener('click', interceptLink);
  cleanup();
  app.router.push.mockReset();
  history.replaceState(null, '', '/');
});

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

it.each([
  ['/quarterly-research/v3?project=' + encodeURIComponent('cbd:Z-3:中金、普洛斯、香港置地'), '返回季度研报',
    '/quarterly-research/v3?zone=cbd&project=' + encodeURIComponent('cbd:Z-3:中金、普洛斯、香港置地')],
  ['/quarterly-research/v3/history?edition=2026Q2&from=scene-matrix&point=2020Q1', '返回历史走势示意',
    '/quarterly-research/v3/history?edition=2026Q2&from=scene-matrix&point=2020Q1'],
  ['/quarterly-research/compare/readings?view=other&against=classic', '返回季报对照',
    '/quarterly-research/compare/readings?view=other&against=classic'],
  ['/occupier-insights/v3?check=visit-1#checklist', '返回企业选址洞察', '/occupier-insights/v3?check=visit-1#checklist'],
  ['/occupier-insights/compare?view=reading#sources', '返回专题对照',
    '/occupier-insights/compare?appendix=1&view=reading#scene-appendix'],
])('恢复 %s 的独立阅读位置，过滤临时地址', (path, label, expected) => {
  app.account = 'alice';
  app.path = path.split('?')[0];
  history.replaceState(null, '', path.replace('?', '?preview=1&photo=blob:temporary&'));
  const tree = () => <WorkspaceTrail><Screen /></WorkspaceTrail>;
  const view = render(tree());
  fireEvent.click(screen.getByRole('link', { name: '资料库' }));
  history.pushState(null, '', '/oss');
  app.path = '/oss';
  view.rerender(tree());
  expect(screen.getByText(label)).toHaveAttribute('href', expected);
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
  expect(app.router.push).not.toHaveBeenCalled();
  fireEvent.click(await screen.findByRole('button', { name: '放弃修改' }));
  await waitFor(() => expect(app.router.push).toHaveBeenCalledWith('/oss'));
  history.pushState(null, '', '/oss');
  app.path = '/oss';
  view.rerender(tree());
  expect(screen.getByText('返回系统管理')).toHaveAttribute('href', source);
});

it.each([
  '/quarterly-research/v2?edition=2026Q2',
  '/quarterly-research/compare?edition=2026Q2',
  '/occupier-insights/v2',
  '/quarterly-research/v3?edition=2026Q2',
  '/quarterly-research/v3/history?edition=2026Q2',
  '/quarterly-research/compare/readings?edition=2026Q2',
  '/occupier-insights/v3',
  '/occupier-insights/compare',
  '/research/ai/benchmark-cbd-vs-wangjing',
  '/research/submarkets?submarket=CBD',
])('从 %s 返回时保留筛选、期次、对照与展开项，只保留目录参数和实际点击区段', target => {
  app.account = 'alice';
  app.path = '/research';
  const query = '?q=CBD&tab=publications&view=list&series=beijing-office-quarterly&edition=2026Q2&archive=1&expanded=18';
  const selection = { readerId: JSON.stringify(['alice', 'admin', false, null]), series: 'beijing-office-quarterly', edition: '2026Q3', archive: false };
  history.replaceState({ colliersHubSelection: selection }, '', '/research' + query + '&resume=drop&next=/map#hub-spotlight');
  function Reader() {
    const origin = useWorkspaceOrigin();
    return (
      <main>
        <section id="hub-catalog"><a href={target}>打开正文</a></section>
        <a href={origin.href}>{origin.label}</a>
        <a href="/research">报告中心</a>
        <a href="/research?tab=mine">查看我的研究</a>
      </main>
    );
  }
  const tree = () => <WorkspaceTrail><Reader /></WorkspaceTrail>;
  const view = render(tree());
  fireEvent.click(screen.getByText('打开正文'));
  history.pushState(null, '', target);
  app.path = window.location.pathname;
  view.rerender(tree());
  const expected = '/research' + query + '#hub-catalog';
  expect(screen.getByText('返回研究报告中心')).toHaveAttribute('href', expected);
  fireEvent.click(screen.getByText('查看我的研究'));
  expect(app.router.push).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('报告中心'));
  expect(app.router.push).toHaveBeenCalledWith(expected);
  history.pushState(null, '', expected);
  app.path = '/research';
  view.rerender(tree());
  expect(screen.getByText('返回首页')).toHaveAttribute('href', '/');
  expect(history.state.colliersHubSelection).toEqual(selection);
});

it('不向正文传递无效目录参数、未知锚点和嵌套返回地址', () => {
  app.account = 'alice';
  app.path = '/research';
  history.replaceState(null, '', '/research?tab=none&edition=2026Q5&archive=on&expanded=-2&series=/oss&view=grid&returnTo=/map#unknown');
  const tree = () => <WorkspaceTrail><Screen /></WorkspaceTrail>;
  const view = render(tree());
  fireEvent.click(screen.getByRole('link', { name: '资料库' }));
  history.pushState(null, '', '/oss');
  app.path = '/oss';
  view.rerender(tree());
  expect(screen.getByText('返回研究报告中心')).toHaveAttribute('href', '/research');
});

it.each([
  ['/quarterly-research/compare?reader=classic&edition=2026Q2', '返回原版演示稿', '/quarterly-research/compare?reader=classic&edition=2026Q2'],
  ['/quarterly-research/compare?reader=other&edition=2026Q2', '返回新老季报对照', '/quarterly-research/compare?edition=2026Q2'],
  ['/quarterly-research/compare?reader=classic&reader=classic', '返回新老季报对照', '/quarterly-research/compare'],
  ['/research/submarkets?submarket=CBD&reader=classic', '返回子市场图鉴', '/research/submarkets?submarket=CBD'],
])('从 %s 进入现有季报网页，返回入口的名称和阅读模式一致', (source, label, expected) => {
  app.account = 'alice';
  history.replaceState(null, '', source);
  app.path = location.pathname;
  const tree = () => (
    <WorkspaceTrail>
      <a href="/quarterly-research/v2?edition=2026Q2">现有网页</a>
      <Screen />
    </WorkspaceTrail>
  );
  const view = render(tree());
  fireEvent.click(screen.getByText('现有网页'));
  history.pushState(null, '', '/quarterly-research/v2?edition=2026Q2');
  app.path = location.pathname;
  view.rerender(tree());
  expect(screen.getByRole('link', { name: label })).toHaveAttribute('href', expected);
});

it('离开报告中心后切换读者，清除记忆且不转交旧读者的选期', () => {
  app.account = 'alice';
  app.path = '/quarterly-research/v2';
  const selection = { readerId: JSON.stringify(['alice', 'admin', false, null]), series: 'beijing-office-quarterly', edition: '2026Q2', archive: true };
  history.replaceState({ colliersHubSelection: selection }, '', app.path);
  const tree = () => <WorkspaceTrail><Screen /></WorkspaceTrail>;
  const view = render(tree());
  expect(history.state.colliersHubSelection).toEqual(selection);
  app.account = 'bob';
  view.rerender(tree());
  expect(history.state ?? {}).not.toHaveProperty('colliersHubSelection');
});
