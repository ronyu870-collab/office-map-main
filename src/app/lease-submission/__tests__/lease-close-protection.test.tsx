import { formHarness } from '@/src/lib/drafts/__tests__/formHarness';
import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ close: vi.fn(), save: vi.fn(), submit: vi.fn(), restore: vi.fn(), remove: vi.fn(), update: vi.fn(), duplicate: vi.fn(), companySearch: vi.fn(), companyDeals: vi.fn(), companyAssessment: vi.fn() }));
const brokers = vi.hoisted(() => vi.fn<() => Promise<{ user_id: string; name: string }[]>>(async () => []));
const buildings = [
  { id: 'test-building', name: 'Synthetic Tower', submarket: 'CBD', district: '朝阳区', grade: 'A' },
  { id: 'second-building', name: 'Remote Plaza', submarket: '金融街', district: '西城区', grade: 'A' },
];
vi.mock('@/src/services/Auth',()=>({getSessionFast:async()=>null}));
vi.mock('@/src/hooks/useBuildings', () => ({ useBuildings: () => ({ buildings, isLoading: false }) }));
vi.mock('@/src/services/leaseTransactionDraftService', async importOriginal => ({ ...await importOriginal<typeof import('@/src/services/leaseTransactionDraftService')>(), getLeaseTransactionDraft: () => state.restore(), saveLeaseTransactionDraft: (...args: unknown[]) => state.save(...args), deleteLeaseTransactionDraft: state.remove }));
vi.mock('@/src/services/leaseTransactionSubmitService', () => ({ getAllBrokers: brokers, checkFuzzyDuplicate: (...args: unknown[]) => state.duplicate(...args), submitTransaction: state.submit, updateTransaction: (...args: unknown[]) => state.update(...args) }));
vi.mock('@/src/utils/audit', () => ({ logAction: vi.fn() }));
const transport = vi.hoisted(() => ({ from: vi.fn(), rpc: vi.fn(), admin: vi.fn(), getSession: vi.fn() }));
vi.mock('@/src/services/supabaseClient', () => ({ supabase: { from: transport.from, rpc:transport.rpc, auth:{getSession:transport.getSession} } }));
vi.mock('@/src/services/adminSubmission', () => ({ adminSubmission:transport.admin }));
vi.mock('@/src/services/leaseCompanyLookupClient', () => ({
  searchLeaseCompanies: (...args: unknown[]) => state.companySearch(...args),
  readRecentCompanyDeals: (...args: unknown[]) => state.companyDeals(...args),
  scheduleLeaseCompanyAssessment: (...args: unknown[]) => state.companyAssessment(...args),
}));
import type { LeaseCompanyLookupResult } from '../leaseCompanyLookup';
import type { LeaseTransaction } from '@/src/types/lease-transaction';
import { LeaseTransactionForm } from '../components/LeaseTransactionWorkspaceForm';

function openForm() { render(<LeaseTransactionForm isOpen onClose={state.close} onSubmitSuccess={() => {}} userId="synthetic-user" userName="Synthetic" />); }
async function ready() { await waitFor(() => expect(screen.getByRole('button', { name: '保存草稿' })).not.toBeDisabled()); }
function company() { return screen.getByLabelText(/企业名称/); }
function backdrop() { return document.querySelector<HTMLElement>('div[aria-hidden="true"][class*="z-[45]"]')!; }

beforeEach(() => {
  vi.clearAllMocks();
  state.restore.mockResolvedValue(null);
  state.duplicate.mockResolvedValue({ hasDuplicate: false, duplicates: [] });
  state.save.mockResolvedValue('2026-10-25T00:00:00Z');
  state.companySearch.mockReset().mockResolvedValue({ suggestions: [], hasRecentDeals: false });
  state.companyDeals.mockReset().mockResolvedValue({ records: [] });
  state.companyAssessment.mockReset().mockResolvedValue(undefined);
  window.localStorage.clear();
  window.sessionStorage.clear();
});
afterEach(cleanup);

describe('lease close protection', () => {
  it('uses one dirty status and consistent required marks, then retries a failed draft save', async () => {
    openForm(); await ready();
    fireEvent.change(company(), { target: { value: '甲公司' } });
    await waitFor(() => expect(screen.getAllByText(/未保存/)).toHaveLength(1));
    const user = userEvent.setup();
    await user.click(screen.getByRole('combobox',{name:/需求类型/}));
    await user.keyboard('搬迁{Enter}');
    await user.click(screen.getByLabelText(/代他人填报/));
    for (const label of ['被代报人','原址楼宇','原址子市场','原址区域','原址等级','搬迁面积变化']) {
      expect(screen.getByText(label,{selector:'label'}).querySelector('span')).toHaveClass('text-rose-600');
    }
    const marks = screen.getAllByText('*');
    expect(marks.length).toBeGreaterThan(8);
    for (const mark of marks) expect(mark).toHaveClass('text-rose-600');
    state.save.mockRejectedValueOnce(new Error('网络异常'));
    fireEvent.click(screen.getByRole('button', {name:'保存草稿'}));
    fireEvent.click(await screen.findByRole('button', {name:'重试保存草稿'}));
    expect(await screen.findByText(/草稿已保存到云端/)).toBeVisible();
    expect(screen.queryByText(/未保存/)).toBeNull();
  });

  it('dismisses field help independently of the editor', async () => {
    openForm(); await ready();
    const help = screen.getByLabelText('新租定义');
    fireEvent.click(help);
    expect(screen.getByRole('tooltip')).toHaveClass('fixed','z-[65]');
    expect(screen.getByRole('tooltip').parentElement).toBe(document.body);
    fireEvent.keyDown(help, {key:'Escape'});
    expect(screen.queryByRole('tooltip')).toBeNull();
    expect(help).toHaveFocus();
    fireEvent.click(help);
    fireEvent.pointerDown(company());
    expect(screen.queryByRole('tooltip')).toBeNull();
    expect(state.close).not.toHaveBeenCalled();
  });

  it('不再显示行业，起租时间默认为空且可以切换未知', async () => {
    openForm(); await ready();
    expect(screen.queryByLabelText(/所属行业|所属子行业/)).toBeNull();
    const month = () => document.getElementById('lease_start_month')!;
    expect(month()).toHaveValue('');
    fireEvent.change(month(), {target: {value: '2027-01'}});
    fireEvent.click(screen.getByLabelText('起租时间未知'));
    expect(month()).toBeDisabled();
    expect(month()).toHaveValue('未知');
    fireEvent.click(screen.getByLabelText('起租时间未知'));
    expect(month()).toBeEnabled();
    expect(month()).toHaveValue('');
  });

  it('不支持原生年月时使用两个下拉，选择结果可保存为草稿', async () => {
    const type = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'type')!.get!;
    const probe = vi.spyOn(HTMLInputElement.prototype, 'type', 'get').mockImplementation(function (this: HTMLInputElement) {
      const value = type.call(this);
      return value === 'month' ? 'text' : value;
    });
    try {
      openForm(); await ready();
      fireEvent.change(screen.getByLabelText('起租年份'), {target:{value:'2027'}});
      fireEvent.change(screen.getByLabelText('起租月份'), {target:{value:'01'}});
      fireEvent.click(screen.getByRole('button', {name:'保存草稿'}));
      await waitFor(() => expect(state.save).toHaveBeenCalled());
      expect(state.save.mock.calls[0][2].values).toMatchObject({lease_start_month:'2027-01',is_lease_start_unknown:false});
    } finally {
      probe.mockRestore();
    }
  });

  it('keeps the demand type keyboard-operable with the new-lease definition open', async () => {
    openForm(); await ready();
    const user = userEvent.setup();
    const help = screen.getByLabelText('新租定义');
    const demandType = screen.getByRole('combobox', { name: /需求类型/ });
    help.focus();
    await user.keyboard('{Enter}');
    expect(screen.getByText(/^新租指企业/)).toBeVisible();
    await user.tab();
    expect(demandType).toHaveFocus();
    await user.keyboard('新租{Enter}');
    expect(demandType).toHaveValue('新租');
  });

  it('restores unsaved fields and form controls only for the same user, and forgets an explicit discard', async () => {
    const form = (userId: string) => <LeaseTransactionForm isOpen onClose={state.close} onSubmitSuccess={vi.fn()} userId={userId} userName="Test" />;
    const first = render(form('owner'));
    await ready();
    fireEvent.change(company(), { target: { value: '仅本人可恢复' } });
    fireEvent.click(screen.getByLabelText('代他人填报', { exact: false }));
    first.unmount();
    const second = render(form('another'));
    await ready();
    expect(company()).toHaveValue('');
    expect(screen.getByLabelText(/代他人填报/)).not.toBeChecked();
    second.rerender(form('owner'));
    await ready();
    expect(company()).toHaveValue('仅本人可恢复');
    expect(screen.getByLabelText(/代他人填报/)).toBeChecked();
    fireEvent.click(backdrop());
    fireEvent.click(await screen.findByRole('button', { name: '放弃修改并关闭' }));
    second.unmount();
    render(form('owner'));
    await ready();
    expect(company()).toHaveValue('');
    expect(screen.getByLabelText(/代他人填报/)).not.toBeChecked();
  });

  it('reads recent buildings only from the active account namespace', async () => {
    localStorage.setItem('lease-recent-buildings', JSON.stringify(['Synthetic Tower']));
    localStorage.setItem('lease-recent-buildings:owner', JSON.stringify(['Remote Plaza']));
    const form = (userId: string) => <LeaseTransactionForm isOpen onClose={state.close} onSubmitSuccess={vi.fn()} userId={userId} userName="Test" />;
    const view = render(form('owner'));
    await ready();
    expect(screen.getByRole('button', { name: 'Remote Plaza' })).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Synthetic Tower' })).not.toBeInTheDocument();

    view.rerender(form('another'));
    await ready();
    expect(screen.queryByText('最近使用')).not.toBeInTheDocument();

    view.rerender(form('owner'));
    await ready();
    expect(screen.getByRole('button', { name: 'Remote Plaza' })).toBeVisible();
  });

  it('keeps a clean local copy for offline recovery but prefers a newer cloud draft', async () => {
    openForm(); await ready();
    fireEvent.change(company(), { target: { value: '已保存的版本' } });
    fireEvent.click(screen.getByRole('button', { name: '保存草稿' }));
    await screen.findByText('草稿已保存到云端');
    cleanup();
    state.restore.mockRejectedValueOnce(new Error('offline'));
    openForm(); await ready();
    expect(company()).toHaveValue('已保存的版本');
    expect(screen.getByText('已恢复本机副本')).toBeVisible();
    cleanup();
    const saved = state.save.mock.calls[0][2];
    state.restore.mockResolvedValueOnce({ updatedAt: '2026-12-02', draft: {
      ...saved, values: { ...saved.values, company: '另一窗的新版本', transaction_year: 2023, transaction_quarter: 'Q2' },
    } });
    openForm(); await ready();
    expect(company()).toHaveValue('另一窗的新版本');
    expect(screen.getByText('已恢复云端草稿')).toBeVisible();
    const year = screen.getByRole('combobox', {name:/成交年份/});
    const quarter = screen.getByRole('combobox', {name:/成交季度/});
    expect(year).toHaveValue('2023');
    expect(quarter).toHaveValue('Q2');
    const user = userEvent.setup();
    await user.click(year);
    await user.keyboard('2024{Enter}');
    expect(year).toHaveValue('2024');
    expect(quarter).toHaveValue('Q2');
  });

  it('prevents all draft fields from accepting input before a delayed cloud restore', async () => {
    let finish!: (value: null) => void;
    state.restore.mockReturnValueOnce(new Promise<null>(resolve => { finish = resolve; }));
    openForm();
    const input = screen.getByLabelText(/疑似企业全称/);
    const user = userEvent.setup();
    await user.click(input);
    await user.keyboard('will not be lost');
    expect(input).toBeDisabled();
    expect(input).toHaveValue('');
    expect(screen.getByText('正在读取云端草稿…', { selector: 'p' })).toBeVisible();
    expect(state.restore).toHaveBeenCalledTimes(1);
    await act(async () => finish(null));
    expect(screen.getByLabelText(/疑似企业全称/)).toBe(input);
    await user.click(input);
    await user.keyboard('kept');
    expect(input).toHaveValue('kept');
    expect(input).toHaveFocus();
  });

  it('shows cloud draft read failure and lets the user continue typing', async () => {
    state.restore.mockRejectedValueOnce(new Error('offline fixture'));
    state.restore.mockRejectedValueOnce(new Error('still offline'));
    openForm();
    await ready();
    expect(screen.getByText(/草稿读取失败/)).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: '重新读取草稿' }));
    await ready();
    expect(state.restore).toHaveBeenCalledTimes(2);
    const input = screen.getByLabelText(/疑似企业全称/);
    await userEvent.type(input, 'keep writing');
    expect(input).toHaveValue('keep writing');
    expect(screen.queryByRole('button', { name: '重新读取草稿' })).not.toBeInTheDocument();
  });

  it('keeps the enterprise type search focused through empty and corrected results', async () => {
    openForm(); await ready();
    const input = screen.getByRole('combobox', { name: /企业类型/ }) as HTMLInputElement;
    act(() => input.focus());
    fireEvent.change(input, { target: { value: '央企国', selectionStart: 2, selectionEnd: 2 } });
    expect(screen.getByText('无匹配选项')).toBeInTheDocument();
    expect(input).toHaveFocus();
    fireEvent.change(input, { target: { value: '央国企', selectionStart: 2, selectionEnd: 2 } });
    expect(input).toHaveFocus();
    expect(input.selectionStart).toBe(2);
    fireEvent.click(screen.getByRole('option', { name: '央国企' }));
    expect(input).toHaveValue('央国企');
  });

  it('keeps the actual lease building selector focused through results and a mid-word correction', async () => {
    openForm(); await ready();
    const input = screen.getByPlaceholderText('搜索楼宇名称…') as HTMLInputElement;
    act(() => input.focus());
    fireEvent.change(input, { target: { value: 'S', selectionStart: 1, selectionEnd: 1 } });
    expect(input).toHaveFocus();
    expect(screen.getByRole('option', { name: 'Synthetic Tower' })).toBeInTheDocument();
    fireEvent.change(input, { target: { value: 'Sy', selectionStart: 2, selectionEnd: 2 } });
    expect(screen.queryByRole('option', { name: 'Remote Plaza' })).not.toBeInTheDocument();
    fireEvent.change(input, { target: { value: 'Sxn', selectionStart: 2, selectionEnd: 2 } });
    expect(screen.getByText('无匹配选项')).toBeInTheDocument();
    expect(input).toHaveFocus();
    fireEvent.change(input, { target: { value: 'Syn', selectionStart: 2, selectionEnd: 2 } });
    expect(input).toHaveFocus();
    expect(input.selectionStart).toBe(2);
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(screen.getByText('Synthetic Tower')).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: 'Synthetic Tower' })).not.toBeInTheDocument();
  });

  it('keeps enterprise type focus and caret while filtering and selects the matching option', async () => {
    openForm(); await ready();
    const user = userEvent.setup();
    const input = screen.getByRole<HTMLInputElement>('combobox', { name: /企业类型/ });
    await user.click(input);
    await user.keyboard('央');
    expect(screen.getByRole('option', { name: '央国企' })).toBeVisible();
    expect(screen.queryByRole('option', { name: '民企' })).not.toBeInTheDocument();
    expect(input).toHaveFocus();
    await user.keyboard('企{ArrowLeft}国');
    expect(screen.getByRole('combobox', { name: /企业类型/ })).toBe(input);
    expect(input).toHaveValue('央国企');
    expect(input).toHaveFocus();
    expect(input.selectionStart).toBe(2);
    await user.keyboard('{Enter}');
    expect(input).toHaveAttribute('aria-expanded', 'false');
    expect(input).toHaveValue('央国企');
  });
  it('keeps building search focus after option updates and locks the selected building', async () => {
    openForm(); await ready();
    const user = userEvent.setup();
    const input = screen.getByPlaceholderText<HTMLInputElement>('搜索楼宇名称…');
    await user.click(input);
    await user.keyboard('S');
    expect(screen.getByRole('option', { name: 'Synthetic Tower' })).toBeVisible();
    expect(input).toHaveFocus();
    await user.keyboard('nthetic Tower{Home}{ArrowRight}y');
    expect(screen.getByRole('combobox', { expanded: true })).toBe(input);
    expect(input).toHaveValue('Synthetic Tower');
    expect(input).toHaveFocus();
    expect(input.selectionStart).toBe(2);
    await user.keyboard('{Enter}');
    expect(screen.getByRole('button', { name: '清除选择' })).toBeVisible();
    expect(screen.getByText('Synthetic Tower')).toBeVisible();
    expect(screen.getByDisplayValue('CBD')).toHaveAttribute('readonly');
  });
  it.each(['backdrop', 'close', 'cancel', 'escape'])('asks before %s can discard entered values', async (entry) => {
    openForm(); await ready();
    fireEvent.change(company(), { target: { value: 'Unsaved company' } });
    if (entry === 'backdrop') fireEvent.click(backdrop());
    if (entry === 'close') fireEvent.click(screen.getByRole('button', { name: '关闭填报' }));
    if (entry === 'cancel') fireEvent.click(screen.getByRole('button', { name: '取消' }));
    if (entry === 'escape') fireEvent.keyDown(document, { key: 'Escape' });
    const confirm = await screen.findByRole('dialog', { name: '未保存的修改' });
    expect(state.close).not.toHaveBeenCalled();
    fireEvent.click(within(confirm).getByRole('button', { name: '继续编辑' }));
    expect(company()).toHaveValue('Unsaved company');
    expect(state.close).not.toHaveBeenCalled();
  });
  it('closes a clean form without interrupting and requires explicit discard for dirty input', async () => {
    openForm(); await ready();
    fireEvent.click(screen.getByRole('button', { name: '关闭填报' }));
    expect(state.close).toHaveBeenCalledTimes(1);
    fireEvent.change(company(), { target: { value: 'Unsaved' } });
    fireEvent.click(backdrop());
    fireEvent.click(await screen.findByRole('button', { name: '放弃修改并关闭' }));
    expect(state.close).toHaveBeenCalledTimes(2);
  });
  it('retains input on save failure and only closes after a successful retry', async () => {
    state.save.mockRejectedValueOnce(new Error('offline'));
    openForm(); await ready();
    fireEvent.change(company(), { target: { value: 'Keep this company' } });
    fireEvent.click(backdrop());
    fireEvent.click(await screen.findByRole('button', { name: '保存草稿并关闭' }));
    await screen.findAllByText(/草稿保存失败/);
    expect(state.close).not.toHaveBeenCalled();
    expect(company()).toHaveValue('Keep this company');
    fireEvent.click(screen.getByRole('button', { name: '保存草稿并关闭' }));
    await waitFor(() => expect(state.close).toHaveBeenCalledTimes(1));
    expect(state.save.mock.calls[1][2].values.company).toBe('Keep this company');
  });
  it('blocks dismissal while saving and detects input typed after the saved snapshot', async () => {
    let resolve!: (date: string) => void;
    state.save.mockReturnValue(new Promise<string>((done) => { resolve = done; }));
    openForm(); await ready();
    fireEvent.change(company(), { target: { value: 'Snapshot' } });
    fireEvent.click(screen.getByRole('button', { name: '保存草稿' }));
    fireEvent.click(backdrop());
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: '未保存的修改' })).not.toBeInTheDocument();
    expect(state.close).not.toHaveBeenCalled();
    expect(screen.getByText('正在保存云端草稿')).toBeVisible();
    fireEvent.change(company(), { target: { value: 'Typed during save' } });
    await act(async () => { resolve('2026-10-25T00:00:00Z'); });
    fireEvent.click(backdrop());
    expect(await screen.findByRole('dialog', { name: '未保存的修改' })).toBeInTheDocument();
    expect(company()).toHaveValue('Typed during save');
  });
  it('warns on page unload only when input is unpreserved', async () => {
    openForm(); await ready();
    const clean = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(clean); expect(clean.defaultPrevented).toBe(false);
    fireEvent.change(company(), { target: { value: 'Unpreserved' } });
    const dirty = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(dirty); expect(dirty.defaultPrevented).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: '保存草稿' }));
    await screen.findByText('草稿已保存到云端');
    await waitFor(() => {
      const saved = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(saved);
      expect(saved.defaultPrevented).toBe(false);
    });
  });
});

const record: LeaseTransaction = {
  family_id:'family', version_no:1, record_status:'active', updated_at:'2026-12-15T10:00:00Z',
  id: '1213f3f4-d4b3-4c17-bb84-6c0ad314a36a', company: 'Saved company', new_building: 'Synthetic Tower', floor_info: 'A', floor: '8', area_sqm: 100, face_rent: 300, effective_rent: 200, transaction_year: new Date().getFullYear(), transaction_quarter: `Q${Math.ceil((new Date().getMonth() + 1) / 3)}`, demand_type: '新租', enterprise_type: '民企', industry: '专业服务', sub_industry: '咨询', building_grade: 'A', sub_market: 'CBD', district: '朝阳区', submitter_id: 'synthetic-user', submitter_name: 'Synthetic' };

function revisedRecord(original: LeaseTransaction, patch: Partial<LeaseTransaction>) {
  return { ...original, ...patch, id:'revised', supersedes_id:original.id, version_no:2, updated_at:'2026-12-19T10:00:00Z' };
}

describe('existing record close protection', () => {
  it('protects unsaved edits without offering a draft action for formal records', async () => {
    render(<LeaseTransactionForm isOpen onClose={state.close} onSubmitSuccess={() => {}} userId="synthetic-user" userName="Synthetic" mode="edit" initialData={record} />);
    await waitFor(() => expect(company()).toHaveValue('Saved company'));
    fireEvent.change(company(), { target: { value: 'Edited company' } });
    fireEvent.click(backdrop());
    const confirm = await screen.findByRole('dialog', { name: '未保存的修改' });
    expect(within(confirm).queryByRole('button', { name: '保存草稿并关闭' })).not.toBeInTheDocument();
    fireEvent.click(within(confirm).getByRole('button', { name: '继续编辑' }));
    expect(company()).toHaveValue('Edited company');
    expect(state.update).not.toHaveBeenCalled();
  });
  it('blocks all close paths during a confirmed update and preserves values on failure', async () => {
    let resolve!: (result: { success: boolean; error: string }) => void;
    state.update.mockReturnValue(new Promise((done) => { resolve = done; }));
    render(<LeaseTransactionForm isOpen onClose={state.close} onSubmitSuccess={() => {}} userId="synthetic-user" userName="Synthetic" mode="edit" initialData={record} />);
    await waitFor(() => expect(company()).toHaveValue('Saved company'));
    fireEvent.change(company(), { target: { value: 'Pending company' } });
    fireEvent.click(screen.getByRole('button', { name: '更新记录' }));
    fireEvent.click(await screen.findByRole('button', { name: '保存修改' }));
    await waitFor(() => expect(state.update).toHaveBeenCalledTimes(1));
    fireEvent.click(backdrop());
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(state.close).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: '关闭填报' })).toBeDisabled();
    await act(async () => { resolve({ success: false, error: 'synthetic write failure' }); });
    expect(company()).toHaveValue('Pending company');
    expect(state.close).not.toHaveBeenCalled();
  });
});

describe('existing lease edit payload', () => {
  async function saveRemarks(initialData: LeaseTransaction) {
    state.update.mockImplementationOnce((_id, patch) => ({ success:true, data:revisedRecord(initialData, patch) }));
    fireEvent.change(screen.getByLabelText('备注'), { target: { value: 'Updated note' } });
    fireEvent.click(screen.getByRole('button', { name: '更新记录' }));
    const confirmation = await screen.findByRole('dialog', { name: '确认保存修改？' });
    fireEvent.click(within(confirmation).getByRole('button', { name: '保存修改' }));
    await waitFor(() => expect(state.update).toHaveBeenCalledTimes(1));
    expect(await screen.findByRole('heading', { name: '修改已保存' })).toBeInTheDocument();
  }

  it('保留历史 Q2 并在日期跨季时禁止保存',async()=>{
    vi.useFakeTimers({toFake:['Date']});
    vi.setSystemTime(new Date(2026,11,15));
    try {
      const initialData={...record,transaction_year:2026,transaction_quarter:'Q2',transaction_date:'2026-07-01'};
      render(<LeaseTransactionForm isOpen onClose={state.close} onSubmitSuccess={vi.fn()} userId="synthetic-user" userName="Synthetic" mode="edit" initialData={initialData}/>);
      fireEvent.change(screen.getByLabelText('备注'),{target:{value:'核对'}});
      fireEvent.click(screen.getByRole('button',{name:'更新记录'}));
      await screen.findByText('成交日期须落在所选年份和季度内');
      expect(state.update).not.toHaveBeenCalled();
      fireEvent.change(document.querySelector('input[type=date]')!,{target:{value:'2026-06-30'}});
      await saveRemarks(initialData);
      expect(state.update.mock.calls[0][1]).toMatchObject({transaction_year:2026,transaction_quarter:'Q2',transaction_date:'2026-06-30'});
    } finally { vi.useRealTimers(); }
  });
  it.each([
    {lease_start_month:'2027-01-01',is_lease_start_unknown:false},
    {lease_start_month:null,is_lease_start_unknown:true},
  ])('编辑时防止清空已采集的起租时间 %o', async start => {
    render(<LeaseTransactionForm isOpen onClose={state.close} onSubmitSuccess={() => {}} userId="synthetic-user" userName="Synthetic" mode="edit" initialData={{...record,...start}} />);
    if (start.is_lease_start_unknown) fireEvent.click(screen.getByLabelText('起租时间未知'));
    else {
      expect(document.getElementById('lease_start_month')).toHaveValue('2027-01');
      fireEvent.change(document.getElementById('lease_start_month')!, {target:{value:''}});
    }
    fireEvent.click(screen.getByRole('button', { name: '更新记录' }));
    expect(await screen.findByText('请选择起租年月，或勾选未知')).toBeVisible();
    expect(state.update).not.toHaveBeenCalled();
  });

  it('keeps the exact date when only remarks are edited', async () => {
    const initialData = { ...record, building_grade: '甲级', transaction_date: '2024-03-15', transaction_year: 2024, transaction_quarter: 'Q1', updated_at: '2024-03-16T00:00:00Z' };
    render(<LeaseTransactionForm isOpen onClose={state.close} onSubmitSuccess={() => {}} userId="synthetic-user" userName="Synthetic" mode="edit" initialData={initialData} />);

    await saveRemarks(initialData);
    expect(state.update.mock.calls[0][1]).not.toHaveProperty('industry');
    expect(state.update.mock.calls[0][1]).not.toHaveProperty('sub_industry');

    expect(state.update).toHaveBeenCalledWith(initialData.id, expect.objectContaining({
      transaction_date: '2024-03-15', transaction_year: 2024, transaction_quarter: 'Q1', remarks: 'Updated note',
    }), initialData.submitter_id, initialData.updated_at);
  });

  it('loads and saves low monthly rent in the stored unit', async () => {
    const initialData = { ...record, building_grade: '甲级', face_rent: 20, effective_rent: 15 };
    render(<LeaseTransactionForm isOpen onClose={state.close} onSubmitSuccess={() => {}} userId="synthetic-user" userName="Synthetic" mode="edit" initialData={initialData} />);

    expect(screen.getByLabelText(/表面租金 \(元\/㎡\/月\)/)).toHaveValue(20);
    expect(screen.getByLabelText(/有效租金 \(元\/㎡\/月\)/)).toHaveValue(15);
    await saveRemarks(initialData);

    expect(state.update.mock.calls[0][1]).toMatchObject({ face_rent: 20, effective_rent: 15 });
  });
});


describe('duplicate confirmation preserves validated values', () => {
  it('shows an unavailable duplicate check and still saves the reviewed edit', async () => {
    state.duplicate.mockResolvedValueOnce({ hasDuplicate: false, duplicates: [], unavailable: true });
    state.update.mockImplementationOnce((_id, patch) => ({ success:true, data:revisedRecord(record, patch) }));
    render(<LeaseTransactionForm isOpen onClose={state.close} onSubmitSuccess={vi.fn()}
      userId="synthetic-user" userName="Synthetic" mode="edit" initialData={record} />);
    fireEvent.change(company(), { target: { value: 'Reviewed company' } });
    fireEvent.click(screen.getByRole('button', { name: '更新记录' }));
    const confirmation = within(await screen.findByRole('dialog', { name: '确认保存修改？' }));
    expect(confirmation.getByRole('status')).toHaveTextContent('查重服务暂不可用，可直接核对后提交');
    fireEvent.click(confirmation.getByRole('button', { name: '保存修改' }));
    expect(await screen.findByRole('heading', { name: '修改已保存' })).toBeVisible();
    expect(state.update).toHaveBeenCalledTimes(1);
  });

  it('keeps cleared optional numbers null after duplicate and edit confirmation', async () => {
    state.duplicate.mockResolvedValue({ hasDuplicate: true, duplicates: [{...record,reasons:['相邻季度','面积接近']}] });
    state.update.mockResolvedValue({ success: false, error: 'synthetic persistence stop' });
    render(<LeaseTransactionForm isOpen onClose={state.close} onSubmitSuccess={() => {}} userId="synthetic-user" userName="Synthetic" mode="edit" initialData={{ ...record, lease_term_months: 3, fit_out_months: 2, rent_free_months: 1 }} />);
    await waitFor(() => expect(company()).toHaveValue('Saved company'));
    for (const label of ['租期 (月)', '装修期 (月)', '免租期 (月)']) fireEvent.change(screen.getByLabelText(label), { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: '更新记录' }));
    expect(await screen.findByText('本次填写')).toBeVisible();
    expect(screen.getByText('已有相似成交')).toBeVisible();
    expect(screen.getByText('相邻季度 · 面积接近')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: '仍要继续提交' }));
    fireEvent.click(await screen.findByRole('button', { name: '保存修改' }));
    await waitFor(() => expect(state.update).toHaveBeenCalledTimes(1));
    expect(state.update.mock.calls[0][1]).toEqual(expect.objectContaining({ lease_term_months: null, fit_out_months: null, rent_free_months: null }));
  });
});

describe('新增成交的企业联想与近期成交', () => {
  it('keeps the same input, focus and caret across results and chooses a company without overwriting other fields', async () => {
    state.companySearch.mockImplementation(async (query: string) => ({
      suggestions: query === 'A' || query === 'Acme' ? [{ company: 'Acme 研究' }] : [],
      hasRecentDeals: query === 'Acme 研究',
    }));
    state.companyDeals.mockResolvedValue({ records: [{
      read_id: 'live:synthetic', record_source: 'live', new_building: '演示办公中心',
      demand_type: '扩租', area_sqm: 1234.5, effective_rent: 138.25,
      transaction_date: '2026-10-15', transaction_year: 2026, transaction_quarter: 'Q4',
    }] });
    openForm(); await ready();
    const user = userEvent.setup();
    const input = screen.getByRole<HTMLInputElement>('combobox', { name: '企业名称' });
    await user.type(screen.getByLabelText('疑似企业全称'), '原有待核名称');
    await user.click(input);
    await user.keyboard('A');
    expect(input).toHaveFocus();
    await screen.findByRole('option', { name: 'Acme 研究' });
    expect(input).toHaveFocus();
    expect(input.selectionStart).toBe(1);
    await user.keyboard('cXe{ArrowLeft}{Backspace}m');
    expect(input).toHaveValue('Acme');
    expect(input.selectionStart).toBe(3);
    await screen.findByRole('option', { name: 'Acme 研究' });
    expect(company()).toBe(input);
    expect(input).toHaveFocus();
    expect(input.selectionStart).toBe(3);
    expect(screen.queryByRole('button', { name: '查看近期成交' })).not.toBeInTheDocument();
    await user.keyboard('{ArrowDown}{Enter}');
    expect(input).toHaveValue('Acme 研究');
    expect(input).toHaveFocus();
    expect(screen.queryByRole('listbox', { name: '已有成交企业' })).not.toBeInTheDocument();
    const history = await screen.findByRole('button', { name: '查看近期成交' });
    expect(history).toHaveAttribute('aria-expanded', 'false');
    expect(state.companyDeals).not.toHaveBeenCalled();
    await user.tab();
    expect(history).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(await screen.findByText('演示办公中心')).toBeVisible();
    expect(screen.getByText(/2026-10-15/)).toBeVisible();
    expect(screen.getByText(/1,234.5 ㎡.*138.3 元/)).toBeVisible();
    await user.keyboard('{Escape}');
    expect(history).toHaveFocus();
    expect(history).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('dialog', { name: '未保存的修改' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '保存草稿' }));
    await waitFor(() => expect(state.save).toHaveBeenCalled());
    expect(state.save.mock.calls[0][2].values).toMatchObject({ company: 'Acme 研究', suspected_company_fullname: '原有待核名称' });
  });

  it('ignores delayed results and IME composition, then keeps unmatched and failed searches fillable', async () => {
    let resolveOld!: (value: LeaseCompanyLookupResult) => void;
    state.companySearch.mockImplementation((query: string) => {
      if (query === 'A') return new Promise((resolve) => { resolveOld = resolve; });
      if (query === '新企业') return Promise.reject(new Error('offline'));
      return Promise.resolve({ suggestions: [], hasRecentDeals: false });
    });
    openForm(); await ready();
    const user = userEvent.setup();
    const input = screen.getByRole<HTMLInputElement>('combobox', { name: '企业名称' });
    await user.click(input);
    await user.keyboard('A');
    await waitFor(() => expect(state.companySearch).toHaveBeenCalledWith('A', expect.any(AbortSignal)));
    await user.keyboard('B');
    expect(await screen.findByText('未找到匹配企业，可继续手动填写')).toBeVisible();
    await act(async () => resolveOld({ suggestions: [{ company: '过期候选' }], hasRecentDeals: true }));
    expect(screen.queryByText('过期候选')).not.toBeInTheDocument();
    expect(state.companySearch.mock.calls[0][1].aborted).toBe(true);
    expect(input).toHaveFocus();

    fireEvent.compositionStart(input);
    await user.clear(input);
    await user.keyboard('xin');
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 300)); });
    expect(state.companySearch).toHaveBeenCalledTimes(2);
    fireEvent.keyDown(input, { key: 'Enter', isComposing: true, keyCode: 229 });
    await user.clear(input);
    await user.keyboard('新');
    fireEvent.compositionEnd(input, { data: '新' });
    expect(input).toHaveFocus();
    expect(input).toHaveValue('新');
    await user.keyboard('企业');
    expect(input).toHaveValue('新企业');
    expect(await screen.findByText('暂时无法联想，可继续手动填写')).toBeVisible();
    expect(input).toHaveFocus();
    expect(input.selectionStart).toBe(3);
    expect(screen.queryByRole('button', { name: '查看近期成交' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '保存草稿' }));
    await waitFor(() => expect(state.save).toHaveBeenCalled());
    expect(state.save.mock.calls[0][2].values.company).toBe('新企业');
  });

  it('offers history for an exact typed name without a selection and retries a failed read without clearing the name', async () => {
    state.companySearch.mockImplementation(async (query: string) => ({
      suggestions: [],
      hasRecentDeals: query === '手填企业',
    }));
    state.companyDeals.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({ records: [] });
    openForm(); await ready();
    const input = screen.getByRole('combobox', { name: '企业名称' });
    fireEvent.change(input, { target: { value: '手填企业' } });
    const button = await screen.findByRole('button', { name: '查看近期成交' });
    expect(state.companyDeals).not.toHaveBeenCalled();
    fireEvent.click(button);
    expect(await screen.findByText('暂时无法读取成交。')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: '重试' }));
    expect(await screen.findByText('暂无可查看的成交。')).toBeVisible();
    expect(input).toHaveValue('手填企业');
    fireEvent.change(input, { target: { value: '另一家企业' } });
    expect(screen.queryByRole('region', { name: '近期成交' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '查看近期成交' })).not.toBeInTheDocument();
  });

  // The registered case name identifies the original timing scenario. It now guards against automatic paid requests.
  it('waits for settled input before a silent assessment and cancels it on continued editing', async () => {
    state.companySearch.mockResolvedValue({ suggestions: [{ company: '样本证券' }], hasRecentDeals: false, canAssessSimilar: true });
    openForm(); await ready();
    const input = screen.getByRole<HTMLInputElement>('combobox', { name: '企业名称' });
    vi.useFakeTimers();
    try {
      act(() => input.focus());
      fireEvent.change(input, { target: { value: '样本' } });
      await act(async () => { await vi.advanceTimersByTimeAsync(280); });
      expect(screen.getByRole('option', { name: '样本证券' })).toBeVisible();
      await act(async () => { await vi.advanceTimersByTimeAsync(800); });
      expect(state.companyAssessment).not.toHaveBeenCalled();
      fireEvent.change(input, { target: { value: '样本证券' } });
      input.setSelectionRange(3, 3);
      await act(async () => { await vi.advanceTimersByTimeAsync(280); });
      await act(async () => { await vi.advanceTimersByTimeAsync(900); });
      expect(state.companyAssessment).not.toHaveBeenCalled();
      expect(state.companySearch).toHaveBeenCalledTimes(2); // No polling or hidden refresh.
      expect(input).toHaveFocus();
      expect(input.selectionStart).toBe(3);
      expect(screen.queryByText(/可能是.*企业/)).not.toBeInTheDocument();
    } finally { vi.useRealTimers(); }
  });

  it('distinguishes both relation labels and loads recent deals only for the explicitly selected name', async () => {
    const selected = '样本证券股份有限公司';
    state.companySearch.mockImplementation(async (query: string) => query === '样本' ? {
      suggestions: [{ company: selected, relation: 'same_company' }, { company: '样本银行股份有限公司', relation: 'related_company' }],
      hasRecentDeals: false, canAssessSimilar: true,
    } : { suggestions: [{ company: selected }], hasRecentDeals: true });
    openForm(); await ready();
    const user = userEvent.setup();
    const input = screen.getByRole<HTMLInputElement>('combobox', { name: '企业名称' });
    await user.type(input, '样本');
    expect(await screen.findByRole('option', { name: /样本证券股份有限公司.*可能是同一家企业/ })).toBeVisible();
    expect(screen.getByRole('option', { name: /样本银行股份有限公司.*可能是关联企业/ })).toBeVisible();
    expect(input).toHaveValue('样本');
    expect(input).toHaveFocus();
    expect(state.companyDeals).not.toHaveBeenCalled();
    await user.keyboard('{ArrowDown}{Enter}');
    expect(input).toHaveValue(selected);
    await user.click(await screen.findByRole('button', { name: '查看近期成交' }));
    expect(state.companyDeals).toHaveBeenCalledExactlyOnceWith(selected, expect.any(AbortSignal));
    expect(state.companyAssessment).not.toHaveBeenCalled();
  });
});

async function enterNewLease(name: string) {
  fireEvent.change(company(), { target: { value: name } });
  const choose = (input: HTMLElement, value: string) => {
    act(() => input.focus());
    fireEvent.change(input, { target: { value } });
    fireEvent.click(screen.getByRole('option', { name: value }));
  };
  choose(screen.getByRole('combobox', { name: /企业类型/ }), '民企');
  choose(screen.getByRole('combobox', { name: /需求类型/ }), '新租');
  choose(screen.getByPlaceholderText('搜索楼宇名称…'), 'Synthetic Tower');
  for (const [field, value] of Object.entries({ floor_info: 'A', floor: '8', area_sqm: '100', face_rent: '300',
    effective_rent: '200', lease_start_month: '2027-01' })) {
    fireEvent.change(document.getElementById(field)!, { target: { value } });
  }
  fireEvent.click(screen.getByRole('button', { name: '提交记录' }));
}

it.each(['legacy', 'unavailable-cloud'] as const)('连续新增成交 %s 必须更换回执编号，不等待失效的草稿保存', async variant => {
  const ws = variant === 'legacy' ? undefined : formHarness();
  try {
    if (ws) {
      ws.request.mockImplementation(() => new Promise(() => {}));
      vi.stubGlobal('indexedDB', undefined);
    }
    const owner = ws?.owner ?? 'synthetic-user';
    const refresh = vi.fn(() => { throw new Error('页面刷新失败'); });
    render(<LeaseTransactionForm isOpen onClose={state.close} onSubmitSuccess={refresh} userId={owner} userName="Synthetic" />);
    if (!ws) await ready();
    for (const name of ['第一笔租赁', '第二笔租赁']) {
      state.submit.mockResolvedValueOnce({ success: true, data: { ...record, id: crypto.randomUUID(), company: name } });
      await enterNewLease(name);
      expect(await screen.findByRole('heading', { name: '成交已提交' }, { timeout: 3500 })).toBeVisible();
      fireEvent.click(screen.getByRole('button', { name: '继续新增' }));
      await waitFor(() => expect(company()).toHaveValue(''));
    }
    expect(refresh).toHaveBeenCalledTimes(2);
    expect(state.submit).toHaveBeenCalledTimes(2);
    const intents = state.submit.mock.calls.map(([, revision, fallback]) => revision ?? fallback);
    for (const intent of intents) expect(intent).toMatchObject({ owner_id: owner, draft_id: expect.stringMatching(/^new:/) });
    expect(intents[0].draft_id).not.toBe(intents[1].draft_id);
    expect(state.restore).toHaveBeenCalledTimes(1);
  } finally { cleanup(); ws?.restore(); }
}, 12000);

it.each(['duplicate', 'receipt'] as const)('切换账号后晚到的 %s 不得发起写入、清除旧副本或通知新用户', async stage => {
  const check = Promise.withResolvers<{hasDuplicate: boolean; duplicates: never[]}>();
  const submit = Promise.withResolvers<{success: boolean; data: LeaseTransaction}>();
  const refreshed = vi.fn();
  if (stage === 'duplicate') state.duplicate.mockReturnValueOnce(check.promise);
  else state.submit.mockReturnValueOnce(submit.promise);
  const form = (userId: string) => <LeaseTransactionForm isOpen onClose={state.close} onSubmitSuccess={refreshed} userId={userId} userName="Synthetic" />;
  const view = render(form('synthetic-user'));
  await ready();
  await enterNewLease('原账号租赁');
  await waitFor(() => expect(stage === 'duplicate' ? state.duplicate : state.submit).toHaveBeenCalledOnce());
  const key = 'lease-transaction:recovery:synthetic-user';
  const retained = sessionStorage.getItem(key);
  expect(retained).toContain('原账号租赁');
  view.rerender(form('second-user'));
  await ready();
  fireEvent.change(company(), { target: { value: '当前输入' } });
  await act(async () => {
    check.resolve({ hasDuplicate: false, duplicates: [] });
    submit.resolve({ success: true, data: record });
  });
  expect(state.submit).toHaveBeenCalledTimes(stage === 'duplicate' ? 0 : 1);
  expect(state.remove).not.toHaveBeenCalled();
  expect(refreshed).not.toHaveBeenCalled();
  expect(company()).toHaveValue('当前输入');
  expect(sessionStorage.getItem(key)).toBe(retained);
});

it('starts a clean transaction after submitting daily rents and an unknown floor', async () => {
  const { mapLeaseRecordToFormDefaults } = await import('../leaseEntryModel');
  state.restore.mockResolvedValueOnce({ updatedAt: '2026-10-25', draft: {
    values: { ...mapLeaseRecordToFormDefaults({ ...record, floor: '未知', face_rent: 5, effective_rent: 4 }), industry: '旧行业', sub_industry: '旧分类' },
    ui: {
      faceRentUnit: 'daily', effectiveRentUnit: 'daily', floorUnknown: true, floorInfoUnknown: false,
      oldAddressUnknown: false, oldSubmarketUnknown: false, oldDistrictUnknown: false, oldGradeUnknown: false,
      isCustomSubIndustry: false, customSubIndustryText: '', isOnBehalf: false, behalfUserId: '',
      manualBuilding: false, manualOldBuilding: false, buildingLocked: true, oldBuildingLocked: false,
    },
  } });
  const check = Promise.withResolvers<{hasDuplicate: boolean; duplicates: never[]}>();
  const submit = Promise.withResolvers<{success: boolean; data: LeaseTransaction}>();
  state.duplicate.mockReturnValueOnce(check.promise);
  state.submit.mockReturnValueOnce(submit.promise);
  openForm(); await ready();
  expect(document.getElementById('floor')).toBeDisabled();
  fireEvent.change(company(), { target: { value: '提交后清理' } });
  fireEvent.click(screen.getByRole('button', { name: '提交记录' }));
  expect(await screen.findByText('请选择起租年月，或勾选未知')).toBeVisible();
  fireEvent.change(document.getElementById('lease_start_month')!, {target: {value: '2027-01'}});
  fireEvent.click(screen.getByRole('button', { name: '提交记录' }));
  expect(await screen.findByText('正在检查重复记录')).toBeVisible();
  expect(company()).toBeDisabled();
  expect(document.getElementById('remarks')).toBeDisabled();
  expect(screen.queryByText('正在保存云端草稿')).toBeNull();
  await act(async () => check.resolve({hasDuplicate:false, duplicates:[]}));
  expect(await screen.findByText('正在提交…')).toBeVisible();
  expect(screen.queryByText('正在检查重复记录')).toBeNull();
  expect(state.submit.mock.calls[0][0]).toMatchObject({industry: null, sub_industry: null, lease_start_month: '2027-01-01', is_lease_start_unknown: false});
  await act(async () => submit.resolve({success:true, data:record}));
  expect(await screen.findByRole('heading', { name: '成交已提交' })).toBeInTheDocument();
  fireEvent.click(await screen.findByRole('button', { name: '继续新增' }));
  expect(state.remove).toHaveBeenCalledWith('synthetic-user', '2026-10-25');
  expect(window.sessionStorage.getItem('lease-transaction:recovery:synthetic-user')).toBeNull();
  expect(screen.getByLabelText(/表面租金.*月/)).toHaveValue(null);
  expect(screen.getByLabelText(/有效租金.*月/)).toHaveValue(null);
  expect(document.getElementById('floor')).toBeEnabled();
  expect(company()).toHaveValue('');
  expect(state.restore).toHaveBeenCalledTimes(1);
});

it('keeps the pasted message focused and preserves its selection when a corrected company match replaces a stale lookup', async () => {
  const user = userEvent.setup();
  let resolveOld!: (result: LeaseCompanyLookupResult) => void;
  let resolveNew!: (result: LeaseCompanyLookupResult) => void;
  state.companySearch
    .mockImplementationOnce(() => new Promise<LeaseCompanyLookupResult>(resolve => { resolveOld = resolve; }))
    .mockImplementationOnce(() => new Promise<LeaseCompanyLookupResult>(resolve => { resolveNew = resolve; }));

  openForm(); await ready();
  expect(screen.getByText('AI 成交识别').closest('button')).toHaveAttribute('aria-expanded', 'true');
  const message = screen.getByRole<HTMLTextAreaElement>('textbox', { name: '粘贴一条消息或一行成交数据，可附表头' });
  await user.click(message);
  await user.paste('企业：青岸科技；面积：1200㎡');
  const recognize = () => screen.getByRole('button', { name: '开始识别' });
  await user.click(recognize());
  expect(state.companySearch).toHaveBeenLastCalledWith('青岸科技', expect.any(AbortSignal));
  const firstSignal = state.companySearch.mock.lastCall![1] as AbortSignal;

  await user.click(message);
  message.setSelectionRange(4, 4);
  await user.keyboard('云');
  expect(message).toHaveFocus();
  expect(message.selectionStart).toBe(5);
  expect(firstSignal.aborted).toBe(true);
  await user.keyboard('海');
  expect(message).toHaveValue('企业：青云海岸科技；面积：1200㎡');
  expect(message.selectionStart).toBe(6);

  await user.click(recognize());
  expect(state.companySearch).toHaveBeenLastCalledWith('青云海岸科技', expect.any(AbortSignal));
  await user.click(message);
  message.setSelectionRange(4, 6);
  await act(async () => resolveNew({ suggestions: [{ company: '青云海岸科技有限公司', matchedFullName: '青云海岸科技' }], hasRecentDeals: false }));
  const review = screen.getByRole('group', { name: '核对后填入' });
  expect(within(review).getByRole('checkbox', { name: /青云海岸科技有限公司/ })).toBeChecked();
  await act(async () => resolveOld({ suggestions: [{ company: '旧匹配企业', matchedFullName: '青岸科技' }], hasRecentDeals: false }));
  expect(screen.getByRole('textbox', { name: '粘贴一条消息或一行成交数据，可附表头' })).toBe(message);
  expect(message).toHaveFocus();
  expect([message.selectionStart, message.selectionEnd]).toEqual([4, 6]);
  expect(screen.queryByText('旧匹配企业')).not.toBeInTheDocument();

  await user.click(screen.getByRole('button', { name: /填入所选/ }));
  expect(company()).toHaveValue('青云海岸科技有限公司');
  expect(document.getElementById('area_sqm')).toHaveValue(1200);
  expect(state.submit).not.toHaveBeenCalled();
});

it('shows paste differences and writes only selected values with their original rent unit', async () => {
  openForm(); await ready();
  fireEvent.change(company(), { target: { value: '保留原企业' } });
  fireEvent.change(screen.getByLabelText('粘贴一条消息或一行成交数据，可附表头'), { target: { value: '企业：来稿企业；楼宇：Synthetic Tower；面积：1,200㎡；有效租金：5 元/㎡/日' } });
  fireEvent.click(screen.getByRole('button', { name: '开始识别' }));
  const review = await screen.findByRole('group', { name: '核对后填入' });
  expect(within(review).getByRole('checkbox', { name: /保留原企业/ })).not.toBeChecked();
  expect(document.getElementById('company')).toHaveValue('保留原企业');
  fireEvent.click(screen.getByRole('button', { name: /填入所选/ }));
  expect(document.getElementById('company')).toHaveValue('保留原企业');
  expect(document.getElementById('area_sqm')).toHaveValue(1200);
  expect(document.getElementById('effective_rent')).toHaveValue(5);
  expect(document.getElementById('effective_rent')?.closest('div')?.textContent).toContain('天');
  expect(state.submit).not.toHaveBeenCalled();
});

it('restores only locally edited fields for the same record and account; discarding clears its route', async () => {
  const { shareDestination } = await import('@/src/app/login/shareDestination');
  const edit = (item: LeaseTransaction, id = 'synthetic-user') => <LeaseTransactionForm isOpen onClose={state.close} onSubmitSuccess={() => {}} userId={id} userName="Synthetic" mode="edit" initialData={item} />;
  const form = render(edit(record));
  await waitFor(() => expect(company()).toHaveValue('Saved company'));
  fireEvent.change(company(), { target: { value: '本机改名' } });
  expect(shareDestination('/', '', 'synthetic-user')).toBe('/lease-submission');
  expect(shareDestination('/', '', 'other')).toBe('/');
  form.unmount();
  const other = render(edit(record, 'other'));
  await waitFor(() => expect(company()).toHaveValue('Saved company'));
  other.rerender(edit({ ...record, id: 'other-record' }));
  await waitFor(() => expect(company()).toHaveValue('Saved company'));
  other.rerender(edit({ ...record, area_sqm: 330 }));
  await waitFor(() => expect(company()).toHaveValue('本机改名'));
  expect(document.getElementById('area_sqm')).toHaveValue(330);
  fireEvent.click(backdrop());
  fireEvent.click(await screen.findByRole('button', { name: '放弃修改并关闭' }));
  expect(shareDestination('/', '', 'synthetic-user')).toBe('/');
});

it.each([
  {year:2055,quarter:'Q1',id:'transaction_year'},
  {year:2020,quarter:'unknown',id:'transaction_quarter'},
])('focuses the actual invalid period input $id after submission', async ({year,quarter,id}) => {
  render(<LeaseTransactionForm isOpen onClose={state.close} onSubmitSuccess={vi.fn()} userId="synthetic-user" userName="Synthetic" mode="edit" initialData={{ ...record, transaction_year:year, transaction_quarter:quarter }} />);
  await waitFor(()=>expect(company()).toHaveValue('Saved company'));
  fireEvent.click(screen.getByRole('button',{name:'更新记录'}));
  const input = document.getElementById(id)!;
  await waitFor(()=>expect(input).toHaveFocus());
  expect(input).toHaveAttribute('aria-invalid','true');
  expect(input).toHaveAttribute('aria-describedby',id+'-error');
});

it('recovers an unreviewed pasted message only for its operator, before any field is applied', async () => {
  openForm(); await ready();
  const label = '粘贴一条消息或一行成交数据，可附表头';
  fireEvent.change(screen.getByLabelText(label), {target:{value:'企业：尚未核对'}});
  cleanup(); openForm(); await ready();
  expect(screen.getByLabelText(label)).toHaveValue('企业：尚未核对');
  expect(screen.getByText('AI 成交识别').closest('button')).toHaveAttribute('aria-expanded','true');
  expect(document.getElementById('company')).toHaveValue('');
  fireEvent.click(backdrop());
  fireEvent.click(await screen.findByRole('button',{name:'放弃修改并关闭'}));
  cleanup(); openForm(); await ready();
  expect(screen.getByLabelText(label)).toHaveValue('');
});

it('requires a fresh decision if a selected pasted field changed after preview', async () => {
  openForm(); await ready();
  fireEvent.change(screen.getByLabelText('粘贴一条消息或一行成交数据，可附表头'), { target: { value: '面积：1200㎡' } });
  fireEvent.click(screen.getByRole('button', { name: '开始识别' }));
  const apply = await screen.findByRole('button', { name: /填入所选/ });
  const area = document.getElementById('area_sqm')!;
  fireEvent.change(area, {target:{value:'1500'}});
  fireEvent.click(apply);
  expect(area).toHaveValue(1500);
  expect(screen.getByText('成交面积刚在表单内修改，请重新核对。')).toBeVisible();
  expect(apply).toBeDisabled();
});

it('requires confirmation after editing an uncertain daily price and honours the explicit company override', async () => {
  openForm(); await ready();
  fireEvent.change(company(), { target: { value: '原企业' } });
  fireEvent.change(screen.getByLabelText('粘贴一条消息或一行成交数据，可附表头'), { target: { value: '企业：来稿企业；一天八块五' } });
  fireEvent.click(screen.getByRole('button', { name: '开始识别' }));
  const review = within(await screen.findByRole('group', { name: '核对后填入' }));
  expect(screen.getByRole('button', { name: /填入所选/ })).toBeDisabled();
  fireEvent.click(review.getByText('覆盖'));
  fireEvent.click(review.getByText('保留'));
  expect(screen.getByRole('button', { name: /填入所选/ })).toBeDisabled();
  fireEvent.click(review.getByText('覆盖'));
  fireEvent.click(review.getAllByText('修改')[1]);
  fireEvent.change(review.getByRole('spinbutton', { name: '表面租金' }), { target: { value: '8.6' } });
  fireEvent.click(review.getByText('确认采用'));
  fireEvent.click(screen.getByRole('button', { name: '填入所选 2 项' }));
  expect(company()).toHaveValue('来稿企业');
  expect(document.getElementById('face_rent')).toHaveValue(8.6);
  expect(document.getElementById('face_rent')?.closest('div')?.textContent).toContain('天');
  expect(state.submit).not.toHaveBeenCalled();
});

describe('独立成交草稿', () => {
  let workspace: ReturnType<typeof formHarness>;
  beforeEach(() => { workspace = formHarness(); });
  afterEach(() => workspace.restore());

  const open = (initialData?: LeaseTransaction) => render(<LeaseTransactionForm isOpen
    onClose={state.close} onSubmitSuccess={() => {}} userId={workspace.owner} userName="示例"
    mode={initialData ? 'edit' : 'create'} initialData={initialData} />);
  const saved = async () => screen.findByText(/已保存到云端/, {}, { timeout: 4000 });

  describe.each(['editor', 'admin'])('%s 编辑成交并处理草稿', role => {
    it.each(['旧记录', '起租月不符', '完全匹配'])('%s', async scenario => {
      const original = { ...record, submitter_id:role === 'admin' ? 'other' : workspace.owner,
        lease_start_month:'2027-01-01', is_lease_start_unknown:false };
      const { updateTransaction } = await vi.importActual<typeof import('@/src/services/leaseTransactionSubmitService')>(
        '@/src/services/leaseTransactionSubmitService');
      state.update.mockImplementationOnce(updateTransaction);
      transport.getSession.mockResolvedValueOnce({data:{session:{user:{id:workspace.owner}}}});
      const query = (data:unknown) => ({select:()=>({eq:()=>({single:async()=>({data,error:null})})})});
      const building = {eq:()=>building, limit:()=>building, maybeSingle:async()=>({data:null})};
      transport.from.mockImplementation((table:string) => table === 'buildings'
        ? {select:()=>({ilike:()=>building})} : query(table === 'user_roles' ? {role} : original));
      const reply = (patch:Partial<LeaseTransaction>) => scenario === '旧记录' ? original : {
        ...revisedRecord(original, patch),
        ...(scenario === '起租月不符' && {lease_start_month:original.lease_start_month}),
      };
      transport.admin.mockImplementation((_path, request) => reply(request.p_patch));
      transport.rpc.mockImplementation((_name, request) => ({data:reply(request.p_patch),error:null}));
      const success = vi.fn();
      render(<LeaseTransactionForm isOpen onClose={state.close} onSubmitSuccess={success}
        userId={workspace.owner} userName="示例" mode="edit" initialData={original} />);
      await waitFor(() => expect(company()).toHaveValue(original.company));
      const month = document.getElementById('lease_start_month')!;
      fireEvent.change(month, {target:{value:'2027-02'}});
      await saved();
      fireEvent.click(screen.getByRole('button', {name:'更新记录'}));
      fireEvent.click(await screen.findByRole('button', {name:'保存修改'}));
      await waitFor(() => expect(role === 'admin' ? transport.admin : transport.rpc).toHaveBeenCalledOnce());
      if (scenario === '完全匹配') {
        expect(await screen.findByRole('heading', {name:'修改已保存'})).toBeVisible();
        expect(success).toHaveBeenCalledOnce();
        await waitFor(() => expect(workspace.first().status).toBe('archived'));
      } else {
        expect(await screen.findByText(/未能确认本次修改/)).toBeVisible();
        expect(month).toHaveValue('2027-02');
        expect(screen.getByRole('button', {name:'重试'})).toBeEnabled();
        expect(success).not.toHaveBeenCalled();
        expect(workspace.actions.some(({action}) => action === 'archive')).toBe(false);
        expect(workspace.first()).toMatchObject({status:'active',data:{form:{values:{lease_start_month:'2027-02'}}}});
      }
    });
  });

  it('恢复代报后等人员编号和姓名匹配才允许提交，不回退成操作者姓名', async () => {
    const { mapLeaseRecordToFormDefaults } = await import('../leaseEntryModel');
    const list = Promise.withResolvers<{ user_id: string; name: string }[]>();
    brokers.mockReturnValueOnce(list.promise);
    state.restore.mockResolvedValueOnce({ updatedAt: '2026-12-16', draft: {
      version: 1, values: mapLeaseRecordToFormDefaults({...record, is_lease_start_unknown:true}),
      ui: {
        faceRentUnit: 'monthly', effectiveRentUnit: 'monthly', floorUnknown: false, floorInfoUnknown: false,
        oldAddressUnknown: false, oldSubmarketUnknown: false, oldDistrictUnknown: false, oldGradeUnknown: false,
        isCustomSubIndustry: false, customSubIndustryText: '', isOnBehalf: true, behalfUserId: 'recipient',
        manualBuilding: false, manualOldBuilding: false, buildingLocked: true, oldBuildingLocked: false,
      },
    } });
    state.submit.mockResolvedValueOnce({success:true,data:record});
    open();
    fireEvent.click(await screen.findByRole('button', { name: '草稿管理' }));
    fireEvent.click(await screen.findByRole('button', { name: '载入旧版草稿' }));
    await saved();
    fireEvent.click(screen.getByRole('button', { name: '提交记录' }));
    expect(await screen.findByText(/尚未核实被代报人/)).toBeInTheDocument();
    expect(state.submit).not.toHaveBeenCalled();
    expect(state.duplicate).not.toHaveBeenCalled();
    await act(async () => list.resolve([{ user_id: 'recipient', name: '被代报人乙' }]));
    fireEvent.click(screen.getByRole('button', { name: '提交记录' }));
    await waitFor(() => expect(state.submit).toHaveBeenCalledWith(
      expect.objectContaining({ lease_start_month:null, is_lease_start_unknown:true, submitter_id: 'recipient', submitter_name: '被代报人乙' }),
      expect.objectContaining({ id: workspace.first().id, owner_id: workspace.owner, draft_id: workspace.first().draft_id }),
    ));
    expect(await screen.findByRole('heading', { name: '成交已提交' })).toBeInTheDocument();
    expect(state.remove).not.toHaveBeenCalled();
  });

  it('两笔新建独立保存，旧版单份只能主动载入，不会被清理或覆盖', async () => {
    const { mapLeaseRecordToFormDefaults } = await import('../leaseEntryModel');
    state.restore.mockResolvedValueOnce({ updatedAt: '2026-12-16', draft: {
      version: 1, values: mapLeaseRecordToFormDefaults({ ...record, company: '较早的记录' }),
      ui: {
        faceRentUnit: 'monthly', effectiveRentUnit: 'monthly', floorUnknown: false, floorInfoUnknown: false,
        oldAddressUnknown: false, oldSubmarketUnknown: false, oldDistrictUnknown: false, oldGradeUnknown: false,
        isCustomSubIndustry: false, customSubIndustryText: '', isOnBehalf: false, behalfUserId: '',
        manualBuilding: false, manualOldBuilding: false, buildingLocked: true, oldBuildingLocked: false,
      },
    } });
    open();
    fireEvent.click(await screen.findByRole('button', { name: '草稿管理' }));
    fireEvent.click(await screen.findByRole('button', { name: '载入旧版草稿' }));
    expect(company()).toHaveValue('较早的记录');
    await saved();
    fireEvent.click(screen.getByRole('button', { name: '另开一笔' }));
    await waitFor(() => expect(company()).toHaveValue(''));
    fireEvent.change(company(), { target: { value: '另一笔租赁' } });
    await saved();
    expect(workspace.saved()).toHaveLength(2);
    expect(workspace.saved().map(doc => doc.draft_id)).toEqual([expect.stringMatching(/^new:/), expect.stringMatching(/^new:/)]);
    expect(workspace.saved()[0].draft_id).not.toBe(workspace.saved()[1].draft_id);
    expect(workspace.saved().map(doc => doc.data.form)).toMatchObject([
      { values: { company: '较早的记录' } }, { values: { company: '另一笔租赁' } },
    ]);
    expect(state.save).not.toHaveBeenCalled();
    expect(state.remove).not.toHaveBeenCalled();
    expect(state.submit).not.toHaveBeenCalled();
  });

  it.each([true,false])('采用手录楼宇，同名保留属性、异名清空并提醒 same=%s',async same=>{
    const original = { ...record, new_building:'远山大厦', is_manual_building:true };
    open(original);
    await waitFor(()=>expect(company()).toHaveValue(original.company));
    const name = same ? original.new_building : '天海大厦';
    const group = await recognizePaste('楼宇：'+name);
    expect(Boolean(group.queryByText(/清空原子市场/))).toBe(!same);
    fireEvent.click(group.getByRole('checkbox'));
    fireEvent.click(screen.getByRole('button',{name:'填入所选 1 项'}));
    expect(document.getElementById('new_building')).toHaveValue(name);
    expect(document.getElementById('district')).toHaveValue(same?'朝阳区':'');
    for (const value of ['CBD','甲级']) expect(Boolean(screen.queryByDisplayValue(value))).toBe(same);
  });

  it.each(['正常','非数组','空元素','名称异常'])('恢复楼宇候选草稿 %s',async scenario=>{
    const original = {...record,updated_at:'2026-12-18T12:00:00Z'};
    const first = open(original);
    await waitFor(()=>expect(company()).toHaveValue(original.company));
    const text = '楼宇：远山大厦';
    await recognizePaste(text);
    await saved();
    first.unmount();
    const form = workspace.first().data.form as {review:{review:{values:{candidates?:unknown}[]}}};
    form.review.review.values[0].candidates = scenario==='正常' ? buildings.map(({id,name})=>({id,name}))
      : scenario==='非数组' ? '坏数据' : scenario==='空元素' ? [null,null] : [{id:'a',name:{}},{id:'b',name:3}];
    const { formDraft } = await import('@/src/lib/drafts/registry');
    workspace.seed(formDraft('leaseEdit','restored-test'), form);
    open({...original,id:'restored-test'});
    fireEvent.click(await screen.findByRole('button',{name:'继续编辑'}));
    if (scenario==='正常') {
      const group = within(await screen.findByRole('group',{name:'核对后填入'}));
      fireEvent.click(group.getByRole('button',{name:'Remote Plaza'}));
      fireEvent.click(group.getByRole('checkbox'));
      fireEvent.click(screen.getByRole('button',{name:'填入所选 1 项'}));
      expect(document.getElementById('district')).toHaveValue('西城区');
    } else {
      expect(await screen.findByDisplayValue(text)).toBeVisible();
      expect(screen.queryByRole('group',{name:'核对后填入'})).toBeNull();
    }
  });

  it('编辑自动保存工商查询、原始粘贴和基准，恢复时只覆盖改过的字段并拦截过期提交', async () => {
    const original = { ...record, id: 'deal-a', updated_at: '2026-12-18T12:00:00Z' };
    const first = open(original);
    await waitFor(() => expect(company()).toHaveValue(original.company));
    fireEvent.change(company(), { target: { value: '编辑待核对企业' } });
    const registry = screen.getByLabelText('疑似企业全称');
    fireEvent.change(registry, { target: { value: '测试样本企业' } });
    const paste = '企业名称及面积待核对，约 1500 平。';
    fireEvent.change(screen.getByLabelText('粘贴一条消息或一行成交数据，可附表头'), { target: { value: paste } });
    await saved();
    expect(workspace.first()).toMatchObject({
      module: 'lease-submission', draft_id: 'edit:deal-a', status: 'active',
      data: { form: { values: { company: '编辑待核对企业' }, registry: { query: '测试样本企业' }, pasteText: paste,
        basis: { company: original.company }, updatedAt: original.updated_at } },
    });
    first.unmount();
    open({ ...original, remarks: '另一位同事补充的正式备注', updated_at: '2026-12-20T12:00:00Z' });
    fireEvent.click(await screen.findByRole('button', { name: '继续编辑' }));
    expect(company()).toHaveValue('编辑待核对企业');
    expect(screen.getByDisplayValue('另一位同事补充的正式备注')).toBeInTheDocument();
    expect(screen.getByLabelText('疑似企业全称')).toHaveValue('测试样本企业');
    expect(screen.getByDisplayValue(paste)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '更新记录' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: '按最新版本继续核对' }));
    expect(screen.getByRole('button', { name: '更新记录' })).toBeEnabled();
    expect(state.update).not.toHaveBeenCalled();
    expect(state.submit).not.toHaveBeenCalled();
  });
});

it('模板只填空白输入，原文与引导同时保留，洽谈阶段禁止预选', async () => {
  openForm();
  await ready();
  const area = screen.getByLabelText<HTMLTextAreaElement>('粘贴一条消息或一行成交数据，可附表头');
  const template = screen.getByRole('button', { name: '插入模板' });
  fireEvent.click(template);
  expect(area.value).toContain('楼层：');
  const text = '企业：星河科技，面积1500平，还在谈';
  fireEvent.change(area, {target:{value:text}});
  fireEvent.click(template);
  expect(area).toHaveValue(text);
  expect(screen.getByText('每次限 1 笔成交。')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: '开始识别' }));
  const review = await screen.findByRole('group', {name:'核对后填入'});
  expect(screen.getByText(/疑似尚未成交/)).toBeVisible();
  for (const row of within(review).getAllByRole('checkbox')) expect(row).not.toBeChecked();
  expect(screen.getByRole('button', { name: /填入所选/ })).toBeDisabled();
});

async function recognizePaste(text:string) {
  fireEvent.change(screen.getByLabelText('粘贴一条消息或一行成交数据，可附表头'),{target:{value:text}});
  fireEvent.click(screen.getByRole('button',{name:'开始识别'}));
  return within(await screen.findByRole('group',{name:'核对后填入'}));
}

it('本地多笔阻断正确标注来源',async()=>{
  openForm(); await ready();
  fireEvent.change(screen.getByLabelText('粘贴一条消息或一行成交数据，可附表头'),{target:{value:'星河新租800平，远洋续租900平'}});
  fireEvent.click(screen.getByRole('button',{name:'开始识别'}));
  expect(await screen.findByText(/本地规则 · 0 项/)).toBeVisible();
  expect(screen.queryByRole('button',{name:/填入所选/})).toBeNull();
});

it('编辑楼名后不再显示旧候选',async()=>{
  buildings.push({...buildings[0],id:'third',name:'Synthetic Plaza'});
  try {
    openForm(); await ready();
    const group = await recognizePaste('楼宇：Synthetic');
    expect(group.getByRole('button',{name:'Synthetic Plaza'})).toBeVisible();
    fireEvent.click(group.getByText('修改'));
    fireEvent.change(group.getByRole('textbox'),{target:{value:'长河大厦'}});
    expect(group.queryByRole('button',{name:'Synthetic Plaza'})).toBeNull();
  } finally { buildings.pop(); }
});

it('keeps guidance, examples and optional inputs out of the way until requested', async () => {
  openForm();
  await ready();
  const guide = screen.getByRole('button', { name: '填写指南' });
  expect(guide).toHaveAttribute('aria-expanded', 'false');
  fireEvent.click(guide);
  expect(screen.getByText('面积与租金')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: '查看示例' }));
  expect(screen.getByText('续租', { selector: 'b' })).toBeVisible();
  const extra = screen.getByLabelText('租期 (月)').closest('details')!;
  expect(extra.open).toBe(false);
  fireEvent.click(extra.querySelector('summary')!);
  expect(screen.getByLabelText('租期 (月)')).toBeVisible();
});
