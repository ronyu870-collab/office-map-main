import { cleanup, fireEvent, render, screen } from '@testing-library/react';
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

beforeEach(() => {
  ctx.status = 'authenticated';
  activeHubFixture = hubAdminFixture;
  fetcher.mockReset().mockImplementation(async (input: string) => {
    const payload = input.includes('/api/research/ai/') ? aiReportFixture : activeHubFixture;
    return new Response(JSON.stringify({ payload }), {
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

describe('Stage 4: Unified Research Hub & AI Dynamic Web Report', () => {
  it('renders ResearchHubPage with all 3 flagship cards, filters AI reports, and exposes quick submarket links', async () => {
    render(<ResearchHubPage />);

    expect(await screen.findByRole('heading', { name: '北京商业地产研究出版与智能研报' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /进入 V2 旗舰研报/ })).toHaveAttribute('href', '/quarterly-research/v2');
    expect(screen.getByRole('link', { name: /阅读新版数字杂志/ })).toHaveAttribute('href', '/occupier-insights/v2');
    expect(screen.getByRole('link', { name: /进入 16 区市场图鉴/ })).toHaveAttribute('href', '/research/submarkets');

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

    expect(await screen.findByText('仅限管理员访问')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /进入 V2 旗舰研报/ })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: /进入 16 区市场图鉴/ })).toBeInTheDocument();
  });

  it('renders AiWebReportPage with adaptive chart, view toggle, building dossier links, V2 evidence drawer, and Pitch handoff', async () => {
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
    expect(screen.getByText('动态构图：区域对比图鉴')).toBeInTheDocument();
    expect(screen.getByText('V2 证据包已核验')).toBeInTheDocument();

    // Building dossier deep links from both table and entity card
    const dossierLink = screen.getByRole('link', { name: /打开资产研究档案/ });
    expect(dossierLink).toHaveAttribute('href', `/research/buildings/${BUILDING_ID}`);

    // Pitch handoff preserves exact building UUIDs
    const pitchLink = screen.getByRole('link', { name: '移交至 Pitch Studio' });
    const handoff = readPitchHandoff(new URL(pitchLink.getAttribute('href')!, window.location.origin).hash);
    expect(handoff).toEqual({ source: { kind: 'buildings', buildingIds: [BUILDING_ID] } });

    // Toggle to table-only mode
    fireEvent.click(screen.getByRole('button', { name: '仅看全量表' }));
    expect(screen.queryByText('核心商务区')).not.toBeInTheDocument();
    expect(screen.getByRole('table')).toBeInTheDocument();

    // Expand V2 evidence provenance appendix
    fireEvent.click(screen.getByRole('button', { name: /展开证据来源与摘要校验/ }));
    expect(screen.getByText(/SHA-256 验真通过/)).toBeInTheDocument();
    expect(screen.getByText(/CBD 最新季度楼宇指标汇总/)).toBeInTheDocument();

    // Copy Markdown brief
    fireEvent.click(screen.getByRole('button', { name: '复制 Markdown 简报' }));
    expect(await screen.findByRole('button', { name: '已复制证据简报 ✓' })).toBeInTheDocument();
    expect(writeText).toHaveBeenCalledTimes(1);
    expect(writeText.mock.calls[0][0]).toContain('ep1-aistage41234567890');
  });
});
