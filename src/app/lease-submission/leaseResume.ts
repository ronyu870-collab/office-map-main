// A tab only remembers the drawer belonging to the authenticated operator.
export function getLeaseResume(userId?: string): string | null {
  try {
    const value = userId ? sessionStorage.getItem('lease-transaction:resume:' + userId) : null;
    return value && (value === 'create' || /^(?:new:)?[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(value)) ? value : null;
  }
  catch { return null; }
}

export function setLeaseResume(userId: string, target: string | null) {
  if (!userId) return;
  try {
    const key = 'lease-transaction:resume:' + userId;
    if (target) sessionStorage.setItem(key, target);
    else sessionStorage.removeItem(key);
  } catch { /* The form remains usable without browser storage. */ }
}

export function readLeasePaste(userId: string): string {
  try { return (userId && sessionStorage.getItem('lease-transaction:paste:' + userId)) || ''; }
  catch { return ''; }
}

export function writeLeasePaste(userId: string, text: string) {
  if (!userId) return;
  try {
    const key = 'lease-transaction:paste:' + userId;
    if (text) sessionStorage.setItem(key, text);
    else sessionStorage.removeItem(key);
  } catch { /* Clipboard text can still be reviewed without storage. */ }
}
