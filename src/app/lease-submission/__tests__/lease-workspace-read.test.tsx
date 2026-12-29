import React from 'react';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const services = vi.hoisted(() => ({
  projection: vi.fn(), search: vi.fn(), session: vi.fn(), progress: vi.fn(), submissions: vi.fn(), team: vi.fn(), replace: vi.fn(), older: vi.fn(),
}));
vi.mock('next/navigation', () => {
  const router = { replace: services.replace };
  return { useRouter: () => router };
});
vi.mock('next/dynamic', () => ({ default: () => ({ onSubmitSuccess }: { onSubmitSuccess: () => Promise<void> }) => (
  <button onClick={() => { void onSubmitSuccess(); }}>模拟成功保存</button>
) }));
vi.mock('@/src/contexts/ImpersonationContext', () => ({ useImpersonation: services.projection }));
vi.mock('@/src/services/Auth', () => ({ getSessionFast: services.session }));
vi.mock('@/src/services/leaseTransactionSubmitService', () => ({
  searchMySubmissions:services.search, getWeeklyProgress: services.progress, getMySubmissions: services.submissions,
  getAllSubmissions: services.team, getAllBrokers: vi.fn(), readOwnLeaseForRecovery: services.older,
}));
vi.mock('@/src/utils/audit', () => ({ logAction: vi.fn() }));
vi.mock('@/src/components/demo', () => ({ MaskedCell: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock('../components/SubmissionDetailTable', () => ({ SubmissionDetailTable: () => <div>Team rows</div> }));
import LeaseSubmissionPage from '../page';

const record = { id: '6029867c-a79f-4c21-97ec-b9736d51a6dc', company: '合成成交记录', new_building: '合成大楼' };
const progress = { submittedCount: 2, targetCount: 2, percentage: 100 };
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}

beforeEach(() => {
  vi.resetAllMocks();
  services.projection.mockReturnValue({});
  services.session.mockResolvedValue({ user: { id: 'synthetic-user' }, displayName: '合成账号', role: 'viewer' });
  services.progress.mockResolvedValue(progress);
  services.submissions.mockResolvedValue([record]);
  services.team.mockResolvedValue([]);
});
afterEach(cleanup);

describe('租赁成交工作区独立读取', () => {
  it('exposes the internal registry to the simulated employee without opening the draft editor', async () => {
    sessionStorage.setItem('__impersonation_state', JSON.stringify({ targetUserId: 'synthetic-user', sessionId: 'simulation' }));
    services.projection.mockReturnValue({ targetUserId: 'synthetic-user', isImpersonating: true, isReadOnly: true });
    services.session.mockResolvedValue({ user: { id: 'synthetic-user' }, displayName: '合成账号', role: 'editor' });
    try {
      render(<LeaseSubmissionPage />);
      await screen.findByText(record.company);
      fireEvent.click(screen.getByText('查询企业库与已有核验结果'));
      expect(screen.getByRole('searchbox', { name: '搜索企业库' })).toBeVisible();
      expect(screen.queryByRole('button', { name: /新增成交|转交|修改成交|模拟成功保存/ })).toBeNull();
      expect(screen.queryByText('团队监控')).toBeNull();
    } finally { sessionStorage.removeItem('__impersonation_state'); }
  });
  it('keeps personal search focused through fuzzy results, clearing and tab changes', async () => {
    services.search.mockResolvedValueOnce([{ ...record, company:'数据库匹配' }]).mockResolvedValueOnce([]);
    render(<LeaseSubmissionPage />);
    await screen.findByText(record.company);
    const input = screen.getByRole('searchbox',{name:'搜索我的提交'}) as HTMLInputElement;
    input.focus();
    fireEvent.compositionStart(input);
    fireEvent.change(input,{target:{value:'合'}});
    fireEvent.compositionEnd(input);
    input.setSelectionRange(1,1);
    expect(await screen.findByText('数据库匹配')).toBeVisible();
    expect(input).toHaveFocus();
    expect(input.selectionStart).toBe(1);
    fireEvent.change(input,{target:{value:'合并'}});
    expect(await screen.findByText('没有匹配的成交')).toBeVisible();
    expect(input).toHaveFocus();
    expect(input).toHaveValue('合并');
    fireEvent.change(input,{target:{value:''}});
    expect(screen.getByText(record.company)).toBeVisible();
    fireEvent.keyDown(screen.getByRole('tab',{name:'我的提交'}),{key:'ArrowRight'});
    expect(screen.getByRole('tab',{name:'团队汇总'})).toHaveFocus();
    expect(screen.getByText('Team rows')).toBeVisible();
    fireEvent.click(screen.getByRole('tab',{name:'我的提交'}));
    expect(screen.getByRole('searchbox')).toBe(input);
  });

  it('renders a team monitoring link in the mobile header for admins', async () => {
    services.session.mockResolvedValue({ user: { id: 'synthetic-user' }, displayName: '合成账号', role: 'admin' });
    render(<LeaseSubmissionPage />);

    const header = await screen.findByRole('banner');
    const mobileLink = within(header).getAllByRole('link', { name: '团队监控' })
      .find((link) => link.closest('[class~="sm:hidden"]'));
    expect(mobileLink).toHaveAttribute('href', '/lease-submission/monitoring');
    expect(mobileLink).not.toHaveClass('hidden');
  });

  it('omits the team monitoring link for a non-admin who can submit records', async () => {
    services.session.mockResolvedValue({ user: { id: 'synthetic-user' }, displayName: '合成账号', role: 'editor' });
    render(<LeaseSubmissionPage />);

    const header = await screen.findByRole('banner');
    expect(within(header).getByRole('button', { name: '新增成交' })).toBeInTheDocument();
    expect(within(header).queryByRole('link', { name: '团队监控' })).not.toBeInTheDocument();
  });

  it('renders personal history and read-only access while weekly progress is pending', async () => {
    const held = deferred<typeof progress>();
    services.progress.mockReturnValue(held.promise);
    render(<LeaseSubmissionPage />);
    const history = await screen.findByRole('region', { name: '我的提交记录' });
    expect(await within(history).findByText(record.company)).toBeInTheDocument();
    const table = within(history).getByRole('table');
    expect(history).not.toHaveClass('overflow-hidden');
    expect(table.parentElement).toHaveClass('overflow-y-visible', 'min-[1150px]:overflow-x-clip');
    expect(table.querySelector('thead')).toHaveClass('sticky');
    expect(screen.queryByText('本周进行中')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '新增成交' })).not.toBeInTheDocument();
    expect(within(history).queryByRole('button', { name: '编辑' })).not.toBeInTheDocument();
    await act(async () => held.resolve(progress));
    expect(screen.getByText('本周已完成')).toBeInTheDocument();
  });

  it('renders weekly progress while history loads, without showing a false empty result', async () => {
    const held = deferred<(typeof record)[]>();
    services.submissions.mockReturnValue(held.promise);
    render(<LeaseSubmissionPage />);
    expect(await screen.findByText('本周已完成')).toBeInTheDocument();
    const history = screen.getByRole('region', { name: '我的提交记录' });
    expect(within(history).getByText('正在加载提交记录…')).toBeInTheDocument();
    expect(within(history).queryByText('暂无提交记录')).not.toBeInTheDocument();
    await act(async () => held.resolve([]));
    expect(within(history).getByText('暂无提交记录')).toBeInTheDocument();
  });

  it('keeps history usable after progress fails and retries only the failed resource', async () => {
    services.progress.mockRejectedValue(new Error('进度不可用'));
    render(<LeaseSubmissionPage />);
    const history = await screen.findByRole('region', { name: '我的提交记录' });
    const retry = await screen.findByRole('button', { name: '重试加载本周进度' }, { timeout: 2200 });
    expect(within(history).getByText(record.company)).toBeInTheDocument();
    expect(services.progress).toHaveBeenCalledTimes(3);
    services.progress.mockResolvedValue(progress);
    fireEvent.click(retry);
    expect(await screen.findByText('本周已完成')).toBeInTheDocument();
    expect(services.submissions).toHaveBeenCalledTimes(1);
    expect(services.team).toHaveBeenCalledTimes(1);
  });

  it('refreshes after a successful write and ignores the late opening read', async () => {
    const held = deferred<(typeof record)[]>();
    services.session.mockResolvedValue({ user: { id: 'synthetic-user' }, displayName: '合成账号', role: 'editor' });
    services.submissions.mockReturnValueOnce(held.promise);
    render(<LeaseSubmissionPage />);
    await screen.findByText('本周已完成');
    fireEvent.click(screen.getByRole('button', { name: '新增成交' }));
    fireEvent.click(screen.getByRole('button', { name: '模拟成功保存' }));
    const history = screen.getByRole('region', { name: '我的提交记录' });
    expect(await within(history).findByText(record.company)).toBeInTheDocument();
    await act(async () => held.resolve([{ ...record, company: '过时的成交记录' }]));
    expect(within(history).queryByText('过时的成交记录')).not.toBeInTheDocument();
    expect(within(history).getByText(record.company)).toBeInTheDocument();
    expect(services.submissions).toHaveBeenCalledTimes(2);
    expect(services.progress).toHaveBeenCalledTimes(2);
  });

  it('keeps the personal workspace ready while the team overview still loads', async () => {
    const held = deferred<[]>();
    services.team.mockReturnValue(held.promise);
    render(<LeaseSubmissionPage />);
    expect(await screen.findByText(record.company)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab',{name:'团队汇总'}));
    expect(screen.getByText('正在加载团队成交数据…')).toBeVisible();
    expect(screen.getByText(record.company)).not.toBeVisible();
    await act(async () => held.resolve([]));
    expect(screen.getByText('Team rows')).toBeInTheDocument();
  });
});

it('reopens the interrupted editor after authentication from the authorized record list', async () => {
  const { setLeaseResume } = await import('../leaseResume');
  services.session.mockResolvedValue({ user:{id:'synthetic-user'},displayName:'合成账号',role:'editor' });
  const held = deferred<typeof record[]>();
  services.submissions.mockReturnValue(held.promise);
  setLeaseResume('synthetic-user','6029867c-a79f-4c21-97ec-b9736d51a6dc');
  render(<LeaseSubmissionPage />);
  await screen.findByRole('banner');
  expect(screen.queryByRole('button',{name:'模拟成功保存'})).toBeNull();
  await act(async()=>held.resolve([record]));
  expect(await screen.findByRole('button',{name:'模拟成功保存'})).toBeVisible();
  setLeaseResume('synthetic-user',null);
});

it.each([true,false])('rechecks ownership for a record beyond the recent list (still owned=%s)', async owned => {
  const { setLeaseResume, getLeaseResume } = await import('../leaseResume');
  services.session.mockResolvedValue({user:{id:'editor-older'},displayName:'编辑',role:'editor'});
  services.submissions.mockResolvedValue([]);
  services.older.mockResolvedValue(owned ? record : null);
  setLeaseResume('editor-older', '6029867c-a79f-4c21-97ec-b9736d51a6dc');
  render(<LeaseSubmissionPage />);
  if (owned) expect(await screen.findByRole('button',{name:'模拟成功保存'})).toBeVisible();
  else {
    expect(await screen.findByText('上次编辑的记录已移除或不再可编辑。')).toBeVisible();
    expect(screen.queryByRole('button',{name:'模拟成功保存'})).toBeNull();
    expect(getLeaseResume('editor-older')).toBeNull();
  }
  expect(services.older).toHaveBeenCalledWith('editor-older','6029867c-a79f-4c21-97ec-b9736d51a6dc',expect.any(AbortSignal));
  setLeaseResume('editor-older', null);
});
