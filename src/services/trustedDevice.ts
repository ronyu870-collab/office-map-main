const LEGACY_TRUST_KEY = 'colliers_trusted_device_until';
const TRUST_DURATION_MS = 14 * 24 * 60 * 60 * 1000;
function trustKey(userId: string): string | null {
  // JSON can contain an unpaired surrogate even when parsing succeeded.
  try { return `${LEGACY_TRUST_KEY}:${encodeURIComponent(userId)}`; }
  catch { return null; }
}

function remainingTrust(userId: string, expiry: string | null | undefined) {
  if (temporaryOnly.has(userId)) return null;
  const expiresAt = Number(expiry);
  if (!Number.isFinite(expiresAt) || expiresAt <= 0) return null;
  return Math.max(0, expiresAt - Date.now());
}

function readSessionOwner(raw: string | null): string | null {
  if (!raw) return null;
  try {
    const userId: unknown = JSON.parse(raw)?.user?.id;
    return typeof userId === 'string' && userId ? userId : null;
  } catch {
    return null;
  }
}

type BrowserStore = 'sessionStorage' | 'localStorage';
const temporaryOnly = new Set<string>();
// Keep just the last verified deadline. If reads fail during a refresh, it
// caps this page's fallback and can never authorize persistent storage.
const deadlines = new Map<string, {userId: string; expiresAt: number}>();
// Persist nothing in a second store when both the intended store and tab
// storage fail. Keep just the last value (or logout) for this page instance.
const pageOnly = new Map<string, {value:string|null; expiresAt:number|null}>();

function read(area: BrowserStore, key: string) {
  try { return window[area].getItem(key); }
  catch { return undefined; }
}

function write(area: BrowserStore, key: string, value: string | null) {
  try {
    if (value === null) window[area].removeItem(key);
    else window[area].setItem(key,value);
    return true;
  } catch { return false; }
}

function storeForSession(key: string, value: string, remaining: number | null) {
  const trusted = remaining !== null && remaining > 0;
  const saved = trusted && write('localStorage',key,value) && read('localStorage',key) === value;
  if (saved && write('sessionStorage',key,null)) {
    pageOnly.delete(key);
    return;
  }
  if (!saved) {
    // Never promote an untrusted session to persistent storage on quota failure.
    // A quota failure must not leave an unbounded tab copy of an expiring login.
    const temporary = !trusted && write('sessionStorage',key,value) && read('sessionStorage',key) === value;
    if (trusted) write('sessionStorage',key,null);
    const cleared = write('localStorage',key,null);
    if (temporary && cleared && !trusted) {
      pageOnly.delete(key);
      return;
    }
  }
  pageOnly.set(key, {value,expiresAt:trusted ? Date.now() + remaining : null});
}

export function getTrustedDeviceRemainingMs(userId?: string): number | null {
  if (typeof window === 'undefined' || !userId) return null;

  const marker = trustKey(userId);
  if (marker === null) return null;
  return remainingTrust(userId,read('localStorage',marker));
}

/** Persist the preference only after the account has passed the full login check. */
export function setTrustedDevice(userId: string, enabled: boolean, authStorageKey: string): void {
  if (typeof window === 'undefined' || !userId) return;

  const marker = trustKey(userId);
  if (marker === null) return;
  const raw = deviceAwareAuthStorage.getItem(authStorageKey);
  const saved = write('localStorage',marker,enabled ? String(Date.now() + TRUST_DURATION_MS) : null);
  deadlines.delete(authStorageKey);
  if (saved || enabled) temporaryOnly.delete(userId);
  else temporaryOnly.add(userId);

  if (raw && readSessionOwner(raw) === userId) deviceAwareAuthStorage.setItem(authStorageKey, raw);
}

/** Supabase sessions are persisted only for the account that trusted this browser. */
export const deviceAwareAuthStorage = {
  getItem(key: string): string | null {
    if (typeof window === 'undefined') return null;

    const fallback = pageOnly.get(key);
    if (fallback) {
      if (fallback.expiresAt === null || Date.now() < fallback.expiresAt) return fallback.value;
      deviceAwareAuthStorage.removeItem(key);
      return null;
    }
    const temporary = read('sessionStorage',key);
    if (temporary != null) {
      deadlines.delete(key);
      return temporary;
    }
    const persisted = read('localStorage',key);
    if (persisted == null) return null;

    const userId = key.endsWith('-auth-token') ? readSessionOwner(persisted) : null;
    if (userId) {
      const marker = trustKey(userId);
      if (marker === null) return null;
      const legacyExpiry = read('localStorage',LEGACY_TRUST_KEY);
      const ownerExpiry = read('localStorage',marker);
      // Unreadable expiration metadata is not permission to restore a persisted account.
      if (ownerExpiry === undefined || legacyExpiry === undefined) return null;
      let remaining = remainingTrust(userId,ownerExpiry);
      let expiresAt = Number(ownerExpiry);
      if (legacyExpiry !== null) {
        if (remaining === null && !temporaryOnly.has(userId) && Number.isFinite(Number(legacyExpiry)) && Number(legacyExpiry) > 0) {
          expiresAt = Number(legacyExpiry);
          remaining = Math.max(0,expiresAt - Date.now());
          if (write('localStorage',marker,legacyExpiry)) write('localStorage',LEGACY_TRUST_KEY,null);
        } else write('localStorage',LEGACY_TRUST_KEY,null);
      }
      if (remaining === 0) {
        deviceAwareAuthStorage.removeItem(key);
        return null;
      }
      if (remaining !== null) {
        deadlines.set(key,{userId,expiresAt});
        return persisted;
      }
    }

    // Older untrusted sessions used localStorage. Recover only for this tab.
    deadlines.delete(key);
    storeForSession(key,persisted,null);
    return persisted;
  },
  setItem(key: string, value: string): void {
    if (typeof window === 'undefined') return;

    const userId = key.endsWith('-auth-token') ? readSessionOwner(value) : null;
    const marker = userId && trustKey(userId);
    const expiry = marker ? read('localStorage',marker) : null;
    const remaining = userId ? remainingTrust(userId,expiry) : null;
    const known = deadlines.get(key);
    if (userId && known?.userId === userId && !temporaryOnly.has(userId)) {
      if (remaining === 0 || (expiry === undefined && known.expiresAt <= Date.now())) {
        deviceAwareAuthStorage.removeItem(key);
        return;
      }
      if (expiry === undefined) {
        write('sessionStorage',key,null);
        write('localStorage',key,null);
        pageOnly.set(key,{value,expiresAt:known.expiresAt});
        return;
      }
    }
    if (userId && remaining) deadlines.set(key,{userId,expiresAt:Number(expiry)});
    else deadlines.delete(key);
    storeForSession(key,value,remaining);
  },
  removeItem(key: string): void {
    if (typeof window === 'undefined') return;
    deadlines.delete(key);
    const persistent = write('localStorage',key,null);
    const temporary = write('sessionStorage',key,null);
    if (persistent && temporary) pageOnly.delete(key);
    else pageOnly.set(key,{value:null,expiresAt:null});
    if (key.endsWith('-auth-token')) write('localStorage',LEGACY_TRUST_KEY,null);
  },
};
