import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import userEvent from '@testing-library/user-event';
import { AuditLogPage } from './AuditLogPage';
import { AdminEditProtection } from './AdminEditProtection';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));

const fixture = vi.hoisted(() => ({
  actor: 'synthetic-admin',
  longPage: false, failPage: false,
  objectQueries: [] as string[], countQueries: [] as string[], predicates: [] as unknown[][], rpc: vi.fn(), aiList: vi.fn(),
  holdRows: null as null | { term: string; until: Promise<void> }, rowSignals: new Map<string, AbortSignal>(),
}));
vi.mock('@/src/components/demo', () => ({ MaskedText: ({ children }: { children: React.ReactNode }) => children }));
vi.mock('@/src/components/SessionProvider', () => ({ useAppSession: () => ({
  session: { role: 'admin', sessionId: 'audit-session', user: { id: 'audit-admin' }, session: { user: { id: 'audit-admin' } } },
  status: 'authenticated',
}) }));
vi.mock('@/src/contexts/ImpersonationContext', () => ({ useImpersonation: () => ({ isImpersonating: false, targetUserId: null }) }));
vi.mock('@/src/services/aiAuditClient', async original => ({
  ...await original<typeof import('@/src/services/aiAuditClient')>(),
  aiAuditClient: { list: fixture.aiList },
}));
vi.mock('@/src/services/supabaseClient', () => ({ supabase: { rpc: fixture.rpc, auth: { getSession: async () => ({ data: { session: { user: { id: 'audit-admin' }, access_token: 'fixture-token' } } }) }, from(table: string) {
  let head = false;
  let objectQuery = '';
  let signal: AbortSignal | undefined;
  const query: Record<string, unknown> = {
    select(_fields: string, options?: { head?: boolean }) { head = Boolean(options?.head); return query; },
    ilike(field: string, value: string) {
      if (field === 'target_name') objectQuery = value.slice(1, -1);
      fixture.predicates.push(['ilike', field, value]);
      return query;
    },
    abortSignal(next: AbortSignal) { signal = next; return query; },
    then(resolve: (value: unknown) => unknown) {
      const names = fixture.longPage ? Array.from({ length: 51 }, (_, i) => `测试楼宇 ${i}`) : ['Alpha 东楼', 'Alpha 西楼', 'Alps 楼'];
      const rows = names.map((target_name, index) => ({
        id: index + 1, user_id: fixture.actor, actor_kind: 'user', actor_name: '测试管理员',
        action_type: 'BUILDING_PHOTO_IMPORT', target_name, created_at: '2026-11-05T10:00:00Z',
        details: { photo_count: 1 },
      })).filter(row => row.target_name.includes(objectQuery));
      if (table === 'audit_logs') {
        if (head) fixture.countQueries.push(objectQuery);
        else {
          fixture.objectQueries.push(objectQuery);
          if (signal) fixture.rowSignals.set(objectQuery, signal);
        }
      }
      const wait = table === 'audit_logs' && !head && fixture.holdRows?.term === objectQuery ? fixture.holdRows.until : Promise.resolve();
      return wait.then(() => table === 'user_roles'
        ? { data: [], error: null }
        : { data: head ? null : rows, count: rows.length, error: fixture.failPage ? { message: 'offline' } : null }).then(resolve);
    },
  };
  for (const method of ['eq', 'in', 'neq', 'not', 'gte', 'lte', 'order', 'range', 'or', 'limit']) query[method] = (...args: unknown[]) => {
    if (table === 'audit_logs') fixture.predicates.push([method, ...args]);
    return query;
  };
  return query;
} } }));

const health = {
  sampled_at: '2026-12-11T03:00:00Z', auth: { failed_logins: 12, inspected: 14 }, permission_changes: 2, pending_operations: 1,
  summary: { inspected: 40, unknown_actors: 2, denied: 1, recent_exports: 20, recent_deletes: 10, last_write: '2026-12-11T03:00:00Z' },
  retention: { ordinary_days: 90, automatic_cleanup: false }, storage_bytes: 1024, estimated_rows: 40,
};
beforeEach(() => {
  fixture.actor = 'synthetic-admin';
  fixture.objectQueries = []; fixture.countQueries = []; fixture.holdRows = null; fixture.rowSignals.clear();
  fixture.predicates = [];
  fixture.longPage = false;
  fixture.failPage = false;
  fixture.rpc.mockReset().mockImplementation((name: string) => ({
    abortSignal: async () => ({ data: name === 'admin_audit_health' ? health : [], error: null }),
  }));
  fixture.aiList.mockReset().mockResolvedValue({ items: [], scanned: 0, searchComplete: true, totalUnreadable: 0 });
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); history.replaceState(null, '', '/'); });

test('coalesces rapid audit search edits and does not issue table reads during Chinese composition', async () => {
  render(<AuditLogPage />);
  await screen.findByText('Alpha 东楼');
  const input = screen.getByPlaceholderText('搜索对象 / 文件名');
  input.focus();
  const baselineCount = fixture.countQueries.length;
  const baselineRows = fixture.objectQueries.length;
  for (const text of ['A', 'Al', 'Alp']) {
    await act(async () => { fireEvent.change(input, { target: { value: text } }); });
  }
  fireEvent.compositionStart(input);
  fireEvent.change(input, { target: { value: 'Alpha d' } });
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 320)); });
  expect(fixture.objectQueries.length).toBe(baselineRows);
  expect(fixture.countQueries.length).toBe(baselineCount);
  fireEvent.change(input, { target: { value: 'Alpha 东' } });
  fireEvent.compositionEnd(input, { data: '东' });
  await waitFor(() => expect(fixture.objectQueries.slice(baselineRows)).toEqual(['Alpha 东']));
  expect(fixture.countQueries.slice(baselineCount)).toEqual([]);
  expect(await screen.findByText('Alpha 东楼')).toBeInTheDocument();
  expect(screen.queryByText('Alpha 西楼')).not.toBeInTheDocument();
  expect(input).toHaveFocus();
});

test('cancels the previous audit rows request and discards a late response after a newer filter settles', async () => {
  let release!: () => void;
  fixture.holdRows = { term: 'Alps', until: new Promise<void>(resolve => { release = resolve; }) };
  render(<AuditLogPage />);
  await screen.findByText('Alpha 东楼');
  const input = screen.getByPlaceholderText('搜索对象 / 文件名');
  fireEvent.change(input, { target: { value: 'Alps' } });
  await waitFor(() => expect(fixture.objectQueries).toContain('Alps'));
  fireEvent.change(input, { target: { value: 'Alpha' } });
  await waitFor(() => expect(fixture.objectQueries).toContain('Alpha'));
  await screen.findByText('Alpha 西楼');
  await act(async () => release());
  expect(fixture.rowSignals.get('Alps')?.aborted).toBe(true);
  expect(screen.getByText('Alpha 东楼')).toBeInTheDocument();
  expect(screen.queryByText('Alps 楼')).not.toBeInTheDocument();
});

test('coalesces rapid search edits into one query refresh', async () => {
  render(<AuditLogPage />);
  await screen.findByText('Alpha 东楼');
  fixture.objectQueries.length = 0;
  const input = screen.getByPlaceholderText('搜索对象 / 文件名') as HTMLInputElement;
  input.focus();
  fireEvent.change(input, { target: { value: 'A' } });
  fireEvent.change(input, { target: { value: 'Al' } });
  fireEvent.change(input, { target: { value: 'Alpha' } });
  await waitFor(() => expect(fixture.objectQueries).toContain('Alpha'));
  expect(fixture.objectQueries.filter(Boolean)).toEqual(['Alpha']);
  expect(input).toHaveFocus();
});

test('keeps the audit object filter focused while translated photo rows refresh and the query is edited', async () => {
  render(<AuditLogPage />);
  await screen.findByText('Alpha 东楼');
  expect(screen.getAllByText('导入了楼宇图片（1 张）')).toHaveLength(3);
  const input = screen.getByPlaceholderText('搜索对象 / 文件名') as HTMLInputElement;
  input.focus();

  fireEvent.change(input, { target: { value: 'A', selectionStart: 1, selectionEnd: 1 } });
  await waitFor(() => expect(fixture.objectQueries).toContain('A'));
  await screen.findByText('Alpha 东楼');
  expect(screen.getByPlaceholderText('搜索对象 / 文件名')).toBe(input);
  expect(input).toHaveFocus();
  expect(input.selectionStart).toBe(1);

  fireEvent.change(input, { target: { value: 'Alpa', selectionStart: 4, selectionEnd: 4 } });
  await screen.findByText('没有符合条件的日志');
  expect(input).toHaveFocus();
  input.setSelectionRange(3, 3);
  fireEvent.change(input, { target: { value: 'Alpha', selectionStart: 4, selectionEnd: 4 } });
  await screen.findByText('Alpha 东楼');
  expect(screen.getByText('Alpha 西楼')).toBeInTheDocument();
  expect(screen.queryByText('Alps 楼')).not.toBeInTheDocument();
  expect(input).toHaveFocus();
  expect(input.selectionStart).toBe(4);

  fireEvent.compositionStart(input);
  fireEvent.change(input, { target: { value: 'Alpha 东', selectionStart: 7, selectionEnd: 7 } });
  fireEvent.compositionEnd(input, { data: '东' });
  await waitFor(() => expect(screen.queryByText('Alpha 西楼')).not.toBeInTheDocument());
  expect(screen.getByText('Alpha 东楼')).toBeInTheDocument();
  expect(input).toHaveFocus();
  expect(input).toHaveValue('Alpha 东');

  fireEvent.change(input, { target: { value: '', selectionStart: 0, selectionEnd: 0 } });
  await screen.findByText('Alps 楼');
  expect(input).toHaveFocus();
  expect(screen.getByPlaceholderText('搜索对象 / 文件名')).toBe(input);
  expect(screen.getAllByText('导入了楼宇图片（1 张）')).toHaveLength(3);
});


test('offers seven audit views and loads the protected AI search within the tab panel', async () => {
  render(<AuditLogPage />);
  expect(screen.getAllByRole('tab').map(element => element.textContent)).toEqual([
    '重要业务操作', '管理员代改记录', '用户与权限', '文件与导出', '叠楼导出历史', 'AI 使用审计', '访问轨迹与系统健康',
  ]);
  await screen.findByText('Alpha 东楼');
  expect(fixture.predicates).toContainEqual(['not', 'action_type', 'in', expect.stringContaining('PAGE_VIEW')]);
  fireEvent.click(screen.getByRole('button', { name: '后台改表' }));
  await waitFor(() => expect(fixture.predicates).toContainEqual(['in', 'action_type', ['ADMIN_DATA_OPERATION', 'SYSTEM_CONFIG_UPDATE']]));
  fireEvent.click(screen.getByRole('tab', { name: '文件与导出' }));
  await waitFor(() => expect(fixture.predicates).toContainEqual(['in', 'action_type', expect.arrayContaining(['PPT_STUDIO_EXPORT', 'RESEARCH_REPORT_EXPORT'])]));
  const stacking = screen.getByRole('tab', { name: '叠楼导出历史' });
  expect(stacking).toHaveAttribute('href', '/admin?section=logs&view=stacking');
  fireEvent.click(stacking);
  expect(screen.getByRole('textbox', { name: '楼宇名称或 ID' })).toBeInTheDocument();
  expect(screen.queryByRole('region', { name: '操作记录' })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('tab', { name: 'AI 使用审计' }));
  expect(await screen.findByRole('searchbox', { name: '提问关键词' }, { timeout: 5000 })).toBeInTheDocument();
  expect(screen.queryByRole('link', { name: '返回主页' })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: '检索记录' }));
  await waitFor(() => expect(fixture.aiList).toHaveBeenCalled());
  fireEvent.click(screen.getByRole('tab', { name: '访问轨迹与系统健康' }));
  fireEvent.click(screen.getByRole('button', { name: '系统健康与保留策略' }));
  expect(screen.getByRole('spinbutton', { name: '普通事件建议保留天数' })).toHaveValue(90);
});

test('health alerts drill into the matching time range and server-side predicates', async () => {
  render(<AuditLogPage />);
  fireEvent.click(await screen.findByRole('button', { name: /登录失败 12/ }));
  await waitFor(() => expect(fixture.rpc).toHaveBeenCalledWith('admin_get_auth_audit_logs', expect.objectContaining({
    p_action: 'audit_failed_login', p_from: '2026-12-11T02:45:00.000Z', p_offset: 0,
  })));
  expect(screen.getByRole('tab', { name: '用户与权限' })).toHaveAttribute('aria-selected', 'true');
  expect(screen.getByRole('combobox', { name: '登录时间' })).toHaveDisplayValue('近 15 分钟（仅失败）');
  fireEvent.click(screen.getByRole('button', { name: '查看全部登录记录' }));
  fireEvent.click(screen.getByRole('button', { name: /登录失败 12/ }));
  expect(await screen.findByText('近 15 分钟登录失败')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: /关键操作未确认 1/ }));
  expect(screen.getByRole('region', { name: '未确认关键操作' })).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: '查看完整系统健康' }));
  fireEvent.click(screen.getByRole('button', { name: /关键操作未确认 1/ }));
  expect(screen.getByRole('region', { name: '未确认关键操作' })).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: /高频导出 20/ }));
  await waitFor(() => expect(fixture.predicates).toContainEqual(['in', 'action_type', expect.arrayContaining(['PPT_STUDIO_EXPORT'])]));
  expect(fixture.predicates).toContainEqual(['gte', 'occurred_at', '2026-12-11T02:45:00.000Z']);
  expect(screen.getByRole('tab', { name: '文件与导出' })).toHaveAttribute('aria-selected', 'true');
  fireEvent.click(screen.getByRole('button', { name: /执行者待核验 2/ }));
  await waitFor(() => expect(fixture.predicates).toContainEqual(['eq', 'actor_kind', 'unknown']));
  expect(fixture.predicates).toContainEqual(['gte', 'occurred_at', '2026-12-10T03:00:00.000Z']);
});

test('exports the advanced filters through the protected audit export route', async () => {
  render(<AuditLogPage />);
  await screen.findByText('Alpha 东楼');
  const advanced = screen.getByText('高级筛选与导出');
  expect(advanced.closest('details')).not.toHaveAttribute('open');
  fireEvent.click(advanced);
  expect(advanced.closest('details')).toHaveAttribute('open');
  fireEvent.change(screen.getByRole('textbox', { name: '设备标识' }), { target: { value: 'officer-device' } });
  fireEvent.change(screen.getByRole('combobox', { name: '导出格式' }), { target: { value: 'json' } });
  const button = screen.getByRole('button', { name: /导出当前筛选/ });
  await waitFor(() => expect(button).toBeEnabled());
  const fetchExport = vi.fn<typeof fetch>().mockResolvedValue(new Response('[]', { headers: { 'X-Audit-Row-Count': '1' } }));
  vi.stubGlobal('fetch', fetchExport);
  vi.stubGlobal('URL', class extends URL {
    static createObjectURL() { return 'blob:synthetic'; }
    static revokeObjectURL() {}
  });
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  fireEvent.click(button);
  await screen.findByText('已生成 1 条审计摘要。');
  const [url, options] = fetchExport.mock.calls[0];
  expect(url).toBe('/api/admin/audit/export');
  expect(options?.headers).toMatchObject({ Authorization: 'Bearer fixture-token' });
  expect(JSON.parse(String(options?.body))).toMatchObject({
    format: 'json', filters: { device: 'officer-device', view: 'important', excludeCodex: true },
  });
});

test('links business and authentication evidence by account in a bounded interval without exposing authentication details', async () => {
  const actor = fixture.actor = '00000000-0000-4000-8000-000000000123';
  const anchor = '2026-11-05T10:00:00.000Z';
  const login = '2026-11-05T09:58:09.123Z';
  fixture.rpc.mockImplementation((name: string) => ({
    abortSignal: async () => ({ data: name === 'admin_audit_health' ? health : name === 'admin_auth_timeline' ? [{
      id: 'event-1', user_id: actor, action: 'login', created_at: login, result: 'success',
      metadata: { context_source: 'auth_audit', private_detail: 'not-for-display' },
    }] : [], error: null }),
  }));
  render(<AuditLogPage />);
  const row = (await screen.findByText('Alpha 东楼')).closest('article')!;
  fireEvent.click(row.querySelector('button[aria-expanded]')!);
  fireEvent.click(await screen.findByText('查看前后 30 分钟的登录记录'));
  const auth = await screen.findByRole('button', { name: '登录' });
  expect(fixture.rpc).toHaveBeenCalledWith('admin_auth_timeline', {
    p_user_id: actor, p_at: anchor, p_limit: 51, p_offset: 0,
  });
  expect(screen.getByText(/可能涉及多次登录/)).toBeVisible();
  fireEvent.click(auth);
  expect(document.body.textContent).not.toContain('not-for-display');
  fixture.predicates = [];
  fireEvent.click(screen.getByText('查看前后 30 分钟的业务操作'));
  await waitFor(() => expect(fixture.predicates).toEqual(expect.arrayContaining([
    ['in', 'user_id', [actor]], ['gte', 'occurred_at', '2026-11-05T09:28:09.123Z'],
    ['lte', 'occurred_at', '2026-11-05T10:28:09.123Z'],
  ])));
  expect(screen.getByText('查看该账号全部操作')).toBeVisible();
});

function loginRows(count: number, failNext = false) {
  fixture.rpc.mockImplementation((name: string, options: { p_limit: number; p_offset: number }) => ({
    abortSignal: async () => {
      if (name === 'admin_audit_health') return { data: health, error: null };
      if (failNext && options.p_offset) return { data: null, error: { message: 'offline' } };
      const rows = Array.from({ length: count }, (_, i) => ({
        id: String(i), created_at: '2026-12-25T16:30:00Z', user_email: `person${i}@example.test`, action: 'login', result: 'success',
      }));
      return { data: rows.slice(options.p_offset, options.p_offset + options.p_limit), error: null };
    },
  }));
}

test('原生审计页签支持地址复制，切换和历史还原保留有效筛选，清除时去掉查询参数', async () => {
  const user = '11111111-1111-4111-8111-111111111111';
  history.replaceState({ colliersTrail: 'origin', adminPosition: 4 }, '', `/admin?section=logs&view=files&userId=${user}&range=today&object=Alpha&quarter=2026Q3`);
  render(<AuditLogPage initialSearch={location.search.slice(1)} initialView="files" initialUserId={user} />);
  await screen.findByText('Alpha 东楼');
  expect(screen.getByRole('tab', { name: '文件与导出' })).toHaveAttribute('aria-selected', 'true');
  expect(screen.getByRole('combobox', { name: '操作人' })).toHaveValue(user);
  const input = screen.getByPlaceholderText('搜索对象 / 文件名');
  expect(input).toHaveValue('Alpha');
  fireEvent.change(input, { target: { value: 'Alpha 东' } });
  await waitFor(() => expect(new URLSearchParams(location.search).get('object')).toBe('Alpha 东'));
  const filesUrl = location.href;
  expect(history.state).toMatchObject({ colliersTrail: 'origin', adminPosition: 4 });
  const other = screen.getByRole('tab', { name: '管理员代改记录' });
  expect(other.tagName).toBe('A');
  const destination = new URL((other as HTMLAnchorElement).href);
  expect(Object.fromEntries(destination.searchParams)).toMatchObject({
    section: 'logs', view: 'overrides', userId: user, range: 'today', object: 'Alpha 东', quarter: '2026Q3',
  });
  fireEvent.click(other);
  expect(location.href).toBe(destination.href);
  expect(history.state.colliersTrail).toBe('origin');
  fireEvent.click(screen.getByRole('button', { name: '清除筛选' }));
  expect(Object.fromEntries(new URLSearchParams(location.search))).toEqual({ section: 'logs', view: 'overrides', quarter: '2026Q3' });
  expect(input).toHaveValue('');
  await act(async () => history.back());
  await waitFor(() => expect(location.href).toBe(filesUrl));
  expect(screen.getByRole('tab', { name: '文件与导出' })).toHaveAttribute('aria-selected', 'true');
  expect(screen.getByRole('combobox', { name: '操作人' })).toHaveValue(user);
  expect(input).toHaveValue('Alpha 东');
  await act(async () => history.forward());
  await waitFor(() => expect(screen.getByRole('tab', { name: '管理员代改记录' })).toHaveAttribute('aria-selected', 'true'));
  expect(screen.getByRole('combobox', { name: '操作人' })).toHaveValue('ALL');
  expect(input).toHaveValue('');
});

test('同页的 Next 深链接变化同步筛选，不在分享地址中保存会话或设备标识', async () => {
  history.replaceState(null, '', '/admin?section=logs&view=business');
  const { rerender } = render(<AuditLogPage initialSearch={location.search.slice(1)} />);
  await screen.findByText('Alpha 东楼');
  history.replaceState(null, '', '/admin?section=logs&view=business&object=Alps&range=month&risk=1');
  rerender(<AuditLogPage initialSearch={location.search.slice(1)} />);
  await screen.findByDisplayValue('Alps');
  expect(screen.getByRole('button', { name: '仅看高风险' })).toHaveAttribute('aria-pressed', 'true');
  expect(screen.getByRole('button', { name: '本月' })).toHaveAttribute('aria-pressed', 'true');
  fireEvent.click(screen.getByText('高级筛选与导出'));
  fireEvent.change(screen.getByRole('textbox', { name: '设备标识' }), { target: { value: 'private-device' } });
  await waitFor(() => expect(fixture.predicates).toContainEqual(['ilike', 'client_device_id', '%private-device%']));
  expect(location.search).not.toContain('private-device');
  expect(screen.getByRole('tab', { name: '文件与导出' }).getAttribute('href')).not.toContain('private-device');
});

test('登录失败告警以十五分钟为准，切换时间不再携带失败条件，恰好 50 条时不显示空白末页', async () => {
  history.replaceState(null, '', '/admin?section=logs');
  loginRows(50);
  render(<AuditLogPage />);
  fireEvent.click(await screen.findByRole('button', { name: /登录失败 12/ }));
  await screen.findByText('person0@example.test');
  expect(fixture.rpc).toHaveBeenCalledWith('admin_get_auth_audit_logs', expect.objectContaining({
    p_limit: 51, p_offset: 0, p_action: 'audit_failed_login', p_from: '2026-12-11T02:45:00.000Z',
  }));
  expect(screen.getByRole('combobox', { name: '登录时间' })).toHaveDisplayValue('近 15 分钟（仅失败）');
  expect(screen.queryByRole('button', { name: '下一页' })).not.toBeInTheDocument();
  expect(new URLSearchParams(location.search).get('filter')).toBe('failed-login');
  fireEvent.change(screen.getByRole('combobox', { name: '登录时间' }), { target: { value: 'month' } });
  await waitFor(() => expect(fixture.rpc).toHaveBeenCalledWith('admin_get_auth_audit_logs', expect.objectContaining({
    p_action: null, p_from: expect.stringMatching(/-\d\d-30T16:00:00|-\d\d-31T16:00:00|-02-2[89]T16:00:00/),
  })));
  expect(new URLSearchParams(location.search).get('filter')).toBeNull();
  expect(new URLSearchParams(location.search).get('range')).toBe('month');
  fireEvent.click(screen.getByRole('button', { name: '清除筛选' }));
  expect(new URLSearchParams(location.search).get('range')).toBeNull();
  expect(screen.getByRole('combobox', { name: '登录时间' })).toHaveDisplayValue('近 7 天');
});

test('登录审计第 51 条不会挤在第一页，翻页失败后清除页码、条数和旧记录并可原地重试', async () => {
  loginRows(51);
  render(<AuditLogPage initialView="auth" />);
  await screen.findByText('本页 50 条');
  expect(screen.queryByText('person50@example.test')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: '下一页' }));
  await screen.findByText('person50@example.test');
  expect(screen.getByText('第 2 页')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: '下一页' })).toBeDisabled();
  expect(screen.getByText(/00:30/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: '上一页' }));
  await screen.findByText('本页 50 条');
  loginRows(51, true);
  fireEvent.click(screen.getByRole('button', { name: '下一页' }));
  await screen.findByText(/登录记录暂时无法加载/);
  expect(screen.queryByText(/本页 .* 条/)).not.toBeInTheDocument();
  expect(screen.queryByText(/第 .* 页/)).not.toBeInTheDocument();
  expect(screen.queryByText('person0@example.test')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: '重试读取' }));
  expect(await screen.findByText('第 1 页')).toBeInTheDocument();
});

test('业务日志翻页失败后清空旧计数、更新时间和游标，重试从第一页开始', async () => {
  fixture.longPage = true;
  render(<AuditLogPage />);
  const next = await screen.findByRole('button', { name: '下一页' });
  fireEvent.click(next);
  await screen.findByText('第 2 页');
  fixture.failPage = true;
  fireEvent.click(screen.getByRole('button', { name: '下一页' }));
  await screen.findByRole('alert');
  expect(screen.queryByText(/更新于/)).not.toBeInTheDocument();
  expect(screen.queryByText(/第 .* 页/)).not.toBeInTheDocument();
  expect(screen.queryByText(/^\d+\+? 条$/)).not.toBeInTheDocument();
  fixture.failPage = false;
  fireEvent.click(screen.getByRole('button', { name: '重试读取' }));
  expect(await screen.findByText('第 1 页')).toBeInTheDocument();
});

test('在系统健康编辑保留天数时保持焦点，切回访问轨迹搜索后保留焦点和光标', async () => {
  const user = userEvent.setup();
  render(<AdminEditProtection><AuditLogPage initialView="health" /></AdminEditProtection>);
  const days = await screen.findByRole('spinbutton', { name: '普通事件建议保留天数' });
  await user.clear(days);
  await user.keyboard('9');
  expect(days).toBeInvalid();
  expect(days).toHaveFocus();
  await user.keyboard('0');
  expect(days).toHaveValue(90);
  expect(days).toBeValid();
  expect(days).toHaveFocus();

  await user.click(screen.getByRole('button', { name: '访问轨迹' }));
  await screen.findByText('Alpha 西楼');
  const input = screen.getByRole<HTMLInputElement>('searchbox', { name: '关键词' });
  await user.type(input, 'Alpa 东');
  await screen.findByText('没有符合条件的日志');
  expect(input).toHaveFocus();
  input.setSelectionRange(3, 3);
  await user.keyboard('h');
  await screen.findByText('Alpha 东楼');
  expect(screen.queryByText('Alpha 西楼')).not.toBeInTheDocument();
  expect(input).toHaveValue('Alpha 东');
  expect(input).toHaveFocus();
  expect(input.selectionStart).toBe(4);
});

test('保留策略验证整数天数，只在真的修改后拦截审计页签切换', async () => {
  history.replaceState(null, '', '/admin?section=logs&view=health');
  render(<AdminEditProtection><AuditLogPage initialView="health" /></AdminEditProtection>);
  const days = await screen.findByRole('spinbutton', { name: '普通事件建议保留天数' });
  expect(screen.getByRole('button', { name: '保存策略' })).toBeDisabled();
  fireEvent.change(days, { target: { value: '90.5' } });
  expect(screen.getByRole('alert')).toHaveTextContent('整数');
  expect(screen.getByRole('button', { name: '保存策略' })).toBeDisabled();
  fireEvent.change(days, { target: { value: '120' } });
  fireEvent.click(screen.getByRole('tab', { name: '文件与导出' }));
  await act(async () => fireEvent.click(screen.getByRole('button', { name: '继续编辑' })));
  expect(days).toHaveValue(120);
  expect(new URLSearchParams(location.search).get('view')).toBe('health');
  fireEvent.change(days, { target: { value: '90' } });
  fireEvent.click(screen.getByRole('tab', { name: '文件与导出' }));
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  expect(new URLSearchParams(location.search).get('view')).toBe('files');
});
