import { act, fireEvent, render, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MapQuerySelection } from '../MapQuerySelection';

const mock = vi.hoisted(() => ({ capabilities: vi.fn(), push: vi.fn(), target: null as string | null,
  session: { role: 'admin', user: { id: 'actor' }, sessionId: 'session', session: { user: { id: 'actor' } } } }));
vi.mock('@/src/features/colliers-ai/client/http', () => ({ fetchAiStatus: mock.capabilities }));
vi.mock('@/src/components/SessionProvider', () => ({ useAppSession: () => ({ session: mock.session }) }));
vi.mock('@/src/services/impersonationHeaders', () => ({ getImpersonationTargetUserId: () => mock.target }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: mock.push }) }));
const id = '10000000-0000-4000-8000-000000000002';
beforeEach(() => {
  vi.clearAllMocks();
  mock.target = null;
  mock.session.sessionId = 'session';
  mock.capabilities.mockResolvedValue({ enabled: true });
});

describe('AI map authorization bridge', () => {
  it('opens a building draft in Colliers AI and hides actions after revocation or impersonation', async () => {
    const popup = document.createElement('div');
    popup.className = 'building-popup';
    popup.dataset.buildingId = id;
    popup.innerHTML = '<button data-map-action="building-ai" hidden>AI 分析</button>';
    document.body.append(popup);
    const view = render(<MapQuerySelection />);
    try {
      const button = popup.querySelector('button')!;
      await waitFor(() => expect(button.hidden).toBe(false));
      fireEvent.click(button);
      expect(mock.push).toHaveBeenCalledWith(`/ai?new=1&aiIntent=profile&aiBuilding=${id}`);
      mock.capabilities.mockResolvedValueOnce({ enabled: false });
      fireEvent.focus(window);
      await waitFor(() => expect(button.hidden).toBe(true));
      fireEvent.focus(window);
      await waitFor(() => expect(button.hidden).toBe(false));
      mock.target = 'impersonated';
      view.rerender(<MapQuerySelection />);
      await waitFor(() => expect(button.hidden).toBe(true));
      fireEvent.click(button);
      expect(mock.push).toHaveBeenCalledTimes(1);
      const recheck = Promise.withResolvers<{ enabled: boolean }>();
      mock.capabilities.mockReturnValueOnce(recheck.promise);
      mock.target = null;
      view.rerender(<MapQuerySelection />);
      expect(button.hidden).toBe(true);
      await act(async () => recheck.resolve({ enabled: true }));
      expect(button.hidden).toBe(false);
    } finally { popup.remove(); }
  });

  it('aborts stale status reads and removes lifecycle listeners on unmount', async () => {
    let resolve!: (value: { enabled: boolean }) => void;
    mock.capabilities.mockImplementationOnce(() => new Promise(done => { resolve = done; }));
    const view = render(<MapQuerySelection />);
    const signal = mock.capabilities.mock.calls[0][0] as AbortSignal;
    mock.session.sessionId = 'new-session';
    view.rerender(<MapQuerySelection />);
    expect(signal.aborted).toBe(true);
    await act(async () => resolve({ enabled: false }));
    view.unmount();
    fireEvent.focus(window);
    expect(mock.capabilities).toHaveBeenCalledTimes(2);
  });
});
