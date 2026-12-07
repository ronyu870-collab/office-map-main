import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PitchHandoffProvider, readPitchHandoff } from '@/src/components/pitch/PitchHandoffLink';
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

  it('renders ResearchHubPage with all 3 flagship cards, filters AI reports, and exposes quick submarket links', async () => {
    render(<ResearchHubPage />);

    expect(await screen.findByRole('heading', { name: '北京写字楼市场季度研究', level: 1 })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /阅读本期季报/ })).toHaveAttribute('href', '/quarterly-research/v2');
    expect(screen.getByRole('link', { name: /阅读企业洞察/ })).toHaveAttribute('href', '/occupier-insights/v2');
    expect(screen.getByRole('link', { name: /查看子市场图鉴/ })).toHaveAttribute('href', '/research/submarkets');

    fireEvent.click(screen.getByRole('button', { name: '打开报告目录' }));
    const drawer = screen.getByRole('dialog', { name: '报告目录' });
    expect(within(drawer).getByRole('link', { name: '返回首页' })).toHaveAttribute('href', '/');
    expect(within(drawer).getByRole('link', { name: '打开研究资料库' })).toHaveAttribute('href', '/oss');
    fireEvent.click(within(drawer).getByRole('button', { name: '关闭目录' }));

    // All 3 AI items visible initially
    expect(screen.getByText('CBD 与望京-酒仙桥核心指标对标')).toBeInTheDocument();
    expect(screen.getByText('北京未来办公供应区域与时间结构')).toBeInTheDocument();
    expect(screen.getByText('科技总部 5,000 ㎡ 选址建议')).toBeInTheDocument();

    // Filter to supply_outlook
    fireEvent.click(screen.getByRole('button', { name: '供应预测' }));
    expect(screen.getByText('北京未来办公供应区域与时间结构')).toBeInTheDocument();
    expect(screen.queryByText('CBD 与望京-酒仙桥核心指标对标')).not.toBeInTheDocument();

    // Filter to user's own V2 conversations
    fireEvent.click(screen.getByRole('button', { name: /我的会话/ }));
    expect(screen.getByText('科技总部 5,000 ㎡ 选址建议')).toBeInTheDocument();

    // Quick submarket link
    expect(screen.getByRole('link', { name: /望京-酒仙桥/ })).toHaveAttribute(
      'href',
      '/research/submarkets?submarket=%E6%9C%9B%E4%BA%AC-%E9%85%92%E4%BB%99%E6%A1%A5',
    );
  });

  it('honestly gates the quarterly flagship card for non-admin users on ResearchHubPage', async () => {
    activeHubFixture = {
      ...hubAdminFixture,
      userRole: 'viewer',
      canAccessQuarterly: false,
    };

    render(<ResearchHubPage />);

    expect(await screen.findByRole('link', { name: /阅读企业洞察/ })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /阅读本期季报/ })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: /查看子市场图鉴/ })).toBeInTheDocument();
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
