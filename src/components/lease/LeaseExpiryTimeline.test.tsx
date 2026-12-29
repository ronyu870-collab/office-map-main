import { formHarness } from '@/src/lib/drafts/__tests__/formHarness';
import { formDraft } from '@/src/lib/drafts/registry';
import * as React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Candidate, CandidatePage } from '@/src/lib/leaseExpiry/contracts';
const state = vi.hoisted(() => ({ role: 'admin', status: 'authenticated', user: 'synthetic-admin', token: 'synthetic-token', impersonating: false, list: vi.fn(), assign: vi.fn(), download: vi.fn(), replace: vi.fn() }));
vi.mock('@/src/components/SessionProvider', () => ({ useAppSession: () => ({ status: state.status, session: { role: state.role, user: { id: state.user }, session: { access_token: state.token, user: { id: state.user } } } }) }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: state.replace }) }));
vi.mock('@/src/contexts/ImpersonationContext', () => ({ useImpersonation: () => ({ isImpersonating: state.impersonating, targetUserId: state.impersonating ? state.user : null }) }));
vi.mock('@/src/services/leaseExpiryTimelineApi', () => ({ listLeaseExpiries: state.list, downloadLeaseExpiries: state.download }));
vi.mock('@/src/services/leaseExpiryApi', async importOriginal => ({
  ...await importOriginal<typeof import('@/src/services/leaseExpiryApi')>(),
  assignLeaseExpiries: state.assign,
}));
import { DEFAULT_SYSTEM_CONFIG } from '@/src/lib/system-config/defaults';
import { LeaseExpiryTimeline, LeaseExpiryTimelinePanel } from './LeaseExpiryTimeline';
import { LeaseExpiryLink } from './LeaseExpiryLink';
import { LeaseReviewError } from '@/src/services/leaseExpiryApi';
const item: Candidate = {
  source_kind: 'history', source_available: true,
  source: { id: '11111111-1111-4111-8111-111111111111', company: '合成验证企业', building: '合成长名称示范楼宇 A 座', period_start: '2021-10-01', period_end: '2021-12-31', period_source: 'quarter', precision: 'quarter', lease_term_months: 60, source_lease_term_raw: '60', source_file: 'synthetic.xlsx', source_sheet: 'Sheet1', source_row: 2, source_info_date: null, quality_status: 'synthetic', building_match_scope: 'exact' },
  source_fingerprint: 'a'.repeat(32), proxy_start: '2026-10-01', proxy_end: '2026-12-31', has_later_name_match: true, review: null,
};
const data: CandidatePage = { items: [item], total: 1, page: 1, page_size: 25, as_of: '2026-11-13', window_end: '2027-05-13' };
beforeEach(() => { state.role = 'admin'; state.status = 'authenticated'; state.replace.mockReset(); state.user = 'synthetic-admin'; state.token = 'synthetic-token'; state.impersonating = false; state.list.mockReset().mockResolvedValue(structuredClone(data)); });
afterEach(cleanup);

const consultant = '12345678-1111-4111-8111-111111111111';

describe('assign and export expiry leads', () => {
  beforeEach(() => {
    state.assign.mockReset().mockResolvedValue([]);
    state.download.mockReset().mockResolvedValue(undefined);
    state.list.mockResolvedValue({
      ...data, can_assign: true, assignees: [{ id: consultant, name: '周佳', canReadHistory: true }],
      items: [item, { ...item, source: { ...item.source, id: '33333333-1111-4111-8111-111111111111', company: '星河技术' } }],
    });
  });

  it.each(['live', 'history'] as const)('uses the notification filter on arrival and exports that same %s scope', async source => {
    render(<LeaseExpiryTimeline initialAssignee={consultant} source={source === 'live' ? undefined : source} />);
    await screen.findByText('星河技术');
    expect(screen.getByLabelText('跟进顾问')).toHaveValue(consultant);
    expect(state.list).toHaveBeenCalledWith('synthetic-token', 1, expect.any(AbortSignal), consultant, source);
    fireEvent.click(screen.getByRole('button', { name: '导出到期线索清单 Excel' }));
    expect(state.download).toHaveBeenCalledWith('synthetic-token', consultant, data.as_of, source);
  });

  it('allows consultant filtering but ignores write flags while simulating', async () => {
    state.impersonating = true;
    state.list.mockResolvedValue({
      ...data, can_assign: true, assignees: [{ id: consultant, name: '周佳', canReadHistory: true }],
      items: [{ ...item, assigned_name: '周佳', review: { status: 'missing_info', assigned_to: consultant, notes: '下月核对日期' } }],
    });
    render(<LeaseExpiryTimeline />);
    await screen.findByText('合成验证企业');
    expect(screen.getByText('资料不足')).toBeVisible();
    fireEvent.click(screen.getByText('查看核实记录'));
    expect(screen.getByText(/下月核对日期/)).toBeVisible();
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.getByText('周佳', { selector: 'strong' })).toBeVisible();
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(screen.queryByRole('button', { name: /分派/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '模拟期间不可导出' }));
    fireEvent.change(screen.getByLabelText('跟进顾问'), { target: { value: consultant } });
    await waitFor(() => expect(state.list).toHaveBeenLastCalledWith('synthetic-token', 1, expect.any(AbortSignal), consultant, 'live'));
    expect(state.assign).not.toHaveBeenCalled();
    expect(state.download).not.toHaveBeenCalled();
  });

  it('retries a single lead with the same request key and verified revision', async () => {
    state.assign.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    render(<LeaseExpiryTimeline />);
    fireEvent.click(await screen.findByRole('button', { name: '分派星河技术' }));
    fireEvent.change(screen.getByLabelText('星河技术的跟进顾问'), { target: { value: consultant } });
    fireEvent.click(screen.getByRole('button', { name: '确认分派' }));
    await screen.findByText('分派未确认，请重试');
    fireEvent.click(screen.getByRole('button', { name: '确认分派' }));
    await screen.findByText('已分派 1 条线索');
    expect(state.assign.mock.calls[1]).toEqual(state.assign.mock.calls[0]);
    expect(state.assign).toHaveBeenCalledWith('synthetic-token', {
      action: 'assign', assigned_to: consultant, items: [expect.objectContaining({
        source_id: '33333333-1111-4111-8111-111111111111', source_kind: 'history',
        expected_revision: 0, source_fingerprint: item.source_fingerprint, request_id: expect.any(String),
      })],
    });
  });

  it('submits selected leads in a single request and retains the request keys on network retry', async () => {
    state.assign.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    render(<LeaseExpiryTimeline />);
    fireEvent.click(await screen.findByRole('checkbox', { name: '选择合成验证企业' }));
    fireEvent.click(screen.getByRole('checkbox', { name: '选择星河技术' }));
    fireEvent.change(screen.getByLabelText('批量跟进顾问'), { target: { value: consultant } });
    fireEvent.click(screen.getByRole('button', { name: '确认分派' }));
    await screen.findByText('分派未确认，请重试');
    fireEvent.click(screen.getByRole('button', { name: '确认分派' }));
    await screen.findByText('已分派 2 条线索');
    const [first, second] = state.assign.mock.calls;
    expect(first[1].items).toHaveLength(2);
    expect(second).toEqual(first);
  });
});

describe('read-only expiry under leasing', () => {
  it('opens the leasing route and displays estimates directly without a review or AI flow', async () => {
    render(<><LeaseExpiryLink /><LeaseExpiryTimeline /></>);
    expect(screen.getByRole('link', { name: '租约到期' })).toHaveAttribute('href', '/lease-submission/expiry');
    expect(await screen.findByText('合成验证企业')).toBeVisible();
    expect(screen.getByText('2026 年第四季度 · 待核对')).toBeVisible();
    expect(screen.getByRole('table', { name: '企业预计到期时间图' })).toBeVisible();
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.queryByRole('button', { name: /保存|跟进|核实/ })).toBeNull();
    expect(screen.queryByText(/AI 分析/)).toBeNull();
  });
  it.each(['editor', 'viewer', 'broker', 'manager'])('hides both entries and explains the permission requirement to %s without a data request', role => {
    state.role = role;
    render(<><LeaseExpiryLink /><LeaseExpiryLink variant="compact" /><LeaseExpiryTimeline /></>);
    expect(screen.queryByRole('link', { name: '租约到期' })).toBeNull();
    expect(screen.getByRole('heading', { name: '租约到期' })).toBeVisible();
    expect(screen.getByRole('alert')).toHaveTextContent('当前账号无法查看租约到期记录');
    expect(state.replace).not.toHaveBeenCalled();
    expect(state.list).not.toHaveBeenCalled();
  });
  it('checks the simulated role and reads the actual leads when authorized', async () => {
    state.impersonating = true;
    state.role = 'viewer';
    const view = render(<><LeaseExpiryLink /><LeaseExpiryTimeline /></>);
    expect(screen.queryByRole('link', { name: '租约到期' })).toBeNull();
    expect(screen.getByRole('heading', { name: '租约到期' })).toBeVisible();
    expect(screen.getByRole('alert')).toHaveTextContent('当前账号无法查看租约到期记录');
    expect(state.replace).not.toHaveBeenCalled();
    expect(state.list).not.toHaveBeenCalled();

    state.role = 'admin';
    view.rerender(<><LeaseExpiryLink /><LeaseExpiryTimeline /></>);
    expect(screen.getByRole('link', { name: '租约到期' })).toHaveAttribute('href', '/lease-submission/expiry');
    await screen.findByText('合成验证企业');
    expect(state.list).toHaveBeenCalledOnce();
    expect(screen.getByRole('button', { name: '模拟期间不可导出' })).toBeDisabled();
  });
  it('keeps the feature hidden while checking the session and sends signed-out users to login', () => {
    state.status = 'loading';
    const view = render(<><LeaseExpiryLink /><LeaseExpiryTimeline /></>);
    expect(screen.queryByText('租约到期')).toBeNull();
    expect(state.replace).not.toHaveBeenCalled();
    state.status = 'unauthenticated';
    view.rerender(<><LeaseExpiryLink /><LeaseExpiryTimeline /></>);
    expect(screen.queryByText('租约到期')).toBeNull();
    expect(state.replace).toHaveBeenCalledWith('/login');
    expect(state.list).not.toHaveBeenCalled();
  });
  it('clears records when a permission recheck fails', async () => {
    render(<LeaseExpiryTimeline />); await screen.findByText('合成验证企业');
    state.list.mockRejectedValueOnce(new LeaseReviewError('权限已撤回', 403));
    fireEvent.focus(window); await screen.findByText('权限已撤回');
    expect(screen.queryByText('合成验证企业')).toBeNull();
  });
  it.each([true, false])('discards a delayed response after changing accounts (simulated=%s)', async simulated => {
    state.impersonating = simulated;
    let resolveOld!: (result: CandidatePage) => void;
    state.list.mockImplementationOnce(() => new Promise<CandidatePage>(resolve => { resolveOld = resolve; }));
    const view = render(<LeaseExpiryTimeline />);
    state.user = 'second-admin'; state.token = 'second-token';
    state.list.mockResolvedValue({ ...data, items: [] }); view.rerender(<LeaseExpiryTimeline />);
    await screen.findByText('未来六个月暂无可估算的到期记录。');
    await act(async () => { resolveOld(data); });
    expect(screen.queryByText('合成验证企业')).toBeNull();
  });
  it('keeps failed reads distinct from empty results and can retry', async () => {
    state.list.mockRejectedValueOnce(new TypeError('Failed to fetch')); render(<LeaseExpiryTimeline />);
    await screen.findByText('到期记录读取失败，请检查网络后重试'); expect(screen.queryByText('未来六个月暂无可估算的到期记录。')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '重新读取' })); await screen.findByText('合成验证企业');
  });
  it('paginates server records without counting them as unique companies', async () => {
    state.list.mockResolvedValueOnce({ ...data, total: 26 }).mockResolvedValueOnce({ ...data, total: 26, page: 2, items: [{ ...item, source: { ...item.source, company: '第二页企业' } }] });
    render(<LeaseExpiryTimeline />); await screen.findByText('合成验证企业');
    fireEvent.click(screen.getByRole('button', { name: '下一页' })); await screen.findByText('第二页企业');
    expect(screen.queryByText('合成验证企业')).toBeNull();
    expect(screen.getByText('共 26 条成交记录')).toBeVisible();
    expect(state.list).toHaveBeenLastCalledWith('synthetic-token', 2, expect.any(AbortSignal), '', 'live');
  });
  it('keeps page two and its DOM mounted during token renewal, then uses the fresh credential', async () => {
    state.token = 'token-1';
    state.list.mockImplementation((_token, page) => Promise.resolve({ ...data, total: 76, page }));
    const view = render(<LeaseExpiryTimeline />);
    fireEvent.click(await screen.findByRole('button', { name: '下一页' }));
    const pageTwo = await screen.findByText('2 / 4');
    const table = screen.getByRole('table');
    const next = screen.getByRole('button', { name: '下一页' });
    next.focus();

    state.token = 'token-2';
    view.rerender(<LeaseExpiryTimeline />);

    expect(screen.getByText('2 / 4')).toBe(pageTwo);
    expect(screen.getByRole('table')).toBe(table);
    expect(screen.getByRole('button', { name: '下一页' })).toBe(next);
    expect(next).toHaveFocus();
    expect(state.list).toHaveBeenCalledTimes(2);
    fireEvent.click(next);
    expect(await screen.findByText('3 / 4')).toBeVisible();
    expect(state.list).toHaveBeenLastCalledWith('token-2', 3, expect.any(AbortSignal), '', 'live');
  });
  it('removes displayed data immediately when the active role changes', async () => {
    const view = render(<LeaseExpiryTimeline />); await screen.findByText('合成验证企业');
    state.role = 'broker'; view.rerender(<LeaseExpiryTimeline />);
    expect(screen.queryByText('合成验证企业')).toBeNull();
    expect(screen.getByRole('alert')).toHaveTextContent('当前账号无法查看租约到期记录');
    expect(state.replace).not.toHaveBeenCalled();
    expect(screen.getByRole('heading', { name: '租约到期' })).toBeVisible();
  });
});


it('groups original period, term, area, industry and deal-building submarket', async () => {
  state.list.mockResolvedValue({ ...data, items: [{ ...item, details: { area_sqm: 1250.5, industry: '信息技术', sub_industry: '软件', sub_market: '合成子市场' } }] });
  render(<LeaseExpiryTimeline />);await screen.findByText('合成验证企业');
  expect(screen.getByText('2021 年第四季度')).toBeVisible();expect(screen.getByText('60 个月')).toBeVisible();expect(screen.getByText('1,250.5 ㎡')).toBeVisible();expect(screen.getByText('信息技术 / 软件')).toBeVisible();expect(screen.getByText('合成子市场')).toBeVisible();
  expect(screen.queryByText(/签约日|起租日|联网补充/)).toBeNull();
});
it('keeps missing details unknown and marks an inferred deal period', async () => {
  state.list.mockResolvedValue({...data,items:[{...item,source:{...item.source,period_source:'info_date_inferred_same_year'},details:{area_sqm:null,industry:null,sub_industry:null,sub_market:null}}]});
  render(<LeaseExpiryTimeline />);await screen.findByText('合成验证企业');expect(screen.getByText('成交期间（推定）')).toBeVisible();expect(screen.getAllByText('—')).toHaveLength(3);
});

it('shows expiry to an enabled editor and removes the entry and loaded content on revocation', async () => {
  state.role = 'editor';
  const flags = DEFAULT_SYSTEM_CONFIG.module_flags;
  const previous = flags.lease_expiry;
  try {
    flags.lease_expiry = 'role_based';
    const view = render(<><LeaseExpiryLink /><LeaseExpiryTimeline /></>);
    expect(screen.getByRole('link', { name: '租约到期' })).toBeVisible();
    await screen.findByText('合成验证企业');
    flags.lease_expiry = 'off';
    view.rerender(<><LeaseExpiryLink /><LeaseExpiryTimeline /></>);
    expect(screen.queryByRole('link', { name: '租约到期' })).toBeNull();
    expect(screen.queryByText('合成验证企业')).toBeNull();
  } finally { flags.lease_expiry = previous; }
});

it.each([false, true])('找回到期分派和顾问，重新核对来源后才允许确认，来源变化 %s', async changed => {
  const ws = formHarness();
  try {
    const key = 'history:' + item.source.id;
    state.assign.mockReset();
    state.list.mockResolvedValue({ ...data, can_assign: true, assignees: [{ id: consultant, name: '周佳', canReadHistory: true }] });
    ws.seed(formDraft('expiryAssign', 'history', 'all', 1), {
      selected: [key], openRow: '', batchOwner: consultant, rowOwner: 'choose',
      bases: { [key]: { source_kind: item.source_kind, source_id: item.source.id, expected_revision: 0,
        source_fingerprint: changed ? 'b'.repeat(32) : item.source_fingerprint } },
    });
    const view = render(<LeaseExpiryTimelinePanel source="history" token="" />);
    const resume = await screen.findByRole('button', { name: '继续分派草稿' });
    expect(ws.actions).toEqual([]);
    fireEvent.click(resume);
    fireEvent.click(await screen.findByRole('button', { name: '继续编辑' }));
    expect(screen.getByRole('checkbox', { name: '选择合成验证企业' })).toBeChecked();
    expect(screen.getByLabelText('批量跟进顾问')).toHaveValue(consultant);
    const confirm = screen.getByRole('button', { name: '确认分派' });
    if (changed) {
      expect(confirm).toBeDisabled();
      expect(screen.getByText(/线索已更新或不在当前清单/)).toBeVisible();
    } else expect(confirm).toBeEnabled();
    expect(state.assign).not.toHaveBeenCalled();
    view.unmount();
  } finally { ws.restore(); }
});
