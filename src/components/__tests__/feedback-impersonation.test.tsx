import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { FeedbackPanel } from '../FeedbackPanel';
import { addFeedbackComment, createFeedback, reopenFeedback, uploadFeedbackImage } from '@/src/services/feedbackApi';
import { openFeedbackThread } from '@/src/services/feedbackThread';
import { STORAGE_KEY, setImpersonationTransition } from '@/src/services/impersonationHeaders';

const db = vi.hoisted(() => ({ rpc: vi.fn(), from: vi.fn(), storage: vi.fn(), audit: vi.fn() }));
vi.mock('@/src/services/supabaseClient', () => ({
  supabase: { rpc: db.rpc, from: db.from, storage: { from: db.storage } },
}));
vi.mock('@/src/utils/audit', () => ({ logAction: db.audit }));
vi.mock('@/src/contexts/ImpersonationContext', () => ({
  useImpersonation: () => ({ isImpersonating: true, isReadOnly: true, targetUserId: 'employee' }),
}));

const lastReply = '2026-12-25T13:20:00.000Z';
const origin = 'https://assets.example.invalid';
const bucket = origin + '/storage/v1/object/public/issue-images/';
const issue = {
  id: 'ticket', title: '地图标记', description: '楼宇位置有误', created_by: 'employee@example.invalid',
  category: 'bug', module: 'map', created_at: lastReply, status: 'open', images: [bucket + 'feedback/employee/issue.png', 'https://other.invalid/track.png'],
  last_admin_activity_at: lastReply, last_read_at: null, has_unread_admin_activity: true,
};
const reply = {
  id: 'reply', issue_id: issue.id, is_admin: true, content: '位置已更新', images: [bucket + 'issues/reply.png', bucket + '../untrusted/image.png'], created_at: lastReply,
};
const panel = <FeedbackPanel userId="employee" userName="员工" userEmail={issue.created_by} />;

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', origin);
  sessionStorage.setItem(STORAGE_KEY, JSON.stringify({ targetUserId: 'employee', sessionId: 'preview' }));
});
afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
  sessionStorage.removeItem(STORAGE_KEY);
  setImpersonationTransition(false);
});

it.each(['open', 'resolved'])('shows real attachments and keeps the %s issue unread across repeated opens', async status => {
  let readByEmployee = false;
  db.rpc.mockImplementation((name: string) => {
    if (name === 'impersonation_feedback_list_v1') return Promise.resolve({ data: [{
      ...issue, status, has_unread_admin_activity: !readByEmployee, last_read_at: readByEmployee ? lastReply : null,
    }] });
    if (name === 'impersonation_feedback_thread_v1') return {
      // Even a later receipt in the thread response must not be merged into the list by an open.
      abortSignal: async () => ({ data: { last_read_at: lastReply, comments: [reply] } }),
    };
    throw new Error('Unexpected RPC: ' + name);
  });
  render(panel);
  await screen.findByLabelText('1 条新动态');
  fireEvent.click(screen.getByRole('button', { name: /问题与建议/ }));
  const dialog = screen.getByRole('dialog', { name: '问题与建议' });
  expect(dialog).toHaveFocus();
  fireEvent.keyDown(dialog, { key: 'Escape', isComposing: true });
  expect(dialog).toBeVisible();
  expect(screen.getByText(/只读模拟：完整复现员工所见/)).toBeVisible();
  expect(screen.queryByRole('tab', { name: '提交反馈' })).toBeNull();
  for (let i = 0; i < 2; i++) {
    fireEvent.click(await screen.findByRole('button', { name: /地图标记/ }));
    expect(await screen.findByText(reply.content)).toBeVisible();
    expect(screen.getByAltText('反馈截图 1')).toHaveAttribute('src', issue.images[0]);
    expect(screen.getByAltText('回复截图 1')).toHaveAttribute('src', reply.images[0]);
    expect(screen.getAllByRole('img')).toHaveLength(2);
    expect(screen.getAllByText(/地址无法核实/)).toHaveLength(2);
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.queryByRole('button', { name: /仍未解决|补充说明|提交反馈/ })).toBeNull();
    expect(document.querySelector('input[type=file]')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '返回' }));
    expect(screen.getByLabelText('1 条新动态')).toBeVisible();
    expect(screen.getByLabelText('有新回复')).toBeInTheDocument();
  }
  readByEmployee = true;
  fireEvent.click(await screen.findByRole('button', { name: /地图标记/ }));
  expect(await screen.findByText(reply.content)).toBeVisible();
  expect(screen.queryByLabelText('1 条新动态')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '返回' }));
  expect(await screen.findByText(/已完成处理|等待管理员处理/)).toBeVisible();
  expect(screen.queryByLabelText('1 条新动态')).toBeNull();
  expect(db.rpc.mock.calls.filter(([name]) => name === 'impersonation_feedback_thread_v1')).toHaveLength(3);
  for (const [name, args, options] of db.rpc.mock.calls) {
    expect(name).toMatch(/^impersonation_feedback_(list|thread)_v1$/);
    expect(args).toEqual(name.endsWith('thread_v1') ? { p_issue_id: issue.id } : {});
    expect(options).toEqual({ get: true });
  }
  expect(db.from).not.toHaveBeenCalled();
  expect(db.audit).not.toHaveBeenCalled();
});

it('discards delayed replies and the previous red dot on a session change', async () => {
  let release!: () => void;
  let inflight!: AbortSignal;
  const older = new Promise(resolve => {
    release = () => resolve({ data: { comments: [reply], last_read_at: null } });
  });
  db.rpc.mockImplementation((name: string) => {
    if (name === 'impersonation_feedback_list_v1') return Promise.resolve({ data: [issue] });
    return { abortSignal: (signal: AbortSignal) => { inflight = signal; return older; } };
  });
  const view = render(panel);
  await screen.findByLabelText('1 条新动态');
  fireEvent.click(screen.getByRole('button', { name: /问题与建议/ }));
  fireEvent.click(await screen.findByRole('button', { name: /地图标记/ }));
  expect(inflight.aborted).toBe(false);
  sessionStorage.setItem(STORAGE_KEY, JSON.stringify({ targetUserId: 'next', sessionId: 'next-preview' }));
  db.rpc.mockResolvedValue({ data: [] });
  view.rerender(<FeedbackPanel userId="next" userName="另一位" userEmail="next@example.invalid" />);
  expect(inflight.aborted).toBe(true);
  expect(screen.queryByLabelText('1 条新动态')).toBeNull();
  expect(screen.queryByRole('dialog')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: /问题与建议/ }));
  await act(async () => { release(); await older; });
  expect(await screen.findByText('还没有提交过反馈')).toBeVisible();
  expect(screen.queryByText(issue.title)).toBeNull();
  expect(screen.queryByText(reply.content)).toBeNull();
});

it('accepts a real server acknowledgement in the ordinary atomic opener', async () => {
  sessionStorage.removeItem(STORAGE_KEY);
  const abortSignal = async () => ({ data: [{ read_at: lastReply, comment: reply }] });
  db.rpc.mockReturnValue({ select: () => ({ order: () => ({ abortSignal }) }) });
  expect(await openFeedbackThread(issue.id, new AbortController().signal))
    .toEqual({ acknowledged: true, readAt: lastReply, comments: [reply] });
  expect(db.rpc).toHaveBeenCalledExactlyOnceWith('feedback_open_thread', { p_issue_id: issue.id });
});

it('never acknowledges an employee or administrator when either opener is missing', async () => {
  sessionStorage.removeItem(STORAGE_KEY);
  const signal = new AbortController().signal;
  const missing = { abortSignal: async () => ({ error: { code: 'PGRST202' } }) };
  db.rpc.mockReturnValueOnce({ select: () => ({ order: () => missing }) }).mockReturnValue(missing);
  db.from.mockReturnValue({
    select: () => ({ eq: () => ({ order: () => ({ abortSignal: async () => ({ data: [reply] }) }) }) }),
  });
  expect(await openFeedbackThread(issue.id, signal)).toEqual({ acknowledged: false, readAt: null, comments: [reply] });
  // The normal legacy fallback is cached. A simulated visit must still use only the scoped read path.
  sessionStorage.setItem(STORAGE_KEY, JSON.stringify({ targetUserId: 'employee', sessionId: 'preview' }));
  await expect(openFeedbackThread(issue.id, signal)).rejects.toThrow(/沟通记录/);
  expect(db.rpc.mock.calls.map(([name]) => name)).toEqual(['feedback_open_thread', 'impersonation_feedback_thread_v1']);
  expect(db.from).toHaveBeenCalledExactlyOnceWith('admin_issue_comments');
});

it.each(['preview', 'transition'])('blocks every feedback write before the SDK in %s', async mode => {
  if (mode === 'transition') {
    sessionStorage.removeItem(STORAGE_KEY);
    setImpersonationTransition(true);
  }
  await expect(createFeedback({
    title: '标题', description: '描述', category: 'bug', module: 'map', images: [], context: {}, createdBy: issue.created_by,
  })).rejects.toThrow('只读模拟');
  await expect(addFeedbackComment(issue.id, '内容', [], issue.created_by)).rejects.toThrow('只读模拟');
  await expect(reopenFeedback(issue.id, '重新查看')).rejects.toThrow('只读模拟');
  await expect(uploadFeedbackImage(new File(['sample'], 'image.png', { type: 'image/png' }), 'employee'))
    .rejects.toThrow('只读模拟');
  expect(db.rpc).not.toHaveBeenCalled();
  expect(db.from).not.toHaveBeenCalled();
  expect(db.storage).not.toHaveBeenCalled();
});
