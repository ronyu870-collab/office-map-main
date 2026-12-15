import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PitchHandoffProvider, readPitchHandoff } from '@/src/components/pitch-shared/PitchHandoffLink';
import type { AiWebReportPayload, ResearchHubPayload } from '@/src/lib/research-studio/aiReportTypes';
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
  ctx.status = 'authenticated';
  ctx.session.role = 'admin';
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

    // Switch quarterly edition to 2026 Q2 and verify live KPIs + href update
    fireEvent.click(screen.getByRole('button', { name: '2026 Q2' }));
    expect(screen.getByText('17.5%')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /阅读 2026 Q2 季报/ })).toHaveAttribute('href', '/quarterly-research/v2?edition=2026Q2');

    // Historical versions & compare are tucked cleanly inside the disclosure
    expect(screen.queryByRole('link', { name: /老版演示稿/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /历史版本与对照/ }));
    expect(screen.getByRole('link', { name: /2026 Q2 新老版本对照/ })).toHaveAttribute('href', '/quarterly-research/compare?edition=2026Q2');
    expect(screen.getByRole('link', { name: /2026 Q3 老版演示稿/ })).toHaveAttribute('href', '/quarterly-research?edition=2026Q3');

    // Default "全部研报" tab unifies publications, featured AI reports, and personal AI reports
    expect(screen.getByText('CBD 与望京-酒仙桥核心指标对标')).toBeInTheDocument();
    expect(screen.getByText('北京未来办公供应区域与时间结构')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '科技总部 5,000 ㎡ 选址建议' })).toHaveAttribute('href', '/research/ai/conv-uuid-1');
    expect(screen.getAllByText('2026 Q3 实时数据').length).toBeGreaterThan(0);

    // Filter to 正式刊物 tab (includes spotlight publication as well)
    fireEvent.click(screen.getByRole('tab', { name: /正式刊物/ }));
    expect(screen.getByRole('link', { name: '北京写字楼市场季度研究' })).toHaveAttribute('href', '/quarterly-research/v2');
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

    fireEvent.click(screen.getByRole('button', { name: /展开其余 4 篇研报/ }));
    expect(screen.getByText('拓展研报条目 12')).toBeInTheDocument();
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

  it('keeps the hub search input focused with caret and IME across filtering, empty results, and clear', async () => {
    render(<ResearchHubPage />);

    const searchInput = await screen.findByRole('searchbox', { name: '搜索研报或商圈' }) as HTMLInputElement;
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

    // Switch to 精选专题 tab and search for an item that only exists in 我的 AI 研报
    fireEvent.click(screen.getByRole('tab', { name: /精选专题/ }));
    searchInput.focus();
    fireEvent.change(searchInput, { target: { value: '科技总部' } });
    searchInput.setSelectionRange(2, 2);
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
