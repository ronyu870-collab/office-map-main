// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { deviceAwareAuthStorage, getTrustedDeviceRemainingMs, setTrustedDevice } from '../trustedDevice';

const key = 'sb-fixture-auth-token';
const legacy = 'colliers_trusted_device_until';
const session = (id: string) => JSON.stringify({ user: { id } });

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
});
afterEach(() => vi.useRealTimers());

it('stores trust for the verified owner and keeps a different account temporary', () => {
  deviceAwareAuthStorage.setItem(key, session('first'));
  setTrustedDevice('first', true, key);
  expect(localStorage.getItem(key)).toBe(session('first'));
  expect(sessionStorage.getItem(key)).toBeNull();

  deviceAwareAuthStorage.removeItem(key);
  deviceAwareAuthStorage.setItem(key, session('second'));
  expect(localStorage.getItem(key)).toBeNull();
  expect(sessionStorage.getItem(key)).toBe(session('second'));
  expect(getTrustedDeviceRemainingMs('second')).toBeNull();
  expect(getTrustedDeviceRemainingMs('first')).toBeGreaterThan(0);
});

it('moves an active legacy trust deadline only to the stored session owner, then expires it', () => {
  vi.useFakeTimers();
  const now = Date.now();
  localStorage.setItem(legacy, String(now + 50));
  localStorage.setItem(key, session('first'));

  expect(deviceAwareAuthStorage.getItem(key)).toBe(session('first'));
  expect(localStorage.getItem(legacy)).toBeNull();
  expect(getTrustedDeviceRemainingMs('first')).toBe(50);
  expect(getTrustedDeviceRemainingMs('second')).toBeNull();

  vi.setSystemTime(now + 51);
  expect(deviceAwareAuthStorage.getItem(key)).toBeNull();
  expect(localStorage.getItem(key)).toBeNull();
});

it('uses the configured endpoint and matching storage namespace when the SDK is first used', async () => {
  vi.resetModules();
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://import-time.invalid');
  const { getAuthStorageKey, getSupabaseClient } = await import('../supabaseClient');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://runtime-fixture.invalid');
  const fetchMock = vi.fn(async () => Response.json([]));
  vi.stubGlobal('fetch', fetchMock);

  try {
    expect(getAuthStorageKey()).toBe('sb-runtime-fixture-auth-token');
    const { error } = await getSupabaseClient().from('buildings').select('id');
    expect(error).toBeNull();
    expect(fetchMock).toHaveBeenCalledWith('https://runtime-fixture.invalid/rest/v1/buildings?select=id', expect.anything());
  } finally {
    const auth = getSupabaseClient().auth;
    await auth.stopAutoRefresh();
    (auth as unknown as { broadcastChannel?: BroadcastChannel }).broadcastChannel?.close();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  }
});

const unavailable = () => { throw new DOMException('Storage disabled', 'SecurityError'); };
const full = () => { throw new DOMException('Storage full', 'QuotaExceededError'); };

afterEach(() => {
  vi.restoreAllMocks();
  deviceAwareAuthStorage.removeItem(key);
});

it.each(['getItem','setItem','removeItem'] as const)(
  'continues the current tab and never revives a signed-out user with blocked %s', method => {
    deviceAwareAuthStorage.setItem(key,session('first'));
    setTrustedDevice('first',true,key);
    vi.spyOn(Storage.prototype,method).mockImplementation(method === 'setItem' ? full : unavailable);
    expect(() => deviceAwareAuthStorage.getItem(key)).not.toThrow();
    deviceAwareAuthStorage.setItem(key,session('second'));
    expect(deviceAwareAuthStorage.getItem(key)).toBe(session('second'));
    expect(() => setTrustedDevice('second',false,key)).not.toThrow();
    expect(getTrustedDeviceRemainingMs('second')).toBeNull();
    deviceAwareAuthStorage.removeItem(key);
    vi.restoreAllMocks();
    expect(deviceAwareAuthStorage.getItem(key)).toBeNull();
  });

it('can sign in, refresh and sign out with both browser storage properties disabled', () => {
  vi.spyOn(window,'sessionStorage','get').mockImplementation(unavailable);
  vi.spyOn(window,'localStorage','get').mockImplementation(unavailable);
  expect(deviceAwareAuthStorage.getItem(key)).toBeNull();
  deviceAwareAuthStorage.setItem(key,session('first'));
  expect(deviceAwareAuthStorage.getItem(key)).toBe(session('first'));
  setTrustedDevice('first',true,key);
  expect(getTrustedDeviceRemainingMs('first')).toBeNull();
  deviceAwareAuthStorage.setItem(key,session('second'));
  expect(deviceAwareAuthStorage.getItem(key)).toBe(session('second'));
  deviceAwareAuthStorage.removeItem(key);
  expect(deviceAwareAuthStorage.getItem(key)).toBeNull();
});

it('never persists an untrusted login to compensate for disabled tab storage', () => {
  vi.spyOn(window,'sessionStorage','get').mockImplementation(unavailable);
  deviceAwareAuthStorage.setItem(key,session('second'));
  expect(deviceAwareAuthStorage.getItem(key)).toBe(session('second'));
  expect(localStorage.getItem(key)).toBeNull();
});

it('preserves the original expiry when the trusted browser cannot store a refreshed session', () => {
  vi.useFakeTimers();
  const now = Date.now();
  localStorage.setItem(legacy,String(now + 50));
  localStorage.setItem(key,session('first'));
  expect(deviceAwareAuthStorage.getItem(key)).toBe(session('first'));
  vi.spyOn(Storage.prototype,'setItem').mockImplementation(full);
  deviceAwareAuthStorage.setItem(key,session('first'));
  expect(deviceAwareAuthStorage.getItem(key)).toBe(session('first'));
  vi.setSystemTime(now + 51);
  expect(deviceAwareAuthStorage.getItem(key)).toBeNull();
});

it('ignores an unreadable owner in a damaged old session and can still sign in', () => {
  const broken = '\uD800';
  localStorage.setItem(key,session(broken));
  expect(deviceAwareAuthStorage.getItem(key)).toBeNull();
  expect(getTrustedDeviceRemainingMs(broken)).toBeNull();
  expect(() => setTrustedDevice(broken,true,key)).not.toThrow();
  deviceAwareAuthStorage.setItem(key,session('valid'));
  expect(deviceAwareAuthStorage.getItem(key)).toBe(session('valid'));
  expect(localStorage.getItem(key)).toBeNull();
});

it('checks the trust deadline only once even if storage fails mid-read', () => {
  const marker = legacy + ':expired';
  localStorage.setItem(key,session('expired'));
  localStorage.setItem(marker,String(Date.now() - 1000));
  const read = Storage.prototype.getItem;
  let checks = 0;
  vi.spyOn(Storage.prototype,'getItem').mockImplementation(function (this: Storage, field: string) {
    if (field === marker && ++checks > 1) return unavailable();
    return read.call(this, field);
  });
  try {
    expect(deviceAwareAuthStorage.getItem(key)).toBeNull();
    expect(sessionStorage.getItem(key)).toBeNull();
    expect(checks).toBe(1);
  } finally { vi.restoreAllMocks(); }
});

it('keeps the original trust deadline when storage reads fail during a refresh', () => {
  vi.useFakeTimers();
  const now = Date.now();
  localStorage.setItem(legacy,String(now + 50));
  localStorage.setItem(key,session('first'));
  expect(deviceAwareAuthStorage.getItem(key)).toBe(session('first'));
  vi.spyOn(Storage.prototype,'getItem').mockImplementation(unavailable);
  deviceAwareAuthStorage.setItem(key,session('first'));
  expect(deviceAwareAuthStorage.getItem(key)).toBe(session('first'));
  vi.restoreAllMocks();
  vi.setSystemTime(now + 51);
  expect(deviceAwareAuthStorage.getItem(key)).toBeNull();
});

it('an expired refresh cannot switch a trusted login to an unlimited tab session', () => {
  vi.useFakeTimers();
  const now = Date.now();
  localStorage.setItem(legacy,String(now + 50));
  localStorage.setItem(key,session('first'));
  expect(deviceAwareAuthStorage.getItem(key)).toBe(session('first'));
  vi.setSystemTime(now + 51);
  deviceAwareAuthStorage.setItem(key,session('first'));
  expect(deviceAwareAuthStorage.getItem(key)).toBeNull();
  deviceAwareAuthStorage.setItem(key,session('second'));
  expect(deviceAwareAuthStorage.getItem(key)).toBe(session('second'));
});

it('never applies the previous account deadline to a new temporary account', () => {
  vi.useFakeTimers();
  const now = Date.now();
  localStorage.setItem(legacy,String(now + 50));
  localStorage.setItem(key,session('first'));
  expect(deviceAwareAuthStorage.getItem(key)).toBe(session('first'));
  vi.spyOn(Storage.prototype,'getItem').mockImplementation(unavailable);
  try { deviceAwareAuthStorage.setItem(key,session('second')); }
  finally { vi.restoreAllMocks(); }
  vi.setSystemTime(now + 51);
  expect(deviceAwareAuthStorage.getItem(key)).toBe(session('second'));
  expect(localStorage.getItem(key)).toBeNull();
  deviceAwareAuthStorage.removeItem(key);
});
