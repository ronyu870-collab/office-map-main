import * as React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  query:new URLSearchParams(), noTasks:false, userId: 'synthetic-user', operatorId: null as string | null, simulationTarget: null as string | null, role: 'editor', preview: null as string | null, loggedIn: true, settingsFailure: false, missingSettings: false, supplyFailure: false,
  impersonating: false, year: 2026, quarter: 4,
  roleMissing: false, roleFailure: '',
  authCallback: null as ((event: string, session: { user: { id: string } } | null) => void) | null,
  router: { replace: vi.fn() }, rpc: vi.fn(),
  analyze: vi.fn(), refreshBuildings: vi.fn(),
  draftRead: vi.fn<(tab: string) => Promise<{ data: unknown; error: unknown }>>(),
  assignmentRead: vi.fn<() => Promise<void>>(),
  metricRead: vi.fn<() => Promise<void>>(),
  formalRead: vi.fn<() => Promise<void>>(),
  latestArea: undefined as number | null | 'missing' | 'offline' | undefined,
  otherOwnerIds: [] as string[],
  extraAssignments: [] as string[],
  futureAssignments: [] as { id: string; future_supply_id: string }[],
  futureSupplies: [] as { id: string; name: string; grade: string; total_area: number }[],
  formal: [] as Record<string, unknown>[], formalReadFailure: false, reads: [] as Array<{ table: string; filters: Record<string, unknown>; from: number | undefined }>,
  fetch: vi.fn(),
  metrics: [] as Record<string, unknown>[],
  buildings: [
    { id: 'synthetic-a', name: 'Synthetic Tower A', grade: 'A', submarket: 'CBD', total_area: 1000 },
    { id: 'synthetic-b', name: 'Synthetic Tower B', grade: 'B', submarket: 'CBD', total_area: 2000 },
    { id: 'synthetic-bp', name: 'Synthetic Business Park', grade: 'BP', submarket: '亦庄', total_area: 3000 },
  ],
}));
vi.mock('next/navigation', () => ({ useRouter: () => state.router, useSearchParams: () => ({ get: (key:string) => key==='as' ? state.preview : state.query.get(key) }) }));
vi.mock('@/src/services/Auth', () => ({ getSessionFast: async () => state.loggedIn ? ({
  user: { id: state.userId, email: 'synthetic@example.invalid', user_metadata: { full_name: 'Synthetic Person' } },
  session: { access_token: 'synthetic-token', user: { id: state.operatorId ?? state.userId } },
  role: state.role,
  displayName: 'Synthetic Person',
}) : null }));
vi.mock('@/src/components/admin/quarterly-report/importQuarterlyWorkbook', async importOriginal => ({
  ...await importOriginal<typeof import('@/src/components/admin/quarterly-report/importQuarterlyWorkbook')>(),
  analyzeQuarterlyWorkbookImport: state.analyze,
}));
vi.mock('./useAssignedBuildings', () => ({
  useAssignedBuildings: () => ({
    buildings: state.buildings, error: null,
    mutate: (update?: (rows: typeof state.buildings) => typeof state.buildings) => {
      if (update) state.buildings = update(state.buildings);
      else state.refreshBuildings();
    },
  }),
}));
vi.mock('@/src/contexts/ImpersonationContext', () => ({ useImpersonation: () => ({ isImpersonating: state.impersonating, targetUserId: state.simulationTarget }) }));
vi.mock('@/src/utils/audit', () => ({ logAction: vi.fn() }));
vi.mock('@/src/services/supabaseClient', () => ({ supabase: {
  auth: { onAuthStateChange: (callback: typeof state.authCallback) => { state.authCallback = callback; return { data: { subscription: { unsubscribe: vi.fn() } } }; } },
  rpc: (...args: unknown[]) => state.rpc(...args),
  from: (table: string) => {
    const filters: Record<string, unknown> = {};
    let range: [number, number] | null = null;
    const resolve = async () => {
      state.reads.push({ table, filters: { ...filters }, from: range?.[0] });
      if (table === 'building_assignments') await state.assignmentRead();
      if (table === 'building_metrics') await state.metricRead();
      if (table === 'quarterly_submissions') await state.formalRead();
      if (table === 'app_settings' && state.settingsFailure) return { data: null, error: new Error('synthetic settings failure') };
      if (table === 'app_settings' && state.missingSettings) return { data: [], error: null };
      if (table === 'future_supply_assignments' && state.supplyFailure) return { data: null, error: new Error('synthetic assignment failure') };
      if (table === 'update_drafts') return state.draftRead(String(filters.tab));
      if (table === 'quarterly_submissions' && state.formalReadFailure) return { data: null, error: new Error('formal records unavailable') };
      let data: unknown = [];
      if (table === 'user_roles' && state.roleFailure) return { data: null, error: { code: state.roleFailure } };
      if (table === 'user_roles' && state.roleMissing) return { data: null, error: null };
      if (table === 'user_roles') data = filters.user_id === state.userId ? { role: state.role } : { full_name: 'Synthetic Preview' };
      if (table === 'buildings') {
        if (state.latestArea === 'offline') return { data: null, error: new Error('offline') };
        data = state.latestArea === 'missing' ? [] : state.buildings
          .filter(row => !filters.id || (filters.id as string[]).includes(row.id))
          .map(row => state.latestArea === undefined ? row : { ...row, total_area: state.latestArea });
      }
      if (table === 'building_assignments') data = state.noTasks ? [] : [...state.buildings.filter(b => !state.otherOwnerIds.includes(b.id)).map(b => b.id), ...state.extraAssignments].map(building_id => ({ building_id }));
      if (table === 'future_supply_assignments') data = state.futureAssignments;
      if (table === 'future_supplies') data = state.futureSupplies;
      if (table === 'app_settings') data = [{ key: 'current_submission_year', value: String(state.year) }, { key: 'current_submission_quarter', value: String(state.quarter) }];
      if (table === 'quarterly_submissions') data = state.formal;
      if (table === 'building_metrics') data = state.metrics.filter(row => (filters.building_id as string[]).includes(String(row.building_id)));
      if (range && Array.isArray(data)) data = data.slice(range[0], range[1] + 1);
      return { data, error: null };
    };
    const query = {
      abortSignal: () => query, not: () => query, select: () => query, eq: (key: string, value: unknown) => { filters[key] = value; return query; },
      in: (key: string, values: unknown[]) => { filters[key] = values; return query; }, order: () => query, limit: () => query, range: (from: number, to: number) => { range = [from, to]; return query; }, single: resolve, maybeSingle: resolve,
      then: <T,>(fulfilled: (value: Awaited<ReturnType<typeof resolve>>) => T, rejected?: (reason: unknown) => T) => resolve().then(fulfilled, rejected),
    };
    return query;
  },
} }));
vi.mock('@/src/components/ui', () => ({
  AppHeader: ({ title, status, actions }: { title: React.ReactNode; status?: React.ReactNode; actions?: React.ReactNode }) => <header>{title}{status}{actions}</header>,
  Badge: ({ children }: { children: React.ReactNode }) => <span>{children}</span>,
  Input: (props: React.InputHTMLAttributes<HTMLInputElement>) => <input {...props} />,
  Button: ({ children, onClick, disabled }: { children: React.ReactNode; onClick?: () => void; disabled?: boolean }) => <button onClick={onClick} disabled={disabled}>{children}</button>,
  Dialog: ({ open, children, title, footer }: { open: boolean; children: React.ReactNode; title: string; footer?: React.ReactNode }) => open ? <div role="dialog">{title}{children}{footer}</div> : null,
  EmptyState: ({ title }: { title: string }) => <div>{title}</div>,
  ErrorState: ({ title, description, action }: { title: string; description: string; action?: React.ReactNode }) => <div><h2>{title}</h2><p>{description}</p>{action}</div>,
  LoadingState: ({ label }: { label: string }) => <div>{label}</div>,
}));
import { QuarterlyUpdateWorkspace } from './QuarterlyUpdateWorkspace';
import { formHarness } from '@/src/lib/drafts/__tests__/formHarness';
import { legacyReferencePreferenceKey } from '../quarterlyLegacyReferencePreference';

function quoteInputs() { return [...document.querySelectorAll<HTMLInputElement>('input[data-quarterly-field="qQuote"]')]; }
async function ready() {
  await screen.findByRole('button', { name: '甲级' });
  await waitFor(() => expect(state.reads.some((read) => read.table === 'update_drafts')).toBe(true));
}
function openRecovery() {
  fireEvent.click(screen.getByRole('button', { name: '历史记录' }));
  const summary = screen.queryByText(/原有草稿 \d{4} Q\d/);
  if (summary && !summary.closest('details')?.open) fireEvent.click(summary);
}
function draft(quote: string) { return { data: { draft_data: { 'synthetic-a': { qQuote: quote }, 'synthetic-b': { qQuote: quote }, __quarterly_meta__: { version: 2, year: 2026, quarter: 4, revision: 1 } }, revision: 1, updated_at: '2026-10-08T00:00:00.000Z', record_year: 2026, record_quarter: 4 }, error: null }; }

beforeEach(() => {
  state.roleMissing = false;
  state.roleFailure = '';
  state.query=new URLSearchParams();state.noTasks=false;state.userId = 'synthetic-user'; state.role = 'editor'; state.preview = null; state.formal = []; state.reads = []; state.extraAssignments = []; state.otherOwnerIds = [];
  state.futureAssignments = []; state.futureSupplies = [];
  state.formalReadFailure = false;
  state.formalRead.mockReset().mockResolvedValue(undefined);
  state.operatorId = null; state.simulationTarget = null;
  state.fetch.mockReset().mockImplementation(async () => Response.json([]));
  vi.stubGlobal('fetch', state.fetch);
  state.metrics = [{ building_id: 'synthetic-a', record_year: 2026, record_quarter: 3, asking_rent: 444, total_area: 1000 }];
  state.impersonating = false; state.year = 2026; state.quarter = 4;
  state.loggedIn = true; state.settingsFailure = false; state.missingSettings = false; state.supplyFailure = false; state.authCallback = null; state.router.replace.mockClear();
  state.rpc.mockReset().mockImplementation(async (_name: string, args: Record<string, unknown>) => ({ data: [{ revision: Number(args.p_expected_revision ?? 0) + 1, updated_at: '2026-10-08T00:00:00.000Z' }], error: null }));
  state.draftRead.mockReset().mockResolvedValue({ data: null, error: null });
  state.assignmentRead.mockReset().mockResolvedValue(undefined);
  state.metricRead.mockReset().mockResolvedValue(undefined);
  window.localStorage.clear();
  window.localStorage.setItem('quarterly-client-ack:20261008-v2:synthetic-user', 'saved-closed-legacy-pages');
});
afterEach(() => { sessionStorage.removeItem('__impersonation_state'); cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('QuarterlyUpdateWorkspace reliability integration', () => {
  it('个人填报时输入法确认不跳格，普通回车仍进入物业费', async () => {
    render(<QuarterlyUpdateWorkspace />);
    await ready();
    const quote = quoteInputs()[0];
    quote.focus();
    fireEvent.keyDown(quote, { key: 'Enter', isComposing: true });
    expect(quote).toHaveFocus();
    fireEvent.keyDown(quote, { key: 'Enter' });
    expect(quote.closest('tr')?.querySelector('[data-quarterly-field="qProp"]')).toHaveFocus();
  });

  describe('存量面积复核', () => {
    const original = state.buildings;
    beforeEach(() => {
      state.buildings = [{ ...original[0], total_area: 100000 }, ...original.slice(1)];
      state.metrics[0].total_area = 120000;
      state.rpc.mockImplementation(async (name: string, args: Record<string, unknown>) => name === 'submit_quarterly_batch_v2'
        ? { data: [{ regular_count: 1, future_count: 0, submitted_at: '2026-12-25T06:52:00Z' }], error: null }
        : { data: [{ revision: Number(args.p_expected_revision ?? 0) + 1, updated_at: '2026-12-25T06:50:00Z' }], error: null });
    });
    afterEach(() => { state.buildings = original; state.latestArea = undefined; });
    const submissions = () => state.rpc.mock.calls.filter(([name]) => name === 'submit_quarterly_batch_v2');
    async function submitVacancy() {
      render(<QuarterlyUpdateWorkspace />);
      await ready();
      expect(await screen.findAllByText('主档 100,000 ㎡')).toHaveLength(2);
      expect(screen.getAllByText('上季 120,000 ㎡')).toHaveLength(2);
      fireEvent.change(document.querySelector('[data-quarterly-field="qVacArea"]')!, { target: { value: '11000' } });
      fireEvent.click(screen.getByRole('button', { name: '提交当前分类' }));
      fireEvent.click(await screen.findByRole('button', { name: '提交已填数据' }));
    }

    it.each(['resolve', 'reject'])('隔离退出账号后才到达的季度回执 %s', async result => {
      const { logAction } = await import('@/src/utils/audit');
      vi.mocked(logAction).mockClear();
      let finish!: () => void;
      state.rpc.mockImplementation((name: string) => name === 'submit_quarterly_batch_v2'
        ? new Promise(resolve => { finish = () => resolve(result === 'resolve'
          ? {data:[{regular_count:1,future_count:0,submitted_at:'2026-12-26T12:34:00Z'}]}
          : {error:Error('先前账号的提交错误')}); })
        : Promise.resolve({data:[{revision:1,updated_at:'2026-12-26T12:30:00Z'}]}));
      await submitVacancy();
      await waitFor(() => expect(submissions()).toHaveLength(1));
      state.loggedIn = false;
      await act(async () => { state.authCallback?.('SIGNED_OUT', null); });
      await act(async () => { finish(); });
      expect(screen.queryByText('提交成功')).toBeNull();
      expect(screen.queryByText(/先前账号的提交错误/)).toBeNull();
      expect(logAction).not.toHaveBeenCalledWith(expect.anything(), 'SUBMIT_QUARTERLY_DATA', expect.anything());
      if (result === 'resolve') expect(localStorage.getItem('quarterly-draft:v1:synthetic-user:2026:Q4:GradeA:submission')).toContain('"receipt"');
    });

    it('隔离损坏的旧草稿，保存无响应也能提交刚填的空置面积', async () => {
      state.draftRead.mockResolvedValue({ ...draft('1'), data: { ...draft('1').data, draft_data: { 'synthetic-a': null } } });
      state.rpc.mockImplementation((name: string) => name === 'submit_quarterly_batch_v2'
        ? Promise.resolve({ data: [{ regular_count: 1, future_count: 0, submitted_at: '2026-12-26T12:34:00Z' }] })
        : new Promise(() => {}));
      await submitVacancy();
      await screen.findByText('提交成功');
      expect(submissions()).toHaveLength(1);
      expect(submissions()[0][1]).toMatchObject({p_regular_rows:[{building_id:'synthetic-a',vacant_area:11000}]});
    });

    it('存储配额耗尽且正式回执丢失，切分类后仍只核验原请求', async () => {
      vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('quota', 'QuotaExceededError'); });
      let sent = false;
      state.rpc.mockImplementation(async (name: string) => {
        if (name !== 'submit_quarterly_batch_v2') return { data: [{ revision: 1, updated_at: '2026-12-26T12:30:00Z' }] };
        if (!sent) { sent = true; throw new Error('回执丢失'); }
        return { data: [{ regular_count: 1, future_count: 0, submitted_at: '2026-12-26T12:34:00Z' }] };
      });
      await submitVacancy();
      await screen.findByRole('button', { name: '核验原提交' });
      const original = submissions()[0][1];
      expect(original.p_request_id).toBeTruthy();
      expect(localStorage.getItem('quarterly-draft:v1:synthetic-user:2026:Q4:GradeA:submission')).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: '乙级' }));
      expect(screen.queryByRole('button', { name: '核验原提交' })).toBeNull();
      expect(window.dispatchEvent(new Event('beforeunload', { cancelable: true }))).toBe(false);
      fireEvent.click(screen.getByRole('button', { name: '甲级' }));
      fireEvent.click(await screen.findByRole('button', { name: '核验原提交' }));
      await screen.findByText('提交成功');
      expect(submissions()).toHaveLength(2);
      expect(submissions()[1][1]).toEqual(original);
    });

    it('旧账号正式请求挂起不锁住新账号，迟到的回执也不能提前解锁新提交', async () => {
      const finish: Array<() => void> = [];
      state.rpc.mockImplementation((name: string) => name === 'submit_quarterly_batch_v2'
        ? new Promise(resolve => finish.push(() => resolve({ data: [{ regular_count: 1, future_count: 0, submitted_at: '2026-12-26T12:34:00Z' }] })))
        : Promise.resolve({ data: [{ revision: 1, updated_at: '2026-12-26T12:30:00Z' }] }));
      await submitVacancy();
      await waitFor(() => expect(finish).toHaveLength(1));
      state.userId = 'other-editor';
      localStorage.setItem('quarterly-client-ack:20261008-v2:' + state.userId, 'saved-closed-legacy-pages');
      await act(async () => { state.authCallback?.('SIGNED_IN', { user: { id: state.userId } }); });
      await screen.findByRole('button', { name: '提交当前分类' });
      expect(quoteInputs()[0].readOnly).toBe(false);
      fireEvent.change(quoteInputs()[0], { target: { value: '475' } });
      fireEvent.click(screen.getByRole('button', { name: '提交当前分类' }));
      fireEvent.click(await screen.findByRole('button', { name: '提交已填数据' }));
      await waitFor(() => expect(finish).toHaveLength(2));
      await act(async () => { finish[0](); });
      expect(screen.queryByText('提交成功')).toBeNull();
      expect(quoteInputs()[0].readOnly).toBe(true);
      expect(quoteInputs()[0]).toHaveValue(475);
      await act(async () => { finish[1](); });
      await screen.findByText('提交成功');
      expect(quoteInputs()[0].readOnly).toBe(false);
      expect(submissions()[1][1]).toMatchObject({ p_user_id: 'other-editor', p_regular_rows: [{ asking_rent: 475 }] });
    });

    it('切账号后旧用户的未确认请求和未保存修改只保护原账号', async () => {
      state.rpc.mockImplementation(async (name: string) => name === 'submit_quarterly_batch_v2'
        ? { error: new Error('未返回回执') } : { data: [{ revision: 1, updated_at: '2026-12-26T12:30:00Z' }] });
      await submitVacancy();
      await screen.findByRole('button', { name: '核验原提交' });
      fireEvent.change(quoteInputs()[0], { target: { value: '456' } });
      const old = 'quarterly-draft:v1:synthetic-user:2026:Q4:GradeA';
      const request = localStorage.getItem(old + ':submission');
      expect(request).toContain('11000');
      expect(localStorage.getItem(old)).toContain('456');
      expect(window.dispatchEvent(new Event('beforeunload', { cancelable: true }))).toBe(false);

      state.userId = 'other-editor';
      localStorage.setItem('quarterly-client-ack:20261008-v2:' + state.userId, 'saved-closed-legacy-pages');
      await act(async () => { state.authCallback?.('SIGNED_OUT', null); });
      await screen.findByRole('button', { name: '提交当前分类' });
      expect(screen.queryByRole('button', { name: '核验原提交' })).toBeNull();
      expect(window.dispatchEvent(new Event('beforeunload', { cancelable: true }))).toBe(true);
      const current = 'quarterly-draft:v1:other-editor:2026:Q4:GradeA';
      await waitFor(() => expect(localStorage.getItem(current)).not.toBeNull());
      vi.spyOn(window, 'confirm').mockReturnValue(true);
      openRecovery();
      fireEvent.click(screen.getByRole('button', { name: '清除此账号的全部本机备份' }));
      expect(localStorage.getItem(current)).toBeNull();
      expect(localStorage.getItem(old + ':submission')).toEqual(request);
      expect(localStorage.getItem(old)).toContain('456');
    });

    it.each(['损坏', '断网'])('管理员代改遇到旧稿%s和本机存储不可用，逐栋确认后可正式提交', async fault => {
      vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('quota', 'QuotaExceededError'); });
      state.formal = [{ id: 'review-a', building_id: 'synthetic-a', asking_rent: 430,
        created_at: '2026-12-10T00:00:00Z', submission_source: 'admin_override' }];
      if (fault === '损坏') state.draftRead.mockResolvedValue({ data: { ...draft('1').data, draft_data: { 'synthetic-a': null } }, error: null });
      else state.draftRead.mockRejectedValue(new Error('offline'));
      render(<QuarterlyUpdateWorkspace />);
      const dialog = await screen.findByText('管理员已更新本楼数据，是否同步新版');
      expect(dialog).toHaveTextContent('430');
      expect(quoteInputs()[0]).toHaveAttribute('readonly');
      expect(submissions()).toHaveLength(0);
      fireEvent.click(screen.getByRole('button', { name: fault === '损坏' ? '同步管理员新版' : '保留草稿核对' }));
      expect(quoteInputs()[0]).toHaveValue(fault === '损坏' ? 430 : null);
      fireEvent.change(quoteInputs()[0], { target: { value: '435' } });
      fireEvent.click(screen.getByRole('button', { name: '提交当前分类' }));
      fireEvent.click(await screen.findByRole('button', { name: '提交已填数据' }));
      await screen.findByText('提交成功');
      expect(submissions()).toHaveLength(1);
      expect(submissions()[0][1]).toMatchObject({ p_regular_rows: [
        { building_id: 'synthetic-a', seen_override_id: 'review-a', asking_rent: 435 },
      ] });
      expect(quoteInputs()[0]).toHaveValue(435);
      expect(state.rpc.mock.calls.some(([name]) => name === 'save_quarterly_draft_v2')).toBe(false);
    });

    it.each(['挂起', '损坏'])('乙级管理员代改的旧稿%s不妨碍甲级正常填报', async fault => {
      state.formal = [{ id: 'review-b', building_id: 'synthetic-b', asking_rent: 430,
        created_at: '2026-12-10T00:00:00Z', submission_source: 'admin_override' }];
      state.draftRead.mockImplementation(async tab => tab !== 'GradeB' ? { data: null, error: null } : fault === '挂起'
        ? new Promise<never>(() => {}) : { data: { ...draft('1').data, draft_data: { 'synthetic-b': null } }, error: null });
      await submitVacancy();
      await screen.findByText('提交成功');
      expect(state.draftRead).toHaveBeenCalledWith('GradeB');
      expect(submissions()).toHaveLength(1);
      expect(submissions()[0][1]).toMatchObject({ p_tab: 'GradeA', p_regular_rows: [{ building_id: 'synthetic-a', vacant_area: 11000 }] });
    });

    it.each([false, true])('只归档回执对应的季度草稿，另一个窗口有不同请求 %s', async other => {
      const workspace = formHarness();
      state.userId = workspace.owner;
      localStorage.setItem('quarterly-client-ack:20261008-v2:' + workspace.owner, 'saved-closed-legacy-pages');
      render(<QuarterlyUpdateWorkspace />);
      await ready();
      await screen.findAllByText('主档 100,000 ㎡');
      fireEvent.change(document.querySelector('[data-quarterly-field="qVacArea"]')!, { target: { value: '11000' } });
      fireEvent.click(screen.getByRole('button', { name: '提交当前分类' }));
      const confirm = await screen.findByRole('button', { name: '提交已填数据' });
      if (other) {
        localStorage.setItem('quarterly-draft:v1:' + workspace.owner + ':2026:Q4:GradeA:submission', JSON.stringify({
          requestId: crypto.randomUUID(), batch: {
            p_user_id: workspace.owner, p_user_name: '此前请求', p_year: 2026, p_quarter: 4,
            p_tab: 'GradeA', p_regular_rows: [{ building_id: 'synthetic-a', vacant_area: 40 }], p_future_rows: [],
          },
        }));
      }
      fireEvent.click(confirm);
      if (other) {
        await screen.findByText(/本次修改仍保留/);
        expect(screen.queryByText('提交成功')).not.toBeInTheDocument();
      } else await screen.findByText('提交成功');
      expect(submissions()).toHaveLength(1);
      expect(workspace.first()).toMatchObject({ draft_id: 'quarter:2026:Q4:GradeA', status: other ? 'active' : 'archived' });
      expect(workspace.actions.filter(item => item.action === 'archive')).toHaveLength(other ? 0 : 1);
    });

    it('只超旧上限时先复核主档，调大后重算并经确认提交', async () => {
      state.latestArea = 150000;
      render(<QuarterlyUpdateWorkspace />);
      await ready();
      await screen.findAllByText('主档 100,000 ㎡');
      fireEvent.change(document.querySelector('[data-quarterly-field="qVacArea"]')!, { target: { value: '120000' } });
      fireEvent.click(screen.getByRole('button', { name: '提交当前分类' }));
      await screen.findByText(/100,000 → 150,000 ㎡ · 空置率 80.0%/);
      expect(submissions()).toHaveLength(0);
      fireEvent.click(screen.getByRole('button', { name: '确认并继续' }));
      fireEvent.click(await screen.findByRole('button', { name: '提交已填数据' }));
      await screen.findByText('提交成功');
      expect(submissions()[0][1].p_regular_rows[0]).toMatchObject({ total_area: 150000, vacancy_rate: 80 });
    });

    it.each([true, false])('其他错误不触发复核，旧上限仍有效时继续阻止提交，另有错误 %s', async mixed => {
      render(<QuarterlyUpdateWorkspace />);
      await ready();
      await screen.findAllByText('主档 100,000 ㎡');
      fireEvent.change(document.querySelector('[data-quarterly-field="qVacArea"]')!, { target: { value: '120000' } });
      if (mixed) fireEvent.change(document.querySelector('[data-quarterly-field="qFree"]')!, { target: { value: '37' } });
      fireEvent.click(screen.getByRole('button', { name: '提交当前分类' }));
      await screen.findByText(/提交前请修正/);
      expect(state.reads.filter(r => r.table === 'buildings')).toHaveLength(mixed ? 0 : 1);
      expect(submissions()).toHaveLength(0);
    });

    it('事务拒绝过期面积后保留草稿，重算确认后换新请求', async () => {
      const rejection = { code: '22023', message: 'quarterly_master_area_changed' };
      state.rpc.mockImplementation(async (name: string) => {
        if (name !== 'submit_quarterly_batch_v2') return { data: [{ revision: 1, updated_at: '2026-12-25T06:50:00Z' }] };
        state.latestArea = 110000;
        if (submissions().length === 1) return { error: rejection };
        return { data: [{ regular_count: 1, future_count: 0, submitted_at: '2026-12-25T06:52:00Z' }] };
      });
      await submitVacancy();
      await screen.findByText(/100,000 → 110,000 ㎡ · 空置率 10.0%/);
      const id = submissions()[0][1].p_request_id;
      const record = window.localStorage.getItem('quarterly-draft:v1:synthetic-user:2026:Q4:GradeA:submission:request:' + id);
      expect(JSON.parse(record!).rejected).toEqual(rejection);
      expect(document.querySelector('[data-quarterly-field="qVacArea"]')).toHaveValue(11000);
      expect(screen.queryByText('核验原提交')).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: '确认并提交' }));
      await screen.findByText('提交成功');
      expect(submissions()[1][1].p_request_id).not.toBe(id);
      expect(submissions()[1][1].p_regular_rows[0]).toMatchObject({ total_area: 110000, vacancy_rate: 10 });
    });

    it('仅填未来供应时不读取存量主档，保留供应自身面积', async () => {
      state.futureAssignments = [{ id: 'assignment', future_supply_id: 'future' }];
      state.futureSupplies = [{ id: 'future', name: '未来供应项目', grade: 'A', total_area: 50000 }];
      state.latestArea = 'offline';
      state.rpc.mockResolvedValueOnce({ data: [{ revision: 1, updated_at: '2026-12-25T06:50:00Z' }], error: null })
        .mockResolvedValue({ data: [{ regular_count: 0, future_count: 1, submitted_at: '2026-12-25T06:52:00Z' }], error: null });
      render(<QuarterlyUpdateWorkspace />);
      await ready();
      const futureRow = within(document.querySelector('table')!).getByText('未来供应项目').closest('tr')!;
      fireEvent.change(futureRow.querySelector('[data-quarterly-field="qVacArea"]')!, { target: { value: '5000' } });
      fireEvent.click(screen.getByRole('button', { name: '提交当前分类' }));
      fireEvent.click(await screen.findByRole('button', { name: '提交已填数据' }));
      await screen.findByText('提交成功');
      expect(state.reads.some(read => read.table === 'buildings')).toBe(false);
      expect(submissions()[0][1].p_future_rows[0]).toMatchObject({ total_area: 50000, vacancy_rate: 10 });
    });

    it('自动显示的业主物业保留在提交快照，但不作为手动修改同步', async () => {
      Object.assign(state.buildings[0], { owner: '旧业主', property_management: '旧物业' });
      await submitVacancy();
      await screen.findByText('提交成功');
      expect(submissions()[0][1].p_regular_rows[0]).toMatchObject({
        owner: '旧业主', owner_edited: false,
        property_management: '旧物业', property_management_edited: false,
      });
    });

    it.each(['同步管理员新版', '载入已提交数据'])('%s 后只改报价，历史业主物业只用于回显', async action => {
      Object.assign(state.buildings[0], { owner: '新业主', property_management: '新物业' });
      state.formal = [{ id: 'new', building_id: 'synthetic-a', owner: '旧业主', property_management: '旧物业',
        asking_rent: 410, created_at: '2026-12-10T00:00:00Z', submission_source: action === '同步管理员新版' ? 'admin_override' : 'self' }];
      if (action === '同步管理员新版') state.draftRead.mockResolvedValue(draft('321'));
      vi.spyOn(window, 'confirm').mockReturnValue(true);
      render(<QuarterlyUpdateWorkspace />);
      fireEvent.click(await screen.findByRole('button', { name: action }));
      expect(document.querySelector('[data-quarterly-field="qOwner"]')).toHaveValue('旧业主');
      expect(document.querySelector('[data-quarterly-field="qPropMan"]')).toHaveValue('旧物业');
      fireEvent.change(quoteInputs()[0], { target: { value: '420' } });
      fireEvent.click(screen.getByRole('button', { name: '提交当前分类' }));
      fireEvent.click(await screen.findByRole('button', { name: '提交已填数据' }));
      await screen.findByText('提交成功');
      expect(submissions()[0][1].p_regular_rows[0]).toMatchObject({
        asking_rent: 420, owner: '旧业主', property_management: '旧物业', owner_edited: false, property_management_edited: false,
        ...(action === '同步管理员新版' ? { seen_override_id: 'new' } : {}),
      });
    });

    it('只同步实际改过的字段，改回原值或成功后再次修改报价不重复同步', async () => {
      Object.assign(state.buildings[0], { owner: '甲', property_management: '乙' });
      render(<QuarterlyUpdateWorkspace />);
      await ready();
      const change = (field: string, value: string) => fireEvent.change(document.querySelector(`[data-quarterly-field="${field}"]`)!, { target: { value } });
      change('qOwner', '新业主');
      change('qPropMan', '临时');
      change('qPropMan', '');
      change('qPropMan', '乙');
      for (const quote of ['420', '430']) {
        change('qQuote', quote);
        fireEvent.click(screen.getByRole('button', { name: '提交当前分类' }));
        fireEvent.click(await screen.findByRole('button', { name: '提交已填数据' }));
        await screen.findByText('提交成功');
      }
      expect(submissions().map(call => call[1].p_regular_rows[0])).toMatchObject([
        { owner: '新业主', owner_edited: true, property_management_edited: false },
        { owner: '新业主', owner_edited: false, property_management_edited: false },
      ]);
    });

    it('按主档提交，复核只查本次有内容的楼宇', async () => {
      await submitVacancy();
      await screen.findByText('提交成功');
      expect(submissions()[0][1].p_regular_rows[0]).toMatchObject({ total_area: 100000, vacancy_rate: 11 });
      expect(state.reads.filter(read => read.table === 'buildings').map(read => read.filters.id)).toEqual([['synthetic-a']]);
    });

    it('网络恢复后即使页面已自动更新面积，仍需核对打开时的面积', async () => {
      const view = render(<QuarterlyUpdateWorkspace />);
      await ready();
      await screen.findAllByText('主档 100,000 ㎡');
      fireEvent.change(document.querySelector('[data-quarterly-field="qVacArea"]')!, { target: { value: '11000' } });
      state.buildings = [{ ...state.buildings[0], total_area: 110000 }, ...state.buildings.slice(1)];
      view.rerender(<QuarterlyUpdateWorkspace />);
      await screen.findAllByText('主档 110,000 ㎡');
      fireEvent.click(screen.getByRole('button', { name: '提交当前分类' }));
      fireEvent.click(await screen.findByRole('button', { name: '提交已填数据' }));
      await screen.findByText(/100,000 → 110,000 ㎡ · 空置率 10.0%/);
      expect(submissions()).toHaveLength(0);
    });

    it('首次复核和确认后再次复核都能拦截，最终按最新主档重算', async () => {
      state.latestArea = 110000;
      await submitVacancy();
      await screen.findByText(/100,000 → 110,000 ㎡ · 空置率 10.0%/);
      expect(submissions()).toHaveLength(0);
      expect(window.localStorage.getItem('quarterly-draft:v1:synthetic-user:2026:Q4:GradeA:submission')).toBeNull();
      state.latestArea = 88000;
      fireEvent.click(screen.getByRole('button', { name: '确认并提交' }));
      await screen.findByText(/110,000 → 88,000 ㎡ · 空置率 12.5%/);
      expect(submissions()).toHaveLength(0);
      fireEvent.click(screen.getByRole('button', { name: '确认并提交' }));
      await screen.findByText('提交成功');
      expect(submissions()).toHaveLength(1);
      expect(submissions()[0][1].p_regular_rows[0]).toMatchObject({ total_area: 88000, vacant_area: 11000, vacancy_rate: 12.5 });
    });

    it('主档失效时列明历史回退面积，保留填报内容供核对', async () => {
      state.latestArea = null;
      await submitVacancy();
      await screen.findByText(/100,000 → 120,000 ㎡（采用历史面积） · 空置率 9.2%/);
      fireEvent.click(screen.getByRole('button', { name: '返回核对' }));
      expect(document.querySelector('[data-quarterly-field="qVacArea"]')).toHaveValue(11000);
      expect(submissions()).toHaveLength(0);
    });

    it('新面积低于空置面积时禁止确认', async () => {
      state.latestArea = 10000;
      await submitVacancy();
      expect(await screen.findByRole('button', { name: '确认并提交' })).toBeDisabled();
      expect(screen.getByRole('dialog')).toHaveTextContent('空置面积高于已知项目总面积');
      expect(submissions()).toHaveLength(0);
    });

    it.each(['offline', 'missing'] as const)('复核失败 %s 时保留草稿，可重新核验', async failure => {
      state.latestArea = failure;
      await submitVacancy();
      await screen.findByText(/提交未完成.*核实.*草稿已保留/);
      expect(submissions()).toHaveLength(0);
      expect(document.querySelector('[data-quarterly-field="qVacArea"]')).toHaveValue(11000);
      state.latestArea = 100000;
      fireEvent.click(screen.getByRole('button', { name: '重试提交' }));
      fireEvent.click(await screen.findByRole('button', { name: '提交已填数据' }));
      await screen.findByText('提交成功');
      expect(submissions()).toHaveLength(1);
    });
  });

  it('only stages the latest edit after the browser writes it', async () => {
    render(<QuarterlyUpdateWorkspace />); await ready();
    const quote = quoteInputs()[0];
    const key = 'quarterly-draft:v1:synthetic-user:2026:Q4:GradeA';
    fireEvent.change(quote, { target: { value: '315' } });
    expect(screen.getByText('已暂存')).toBeInTheDocument();
    const staged = window.localStorage.getItem(key);
    expect(JSON.parse(staged!).payload.regular['synthetic-a'].qQuote).toBe('315');

    const write = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('quota', 'QuotaExceededError'); });
    fireEvent.change(quote, { target: { value: '320' } });
    expect(screen.getByText('有未保存修改')).toBeInTheDocument();
    expect(screen.queryByText('已暂存')).not.toBeInTheDocument();
    expect(window.localStorage.getItem(key)).toBe(staged);
    write.mockRestore();
    fireEvent.change(quote, { target: { value: '325' } });
    expect(screen.getByText('已暂存')).toBeInTheDocument();
    expect(JSON.parse(window.localStorage.getItem(key)!).payload.regular['synthetic-a'].qQuote).toBe('325');
  });

  it('keeps the edit unsaved until cloud acknowledgement when the browser denies local storage', async () => {
    vi.spyOn(window, 'localStorage', 'get').mockImplementation(() => { throw new DOMException('blocked', 'SecurityError'); });
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    render(<QuarterlyUpdateWorkspace />); await ready();
    fireEvent.click(screen.getByRole('button', { name: '开始填写' }));
    fireEvent.change(quoteInputs()[0], { target: { value: '315' } });
    expect(screen.getByText('有未保存修改')).toBeInTheDocument();
    expect(screen.queryByText('已暂存')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '保存草稿' }));
    expect(await screen.findByText('已保存')).toBeInTheDocument();
  });

  it('loads the authoritative period in parallel with assignments and waits for both before opening drafts', async () => {
    let release!: () => void;
    state.assignmentRead.mockReturnValue(new Promise<void>((resolve) => { release = resolve; }));
    render(<QuarterlyUpdateWorkspace />);
    await waitFor(() => expect(state.reads.some((read) => read.table === 'future_supply_assignments')).toBe(true));
    expect(state.assignmentRead).toHaveBeenCalled();
    expect(state.reads.some((read) => read.table === 'update_drafts')).toBe(false);
    expect(quoteInputs()).toHaveLength(0);
    await act(async () => { release(); });
    await ready();
    expect(quoteInputs().length).toBeGreaterThan(0);
  });

  it('shows the authorized draft while historical metrics are held and keeps validation and writes locked', async () => {
    let release!: () => void;
    state.metricRead.mockReturnValue(new Promise<void>(resolve => { release = resolve; }));
    state.draftRead.mockResolvedValue(draft('321'));
    render(<QuarterlyUpdateWorkspace />);
    await waitFor(() => expect(state.metricRead).toHaveBeenCalled());
    await ready();
    await waitFor(() => expect(quoteInputs()[0]?.value).toBe('321'));
    expect(quoteInputs().every(input => input.readOnly)).toBe(true);
    expect(screen.getByText('正在读取历史参考，暂时只读。')).toBeInTheDocument();
    expect(screen.getAllByText('确认中').length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: '保存草稿' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '提交当前分类' })).not.toBeInTheDocument();
    expect(state.rpc).not.toHaveBeenCalled();
    await act(async () => { release(); });
    const table = within(document.querySelector('table')!);
    expect(table.getByRole('columnheader', { name: /2026 Q3/ })).toBeInTheDocument();
    expect(table.getByRole('cell', { name: '444' })).toBeInTheDocument();
    expect(quoteInputs()[0].readOnly).toBe(false);
    expect(quoteInputs()[0]).toHaveValue(321);
  });

  it('bounds each historical-metrics request and reads every assigned building across batches', async () => {
    state.extraAssignments = [...Array.from({ length: 150 }, (_, index) => `extra-${index}`), 'synthetic-a'];
    render(<QuarterlyUpdateWorkspace />);
    await ready();
    await waitFor(() => expect(quoteInputs()[0]?.readOnly).toBe(false));
    const reads = state.reads.filter(read => read.table === 'building_metrics' && read.from === 0).map(read => read.filters.building_id as string[]);
    expect(reads.map(ids => ids.length)).toEqual([100, 53]);
    expect(new Set(reads.flat()).size).toBe(153);
    expect(reads[1]).toContain('extra-149');
    expect(within(document.querySelector('table')!).getByRole('cell', { name: '444' })).toBeInTheDocument();
  });

  it('verifies a lost receipt while the draft is quarantined and historical metrics are still loading', async () => {
    state.metricRead.mockReturnValue(new Promise<void>(() => {}));
    state.draftRead.mockResolvedValue({ ...draft('321'), data: { ...draft('321').data, draft_data: { 'synthetic-a': null } } });
    const batch = {
      p_user_id: state.userId, p_user_name: 'Synthetic Person', p_year: 2026, p_quarter: 4, p_tab: 'GradeA',
      p_regular_rows: [{ building_id: 'synthetic-a', asking_rent: 198 }], p_future_rows: [],
    };
    const requestId = crypto.randomUUID();
    const key = 'quarterly-draft:v1:synthetic-user:2026:Q4:GradeA:submission:request:' + requestId;
    window.localStorage.setItem(key, JSON.stringify({ requestId, batch }));
    state.rpc.mockResolvedValue({ data: [{ regular_count: 1, future_count: 0, submitted_at: '2026-10-08T00:00:00.000Z' }], error: null });
    render(<QuarterlyUpdateWorkspace />);
    await ready();
    expect(quoteInputs().every(input => input.readOnly)).toBe(true);
    expect(screen.queryByRole('button', { name: '提交当前分类' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '核验原提交' }));
    await screen.findByText('提交成功');
    expect(state.rpc).toHaveBeenCalledExactlyOnceWith('submit_quarterly_batch_v2', { ...batch, p_request_id: requestId });
    expect(window.localStorage.getItem(key)).toContain('"receipt"');
  });

  it.each([
    { year: 2026, quarter: 4, olderYear: 2026, olderQuarter: 2 },
    { year: 2027, quarter: 1, olderYear: 2026, olderQuarter: 3 },
  ])('keeps $year Q$quarter editable without showing older data as the previous quarter', async ({ year, quarter, olderYear, olderQuarter }) => {
    state.year = year;
    state.quarter = quarter;
    state.metrics = [{ building_id: 'synthetic-a', record_year: olderYear, record_quarter: olderQuarter, asking_rent: 888, total_area: 999 }];
    render(<QuarterlyUpdateWorkspace />); await ready();
    const table = within(document.querySelector('table')!);
    await table.findByText('无上季数据');
    expect(table.queryByRole('cell', { name: '888' })).not.toBeInTheDocument();
    expect(table.getByRole('cell', { name: (1000).toLocaleString() })).toBeInTheDocument();
    expect(quoteInputs()[0].readOnly).toBe(false);
  });

  it('keeps the prior fallback to building area if the optional history read fails', async () => {
    state.metricRead.mockRejectedValue(new Error('历史读取失败'));
    render(<QuarterlyUpdateWorkspace />);
    await ready();
    expect(await screen.findByText('历史参考暂不可用，按已有楼宇资料显示。', {}, { timeout: 2200 })).toBeInTheDocument();
    expect(quoteInputs()[0].readOnly).toBe(false);
    expect(state.metricRead).toHaveBeenCalledTimes(3);
    expect(state.rpc).not.toHaveBeenCalled();
  });

  it('keeps a known project area when both the prior quarter and the catalog area are missing', async () => {
    const buildings = state.buildings;
    state.buildings = [{ ...buildings[0], total_area: 0 }, ...buildings.slice(1)];
    state.metrics = [{ building_id: 'synthetic-a', record_year: 2026, record_quarter: 2, asking_rent: 888, total_area: 999 }];
    try {
      render(<QuarterlyUpdateWorkspace />); await ready();
      const table = within(document.querySelector('table')!);
      await table.findByText('无上季数据');
      expect(table.getByRole('cell', { name: '999' })).toBeInTheDocument();
      expect(table.queryByRole('cell', { name: '888' })).not.toBeInTheDocument();
      expect(quoteInputs()[0].readOnly).toBe(false);
    } finally {
      state.buildings = buildings;
    }
  });

  it('retains the quarterly entry field focus and caret as form values update', async () => {
    render(<QuarterlyUpdateWorkspace />); await ready();
    const mobile = document.querySelector('.md\\:hidden');
    expect(mobile).not.toBeNull();
    const owner = within(mobile as HTMLElement).getByLabelText('业主') as HTMLTextAreaElement;
    owner.focus();
    fireEvent.change(owner, { target: { value: '合成业主甲' } });
    owner.setSelectionRange(2, 2);
    await waitFor(() => expect(owner).toHaveValue('合成业主甲'));
    expect(owner).toHaveFocus();
    expect(owner.selectionStart).toBe(2);
    fireEvent.change(owner, { target: { value: '合成业主甲乙' } });
    owner.setSelectionRange(3, 3);
    await waitFor(() => expect(owner).toHaveValue('合成业主甲乙'));
    expect(owner).toHaveFocus();
    expect(owner.selectionStart).toBe(3);
    expect(quoteInputs()).toHaveLength(2);
  });

  it('refuses to switch category after failed save and retains local input', async () => {
    state.rpc.mockResolvedValue({ data: null, error: new Error('offline') });
    render(<QuarterlyUpdateWorkspace />); await ready();
    fireEvent.change(quoteInputs()[0], { target: { value: '123' } });
    fireEvent.click(screen.getByRole('button', { name: '乙级' }));
    await waitFor(() => expect(state.rpc).toHaveBeenCalled());
    await waitFor(() => expect(screen.getByText('Synthetic Person · 甲级')).toBeInTheDocument());
    expect(quoteInputs().every((input) => input.value === '123')).toBe(true);
    expect(state.reads.filter((read) => read.table === 'update_drafts').every((read) => read.filters.tab === 'GradeA')).toBe(true);
  });

  it('keeps a late Grade A response separate from the active Grade B controller', async () => {
    let resolve!: (value: ReturnType<typeof draft>) => void;
    const late = new Promise<ReturnType<typeof draft>>((res) => { resolve = res; });
    state.draftRead.mockImplementation((tab) => tab === 'GradeA' ? late : Promise.resolve(draft('222')));
    render(<QuarterlyUpdateWorkspace />); await ready();
    fireEvent.click(screen.getByRole('button', { name: '乙级' }));
    await waitFor(() => expect(quoteInputs()[0]?.value).toBe('222'));
    await act(async () => { resolve(draft('111')); await late; });
    expect(screen.getByText('Synthetic Person · 乙级')).toBeInTheDocument();
    expect(quoteInputs().every((input) => input.value === '222')).toBe(true);
  });

  it('renders administrator preview as read-only without save or submit actions', async () => {
    state.role = 'admin'; state.preview = 'synthetic-preview';
    window.localStorage.setItem('quarterly-client-ack:20261008-v2:synthetic-preview', 'saved-closed-legacy-pages');
    render(<QuarterlyUpdateWorkspace />); await ready();
    expect(quoteInputs().length).toBeGreaterThan(0);
    expect(quoteInputs().every((input) => input.readOnly)).toBe(true);
    expect(screen.queryByRole('button', { name: '保存草稿' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '提交当前分类' })).not.toBeInTheDocument();
    expect(state.rpc).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: '开始填写' })).not.toBeInTheDocument();
    expect(state.reads.filter((read) => read.table === 'update_drafts').every((read) => read.filters.user_id === 'synthetic-preview')).toBe(true);
  });

  it('keeps simulated assignments and drafts visible when Supabase reports the real administrator session', async () => {
    state.impersonating = true;
    state.operatorId = 'synthetic-admin';
    state.simulationTarget = state.userId;
    sessionStorage.setItem('__impersonation_state', JSON.stringify({ targetUserId: state.userId, sessionId: 'simulated-session' }));
    state.draftRead.mockResolvedValue(draft('321'));
    render(<QuarterlyUpdateWorkspace />); await ready();
    await waitFor(() => expect(quoteInputs()[0]?.value).toBe('321'));
    expect(state.reads.some(read => read.table === 'user_roles')).toBe(false);
    const scopeReads = state.reads.filter(read => read.table === 'building_assignments').length;
    expect(scopeReads).toBeGreaterThan(0);
    act(() => state.authCallback?.('INITIAL_SESSION', { user: { id: 'synthetic-admin' } }));
    act(() => state.authCallback?.('TOKEN_REFRESHED', { user: { id: 'synthetic-admin' } }));
    expect(quoteInputs()[0]?.value).toBe('321');
    expect(quoteInputs()[0]).toHaveAttribute('readonly');
    expect(state.reads.filter(read => read.table === 'building_assignments')).toHaveLength(scopeReads);
    const call = state.fetch.mock.calls.find(([url]) => url === '/api/update/preview-provenance?year=2026&quarter=4');
    const headers = new Headers(call?.[1]?.headers);
    expect(headers.get('Authorization')).toBe('Bearer synthetic-token');
    expect(headers.get('X-Colliers-Impersonate-User')).toBe(state.userId);
    expect(headers.get('X-Colliers-Impersonate-Session')).toBe('simulated-session');
    openRecovery();
    expect(screen.queryByRole('button', { name: '导出备份' })).not.toBeInTheDocument();
    expect(state.rpc).not.toHaveBeenCalled();
  });

  it('isolates the working account when changing targets and exiting simulation', async () => {
    state.impersonating = true; state.operatorId = 'synthetic-admin'; state.simulationTarget = state.userId;
    state.draftRead.mockResolvedValue(draft('321'));
    const view = render(<QuarterlyUpdateWorkspace />); await ready();
    await waitFor(() => expect(quoteInputs()[0]?.value).toBe('321'));

    state.userId = 'synthetic-second'; state.simulationTarget = state.userId;
    state.preview = 'synthetic-unused-preview';
    state.draftRead.mockResolvedValue(draft('654'));
    view.rerender(<QuarterlyUpdateWorkspace />);
    expect(quoteInputs().some(input => input.value === '321')).toBe(false);
    await waitFor(() => expect(quoteInputs()[0]?.value).toBe('654'));
    expect(state.reads.some(read => read.table === 'building_assignments' && read.filters.user_id === 'synthetic-second')).toBe(true);
    expect(state.reads.some(read => read.filters.user_id === 'synthetic-unused-preview')).toBe(false);

    state.impersonating = false; state.simulationTarget = null; state.preview = null;
    state.userId = 'synthetic-admin'; state.operatorId = null; state.role = 'admin';
    state.draftRead.mockResolvedValue({ data: null, error: null });
    view.rerender(<QuarterlyUpdateWorkspace />);
    expect(quoteInputs().some(input => input.value === '654')).toBe(false);
    await screen.findByRole('button', { name: '甲级' });
    await waitFor(() => expect(state.reads.some(read => read.table === 'update_drafts' && read.filters.user_id === 'synthetic-admin')).toBe(true));
    expect(state.rpc).not.toHaveBeenCalled();
  });

  it('does not promote formal submissions or historical metrics into editable current-quarter input', async () => {
    state.formal = [{ building_id: 'synthetic-a', record_year: 2026, record_quarter: 4, asking_rent: 777, created_at: '2026-10-08T00:00:00.000Z' }];
    render(<QuarterlyUpdateWorkspace />); await ready();
    await waitFor(() => expect(state.reads.some((read) => read.table === 'quarterly_submissions')).toBe(true));
    expect(quoteInputs().every((input) => input.value === '')).toBe(true);
    expect(state.rpc).not.toHaveBeenCalled();
    const formalRead = state.reads.find((read) => read.table === 'quarterly_submissions');
    expect(formalRead?.filters).toMatchObject({ user_id: 'synthetic-user', record_year: 2026, record_quarter: 4 });
    fireEvent.click(screen.getByRole('button', { name: '提交当前分类' }));
    fireEvent.click(await screen.findByRole('button', { name: '提交已填数据' }));
    await screen.findByText(/当前分类尚未填写数据/);
    expect(state.rpc).not.toHaveBeenCalled();
  });
  it('autosaves during continuous typing rather than postponing every keystroke', async () => {
    vi.useFakeTimers(); vi.setSystemTime(new Date('2026-10-08T00:00:00.000Z'));
    render(<QuarterlyUpdateWorkspace />);
    await act(async () => { for (let i = 0; i < 30; i++) await Promise.resolve(); });
    expect(screen.getByRole('button', { name: '甲级' })).toBeInTheDocument();
    for (let i = 0; i < 4; i++) {
      fireEvent.change(quoteInputs()[0], { target: { value: String(100 + i) } });
      await act(async () => { await vi.advanceTimersByTimeAsync(500); });
    }
    expect(state.rpc).toHaveBeenCalledTimes(1);
    expect(state.rpc).toHaveBeenLastCalledWith('save_quarterly_draft_v2', expect.objectContaining({ p_draft_data: expect.objectContaining({ 'synthetic-a': { qQuote: '103' } }) }));
    for (let i = 0; i < 4; i++) {
      fireEvent.change(quoteInputs()[0], { target: { value: String(200 + i) } });
      await act(async () => { await vi.advanceTimersByTimeAsync(500); });
    }
    expect(state.rpc).toHaveBeenCalledTimes(2);
    expect(state.rpc).toHaveBeenLastCalledWith('save_quarterly_draft_v2', expect.objectContaining({ p_expected_revision: 1, p_draft_data: expect.objectContaining({ 'synthetic-a': { qQuote: '203' } }) }));
  });

  it('backs off failed autosaves and retries immediately on the online event', async () => {
    vi.useFakeTimers(); vi.setSystemTime(new Date('2026-10-08T00:00:00.000Z'));
    state.rpc.mockResolvedValueOnce({ data: null, error: new Error('offline') }).mockResolvedValueOnce({ data: null, error: new Error('offline') });
    render(<QuarterlyUpdateWorkspace />);
    await act(async () => { for (let i = 0; i < 30; i++) await Promise.resolve(); });
    fireEvent.change(quoteInputs()[0], { target: { value: '321' } });
    await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
    expect(state.rpc).toHaveBeenCalledTimes(1);
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    expect(state.rpc).toHaveBeenCalledTimes(1);
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    expect(state.rpc).toHaveBeenCalledTimes(2);
    fireEvent.change(quoteInputs()[0], { target: { value: '654' } });
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    expect(state.rpc).toHaveBeenCalledTimes(2);
    await act(async () => { window.dispatchEvent(new Event('online')); });
    expect(state.rpc).toHaveBeenCalledTimes(3);
    expect(state.rpc).toHaveBeenLastCalledWith('save_quarterly_draft_v2', expect.objectContaining({ p_draft_data: expect.objectContaining({ 'synthetic-a': { qQuote: '654' } }) }));
    expect(quoteInputs()[0].value).toBe('654');
  });

  it.each(['settingsFailure', 'missingSettings'] as const)('fails closed for %s rather than using the browser quarter', async (failure) => {
    state[failure] = true;
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    render(<QuarterlyUpdateWorkspace />);
    await screen.findByText('填报任务加载失败');
    expect(quoteInputs()).toHaveLength(0);
    expect(screen.queryByRole('button', { name: '保存草稿' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '提交当前分类' })).not.toBeInTheDocument();
    expect(state.reads.some((read) => read.table === 'update_drafts')).toBe(false);
    expect(state.rpc).not.toHaveBeenCalled();
  });

  it('shows a future-assignment read failure instead of claiming empty successful tasks', async () => {
    state.supplyFailure = true;
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    render(<QuarterlyUpdateWorkspace />);
    await screen.findByText('填报任务加载失败');
    expect(screen.queryByText('暂无填报任务')).not.toBeInTheDocument();
    expect(quoteInputs()).toHaveLength(0);
    expect(state.rpc).not.toHaveBeenCalled();
  });

  it('offers reauthentication only for a revoked login and restores the same employee draft', async () => {
    const initial = render(<QuarterlyUpdateWorkspace />);
    await ready();
    expect(state.rpc).not.toHaveBeenCalledWith('impersonation_target_v1', {}, { get: true });
    fireEvent.change(quoteInputs()[0], { target: { value: '432' } });
    initial.unmount();
    const key = 'quarterly-draft:v1:synthetic-user:2026:Q4:GradeA';
    const saved = localStorage.getItem(key);
    expect(saved).toContain('432');
    state.roleMissing = true;
    state.reads = [];
    state.rpc.mockReturnValueOnce({ abortSignal: async () => ({ data: null, error: { code: '42501', message: 'LOGIN_REVOKED' } }) });
    const stale = render(<QuarterlyUpdateWorkspace />);
    fireEvent.click(await screen.findByRole('button', { name: '重新登录' }));
    expect(state.router.replace).toHaveBeenCalledWith('/login?resume=quarterly');
    expect(state.reads.some(read => read.table === 'building_assignments')).toBe(false);
    expect(localStorage.getItem(key)).toBe(saved);
    stale.unmount();
    state.roleMissing = false;
    state.userId = 'synthetic-other';
    const other = render(<QuarterlyUpdateWorkspace />);
    await ready();
    expect(quoteInputs().some(input => input.value === '432')).toBe(false);
    expect(localStorage.getItem(key)).toBe(saved);
    other.unmount();
    state.userId = 'synthetic-user';
    render(<QuarterlyUpdateWorkspace />);
    await ready();
    await waitFor(() => expect(quoteInputs()[0].value).toBe('432'));
  });

  it.each([
    [null, /未找到当前账号的填报角色/],
    [{ code: '42501', message: 'IMPERSONATION_MISSING' }, /模拟身份已变化/],
    [{ code: '', message: 'offline' }, /暂时无法核对账号权限/],
  ] as const)('keeps a valid or unconfirmed login on role lookup failure %j', async (error, message) => {
    state.roleMissing = true;
    state.rpc.mockReturnValueOnce({ abortSignal: async () => ({ data: null, error }) });
    render(<QuarterlyUpdateWorkspace />);
    expect(await screen.findByText(message)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '重新登录' })).toBeNull();
    expect(state.draftRead).not.toHaveBeenCalled();
    state.roleMissing = false;
    fireEvent.click(screen.getByRole('button', { name: '重新加载' }));
    await ready();
  });

  it.each(['PGRST301', 'PGRST303'])('recognizes a rejected login %s without a second request', async code => {
    state.roleFailure = code;
    render(<QuarterlyUpdateWorkspace />);
    expect(await screen.findByRole('button', { name: '重新登录' })).toBeInTheDocument();
    expect(state.rpc).not.toHaveBeenCalled();
    expect(state.draftRead).not.toHaveBeenCalled();
  });

  it('allows a retry after a network interruption during login verification', async () => {
    state.roleMissing = true;
    state.rpc.mockReturnValueOnce({ abortSignal: async () => { throw new Error('offline'); } });
    render(<QuarterlyUpdateWorkspace />);
    expect(await screen.findByText(/暂时无法核对账号权限/)).toBeInTheDocument();
    expect(state.router.replace).not.toHaveBeenCalled();
    state.roleMissing = false;
    fireEvent.click(screen.getByRole('button', { name: '重新加载' }));
    await ready();
  });

  it('hides previous account fields on sign-out while preserving scoped recovery data', async () => {
    render(<QuarterlyUpdateWorkspace />); await ready();
    fireEvent.change(quoteInputs()[0], { target: { value: '432' } });
    const localBeforeSignOut = window.localStorage.getItem('quarterly-draft:v1:synthetic-user:2026:Q4:GradeA');
    expect(localBeforeSignOut).toContain('432');
    state.loggedIn = false;
    await act(async () => { state.authCallback?.('SIGNED_OUT', null); });
    expect(quoteInputs()).toHaveLength(0);
    expect(screen.queryByText('Synthetic Tower A')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '提交当前分类' })).not.toBeInTheDocument();
    expect(state.router.replace).toHaveBeenCalledWith('/login');
    expect(window.localStorage.getItem('quarterly-draft:v1:synthetic-user:2026:Q4:GradeA')).toBe(localBeforeSignOut);
  });

  it.each([false, true])('管理员从我的楼宇导入，甲级成功后刷新主档和正式记录（无分配 %s）', async noTasks => {
    state.role = 'admin';
    state.noTasks = noTasks;
    state.refreshBuildings.mockClear();
    state.analyze.mockResolvedValueOnce({
      period: { year: 2026, quarter: 4 }, scope: 'all', workbookId: 'two-tabs',
      capturedAt: null, scannedStock: 2, scannedFuture: 0, skippedMissingCount: 0,
      candidates: ['GradeA', 'GradeB'].map((tab, index) => ({
        submarket: 'CBD', excelRowNumber: 8 + index, isNewSubmission: true, conflict: false,
        liveExpectedId: null, exportedExpectedId: null,
        tab, kind: 'stock', key: 'stock:' + state.buildings[index].id, id: state.buildings[index].id,
        name: state.buildings[index].name, defaultSelected: true, errors: [], warnings: [],
        draft: { qQuote: '350' }, diffs: [{ field: 'asking_rent', label: '报价', before: '', after: '350' }],
        master: { fields: {}, notice: '' }, totalArea: 1000, computedRent: null, computedVacancyRate: null,
      })),
    });
    state.fetch.mockImplementationOnce(async () => {
      state.formal = [{ id: 'saved', building_id: 'synthetic-a', asking_rent: 350, created_at: '2026-12-25T00:00:00Z' }];
      return Response.json({ regular_count: 1, future_count: 0, submitted_at: '2026-12-25T06:52:00Z' });
    }).mockResolvedValueOnce(Response.json({ error: '乙级面积有变化' }, { status: 409 }));
    render(<QuarterlyUpdateWorkspace />);
    const file = await screen.findByLabelText('选择要导入的季度总表 Excel 文件');
    await waitFor(() => expect(state.formalRead).toHaveBeenCalled());
    const readsBeforeImport = state.reads.length;
    expect(file).toBeInTheDocument();
    fireEvent.change(file, { target: { files: [new File(['data'], '测试.xlsx')] } });
    fireEvent.click(await screen.findByRole('button', { name: '确认导入（2 项）' }));
    await screen.findByText(/乙级导入未完成/);
    expect(state.refreshBuildings).toHaveBeenCalledTimes(1);
    const refreshes = () => state.reads.slice(readsBeforeImport).filter(read => read.table === 'quarterly_submissions' && read.from === 0);
    expect(refreshes()).toHaveLength(1);
    expect(state.fetch.mock.calls.map(([, request]) => JSON.parse(request.body).p_tab)).toEqual(['GradeA', 'GradeB']);
    if (!noTasks) await screen.findByText('本季已提交 1/1');
    state.fetch.mockResolvedValueOnce(Response.json({ regular_count: 1, future_count: 0, submitted_at: '2026-12-25T06:52:00Z' }));
    fireEvent.click(screen.getByRole('button', { name: '重试导入（1 项）' }));
    await screen.findByText('已导入更新 2 个项目的数据。');
    expect(state.refreshBuildings).toHaveBeenCalledTimes(2);
    expect(refreshes()).toHaveLength(2);
  });

  it.each([false, true])('提交后清除编辑标记，断网不阻塞回执，重连按原版本补存（正式记录刷新失败 %s）', async failRefresh => {
    let failSave!: () => void;
    const offline = new Promise(resolve => { failSave = () => resolve({ error: new Error('offline') }); });
    state.rpc.mockResolvedValueOnce({ data: [{ revision: 1, updated_at: '2026-12-25T06:50:00Z' }] })
      .mockResolvedValueOnce({ data: [{ regular_count: 1, future_count: 0, submitted_at: '2026-12-25T06:52:00Z' }] })
      .mockReturnValueOnce(offline);
    render(<QuarterlyUpdateWorkspace />);
    await ready();
    state.formalReadFailure = failRefresh;
    for (const [field, value] of [['qOwner', '新业主'], ['qPropMan', '新物业'], ['qQuote', '360']]) {
      fireEvent.change(document.querySelector(`[data-quarterly-field="${field}"]`)!, { target: { value } });
    }
    fireEvent.click(screen.getByRole('button', { name: '提交当前分类' }));
    fireEvent.click(await screen.findByRole('button', { name: '提交已填数据' }));
    await screen.findByText('提交成功');
    expect(state.rpc.mock.calls.map(([name]) => name)).toEqual([
      'save_quarterly_draft_v2', 'submit_quarterly_batch_v2', 'save_quarterly_draft_v2',
    ]);
    const cleaned = { qOwner: '新业主', qPropMan: '新物业', qQuote: '360' };
    const save = state.rpc.mock.calls[2][1];
    expect(save.p_expected_revision).toBe(1);
    expect(save.p_draft_data['synthetic-a']).toEqual(cleaned);
    state.draftRead.mockRejectedValueOnce(new Error('offline'));
    await act(async () => { failSave(); });
    const cached = () => JSON.parse(localStorage.getItem('quarterly-draft:v1:synthetic-user:2026:Q4:GradeA')!);
    expect(cached().dirty).toBe(true);
    expect(cached().payload.regular['synthetic-a']).toEqual(cleaned);
    if (failRefresh) {
      await screen.findByRole('button', { name: '重试读取提交记录' });
      await act(async () => { window.dispatchEvent(new Event('online')); });
      expect(state.rpc).toHaveBeenCalledTimes(3);
      expect(cached().dirty).toBe(true);
      state.formalReadFailure = false;
    }
    await act(async () => { window.dispatchEvent(new Event('online')); });
    expect(state.rpc).toHaveBeenCalledTimes(4);
    expect(state.rpc).toHaveBeenLastCalledWith('save_quarterly_draft_v2', save);
    expect(cached().dirty).toBe(false);
  });

  it('includes owner and property-management fields on the mobile card and preserves numeric zeros in submission', async () => {
    state.rpc.mockImplementation(async (name: string, args: Record<string, unknown>) => name === 'submit_quarterly_batch_v2'
      ? { data: [{ regular_count: 1, future_count: 0, submitted_at: '2026-10-08T00:00:00.000Z' }], error: null }
      : { data: [{ revision: Number(args.p_expected_revision ?? 0) + 1, updated_at: '2026-10-08T00:00:00.000Z' }], error: null });
    render(<QuarterlyUpdateWorkspace />); await ready();
    const mobileRoot = document.querySelector('.md\\:hidden');
    expect(mobileRoot).not.toBeNull();
    const mobile = within(mobileRoot as HTMLElement);
    const owner = mobile.getByLabelText('业主');
    const manager = mobile.getByLabelText('物业', { exact: true });
    fireEvent.change(owner, { target: { value: 'Synthetic Owner' } });
    fireEvent.change(manager, { target: { value: 'Synthetic Manager' } });
    for (const field of ['qQuote', 'qProp', 'qFace', 'qFree', 'qVacArea']) {
      const input = mobileRoot?.querySelector(`[data-quarterly-field="${field}"]`);
      expect(input).not.toBeNull();
      fireEvent.change(input as Element, { target: { value: '0' } });
    }
    fireEvent.click(screen.getByRole('button', { name: '提交当前分类' }));
    await screen.findByText('提交成功');
    const submission = state.rpc.mock.calls.find(([name]) => name === 'submit_quarterly_batch_v2')?.[1];
    expect(submission.p_regular_rows).toEqual([expect.objectContaining({ asking_rent: 0, management_fee: 0, face_rent: 0, rent_free_period: 0, vacant_area: 0, owner: 'Synthetic Owner', property_management: 'Synthetic Manager', owner_edited: true, property_management_edited: true })]);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('requires explicit confirmation to restore an unconfirmed legacy draft, backs up local edits, and never auto-submits', async () => {
    state.draftRead.mockResolvedValue({ data: { draft_data: { 'synthetic-a': { qQuote: '876' } }, revision: 7, updated_at: '2026-10-08T00:00:00.000Z', record_year: 2026, record_quarter: 4 }, error: null });
    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
    render(<QuarterlyUpdateWorkspace />); await ready();
    openRecovery();
    const banner = (await screen.findByText('历史草稿')).closest('[role="status"]');
    expect(banner).toHaveTextContent('1 个项目');
    expect(screen.getByRole('dialog').querySelector('time')).toHaveAttribute('datetime', '2026-10-08T00:00:00.000Z');
    expect(banner).toHaveTextContent('报价 876');
    expect(quoteInputs().every((input) => input.value === '')).toBe(true);
    expect(state.rpc).not.toHaveBeenCalled();
    fireEvent.change(quoteInputs()[0], { target: { value: '555' } });
    expect(screen.getByText(/原有草稿 2026 Q4/)).toBeInTheDocument();
    expect(screen.getByText(/"qQuote": "876"/)).toBeInTheDocument();
    const restore = screen.getByRole('button', { name: '载入草稿' });
    fireEvent.click(restore);
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(quoteInputs().every((input) => input.value === '555')).toBe(true);
    fireEvent.click(restore);
    expect(confirm).toHaveBeenCalledTimes(2);
    expect(quoteInputs().every((input) => input.value === '876')).toBe(true);
    const keys = Object.keys(window.localStorage).filter((key) => key.includes(':recovery:') && key.includes(':before-formal-restore:'));
    expect(keys).toHaveLength(1);
    expect(JSON.parse(window.localStorage.getItem(keys[0])!).value).toEqual({ regular: { 'synthetic-a': { qQuote: '555' } }, future: {} });
    expect(state.rpc.mock.calls.filter(([name]) => name === 'submit_quarterly_batch_v2')).toHaveLength(0);
    expect(screen.queryByText('提交成功')).not.toBeInTheDocument();
  });

  it('keeps unacknowledged editing read-only and autosave blocked until explicit account/release acknowledgement, persisting it on reload', async () => {
    vi.useFakeTimers(); vi.setSystemTime(new Date('2026-10-08T00:00:00.000Z'));
    const ackKey = 'quarterly-client-ack:20261008-v2:synthetic-user';
    window.localStorage.removeItem(ackKey);
    window.localStorage.setItem('quarterly-draft:v1:synthetic-user:2026:Q4:GradeA', JSON.stringify({ version: 1, identity: { userId: 'synthetic-user', year: 2026, quarter: 4, tab: 'GradeA' }, payload: { regular: { 'synthetic-a': { qQuote: '321' } }, future: {} }, revision: 1, dirty: true, updatedAt: '2026-10-08T00:00:00.000Z', cachedAt: Date.now() }));
    state.draftRead.mockResolvedValue(draft('987'));
    const first = render(<QuarterlyUpdateWorkspace />);
    await act(async () => { for (let i = 0; i < 100; i++) await Promise.resolve(); });
    expect(quoteInputs()[0].value).toBe('321');
    expect(quoteInputs().every((input) => input.readOnly)).toBe(true);
    fireEvent.change(quoteInputs()[0], { target: { value: '999' } });
    expect(quoteInputs()[0].value).toBe('321');
    await act(async () => { await vi.advanceTimersByTimeAsync(10000); });
    expect(state.rpc).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: '保存草稿' })).not.toBeInTheDocument();
    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
    const start = screen.getByRole('button', { name: '开始填写' });
    expect(confirm).not.toHaveBeenCalled();
    fireEvent.click(start);
    expect(window.localStorage.getItem(ackKey)).toBeNull();
    expect(quoteInputs().every((input) => input.readOnly)).toBe(true);
    fireEvent.click(start);
    expect(window.localStorage.getItem(ackKey)).toBe('saved-closed-legacy-pages');
    expect(quoteInputs().every((input) => !input.readOnly)).toBe(true);
    expect(state.rpc).not.toHaveBeenCalled();
    first.unmount();
    render(<QuarterlyUpdateWorkspace />);
    await act(async () => { for (let i = 0; i < 100; i++) await Promise.resolve(); });
    expect(quoteInputs()[0].value).toBe('321');
    expect(quoteInputs().every((input) => !input.readOnly)).toBe(true);
    expect(screen.queryByRole('button', { name: '开始填写' })).not.toBeInTheDocument();
  });

  it('does not inherit another account acknowledgement on a shared browser', async () => {
    state.userId = 'synthetic-other-account';
    render(<QuarterlyUpdateWorkspace />); await ready();
    expect(window.localStorage.getItem('quarterly-client-ack:20261008-v2:synthetic-user')).toBe('saved-closed-legacy-pages');
    expect(quoteInputs().every((input) => input.readOnly)).toBe(true);
    expect(screen.getByRole('button', { name: '开始填写' })).toBeInTheDocument();
    expect(state.rpc).not.toHaveBeenCalled();
    expect(window.localStorage.getItem('quarterly-client-ack:20261008-v2:synthetic-other-account')).toBeNull();
  });

  it.each(['owner', 'preview'] as const)('shows a revision-zero legacy draft without a read failure in %s mode', async (mode) => {
    if (mode === 'preview') { state.role = 'admin'; state.preview = 'synthetic-preview'; }
    window.localStorage.clear();
    const legacy = draft('321');
    legacy.data.revision = 0;
    delete (legacy.data.draft_data as Record<string, unknown>).__quarterly_meta__;
    state.draftRead.mockResolvedValue(legacy);
    render(<QuarterlyUpdateWorkspace />); await ready();
    openRecovery();
    await screen.findByText('历史草稿');
    expect(screen.queryByText('云端草稿读取失败；已保留本页及本机副本，重试读取后才能同步。')).not.toBeInTheDocument();
    expect(quoteInputs().every((input) => input.value === '' && input.readOnly)).toBe(true);
    expect(state.rpc).not.toHaveBeenCalled();
    expect(state.reads.filter((read) => read.table === 'update_drafts').every((read) => read.filters.user_id === (mode === 'preview' ? 'synthetic-preview' : state.userId))).toBe(true);
    if (mode === 'preview') {
      expect(screen.queryByRole('button', { name: '载入草稿' })).not.toBeInTheDocument();
    } else {
      fireEvent.click(screen.getByRole('button', { name: '返回填写' }));
      vi.spyOn(window, 'confirm').mockReturnValue(true);
      fireEvent.click(screen.getByRole('button', { name: '开始填写' }));
      openRecovery();
      fireEvent.click(await screen.findByRole('button', { name: '载入草稿' }));
      expect(quoteInputs().every((input) => input.value === '321')).toBe(true);
      fireEvent.click(screen.getByRole('button', { name: '保存草稿' }));
      await waitFor(() => expect(state.rpc).toHaveBeenCalledWith('save_quarterly_draft_v2', expect.objectContaining({ p_user_id: state.userId, p_expected_revision: 0 })));
    }
  });

});


describe('recovery boundary regressions', () => {
  it.each(['unacknowledged', 'viewer'])('lets %s users navigate dirty recovery without writing or losing edits', async (mode) => {
    if (mode === 'viewer') state.role = 'viewer';
    else window.localStorage.removeItem('quarterly-client-ack:20261008-v2:synthetic-user');
    const key = 'quarterly-draft:v1:synthetic-user:2026:Q4:GradeA';
    const payload = { regular: { 'synthetic-a': { qQuote: '321' } }, future: {} };
    window.localStorage.setItem(key, JSON.stringify({ version: 1, identity: { userId: state.userId, year: 2026, quarter: 4, tab: 'GradeA' }, payload, revision: 0, dirty: true, updatedAt: null, cachedAt: Date.now() }));
    render(<QuarterlyUpdateWorkspace />); await ready();
    await waitFor(() => expect(quoteInputs()[0].value).toBe('321'));
    fireEvent.click(screen.getByRole('button', { name: '乙级' }));
    await screen.findByText('Synthetic Person · 乙级');
    expect(quoteInputs().every((input) => input.readOnly)).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: '甲级' }));
    await screen.findByText('Synthetic Person · 甲级');
    expect(quoteInputs()[0].value).toBe('321');
    expect(JSON.parse(window.localStorage.getItem(key)!).payload).toEqual(payload);
    expect(state.rpc).not.toHaveBeenCalled();
  });
  it('leaves and reenters admin preview with the correct owner and no preview writes', async () => {
    state.role = 'admin'; state.preview = 'synthetic-preview';
    let finishOwnerRead!: (value: { data: null; error: null }) => void;
    const ownerRead = new Promise<{ data: null; error: null }>(resolve => { finishOwnerRead = resolve; });
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    const removeItem = vi.spyOn(Storage.prototype, 'removeItem');
    const view = render(<QuarterlyUpdateWorkspace />); await ready();
    expect(quoteInputs().every((input) => input.readOnly)).toBe(true);
    expect(setItem).not.toHaveBeenCalled(); expect(removeItem).not.toHaveBeenCalled();
    state.draftRead.mockReturnValueOnce(ownerRead);
    state.preview = null; view.rerender(<QuarterlyUpdateWorkspace />);
    await screen.findByRole('button', { name: '保存草稿' });
    await waitFor(() => expect(state.reads.some(read => read.table === 'update_drafts' && read.filters.user_id === 'synthetic-user')).toBe(true));
    expect(quoteInputs().every((input) => !input.readOnly)).toBe(true);
    expect(screen.queryByText(/管理员预览模式/)).not.toBeInTheDocument();
    fireEvent.change(quoteInputs()[0], { target: { value: '123' } });
    const ownerCache = window.localStorage.getItem('quarterly-draft:v1:synthetic-user:2026:Q4:GradeA');
    setItem.mockClear(); removeItem.mockClear();
    state.preview = 'synthetic-preview'; view.rerender(<QuarterlyUpdateWorkspace />);
    await screen.findByText(/管理员预览模式/);
    await act(async () => finishOwnerRead({ data: null, error: null }));
    expect(quoteInputs().every((input) => input.readOnly && input.value === '')).toBe(true);
    expect(setItem).not.toHaveBeenCalled(); expect(removeItem).not.toHaveBeenCalled();
    expect(window.localStorage.getItem('quarterly-draft:v1:synthetic-user:2026:Q4:GradeA')).toBe(ownerCache);
    expect(state.rpc).not.toHaveBeenCalled();
  });
  it.each([{ 'synthetic-a': null }, { __futureSupply__: { 'synthetic-future': null } }, { 'synthetic-a': { qQuote: { bad: 'nested' } } }])('quarantines malformed legacy rows without crashing or normalizing them %#', async (draft_data) => {
    state.draftRead.mockResolvedValue({ data: { draft_data, revision: 0, record_year: 2026, record_quarter: 3, updated_at: '2026-10-08T00:00:00Z' }, error: null });
    render(<QuarterlyUpdateWorkspace />); await ready();
    await screen.findAllByText(/云端草稿格式异常/);
    expect(quoteInputs().every((input) => !input.readOnly && input.value === '')).toBe(true);
    fireEvent.change(quoteInputs()[0],{target:{value:'350'}});
    expect(quoteInputs()[0].value).toBe('350');
    expect(screen.queryByRole('button', { name: '保存草稿' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '载入草稿' })).not.toBeInTheDocument();
    openRecovery();
    expect(screen.getByText('草稿无法读取').parentElement).toHaveTextContent(JSON.stringify(draft_data, null, 2).replace(/\s+/g, ' '));
    expect(state.rpc).not.toHaveBeenCalled();
  });
  it.each([null, {}, { 'synthetic-a': { qQuote: 0, qFree: '0', qRemark: null }, __quarterly_meta__: null }, { __futureSupply__: { 'synthetic-future': { qQuote: 0 } } }, { __futureSupply__: null }])('retains compatible legacy empty, metadata and zero shapes %#', async (draft_data) => {
    state.draftRead.mockResolvedValue({ data: { draft_data, revision: 0, record_year: 2026, record_quarter: 3, updated_at: '2026-10-08T00:00:00Z' }, error: null });
    render(<QuarterlyUpdateWorkspace />); await ready();
    openRecovery();
    await screen.findByText('历史草稿');
    expect(screen.queryByText(/云端草稿格式异常/)).not.toBeInTheDocument();
    expect(state.rpc).not.toHaveBeenCalled();
  });
  it.each([false, true])('never clears another category pending immutable submission, pointerPending=%s', async (pointerPending) => {
    const key = 'quarterly-draft:v1:synthetic-user:2026:Q4:GradeB:submission';
    const batch = { p_user_id: state.userId, p_year: 2026, p_quarter: 4, p_tab: 'GradeB', p_regular_rows: [], p_future_rows: [] };
    const pending = { requestId: 'pending', batch };
    window.localStorage.setItem(key, JSON.stringify(pointerPending ? pending : { requestId: 'acknowledged', batch, receipt: { regular_count: 0, future_count: 0, submitted_at: '2026-10-08T00:00:00Z' } }));
    window.localStorage.setItem(key + ':request:pending', JSON.stringify(pending));
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    render(<QuarterlyUpdateWorkspace />); await ready();
    openRecovery();
    fireEvent.click(screen.getByRole('button', { name: '清除此账号的全部本机备份' }));
    expect(window.localStorage.getItem(key + ':request:pending')).toBe(JSON.stringify(pending));
    expect(confirm).not.toHaveBeenCalled();
    expect(state.rpc).not.toHaveBeenCalled();
  });
});

describe('recovery cleanup confirmation boundaries', () => {
  it('rechecks pending requests created by another window during confirmation', async () => {
    const key = 'quarterly-draft:v1:synthetic-user:2026:Q4:GradeB:submission:request:new-pending';
    vi.spyOn(window, 'confirm').mockImplementation(() => {
      window.localStorage.setItem(key, JSON.stringify({ requestId: 'new-pending', batch: { p_user_id: state.userId, p_year: 2026, p_quarter: 4, p_tab: 'GradeB', p_regular_rows: [], p_future_rows: [] } }));
      return true;
    });
    render(<QuarterlyUpdateWorkspace />); await ready();
    const current = 'quarterly-draft:v1:synthetic-user:2026:Q4:GradeA';
    await waitFor(() => expect(window.localStorage.getItem(current)).not.toBeNull());
    const original = window.localStorage.getItem(current);
    openRecovery();
    fireEvent.click(screen.getByRole('button', { name: '清除此账号的全部本机备份' }));
    expect(window.confirm).toHaveBeenCalledOnce();
    expect(window.localStorage.getItem(key)).not.toBeNull();
    expect(window.localStorage.getItem(current)).toBe(original);
    expect(state.rpc).not.toHaveBeenCalled();
  });
  it('warns and retains every account recovery copy when an unknown record is found', async () => {
    const key = 'quarterly-draft:v1:synthetic-user:2026:Q4:GradeB:unknown';
    window.localStorage.setItem(key, '{}');
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    render(<QuarterlyUpdateWorkspace />); await ready();
    openRecovery();
    fireEvent.click(screen.getByRole('button', { name: '清除此账号的全部本机备份' }));
    expect(screen.getByText(/无法确认本机恢复副本状态/)).toBeInTheDocument();
    expect(window.confirm).not.toHaveBeenCalled();
    expect(window.localStorage.getItem(key)).toBe('{}');
    expect(state.rpc).not.toHaveBeenCalled();
  });
});

function legacyDraft() {
  return { data: { draft_data: { 'synthetic-a': { qQuote: '876' }, 'synthetic-b': { qQuote: '765' }, 'synthetic-bp': { qQuote: '654' } }, revision: 0, updated_at: '2026-06-12T08:30:00.000Z', record_year: 2026, record_quarter: 3 }, error: null };
}
function preferenceKey(tab = 'GradeA') {
  const original = legacyDraft().data;
  return legacyReferencePreferenceKey({ userId: state.userId, year: state.year, quarter: state.quarter, tab }, { payload: { regular: original.draft_data, future: {} }, revision: original.revision, updatedAt: original.updated_at, year: original.record_year, quarter: original.record_quarter })!;
}
async function referenceReady() { await ready(); openRecovery(); await screen.findByRole('status', { name: '原草稿参考提示' }); }
function ignoreReference() { fireEvent.click(screen.getByRole('button', { name: '暂不恢复' })); }
function expectReferenceRemoved() {
  const back = screen.queryByRole('button', { name: '返回填写' });
  if (back) fireEvent.click(back);
  expect(screen.queryByRole('status', { name: '原草稿参考提示' })).not.toBeInTheDocument();
  expect(screen.queryByRole('region', { name: '季度记录与恢复' })).not.toBeInTheDocument();
  expect(screen.queryByRole('region', { name: '填报提示' })).not.toBeInTheDocument();
  expect(screen.queryByText(/原草稿已载入供核对|本季度已忽略这份原草稿|原草稿提示已收起/)).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: '历史记录' })).toBeInTheDocument();
}
const referenceCategories = [
  { tab: 'GradeA', label: '甲级', id: 'synthetic-a', quote: '876' },
  { tab: 'GradeB', label: '乙级', id: 'synthetic-b', quote: '765' },
  { tab: 'BP', label: '产业园', id: 'synthetic-bp', quote: '654' },
];
async function selectReferenceCategory(label: string) {
  await ready();
  if (label !== '甲级') fireEvent.click(screen.getByRole('button', { name: label }));
  await screen.findByText(`Synthetic Person · ${label}`);
  await waitFor(() => expect(quoteInputs().length).toBeGreaterThan(0));
}

describe('legacy reference banner choices', () => {
  beforeEach(() => { state.draftRead.mockResolvedValue(legacyDraft()); });

  it('renders the original draft save time in Shanghai time', async () => {
    const savedAt = '2026-09-30T18:05:00.000Z';
    state.draftRead.mockResolvedValue({ data: { ...legacyDraft().data, updated_at: savedAt }, error: null });
    render(<QuarterlyUpdateWorkspace />); await selectReferenceCategory('甲级');
    openRecovery();
    expect(await screen.findByText('2026年10月1日 02:05')).toHaveAttribute('datetime', savedAt);
  });

  it.each(referenceCategories.flatMap((category) => [true, false].map((empty) => ({ ...category, empty }))))('keeps $tab filling clear with empty=$empty history and opens recovery only on request', async ({ label, empty }) => {
    if (empty) state.draftRead.mockResolvedValue({ data: { ...legacyDraft().data, draft_data: {} }, error: null });
    render(<QuarterlyUpdateWorkspace />); await selectReferenceCategory(label);
    expectReferenceRemoved();
    expect(screen.queryByText(/正式记录覆盖|覆盖表示存在提交记录|已有草稿已保留|保存时间不代表/)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '导出备份' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '保存草稿' })).toBeEnabled();
    expect(screen.getByRole('button', { name: '提交当前分类' })).toBeEnabled();
    openRecovery();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.getByRole('status', { name: '原草稿参考提示' })).toHaveTextContent(empty ? '0 个项目' : '1 个项目');
    expect(screen.getByRole('button', { name: '导出备份' })).toBeEnabled();
    expect(screen.getByText(/原有草稿 2026 Q3/)).toBeInTheDocument();
    expect(quoteInputs().every((input) => input.value === '')).toBe(true);
    expect(state.rpc).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '返回填写' }));
    expectReferenceRemoved();
  });

  it.each(referenceCategories)('removes the entire $tab banner only after a successful confirmed restore, including on reload', async ({ tab, label, id, quote }) => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValue(true);
    const view = render(<QuarterlyUpdateWorkspace />); await selectReferenceCategory(label);
    openRecovery();
    const banner = await screen.findByRole('status', { name: '原草稿参考提示' });
    fireEvent.click(screen.getByRole('button', { name: '载入草稿' }));
    expect(banner).toBeInTheDocument();
    expect(window.localStorage.getItem(preferenceKey(tab))).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '载入草稿' }));
    expect(confirm).toHaveBeenCalledTimes(2);
    expect(quoteInputs().every((input) => input.value === quote)).toBe(true);
    expect(banner).not.toBeInTheDocument();
    expectReferenceRemoved();
    expect(screen.queryByText(/原有草稿 2026 Q3/)).not.toBeInTheDocument();
    expect(window.localStorage.getItem(preferenceKey(tab))).toContain('restored');
    expect(state.rpc).not.toHaveBeenCalled();
    view.unmount(); render(<QuarterlyUpdateWorkspace />); await selectReferenceCategory(label);
    openRecovery();
    await screen.findByText(/原有草稿 2026 Q3/);
    expect(quoteInputs().every((input) => input.value === quote)).toBe(true);
    const visibleDraft = screen.getByRole('dialog').querySelector('details pre')!;
    expect(JSON.parse(visibleDraft.textContent!)).toEqual({ [id]: { qQuote: quote }, __futureSupply__: {} });
    expect(screen.getByRole('button', { name: '载入草稿' })).toBeEnabled();
    fireEvent.click(screen.getByRole('button', { name: '返回填写' }));
    expectReferenceRemoved();
  });

  it.each(referenceCategories)('removes the entire ignored $tab banner without saving, deleting or filling any draft, including on reload', async ({ tab, label, id, quote }) => {
    const view = render(<QuarterlyUpdateWorkspace />); await selectReferenceCategory(label);
    openRecovery();
    const banner = await screen.findByRole('status', { name: '原草稿参考提示' });
    const before = Object.fromEntries(Object.entries(window.localStorage));
    const remove = vi.spyOn(Storage.prototype, 'removeItem');
    ignoreReference();
    expect(quoteInputs().every((input) => input.value === '')).toBe(true);
    expect(banner).not.toBeInTheDocument();
    expectReferenceRemoved();
    for (const [key, value] of Object.entries(before)) expect(window.localStorage.getItem(key)).toBe(value);
    expect(window.localStorage.getItem(preferenceKey(tab))).toContain('ignored');
    expect(remove).not.toHaveBeenCalled(); expect(state.rpc).not.toHaveBeenCalled();
    await act(async () => { window.dispatchEvent(new Event('online')); });
    expect(state.rpc).not.toHaveBeenCalled();
    view.unmount(); render(<QuarterlyUpdateWorkspace />); await selectReferenceCategory(label);
    openRecovery();
    await screen.findByText(/原有草稿 2026 Q3/);
    expect(quoteInputs().every((input) => input.value === '')).toBe(true);
    const visibleDraft = screen.getByRole('dialog').querySelector('details pre')!;
    expect(JSON.parse(visibleDraft.textContent!)).toEqual({ [id]: { qQuote: quote }, __futureSupply__: {} });
    expect(screen.getByRole('dialog').querySelector('time')).toHaveAttribute('datetime', '2026-06-12T08:30:00.000Z');
    expect(screen.getByRole('button', { name: '载入草稿' })).toBeEnabled();
    fireEvent.click(screen.getByRole('button', { name: '返回填写' }));
    expectReferenceRemoved();
    expect(state.rpc).not.toHaveBeenCalled();
  });

  it('ignores the reference without changing dirty current input, its saved recovery or dirty state', async () => {
    render(<QuarterlyUpdateWorkspace />); await referenceReady();
    fireEvent.change(quoteInputs()[0], { target: { value: '555' } });
    const key = 'quarterly-draft:v1:synthetic-user:2026:Q4:GradeA';
    const before = window.localStorage.getItem(key);
    expect(JSON.parse(before!).dirty).toBe(true);
    const writes = vi.spyOn(Storage.prototype, 'setItem');
    ignoreReference();
    expect(quoteInputs().every((input) => input.value === '555')).toBe(true);
    expect(window.localStorage.getItem(key)).toBe(before);
    expect(writes).toHaveBeenCalledTimes(1);
    expect(writes).toHaveBeenCalledWith(preferenceKey(), JSON.stringify({ version: 1, disposition: 'ignored' }));
    expect(state.rpc).not.toHaveBeenCalled();
  });

  it('keeps choices separate between categories and restores the choice when switching back', async () => {
    render(<QuarterlyUpdateWorkspace />); await referenceReady(); ignoreReference();
    fireEvent.click(screen.getByRole('button', { name: '乙级' }));
    openRecovery();
    await screen.findByRole('status', { name: '原草稿参考提示' });
    expect(screen.getByText('Synthetic Person · 乙级')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '甲级' }));
    await screen.findByText('Synthetic Person · 甲级');
    expectReferenceRemoved();
    expect(state.rpc).not.toHaveBeenCalled();
  });

  it.each(['account', 'year', 'quarter'] as const)('does not inherit another %s choice on remount', async (scope) => {
    const first = render(<QuarterlyUpdateWorkspace />); await referenceReady(); ignoreReference(); first.unmount();
    if (scope === 'account') state.userId = 'synthetic-other';
    if (scope === 'year') state.year = 2027;
    if (scope === 'quarter') state.quarter = 3;
    render(<QuarterlyUpdateWorkspace />); await referenceReady();
    expect(screen.queryByRole('status', { name: '原草稿快捷入口' })).not.toBeInTheDocument();
    expect(state.rpc).not.toHaveBeenCalled();
  });

  it.each(['revision', 'updated_at', 'record_year', 'record_quarter'] as const)('shows a new source when %s changes, including a replaced revision-zero legacy draft', async (field) => {
    const first = render(<QuarterlyUpdateWorkspace />); await referenceReady(); ignoreReference(); first.unmount();
    const next = legacyDraft();
    if (field === 'updated_at') next.data.updated_at = '2026-06-13T08:30:00.000Z';
    else next.data[field] += 1;
    state.draftRead.mockResolvedValue(next);
    render(<QuarterlyUpdateWorkspace />); await referenceReady();
    expect(screen.queryByRole('status', { name: '原草稿快捷入口' })).not.toBeInTheDocument();
    expect(state.rpc).not.toHaveBeenCalled();
  });

  it.each(['preview', 'impersonation', 'viewer'] as const)('allows only an in-memory collapse for %s, with no preference writes or RPCs', async (mode) => {
    if (mode === 'preview') { state.role = 'admin'; state.preview = 'synthetic-preview'; }
    if (mode === 'impersonation') {
      state.impersonating = true;
      state.operatorId = 'synthetic-admin';
      state.simulationTarget = state.userId;
    }
    if (mode === 'viewer') state.role = 'viewer';
    const view = render(<QuarterlyUpdateWorkspace />); await referenceReady();
    const before = Object.fromEntries(Object.entries(window.localStorage));
    const setItem = vi.spyOn(Storage.prototype, 'setItem'); const removeItem = vi.spyOn(Storage.prototype, 'removeItem');
    expect(screen.queryByRole('button', { name: '载入草稿' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '暂不恢复' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '收起提示' }));
    expectReferenceRemoved();
    openRecovery();
    expect(screen.getByText(/"qQuote": "876"/)).toBeInTheDocument();
    expect(quoteInputs().every((input) => input.readOnly && input.value === '')).toBe(true);
    expect(Object.fromEntries(Object.entries(window.localStorage))).toEqual(before);
    expect(setItem).not.toHaveBeenCalled(); expect(removeItem).not.toHaveBeenCalled(); expect(state.rpc).not.toHaveBeenCalled();
    view.unmount(); render(<QuarterlyUpdateWorkspace />); await referenceReady();
    expect(screen.queryByRole('status', { name: '原草稿快捷入口' })).not.toBeInTheDocument();
  });

  it('never dismisses or grants the separate old-tab editing acknowledgement', async () => {
    const ackKey = 'quarterly-client-ack:20261008-v2:synthetic-user'; window.localStorage.removeItem(ackKey);
    render(<QuarterlyUpdateWorkspace />); await referenceReady(); ignoreReference();
    expect(screen.getByRole('button', { name: '开始填写' })).toBeEnabled();
    expect(window.localStorage.getItem(ackKey)).toBeNull();
    expect(quoteInputs().every((input) => input.readOnly)).toBe(true);
    expect(state.rpc).not.toHaveBeenCalled();
  });

  it('keeps the reference expanded if restore cannot safely preserve current work', async () => {
    render(<QuarterlyUpdateWorkspace />); await referenceReady();
    fireEvent.change(quoteInputs()[0], { target: { value: '555' } });
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('full'); });
    fireEvent.click(screen.getByRole('button', { name: '载入草稿' }));
    expect(screen.getByRole('status', { name: '原草稿参考提示' })).toBeInTheDocument();
    expect(within(screen.getByRole('dialog')).getByRole('alert')).toHaveTextContent('恢复版本无法保存');
    expect(quoteInputs().every((input) => input.value === '555')).toBe(true);
    expect(window.localStorage.getItem(preferenceKey())).toBeNull(); expect(state.rpc).not.toHaveBeenCalled();
  });

  it('tolerates malformed preferences without hiding references or deleting the bad value', async () => {
    window.localStorage.setItem(preferenceKey(), 'broken');
    render(<QuarterlyUpdateWorkspace />); await referenceReady();
    expect(window.localStorage.getItem(preferenceKey())).toBe('broken');
    expect(screen.getByRole('dialog').querySelector('time')).toHaveAttribute('datetime', '2026-06-12T08:30:00.000Z');
  });

  it('still collapses in memory if preference storage is full and accurately redisplays on reload', async () => {
    const view = render(<QuarterlyUpdateWorkspace />); await referenceReady();
    const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('full'); });
    ignoreReference();
    expectReferenceRemoved();
    expect(screen.queryByText('仅在本页收起，浏览器未能记住选择')).not.toBeInTheDocument();
    openRecovery();
    const warning = screen.getByText('仅在本页收起，浏览器未能记住选择');
    expect(warning).toHaveAttribute('role', 'status');
    expect(warning.parentElement).toContainElement(screen.getByText(/原有草稿 2026 Q3/));
    fireEvent.click(screen.getByRole('button', { name: '返回填写' }));
    expectReferenceRemoved();
    expect(quoteInputs().every((input) => input.value === '')).toBe(true);
    expect(window.localStorage.getItem(preferenceKey())).toBeNull();
    expect(state.rpc).not.toHaveBeenCalled();
    view.unmount(); setItem.mockRestore(); render(<QuarterlyUpdateWorkspace />); await referenceReady();
    expect(screen.queryByRole('status', { name: '原草稿快捷入口' })).not.toBeInTheDocument();
  });

  it('does not let a saved dismissal hide or enable edits to a quarantined malformed source', async () => {
    window.localStorage.setItem(preferenceKey(), JSON.stringify({ version: 1, disposition: 'ignored' }));
    state.draftRead.mockResolvedValue({ data: { ...legacyDraft().data, draft_data: { 'synthetic-a': null } }, error: null });
    render(<QuarterlyUpdateWorkspace />); await ready(); await screen.findAllByText(/云端草稿格式异常/);
    expect(screen.queryByRole('status', { name: '原草稿快捷入口' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '暂不恢复' })).not.toBeInTheDocument();
    expect(quoteInputs().every((input) => !input.readOnly)).toBe(true);
    openRecovery();
    expect(screen.getByText('草稿无法读取')).toBeInTheDocument();
    expect(state.rpc).not.toHaveBeenCalled();
  });
});


describe('desktop reference periods', () => {
  const current = { building_id: 'synthetic-a', record_year: 2026, record_quarter: 3, asking_rent: 444 };
  const fallback = { ...current, record_quarter: 2, asking_rent: 333 };
  const secondBuilding = { ...current, building_id: 'synthetic-a2', asking_rent: 222 };
  const desktop = () => within(screen.getByRole('table', { name: '' }));

  it.each([
    { title: 'all rows reference the previous quarter', metrics: [current, secondBuilding], heading: '历史参考 · 2026 Q3', labels: [null, null], rents: ['444', '222'] },
    { title: 'one building only has data from an older quarter', metrics: [fallback, secondBuilding], heading: '历史参考', labels: ['无上季数据', '参考 2026 Q3'], rents: ['—', '222'] },
    { title: 'all buildings only have data from an older quarter', metrics: [fallback, { ...secondBuilding, record_quarter: 2 }], heading: '历史参考', labels: ['无上季数据', '无上季数据'], rents: ['—', '—'] },
    { title: 'one building has no history', metrics: [current], heading: '历史参考', labels: ['参考 2026 Q3', '无上季数据'], rents: ['444', '—'] },
  ])('labels the history correctly when $title', async ({ metrics, heading, labels, rents }) => {
    state.metrics = metrics;
    const extraBuilding = { ...state.buildings[0], id: 'synthetic-a2', name: 'Synthetic Tower A2' };
    state.buildings.push(extraBuilding);
    try {
      render(<QuarterlyUpdateWorkspace />); await ready();
      const table = desktop();
      expect(table.getByRole('columnheader', { name: heading })).toBeInTheDocument();
      for (const [index, name] of ['Synthetic Tower A', extraBuilding.name].entries()) {
        const row = table.getByText(name, { exact: true }).closest('tr')!;
        expect(row.cells[5]).toHaveTextContent(rents[index]);
        if (labels[index]) expect(row.cells[1]).toHaveTextContent(labels[index]!);
        else expect(row.cells[1]).not.toHaveTextContent(/2026 Q3/);
      }
    } finally {
      state.buildings.pop();
    }
  });
});

describe('mobile history beside current-quarter entry', () => {
  const metric = { building_id: 'synthetic-a', record_year: 2026, record_quarter: 3, asking_rent: 300, management_fee: 30, face_rent: 285, rent_free_period: 3, vacant_area: 125, net_effective_rent: 261.25, vacancy_rate: 0.125, total_area: 1000 };
  function mobileCard() { return within(screen.getByRole('region', { name: 'Synthetic Tower A填报' })); }

  it('labels the actual reference period and aligns history before current input without filling or saving it', async () => {
    state.metrics = [metric];
    render(<QuarterlyUpdateWorkspace />); await ready();
    const mobile = mobileCard();
    expect(mobile.getByRole('columnheader', { name: /历史参考.*2026 Q3/ })).toBeInTheDocument();
    for (const [field, label, value] of [['qQuote', '报价', '300'], ['qProp', '物业费', '30'], ['qFace', '表面租金', '285'], ['qFree', '免租期', '3 个月'], ['qVacArea', '空置面积', '125 ㎡']]) {
      const reference = mobile.getByLabelText(new RegExp(`^${label}历史参考`));
      expect(reference).toHaveTextContent(value);
      const input = mobile.getByLabelText(new RegExp(`^${label} \\*$`));
      expect(input).toHaveValue(null);
      expect(input).toHaveAttribute('aria-describedby', reference.id);
      expect(input).toHaveAccessibleDescription(`历史${value}`);
      expect(reference.closest('td')?.cellIndex).toBe(1);
      expect(input.closest('td')?.cellIndex).toBe(2);
      expect(input.closest('tr')).toContainElement(reference);
      expect(input).toHaveAttribute('data-quarterly-field', field);
    }
    expect(mobile.getByLabelText('净有效租金对照')).toHaveTextContent('历史261.25');
    expect(mobile.getByLabelText('空置率对照')).toHaveTextContent('历史12.5%');
    expect(mobile.queryByText(/不参与本季度提交/)).not.toBeInTheDocument();
    expect(state.rpc).not.toHaveBeenCalled();
  });

  it('follows the desktop column order down the mobile rows, including ownership, area and calculated changes', async () => {
    state.metrics = [metric];
    render(<QuarterlyUpdateWorkspace />); await ready();
    const mobile = mobileCard();
    const mobileOrder = mobile.getAllByRole('rowheader').map((cell) => cell.textContent!.replace(/\s*\*/g, '').trim());
    const desktopHead = document.querySelector('.md\\:block thead')!.querySelectorAll('tr')[1];
    const desktopOrder = [...desktopHead.querySelectorAll('th')].slice(-10).map((cell) => cell.textContent);
    expect(mobileOrder).toEqual(desktopOrder);
    expect(mobileOrder).toEqual(['报价', '物业费', '表面租金', '免租期', '净有效租金', '租金变化', '空置面积', '面积变化', '空置率', '备注']);
    const card = screen.getByRole('region', { name: 'Synthetic Tower A填报' });
    expect([...card.querySelectorAll('[data-quarterly-field]')].map((input) => input.getAttribute('data-quarterly-field'))).toEqual(['qOwner', 'qPropMan', 'qQuote', 'qProp', 'qFace', 'qFree', 'qVacArea', 'qRemark']);
    const area = mobile.getByText('总面积');
    expect(mobile.getByLabelText('物业', { exact: true }).compareDocumentPosition(area) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(area.compareDocumentPosition(mobile.getByLabelText(/^报价 \*$/)) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(mobile.getAllByRole('columnheader').map((cell) => cell.textContent)).toEqual(['指标', '历史参考2026 Q3', '本季填写2026 Q4']);
  });

  it('preserves zero, formats area and decimals, and uses a dash for missing historical values', async () => {
    state.metrics = [{ ...metric, asking_rent: null, management_fee: 0, face_rent: '285.75', rent_free_period: 0, vacant_area: 12000, net_effective_rent: 0, vacancy_rate: 0 }];
    render(<QuarterlyUpdateWorkspace />); await ready();
    const mobile = mobileCard();
    expect(mobile.getByLabelText(/^报价历史参考/)).toHaveTextContent('历史—');
    expect(mobile.getByLabelText(/^物业费历史参考/)).toHaveTextContent('历史0');
    expect(mobile.getByLabelText(/^表面租金历史参考/)).toHaveTextContent('285.75');
    expect(mobile.getByLabelText(/^免租期历史参考/)).toHaveTextContent('0 个月');
    expect(mobile.getByLabelText(/^空置面积历史参考/)).toHaveTextContent('12,000 ㎡');
    expect(mobile.getByLabelText('净有效租金对照')).toHaveTextContent('历史0');
    expect(mobile.getByLabelText('空置率对照')).toHaveTextContent('历史0.0%');
  });

  it.each([[0.125, '12.5%'], [0.005, '0.5%'], [12.5, '—']] as const)('reads only official historical vacancy ratios for %s', async (vacancy_rate, expected) => {
    state.metrics = [{ ...metric, vacancy_rate }];
    render(<QuarterlyUpdateWorkspace />); await ready();
    expect(mobileCard().getByLabelText('空置率对照')).toHaveTextContent('历史' + expected);
  });

  it('shows a compact empty-history state without inventing a quarter or populating current inputs', async () => {
    state.metrics = [];
    render(<QuarterlyUpdateWorkspace />); await ready();
    const mobile = mobileCard();
    expect(mobile.getByRole('columnheader', { name: /历史参考/ })).not.toHaveTextContent(/\d{4} Q[1-4]/);
    for (const label of ['报价', '物业费', '表面租金', '免租期', '空置面积']) expect(mobile.getByLabelText(new RegExp(`^${label}历史参考`))).toHaveTextContent('—');
    expect(quoteInputs().every((input) => input.value === '')).toBe(true);
    expect(state.rpc).not.toHaveBeenCalled();
  });

  it('keeps live calculations separate from historical values and prioritizes numeric errors above missing fields', async () => {
    state.metrics = [metric];
    render(<QuarterlyUpdateWorkspace />); await ready();
    const mobile = mobileCard();
    fireEvent.change(mobile.getByLabelText(/^表面租金 \*$/), { target: { value: '360' } });
    fireEvent.change(mobile.getByLabelText(/^免租期 \*$/), { target: { value: '0' } });
    fireEvent.change(mobile.getByLabelText(/^空置面积 \*$/), { target: { value: '0' } });
    expect(mobile.getByLabelText('净有效租金对照')).toHaveTextContent('历史261.25360.00');
    expect(mobile.getByRole('status', { name: '租金变化' })).toHaveTextContent('+37.8%');
    expect(mobile.getByRole('status', { name: '面积变化' })).toHaveTextContent('-125 ㎡');
    expect(mobile.getByLabelText('空置率对照')).toHaveTextContent('历史12.5%0.0%');
    fireEvent.change(mobile.getByLabelText(/^免租期 \*$/), { target: { value: '37' } });
    expect(mobile.getByRole('alert')).toHaveTextContent('免租期不能超过36个月');
    expect(mobile.getByLabelText('净有效租金对照')).toHaveTextContent('历史261.25—');
    expect(mobile.getByLabelText(/^报价 \*$/)).toHaveValue(null);
  });
});

describe('mobile project navigation', () => {
  let originalBuildings: typeof state.buildings;
  beforeEach(() => {
    originalBuildings = state.buildings;
    state.buildings = [...originalBuildings,
      { id: 'synthetic-a2', name: 'Synthetic Tower A2', grade: 'A', submarket: 'CBD', total_area: 1200 },
      { id: 'synthetic-a3', name: 'Synthetic Tower A3', grade: 'A', submarket: 'CBD', total_area: 1500 },
    ];
  });
  afterEach(() => { state.buildings = originalBuildings; });
  const card = () => within(screen.getByLabelText('手机项目填写区'));

  it('takes the reader from a category validation error to the offending mobile project and input', async () => {
    const width = vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(390);
    render(<QuarterlyUpdateWorkspace />); await ready();
    fireEvent.change(quoteInputs()[1], { target: { value: '-1' } });
    fireEvent.click(screen.getByRole('button', { name: '提交当前分类' }));
    fireEvent.click(screen.getByRole('button', { name: /Synthetic Tower A2 → 报价 → 报价为负值/ }));
    expect(screen.getByRole('combobox', { name: '选择项目' })).toHaveValue('building:synthetic-a2');
    await waitFor(() => expect(card().getByRole('spinbutton', { name: /报价/ })).toHaveFocus());
    expect(state.rpc).not.toHaveBeenCalled();
    width.mockRestore();
  });

  it('shows one mobile project, supports direct selection and boundary buttons, and keeps every desktop row', async () => {
    render(<QuarterlyUpdateWorkspace />); await ready();
    const picker = screen.getByRole('combobox', { name: '选择项目' });
    expect(picker).toHaveValue('building:synthetic-a');
    expect(card().getAllByRole('region')).toHaveLength(1);
    expect(screen.getByLabelText('项目序号')).toHaveTextContent('1 / 3');
    expect(screen.getByRole('button', { name: '上一个' })).toBeDisabled();
    expect(document.querySelectorAll('.md\\:block tbody tr')).toHaveLength(3);
    fireEvent.click(screen.getByRole('button', { name: '下一个' }));
    expect(card().getByRole('region', { name: 'Synthetic Tower A2填报' })).toBeInTheDocument();
    expect(card().queryByRole('region', { name: 'Synthetic Tower A填报' })).not.toBeInTheDocument();
    fireEvent.change(picker, { target: { value: 'building:synthetic-a3' } });
    expect(screen.getByLabelText('项目序号')).toHaveTextContent('3 / 3');
    expect(screen.getByRole('button', { name: '下一个' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: '上一个' }));
    expect(picker).toHaveValue('building:synthetic-a2');
    expect(state.rpc).not.toHaveBeenCalled();
  });

  it('preserves each project input and reference while resetting only the scroll position on navigation', async () => {
    state.metrics = [
      { building_id: 'synthetic-a', record_year: 2026, record_quarter: 3, asking_rent: 300 },
      { building_id: 'synthetic-a2', record_year: 2025, record_quarter: 4, asking_rent: 200 },
    ];
    render(<QuarterlyUpdateWorkspace />); await ready();
    fireEvent.change(card().getByLabelText(/^报价 \*$/), { target: { value: '310' } });
    const scroll = screen.getByLabelText('手机项目填写区'); scroll.scrollTop = 450;
    fireEvent.click(screen.getByRole('button', { name: '下一个' }));
    expect(scroll.scrollTop).toBe(0);
    expect(card().getByLabelText(/^报价 \*$/)).toHaveValue(null);
    expect(card().getByLabelText(/^报价历史参考/)).toHaveTextContent('—');
    expect(card().getByRole('columnheader', { name: /历史参考.*无上季数据/ })).toBeInTheDocument();
    fireEvent.change(card().getByLabelText(/^报价 \*$/), { target: { value: '220' } });
    fireEvent.click(screen.getByRole('button', { name: '上一个' }));
    expect(card().getByLabelText(/^报价 \*$/)).toHaveValue(310);
    expect(card().getByLabelText(/^报价历史参考/)).toHaveTextContent('300');
    fireEvent.click(screen.getByRole('button', { name: '下一个' }));
    expect(card().getByLabelText(/^报价 \*$/)).toHaveValue(220);
  });

  it('个人页仅筛本人当前等级，切换等级后清空，不显示市场汇总', async () => {
    state.query = new URLSearchParams({ mode: 'all' });
    state.otherOwnerIds = ['other-a'];
    state.buildings = [...state.buildings, { id: 'other-a', name: '其他负责人甲级楼', grade: 'A', submarket: '望京', total_area: 1000 }];
    state.buildings = state.buildings.map(b => b.id === 'synthetic-a2' ? { ...b, submarket: ' ' } : b);
    render(<QuarterlyUpdateWorkspace />); await ready();
    const picker = screen.getByLabelText('按子市场筛选');
    expect(within(picker).queryByText('望京')).toBeNull();
    expect(within(picker).queryByText('亦庄')).toBeNull();
    expect(screen.queryByText('子市场汇总')).toBeNull();
    fireEvent.click(picker.querySelector('summary')!);
    fireEvent.click(within(picker).getByRole('button', { name: '未分类' }));
    expect(picker).not.toHaveAttribute('open');
    expect(picker.querySelector('summary')).toHaveTextContent('未分类');
    expect(screen.getByLabelText('选择项目')).toHaveValue('building:synthetic-a2');
    expect(screen.getByLabelText('项目序号')).toHaveTextContent('1 / 1');
    fireEvent.click(screen.getByRole('button', { name: '乙级' }));
    await waitFor(() => expect(screen.getByLabelText('按子市场筛选').querySelector('summary')).toHaveTextContent('全部子市场'));
  });

  it('remembers the selection per category and disables both buttons for a single project', async () => {
    render(<QuarterlyUpdateWorkspace />); await ready();
    fireEvent.change(screen.getByRole('combobox', { name: '选择项目' }), { target: { value: 'building:synthetic-a3' } });
    fireEvent.click(screen.getByRole('button', { name: '乙级' }));
    await waitFor(() => expect(screen.getByRole('combobox', { name: '选择项目' })).toHaveValue('building:synthetic-b'));
    expect(screen.getByLabelText('项目序号')).toHaveTextContent('1 / 1');
    expect(screen.getByRole('button', { name: '上一个' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '下一个' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: '甲级' }));
    await waitFor(() => expect(screen.getByRole('combobox', { name: '选择项目' })).toHaveValue('building:synthetic-a3'));
  });

  it('shows an empty category without a stale project or navigation controls', async () => {
    state.buildings = state.buildings.filter((building) => building.grade !== 'B');
    render(<QuarterlyUpdateWorkspace />); await ready();
    fireEvent.click(screen.getByRole('button', { name: '乙级' }));
    await waitFor(() => expect(screen.getByText('Synthetic Person · 乙级')).toBeInTheDocument());
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
    expect(card().getByText('当前分类没有需要填报的项目。')).toBeInTheDocument();
    expect(card().queryByRole('region')).not.toBeInTheDocument();
  });

  it('submits filled projects across the category even when only one project is displayed', async () => {
    const row = { qQuote: '300', qProp: '30', qFace: '285', qFree: '3', qVacArea: '100' };
    state.draftRead.mockResolvedValue({ data: { ...draft('300').data, draft_data: { 'synthetic-a': row, 'synthetic-a2': row, 'synthetic-a3': row, __quarterly_meta__: { version: 2, year: 2026, quarter: 4, revision: 1 } } }, error: null });
    state.rpc.mockImplementation(async (name: string, args: Record<string, unknown>) => name === 'submit_quarterly_batch_v2'
      ? { data: [{ regular_count: 3, future_count: 0, submitted_at: '2026-10-08T00:00:00.000Z' }], error: null }
      : { data: [{ revision: Number(args.p_expected_revision ?? 0) + 1, updated_at: '2026-10-08T00:00:00.000Z' }], error: null });
    render(<QuarterlyUpdateWorkspace />); await ready();
    await waitFor(() => expect(card().getByLabelText(/^报价 \*$/)).toHaveValue(300));
    fireEvent.click(screen.getByRole('button', { name: '提交当前分类' }));
    await screen.findByText('提交成功');
    const submission = state.rpc.mock.calls.find(([name]) => name === 'submit_quarterly_batch_v2')?.[1];
    expect(submission.p_regular_rows.map((row: { building_id: string }) => row.building_id)).toEqual(['synthetic-a', 'synthetic-a2', 'synthetic-a3']);
  });
});


describe('desktop and mobile quarterly presentation parity', () => {
  it('shows the same precise reference and calculated results and suppresses invalid derivations on both layouts', async () => {
    state.metrics = [{ building_id: 'synthetic-a', record_year: 2026, record_quarter: 3, net_effective_rent: 250.125, face_rent: 285.75, vacant_area: 125, vacancy_rate: 0.125, total_area: 1000 }];
    render(<QuarterlyUpdateWorkspace />); await ready();
    const mobile = within(screen.getByRole('region', { name: 'Synthetic Tower A填报' }));
    fireEvent.change(mobile.getByLabelText(/^表面租金 \*$/), { target: { value: '285.75' } });
    fireEvent.change(mobile.getByLabelText(/^免租期 \*$/), { target: { value: '3' } });
    fireEvent.change(mobile.getByLabelText(/^空置面积 \*$/), { target: { value: '100' } });
    const desktop = document.querySelector('table.min-w-\\[1760px\\]')!;
    const row = [...desktop.querySelectorAll('tbody tr')].find((item) => item.textContent?.includes('Synthetic Tower A'))!;
    const cells = within(row as HTMLElement).getAllByRole('cell');
    expect(cells[9]).toHaveTextContent('250.13');
    expect(mobile.getByLabelText(/^净有效租金历史参考/)).toHaveTextContent('250.13');
    expect(cells[16]).toHaveTextContent('261.94');
    expect(mobile.getByRole('status', { name: '净有效租金' })).toHaveTextContent('261.94');
    expect(cells[17]).toHaveTextContent('+4.7%');
    expect(mobile.getByRole('status', { name: '租金变化' })).toHaveTextContent('+4.7%');
    expect(cells[19]).toHaveTextContent('-25');
    expect(mobile.getByRole('status', { name: '面积变化' })).toHaveTextContent('-25 ㎡');
    fireEvent.change(mobile.getByLabelText(/^免租期 \*$/), { target: { value: '37' } });
    expect(cells[16]).toHaveTextContent('—');
    expect(mobile.getByRole('status', { name: '净有效租金' })).toHaveTextContent('—');
    expect(state.rpc).not.toHaveBeenCalled();
  });
});


it('previews pasted values, rejects an invalid range, then saves confirmed cells and an annotation to the existing draft', async () => {
  render(<QuarterlyUpdateWorkspace />);
  await ready();
  fireEvent.click(await screen.findByText('填写工具'));
  const edit = await screen.findByRole('button', { name: '批量填写 / 复制' });
  fireEvent.click(edit);
  const paste = screen.getByLabelText('粘贴表格内容');
  fireEvent.change(paste, { target: { value: '100\t20\t90\t37' } });
  fireEvent.click(screen.getByRole('button', { name: '预览填写' }));
  expect(quoteInputs()[0]).toHaveValue(null);
  fireEvent.click(screen.getByRole('button', { name: '写入草稿' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('免租期不能超过36个月');
  expect(quoteInputs()[0]).toHaveValue(null);
  fireEvent.change(paste, { target: { value: '100\t20\t90\t1\t0\t合成行备注' } });
  fireEvent.click(screen.getByRole('button', { name: '预览填写' }));
  expect(quoteInputs()[0]).toHaveValue(null);
  fireEvent.click(screen.getByRole('button', { name: '写入草稿' }));
  expect(quoteInputs()[0]).toHaveValue(100);
  fireEvent.click(screen.getByText('填写工具'));
  fireEvent.click(screen.getByRole('button', { name: '单元格备注' }));
  fireEvent.change(screen.getByLabelText('备注内容'), { target: { value: '报价待核对' } });
  fireEvent.click(screen.getByRole('button', { name: '完成' }));
  fireEvent.click(screen.getByRole('button', { name: '保存草稿' }));
  await waitFor(() => expect(state.rpc).toHaveBeenCalled());
  const [, args] = state.rpc.mock.calls.find(([name]) => String(name).includes('draft'))!;
  expect(JSON.stringify(args)).toContain('"qVacArea":"0"');
  expect(JSON.stringify(args)).toContain('"cellNote:qQuote":"报价待核对"');
});

it.each([false, true])('undoes a paste atomically and protects later edits (changed=%s)', async changed => {
  render(<QuarterlyUpdateWorkspace />); await ready();
  fireEvent.change(quoteInputs()[0], { target: { value: '0' } });
  fireEvent.click(await screen.findByText('填写工具'));
  fireEvent.click(await screen.findByRole('button', { name: '批量填写 / 复制' }));
  fireEvent.change(screen.getByLabelText('粘贴表格内容'), { target: { value: '100\t20' } });
  fireEvent.click(screen.getByRole('button', { name: '预览填写' }));
  fireEvent.click(screen.getByRole('button', { name: '写入草稿' }));
  if (changed) fireEvent.change(quoteInputs()[0], { target: { value: '101' } });
  fireEvent.click(screen.getByRole('button', { name: '撤销本次粘贴' }));
  expect(quoteInputs()[0]).toHaveValue(changed ? 101 : 0);
  expect(document.querySelector('[data-quarterly-field="qProp"]')).toHaveValue(changed ? 20 : null);
});

it('counts and restores only submitted projects of the current category', async () => {
  state.formal = [{ id: 'r1', building_id: 'synthetic-b', asking_rent: 75 }];
  vi.spyOn(window, 'confirm').mockReturnValue(true);
  render(<QuarterlyUpdateWorkspace />); await ready(); openRecovery();
  let dialog = within(screen.getByRole('dialog'));
  expect(dialog.getByRole('table')).toHaveAccessibleName('本季度提交记录 · 0 个项目');
  expect(dialog.getByRole('button', { name: '载入已提交数据' })).toBeDisabled();
  fireEvent.click(dialog.getByRole('button', { name: '返回填写' }));
  fireEvent.click(screen.getByRole('button', { name: '乙级' }));
  await screen.findByRole('region', { name: 'Synthetic Tower B填报' });
  openRecovery(); dialog = within(screen.getByRole('dialog'));
  expect(dialog.getByRole('table')).toHaveAccessibleName('本季度提交记录 · 1 个项目');
  fireEvent.click(dialog.getByRole('button', { name: '载入已提交数据' }));
  expect(quoteInputs()[0]).toHaveValue(75);
});

it('shows a non-duplicate notice instead of green success when repeating an identical submission', async () => {
  state.rpc.mockImplementation(async (name: string) => {
    if (name === 'save_quarterly_draft_v2') return { data: [{ revision: 1, updated_at: '2026-12-10T05:00:00.000Z' }], error: null };
    if (name === 'submit_quarterly_batch_v2') return { data: [{ regular_count: 1, future_count: 0, submitted_at: '2026-10-09T06:54:31.000Z' }], error: null };
    return { data: null, error: null };
  });
  render(<QuarterlyUpdateWorkspace />); await ready();
  fireEvent.change(quoteInputs()[0], { target: { value: '120' } });
  await waitFor(() => expect(screen.getByRole('button', { name: '提交当前分类' })).toBeEnabled());
  fireEvent.click(screen.getByRole('button', { name: '提交当前分类' }));
  fireEvent.click(await screen.findByRole('button', { name: '提交已填数据' }));
  await screen.findByText('提交成功');
  expect(state.rpc.mock.calls.filter(([name]) => name === 'submit_quarterly_batch_v2')).toHaveLength(1);

  await waitFor(() => expect(screen.getByRole('button', { name: '提交当前分类' })).toBeEnabled());
  fireEvent.click(screen.getByRole('button', { name: '提交当前分类' }));
  fireEvent.click(await screen.findByRole('button', { name: '提交已填数据' }));
  await screen.findByText('未重复写入');
  expect(screen.queryByText('提交成功')).not.toBeInTheDocument();
  expect(state.rpc.mock.calls.filter(([name]) => name === 'submit_quarterly_batch_v2')).toHaveLength(1);
});

it('surfaces an empty-draft restore banner when current-quarter formal submissions already exist and distinguishes unsent drafts', async () => {
  state.formal = [{ id: 'r1', building_id: 'synthetic-b', asking_rent: 88 }];
  vi.spyOn(window, 'confirm').mockReturnValue(true);
  render(<QuarterlyUpdateWorkspace />); await ready();

  fireEvent.change(quoteInputs()[0], { target: { value: '120' } });
  expect(screen.getByText('草稿 1/1 · 待提交')).toBeInTheDocument();

  fireEvent.click(screen.getByRole('button', { name: '乙级' }));
  await screen.findByRole('region', { name: 'Synthetic Tower B填报' });
  const banner = await screen.findByRole('status', { name: '本季度已提交数据提示' });
  expect(banner).toHaveTextContent('本季已提交 1/1');
  fireEvent.click(within(banner).getByRole('button', { name: '载入已提交数据' }));
  expect(quoteInputs()[0]).toHaveValue(88);
  expect(screen.queryByRole('status', { name: '本季度已提交数据提示' })).not.toBeInTheDocument();
});

it('keeps the quarter warning accessible in the header and opens its details on demand', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  try {
    vi.setSystemTime(new Date('2026-12-10T05:00:00Z'));
    state.year = 2026;
    state.quarter = 3;
    render(<QuarterlyUpdateWorkspace />); await ready();
    const warning = screen.getByRole('button', { name: '2026 Q3 · 待切换' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    fireEvent.click(warning);
    const details = screen.getByRole('dialog');
    expect(details).toHaveTextContent('当前已进入 2026 Q4');
    expect(details).toHaveTextContent('系统仍在 2026 Q3');
    fireEvent.click(within(details).getByRole('button', { name: '知道了' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(warning).toBeInTheDocument();
  } finally {
    vi.useRealTimers();
  }
});

describe('管理员代改与草稿隔离',()=>{
  it('opens the assigned project from a reminder even when its category is not the default', async () => {
    state.query = new URLSearchParams({ buildingId: 'synthetic-bp', kind: 'stock' });
    render(<QuarterlyUpdateWorkspace />);
    await ready();
    expect(screen.getByRole('button', { name: '产业园' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('combobox', { name: '选择项目' })).toHaveValue('building:synthetic-bp');
    expect(document.querySelector('tr[aria-current]')).toHaveTextContent('Synthetic Business Park');
    expect(screen.getByRole('region', { name: 'Synthetic Business Park填报' })).toBeInTheDocument();
  });

  it('selects the specific future-supply project when the active tab also has existing stock', async () => {
    state.futureAssignments = [{ id: 'future-assignment', future_supply_id: 'future-project' }];
    state.futureSupplies = [{ id: 'future-project', name: '未来供应楼', grade: 'B', total_area: 1000 }];
    state.query = new URLSearchParams({ buildingId: 'future-project', kind: 'future' });
    render(<QuarterlyUpdateWorkspace />);
    await ready();
    expect(screen.getByRole('button', { name: '乙级' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('combobox', { name: '选择项目' })).toHaveValue('future:future-assignment');
    expect(document.querySelector('tr[aria-current]')).toHaveTextContent('未来供应楼');
  });

  it('keeps tab navigation and draft changes local while a category still needs its override scan', async () => {
    let release!: (value: ReturnType<typeof draft>) => void;
    const waiting = new Promise<ReturnType<typeof draft>>(resolve => { release = resolve; });
    state.draftRead.mockImplementation(async tab => tab === 'GradeB' ? waiting : draft('321'));
    state.formal = [
      { id: 'new-a', building_id: 'synthetic-a', asking_rent: 440, created_at: '2026-12-10T00:00:00Z', submission_source: 'admin_override' },
      { id: 'new-b', building_id: 'synthetic-b', asking_rent: 550, created_at: '2026-12-10T00:00:00Z', submission_source: 'admin_override' },
    ];
    const key = 'quarterly-draft:v1:synthetic-user:2026:Q4:GradeA';
    window.localStorage.setItem(key, JSON.stringify({
      version: 1, identity: { userId: state.userId, year: 2026, quarter: 4, tab: 'GradeA' },
      payload: { regular: { 'synthetic-a': { qQuote: '333' } }, future: {} },
      revision: 1, dirty: true, updatedAt: null, cachedAt: Date.now(),
    }));
    render(<QuarterlyUpdateWorkspace />);
    await screen.findByText('正在核对管理员修改…');
    expect(screen.queryByRole('button', { name: '提交当前分类' })).toBeNull();
    expect(screen.queryByRole('button', { name: '核验原提交' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '乙级' }));
    expect(screen.getByRole('button', { name: '乙级' })).toHaveAttribute('aria-pressed', 'true');
    expect(state.rpc).not.toHaveBeenCalled();
    expect(window.localStorage.getItem(key)).toContain('333');
    await act(async () => release(draft('321')));
    expect(await screen.findByText('管理员已更新 2 栋楼的数据')).toBeVisible();
  });

  it('shows all affected categories together and saves each decision to its own draft', async () => {
    state.draftRead.mockImplementation(async tab => tab === 'BP' ? { data: null, error: null } : draft('321'));
    state.formal = [
      { id: 'new-a', building_id: 'synthetic-a', asking_rent: 440, created_at: '2026-12-10T00:00:00Z', submission_source: 'admin_override', actual_operator_name: '王经理' },
      { id: 'new-b', building_id: 'synthetic-b', asking_rent: 550, created_at: '2026-12-10T00:00:00Z', submission_source: 'admin_override', actual_operator_name: '周经理' },
    ];
    render(<QuarterlyUpdateWorkspace />);
    await screen.findByText('管理员已更新 2 栋楼的数据');
    const alpha = within(screen.getByRole('region', { name: 'Synthetic Tower A' }));
    const beta = within(screen.getByRole('region', { name: 'Synthetic Tower B' }));
    expect(alpha.getByText(/321.*440/)).toBeVisible();
    expect(beta.getByText(/321.*550/)).toBeVisible();
    expect(screen.getByRole('button', { name: '甲级' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(beta.getByRole('button', { name: '同步管理员新版' }));
    expect(screen.queryByRole('region', { name: 'Synthetic Tower B' })).toBeNull();
    expect(screen.queryByRole('button', { name: '提交当前分类' })).toBeNull();
    fireEvent.click(alpha.getByRole('button', { name: '保留草稿核对' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(quoteInputs()[0]).toHaveValue(321);
    await act(async () => { window.dispatchEvent(new Event('online')); });
    expect(state.rpc.mock.calls.filter(([name]) => name === 'save_quarterly_draft_v2').map(([, args]) => args))
      .toEqual(expect.arrayContaining([
        expect.objectContaining({ p_tab: 'GradeA', p_draft_data: expect.objectContaining({
          'synthetic-a': { qQuote: '321' }, __acknowledgedOverrideIds__: { 'synthetic-a': 'new-a' },
        }) }),
        expect.objectContaining({ p_tab: 'GradeB', p_draft_data: expect.objectContaining({
          'synthetic-b': expect.objectContaining({ qQuote: '550' }), __acknowledgedOverrideIds__: { 'synthetic-b': 'new-b' },
        }) }),
      ]));
  });

  it('keeps local edits during a formal read failure and checks overrides before allowing cloud writes on retry', async () => {
    state.formalReadFailure = true;
    state.draftRead.mockResolvedValue(draft('321'));
    render(<QuarterlyUpdateWorkspace />);
    await screen.findByRole('button', { name: '重试读取提交记录' });
    fireEvent.change(quoteInputs()[0], { target: { value: '322' } });
    expect(screen.getByRole('button', { name: '保存草稿' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '提交当前分类' })).toBeDisabled();
    await act(async () => { window.dispatchEvent(new Event('online')); });
    fireEvent.click(screen.getByRole('button', { name: '乙级' }));
    fireEvent.click(screen.getByRole('button', { name: '甲级' }));
    expect(quoteInputs()[0]).toHaveValue(322);
    expect(state.rpc).not.toHaveBeenCalled();

    state.formalReadFailure = false;
    state.formal = [{ id: 'latest', building_id: 'synthetic-a', asking_rent: 440, created_at: '2026-12-10T00:00:00Z', submission_source: 'admin_override' }];
    // The failed automatic reconnect replaced the original retry button.
    fireEvent.click(screen.getByRole('button', { name: '重试读取提交记录' }));
    await screen.findByText(/322.*440/);
    expect(state.rpc).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '保留草稿核对' }));
    fireEvent.click(screen.getByRole('button', { name: '保存草稿' }));
    await waitFor(() => expect(state.rpc).toHaveBeenCalledWith('save_quarterly_draft_v2', expect.objectContaining({
      p_draft_data: expect.objectContaining({ 'synthetic-a': { qQuote: '322' }, __acknowledgedOverrideIds__: { 'synthetic-a': 'latest' } }),
    })));
  });

  it('rechecks and saves a staged draft once in the background after formal records finish loading', async () => {
    vi.useFakeTimers();
    let finishRead!: () => void;
    state.formalRead.mockReturnValueOnce(new Promise<void>(resolve => { finishRead = resolve; }));
    const aReads = () => state.reads.filter(row => row.table === 'update_drafts' && row.filters.tab === 'GradeA').length;
    render(<QuarterlyUpdateWorkspace />);
    await act(async () => { for (let i = 0; i < 30; i++) await Promise.resolve(); });
    fireEvent.change(quoteInputs()[0], { target: { value: '322' } });
    fireEvent.click(screen.getByRole('button', { name: '乙级' }));
    expect(screen.getByRole('button', { name: '乙级' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('甲级草稿待同步。')).toBeVisible();
    expect(aReads()).toBe(1);
    await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
    expect(state.rpc).not.toHaveBeenCalled();

    await act(async () => finishRead());
    await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
    expect(aReads()).toBe(2);
    expect(state.rpc).toHaveBeenCalledExactlyOnceWith('save_quarterly_draft_v2', expect.objectContaining({
      p_tab: 'GradeA', p_year: 2026, p_quarter: 4, p_expected_revision: 0,
      p_draft_data: expect.objectContaining({ 'synthetic-a': { qQuote: '322' } }),
    }));
    expect(screen.queryByText('甲级草稿待同步。')).toBeNull();
    expect(screen.getByRole('button', { name: '乙级' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('waits for the queued category to acknowledge the latest override after a read failure', async () => {
    state.formalReadFailure = true;
    state.draftRead.mockResolvedValue(draft('321'));
    render(<QuarterlyUpdateWorkspace />);
    const retry = await screen.findByRole('button', { name: '重试读取提交记录' });
    fireEvent.change(quoteInputs()[0], { target: { value: '322' } });
    fireEvent.click(screen.getByRole('button', { name: '乙级' }));
    expect(screen.getByText('甲级草稿待同步。')).toBeVisible();

    state.formalReadFailure = false;
    state.formal = [{ id: 'latest', building_id: 'synthetic-a', asking_rent: 440, created_at: '2026-12-10T00:00:00Z', submission_source: 'admin_override' }];
    fireEvent.click(retry);
    await screen.findByText(/322.*440/);
    await act(async () => { window.dispatchEvent(new Event('online')); });
    expect(state.rpc).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '保留草稿核对' }));
    await act(async () => { window.dispatchEvent(new Event('online')); });
    await act(async () => { window.dispatchEvent(new Event('online')); });
    expect(state.rpc).toHaveBeenCalledExactlyOnceWith('save_quarterly_draft_v2', expect.objectContaining({
      p_tab: 'GradeA', p_draft_data: expect.objectContaining({ 'synthetic-a': { qQuote: '322' }, __acknowledgedOverrideIds__: { 'synthetic-a': 'latest' } }),
    }));
  });

  it('offers the queued draft for review when its cloud version changed while formal records were unavailable', async () => {
    state.formalReadFailure = true;
    state.draftRead.mockResolvedValue(draft('321'));
    render(<QuarterlyUpdateWorkspace />);
    const retry = await screen.findByRole('button', { name: '重试读取提交记录' });
    fireEvent.change(quoteInputs()[0], { target: { value: '322' } });
    fireEvent.click(screen.getByRole('button', { name: '乙级' }));
    state.formalReadFailure = false;
    const editedElsewhere = draft('444');
    editedElsewhere.data.revision = 2;
    editedElsewhere.data.draft_data.__quarterly_meta__.revision = 2;
    state.draftRead.mockImplementation(async tab => tab === 'GradeA' ? editedElsewhere : draft('321'));
    fireEvent.click(retry);
    await waitFor(() => expect(screen.getByRole('button', { name: '提交当前分类' })).toBeEnabled());
    await act(async () => { window.dispatchEvent(new Event('online')); });
    expect(state.rpc).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByRole('button', { name: '查看甲级草稿' }));
    expect(await screen.findByText('草稿版本冲突')).toBeVisible();
  });

  it.each(['account', 'quarter', 'permission'] as const)('keeps a pending draft out of another %s scope', async scope => {
    state.formalReadFailure = true;
    render(<QuarterlyUpdateWorkspace />);
    await screen.findByRole('button', { name: '重试读取提交记录' });
    fireEvent.change(quoteInputs()[0], { target: { value: '322' } });
    fireEvent.click(screen.getByRole('button', { name: '乙级' }));
    const key = 'quarterly-draft:v1:synthetic-user:2026:Q4:GradeA';
    const oldCopy = localStorage.getItem(key);
    expect(oldCopy).toContain('322');

    state.formalReadFailure = false;
    if (scope === 'account') state.userId = 'synthetic-other';
    if (scope === 'quarter') state.quarter = 3;
    if (scope === 'permission') state.role = 'viewer';
    state.reads = [];
    await act(async () => state.authCallback?.('SIGNED_OUT', null));
    await ready();
    await waitFor(() => expect(screen.queryByRole('button', { name: '重试读取提交记录' })).toBeNull());
    await act(async () => { window.dispatchEvent(new Event('online')); });
    await act(async () => { window.dispatchEvent(new Event('online')); });
    expect(state.rpc).not.toHaveBeenCalled();
    expect(localStorage.getItem(key)).toBe(oldCopy);
  });

  it.each([['viewer','other'],['editor','other'],['editor',''],['admin','']])('带 as 的 %s 一律只读，不能保存或提交',async(role,preview)=>{
    state.role=role; state.preview=preview;
    render(<QuarterlyUpdateWorkspace/>); await ready();
    expect(quoteInputs()[0]).toHaveAttribute('readonly');
    expect(screen.queryByRole('button',{name:'保存草稿'})).toBeNull();
    expect(screen.queryByRole('button',{name:'提交当前分类'})).toBeNull();
    expect(state.reads.some(r=>r.filters.user_id==='other')).toBe(false);
    expect(state.rpc).not.toHaveBeenCalled();
  });
  it('管理员筛选全部楼宇时保留搜索框焦点和光标',async()=>{
    state.role='admin';state.noTasks=true;state.query=new URLSearchParams({mode:'all'});
    state.rpc.mockResolvedValue({data:{projects:[],people:[]},error:null});
    state.buildings.push({...state.buildings[0],id:'synthetic-search',name:'北辰商务楼'});
    try {
      const user=userEvent.setup();
      render(<QuarterlyUpdateWorkspace/>);
      const search=await screen.findByRole('searchbox',{name:'搜索全部楼宇'}) as HTMLInputElement;
      const rows=within(screen.getByRole('region',{name:'全部楼宇填报'}));
      await rows.findByText('北辰商务楼');
      await user.click(search);
      await user.keyboard('Synth');
      expect(rows.getByText('Synthetic Tower A')).toBeVisible();
      expect(rows.queryByText('北辰商务楼')).not.toBeInTheDocument();
      expect(search).toHaveFocus();
      expect(search.selectionStart).toBe(5);

      await user.keyboard('etic');
      expect(search).toHaveValue('Synthetic');
      expect(search).toHaveFocus();
      expect(search.selectionStart).toBe(9);

      await user.clear(search);
      expect(rows.getByText('北辰商务楼')).toBeVisible();
      expect(search).toHaveFocus();
    } finally {
      state.buildings.pop();
    }
  });

  it('历史季度直改不进入当前季度编辑器，并保留后台统计季度',async()=>{
    state.role='admin';
    state.query=new URLSearchParams({mode:'all',buildingId:'synthetic-a',year:'2026',quarter:'2',
      returnYear:'2026',returnQuarter:'2',returnTo:'/admin?section=submissions&tab=review'});
    render(<QuarterlyUpdateWorkspace/>);
    expect(await screen.findByRole('alert')).toHaveTextContent('来源季度为 2026 Q2，当前开放季度为 2026 Q4');
    expect(screen.getByText('返回填报管理')).toHaveAttribute('href','/admin?section=submissions&tab=review&returnYear=2026&returnQuarter=2');
    expect(screen.queryByLabelText('Synthetic Tower A 报价')).toBeNull();
    expect(state.rpc).not.toHaveBeenCalled();
  });
  it('恢复旧版本后仅改备注不携带业主、物业或主档同步意图',async()=>{
    state.role='admin';state.noTasks=true;state.query=new URLSearchParams({mode:'all'});
    state.formal=[{id:'restored',building_id:'synthetic-a',total_area:1000,owner:'历史业主',property_management:'历史物业'}];
    state.rpc.mockResolvedValue({data:{projects:[],people:[]},error:null});
    state.fetch.mockResolvedValue(Response.json({regular_count:1,future_count:0,submitted_at:'2026-12-15T00:00:00Z'}));
    render(<QuarterlyUpdateWorkspace/>);
    fireEvent.change(await screen.findByLabelText('Synthetic Tower A 备注'),{target:{value:'仅改备注'}});
    fireEvent.click(screen.getByRole('button',{name:'仅提交已修改的 1 栋'}));
    expect(screen.queryByText(/同步更新主档/)).toBeNull();
    fireEvent.click(screen.getByRole('button',{name:'确认提交'}));
    await waitFor(()=>expect(state.fetch.mock.calls.some(c=>c[0]==='/api/update/admin-override')).toBe(true));
    const call=state.fetch.mock.calls.find(c=>c[0]==='/api/update/admin-override');
    const row=JSON.parse(call![1].body).p_regular_rows[0];
    expect(row).toMatchObject({building_id:'synthetic-a',expected_id:'restored',notes:'仅改备注'});
    expect(row).not.toHaveProperty('owner');
    expect(row).not.toHaveProperty('property_management');
    expect(row).not.toHaveProperty('master_expected');
  });

  it('管理代改收到结构化面积拒绝时保留报价并要求重新核对', async () => {
    state.role = 'admin';
    state.query = new URLSearchParams({mode:'all'});
    state.formal = [{id:'v1',building_id:'synthetic-a',total_area:1000,vacant_area:100}];
    state.rpc.mockResolvedValue({data:{projects:[],people:[]},error:null});
    state.fetch.mockImplementationOnce(async () => {
      state.latestArea = 2000;
      return Response.json({error:'面积已变',code:'22023',reason:'quarterly_master_area_changed'}, {status:409});
    }).mockResolvedValue(Response.json({regular_count:1,future_count:0,submitted_at:'2026-12-15T00:00:00Z'}));
    try {
      render(<QuarterlyUpdateWorkspace />);
      fireEvent.change(await screen.findByLabelText('Synthetic Tower A 报价'), {target:{value:'450'}});
      const submit = () => {
        fireEvent.click(screen.getByRole('button',{name:'仅提交已修改的 1 栋'}));
        fireEvent.click(screen.getByRole('button',{name:'确认提交'}));
      };
      submit();
      await screen.findByText(/原提交 1,000 ㎡，空置率按主档 2,000 ㎡/);
      expect(screen.getByRole('alert')).toHaveTextContent('主档面积已变化');
      expect(screen.getByLabelText('Synthetic Tower A 报价')).toHaveValue(450);
      submit();
      await screen.findByText('返回填报管理');
      const calls = state.fetch.mock.calls.filter(c => c[0] === '/api/update/admin-override').map(c => JSON.parse(c[1].body));
      expect(calls[1].p_request_id).not.toBe(calls[0].p_request_id);
      expect(calls[1].p_regular_rows[0]).toMatchObject({total_area:2000,vacancy_rate:5,asking_rent:450});
    } finally { state.latestArea = undefined; }
  });

  it('总面积原为空时补齐档案面积和空置率，保留已有净有效租金',async()=>{
    state.role='admin';state.noTasks=true;state.query=new URLSearchParams({mode:'all'});
    state.formal=[{id:'v1',building_id:'synthetic-a',total_area:null,vacant_area:null,net_effective_rent:237}];
    state.rpc.mockResolvedValue({data:{projects:[],people:[]},error:null});
    state.fetch.mockResolvedValue(Response.json({regular_count:1,future_count:0,submitted_at:'2026-12-15T00:00:00Z'}));
    render(<QuarterlyUpdateWorkspace/>);
    fireEvent.change(await screen.findByLabelText('Synthetic Tower A 空置面积'),{target:{value:'125'}});
    fireEvent.click(screen.getByRole('button',{name:'仅提交已修改的 1 栋'}));
    fireEvent.click(screen.getByRole('button',{name:'确认提交'}));
    await screen.findByText('返回填报管理');
    const call=state.fetch.mock.calls.find(c=>c[0]==='/api/update/admin-override');
    expect(JSON.parse(call![1].body).p_regular_rows).toEqual([{building_id:'synthetic-a',expected_id:'v1',total_area:1000,vacant_area:125,vacancy_rate:12.5}]);
  });
  it('乙楼自动保存时间晚于甲楼代改时，仍须逐栋确认后才提交甲楼版本',async()=>{
    const saved=draft('321');
    saved.data.updated_at='2026-12-11T00:00:00Z';
    Object.assign(saved.data.draft_data,{__acknowledgedOverrideIds__:{'synthetic-a':'old','synthetic-b':'b1'}});
    state.draftRead.mockResolvedValue(saved);
    state.formal=[{id:'new',building_id:'synthetic-a',asking_rent:440,created_at:'2026-12-10T00:00:00Z',submission_source:'admin_override'}];
    render(<QuarterlyUpdateWorkspace/>);
    expect(await screen.findByText('管理员已更新本楼数据，是否同步新版')).toHaveTextContent('321 → 440');
    expect(state.rpc).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button',{name:'保留草稿核对'}));
    fireEvent.click(screen.getByRole('button',{name:'提交当前分类'}));
    fireEvent.click(await screen.findByRole('button',{name:'提交已填数据'}));
    await waitFor(()=>expect(state.rpc).toHaveBeenCalledWith('submit_quarterly_batch_v2',expect.objectContaining({
      p_regular_rows:[expect.objectContaining({building_id:'synthetic-a',seen_override_id:'new',asking_rent:321})],
    })));
    expect(state.rpc.mock.calls[0][1].p_draft_data.__acknowledgedOverrideIds__).toEqual({'synthetic-a':'new','synthetic-b':'b1'});
  });

  it('零任务管理员默认留在我的楼宇，不自动跳转全部楼宇，并提供页内导出和切换入口',async()=>{
    state.role='admin';state.noTasks=true;
    render(<QuarterlyUpdateWorkspace/>);
    expect(await screen.findByText('当前没有指派给您的楼宇')).toBeVisible();
    expect(screen.getByRole('link',{name:'我的楼宇'})).toHaveAttribute('aria-current','page');
    expect(screen.getByRole('button',{name:/导出总表/})).toBeVisible();
    expect(screen.getByRole('link',{name:'全部楼宇'})).toHaveAttribute('href','/update?mode=all');
    expect(screen.queryByRole('searchbox',{name:'搜索全部楼宇'})).toBeNull();
  });

  it('管理员进入全部楼宇，修改后还原不计入提交，确认时只写实际改过的楼，且未来供应排在同大类底部',async()=>{
    state.role='admin';state.noTasks=true;state.query=new URLSearchParams({mode:'all'});
    state.rpc.mockResolvedValue({data:{projects:[],people:[]},error:null});
    state.fetch.mockResolvedValue(Response.json({regular_count:1,future_count:0,submitted_at:'2026-12-15T00:00:00Z'}));
    const untouched={...state.buildings[0],id:'synthetic-untouched',name:'未改动楼宇'};
    state.buildings.push(untouched);
    try {
      render(<QuarterlyUpdateWorkspace/>);
      const input=await screen.findByLabelText('Synthetic Tower A 报价');
      expect(screen.getByRole('button',{name:/导出总表/})).toBeVisible();
      expect(screen.getByRole('button',{name:'仅提交已修改的 0 栋'})).toBeDisabled();
      fireEvent.change(input,{target:{value:'100'}});
      fireEvent.change(screen.getByLabelText('未改动楼宇 报价'),{target:{value:'220'}});
      expect(screen.getByRole('button',{name:'仅提交已修改的 2 栋'})).toBeEnabled();
      // Switching tabs remains enabled while edits exist
      expect(screen.getByRole('button',{name:/乙级/})).toBeEnabled();
      fireEvent.change(screen.getByLabelText('未改动楼宇 报价'),{target:{value:''}});
      fireEvent.click(screen.getByRole('button',{name:'仅提交已修改的 1 栋'}));
      fireEvent.click(screen.getByRole('button',{name:'确认提交'}));
      await screen.findByText('返回填报管理');
      const call=state.fetch.mock.calls.find(c=>c[0]==='/api/update/admin-override');
      expect(JSON.parse(call![1].body)).toMatchObject({p_regular_rows:[{building_id:'synthetic-a',asking_rent:100}],p_future_rows:[]});
    } finally {state.buildings.pop()}
  });
  it('未上传的本机旧稿也要先核对，不自动覆盖',async()=>{
    const identity={userId:state.userId,year:2026,quarter:4,tab:'GradeA'};
    const payload={regular:{'synthetic-a':{qQuote:'312'}},future:{}};
    window.localStorage.setItem('quarterly-draft:v1:synthetic-user:2026:Q4:GradeA',JSON.stringify({
      version:1,identity,payload,revision:0,dirty:true,updatedAt:null,cachedAt:Date.now(),
    }));
    state.formal=[{id:'new-formal',building_id:'synthetic-a',asking_rent:440,created_at:'2026-12-10T00:00:00Z',submission_source:'admin_override',actual_operator_name:'王经理'}];
    render(<QuarterlyUpdateWorkspace/>);
    expect(await screen.findByText('管理员已更新本楼数据，是否同步新版')).toHaveTextContent('312 → 440');
    expect(quoteInputs()[0]).toHaveAttribute('readonly');
    expect(state.rpc).not.toHaveBeenCalled();
  });

  it.each(['同步管理员新版','保留草稿核对'])('旧云端草稿遇到更新必须核对，选择%s',async(choice)=>{
    state.draftRead.mockResolvedValue(draft('321'));
    state.formal=[{id:'new-formal',building_id:'synthetic-a',asking_rent:440,created_at:'2026-12-10T00:00:00Z',submission_source:'admin_override',actual_operator_name:'王经理'}];
    render(<QuarterlyUpdateWorkspace/>);
    const dialog=await screen.findByText('管理员已更新本楼数据，是否同步新版');
    expect(dialog).toHaveTextContent('321 → 440');
    expect(quoteInputs()[0]).toHaveAttribute('readonly');
    expect(state.rpc).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button',{name:choice}));
    expect(quoteInputs()[0].value).toBe(choice==='同步管理员新版'?'440':'321');
  });

  it('仅对非预览态的 admin 账号显示前三季度对比一键开关，展开不丢失本季草稿并过滤草稿历史',async()=>{
    // Non-admin editor must not see the three-quarter toggle
    state.role='editor';
    const editorView=render(<QuarterlyUpdateWorkspace/>);
    await ready();
    expect(screen.queryByRole('button',{name:'前三季度对比'})).toBeNull();
    editorView.unmount();

    // Admin previewing another user must not see the admin-only toggle
    state.role='admin';
    state.preview='colleague-1';
    const previewView=render(<QuarterlyUpdateWorkspace/>);
    await ready();
    expect(screen.queryByRole('button',{name:'前三季度对比'})).toBeNull();
    previewView.unmount();

    // Admin in own current-quarter workspace sees the toggle and expands three chronological quarters
    state.preview=null;
    state.year=2026;
    state.quarter=2;
    state.metrics=[
      {building_id:'synthetic-a',record_year:2025,record_quarter:3,asking_rent:350,management_fee:30,face_rent:300,rent_free_period:3,net_effective_rent:275,vacant_area:500,vacancy_rate:0.05,total_area:10000},
      {building_id:'synthetic-a',record_year:2025,record_quarter:4,is_draft:true,asking_rent:888,total_area:10000},
      {building_id:'synthetic-a',record_year:2026,record_quarter:1,asking_rent:400,management_fee:35,face_rent:360,rent_free_period:3,net_effective_rent:330,vacant_area:1000,vacancy_rate:0.1,total_area:10000},
    ];
    render(<QuarterlyUpdateWorkspace/>);
    await ready();
    await waitFor(()=>expect(quoteInputs()[0]?.readOnly).toBe(false));
    fireEvent.change(quoteInputs()[0],{target:{value:'456'}});

    const toggle=screen.getByRole('button',{name:'前三季度对比'});
    expect(toggle).toHaveAttribute('aria-expanded','false');
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded','true');
    expect(screen.getByRole('button',{name:'定位本季填报列'})).toBeVisible();

    const groupHeaders=Array.from(document.querySelectorAll('thead th[scope="colgroup"]')).map(el=>el.textContent);
    expect(groupHeaders).toEqual(['2025 Q3','2025 Q4','2026 Q1']);
    const q3=Array.from(document.querySelectorAll('tbody td[data-quarter-comparison="2025 Q3"]')).map(el=>el.textContent);
    const q4=Array.from(document.querySelectorAll('tbody td[data-quarter-comparison="2025 Q4"]')).map(el=>el.textContent);
    const q1=Array.from(document.querySelectorAll('tbody td[data-quarter-comparison="2026 Q1"]')).map(el=>el.textContent);
    expect(q3).toEqual(['10,000','350','30','300','3','275','500','5.0%']);
    expect(q4).toEqual(['—','—','—','—','—','—','—','—']);
    expect(q1).toEqual(['10,000','400','35','360','3','330','1,000','10.0%']);

    // Mobile three-quarter comparison table is rendered with matching periods
    expect(screen.getByRole('table',{name:'Synthetic Tower A 前三季度对比'})).toBeInTheDocument();

    // Collapsing keeps in-progress draft value untouched
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded','false');
    expect(quoteInputs()[0].value).toBe('456');
  });

  it('上季补录提交成功后静默刷新主表历史参考，且保留当季已填草稿',async()=>{
    state.role='editor';
    state.year=2026;
    state.quarter=4;
    state.metrics=[];
    const originalShowModal=HTMLDialogElement.prototype.showModal;
    const originalClose=HTMLDialogElement.prototype.close;
    HTMLDialogElement.prototype.showModal=function(){this.setAttribute('open','');};
    HTMLDialogElement.prototype.close=function(){this.removeAttribute('open');this.dispatchEvent(new Event('close'));};
    const row={
      id:'synthetic-a',name:'Synthetic Tower A',category:'GradeA',area:'CBD',assignee:'Synthetic User',
      management:null,owner:null,total:10000,submission:null,reference:null,
      values:{qQuote:null,qProp:null,qFace:null,qFree:null,qVacArea:null},
    };
    let backfilled=false;
    state.rpc.mockImplementation((fn:string,args:Record<string,unknown>)=>{
      if(fn==='read_quarterly_backfill_v1'){
        return {abortSignal:async()=>({data:{actor:state.userId,rows:[backfilled?{...row,values:{qQuote:380,qProp:32,qFace:320,qFree:3,qVacArea:500}}:row],revision:backfilled?2:0,drafts:{}}})};
      }
      if(fn==='save_quarterly_backfill_drafts_v1'){
        return Promise.resolve({data:{revision:Number(args.p_revision)+1}});
      }
      if(fn==='submit_quarterly_backfill_v2'){
        backfilled=true;
        state.metrics=[{
          building_id:'synthetic-a',record_year:2026,record_quarter:3,
          asking_rent:380,management_fee:32,face_rent:320,rent_free_period:3,net_effective_rent:293.33,vacant_area:500,vacancy_rate:0.05,total_area:10000,
        }];
        return Promise.resolve({data:{request:args.p_request,count:1,synced:1}});
      }
      return Promise.resolve({data:null,error:null});
    });
    try {
      render(<QuarterlyUpdateWorkspace/>);
      await ready();
      await waitFor(()=>expect(quoteInputs()[0]?.readOnly).toBe(false));
      expect(screen.getAllByText('无上季数据').length).toBeGreaterThan(0);

      // Type a current-quarter draft value before opening previous-quarter backfill
      fireEvent.change(quoteInputs()[0],{target:{value:'415'}});
      fireEvent.click(screen.getByRole('button',{name:'上季补录'}));

      fireEvent.change(await screen.findByLabelText('Synthetic Tower A报价'),{target:{value:'380'}});
      fireEvent.click(screen.getByRole('button',{name:'核对补录'}));
      fireEvent.click(screen.getByRole('button',{name:'确认提交'}));
      await screen.findByText(/已提交 1 栋，已同步至季度更新数据/);

      fireEvent.click(screen.getByRole('button',{name:'返回本季'}));
      await waitFor(()=>expect(within(document.querySelector('table')!).getByRole('cell',{name:'293.33'})).toBeInTheDocument());
      expect(quoteInputs()[0].value).toBe('415');
    } finally {
      HTMLDialogElement.prototype.showModal=originalShowModal;
      HTMLDialogElement.prototype.close=originalClose;
    }
  });
});
