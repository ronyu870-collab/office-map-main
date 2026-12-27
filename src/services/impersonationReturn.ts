// Return points are tab-local. Only same-origin admin routes may be restored.
export function navigateSimulation(url: string) {
  window.location.replace(url);
}

const RETURN_KEY = '__simulation_return';
const RESTORE_KEY = '__simulation_restore';
const containers = 'main,section,article,aside,[role="dialog"],[class*="overflow-y-auto"],[class*="overflow-auto"]';

const profileScroll = 'article[aria-labelledby="selected-user-name"] > [class*="overflow-y-auto"]';
const directory = '[role="group"][aria-label="按账号状态筛选"]';
function directoryScroll() {
  return document.querySelector<HTMLInputElement>('input[aria-label="全选可操作用户"]')
    ?.closest<HTMLElement>('[class*="overflow-auto"]');
}

interface ReturnPoint {
  url: string;
  owner: string;
  x: number;
  y: number;
  panels: Array<{ index: number; x: number; y: number; anchor?: 'profile' | 'directory' }>;
}

export function safeAdminUrl(value: unknown): string {
  if (typeof value !== 'string') return '/admin';
  try {
    const url = new URL(value, window.location.origin);
    return url.origin === window.location.origin && /^\/admin(?:\/|$)/.test(url.pathname)
      ? url.pathname + url.search + url.hash : '/admin';
  } catch { return '/admin'; }
}

export function rememberAdminLocation(loginId: string, targetUserId?: string) {
  const source = new URL(window.location.href);
  // Opening or changing a profile inside the users workspace does not always
  // update its query string. A list shortcut must still return to the list.
  if (source.pathname === '/admin' && targetUserId) {
    if (document.getElementById('selected-user-name')) {
      if (source.searchParams.get('userId') !== targetUserId) source.searchParams.set('userId', targetUserId);
    } else if (source.searchParams.has('userId') && document.querySelector(directory)) {
      // The user may already have closed a deep-linked profile.
      source.searchParams.delete('userId');
    }
  }
  const profile = document.querySelector(profileScroll);
  const table = directoryScroll();
  const panels: ReturnPoint['panels'] = [];
  document.querySelectorAll<HTMLElement>(containers).forEach((el, index) => {
    if (!el.scrollTop && !el.scrollLeft) return;
    const anchor = el === profile ? 'profile' : el === table ? 'directory' : undefined;
    panels.push({ index, x: el.scrollLeft, y: el.scrollTop, anchor });
  });
  const value: ReturnPoint = {
    owner: loginId, url: safeAdminUrl(source.href), x: window.scrollX, y: window.scrollY, panels,
  };
  sessionStorage.setItem(RETURN_KEY, JSON.stringify(value));
}

export function adminReturnUrl(loginId: string): string {
  try {
    const value: ReturnPoint = JSON.parse(sessionStorage.getItem(RETURN_KEY) || 'null');
    if (value?.owner !== loginId) return '/admin';
    const url = safeAdminUrl(value.url);
    sessionStorage.setItem(RESTORE_KEY, JSON.stringify({ ...value, url }));
    sessionStorage.removeItem(RETURN_KEY);
    return url;
  } catch { return '/admin'; }
}

export function restoreAdminScroll(loginId: string) {
  let value: ReturnPoint;
  try {
    value = JSON.parse(sessionStorage.getItem(RESTORE_KEY) || 'null');
    if (!value || value.owner !== loginId || value.url !== safeAdminUrl(window.location.href) ||
      !window.location.pathname.startsWith('/admin') || !Array.isArray(value.panels)) return;
  } catch { return; }
  // Wait for the directory/profile content, then stop immediately on manual scrolling.
  const controller = new AbortController();
  const observer = new MutationObserver(restore);
  const deadline = window.setTimeout(stop, 8_000);
  function stop() {
    try { sessionStorage.removeItem(RESTORE_KEY); } catch { /* storage became unavailable */ }
    disconnect();
  }
  function disconnect() {
    controller.abort();
    observer.disconnect();
    window.clearTimeout(deadline);
  }
  function restore() {
    if (value.x || value.y) window.scrollTo(value.x, value.y);
    const elements = document.querySelectorAll<HTMLElement>(containers);
    const ready = value.panels.every(({ index, x, y, anchor }) => {
      // Headers and lazy sections can move the saved panel's DOM index.
      // Wait for the same workspace instead of scrolling a placeholder.
      const el = anchor === 'profile' ? document.querySelector<HTMLElement>(profileScroll)
        : anchor === 'directory' ? directoryScroll() : elements[index];
      if (!el || el.scrollHeight < y + el.clientHeight || el.scrollWidth < x + el.clientWidth) return false;
      el.scrollTop = y;
      el.scrollLeft = x;
      return true;
    });
    if (ready && window.scrollY >= value.y && window.scrollX >= value.x) stop();
  }
  for (const event of ['wheel', 'touchstart', 'pointerdown', 'keydown']) {
    window.addEventListener(event, stop, { signal: controller.signal, once: true, passive: true });
  }
  observer.observe(document.body, { childList: true, subtree: true });
  restore();
  return disconnect;
}
