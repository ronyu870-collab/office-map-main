import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { HomeAiEntry } from '../HomeAiEntry';
import { readQuestionHandoff } from '@/src/features/colliers-ai/client/drafts';

const mocks = vi.hoisted(() => ({ capabilities: vi.fn(), navigate: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: mocks.navigate }) }));
vi.mock('@/src/features/colliers-ai/client/http', async importOriginal => ({
  ...await importOriginal<typeof import('@/src/features/colliers-ai/client/http')>(), fetchAiStatus: mocks.capabilities,
}));
const scope = { actorId: 'admin', effectiveId: 'admin', sessionId: 'session', targetId: null };

beforeEach(() => {
  window.history.replaceState(null, '', '/');
  mocks.capabilities.mockReset().mockResolvedValue({ enabled: true });
  mocks.navigate.mockReset();
});
afterEach(() => { cleanup(); sessionStorage.clear(); });

it('keeps the modern homepage input focused through renewal and IME and hands off the question', async () => {
  render(<HomeAiEntry scope={scope} />);
  const input = await screen.findByRole<HTMLTextAreaElement>('textbox', { name: '输入研究问题' });
  input.focus();
  await act(async () => {
    fireEvent.input(input, { target: { value: '比较北京办公租金' } });
  });
  expect(input).toHaveValue('比较北京办公租金');
  input.setSelectionRange(3, 3);
  fireEvent.compositionStart(input);
  fireEvent.keyDown(input, { key: 'Enter', keyCode: 229 });
  expect(mocks.navigate).not.toHaveBeenCalled();
  await act(async () => { fireEvent.focus(window); });
  expect(mocks.capabilities).toHaveBeenCalledTimes(2);
  expect(screen.getByRole('textbox', { name: '输入研究问题' })).toBe(input);
  expect(input).toHaveFocus();
  expect([input.selectionStart, input.selectionEnd]).toEqual([3, 3]);
  fireEvent.compositionEnd(input);
  fireEvent.keyDown(input, { key: 'Enter' });
  const href = new URL(mocks.navigate.mock.calls[0][0], 'https://office.example');
  expect(href.pathname).toBe('/ai');
  expect(readQuestionHandoff(href.searchParams.get('handoff'), scope)).toBe('比较北京办公租金');
});

it('closes the entry on revocation and never restores old requests', async () => {
  render(<HomeAiEntry scope={scope} />);
  await screen.findByRole('textbox', { name: '输入研究问题' });
  expect(screen.queryByRole('button', { name: '恢复上次' })).toBeNull();
  mocks.capabilities.mockResolvedValueOnce({ enabled: false });
  fireEvent.focus(window);
  await waitFor(() => expect(screen.queryByRole('textbox')).not.toBeInTheDocument());
  expect(screen.queryByText('今天想研究什么？')).not.toBeInTheDocument();
  expect(mocks.navigate).not.toHaveBeenCalled();
});

it('retains the draft on transient errors and prevents submission until access is verified', async () => {
  render(<HomeAiEntry scope={scope} />);
  const input = await screen.findByRole('textbox', { name: '输入研究问题' });
  fireEvent.change(input, { target: { value: '租金走势' } });
  mocks.capabilities.mockRejectedValueOnce(new Error('offline'));
  fireEvent.focus(window);
  await waitFor(() => expect(input).toBeDisabled());
  expect(input).toHaveValue('租金走势');
  fireEvent.focus(window);
  await waitFor(() => expect(input).toBeEnabled());
  expect(input).toHaveValue('租金走势');
});

it('keeps character input, focus, selection and IME across pending and result updates', async () => {
  render(<HomeAiEntry scope={scope} />);
  const input = await screen.findByRole<HTMLTextAreaElement>('textbox', { name: '输入研究问题' });
  input.focus();
  let finish!: (value: { enabled: boolean }) => void;
  mocks.capabilities.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  fireEvent.focus(window);
  fireEvent.compositionStart(input);
  fireEvent.change(input, { target: { value: '北京租金' } });
  input.setSelectionRange(2, 4);
  expect(input).toHaveFocus();
  await act(async () => { finish({ enabled: true }); });
  expect(screen.getByRole('textbox', { name: '输入研究问题' })).toBe(input);
  expect(input).toHaveFocus();
  expect(input).toHaveValue('北京租金');
  expect([input.selectionStart, input.selectionEnd]).toEqual([2, 4]);
  fireEvent.keyDown(input, { key: 'Enter', keyCode: 229 });
  expect(mocks.navigate).not.toHaveBeenCalled();
  fireEvent.compositionEnd(input);
});

it('links Colliers AI and the empty-state button directly to /ai and switches to submit once text is typed', async () => {
  render(<HomeAiEntry scope={scope} />);
  const input = await screen.findByRole<HTMLTextAreaElement>('textbox', { name: '输入研究问题' });
  expect(screen.getByRole('link', { name: '进入 Colliers AI 工作台' })).toHaveAttribute('href', '/ai');
  expect(screen.getByRole('link', { name: '进入工作台' })).toHaveAttribute('href', '/ai');
  expect(screen.queryByRole('button', { name: '发送问题' })).not.toBeInTheDocument();

  fireEvent.change(input, { target: { value: 'CBD 租金' } });
  expect(screen.getByRole('link', { name: '进入 Colliers AI 工作台' })).toHaveAttribute('href', '/ai');
  expect(screen.queryByRole('link', { name: '进入工作台' })).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: '发送问题' })).toBeEnabled();

  fireEvent.change(input, { target: { value: '   ' } });
  expect(screen.getByRole('link', { name: '进入工作台' })).toHaveAttribute('href', '/ai');

  mocks.capabilities.mockRejectedValueOnce(new Error('offline'));
  fireEvent.focus(window);
  await waitFor(() => expect(input).toBeDisabled());
  expect(screen.queryByRole('link', { name: '进入 Colliers AI 工作台' })).not.toBeInTheDocument();
  expect(screen.queryByRole('link', { name: '进入工作台' })).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: '进入工作台' })).toBeDisabled();
});
