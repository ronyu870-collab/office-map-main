import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { AiWebReportPayload } from '@/src/lib/research-studio/aiReportTypes';
import { ColliersAiClientError } from '@/src/features/colliers-ai/client/api';
import { AiWebReportPage } from './AiWebReportPage';
import styles from './aiReport.module.css';

const api = vi.hoisted(() => ({ excel: vi.fn(), png: vi.fn() }));
vi.mock('@/src/features/colliers-ai/client/api', async original => ({
  ...await original<typeof import('@/src/features/colliers-ai/client/api')>(),
  downloadEvidenceExcel: api.excel, downloadEvidenceChartPng: api.png,
}));
vi.mock('@/src/components/SessionProvider', () => ({ useAppSession: () => ({
  status: 'authenticated', session: { user: { id: 'user' }, role: 'admin', sessionId: 'session', session: { access_token: 'fixture' } },
}) }));
vi.mock('@/src/contexts/ImpersonationContext', () => ({ useImpersonation: () => ({}) }));
vi.mock('@/src/components/pitch-shared/PitchHandoffLink', () => ({ usePitchHandoffEnabled: () => false }));
vi.mock('@/src/lib/research-studio/contract', () => ({ trackReportDisplayed: vi.fn(), trackReportInteraction: vi.fn() }));
vi.mock('@/src/features/colliers-ai/client/ColliersAiChart', () => ({
  ColliersAiChart: ({ onDownloadPng }: { onDownloadPng?: (index: number, signal: AbortSignal) => Promise<void> }) =>
    <figure aria-label="图表夹具">{onDownloadPng && <button type="button" onClick={() => void onDownloadPng(1, new AbortController().signal)}>下载图片</button>}</figure>,
}));

afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.resetAllMocks(); });

const base: AiWebReportPayload = {
  id: 'report', sourceKind: 'v2_conversation', composition: 'asset_comparison', compositionLabel: '比较',
  question: '比较楼宇', headline: '项目比较', executiveSummary: '比较结果', generatedAt: '2026-12-04T00:00:00Z',
  dataVersion: '1', keyMetrics: [], sections: [], citedBuildings: [], pitchTarget: null, limitations: [],
  evidence: { version: 'evidence-package/1', packageId: 'fixture', digest: 'fixture', verified: true,
    itemCount: 1, sources: [{ id: 'source', table: 'fixture', label: '查询资料', period: null }] },
  chart: { kind: 'asset_rank', title: '各轮问答的引用来源', primaryLabel: '引用来源', primaryUnit: '组',
    items: [{ label: '第 1 轮', primaryValue: 1 }] },
  table: { title: '问答引用来源', columns: [], rows: [] },
};

it('prioritizes the brochure matrix and reuses authorized report Excel and PNG actions', async () => {
  const reference = { evidenceId: 'evidence-id', digest: 'digest' };
  const payload: AiWebReportPayload = { ...base, richVisuals: [
    { id: 'brochure', turnIndex: 0, toolName: 'compare_brochure_clauses', label: '楼书条款对比',
      matrix: { topics: [{ id: 'height', label: '净高' }], buildings: [{ buildingId: 'building', buildingName: '合成大厦', clauses: [] }] },
      exportReference: reference, clientExportable: true },
    { id: 'market', turnIndex: 1, toolName: 'query_market_metrics', label: '季度行情',
      chart: { version: 'result-chart/1', resultId: 'chart', tableId: 'a', request: { kind: 'bar', field: 'rent' },
        kind: 'bar', title: '租金对比', xLabel: '楼宇', yLabel: '租金', xUnit: null, yUnit: 'CNY/m2/month', points: [],
        summary: [], limitations: [], renderedCount: 0, unknownCount: 0, connectNulls: false, zeroBaseline: true },
      exportReference: reference, clientExportable: false },
  ] };
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ payload })));
  api.excel.mockRejectedValueOnce(new ColliersAiClientError('denied', 403, 'FORBIDDEN'))
    .mockRejectedValueOnce(new ColliersAiClientError('changed', 409, 'CONFLICT'));
  api.png.mockResolvedValue(undefined);
  render(<AiWebReportPage reportId={base.id} />);
  const reportTabs = within(await screen.findByRole('tablist', { name: '研报数据视图' }));
  expect(reportTabs.getByRole('tab', { name: '楼书条款对比' })).toHaveAttribute('aria-selected', 'true');
  expect(screen.getByRole('table', { name: '楼书条款对比' })).toHaveTextContent('合成大厦');
  fireEvent.click(screen.getByRole('button', { name: '客户版 Excel' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('当前账号没有导出权限');
  expect(api.excel).toHaveBeenCalledWith(base.id, reference, expect.any(AbortSignal), 'client', true);
  fireEvent.click(reportTabs.getByRole('tab', { name: '季度行情' }));
  expect(screen.queryByRole('button', { name: '客户版 Excel' })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: '内部版 Excel' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('来源数据已变化');
  fireEvent.click(screen.getByRole('button', { name: '下载图片' }));
  expect(api.png).toHaveBeenCalledWith(base.id, reference, 1, expect.any(AbortSignal), true);
});

it('retains the citation figure for older saved conversations', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ payload: base })));
  render(<AiWebReportPage reportId={base.id} />);
  expect(await screen.findByRole('heading', { name: '各轮问答的引用来源' })).toBeVisible();
  expect(screen.queryByRole('tablist', { name: '研报数据视图' })).not.toBeInTheDocument();
});

function buildingTable(count: number) {
  return {
    id: 'buildings',
    columns: [{ key: 'name', label: '楼宇', unit: null }, { key: 'area', label: '面积', unit: 'm2' }],
    rows: Array.from({ length: count }, (_, index) => {
      const area = index + 1;
      return { entityId: String(area), cells: {
        name: { kind: 'text' as const, value: `楼宇 ${area}`, sourceIds: [] },
        area: { kind: 'number' as const, value: { numeric: area, exact: { numerator: String(area), denominator: '1' } }, sourceIds: [] },
      } };
    }),
  };
}

it('keeps a read-only matrix, chart and table together in the screen-only print boundary', async () => {
  const payload: AiWebReportPayload = { ...base, richVisuals: [{
    id: 'read-only', turnIndex: 0, toolName: 'compare_brochure_clauses', label: '室内条件',
    matrix: { topics: [{ id: 'height', label: '净高' }], buildings: [{ buildingId: 'id', buildingName: '楼书样本', clauses: [] }] },
    chart: { version: 'result-chart/1', resultId: 'chart', tableId: 'buildings', request: { kind: 'bar', field: 'area' },
      kind: 'bar', title: '面积比较', xLabel: '楼宇', yLabel: '面积', xUnit: null, yUnit: 'm2', points: [],
      summary: [], limitations: [], renderedCount: 0, unknownCount: 0, connectNulls: false, zeroBaseline: true },
    table: buildingTable(1),
  }] };
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ payload })));
  render(<AiWebReportPage reportId={base.id} />);
  const matrix = await screen.findByText('楼书样本');
  const boundary = matrix.closest(`.${styles.screenOnly}`);
  expect(boundary).toContainElement(screen.getByRole('figure', { name: '图表夹具' }));
  expect(boundary).toContainElement(screen.getByText('楼宇 1'));
  const notice = screen.getByText('依据当前导出权限仅限屏幕查阅，不随打印或 PDF 输出');
  expect(notice).toHaveClass(styles.printOnly);
  expect(notice).toHaveAttribute('hidden');
  expect(boundary).not.toContainElement(notice);
  expect(screen.queryByRole('button', { name: '内部版 Excel' })).not.toBeInTheDocument();
});

it('prints every authorized row with formatted cells and units while the screen table stays paginated', async () => {
  const payload: AiWebReportPayload = { ...base, richVisuals: [{
    id: 'exportable', turnIndex: 0, toolName: 'search_buildings', label: '楼宇筛选',
    table: buildingTable(23), exportReference: { evidenceId: 'evidence', digest: 'digest' },
  }] };
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ payload })));
  render(<AiWebReportPage reportId={base.id} />);
  const interactive = await screen.findByRole('table', { name: '楼宇筛选' });
  expect(interactive.closest(`.${styles.screenOnly}`)).not.toBeNull();
  expect(within(interactive).getAllByRole('row')).toHaveLength(21);
  const last = screen.getByText('楼宇 23');
  const printTable = last.closest('table')!;
  expect(printTable.closest(`.${styles.printOnly}[hidden]`)).not.toBeNull();
  expect(printTable.tBodies[0].rows).toHaveLength(23);
  expect(within(printTable).getByText('面积（㎡）')).toBeInTheDocument();
  expect(last.closest('tr')?.lastElementChild).toHaveTextContent(/^23$/);
});
