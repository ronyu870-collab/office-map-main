import * as React from 'react';
import { MapReadingContext, readMapReturn, saveMapReturn, type MapReturnSnapshot } from '../workspace/continuity';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { SubmarketDetailPayload } from '@/src/services/mapDataClient';
import { PitchHandoffProvider, readPitchHandoff } from '@/src/components/pitch-shared/PitchHandoffLink';
import { aggregateMarket } from '../model/marketStatistics';
import { submarketSummary, type SubmarketSummary } from '../model/submarketOverview';
import { submarketGuideV2Schema, submarketIntelligenceV1Schema } from '../model/submarketIntelligence';
import cbdGuide from '../../../../data/submarket-research/2026-12-03/cbd.json';
import cbdEdition from '../../../../data/submarket-research/2026-11-27/cbd.json';
import shangdiEdition from '../../../../data/submarket-research/2026-11-27/shangdi.json';
import yuyuantanEdition from '../../../../data/submarket-research/2026-11-27/yuyuantan.json';
import { emptySubmarketProfile } from '../model/submarketProfile';
import { SubmarketDetailPanel } from '../components/SubmarketDetailPanel';
import type { SheetMode } from '../workspace/workspaceState';
import { WorkspacePanelContext } from '../components/WorkspacePanelHeader';

const api = vi.hoisted(() => ({
  audit:vi.fn(),read: vi.fn(),
  save: vi.fn(), history: vi.fn(), demo: vi.fn(),
  loadCover: vi.fn(),
}));

vi.mock('@/src/services/submarketCoverClient', () => ({ loadSubmarketCover: api.loadCover }));
vi.mock('@/src/utils/audit',()=>({logAction:api.audit}));
vi.mock('@/src/components/demo', async importOriginal => ({
  ...(await importOriginal<typeof import('@/src/components/demo')>()),
  useIsDemo: api.demo,
}));
vi.mock('@/src/services/mapDataClient', () => ({
  fetchSubmarketDetailPayload: api.read,
  saveSubmarketProfile: api.save,
  fetchSubmarketResearchHistory: api.history,
}));

const summary: SubmarketSummary = {
  ...aggregateMarket([]),
  name: 'CBD',
  officeCount: 2,
  gradeACount: 1,
  gradeBCount: 1,
  parkCount: 1,
  rent: 186.75,
  vacancyPct: 12.5,
  rentSampleCount: 2,
  vacancySampleCount: 2,
  rentSampleArea: 1000,
  vacancySampleArea: 1000,
};

const profile = {
  ...emptySubmarketProfile(),
  submarket: 'CBD',
  updatedAt: '2026-11-18T00:00:00Z',
  updatedBy: null,
  headline: '金融总部与国际商务服务集聚区',
  overview: '区域具备集中办公需求。',
  industries: '金融服务及专业服务',
  transport: '轨道交通与干线道路',
  demographics: [{
    label: '行政区常住人口', value: '100', unit: '万人', scope: '朝阳区',
    asOf: '2025年', sourceUrl: 'https://example.org/demography',
  }],
  policies: [{
    title: '区域相关政策', issuer: '测试部门', summary: '政策主要内容',
    applicability: '以原文为准', asOf: '2025年',
    sourceUrl: 'https://example.org/policy',
  }],
  insights: [{
    title: '客户适配需核查', body: '仅供业务复核', author: '内部研究',
    asOf: '2026年11月',
  }],
};

const emptyTrend = { all: [], a: [], b: [] };
const payload: SubmarketDetailPayload = {
  submarket: 'CBD',
  stockCount: 2,
  profileAvailable: true,
  profilePublished: true,
  trendError: false,
  profile,
  draftProfile: profile,
  trends: emptyTrend,
  quarterMethod: 'same quarter',
  source: 'building_metrics',
};

const props = {
  name: 'CBD',
  summary,
  buildings: [{
    id: 'office-a', name: '测试楼宇', submarket: 'CBD', grade: 'A',
    location_lng: 116.45, location_lat: 39.92,
    metrics: [{ record_year: 2026, record_quarter: 3, total_area: 1000 }],
  }],
  futureState: 'ready' as const,
  futureCount: 3,
  canEdit: true,
  onClose: vi.fn(),
  onShowAll: vi.fn(),
  onOpenBuilding: vi.fn(),
};

beforeEach(() => {
  vi.clearAllMocks();
  api.read.mockResolvedValue(payload);
  api.demo.mockReturnValue(false);
});

afterEach(() => {
  vi.restoreAllMocks();
});

const guide = submarketGuideV2Schema.parse(cbdGuide);
const guideProfile = { ...profile, research: guide };
const point = (quarter: number, rent: number | null, vacancyPct: number | null) => ({
  year: 2026, quarter, period: `2026Q${quarter}`, rent, vacancyPct,
  rentSamples: rent == null ? 0 : 2, vacancySamples: vacancyPct == null ? 0 : 2,
  rentArea: rent == null ? 0 : 1000, vacancyArea: vacancyPct == null ? 0 : 1000,
  rentCoverage: rent == null ? undefined : { count: 0.5, area: 0.5 },
});
const latest = {
  ...point(2, 190, 12),
  sampleChanged: { rent: true, vacancy: false },
  sameSampleQoq: { rent: { samples: 2, rentPct: -3, vacancyPp: null }, vacancy: { samples: 0, rentPct: null, vacancyPp: null } },
};
const trends = { all: [point(1, 200, 10), latest, point(3, null, null)], a: [point(2, 215, 10)], b: [point(2, 165, 14)] };

function ReadingWorkspace({ mode: initialMode = 'reading', compact = false, ...overrides }: Partial<React.ComponentProps<typeof SubmarketDetailPanel>> & {
  mode?: SheetMode; compact?: boolean;
}) {
  const [mode, setMode] = React.useState(initialMode);
  return <WorkspacePanelContext.Provider value={{ compact, mode, setMode }}>
    <SubmarketDetailPanel {...props} {...overrides} />
  </WorkspacePanelContext.Provider>;
}

function expectNoAttribution() {
  const panel = screen.getByRole('region', { name: 'CBD' });
  expect(panel).not.toHaveTextContent(/公开市场研究|信源|资料来源|独立监测|莱坊|世邦魏理仕/);
  expect(within(panel).queryByRole('link', { name: /原文|来源/ })).not.toBeInTheDocument();
}

describe('submarket research workspace', () => {
  it('shows a clean authenticated cover in the drawer and the expanded handout', async () => {
    api.read.mockResolvedValueOnce({ ...payload, profile: { ...guideProfile, hasCover: true }, trends });
    api.loadCover.mockResolvedValueOnce(new Blob(['cover'], { type: 'image/webp' }));
    const objectUrl = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:submarket-cover');
    const revoke = vi.spyOn(URL, 'revokeObjectURL');
    const { unmount } = render(<ReadingWorkspace />);
    await act(async () => {});
    const cover = screen.getByRole('img', { name: 'CBD建筑风貌' });
    expect(objectUrl).toHaveBeenCalledTimes(1);
    expect(cover).toHaveAttribute('src', 'blob:submarket-cover');
    expect(cover.closest('figure')).toHaveTextContent(/^$/);
    expect(screen.getByRole('region', { name: '市场核心指标' }).querySelector('dl')).toHaveAttribute('data-count', '4');
    expectNoAttribution();
    fireEvent.click(screen.getByRole('button', { name: /展开完整商圈手册/ }));
    expect(screen.getByRole('img', { name: 'CBD建筑风貌' }).closest('.submarket-hero-spread')).toBeInTheDocument();
    expect(api.loadCover).toHaveBeenCalledTimes(1);
    unmount();
    expect(revoke).toHaveBeenCalledWith('blob:submarket-cover');
  });

  it('uses a matched public cover when the approved cover cannot be loaded', async () => {
    api.read.mockResolvedValueOnce({ ...payload, profile: { ...guideProfile, hasCover: true } });
    api.loadCover.mockResolvedValueOnce(null);
    render(<ReadingWorkspace mode="full" />);
    await screen.findByText(guide.summary);
    await waitFor(() => expect(api.loadCover).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole('img', { name: 'CBD建筑风貌' })).not.toBeInTheDocument();
    const cover = document.querySelector('.submarket-cover');
    expect(cover).toHaveTextContent('商圈环境参考');
    expect(cover?.querySelector('img')).toHaveAttribute('src', expect.stringMatching(/beijing-submarkets\/.*cbd/));
    expect(screen.getByRole('region', { name: '市场核心指标' })).toBeVisible();
  });

  it('shows the public cover without fetching a private photo when the profile has no cover', async () => {
    api.read.mockResolvedValueOnce({ ...payload, profile: { ...guideProfile, hasCover: false } });
    render(<ReadingWorkspace mode="full" />);
    await screen.findByText(guide.summary);
    expect(document.querySelector('.submarket-cover')).toHaveTextContent('商圈环境参考');
    expect(api.loadCover).not.toHaveBeenCalled();
  });

  it('presents the CBD drawer as a single page and opens the complete guide', async () => {
    api.read.mockResolvedValueOnce({ ...payload, profile: guideProfile, trends });
    render(<ReadingWorkspace />);
    expect(await screen.findByText(guide.positioning)).toBeVisible();
    expect(screen.getByText(guide.summary)).toBeVisible();
    expect(screen.getByRole('list', { name: '商圈特点' })).toHaveTextContent(guide.tags[0]);
    expect(screen.getByRole('heading', { name: '认识 CBD' })).toBeVisible();
    expect(screen.queryByRole('img', { name: 'CBD建筑风貌' })).not.toBeInTheDocument();
    expect(api.loadCover).not.toHaveBeenCalled();
    expect(screen.getByRole('heading', { name: '代表性楼宇' })).toBeVisible();
    expect(screen.getByRole('region', { name: '市场核心指标' }).querySelector('dl')).toHaveAttribute('data-count', '3');
    expect(screen.getByRole('button', { name: '展开全屏' })).toBeVisible();
    expect(screen.getByRole('button', { name: '维护资料' })).toBeVisible();
    expect(screen.queryByRole('tab')).not.toBeInTheDocument();
    expect(screen.queryByRole('tablist')).not.toBeInTheDocument();
    expect(screen.queryByRole('tabpanel')).not.toBeInTheDocument();
    expect(screen.queryByRole('region', { name: '指标走势' })).not.toBeInTheDocument();
    expect(screen.queryByText('市场深度分析与区域比较')).not.toBeInTheDocument();
    expect(screen.queryByText('数据口径说明')).not.toBeInTheDocument();
    expect(screen.queryByText('查看季度明细')).not.toBeInTheDocument();
    expect(screen.queryByRole('table', { name: '季度租金与空置率' })).not.toBeInTheDocument();
    expectNoAttribution();

    fireEvent.click(screen.getByRole('button', { name: /展开完整商圈手册/ }));
    expect(screen.getByRole('region', { name: 'CBD' })).toHaveAttribute('data-submarket-layout', 'expanded');
    expect(screen.getByRole('heading', { name: '认识这个商圈' })).toBeVisible();
  });

  it('keeps the mobile camera summary and opens the guide or jumps directly to representative projects', async () => {
    api.read.mockResolvedValue({ ...payload, profile: guideProfile });
    const first = render(<ReadingWorkspace compact mode="compact" canEdit={false} />);
    expect(await screen.findByText(guide.positioning)).toBeVisible();
    const measured = screen.getByRole('region', { name: '市场核心指标' }).closest('[data-workspace-summary]');
    expect(measured).toContainElement(screen.getByRole('button', { name: '查看完整商圈手册' }));
    expect(measured).toContainElement(screen.getByRole('button', { name: '查看代表项目' }));
    expect(screen.queryByText(guide.summary)).not.toBeInTheDocument();
    expectNoAttribution();
    fireEvent.click(screen.getByRole('button', { name: '查看完整商圈手册' }));
    expect(screen.getByRole('heading', { name: '认识这个商圈' })).toBeVisible();
    first.unmount();

    render(<ReadingWorkspace compact mode="compact" canEdit={false} />);
    await screen.findByText(guide.positioning);
    fireEvent.click(screen.getByRole('button', { name: '查看代表项目' }));
    expect(screen.getByRole('heading', { name: '代表性楼宇' })).toHaveFocus();
  });

  it('shows the guide facts and advice, curated buildings and market chapters in reading order', async () => {
    const curated = guide.projects.slice(0, 2).map((project, index) => ({
      ...props.buildings[0], id: project.buildingId, name: `指定楼宇 ${index + 1}`,
    }));
    api.read.mockResolvedValueOnce({ ...payload, profile: guideProfile, trends });
    render(<PitchHandoffProvider enabled><ReadingWorkspace mode="full" canEdit={false}
      buildings={[...props.buildings, ...curated]} futureArea={80_000} futureAreaSamples={2} /></PitchHandoffProvider>);
    const region = screen.getByRole('region', { name: 'CBD' });
    await screen.findByText(guide.summary);
    expect(within(region).getByRole('heading', { name: /^CBD$/ })).toBeVisible();
    expect(within(region).getByText(guide.positioning)).toBeVisible();
    expect(within(region).getAllByRole('heading', { level: 3 }).map(heading => heading.textContent)).toEqual([
      '认识这个商圈', '租金与空置率行情', '近期市场动态', '代表性楼宇',
    ]);
    for (const name of ['区位与交通', '产业与代表企业', '商务氛围与配套', '选址参考']) {
      expect(screen.getByRole('heading', { name })).toBeVisible();
    }
    const lines = screen.getByRole('list', { name: '地铁线路' });
    const line1 = within(lines).getByText('1号线').closest('li');
    const line10 = within(lines).getByText('10号线').closest('li');
    expect(line1?.querySelector('.submarket-metro-dot')).toHaveStyle({ backgroundColor: '#A4343A' });
    expect(line10?.querySelector('.submarket-metro-dot')).toHaveStyle({ backgroundColor: '#0092BC' });
    const tenants = screen.getByRole('list', { name: '代表企业' });
    expect(within(tenants).getAllByRole('listitem')).toHaveLength(guide.guide.industry.representativeTenants.length);
    expect(tenants.querySelector('.lucide-building')).toHaveAttribute('aria-hidden', 'true');
    const advice = screen.getByRole('heading', { name: '选址参考' }).closest('article');
    expect(advice?.querySelector('.lucide-circle-check')).toHaveAttribute('aria-hidden', 'true');
    expect(advice?.querySelector('.lucide-circle-alert')).toHaveAttribute('aria-hidden', 'true');
    for (const item of guide.highlights) expect(screen.getByRole('heading', { name: item.title })).toBeVisible();
    expect(screen.getByRole('region', { name: '市场核心指标' }).querySelector('dl')).toHaveAttribute('data-count', '4');
    expect(screen.getByText('已知面积约 8.0 万㎡（2/3 栋）')).toBeVisible();
    expect(screen.getByRole('region', { name: '指标走势' }).querySelectorAll('figure')).toHaveLength(2);
    expect(screen.getByRole('table', { name: '同季度甲乙级比较' }).parentElement?.parentElement).toHaveClass('submarket-research-pair');
    expect(screen.getByRole('region', { name: '代表性楼宇' }).querySelector('ul')).toHaveAttribute('data-count', '2');
    expect(screen.queryByRole('button', { name: '测试楼宇' })).not.toBeInTheDocument();
    const analysis = screen.getByText('市场深度分析与区域比较').closest('details');
    expect(analysis).not.toHaveAttribute('open');
    const handoff = screen.getByRole('link', { name: '将子市场行情加入 Pitch' });
    const tools = handoff.closest('footer');
    expect(tools).toContainElement(analysis);
    expect(tools).toContainElement(screen.getByText('查看季度明细'));
    expect(readPitchHandoff(new URL(handoff.getAttribute('href')!, window.location.origin).hash))
      .toEqual({ source: { kind: 'submarket', key: 'CBD' }, period: '2026-Q2' });
    expectNoAttribution();
  });

  it('keeps same-sample changes, coverage and raw observations in the bottom disclosure', async () => {
    api.read.mockResolvedValueOnce({ ...payload, trends });
    render(<ReadingWorkspace mode="full" futureCount={0} />);
    const kpis = screen.getByRole('region', { name: '市场核心指标' });
    expect(kpis.querySelector('dl')).toHaveAttribute('data-count', '3');
    const method = await screen.findByText('查看季度明细');
    expect(method.closest('details')).not.toHaveAttribute('open');
    expect(screen.queryByText(/同样本环比|面积覆盖/)).not.toBeInTheDocument();
    await userEvent.click(method);
    const table = await screen.findByRole('table', { name: '季度租金与空置率' });
    expect(method.closest('details')).toContainElement(table);
    expect(within(table).getByRole('row', { name: /^2026Q2/ })).toHaveTextContent('面积覆盖 50.0%');
    expect(within(table).getByRole('row', { name: /^2026Q3/ })).toHaveTextContent('未收录');
    expect(screen.getByText(/同样本环比 −3\.0%/)).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: '乙级' }));
    expect(screen.getByRole('button', { name: '乙级' })).toHaveAttribute('aria-pressed', 'true');
    expect(table).toHaveTextContent('165.0');
    expect(kpis).toHaveTextContent('186.8');
    expectNoAttribution();
  });

  it.each(['demo', 'impersonation'])('hides Pitch handoff for %s sessions', async (session) => {
    if (session === 'demo') api.demo.mockReturnValue(true);
    else sessionStorage.setItem('__impersonation_state', JSON.stringify({ targetUserId: 'viewer' }));
    try {
      render(<PitchHandoffProvider enabled><ReadingWorkspace canEdit={false} /></PitchHandoffProvider>);
      await screen.findByText(profile.headline);
      expect(screen.queryByRole('link', { name: '将子市场行情加入 Pitch' })).not.toBeInTheDocument();
    } finally {
      sessionStorage.removeItem('__impersonation_state');
    }
  });

  it('uses a single stock card when office comparison is unavailable', async () => {
    render(<ReadingWorkspace mode="full" futureState="error" />);
    await screen.findByText(profile.headline);
    const stock = screen.getByRole('heading', { name: '存量结构与未来供应' }).closest('section')!;
    expect(stock.parentElement?.children).toHaveLength(1);
    expect(within(stock).getByText('未来供应暂不可用。')).toBeVisible();
    expect(screen.queryByRole('table', { name: '同季度甲乙级比较' })).not.toBeInTheDocument();
  });

  it('keeps quarterly changes separate from filtered KPIs even when periods, counts and values match', async () => {
    const office = (id: string, net_effective_rent: number, vacant_area: number, submarket = 'CBD') => ({
      id, submarket, grade: 'A', metrics: [{ record_year: 2026, record_quarter: 2, is_locked: true,
        total_area: 500, net_effective_rent, vacant_area }],
    });
    const buildings = [office('a', 190, 60), office('b', 190, 60)];
    api.read.mockResolvedValueOnce({ ...payload, trends });
    render(<ReadingWorkspace mode="full" buildings={buildings} summary={submarketSummary(buildings, 'CBD')}
      beijingBenchmarkBuildings={[...buildings, office('c', 160, 66, '金融街')]} />);
    const kpis = screen.getByRole('region', { name: '市场核心指标' });
    const trend = within(screen.getByRole('region', { name: '租金与空置率行情' }));
    expect(await trend.findByText('较上季 −5.0% · 样本有变动')).toBeVisible();
    expect(trend.getByText('较上季 +2.0 百分点')).toBeVisible();
    expect(trend.getByText('完整子市场季度行情 · 不随地图筛选变化')).toBeVisible();
    expect(kpis).toHaveTextContent('当前地图筛选');
    expect(kpis).toHaveTextContent('190.0');
    expect(kpis).toHaveTextContent('12.0');
    expect(within(kpis).getByText('高于北京 10.0 元')).toBeVisible();
    expect(within(kpis).getByText('低于北京 0.4 百分点')).toBeVisible();
    expect(kpis).not.toHaveTextContent(/较上季|环比|上季持平/);
  });

  it('keeps v1 regional notes and evidence in the permissioned editor', async () => {
    const research = submarketIntelligenceV1Schema.parse(cbdEdition);
    api.read.mockResolvedValueOnce({ ...payload, profile: { ...profile, research }, draftProfile: { ...profile, research } });
    render(<ReadingWorkspace />);
    await screen.findByText(research.positioning.split('；')[0]);
    const notes = screen.getByRole('heading', { name: '区域特点与动态' });
    expect(notes.closest('section')?.querySelectorAll('article')).toHaveLength(2);
    expect(screen.queryByText(guide.summary)).not.toBeInTheDocument();
    expectNoAttribution();
    fireEvent.click(screen.getByRole('button', { name: '维护资料' }));
    fireEvent.click(screen.getByText(`来源（${research.sources.length}）`));
    expect(screen.getByDisplayValue(research.sources[0].url)).toBeInTheDocument();
    expect(screen.getByDisplayValue(research.sources[0].basis)).toBeInTheDocument();
  });

  it('retains the legacy profile and retries a profile failure without disturbing the chart', async () => {
    api.read.mockResolvedValueOnce({ ...payload, profileAvailable: false, profilePublished: false, trends });
    let finish!: (payload: SubmarketDetailPayload) => void;
    api.read.mockReturnValueOnce(new Promise<SubmarketDetailPayload>(resolve => { finish = resolve; }));
    render(<ReadingWorkspace mode="full" />);
    expect(screen.getByText('正在读取区域画像…')).toBeVisible();
    const chart = await screen.findByRole('region', { name: '指标走势' });
    fireEvent.click(screen.getByRole('button', { name: '重试区域画像' }));
    expect(screen.getByRole('region', { name: '指标走势' })).toBe(chart);
    await act(async () => finish(payload));
    expect(screen.getByRole('heading', { name: '交通与配套' })).toBeVisible();
    expect(screen.getByText(profile.overview)).toBeVisible();
    expect(screen.getByText('政策主要内容')).toBeVisible();
    const demographics = within(screen.getByRole('heading', { name: '人口与就业参考' }).closest('section')!);
    const policies = within(screen.getByRole('heading', { name: '政策与规划' }).closest('section')!);
    expect(demographics.getByText('朝阳区 · 2025年')).toBeVisible();
    expect(policies.getByText('2025年')).toBeVisible();
    expect(screen.getByRole('region', { name: 'CBD' })).not.toHaveTextContent('https://example.org');
    expectNoAttribution();
  });

  it('clears a displayed chart when a refresh is denied', async () => {
    api.read.mockResolvedValueOnce({ ...payload, profileAvailable: false, profilePublished: false, trends });
    api.read.mockRejectedValueOnce({ status: 403 });
    render(<ReadingWorkspace mode="full" />);
    await screen.findByRole('region', { name: '指标走势' });
    fireEvent.click(screen.getByRole('button', { name: '重试区域画像' }));
    await screen.findByText('子市场资料暂不可用。');
    expect(screen.queryByRole('region', { name: '指标走势' })).not.toBeInTheDocument();
  });

  it('distinguishes temporarily unavailable trend data from genuine missing observations', async () => {
    api.read.mockResolvedValueOnce({ ...payload, trendError: true });
    render(<ReadingWorkspace mode="full" />);
    const trend = within(screen.getByRole('region', { name: '租金与空置率行情' }));
    expect(await trend.findByText('历史行情暂不可用。')).toBeVisible();
    expect(trend.queryByText(/暂无已发布的有效季度观测/)).not.toBeInTheDocument();
    fireEvent.click(trend.getByRole('button', { name: '重新加载' }));
    expect(await trend.findByText(/暂无已发布的有效季度观测/)).toBeVisible();
  });

  it('limits park stock area to the selected submarket even with a wider building list', async () => {
    api.read.mockResolvedValueOnce({ ...payload, trends: { ...trends, park: [point(2, 97, 28)] } });
    const buildings = ['上地', '四季青'].map((submarket, index) => ({
      id: submarket, submarket, grade: 'BP',
      metrics: [{ record_year: 2026, record_quarter: 2, is_locked: true, total_area: (index + 1) * 10000 }],
    }));
    render(<ReadingWorkspace mode="full" name="上地" buildings={buildings} summary={{ ...summary, name: '上地', officeCount: 0, parkCount: 1 }} />);
    const kpis = screen.getByRole('region', { name: '市场核心指标' });
    await waitFor(() => expect(kpis).toHaveTextContent('2026Q2'));
    expect(kpis).toHaveTextContent(/园区存量.*1\.0/);
    expect(kpis).not.toHaveTextContent('3.0');
  });

  it('uses park observations separately from office trends and comparisons', async () => {
    const park = [{ ...point(2, 97, 28), rentSamples: 1 }];
    api.read.mockResolvedValueOnce({ ...payload, trends: { ...trends, park } });
    const first = render(<ReadingWorkspace mode="full" name="上地" canEdit={false} />);
    const kpis = screen.getByRole('region', { name: '市场核心指标' });
    await waitFor(() => expect(kpis).toHaveTextContent('28.0'));
    expect(screen.queryByText(/单项目观测不构成区域行情/)).not.toBeInTheDocument();
    expect(kpis).toHaveTextContent('园区存量');
    expect(kpis).not.toHaveTextContent('97.0');
    expect(screen.queryByRole('group', { name: '楼宇等级' })).not.toBeInTheDocument();
    expect(screen.queryByRole('table', { name: '同季度甲乙级比较' })).not.toBeInTheDocument();
    first.unmount();

    api.read.mockResolvedValueOnce({ ...payload, trends: { ...trends, park: [point(2, 97, 28)] } });
    render(<ReadingWorkspace mode="full" name="望京-酒仙桥" canEdit={false} />);
    await screen.findByRole('table', { name: '同季度甲乙级比较' });
    const selector = within(screen.getByRole('group', { name: '产品类型' }));
    fireEvent.click(selector.getByRole('button', { name: '产业园' }));
    expect(selector.getByRole('button', { name: '产业园' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('region', { name: '指标走势' })).toHaveTextContent('97.0');
    expect(screen.queryByRole('table', { name: '同季度甲乙级比较' })).not.toBeInTheDocument();
  });

  it('reports a sparse latest park KPI without using the prior quarter, while preserving the other metric', async () => {
    const park = [point(2, 97, 28), { ...point(3, 111, 29), rentSamples: 1 }];
    api.read.mockResolvedValueOnce({ ...payload, trends: { ...emptyTrend, park } });
    render(<ReadingWorkspace mode="full" name="上地" canEdit={false} />);
    const kpis = within(screen.getByRole('region', { name: '市场核心指标' }));
    expect(await kpis.findByText('2026Q3 · 全区')).toBeVisible();
    expect(kpis.getByText('平均空置率').closest('div')).toHaveTextContent('2026Q3 · 全区');
    for (const label of ['园区存量', '未来供应']) {
      const metric = kpis.getByText(label).closest('div');
      expect(metric).toHaveTextContent('当前筛选');
      expect(metric).not.toHaveTextContent('全区');
    }
    expect(kpis.queryByText(/样本不足/)).not.toBeInTheDocument();
    const rent = kpis.getByText('平均净有效租金').closest('div');
    expect(rent).toHaveTextContent('—');
    expect(rent).not.toHaveTextContent(/97\.0|111\.0|2026Q2/);
    expect(kpis.getByText('29.0')).toBeVisible();
    await userEvent.click(screen.getByText('查看季度明细'));
    const table = await screen.findByRole('table', { name: '季度租金与空置率' });
    expect(within(table).getByRole('row', { name: /^2026Q3/ })).toHaveTextContent(/111\.0.*1 个样本/);
  });

  it.each([false, true])('requires two representative quarters per metric for sparse office trends (rent qualifies: %s)', async rentQualifies => {
    const research = submarketIntelligenceV1Schema.parse(yuyuantanEdition);
    const sparse = [
      { ...point(1, 151, 15), rentSamples: rentQualifies ? 2 : 1, vacancySamples: 1 },
      point(2, 155, null),
      { ...point(3, 161, 18), rentSamples: 1 },
    ];
    const link = vi.fn();
    api.read.mockResolvedValueOnce({ ...payload, profile: { ...profile, research }, trends: { ...emptyTrend, all: sparse } });
    const buildings = [{ ...props.buildings[0], submarket: '玉渊潭',
      metrics: [{ record_year: 2026, record_quarter: 3, is_locked: true, total_area: 1000, net_effective_rent: 161 }] }];
    render(<ReadingWorkspace mode="full" name="玉渊潭" canEdit={false} buildings={buildings}
      summary={submarketSummary(buildings, '玉渊潭')} onOpenBuilding={link} />);
    if (rentQualifies) {
      const chart = await screen.findByRole('region', { name: '指标走势' });
      expect(chart).toHaveTextContent(/151\.0.*155\.0/);
      expect(chart).not.toHaveTextContent(/161\.0|18\.0%/);
      expect(screen.queryByText(/样本不足/)).not.toBeInTheDocument();
    } else {
      expect(await screen.findByText('暂无连续区域趋势，请查看下方具体项目行情。')).toBeVisible();
      expect(screen.queryByText(/样本不足/)).not.toBeInTheDocument();
      expect(screen.queryByRole('region', { name: '指标走势' })).not.toBeInTheDocument();
    }
    await userEvent.click(screen.getByText('查看季度明细'));
    const table = await screen.findByRole('table', { name: '季度租金与空置率' });
    expect(within(table).getByRole('row', { name: /^2026Q3/ })).toHaveTextContent(/161\.0.*1 个样本.*18\.0/);
    const projects = screen.getByRole('region', { name: '代表性楼宇' });
    expect(projects).toHaveTextContent('161');
    fireEvent.click(within(projects).getByRole('button', { name: '测试楼宇' }));
    expect(link).toHaveBeenCalledWith('office-a');
  });

  it('supports explicit close and Escape while allowing map interactions', async () => {
    const onClose = vi.fn();
    const { unmount } = render(<SubmarketDetailPanel {...props} onClose={onClose} />);
    fireEvent.pointerDown(screen.getByRole('region', { name: 'CBD' }));
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
    fireEvent.pointerDown(document.body);
    expect(onClose).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: '关闭子市场介绍' }));
    expect(onClose).toHaveBeenCalledTimes(2);
    unmount();
  });

  it('suspends but does not unmount content when entering a building, then restores the same modal', async () => {
    const onOpenBuilding = vi.fn();
    const onClose = vi.fn();
    const { rerender } = render(<SubmarketDetailPanel {...props} onClose={onClose} onOpenBuilding={onOpenBuilding} />);
    await waitFor(() => expect(screen.getByRole('button', { name: /测试楼宇/ })).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: /测试楼宇/ }));
    expect(onOpenBuilding).toHaveBeenCalledWith('office-a');
    rerender(<SubmarketDetailPanel {...props} onClose={onClose} onOpenBuilding={onOpenBuilding} suspended />);
    expect(screen.queryByRole('region', { name: 'CBD' })).not.toBeInTheDocument();
    expect(document.querySelector('.map-submarket-workspace')).toHaveClass('hidden');
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).not.toHaveBeenCalled();
    rerender(<SubmarketDetailPanel {...props} onClose={onClose} onOpenBuilding={onOpenBuilding} />);
    expect(screen.getByRole('region', { name: 'CBD' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '查看全部项目' }));
    expect(props.onShowAll).toHaveBeenCalledOnce();
  });


  it('hides all unreviewed research copy in customer mode but preserves admin editing', async () => {
    api.read.mockResolvedValueOnce({
      ...payload,
      profilePublished: false,
      profile: { ...emptySubmarketProfile(), submarket: 'CBD', updatedAt: null, updatedBy: null },
      draftProfile: { ...profile, headline: '客户研究（研究草案）',
        insights: [{ title: 'AI公开资料研究（待业务团队复核）',
          body: '只供内部讨论', author: '内部研究', asOf: '2026年' }] },
    });
    render(<SubmarketDetailPanel {...props} />);
    const edit = await screen.findByRole('button', { name: '维护资料' });
    expect(screen.getByRole('heading', { name: /^CBD$/ })).toBeInTheDocument();
    expect(screen.getByText('186.8')).toBeInTheDocument();
    expect(screen.getByText('暂无已发布的区域画像。')).toBeInTheDocument();
    expect(screen.queryByText(/研究草案|待业务团队复核|只供内部讨论/)).not.toBeInTheDocument();
    fireEvent.click(edit);
    expect(screen.getByDisplayValue('客户研究（研究草案）')).toBeInTheDocument();
  });

  it('discards a late same-name read from an older authorization scope and resets the editor on role loss', async () => {
    let finishOldRead!: (value: SubmarketDetailPayload) => void;
    const oldRead = new Promise<SubmarketDetailPayload>(resolve => { finishOldRead = resolve; });
    api.read.mockReturnValueOnce(oldRead);
    const view = render(<SubmarketDetailPanel {...props} researchScopeKey="old-session" />);
    const oldSignal = api.read.mock.calls[0][1] as AbortSignal;
    expect(oldSignal.aborted).toBe(false);

    view.rerender(<SubmarketDetailPanel {...props} researchScopeKey="new-session" />);
    expect(oldSignal.aborted).toBe(true);
    fireEvent.click(await screen.findByRole('button', { name: '维护资料' }));
    fireEvent.change(screen.getByLabelText('一句话定位'), { target: { value: '旧角色未保存资料' } });

    api.read.mockResolvedValueOnce({ ...payload, draftProfile: undefined });
    view.rerender(<SubmarketDetailPanel {...props} researchScopeKey="new-session" canEdit={false} />);
    await screen.findByText(profile.headline);
    await act(async () => finishOldRead({ ...payload, profile: { ...profile, headline: '旧授权区域资料' } }));
    expect(screen.queryByText('旧授权区域资料')).not.toBeInTheDocument();
    expect(screen.getByText(profile.headline)).toBeInTheDocument();
    expect(screen.queryByDisplayValue('旧角色未保存资料')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '维护资料' })).not.toBeInTheDocument();
    expect(api.read).toHaveBeenCalledTimes(3);
  });

  it('saves and publishes clean submarket copy without a separate approval step', async () => {
    const confirm = vi.spyOn(window, 'confirm');
    api.save.mockResolvedValue({ profile, profilePublished: true });
    render(<SubmarketDetailPanel {...props} />);
    await waitFor(() => expect(screen.getByRole('button', { name: '维护资料' })).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: '维护资料' }));
    expect(screen.queryByRole('button', { name: '核验并发布' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '保存并展示' }));
    await waitFor(() => expect(api.save).toHaveBeenCalledWith('CBD', expect.objectContaining({ headline: profile.headline }), true, profile.updatedAt));
    expect(confirm).not.toHaveBeenCalled();
    expect(await screen.findByText(profile.headline)).toBeInTheDocument();
  });

  it('loads an earlier structured edition into the form, then publishes using the current version token', async () => {
    const research = submarketIntelligenceV1Schema.parse(shangdiEdition);
    const earlier = { ...research, positioning: '软件园历史市场定位' };
    const current = { ...profile, submarket: '上地', headline: research.positioning, research };
    api.read.mockResolvedValue({ ...payload, submarket: '上地', profile: current, draftProfile: current });
    api.history.mockResolvedValue({ versions: [{ id: 'version-1', savedAt: '2026-11-20T00:00:00Z', wasPublished: true, research: earlier }], nextOffset: null });
    api.save.mockResolvedValue({ profile: { ...current, research: earlier }, profilePublished: true });
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    render(<SubmarketDetailPanel {...props} name="上地" />);
    fireEvent.click(await screen.findByRole('button', { name: '维护资料' }));
    fireEvent.click(screen.getByRole('button', { name: '查看历史版本' }));
    fireEvent.click(await screen.findByRole('button', { name: '载入版本' }));
    expect(screen.getByLabelText('市场定位', { exact: true })).toHaveValue(earlier.positioning);
    expect(api.save).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '保存并展示' }));
    await waitFor(() => expect(api.save).toHaveBeenCalledWith('上地', expect.objectContaining({ research: earlier }), true, current.updatedAt));
    expect(await screen.findByText(earlier.positioning)).toBeInTheDocument();
  });

  it('retains the unsaved-edit confirmation when Escape closes the full-screen dialog', async () => {
    const onClose = vi.fn();
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    render(<SubmarketDetailPanel {...props} onClose={onClose} />);
    await waitFor(() => expect(screen.getByRole('button', { name: /维护资料/ })).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: /维护资料/ }));
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(confirm).toHaveBeenCalledOnce();
    expect(onClose).not.toHaveBeenCalled();
    confirm.mockReturnValue(true);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledOnce();
  });
});

 it('preserves editorial input focus, caret and IME while the workspace summary updates', async () => {
   const { rerender } = render(<SubmarketDetailPanel {...props} />);
   await waitFor(() => expect(screen.getByRole('button', { name: '维护资料' })).toBeInTheDocument());
   fireEvent.click(screen.getByRole('button', { name: '维护资料' }));
   const input = screen.getByDisplayValue(profile.headline) as HTMLInputElement;
   const user = userEvent.setup();
   await user.click(input);
   input.setSelectionRange(2, 2);
   await user.keyboard('总部');
   const caret = input.selectionStart;
   rerender(<SubmarketDetailPanel {...props} summary={{ ...summary, officeCount: 3 }} />);
   expect(screen.getByDisplayValue(input.value)).toBe(input);
   expect(input).toHaveFocus();
   expect(input.selectionStart).toBe(caret);
   fireEvent.compositionStart(input);
   fireEvent.change(input, { target: { value: '组合输入中的区域定位' } });
   rerender(<SubmarketDetailPanel {...props} summary={{ ...summary, officeCount: 4 }} />);
   expect(input).toHaveFocus();
   expect(input).toHaveValue('组合输入中的区域定位');
   fireEvent.compositionEnd(input, { data: '定位' });
   expect(api.save).not.toHaveBeenCalled();
 });


it('registers the editorial exit guard for external navigation and retains drafts while suspended', async () => {
  const register = vi.fn();
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
  const { rerender, unmount } = render(<SubmarketDetailPanel {...props} onExitGuardChange={register} />);
  await waitFor(() => expect(screen.getByRole('button', { name: '维护资料' })).toBeInTheDocument());
  expect(register.mock.lastCall?.[0]()).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: '维护资料' }));
  fireEvent.change(screen.getByDisplayValue(profile.headline), { target: { value: '尚未保存的区域资料' } });
  expect(register.mock.lastCall?.[0]()).toBe(false);
  rerender(<SubmarketDetailPanel {...props} onExitGuardChange={register} suspended />);
  expect(register.mock.lastCall?.[0]()).toBe(false);
  rerender(<SubmarketDetailPanel {...props} onExitGuardChange={register} />);
  expect(screen.getByDisplayValue('尚未保存的区域资料')).toBeInTheDocument();
  confirm.mockReturnValue(true);
  expect(register.mock.lastCall?.[0]()).toBe(true);
  unmount();
  expect(register.mock.lastCall?.[0]).toBeNull();
});

it('audits the visible grade and suppresses hidden retained views', async () => {
  const view = render(<ReadingWorkspace mode="full" />);
  await waitFor(() => expect(api.audit).toHaveBeenCalledWith(undefined, 'VIEW_SUBMARKET',
    expect.objectContaining({ section: 'overview', submarket: 'CBD', grade: 'all' })));
  fireEvent.click(screen.getByRole('button', { name: '乙级' }));
  await waitFor(() => expect(api.audit).toHaveBeenLastCalledWith(undefined, 'VIEW_SUBMARKET',
    expect.objectContaining({ grade: 'b' })));
  api.audit.mockClear();
  view.rerender(<ReadingWorkspace mode="full" suspended />);
  expect(api.audit).not.toHaveBeenCalled();
});

it('restores the selected grade and full-screen reading position independently of the drawer', async () => {
  const store: MapReturnSnapshot['reading'] = {
    submarkets: { CBD: { grade: 'a' } },
    submarketScrolls: { [JSON.stringify(['CBD', 'expanded'])]: 120 },
  };
  const full = <MapReadingContext.Provider value={store}><ReadingWorkspace mode="full" /></MapReadingContext.Provider>;
  const first = render(full);
  await screen.findByText(profile.headline);
  expect(screen.getByRole('button', { name: '甲级' })).toHaveAttribute('aria-pressed', 'true');
  const scroll = screen.getByRole('region', { name: '商圈概况' });
  expect(scroll.scrollTop).toBe(120);
  fireEvent.wheel(scroll, { deltaY: 95 });
  scroll.scrollTop = 215;
  fireEvent.scroll(scroll);
  first.unmount();
  const snapshot: MapReturnSnapshot = {
    savedAt: Date.now(), selected: 'CBD', camera: null, mode: 'rent', input: 'CBD', filters: null,
    right: { kind: 'submarket', name: 'CBD' }, history: [], leftOpen: false, widths: {},
    reading: store, comparison: [], groups: [], research: null,
  };
  const scope = 'submarket-test';
  const token = 'submarket-reading';
  saveMapReturn(scope, token, snapshot);
  const restored = readMapReturn(scope, token);
  sessionStorage.removeItem('map-workspace-return:v1:' + scope + ':' + token);
  expect(restored?.reading).toEqual(store);
  render(<MapReadingContext.Provider value={restored?.reading ?? null}><ReadingWorkspace mode="full" /></MapReadingContext.Provider>);
  await screen.findByText(profile.headline);
  expect(screen.getByRole('region', { name: '商圈概况' }).scrollTop).toBe(215);
  expect(screen.getByRole('button', { name: '甲级' })).toHaveAttribute('aria-pressed', 'true');
});

it('protects a changed research form on browser unload, then clears the guard on revert and unmount', async () => {
  vi.stubGlobal('navigation', new EventTarget());
  const view = render(<SubmarketDetailPanel {...props} />);
  const unload = () => { const event = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(event); return event.defaultPrevented; };
  try {
    fireEvent.click(await screen.findByRole('button', { name: '维护资料' }));
    const input = screen.getByLabelText('一句话定位');
    expect(unload()).toBe(false);
    fireEvent.change(input, { target: { value: '未保存的刷新保护回归' } });
    expect(unload()).toBe(true);
    expect(input).toHaveValue('未保存的刷新保护回归');
    fireEvent.change(input, { target: { value: profile.headline } });
    expect(unload()).toBe(false);
    fireEvent.change(input, { target: { value: '另一份未保存的编辑' } });
    view.unmount();
    expect(unload()).toBe(false);
    expect(api.save).not.toHaveBeenCalled();
  } finally { view.unmount(); vi.unstubAllGlobals(); }
});

it('cancels real research-form route and history events without saving or losing its draft', async () => {
  const navigation = new EventTarget(); vi.stubGlobal('navigation', navigation);
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
  const view = render(<><a href="/home" onClick={event => event.preventDefault()}>返回首页回归</a><SubmarketDetailPanel {...props} /></>);
  try {
    fireEvent.click(await screen.findByRole('button', { name: '维护资料' }));
    fireEvent.change(screen.getByLabelText('一句话定位'), { target: { value: '导航取消后仍需保留的草稿' } });
    fireEvent.click(screen.getByRole('link', { name: '返回首页回归' }));
    expect(confirm).toHaveBeenCalledOnce();
    const event = new Event('navigate', { cancelable: true }); Object.assign(event, { navigationType: 'traverse' });
    navigation.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    expect(confirm).toHaveBeenCalledTimes(2);
    expect(screen.getByLabelText('一句话定位')).toHaveValue('导航取消后仍需保留的草稿');
    expect(api.save).not.toHaveBeenCalled();
  } finally { view.unmount(); vi.unstubAllGlobals(); }
});

it('reveals the fullscreen toolbar title only after the hero leaves the scroller', async () => {
  render(<ReadingWorkspace mode="full" />);
  await screen.findByText(profile.headline);
  const heading = screen.getByRole('heading', { name: 'CBD' });
  const hero = document.querySelector<HTMLElement>('.submarket-masthead-title')!;
  const scroller = screen.getByRole('region', { name: '商圈概况' });
  vi.spyOn(scroller, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 48, 390, 600));
  const box = vi.spyOn(hero, 'getBoundingClientRect').mockReturnValue(new DOMRect(20, 62, 350, 42));
  expect(heading).toHaveAttribute('data-title-hidden');
  box.mockReturnValue(new DOMRect(20, -4, 350, 42));
  fireEvent.scroll(scroller);
  expect(heading).not.toHaveAttribute('data-title-hidden');
  box.mockReturnValue(new DOMRect(20, 62, 350, 42));
  fireEvent.scroll(scroller);
  expect(heading).toHaveAttribute('data-title-hidden');
});

it('marks a cross-quarter KPI scope once and suppresses a one-project office average', async () => {
  const office = (id: string, quarter: number, vacant_area?: number) => ({
    id, submarket: 'CBD', grade: 'A', metrics: [{ record_year: 2026, record_quarter: quarter, is_locked: true,
      total_area: 500, net_effective_rent: 200, vacant_area }],
  });
  const buildings = [office('a', 1, 42), office('b', 2)];
  render(<ReadingWorkspace mode="full" buildings={buildings} summary={submarketSummary(buildings, 'CBD')} />);
  await screen.findByText(profile.headline);
  const kpis = within(screen.getByRole('region', { name: '市场核心指标' }));
  expect(kpis.getAllByText(/跨季度/)).toHaveLength(1);
  expect(kpis.getByText('200.0')).toBeVisible();
  expect(kpis.getByText('平均空置率').closest('div')).toHaveTextContent('—');
});

vi.mock('@/src/lib/system-config/client', async original => ({
  ...await original<typeof import('@/src/lib/system-config/client')>(),
  usePermissionContext: () => adminPermissions,
}));
import { adminPermissions } from '@/src/lib/permissions/testing';
