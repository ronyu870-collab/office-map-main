import { formHarness } from '@/src/lib/drafts/__tests__/formHarness';
import { formDraft } from '@/src/lib/drafts/registry';
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('./adminRequest', () => ({
  authFetch: async (path: string) => {
    const params = new URL(path, location.origin).searchParams;
    const quarterKey = params.get('year') + 'Q' + params.get('quarter');
    const summary = { quarterKey, lockedCount: 0, fullSnapshotId: null, fullPublishedAt: null,
      rolledBack: false, live: null, draft: null };
    return params.get('summary') === '1' ? summary : {
      summary, pending: [], snapshots: [], history: [], published: false, publishedAt: null, snapshotId: null,
    };
  },
}));
vi.mock('@/src/lib/system-config/client', async () => {
  const { adminPermissions } = await import('@/src/lib/permissions/testing');
  const { DEFAULT_SYSTEM_CONFIG } = await import('@/src/lib/system-config/defaults');
  return { usePermissionContext: () => adminPermissions, useSystemConfig: () => DEFAULT_SYSTEM_CONFIG };
});
vi.mock('@/src/utils/criticalExport', () => ({ authorizeCriticalExport: vi.fn().mockResolvedValue(undefined) }));
import * as React from 'react';
import { act, fireEvent, render, screen, waitFor, within, cleanup } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
type QueryFilter = [field: string, value: unknown, operator?: 'lte' | 'or'];
type QueryState = {
  table: string;
  args?: Record<string, unknown>;
  filters: QueryFilter[];
  from: number;
  to: number;
  columns?: string;
  signal?: AbortSignal;
};
type QueryResponse = { data: unknown; error: { message: string } | null };
interface MockQuery extends PromiseLike<QueryResponse> {
  select(columns?: string): MockQuery;
  abortSignal(signal: AbortSignal): MockQuery;
  order(): MockQuery;
  eq(field: string, value: unknown): MockQuery;
  or(expression: string): MockQuery;
  lte(field: string, value: unknown): MockQuery;
  neq(): MockQuery;
  not(): MockQuery;
  in(): MockQuery;
  range(from: number, to: number): MockQuery;
}
type GridProps = Pick<React.ComponentProps<typeof import('./SubmissionGrid').SubmissionGrid>, 'loading' | 'emptyMessage' | 'columns'>
  & { data: readonly unknown[] };
type MaskedTextProps = Pick<React.ComponentProps<typeof import('@/src/components/demo').MaskedText>, 'children'>;

const mock = vi.hoisted(() => ({
  read: vi.fn<(state: QueryState) => QueryResponse | Promise<QueryResponse>>(),
  save: vi.fn<(file: Blob, filename: string) => void>(),
  report: vi.fn<typeof import('./quarterly-report/workbook').unifiedWorkbookBytes>(),
  renderActions: false,
  rawColumns: vi.fn<(columns: GridProps['columns']) => void>(),
  queries: [] as QueryState[],
}));
vi.mock('@/src/services/supabaseClient', () => {
  function query(table: string, args?: Record<string, unknown>) {
    const state: QueryState = { table, args, filters: [], from: 0, to: 499 };
    const q: MockQuery = {
      select(columns) { state.columns = columns; return q; },
      abortSignal(signal) { state.signal = signal; return q; },
      order: () => q,
      eq(field, value) { state.filters.push([field, value]); return q; },
      or(expression) { state.filters.push(['or', expression, 'or']); return q; },
      lte(field, value) { state.filters.push([field, value, 'lte']); return q; },
      neq: () => q,
      not: () => q,
      in: () => q,
      range(from, to) { state.from = from; state.to = to; return q; },
      then(resolve, reject) {
        mock.queries.push({ ...state });
        return Promise.resolve(mock.read(state)).then(resolve, reject);
      },
    };
    return q;
  }
  return { supabase: { from: query, rpc: query } };
});
vi.mock('./quarterly-report/workbook', () => ({ unifiedWorkbookBytes: mock.report, reportBytes: mock.report }));
vi.mock('file-saver', () => ({ default: mock.save }));
vi.mock('./ProjectAssignmentWorkbench', () => ({
  ProjectAssignmentWorkbench: ({ year, quarter }: { year: number; quarter: number }) => {
    const [filter] = React.useState(() => new URLSearchParams(window.location.search).get('filter'));
    return <div data-testid="assignment-filter">{year}Q{quarter} {filter || 'all'}</div>;
  },
}));
vi.mock('./BuildingSortManager', () => ({
  BuildingSortManager: ({ onSaved }: { onSaved?: () => void }) =>
    <button data-testid="building-sort-manager" onClick={onSaved}>楼宇排序内容</button>,
}));
vi.mock('./quarterly-report/RestoreVersionDialog', () => ({
  RestoreVersionDialog: ({ onRestored, projectName }: { onRestored: (name: string) => void; projectName: string }) =>
    <button onClick={() => onRestored(projectName)}>确认生成恢复版本</button>,
}));
vi.mock('./SubmissionGrid', () => ({
  SubmissionGrid: ({ data, loading, emptyMessage, columns }: GridProps) => {
    mock.rawColumns(columns);
    const actions = columns.find(column => column.headerName === '操作')?.cellRenderer;
    return <div data-testid="grid">{loading ? 'Loading' : data.length ? JSON.stringify(data) : emptyMessage}
      {mock.renderActions && actions && data.map((row, i) => <div key={i}>{actions({ data: row })}</div>)}
    </div>;
  },
  ProgressRenderer: () => null,
  DateRenderer: () => null,
}));
vi.mock('@/src/components/demo', () => ({ MaskedText: ({ children }: MaskedTextProps) => <>{children}</> }));
vi.mock('@/src/utils/audit', () => ({ logAction: vi.fn() }));
import { createWorkbook } from '@/src/lib/excel';
import { SubmissionManager } from './SubmissionManager';
import { AdminOperatorContext } from '@/src/app/admin/adminOperatorEmail';
import { useAppSession } from '@/src/components/SessionProvider';

const settings = [{ key: 'current_submission_year', value: '2026' }, { key: 'current_submission_quarter', value: '3' }];
function base(state: QueryState): QueryResponse {
  if (state.table === 'get_quarterly_rollout_status') return { data: { quarter_configuration_frozen: false }, error: null };
  if (state.table === 'project_assignment_snapshot_v1') {
    return {
      data: {
        projects: [],
        people: ['synthetic-user', 'new-owner', 'admin-fixture', 'editor-fixture', 'A', 'B', 'C', 'u'].map(id => ({ id, name: id })),
      },
      error: null,
    };
  }
  if (state.table === 'app_settings') return { data: settings, error: null };
  if (state.from > 0) return { data: [], error: null };
  if (state.table === 'user_roles') return { data: [{ user_id: 'synthetic-user', chinese_name: 'Synthetic User' }], error: null };
  if (state.table === 'buildings') return { data: [{ id: 'synthetic-building', name: 'Synthetic Tower', grade: 'A' }], error: null };
  if (state.table === 'future_supplies') return { data: [{ id: 'synthetic-future', name: 'Synthetic Future' }], error: null };
  return { data: [], error: null };
}
beforeEach(() => {
  window.history.replaceState(null, '', '/admin?section=submissions');
  mock.read.mockImplementation(base);
  mock.save.mockClear();
  mock.report.mockReset().mockResolvedValue(new Uint8Array([80, 75]));
  mock.queries.length = 0;
  mock.renderActions = false;
});
afterEach(cleanup);

describe('admin submission UI regressions', () => {
  it('缺失填报配置时保留异常提示，恢复后才显示全员开放季度并开放切换入口', async () => {
    let missing = true;
    mock.read.mockImplementation(state => state.table === 'app_settings' && missing ? { data: [], error: null } : base(state));
    render(<SubmissionManager />);
    expect(await screen.findByRole('alert')).toHaveTextContent('当前填报季度配置无效');
    expect(screen.queryByText(/全员开放/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '切换开放季度' })).toBeDisabled();
    missing = false;
    fireEvent.click(screen.getByRole('button', { name: '重试' }));
    expect(await screen.findByText('全员开放 2026 Q3')).toBeVisible();
    expect(screen.queryByText(/当前填报季度配置无效/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '切换开放季度' })).toBeEnabled();
  });

  it('当前季度过滤无效负责人，从历史直改返回时保留统计季度与旧负责人', async () => {
    mock.read.mockImplementation(state => {
      if (state.table === 'building_assignments') return { data: state.from ? [] : [{ building_id: 'synthetic-building', user_id: 'left' }], error: null };
      if (state.table === 'user_roles') return { data: state.from ? [] : [{ user_id: 'left', chinese_name: '往期同事' }], error: null };
      return base(state);
    });
    const first = render(<SubmissionManager />);
    await waitFor(() => expect(screen.getByRole('region', { name: '填报进度总览' })).toHaveTextContent('未分配 1'));
    expect(screen.queryByText('往期同事')).toBeNull();
    first.unmount();
    window.history.replaceState(null, '', '/admin?section=submissions&tab=overview&returnYear=2026&returnQuarter=2');
    render(<SubmissionManager />);
    await waitFor(() => expect(screen.getByRole('region', { name: '填报进度总览' })).toHaveTextContent('已分配 1'));
    expect(screen.getByRole('combobox', { name: '统计季度' })).toHaveValue('2');
    expect(screen.getByRole('button', { name: '查看 往期同事 的上传记录' })).toBeVisible();
  });

  it('loads the configured quarter, exports unified workbook across all pages, and reloads audit trail on quarter change', async () => {
    let release!: (value: QueryResponse) => void;
    const pending = new Promise<QueryResponse>(resolve => { release = resolve; });
    mock.read.mockImplementation(state => {
      if (state.table !== 'quarterly_submissions') return base(state);
      const q = state.filters.find(([field]) => field === 'record_quarter')?.[1];
      if (q === 2) return pending;
      return {
        data: Array.from({ length: 1107 }, (_, id) => ({
          id: String(id),
          building_id: 'synthetic-building',
          user_id: 'synthetic-user',
          record_year: 2026,
          record_quarter: q,
          created_at: '2026-07-01T00:00:00Z',
          total_area: 100,
          net_effective_rent: 240,
          vacant_area: 10,
          vacancy_rate: 10,
        })).slice(state.from, Math.min(state.to + 1, state.from + 100)),
        error: null,
      };
    });
    render(<SubmissionManager />);
    fireEvent.click(screen.getByRole('tab', { name: '核查与发布' }));
    await screen.findByText('甲级写字楼');
    expect(screen.getByRole('combobox', { name: '统计季度' })).toHaveValue('3');
    expect(mock.queries.some(q => q.table === 'quarterly_submissions' && q.from >= 1000 && q.filters.some(f => f[0] === 'created_at' && f[2] === 'lte'))).toBe(true);
    fireEvent.click(screen.getByRole('tab', { name: '提交流水与修改痕迹' }));
    await screen.findByText('1107 条记录');
    expect(mock.rawColumns.mock.lastCall?.[0][0]).toMatchObject({ field: 'building_id', pinned: 'left', lockPinned: true });
    expect(mock.rawColumns.mock.lastCall?.[0].reduce((width, column) => width + (column.width ?? 0), 0)).toBeLessThan(1750);

    const stockReads = () => mock.queries.filter(q => q.table === 'quarterly_submissions').length;
    const loaded = stockReads();
    const exportBtn = screen.getByRole('button', { name: /导出总表/ });
    await waitFor(() => expect(exportBtn).not.toBeDisabled());
    fireEvent.click(exportBtn);
    fireEvent.click(screen.getByRole('menuitem', { name: /导出全部楼宇总表/ }));
    await waitFor(() => expect(mock.save).toHaveBeenCalledTimes(1));
    expect(mock.report).toHaveBeenCalledTimes(1);
    expect(stockReads()).toBe(loaded);
    expect(mock.report.mock.calls[0][0].raw).toHaveLength(1107);
    expect(mock.report.mock.calls[0][0].latest).toHaveLength(1);
    expect(mock.report.mock.calls[0][0].latest[0].source.id).toBe('1106');
    expect(mock.save.mock.calls[0][1]).toBe('季度总表_2026Q3.xlsx');

    fireEvent.change(screen.getByRole('combobox', { name: '统计季度' }), { target: { value: '2' } });
    expect(screen.getByTestId('grid').textContent).toBe('Loading');
    await act(async () => release({ data: [], error: null }));
    await screen.findByText('0 条记录');
  });

  it('reads current audit events with both selected quarter and user filters', async () => {
    render(<SubmissionManager />);
    fireEvent.click(screen.getByRole('tab', { name: '核查与发布' }));
    fireEvent.click(screen.getByRole('tab', { name: '提交流水与修改痕迹' }));
    await waitFor(() => expect(screen.getByRole('option', { name: 'Synthetic User' })).toBeTruthy());
    const userSelect = screen.getByRole('option', { name: 'Synthetic User' }).closest('select')!;
    fireEvent.change(userSelect, { target: { value: 'synthetic-user' } });
    fireEvent.click(screen.getByText('操作日志'));
    await waitFor(() => expect(mock.queries.some(q => q.table === 'audit_logs')).toBe(true));
    const query = mock.queries.filter(q => q.table === 'audit_logs').at(-1)!;
    expect(query.filters).toContainEqual(['or', 'user_id.eq.synthetic-user,details->>owner_user_id.eq.synthetic-user', 'or']);
    expect(query.filters).toContainEqual(['details->>year', '2026']);
    expect(query.filters).toContainEqual(['details->>quarter', '3']);
    expect(query.filters).toContainEqual(['or',
      'action_type.eq.SUBMIT_QUARTERLY_DATA,and(action_type.eq.ADMIN_QUARTERLY_OVERRIDE,target_table.eq.quarterly_submissions)', 'or']);
    expect(mock.queries.some(q => q.table === 'quarterly_updates')).toBe(false);
  });

  it('reports progress query failure rather than zero coverage or fabricated unassigned projects', async () => {
    mock.read.mockImplementation(state => state.table === 'building_assignments' ? { data: null, error: { message: 'assignment read failed' } } : base(state));
    render(<SubmissionManager />);
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('请检查网络或权限后重试'));
    expect(screen.queryByText('0%')).toBeNull();
    expect(screen.queryByText('未分配楼宇')).toBeNull();
  });

  it('renders UUID/nested future drafts with direct links, no internal labels and zero values', async () => {
    mock.read.mockImplementation(state => state.table === 'update_drafts' && state.from === 0 ? {
      data: [{
        id: 'synthetic-draft-uuid',
        user_id: 'synthetic-user',
        tab: 'GradeA',
        revision: 7,
        record_year: 2026,
        record_quarter: 3,
        updated_at: '2026-10-01T00:00:00Z',
        draft_data: { 'synthetic-building': { qQuote: 0 }, __futureSupply__: { 'synthetic-future': { qQuote: '90' } } },
      }],
      error: null,
    } : base(state));
    render(<SubmissionManager />);
    const draftSummary = await screen.findByText('草稿明细');
    fireEvent.click(draftSummary);
    expect(within(draftSummary.closest('details')!).getByText('0')).toBeVisible();
    expect(screen.getByText('Synthetic Tower').closest('li')).toHaveAttribute('data-status', 'draft');
    fireEvent.click(screen.getByRole('button', { name: /未来供应 ·/ }));
    const future = await screen.findByText('Synthetic Future');
    expect(future.closest('li')).toHaveAttribute('data-status', 'draft');
    expect(future.closest('a')).toHaveAttribute('href', '/update?mode=all&buildingId=synthetic-future&year=2026&quarter=3&returnYear=2026&returnQuarter=3&returnTo=%2Fadmin%3Fsection%3Dsubmissions%26tab%3Doverview%26returnYear%3D2026%26returnQuarter%3D3');
    expect(document.body.textContent).not.toMatch(/版本|SHA-256|催办|草稿管理|不等于字段完整/);
    expect(screen.queryByText(/NaN/)).toBeNull();
  });
});

it('does not fabricate unassigned rows when the assignments read fails', async () => {
  mock.read.mockImplementation(state => state.table === 'building_assignments' ? { data: null, error: { message: 'assignments unavailable' } } : base(state));
  render(<SubmissionManager />);
  expect(await screen.findByRole('alert')).toHaveTextContent('请检查网络或权限后重试');
});

it('keeps the all-user denominator, deduplicated coverage, and one-click reminder copy', async () => {
  const buildings = Array.from({ length: 594 }, (_, id) => ({ id: `tower-${id}`, name: `Tower ${id}` }));
  const assignments = buildings.map((b, i) => ({ building_id: b.id, user_id: i < 103 ? 'admin-fixture' : 'editor-fixture' }));
  mock.read.mockImplementation(state => {
    let rows;
    if (state.table === 'buildings') rows = buildings;
    else if (state.table === 'building_assignments') rows = assignments;
    else if (state.table === 'user_roles') rows = [{ user_id: 'admin-fixture', chinese_name: 'Admin Fixture' }, { user_id: 'editor-fixture', chinese_name: 'Editor Fixture' }];
    else if (state.table === 'get_quarterly_submission_summary') rows = assignments.slice(103, 315).map(a => ({ ...a, created_at: '2026-09-10T00:00:00Z' }));
    else return base(state);
    return { data: rows.slice(state.from, state.to + 1), error: null };
  });
  const writeText = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
  render(<SubmissionManager />);
  await waitFor(() => expect(screen.getByRole('region', { name: '填报进度总览' })).toHaveTextContent('已分配 594'));
  fireEvent.click(screen.getByRole('button', { name: '筛选' }));
  expect(screen.getByText('完全未动 382')).toBeVisible();
  expect(screen.getByText('36%')).toBeVisible();
  expect(screen.getByRole('button', { name: '查看 Admin Fixture 的上传记录' }).closest('article')).toHaveTextContent('已交 0/103');
  expect(screen.getByRole('button', { name: '查看 Editor Fixture 的上传记录' }).closest('article')).toHaveTextContent('已交 212/491');
  fireEvent.click(screen.getByRole('button', { name: '复制待交名单' }));
  await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
  expect(writeText.mock.calls[0][0]).toContain('Admin Fixture（还差 103 栋）');
});

it('discards a late expanded-user history response after changing quarters', async () => {
  let release!: (value: QueryResponse) => void;
  const pending = new Promise<QueryResponse>(resolve => { release = resolve; });
  mock.read.mockImplementation(state => {
    if (state.table === 'building_assignments') return { data: state.from ? [] : [{ building_id: 'synthetic-building', user_id: 'synthetic-user' }], error: null };
    if (state.table === 'quarterly_submissions') return state.from ? { data: [], error: null } : pending;
    return base(state);
  });
  render(<SubmissionManager />);
  await waitFor(() => {
    expect((screen.getByRole('combobox', { name: '统计季度' }) as HTMLSelectElement).value).toBe('3');
    expect(screen.getByRole('button', { name: '查看 Synthetic User 的上传记录' })).toBeTruthy();
  });
  fireEvent.click(screen.getByRole('button', { name: '查看 Synthetic User 的上传记录' }));
  fireEvent.change(screen.getByRole('combobox', { name: '统计季度' }), { target: { value: '2' } });
  await act(async () => release({ data: [{ building_id: 'synthetic-building', created_at: '2026-09-10T00:00:00Z' }], error: null }));
  expect(screen.queryByText('上传记录（点击下载）')).toBeNull();
  expect(mock.save).not.toHaveBeenCalled();
});

it('preserves an explicit viewed quarter when moving between admin tabs', async () => {
  render(<SubmissionManager />);
  fireEvent.click(screen.getByRole('tab', { name: '核查与发布' }));
  await waitFor(() => expect((screen.getByRole('combobox', { name: '统计季度' }) as HTMLSelectElement).value).toBe('3'));
  fireEvent.change(screen.getByRole('combobox', { name: '统计季度' }), { target: { value: '1' } });
  fireEvent.click(screen.getByRole('tab', { name: '收数与催收' }));
  fireEvent.click(screen.getByRole('tab', { name: '核查与发布' }));
  expect((screen.getByRole('combobox', { name: '统计季度' }) as HTMLSelectElement).value).toBe('1');
});

it('refreshes configured period after saving via modal and keeps it correct across tab switches', async () => {
  let currentQuarter = '3';
  mock.read.mockImplementation(state => {
    if (state.table === 'set_current_submission_period_v2') { currentQuarter = '4'; return { data: null, error: null }; }
    if (state.table === 'app_settings') return { data: [{ key: 'current_submission_year', value: '2026' }, { key: 'current_submission_quarter', value: currentQuarter }], error: null };
    return base(state);
  });
  render(<SubmissionManager />);
  await screen.findByText('全员开放 2026 Q3');
  fireEvent.click(screen.getByRole('button', { name: '切换开放季度' }));
  fireEvent.change(await screen.findByRole('combobox', { name: '配置填报季度' }), { target: { value: '4' } });
  fireEvent.click(screen.getByRole('button', { name: '确认切换' }));
  await waitFor(() => expect(mock.queries.filter(q => q.table === 'app_settings').length).toBe(2));
  await screen.findByText('全员开放 2026 Q4');
  expect((screen.getByRole('combobox', { name: '统计季度' }) as HTMLSelectElement).value).toBe('4');
});

it('excludes inactive/unassigned projects and distinguishes global coverage from reassigned owner coverage', async () => {
  const datasets: Record<string, unknown[]> = {
    buildings: [{ id: 'active-assigned', name: 'Assigned' }, { id: 'active-unassigned', name: 'Unassigned' }],
    building_assignments: [{ building_id: 'active-assigned', user_id: 'new-owner' }, { building_id: 'inactive', user_id: 'new-owner' }],
    user_roles: [{ user_id: 'old-owner', chinese_name: 'Old Owner' }, { user_id: 'new-owner', chinese_name: 'New Owner' }],
    get_quarterly_submission_summary: ['active-assigned', 'active-unassigned', 'inactive'].map(building_id => ({ building_id, user_id: 'old-owner', created_at: '2026-09-01T00:00:00Z' })),
  };
  mock.read.mockImplementation(state => datasets[state.table] ? { data: datasets[state.table].slice(state.from, state.to + 1), error: null } : base(state));
  render(<SubmissionManager />);
  const card = (await screen.findByRole('button', { name: '查看 New Owner 的上传记录' })).closest('article');
  const overview = screen.getByRole('region', { name: '填报进度总览' });
  expect(overview).toHaveTextContent('已分配 1');
  expect(overview).toHaveTextContent('未分配 1');
  expect(overview).toHaveTextContent('100%');
  expect(card).toHaveTextContent('已交 0/1 · 0%');
  expect(screen.queryByText('Old Owner')).toBeNull();
});

describe('quarter configuration rollout guard', () => {
  it.each([
    { name: 'frozen', response: { data: { quarter_configuration_frozen: true }, error: null }, message: /季度切换暂时关闭/ },
    { name: 'read error', response: { data: null, error: { message: 'synthetic rollout status unavailable' } }, message: /季度切换状态读取失败/ },
    { name: 'unknown status', response: { data: {}, error: null }, message: /季度切换状态读取失败/ },
  ])('blocks configuration save and setter RPC when rollout status is $name', async ({ response, message }) => {
    mock.read.mockImplementation(state => state.table === 'get_quarterly_rollout_status' ? response : base(state));
    render(<SubmissionManager />);
    await screen.findByText('全员开放 2026 Q3');
    fireEvent.click(screen.getByRole('button', { name: '切换开放季度' }));
    await screen.findByText(message);
    const save = screen.getByRole('button', { name: '确认切换' });
    expect(save).toBeDisabled();
    fireEvent.change(screen.getByRole('combobox', { name: '配置填报季度' }), { target: { value: '4' } });
    fireEvent.click(save);
    expect(mock.queries.some(query => query.table === 'set_current_submission_period_v2')).toBe(false);
    if (response.data && 'quarter_configuration_frozen' in response.data) {
      expect(screen.getByText(message)).toHaveTextContent('仍可保存草稿和提交');
    }
  });

  it('keeps configuration save blocked while status is loading and enables it only after explicit false', async () => {
    let release!: (value: QueryResponse) => void;
    const pending = new Promise<QueryResponse>(resolve => { release = resolve; });
    mock.read.mockImplementation(state => state.table === 'get_quarterly_rollout_status' ? pending : base(state));
    render(<SubmissionManager />);
    await screen.findByText('全员开放 2026 Q3');
    fireEvent.click(screen.getByRole('button', { name: '切换开放季度' }));
    const save = await screen.findByRole('button', { name: '确认切换' });
    expect(save).toBeDisabled();
    fireEvent.click(save);
    expect(mock.queries.some(query => query.table === 'set_current_submission_period_v2')).toBe(false);
    await act(async () => release({ data: { quarter_configuration_frozen: false }, error: null }));
    await waitFor(() => expect(save).toBeEnabled());
    expect(mock.queries.some(query => query.table === 'set_current_submission_period_v2')).toBe(false);
  });
});

it('waits for the configured quarter and renders one complete coverage snapshot independently of names', async () => {
  let releaseConfig!: (value: QueryResponse) => void;
  let releaseNames!: (value: QueryResponse) => void;
  const config = new Promise<QueryResponse>(resolve => { releaseConfig = resolve; });
  const names = new Promise<QueryResponse>(resolve => { releaseNames = resolve; });
  let nameReads = 0;
  mock.read.mockImplementation(state => {
    if (state.table === 'app_settings') return config;
    if (state.table === 'user_roles' && state.from === 0 && nameReads++ === 0) return names;
    if (state.table === 'building_assignments' && state.from === 0) {
      return { data: [{ building_id: 'synthetic-building', user_id: 'synthetic-user' }], error: null };
    }
    if (state.table === 'get_quarterly_submission_summary' && state.from === 0) {
      return { data: [{ building_id: 'synthetic-building', user_id: 'synthetic-user', created_at: '2026-09-01T00:00:00Z' }], error: null };
    }
    return base(state);
  });
  render(<SubmissionManager />);
  expect(mock.queries.some(query => query.table === 'get_quarterly_submission_summary')).toBe(false);
  await act(async () => releaseConfig({ data: settings, error: null }));
  expect(await screen.findByRole('region', { name: '填报进度总览' })).toHaveTextContent('100%');
  expect(screen.getByText('正在加载人员明细…')).toBeVisible();
  expect(mock.queries.filter(query => query.table === 'building_assignments').map(query => [query.columns, query.from])).toEqual([
    ['user_id, building_id', 0], ['user_id, building_id', 1],
  ]);
  expect(mock.queries.filter(query => query.table === 'get_quarterly_submission_summary').every(query => query.args?.p_quarter === 3)).toBe(true);
  await act(async () => releaseNames({ data: null, error: { message: 'directory unavailable' } }));
  expect(await screen.findByRole('alert')).toHaveTextContent('请检查网络或权限后重试');
  expect(screen.getByRole('region', { name: '填报进度总览' })).toHaveTextContent('100%');
  fireEvent.click(screen.getByRole('button', { name: '重试' }));
  expect(await screen.findByRole('button', { name: '查看 Synthetic User 的上传记录' })).toBeVisible();
  expect(mock.queries.filter(query => query.table === 'building_assignments')).toHaveLength(2);
});

it('opens upload history before the building directory and exports once the real names and grades are ready', async () => {
  let releaseBuildings!: (value: QueryResponse) => void;
  const buildings = new Promise<QueryResponse>(resolve => { releaseBuildings = resolve; });
  mock.read.mockImplementation(state => {
    if (state.table === 'buildings' && state.columns?.includes('sort_order') && state.from === 0) return buildings;
    if (state.table === 'building_assignments' && state.from === 0) {
      return { data: [{ building_id: 'synthetic-building', user_id: 'synthetic-user' }], error: null };
    }
    if (state.table === 'quarterly_submissions' && state.from === 0) {
      return { data: [{ id: 'formal-1', building_id: 'synthetic-building', created_at: '2026-09-10T00:00:00Z', record_year: 2026, record_quarter: 3 }], error: null };
    }
    return base(state);
  });
  render(<SubmissionManager />);
  fireEvent.click(await screen.findByRole('button', { name: '查看 Synthetic User 的上传记录' }, { timeout: 5000 }));
  const batch = (await screen.findByText(/· 1项/)).closest('button')!;
  expect(batch).toBeDisabled();
  fireEvent.click(batch);
  expect(mock.save).not.toHaveBeenCalled();
  await act(async () => releaseBuildings({
    data: [{ id: 'synthetic-building', name: 'Synthetic Tower', grade: 'P', submarket: 'CBD', sort_order: 1 }],
    error: null,
  }));
  expect(batch).not.toBeDisabled();
  expect(batch).toHaveTextContent('含甲级');
  fireEvent.click(batch);
  await waitFor(() => expect(mock.save).toHaveBeenCalledTimes(1), { timeout: 5000 });
  expect(mock.save.mock.calls[0][1]).toMatch(/^2026Q3_.*_Synthetic User_.*_含甲级\.xlsx$/);
  const data = await new Promise<ArrayBuffer>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.onerror = reject;
    reader.readAsArrayBuffer(mock.save.mock.calls[0][0]);
  });
  const workbook = createWorkbook();
  await workbook.xlsx.load(data);
  const sheet = workbook.getWorksheet('填报数据')!;
  expect(sheet.getCell('A2').value).toBe('Synthetic Tower');
  expect(sheet.getCell('B2').value).toBe(2026);
  expect(sheet.getCell('D2').value).toBeNull();
});

it('warns admins when configured quarter lags behind the calendar window and opens prefilled switch modal', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  try {
    vi.setSystemTime(new Date('2026-12-10T05:00:00Z'));
    render(<SubmissionManager />);
    const lagBanner = await screen.findByRole('status', { name: '季度切换提醒' });
    expect(lagBanner).toHaveTextContent('当前开放 2026 Q3，已进入 2026 Q4 填报窗口');
    fireEvent.click(await screen.findByRole('button', { name: '切换至 2026 Q4' }));
    expect((await screen.findByRole('combobox', { name: '配置填报季度' }) as HTMLSelectElement).value).toBe('4');
    expect(screen.getByText(/切换至 2026 Q4 后，旧季度未提交草稿将自动转入历史参考/)).toBeInTheDocument();
  } finally {
    vi.useRealTimers();
  }
});

it('has one quarter bar, four direct tabs and follows URL history', async () => {
  window.history.replaceState(null, '', '/admin?section=submissions&tab=sort');
  render(<SubmissionManager />);
  // Legacy ?tab=sort opens the building sort dialog automatically
  expect(await screen.findByTestId('building-sort-manager')).toBeVisible();
  expect(screen.getAllByRole('tab').map(t => t.textContent)).toEqual(['收数与催收', '核查与发布', '项目分配', '历史补录']);
  // Close dialog via Escape or close button
  fireEvent.keyDown(window, { key: 'Escape' });
  const review = screen.getByRole('tab', { name: '核查与发布' });
  act(() => review.focus());
  fireEvent.click(review);
  expect(window.location.search).toBe('?section=submissions&tab=review');
  expect(review).toHaveAttribute('aria-selected', 'true');
  expect(review).toHaveFocus();
  act(() => {
    window.history.replaceState(null, '', '/admin?section=submissions&tab=overview');
    window.dispatchEvent(new PopStateEvent('popstate'));
  });
  expect(screen.getByRole('tab', { name: '收数与催收' })).toHaveAttribute('aria-selected', 'true');
  // Clicking top-right sort button opens the sort dialog
  fireEvent.click(screen.getByRole('button', { name: '楼宇排序设置' }));
  expect(await screen.findByTestId('building-sort-manager')).toBeVisible();
});

it('opens the native assignment link and restores its initial filter on back and forward', async () => {
  window.history.replaceState(null, '', '/admin?section=submissions&tab=overview&quarter=2026Q3');
  render(<SubmissionManager />);
  const jump = await screen.findByRole('link', { name: /查看未分配项目/ });
  const target = '/admin?section=submissions&tab=assign&quarter=2026Q3&filter=unassigned';
  expect(jump).toHaveAttribute('href', target);
  fireEvent.click(jump);
  expect(await screen.findByTestId('assignment-filter')).toHaveTextContent('2026Q3 unassigned');
  const clear = screen.getByRole('link', { name: '清除未分配筛选' });
  expect(clear).toHaveAttribute('href', '/admin?section=submissions&tab=assign&quarter=2026Q3');
  fireEvent.click(clear);
  expect(window.location.search).not.toContain('filter');
  expect(screen.getByTestId('assignment-filter')).toHaveTextContent('2026Q3 all');
  act(() => {
    window.history.replaceState(null, '', target.replace('2026Q3', '2026Q2'));
    window.dispatchEvent(new PopStateEvent('popstate'));
  });
  expect(await screen.findByTestId('assignment-filter')).toHaveTextContent('2026Q2 unassigned');
});

it('matches drafts to the assigned project, owner and quarter, prioritizing a formal submission', async () => {
  const ids = ['A', 'B', 'C'];
  const rows: Record<string, unknown[]> = {
    buildings: ids.map(id => ({ id, name: id })),
    user_roles: ids.map(user_id => ({ user_id, chinese_name: '同事' + user_id })),
    building_assignments: ids.map(user_id => ({ user_id, building_id: user_id })),
    get_quarterly_submission_summary: [{ user_id: 'A', building_id: 'A', created_at: '2026-07-01' }],
    update_drafts: ids.map(user_id => ({
      user_id,
      record_year: 2026,
      record_quarter: user_id === 'C' ? 2 : 3,
      draft_data: { [user_id]: { qQuote: 0 } },
      id: user_id,
      updated_at: '2026-07-01',
    })),
  };
  mock.read.mockImplementation(state => rows[state.table] ? { data: rows[state.table].slice(state.from, state.to + 1), error: null } : base(state));
  render(<SubmissionManager />);
  for (const [i, label] of ['已交', '有草稿未提交', '待提交'].entries()) {
    const row = (await screen.findByText(ids[i])).closest('li');
    expect(row).toHaveTextContent(label);
    expect(row?.querySelector('[class*="bg-' + ['emerald', 'orange', 'red'][i] + '-50"]')).toBeTruthy();
  }
  fireEvent.click(screen.getByRole('button', { name: '筛选' }));
  fireEvent.click(screen.getByRole('button', { name: '有草稿未提交 1' }));
  const projectList = within(screen.getByRole('region', { name: '项目进度' }));
  expect(projectList.getAllByRole('link')).toHaveLength(1);
  expect(projectList.getByRole('link')).toHaveAttribute('href', '/update?mode=all&buildingId=B&year=2026&quarter=3&returnYear=2026&returnQuarter=3&returnTo=%2Fadmin%3Fsection%3Dsubmissions%26tab%3Doverview%26returnYear%3D2026%26returnQuarter%3D3');
});

it('filters the actual record query by admin source and resets it when unchecked', async () => {
  render(<SubmissionManager />);
  fireEvent.click(screen.getByRole('tab', { name: '核查与发布' }));
  fireEvent.click(screen.getByRole('tab', { name: '提交流水与修改痕迹' }));
  await waitFor(() => expect(screen.getByRole('button', { name: /导出总表/ })).toBeEnabled());
  const toggle = screen.getByRole('checkbox', { name: '仅看管理员改过的记录' });
  const last = () => mock.queries.filter(q => q.table === 'quarterly_submissions' && q.columns === '*').at(-1)?.filters;
  fireEvent.click(toggle);
  await waitFor(() => expect(last()).toContainEqual(['submission_source', 'admin_override']));
  fireEvent.click(screen.getByText('操作日志'));
  await waitFor(() => expect(mock.queries.filter(q => q.table === 'audit_logs').at(-1)?.filters)
    .toContainEqual(['action_type', 'ADMIN_QUARTERLY_OVERRIDE']));
  fireEvent.click(toggle);
  await waitFor(() => expect(last()).not.toContainEqual(['submission_source', 'admin_override']));
});

it('matches admin override operator in user filter and filters audit rows by building search', async () => {
  mock.read.mockImplementation(state => {
    if (state.table === 'buildings') {
      return {
        data: state.from ? [] : [
          { id: 'b-nci', name: '新华保险大厦（NCI）', grade: 'A', submarket: 'CBD' },
          { id: 'b-cwtc', name: '国贸大厦A座', grade: 'P', submarket: 'CBD' },
        ],
        error: null,
      };
    }
    if (state.table === 'user_roles') {
      return {
        data: state.from ? [] : [
          { user_id: 'admin-yu', chinese_name: '余航' },
          { user_id: 'owner-liu', chinese_name: '刘韵清' },
        ],
        error: null,
      };
    }
    if (state.table === 'quarterly_submissions') {
      return {
        data: state.from ? [] : [
          {
            id: 'sub-nci',
            building_id: 'b-nci',
            user_id: 'owner-liu',
            owner_user_id: 'owner-liu',
            owner_user_name: '刘韵清',
            actual_operator_id: 'admin-yu',
            actual_operator_name: '余航',
            submission_source: 'admin_override',
            record_year: 2026,
            record_quarter: 3,
            created_at: '2026-12-17T12:45:00Z',
            notes: '不对外租赁了，集团自用',
          },
          {
            id: 'sub-cwtc',
            building_id: 'b-cwtc',
            user_id: 'owner-liu',
            owner_user_id: 'owner-liu',
            owner_user_name: '刘韵清',
            actual_operator_id: 'owner-liu',
            actual_operator_name: '刘韵清',
            submission_source: 'self',
            record_year: 2026,
            record_quarter: 3,
            created_at: '2026-12-16T08:00:00Z',
            notes: '',
          },
        ],
        error: null,
      };
    }
    return base(state);
  });
  render(<SubmissionManager />);
  fireEvent.click(screen.getByRole('tab', { name: '核查与发布' }));
  fireEvent.click(screen.getByRole('tab', { name: '提交流水与修改痕迹' }));
  await screen.findByText('2 条记录');

  const userSelect = (await screen.findByRole('option', { name: '余航' })).closest('select')!;
  fireEvent.change(userSelect, { target: { value: 'admin-yu' } });
  await waitFor(() => {
    const query = mock.queries.filter(q => q.table === 'quarterly_submissions' && q.columns === '*').at(-1);
    expect(query?.filters).toContainEqual([
      'or',
      'user_id.eq.admin-yu,owner_user_id.eq.admin-yu,actual_operator_id.eq.admin-yu',
      'or',
    ]);
  });

  fireEvent.change(screen.getByRole('searchbox', { name: '搜索存量提交记录' }), { target: { value: '新华' } });
  expect(screen.getByText('1 / 2 条记录')).toBeVisible();
  expect(screen.getByTestId('grid').textContent).toContain('sub-nci');
  expect(screen.getByTestId('grid').textContent).not.toContain('sub-cwtc');
});

it('attributes future supply overrides to the assigned owner and filters by market, grade and owner', async () => {
  const datasets: Record<string, unknown[]> = {
    future_supplies: [
      { id: 'new', name: '未来金融中心', grade: 'P', submarket: '金融街' },
      { id: 'other', name: '未来花园', grade: 'BP', submarket: '亦庄' },
    ],
    user_roles: [{ user_id: 'u', chinese_name: '填报人' }, { user_id: 'admin', chinese_name: '管理人' }],
    future_supply_assignments: [{ future_supply_id: 'new', user_id: 'u' }],
    future_supply_submissions: [{ future_supply_id: 'new', user_id: 'admin', owner_user_id: 'u' }],
  };
  mock.read.mockImplementation(state => datasets[state.table] ? { data: datasets[state.table].slice(state.from, state.to + 1), error: null } : base(state));
  render(<SubmissionManager />);
  fireEvent.click(await screen.findByRole('button', { name: '未来供应 · 2' }));
  expect((await screen.findByText('未来金融中心')).closest('li')).toHaveAttribute('data-status', 'submitted');
  expect(screen.getByRole('button', { name: '填报人' }).closest('article')).toHaveTextContent('已交 1/1 · 100%');
  expect(screen.queryByText('管理人')).toBeNull();
  const projectList = within(screen.getByRole('region', { name: '项目进度' }));
  fireEvent.click(screen.getByRole('button', { name: '筛选' }));
  for (const [label, value] of [['大类', 'A'], ['商圈', '金融街'], ['负责人', 'u']]) {
    fireEvent.change(screen.getByRole('combobox', { name: label }), { target: { value } });
    expect(projectList.getAllByRole('link')).toHaveLength(1);
    expect(projectList.getByRole('link')).toHaveTextContent('未来金融中心');
    fireEvent.click(screen.getByText('重置筛选'));
    expect(projectList.getAllByRole('link')).toHaveLength(2);
  }
});

it('恢复尚未确认的填报周期，正式季度与全员配置保持原值', async () => {
  const ws = formHarness();
  try {
    ws.seed(formDraft('submissionPeriod', 2026, 3), { year: 2026, quarter: 4 });
    const view = render(<SubmissionManager />);
    await screen.findByText('全员开放 2026 Q3');
    expect(ws.actions).toEqual([]);
    fireEvent.click(screen.getByRole('button', { name: '切换开放季度' }));
    fireEvent.click(await screen.findByRole('button', { name: '继续编辑' }));
    expect(screen.getByLabelText('配置填报年份')).toHaveValue('2026');
    expect(screen.getByLabelText('配置填报季度')).toHaveValue('4');
    expect(mock.queries.some(query => query.table === 'set_current_submission_period_v2')).toBe(false);
    expect(screen.getByText('全员开放 2026 Q3')).toBeInTheDocument();
    view.unmount();
  } finally { ws.restore(); }
});

it.each(['overview', 'backfill'])('后台 %s 用已核验管理员保持文件框，身份变化时废弃旧输入', async tab => {
  const ws = formHarness();
  try {
    window.history.replaceState(null, '', '/admin?section=submissions&userId=synthetic-user&tab=' + tab);
    const operator = { userId: ws.owner, sessionId: null, email: 'operator@example.test' };
    mock.read.mockImplementation(state => state.table === 'read_quarterly_backfill_v1'
      ? { data: { actor: operator.userId, rows: [] }, error: null } : base(state));
    const page = () => <AdminOperatorContext.Provider value={operator}><SubmissionManager /></AdminOperatorContext.Provider>;
    vi.mocked(useAppSession).mockReturnValue({ ...ws.account, session: null, status: 'loading' });
    const view = render(page());
    if (tab === 'overview') await screen.findByText('全员开放 2026 Q3');
    else await screen.findByRole('button', { name: '批量导入' });
    const picker = () => view.container.querySelector('input[type=file]');
    const original = picker();
    expect(original).toBeInTheDocument();
    vi.mocked(useAppSession).mockReturnValue(ws.account);
    view.rerender(page());
    expect(picker()).toBe(original);
    vi.mocked(useAppSession).mockReturnValue({ ...ws.account, session: null, status: 'unauthenticated' });
    view.rerender(page());
    expect(original).not.toBeInTheDocument();
  } finally { cleanup(); ws.restore(); }
});

it('allows exporting a different quarter immediately and ignores the previous workbook when it completes', async () => {
  let finish!: (bytes: Uint8Array) => void;
  mock.report.mockImplementationOnce(() => new Promise<Uint8Array>(resolve => { finish = resolve; }));
  render(<SubmissionManager />);
  await screen.findByText('全员开放 2026 Q3');
  const start = () => {
    fireEvent.click(screen.getByRole('button', { name: /导出总表/ }));
    fireEvent.click(screen.getByRole('menuitem', { name: /导出全部楼宇总表/ }));
  };
  start();
  await waitFor(() => expect(mock.report).toHaveBeenCalledTimes(1));
  fireEvent.change(screen.getByLabelText('统计季度'), { target: { value: '2' } });
  expect(screen.getByRole('button', { name: /导出总表/ })).toBeEnabled();
  start();
  await waitFor(() => expect(mock.save).toHaveBeenCalledTimes(1));
  expect(mock.save.mock.calls[0][1]).toBe('季度总表_2026Q2.xlsx');
  await act(async () => finish(new Uint8Array([80, 75])));
  expect(mock.save).toHaveBeenCalledTimes(1);
});

it('waits for both name directories and limits both reminders to the selected shared building and person', async () => {
  let resolveNames!: (value: QueryResponse) => void;
  const names = new Promise<QueryResponse>(resolve => { resolveNames = resolve; });
  let resolveBuildings!: (value: QueryResponse) => void;
  const addresses = new Promise<QueryResponse>(resolve => { resolveBuildings = resolve; });
  const buildings = [{ id: 'a', name: '东楼' }, { id: 'b', name: '西楼' }];
  const writeText = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
  mock.read.mockImplementation(state => {
    if (state.from) return { data: [], error: null };
    if (state.table === 'user_roles') return names;
    if (state.table === 'buildings') return state.columns === 'id' ? { data: buildings, error: null } : addresses;
    if (state.table === 'building_assignments') return { data: [
      { building_id: 'a', user_id: 'A' }, { building_id: 'a', user_id: 'B' }, { building_id: 'b', user_id: 'A' },
    ], error: null };
    return base(state);
  });
  render(<SubmissionManager />);
  const batch = await screen.findByRole('button', { name: '复制待交名单' });
  expect(batch).toBeDisabled();
  await act(async () => resolveNames({ data: [{ user_id: 'A', chinese_name: '甲负责人' }, { user_id: 'B', chinese_name: '乙负责人' }], error: null }));
  expect(batch).toBeDisabled();
  expect(screen.getByText('复制未交(2)')).toBeDisabled();
  await act(async () => resolveBuildings({ data: buildings, error: null }));
  expect(batch).toBeEnabled();
  fireEvent.change(screen.getByLabelText('搜索项目'), { target: { value: '东楼' } });
  fireEvent.click(screen.getByRole('button', { name: '甲负责人' }));
  expect(screen.getByLabelText('搜索项目')).toHaveValue('东楼');
  expect(location.search).toContain('userId=A');
  fireEvent.click(batch);
  await waitFor(() => expect(writeText).toHaveBeenCalledOnce());
  fireEvent.click(screen.getByRole('button', { name: '复制未交(1)' }));
  await waitFor(() => expect(writeText).toHaveBeenCalledTimes(2));
  for (const [message] of writeText.mock.calls) {
    expect(message).toContain('甲负责人（还差 1 栋）：东楼');
    expect(message).not.toMatch(/乙负责人|西楼|—/);
  }
  fireEvent.click(screen.getByRole('button', { name: /清除/ }));
  expect(location.search).not.toMatch(/userId=|q=/);
});

it('keeps filtered review state and success feedback after restoring a past record and never restores the active row', async () => {
  history.replaceState(null, '', '/admin?section=submissions&tab=review&quarter=2026Q3&view=audit&filter=admin&userId=synthetic-user&log=1');
  mock.renderActions = true;
  const record = {
    id: 'latest', building_id: 'synthetic-building', record_year: 2026, record_quarter: 3,
    created_at: '2026-09-10T10:00:00Z', submission_source: 'admin_override', notes: '仅保留此筛选',
  };
  const older = { ...record, id: 'older', created_at: '2026-09-02T10:00:00Z' };
  let restored = false;
  mock.read.mockImplementation(state => {
    if (state.from) return { data: [], error: null };
    if (state.table === 'audit_logs') return {
      data: [{ id: 'audit', occurred_at: record.created_at, action_type: 'ADMIN_QUARTERLY_OVERRIDE', details: { reason: '修改备注' } }], error: null,
    };
    if (state.table === 'quarterly_submissions') return { data: [
      ...(restored ? [{ ...record, id: 'restored', created_at: '2026-09-20T12:30:00Z' }] : []), record, older,
    ], error: null };
    return base(state);
  });
  render(<SubmissionManager />);
  expect(await screen.findByText('当前')).toBeVisible();
  expect(screen.getByText('管理员修改 · 修改备注')).toBeVisible();
  expect(screen.getAllByRole('button', { name: '恢复此历史版本' })).toHaveLength(1);
  fireEvent.change(screen.getByLabelText('搜索存量提交记录'), { target: { value: '仅保留此筛选' } });
  const allVersions = mock.queries.find(q => q.columns === 'id,building_id');
  expect(allVersions?.filters).toEqual([['record_year', 2026], ['record_quarter', 3]]);
  fireEvent.click(screen.getByRole('button', { name: '恢复此历史版本' }));
  restored = true;
  fireEvent.click(screen.getByText('确认生成恢复版本'));
  expect(await screen.findByText(/已将「Synthetic Tower」恢复/)).toBeVisible();
  await screen.findByText('3 / 3 条记录');
  expect(screen.getByRole('tab', { name: '提交流水与修改痕迹' })).toHaveAttribute('aria-selected', 'true');
  expect(screen.getByLabelText('按用户筛选')).toHaveValue('synthetic-user');
  expect(screen.getByLabelText('搜索存量提交记录')).toHaveValue('仅保留此筛选');
  expect(screen.getByRole('checkbox', { name: /管理员改过/ })).toBeChecked();
  expect(screen.getAllByRole('button', { name: '恢复此历史版本' })).toHaveLength(2);
  expect(mock.queries.filter(q => q.table === 'audit_logs' && q.from === 0)).toHaveLength(2);
});

it('identifies a future submission as historical when the current version falls outside the filter', async () => {
  history.replaceState(null, '', '/admin?section=submissions&tab=review&quarter=2026Q3&view=audit&kind=future&filter=admin');
  mock.renderActions = true;
  let indexFailed = true;
  mock.read.mockImplementation(state => {
    if (state.table !== 'future_supply_submissions') return base(state);
    if (state.from) return { data: [], error: null };
    const entry = { id: 'older', future_supply_id: 'synthetic-future', record_year: 2026, record_quarter: 3,
      created_at: '2026-08-14T11:00:00Z', submission_source: 'admin_override' };
    if (state.columns === 'id,future_supply_id') return indexFailed ? { data: null, error: { message: '全季版本读取失败' } }
      : { data: [{ ...entry, id: 'latest' }, entry], error: null };
    return { data: [entry], error: null };
  });
  render(<SubmissionManager />);
  expect(await screen.findByText(/全季版本读取失败/)).toBeVisible();
  expect(screen.queryByRole('button', { name: '恢复此历史版本' })).toBeNull();
  indexFailed = false;
  fireEvent.click(screen.getByText('重试'));
  expect(await screen.findByRole('button', { name: '恢复此历史版本' })).toBeEnabled();
  expect(screen.queryByText('当前')).toBeNull();
});

it('re-reads the overview order after sorting and previews the requested historical quarter without opening the live form', async () => {
  history.replaceState(null, '', '/admin?section=submissions&tab=overview&quarter=2026Q2');
  const open = vi.spyOn(window, 'open').mockReturnValue(null);
  let flipped = false;
  const buildings = [{ id: 'a', name: '甲楼', grade: 'A', submarket: 'CBD' }, { id: 'b', name: '乙楼', grade: 'A', submarket: 'CBD' }];
  mock.read.mockImplementation(state => {
    if (state.from) return { data: [], error: null };
    if (state.table === 'buildings') return { data: buildings.map((b, idx) => ({ ...b, sort_order: flipped ? 2 - idx : 1 + idx })), error: null };
    if (state.table === 'building_assignments') return { data: [{ building_id: 'a', user_id: 'synthetic-user' }], error: null };
    if (state.table === 'quarterly_submissions') return { data: [{
      building_id: 'a', id: 'old', notes: '历史记录核对', created_at: '2026-06-10T00:00:00Z',
    }], error: null };
    return base(state);
  });
  render(<SubmissionManager />);
  await screen.findByText('甲楼');
  const first = () => within(screen.getByRole('region', { name: '项目进度' })).getAllByRole('link')[0];
  expect(first()).toHaveTextContent('甲楼');
  fireEvent.click(screen.getByRole('button', { name: '楼宇排序设置' }));
  flipped = true;
  fireEvent.click(await screen.findByTestId('building-sort-manager'));
  fireEvent.keyDown(window, { key: 'Escape' });
  await waitFor(() => expect(first()).toHaveTextContent('乙楼'));
  fireEvent.click(screen.getByText('预览填报页'));
  expect(await screen.findByText(/历史记录核对/)).toBeVisible();
  expect(open).not.toHaveBeenCalled();
  open.mockRestore();
  const query = mock.queries.find(q => q.table === 'quarterly_submissions');
  expect(query?.filters).toContainEqual(['record_year', 2026]);
  expect(query?.filters).toContainEqual(['record_quarter', 2]);
  expect(screen.getByRole('dialog', { name: /2026 Q2/ })).toBeVisible();
});

it('restores period, subview, filters and tab on history traversal and retains period across tab links', async () => {
  history.replaceState(null, '', '/admin?section=submissions&tab=review&quarter=2026Q2&view=audit&filter=admin&userId=synthetic-user');
  render(<SubmissionManager />);
  const firstLink = screen.getByRole('tab', { name: '收数与催收' });
  expect(firstLink.tagName).toBe('A');
  expect(firstLink.getAttribute('href')).toContain('quarter=2026Q2');
  expect(firstLink.getAttribute('href')).not.toMatch(/filter=|userId=|view=/);
  expect(await screen.findByRole('checkbox', { name: /管理员改过/ })).toBeChecked();
  fireEvent.click(screen.getByRole('checkbox', { name: /管理员改过/ }));
  expect(location.search).not.toContain('filter=');
  fireEvent.change(screen.getByLabelText('按用户筛选'), { target: { value: 'all' } });
  expect(location.search).not.toContain('userId=');
  act(() => {
    history.replaceState(null, '', '/admin?section=submissions&tab=overview&quarter=2025Q4&filter=pending');
    window.dispatchEvent(new PopStateEvent('popstate'));
  });
  expect(screen.getByLabelText('统计年份')).toHaveValue('2025');
  expect(screen.getByLabelText('统计季度')).toHaveValue('4');
  expect(await screen.findByRole('button', { name: '待交' })).toHaveAttribute('aria-pressed', 'true');
});

it('exports a fresh read when the dashboard snapshot expires or the review tab closes', async () => {
  window.history.replaceState(null, '', '/admin?section=submissions&tab=review');
  render(<SubmissionManager />);
  await screen.findByText('甲级写字楼');
  const stockReads = () => mock.queries.filter(q => q.table === 'quarterly_submissions').length;
  async function download(n: number) {
    const before = stockReads();
    fireEvent.click(screen.getByRole('button', { name: /导出总表/ }));
    fireEvent.click(screen.getByRole('menuitem', { name: /导出全部楼宇总表/ }));
    await waitFor(() => expect(mock.save).toHaveBeenCalledTimes(n));
    expect(stockReads()).toBeGreaterThan(before);
  }
  const now = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 61_000);
  try { await download(1); } finally { now.mockRestore(); }
  fireEvent.click(screen.getByRole('tab', { name: '收数与催收' }));
  await download(2);
});
