import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QuarterlyResearch } from '../QuarterlyResearch';
import { QuarterlyResearchCompare } from './QuarterlyResearchCompare';

const auth = vi.hoisted(() => ({
  status: 'authenticated',
  impersonating: false,
  session: {
    role: 'admin',
    user: { id: 'compare-admin', app_metadata: { must_change_password: false } },
    session: { access_token: 'compare-token' },
  },
}));
vi.mock('@/src/components/SessionProvider', () => ({ useAppSession: () => auth }));
vi.mock('@/src/contexts/ImpersonationContext', () => ({
  useImpersonation: () => ({ isImpersonating: auth.impersonating }),
}));
vi.mock('@/src/components/WorkspaceTrail', () => ({
  useWorkspaceOrigin: () => ({ href: '/research#hub-flagships', label: '返回研究报告中心' }),
}));
vi.mock('@/src/services/impersonationHeaders', () => ({
  withImpersonationHeaders: (headers: Record<string, string>) => headers,
}));
vi.mock('@/src/utils/audit', () => ({ logAction: vi.fn() }));

const fetchReport = vi.fn();
const fetchFlagship = vi.fn();
const widthChanges = new EventTarget();
let desktop = true;
const legacyFrame = (edition: string) => screen.findByTitle(`${edition} 老版本季度研究`) as Promise<HTMLIFrameElement>;
const newPane = (edition: string) => screen.getByText(`新版 · ${edition.replace('Q', ' Q')}`).closest('section')!;
const newLink = (edition: string) => within(newPane(edition)).getByRole('link', { name: '独立打开' });
const legacyLink = (edition: string) =>
  within(screen.getByRole('region', { name: `老版本演示稿 · ${edition.replace('Q', ' Q')}` })).getByRole('link');
const frameMessage = (source: Window | null, data: object) =>
  fireEvent(window, new MessageEvent('message', { source, origin: window.location.origin, data }));

beforeEach(() => {
  window.history.replaceState({ trail: 'source' }, '', '/quarterly-research/compare');
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
  auth.status = 'authenticated';
  auth.impersonating = false;
  auth.session.role = 'admin';
  auth.session.user.app_metadata.must_change_password = false;
  auth.session.session.access_token = 'compare-token';
  desktop = true;
  vi.stubGlobal('matchMedia', () => ({
    matches: desktop,
    addEventListener: widthChanges.addEventListener.bind(widthChanges),
    removeEventListener: widthChanges.removeEventListener.bind(widthChanges),
  }));
  fetchReport.mockReset().mockImplementation(async (url: string) =>
    new Response(`<body><h1>${url.endsWith('Q2') ? '第二季度' : '第三季度'}</h1></body>`));
  fetchFlagship.mockReset().mockImplementation(() => new Promise<Response>(() => {}));
  vi.stubGlobal('fetch', (url: string, init: RequestInit) =>
    (url.startsWith('/api/quarterly-research/v2?') ? fetchFlagship : fetchReport)(url, init));
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('新老季报对照', () => {
  it.each([
    ['未登录', () => { auth.status = 'unauthenticated'; }],
    ['会话确认中', () => { auth.status = 'loading'; }],
    ['普通账号', () => { auth.session.role = 'viewer'; }],
    ['模拟身份', () => { auth.impersonating = true; }],
    ['强制改密', () => { auth.session.user.app_metadata.must_change_password = true; }],
    ['缺少令牌', () => { auth.session.session.access_token = ''; }],
  ] as const)('%s时不会请求或挂载报告', (_label, changeAuth) => {
    changeAuth();
    render(<QuarterlyResearchCompare />);
    expect(fetchReport).not.toHaveBeenCalled();
    expect(document.querySelector('iframe')).toBeNull();
    expect(screen.queryByRole('group', { name: '季度版本切换' })).not.toBeInTheDocument();
  });

  it('读取链接季度，按统一季度切换两栏，并响应历史导航', async () => {
    window.history.replaceState({ trail: 'source' }, '', '?edition=2026Q2');
    render(<QuarterlyResearchCompare />);
    const old = await legacyFrame('2026Q2');
    expect(old.getAttribute('srcdoc')).toContain('第二季度');
    expect(old.getAttribute('srcdoc')).toContain('research-section');
    expect(old).toHaveAttribute('sandbox', 'allow-scripts allow-same-origin allow-modals');
    expect(within(newPane('2026Q2')).getByText('正在载入季度报告…')).toBeVisible();
    expect(document.querySelectorAll('iframe')).toHaveLength(1);
    expect(screen.getByRole('link', { name: '返回研究报告中心' })).toHaveAttribute('href', '/research#hub-flagships');
    expect(new URL((legacyLink('2026Q2') as HTMLAnchorElement).href).searchParams.get('edition')).toBe('2026Q2');
    expect(newLink('2026Q2')).toHaveAttribute('href', '/quarterly-research/v2?edition=2026Q2&section=scene-overview');
    expect(fetchReport).toHaveBeenLastCalledWith('/api/quarterly-research?edition=2026Q2', expect.objectContaining({
      headers: { Authorization: 'Bearer compare-token' },
      cache: 'no-store',
    }));

    fireEvent.click(screen.getByRole('button', { name: '2026 Q3' }));
    expect(window.location.search).toBe('?edition=2026Q3');
    expect(window.history.state).toEqual({ trail: 'source' });
    expect(old).not.toBeInTheDocument();
    expect(newLink('2026Q3')).toHaveAttribute('href', '/quarterly-research/v2?edition=2026Q3&section=scene-overview');
    await legacyFrame('2026Q3');

    window.history.replaceState(null, '', '?edition=2026Q2');
    fireEvent.popState(window);
    expect(await legacyFrame('2026Q2')).toBeInTheDocument();
    expect(newPane('2026Q2')).toBeInTheDocument();
  });

  it('只接受当前老版本窗口发出的有效季度切换', async () => {
    render(<QuarterlyResearchCompare />);
    const old = await legacyFrame('2026Q3');
    const priorWindow = old.contentWindow;
    frameMessage(window, { type: 'research-edition', edition: '2026Q2' });
    frameMessage(priorWindow, { type: 'research-edition', edition: '2025Q4' });
    expect(fetchReport).toHaveBeenCalledTimes(1);

    frameMessage(priorWindow, { type: 'research-edition', edition: '2026Q2' });
    expect(await legacyFrame('2026Q2')).toBeInTheDocument();
    expect(newPane('2026Q2')).toBeInTheDocument();
    expect(window.location.search).toBe('?edition=2026Q2');
    frameMessage(priorWindow, { type: 'research-edition', edition: '2026Q3' });
    expect(fetchReport).toHaveBeenCalledTimes(2);
  });

  it('桌面可交换两栏，窄屏单栏切换时保留阅读窗口', async () => {
    render(<QuarterlyResearchCompare />);
    const old = await legacyFrame('2026Q3');
    const modern = newPane('2026Q3');
    expect(screen.getByRole('button', { name: '并排对照', pressed: true })).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: '交换左右' }));
    expect(screen.getByRole('button', { name: '交换左右', pressed: true })).toBeVisible();
    expect(old.closest('[data-split]')).toHaveAttribute('data-swapped', 'true');

    desktop = false;
    act(() => widthChanges.dispatchEvent(new Event('change')));
    expect(screen.queryByRole('button', { name: '交换左右' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '新版', pressed: true })).toBeVisible();
    expect(old.closest('section')).toHaveAttribute('hidden');
    fireEvent.click(screen.getByRole('button', { name: '老版本' }));
    expect(old.closest('section')).not.toHaveAttribute('hidden');
    expect(modern).toHaveAttribute('hidden');
    expect(await legacyFrame('2026Q3')).toBe(old);
  });

  it('登出时卸载两个窗口并忽略晚到的报告', async () => {
    let resolve!: (value: Response) => void;
    fetchReport.mockReturnValue(new Promise<Response>(done => { resolve = done; }));
    const { rerender } = render(<QuarterlyResearchCompare />);
    expect(newPane('2026Q3')).toBeInTheDocument();
    auth.status = 'unauthenticated';
    rerender(<QuarterlyResearchCompare />);
    await act(async () => { resolve(new Response('<body>晚到的报告</body>')); });
    expect(document.querySelector('iframe')).toBeNull();
  });

  it('续签后保留窗口，恢复联网用新令牌重验并撤下两栏', async () => {
    const { rerender } = render(<QuarterlyResearchCompare />);
    const old = await legacyFrame('2026Q3');
    const modern = newPane('2026Q3');
    auth.session.session.access_token = 'renewed-token';
    rerender(<QuarterlyResearchCompare />);
    expect(await legacyFrame('2026Q3')).toBe(old);
    expect(newPane('2026Q3')).toBe(modern);
    expect(fetchReport).toHaveBeenCalledTimes(1);

    fetchReport.mockRejectedValueOnce(new TypeError('offline'));
    fireEvent(document, new Event('visibilitychange'));
    expect(await screen.findByText(/连接暂时中断/)).toBeVisible();
    expect(old).toBeInTheDocument();

    fetchReport.mockResolvedValueOnce(new Response(null, { status: 403 }));
    fireEvent(window, new Event('online'));
    await waitFor(() => expect(document.querySelector('iframe')).toBeNull());
    expect(fetchReport).toHaveBeenLastCalledWith('/api/quarterly-research?edition=2026Q3', expect.objectContaining({
      method: 'HEAD',
      headers: { Authorization: 'Bearer renewed-token' },
    }));
    expect(screen.getByText(/访问状态已变化/)).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: '重新加载' }));
    expect(await legacyFrame('2026Q3')).toBeInTheDocument();
    expect(newPane('2026Q3')).toBeInTheDocument();
  });

  it.each([401, 403])('首次请求返回 %s 时清空两栏', async status => {
    fetchReport.mockResolvedValueOnce(new Response(null, { status }));
    render(<QuarterlyResearchCompare />);
    expect(await screen.findByText(/访问状态已变化/)).toBeVisible();
    expect(document.querySelector('iframe')).toBeNull();
  });

  it('新版服务返回 403 时也清空两栏', async () => {
    fetchFlagship.mockResolvedValueOnce(new Response(null, { status: 403 }));
    render(<QuarterlyResearchCompare />);
    expect(await screen.findByText(/访问状态已变化/)).toBeVisible();
    expect(document.querySelector('iframe')).toBeNull();
    expect(screen.queryByText('新版 · 2026 Q3')).not.toBeInTheDocument();
  });

  it('老版本独立打开保留当前章节和有效筛选，且不改写对照地址', async () => {
    render(<QuarterlyResearchCompare />);
    const old = await legacyFrame('2026Q3');
    const data = { type: 'research-section', section: 't-regions', view: 'a=CBD&metric=rent&invalid=drop&b=no-such-area' };
    fireEvent.load(old);
    const initialHref = legacyLink('2026Q3').getAttribute('href');
    frameMessage(window, data);
    expect(legacyLink('2026Q3')).toHaveAttribute('href', initialHref);
    frameMessage(old.contentWindow, data);
    frameMessage(old.contentWindow, { type: 'research-reading', section: 't-regions', control: 'chapter' });

    const url = new URL((legacyLink('2026Q3') as HTMLAnchorElement).href);
    expect(url.searchParams.get('edition')).toBe('2026Q3');
    expect(url.searchParams.get('section')).toBe('t-regions');
    expect(Object.fromEntries(new URLSearchParams(url.searchParams.get('view')!))).toEqual({ a: 'CBD', metric: 'rent' });
    expect(window.location.search).toBe('');

    frameMessage(old.contentWindow, { type: 'research-reading', section: 'projects', control: 'chapter' });
    expect(legacyLink('2026Q3')).toHaveAttribute('href', '/quarterly-research?edition=2026Q3&section=projects');
  });

  it.each([
    ['对照页', QuarterlyResearchCompare, '2026Q3 老版本季度研究'],
    ['老版页', QuarterlyResearch, '2026Q3 北京写字楼交互研究'],
  ] as const)('%s仅转发当前演示稿的活动', async (_label, Page, title) => {
    render(<Page />);
    const old = await screen.findByTitle(title) as HTMLIFrameElement;
    expect(old.getAttribute('srcdoc')).toContain('research-activity');
    const listener = vi.fn();
    window.addEventListener('scroll', listener);
    try {
      const message = { type: 'research-activity' };
      frameMessage(window, message);
      frameMessage(null, message);
      expect(listener).not.toHaveBeenCalled();
      frameMessage(old.contentWindow, message);
      expect(listener).toHaveBeenCalledTimes(1);
    } finally {
      window.removeEventListener('scroll', listener);
    }
  });

  it('老版本加载失败可重试，离开页面时清理并在历史恢复时重新加载', async () => {
    fetchReport.mockResolvedValueOnce(new Response(null, { status: 503 }));
    render(<QuarterlyResearchCompare />);
    fireEvent.click(await screen.findByRole('button', { name: '重新加载' }));
    const old = await legacyFrame('2026Q3');
    fireEvent(window, new Event('pagehide'));
    expect(document.querySelector('iframe')).toBeNull();
    fireEvent(window, new PageTransitionEvent('pageshow', { persisted: true }));
    expect(await legacyFrame('2026Q3')).not.toBe(old);
    expect(newPane('2026Q3')).toBeInTheDocument();
  });
});
