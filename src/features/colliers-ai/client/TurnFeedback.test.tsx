import { formHarness } from '@/src/lib/drafts/__tests__/formHarness';
import { formDraft } from '@/src/lib/drafts/registry';
import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { TurnFeedback } from './TurnFeedback';
import { saveTurnFeedback } from './api';

vi.mock('./api', () => ({ saveTurnFeedback: vi.fn() }));
const save = vi.mocked(saveTurnFeedback);
beforeEach(() => save.mockReset());

it('有用反馈即时显示标记，失败后可重试', async () => {
  save.mockRejectedValueOnce(new Error('offline fixture')).mockResolvedValueOnce(undefined);
  render(<TurnFeedback conversationId="conversation" messageId="reply" />);
  fireEvent.click(screen.getByRole('button', { name: '有用' }));
  expect(screen.getByRole('status')).toHaveTextContent('已标记有用');
  expect(await screen.findByRole('alert')).toHaveTextContent('反馈未提交');
  fireEvent.click(screen.getByRole('button', { name: '有用' }));
  expect(save).toHaveBeenLastCalledWith('conversation', 'reply', { rating: 'helpful' });
  expect(await screen.findByText('已标记有用')).toBeInTheDocument();
});

it('有误反馈原地展开，可取消，选择原因后提交可选备注', async () => {
  save.mockResolvedValue(undefined);
  render(<TurnFeedback conversationId="conversation" messageId="reply" />);
  fireEvent.click(screen.getByRole('button', { name: '有误' }));
  expect(screen.getByRole('combobox')).toHaveFocus();
  expect(screen.getByRole('button', { name: '提交' })).toBeDisabled();
  fireEvent.change(screen.getByRole('textbox'), { target: { value: '临时备注' } });
  fireEvent.click(screen.getByRole('button', { name: '取消' }));
  expect(save).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '有误' }));
  expect(screen.getByRole('textbox')).toHaveValue('');
  fireEvent.change(screen.getByRole('combobox'), { target: { value: 'wrong_scope' } });
  fireEvent.change(screen.getByRole('textbox'), { target: { value: '  仍沿用旧季度  ' } });
  fireEvent.click(screen.getByRole('button', { name: '提交' }));
  expect(save).toHaveBeenCalledWith('conversation', 'reply', {
    rating: 'needs_fix', reasonTag: 'wrong_scope', note: '仍沿用旧季度',
  });
  expect(await screen.findByRole('status')).toHaveTextContent('已收到反馈');
});

it('仅在评价时查找当前会话中该条回复的说明，恢复后必须主动提交', async () => {
  const ws = formHarness();
  try {
    ws.seed(formDraft('aiFeedback', 'other', 'reply'), { reasonTag: 'wrong_scope', note: '其他会话' });
    ws.seed(formDraft('aiFeedback', 'conversation', 'reply'), { reasonTag: 'wrong_scope', note: '季度不一致' });
    const page = render(<TurnFeedback conversationId="conversation" messageId="reply" />);
    expect(ws.actions).toHaveLength(0);
    fireEvent.click(screen.getByRole('button', { name: '有误' }));
    fireEvent.click(await screen.findByRole('button', { name: '继续编辑' }));
    expect(screen.getByRole('textbox')).toHaveValue('季度不一致');
    expect(screen.getByRole('combobox')).toHaveValue('wrong_scope');
    expect(save).not.toHaveBeenCalled();
    page.unmount();
  } finally { ws.restore(); }
});
