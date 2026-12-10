import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ImpersonationProvider, useImpersonation } from './ImpersonationContext';

const mocks = vi.hoisted(() => {
  const admin = { id: 'synthetic-admin', email: 'admin@example.invalid' };
  const credential = { user: admin, access_token: 'synthetic-token' };
  return { admin, credential, fetch: vi.fn(), clear: vi.fn() };
});
vi.mock('@/src/services/Auth', () => ({ clearImpersonationCache: mocks.clear }));
vi.mock('@/src/services/supabaseClient', () => ({ supabase: { auth: {
  getSession: async () => ({ data: { session: mocks.credential }, error: null }),
  getUser: async () => ({ data: { user: mocks.admin }, error: null }),
} } }));
vi.mock('@/src/components/SessionProvider', () => ({ useAppSession: () => ({
  status: 'authenticated',
  session: { session: mocks.credential, role: 'admin', user: mocks.admin },
}) }));

const stateKey = '__impersonation_state';
const aiKey = 'colliers-ai-v2:drafts:synthetic-admin';
const quarterKey = 'quarterly-draft:v1:synthetic-admin:2026:Q4:GradeA';

function Probe() {
  const simulation = useImpersonation();
  const [error, setError] = useState('');
  return <>
    <div role="status">{simulation.targetUserId || 'owner'}</div>
    {error && <p role="alert">{error}</p>}
    <button onClick={() => void simulation.startImpersonation('synthetic-target', mocks.admin.id, new AbortController().signal)
      .catch((failure: Error) => setError(failure.message))}>enter</button>
    <button onClick={() => simulation.stopImpersonation()}>exit</button>
  </>;
}

beforeEach(() => {
  sessionStorage.clear();
  localStorage.clear();
  sessionStorage.setItem(aiKey, 'untouched AI draft');
  localStorage.setItem(quarterKey, 'untouched quarterly draft');
  mocks.clear.mockImplementation(() => sessionStorage.removeItem(stateKey));
  mocks.fetch.mockReset().mockImplementation(async (_url: string, request?: RequestInit) =>
    request?.method === 'POST' ? Response.json({ success: true }) : Response.json({
      user_id: 'synthetic-target', email: 'target@example.invalid', displayName: 'Synthetic Target', role: 'editor',
    }));
  vi.stubGlobal('fetch', mocks.fetch);
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it('preserves recovery drafts on entry and can exit when the audit request fails', async () => {
  render(<ImpersonationProvider><Probe /></ImpersonationProvider>);
  fireEvent.click(screen.getByRole('button', { name: 'enter' }));
  await screen.findByText('synthetic-target');
  expect(sessionStorage.getItem(aiKey)).toBe('untouched AI draft');
  expect(localStorage.getItem(quarterKey)).toBe('untouched quarterly draft');

  mocks.fetch.mockRejectedValueOnce(new Error('offline'));
  fireEvent.click(screen.getByRole('button', { name: 'exit' }));
  await screen.findByText('owner');
  expect(sessionStorage.getItem(stateKey)).toBeNull();
  expect(sessionStorage.getItem(aiKey)).toBe('untouched AI draft');
  expect(localStorage.getItem(quarterKey)).toBe('untouched quarterly draft');
});

it('reports a blocked browser session store without entering a transient simulation', async () => {
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('blocked'); });
  render(<ImpersonationProvider><Probe /></ImpersonationProvider>);
  fireEvent.click(screen.getByRole('button', { name: 'enter' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('浏览器无法保存模拟状态');
  expect(screen.getByRole('status')).toHaveTextContent('owner');
  expect(sessionStorage.getItem(aiKey)).toBe('untouched AI draft');
});
