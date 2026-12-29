import { formHarness } from '@/src/lib/drafts/__tests__/formHarness';
import { formDraft } from '@/src/lib/drafts/registry';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  rows: {} as Record<string, unknown[]>,
  issues: vi.fn(),
  read: vi.fn<(table: string, signal?: AbortSignal) => Promise<{ data: unknown[] | null; error: unknown }> | undefined>(),
  mutate: vi.fn(),
}));
vi.mock('@/src/utils/audit', () => ({ logAction: vi.fn() }));
vi.mock('@/src/services/feedbackAdminApi', async (load) => ({ ...await load<object>(), getAdminFeedbackIssues: mocks.issues }));
vi.mock('@/src/services/supabaseClient', () => ({ supabase: {
  auth: { getSession: async () => ({ data: { session: { access_token: 'fixture' } }, error: null }) },
  from(table: string) {
    let signal: AbortSignal | undefined;
    const query = {
      select: () => query, eq: () => query, in: () => query, order: () => query, returns: () => query,
      insert: (payload: object) => mocks.mutate(table, 'insert', payload),
      update: (payload: object) => {
        const filters: Record<string, string> = {};
        const update = {
          eq: (column: string, value: string) => { filters[column] = value; return update; },
          select: (column: string) => mocks.mutate(table, 'update', payload, filters, column),
        };
        return update;
      },
      delete: () => ({ eq: (column: string, id: string) => mocks.mutate(table, 'delete', null, column, id) }),
      abortSignal: (next: AbortSignal) => { signal = next; return query; },
      then: (resolve: (result: unknown) => unknown) =>
        (mocks.read(table, signal) ?? Promise.resolve({ data: mocks.rows[table] ?? [], error: null })).then(resolve),
    };
    return query;
  },
} }));

import { DisplayOverridesPanel } from '@/src/components/admin/DisplayOverridesPanel';
import { ChangelogManager } from '@/src/components/ChangelogManager';
import IssueManager from '../IssueManager';
import { UserManager } from '../UserManager';

afterEach(() => { cleanup(); mocks.read.mockReset(); mocks.mutate.mockReset(); vi.unstubAllGlobals(); });

function enter(input: HTMLInputElement, value: string, caret = value.length) {
  fireEvent.change(input, { target: { value, selectionStart: caret, selectionEnd: caret } });
  expect(input).toHaveValue(value);
  expect(input).toHaveFocus();
  expect(input.selectionStart).toBe(caret);
}

it('keeps the display-rule search focused while filtering and correcting a term', async () => {
  const date = '2026-10-01T00:00:00Z';
  mocks.rows = {
    buildings: [{ id: 'a', name: 'Alpha Tower' }, { id: 'b', name: 'Beta Plaza' }],
    building_display_overrides: ['a', 'b'].map((id, index) => ({
      id, building_id: id, field_name: 'grade', display_label: '等级', display_value: '甲级', created_at: date,
      building: { name: index === 0 ? 'Alpha Tower' : 'Beta Plaza' },
    })),
  };
  // Keep the unrelated picker unresolved. The actual page and search input must
  // still show and filter rows, and opening the picker must be what starts it.
  mocks.read.mockImplementation(table => table === 'buildings' ? new Promise(() => {}) : undefined);
  render(<DisplayOverridesPanel />);
  await screen.findByText('Alpha Tower');
  const input = screen.getByPlaceholderText('搜索楼宇名称、字段、标签或值') as HTMLInputElement;
  input.focus();
  enter(input, 'A');
  enter(input, 'Al');
  expect(screen.queryByText('Beta Plaza')).not.toBeInTheDocument();
  enter(input, 'Axpha', 2);
  expect(screen.getByText('未找到匹配的覆盖规则')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: '清除搜索' })).toBeEnabled();
  enter(input, 'Alpha', 2);
  expect(screen.getByText('Alpha Tower')).toBeInTheDocument();
  expect(mocks.read.mock.calls.filter(([table]) => table === 'buildings')).toHaveLength(0);
});

it('distinguishes a failed display-rule read from an empty list and retries without the picker', async () => {
  mocks.rows = { building_display_overrides: [] };
  let reads = 0;
  mocks.read.mockImplementation(table => {
    if (table !== 'building_display_overrides') return undefined;
    if (++reads === 1) return Promise.resolve({ data: null, error: new Error('rules unavailable') });
    return undefined;
  });
  render(<DisplayOverridesPanel />);
  expect(await screen.findByText('显示覆盖规则加载失败')).toBeInTheDocument();
  expect(screen.queryByText('暂无覆盖规则')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: '重试列表' }));
  expect(await screen.findByText('暂无覆盖规则')).toBeInTheDocument();
  expect(reads).toBe(2);
  expect(mocks.read.mock.calls.filter(([table]) => table === 'buildings')).toHaveLength(0);
});

it('compares the original with its override, matches Chinese fields, and protects only real changes', async () => {
  mocks.rows = { building_display_overrides: [
    { id: 'r', building_id: 'a', field_name: 'grade', display_label: '市场分类', display_value: '产业园',
      created_at: '2026-10-01T17:00:00Z', building: { name: '甲园区' }, original: { grade: 'BP' } },
    { id: 's', building_id: 'b', field_name: 'submarket', display_label: '行政区', display_value: '朝阳区',
      created_at: '2026-10-01T17:00:00Z', building: { name: '乙写字楼' }, original: { submarket: '双井' } },
  ] };
  const confirm = vi.fn().mockReturnValueOnce(false).mockReturnValueOnce(true);
  vi.stubGlobal('confirm', confirm);
  render(<DisplayOverridesPanel />);
  const row = within(await screen.findByRole('row', { name: /甲园区/ }));
  expect(row.getByText('BP')).toBeVisible();
  expect(row.getByText('产业园')).toBeVisible();
  const search = screen.getByLabelText('搜索覆盖规则') as HTMLInputElement;
  search.focus();
  enter(search, '楼宇等级');
  expect(screen.queryByText('乙写字楼')).toBeNull();
  enter(search, '双井');
  expect(screen.queryByText('甲园区')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '编辑' }));
  const form = within(screen.getByRole('dialog'));
  const value = form.getByLabelText('显示值');
  expect(form.getByRole('button', { name: '保存' })).toBeDisabled();
  fireEvent.change(value, { target: { value: '新显示值' } });
  await act(async () => { fireEvent.click(form.getByRole('button', { name: '取消' })); });
  expect(value).toHaveValue('新显示值');
  await act(async () => { fireEvent.click(form.getByRole('button', { name: '取消' })); });
  expect(confirm).toHaveBeenCalledTimes(2);
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('locks repeated override submissions and keeps the draft and field error on rejection', async () => {
  mocks.rows = { building_display_overrides: [
    { id: 'r', building_id: 'a', field_name: 'grade', display_label: '市场分类', display_value: '甲级',
      created_at: '2026-10-01', building: { name: '历史楼宇' } },
  ] };
  let complete!: (value: unknown) => void;
  mocks.mutate.mockImplementation(() => new Promise(resolve => { complete = resolve; }));
  render(<DisplayOverridesPanel />);
  fireEvent.click(await screen.findByRole('button', { name: '编辑' }));
  const form = within(screen.getByRole('dialog'));
  const value = form.getByLabelText('显示值');
  const save = form.getByRole('button', { name: '保存' });
  fireEvent.change(value, { target: { value: '   ' } });
  fireEvent.click(save);
  expect(value).toHaveFocus();
  expect(value).toHaveAttribute('aria-invalid', 'true');
  expect(mocks.mutate).not.toHaveBeenCalled();
  fireEvent.change(value, { target: { value: '新名称' } });
  fireEvent.click(save);
  fireEvent.click(save);
  expect(form.getByRole('button', { name: '取消' })).toBeDisabled();
  await act(async () => complete({ error: { code: '22001', field: 'display_value', message: 'value too long' } }));
  expect(mocks.mutate).toHaveBeenCalledOnce();
  expect(form.getByRole('alert')).toHaveTextContent('输入内容过长');
  expect(value).toHaveValue('新名称');
  expect(value).toHaveFocus();
});

it('keeps the selected historical building in edit and isolates a failed or cancelled create picker', async () => {
  mocks.rows = { building_display_overrides: [{
    id: 'r', building_id: 'historical', field_name: 'grade', display_label: '等级', display_value: '甲级',
    created_at: '2026-10-01T00:00:00Z', building: { name: '历史楼宇' },
  }] };
  let attempt = 0;
  let held: AbortSignal | undefined;
  let resolveOld!: (result: { data: unknown[]; error: null }) => void;
  mocks.read.mockImplementation((table, signal) => {
    if (table !== 'buildings') return undefined;
    if (++attempt === 1) return Promise.resolve({ data: null, error: new Error('picker unavailable') });
    if (attempt === 2) {
      held = signal;
      return new Promise(resolve => { resolveOld = resolve; });
    }
    return Promise.resolve({ data: [{ id: 'active', name: '当前在跟楼宇' }], error: null });
  });
  render(<DisplayOverridesPanel />);
  fireEvent.click(await screen.findByRole('button', { name: '编辑' }));
  const [building, field] = screen.getAllByRole('combobox');
  expect(building).toHaveValue('historical');
  expect(building).toBeDisabled();
  expect(field).toBeDisabled();
  expect(attempt).toBe(0);
  fireEvent.click(screen.getByRole('button', { name: '取消' }));
  fireEvent.click(screen.getByRole('button', { name: '新增规则' }));
  expect(await screen.findByText('可选楼宇加载失败')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: /^新增$/ })).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: '重试楼宇' }));
  await waitFor(() => expect(attempt).toBe(2));
  fireEvent.click(screen.getByRole('button', { name: '取消' }));
  expect(held?.aborted).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: '新增规则' }));
  expect(await screen.findByRole('option', { name: '当前在跟楼宇' })).toBeInTheDocument();
  await act(async () => resolveOld({ data: [{ id: 'old', name: '过期结果' }], error: null }));
  expect(screen.queryByRole('option', { name: '过期结果' })).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: /^新增$/ })).toBeDisabled();
});

it('saves, edits and deletes a display override and reloads the list after each write', async () => {
  const table = 'building_display_overrides';
  const building = { id: 'a', name: 'Alpha Tower' };
  let rules: object[] = [];
  mocks.rows = { buildings: [building] };
  mocks.read.mockImplementation(tableName => tableName === table ? Promise.resolve({ data: rules, error: null }) : undefined);
  mocks.mutate.mockImplementation(async (_table, operation, payload) => {
    if (operation === 'insert') {
      rules = [{ ...payload, id: 'rule-1', created_at: '2026-10-01', building }];
    } else if (operation === 'update') {
      rules = [{ ...rules[0], ...payload }];
      return { data: [{ id: 'rule-1' }], error: null };
    } else {
      rules = [];
    }
    return { error: null };
  });
  render(<DisplayOverridesPanel />);
  await screen.findByText('暂无覆盖规则');
  fireEvent.click(screen.getByRole('button', { name: '新增规则' }));
  const add = within(screen.getByRole('dialog'));
  await add.findByRole('option', { name: 'Alpha Tower' });
  fireEvent.change(add.getAllByRole('combobox')[0], { target: { value: 'a' } });
  fireEvent.change(add.getByPlaceholderText('例如：行政区、市场分类'), { target: { value: '行政区' } });
  fireEvent.change(add.getByPlaceholderText('例如：朝阳区-双井、产业园'), { target: { value: '朝阳区' } });
  fireEvent.click(add.getByRole('button', { name: '新增' }));
  expect(await screen.findByText('朝阳区')).toBeInTheDocument();
  expect(mocks.mutate).toHaveBeenNthCalledWith(1, table, 'insert', {
    building_id: 'a', field_name: 'submarket', display_label: '行政区', display_value: '朝阳区',
  });

  fireEvent.click(screen.getByRole('button', { name: '编辑' }));
  const edit = within(screen.getByRole('dialog'));
  fireEvent.change(edit.getByPlaceholderText('例如：朝阳区-双井、产业园'), { target: { value: '朝阳区-双井' } });
  fireEvent.click(edit.getByRole('button', { name: '保存' }));
  expect(await screen.findByText('朝阳区-双井')).toBeInTheDocument();
  expect(mocks.mutate).toHaveBeenNthCalledWith(2, table, 'update', {
    field_name: 'submarket', display_label: '行政区', display_value: '朝阳区-双井',
  }, { id: 'rule-1', building_id: 'a', field_name: 'submarket', display_label: '行政区', display_value: '朝阳区' }, 'id');

  fireEvent.click(screen.getByRole('button', { name: '删除' }));
  expect(mocks.mutate).toHaveBeenCalledTimes(2);
  fireEvent.click(screen.getByRole('button', { name: '确认删除' }));
  expect(await screen.findByText('暂无覆盖规则')).toBeInTheDocument();
  expect(mocks.mutate).toHaveBeenNthCalledWith(3, table, 'delete', null, 'id', 'rule-1');
});

it('keeps the update module filter focused when switching between populated and empty results', async () => {
  mocks.rows = { changelog: [
    { id: 'm', title: 'Map fixture', status: 'planned', module: 'map', category: 'feature' },
    { id: 'd', title: 'Database fixture', status: 'planned', module: 'database', category: 'feature' },
  ] };
  render(<ChangelogManager />);
  await screen.findByText('Map fixture');
  const moduleFilter = screen.getByRole('option', { name: /地图系统/ }).closest('select')!;
  moduleFilter.focus();
  fireEvent.change(moduleFilter, { target: { value: 'map' } });
  expect(moduleFilter).toHaveFocus();
  expect(screen.queryByText('Database fixture')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: /已上线/ }));
  expect(screen.getByText('无匹配记录，尝试调整筛选条件')).toBeInTheDocument();
  expect(moduleFilter).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: /即将更新/ }));
  fireEvent.change(moduleFilter, { target: { value: 'all' } });
  expect(moduleFilter).toHaveFocus();
  expect(screen.getByText('Database fixture')).toBeInTheDocument();
});

it('continues editing feedback search after a delayed list and while a source filter is active', async () => {
  let finish!: (rows: unknown[]) => void;
  mocks.issues.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  render(<IssueManager adminEmail="fixture@example.test" />);
  const input = screen.getByPlaceholderText('搜索反馈') as HTMLInputElement;
  fireEvent.change(screen.getByRole('combobox', { name: '' }), { target: { value: 'user_feedback' } });
  input.focus();
  enter(input, 'A');
  const row = (id: string, title: string, source: string) => ({ id, title, source, status: 'open', description: '', created_by: 'Fixture', created_at: '2026-10-01T00:00:00Z' });
  await act(async () => finish([row('a', 'Alpha feedback', 'user_feedback'), row('b', 'Beta feedback', 'user_feedback'), row('c', 'Alpha internal', 'admin')]));
  expect(input).toHaveFocus();
  enter(input, 'Al');
  expect(screen.queryByText('Beta feedback')).not.toBeInTheDocument();
  enter(input, 'Axpha', 2);
  expect(screen.queryByText('Alpha feedback')).not.toBeInTheDocument();
  enter(input, 'Alpha', 2);
  expect(screen.getByText('Alpha feedback')).toBeInTheDocument();
  expect(screen.queryByText('Alpha internal')).not.toBeInTheDocument();
});

it('keeps user-directory search focused across a delayed response and a mid-word correction', async () => {
  let finish!: (response: Response) => void;
  let finishCounts!: (response: Response) => void;
  const fetchUsers = vi.fn((path: string) => new Promise<Response>(resolve => {
    if (path.endsWith('view=assignments')) finishCounts = resolve;
    else finish = resolve;
  }));
  vi.stubGlobal('fetch', fetchUsers);
  render(<UserManager />);
  const input = screen.getByPlaceholderText('搜索姓名、邮箱、电话或角色') as HTMLInputElement;
  input.focus();
  enter(input, 'A');
  await waitFor(() => expect(fetchUsers).toHaveBeenCalledTimes(2));
  await act(async () => {
    finish(Response.json({ users: [
      { user_id: 'a', chinese_name: 'Alpha User', email: 'a@example.test', role: 'viewer' },
      { user_id: 'b', chinese_name: 'Beta User', email: 'b@example.test', role: 'viewer' },
    ] }));
  });
  expect(input).toHaveFocus();
  enter(input, 'Al');
  expect(screen.queryByText('Beta User')).not.toBeInTheDocument();
  enter(input, 'Axpha', 2);
  expect(screen.getByText('没有找到匹配的用户')).toBeInTheDocument();
  enter(input, 'Alpha', 2);
  expect(screen.getByText('Alpha User')).toBeInTheDocument();
  expect(screen.getByText('统计加载中…')).toBeVisible();
  expect(screen.queryByText('0 个存量')).toBeNull();
  await act(async () => {
    finishCounts(Response.json({ period: { year: 2026, quarter: 4 }, assignments: [{ user_id: 'a', review_version: 'a'.repeat(32), stock_assignment_count: 3, future_assignment_count: 4 },
      { user_id: 'b', review_version: 'b'.repeat(32), stock_assignment_count: 0, future_assignment_count: 0 }] }));
  });
  expect(screen.getByText('3 个存量')).toBeVisible();
  expect(input).toHaveFocus();
  expect(input.selectionStart).toBe(2);
});

it('retries failed assignment counts without rereading the directory or discarding a profile edit', async () => {
  const directory = vi.fn(() => Response.json({ users: [
    { user_id: 'a', chinese_name: 'Alpha User', email: 'a@example.test', role: 'editor', disabled: true, phone: '13000000000' },
  ] }));
  let finishCounts!: (response: Response) => void;
  const counts = vi.fn()
    .mockImplementationOnce(() => Response.json({}, { status: 500 }))
    .mockImplementationOnce(() => new Promise(resolve => { finishCounts = resolve; }));
  vi.stubGlobal('fetch', vi.fn(async (path: string) =>
    path.includes('view=user_assignments')
      ? Response.json({ period: { year: 2026, quarter: 4 }, stockBuildings: [], futureSupplies: [] })
      : path.endsWith('view=assignments') ? counts() : directory()));
  render(<UserManager />);

  expect(await screen.findByText('临时停用', { selector: 'td span' })).toBeVisible();
  expect(await screen.findByText('任务统计加载失败')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: '重试统计' }));
  await waitFor(() => expect(counts).toHaveBeenCalledTimes(2));
  fireEvent.click(screen.getByRole('button', { name: '管理' }));
  const name = screen.getByLabelText('中文名');
  fireEvent.change(name, { target: { value: '保留草稿' } });
  await act(async () => finishCounts(Response.json({ period: { year: 2026, quarter: 4 }, assignments: [{ user_id: 'a', review_version: 'a'.repeat(32), stock_assignment_count: 8, future_assignment_count: 0 }] })));
  expect(name).toHaveValue('保留草稿');
  const confirm = vi.fn().mockReturnValueOnce(false).mockReturnValueOnce(true);
  vi.stubGlobal('confirm', confirm);
  fireEvent.click(screen.getByRole('button', { name: '返回用户列表' }));
  expect(name).toHaveValue('保留草稿');
  fireEvent.click(screen.getByRole('button', { name: '返回用户列表' }));
  const row = await screen.findByRole('row', { name: /Alpha User/ });
  expect(within(row).getByText('8 个存量')).toBeVisible();
  expect(directory).toHaveBeenCalledOnce();
  expect(counts).toHaveBeenCalledTimes(2);
});

it('checks the saved role from the directory even while old assignment counts are still pending', async () => {
  let role = 'editor';
  const pendingCounts: Array<{ signal: AbortSignal | null | undefined; resolve: (response: Response) => void }> = [];
  const changes = vi.fn();
  const fetchUsers = vi.fn(async (path: string, init: RequestInit) => {
    if (init.method === 'PATCH') {
      const payload = JSON.parse(String(init.body));
      changes(payload);
      role = payload.role;
      return Response.json({});
    }
    if (path.endsWith('view=assignments')) {
      return new Promise<Response>(resolve => pendingCounts.push({ signal: init.signal, resolve }));
    }
    return Response.json({ users: [
      { user_id: 'a', chinese_name: 'Alpha User', email: 'a@example.test', role, disabled: false, phone: '13000000000' },
    ] });
  });
  vi.stubGlobal('fetch', fetchUsers);
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
  try {
    render(<UserManager />);
    fireEvent.click(await screen.findByRole('button', { name: '管理' }));
    fireEvent.change(screen.getByLabelText('角色'), { target: { value: 'viewer' } });
    expect(screen.getByRole('button', { name: /保存并设为/ })).toBeDisabled();
    fireEvent.change(screen.getByLabelText('角色'), { target: { value: 'admin' } });
    fireEvent.click(screen.getByRole('button', { name: /保存并设为/ }));

    expect(await screen.findByText('用户资料和角色已更新')).toBeInTheDocument();
    expect(confirm).toHaveBeenCalledOnce();
    expect(changes).toHaveBeenCalledWith(expect.objectContaining({ action: 'update_profile', userId: 'a', expectedRole: 'editor', role: 'admin' }));
    expect(screen.getByLabelText('角色')).toHaveValue('admin');
    fireEvent.click(screen.getByRole('button', { name: '返回用户列表' }));
    const row = await screen.findByRole('row', { name: /Alpha User/ });
    expect(within(row).getByText('管理员')).toBeVisible();
    expect(within(row).getByText('统计加载中…')).toBeVisible();
    expect(fetchUsers.mock.calls.filter(([path]) => path.endsWith('view=directory'))).toHaveLength(2);
    expect(pendingCounts).toHaveLength(2);
    expect(pendingCounts[0].signal?.aborted).toBe(true);
    await act(async () => pendingCounts[0].resolve(Response.json({ period: { year: 2026, quarter: 4 }, assignments: [{ user_id: 'a', review_version: 'a'.repeat(32), stock_assignment_count: 99, future_assignment_count: 0 }] })));
    expect(screen.queryByText('99 个存量')).toBeNull();
    await act(async () => pendingCounts[1].resolve(Response.json({ period: { year: 2026, quarter: 4 }, assignments: [{ user_id: 'a', review_version: 'a'.repeat(32), stock_assignment_count: 2, future_assignment_count: 0 }] })));
    expect(within(row).getByText('2 个存量')).toBeVisible();
  } finally {
    confirm.mockRestore();
  }
});

it('展示字段恢复保留改名和覆盖值。正式名称已变时要先核对原规则', async () => {
  const ws = formHarness();
  try {
    const rule = { id: 'display-1', building_id: 'a', field_name: 'grade', display_label: '楼宇分级', display_value: '甲级',
      created_at: '2026-10-01T00:00:00Z', building: { name: '历史楼宇' } };
    mocks.rows = { building_display_overrides: [rule] };
    ws.seed(formDraft('displayOverride', rule.id), {
      selectedBuildingId: 'a', selectedFieldName: 'grade', displayLabel: '项目级别', displayValue: '超甲级',
      base: { label: '等级', value: '甲级' },
    });
    const view = render(<DisplayOverridesPanel />);
    const edit = await screen.findByRole('button', { name: '编辑' });
    expect(ws.actions).toEqual([]);
    fireEvent.click(edit);
    fireEvent.click(await screen.findByRole('button', { name: '继续编辑' }));
    expect(screen.getByPlaceholderText('例如：行政区、市场分类')).toHaveValue('项目级别');
    expect(screen.getByPlaceholderText('例如：朝阳区-双井、产业园')).toHaveValue('超甲级');
    expect(screen.getByRole('button', { name: '保存' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: '已核对当前规则' }));
    expect(screen.getByRole('button', { name: '保存' })).toBeEnabled();
    expect(mocks.mutate).not.toHaveBeenCalled();
    view.unmount();
  } finally { ws.restore(); }
});
