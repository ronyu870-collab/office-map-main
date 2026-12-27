import { act, cleanup, render, renderHook, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import * as XLSX from 'xlsx';
import { CORE_TABLE_CONFIGS } from '../../tableConfigs';
import { useXlsxImport } from '../useXlsxImport';
import { ImportPreviewModal } from '../modals/ImportPreviewModal';

afterEach(cleanup);

const mocks = vi.hoisted(() => ({
  save: vi.fn(), insert: vi.fn(), update: vi.fn(), rpc: vi.fn(), page: vi.fn(),
  existing: [] as Record<string, unknown>[],
}));
vi.mock('@/src/services/supabaseClient', async () => {
  const { createClient } = await import('@supabase/supabase-js');
  const client = createClient('https://synthetic.invalid', 'synthetic', {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: async (input, init) => {
      const url = new URL(String(input));
      if (init?.method === 'POST') return mocks.insert(JSON.parse(String(init.body)));
      if (init?.method === 'PATCH') return mocks.update(JSON.parse(String(init.body)), url.searchParams, new Headers(init.headers));
      return mocks.page(url.searchParams);
    } },
  });
  return { supabase: { from: client.from.bind(client), rpc: mocks.rpc } };
});
vi.mock('file-saver', () => ({ default: mocks.save }));
vi.mock('@/src/services/Auth', () => ({ getSession: async () => null }));
vi.mock('@/src/utils/audit', () => ({ logAction: vi.fn() }));

beforeEach(() => {
  vi.resetAllMocks();
  mocks.existing = [];
  mocks.insert.mockImplementation(() => new Response(null, { status: 201, headers: { 'content-range': '*/1' } }));
  mocks.update.mockImplementation(() => new Response(null, { status: 204, headers: { 'content-range': '0-0/1' } }));
  mocks.rpc.mockResolvedValue({ error: null, data: [{ locked_count: 1 }] });
  mocks.page.mockImplementation((params: URLSearchParams) => {
    const cursor = Number(params.get('id')?.slice(3) ?? 0);
    const page = mocks.existing.filter(row => Number(row.id) > cursor).slice(0, 1000);
    return Response.json(page);
  });
});

function renderImport(dicts = { buildings: { id: '甲楼' } } as import('../../types').DictBundle) {
  const config = CORE_TABLE_CONFIGS.find(table => table.table === 'building_metrics')!;
  const cols = config.cols.filter(col => !col.hidden && !col.readOnly);
  const refresh = vi.fn(async () => {});
  const toast = vi.fn();
  const { result } = renderHook(() => useXlsxImport(config, dicts, refresh, toast));
  const upload = (values: number[], partial = false, year = 2026) => {
    const header = cols.map(col => col.key === 'vacancy_rate' ? '空置率（%）' : col.label);
    const sheet = XLSX.utils.aoa_to_sheet([header, ...values.map((value, index) => {
      const fields: Record<string, string | number> = { building_id: '甲楼', record_year: year, record_quarter: index + 1,
        vacancy_rate: value, ...(!partial && { total_area: 100, vacant_area: 15 }) };
      return cols.map(col => fields[col.key] ?? '');
    })]);
    if (values.length > 1) sheet[XLSX.utils.encode_cell({ r: 2, c: cols.findIndex(col => col.key === 'vacancy_rate') })].z = '0.00%';
    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(book, sheet, '测试');
    const bytes = XLSX.write(book, { type: 'array', bookType: 'xlsx' });
    act(() => result.current.handleFileSelect({ target: { files: [new File([bytes], '测试.xlsx')] } } as unknown as React.ChangeEvent<HTMLInputElement>));
  };
  const modal = () => render(<ImportPreviewModal preview={result.current.preview!} config={config} dicts={dicts}
    uploading={false} cancelImport={result.current.cancelImport} confirmImport={result.current.confirmImport} />);
  return { result, upload, refresh, toast, modal };
}

const existingMetric = { id: 1001, building_id: 'id', record_year: 2026, record_quarter: 2, total_area: 100, vacant_area: 15, vacancy_rate: 0.15 };
const firstPage = () => Array.from({ length: 1000 }, (_, i) => ({ ...existingMetric, id: i + 1, building_id: 'other-' + i }));

it('imports typed and Excel-formatted percentages exactly once and blocks a bad workbook before writes', async () => {
  const { result, upload } = renderImport();
  upload([15, 0.15]);
  await waitFor(() => expect(result.current.preview).toMatchObject({ inserted: 2, updated: 0, invalid: 0 }));
  expect(mocks.insert).not.toHaveBeenCalled();
  await act(async () => result.current.confirmImport());
  await waitFor(() => expect(mocks.insert).toHaveBeenCalledTimes(2), { timeout: 5000 });
  expect(mocks.insert.mock.calls.map(([row]) => row.vacancy_rate)).toEqual([0.15, 0.15]);
  upload([101]);
  await waitFor(() => expect(result.current.importErrors[0]).toContain('空置率'), { timeout: 5000 });
  expect(mocks.insert).toHaveBeenCalledTimes(2);
  upload([0.15]);
  await waitFor(() => expect(result.current.importErrors[0]).toContain('空置率与空置面积'), { timeout: 5000 });
  expect(mocks.insert).toHaveBeenCalledTimes(2);
});

it('validates a partial update against the matching row beyond the PostgREST cap before writing any row', async () => {
  const { result, upload } = renderImport();
  mocks.existing = [...firstPage(), existingMetric];
  // The second cell has an Excel percentage format. The stored value 0.0015
  // displays as 0.15%, inconsistent with the 15/100 retained in the database.
  upload([15, 0.0015], true);
  await waitFor(() => expect(result.current.importErrors[0]).toContain('第 3 行 - 空置率与空置面积'), { timeout: 5000 });
  expect(mocks.page.mock.calls[0][0].get('order')).toBe('id.asc');
  expect(mocks.page.mock.calls[1][0].get('id')).toBe('gt.1000');
  expect(mocks.insert).not.toHaveBeenCalled();
  expect(mocks.update).not.toHaveBeenCalled();
  expect(mocks.rpc).not.toHaveBeenCalled();
});

it('updates the match on page two and locks both quarters only after every write succeeds', async () => {
  const { result, upload, refresh } = renderImport();
  mocks.existing = [...firstPage(), existingMetric];
  upload([15, 0.15], true);
  await waitFor(() => expect(result.current.preview).toMatchObject({ inserted: 1, updated: 1 }));
  await act(async () => result.current.confirmImport());
  await waitFor(() => expect(refresh).toHaveBeenCalledOnce(), { timeout: 5000 });
  expect(mocks.insert).toHaveBeenCalledOnce();
  expect(mocks.update).toHaveBeenCalledOnce();
  const [patch, filters, headers] = mocks.update.mock.calls[0];
  expect(patch.vacancy_rate).toBe(0.15);
  expect(filters.get('record_quarter')).toBe('eq.2');
  expect(headers.get('prefer')).toContain('count=exact');
  expect(mocks.rpc.mock.calls).toEqual([1, 2].map(p_quarter => ['lock_quarter', { p_year: 2026, p_quarter }]));
});

it('aborts before writes and locks if a later read fails', async () => {
  const { upload, toast } = renderImport();
  mocks.page.mockResolvedValueOnce(Response.json(firstPage()))
    .mockResolvedValueOnce(Response.json({ message: 'read failure' }, { status: 403 }));
  upload([15, 0.15]);
  await waitFor(() => expect(toast).toHaveBeenCalledWith('无法核对现有记录，导入已停止', false), { timeout: 5000 });
  expect(mocks.insert).not.toHaveBeenCalled();
  expect(mocks.update).not.toHaveBeenCalled();
  expect(mocks.rpc).not.toHaveBeenCalled();
});

it.each(['insert', 'update', 'missing insert', 'missing update'])('never locks any quarter after partial success and a failed %s', async failure => {
  const { upload, refresh, result, toast } = renderImport();
  mocks.existing = [existingMetric];
  const rejected = Response.json({ message: 'write failure' }, { status: 403 });
  if (failure === 'insert') mocks.insert.mockResolvedValueOnce(rejected);
  else if (failure === 'missing insert') mocks.insert.mockResolvedValueOnce(new Response(null, { status: 201, headers: { 'content-range': '*/0' } }));
  else if (failure === 'update') mocks.update.mockResolvedValueOnce(rejected);
  else mocks.update.mockResolvedValueOnce(new Response(null, { status: 204, headers: { 'content-range': '*/0' } }));
  upload([15, 0.15], true);
  await waitFor(() => expect(result.current.preview).toMatchObject({ inserted: 1, updated: 1 }));
  await act(async () => result.current.confirmImport());
  await waitFor(() => expect(refresh).toHaveBeenCalledOnce(), { timeout: 5000 });
  expect(result.current.importErrors).toHaveLength(1);
  expect(toast).toHaveBeenCalledWith(expect.stringContaining('未自动锁季'), false);
  expect(mocks.rpc).not.toHaveBeenCalled();
});

it('skips one invalid row, imports subsequent valid rows exactly once, and never locks a partial quarter', async () => {
  const { result, upload } = renderImport();
  upload([101, 0.15, 15]);
  await waitFor(() => expect(result.current.preview).toMatchObject({ inserted: 2, updated: 0, invalid: 1 }));
  expect(mocks.insert).not.toHaveBeenCalled();
  expect(result.current.preview?.errors[0]).toContain('第 2 行');
  await act(async () => { await Promise.all([result.current.confirmImport(), result.current.confirmImport()]); });
  expect(mocks.insert.mock.calls.map(([row]) => row.record_quarter)).toEqual([2, 3]);
  expect(mocks.rpc).not.toHaveBeenCalled();
});

it('round trips a Chinese ExcelJS upload template including its frozen instructions', async () => {
  const { result } = renderImport();
  await act(() => result.current.downloadTemplate());
  const [blob, filename] = mocks.save.mock.calls[0];
  expect(filename).toContain('上传模板.xlsx');
  const bytes = await new Promise<ArrayBuffer>((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = reject;
    reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.readAsArrayBuffer(blob);
  });
  const { createWorkbook } = await import('@/src/lib/excel');
  const book = createWorkbook();
  await book.xlsx.load(bytes);
  expect(book.worksheets.map(sheet => sheet.name)).toEqual(['上传数据', '填写说明']);
  expect(book.worksheets[0].views[0]).toMatchObject({ state: 'frozen', ySplit: 2 });
  expect(book.worksheets[0].getRow(1).values).toContain('空置率（%）');
  expect(book.worksheets[1].getCell('B2').text).toContain('第 3 行');
});

it('rejects ambiguous building names even when three active matches exist', async () => {
  const { result, upload } = renderImport({
    buildings: { a: '甲楼', b: '甲楼', c: '甲楼' },
    active_building_ids: { a: '1', b: '1', c: '1' },
  });
  act(() => upload([15]));
  await waitFor(() => expect(result.current.preview?.invalid).toBe(1));
  expect(result.current.preview?.errors[0]).toContain('无法唯一匹配');
  expect(mocks.insert).not.toHaveBeenCalled();
});

it('shows the full affected quarter beyond the workbook and reports the confirmed lock count', async () => {
  const { result, upload, modal, toast } = renderImport();
  mocks.existing = [{ ...existingMetric, record_quarter: 1, building_id: 'not-in-workbook' }];
  mocks.rpc.mockResolvedValue({ error: null, data: [{ locked_count: '2' }] });
  upload([15]);
  await waitFor(() => expect(result.current.preview).toMatchObject({ inserted: 1, invalid: 0 }));
  modal();
  expect(screen.getByRole('region', { name: '整季锁定范围' })).toHaveTextContent('2026Q1 · 预计锁定 2 行');
  expect(screen.getByRole('button', { name: /导入 1 条并锁定 1 个季度/ })).toBeEnabled();
  await act(async () => result.current.confirmImport());
  expect(toast).toHaveBeenCalledWith('新增 1 条，已锁定 2 行', true);
});

it('keeps error counts and source lines visible, and does not offer a lock for a partial batch', async () => {
  const { result, upload, modal } = renderImport();
  upload([103, 1.5, 15]);
  await waitFor(() => expect(result.current.preview?.invalid).toBe(2));
  modal();
  expect(screen.getByRole('region', { name: '错误汇总' })).toHaveTextContent('校验错误共 2 处');
  expect(screen.getByText(/第 2 行/)).toBeVisible();
  expect(screen.getByText(/第 3 行/)).toBeVisible();
  expect(screen.getByText(/不会自动锁定季度/)).toBeVisible();
  expect(screen.queryByRole('region', { name: '整季锁定范围' })).toBeNull();
});

it.each([undefined, 0, '', 'rejected'])('identifies the quarter when the lock result is uncertain (%s)', async count => {
  const { result, upload, toast } = renderImport();
  if (count === 'rejected') mocks.rpc.mockRejectedValueOnce(new Error('offline'));
  else mocks.rpc.mockResolvedValue({ error: null, data: count == null ? [] : [{ locked_count: count }] });
  upload([15]);
  await waitFor(() => expect(result.current.preview?.inserted).toBe(1));
  await act(async () => result.current.confirmImport());
  expect(toast).toHaveBeenCalledWith(expect.stringContaining('新增 1 条，2026Q1 锁定未确认'), false);
  expect(mocks.insert).toHaveBeenCalledOnce();
});

it.each([0, 26, 2026.5])('excludes a non-calendar year %s from both writes and lock scope', async year => {
  const { result, upload } = renderImport();
  upload([15], false, year);
  await waitFor(() => expect(result.current.preview).toMatchObject({ invalid: 1, quarters: [], entries: [] }));
  expect(result.current.importErrors[0]).toContain('年份');
  await act(async () => result.current.confirmImport());
  expect(mocks.rpc).not.toHaveBeenCalled();
  expect(mocks.insert).not.toHaveBeenCalled();
});
