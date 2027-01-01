import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PitchHandoffProvider, readPitchHandoff } from '@/src/components/pitch-shared/PitchHandoffLink';
import type { AiWebReportPayload, ResearchHubPayload } from '@/src/lib/research-studio/aiReportTypes';
import { buildResearchPublications } from '@/src/lib/research-studio/publicationCatalog';
import { resolvePublicationVersion } from '@/src/lib/research-studio/publicationVersions';
import { WorkspaceTrail } from '@/src/components/WorkspaceTrail';
import { ResearchHubPage } from './ResearchHubPage';
import { AiWebReportPage } from './ai/[id]/AiWebReportPage';

const ctx = {
  status: 'authenticated' as 'authenticated' | 'unauthenticated' | 'loading',
  session: {
    role: 'admin',
    user: { id: 'admin-1', app_metadata: { must_change_password: false } },
    session: { access_token: 'synthetic-token' },
  },
};

const router = { push: vi.fn() };
vi.mock('next/navigation', async importOriginal => ({
  ...await importOriginal<typeof import('next/navigation')>(),
  usePathname: () => window.location.pathname,
  useRouter: () => router,
}));
vi.mock('@/src/components/SessionProvider', () => ({ useAppSession: () => ctx }));
vi.mock('@/src/services/impersonationHeaders', () => ({
  withImpersonationHeaders: (headers: Record<string, string>) => headers,
}));
vi.mock('@/src/utils/audit', () => ({ logAction: vi.fn() }));

const BUILDING_ID = '33333333-3333-4333-8333-333333333333';

const hubAdminFixture: ResearchHubPayload = {
  generatedAt: '2026-12-02T12:00:00Z',
  userRole: 'admin',
  canAccessQuarterly: true,
  latestDataPeriod: '2026 Q3',
  quarterlyEditions: [
    {
      edition: '2026Q3',
      periodLabel: '2026 年第三季度',
      headline: '需求持续释放，集中供应推高空置压力',
      summary: '本季净吸纳15.1万平方米，新增供应约56.9万平方米。',
      metrics: [
        { label: '新增供应', value: '56.9 万㎡' },
        { label: '净吸纳量', value: '15.1 万㎡' },
        { label: '甲级空置率', value: '19.8%' },
        { label: '净有效租金', value: '199.66 元/㎡/月' },
      ],
    },
    {
      edition: '2026Q2',
      periodLabel: '2026 年第二季度',
      headline: '去化加快，区域表现仍有差异',
      summary: '本季度净吸纳量达到 14.6 万平方米，中关村与 CBD 是主要需求来源。',
      metrics: [
        { label: '新增供应', value: '无新增项目' },
        { label: '净吸纳量', value: '14.6 万㎡' },
        { label: '甲级空置率', value: '17.5%' },
        { label: '净有效租金', value: '208.2 元/㎡/月' },
      ],
    },
  ],
  quickSubmarkets: ['CBD', '金融街', '中关村', '望京-酒仙桥'],
  aiReports: [
    {
      id: 'benchmark-cbd-vs-wangjing',
      sourceKind: 'live_benchmark',
      composition: 'submarket_comparison',
      compositionLabel: '区域对比图鉴',
      title: 'CBD 与望京-酒仙桥核心指标对标',
      question: '对比 CBD 和望京-酒仙桥的当前租金、空置率与代表楼宇表现',
      updatedAt: '2026-12-02T12:00:00Z',
      tag: '区域对比',
    },
    {
      id: 'benchmark-future-supply',
      sourceKind: 'live_benchmark',
      composition: 'supply_outlook',
      compositionLabel: '供应周期图鉴',
      title: '北京未来办公供应区域与时间结构',
      question: '分析北京未来办公供应的区域分布与时间结构',
      updatedAt: '2026-12-02T12:00:00Z',
      tag: '供应预测',
    },
    {
      id: 'conv-uuid-1',
      sourceKind: 'v2_conversation',
      composition: 'site_selection',
      compositionLabel: '选址推荐研报',
      title: '科技总部 5,000 ㎡ 选址建议',
      question: '为科技总部推荐北京 5000 平米选址',
      updatedAt: '2026-12-02T11:30:00Z',
      tag: '我的研究',
    },
  ],
};

const aiReportFixture: AiWebReportPayload = {
  id: 'benchmark-cbd-vs-wangjing',
  sourceKind: 'live_benchmark',
  composition: 'submarket_comparison',
  compositionLabel: '区域对比图鉴',
  question: '对比 CBD 和望京-酒仙桥的当前租金、空置率与代表楼宇表现',
  headline: 'CBD 与望京-酒仙桥：租金与空置率结构对标',
  executiveSummary: 'CBD 租金均值显著高于望京-酒仙桥，但望京具备更大面积连续空间优势。',
  generatedAt: '2026-12-02T12:00:00Z',
  dataVersion: '2026-12-02',
  keyMetrics: [
    { label: 'CBD 租金均值', value: '286 元/㎡/月', subtext: '有效样本 18 栋', tone: 'brand' },
    { label: '望京租金均值', value: '164 元/㎡/月', subtext: '有效样本 12 栋', tone: 'sage' },
  ],
  chart: {
    kind: 'comparison_bars',
    title: '重点区域租金与空置率双维度对比',
    primaryLabel: '租金均值',
    primaryUnit: '元/㎡/月',
    secondaryLabel: '空置率',
    secondaryUnit: '%',
    items: [
      { label: 'CBD', primaryValue: 286, secondaryValue: 16.4, badge: '核心商务区' },
      { label: '望京-酒仙桥', primaryValue: 164, secondaryValue: 21.8, badge: '科技产业带' },
    ],
  },
  sections: [
    {
      id: 'sec-1',
      title: '价差与去化节奏分化',
      body: 'CBD 核心超甲级项目保持溢价，望京区域则通过大面积整层优惠承接科技总部整合需求。',
      evidenceRefs: ['ev-cbd-avg', 'ev-wj-avg'],
    },
  ],
  table: {
    title: '代表在管楼宇对比明细',
    columns: [
      { key: 'name', label: '楼宇名称' },
      { key: 'submarket', label: '所属区域' },
      { key: 'rent', label: '租金（元/㎡/月）' },
    ],
    rows: [
      {
        id: 'row-1',
        buildingId: BUILDING_ID,
        cells: { name: '国贸大厦A座', submarket: 'CBD', rent: 340 },
      },
    ],
  },
  citedBuildings: [
    {
      id: BUILDING_ID,
      name: '国贸大厦A座',
      submarket: 'CBD',
      grade: '超甲级',
      rent: 340,
      vacancyRate: 11.2,
      totalAreaSqm: 185000,
      latestPeriod: '2026Q3',
    },
  ],
  pitchTarget: { kind: 'buildings', buildingIds: [BUILDING_ID] },
  limitations: ['仅统计系统在管有最新季度披露的样本楼宇，未覆盖未披露项目。'],
  evidence: {
    version: 'evidence-package/1',
    packageId: 'ep1-aistage41234567890',
    digest: 'sha256-aistage4digest1234567890',
    verified: true,
    itemCount: 4,
    sources: [
      { id: 'ev-cbd-avg', table: 'building_metrics', label: 'CBD 最新季度楼宇指标汇总', period: '2026Q3' },
      { id: 'ev-wj-avg', table: 'building_metrics', label: '望京-酒仙桥最新季度楼宇指标汇总', period: '2026Q3' },
    ],
  },
};

const fetcher = vi.fn();
let activeHubFixture: ResearchHubPayload = hubAdminFixture;
let activeReport: AiWebReportPayload = aiReportFixture;

beforeEach(() => {
  history.replaceState(null, '', '/research');
  ctx.status = 'authenticated';
  ctx.session.role = 'admin';
  ctx.session.session.access_token = 'synthetic-token';
  activeHubFixture = hubAdminFixture;
  activeReport = aiReportFixture;
  ctx.session.user.id = 'admin-1';
  fetcher.mockReset().mockImplementation(async (input: string) => {
    const payload = input.includes('/api/research/ai/') ? activeReport : activeHubFixture;
    return new Response(JSON.stringify({ payload }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  });
  vi.stubGlobal('fetch', fetcher);
});

afterEach(() => {
  cleanup();
  history.replaceState(null, '', '/');
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('Stage 4: Unified Research Hub & AI Dynamic Web Report', () => {
  it.each(['hub', 'detail'] as const)('研报 %s 读取超时后显示错误，重试可加载', async page => {
    vi.useFakeTimers();
    fetcher.mockResolvedValueOnce(new Response(new ReadableStream()));
    render(page === 'hub' ? <ResearchHubPage /> : <AiWebReportPage reportId={aiReportFixture.id} />);
    const loading = page === 'hub' ? '正在载入最新研究刊物与专题研报…' : '正在读取报告…';
    expect(screen.getByRole('status')).toHaveTextContent(loading);
    await act(async () => { await vi.advanceTimersByTimeAsync(25_000); });
    expect(screen.getByRole('status')).toHaveTextContent('超时，请重试。');
    expect(screen.queryByText(loading)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '重新读取' }));
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(screen.getByRole('heading', { name: page === 'hub' ? '北京写字楼市场季度研究' : aiReportFixture.headline })).toBeVisible();
  });

  it.each(['admin', 'viewer'])('按 %s 可见范围合并季报，切换时同步标题、封面和链接', async role => {
    ctx.session.role = role;
    activeHubFixture = {
      ...hubAdminFixture, userRole: role,
      quarterlyEditions: [{
        edition: '2026Q4', periodLabel: '2026 Q4', publicationSource: 'dynamic', title: '北京四季度租赁观察',
        headline: '核心商圈', summary: '空置率小幅回落。', metrics: [{ label: '空置率', value: '12.6%' }],
        coverImageUrl: 'https://example.org/cover.webp',
      }, ...(hubAdminFixture.quarterlyEditions ?? [])],
    };
    render(<ResearchHubPage />);
    expect(await screen.findByRole('heading', { name: '北京四季度租赁观察' })).toBeVisible();
    expect(screen.getByRole('link', { name: '阅读本期季报' })).toHaveAttribute('href', '/quarterly-research/v2?edition=2026Q4');
    expect(screen.getByRole('img', { name: '北京四季度租赁观察' })).toHaveAttribute('src', 'https://example.org/cover.webp');
    if (role === 'viewer') {
      expect(screen.queryByRole('button', { name: '2026 Q3' })).toBeNull();
      expect(screen.queryByText('历史版本与对照')).toBeNull();
      return;
    }
    fireEvent.click(screen.getByRole('button', { name: '2026 Q3' }));
    expect(screen.getByRole('heading', { name: '北京写字楼市场季度研究' })).toBeVisible();
    expect(screen.getByRole('link', { name: '阅读 2026 Q3 季报' })).toHaveAttribute('href', '/quarterly-research/v2');
    expect(screen.queryByRole('img', { name: '北京四季度租赁观察' })).toBeNull();
  });

  it('renders ResearchHubPage with dynamic spotlight, unified extensible catalog, edition switching, and submarket shortcuts', async () => {
    render(<ResearchHubPage />);

    expect(await screen.findByRole('heading', { name: '北京写字楼市场季度研究', level: 1 })).toBeInTheDocument();
    expect(screen.getByText('56.9 万㎡')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /阅读本期季报/ })).toHaveAttribute('href', '/quarterly-research/v2');
    expect(screen.getByRole('link', { name: '中国企业办公需求洞察报告' })).toHaveAttribute('href', '/occupier-insights/v2');
    expect(screen.queryByRole('link', { name: '旧版对照' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: /进入完整图鉴/ })).toHaveAttribute('href', '/research/submarkets');

    // Direct portal links in top bar (no redundant drawer)
    expect(screen.queryByRole('button', { name: '打开报告目录' })).not.toBeInTheDocument();
    const portalNav = screen.getByRole('navigation', { name: '快捷入口' });
    expect(within(portalNav).getByRole('link', { name: '研究资料库' })).toHaveAttribute('href', '/oss');
    expect(within(portalNav).getByRole('link', { name: '楼宇地图' })).toHaveAttribute('href', '/map');
    expect(screen.queryByRole('link', { name: /AI 选址|用 AI 生成新研报/ })).not.toBeInTheDocument();

    // 封面随期次切换，进入目录列表时应沿用相同的选图。
    const lead = screen.getByRole('region', { name: '本期焦点刊物' });
    const q3Cover = within(lead).getByRole('img').getAttribute('src');
    fireEvent.click(screen.getByRole('button', { name: '2026 Q2' }));
    const q2Cover = within(lead).getByRole('img').getAttribute('src');
    expect(q2Cover).toBeTruthy();
    expect(q2Cover).not.toBe(q3Cover);
    expect(within(lead).getByText('2026 年第二季度')).toBeVisible();
    expect(screen.getByText('17.5%')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /阅读 2026 Q2 季报/ })).toHaveAttribute('href', '/quarterly-research/v2?edition=2026Q2');

    // Historical versions & compare are tucked cleanly inside the disclosure
    expect(screen.queryByRole('link', { name: /老版演示稿/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /历史版本与对照/ }));
    expect(screen.getByRole('link', { name: /2026 Q2 新老版本对照/ })).toHaveAttribute('href', '/quarterly-research/compare?edition=2026Q2');
    expect(screen.getByRole('link', { name: /2026 Q2 原版演示稿/ })).toHaveAttribute('href', '/quarterly-research/compare?reader=classic&edition=2026Q2');
    expect(screen.queryByRole('link', { name: /2026 Q3/ })).toBeNull();

    // Default "全部研报" tab unifies publications, featured AI reports, and personal AI reports
    expect(screen.getByText('CBD 与望京-酒仙桥核心指标对标')).toBeInTheDocument();
    expect(screen.getByText('北京未来办公供应区域与时间结构')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '科技总部 5,000 ㎡ 选址建议' })).toHaveAttribute('href', '/research/ai/conv-uuid-1');
    expect(screen.getAllByText('最新正式季度 · 2026 年第三季度')).toHaveLength(1);
    expect(screen.getByRole('tab', { name: '全部研报（5）' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByText('北京未来办公供应区域与时间结构').closest('article')).not.toHaveTextContent(/季度|实时/);
    expect(screen.getByRole('group', { name: '常用子市场' })).toBeVisible();

    // Filter to 正式刊物 tab (includes spotlight publication as well)
    fireEvent.click(screen.getByRole('tab', { name: /正式刊物/ }));
    expect(screen.getByRole('link', { name: '北京写字楼市场季度研究' })).toHaveAttribute('href', '/quarterly-research/v2?edition=2026Q2');
    expect(screen.getByText('2026 年第二季度')).toBeVisible();
    const selectedCard = screen.getByText('2026 年第二季度').closest('article')!;
    expect(within(selectedCard).getByRole('img')).toHaveAttribute('src', q2Cover);
    fireEvent.click(screen.getByRole('button', { name: '列表视图' }));
    expect(within(selectedCard).getByRole('img')).toHaveAttribute('src', q2Cover);
    expect(screen.getByText('17.5%')).toBeVisible();
    expect(screen.getByRole('link', { name: /2026 Q2 新老版本对照/ })).toBeVisible();
    expect(screen.queryByText('56.9 万㎡')).toBeNull();
    expect(screen.getByRole('link', { name: '中国企业办公需求洞察报告' })).toHaveAttribute('href', '/occupier-insights/v2');
    expect(screen.queryByText('CBD 与望京-酒仙桥核心指标对标')).not.toBeInTheDocument();

    // Filter to personal AI reports tab
    fireEvent.click(screen.getByRole('tab', { name: /我的 AI 研报/ }));
    expect(screen.getByText('科技总部 5,000 ㎡ 选址建议')).toBeInTheDocument();
    expect(screen.queryByText('中国企业办公需求洞察报告')).not.toBeInTheDocument();

    // Quick submarket link in permanent spatial index band
    expect(screen.getByRole('link', { name: /望京-酒仙桥/ })).toHaveAttribute(
      'href',
      '/research/submarkets?submarket=%E6%9C%9B%E4%BA%AC-%E9%85%92%E4%BB%99%E6%A1%A5',
    );
  });

  it('scales cleanly when arbitrary future publications and more than 10 reports are supplied by the API', async () => {
    const extraReports = Array.from({ length: 12 }, (_, idx) => ({
      id: `extra-report-${idx + 1}`,
      sourceKind: 'live_benchmark' as const,
      composition: 'submarket_comparison' as const,
      compositionLabel: '专题研报',
      title: `拓展研报条目 ${idx + 1}`,
      question: `验证第 ${idx + 1} 篇动态研报的可扩展目录承接能力`,
      updatedAt: '2026-12-08T10:00:00Z',
      tag: '行业白皮书',
    }));
    activeHubFixture = {
      ...hubAdminFixture,
      publications: [
        {
          id: 'esg-outlook-2027',
          category: 'special',
          categoryLabel: 'ESG 专题',
          title: '2027 北京绿色办公楼溢价白皮书',
          summary: '评估 LEED 与碳中和认证对核心写字楼租金与去化的长期影响。',
          href: '/research/submarkets',
          periodLabel: '2027 展望',
          featured: true,
        },
        {
          id: 'park-investment-2026',
          category: 'special',
          categoryLabel: '产业园专题',
          title: '北京产业园研发办公资产估值研究',
          summary: '梳理亦庄、上地与北清路片区研发园区租户结构变化。',
          href: '/research/submarkets?submarket=%E4%BA%A6%E5%BA%84',
          periodLabel: '2026 下半年',
        },
      ],
      aiReports: extraReports,
    };

    render(<ResearchHubPage />);

    expect(await screen.findByRole('heading', { name: '2027 北京绿色办公楼溢价白皮书', level: 1 })).toBeInTheDocument();
    expect(screen.getByText('北京产业园研发办公资产估值研究')).toBeInTheDocument();
    expect(screen.queryByText('拓展研报条目 12')).not.toBeInTheDocument();

    // Switch between gallery and list views cleanly
    fireEvent.click(screen.getByRole('button', { name: '列表视图' }));
    expect(screen.getByRole('button', { name: '列表视图' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByRole('button', { name: '画廊视图' }));
    expect(screen.getByRole('button', { name: '画廊视图' })).toHaveAttribute('aria-pressed', 'true');

    const length = history.length;
    fireEvent.click(screen.getByRole('button', { name: /再显示 4 项/ }));
    expect(screen.getByText('拓展研报条目 12')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /再显示/ })).toBeNull();
    expect(history.length).toBe(length);
    expect(location.search).toContain('expanded=18');
    cleanup();
    render(<ResearchHubPage />);
    expect(await screen.findByText('拓展研报条目 12')).toBeVisible();
  });

  it('promotes Occupier Insights to the flagship lead without a locked placeholder for non-admin users', async () => {
    activeHubFixture = {
      ...hubAdminFixture,
      userRole: 'viewer',
      canAccessQuarterly: false,
      quarterlyEditions: undefined,
    };

    render(<ResearchHubPage />);

    expect(await screen.findByRole('heading', { name: '中国企业办公需求洞察报告', level: 1 })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /阅读洞察报告/ })).toHaveAttribute('href', '/occupier-insights/v2');
    expect(screen.queryByRole('link', { name: /阅读本期季报/ })).not.toBeInTheDocument();
    expect(screen.queryByText(/如需阅读，请联系管理员/)).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: /进入完整图鉴/ })).toBeInTheDocument();
  });

  it('研究中心按季度加指标定位对应报告，保留原搜索词和正确的阅读链接', async () => {
    render(<ResearchHubPage />);
    const input = await screen.findByRole('searchbox', { name: '搜索研报或子市场' });
    input.focus();
    const q = '2026年二季度 空置率';
    fireEvent.change(input, { target: { value: q } });
    expect(await screen.findByText('17.5%')).toBeVisible();
    expect(screen.queryByText('19.8%')).toBeNull();
    expect(screen.getByRole('link', { name: '北京写字楼市场季度研究' })).toHaveAttribute('href', '/quarterly-research/v2?edition=2026Q2');
    expect(new URLSearchParams(location.search).get('q')).toBe(q);
    expect(input).toHaveValue(q);
    expect(input).toHaveFocus();
    fireEvent.click(screen.getByRole('button', { name: '清空搜索' }));
    expect(screen.getByText('19.8%')).toBeVisible();
    expect(input).toHaveFocus();
  });

  it('keeps the hub search input focused with caret and IME across filtering, empty results, and clear', async () => {
    const { rerender } = render(<ResearchHubPage />);

    const searchInput = await screen.findByRole('searchbox', { name: '搜索研报或子市场' }) as HTMLInputElement;
    searchInput.focus();
    expect(searchInput).toHaveFocus();

    // Chinese IME composition does not filter prematurely or drop focus
    fireEvent.compositionStart(searchInput);
    fireEvent.change(searchInput, { target: { value: 'gongying' } });
    expect(searchInput).toHaveFocus();
    expect(screen.getByText('CBD 与望京-酒仙桥核心指标对标')).toBeInTheDocument();

    fireEvent.compositionEnd(searchInput, { target: { value: '供应' } });
    fireEvent.change(searchInput, { target: { value: '供应' } });
    expect(searchInput).toHaveFocus();
    expect(screen.getByText('北京未来办公供应区域与时间结构')).toBeInTheDocument();
    expect(screen.queryByText('CBD 与望京-酒仙桥核心指标对标')).not.toBeInTheDocument();

    // 保留上一轮已提交的筛选，输入新拼音时不能暂时展示全部结果。
    const committedHref = location.href;
    fireEvent.compositionStart(searchInput);
    fireEvent.change(searchInput, { target: { value: 'zhong' } });
    searchInput.setSelectionRange(1, 4);
    fireEvent.keyDown(searchInput, { key: 'Escape', isComposing: true });
    rerender(<ResearchHubPage />);
    expect(searchInput).toHaveValue('zhong');
    expect(screen.getByRole('searchbox')).toBe(searchInput);
    expect(searchInput).toHaveFocus();
    expect([searchInput.selectionStart, searchInput.selectionEnd]).toEqual([1, 4]);
    expect(screen.getByText('北京未来办公供应区域与时间结构')).toBeVisible();
    expect(screen.queryByText('CBD 与望京-酒仙桥核心指标对标')).toBeNull();
    expect(location.href).toBe(committedHref);
    fireEvent.compositionEnd(searchInput, { target: { value: '中关村' } });
    expect(screen.getByText('2026 年第三季度')).toBeVisible();
    expect(screen.getByRole('button', { name: '2026 Q2' })).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByRole('button', { name: '2026 Q3' })).toHaveAttribute('aria-pressed', 'true');
    expect(new URLSearchParams(location.search).get('q')).toBe('中关村');
    expect(screen.getByRole('searchbox')).toBe(searchInput);
    expect(searchInput).toHaveFocus();

    // Switch to 精选专题 tab and search for an item that only exists in 我的 AI 研报
    fireEvent.click(screen.getByRole('tab', { name: /精选专题/ }));
    searchInput.focus();
    fireEvent.change(searchInput, { target: { value: '科技总部' } });
    searchInput.setSelectionRange(2, 2);
    rerender(<ResearchHubPage />);
    expect(searchInput).toHaveFocus();
    expect(searchInput.selectionStart).toBe(2);
    expect(screen.getByText(/当前分类下没有找到与“科技总部”匹配的研报/)).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: '前往 AI 选址' })).not.toBeInTheDocument();

    // Cross-tab hint lets user jump directly to all matching reports
    fireEvent.click(screen.getByRole('button', { name: /查看全部匹配（1）/ }));
    expect(screen.getByText('科技总部 5,000 ㎡ 选址建议')).toBeInTheDocument();

    // Clear button restores focus to the search input
    fireEvent.click(screen.getByRole('button', { name: '清空搜索' }));
    expect(searchInput.value).toBe('');
    expect(searchInput).toHaveFocus();
    expect(screen.getByRole('searchbox')).toBe(searchInput);
    expect(new URLSearchParams(location.search).has('q')).toBe(false);
  });

  it('按正式接口返回的各期版本切换，搜索退回原选，画廊与列表始终只有一份完整期次', async () => {
    activeHubFixture = {
      ...hubAdminFixture,
      publications: buildResearchPublications({
        canAccessQuarterly: true, quarterlyEditions: hubAdminFixture.quarterlyEditions,
        resolveVersion: request => resolvePublicationVersion(request, { canRead: true, canReview: true }),
      }),
    };
    render(<ResearchHubPage />);
    const input = await screen.findByRole('searchbox');
    fireEvent.click(screen.getByRole('button', { name: '2026 Q2' }));
    const length = history.length;
    fireEvent.change(input, { target: { value: '集中供应' } });
    expect(history.length).toBe(length);
    expect(screen.getByText('56.9 万㎡')).toBeVisible();
    expect(screen.queryByText('17.5%')).toBeNull();
    expect(screen.getByRole('link', { name: '北京写字楼市场季度研究' })).toHaveAttribute('href', '/quarterly-research/v3?edition=2026Q3');
    expect(screen.getByRole('tab', { name: '全部研报（1）' })).toBeVisible();
    fireEvent.change(input, { target: { value: '季报' } });
    expect(screen.getByRole('button', { name: '2026 Q2' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getAllByRole('heading', { name: '北京写字楼市场季度研究' })).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: '2026 Q3' }));
    expect(screen.getByText('56.9 万㎡')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: '列表视图' }));
    fireEvent.click(screen.getByRole('button', { name: '历史版本与对照' }));
    expect(screen.getByRole('link', { name: '2026 Q3 版本对照' })).toHaveAttribute('href', '/quarterly-research/compare/readings?edition=2026Q3');
    expect(screen.getByRole('link', { name: '2026 Q3 传统演示稿' })).toHaveAttribute('href', '/quarterly-research/compare?reader=classic&edition=2026Q3');
    expect(screen.getByRole('link', { name: '2026 Q3 最新阅读版' })).toHaveAttribute('href', '/quarterly-research/v3?edition=2026Q3');
    expect(screen.getByRole('link', { name: '2026 Q3 历史阅读版' })).toHaveAttribute('href', '/quarterly-research/v2?edition=2026Q3');
    expect(document.body).not.toHaveTextContent(/实时数据|旗舰版|原生版|V2|V3|新版阅读稿|商圈/);
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(screen.getByRole('link', { name: '2026 Q2 最新阅读版' })).toHaveAttribute('href', '/quarterly-research/v3?edition=2026Q2');
    expect(screen.getByText('17.5%')).toBeVisible();
    expect(screen.queryByText('56.9 万㎡')).toBeNull();
  });

  it.each(['2026Q3', '2026Q2'])('%s 版本菜单按选中期次直达阅读、历史、演示和新版对照页', async edition => {
    activeHubFixture = {
      ...hubAdminFixture,
      publications: buildResearchPublications({
        canAccessQuarterly: true, quarterlyEditions: hubAdminFixture.quarterlyEditions,
        resolveVersion: request => resolvePublicationVersion(request, { canRead: true, canReview: true }),
      }),
    };
    history.replaceState({}, '', '/research?series=beijing-office-quarterly&edition=' + edition + '&archive=1');
    render(<ResearchHubPage />);
    const lead = within(await screen.findByRole('region', { name: '本期焦点刊物' }));
    const prefix = edition.replace('Q', ' Q') + ' ';
    for (const [label, url] of [
      ['最新阅读版', '/quarterly-research/v3?edition='],
      ['历史阅读版', '/quarterly-research/v2?edition='],
      ['传统演示稿', '/quarterly-research/compare?reader=classic&edition='],
      ['版本对照', '/quarterly-research/compare/readings?edition='],
    ]) expect(lead.getByRole('link', { name: prefix + label })).toHaveAttribute('href', url + edition);
    expect(screen.getByRole('link', { name: '中国企业办公需求洞察报告' })).toHaveAttribute('href', '/occupier-insights/v3');
    expect(document.body.textContent).not.toMatch(/v[23]|审阅稿|新版阅读稿|现有网页版/i);
  });

  it('已发布的企业专题向普通读者开放新旧阅读版和对照，不附带受限季报或演示稿', async () => {
    activeHubFixture = {
      ...hubAdminFixture, userRole: 'viewer', canAccessQuarterly: false, quarterlyEditions: [],
      publications: buildResearchPublications({
        canAccessQuarterly: false, resolveVersion: request => resolvePublicationVersion(request, { canRead: true, canReview: false }),
      }),
    };
    render(<ResearchHubPage />);
    const lead = within(await screen.findByRole('region', { name: '本期焦点刊物' }));
    expect(lead.getByRole('link', { name: '最新阅读版' })).toHaveAttribute('href', '/occupier-insights/v3');
    fireEvent.click(lead.getByRole('button', { name: '历史版本与对照' }));
    expect(lead.getByRole('link', { name: /历史阅读版/ })).toHaveAttribute('href', '/occupier-insights/v2');
    expect(lead.getByRole('link', { name: '版本对照' })).toHaveAttribute('href', '/occupier-insights/compare');
    expect(document.querySelector('a[href*="quarterly-research"]')).toBeNull();
    expect(document.body.textContent).not.toMatch(/v[23]|传统演示稿|审阅稿|新版阅读稿|现有网页版/i);
  });

  it('动态季报置顶时，搜索链接可直接展开命中的旧期对照，并在清空后恢复动态期', async () => {
    activeHubFixture = {
      ...hubAdminFixture,
      quarterlyEditions: [{
        edition: '2027Q1', periodLabel: '2027 Q1', publicationSource: 'dynamic', title: '一季度片区观察',
        headline: '一季度片区观察', summary: '北部产业园租金回落。', metrics: [{ label: '空置率', value: '12.6%' }],
      }, ...(hubAdminFixture.quarterlyEditions ?? [])],
    };
    history.replaceState({ colliersTrail: 'workspace', __NA: true }, '', '/research?q=Q2&archive=1&extra=drop');
    render(<ResearchHubPage />);
    const input = await screen.findByRole('searchbox');
    expect(screen.getByRole('link', { name: '2026 Q2 新老版本对照' })).toBeVisible();
    expect(location.search).toBe('?q=Q2&archive=1');
    expect(history.state.colliersTrail).toBe('workspace');
    expect(history.state.__NA).toBeUndefined();
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(screen.getByRole('link', { name: '阅读本期季报' })).toHaveAttribute('href', '/quarterly-research/v2?edition=2027Q1');
    expect(screen.getByText('12.6%')).toBeVisible();
    expect(screen.queryByText('历史版本与对照')).toBeNull();
    expect(location.search).toBe('');
  });

  it('分类键盘循环、首尾定位和 ARIA 面板配对在空结果下也有效', async () => {
    render(<ResearchHubPage />);
    const input = await screen.findByRole('searchbox');
    fireEvent.change(input, { target: { value: '未有报告' } });
    const tabs = screen.getAllByRole('tab');
    expect(tabs).toHaveLength(4);
    expect(screen.getByText(/未找到匹配的子市场/)).toBeVisible();
    for (const tab of tabs) {
      const panel = document.getElementById(tab.getAttribute('aria-controls')!);
      expect(panel).toHaveAttribute('role', 'tabpanel');
      expect(panel).toHaveAttribute('aria-labelledby', tab.id);
    }
    tabs[0].focus();
    for (const [key, index] of [['ArrowLeft', 3], ['ArrowRight', 0], ['End', 3], ['Home', 0], ['ArrowRight', 1]] as const) {
      fireEvent.keyDown(document.activeElement!, { key });
      expect(tabs[index]).toHaveFocus();
      expect(tabs[index]).toHaveAttribute('aria-selected', 'true');
      expect(tabs.filter(tab => tab.tabIndex === 0)).toEqual([tabs[index]]);
      expect(screen.getByRole('tabpanel')).toHaveAttribute('id', tabs[index].getAttribute('aria-controls'));
      expect(screen.getByRole('tabpanel')).toHaveTextContent('当前分类下没有找到');
    }
  });

  it('恢复地址中的分类、搜索、列表、期次、对照与锚点，连续输入替换历史，前进后退不重新请求', async () => {
    const entry = '/research?q=Q2&tab=publications&view=list&series=beijing-office-quarterly&edition=2026Q2&archive=1&expanded=18#hub-catalog';
    history.replaceState({ colliersTrail: 'workspace', __NA: true }, '', entry);
    render(<ResearchHubPage />);
    const input = await screen.findByRole('searchbox');
    expect(input).toHaveValue('Q2');
    expect(screen.getByRole('button', { name: '列表视图' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('tab', { name: '正式刊物（1）' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('link', { name: '2026 Q2 新老版本对照' })).toBeVisible();
    expect(location.search).toContain('expanded=18');
    expect(location.hash).toBe('#hub-catalog');
    const length = history.length;
    fireEvent.click(screen.getByRole('tab', { name: /我的 AI 研报/ }));
    expect(history.length).toBe(length + 1);
    // jsdom 不会补写 Next 内部字段，可验证没有把框架标记传回 pushState。
    expect(history.state.__NA).toBeUndefined();
    history.replaceState({ ...history.state, __NA: true }, '', location.href);
    fireEvent.change(input, { target: { value: '科' } });
    expect(history.state.__NA).toBeUndefined();
    fireEvent.change(input, { target: { value: '科技' } });
    expect(history.length).toBe(length + 1);
    expect(history.state.colliersTrail).toBe('workspace');
    const next = location.href;
    const restore = (href: string) => {
      history.replaceState({ colliersTrail: 'workspace' }, '', href);
      fireEvent.popState(window);
    };
    restore(entry);
    expect(screen.getByRole('searchbox')).toBe(input);
    expect(input).toHaveValue('Q2');
    expect(screen.getByText('17.5%')).toBeVisible();
    expect(screen.getByRole('link', { name: '2026 Q2 新老版本对照' })).toBeVisible();
    restore(next);
    expect(input).toHaveValue('科技');
    expect(screen.getByRole('tab', { name: '我的 AI 研报（1）' })).toHaveAttribute('aria-selected', 'true');
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('只有锚点时也能回到原区段，切换主推系列时将键盘焦点移到新位置', async () => {
    history.replaceState(null, '', '/research#hub-catalog');
    render(<ResearchHubPage />);
    await screen.findByRole('searchbox');
    expect(location.hash).toBe('#hub-catalog');
    history.replaceState(null, '', '/research?series=occupier-insights#hub-catalog');
    fireEvent.popState(window);
    expect(screen.getByRole('link', { name: '阅读洞察报告' })).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: '历史版本与对照' }));
    expect(location.hash).toBe('#hub-spotlight');
    expect(screen.getByRole('button', { name: '历史版本与对照' })).toHaveFocus();
    expect(screen.getByRole('link', { name: /2026 Q3 新老版本对照/ })).toBeVisible();
  });

  it('普通读者的非法深链不保留受限期次、对照或提示，检索同义词仍显示专题正式措辞', async () => {
    ctx.session.role = 'viewer';
    activeHubFixture = {
      ...hubAdminFixture, userRole: 'viewer', canAccessQuarterly: false,
      publications: buildResearchPublications({ canAccessQuarterly: true, quarterlyEditions: hubAdminFixture.quarterlyEditions }),
    };
    history.replaceState(null, '', '/research?series=beijing-office-quarterly&edition=2026Q2&archive=1&view=oops&other=drop#unknown');
    render(<ResearchHubPage />);
    const input = await screen.findByRole('searchbox');
    expect(location.search + location.hash).toBe('');
    expect(screen.getByRole('link', { name: '阅读洞察报告' })).toBeVisible();
    expect(screen.getByRole('tab', { name: '全部研报（4）' })).toBeVisible();
    fireEvent.change(input, { target: { value: '去化加快' } });
    expect(screen.getByRole('tab', { name: '全部研报（0）' })).toBeVisible();
    expect(screen.queryByText(/查看全部匹配/)).toBeNull();
    expect(document.body).not.toHaveTextContent(/2026 Q2|17.5%|季度研究/);
    fireEvent.change(input, { target: { value: '办公整合' } });
    expect(screen.getByText('受访企业中，71.6% 处于优化或整合阶段。报告另列三类行业在北京看楼时的核查要点。')).toBeVisible();
    expect(screen.getByText('整合阶段')).toBeVisible();
    expect(screen.getByText('北京看楼建议')).toBeVisible();
    expect(document.body).not.toHaveTextContent('办公整合');
  });

  it('从子市场图鉴进入报告中心，顶部保留实际来源和所选子市场', async () => {
    history.replaceState(null, '', '/research/submarkets?submarket=CBD');
    const view = render(
      <WorkspaceTrail><a href="/research" onClick={event => event.preventDefault()}>打开报告中心</a></WorkspaceTrail>,
    );
    fireEvent.click(screen.getByText('打开报告中心'));
    history.pushState(null, '', '/research');
    view.rerender(<WorkspaceTrail><ResearchHubPage /></WorkspaceTrail>);
    await screen.findByRole('searchbox');
    expect(screen.getByRole('link', { name: '返回子市场图鉴' })).toHaveAttribute('href', '/research/submarkets?submarket=CBD');
    expect(document.body).not.toHaveTextContent('返回商圈研究');
  });

  it.each([401, 403])('同一账号刷新后目录返回 %s，立刻移除旧期次、搜索和计数', async status => {
    const selected = 'series=beijing-office-quarterly&edition=2026Q2&archive=1';
    history.replaceState(null, '', '/research?tab=publications&view=list&' + selected + '#hub-catalog');
    const { rerender } = render(<ResearchHubPage />);
    const input = await screen.findByRole('searchbox');
    fireEvent.change(input, { target: { value: '2026' } });
    expect(screen.getByText('17.5%')).toBeVisible();
    expect(history.state.colliersHubSelection).toMatchObject({ edition: '2026Q2', archive: true });
    const oldHref = location.href;
    const oldState = { ...history.state, series: 'beijing-office-quarterly', edition: '2026Q2', archive: true };
    history.replaceState(oldState, '', oldHref);
    fetcher.mockResolvedValueOnce(new Response(null, { status }));
    ctx.session.session.access_token = 'synthetic-renewed';
    rerender(<ResearchHubPage />);
    expect(await screen.findByRole('status')).toHaveTextContent('当前账号无权访问研究报告中心。');
    expect(screen.queryByText('17.5%')).toBeNull();
    expect(screen.queryByRole('searchbox')).toBeNull();
    expect(screen.queryByRole('tab')).toBeNull();
    const expectClean = () => {
      expect(window.location.search).toBe('?q=2026&tab=publications&view=list');
      expect(window.location.hash).toBe('#hub-catalog');
      for (const key of ['series', 'edition', 'archive', 'colliersHubSelection']) {
        expect(window.history.state ?? {}).not.toHaveProperty(key);
      }
    };
    expectClean();
    // 已拒绝时，浏览器退回旧记录也不能恢复选期。
    history.replaceState(oldState, '', oldHref);
    fireEvent.popState(window);
    expectClean();
  });

  it('等待身份和目录时保留合法深链，首次拒绝时才清掉选期', async () => {
    ctx.status = 'loading';
    const search = '?series=beijing-office-quarterly&edition=2026Q2&archive=1';
    history.replaceState(null, '', '/research' + search);
    const { rerender } = render(<ResearchHubPage />);
    expect(location.search).toBe(search);
    expect(fetcher).not.toHaveBeenCalled();
    ctx.status = 'authenticated';
    fetcher.mockResolvedValueOnce(new Response(null, { status: 403 }));
    rerender(<ResearchHubPage />);
    expect(location.search).toBe(search);
    expect(await screen.findByText('当前账号无权访问研究报告中心。')).toBeVisible();
    expect(window.location.search).toBe('');
  });

  it.each(['切换账号', '切换角色', '登出'])('%s 立即移除上一位读者的选期记忆', async action => {
    history.replaceState(null, '', '/research?series=beijing-office-quarterly&edition=2026Q2&archive=1');
    const { rerender } = render(<ResearchHubPage />);
    const input = await screen.findByRole('searchbox');
    fireEvent.change(input, { target: { value: '季报' } });
    expect(history.state.colliersHubSelection.edition).toBe('2026Q2');
    if (action === '切换账号') ctx.session.user.id = 'admin-2';
    if (action === '切换角色') ctx.session.role = 'viewer';
    if (action === '登出') ctx.status = 'unauthenticated';
    rerender(<ResearchHubPage />);
    expect(history.state ?? {}).not.toHaveProperty('colliersHubSelection');
    if (action === '登出') {
      expect(location.search).not.toMatch(/series|edition|archive/);
    } else {
      await screen.findByRole('searchbox');
      expect(history.state ?? {}).not.toHaveProperty('colliersHubSelection');
    }
  });

  it('清空时按最新获准目录验证选期，任何一次地址写入都不带已撤下的季度', async () => {
    history.replaceState(null, '', '/research?series=beijing-office-quarterly&edition=2026Q2&archive=1');
    const { rerender } = render(<ResearchHubPage />);
    const input = await screen.findByRole('searchbox');
    fireEvent.change(input, { target: { value: '季报' } });
    const remembered = history.state.colliersHubSelection;
    fireEvent.click(screen.getByRole('button', { name: '2026 Q3' }));
    activeHubFixture = { ...hubAdminFixture, quarterlyEditions: hubAdminFixture.quarterlyEditions?.slice(0, 1) };
    ctx.session.session.access_token = 'renewed';
    rerender(<ResearchHubPage />);
    await screen.findByText('2026 年第三季度');
    await act(async () => {});
    expect(screen.queryByRole('button', { name: '2026 Q2' })).toBeNull();
    history.replaceState({ ...history.state, colliersHubSelection: remembered }, '', location.href);
    const replace = vi.spyOn(history, 'replaceState');
    try {
      fireEvent.keyDown(input, { key: 'Escape' });
      expect(replace).toHaveBeenCalled();
      for (const [data, , href] of replace.mock.calls) {
        expect(String(href)).not.toContain('2026Q2');
        expect(data).not.toHaveProperty('colliersHubSelection');
      }
      expect(location.search).not.toContain('2026Q2');
      expect(screen.getByText('56.9 万㎡')).toBeVisible();
    } finally {
      replace.mockRestore();
    }
  });

  it('检索净有效租金时，卡片在三个指标内展示本期租金，清空后恢复原序', async () => {
    render(<ResearchHubPage />);
    const input = await screen.findByRole('searchbox');
    expect(screen.queryByText('净有效租金')).toBeNull();
    fireEvent.change(input, { target: { value: '净有效租金' } });
    expect(screen.getByText('199.66 元/㎡/月')).toBeVisible();
    expect(screen.getAllByRole('term')).toHaveLength(3);
    fireEvent.click(screen.getByRole('button', { name: '2026 Q2' }));
    expect(screen.getByText('208.2 元/㎡/月')).toBeVisible();
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(screen.queryByText('净有效租金')).toBeNull();
  });

  it('renders AiWebReportPage with adaptive chart, view toggle, building dossier links, source navigation, and Pitch handoff', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });

    render(
      <PitchHandoffProvider enabled>
        <AiWebReportPage reportId="benchmark-cbd-vs-wangjing" />
      </PitchHandoffProvider>,
    );

    expect(await screen.findByRole('heading', { name: 'CBD 与望京-酒仙桥：租金与空置率结构对标' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '报告中心' })).toHaveAttribute('href', '/research');
    fireEvent.click(screen.getByRole('button', { name: '打开报告目录' }));
    const toc = within(screen.getByRole('dialog', { name: '报告目录' }));
    expect(toc.getByRole('link', { name: '子市场图鉴' })).toHaveAttribute('href', '/research/submarkets');
    expect(screen.queryByRole('link', { name: '打开业务智能' })).not.toBeInTheDocument();
    fireEvent.click(toc.getByRole('button', { name: '关闭目录' }));
    expect(screen.getByRole('figure', { name: aiReportFixture.chart.title })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '图表' })).toHaveAttribute('aria-pressed', 'true');

    // Building dossier deep links from both table and entity card
    const dossierLink = within(screen.getByRole('complementary', { name: '相关楼宇' })).getByRole('link', { name: '国贸大厦A座' });
    expect(dossierLink).toHaveAttribute('href', `/research/buildings/${BUILDING_ID}`);

    // Pitch handoff preserves exact building UUIDs
    const pitchLink = screen.getByRole('link', { name: '加入 Pitch 提案' });
    const handoff = readPitchHandoff(new URL(pitchLink.getAttribute('href')!, window.location.origin).hash);
    expect(handoff).toEqual({ source: { kind: 'buildings', buildingIds: [BUILDING_ID] } });

    // Toggle to table-only mode
    fireEvent.click(screen.getByRole('button', { name: '明细表' }));
    expect(screen.queryByRole('figure', { name: aiReportFixture.chart.title })).not.toBeInTheDocument();
    expect(screen.getByRole('table')).toBeInTheDocument();

    // Open the source cited by the report.
    fireEvent.click(screen.getByRole('button', { name: /查看来源 1：CBD/ }));
    expect(screen.getByRole('button', { name: '收起来源' })).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText('CBD 最新季度楼宇指标汇总')).toBeVisible();

    // Copy Markdown brief
    fireEvent.click(screen.getByRole('button', { name: '复制研究简报' }));
    expect(await screen.findByRole('button', { name: '已复制简报' })).toBeInTheDocument();
    expect(writeText).toHaveBeenCalledTimes(1);
    expect(writeText.mock.calls[0][0]).toContain('CBD 最新季度楼宇指标汇总');
    expect(writeText.mock.calls[0][0]).not.toContain(aiReportFixture.evidence.packageId);
    expect(writeText.mock.calls[0][0]).not.toContain(aiReportFixture.evidence.digest);
  });

  it('keeps saved questions and Markdown answers, and reports a clipboard failure', async () => {
    activeReport = {
      ...aiReportFixture, sourceKind: 'v2_conversation',
      question: '这两个候选项目各有哪些约束？',
      table: {
        title: '问答引用来源',
        columns: [{ key: 'table', label: '来源' }],
        rows: [{ id: 'ev-cbd-avg', cells: { table: 'building_metrics' } }],
      },
      executiveSummary: '最近一次答复。', sections: [
        { id: 'turn-1', title: '第一轮', question: '第一轮原始提问？', body: '**原始答复**含两点。', evidenceRefs: [] },
        { id: 'turn-2', title: '第二轮', question: '这两个候选项目各有哪些约束？', body: '最近一次答复。', evidenceRefs: ['ev-cbd-avg'] },
      ],
    };
    Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true });
    render(<AiWebReportPage reportId="saved" />);
    expect(await screen.findByRole('heading', { level: 1, name: activeReport.question })).toBeVisible();
    expect(screen.getByText('原始答复').tagName).toBe('STRONG');
    expect(screen.getByText('第一轮原始提问？')).toBeVisible();
    expect(screen.getAllByText('最近一次答复。')).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: '明细表' }));
    expect(within(screen.getByRole('table')).getByRole('rowheader', { name: '查询资料 1' })).toBeVisible();
    expect(screen.queryByText(aiReportFixture.evidence.sources[0].table)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '复制研究简报' }));
    expect(await screen.findByRole('status')).toHaveTextContent('无法访问剪贴板');
    expect(screen.queryByRole('button', { name: '已复制简报' })).not.toBeInTheDocument();
    const print = vi.spyOn(window, 'print').mockImplementation(() => {});
    fireEvent.click(screen.getByRole('button', { name: '打印 / 导出 PDF' }));
    expect(print).toHaveBeenCalledTimes(1);
    print.mockRestore();
  });

  it('does not chart zero citations for a saved conversation without sources', async () => {
    activeReport = { ...aiReportFixture, sourceKind: 'v2_conversation', evidence: { ...aiReportFixture.evidence, sources: [] } };
    render(<AiWebReportPage reportId="no-sources" />);
    expect(await screen.findByRole('heading', { name: '最新答复' })).toBeVisible();
    expect(screen.queryByRole('group', { name: '数据视图' })).not.toBeInTheDocument();
    expect(screen.queryByRole('figure')).not.toBeInTheDocument();
  });

  it('keeps zero distinct from missing values in a supply chart', async () => {
    activeReport = { ...aiReportFixture, composition: 'supply_outlook', chart: {
      kind: 'supply_bars', title: '未来供应面积', primaryLabel: '供应面积', primaryUnit: '万㎡', items: [
        { label: 'CBD', primaryValue: null }, { label: '丽泽', primaryValue: 0 }, { label: '通州', primaryValue: 5.3 },
      ],
    } };
    render(<AiWebReportPage reportId="supply" />);
    const figure = await screen.findByRole('figure', { name: '未来供应面积' });
    const values = within(figure);
    expect(values.getByText('未披露').parentElement!.querySelector('i')).toBeNull();
    expect(values.getByText('0').parentElement!.querySelector('i')).toBeNull();
    expect(values.getByText('5.3').parentElement!.querySelector('i')).toBeTruthy();
  });

  it('shows available rows when the chart has no disclosed measurements, and clears a private report on identity change', async () => {
    activeReport = { ...aiReportFixture, chart: { ...aiReportFixture.chart, items: [
      { label: 'CBD', primaryValue: null, secondaryValue: null },
    ] } };
    const { rerender } = render(<AiWebReportPage reportId="sample" />);
    expect(await screen.findByRole('rowheader', { name: '国贸大厦A座' })).toBeVisible();
    expect(screen.queryByRole('figure')).not.toBeInTheDocument();
    fetcher.mockResolvedValueOnce(new Response(null, { status: 404 }));
    ctx.session.user.id = 'other-user';
    rerender(<AiWebReportPage reportId="sample" />);
    expect(screen.queryByText(aiReportFixture.headline)).not.toBeInTheDocument();
    expect(await screen.findByText('报告不存在，或当前账号没有查看权限。')).toBeVisible();
  });
});

vi.mock('@/src/lib/system-config/client', async original => ({
  ...await original<typeof import('@/src/lib/system-config/client')>(),
  usePermissionContext: () => adminPermissions,
}));
import { adminPermissions } from '@/src/lib/permissions/testing';
