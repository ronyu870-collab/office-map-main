import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { renderToString } from 'react-dom/server';
import { useSWRConfig } from 'swr';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ImpersonationProvider, useImpersonation } from './ImpersonationContext';
import { STORAGE_KEY, readImpersonationState, isImpersonationReadOnly } from '@/src/services/impersonationHeaders';
import { simulationKey, withSimulationLock } from '@/src/services/impersonationSession';

const mocks = vi.hoisted(() => {
  const admin = { id: '11111111-1111-4111-8111-111111111111', email: 'admin@example.invalid' };
  const login = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const credential = { user: admin, access_token: 'e30.' + btoa(JSON.stringify({ session_id: login })) + '.synthetic' };
  return { admin, login, credential, loading: false, signedOut: false, verify: vi.fn(), fetch: vi.fn(), clear: vi.fn(), clearAll: vi.fn(), navigate: vi.fn(), refresh: vi.fn() };
});
vi.mock('@/src/services/Auth', () => ({ clearImpersonationCache: mocks.clearAll, clearSessionCache: mocks.clear }));
vi.mock('@/src/services/impersonationReturn', async importOriginal => ({
  ...await importOriginal<typeof import('@/src/services/impersonationReturn')>(), navigateSimulation: mocks.navigate,
}));
vi.mock('@/src/services/supabaseClient', () => ({ supabase: { auth: {
  getSession: async () => ({ data: { session: mocks.signedOut ? null : mocks.credential }, error: null }),
} } }));
function sessionSnapshot() {
  const state = readImpersonationState();
  return { session: mocks.credential, user: { id: state?.targetUserId ?? mocks.admin.id }, role: state?.targetRole ?? 'admin' };
}
vi.mock('@/src/components/SessionProvider', () => ({ useAppSession: () => ({
  status: mocks.loading ? 'loading' : mocks.signedOut ? 'unauthenticated' : 'authenticated',
  session: mocks.loading || mocks.signedOut ? null : sessionSnapshot(), refreshSession: mocks.refresh,
}) }));

const target = '22222222-2222-4222-8222-222222222222';
const sid = '33333333-3333-4333-8333-333333333333';
const other = '44444444-4444-4444-8444-444444444444';
const otherSid = '55555555-5555-4555-8555-555555555555';
const aiKey = 'colliers-ai-v2:drafts:synthetic-admin';
const quarterKey = 'quarterly-draft:v1:synthetic-admin:2026:Q4:GradeA';
const adminPath = '/admin?tab=users&userId=' + target + '&filter=editor&sort=desc#feedback';
const live = (id = target, sessionId = sid, role = 'editor') => ({
  active: true, operation_seq: id === target ? 1 : 2, user_id: id, admin_user_id: mocks.admin.id, session_id: sessionId,
  displayName: '员工 ' + id, email: id + '@example.invalid', role,
  started_at: new Date(Date.now() - 60_000).toISOString(), expires_at: new Date(Date.now() + 60_000).toISOString(),
});

function Probe() {
  const simulation = useImpersonation();
  const { cache } = useSWRConfig();
  const [previous] = useState(() => cache.get('synthetic-key')?.data as string | undefined);
  const [error, setError] = useState('');
  return <>
    <div role="status">{simulation.targetUserId ? simulation.targetUserId + ':' + simulation.targetRole : 'owner'}</div>
    {error && <p role="alert">{error}</p>}
    {previous && <p>cache: {previous}</p>}
    <button onClick={() => cache.set('synthetic-key', { data: simulation.targetUserId })}>cache</button>
    <button onClick={() => void simulation.startImpersonation(target, mocks.admin.id, new AbortController().signal)
      .catch((failure: Error) => setError(failure.message))}>enter</button>
    <button onClick={() => void simulation.switchImpersonation(other).catch((failure: Error) => setError(failure.message))}>switch</button>
    <button onClick={() => simulation.stopImpersonation()}>exit</button>
  </>;
}
const mount = () => render(<ImpersonationProvider><Probe /></ImpersonationProvider>);
async function enter() {
  const page = mount();
  fireEvent.click(await screen.findByRole('button', { name: 'enter' }));
  await waitFor(() => expect(mocks.navigate).toHaveBeenCalledWith('/?impersonate=' + target));
  page.unmount();
  window.history.replaceState(null, '', '/?impersonate=' + target);
  mount();
  await screen.findByText(target + ':editor');
}

beforeEach(() => {
  sessionStorage.clear();
  localStorage.clear();
  window.history.replaceState(null, '', adminPath);
  sessionStorage.setItem(aiKey, 'untouched AI draft');
  localStorage.setItem(quarterKey, 'untouched quarterly draft');
  vi.resetAllMocks();
  mocks.signedOut = false;
  mocks.loading = false;
  mocks.refresh.mockImplementation(async () => sessionSnapshot());
  mocks.fetch.mockImplementation(async (_url: string, request?: RequestInit) => {
    const body = JSON.parse(String(request?.body ?? '{}'));
    if (body.action === 'impersonate_cancel') return Response.json({ ended: true, operation_id: body.operation_id });
    if (body.action === 'impersonate_end') return Response.json({ ended: true, session_id: body.session_id });
    return Response.json(body.action === 'impersonate_switch' ? live(other, otherSid, 'viewer') : live());
  });
  mocks.verify.mockImplementation(async () => Response.json({ session_id: null, user_id: null, operation_seq: 0 }));
  vi.stubGlobal('fetch', (url: string, init: RequestInit) =>
    url.endsWith('view=binding') && !readImpersonationState() ? mocks.verify() : mocks.fetch(url, init));
});
afterEach(() => {
  cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals();
  sessionStorage.clear(); localStorage.clear(); window.history.replaceState(null, '', '/');
});

it('preserves drafts, stays locked after failed exit and returns to the exact user, tab and filter on acknowledgement', async () => {
  await enter();
  expect(localStorage.getItem(simulationKey(mocks.login))).toBe(sid);
  expect(mocks.fetch.mock.calls[1][1].headers).toMatchObject({
    'X-Colliers-Impersonate-User': target, 'X-Colliers-Impersonate-Session': sid,
  });
  fireEvent.keyDown(document, { key: 'Escape' });
  expect(mocks.fetch).toHaveBeenCalledTimes(2);
  mocks.fetch.mockRejectedValueOnce(new Error('offline'));
  fireEvent.click(screen.getByRole('button', { name: 'exit' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('已暂停访问');
  expect(readImpersonationState()?.sessionId).toBe(sid);
  expect(mocks.clearAll).not.toHaveBeenCalled();
  expect(screen.queryByText('owner')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: '退出模拟' }));
  await waitFor(() => expect(mocks.navigate).toHaveBeenLastCalledWith(adminPath));
  expect(JSON.parse(mocks.fetch.mock.calls.at(-1)![1].body)).toEqual({
    action: 'impersonate_end', session_id: sid, target_user_id: target,
  });
  expect(sessionStorage.getItem(STORAGE_KEY)).toBeNull();
  expect(localStorage.getItem(simulationKey(mocks.login))).toBeNull();
  expect(sessionStorage.getItem(aiKey)).toBe('untouched AI draft');
  expect(localStorage.getItem(quarterKey)).toBe('untouched quarterly draft');
});

it('switches in one controlled request, isolates the old tree and keeps the original return point', async () => {
  await enter();
  const clears = mocks.clear.mock.calls.length;
  fireEvent.click(screen.getByRole('button', { name: 'switch' }));
  await waitFor(() => expect(mocks.navigate).toHaveBeenLastCalledWith('/?impersonate=' + other));
  expect(mocks.fetch).toHaveBeenCalledTimes(3);
  expect(JSON.parse(mocks.fetch.mock.calls[2][1].body)).toEqual({
    action: 'impersonate_switch', target_user_id: other, session_id: sid,
    operation_seq: 2, operation_id: expect.any(String),
  });
  expect(readImpersonationState()).toMatchObject({ sessionId: otherSid, targetUserId: other, targetRole: 'viewer' });
  expect(mocks.clear.mock.calls.length).toBeGreaterThan(clears);
  expect(screen.queryByText(target + ':editor')).not.toBeInTheDocument();
  cleanup();
  mocks.fetch.mockResolvedValueOnce(Response.json(live(other, otherSid, 'viewer')));
  mount();
  fireEvent.click(await screen.findByRole('button', { name: 'exit' }));
  await waitFor(() => expect(mocks.navigate).toHaveBeenLastCalledWith(adminPath));
});

it('never trusts a stored role, also while a remote switch, revocation or remote exit is pending', async () => {
  await enter();
  mocks.fetch.mockResolvedValueOnce(Response.json(live(target, sid, 'viewer')));
  fireEvent(document, new Event('visibilitychange'));
  await screen.findByText(target + ':viewer');
  fireEvent.click(screen.getByRole('button', { name: 'cache' }));
  let release!: (response: Response) => void;
  mocks.fetch.mockImplementationOnce(() => new Promise<Response>(resolve => { release = resolve; }));
  localStorage.setItem(simulationKey(mocks.login), otherSid);
  fireEvent(window, new StorageEvent('storage', { key: simulationKey(mocks.login), oldValue: sid, newValue: otherSid }));
  expect(screen.queryByText(target + ':viewer')).not.toBeInTheDocument();
  await waitFor(() => expect(release).toBeDefined());
  await act(async () => release(Response.json(live(other, otherSid, 'editor'))));
  await screen.findByText(other + ':editor');
  expect(screen.queryByText('cache: ' + target)).not.toBeInTheDocument();
  mocks.fetch.mockResolvedValueOnce(Response.json({ active: false }));
  localStorage.removeItem(simulationKey(mocks.login));
  fireEvent(window, new StorageEvent('storage', { key: simulationKey(mocks.login), oldValue: otherSid, newValue: null }));
  await waitFor(() => expect(mocks.navigate).toHaveBeenLastCalledWith(adminPath));
  expect(mocks.fetch.mock.calls.filter(([, options]) => options.method === 'POST')).toHaveLength(1);
});

it('persists an uncertain start and cancels it even when no live binding exists', async () => {
  mocks.fetch.mockRejectedValueOnce(new Error('lost response'));
  mount();
  fireEvent.click(await screen.findByRole('button', { name: 'enter' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('已暂停访问');
  expect(isImpersonationReadOnly()).toBe(true);
  expect(localStorage.getItem(simulationKey(mocks.login))).toMatch(/^pending:/);
  expect(screen.queryByText('owner')).not.toBeInTheDocument();
  const start = JSON.parse(mocks.fetch.mock.calls[0][1].body);
  expect(start.operation_seq).toBe(1);
  expect(readImpersonationState()?.operationId).toBe(start.operation_id);
  mocks.fetch.mockRejectedValueOnce(new Error('exit offline'));
  fireEvent.click(screen.getByRole('button', { name: '退出模拟' }));
  await waitFor(() => expect(mocks.fetch).toHaveBeenCalledTimes(2));
  expect(mocks.navigate).not.toHaveBeenCalled();
  expect(readImpersonationState()?.operationId).toBe(start.operation_id);
  fireEvent.click(screen.getByRole('button', { name: '退出模拟' }));
  await waitFor(() => expect(mocks.navigate).toHaveBeenCalledWith(adminPath));
  for (const [, request] of mocks.fetch.mock.calls.slice(1)) {
    expect(JSON.parse(request.body)).toEqual({ action: 'impersonate_cancel', operation_seq: 1,
      operation_id: start.operation_id, session_id: null });
  }
});

it('keeps failed revalidation read-only and requires fresh server information before recovery', async () => {
  await enter();
  mocks.fetch.mockRejectedValueOnce(new Error('offline'));
  fireEvent(document, new Event('visibilitychange'));
  await screen.findByRole('alert');
  expect(isImpersonationReadOnly()).toBe(true);
  expect(screen.queryByText(target + ':editor')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: '重新核验' }));
  await screen.findByText(target + ':editor');
});

it.each(['blocked', 'silent'])('reports a %s browser store before sending a simulation request', async mode => {
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { if (mode === 'blocked') throw new DOMException('blocked'); });
  mount();
  fireEvent.click(await screen.findByRole('button', { name: 'enter' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('浏览器无法保存模拟状态');
  expect(screen.getByRole('status')).toHaveTextContent('owner');
  expect(mocks.fetch).not.toHaveBeenCalled();
});

it('hydrates the same loading shell on a cold reload and never shows an unverified employee', async () => {
  mocks.loading = true;
  const shell = <ImpersonationProvider><div>正在加载</div></ImpersonationProvider>;
  const html = renderToString(shell);
  sessionStorage.setItem(STORAGE_KEY, JSON.stringify({ targetUserId: target, targetRole: 'admin', sessionId: sid }));
  expect(renderToString(shell)).toBe(html);
  const host = document.createElement('div');
  host.innerHTML = html;
  document.body.append(host);
  const view = render(shell, { hydrate: true, container: host });
  expect(screen.getByRole('status')).toHaveTextContent('正在核验模拟身份');
  expect(mocks.fetch).not.toHaveBeenCalled();
  mocks.loading = false;
  mocks.fetch.mockResolvedValueOnce(Response.json(live()));
  view.rerender(<ImpersonationProvider><Probe /></ImpersonationProvider>);
  await screen.findByText(target + ':editor');
  expect(screen.queryByText(target + ':admin')).not.toBeInTheDocument();
});

it('offers a safe path back to sign-in for an expired credential with a stale local marker', async () => {
  await enter();
  cleanup();
  mocks.signedOut = true;
  mount();
  const login = await screen.findByRole('button', { name: '重新登录' });
  expect(screen.queryByText('owner')).not.toBeInTheDocument();
  expect(readImpersonationState()?.sessionId).toBe(sid);
  fireEvent.click(login);
  await waitFor(() => expect(mocks.navigate).toHaveBeenLastCalledWith('/login'));
  expect(readImpersonationState()).toBeNull();
  expect(localStorage.getItem(simulationKey(mocks.login))).toBe(sid);
});

it('broadcasts uncertainty about a switch so a second tab must verify the server state', async () => {
  await enter();
  mocks.fetch.mockRejectedValueOnce(new Error('response lost'));
  fireEvent.click(screen.getByRole('button', { name: 'switch' }));
  await screen.findByRole('alert');
  expect(localStorage.getItem(simulationKey(mocks.login))).toMatch(/^pending:/);
  expect(screen.queryByText(target + ':editor')).not.toBeInTheDocument();
  mocks.fetch.mockResolvedValueOnce(Response.json(live(other, otherSid, 'viewer')));
  fireEvent.click(screen.getByRole('button', { name: '重新核验' }));
  await screen.findByText(other + ':viewer');
  expect(localStorage.getItem(simulationKey(mocks.login))).toBe(otherSid);
});

it('recovers an active server binding when both browser markers have been cleared', async () => {
  mocks.verify.mockResolvedValueOnce(Response.json({ user_id: target, session_id: sid }));
  mount();
  expect(screen.queryByText('owner')).not.toBeInTheDocument();
  await screen.findByText(target + ':editor');
  expect(readImpersonationState()?.targetUserId).toBe(target);
  expect(localStorage.getItem(simulationKey(mocks.login))).toBe(sid);
});

it('keeps the owner hidden on a failed binding probe and retries before rendering the admin workspace', async () => {
  mocks.verify.mockRejectedValueOnce(new Error('offline'));
  mount();
  await screen.findByRole('alert');
  expect(screen.queryByText('owner')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: '重新核验' }));
  await screen.findByText('owner');
  expect(mocks.verify).toHaveBeenCalledTimes(2);
  expect(mocks.fetch).not.toHaveBeenCalled();
});

it('serializes simultaneous entry from independent components and releases the lock on failure', async () => {
  let finish!: () => void;
  const first = withSimulationLock(() => new Promise<void>(resolve => { finish = resolve; }));
  expect(isImpersonationReadOnly()).toBe(true);
  const another = vi.fn();
  await expect(withSimulationLock(another)).rejects.toThrow('另一项模拟操作');
  expect(another).not.toHaveBeenCalled();
  finish();
  await first;
  await expect(withSimulationLock(async () => { throw new Error('refused'); })).rejects.toThrow('refused');
  expect(isImpersonationReadOnly()).toBe(false);
});

it('refuses entry when storage silently loses the marker or read-back fails', async () => {
  mount();
  const enterButton = await screen.findByRole('button', { name: 'enter' });
  const read = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new DOMException('blocked'); });
  try {
    fireEvent.click(enterButton);
    expect(await screen.findByRole('alert')).toHaveTextContent('浏览器无法保存模拟状态');
    expect(screen.getByRole('status')).toHaveTextContent('owner');
    expect(mocks.fetch).not.toHaveBeenCalled();
  } finally { read.mockRestore(); }
  expect(sessionStorage.getItem(STORAGE_KEY)).toBeNull();
  expect(sessionStorage.getItem(aiKey)).toBe('untouched AI draft');
});

it.each([
  { targetRole: { id: 'admin' }, targetDisplayName: { unexpected: true } },
  { targetUserId: {}, targetEmail: [], sessionId: 'bad\r\nid' },
])('keeps a damaged simulation behind server revalidation (%j)', async patch => {
  sessionStorage.setItem(STORAGE_KEY, JSON.stringify({
    targetUserId: target, targetEmail: 'target@example.invalid', targetRole: 'viewer', sessionId: sid,
    adminUserId: mocks.admin.id, adminEmail: mocks.admin.email, loginId: mocks.login, ...patch,
  }));
  expect(readImpersonationState()?.targetRole).toBe('viewer');
  expect(typeof readImpersonationState()?.targetDisplayName).toBe('string');
  expect(readImpersonationState()?.sessionId).not.toMatch(/[\r\n]/);
  mocks.fetch.mockRejectedValueOnce(new Error('offline'));
  mount();
  expect(await screen.findByRole('alert')).toHaveTextContent('已暂停访问');
  expect(screen.queryByText('owner')).not.toBeInTheDocument();
  expect(isImpersonationReadOnly()).toBe(true);
});

it('preserves the mounted projection if storage starts throwing until the server confirms exit', async () => {
  await enter();
  const blocked = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
    throw new DOMException('blocked', 'SecurityError');
  });
  try {
    expect(readImpersonationState()).toMatchObject({ targetUserId: target, sessionId: sid });
    expect(isImpersonationReadOnly()).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'exit' }));
    await waitFor(() => expect(mocks.navigate).toHaveBeenLastCalledWith('/admin'));
    expect(readImpersonationState()).toBeNull();
    expect(JSON.parse(mocks.fetch.mock.calls.at(-1)![1].body)).toEqual({
      action: 'impersonate_end', session_id: sid, target_user_id: target,
    });
  } finally { blocked.mockRestore(); }
});

it.each(['{}', '{"active":false}', '{"active":"true"}', '<html>', '{"active":'])(
  'does not switch to either account on a 200 response without confirmation %s', async body => {
    mocks.fetch.mockResolvedValueOnce(new Response(body));
    mount();
    fireEvent.click(await screen.findByRole('button', { name:'enter' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('已暂停访问');
    expect(screen.queryByText('owner')).not.toBeInTheDocument();
    expect(mocks.navigate).not.toHaveBeenCalled();
    expect(readImpersonationState()?.operationId).toBeTruthy();
    expect(sessionStorage.getItem(aiKey)).toBe('untouched AI draft');
  },
);

it('does not enter after an otherwise valid body arrives beyond the deadline', async () => {
  mount();
  const button = await screen.findByRole('button', { name: 'enter' });
  vi.useFakeTimers();
  try {
    const late = Promise.withResolvers<ReturnType<typeof live>>();
    mocks.fetch.mockResolvedValueOnce({ ok: true, json: () => late.promise });
    fireEvent.click(button);
    await act(async () => { await vi.advanceTimersByTimeAsync(8000); });
    expect(screen.getByRole('alert')).toHaveTextContent('已暂停访问');
    await act(async () => { late.resolve(live()); await late.promise; });
    expect(mocks.navigate).not.toHaveBeenCalled();
    expect(screen.queryByText('owner')).not.toBeInTheDocument();
    expect(readImpersonationState()?.operationId).toBeTruthy();
  } finally { vi.useRealTimers(); }
});
