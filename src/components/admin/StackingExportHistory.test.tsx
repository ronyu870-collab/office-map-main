import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { StackingExportHistory } from './StackingExportHistory';

const building = '11111111-1111-4111-8111-111111111111';
const actor = '22222222-2222-4222-8222-222222222222';
const other = '33333333-3333-4333-8333-333333333333';
const people = [{ id: actor, name: '张小楼', auditIds: [actor, 'zhang@example.test'] }];
const fixture = vi.hoisted(() => ({ result: vi.fn(), filter: vi.fn() }));
vi.mock('@/src/services/Auth', () => ({ getSessionFast: async () => ({ session: { access_token: 'synthetic-admin' } }) }));
vi.mock('@/src/services/supabaseClient', () => ({ supabase: { from(table: string) {
  const query: Record<string, unknown> = { abortSignal: () => fixture.result(table) };
  for (const method of ['select', 'order', 'limit', 'ilike', 'eq', 'lt', 'in']) {
    query[method] = (...args: unknown[]) => { fixture.filter(table, method, ...args); return query; };
  }
  return query;
} } }));

function historyRow(id: number, actor_id = actor) {
  return { id, actor_id, recorded_at: '2026-12-25T16:30:00Z', export_format: 'xlsx' };
}
function find(name: string, person = '') {
  fireEvent.change(screen.getByRole('textbox', { name: '楼宇名称或 ID' }), { target: { value: name } });
  fireEvent.change(screen.getByLabelText('导出人'), { target: { value: person } });
  fireEvent.click(screen.getByRole('button', { name: '查询历史导出' }));
}

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ records: [], has_next: false })));
  sessionStorage.clear();
  fixture.result.mockReset();
  fixture.filter.mockClear();
});
afterEach(() => { vi.unstubAllGlobals(); });

it('keeps the building filter focused through mid-word edits and stacking export results', async () => {
  const user = userEvent.setup();
  fixture.result.mockResolvedValueOnce({ data: [{ id: building, name: '国贸大厦' }], error: null });
  vi.mocked(fetch).mockResolvedValueOnce(Response.json({ records: [historyRow(12)], has_next: false }));
  render(<StackingExportHistory />);
  const field = screen.getByRole<HTMLInputElement>('textbox', { name: '楼宇名称或 ID' });
  await user.click(field);
  await user.keyboard('国');
  expect(screen.getByRole('button', { name: '清除筛选' })).toBeVisible();
  expect(field).toHaveFocus();
  expect(field.selectionStart).toBe(1);
  await user.keyboard('厦');
  field.setSelectionRange(1, 1);
  await user.keyboard('贸大');
  expect(field).toHaveValue('国贸大厦');
  expect([field.selectionStart, field.selectionEnd]).toEqual([3, 3]);
  await user.keyboard('{Enter}');
  expect(await screen.findByText('XLSX')).toBeVisible();
  expect(fixture.filter).toHaveBeenCalledWith('buildings', 'ilike', 'name', '%国贸大厦%');
  expect(field).toHaveFocus();
  expect([field.selectionStart, field.selectionEnd]).toEqual([3, 3]);
});

it('keeps historical evidence on demand and never treats a failed query as empty history', async () => {
  render(<StackingExportHistory />);
  expect(fetch).not.toHaveBeenCalled();
  find(building);
  await screen.findByText('未查到历史导出记录。');
  expect(fetch).toHaveBeenCalledWith(`/api/stacking-plan/${building}?export_history=1`,
    expect.objectContaining({ signal: expect.any(AbortSignal) }));
  vi.mocked(fetch).mockResolvedValueOnce(Response.json({ error: '读取权限已变更' }, { status: 403 }));
  fireEvent.click(screen.getByRole('button', { name: '查询历史导出' }));
  await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('读取权限已变更'));
  expect(screen.queryByText('未查到历史导出记录。')).not.toBeInTheDocument();
});

it('按中文楼名查找并处理同名楼宇，人员筛选会继续检查后续页', async () => {
  fixture.result.mockResolvedValueOnce({ data: [
    { id: building, name: '国贸', submarket: '东区' }, { id: other, name: '国贸', submarket: '西区' },
  ], error: null });
  vi.mocked(fetch)
    .mockResolvedValueOnce(Response.json({ records: [historyRow(12, other)], has_next: true }))
    .mockResolvedValueOnce(Response.json({ records: [historyRow(11)], has_next: false }));
  render(<StackingExportHistory userOptions={people} />);
  find('国贸', '小楼');
  fireEvent.click(await screen.findByRole('button', { name: '国贸 · 东区' }));
  expect(fixture.filter).toHaveBeenCalledWith('buildings', 'ilike', 'name', '%国贸%');
  expect(await screen.findByText('11')).toBeInTheDocument();
  expect(screen.queryByText('12')).not.toBeInTheDocument();
  expect(screen.getByText('张小楼')).toBeInTheDocument();
  expect(screen.getByText('XLSX')).toBeInTheDocument();
  expect(screen.getByText(/00:30:00/)).toBeInTheDocument();
  expect(fetch).toHaveBeenLastCalledWith(`/api/stacking-plan/${building}?export_history=1&before=12`, expect.anything());
  fireEvent.click(screen.getByRole('button', { name: '清除筛选' }));
  expect(screen.queryByText('XLSX')).not.toBeInTheDocument();
  expect(screen.getByLabelText('导出人')).toHaveValue('');
});

it('下一页与上一页分别使用各自原始游标，改变条件后不残留翻页控件', async () => {
  const result = () => Response.json({ records: [historyRow(9)], has_next: true });
  vi.mocked(fetch)
    .mockResolvedValueOnce(result())
    .mockResolvedValueOnce(Response.json({ records: [historyRow(3)], has_next: false }))
    .mockResolvedValueOnce(result());
  render(<StackingExportHistory />);
  find(building);
  fireEvent.click(await screen.findByRole('button', { name: '下一页' }));
  expect(await screen.findByText('第 2 页')).toBeInTheDocument();
  expect(fetch).toHaveBeenLastCalledWith(`/api/stacking-plan/${building}?export_history=1&before=9`, expect.anything());
  expect(screen.getByRole('button', { name: '下一页' })).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: '上一页' }));
  expect(await screen.findByText('第 1 页')).toBeInTheDocument();
  expect(fetch).toHaveBeenLastCalledWith(`/api/stacking-plan/${building}?export_history=1`, expect.anything());
  fireEvent.change(screen.getByLabelText('楼宇名称或 ID'), { target: { value: '另一个楼宇' } });
  expect(screen.queryByRole('button', { name: '下一页' })).not.toBeInTheDocument();
  expect(screen.queryByText('9')).not.toBeInTheDocument();
});

it('单独按姓名查询时在统一审计服务端过滤账号和导出类型，不逐楼扫描旧专表', async () => {
  fixture.result.mockResolvedValueOnce({ data: [{
    id: 42, user_id: actor, target_name: '国贸大厦', created_at: '2026-12-25T11:00:00Z', format: 'svg',
  }], error: null });
  render(<StackingExportHistory userOptions={people} />);
  find('', '张小楼');
  expect(await screen.findByText('国贸大厦')).toBeInTheDocument();
  expect(screen.getByText('SVG')).toBeInTheDocument();
  expect(fixture.filter).toHaveBeenCalledWith('audit_logs', 'eq', 'action_type', 'STACKING_PLAN_EXPORT');
  expect(fixture.filter).toHaveBeenCalledWith('audit_logs', 'in', 'user_id', [actor, 'zhang@example.test']);
  expect(fetch).not.toHaveBeenCalled();
});

it('未匹配人员、错误 JSON 和返回不完整均不会显示虚假空结果', async () => {
  render(<StackingExportHistory />);
  find(building, '无此人');
  expect(screen.getByRole('alert')).toHaveTextContent('未匹配到导出人');
  expect(fetch).not.toHaveBeenCalled();
  vi.mocked(fetch)
    .mockResolvedValueOnce(new Response('<html>Oops</html>'))
    .mockResolvedValueOnce(Response.json({ records: [] }));
  find(building);
  expect(await screen.findByRole('alert')).toHaveTextContent('无法读取叠楼导出记录');
  fireEvent.click(screen.getByRole('button', { name: '查询历史导出' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('返回不完整');
  expect(screen.queryByText('未查到历史导出记录。')).not.toBeInTheDocument();
});
