import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ getSession: vi.fn(), profile: vi.fn() }));
const sdkKey = 'sb-test-auth-token';
vi.mock('../supabaseClient', () => ({ getAuthStorageKey: () => 'sb-test-auth-token', supabase: {
  auth: { getSession: mocks.getSession },
  from: () => ({ select: () => ({ eq: () => ({ maybeSingle: mocks.profile }) }) }),
} }));
import { clearSessionCache, getSessionFast, prewarmSessionCache } from '../Auth';
import { getImpersonationTargetUserId } from '../impersonationHeaders';
import { clearBrowserSessionResidue } from '../browserSessionResidue';
import { bindImpersonationView } from '../impersonationState';
import type { Session } from '@supabase/supabase-js';
import type { AuthSessionResult } from '../Auth';

function session(id = 'user-a') {
  return { user: { id, email: `${id}@example.invalid` }, access_token: `token-${id}` };
}
function response(id = 'user-a') { return { data: { session: session(id) }, error: null }; }
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}
beforeEach(() => {
  sessionStorage.clear(); clearSessionCache();
  sessionStorage.setItem(sdkKey, JSON.stringify(session()));
  mocks.getSession.mockReset().mockResolvedValue(response());
  mocks.profile.mockReset().mockResolvedValue({ data: { role: 'editor', full_name: 'Synthetic', session_id: 'device-a' }, error: null });
});
afterEach(() => { clearSessionCache(); sessionStorage.clear(); vi.unstubAllGlobals(); });

describe('browser session request coalescing', () => {
  it('falls back to a valid browser session when storage read, write and eviction are all denied', async () => {
    const denied = () => { throw new DOMException('denied', 'SecurityError'); };
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const read = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(denied);
    const write = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(denied);
    const remove = vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(denied);
    try {
      const result = await getSessionFast();
      expect([result?.user.id, result?.displayName, result?.role]).toEqual(['user-a', 'Synthetic', 'editor']);
      expect(mocks.profile).toHaveBeenCalledTimes(1);
      expect(() => clearSessionCache()).not.toThrow();
    } finally { read.mockRestore(); write.mockRestore(); remove.mockRestore(); warn.mockRestore(); }
  });

  it.each(['role', 'displayName', 'sessionId', 'sessionOwner', 'future'])(
    'reloads the authenticated profile instead of exposing malformed cached %s', async field => {
      await getSessionFast();
      const cache = JSON.parse(sessionStorage.getItem('__auth_session_cache')!);
      if (field === 'sessionOwner') cache.data.session.user.id = 'other';
      else if (field === 'future') cache.timestamp += 60_000;
      else cache.data[field] = { unexpected: true };
      sessionStorage.setItem('__auth_session_cache', JSON.stringify(cache));
      mocks.profile.mockResolvedValue({ data: { role: 'viewer', full_name: 'Updated', session_id: 'device-b' }, error: null });
      const current = await getSessionFast();
      expect([current?.user.id, current?.session.user.id, current?.displayName, current?.role, current?.sessionId])
        .toEqual(['user-a', 'user-a', 'Updated', 'viewer', 'device-b']);
      expect(mocks.profile).toHaveBeenCalledTimes(2);
    },
  );

  it('never logs the content of an unreadable application cache', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      sessionStorage.setItem('__auth_session_cache', 'bad synthetic profile');
      expect((await getSessionFast())?.user.id).toBe('user-a');
      expect(warn.mock.calls.flat().map(String).join(' ')).not.toContain('synthetic profile');
    } finally { warn.mockRestore(); }
  });

  it('keeps the simulated target read-only when optional profile labels in an old cache are not strings', async () => {
    mocks.profile.mockResolvedValue({ data: { role: 'admin' }, error: null });
    sessionStorage.setItem('__impersonation_state', JSON.stringify({
      targetUserId: 'target', targetEmail: 'target@example.invalid', targetDisplayName: {}, targetRole: ['admin'],
      adminUserId: 'user-a', adminEmail: 'user-a@example.invalid',
    }));
    const result = await getSessionFast();
    expect([result?.user.id, result?.session.user.id, result?.displayName, result?.role])
      .toEqual(['target', 'user-a', 'target', 'viewer']);
  });

  it.each([null, ''])('ignores stale snapshots with an explicitly empty target email (%s)', async targetEmail => {
    sessionStorage.setItem('__impersonation_state', JSON.stringify({ targetUserId: 'target', targetEmail }));
    expect(getImpersonationTargetUserId()).toBeNull();
    expect((await getSessionFast())?.user.id).toBe('user-a');
  });

  it.each(['logout', 'switch', 'leave'])('keeps an active simulated view read-only during storage denial and releases it on %s', async mode => {
    mocks.profile.mockResolvedValue({ data: { role: 'admin' }, error: null });
    const view = {
      targetUserId: 'target', targetEmail: 'target@example.invalid', targetRole: 'viewer', targetDisplayName: 'Target',
      adminUserId: 'user-a', adminEmail: 'user-a@example.invalid', startedAt: 42,
    };
    const release = bindImpersonationView(view);
    const denied = () => { throw new DOMException('denied', 'SecurityError'); };
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const read = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(denied);
    const remove = vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(denied);
    try {
      const result = await getSessionFast();
      expect([getImpersonationTargetUserId(), result?.user.id, result?.role]).toEqual(['target', 'target', 'viewer']);
      if (mode === 'switch') {
        mocks.getSession.mockResolvedValue(response('user-b'));
        expect((await getSessionFast())?.user.id).toBe('user-b');
      } else if (mode === 'logout') clearBrowserSessionResidue();
      else release();
      expect(getImpersonationTargetUserId()).toBeNull();
    } finally { release(); read.mockRestore(); remove.mockRestore(); warn.mockRestore(); }
  });

  it('shares one cold session/profile lookup and serves later reads from cache', async () => {
    const reads = await Promise.all([getSessionFast(), getSessionFast(), getSessionFast()]);
    expect(reads.map((read) => read?.user.id)).toEqual(['user-a', 'user-a', 'user-a']);
    await getSessionFast();
    expect(mocks.getSession).toHaveBeenCalledTimes(1);
    expect(mocks.profile).toHaveBeenCalledTimes(1);
  });

  it('drops a warm application session if the underlying browser credential belongs to another account', async () => {
    expect((await getSessionFast())?.user.id).toBe('user-a');
    sessionStorage.setItem(sdkKey, JSON.stringify(session('user-b')));
    mocks.getSession.mockResolvedValue(response('user-b'));

    expect((await getSessionFast())?.user.id).toBe('user-b');
    expect(mocks.profile).toHaveBeenCalledTimes(2);
  });

  it('drops a warm application session after the browser credential is removed', async () => {
    expect((await getSessionFast())?.user.id).toBe('user-a');
    sessionStorage.removeItem(sdkKey);
    mocks.getSession.mockResolvedValue({ data: { session: null }, error: null });

    expect(await getSessionFast()).toBeNull();
    expect(sessionStorage.getItem('__auth_session_cache')).toBeNull();
  });

  it('shares the delayed profile during same-credential SDK recovery without sharing it across accounts', async () => {
    const first = deferred<{ data: { role: string }; error: null }>();
    mocks.profile.mockReturnValueOnce(first.promise);
    const startup = getSessionFast();
    await vi.waitFor(() => expect(mocks.profile).toHaveBeenCalledTimes(1));

    clearSessionCache({ reuseInFlightProfileFor: session() as Session });
    const recovery = getSessionFast();
    await vi.waitFor(() => expect(mocks.getSession).toHaveBeenCalledTimes(2));
    expect(mocks.profile).toHaveBeenCalledTimes(1);

    const second = deferred<{ data: { role: string }; error: null }>();
    mocks.getSession.mockResolvedValue(response('user-b'));
    mocks.profile.mockReturnValueOnce(second.promise);
    clearSessionCache({ reuseInFlightProfileFor: session('user-b') as Session });
    const accountSwitch = getSessionFast();
    await vi.waitFor(() => expect(mocks.profile).toHaveBeenCalledTimes(2));

    second.resolve({ data: { role: 'viewer' }, error: null });
    first.resolve({ data: { role: 'admin' }, error: null });
    const results = await Promise.all([startup, recovery, accountSwitch]);
    expect(results.map(result => [result?.user.id, result?.role])).toEqual([
      ['user-b', 'viewer'], ['user-b', 'viewer'], ['user-b', 'viewer'],
    ]);
  });

  it('retries after a rejected shared lookup', async () => {
    mocks.getSession.mockRejectedValueOnce(new Error('offline'));
    const failed = await Promise.allSettled([getSessionFast(), getSessionFast()]);
    expect(failed.every((read) => read.status === 'rejected')).toBe(true);
    expect((await getSessionFast())?.user.id).toBe('user-a');
    expect(mocks.getSession).toHaveBeenCalledTimes(2);
  });

  it('does not resurrect a signed-out user when an earlier lookup completes late', async () => {
    const old = deferred<ReturnType<typeof response>>();
    mocks.getSession.mockReturnValueOnce(old.promise).mockResolvedValue({ data: { session: null }, error: null });
    const pending = getSessionFast();
    clearSessionCache();
    old.resolve(response());
    expect(await pending).toBeNull();
    expect(sessionStorage.getItem('__auth_session_cache')).toBeNull();
  });

  it('keeps a newly signed-in identity when an older profile response arrives late', async () => {
    const old = deferred<{ data: { role: string }; error: null }>();
    mocks.profile.mockReturnValueOnce(old.promise);
    const pending = getSessionFast();
    await vi.waitFor(() => expect(mocks.profile).toHaveBeenCalledTimes(1));
    const next = { user: session('user-b').user, session: session('user-b'), role: 'admin', displayName: 'Next', sessionId: 'device-b' } as AuthSessionResult;
    sessionStorage.setItem(sdkKey, JSON.stringify(next.session));
    prewarmSessionCache(next);
    old.resolve({ data: { role: 'viewer' }, error: null });
    expect((await pending)?.user.id).toBe('user-b');
    expect((await getSessionFast())?.role).toBe('admin');
  });

  it('shares the real lookup while keeping effective impersonation identity and the real JWT', async () => {
    mocks.profile.mockResolvedValue({ data: { role: 'admin' }, error: null });
    sessionStorage.setItem('__impersonation_state', JSON.stringify({ targetUserId: 'target', targetEmail: 'target@example.invalid', targetRole: 'viewer', adminUserId: 'user-a', adminEmail: 'user-a@example.invalid' }));
    const reads = await Promise.all([getSessionFast(), getSessionFast()]);
    expect(reads.every((read) => read?.user.id === 'target' && read.session.access_token === 'token-user-a')).toBe(true);
    expect(mocks.profile).toHaveBeenCalledTimes(1);
  });

  it('does not apply a previous administrator’s simulated identity to a newly authenticated administrator', async () => {
    mocks.getSession.mockResolvedValue(response('user-b'));
    mocks.profile.mockResolvedValue({ data: { role: 'admin' }, error: null });
    sessionStorage.setItem('__impersonation_state', JSON.stringify({ targetUserId: 'target', targetEmail: 'target@example.invalid', targetRole: 'viewer', adminUserId: 'user-a', adminEmail: 'user-b@example.invalid' }));
    const result = await getSessionFast();
    expect([result?.user.id, result?.role]).toEqual(['user-b', 'admin']);
    expect(sessionStorage.getItem('__impersonation_state')).toBeNull();
  });

  it('does not share pending state or cached identities during server execution', async () => {
    vi.stubGlobal('window', undefined);
    await Promise.all([getSessionFast(), getSessionFast()]);
    expect(mocks.getSession).toHaveBeenCalledTimes(2);
    expect(mocks.profile).toHaveBeenCalledTimes(2);
  });
});
