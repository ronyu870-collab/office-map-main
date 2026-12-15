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

it('导出版本与四个动作同组，切换版本继续遵循可导出范围', () => {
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
    <MessageContent message={message} conversationId={ids[0]} streaming={false}
      onAccessError={() => false} revokedDocuments={new Set()} revokeDocument={vi.fn()} />
  </PitchHandoffProvider>);

  const actions = within(screen.getByRole('group', { name: '交付回答' }));
  const version = actions.getByRole('combobox', { name: '导出版本' });
  const excel = actions.getByRole('button', { name: '导出商业 Excel' });
  const pdf = actions.getByRole('button', { name: '导出精美 PDF 简报' });
  expect(version).toHaveValue('client');
  expect(actions.getByRole('button', { name: '复制发客户' })).toBeEnabled();
  expect(actions.getByRole('link', { name: '一键带入 PPT Studio 做提案' })).toBeVisible();
  expect(excel).toBeDisabled();
  expect(pdf).toBeDisabled();
  fireEvent.change(version, { target: { value: 'internal' } });
  expect(excel).toBeEnabled();
  expect(pdf).toBeEnabled();
});
