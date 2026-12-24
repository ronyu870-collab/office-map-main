import * as React from 'react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Backfill } from './Backfill';
import { changes, fill, paste, prev, type Building } from './model';
import { buildWorkbook, importBook } from './workbook';

const rpc = vi.hoisted(() => vi.fn());
vi.mock('@/src/services/supabaseClient', () => ({ supabase: { rpc } }));

const source: Building = {
  id: 'b1',
  name: '测试楼',
  category: 'GradeA',
  area: '金融街',
  assignee: '本季同事',
  management: null,
  owner: null,
  total: 1000,
  submission: null,
  reference: null,
  values: { qQuote: 300, qProp: 0, qFace: 360, qFree: 3, qVacArea: null },
};
const active = { year: 2027, quarter: 1 };
afterEach(() => {
  cleanup();
  sessionStorage.clear();
  rpc.mockReset();
});

it('handles year rollover and only fills blanks, including zero values', () => {
  expect(prev(active)).toEqual({ year: 2026, quarter: 4 });
  const result = paste([source], 0, 'qQuote', '1\t2\t3\t4\t0', {});
  expect(result.count).toBe(1);
  expect(changes([source], result.drafts, false)[0].patch).toEqual({ qVacArea: 0 });
  expect(() => fill(result.drafts, [{ row: source, values: { qVacArea: '200' } }])).toThrow();
  expect(() => changes([{ ...source, submission: 'new' }], result.drafts, false)).toThrow(/更新/);
  expect(() => paste([source], 0, 'qVacArea', '1001', {})).toThrow(/总面积/);
  result.drafts.b1.patch.qProp = '1';
  expect(() => changes([source], result.drafts, false)).toThrow(/不可覆盖/);
});

it('round trips one sheet per submarket and rejects a mismatched period', async () => {
  const rows = [source, { ...source, id: 'b2', area: 'CBD' }];
  const book = buildWorkbook(rows, '2026 Q4');
  expect(book.worksheets.map((w) => w.name)).toEqual(['金融街', 'CBD']);
  expect(book.worksheets[0].getCell('K2').formula).toContain('36');
  book.worksheets[1].getCell('F2').value = 55;
  const bytes = await book.xlsx.writeBuffer();
  const result = await importBook(bytes, rows, '2026 Q4', {});
  expect(result.drafts.b2.patch).toEqual({ qVacArea: '55' });
  await expect(importBook(bytes, rows, '2026 Q3', {})).rejects.toThrow(/季度/);
});

it('requests only the previous period, hides attribution, isolates drafts and retries the same receipt', async () => {
  let submitted = false;
  rpc.mockImplementation((fn, args) => {
    if (fn === 'read_quarterly_backfill_v1')
      return { abortSignal: async () => ({ data: { actor: 'me', rows: submitted ? [] : [source] } }) };
    if (!submitted) {
      submitted = true;
      return Promise.reject(new Error('offline'));
    }
    return Promise.resolve({ data: { request: args.p_request, count: 1 } });
  });
  const ui = <Backfill active={active} grade="GradeA" account="me" onReturn={() => {}} />;
  const view = render(ui);
  const input = await screen.findByLabelText('测试楼空置面积');
  expect(rpc).toHaveBeenCalledWith('read_quarterly_backfill_v1', { p_year: 2026, p_quarter: 4, p_admin: false });
  expect(screen.queryByLabelText('测试楼报价')).toBeNull();
  expect(screen.queryByText('本季同事')).toBeNull();
  expect(screen.getByText('330.00')).toBeVisible();
  fireEvent.change(input, { target: { value: '50' } });
  view.unmount();
  render(ui);
  expect(await screen.findByLabelText('测试楼空置面积')).toHaveValue('50');
  fireEvent.click(screen.getByText('核对补录'));
  fireEvent.click(screen.getByText('确认提交'));
  await screen.findByText(/尚未收到提交确认/);
  fireEvent.click(screen.getByText('重试确认'));
  await screen.findByText(/已提交 1 栋/);
  const calls = rpc.mock.calls.filter(([fn]) => fn === 'submit_quarterly_backfill_v1');
  expect(calls).toHaveLength(2);
  expect(calls[0]).toEqual(calls[1]);
  expect(calls[0][1].p_rows[0].patch).toEqual({ qVacArea: 50 });
});

it('manager can switch to older periods and must explain corrections', async () => {
  rpc.mockReturnValue({ abortSignal: async () => ({ data: { actor: 'manager', rows: [source] } }) });
  render(<Backfill active={active} />);
  fireEvent.change(await screen.findByLabelText('补录季度'), { target: { value: '2025 Q2' } });
  await waitFor(() =>
    expect(rpc).toHaveBeenCalledWith('read_quarterly_backfill_v1', { p_admin: true, p_year: 2025, p_quarter: 2 }),
  );
  fireEvent.click(await screen.findByTitle('更正已有值'));
  fireEvent.change(screen.getByLabelText('测试楼报价'), { target: { value: '305' } });
  fireEvent.click(screen.getByText('核对补录'));
  expect(screen.getByText('确认提交')).toBeDisabled();
  fireEvent.change(screen.getByLabelText('修改原因'), { target: { value: '复核报价' } });
  expect(screen.getByText('确认提交')).toBeEnabled();
});

it('keeps an independent empty cell when another operator fills the same building', async () => {
  const data = { actor: 'me', rows: [{ ...source, values: { ...source.values, qFace: null } } as Building] };
  rpc.mockImplementation(() => ({ abortSignal: async () => ({ data }) }));
  const ui = <Backfill active={active} grade="GradeA" account="me" onReturn={() => {}} />;
  const first = render(ui);
  fireEvent.change(await screen.findByLabelText('测试楼空置面积'), { target: { value: '85' } });
  fireEvent.change(screen.getByLabelText('测试楼表面租金'), { target: { value: '390' } });
  first.unmount();
  data.rows = [{ ...source, submission: 'changed' }];
  render(ui);
  expect(await screen.findByLabelText('测试楼空置面积')).toHaveValue('85');
  expect(screen.queryByLabelText('测试楼表面租金')).toBeNull();
  expect(screen.getByText('330.00')).toBeVisible();
});

it('shows no data if the current identity differs from the assignment scope', async () => {
  rpc.mockReturnValue({ abortSignal: async () => ({ data: { actor: 'elsewhere', rows: [source] } }) });
  render(<Backfill active={active} grade="GradeA" account="me" onReturn={() => {}} />);
  expect(await screen.findByText(/补录清单读取失败/)).toBeVisible();
  expect(screen.queryByText('测试楼')).toBeNull();
});

it('keeps backfill search focus and caret while filtering by building name', async () => {
  const rows = [
    { ...source, name: '金融中心' },
    { ...source, id: 'b2', name: '金都大厦' },
    { ...source, id: 'b3', name: '国际大厦' },
  ];
  rpc.mockReturnValue({ abortSignal: async () => ({ data: { actor: 'me', rows } }) });
  const user = userEvent.setup();
  render(<Backfill active={active} grade="GradeA" account="me" onReturn={() => {}} />);
  const input = (await screen.findByRole('searchbox', { name: '搜索楼宇' })) as HTMLInputElement;
  await user.click(input);
  await user.keyboard('金');
  expect(screen.queryByText('国际大厦')).toBeNull();
  expect(screen.getByText('金都大厦')).toBeVisible();
  expect(input).toHaveFocus();
  expect(input.selectionStart).toBe(1);
  await user.keyboard('融');
  expect(screen.getByRole('searchbox')).toBe(input);
  expect(input).toHaveFocus();
  expect(input.selectionStart).toBe(2);
  expect(screen.getByText('金融中心')).toBeVisible();
  expect(screen.queryByText('金都大厦')).toBeNull();
});

it('compares three consecutive quarters across years without replacing the current draft', async () => {
  const comparisons = {
    b1: {
      '2025 Q4': { total_area: 90000, vacancy_rate: 0 },
      '2026 Q2': { total_area: 120000, vacancy_rate: 0.025 },
    },
  };
  rpc.mockReturnValue({ abortSignal: async () => ({ data: { actor: 'me', rows: [source], comparisons } }) });
  render(<Backfill active={{ year: 2026, quarter: 4 }} account="me" onReturn={() => {}} />);
  const toggle = await screen.findByRole('button', { name: '前三季度对比' });
  expect(toggle).toHaveAttribute('aria-expanded', 'false');
  expect(screen.queryByText('2025 Q4')).toBeNull();
  const input = screen.getByLabelText('测试楼空置面积');
  fireEvent.change(input, { target: { value: '25' } });
  fireEvent.click(toggle);
  const headers = screen.getAllByRole('columnheader').slice(1, 4);
  expect(headers.map((h) => h.textContent)).toEqual(['2025 Q4', '2026 Q1', '2026 Q2']);
  const cells = Array.from(document.querySelectorAll('tbody td[data-start]'));
  expect(cells.map((c) => c.textContent).filter((_, i) => i % 8 === 0)).toEqual(['90,000', '—', '120,000']);
  expect(cells[7]).toHaveTextContent('0.0%');
  expect(cells[23]).toHaveTextContent('2.5%');
  expect(screen.queryByLabelText('测试楼总面积')).toBeNull();
  fireEvent.click(toggle);
  expect(screen.queryByText('2025 Q4')).toBeNull();
  expect(screen.getByLabelText('测试楼空置面积')).toHaveValue('25');
  expect(rpc).toHaveBeenCalledTimes(1);
});

it('saves an area-only correction using the original snapshot and recomputes vacancy', async () => {
  const row = { ...source, total: 120000, submission: 'old', values: { ...source.values, qVacArea: 3000 } };
  rpc.mockImplementation((fn, args) => fn === 'read_quarterly_backfill_v1'
    ? { abortSignal: async () => ({ data: { actor: 'manager', rows: [row], comparisons: {} } }) }
    : Promise.resolve({ data: { request: args.p_request, count: 1 } }));
  render(<Backfill active={active} />);
  fireEvent.click(await screen.findByText(/查看全部匹配楼宇/));
  expect(screen.getByText('2.5%')).toBeVisible();
  fireEvent.click(screen.getByTitle('更正已有值'));
  const input = screen.getByLabelText('测试楼总面积');
  fireEvent.change(input, { target: { value: '2999' } });
  expect(screen.getByRole('alert')).toHaveTextContent(/空置面积高于/);
  fireEvent.change(input, { target: { value: '100000' } });
  expect(screen.getByText('3.0%')).toBeVisible();
  fireEvent.click(screen.getByText('前三季度对比'));
  fireEvent.click(screen.getByText('前三季度对比'));
  expect(screen.getByLabelText('测试楼总面积')).toHaveValue('100000');
  fireEvent.click(screen.getByText('核对补录'));
  expect(screen.getByText('120,000 → 100,000')).toBeVisible();
  expect(screen.getByText('确认提交')).toBeDisabled();
  fireEvent.change(screen.getByLabelText('修改原因'), { target: { value: '核实总面积' } });
  fireEvent.click(screen.getByText('确认提交'));
  await screen.findByText(/已提交 1 栋/);
  expect(rpc.mock.calls[1][1]).toMatchObject({
    p_admin: true, p_reason: '核实总面积',
    p_rows: [{ before: row.values, submission: 'old', total: 120000, patch: { total: 100000 } }],
  });
});

it('rejects invalid denominators and tampered non-admin drafts', () => {
  const drafts = paste([source], 0, 'qVacArea', '50', {}).drafts;
  for (const total of ['0', '', '-1', '25', '100.001', '1e5', '1000000000']) {
    drafts.b1.patch.total = total;
    expect(() => changes([source], drafts, true)).toThrow(/总面积/);
  }
  drafts.b1.patch.total = '2000';
  expect(() => changes([source], drafts, false)).toThrow(/仅管理员/);
  expect(changes([source], drafts, true)[0].patch).toEqual({ total: 2000, qVacArea: 50 });
});
