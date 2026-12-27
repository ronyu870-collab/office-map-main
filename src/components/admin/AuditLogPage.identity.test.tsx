import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { AuditLogPage } from './AuditLogPage';

const fixture = vi.hoisted(() => ({ directoryError: false, withAdmin: false, filters: [] as string[] }));
vi.mock('@/src/components/demo', () => ({ MaskedText: ({children}: {children: React.ReactNode}) => children }));
vi.mock('./AuthAuditLogPanel', () => ({ AuthAuditLogPanel: () => null }));
vi.mock('@/src/services/supabaseClient', () => ({ supabase: { from(table: string) {
  let head = false;
  let overrides = false;
  let rowId: number | undefined;
  let selectedUsers: string[] | undefined;
  const excludedUsers = new Set<string>();
  const query: Record<string, unknown> = {
    eq(field:string,value:unknown) { if(field==='id') rowId=Number(value); return query; },
    async maybeSingle() {
      const result = await Promise.resolve(query) as { data?: { id: number }[] };
      return { ...result, data: result.data?.find(row => row.id === rowId) };
    },
    select(_fields: string, options?: {head?: boolean}) { head = Boolean(options?.head); return query; },
    or(filter: string) { if (filter.includes('is_admin_override')) overrides = true; fixture.filters.push(filter); return query; },
    neq(field: string, value: string) { if (field === 'user_id') excludedUsers.add(value); return query; },
    in(field: string, values: string[]) { if (field === 'user_id') selectedUsers = values; return query; },
    then(resolve: (value: unknown) => unknown) {
      const overridesRows = [
        {id: 8001, action_type:'ADMIN_QUARTERLY_OVERRIDE', details:{owner_user_name:'原同事',reason:'核对报价'},old_values:{asking_rent:78},new_values:{asking_rent:80}},
        {id: 8002, action_type:'LEASE_TRANSACTION_REVISE', details:{original_submitter_name:'录入同事',is_admin_override:true,reason:'核对面积'},old_values:{area_sqm:452},new_values:{area_sqm:562}},
        {id: 8003, action_type:'LEASE_TRANSACTION_VOID', details:{reason:'重复登记'},old_values:{record_status:'active'},new_values:{record_status:'voided'}},
        {id: 8004, action_type:'LEASE_TRANSACTION_RESTORE', details:{},old_values:{record_status:'voided'},new_values:{record_status:'active'}},
        {id: 8005, action_type:'USER_OFFBOARDED_AND_RELEASED',details:{stockCount:1,futureCount:3}},
      ].map(row=>({...row,user_id:'admin-uuid',actor_kind:'user',actor_name:'测试管理员',created_at:'2026-12-15T02:00:00Z'}));
      const rows = overrides || (rowId && rowId>=8001) ? overridesRows : [
        {id: 7471, user_id: 'codex', action_type: 'SALES_MATERIAL_IMPORT', created_at: '2026-10-31T10:52:55Z', target_name: '2026-10-31原页补核', details: {batch: 'fixture-batch', material_count: 2, parameter_and_note_count: 8}},
        {id: 7472, user_id: 'removed-user', actor_kind: 'user', actor_role: 'super_admin', actor_name: '历史操作人', action_type: 'EXPORT_DATA', created_at: '2026-10-31T10:53:55Z', details: {}},
        {id: 7473, user_id: 'unregistered-tool', actor_kind: 'unknown', action_type: 'EXPORT_DATA', created_at: '2026-10-31T10:54:55Z', details: {}},
        ...(fixture.withAdmin ? [
          {id: 7474, user_id: 'admin@example.test', actor_kind: 'user', actor_name: '测试管理员', action_type: 'SALES_MATERIAL_IMPORT', created_at: '2026-10-31T10:55:55Z', details: {executor: 'codex'}},
          {id: 7475, user_id: 'system', action_type: 'EXPORT_DATA', created_at: '2026-10-31T10:56:55Z', details: {}},
        ] : []),
      ].filter(row => !excludedUsers.has(row.user_id) && (!selectedUsers || selectedUsers.includes(row.user_id)));
      const directory = fixture.withAdmin ? [
        {user_id: 'removed-user', chinese_name: '已归档账号', role: 'super_admin'},
        {user_id: 'admin-uuid', email: 'admin@example.test', chinese_name: '测试管理员', role: 'admin'},
      ] : [];
      return Promise.resolve(table === 'user_roles'
        ? {data: fixture.directoryError ? null : directory, error: fixture.directoryError ? {message: 'offline'} : null}
        : {data: head ? null : rows, count: rows.length, error: null}).then(resolve);
    },
  };
  for (const method of ['gte','lte','not','order','range','ilike','abortSignal','limit']) query[method] = () => query;
  return query;
} } }));

beforeEach(() => { fixture.directoryError = false; fixture.withAdmin = false; fixture.filters = []; });
afterEach(() => sessionStorage.removeItem('__impersonation_state'));

test('legacy Codex imports show executor, business action and raw evidence', async () => {
  render(<AuditLogPage/>);
  fireEvent.click(screen.getByRole('button', {name: '排除 Codex'}));
  const actor = await screen.findByText('Codex（工具执行）');
  expect(screen.getAllByText('资料导入').length).toBeGreaterThan(0);
  expect(screen.getByText('导入了项目资料（2 份资料、8 条参数与说明）')).toBeInTheDocument();
  expect(screen.queryByText('未匹配用户')).not.toBeInTheDocument();
  expect(actor).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: '导入了项目资料（2 份资料、8 条参数与说明）' }));
  expect(await screen.findByText('导入批次')).toBeInTheDocument();
  fireEvent.click(screen.getByText('原始记录'));
  expect(screen.getByText(/"user_id": "codex"/)).toBeInTheDocument();
});

test('missing directory is explicit and persisted identity remains readable', async () => {
  fixture.directoryError = true;
  render(<AuditLogPage/>);
  const failure = await screen.findByRole('alert');
  expect(failure).toHaveTextContent('用户目录暂时无法加载');
  expect(failure).toHaveTextContent('「排除管理员」已停用');
  expect(screen.getByRole('button', { name: '排除管理员' })).toBeDisabled();
  expect(screen.getByRole('button', { name: '排除管理员' })).toHaveAttribute('aria-pressed', 'false');
  expect(await screen.findByText('历史操作人')).toBeInTheDocument();
  expect(screen.getByText('身份待核验')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', {name:'仅看高风险'}));
  await waitFor(() => expect(fixture.filters.some(filter => filter.includes('actor_kind.eq.unknown'))).toBe(true));
});

test('Codex is excluded by default while admin exclusion is opt-in, and clearing restores both defaults', async () => {
  fixture.withAdmin = true;
  render(<AuditLogPage/>);
  const codex = screen.getByRole('button', {name: '排除 Codex'});
  const admins = screen.getByRole('button', {name: '排除管理员'});


  await screen.findByText('4 条');
  expect(codex).toHaveAttribute('aria-pressed', 'true');
  expect(admins).toHaveAttribute('aria-pressed', 'false');
  expect(screen.queryByRole('button', {name: '清除筛选'})).not.toBeInTheDocument();
  expect(screen.queryByText('Codex（工具执行）')).not.toBeInTheDocument();
  expect(screen.getByText('系统任务')).toBeInTheDocument();
  expect(screen.getByText('身份待核验')).toBeInTheDocument();
  expect(screen.getByText('测试管理员')).toBeInTheDocument();
  expect(screen.getByRole('tab', {name: '重要业务操作'})).toBeInTheDocument();


  fireEvent.click(codex);
  await screen.findByText('5 条');
  expect(codex).toHaveAttribute('aria-pressed', 'false');
  expect(screen.getByText('Codex（工具执行）')).toBeInTheDocument();

  fireEvent.click(codex);
  await screen.findByText('4 条');
  fireEvent.click(admins);
  await screen.findByText('3 条');
  expect(screen.queryByText('测试管理员')).not.toBeInTheDocument();
  expect(screen.queryByText('Codex（工具执行）')).not.toBeInTheDocument();

  fireEvent.change(screen.getByDisplayValue('全部人员'), {target: {value: 'admin-uuid'}});
  await screen.findByText('1 条');
  expect(codex).toBeDisabled();
  expect(admins).toBeDisabled();
  expect(screen.getByText('测试管理员')).toBeInTheDocument();

  fireEvent.click(screen.getByRole('button', {name: '清除筛选'}));
  await screen.findByText('4 条');
  expect(codex).toBeEnabled();
  expect(codex).toHaveAttribute('aria-pressed', 'true');
  expect(admins).toHaveAttribute('aria-pressed', 'false');
  expect(screen.queryByText('Codex（工具执行）')).not.toBeInTheDocument();
  expect(screen.getByText('测试管理员')).toBeInTheDocument();
});


test('retired roles retain their audit trail without administrator privileges', async () => {
  fixture.withAdmin = true;
  render(<AuditLogPage/>);
  expect(await screen.findByRole('option', {name: '已归档账号'})).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', {name: '排除管理员'}));
  await screen.findByText('3 条');
  const actor = await screen.findByText('历史操作人');
  const toggle = actor.closest('article')?.querySelector('button[aria-expanded]');
  expect(toggle).toBeTruthy();
  fireEvent.click(toggle!);
  expect(await screen.findByText('其他角色')).toBeInTheDocument();
});

test('uses the person from the URL and supports opening a timeline from the operator name', async () => {
  fixture.withAdmin = true;
  const params = new URLSearchParams('/admin?section=logs&userId=admin-uuid'.split('?')[1]);
  render(<AuditLogPage initialView={params.get('view')} initialUserId={params.get('userId')} />);
  await screen.findByText('1 条');
  expect(screen.getByRole('combobox', { name: '操作人' })).toHaveValue('admin-uuid');
  expect(screen.queryByText('历史操作人')).not.toBeInTheDocument();

  fireEvent.click(screen.getByRole('button', { name: '清除筛选' }));
  await screen.findByText('4 条');
  fireEvent.click(screen.getByRole('button', { name: '只看 历史操作人 的操作' }));
  await screen.findByText('1 条');
  expect(screen.getByRole('combobox', { name: '操作人' })).toHaveValue('removed-user');
  expect(screen.queryByText('系统任务')).not.toBeInTheDocument();
});


test('keeps historical attribution and record payloads masked while in demo mode', async () => {
  fixture.withAdmin = true;
  sessionStorage.setItem('__impersonation_state', '{}');
  render(<AuditLogPage />);
  await screen.findByText('4 条');
  expect(screen.queryByText('历史操作人')).not.toBeInTheDocument();
  expect(screen.queryByText('测试管理员')).not.toBeInTheDocument();
  fireEvent.click(screen.getByText('高级筛选与导出'));
  expect(screen.getByRole('button', { name: /导出当前筛选/ })).toBeDisabled();
  fireEvent.click(screen.getByRole('tab', { name: 'AI 使用审计' }));
  expect(screen.getByRole('status')).toHaveTextContent('退出模拟后可查看 AI 使用审计');
});


test('管理员代改记录按归属和操作人显示季度与成交改前改后、作废原因和恢复',async()=>{
  fixture.withAdmin=true;
  render(<AuditLogPage/>);
  fireEvent.click(screen.getByRole('tab',{name:'管理员代改记录'}));
  fireEvent.click(await screen.findByRole('button',{name:'代改季度填报 · 原同事'}));
  expect(await screen.findByText('核对报价')).toBeInTheDocument();
  expect(screen.getByText(/原归属人.*原同事/)).toBeInTheDocument();
  expect(screen.getByText('78')).toBeInTheDocument();
  expect(screen.getByText('80')).toBeInTheDocument();
  expect(screen.getAllByText('测试管理员').length).toBeGreaterThanOrEqual(5);
  fireEvent.click(screen.getByRole('button',{name:/管理员代改成交.*录入同事/}));
  expect(await screen.findByText('核对面积')).toBeInTheDocument();
  expect(screen.getByText('452')).toBeInTheDocument();
  expect(screen.getByText('562')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button',{name:/作废租赁成交.*重复登记/}));
  expect(await screen.findByText('重复登记')).toBeInTheDocument();
  expect(screen.getByText('已作废')).toBeInTheDocument();
  expect(screen.getByRole('button',{name:'恢复租赁成交'})).toBeInTheDocument();
  expect(screen.getByRole('button',{name:/员工离职，释放存量楼宇 1 栋、未来供应 3 项/})).toBeInTheDocument();
});

test('管理员目录刷新失败时取消虚假排除，重试恢复后按原选择展示', async () => {
  fixture.withAdmin = true;
  render(<AuditLogPage />);
  await screen.findByText('4 条');
  const toggle = screen.getByRole('button', { name: '排除管理员' });
  fireEvent.click(toggle);
  await screen.findByText('3 条');
  expect(toggle).toHaveAttribute('aria-pressed', 'true');
  fixture.directoryError = true;
  fireEvent.click(screen.getByRole('button', { name: '刷新' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('「排除管理员」已停用');
  expect(toggle).toHaveAttribute('aria-pressed', 'false');
  expect(toggle).toBeDisabled();
  expect(await screen.findByText('测试管理员')).toBeInTheDocument();
  fixture.directoryError = false;
  fireEvent.click(screen.getByRole('button', { name: '重试读取目录' }));
  await screen.findByText('3 条');
  expect(toggle).toHaveAttribute('aria-pressed', 'true');
  expect(screen.queryByText('测试管理员')).not.toBeInTheDocument();
});
