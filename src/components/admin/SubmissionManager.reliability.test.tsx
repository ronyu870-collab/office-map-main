vi.mock('@/src/utils/criticalExport', () => ({ authorizeCriticalExport: vi.fn().mockResolvedValue(undefined) }));
import * as React from 'react';
import { act, fireEvent, render, screen, waitFor, cleanup, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const mock = vi.hoisted(() => ({ read: vi.fn(), export: vi.fn(), save: vi.fn(), report: vi.fn(), queries: [] as any[], assignmentConfig: null as any }));
vi.mock('@/src/services/supabaseClient', () => {
  function query(table: string, args?: Record<string, unknown>) {
    const state: any = { table, args, filters: [], from: 0, to: 499 };
    const q: any = { select: (columns?: string) => { state.columns = columns; return q; }, abortSignal: (signal: AbortSignal) => { state.signal = signal; return q; }, order: () => q, eq: (field: string, value: any) => { state.filters.push([field, value]); return q; }, lte: (field: string, value: unknown) => { state.filters.push([field, value, 'lte']); return q; }, neq: () => q, in: () => q, range: (from: number, to: number) => { state.from = from; state.to = to; return q; }, then: (resolve: any, reject: any) => { mock.queries.push({ ...state }); return Promise.resolve(mock.read(state)).then(resolve, reject); } };
    return q;
  }
  return { supabase: { from: query, rpc: query, auth: { getSession: async () => ({ data: { session: { access_token: 'synthetic-token' } } }) } } };
});
vi.mock('xlsx', () => ({ utils: { json_to_sheet: (rows: unknown) => rows, book_new: () => ({}), book_append_sheet: vi.fn() }, writeFile: (...args: any[]) => mock.export(...args) }));
vi.mock('./quarterly-report/workbook', () => ({ reportBytes: (...args: unknown[]) => mock.report(...args) }));
vi.mock('file-saver', () => ({ default: (...args: unknown[]) => mock.save(...args), saveAs: (...args: unknown[]) => mock.save(...args) }));
vi.mock('./GenericTablePanel', () => ({ GenericTablePanel: ({ config }: any) => { mock.assignmentConfig = config; return <div>Assignments</div>; } }));
vi.mock('./BuildingSortManager', () => ({ BuildingSortManager: () => null }));
vi.mock('./SubmissionGrid', () => ({ SubmissionGrid: ({ data, loading, emptyMessage }: any) => <div data-testid="grid">{loading ? 'Loading' : data.length ? JSON.stringify(data) : emptyMessage}</div>, ProgressRenderer: () => null, DateRenderer: () => null }));
vi.mock('@/src/components/demo', () => ({ MaskedText: ({ children }: any) => <>{children}</> }));
vi.mock('@/src/utils/audit', () => ({ logAction: vi.fn() }));
import { SubmissionManager } from './SubmissionManager';
const settings = [{ key: 'current_submission_year', value: '2026' }, { key: 'current_submission_quarter', value: '3' }];
function base(state: any) {
  if (state.table === 'app_settings') return { data: settings, error: null };
  if (state.from > 0) return { data: [], error: null };
  if (state.table === 'user_roles') return { data: [{ user_id: 'synthetic-user', chinese_name: 'Synthetic User' }], error: null };
  if (state.table === 'buildings') return { data: [{ id: 'synthetic-building', name: 'Synthetic Tower', grade: 'A' }], error: null };
  if (state.table === 'future_supplies') return { data: [{ id: 'synthetic-future', name: 'Synthetic Future' }], error: null };
  return { data: [], error: null };
}
beforeEach(() => { mock.read.mockImplementation(base); mock.export.mockClear(); mock.save.mockClear(); mock.report.mockReset().mockResolvedValue(new Uint8Array([80, 75])); mock.queries.length = 0; });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('admin submission UI regressions', () => {
  it('loads the configured quarter, exports all pages, and disables export during a new-filter request', async () => {
  let release!: (value: unknown) => void;
  const pending = new Promise(resolve => { release = resolve; });
  mock.read.mockImplementation((state: any) => {
    if (state.table !== 'quarterly_submissions') return base(state);
    const q = state.filters.find(([field]: any) => field === 'record_quarter')?.[1];
    if (q === 2) return pending;
    return { data: Array.from({ length: 1107 }, (_, id) => ({
      id: String(id), building_id: 'synthetic-building', user_id: 'synthetic-user',
      record_year: 2026, record_quarter: q, created_at: '2026-07-01T00:00:00Z',
      total_area: 100, net_effective_rent: 240, vacant_area: 10, vacancy_rate: 10,
    })).slice(state.from, Math.min(state.to + 1, state.from + 100)), error: null };
  });
  render(<SubmissionManager />);
  fireEvent.click(screen.getByText('填报数据'));
  await screen.findByText('甲级写字楼');
  expect(screen.getByRole('combobox', { name: '统计季度' })).toHaveValue('3');
  expect(mock.queries.some(q => q.table === 'quarterly_submissions' && q.from >= 1000 && q.filters.some((f: unknown[]) => f[0] === 'created_at' && f[2] === 'lte'))).toBe(true);
  fireEvent.click(screen.getByRole('tab', { name: '原始记录' }));
  await screen.findByText('1107 条记录');
  await waitFor(() => expect(screen.getByRole('button', { name: '导出 Excel' })).not.toBeDisabled());
  fireEvent.click(screen.getByRole('button', { name: '导出 Excel' }));
  await waitFor(() => expect(mock.save).toHaveBeenCalledTimes(1));
  expect(mock.report).toHaveBeenCalledTimes(1);
  expect(mock.report.mock.calls[0][0].raw).toHaveLength(1107);
  expect(mock.report.mock.calls[0][0].latest).toHaveLength(1);
  expect(mock.report.mock.calls[0][0].latest[0].source.id).toBe('1106');
  expect(mock.save.mock.calls[0][1]).toBe('季度市场数据_2026Q3.xlsx');
  expect(mock.export).not.toHaveBeenCalled();
  await waitFor(() => expect(screen.getByRole('button', { name: '导出 Excel' })).not.toBeDisabled());
  fireEvent.change(screen.getAllByRole('combobox')[1], { target: { value: '2' } });
  expect(screen.getByRole('button', { name: '导出 Excel' })).toBeDisabled();
  expect(screen.getByTestId('grid').textContent).toBe('Loading');
  fireEvent.click(screen.getByRole('button', { name: '导出 Excel' }));
  expect(mock.save).toHaveBeenCalledTimes(1);
  await act(async () => release({ data: [], error: null }));
  await screen.findByText('0 条记录');
});
  it('reads current audit events with both selected quarter and user filters', async () => {
    render(<SubmissionManager />); fireEvent.click(screen.getByText('填报数据'));
    fireEvent.click(screen.getByRole('tab', { name: '原始记录' }));
    await waitFor(() => expect(screen.getByRole('option', { name: 'Synthetic User' })).toBeTruthy());
    fireEvent.change(screen.getAllByRole('combobox')[2], { target: { value: 'synthetic-user' } });
    fireEvent.click(screen.getByText('操作日志'));
    await waitFor(() => expect(mock.queries.some(q => q.table === 'audit_logs')).toBe(true));
    const query = mock.queries.filter(q => q.table === 'audit_logs').at(-1);
    expect(query.filters).toContainEqual(['user_id', 'synthetic-user']);
    expect(query.filters).toContainEqual(['details->>year', '2026']);
    expect(query.filters).toContainEqual(['details->>quarter', '3']);
    expect(query.filters).toContainEqual(['action_type', 'SUBMIT_QUARTERLY_DATA']);
    expect(mock.queries.some(q => q.table === 'quarterly_updates')).toBe(false);
  });
  it('reports progress query failure rather than zero coverage or fabricated unassigned projects', async () => {
    mock.read.mockImplementation((state: any) => state.table === 'building_assignments' ? { data: null, error: { message: 'assignment read failed' } } : base(state));
    render(<SubmissionManager />); fireEvent.click(screen.getByText('填报进度'));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('assignment read failed'));
    expect(screen.queryByText('0%')).toBeNull();
    expect(screen.queryByText('未分配楼宇')).toBeNull();
  });
  it('renders UUID/nested future drafts with names, revision, period, and zero values', async () => {
    mock.read.mockImplementation((state: any) => state.table === 'update_drafts' && state.from === 0 ? { data: [{ id: 'synthetic-draft-uuid', user_id: 'synthetic-user', tab: 'GradeA', revision: 7, record_year: 2026, record_quarter: 3, updated_at: '2026-10-01T00:00:00Z', draft_data: { 'synthetic-building': { qQuote: 0 }, __futureSupply__: { 'synthetic-future': { qQuote: '90' } } } }], error: null } : base(state));
    render(<SubmissionManager />); fireEvent.click(screen.getByText('草稿管理'));
    await waitFor(() => expect(screen.getByText('2 栋有草稿')).toBeTruthy());
    expect(screen.getByText(/版本 7/).textContent).toContain('2026 Q3');
    const row = screen.getByText('2 栋有草稿').closest('tr')!;
    fireEvent.click(row.querySelector('button')!);
    expect(screen.getByText('Synthetic Tower')).toBeTruthy();
    expect(screen.getByText('未来供应 · Synthetic Future')).toBeTruthy();
    expect(screen.getByText('0')).toBeTruthy();
    expect(screen.queryByText(/NaN/)).toBeNull();
  });
});

it('does not fabricate unassigned rows when the assignments read fails', async () => {
  mock.read.mockImplementation((state: any) => state.table === 'building_assignments' ? { data: null, error: { message: 'assignments unavailable' } } : base(state));
  render(<SubmissionManager />);
  await expect(mock.assignmentConfig.customFetch()).rejects.toThrow('assignments unavailable');
});

it('keeps the all-user denominator, deduplicated coverage, and history disclaimer', async () => {
  const buildings = Array.from({ length: 594 }, (_, id) => ({ id: `tower-${id}`, name: `Tower ${id}` }));
  const assignments = buildings.map((b, i) => ({ building_id: b.id, user_id: i < 103 ? 'admin-fixture' : 'editor-fixture' }));
  mock.read.mockImplementation((state: any) => {
    let rows;
    if (state.table === 'buildings') rows = buildings;
    else if (state.table === 'building_assignments') rows = assignments;
    else if (state.table === 'user_roles') rows = [{ user_id: 'admin-fixture', chinese_name: 'Admin Fixture' }, { user_id: 'editor-fixture', chinese_name: 'Editor Fixture' }];
    else if (state.table === 'get_quarterly_submission_summary') rows = assignments.slice(103, 315).map(a => ({ ...a, created_at: '2026-09-10T00:00:00Z' }));
    else return base(state);
    return { data: rows.slice(state.from, state.to + 1), error: null };
  });
  render(<SubmissionManager />); fireEvent.click(screen.getByText('填报进度'));
  await waitFor(() => expect(screen.getByText('594')).toBeTruthy());
  expect(screen.getByText('382')).toBeTruthy(); expect(screen.getByText('36%')).toBeTruthy();
  expect(screen.getByText('103')).toBeTruthy(); expect(screen.getByText('491')).toBeTruthy();
  expect(screen.getByText(/按当前分配责任统计全部用户/).textContent).toContain('含管理员');
  expect(screen.getByText(/按当前分配责任统计全部用户/).textContent).toContain('不等于字段完整');
});

it('discards a late expanded-user history response after changing quarters', async () => {
  let release!: (value: unknown) => void;
  const pending = new Promise(resolve => { release = resolve; });
  mock.read.mockImplementation((state: any) => {
    if (state.table === 'building_assignments') return { data: state.from ? [] : [{ building_id: 'synthetic-building', user_id: 'synthetic-user' }], error: null };
    if (state.table === 'quarterly_submissions') return state.from ? { data: [], error: null } : pending;
    return base(state);
  });
  render(<SubmissionManager />); fireEvent.click(screen.getByText('填报进度'));
  await waitFor(() => { expect((screen.getByRole('combobox', { name: '查看填报季度' }) as HTMLSelectElement).value).toBe('3'); expect(screen.getByRole('button', { name: '查看 Synthetic User 的上传记录' })).toBeTruthy(); });
  fireEvent.click(screen.getByRole('button', { name: '查看 Synthetic User 的上传记录' }));
  fireEvent.change(screen.getByRole('combobox', { name: '查看填报季度' }), { target: { value: '2' } });
  await act(async () => release({ data: [{ building_id: 'synthetic-building', created_at: '2026-09-10T00:00:00Z' }], error: null }));
  expect(screen.queryByText('上传记录（点击下载）')).toBeNull(); expect(mock.export).not.toHaveBeenCalled();
});

it('preserves an explicit viewed quarter when moving between admin tabs', async () => {
  render(<SubmissionManager />); fireEvent.click(screen.getByText('填报数据'));
  await waitFor(() => expect((screen.getAllByRole('combobox')[1] as HTMLSelectElement).value).toBe('3'));
  fireEvent.change(screen.getAllByRole('combobox')[1], { target: { value: '1' } });
  fireEvent.click(screen.getByText('草稿管理')); fireEvent.click(screen.getByText('填报数据'));
  expect((screen.getAllByRole('combobox')[1] as HTMLSelectElement).value).toBe('1');
  fireEvent.click(screen.getByText('填报进度'));
  expect((screen.getByRole('combobox', { name: '查看填报季度' }) as HTMLSelectElement).value).toBe('1');
});

it('reviews, exports, publishes and opens the next quarter through the real wizard', async () => {
  let currentQuarter = '3';
  mock.read.mockImplementation((state: { table: string }) => state.table === 'app_settings'
    ? { data: [{ key: 'current_submission_year', value: '2026' }, { key: 'current_submission_quarter', value: currentQuarter }], error: null }
    : base(state));
  const id = '11111111-1111-4111-8111-111111111111';
  const plan = {
    year: 2026, quarter: 3, nextYear: 2026, nextQuarter: 4, assigned: 2, submitted: 1, locked: 0,
    readyToOpen: false, version: 'a'.repeat(32), inserts: 1, updates: 0,
    gaps: [{ buildingId: id, buildingName: '合成缺口楼', owners: ['合成负责人'], hasComparison: false }],
    samples: [{ buildingId: id, buildingName: '合成提交楼', operation: 'insert', metrics: { total_area: 150, vacancy_rate: null }, previous: null }],
  };
  const fetch = vi.fn(async (_url, init?: RequestInit) => {
    if (init?.method !== 'POST') return Response.json(plan);
    const body = JSON.parse(String(init.body));
    if (body.action === 'publish') return Response.json({ ...plan, version: 'b'.repeat(32), locked: 1, inserts: 0, readyToOpen: true, samples: [] });
    currentQuarter = '4';
    return Response.json({ year: 2026, quarter: 4, futureAssignmentsCreated: 2 });
  });
  vi.stubGlobal('fetch', fetch);
  render(<SubmissionManager />);
  fireEvent.click(screen.getByText('填报进度'));
  fireEvent.click(await screen.findByRole('button', { name: '打开季度结转向导' }));
  expect(await screen.findByRole('heading', { name: '本季收数体检' })).toBeVisible();
  fireEvent.click(screen.getByText('尚未提交的楼宇（1 栋）'));
  expect(screen.getByText('合成负责人')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: '导出缺口清单' }));
  await waitFor(() => expect(mock.save).toHaveBeenCalledWith(expect.any(Blob), '2026Q3-收数缺口.csv'));

  fireEvent.click(screen.getByRole('button', { name: '查看待写入指标' }));
  expect(screen.getByText('合成提交楼 · 新增')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: '核定写入并锁定' }));
  const commit = within(await screen.findByRole('dialog', { name: '确认结转本季指标' }));
  expect(fetch).toHaveBeenCalledTimes(1);
  fireEvent.click(commit.getByRole('button', { name: '确认写入' }));

  expect(await screen.findByRole('heading', { name: '开启下一季度' })).toBeVisible();
  expect(screen.getByText('1 / 2')).toBeVisible();
  const start = screen.getByRole('button', { name: '开启 2026 Q4' });
  expect(start).toBeDisabled();
  fireEvent.click(screen.getByRole('checkbox', { name: /确认继续切季/ }));
  fireEvent.click(start);
  fireEvent.click(within(await screen.findByRole('dialog', { name: '确认开启下一季度' }))
    .getByRole('button', { name: '确认开启' }));
  expect(await screen.findByRole('heading', { name: '已开启2026 年第 4 季度' })).toBeVisible();
  expect(fetch.mock.calls.slice(1).map(([, init]) => JSON.parse(String(init?.body)))).toEqual([
    { action: 'publish', year: 2026, quarter: 3, version: 'a'.repeat(32) },
    { action: 'open', year: 2026, quarter: 3, version: 'b'.repeat(32), confirmGaps: true },
  ]);
  fireEvent.click(screen.getByText('填报进度'));
  expect(await screen.findByText('当前填报季度 · 2026 Q4')).toBeVisible();
  expect(screen.getByRole('combobox', { name: '查看填报季度' })).toHaveValue('4');
});

it('excludes inactive/unassigned projects and distinguishes global coverage from reassigned owner coverage', async () => {
  const datasets: Record<string, any[]> = {
    buildings: [{ id: 'active-assigned', name: 'Assigned' }, { id: 'active-unassigned', name: 'Unassigned' }],
    building_assignments: [{ building_id: 'active-assigned', user_id: 'new-owner' }, { building_id: 'inactive', user_id: 'new-owner' }],
    user_roles: [{ user_id: 'old-owner', chinese_name: 'Old Owner' }, { user_id: 'new-owner', chinese_name: 'New Owner' }],
    get_quarterly_submission_summary: ['active-assigned', 'active-unassigned', 'inactive'].map(building_id => ({ building_id, user_id: 'old-owner', created_at: '2026-09-01T00:00:00Z' })),
  };
  mock.read.mockImplementation((state: any) => datasets[state.table] ? { data: datasets[state.table].slice(state.from, state.to + 1), error: null } : base(state));
  render(<SubmissionManager />); fireEvent.click(screen.getByText('填报进度'));
  await waitFor(() => expect(screen.getByText('New Owner')).toBeTruthy());
  expect(screen.getByText('已分配楼宇（去重）').parentElement?.textContent).toBe('已分配楼宇（去重）1');
  expect(screen.getAllByText(/Q3 有记录/)[0].parentElement?.textContent).toContain('1');
  const cells = screen.getByText('New Owner').closest('tr')!.querySelectorAll('td');
  expect(cells[2].textContent).toBe('1'); expect(cells[3].textContent).toBe('0');
  expect(screen.queryByText('Old Owner')).toBeNull();
});


it('keeps the rollover entry available without consulting the old freeze flag', async () => {
  mock.read.mockImplementation((state: { table: string }) => state.table === 'get_quarterly_rollout_status'
    ? { data: { quarter_configuration_frozen: true }, error: null } : base(state));
  render(<SubmissionManager />);
  fireEvent.click(screen.getByText('填报进度'));
  expect(await screen.findByRole('button', { name: '打开季度结转向导' })).toBeEnabled();
  expect(mock.queries.some(query => query.table === 'get_quarterly_rollout_status')).toBe(false);
});

it('waits for the configured quarter and renders one complete coverage snapshot independently of names', async () => {
  let releaseConfig!: (value: unknown) => void;
  let releaseNames!: (value: unknown) => void;
  const config = new Promise(resolve => { releaseConfig = resolve; });
  const names = new Promise(resolve => { releaseNames = resolve; });
  let nameReads = 0;
  mock.read.mockImplementation(state => {
    if (state.table === 'app_settings') return config;
    if (state.table === 'user_roles' && state.from === 0 && nameReads++ === 0) return names;
    if (state.table === 'building_assignments' && state.from === 0) return {
      data: [{ building_id: 'synthetic-building', user_id: 'synthetic-user' }], error: null,
    };
    if (state.table === 'get_quarterly_submission_summary' && state.from === 0) return {
      data: [{ building_id: 'synthetic-building', user_id: 'synthetic-user', created_at: '2026-09-01T00:00:00Z' }], error: null,
    };
    return base(state);
  });
  render(<SubmissionManager />);
  fireEvent.click(screen.getByText('填报进度'));
  expect(mock.queries.some(query => query.table === 'get_quarterly_submission_summary')).toBe(false);
  await act(async () => releaseConfig({ data: settings, error: null }));
  expect(await screen.findByRole('region', { name: '填报进度总览' })).toHaveTextContent('100%');
  expect(screen.getByText('正在加载人员明细…')).toBeVisible();
  expect(mock.queries.filter(query => query.table === 'building_assignments').map(query => [query.columns, query.from])).toEqual([
    ['user_id, building_id', 0], ['user_id, building_id', 1],
  ]);
  expect(mock.queries.filter(query => query.table === 'get_quarterly_submission_summary').every(query => query.args.p_quarter === 3)).toBe(true);
  await act(async () => releaseNames({ data: null, error: { message: 'directory unavailable' } }));
  expect(await screen.findByRole('alert')).toHaveTextContent('directory unavailable');
  expect(screen.getByRole('region', { name: '填报进度总览' })).toHaveTextContent('100%');
  fireEvent.click(screen.getByRole('button', { name: '重试' }));
  expect(await screen.findByRole('button', { name: '查看 Synthetic User 的上传记录' })).toBeVisible();
  expect(mock.queries.filter(query => query.table === 'building_assignments')).toHaveLength(2);
});

it('opens upload history before the building directory and exports once the real names and grades are ready', async () => {
  let releaseBuildings!: (value: unknown) => void;
  const buildings = new Promise(resolve => { releaseBuildings = resolve; });
  mock.read.mockImplementation(state => {
    if (state.table === 'buildings' && state.columns?.includes('sort_order') && state.from === 0) return buildings;
    if (state.table === 'building_assignments' && state.from === 0) return {
      data: [{ building_id: 'synthetic-building', user_id: 'synthetic-user' }], error: null,
    };
    if (state.table === 'quarterly_submissions' && state.from === 0) return {
      data: [{ id: 'formal-1', building_id: 'synthetic-building', created_at: '2026-09-10T00:00:00Z', record_year: 2026, record_quarter: 3 }], error: null,
    };
    return base(state);
  });
  render(<SubmissionManager />);
  fireEvent.click(screen.getByText('填报进度'));
  fireEvent.click(await screen.findByRole('button', { name: '查看 Synthetic User 的上传记录' }));
  const batch = (await screen.findByText(/· 1项/)).closest('button')!;
  expect(batch).toBeDisabled();
  fireEvent.click(batch);
  expect(mock.export).not.toHaveBeenCalled();
  await act(async () => releaseBuildings({
    data: [{ id: 'synthetic-building', name: 'Synthetic Tower', grade: 'P', submarket: 'CBD', sort_order: 1 }], error: null,
  }));
  expect(batch).not.toBeDisabled();
  expect(batch).toHaveTextContent('含甲级');
  fireEvent.click(batch);
  await waitFor(() => expect(mock.export).toHaveBeenCalledTimes(1));
  expect(mock.export.mock.calls[0][1]).toMatch(/^2026Q3_.*_Synthetic User_.*_含甲级\.xlsx$/);
});

it('warns admins when the configured quarter lags and links the rollover wizard', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  try {
    vi.setSystemTime(new Date('2026-12-10T05:00:00Z'));
    render(<SubmissionManager />);
    fireEvent.click(screen.getByText('填报进度'));
    const lagBanner = await screen.findByRole('status', { name: '季度切换提醒' });
    expect(lagBanner).toHaveTextContent('日历已进入 2026 Q4');
    expect(screen.getByRole('button', { name: '打开季度结转向导' })).toBeEnabled();
  } finally {
    vi.useRealTimers();
  }
});
