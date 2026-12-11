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
