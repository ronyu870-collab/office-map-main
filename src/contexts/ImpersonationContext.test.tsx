import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { getImpersonationTargetUserId } from '@/src/services/impersonationHeaders';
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

it.each([
  ['broken display values', { targetRole: { id: 'admin' }, targetDisplayName: { unexpected: true } }, 'synthetic-target', 'target'],
  ['broken identity fields', { targetUserId: {}, targetEmail: [] }, '!', ''],
] as const)('restores a safe read-only view with %s', (_label, patch, target, display) => {
  sessionStorage.setItem(stateKey, JSON.stringify({
    targetUserId: 'synthetic-target', targetEmail: 'target@example.invalid', ...patch,
    adminUserId: mocks.admin.id, adminEmail: mocks.admin.email,
  }));
  function Recovered() {
    const value = useImpersonation();
    return <div role="status">{value.targetUserId}|{value.targetDisplayName}|{value.targetRole}|{value.isReadOnly ? 'readonly' : 'editable'}</div>;
  }
  render(<ImpersonationProvider><Recovered /></ImpersonationProvider>);
  expect(screen.getByRole('status')).toHaveTextContent(target + '|' + display + '|viewer|readonly');
});

it('retains the simulated target until exit when the browser stops allowing storage access', async () => {
  sessionStorage.setItem(stateKey, JSON.stringify({
    targetUserId: 'synthetic-target', targetEmail: 'target@example.invalid', targetRole: 'editor',
    adminUserId: mocks.admin.id, adminEmail: mocks.admin.email, startedAt: 10,
  }));
  render(<ImpersonationProvider><Probe /></ImpersonationProvider>);
  expect(screen.getByRole('status')).toHaveTextContent('synthetic-target');
  const blocked = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
    throw new DOMException('blocked', 'SecurityError');
  });
  try {
    expect(getImpersonationTargetUserId()).toBe('synthetic-target');
    fireEvent.click(screen.getByRole('button', { name: 'exit' }));
    await screen.findByText('owner');
    expect(getImpersonationTargetUserId()).toBeNull();
    expect(mocks.fetch).toHaveBeenCalledWith('/api/admin/impersonate', expect.objectContaining({
      method: 'POST', body: expect.stringContaining('impersonate_end'),
    }));
  } finally { blocked.mockRestore(); }
});

it.each(['{}', '{"success":false}', '{"success":"true"}', '<html>', '{"success":'])(
  'does not start a simulation on a 200 response without explicit confirmation %s', async body => {
    mocks.fetch.mockResolvedValueOnce(Response.json({user_id:'synthetic-target',email:'target@example.invalid'}))
      .mockResolvedValueOnce(new Response(body));
    render(<ImpersonationProvider><Probe /></ImpersonationProvider>);
    fireEvent.click(screen.getByRole('button', { name:'enter' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('无法记录模拟操作');
    expect(screen.getByRole('status')).toHaveTextContent('owner');
    expect(sessionStorage.getItem(stateKey)).toBeNull();
    expect(sessionStorage.getItem(aiKey)).toBe('untouched AI draft');
  },
);

it('does not enter after a success body arrives beyond the request deadline', async () => {
  vi.useFakeTimers();
  try {
    const late = Promise.withResolvers<{ success: boolean }>();
    mocks.fetch.mockResolvedValueOnce(Response.json({user_id:'synthetic-target',email:'target@example.invalid'}))
      .mockResolvedValueOnce({ok:true, json:()=>late.promise});
    render(<ImpersonationProvider><Probe /></ImpersonationProvider>);
    fireEvent.click(screen.getByRole('button', {name:'enter'}));
    await act(async () => { await vi.advanceTimersByTimeAsync(8000); });
    expect(screen.getByRole('alert')).toHaveTextContent('无法确认模拟操作');
    await act(async () => { late.resolve({success:true}); await late.promise; });
    expect(screen.getByRole('status')).toHaveTextContent('owner');
    expect(sessionStorage.getItem(stateKey)).toBeNull();
  } finally { vi.useRealTimers(); }
});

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

it('leaves no new simulation after storage accepts the write but refuses its read-back', async () => {
  render(<ImpersonationProvider><Probe /></ImpersonationProvider>);
  const read = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new DOMException('blocked'); });
  try {
    fireEvent.click(screen.getByRole('button', { name: 'enter' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('浏览器无法保存模拟状态');
    expect(screen.getByRole('status')).toHaveTextContent('owner');
  } finally { read.mockRestore(); }
  expect(sessionStorage.getItem(stateKey)).toBeNull();
  expect(sessionStorage.getItem(aiKey)).toBe('untouched AI draft');
});

it.each(['blocked', 'silent'])('rejects a %s session store without entering a transient simulation', async mode => {
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { if (mode === 'blocked') throw new DOMException('blocked'); });
  render(<ImpersonationProvider><Probe /></ImpersonationProvider>);
  fireEvent.click(screen.getByRole('button', { name: 'enter' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('浏览器无法保存模拟状态');
  expect(screen.getByRole('status')).toHaveTextContent('owner');
  expect(sessionStorage.getItem(aiKey)).toBe('untouched AI draft');
});
