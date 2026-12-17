import { fireEvent, render, screen, within } from '@testing-library/react';
import type { UIMessage } from 'ai';
import { expect, it, vi } from 'vitest';
import { PitchHandoffProvider } from '@/src/components/pitch-shared/PitchHandoffLink';
import { MessageContent, ResultTable } from './MessageContent';
import type { ToolOutputPayload, ToolTablePayload } from './types';
import styles from './workspace.module.css';

vi.mock('@/src/lib/system-config/client', async () => {
  const { permissionFixture } = await import('@/src/lib/permissions/testing');
  return { usePermissionContext: () => ({ ...permissionFixture('admin', true), isImpersonating: false }) };
});

const names = ['京东南商务中心', '中央商务广场'];
const ids = ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222'];
const table: ToolTablePayload = {
  id: 'compare_buildings',
  columns: [
    { key: 'name', label: '楼宇', unit: null },
    { key: 'rent', label: '净有效租金', unit: 'CNY/m2/month' },
    { key: 'management', label: '物业费', unit: 'CNY/m2/month' },
    { key: 'vacancy', label: '空置率', unit: 'ratio' },
  ],
  rows: names.map((value, i) => ({ entityId: ids[i], cells: { name: { kind: 'text', value, sourceIds: [] } } })),
};

it('选择列和楼名列一起固定，指标保持可横向滚动', () => {
  const onSelectedIdsChange = vi.fn();
  const { rerender } = render(<ResultTable table={table} title="行情对比" buildingIds={ids} onSelectedIdsChange={onSelectedIdsChange} />);
  const region = screen.getByRole('region', { name: '行情对比数据表' });
  const [selection, name, rent] = within(region).getAllByRole('columnheader');
  const checkbox = within(region).getByRole('checkbox', { name: `选择 ${names[0]}` });
  const building = within(region).getByRole('link', { name: names[0] });
  expect(region).toHaveClass(styles.withSelection);
  expect(selection).toHaveClass(styles.checkboxCol);
  expect(checkbox.closest('td')).toHaveClass(styles.checkboxCol);
  expect(name).toHaveClass(styles.stickyCol);
  expect(building.closest('td')).toHaveClass(styles.stickyCol);
  expect(rent).not.toHaveClass(styles.stickyCol);
  fireEvent.click(checkbox);
  expect(onSelectedIdsChange).toHaveBeenCalledWith([ids[0]]);

  rerender(<ResultTable table={table} title="行情对比" />);
  expect(region).not.toHaveClass(styles.withSelection);
  expect(within(region).queryByRole('checkbox')).not.toBeInTheDocument();
  expect(within(region).getAllByRole('columnheader')[0]).toHaveClass(styles.stickyCol);
});

it('导出版本仅在存在内部差异时显示，快捷复制与点赞直接展示于操作条', () => {
  const output: ToolOutputPayload = {
    status: 'ok', modelAllowed: true, clientExportable: false,
    evidence: [{ evidenceId: 'ev1-' + 'a'.repeat(64), digest: 'b'.repeat(64), sourceVersion: 'fixture', period: null, quality: {} }],
    exportableRows: ids, table,
  };
  const message: UIMessage = {
    id: 'reply', role: 'assistant', parts: [
      { type: 'text', text: '建议对比两栋楼的租赁成本。' },
      { type: 'dynamic-tool', toolName: 'compare_buildings', toolCallId: 'compare',
        state: 'output-available', input: {}, output },
    ],
  };
  render(<PitchHandoffProvider>
    <MessageContent message={message} conversationId={ids[0]} streaming={false} confirmed
      onAccessError={() => false} revokedDocuments={new Set()} revokeDocument={vi.fn()} />
  </PitchHandoffProvider>);

  expect(screen.getByRole('button', { name: '复制' })).toBeEnabled();
  expect(screen.getByRole('button', { name: '有用' })).toBeVisible();
  expect(screen.getByRole('button', { name: '有误' })).toBeVisible();
  const actions = within(screen.getByRole('group', { name: '交付回答' }));
  const version = actions.getByRole('combobox', { name: '导出版本' });
  const excel = actions.getByRole('button', { name: '导出商业 Excel' });
  const pdf = actions.getByRole('button', { name: '导出精美 PDF 简报' });
  expect(version).toHaveValue('client');
  expect(actions.getByRole('link', { name: '一键带入 PPT Studio 做提案' })).toBeVisible();
  expect(excel).toBeDisabled();
  expect(pdf).toBeDisabled();
  fireEvent.change(version, { target: { value: 'internal' } });
  expect(excel).toBeEnabled();
  expect(pdf).toBeEnabled();
});

it('正文完整连贯在前、底表默认折叠、过滤工程列与空行、隐藏多余空记录且导出自动绑定主结果', () => {
  const ev = { evidenceId: 'ev1-' + 'a'.repeat(64), digest: 'b'.repeat(64), sourceVersion: 'fixture', period: null, quality: {} };
  const marketTable: ToolTablePayload = {
    id: 'query_market_metrics',
    columns: [
      { key: 'name', label: '子市场', unit: null },
      { key: 'rent', label: '净有效租金', unit: 'CNY/m2/month' },
      { key: 'usedCount', label: '实际参与', unit: 'building_count' },
      { key: 'denominator', label: '有效面积分母', unit: 'm2' },
      { key: 'coverage', label: '候选覆盖', unit: null },
    ],
    rows: [
      {
        entityId: 'cbd',
        cells: {
          name: { kind: 'text', value: 'CBD', sourceIds: [] },
          rent: { kind: 'number', value: { numeric: 239.1, exact: { numerator: '2391', denominator: '10' } }, sourceIds: [] },
          usedCount: { kind: 'number', value: { numeric: 23, exact: { numerator: '23', denominator: '1' } }, sourceIds: [] },
          denominator: { kind: 'number', value: { numeric: 2050500, exact: { numerator: '2050500', denominator: '1' } }, sourceIds: [] },
          coverage: { kind: 'text', value: '候选 48; 缺失 25', sourceIds: [] },
        },
      },
      {
        entityId: 'sanyuanqiao',
        cells: {
          name: { kind: 'text', value: '三元桥', sourceIds: [] },
          rent: { kind: 'unknown', state: 'missing', reason: 'no_valid_sample', sourceIds: [] },
          usedCount: { kind: 'number', value: { numeric: 0, exact: { numerator: '0', denominator: '1' } }, sourceIds: [] },
          denominator: { kind: 'number', value: { numeric: 0, exact: { numerator: '0', denominator: '1' } }, sourceIds: [] },
          coverage: { kind: 'text', value: '候选 0; 缺失 0', sourceIds: [] },
        },
      },
    ],
  };
  const supplyTable: ToolTablePayload = {
    id: 'query_future_supply',
    columns: [
      { key: 'name', label: '供应项目', unit: null },
      { key: 'status', label: '目录状态', unit: null },
      { key: 'linkedBuilding', label: '已关联楼宇编号', unit: null },
    ],
    rows: [
      {
        entityId: 'proj-1',
        cells: {
          name: { kind: 'text', value: 'Z7地块', sourceIds: [] },
          status: { kind: 'text', value: 'future', sourceIds: [] },
          linkedBuilding: { kind: 'text', value: 'd0c12894-f9b4-4000-8000-000000000001', sourceIds: [] },
        },
      },
    ],
  };
  const message: UIMessage = {
    id: 'reply-clean',
    role: 'assistant',
    parts: [
      { type: 'text', text: '## 核心结论\nCBD 甲级写字楼净有效租金约 239.1 元/㎡/月。\n\n## 下一步建议\n建议优先核对目标楼宇实盘报价。' },
      { type: 'dynamic-tool', toolName: 'query_market_metrics', toolCallId: 'metrics', state: 'output-available', input: {},
        output: { status: 'ok', modelAllowed: true, clientExportable: true, evidence: [ev], exportableRows: ['cbd'], table: marketTable } },
      { type: 'dynamic-tool', toolName: 'query_future_supply', toolCallId: 'supply', state: 'output-available', input: {},
        output: { status: 'ok', modelAllowed: true, clientExportable: false, evidence: [ev], exportableRows: ['proj-1'], table: supplyTable } },
      { type: 'dynamic-tool', toolName: 'get_building_assets', toolCallId: 'assets-empty', state: 'output-available', input: {},
        output: { status: 'no_data', modelAllowed: true, evidence: [] } },
    ],
  };
  render(<PitchHandoffProvider>
    <MessageContent message={message} conversationId={ids[0]} streaming={false}
      onAccessError={() => false} revokedDocuments={new Set()} revokeDocument={vi.fn()} />
  </PitchHandoffProvider>);

  // Complete prose is rendered continuously before the collapsed data drawer
  expect(screen.getByText('CBD 甲级写字楼净有效租金约 239.1 元/㎡/月。')).toBeVisible();
  expect(screen.getByText('建议优先核对目标楼宇实盘报价。')).toBeVisible();
  expect(screen.queryByText('暂无匹配记录。')).not.toBeInTheDocument();

  // Bottom export buttons stay enabled in client edition (bound to market metrics, not trailing non-exportable supply)
  // And since the active export target has no client-vs-internal difference, the edition selector stays hidden
  const actions = within(screen.getByRole('group', { name: '交付回答' }));
  expect(actions.queryByRole('combobox', { name: '导出版本' })).not.toBeInTheDocument();
  expect(actions.getByRole('button', { name: '导出商业 Excel' })).toBeEnabled();
  expect(actions.getByRole('button', { name: '导出精美 PDF 简报' })).toBeEnabled();

  // Opening the pill drawer reveals clean business columns without engineering noise or 0-sample ghost rows
  const dataPill = screen.getByRole('button', { name: /支撑数据\s*2/ });
  expect(dataPill).toHaveAttribute('aria-expanded', 'false');
  fireEvent.click(dataPill);
  expect(dataPill).toHaveAttribute('aria-expanded', 'true');
  const marketRegion = screen.getByRole('region', { name: '季度行情数据表' });
  expect(within(marketRegion).getByText('CBD')).toBeVisible();
  expect(within(marketRegion).queryByText('三元桥')).not.toBeInTheDocument();
  expect(within(marketRegion).queryByText('候选覆盖')).not.toBeInTheDocument();
  expect(within(marketRegion).queryByText('有效面积分母')).not.toBeInTheDocument();

  // Switching to future supply tab hides UUID linkedBuilding and raw status columns
  fireEvent.click(screen.getByRole('tab', { name: /未来办公供应/ }));
  const supplyRegion = screen.getByRole('region', { name: '未来办公供应数据表' });
  expect(within(supplyRegion).getByText('Z7地块')).toBeVisible();
  expect(within(supplyRegion).queryByText('已关联楼宇编号')).not.toBeInTheDocument();
  expect(within(supplyRegion).queryByText('目录状态')).not.toBeInTheDocument();
});

it('隐藏多余的实体识别废表，且受控附表不会破坏正文优先与支撑表折叠', () => {
  const ev = { evidenceId: 'ev1-' + 'c'.repeat(64), digest: 'd'.repeat(64), sourceVersion: 'fixture', period: null, quality: {} };
  const entityTable: ToolTablePayload = {
    id: 'entities',
    columns: [{ key: 'name', label: '名称', unit: null }, { key: 'submarket', label: '子市场', unit: null }],
    rows: [{ entityId: ids[0], cells: { name: { kind: 'text', value: '浦项中心', sourceIds: [] }, submarket: { kind: 'text', value: '望京-酒仙桥', sourceIds: [] } } }],
  };
  const deliveryTable: ToolTablePayload = {
    id: 'query_building_dossier',
    columns: [{ key: 'name', label: '楼宇', unit: null }, { key: 'metro', label: '地铁交通（楼书）', unit: null }],
    rows: [{ entityId: ids[0], cells: { name: { kind: 'text', value: '浦项中心', sourceIds: [] }, metro: { kind: 'text', value: '地铁14号线望京站', sourceIds: [] } } }],
  };
  const message: UIMessage = {
    id: 'reply-hide-entities',
    role: 'assistant',
    parts: [
      { type: 'text', text: '## 核心结论\n优先推荐浦项中心、诺金写字楼和首开广场 〔楼宇目录与季度指标〕。' },
      { type: 'dynamic-tool', toolName: 'search_buildings', toolCallId: 'search', state: 'output-available', input: {},
        output: { status: 'ok', modelAllowed: true, clientExportable: true, evidence: [ev], exportableRows: ids, table } },
      { type: 'dynamic-tool', toolName: 'building_delivery', toolCallId: 'delivery', state: 'output-available', input: {},
        output: { status: 'ok', modelAllowed: false, clientExportable: false, evidence: [ev], exportableRows: [ids[0]], table: deliveryTable } },
      { type: 'dynamic-tool', toolName: 'resolve_entities', toolCallId: 'resolve-1', state: 'output-available', input: {},
        output: { status: 'ok', modelAllowed: true, clientExportable: false, evidence: [ev], table: entityTable } },
    ],
  };
  render(<PitchHandoffProvider>
    <MessageContent message={message} conversationId={ids[0]} streaming={false}
      onAccessError={() => false} revokedDocuments={new Set()} revokeDocument={vi.fn()} />
  </PitchHandoffProvider>);

  expect(screen.getByText('优先推荐浦项中心、诺金写字楼和首开广场。')).toBeVisible();
  expect(screen.queryByText(/〔楼宇目录与季度指标〕/)).not.toBeInTheDocument();
  // Pill drawer stays collapsed with only 2 supporting tables (search + delivery), hiding resolve_entities
  const dataPill = screen.getByRole('button', { name: /支撑数据\s*2/ });
  expect(dataPill).toBeVisible();
  expect(dataPill).toHaveAttribute('aria-expanded', 'false');
  fireEvent.click(dataPill);
  expect(screen.queryByRole('tab', { name: /实体识别/ })).not.toBeInTheDocument();
  expect(screen.getByRole('tab', { name: /楼宇筛选/ })).toBeVisible();
  expect(screen.getByRole('tab', { name: /交付条件/ })).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: '收起' }));
  expect(dataPill).toHaveAttribute('aria-expanded', 'false');
});
