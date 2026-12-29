import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { AuditLogPage } from './AuditLogPage';

const fixture = vi.hoisted(() => ({
  actor: 'synthetic-admin',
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
      return query;
    },
    abortSignal(next: AbortSignal) { signal = next; return query; },
    then(resolve: (value: unknown) => unknown) {
      const rows = ['Alpha 东楼', 'Alpha 西楼', 'Alps 楼'].map((target_name, index) => ({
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
        : { data: head ? null : rows, count: rows.length, error: null }).then(resolve);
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
  fixture.rpc.mockReset().mockImplementation((name: string) => ({
    abortSignal: async () => ({ data: name === 'admin_audit_health' ? health : [], error: null }),
  }));
  fixture.aiList.mockReset().mockResolvedValue({ items: [], scanned: 0, searchComplete: true, totalUnreadable: 0 });
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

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


test('offers six audit views and loads the protected AI search within the tab panel', async () => {
  render(<AuditLogPage />);
  expect(screen.getAllByRole('tab').map(element => element.textContent)).toEqual([
    '重要业务操作', '管理员代改记录', '用户与权限', '文件与导出', 'AI 使用审计', '访问轨迹与系统健康',
  ]);
  await screen.findByText('Alpha 东楼');
  expect(fixture.predicates).toContainEqual(['not', 'action_type', 'in', expect.stringContaining('PAGE_VIEW')]);
  fireEvent.click(screen.getByRole('button', { name: '后台改表' }));
  await waitFor(() => expect(fixture.predicates).toContainEqual(['in', 'action_type', ['ADMIN_DATA_OPERATION', 'SYSTEM_CONFIG_UPDATE']]));
  fireEvent.click(screen.getByRole('tab', { name: '文件与导出' }));
  await waitFor(() => expect(fixture.predicates).toContainEqual(['in', 'action_type', expect.arrayContaining(['PPT_STUDIO_EXPORT', 'RESEARCH_REPORT_EXPORT'])]));
  expect(screen.getByText('叠楼图导出历史')).toBeInTheDocument();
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
    p_user_id: actor, p_at: anchor, p_limit: 50, p_offset: 0,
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