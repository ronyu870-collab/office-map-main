import { draftStore } from '@/src/lib/drafts/localStore';
import * as transfers from '@/src/lib/drafts/attachments';
import { formHarness } from '@/src/lib/drafts/__tests__/formHarness';
import { formDraft } from '@/src/lib/drafts/registry';
import * as React from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FeedbackPanel } from '../FeedbackPanel';
import IssueManager from '../admin/IssueManager';

const fixture = vi.hoisted(() => ({ list: vi.fn(), open: vi.fn(), reply: vi.fn(), adminReply: vi.fn(), convert: vi.fn(), log: vi.fn() }));
vi.mock('@/src/services/feedbackThread', async importOriginal => ({ ...await importOriginal<object>(), openFeedbackThread: fixture.open }));
vi.mock('@/src/services/feedbackApi', () => ({ getMyFeedback: fixture.list, addFeedbackComment: fixture.reply, createFeedback: vi.fn(), reopenFeedback: vi.fn(), uploadFeedbackImage: vi.fn() }));
vi.mock('@/src/services/feedbackAdminApi', () => ({ getAdminFeedbackIssues: fixture.list, adminReplyToFeedback: fixture.adminReply, createAdminFeedback: vi.fn(), deleteAdminFeedback: vi.fn(), updateAdminFeedbackPriority: vi.fn(), updateAdminFeedbackStatus: vi.fn() }));
vi.mock('@/src/services/devPlanApi', () => ({ convertFeedbackToDevPlan: fixture.convert }));
vi.mock('@/src/services/adminApi', () => ({ uploadIssueImage: vi.fn() }));
vi.mock('@/src/utils/audit', () => ({ logAction: fixture.log }));

const at = '2026-11-01T04:00:00Z';
const receipt = '2026-11-02T04:00:00Z';
const issue = { id: 'one', title: '隔离反馈', description: '隔离描述', source: 'user_feedback', created_by: 'viewer@example.test', category: 'bug', module: 'general', status: 'open', priority: 'medium', images: [], created_at: at, last_read_at: null, last_activity_at: at, last_admin_activity_at: at, last_user_activity_at: at, has_unread_admin_activity: true, has_unread_user_activity: true };
const comment = { id: 'c1', issue_id: issue.id, content: '已保存的沟通记录', images: [], created_by: issue.created_by, is_admin: false, created_at: receipt, kind: 'comment', metadata: {} };

beforeEach(() => {
  vi.resetAllMocks();
  fixture.list.mockResolvedValue([issue]);
  fixture.open.mockResolvedValue({ comments: [], readAt: receipt });
});
afterEach(cleanup);

describe('反馈写入回执与沟通记录回读', () => {
  it('shows the description counter only near the limit', async () => {
    render(<FeedbackPanel userId="user" userEmail={issue.created_by} userName="隔离用户" />);
    await screen.findByLabelText('1 条新动态');
    fireEvent.click(screen.getByRole('button', { name: /问题与建议/ }));
    fireEvent.click(screen.getByRole('tab', { name: '提交反馈' }));
    const description = screen.getByRole('textbox', { name: '补充说明' });
    expect(description).toHaveAttribute('maxlength', '4000');
    fireEvent.change(description, { target: { value: '字'.repeat(3199) } });
    expect(screen.queryByText('3199/4000')).not.toBeInTheDocument();
    fireEvent.change(description, { target: { value: '字'.repeat(3200) } });
    expect(screen.getByText('3200/4000')).toBeVisible();
  });

  it('retries user reply readback without sending the committed reply again', async () => {
    fixture.open.mockResolvedValueOnce({ comments: [], readAt: receipt }).mockRejectedValueOnce(new Error('隔离回读失败')).mockResolvedValueOnce({ comments: [comment], readAt: receipt });
    render(<FeedbackPanel userId="user" userEmail={issue.created_by} userName="隔离用户" />);
    await screen.findByLabelText('1 条新动态');
    fireEvent.click(screen.getByRole('button', { name: /问题与建议/ }));
    fireEvent.click(await screen.findByRole('button', { name: /隔离反馈/ }));
    await screen.findByText('管理员暂未回复');
    const input = screen.getByPlaceholderText('补充说明或回复管理员…');
    fireEvent.change(input, { target: { value: '补充文本' } });
    fireEvent.submit(input.closest('form')!);
    expect(await screen.findByRole('alert')).toHaveTextContent('隔离回读失败');
    expect(screen.queryByText(/补充说明发送失败/)).not.toBeInTheDocument();
    expect(input).toHaveValue('');
    fireEvent.click(screen.getByRole('button', { name: '重试沟通记录' }));
    expect(await screen.findByText(comment.content)).toBeVisible();
    expect(fixture.reply).toHaveBeenCalledExactlyOnceWith(issue.id, '补充文本', [], issue.created_by);
    expect(fixture.log).toHaveBeenCalledWith(issue.created_by, 'FEEDBACK_USER_REPLIED', { issue_id: issue.id, has_images: false });
  });

  it('keeps the administrator reply and status audit while reading back through the same thread', async () => {
    fixture.open.mockResolvedValueOnce({ comments: [], readAt: receipt }).mockResolvedValueOnce({ comments: [{ ...comment, is_admin: true }], readAt: receipt });
    fixture.list.mockResolvedValueOnce([issue]).mockResolvedValue([{ ...issue, status: 'in_progress' }]);
    render(<IssueManager adminEmail="admin@example.test" />);
    fireEvent.click(await screen.findByRole('button', { name: /隔离反馈/ }));
    await screen.findByText('暂无沟通记录');
    fireEvent.change(screen.getByPlaceholderText('输入回复，例如：问题已经定位，正在处理。'), { target: { value: '管理员回复' } });
    fireEvent.click(screen.getByRole('button', { name: '更多回复动作' }));
    fireEvent.click(screen.getByRole('button', { name: '回复并开始处理' }));
    expect(await screen.findByText(comment.content)).toBeVisible();
    expect(within(screen.getByRole('region', { name: '反馈详情' })).getByLabelText('状态')).toHaveValue('in_progress');
    expect(fixture.adminReply).toHaveBeenCalledExactlyOnceWith({ issueId: issue.id, content: '管理员回复', images: [], nextStatus: 'in_progress' });
    expect(fixture.log).toHaveBeenCalledWith('admin@example.test', 'FEEDBACK_STATUS_CHANGED', { issue_id: issue.id, old_status: 'open', new_status: 'in_progress' });
  });
});

it('opens a converted development plan from the feedback details', async () => {
  fixture.convert.mockResolvedValue({ id: 'plan-42' });
  render(<IssueManager adminEmail="admin@example.test" />);
  fireEvent.click(await screen.findByRole('button', { name: /隔离反馈/ }));
  fireEvent.click(screen.getByRole('button', { name: '转为开发计划' }));
  const link = await screen.findByRole('link', { name: '已转入开发计划，去查看' });
  expect(link).toHaveAttribute('href', '/admin?section=pm&tab=plans&plan=plan-42');
  expect(fixture.convert).toHaveBeenCalledExactlyOnceWith(issue.id);
});

it.each(['feedback', 'feedbackReply', 'issueReply'] as const)('打开 %s 时只在开始录入后加载私稿，不自动发出', async kind => {
  const ws = formHarness();
  const body = '找回尚未提交的文字';
  try {
    if (kind === 'feedback') ws.seed(formDraft(kind), { title: '草稿标题', description: body, category: 'data', module: 'map', originals: [] });
    else ws.seed(kind === 'feedbackReply' ? formDraft(kind, issue.id, 'reply') : formDraft(kind, issue.id), { reply: body, originals: [] });
    if (kind === 'issueReply') {
      render(<IssueManager adminEmail="admin@example.test" />);
      fireEvent.click(await screen.findByRole('button', { name: /隔离反馈/ }));
      await screen.findByText('暂无沟通记录');
      expect(ws.actions).toHaveLength(0);
      fireEvent.focus(screen.getByPlaceholderText('输入回复，例如：问题已经定位，正在处理。'));
    } else {
      render(<FeedbackPanel userId={ws.owner} userEmail={issue.created_by} userName="隔离用户" />);
      await screen.findByLabelText('1 条新动态');
      fireEvent.click(screen.getByRole('button', { name: /问题与建议/ }));
      if (kind === 'feedback') {
        fireEvent.click(screen.getByRole('tab', { name: '提交反馈' }));
        expect(ws.actions).toHaveLength(0);
        fireEvent.focus(screen.getByRole('textbox', { name: '补充说明' }));
      } else {
        fireEvent.click(await screen.findByRole('button', { name: /隔离反馈/ }));
        await screen.findByText('管理员暂未回复');
        expect(ws.actions).toHaveLength(0);
        fireEvent.focus(screen.getByPlaceholderText('补充说明或回复管理员…'));
      }
    }
    fireEvent.click(await screen.findByRole('button', { name: '继续编辑' }));
    expect(await screen.findByDisplayValue(body)).toBeVisible();
    if (kind === 'feedback') expect(screen.getByDisplayValue('草稿标题')).toBeVisible();
    expect(fixture.reply).not.toHaveBeenCalled();
    expect(fixture.adminReply).not.toHaveBeenCalled();
    expect(ws.first().status).toBe('active');
  } finally { cleanup(); ws.restore(); }
});

it('同一事项丢回执后重选，管理员必须带同一草稿版本重试', async () => {
  const ws = formHarness();
  try {
    fixture.adminReply.mockRejectedValueOnce(new Error('回执未收到')).mockResolvedValueOnce(undefined);
    render(<IssueManager adminEmail="admin@example.test" />);
    const open = await screen.findByRole('button', { name: /隔离反馈/ });
    fireEvent.click(open);
    await screen.findByText('暂无沟通记录');
    const box = screen.getByPlaceholderText('输入回复，例如：问题已经定位，正在处理。');
    fireEvent.change(box, { target: { value: '确认收到问题' } });
    fireEvent.click(screen.getByRole('button', { name: '更多回复动作' }));
    const send = screen.getByRole('button', { name: '回复并开始处理' });
    fireEvent.click(send);
    await screen.findByText('回执未收到');
    fireEvent.click(open);
    expect(box).toHaveValue('确认收到问题');
    fireEvent.click(screen.getByRole('button', { name: '更多回复动作' }));
    fireEvent.click(screen.getByRole('button', { name: '回复并开始处理' }));
    await waitFor(() => expect(fixture.adminReply).toHaveBeenCalledTimes(2));
    const first = fixture.adminReply.mock.calls[0][0].draft;
    expect(first).toBeDefined();
    expect(fixture.adminReply.mock.calls[1][0].draft).toMatchObject({ id: first.id, version: first.version });
  } finally { cleanup(); ws.restore(); }
});

it.each(['', '请看附件'])('用户回复丢回执，回列表再进入需连同原图和正文恢复后再发，正文为 %s', async answer => {
  const ws = formHarness();
  try {
    vi.stubGlobal('URL', class extends URL { static createObjectURL = () => 'blob:test'; static revokeObjectURL = vi.fn(); });
    let saved: File | undefined;
    const picture = new File(['screenshot'], '反馈.png', { type: 'image/png' });
    vi.spyOn(draftStore, 'original').mockImplementation(async (_scope, _slot, file) => saved = file ?? saved);
    vi.spyOn(transfers, 'attachmentTransfer').mockImplementation((scope, file) => async () => {
      const file_id = crypto.randomUUID();
      return { file_id, name: file.name, size: file.size, media_type: file.type,
        object_path: [scope.owner_id, ws.first().id, file_id].join('/') };
    });
    fixture.reply.mockRejectedValueOnce(new Error('回执未收到')).mockResolvedValueOnce(undefined);
    render(<FeedbackPanel userId={ws.owner} userEmail={issue.created_by} userName="隔离用户" />);
    await screen.findByLabelText('1 条新动态');
    fireEvent.click(screen.getByRole('button', { name: /问题与建议/ }));
    const select = async () => {
      fireEvent.click(await screen.findByRole('button', { name: /隔离反馈/ }));
      await screen.findByText('管理员暂未回复');
      return screen.getByPlaceholderText('补充说明或回复管理员…');
    };
    const box = await select();
    if (answer) fireEvent.change(box, { target: { value: answer } });
    fireEvent.change(box.closest('form')!.querySelector('input[type=file]')!, { target: { files: [picture] } });
    await screen.findByText(/原件已上云 1\/1/, undefined, { timeout: 4000 });
    fireEvent.submit(box.closest('form')!);
    await screen.findByText('回执未收到');
    fireEvent.click(screen.getByRole('button', { name: '返回' }));
    const again = await select();
    const submit = screen.getByRole('button', { name: '补充说明' });
    expect(submit).toBeDisabled();
    fireEvent.submit(again.closest('form')!);
    expect(fixture.reply).toHaveBeenCalledTimes(1);
    fireEvent.focus(again);
    fireEvent.click(await screen.findByRole('button', { name: '继续编辑' }));
    expect(await screen.findByRole('img', { name: picture.name })).toBeVisible();
    expect(again).toHaveValue(answer);
    await waitFor(() => expect(submit).toBeEnabled());
    fireEvent.click(submit);
    await waitFor(() => expect(fixture.reply).toHaveBeenCalledTimes(2));
    const first = fixture.reply.mock.calls[0][4];
    expect(first).toBeDefined();
    expect(fixture.reply.mock.calls[1][4]).toMatchObject({ id: first.id, version: first.version });
  } finally { cleanup(); ws.restore(); }
}, 10000);
