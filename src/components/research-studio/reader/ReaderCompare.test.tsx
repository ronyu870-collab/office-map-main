import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { OccupierCompare } from '@/src/app/occupier-insights/compare/OccupierCompare';
import { QuarterlyCompare } from '@/src/app/quarterly-research/v3/QuarterlyCompare';
import { loadQuarterlyFlagshipPayload } from '@/src/lib/quarterly-research/flagshipAdapter';
import { buildOfficialReport } from '@/src/lib/quarterly-research/reading/officialReport';
import { readingPaths } from '@/src/lib/research-studio/readingState';

const auth = vi.hoisted(() => ({
  status: 'authenticated', session: { role: 'admin', sessionId: 'test',
    session: { access_token: 'example' }, user: { id: 'reader', app_metadata: {} } },
}));
const audit = vi.hoisted(() => vi.fn());
vi.mock('@/src/components/SessionProvider', () => ({ useAppSession: () => auth }));
vi.mock('@/src/contexts/ImpersonationContext', () => ({ useImpersonation: () => ({ isImpersonating: false }) }));
vi.mock('@/src/components/WorkspaceTrail', () => ({
  useWorkspaceOrigin: () => ({ href: '/research?tab=publications', label: '返回研究报告中心' }),
}));
vi.mock('@/src/services/impersonationHeaders', () => ({ withImpersonationHeaders: (headers: HeadersInit) => headers }));
vi.mock('@/src/utils/businessReadingAudit', () => ({ observeBusinessReading: audit }));
vi.mock('@/src/utils/audit', () => ({ logAction: audit }));
vi.mock('@/src/hooks/useDocumentTitle', () => ({ useDocumentTitle: vi.fn() }));
vi.mock('@/src/lib/media-library/use-media-catalog', () => ({ useMediaCatalog: () => [] }));
vi.mock('@/src/components/pitch-shared/PitchHandoffLink', () => ({
  PitchHandoffProvider: ({ children }: { children: React.ReactNode }) => children,
  usePitchHandoffEnabled: () => false, PitchHandoffLink: () => null,
}));

let official: Awaited<ReturnType<typeof buildOfficialReport>>;
let current: Awaited<ReturnType<typeof loadQuarterlyFlagshipPayload>>;
let desktop: boolean;
let viewport: EventTarget;
const load = vi.fn<(url: string, options: RequestInit) => Promise<Response>>();
const endpoint = '/api/quarterly-research';
const standalone = (label: string) => screen.getByRole('link', { name: '独立打开' + label });
const region = (label: string) => screen.getByRole('region', { name: label });
const button = (label: string) => screen.getByRole('button', { name: label });
const present = async () => {
  await waitFor(() => {
    expect(document.querySelector('#reading-scene-history')).toBeTruthy();
    expect(document.querySelector('#scene-history')).toBeTruthy();
  });
};

beforeAll(async () => {
  const actor = { actorId: 'reader', effectiveUserId: 'reader', sessionId: 'test' };
  [official, current] = await Promise.all([
    buildOfficialReport('2026Q3'), loadQuarterlyFlagshipPayload('2026Q3', actor, null),
  ]);
});
beforeEach(() => {
  history.replaceState({}, '', readingPaths.quarterlyCompare + '?edition=2026Q3');
  desktop = true;
  viewport = new EventTarget();
  vi.stubGlobal('matchMedia', vi.fn((query: string) => ({
    matches: query === '(min-width: 1024px)' && desktop,
    addEventListener: viewport.addEventListener.bind(viewport),
    removeEventListener: viewport.removeEventListener.bind(viewport),
  })));
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
  auth.status = 'authenticated';
  audit.mockClear();
  load.mockReset().mockImplementation(async (url, options) => {
    if (options.method === 'HEAD') return new Response(null, { status: 204 });
    if (url.startsWith(endpoint + '?')) return new Response('<html><body>季度演示稿</body></html>');
    return Response.json({ payload: url.startsWith(endpoint + '/v2?') ? current : official });
  });
  vi.stubGlobal('fetch', load);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('季报对照', () => {
  it('对照时仅新版按钮触发完整纵版，不接管相邻旧版的打印', async () => {
    render(<QuarterlyCompare />);
    await present();
    const fromScreen = document.getElementById('reading-scene-history');
    const paper = () => document.querySelector('body > article');
    const calls = load.mock.calls.length;
    window.dispatchEvent(new Event('beforeprint'));
    expect(paper()).toBeNull();
    window.dispatchEvent(new Event('afterprint'));
    const print = vi.spyOn(window, 'print').mockImplementation(() => {
      window.dispatchEvent(new Event('beforeprint'));
      expect(paper()?.querySelectorAll('section')).toHaveLength(6);
      expect(paper()?.querySelector('[id],button,img,a')).toBeNull();
      expect(paper()?.textContent).toContain('重点区域项目名录');
      window.dispatchEvent(new Event('afterprint'));
    });
    fireEvent.click(within(region('新版季报')).getByRole('button', { name: '打印完整报告' }));
    expect(print).toHaveBeenCalledOnce();
    expect(paper()).toBeNull();
    expect(document.getElementById('reading-scene-history')).toBe(fromScreen);
    expect(load).toHaveBeenCalledTimes(calls);
  });
  it('两栏独立滚动，交换左右和缩为单栏后保留各自阅读位置及章节链接', async () => {
    render(<QuarterlyCompare />);
    await present();
    expect(button('并排对照')).toHaveAttribute('aria-pressed', 'true');
    expect(window.matchMedia).toHaveBeenCalledWith('(min-width: 1024px)');
    const primary = region('新版季报');
    const other = region('现有季报');
    const left = primary.lastElementChild as HTMLElement;
    const right = other.lastElementChild as HTMLElement;
    expect(primary.querySelector('#reading-scene-history')).toBeTruthy();
    expect(other.querySelector('#scene-history')).toBeTruthy();
    const original = standalone('现有季报').getAttribute('href');
    expect(original).toMatch(/^\/quarterly-research\/v2\?edition=2026Q3/);
    expect(standalone('新版季报')).toHaveAttribute('target', '_blank');
    left.scrollTop = 710;
    right.scrollTop = 333;
    fireEvent.click(button('交换左右'));
    expect(primary.parentElement).toHaveAttribute('data-swapped', 'true');
    expect([left.scrollTop, right.scrollTop]).toEqual([710, 333]);
    fireEvent.click(button('现有季报'));
    expect(primary).not.toBeVisible();
    fireEvent.click(button('并排对照'));
    expect(primary).toBeVisible();
    expect([left.scrollTop, right.scrollTop]).toEqual([710, 333]);
    fireEvent.click(within(primary).getByRole('button', { name: '目录' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '八个核心子市场' }));
    expect(document.activeElement?.id).toBe('reading-scene-spatial-heading');
    expect(standalone('新版季报').getAttribute('href')).toContain('section=scene-spatial');
    expect(standalone('新版季报').getAttribute('href')).not.toMatch(/view|swap|against/);
    expect(standalone('现有季报')).toHaveAttribute('href', original);
    expect(right.scrollTop).toBe(333);
    desktop = false;
    act(() => { viewport.dispatchEvent(new Event('change')); });
    expect(screen.queryByRole('button', { name: '并排对照' })).toBeNull();
    expect(other).not.toBeVisible();
    expect(primary).toBeVisible();
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('窄屏切到现有季报后直接后退，同时恢复新版可见状态和开篇位置', async () => {
    desktop = false;
    render(<QuarterlyCompare />);
    const primary = region('新版季报');
    const pane = primary.lastElementChild as HTMLElement;
    await within(primary).findByRole('button', { name: '目录' });
    fireEvent.click(button('目录'));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '八个核心子市场' }));
    pane.scrollTop = 1220;
    pane.scrollTo = vi.fn();
    fireEvent.click(button('现有季报'));
    expect(primary).not.toBeVisible();
    act(() => {
      history.replaceState({}, '', readingPaths.quarterlyCompare + '?edition=2026Q3');
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    await waitFor(() => expect(pane.scrollTo).toHaveBeenCalledWith({ top: 0, behavior: 'instant' }));
    expect(primary).toBeVisible();
    expect(button('新版季报')).toHaveAttribute('aria-pressed', 'true');
  });

  it.each([
    ['新版季报', '/v3?', 401],
    ['现有季报', '/v2?', 403],
    ['传统演示稿', '?', 404],
  ] as const)('%s 的权限失效会同步卸载两栏，包括隐藏的内容', async (name, path, status) => {
    if (name === '传统演示稿') history.replaceState({}, '', '?against=classic');
    const { container } = render(<QuarterlyCompare />);
    if (name === '传统演示稿') await screen.findByTitle('传统演示稿');
    else await present();
    expect(container.querySelector('svg')).toBeTruthy();
    fireEvent.click(button(name === '新版季报' ? '现有季报' : '新版季报'));
    load.mockImplementation(async url => new Response(null, { status: url.startsWith(endpoint + path) ? status : 204 }));
    await act(async () => { window.dispatchEvent(new Event('online')); });
    expect(screen.getByRole('status')).toHaveTextContent('访问权限已变化');
    expect(container.querySelector('section,iframe,svg')).toBeNull();
    expect(load.mock.calls.filter(([, init]) => init.method === 'HEAD')).toHaveLength(2);
    const calls = load.mock.calls.length;
    await act(async () => { window.dispatchEvent(new Event('online')); });
    expect(load).toHaveBeenCalledTimes(calls);
  });

  it.each(['/v3?', '?'])('并发复核 %s 收到 403 后立即卸载两侧，另一栏成功或后续超时均不恢复', async path => {
    if (path === '?') history.replaceState({}, '', '?against=classic');
    const { container } = render(<QuarterlyCompare />);
    if (path === '?') await screen.findByTitle('传统演示稿');
    else await present();
    fireEvent.click(button(path === '?' ? '新版季报' : '现有季报'));
    let deny!: (response: Response) => void;
    let timeout!: (error: Error) => void;
    let reviews = 0;
    load.mockImplementation((url, init) => {
      if (init.method !== 'HEAD' || !url.startsWith(endpoint + path)) return Promise.resolve(new Response(null, { status: 204 }));
      if (++reviews === 1) return new Promise(resolve => { deny = resolve; });
      return new Promise((_, reject) => { timeout = reject; });
    });
    await act(async () => { window.dispatchEvent(new Event('online')); });
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(reviews).toBe(2);
    await act(async () => deny(new Response(null, { status: 403 })));
    expect(container.querySelector('section,iframe,svg')).toBeNull();
    expect(screen.getByRole('status')).toHaveTextContent('访问权限已变化');
    await act(async () => timeout(new DOMException('timeout', 'TimeoutError')));
    expect(container.querySelector('section,iframe,svg')).toBeNull();
    expect(screen.getByRole('status')).toHaveTextContent('访问权限已变化');
  });

  it('演示稿只接受本栏同源位置，过滤临时字段，独立打开不会切换新版季报', async () => {
    render(<QuarterlyCompare />);
    await present();
    fireEvent.change(screen.getByRole('combobox', { name: '对照版本' }), { target: { value: 'classic' } });
    const frame = await screen.findByTitle<HTMLIFrameElement>('传统演示稿');
    expect(frame.srcdoc).toContain('季度演示稿');
    const href = () => standalone('传统演示稿').getAttribute('href');
    const start = href();
    const primary = standalone('新版季报').getAttribute('href');
    const data = { type: 'research-section', section: 'time', view: 'metric=vacancy&preview=1&account=user&photo=blob:tmp' };
    function post(source: Window | null, origin: string) {
      fireEvent(window, new MessageEvent('message', { data, origin, source }));
    }
    post(window, location.origin);
    post(frame.contentWindow, 'https://example.invalid');
    expect(href()).toBe(start);
    post(frame.contentWindow, location.origin);
    expect(href()).toContain('/quarterly-research/compare?reader=classic&edition=2026Q3&section=time');
    expect(href()).toContain('metric%3Dvacancy');
    expect(href()).not.toMatch(/account|preview|photo|blob/);
    expect(standalone('新版季报')).toHaveAttribute('href', primary);
    expect(location.search).not.toContain('section=time');
  });

  it('比较时退出立即清空全部内容，匿名用户不加载任何季报', async () => {
    const { container, rerender } = render(<QuarterlyCompare />);
    await present();
    auth.status = 'unauthenticated';
    rerender(<QuarterlyCompare />);
    expect(container.querySelector('section,iframe,svg')).toBeNull();
    expect(screen.getByRole('link', { name: '前往登录' })).toBeVisible();
    expect(load).toHaveBeenCalledTimes(2);
  });
});

describe('专题对照', () => {
  it('只有现有专题标题旁说明各图的比例尺', () => {
    history.replaceState({}, '', readingPaths.occupierCompare);
    render(<OccupierCompare />);
    const title = within(region('现有专题')).getByRole('heading', { name: '现有专题' });
    expect(title.parentElement).toHaveTextContent('条形按各图上限缩放');
    expect(region('新版专题')).not.toHaveTextContent('条形按各图上限缩放');
  });

  it('匿名窄屏按需打开现有专题，清单位置与另一窗口隔离，可恢复到栏顶', async () => {
    auth.status = 'unauthenticated';
    desktop = false;
    history.replaceState({}, '', readingPaths.occupierCompare);
    const { container } = render(<OccupierCompare />);
    const primary = region('新版专题');
    const scroller = primary.lastElementChild as HTMLElement;
    scroller.scrollTo = vi.fn();
    expect(container.querySelector('iframe')).toBeNull();
    expect(container.querySelector('a[href^="/research"],a[href^="/map"]')).toBeNull();
    fireEvent.click(button('看楼核验清单'));
    expect(location.hash).toBe('#checklist');
    expect(standalone('新版专题')).toHaveAttribute('href', '/occupier-insights/v3#checklist');
    fireEvent.click(button('现有专题'));
    expect(primary).not.toBeVisible();
    const frame = screen.getByTitle('现有企业办公需求洞察');
    expect(frame).toHaveAttribute('src', '/occupier-insights/v2');
    expect(within(region('现有专题')).getByText('条形按各图上限缩放')).toBeVisible();
    expect(standalone('现有专题')).toHaveAttribute('href', '/occupier-insights/v2');
    fireEvent.click(button('新版专题'));
    expect(primary).toBeVisible();
    expect(frame).not.toBeVisible();
    expect(location.hash).toBe('#checklist');
    act(() => {
      history.replaceState({}, '', readingPaths.occupierCompare);
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    await waitFor(() => expect(scroller.scrollTo).toHaveBeenCalledWith({ top: 0, behavior: 'instant' }));
    expect(load).not.toHaveBeenCalled();
    expect(audit).not.toHaveBeenCalled();
  });
});
