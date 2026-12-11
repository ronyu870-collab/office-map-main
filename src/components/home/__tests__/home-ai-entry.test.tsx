import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { HomeAiEntry } from '../HomeAiEntry';
import { readQuestionHandoff } from '@/src/features/colliers-ai/client/drafts';

const mocks = vi.hoisted(() => ({ capabilities: vi.fn(), navigate: vi.fn(), legacyLoaded: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: mocks.navigate }) }));
vi.mock('@/src/services/trustedQueryClient', () => ({ trustedQueryClient: { capabilities: mocks.capabilities }, queryScopeKey: () => 'session' }));
vi.mock('../HomeQuery', () => {
  mocks.legacyLoaded();
  return { HomeQuery: ({ restoreRequestId }: { restoreRequestId?: string }) => <p>历史会话 {restoreRequestId}</p> };
});
const scope = { actorId: 'admin', effectiveId: 'admin', sessionId: 'session', targetId: null };

beforeEach(() => {
  window.history.replaceState(null, '', '/');
  mocks.capabilities.mockReset().mockResolvedValue({ enabled: true, newSessionV2: true, permissionRevision: 'first' });
  mocks.navigate.mockReset();
});
afterEach(() => { cleanup(); sessionStorage.clear(); });

it('keeps the modern homepage input focused through renewal and IME and hands off the question', async () => {
  render(<HomeAiEntry scope={scope} />);
  const input = await screen.findByRole<HTMLTextAreaElement>('textbox', { name: '输入研究问题' });
  input.focus();
  fireEvent.change(input, { target: { value: '比较北京办公租金' } });
  input.setSelectionRange(3, 3);
  fireEvent.compositionStart(input);
  fireEvent.keyDown(input, { key: 'Enter', keyCode: 229 });
  expect(mocks.navigate).not.toHaveBeenCalled();
  fireEvent.focus(window);
  await waitFor(() => expect(mocks.capabilities).toHaveBeenCalledTimes(2));
  expect(screen.getByRole('textbox', { name: '输入研究问题' })).toBe(input);
  expect(input).toHaveFocus();
  expect(input.selectionStart).toBe(3);
  fireEvent.compositionEnd(input);
  fireEvent.keyDown(input, { key: 'Enter' });
  const href = new URL(mocks.navigate.mock.calls[0][0], 'https://office.example');
  expect(href.pathname).toBe('/ai');
  expect(readQuestionHandoff(href.searchParams.get('handoff'), scope)).toBe('比较北京办公租金');
  expect(mocks.legacyLoaded).not.toHaveBeenCalled();
});

it('loads the older panel when the user explicitly restores a saved request', async () => {
  const requestId = 'a1234567-1234-4123-8123-123456789abc';
  sessionStorage.setItem('trusted-query:last:session', requestId);
  render(<HomeAiEntry scope={scope} />);
  fireEvent.click(await screen.findByRole('button', { name: '恢复上次' }));
  expect(await screen.findByText('历史会话 ' + requestId)).toBeVisible();
});
