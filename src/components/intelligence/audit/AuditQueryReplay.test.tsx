import * as React from 'react';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { buildListResult } from '@/src/lib/intelligence/query/result';
import { resultViewSchema } from '@/src/lib/intelligence/query/presentation';
import { fixture } from '@/src/lib/intelligence/query/__tests__/fixtures';
import { AuditQueryDataTable } from './AuditQueryDataTable';
import { AuditQueryReplay } from './AuditQueryReplay';

const result = () => resultViewSchema.parse(buildListResult(fixture(), ['height', 'netEffectiveRent']));
it('restores a server-validated numeric filter and sort without losing the full result', () => {
  const value = result();
  value.parameters.agentTableView = { version: 'result-table-view/1', sort: { key: 'height', direction: 'desc' },
    filters: [{ key: 'height', operator: 'gte', value: '200' }], page: 0 };
  render(<AuditQueryDataTable result={value} onSource={vi.fn()} />);
  expect(screen.getByRole('table').textContent).toContain('A座');
  expect(screen.getByRole('table').textContent).not.toContain('B座');
  expect(value.table.rows).toHaveLength(4);
});
it('removes one bound without discarding the other bound on the same field', () => {
  const value = result();
  value.parameters.agentTableView = { version: 'result-table-view/1', sort: null,
    filters: [{ key: 'height', operator: 'gte', value: '200' }, { key: 'height', operator: 'lte', value: '220' }], page: 0 };
  render(<AuditQueryDataTable result={value} onSource={vi.fn()} />);
  fireEvent.click(screen.getByRole('button', { name: '移除筛选：建筑高度 ≥ 200 米' }));
  expect(screen.getByRole('button', { name: '移除筛选：建筑高度 ≤ 220 米' })).toBeVisible();
  expect(screen.getByRole('table')).toHaveTextContent('A座');
  expect(screen.getByRole('table')).toHaveTextContent('B座');
  fireEvent.click(screen.getByRole('button', { name: '移除筛选：建筑高度 ≤ 220 米' }));
  expect(screen.getByRole('table').querySelectorAll('tbody tr')).toHaveLength(4);
});
beforeEach(() => { vi.resetAllMocks(); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
it('continues search through result updates, middle edits, empty results and IME without losing focus or selection', async () => {
  const user = userEvent.setup();
  render(<AuditQueryDataTable result={result()} onSource={vi.fn()} />);
  const input = screen.getByRole('searchbox', { name: '搜索本次结果' });
  await user.click(input); await user.type(input, 'A');
  expect(screen.getByRole('table')).toHaveTextContent('A座');
  expect(screen.getByRole('table')).not.toHaveTextContent('B座');
  await user.type(input, '座'); expect(input).toHaveValue('A座'); expect(input).toHaveFocus();
  (input as HTMLInputElement).setSelectionRange(1, 1); await user.keyboard('X');
  expect(input).toHaveValue('AX座'); expect(input).toHaveFocus();
  expect((input as HTMLInputElement).selectionStart).toBe(2);
  expect(screen.getByRole('table')).toHaveTextContent('没有匹配的记录');
  await user.clear(input); fireEvent.compositionStart(input); await user.type(input, 'B'); fireEvent.compositionEnd(input);
  await user.type(input, '座'); expect(input).toHaveValue('B座'); expect(input).toHaveFocus();
  expect(screen.getByRole('table')).toHaveTextContent('B座'); await user.clear(input);
  expect(screen.getByRole('table').querySelectorAll('tbody tr')).toHaveLength(4);
});
it('sorts actual values, keeps unknowns last, changes columns and selects across filters without mutating the snapshot', async () => {
  const value = result(), original = JSON.stringify(value);
  render(<AuditQueryDataTable result={value} onSource={vi.fn()} />);
  fireEvent.click(screen.getByRole('button', { name: '建筑高度（米）' }));
  const table = screen.getByRole('table');
  expect(table.querySelectorAll('tbody tr')[0]).toHaveTextContent('B座');
  expect(table.querySelectorAll('tbody tr')[3]).toHaveTextContent('D座');
  fireEvent.click(screen.getByRole('checkbox', { name: '选择B座' }));
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'A座' } });
  fireEvent.click(screen.getByRole('checkbox', { name: '全选筛选结果' }));
  expect(screen.getByRole('status')).toHaveTextContent('已选 2 条');
  fireEvent.click(screen.getByText('显示字段'));
  fireEvent.click(screen.getByRole('checkbox', { name: '建筑高度' }));
  expect(within(table).queryByRole('columnheader', { name: /建筑高度/ })).toBeNull();
  expect(JSON.stringify(value)).toBe(original);
});
function classified() {
  const raw = resultViewSchema.parse(buildListResult(fixture(), ['height']));
  return resultViewSchema.parse({ ...raw, table: { ...raw.table, columns: [...raw.table.columns, { key: 'submarket', label: '子市场', unit: null }, { key: 'grade', label: '等级', unit: null }],
    rows: raw.table.rows.map((row, i) => ({ ...row, cells: { ...row.cells, submarket: { kind: 'text', value: i < 3 ? 'CBD' : '望京', sourceIds: [] }, grade: { kind: 'text', value: i % 2 ? 'B' : 'A', sourceIds: [] } } })) } });
}
it('combines returned categories, explains outside selections, restores original sort and removes one filter', () => {
  const value = classified(), original = JSON.stringify(value);
  render(<AuditQueryDataTable result={value} onSource={vi.fn()} />);
  fireEvent.click(screen.getByRole('checkbox', { name: '选择B座' }));
  fireEvent.click(screen.getByText('筛选'));
  fireEvent.change(screen.getByRole('combobox', { name: '筛选子市场' }), { target: { value: 'CBD' } });
  fireEvent.change(screen.getByRole('combobox', { name: '筛选等级' }), { target: { value: '甲级' } });
  expect(screen.getByRole('table').querySelectorAll('tbody tr')).toHaveLength(2);
  expect(screen.getByRole('status')).toHaveTextContent('筛选外 1 条');
  fireEvent.click(screen.getByRole('button', { name: '建筑高度（米）' }));
  fireEvent.click(screen.getByRole('button', { name: '建筑高度（米）' }));
  fireEvent.click(screen.getByRole('button', { name: '恢复原始顺序' }));
  expect(screen.getByRole('columnheader', { name: '建筑高度（米）' })).toHaveAttribute('aria-sort', 'none');
  fireEvent.click(screen.getByRole('button', { name: '移除筛选：甲级' }));
  expect(screen.getByRole('table').querySelectorAll('tbody tr')).toHaveLength(3);
  expect(screen.getByRole('checkbox', { name: '选择B座' })).toBeChecked();
  expect(JSON.stringify(value)).toBe(original);
});

it('replays a stored table and source details without network requests or delivery actions', () => {
  const network = vi.fn();
  vi.stubGlobal('fetch', network);
  render(<AuditQueryReplay result={result()} />);
  expect(screen.getByRole('region', { name: '查询结果' })).toBeVisible();
  const source = screen.getByRole('button', { name: /查看来源：.*A座/ });
  fireEvent.click(source);
  expect(screen.getByRole('region', { name: '来源详情' })).toHaveTextContent('A座');
  fireEvent.click(screen.getByRole('button', { name: '关闭来源' }));
  expect(source).toHaveFocus();
  expect(screen.queryByRole('button', { name: /导出|下载|发送/ })).toBeNull();
  expect(network).not.toHaveBeenCalled();
});
