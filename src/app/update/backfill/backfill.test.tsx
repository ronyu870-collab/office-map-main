import * as React from 'react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Backfill } from './Backfill';
import { reconcile } from './cloud';
import { changes, fill, paste, prev, version, type Building } from './model';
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

it('autosaves drafts to cloud, restores on another device, and syncs via submit v2', async () => {
  let cloudRev = 0;
  let cloudDrafts: Record<string, unknown> = {};
  rpc.mockImplementation((fn, args) => {
    if (fn === 'read_quarterly_backfill_v1')
      return { abortSignal: async () => ({ data: { actor: 'me', rows: [source], revision: cloudRev, drafts: cloudDrafts } }) };
    if (fn === 'save_quarterly_backfill_drafts_v1') {
      cloudRev = args.p_revision + 1;
      cloudDrafts = args.p_drafts;
      return Promise.resolve({ data: { revision: cloudRev } });
    }
    if (fn === 'submit_quarterly_backfill_v2')
      return Promise.resolve({ data: { request: args.p_request, count: 1, synced: 1 } });
    return Promise.resolve({ data: null });
  });
  const ui = <Backfill active={active} grade="GradeA" account="me" onReturn={() => {}} />;
  const first = render(ui);
  fireEvent.change(await screen.findByLabelText('测试楼空置面积'), { target: { value: '88' } });
  await waitFor(() => expect(screen.getByText(/草稿已保存到云端/)).toBeVisible());
  expect(sessionStorage.length).toBe(0);
  first.unmount();

  // Simulate opening on a second device with empty sessionStorage.
  sessionStorage.clear();
  render(ui);
  expect(await screen.findByLabelText('测试楼空置面积')).toHaveValue('88');
  fireEvent.click(screen.getByText('核对补录'));
  fireEvent.click(screen.getByText('确认提交'));
  await screen.findByText(/已提交 1 栋，已同步至季度更新数据/);
  const submitCall = rpc.mock.calls.find(([fn]) => fn === 'submit_quarterly_backfill_v2');
  expect(submitCall?.[1]).toMatchObject({ p_revision: 1, p_rows: [{ id: 'b1', patch: { qVacArea: 88 } }] });
});

it('retries offline cloud saves and preserves conflict guard across reload without overwriting cloud', async () => {
  let failSave = true;
  let conflictSave = false;
  let serverRev = 0;
  const serverDrafts = { b1: { version: version(source), patch: { qVacArea: '99' } } };
  rpc.mockImplementation((fn, args) => {
    if (fn === 'read_quarterly_backfill_v1')
      return {
        abortSignal: async () => ({
          data: { actor: 'me', rows: [source], revision: serverRev, drafts: serverRev ? serverDrafts : {} },
        }),
      };
    if (fn === 'save_quarterly_backfill_drafts_v1') {
      if (failSave) return Promise.reject(new Error('offline'));
      if (conflictSave) return Promise.resolve({ error: { message: 'BACKFILL_DRAFT_CONFLICT' } });
      serverRev = args.p_revision + 1;
      return Promise.resolve({ data: { revision: serverRev } });
    }
    return Promise.resolve({ data: null });
  });
  const ui = <Backfill active={active} grade="GradeA" account="me" onReturn={() => {}} />;
  const view = render(ui);
  fireEvent.change(await screen.findByLabelText('测试楼空置面积'), { target: { value: '60' } });
  await screen.findByText(/草稿尚未保存到云端/);
  failSave = false;
  fireEvent.click(screen.getByRole('button', { name: '重试保存' }));
  await waitFor(() => expect(screen.getByText(/草稿已保存到云端/)).toBeVisible());

  // Now simulate a concurrent edit on another device causing conflict.
  conflictSave = true;
  serverRev = 2;
  fireEvent.change(screen.getByLabelText('测试楼空置面积'), { target: { value: '70' } });
  await screen.findByText(/云端数据已变化，当前改动未覆盖云端/);
  expect(screen.getByLabelText('测试楼空置面积')).toBeDisabled();
  expect(screen.getByRole('button', { name: '核对补录' })).toBeDisabled();
  view.unmount();

  // Reload without confirming reset: must remain in conflict and must NOT call save to overwrite cloud.
  const saveCallsBeforeReload = rpc.mock.calls.filter(([fn]) => fn === 'save_quarterly_backfill_drafts_v1').length;
  render(ui);
  await screen.findByText(/云端数据已变化，当前改动未覆盖云端/);
  expect(screen.getByLabelText('测试楼空置面积')).toHaveValue('70');
  expect(rpc.mock.calls.filter(([fn]) => fn === 'save_quarterly_backfill_drafts_v1')).toHaveLength(saveCallsBeforeReload);

  // Confirm reload from cloud: restores cloud value (99).
  const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true);
  try {
    fireEvent.click(screen.getByRole('button', { name: '重新读取云端' }));
    await waitFor(() => expect(screen.getByLabelText('测试楼空置面积')).toHaveValue('99'));
  } finally {
    confirmSpy.mockRestore();
  }
});

it('keeps drafts and alerts when submit_quarterly_backfill_v2 reports BACKFILL_METRIC_CONFLICT', async () => {
  rpc.mockImplementation((fn, args) => {
    if (fn === 'read_quarterly_backfill_v1')
      return { abortSignal: async () => ({ data: { actor: 'me', rows: [source], revision: 0, drafts: {} } }) };
    if (fn === 'save_quarterly_backfill_drafts_v1')
      return Promise.resolve({ data: { revision: args.p_revision + 1 } });
    if (fn === 'submit_quarterly_backfill_v2')
      return Promise.resolve({ error: { message: 'BACKFILL_METRIC_CONFLICT' } });
    return Promise.resolve({ data: null });
  });
  render(<Backfill active={active} grade="GradeA" account="me" onReturn={() => {}} />);
  fireEvent.change(await screen.findByLabelText('测试楼空置面积'), { target: { value: '50' } });
  fireEvent.click(screen.getByText('核对补录'));
  fireEvent.click(screen.getByText('确认提交'));
  await screen.findByText(/正式表已有不同数据或面积不一致，本批未提交/);
  expect(screen.getByLabelText('测试楼空置面积')).toHaveValue('50');
});

it('shows manager progress states, filters by person/status, and keeps progress search focus', async () => {
  const rows: Building[] = [
    { ...source, id: 'b1', name: '金融中心', assignee: '张三' },
    { ...source, id: 'b2', name: '金都大厦', assignee: '李四' },
    { ...source, id: 'b3', name: '国际大厦', assignee: '王五', values: { ...source.values, qVacArea: 100 } },
    { ...source, id: 'b4', name: '聚杰大厦', assignee: '赵六', values: { ...source.values, qVacArea: null } },
  ];
  const progress = {
    b2: { draftBy: '李四', draftAt: '2026-12-25T06:00:00+00:00', submittedBy: '李四', submittedAt: '2026-12-24T06:00:00+00:00' },
    b3: { submittedBy: '王五', submittedAt: '2026-12-25T05:00:00+00:00' },
    b4: { submittedBy: '赵六', submittedAt: '2026-12-25T04:00:00+00:00' },
  };
  rpc.mockReturnValue({
    abortSignal: async () => ({ data: { actor: 'manager', rows, revision: 0, drafts: {}, progress } }),
  });
  const user = userEvent.setup();
  render(<Backfill active={active} />);
  await user.click(await screen.findByRole('button', { name: '填报进度' }));
  expect(await screen.findByRole('table', { name: '补录进度' })).toBeVisible();
  expect(screen.getByText('草稿未提交')).toBeVisible();
  expect(screen.getByText(/上次提交/)).toBeVisible();
  expect(screen.getByText('已提交 · 仍缺项')).toBeVisible();
  expect(screen.getByText('未开始')).toBeVisible();

  await user.selectOptions(screen.getByLabelText('填报人'), '李四');
  expect(screen.getByText('金都大厦')).toBeVisible();
  expect(screen.queryByText('金融中心')).toBeNull();
  await user.selectOptions(screen.getByLabelText('填报人'), '');

  const search = screen.getByRole('searchbox', { name: '搜索进度楼宇' }) as HTMLInputElement;
  await user.click(search);
  await user.keyboard('金');
  expect(screen.getByText('金融中心')).toBeVisible();
  expect(screen.getByText('金都大厦')).toBeVisible();
  expect(screen.queryByText('国际大厦')).toBeNull();
  expect(search).toHaveFocus();
  expect(search.selectionStart).toBe(1);
  await user.keyboard('融');
  expect(screen.getByText('金融中心')).toBeVisible();
  expect(screen.queryByText('金都大厦')).toBeNull();
  expect(search).toHaveFocus();
  expect(search.selectionStart).toBe(2);
});

it('recovers safely when stored draft version JSON is corrupted', () => {
  const result = reconcile([source], { b1: { version: '{broken', patch: { qVacArea: '50' } } });
  expect(result).toEqual({ valid: {}, stale: true });
});

it('switches to completed rows after submit clears all gaps and notifies outer workspace', async () => {
  const completed: Building = { ...source, submission: 's-new', values: { ...source.values, qVacArea: 88 } };
  let submitted = false;
  const onSubmitted = vi.fn();
  rpc.mockImplementation((fn, args) => {
    if (fn === 'read_quarterly_backfill_v1')
      return {
        abortSignal: async () => ({
          data: { actor: 'me', rows: [submitted ? completed : source], revision: submitted ? 2 : 0, drafts: {} },
        }),
      };
    if (fn === 'save_quarterly_backfill_drafts_v1')
      return Promise.resolve({ data: { revision: args.p_revision + 1 } });
    if (fn === 'submit_quarterly_backfill_v2') {
      submitted = true;
      return Promise.resolve({ data: { request: args.p_request, count: 1, synced: 1 } });
    }
    return Promise.resolve({ data: null });
  });
  render(<Backfill active={active} grade="GradeA" account="me" onReturn={() => {}} onSubmitted={onSubmitted} />);
  fireEvent.change(await screen.findByLabelText('测试楼空置面积'), { target: { value: '88' } });
  fireEvent.click(screen.getByText('核对补录'));
  fireEvent.click(screen.getByText('确认提交'));
  await screen.findByText(/已提交 1 栋，已同步至季度更新数据/);
  expect(onSubmitted).toHaveBeenCalledTimes(1);
  // Automatically shows completed buildings so the user immediately sees their submitted values
  expect(await screen.findByText('测试楼')).toBeVisible();
  expect(screen.getByText('88')).toBeVisible();
  expect((screen.getByLabelText('填报状态') as HTMLSelectElement).value).toBe('done');
});

it('lets non-admin editors reveal completed buildings from the empty missing state', async () => {
  const completed: Building = { ...source, values: { ...source.values, qVacArea: 66 } };
  rpc.mockReturnValue({
    abortSignal: async () => ({ data: { actor: 'me', rows: [completed], revision: 0, drafts: {} } }),
  });
  render(<Backfill active={active} grade="GradeA" account="me" onReturn={() => {}} />);
  fireEvent.click(await screen.findByRole('button', { name: '查看全部匹配楼宇（1）' }));
  expect(screen.getByText('测试楼')).toBeVisible();
  expect(screen.getByText('66')).toBeVisible();
});
