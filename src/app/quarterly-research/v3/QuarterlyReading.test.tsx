import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildOfficialReport } from '@/src/lib/quarterly-research/reading/officialReport';
import { buildIllustrativeHistory } from '@/src/lib/quarterly-research/reading/historyIllustration';
import type { OfficialReport, IllustrativeHistory } from '@/src/lib/quarterly-research/reading/types';
import { adminPermissions } from '@/src/lib/permissions/testing';
import { readPitchHandoff } from '@/src/lib/pitch-shared/handoff-navigation';
import { QuarterlyReading } from './QuarterlyReading';
import { SupplyComparisonChart } from './SupplyComparisonChart';
import { MarketMatrix } from './MarketComparison';
import { HistoryReading } from './history/HistoryReading';

const auth = vi.hoisted(() => ({
  pitch: false,
  status: 'authenticated',
  impersonating: false,
  session: { role: 'admin', sessionId: 'test-session', session: { access_token: 'example' },
    user: { id: 'reader', app_metadata: { must_change_password: false } } },
}));
vi.mock('@/src/lib/system-config/client', () => ({
  usePermissionContext: () => ({ ...adminPermissions, active: auth.pitch, isImpersonating: auth.impersonating }),
}));
vi.mock('@/src/components/SessionProvider', () => ({ useAppSession: () => auth }));
vi.mock('@/src/contexts/ImpersonationContext', () => ({ useImpersonation: () => ({ isImpersonating: auth.impersonating }) }));
vi.mock('@/src/components/WorkspaceTrail', () => ({
  useWorkspaceOrigin: () => ({ href: '/research?tab=publications', label: '返回研究报告中心' }),
}));
vi.mock('@/src/utils/businessReadingAudit', () => ({ observeBusinessReading: vi.fn() }));
vi.mock('@/src/services/impersonationHeaders', () => ({ withImpersonationHeaders: (headers: HeadersInit) => headers }));

let q3: OfficialReport;
let q2: OfficialReport;
let historyData: IllustrativeHistory;
const base = '/quarterly-research/v3';
const endpoint = '/api' + base;
const load = vi.fn<(url: string, init: RequestInit) => Promise<Response>>();
const json = (payload: unknown) => Response.json({ payload });
const denied = (status: number) => new Response(null, { status });
const quarterlyTitle = /2026 年第三季度北京甲级写字楼市场/;
const historyTitle = '北京甲级写字楼历史走势示意';

beforeAll(async () => {
  [q3, q2, historyData] = await Promise.all([
    buildOfficialReport('2026Q3'), buildOfficialReport('2026Q2'), buildIllustrativeHistory('2026Q3'),
  ]);
});
beforeEach(() => {
  history.replaceState({ trail: 'catalog' }, '', base);
  auth.pitch = false;
  auth.status = 'authenticated';
  auth.session.user.id = 'reader';
  auth.session.role = 'admin';
  auth.session.sessionId = 'test-session';
  auth.session.session.access_token = 'example';
  auth.session.user.app_metadata.must_change_password = false;
  auth.impersonating = false;
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
  load.mockReset().mockImplementation(async (url, init) => {
    if (init.method === 'HEAD') return denied(204);
    if (url.includes('/history?')) return json(historyData);
    return json(url.endsWith('Q2') ? q2 : q3);
  });
  vi.stubGlobal('fetch', load);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function trigger(type: 'online' | 'visibilitychange') {
  await act(async () => {
    (type === 'online' ? window : document).dispatchEvent(new Event(type));
  });
}

describe('北京季度报告', () => {
  it('仅本人有 PPT 权限时可逐图打开新草稿，独立历史页始终无此入口', async () => {
    history.replaceState({}, '', base + '?section=scene-matrix&area=金融街&peer=CBD');
    const { container, rerender, unmount } = render(<QuarterlyReading />);
    await screen.findByRole('heading', { name: quarterlyTitle });
    expect(container.querySelectorAll('[data-publication-unit]')).toHaveLength(0);
    auth.pitch = true;
    rerender(<QuarterlyReading />);
    const links = container.querySelectorAll<HTMLAnchorElement>('[data-publication-unit] a');
    expect(links).toHaveLength(8);
    for (const link of links) {
      const handoff = readPitchHandoff(link.hash);
      expect(handoff?.source).toMatchObject({ kind: 'quarterly-research', edition: '2026Q3',
        view: { reader: 'publication', unit: link.parentElement?.dataset.publicationUnit } });
      expect(link.target).toBe('_blank');
      expect(link.href).not.toMatch(/photo|token|https%3A|blob/i);
    }
    const matrix = container.querySelector<HTMLAnchorElement>('[data-publication-unit="scatter"] a')!;
    expect(readPitchHandoff(matrix.hash)?.source).toMatchObject({ view: { filters: { area: '金融街', peer: 'CBD' } } });
    auth.impersonating = true;
    rerender(<QuarterlyReading />);
    expect(container.querySelectorAll('[data-publication-unit]')).toHaveLength(0);
    unmount();
    auth.impersonating = false;
    history.replaceState({}, '', base + '/history');
    render(<HistoryReading />);
    await screen.findByRole('heading', { name: historyTitle });
    expect(screen.queryByRole('link', { name: /将此图加入提案/ })).toBeNull();
  });
  it('正式页面只发正式请求，六章随当期原表，八区按水平排列，全市单列', async () => {
    const { container } = render(<QuarterlyReading />);
    await screen.findByRole('heading', { name: quarterlyTitle });
    expect(load).toHaveBeenCalledTimes(1);
    expect(load).toHaveBeenCalledWith(endpoint + '?edition=2026Q3', expect.objectContaining({
      method: 'GET', cache: 'no-store', headers: { Authorization: 'Bearer example' },
    }));
    expect(screen.getByRole('link', { name: '返回研究报告中心' })).toHaveAttribute('href', '/research?tab=publications');
    expect(container.querySelectorAll('section[data-reader-section]')).toHaveLength(6);
    expect(container.textContent).toContain('新增供应高于净吸纳量');
    expect(container.textContent).not.toMatch(/低价换去化|\bV[23]\b|旗舰版|原生版|43 万㎡|29 季|示意点/i);
    const market = screen.getByRole('region', { name: /八个核心子市场/ });
    const rows = [...market.querySelectorAll('[data-area]')];
    expect(rows.map(row => row.getAttribute('data-area'))).toEqual(q3.submarketLevels.map(item => item.area));
    expect(rows).toHaveLength(8);
    expect(rows[0]).toHaveTextContent('29.1%');
    expect(rows[1]).toHaveTextContent('-3');
    expect(market).not.toHaveTextContent(/环比|升幅|降幅/);
    expect(market).toHaveTextContent('全市甲级写字楼空置率为 19.8%');
    expect(screen.getByRole('link', { name: '查看历史走势示意' })).toHaveAttribute('href',
      base + '/history?edition=2026Q3&from=scene-history');
  });

  it('两期不连线，负净吸纳量以零为基线向下，容器改变后按像素重画', () => {
    const observers: ((width: number) => void)[] = [];
    vi.stubGlobal('ResizeObserver', class {
      constructor(private callback: ResizeObserverCallback) {}
      observe(target: Element) {
        observers.push(width => this.callback([{ target, contentRect: { width } } as ResizeObserverEntry], this as unknown as ResizeObserver));
      }
      disconnect() {}
    });
    const comparison = { ...q3.cityComparison, previous: { ...q3.cityComparison.previous, absorption: -17 } };
    render(<SupplyComparisonChart comparison={comparison} />);
    const bars = screen.getByRole('img', { name: /两期新增供应/ });
    const dots = screen.getByRole('img', { name: /两期净有效租金/ });
    for (const width of [354, 660, 276]) {
      act(() => { observers.forEach(resize => resize(width)); });
      expect(bars).toHaveAttribute('width', String(width));
      expect(dots).toHaveAttribute('width', String(width));
      expect(bars).not.toHaveAttribute('viewBox');
      const zero = Number(bars.querySelector('[data-zero]')?.getAttribute('y1'));
      const negative = bars.querySelector('[data-period="2026Q2"][data-metric="absorption"]')!;
      const positive = bars.querySelector('[data-period="2026Q3"][data-metric="absorption"]')!;
      expect(Number(negative.getAttribute('y'))).toBe(zero);
      expect(Number(negative.getAttribute('height'))).toBeGreaterThan(0);
      expect(Number(positive.getAttribute('y'))).toBeLessThan(zero);
    }
    expect(dots.querySelectorAll('circle[fill="#003E7E"]')).toHaveLength(2);
    expect(dots.querySelectorAll('polygon[fill="#326A78"]')).toHaveLength(2);
    expect(dots.querySelector('polyline,path')).toBeNull();
    for (const line of dots.querySelectorAll('line')) expect(line.getAttribute('y1')).toBe(line.getAttribute('y2'));
  });

  it('散点坐标取当前数据。缺失全市基准不画线，只有空置率时只画对应线', () => {
    const metrics = q2.metrics.map(item => item.isCitywide ? { ...item, rent: null, vacancy: null } : {
      ...item, rent: item.rent === null ? null : item.rent * 5,
    });
    const reading = { state: { area: '丽泽', peer: 'CBD' }, change: vi.fn() };
    const view = render(<MarketMatrix report={{ ...q2, metrics }} reading={reading} />);
    const plot = screen.getByRole('img', { name: /散点图/ });
    expect(plot.querySelectorAll('[data-reference]')).toHaveLength(0);
    expect(plot.querySelectorAll('circle')).toHaveLength(8);
    expect([...plot.querySelectorAll('text')].some(item => Number(item.textContent) > 1000)).toBe(true);
    expect(screen.queryByText(/199\.66|19\.8%/)).toBeNull();
    view.rerender(<MarketMatrix report={{ ...q2, metrics: metrics.map(item =>
      item.isCitywide ? { ...item, vacancy: 17.5 } : item) }} reading={reading} />);
    expect(plot.querySelectorAll('[data-reference]')).toHaveLength(1);
    expect(plot.querySelector('[data-reference="vacancy"]')).toBeTruthy();
    expect(screen.getByRole('combobox', { name: '关注区域' })).toHaveValue('丽泽');
    expect(screen.getByRole('combobox', { name: '对照区域' })).toHaveValue('CBD');
  });

  it('行业按名称直取，明确前 3 季度和不含续租，当前年剩余与全年分开，待核值仅在附录', async () => {
    load.mockResolvedValueOnce(json({ ...q3, industry: { ...q3.industry,
      data: { ...q3.industry.data, items: [...q3.industry.data.items].reverse() } } }));
    render(<QuarterlyReading />);
    const outlook = await screen.findByRole('region', { name: '成交行业与供应展望' });
    expect(outlook).toHaveTextContent('2026 年前三季度累计成交面积占比');
    expect(outlook).toHaveTextContent('不含续租');
    expect(outlook).toHaveTextContent('互联网科技、金融、专业服务合计占 66%');
    expect(outlook).toHaveTextContent('2026 年内剩余38 万㎡');
    expect(outlook).toHaveTextContent('2027 年全年53 万㎡');
    expect(outlook).toHaveTextContent('2028 年全年17 万㎡');
    fireEvent.click(within(outlook).getByRole('button', { name: '甲乙级合计' }));
    expect(outlook).not.toHaveTextContent(/43 万㎡|38 万㎡/);
    fireEvent.click(screen.getByRole('button', { name: '附录与数据口径' }));
    const appendix = screen.getByRole('region', { name: '附录与数据口径' });
    expect(appendix).toHaveTextContent('43 万㎡');
    expect(appendix).not.toHaveTextContent('左右滑动查看各列');
    expect(appendix).toHaveTextContent('2025年末');
    expect(appendix).toHaveTextContent('统计范围本季有所调整');
    expect(appendix).toHaveTextContent('已交付且可租赁办公面积 53 万㎡，平均成交价格 3.1 元/㎡/天');
    expect(within(appendix).getByRole('table', { name: /原列值与两季差值/ }).querySelectorAll('tbody tr')).toHaveLength(7);
    expect(within(appendix).getByRole('table', { name: /季度甲级写字楼市场/ }).querySelectorAll('tbody tr')).toHaveLength(q3.metrics.length);
    expect(within(appendix).getByRole('table', { name: /季度乙级写字楼市场/ }).querySelectorAll('tbody tr')).toHaveLength(q3.gradeB.data.rows.length);
  });

  it('当期无此项目时清掉项目号，附录可回到通州项目', async () => {
    history.replaceState(null, '', '?section=scene-outlook&chart=projects&project=' + encodeURIComponent('cbd:Z-99:不存在'));
    render(<QuarterlyReading />);
    await screen.findByRole('heading', { name: quarterlyTitle });
    expect(new URLSearchParams(location.search).has('project')).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: '附录与数据口径' }));
    fireEvent.click(screen.getByRole('button', { name: '查看通州运河商务区项目' }));
    expect(screen.getByRole('tab', { name: '通州运河商务区' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('heading', { name: '重点区域与项目' })).toHaveFocus();
    expect(new URLSearchParams(location.search).get('zone')).toBe('canal');
  });

  it('区域和项目联动，重名地块、中文标点与通州项目均能恢复', async () => {
    const item = q3.projects.cbd.items.find(row => row.name.includes('、'))!;
    history.replaceState(null, '', '?area=CBD&peer=丽泽&project=' + encodeURIComponent(item.id));
    render(<QuarterlyReading />);
    const project = await screen.findByRole('combobox', { name: '重点项目' });
    expect(project).toHaveValue(item.id);
    const matrix = screen.getByRole('region', { name: '双区租金与空置率对比' });
    fireEvent.click(within(matrix).getByRole('button', { name: '查看丽泽项目' }));
    expect(screen.getByRole('heading', { name: '重点区域与项目' })).toHaveFocus();
    expect(screen.getByRole('tab', { name: '丽泽' })).toHaveAttribute('aria-selected', 'true');
    expect(location.search).toContain('chart=projects');
    fireEvent.click(screen.getByRole('tab', { name: '通州运河商务区' }));
    const next = q3.projects.canal.items.at(-1)!;
    fireEvent.change(screen.getByRole('combobox', { name: '重点项目' }), { target: { value: next.id } });
    expect(new URLSearchParams(location.search).get('project')).toBe(next.id);
    expect(screen.getByRole('tabpanel')).toHaveTextContent(next.name);
  });
});

describe('独立历史示意与权限生命周期', () => {
  it('只请求历史接口，示意与正式不跨界连线，窗口切换、分区和返回链接可用', async () => {
    history.replaceState(null, '', base + '/history?edition=2026Q3&from=scene-matrix&area=CBD&peer=丽泽&preview=1');
    const { container } = render(<HistoryReading />);
    await screen.findByRole('heading', { name: historyTitle });
    expect(load).toHaveBeenCalledTimes(1);
    expect(load.mock.calls[0][0]).toBe(endpoint + '/history?edition=2026Q3');
    expect(container).toHaveTextContent('前 29 季为历史示意，不用于计算正式环比');
    expect(container.textContent).not.toMatch(/左右滑动查看各列|选择区域、指标和季度查看走势/);
    expect(container).toHaveTextContent('2019Q1—2026Q1 为历史示意，2026Q2—2026Q3 为正式披露');
    expect(container.textContent).not.toMatch(/Pitch|加入提案/i);
    const chart = screen.getByRole('img', { name: /历史示意与正式披露/ });
    expect(chart.querySelector('[data-boundary="2026Q2"]')).toBeTruthy();
    expect(chart.querySelectorAll('[data-status="reported"]')).toHaveLength(2);
    expect(chart.querySelector('[data-status="reported"] [data-segment="illustrative"]')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '查看更早季度' }));
    expect(chart.querySelector('[data-status="reported"]')).toBeNull();
    fireEvent.change(screen.getByRole('combobox', { name: '观察季度' }), { target: { value: '2019Q1' } });
    expect(chart.querySelector('[data-period="2019Q1"]')).toBeTruthy();
    fireEvent.change(screen.getByRole('combobox', { name: '区域' }), { target: { value: 'CBD' } });
    fireEvent.change(screen.getByRole('combobox', { name: '指标' }), { target: { value: 'vacancy' } });
    expect(chart).toHaveAccessibleName(/空置率/);
    for (const link of screen.getAllByRole('link', { name: '返回原季报' })) {
      const url = new URL((link as HTMLAnchorElement).href);
      expect(url.pathname).toBe(base);
      expect(Object.fromEntries(url.searchParams)).toEqual({ edition: '2026Q3', section: 'scene-matrix', area: 'CBD', peer: '丽泽' });
    }
  });

  it.each([401, 403, 404])('季度或历史页复核返回 %s 时立即卸载内容，不再发起复核', async status => {
    const historyPage = status === 403;
    if (historyPage) history.replaceState(null, '', base + '/history');
    const { container } = render(historyPage ? <HistoryReading /> : <QuarterlyReading />);
    await screen.findByRole('heading', { name: historyPage ? historyTitle : quarterlyTitle });
    load.mockResolvedValueOnce(denied(status));
    await trigger('online');
    expect(container.querySelector('svg')).toBeNull();
    expect(screen.getByRole('status')).toHaveTextContent('访问权限已变化');
    await trigger('visibilitychange');
    expect(load).toHaveBeenCalledTimes(2);
  });

  it.each([
    [403, false, new TypeError('offline')],
    [403, true, new DOMException('timeout', 'TimeoutError')],
    [401, false, new DOMException('timeout', 'TimeoutError')],
    [404, false, new TypeError('offline')],
  ] as const)('并发复核收到 %s 时立即撤权，后续失败不能恢复内容（历史页 %s）', async (status, historyPage, failure) => {
    if (historyPage) history.replaceState(null, '', base + '/history');
    const { container } = render(historyPage ? <HistoryReading /> : <QuarterlyReading />);
    await screen.findByRole('heading', { name: historyPage ? historyTitle : quarterlyTitle });
    let rejectAccess!: (response: Response) => void;
    let failNetwork!: (error: Error) => void;
    load.mockImplementationOnce(() => new Promise(resolve => { rejectAccess = resolve; }))
      .mockImplementationOnce(() => new Promise((_, reject) => { failNetwork = reject; }));
    await trigger('online');
    await trigger('visibilitychange');
    await act(async () => rejectAccess(denied(status)));
    expect(container.querySelector('[data-reader-section]')).toBeNull();
    expect(screen.getByRole('status')).toHaveTextContent('访问权限已变化');
    expect(load.mock.calls[2][1].signal?.aborted).toBe(true);
    await act(async () => failNetwork(failure));
    expect(container.querySelector('[data-reader-section]')).toBeNull();
    expect(screen.getByRole('status')).toHaveTextContent('访问权限已变化');
  });

  it('较新的服务异常不抵消迟到的拒绝，重新加载须经成功授权才恢复', async () => {
    let finish!: (response: Response) => void;
    render(<QuarterlyReading />);
    await screen.findByRole('heading', { name: quarterlyTitle });
    load.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }))
      .mockResolvedValueOnce(denied(503));
    await trigger('online');
    await trigger('visibilitychange');
    expect(screen.getByRole('heading', { name: quarterlyTitle })).toBeVisible();
    await act(async () => finish(denied(403)));
    expect(screen.getByRole('status')).toHaveTextContent('访问权限已变化');
    load.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    fireEvent.click(screen.getByRole('button', { name: '重新加载' }));
    expect(screen.queryByRole('heading', { name: quarterlyTitle })).toBeNull();
    await act(async () => finish(json(q3)));
    expect(screen.getByRole('heading', { name: quarterlyTitle })).toBeVisible();
  });

  it('旧复核的迟到拒绝不会覆盖最新的有效授权', async () => {
    let finish!: (response: Response) => void;
    render(<QuarterlyReading />);
    await screen.findByRole('heading', { name: quarterlyTitle });
    load.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }))
      .mockResolvedValueOnce(denied(204));
    await trigger('online');
    await trigger('visibilitychange');
    await act(async () => finish(denied(403)));
    expect(screen.getByRole('heading', { name: quarterlyTitle })).toBeVisible();
    expect(load.mock.calls.map(([, init]) => init.method)).toEqual(['GET', 'HEAD', 'HEAD']);
    expect(load.mock.calls[0][1].signal?.aborted).toBe(false);
  });

  it('首次请求期间收到拒绝时取消尚未返回的读取，迟到正文无权复活', async () => {
    let finish!: (response: Response) => void;
    load.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; })).mockResolvedValueOnce(denied(403));
    render(<QuarterlyReading />);
    await trigger('visibilitychange');
    expect(load.mock.calls[0][1].signal?.aborted).toBe(true);
    await act(async () => finish(json(q3)));
    expect(screen.queryByRole('heading', { name: quarterlyTitle })).toBeNull();
    expect(screen.getByRole('status')).toHaveTextContent('访问权限已变化');
  });

  it('按分钟复核，可见性和恢复联网重新验证，离线仍可读，隐藏时不轮询', async () => {
    vi.useFakeTimers();
    await act(async () => { render(<QuarterlyReading />); });
    load.mockRejectedValueOnce(new TypeError('offline'));
    await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
    expect(load.mock.calls[1][1].method).toBe('HEAD');
    expect(screen.getByText(/连接暂时中断/)).toBeVisible();
    expect(screen.getByRole('heading', { name: quarterlyTitle })).toBeVisible();
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
    expect(load).toHaveBeenCalledTimes(2);
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
    await trigger('visibilitychange');
    expect(screen.queryByText(/连接暂时中断/)).toBeNull();
    await trigger('online');
    expect(load.mock.calls.map(([, init]) => init.method)).toEqual(['GET', 'HEAD', 'HEAD', 'HEAD']);
  });

  it.each(['退出', '换账号', '模拟身份', '会话变化', '强制改密', '降权'])('%s 会在渲染时清空原文', async action => {
    const { rerender } = render(<QuarterlyReading />);
    await screen.findByRole('heading', { name: quarterlyTitle });
    load.mockImplementation(() => new Promise(() => {}));
    if (action === '退出') auth.status = 'unauthenticated';
    if (action === '换账号') auth.session.user.id = 'another';
    if (action === '模拟身份') auth.impersonating = true;
    if (action === '会话变化') auth.session.sessionId = 'another';
    if (action === '强制改密') auth.session.user.app_metadata.must_change_password = true;
    if (action === '降权') auth.session.role = 'viewer';
    rerender(<QuarterlyReading />);
    expect(screen.queryByRole('heading', { name: quarterlyTitle })).toBeNull();
    expect(load.mock.calls[0][1].signal?.aborted).toBe(true);
    expect(load).toHaveBeenCalledTimes(action === '换账号' || action === '会话变化' ? 2 : 1);
  });

  it('切季后忽略旧期晚到结果，后退缓存清空并在恢复后重新取数', async () => {
    let finish!: (response: Response) => void;
    load.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    render(<QuarterlyReading />);
    await act(async () => {
      history.replaceState(null, '', '?edition=2026Q2');
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    await act(async () => finish(json(q3)));
    expect(screen.getByRole('heading', { name: /第二季度北京甲级/ })).toBeVisible();
    expect(screen.queryByRole('heading', { name: quarterlyTitle })).toBeNull();
    expect(screen.getByText('无新增项目')).toBeVisible();
    fireEvent(window, new PageTransitionEvent('pagehide'));
    expect(screen.queryByRole('heading', { name: /第二季度北京甲级/ })).toBeNull();
    await act(async () => { window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })); });
    expect(screen.getByRole('heading', { name: /第二季度北京甲级/ })).toBeVisible();
    expect(load.mock.calls.map(([url]) => url)).toEqual([endpoint + '?edition=2026Q3', endpoint + '?edition=2026Q2', endpoint + '?edition=2026Q2']);
  });

  it('会话续期后，用新会话重试旧请求的拒绝，不清空当前合法正文', async () => {
    let finish!: (response: Response) => void;
    const view = render(<QuarterlyReading />);
    await screen.findByRole('heading', { name: quarterlyTitle });
    load.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    await trigger('online');
    auth.session.session.access_token = 'renewed';
    view.rerender(<QuarterlyReading />);
    await act(async () => finish(denied(401)));
    expect(load.mock.calls.at(-1)?.[1]).toMatchObject({ method: 'HEAD', headers: { Authorization: 'Bearer renewed' } });
    expect(screen.getByRole('heading', { name: quarterlyTitle })).toBeVisible();
  });
});
