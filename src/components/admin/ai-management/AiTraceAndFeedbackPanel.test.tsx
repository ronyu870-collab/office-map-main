import * as React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { AiTraceAndFeedbackPanel } from './AiTraceAndFeedbackPanel';
import { ManagementError } from '@/src/services/aiManagementClient';

const { request } = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock('@/src/services/aiManagementClient', async original => ({
  ...await original<typeof import('@/src/services/aiManagementClient')>(), requestTraceReview: request,
}));
const scope = { actorId: 'admin', sessionId: 'current' };
const entry = { id: 'entry', question: '金融街最高的楼多高？', answer_summary: '合成金融大厦高 210 米。',
  actor_name: '林悦', created_at: '2026-12-15T01:00:00Z', selected_model: 'fixture', latency_ms: 2400,
  error_tags: [], review_notes: null, review_status: 'pending', reviewed_at: null };
const board = { summary: { total: 1, models: [], qa_ms: null, ppt_ms: 4300, failure_rate: 0, retry_rate: 0.25 },
  job_total: 1, jobs: [{ job_id: 'job', actor_id: 'actor', actor_name: '陈晨', finished_at: entry.created_at,
    latency_ms: 8000, status: 'partial', slide_count: 4, successful_pages: 3, failed_pages: 1, remaining_pages: 0, retry_rate: 0.25 }],
  runs: [{ id: 'trace', request_kind: 'ppt_generate', actor_name: '陈晨', created_at: entry.created_at,
    latency_ms: 4300, status: 'partial', slide_count: 4, retry_count: 1, failed_slide_count: 1,
    retry_reasons: [{ event: 'retry', reason: 'timeout', page_number: 2 }] }], feedback: [entry], feedback_total: 1 };

afterEach(() => {
  cleanup(); request.mockReset();
  Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
});

it('展开逐页原因、编辑复盘、提交版本后回读并组合筛选', async () => {
  request.mockResolvedValue(board);
  render(<AiTraceAndFeedbackPanel scope={scope} actor="actor" />);
  expect(await screen.findByText(entry.question)).toBeVisible();
  expect(request.mock.calls[0][2]).toContain('actor=actor');
  expect(screen.getByRole('heading', { name: '整稿任务 · 1 项' })).toBeVisible();
  expect(screen.getByText('3 页成功 · 1 页失败')).toBeVisible();
  expect(screen.getByText('部分完成 · 8.0 秒')).toBeVisible();
  expect(screen.getByText('单页重试率 25%')).toBeVisible();
  fireEvent.click(screen.getByText('生成 PPT · 陈晨'));
  expect(screen.getByText('第 2 页')).toBeVisible();
  fireEvent.click(screen.getByText('填写复盘'));
  fireEvent.click(screen.getByRole('button', { name: '知识库缺漏' }));
  fireEvent.change(screen.getByRole('textbox'), { target: { value: '补充楼书' } });
  fireEvent.change(screen.getByLabelText('复盘状态'), { target: { value: 'kb_added' } });
  const body = { id: 'entry', review_status: 'kb_added', error_tags: ['知识库缺漏'], review_notes: '补充楼书', reviewed_at: null };
  request.mockResolvedValueOnce({ id: 'entry', review_status: body.review_status, reviewed_at: entry.created_at }).mockResolvedValue({ ...board,
    feedback: [{ ...entry, ...body, reviewed_at: entry.created_at }] });
  fireEvent.click(screen.getByText('保存复盘'));
  expect(await screen.findByText('复盘已保存。')).toBeVisible();
  expect(request.mock.calls[1][3]).toEqual(body);
  expect(screen.getByText('复盘备注 补充楼书')).toBeVisible();
  fireEvent.change(screen.getByLabelText('按状态筛选'), { target: { value: 'kb_added' } });
  await waitFor(() => expect(screen.getByLabelText('按错因筛选')).toBeEnabled());
  fireEvent.change(screen.getByLabelText('按错因筛选'), { target: { value: '知识库缺漏' } });
  await waitFor(() => expect(decodeURIComponent(request.mock.calls.at(-1)?.[2])).toContain('status=kb_added&tag=知识库缺漏'));
});

it('刷新时权限被撤销立即清掉已展示的问题与回答', async () => {
  request.mockResolvedValueOnce(board).mockRejectedValueOnce(new ManagementError('denied'));
  render(<AiTraceAndFeedbackPanel scope={scope} />);
  await screen.findByText(entry.question);
  fireEvent.click(screen.getByText('刷新看板'));
  expect(await screen.findByRole('alert')).toHaveTextContent('管理员本人');
  expect(screen.queryByText(entry.question)).toBeNull();
});

it('shows and clears the current member without dropping status filters', async () => {
  const clear = vi.fn();
  request.mockResolvedValue(board);
  render(<AiTraceAndFeedbackPanel scope={scope} actor="actor" actorName="林悦" onClearActor={clear} />);
  await screen.findByText(entry.question);
  expect(screen.getByText('当前成员 · 林悦')).toBeVisible();
  fireEvent.change(screen.getByLabelText('按状态筛选'), { target: { value: 'pending' } });
  await waitFor(() => expect(screen.getByRole('button', { name: '清除成员筛选' })).toBeEnabled());
  fireEvent.click(screen.getByRole('button', { name: '清除成员筛选' }));
  await waitFor(() => expect(request.mock.calls.at(-1)?.[2]).toBe('?days=7&status=pending'));
  expect(clear).toHaveBeenCalledTimes(1);
  expect(screen.queryByText(/当前成员/)).toBeNull();
});

it('keeps unsaved notes across visibility changes and refuses to post them with another revision', async () => {
  request.mockResolvedValueOnce(board).mockResolvedValueOnce({
    ...board, feedback: [{ ...entry, reviewed_at: entry.created_at, review_notes: '新的审核结果' }],
  });
  render(<AiTraceAndFeedbackPanel scope={scope} />);
  await screen.findByText(entry.question);
  fireEvent.click(screen.getByText('填写复盘'));
  const notes = screen.getByRole('textbox');
  fireEvent.change(notes, { target: { value: '本地复盘修改' } });
  for (const value of ['hidden', 'visible']) {
    Object.defineProperty(document, 'visibilityState', { value, configurable: true });
    fireEvent(document, new Event('visibilitychange'));
    expect(screen.getByRole('textbox')).toBe(notes);
    expect(notes).toHaveValue('本地复盘修改');
  }
  expect(await screen.findByRole('alert')).toHaveTextContent('已被更新');
  expect(screen.getByText('保存复盘')).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: '放弃本地修改并载入最新复盘' }));
  expect(notes).toHaveValue('新的审核结果');
  expect(screen.getByText('保存复盘')).toBeEnabled();
  expect(request.mock.calls.every(([, , , update]) => !update)).toBe(true);
});

it('preserves the confirmed review and version if the subsequent board refresh fails', async () => {
  const receipt = { id: entry.id, review_status: 'closed', reviewed_at: entry.created_at };
  request.mockResolvedValueOnce(board).mockResolvedValueOnce(receipt)
    .mockRejectedValueOnce(new ManagementError('unavailable'));
  render(<AiTraceAndFeedbackPanel scope={scope} />);
  await screen.findByText(entry.question);
  fireEvent.click(screen.getByText('填写复盘'));
  fireEvent.change(screen.getByRole('textbox'), { target: { value: '已核对原始数据' } });
  fireEvent.change(screen.getByLabelText('复盘状态'), { target: { value: 'closed' } });
  fireEvent.click(screen.getByText('保存复盘'));
  expect(await screen.findByRole('alert')).toHaveTextContent('复盘已保存，清单刷新失败，请刷新核对。');
  expect(screen.getByRole('textbox')).toHaveValue('已核对原始数据');
  expect(screen.getByLabelText('复盘状态')).toHaveValue('closed');
  expect(screen.getByText('复盘备注 已核对原始数据')).toBeVisible();
  const next = { ...receipt, reviewed_at: '2026-12-16T00:30:00Z', review_notes: '第二次复核' };
  request.mockResolvedValueOnce(next).mockResolvedValueOnce({ ...board, feedback: [{ ...entry, ...next }] });
  fireEvent.change(screen.getByRole('textbox'), { target: { value: next.review_notes } });
  fireEvent.click(screen.getByText('保存复盘'));
  await screen.findByText('复盘已保存。');
  expect(request.mock.calls[3][3]).toMatchObject({ ...receipt, review_notes: next.review_notes });
});
