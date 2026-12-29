import * as React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import IssueManager from '../IssueManager';

const api = vi.hoisted(() => ({
  list: vi.fn(), open: vi.fn(), reply: vi.fn(), upload: vi.fn(), create: vi.fn(),
  remove: vi.fn(), priority: vi.fn(), status: vi.fn(),
}));
vi.mock('@/src/services/feedbackThread', async load => ({ ...await load<object>(), openFeedbackThread: api.open }));
vi.mock('@/src/services/feedbackAdminApi', () => ({
  getAdminFeedbackIssues: api.list, adminReplyToFeedback: api.reply, createAdminFeedback: api.create,
  deleteAdminFeedback: api.remove, updateAdminFeedbackPriority: api.priority, updateAdminFeedbackStatus: api.status,
}));
vi.mock('@/src/services/devPlanApi', () => ({ convertFeedbackToDevPlan: vi.fn() }));
vi.mock('@/src/services/adminApi', () => ({ uploadIssueImage: api.upload }));
vi.mock('@/src/utils/audit', () => ({ logAction: vi.fn() }));

const first = {
  id: 'one', title: '东楼问题', source: 'user_feedback', status: 'open', category: 'bug',
  module: 'general', priority: 'medium', description: '', images: [], created_by: 'test@example.test',
  created_at: '2026-12-01T04:00:00Z',
};
const other = { ...first, id: 'two', title: '西楼问题', status: 'in_progress' };
const props = { adminEmail: 'admin@example.test' };
const detail = () => within(screen.getByRole('region', { name: '反馈详情' }));
const input = () => detail().getByRole('textbox', { name: '回复用户' });
const send = () => detail().getByRole('button', { name: '仅回复' });
const type = (text: string) => fireEvent.change(input(), { target: { value: text } });
const select = async (issue = first) => {
  fireEvent.click(await screen.findByRole('button', { name: new RegExp(issue.title) }));
  await detail().findByText('暂无沟通记录');
};
const upload = () => fireEvent.change(input().closest('section')!.querySelector('input[type=file]')!, {
  target: { files: [new File(['image'], 'sample.png', { type: 'image/png' })] },
});

beforeEach(() => {
  vi.resetAllMocks();
  api.list.mockResolvedValue([first, other]);
  api.open.mockResolvedValue({ comments: [], readAt: first.created_at });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); window.history.replaceState({}, '', '/'); });

it('keeps per-issue drafts across reselection and attaches a delayed upload only to its original issue', async () => {
  const uploading = Promise.withResolvers<string>();
  vi.stubGlobal('URL', class extends URL { static createObjectURL = () => 'blob:test'; static revokeObjectURL = vi.fn(); });
  api.upload.mockReturnValueOnce(uploading.promise).mockResolvedValueOnce('/east.png');
  render(<IssueManager {...props} />);
  await select();
  type('关于东楼');
  await select();
  expect(api.open).toHaveBeenCalledTimes(1);
  expect(input()).toHaveValue('关于东楼');
  upload();
  expect(api.upload).not.toHaveBeenCalled();
  expect(detail().getByRole('img', { name: 'sample.png' })).toBeVisible();
  const submit = send();
  fireEvent.click(submit);
  expect(submit).toBeDisabled();
  await waitFor(() => expect(api.upload).toHaveBeenCalledTimes(1));
  expect(detail().getByRole('button', { name: '更多回复动作' })).toBeDisabled();
  await select(other);
  expect(input()).toHaveValue('');
  type('关于西楼');
  await act(async () => uploading.reject(new Error('暂时无法确认上传')));
  expect(detail().queryByRole('img')).toBeNull();
  expect(send()).toBeEnabled();
  await select();
  expect(input()).toHaveValue('关于东楼');
  expect(detail().getByRole('alert')).toHaveTextContent('暂时无法确认上传');
  expect(detail().getByRole('img', { name: 'sample.png' })).toBeVisible();
  await select();
  expect(detail().getByRole('img', { name: 'sample.png' })).toBeVisible();
  fireEvent.click(send());
  await waitFor(() => expect(input()).toHaveValue(''));
  expect(api.upload.mock.calls[1][2]).toBe(api.upload.mock.calls[0][2]);
  expect(api.reply).toHaveBeenCalledExactlyOnceWith({ issueId: first.id, content: '关于东楼', images: ['/east.png'], nextStatus: null });
  expect(detail().queryByRole('img')).toBeNull();
  await select(other);
  expect(input()).toHaveValue('关于西楼');
});

it('locks the pending reply, keeps failed drafts, and never clears a different thread on success', async () => {
  const sending = Promise.withResolvers<void>();
  api.reply.mockRejectedValueOnce(new Error('提交失败')).mockReturnValueOnce(sending.promise);
  render(<IssueManager {...props} />);
  await select();
  type('请核实');
  fireEvent.click(send());
  expect(await detail().findByRole('alert')).toHaveTextContent('提交失败');
  expect(input()).toHaveValue('请核实');
  fireEvent.click(send());
  expect(input()).toBeDisabled();
  expect(detail().getByRole('button', { name: '添加截图' })).toBeDisabled();
  expect(detail().queryByRole('alert')).toBeNull();
  await select(other);
  type('新草稿');
  await act(async () => sending.resolve());
  expect(input()).toHaveValue('新草稿');
  await select();
  expect(input()).toHaveValue('请核实');
  expect(send()).toBeDisabled();
  expect(detail().getByText(/切换期间.*已发送/)).toBeVisible();
  fireEvent.click(detail().getByRole('button', { name: '清空已发送内容' }));
  expect(input()).toHaveValue('');
  expect(api.reply).toHaveBeenCalledTimes(2);
});

it('fetches once for a just-arrived notification and keeps the previous draft', async () => {
  api.list.mockResolvedValueOnce([first])
  const view = render(<IssueManager {...props} issueId="one" />)
  await detail().findByRole('heading', { name: first.title })
  type('待发')
  view.rerender(<IssueManager {...props} issueId="two" />)
  expect(await detail().findByRole('heading', { name: other.title })).toBeVisible()
  expect(api.list).toHaveBeenCalledTimes(2)
  expect(input()).toHaveValue('')
  await select(first)
  expect(input()).toHaveValue('待发')
})

it('keeps manual search after the updated selection returns through the router', async () => {
  window.history.replaceState({}, '', '/admin?section=operations&tab=feedback');
  const view = render(<IssueManager {...props} />);
  const search = screen.getByPlaceholderText('搜索反馈');
  fireEvent.change(search, { target: { value: '西楼' } });
  await select(other);
  const selected = new URLSearchParams(location.search).get('issueId');
  expect(selected).toBe(other.id);
  view.rerender(<IssueManager {...props} issueId={selected} />);
  expect(await detail().findByRole('heading', { name: other.title })).toBeVisible();
  expect(search).toHaveValue('西楼');
  expect(api.open).toHaveBeenCalledTimes(1);
  view.rerender(<IssueManager {...props} issueId={first.id} />);
  expect(await detail().findByRole('heading', { name: first.title })).toBeVisible();
  expect(search).toHaveValue('');
  expect(api.open).toHaveBeenCalledTimes(2);
});

it('opens a URL target once, reacts to a new prop, and blocks hidden or missing targets', async () => {
  window.history.replaceState({}, '', '/admin?section=operations&tab=feedback&issueId=two');
  const view = render(<IssueManager {...props} />);
  expect(await detail().findByRole('heading', { name: other.title })).toBeVisible();
  await select();
  type('保留');
  fireEvent.change(screen.getByPlaceholderText('搜索反馈'), { target: { value: '西楼' } });
  expect(detail().getByText(/东楼问题.*不在当前筛选结果/)).toBeVisible();
  expect(detail().queryByRole('textbox')).toBeNull();
  fireEvent.click(detail().getByRole('button', { name: '清除筛选并查看' }));
  expect(input()).toHaveValue('保留');
  fireEvent.click(screen.getByRole('button', { name: '刷新' }));
  await waitFor(() => expect(screen.getByRole('button', { name: '刷新' })).toBeEnabled());
  expect(input()).toHaveValue('保留');
  view.rerender(<IssueManager {...props} issueId="missing" />);
  expect(await detail().findByText(/未找到.*工单/)).toBeVisible();
  expect(detail().queryByRole('textbox')).toBeNull();
  view.rerender(<IssueManager {...props} issueId="two" />);
  expect(await detail().findByRole('heading', { name: other.title })).toBeVisible();
  expect(input()).toHaveValue('');
});

it('removes only the current feedback id from the URL after a confirmed deletion', async () => {
  vi.spyOn(window, 'confirm').mockReturnValue(true);
  window.history.replaceState({}, '', '/admin?section=operations&tab=feedback&issueId=one#detail');
  render(<IssueManager {...props} />);
  await detail().findByRole('heading', { name: first.title });
  api.list.mockResolvedValue([other]);
  fireEvent.click(detail().getByRole('button', { name: '删除' }));
  await waitFor(() => expect(location.search + location.hash).toBe('?section=operations&tab=feedback#detail'));
  expect(api.remove).toHaveBeenCalledTimes(1);
});

it('serializes status, priority and delete, clears stale errors, and respects a switch while deleting', async () => {
  vi.spyOn(window, 'confirm').mockReturnValue(true);
  const status = Promise.withResolvers<void>();
  const priority = Promise.withResolvers<void>();
  const remove = Promise.withResolvers<void>();
  api.status.mockReturnValue(status.promise);
  api.priority.mockReturnValue(priority.promise);
  api.remove.mockReturnValue(remove.promise);
  render(<IssueManager {...props} />);
  await select();
  const state = detail().getByLabelText('状态');
  const level = detail().getByLabelText('优先级');
  const del = detail().getByRole('button', { name: '删除' });
  fireEvent.change(state, { target: { value: 'resolved' } });
  expect(state).toBeDisabled();
  expect(level).toBeDisabled();
  expect(del).toBeDisabled();
  fireEvent.change(state, { target: { value: 'duplicate' } });
  expect(api.status).toHaveBeenCalledTimes(1);
  await act(async () => status.reject(new Error('状态更新未完成')));
  expect(detail().getByRole('alert')).toHaveTextContent('状态更新未完成');
  fireEvent.change(level, { target: { value: 'high' } });
  expect(state).toBeDisabled();
  expect(level).toBeDisabled();
  expect(detail().queryByRole('alert')).toBeNull();
  await act(async () => priority.reject(new Error('优先级未更新')));
  expect(detail().getByRole('alert')).toHaveTextContent('优先级未更新');
  fireEvent.click(del);
  fireEvent.click(del);
  expect(api.remove).toHaveBeenCalledTimes(1);
  expect(detail().queryByRole('alert')).toBeNull();
  expect(input()).toBeDisabled();
  await select(other);
  type('未受影响');
  api.list.mockResolvedValue([other]);
  await act(async () => remove.resolve());
  expect(input()).toHaveValue('未受影响');
  expect(screen.queryByRole('button', { name: /东楼问题/ })).toBeNull();
});

it('restores focus on Escape and guards all close paths and form values while creating', async () => {
  const saving = Promise.withResolvers<void>();
  api.create.mockReturnValue(saving.promise);
  render(<IssueManager {...props} />);
  const trigger = await screen.findByRole('button', { name: '新建内部问题' });
  trigger.focus();
  fireEvent.click(trigger);
  const dialog = await screen.findByRole('dialog', { name: '新建内部问题' });
  expect(within(dialog).getByLabelText('标题')).toHaveFocus();
  fireEvent.keyDown(dialog, { key: 'Escape' });
  expect(trigger).toHaveFocus();
  fireEvent.click(trigger);
  const reopened = screen.getByRole('dialog');
  const title = within(reopened).getByLabelText('标题');
  fireEvent.change(title, { target: { value: '隔离测试' } });
  fireEvent.click(within(reopened).getByRole('button', { name: '创建' }));
  expect(title).toBeDisabled();
  expect(within(reopened).getByRole('button', { name: '取消' })).toBeDisabled();
  fireEvent.keyDown(reopened, { key: 'Escape' });
  fireEvent.mouseDown(reopened.parentElement!);
  expect(screen.getByRole('dialog')).toBeVisible();
  await waitFor(() => expect(api.create).toHaveBeenCalledTimes(1));
  await act(async () => saving.resolve());
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(trigger).toHaveFocus();
});

it('refreshes the selected conversation, including a direct link missing from the first response', async () => {
  api.list.mockResolvedValueOnce([other]);
  render(<IssueManager {...props} issueId="one" />);
  await detail().findByText(/未找到.*工单/);
  fireEvent.click(screen.getByRole('button', { name: '刷新' }));
  await waitFor(() => expect(api.open).toHaveBeenCalledTimes(1));
  await detail().findByText('暂无沟通记录');
  type('保留待发文字');
  api.open.mockResolvedValueOnce({
    readAt: first.created_at,
    comments: [{ ...first, id: 'new', issue_id: 'one', kind: 'comment', content: '已补充说明' }],
  });
  fireEvent.click(screen.getByRole('button', { name: '刷新' }));
  expect(await detail().findByText('已补充说明')).toBeVisible();
  expect(input()).toHaveValue('保留待发文字');
  fireEvent.click(send());
  await waitFor(() => expect(api.reply).toHaveBeenCalledTimes(1));
});
