import * as React from 'react';
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import * as XLSX from 'xlsx';
import { CORE_TABLE_CONFIGS } from '../../tableConfigs';
import { useGridCrud } from '../useGridCrud';
import { useXlsxImport } from '../useXlsxImport';
import { ImportPreviewModal } from '../modals/ImportPreviewModal';

const api = vi.hoisted(() => ({
  existing: [] as Record<string, unknown>[], read: vi.fn(), insert: vi.fn(), session: vi.fn(), rpc: vi.fn(),
}));
vi.mock('@/src/services/supabaseClient', async () => {
  const { createClient } = await import('@supabase/supabase-js');
  const client = createClient('https://synthetic.invalid', 'fixture', {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: async (input, init) => {
      const url = new URL(String(input));
      if (init?.method === 'POST') return api.insert(JSON.parse(String(init.body)), url);
      if (!url.pathname.endsWith('/lease_transactions_active_v1')) throw new Error('Unscoped lease read');
      api.read(url);
      const cols = url.searchParams.get('select')!.split(',');
      return Response.json(url.searchParams.has('id') ? [] : api.existing.map(row =>
        Object.fromEntries(cols.map(col => [col, row[col]]))));
    } },
  });
  return { supabase: { from: client.from.bind(client), rpc: api.rpc } };
});
vi.mock('@/src/services/Auth', () => ({ getSession: api.session }));
vi.mock('@/src/utils/audit', () => ({ logAction: vi.fn() }));

const config = CORE_TABLE_CONFIGS.find(table => table.table === 'lease_transactions')!;
const cols = config.cols.filter(col => !col.hidden && !col.readOnly);
const base = { company: '测试企业', new_building: '东楼', area_sqm: 300 };
const old = {
  ...base, id: 'record-1', transaction_date: '2026-03-31', transaction_year: 2026, transaction_quarter: 'Q1',
  updated_at: '2026-04-01T00:00:00.123456Z', floor_info: '原九层', effective_rent: 146.2, submitter_id: 'old-owner',
};
const actor = { user: { id: 'current-user' }, displayName: '测试填报人' };
beforeEach(() => {
  vi.resetAllMocks();
  api.existing = [old];
  api.session.mockResolvedValue(actor);
  api.rpc.mockResolvedValue({ error: null, data: { id: 'revised' } });
  api.insert.mockImplementation((_: object, url: URL) => url.searchParams.has('select')
    ? Response.json({ id: 'record-2' }, { status: 201 })
    : new Response(null, { status: 201, headers: { 'content-range': '*/1' } }));
});
afterEach(cleanup);

async function upload(...rows: Record<string, unknown>[]) {
  const toast = vi.fn();
  const refresh = vi.fn(async () => true);
  const { result } = renderHook(() => useXlsxImport(config, {}, refresh, toast));
  const sheet = XLSX.utils.aoa_to_sheet([cols.map(col => col.label), ...rows.map(row => {
    const values: Record<string, unknown> = { ...base, ...row };
    return cols.map(col => values[col.key] ?? '');
  })]);
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, sheet, '隔离回归');
  const bytes = XLSX.write(book, { type: 'array', bookType: 'xlsx' });
  act(() => result.current.handleFileSelect({ target: {
    files: [new File([bytes], '成交.xlsx')],
  } } as unknown as React.ChangeEvent<HTMLInputElement>));
  await waitFor(() => expect(result.current.preview).not.toBeNull());
  const preview = result.current.preview!;
  const modal = () => render(<ImportPreviewModal preview={preview} config={config} dicts={{}} uploading={false}
    cancelImport={result.current.cancelImport} confirmImport={result.current.confirmImport} />);
  const confirm = () => act(async () => result.current.confirmImport());
  return { preview, result, confirm, toast, refresh, modal };
}

it('uses the exact day across quarters and within a quarter, and preserves an existing submitter', async () => {
  const { preview, confirm, modal } = await upload(
    { transaction_date: new Date(2026, 3, 1), remarks: '新一季' },
    { transaction_date: '2026-03-30' },
    { transaction_date: '2026-03-31', effective_rent: 153 },
  );
  expect(preview).toMatchObject({ inserted: 2, updated: 1, invalid: 0 });
  expect(api.insert).not.toHaveBeenCalled();
  modal();
  const summary = screen.getByText(/原九层/);
  expect(summary).toHaveTextContent('2026-03-31');
  expect(summary).toHaveTextContent('146.2');
  await confirm();
  expect(api.insert.mock.calls.map(([row]) => row.transaction_date)).toEqual(['2026-04-01', '2026-03-30']);
  expect(api.insert.mock.calls[0][0]).toMatchObject({
    ...base, transaction_year: 2026, transaction_quarter: 'Q2', submitter_id: actor.user.id,
    original_submitter_id: actor.user.id, submitter_name: actor.displayName,
  });
  expect(api.rpc).toHaveBeenCalledExactlyOnceWith('revise_lease_transaction_v1', {
    p_source_id: old.id, p_expected_updated_at: old.updated_at,
    p_patch: { ...base, transaction_date: old.transaction_date, transaction_year: 2026, transaction_quarter: 'Q1', effective_rent: 153 },
    p_request_id: expect.any(String),
  });
});

it('matches only a unique year and quarter without erasing a precise date', async () => {
  const { preview, confirm } = await upload(
    { transaction_year: 2026, transaction_quarter: '1', remarks: '按季补录' },
    { transaction_year: 2025, transaction_quarter: 'Q1' },
    { transaction_year: 2026, transaction_quarter: 'q2' },
  );
  expect(preview).toMatchObject({ inserted: 2, updated: 1, invalid: 0 });
  await confirm();
  const patch = api.rpc.mock.calls[0][1].p_patch;
  expect(patch).toMatchObject({ transaction_year: 2026, transaction_quarter: 'Q1' });
  expect(patch).not.toHaveProperty('transaction_date');
  expect(api.insert.mock.calls[1][0]).toMatchObject({ transaction_year: 2026, transaction_quarter: 'Q2' });
});

it.each([
  {}, { transaction_year: 2026 }, { transaction_year: 2026, transaction_quarter: 'Q5' },
  { transaction_date: '2026-02-29' }, { transaction_date: '2026-04-01', transaction_quarter: 'Q1' },
  { transaction_date: '2026-03-31', transaction_year: 2025 },
])('requires manual review for missing, invalid, or contradictory periods %j', async row => {
  const { preview, confirm, modal } = await upload(row);
  expect(preview).toMatchObject({ inserted: 0, updated: 0, invalid: 1 });
  modal();
  expect(screen.getByText(/需人工复核/)).toBeVisible();
  expect(screen.getByText(/原九层/)).toHaveTextContent('东楼');
  await confirm();
  expect(api.rpc).not.toHaveBeenCalled();
  expect(api.insert).not.toHaveBeenCalled();
});

it('shows every possible prior deal, and excludes ambiguous matches while importing other lines', async () => {
  api.existing.push({ ...old, id: 'record-2', transaction_date: '2026-02-02', floor_info: '原八层' });
  const { preview, modal, confirm } = await upload(
    { transaction_year: 2026, transaction_quarter: 'Q1' },
    { transaction_date: '2026-07-07' },
  );
  expect(preview).toMatchObject({ inserted: 1, updated: 0, invalid: 1 });
  modal();
  const dialog = within(screen.getByRole('dialog'));
  expect(dialog.getByText(/原九层/)).toHaveTextContent('2026-03-31');
  expect(dialog.getByText(/原八层/)).toHaveTextContent('2026-02-02');
  expect(dialog.getByText(/第 2 行.*匹配.*2 条/)).toBeVisible();
  await confirm();
  expect(api.rpc).not.toHaveBeenCalled();
  expect(api.insert).toHaveBeenCalledTimes(1);
});

it('rejects ambiguous file rows and two exact dates targeting one undated old record', async () => {
  api.existing = [{ ...old, transaction_date: null }];
  const { preview, confirm } = await upload(
    { transaction_date: '2026-03-01' }, { transaction_date: '2026-03-02' },
    { transaction_date: '2026-05-01' }, { transaction_quarter: 'Q2', transaction_year: 2026 },
  );
  expect(preview).toMatchObject({ inserted: 0, updated: 0, invalid: 4 });
  await confirm();
  expect(api.rpc).not.toHaveBeenCalled();
  expect(api.insert).not.toHaveBeenCalled();
});

it('blocks an update when an old record has no period or version, and rejects duplicate exact dates', async () => {
  api.existing = [
    { ...old, updated_at: null }, { ...old, id: 'other', company: '乙', transaction_date: null, transaction_year: null },
    { ...old, id: 'dup-1', company: '丙' }, { ...old, id: 'dup-2', company: '丙' },
  ];
  const { preview, confirm } = await upload(...[base.company, '乙', '丙'].map(company => ({ company, transaction_date: old.transaction_date })));
  expect(preview).toMatchObject({ inserted: 0, updated: 0, invalid: 3 });
  await confirm();
  expect(api.rpc).not.toHaveBeenCalled();
  expect(api.insert).not.toHaveBeenCalled();
});

it('aborts a mixed insert and revision before writing if the submitter is unavailable', async () => {
  const { confirm, toast } = await upload({ transaction_date: old.transaction_date }, { transaction_date: '2026-04-01' });
  api.session.mockResolvedValue(null);
  await confirm();
  expect(toast).toHaveBeenCalledWith(expect.stringContaining('提交者'), false);
  expect(api.rpc).not.toHaveBeenCalled();
  expect(api.insert).not.toHaveBeenCalled();
});

it('does not count an empty RPC receipt as a successful revision', async () => {
  const { confirm, result, toast } = await upload({ transaction_date: old.transaction_date });
  api.rpc.mockResolvedValue({ data: null, error: null });
  await confirm();
  expect(result.current.importErrors.join('')).toMatch(/第 2 行.*修改失败/);
  expect(toast).not.toHaveBeenCalledWith(expect.stringContaining('更新 1 条'), true);
});

it('derives year and quarter when editing a day, rejects invalid dates and adds the signed-in submitter in the manual grid', async () => {
  const { result } = renderHook(() => useGridCrud(config, {}, [old], vi.fn(async () => true), vi.fn()));
  act(() => result.current.startEdit(old));
  act(() => result.current.setEditBuf({ ...old, transaction_date: '2027-05-01' }));
  await act(async () => { expect(await result.current.saveEdit()).toBe(true); });
  expect(api.rpc.mock.calls[0][1].p_patch).toMatchObject({ transaction_date: '2027-05-01', transaction_year: 2027, transaction_quarter: 'Q2' });
  act(() => result.current.startAdd());
  act(() => result.current.setNewRow({ ...base, transaction_date: '2028-02-30' }));
  await act(async () => { expect(await result.current.saveAdd()).toBe(false); });
  expect(api.insert).not.toHaveBeenCalled();
  act(() => result.current.setNewRow({ ...base, transaction_date: '2028-02-29' }));
  await act(async () => { expect(await result.current.saveAdd()).toBe(true); });
  expect(api.insert.mock.calls[0][0]).toMatchObject({ transaction_year: 2028, transaction_quarter: 'Q1', submitter_id: actor.user.id });
});

it('uses the calendar day encoded in the workbook across time zones at the quarter boundary', async () => {
  const { preview, confirm } = await upload(
    { transaction_date: new Date(2026, 2, 31, 21, 36) },
    { transaction_date: new Date(2026, 3, 1) },
  );
  expect(preview).toMatchObject({ inserted: 1, updated: 1, invalid: 0 });
  expect(preview.entries.map(item => item.row.transaction_date)).toEqual(['2026-03-31', '2026-04-01']);
  await confirm();
  expect(api.rpc.mock.calls[0][1].p_patch).toMatchObject({ transaction_date: old.transaction_date, transaction_quarter: 'Q1' });
  expect(api.insert.mock.calls[0][0]).toMatchObject({ transaction_date: '2026-04-01', transaction_quarter: 'Q2' });
});

it('identifies a quarter fallback when the unique stored row has no day', async () => {
  api.existing = [{ ...old, transaction_date: null }];
  const { preview, modal } = await upload({ transaction_date: old.transaction_date });
  expect(preview).toMatchObject({ updated: 1, invalid: 0 });
  modal();
  expect(screen.getByText(/按年份和季度匹配/)).toBeVisible();
});

it('keeps all ambiguous candidates available without rendering every match at once', async () => {
  api.existing = Array.from({ length: 6 }, (_, index) => ({ ...old, id: 'lease-' + index, floor_info: '原楼层' + index }));
  const { preview, modal, confirm, result } = await upload(
    { transaction_date: old.transaction_date },
    { transaction_date: '2026-04-01' },
    { transaction_date: '2026-04-02', area_sqm: -1 },
  );
  expect(preview).toMatchObject({ updated: 0, inserted: 1, invalid: 2 });
  modal();
  expect(screen.queryByText(/原楼层5/)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: /查看更多旧成交/ }));
  expect(screen.getByText(/原楼层5/)).toBeVisible();
  expect(screen.getByRole('region', { name: '错误汇总' })).toHaveTextContent('校验错误共 1 处');
  await confirm();
  expect(api.rpc).not.toHaveBeenCalled();
  expect(api.insert).toHaveBeenCalledOnce();
  expect(result.current.importErrors).toEqual(expect.arrayContaining([expect.stringContaining('人工复核'), expect.stringContaining('面积')]));
});
