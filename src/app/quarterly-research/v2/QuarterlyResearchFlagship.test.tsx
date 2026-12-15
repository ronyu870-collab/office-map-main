import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PitchHandoffProvider, readPitchHandoff } from '@/src/components/pitch-shared/PitchHandoffLink';
import { mediaSnapshot } from '@/src/lib/media-library/catalog';
import type { QuarterlyFlagshipPayload } from '@/src/lib/quarterly-research/flagshipTypes';
import { QuarterlyResearchCompare } from '../compare/QuarterlyResearchCompare';
import { HistoryDualChart } from './components/HistoryDualChart';
import { SpatialSubmarketWorkspace } from './components/SpatialSubmarketWorkspace';
import { QuarterlyResearchFlagship } from './QuarterlyResearchFlagship';

const ctx = {
  status: 'authenticated' as 'authenticated' | 'unauthenticated' | 'loading',
  impersonating: false,
  session: {
    role: 'admin',
    user: { id: 'admin-1', app_metadata: { must_change_password: false } },
    session: { access_token: 'synthetic-token' },
  },
};

vi.mock('@/src/components/SessionProvider', () => ({ useAppSession: () => ctx }));
vi.mock('@/src/contexts/ImpersonationContext', () => ({
  useImpersonation: () => ({ isImpersonating: ctx.impersonating }),
}));
vi.mock('@/src/services/impersonationHeaders', () => ({
  withImpersonationHeaders: (headers: Record<string, string>) => headers,
}));

const readingAudit = vi.hoisted(() => vi.fn());
vi.mock('@/src/utils/audit', () => ({ logAction: readingAudit }));

function buildFixture(edition: '2026Q3' | '2026Q2'): QuarterlyFlagshipPayload {
  const isQ3 = edition === '2026Q3';
  return {
    edition,
    sectionTitles: {
      history: isQ3 ? '新增供应集中释放，去化速度未能同步。' : '净吸纳量回升，空置率降至 17.5%。',
      spatial: isQ3 ? '东部四区空置率超过 20%，金融街与中关村相对较低。' : '燕莎空置率达 27.1%，金融街为 9.1%。',
    },
    title: isQ3 ? '2026 年第三季度' : '2026 年第二季度',
    shortTitle: isQ3 ? '2026 Q3' : '2026 Q2',
    previousId: isQ3 ? '2026Q2' : '2026Q1',
    previousShortTitle: isQ3 ? '2026 Q2' : '2026 Q1',
    scope: '北京甲级写字楼市场',
    sourceVersion: edition,
    sourceLabel: `${edition}研究报告`,
    sourceSha256: 'abc123',
    reportFile: 'sample.pdf',
    headline: isQ3 ? '需求持续释放，集中供应推高空置压力' : '去化加快，区域表现仍有差异',
    intro: isQ3 ? '本季净吸纳15.1万平方米，新增供应约56.9万平方米。' : '本季净吸纳14.6万平方米。',
    editorialSource: `${edition}:P03`,
    coreAreas: ['CBD', '东城商务区', '金融街', '燕莎', '中关村', '望京-酒仙桥', '亚奥', '丽泽'],
    defaultRegions: ['中关村', 'CBD'],
    citySummary: {
      absorption: isQ3 ? 15.1 : 14.6,
      absorptionPrevious: 14.6,
      absorptionYtd: isQ3 ? 35.4 : 20.3,
      supply: isQ3 ? 56.9 : 0,
      source: `${edition}:P03`,
      rent: isQ3 ? 199.66 : 208.2,
      rentDisplay: isQ3 ? '199.66' : '208.2',
      rentQoqReported: isQ3 ? '-4.1%' : '-2.1%',
      rentYoyReported: isQ3 ? '-12.2%' : '-11.6%',
      vacancy: isQ3 ? 19.8 : 17.5,
      vacancyDisplay: isQ3 ? '19.8%' : '17.5%',
      vacancyQoqReported: isQ3 ? '+2.3%' : '-1.0%',
      vacancyYoyReported: isQ3 ? '+0.5%' : '-2.7%',
      stock10kSqm: isQ3 ? 1372.5 : 1316,
      stockDisplay: isQ3 ? '1372.5' : '1,316',
      priorRent: 208.2,
      priorVacancy: 17.5,
      priorStock10kSqm: 1316,
      priorRentDisplay: '208.2',
      priorVacancyDisplay: '17.5%',
    },
    stock: {
      total: 2262.2,
      gradeA: 1372.5,
      premium: 264.1,
      regular: 1108.4,
      gradeB: 889.7,
      unit: '万平方米',
      source: `${edition}:P04`,
      note: '甲级包含超甲级。',
      shares: [
        { area: 'CBD', sharePct: 28.3 },
        { area: '中关村', sharePct: 12.9 },
      ],
    },
    metrics: [
      {
        area: '全市',
        isCitywide: true,
        isCoreSubmarket: false,
        period: edition,
        source: `${edition}:P09`,
        stock10kSqm: 1372.5,
        stockDisplay: '1372.5',
        rent: isQ3 ? 199.66 : 208.2,
        rentDisplay: isQ3 ? '199.66' : '208.2',
        rentQoqReported: '-4.1%',
        rentYoyReported: '-12.2%',
        vacancy: isQ3 ? 19.8 : 17.5,
        vacancyDisplay: isQ3 ? '19.8%' : '17.5%',
        vacancyQoqReported: '+2.3%',
        vacancyYoyReported: '+0.5%',
        vacancyQoqOriginal: 2.3,
        priorRent: 208.2,
        priorVacancy: 17.5,
        priorStock10kSqm: 1316,
        disclosedRentDiff: -8.54,
        disclosedVacancyDiffPct: 2.3,
        valueStatus: { rent: 'reported', vacancy: 'reported' },
      },
      {
        area: 'CBD',
        isCitywide: false,
        isCoreSubmarket: true,
        period: edition,
        source: `${edition}:P09`,
        stock10kSqm: 388.5,
        stockDisplay: '388.5',
        rent: 219.1,
        rentDisplay: '219.1',
        rentQoqReported: '-7.8%',
        rentYoyReported: '-15.0%',
        vacancy: 21.6,
        vacancyDisplay: '21.6%',
        vacancyQoqReported: '+7.8%',
        vacancyYoyReported: '+5.9%',
        vacancyQoqOriginal: 7.8,
        priorRent: 237.6,
        priorVacancy: 13.8,
        priorStock10kSqm: 344.2,
        disclosedRentDiff: -18.5,
        disclosedVacancyDiffPct: 7.8,
        valueStatus: { rent: 'reported', vacancy: 'reported' },
      },
      {
        area: '金融街',
        isCitywide: false,
        isCoreSubmarket: true,
        period: edition,
        source: `${edition}:P09`,
        stock10kSqm: 100.3,
        stockDisplay: '100.3',
        rent: 349.0,
        rentDisplay: '349.0',
        rentQoqReported: '-0.8%',
        rentYoyReported: '-11.0%',
        vacancy: 8.4,
        vacancyDisplay: '8.4%',
        vacancyQoqReported: '-1.8%',
        vacancyYoyReported: '-2.0%',
        vacancyQoqOriginal: -1.8,
        priorRent: 351.8,
        priorVacancy: 10.2,
        priorStock10kSqm: 100.3,
        disclosedRentDiff: -2.8,
        disclosedVacancyDiffPct: -1.8,
        valueStatus: { rent: 'reported', vacancy: 'reported' },
      },
    ],
    priorDisclosed: [],
    history: {
      periods: ['2026Q1', '2026Q2', '2026Q3'],
      historyEnd: edition,
      reportedStartPeriod: '2026Q2',
      citySeries: [
        { period: '2026Q1', area: '全市', rent: 212.6, vacancy: 18.5, stock: null, supply: 12, absorption: 5.7, status: 'illustrative' },
        { period: '2026Q2', area: '全市', rent: 208.2, vacancy: 17.5, stock: 1316, supply: 0, absorption: 14.6, status: 'reported' },
        ...(isQ3
          ? [{ period: '2026Q3', area: '全市', rent: 199.66, vacancy: 19.8, stock: 1372.5, supply: 56.9, absorption: 15.1, status: 'reported' as const }]
          : []),
      ],
      submarketSeries: {
        CBD: [
          { period: '2026Q1', area: 'CBD', rent: 240, vacancy: 14.5, stock: null, supply: null, absorption: null, status: 'illustrative' },
          { period: '2026Q2', area: 'CBD', rent: 237.6, vacancy: 13.8, stock: null, supply: null, absorption: null, status: 'reported' },
          { period: '2026Q3', area: 'CBD', rent: 219.1, vacancy: 21.6, stock: null, supply: null, absorption: null, status: 'reported' },
        ],
      },
      provenanceNote: '2019Q1—2026Q1 为交互示意序列；2026Q2—2026Q3 为正式披露数据。',
    },
    mapGeometry: {
      source: '2026Q2:S4',
      note: '区位示意',
      viewBox: '210 -15 710 705',
      paths: [
        { area: 'CBD', d: 'M648 423 L801 423 L801 494 L648 494 Z' },
        { area: '金融街', d: 'M418 419 L463 419 L463 495 L418 495 Z' },
      ],
    },
    gradeB: {
      headers: ['区域', '存量', '租金', '空置率'],
      rows: [['全市', '889.7', '138.1', '18.4%']],
      source: '2026Q3:P10',
      note: '乙级样本',
    },
    industry: {
      period: '2026年前三季度',
      basis: '按成交面积计算，不含续租',
      source: '2026Q3:P11',
      scopeNote: '前三季度累计。',
      items: [
        { name: '互联网科技', value: 31, status: 'reported' },
        { name: '金融', value: 20, status: 'reported' },
        { name: '专业服务', value: 15, status: 'reported' },
      ],
    },
    forecast: {
      unit: '万平方米',
      years: ['2026F', '2027F', '2028F'],
      seriesA: [38, 53, 17],
      seriesAB: [43, 53, 17],
      sharesA: [
        { area: '通州', pct: 32 },
        { area: '丽泽', pct: 27 },
      ],
      sharesAB: [
        { area: '通州', pct: 30 },
        { area: '丽泽', pct: 26 },
      ],
      source: '2026Q3:P12',
      note: '年度总量来自报告预测，区域占比为结构示意。',
    },
    projects: {
      cbd: {
        source: '2026Q3:P15',
        note: 'CBD 核心区地块',
        items: [
          {
            id: 'cbd:Z-1a:中国期货',
            zone: 'cbd',
            code: 'Z-1a',
            name: '中国期货',
            deliveryYear: null,
            linkedBuilding: null,
          },
        ],
      },
      lize: {
        source: '2026Q3:P16',
        note: '丽泽项目',
        items: [
          {
            id: 'lize:1:丽泽SOHO',
            zone: 'lize',
            code: '1',
            name: '丽泽 SOHO',
            deliveryYear: '2019',
            linkedBuilding: {
              buildingId: '22222222-2222-4222-8222-222222222222',
              buildingName: '丽泽SOHO',
              submarket: '丽泽',
              district: '丰台区',
              grade: '甲级',
              address: '北京市丰台区丽泽路',
              totalAreaSqm: 172800,
              matchReason: 'exact',
              dossierAvailable: true,
              photos: [
                {
                  id: '11111111-1111-4111-8111-111111111111',
                  caption: '外立面实景',
                  accessUrl: '/api/map/building-photos?building_id=22222222-2222-4222-8222-222222222222&photo_id=11111111-1111-4111-8111-111111111111&preview=1',
                },
              ],
              materials: [{ id: 'm1', title: '丽泽SOHO招租楼书', kind: 'PDF', updatedAt: null }],
              mapHref: '/map?building=22222222-2222-4222-8222-222222222222',
            },
          },
        ],
      },
      canal: {
        source: '2026Q3:P23',
        note: '运河项目',
        observationPeriod: '2026Q2末',
        stock: 53,
        rentDaily: 3.1,
        vacancy: 59,
        items: [
          {
            id: 'canal:1:远洋乐堤港一座',
            zone: 'canal',
            code: '1',
            name: '远洋乐堤港一座',
            deliveryYear: '2026',
            linkedBuilding: null,
          },
        ],
      },
    },
    conclusions: {
      headline: '需求仍在释放，后续供应仍需消化。',
      analysis: '本季净吸纳15.1万平方米。',
      threePoints: [
        { label: '本期已发生', text: '净吸纳 15.1 万㎡' },
        { label: '当前压力', text: '空置率 19.8%' },
        { label: '未来供应', text: '2027F 53 万㎡' },
      ],
    },
    macro: {
      source: '2026Q3:P21',
      period: '2026年前三季度',
      items: [{ indicator: '地区生产总值', value: '40,468.4亿元', change: '同比 +5.2%', period: '2026Q1—Q3' }],
    },
    unitNotes: { rent: '元/㎡/月' },
    limitations: ['各期披露值与本期原列环比分别保存。'],
    disclaimer: '内部研究使用。',
    availability: { leed: false },
    evidence: {
      version: 'evidence-package/1',
      packageId: 'ep1-abc123456789012345',
      digest: 'abc123',
      verified: true,
      classification: 'confidential',
      itemCount: 13,
      reportedCount: 11,
      illustrativeCount: 1,
      forecastTotalCount: 1,
      permissionRevision: 'rev1',
    },
    assetLinkStatus: 'linked',
  };
}

const fetcher = vi.fn();

beforeEach(() => {
  window.history.replaceState(null,'','/quarterly-research/v2');
  readingAudit.mockClear();
  ctx.status = 'authenticated';
  ctx.impersonating = false;
  ctx.session.role = 'admin';
  ctx.session.user.app_metadata.must_change_password = false;
  fetcher.mockReset().mockImplementation(async (input: string) => {
    if (input.startsWith('/api/quarterly-research?')) return new Response('<body>老版本演示稿</body>');
    const edition = input.includes('2026Q2') ? '2026Q2' : '2026Q3';
    return new Response(JSON.stringify({ payload: buildFixture(edition) }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  });
  vi.stubGlobal('fetch', fetcher);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('QuarterlyResearchFlagship v2 native prototype', () => {
  it.each(['viewer', 'editor', 'admin'])('为 %s 展示已发布季报，撤回后清空内容', async role => {
    ctx.session.role = role;
    window.history.replaceState(null, '', '?edition=2026Q4');
    const fixture = buildFixture('2026Q3');
    const payload: QuarterlyFlagshipPayload<'2026Q4'> = {
      ...fixture, edition: '2026Q4', shortTitle: '2026 Q4', title: '四季度写字楼市场观察',
      publication: {
        subtitle: '北京市场', executiveSummary: '租金有所回升。',
        commentaryMarkdown: '重点关注 **新增需求**。', coverImageUrl: 'https://example.org/cover.webp',
      },
      metricGroups: [{ label: '分商圈', rows: fixture.metrics.filter(row => !row.isCitywide) }],
    };
    fetcher.mockResolvedValueOnce(Response.json({ payload }));
    render(<QuarterlyResearchFlagship />);
    expect(await screen.findByRole('heading', { name: payload.title })).toBeVisible();
    expect(screen.getByText('新增需求').tagName).toBe('STRONG');
    expect(screen.getByRole('img', { name: payload.title + '封面' })).toHaveAttribute('src', payload.publication?.coverImageUrl);
    expect(screen.getByRole('table', { name: '分商圈' })).toBeVisible();
    expect(fetcher.mock.calls[0][0]).toBe('/api/quarterly-research/v2?edition=2026Q4');
    fetcher.mockResolvedValueOnce(new Response(null, { status: 404 }));
    fireEvent(document, new Event('visibilitychange'));
    expect(await screen.findByText(/本期季报已下架/)).toBeVisible();
    expect(screen.queryByText('新增需求')).toBeNull();
  });

  it('非管理员不能通过预览参数访问草稿', () => {
    window.history.replaceState(null, '', '?edition=2026Q4&preview=1');
    ctx.session.role = 'editor';
    render(<QuarterlyResearchFlagship />);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it.each(['viewer', 'editor', 'unknown'])('blocks %s without calling v2 API', role => {
    ctx.session.role = role;
    render(<QuarterlyResearchFlagship />);
    expect(screen.getByText('此报告仅限管理员访问。')).toBeInTheDocument();
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('blocks impersonation and forced password reset', () => {
    ctx.impersonating = true;
    const { rerender } = render(<QuarterlyResearchFlagship />);
    expect(fetcher).not.toHaveBeenCalled();
    ctx.impersonating = false;
    ctx.session.user.app_metadata.must_change_password = true;
    rerender(<QuarterlyResearchFlagship />);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it.each([
    ['2026Q3', '新增供应集中释放，去化速度未能同步。', '东部四区空置率超过 20%，金融街与中关村相对较低。'],
    ['2026Q2', '净吸纳量回升，空置率降至 17.5%。', '燕莎空置率达 27.1%，金融街为 9.1%。'],
  ] as const)('保留 %s 市场历史和子市场分布标题', async (edition, history, spatial) => {
    window.history.replaceState(null, '', `?edition=${edition}`);
    render(<QuarterlyResearchFlagship />);
    expect(await screen.findByRole('heading', { name: history, level: 2 })).toBeVisible();
    expect(screen.getByRole('heading', { name: spatial, level: 2 })).toBeVisible();
  });

  it('模拟 Q4 数据时联动显示报告标题和上一季的对照标签', () => {
    const payload: QuarterlyFlagshipPayload<'2026Q4'> = {
      ...buildFixture('2026Q3'),
      edition: '2026Q4',
      shortTitle: '2026 Q4',
      previousId: '2026Q3',
      previousShortTitle: '2026 Q3',
      sectionTitles: { history: '示例：四季度供需走势', spatial: '示例：四季度子市场分布' },
    };
    const areaProps = { selectedArea: 'CBD', onSelectArea: vi.fn(), onTrackControl: vi.fn() };
    render(<>
      <HistoryDualChart payload={payload} {...areaProps} />
      <SpatialSubmarketWorkspace payload={payload} mediaAssets={[]} comparePrevious
        activeMetric="vacancy" onMetricChange={vi.fn()} onReset={vi.fn()} {...areaProps} />
    </>);

    expect(screen.getByRole('heading', { name: '示例：四季度供需走势', level: 2 })).toBeVisible();
    expect(screen.getByRole('heading', { name: '示例：四季度子市场分布', level: 2 })).toBeVisible();
    const chart = within(screen.getByRole('img', { name: '当期与上期全市供需正式对照柱图' }));
    expect(chart.getAllByText('2026 Q3').length).toBeGreaterThan(0);
    expect(chart.getAllByText('2026 Q4').length).toBeGreaterThan(0);
  });

  it('distinguishes unpublished supply, zero supply and negative absorption in the official comparison', () => {
    const payload = buildFixture('2026Q2');
    payload.citySummary.absorptionPrevious = -5.7;
    render(<HistoryDualChart payload={payload} selectedArea="CBD" onSelectArea={vi.fn()} onTrackControl={vi.fn()} />);
    const chart = screen.getByRole('img', { name: '当期与上期全市供需正式对照柱图' });
    const items = within(chart);
    const baseline = Number(chart.querySelector('line')!.getAttribute('y1'));
    expect(items.getByText('未披露').parentElement!.querySelector('rect')).toBeNull();
    expect(items.getByText('0').parentElement!.querySelector('rect')).toBeNull();
    const negativeBar = items.getByText('-5.7').parentElement!.querySelector('rect')!;
    expect(Number(negativeBar.getAttribute('y'))).toBe(baseline);
    expect(Number(negativeBar.getAttribute('height'))).toBeGreaterThan(0);
    expect(items.queryByText('12')).not.toBeInTheDocument();
    expect(screen.getByText('环比 -1.0 个百分点')).toBeInTheDocument();
    expect(screen.getByText('环比 -2.1%')).toBeInTheDocument();
  });

  it('renders all 5 scenes, preserves submarket selection across Q2/Q3 switch, expands full tables, dossier & macro appendix, and auto-closes TOC drawer', async () => {
    render(
      <PitchHandoffProvider enabled>
        <QuarterlyResearchFlagship />
      </PitchHandoffProvider>,
    );

    // Scene 1 KPIs & Pitch handoff
    expect(await screen.findByRole('heading', { name: '需求持续释放，集中供应推高空置压力', level: 1 })).toBeInTheDocument();
    expect(screen.getByText('199.66')).toBeInTheDocument();
    const pitchLinks = screen.getAllByRole('link', { name: /引用当前图表到 Pitch/ });
    const handoff = readPitchHandoff(new URL(pitchLinks[0].getAttribute('href')!, window.location.origin).hash);
    expect(handoff).toEqual({ source: { kind: 'quarterly-research', edition: '2026Q3', view: {reader:'flagship',section:'scene-overview',filters:expect.objectContaining({})} } });

    // Select 金融街 in Scene 3 -> synced with Scene 4 comparison
    fireEvent.change(screen.getByLabelText('选择子市场'), { target: { value: '金融街' } });
    expect((screen.getByLabelText('对比主选区域') as HTMLSelectElement).value).toBe('金融街');

    // Switch edition to 2026Q2 without losing selected submarket
    fireEvent.click(screen.getByRole('button', { name: '2026 Q2' }));
    expect(await screen.findByRole('heading', { name: '去化加快，区域表现仍有差异', level: 1 })).toBeInTheDocument();
    expect((screen.getByLabelText('对比主选区域') as HTMLSelectElement).value).toBe('金融街');

    // Expand full metrics table (Grade A / Grade B / Stock)
    fireEvent.click(screen.getByRole('button', { name: /展开全量数据/ }));
    expect(screen.getByRole('tab', { name: /乙级市场/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: /乙级市场/ }));
    expect(screen.getByText('138.1')).toBeInTheDocument();

    // Open Lize linked building dossier
    fireEvent.click(screen.getByRole('tab', { name: /丽泽/ }));
    fireEvent.click(screen.getByRole('button', { name: '查看楼宇档案' }));
    expect(screen.getByText(/北京市丰台区丽泽路/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /打开资产研究档案/ })).toBeInTheDocument();

    // Expand macro appendix
    fireEvent.click(screen.getByRole('button', { name: '展开宏观背景与口径附录' }));
    expect(screen.getByText('40,468.4亿元')).toBeInTheDocument();

    // Open and auto-close TOC drawer on jump
    fireEvent.click(screen.getByRole('button', { name: '打开报告目录' }));
    expect(screen.getByRole('dialog', { name: '报告目录' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /02 市场历史变化/ }));
    expect(screen.queryByRole('dialog', { name: '报告目录' })).not.toBeInTheDocument();
  });

  it('保留续签与暂时断网时的当前期数、图表及筛选', async()=>{
    window.history.replaceState(null,'','?edition=2026Q2&section=scene-history&mode=multiples&area=中关村&historyMetric=rent');
    const {rerender}=render(<QuarterlyResearchFlagship/>);
    await screen.findByRole('group',{name:'季度版本切换'});
    await waitFor(()=>expect(document.querySelector('#scene-history')).not.toBeNull());
    const report=document.querySelector('#scene-history');
    const count=fetcher.mock.calls.length;
    ctx.session.session.access_token='rotated';
    rerender(<QuarterlyResearchFlagship/>);
    expect(fetcher.mock.calls).toHaveLength(count);
    fetcher.mockRejectedValueOnce(new Error('offline'));
    await act(async()=>{fireEvent(window,new Event('online'));});
    expect(document.querySelector('#scene-history')).toBe(report);
    expect(screen.getByText('连接暂时中断，当前报告可继续阅读。')).toBeVisible();
    expect(location.search).toContain('historyMetric=rent');
    ctx.session.session.access_token='synthetic-token';
  });

  it('exposes a future map point only when the project has a verified supply link', async () => {
    const payload = buildFixture('2026Q3');
    const project = payload.projects.lize.items.find(item => item.linkedBuilding);
    if (!project?.linkedBuilding) throw new Error('Fixture requires one matched building');
    project.linkedBuilding.dossierAvailable = false;
    project.linkedBuilding.mapHref = null;
    const second = {
      ...project,
      id: 'future-with-map',
      name: '可定位的未来项目',
      linkedBuilding: { ...project.linkedBuilding, mapHref: '/map?future=verified-point' },
    };
    payload.projects.lize.items.push(second);
    fetcher.mockResolvedValueOnce(new Response(JSON.stringify({ payload })));
    render(<QuarterlyResearchFlagship />);
    fireEvent.click(await screen.findByRole('tab', { name: /丽泽/ }));
    expect(screen.getAllByRole('link', { name: '在地图查看' })).toHaveLength(1);
    expect(screen.getByRole('link', { name: '在地图查看' })).toHaveAttribute('href', '/map?future=verified-point');
    expect(screen.queryByRole('button', { name: '查看楼宇档案' })).not.toBeInTheDocument();
  });

  it('clears protected content immediately when access is revoked on visibilitychange', async () => {
    render(<QuarterlyResearchFlagship />);
    expect(await screen.findByRole('heading', { name: '需求持续释放，集中供应推高空置压力', level: 1 })).toBeInTheDocument();

    fetcher.mockResolvedValueOnce(new Response(null, { status: 403 }));
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
    await act(async () => {
      fireEvent(document, new Event('visibilitychange'));
    });

    await waitFor(() => {
      expect(screen.queryByRole('heading', { name: '需求持续释放，集中供应推高空置压力', level: 1 })).not.toBeInTheDocument();
    });
  });
});


describe('对照页内的新版季报', () => {
  const q3Headline = '需求持续释放，集中供应推高空置压力';
  const q2Headline = '去化加快，区域表现仍有差异';
  const displayed = (edition: string) => readingAudit.mock.calls.filter(([, action, details]) =>
    action === 'VIEW_RESEARCH_REPORT' && details.edition === edition && details.variant === 'v2_flagship');

  it('按季度更换新版封面，按子市场匹配参考图，为老版继续使用原 HTML', async () => {
    window.history.replaceState(null, '', '/quarterly-research/compare');
    render(<QuarterlyResearchCompare />);
    const getCover = () => document.querySelector<HTMLImageElement>('img[class*="heroPhoto"]')!;
    const getReference = () => screen.getByText('商圈环境参考').closest('figure')!.querySelector('img')!;
    await screen.findByRole('heading', { name: q3Headline });
    const q3Cover = getCover().src;
    expect(mediaSnapshot.find(asset => asset.publicUrl === getReference().src)?.submarkets).toContain('CBD');
    fireEvent.change(screen.getByLabelText('选择子市场'), { target: { value: '金融街' } });
    const q3Reference = getReference().src;
    expect(mediaSnapshot.find(asset => asset.publicUrl === q3Cover)?.category).toBe('cover-hero');
    expect(mediaSnapshot.find(asset => asset.publicUrl === q3Reference)?.submarkets).toContain('金融街');
    fireEvent.change(screen.getByLabelText('选择子市场'), { target: { value: 'CBD' } });
    expect(mediaSnapshot.find(asset => asset.publicUrl === getReference().src)?.submarkets).toContain('CBD');
    fireEvent.error(getReference());
    expect(new URL(getReference().src).pathname).toBe('/pitch-studio/cover-architectural-facade.webp');
    fireEvent.click(screen.getByRole('button', { name: '2026 Q2' }));
    await screen.findByRole('heading', { name: q2Headline });
    expect(getCover().src).not.toBe(q3Cover);
    fireEvent.change(screen.getByLabelText('选择子市场'), { target: { value: '金融街' } });
    expect(mediaSnapshot.find(asset => asset.publicUrl === getReference().src)?.submarkets).toContain('金融街');
    expect(getReference().src).not.toBe(q3Reference);
    const old = await screen.findByTitle('2026Q2 老版本季度研究');
    expect(old).toHaveAttribute('srcdoc', expect.stringContaining('<body>'));
    expect(old.getAttribute('srcdoc')).not.toContain('colliers-media-library');
  });

  it('只在新版可见后记录阅读，每位用户每季度只记录一次', async () => {
    window.history.replaceState(null, '', '/quarterly-research/compare');
    render(<QuarterlyResearchCompare />);
    expect(await screen.findByRole('heading', { name: q3Headline })).toBeVisible();
    await waitFor(() => expect(displayed('2026Q3')).toHaveLength(1));

    fireEvent.click(screen.getByRole('button', { name: '仅看老版本' }));
    fireEvent.click(screen.getByRole('button', { name: '2026 Q2' }));
    await screen.findByTitle('2026Q2 老版本季度研究');
    expect(fetcher).not.toHaveBeenCalledWith('/api/quarterly-research/v2?edition=2026Q2', expect.anything());
    expect(displayed('2026Q2')).toHaveLength(0);

    fireEvent.click(screen.getByRole('button', { name: '仅看新版' }));
    expect(await screen.findByRole('heading', { name: q2Headline })).toBeVisible();
    await waitFor(() => expect(displayed('2026Q2')).toHaveLength(1));
    fireEvent.click(screen.getByRole('button', { name: '2026 Q3' }));
    expect(await screen.findByRole('heading', { name: q3Headline })).toBeVisible();
    expect(displayed('2026Q3')).toHaveLength(1);
  });

  it('在主页面渲染报告与跨模块链接，独立打开保留章节及子组件筛选', async () => {
    window.history.replaceState(null, '', '/quarterly-research/compare?edition=2026Q2');
    render(<QuarterlyResearchCompare />);
    const reader = within(screen.getByRole('region', { name: '新版 · 2026 Q2' }));
    expect(await reader.findByRole('heading', { name: q2Headline })).toBeVisible();
    const old = await screen.findByTitle('2026Q2 老版本季度研究');
    expect([...document.querySelectorAll('iframe')]).toEqual([old]);
    expect(reader.queryByRole('button', { name: '打开报告目录' })).not.toBeInTheDocument();

    const area = reader.getByLabelText('选择子市场');
    fireEvent.focus(area);
    fireEvent.change(area, { target: { value: '金融街' } });
    const expand = reader.getByRole('button', { name: /展开全量数据/ });
    fireEvent.pointerDown(expand);
    fireEvent.click(expand);
    fireEvent.click(reader.getByRole('tab', { name: /乙级市场/ }));
    const link = reader.getByRole<HTMLAnchorElement>('link', { name: '独立打开' });
    const reading = new URL(link.href);
    expect(reading.pathname).toBe('/quarterly-research/v2');
    expect(Object.fromEntries(reading.searchParams)).toMatchObject({
      edition: '2026Q2', section: 'scene-spatial', area: '金融街', table: '1', tab: 'gradeB',
    });
    expect(window.location.search).toBe('?edition=2026Q2');

    fireEvent.click(reader.getByRole('tab', { name: /丽泽/ }));
    fireEvent.click(reader.getByRole('button', { name: '查看楼宇档案' }));
    const dossierLink = reader.getByRole('link', { name: /打开资产研究档案/ });
    expect(dossierLink.getAttribute('href')).toMatch(/^\/research\/buildings\//);
    expect(dossierLink.ownerDocument).toBe(document);
  });
});

vi.mock('@/src/lib/system-config/client', async original => ({
  ...await original<typeof import('@/src/lib/system-config/client')>(),
  usePermissionContext: () => adminPermissions,
}));
import { adminPermissions } from '@/src/lib/permissions/testing';
