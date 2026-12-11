const LEGACY_TRUST_KEY = 'colliers_trusted_device_until';
const TRUST_DURATION_MS = 14 * 24 * 60 * 60 * 1000;
const trustKey = (userId: string) => `${LEGACY_TRUST_KEY}:${encodeURIComponent(userId)}`;

function readSessionOwner(raw: string | null): string | null {
  if (!raw) return null;
  try {
    const userId: unknown = JSON.parse(raw)?.user?.id;
    return typeof userId === 'string' && userId ? userId : null;
  } catch {
    return null;
  }
}

export function getTrustedDeviceRemainingMs(userId?: string): number | null {
  if (typeof window === 'undefined' || !userId) return null;

  const expiresAt = Number(window.localStorage.getItem(trustKey(userId)));
  if (!Number.isFinite(expiresAt) || expiresAt <= 0) return null;
  return Math.max(0, expiresAt - Date.now());
}

/** Persist the preference only after the account has passed the full login check. */
export function setTrustedDevice(userId: string, enabled: boolean, authStorageKey: string): void {
  if (typeof window === 'undefined' || !userId) return;

  const raw = deviceAwareAuthStorage.getItem(authStorageKey);
  if (enabled) {
    window.localStorage.setItem(trustKey(userId), String(Date.now() + TRUST_DURATION_MS));
  } else {
    window.localStorage.removeItem(trustKey(userId));
  }

  if (raw && readSessionOwner(raw) === userId) deviceAwareAuthStorage.setItem(authStorageKey, raw);
}

/** Supabase sessions are persisted only for the account that trusted this browser. */
export const deviceAwareAuthStorage = {
  getItem(key: string): string | null {
    if (typeof window === 'undefined') return null;

    const temporary = window.sessionStorage.getItem(key);
    if (temporary !== null) return temporary;
    const persisted = window.localStorage.getItem(key);
    if (persisted === null) return null;

    const userId = key.endsWith('-auth-token') ? readSessionOwner(persisted) : null;
    if (userId) {
      const legacyExpiry = window.localStorage.getItem(LEGACY_TRUST_KEY);
      if (legacyExpiry !== null) {
        window.localStorage.removeItem(LEGACY_TRUST_KEY);
        if (getTrustedDeviceRemainingMs(userId) === null && Number.isFinite(Number(legacyExpiry)) && Number(legacyExpiry) > 0) {
          window.localStorage.setItem(trustKey(userId), legacyExpiry);
        }
      }

      const remaining = getTrustedDeviceRemainingMs(userId);
      if (remaining === 0) {
        window.localStorage.removeItem(key);
        return null;
      }
      if (remaining !== null) return persisted;
    }

    // Older untrusted sessions used localStorage. Recover only for this tab.
    window.sessionStorage.setItem(key, persisted);
    window.localStorage.removeItem(key);
    return persisted;
  },
  setItem(key: string, value: string): void {
    if (typeof window === 'undefined') return;

    const userId = key.endsWith('-auth-token') ? readSessionOwner(value) : null;
    const persistent = (getTrustedDeviceRemainingMs(userId ?? undefined) ?? 0) > 0;
    const storage = persistent ? window.localStorage : window.sessionStorage;
    storage.setItem(key, value);
    (persistent ? window.sessionStorage : window.localStorage).removeItem(key);
  },
  removeItem(key: string): void {
    if (typeof window === 'undefined') return;
    window.localStorage.removeItem(key);
    window.sessionStorage.removeItem(key);
    if (key.endsWith('-auth-token')) window.localStorage.removeItem(LEGACY_TRUST_KEY);
  },
};
