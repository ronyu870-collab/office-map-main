import { afterEach, beforeEach, expect, it } from 'vitest';
import { adminReturnUrl, rememberAdminLocation, restoreAdminScroll, safeAdminUrl } from '../impersonationReturn';

const route = '/admin?section=users&tab=users&filter=dormant&sort=desc#profile';
const login = 'login-a';
function pane(height = 1200) {
  const element = document.createElement('section');
  Object.defineProperties(element, { clientHeight: { value: 220 }, scrollHeight: { value: height },
    clientWidth: { value: 320 }, scrollWidth: { value: 700 } });
  return element;
}
beforeEach(() => {
  sessionStorage.clear();
  window.history.replaceState(null, '', route);
});
afterEach(() => {
  sessionStorage.clear();
  document.body.replaceChildren();
  window.history.replaceState(null, '', '/');
});

it('preserves all list filters and does not turn a list shortcut into a profile', () => {
  rememberAdminLocation(login, 'employee');
  expect(adminReturnUrl('login-b')).toBe('/admin');
  expect(adminReturnUrl(login)).toBe(route);
  expect(adminReturnUrl(login)).toBe('/admin');
});

it('records the open profile even if its URL is stale, without modifying the current location', () => {
  const title = document.createElement('h2');
  title.id = 'selected-user-name';
  document.body.append(title);
  for (const query of ['', '&userId=previous']) {
    window.history.replaceState(null, '', route.replace('#', query + '#'));
    rememberAdminLocation(login, 'employee');
    expect(window.location.search).not.toContain('userId=employee');
    expect(adminReturnUrl(login)).toBe(route.replace('#', '&userId=employee#'));
  }
});

it('returns to a filtered directory after closing a deep-linked profile and launching from a row', async () => {
  window.history.replaceState(null, '', route.replace('#', '&userId=closed#'));
  const filters = document.createElement('div');
  filters.setAttribute('role', 'group');
  filters.setAttribute('aria-label', '按账号状态筛选');
  const directory = pane();
  directory.className = 'overflow-auto';
  const checkbox = document.createElement('input');
  checkbox.setAttribute('aria-label', '全选可操作用户');
  directory.append(checkbox);
  document.body.append(filters, directory);
  directory.scrollTop = 268;
  rememberAdminLocation(login, 'employee');
  expect(adminReturnUrl(login)).toBe(route);
  window.history.replaceState(null, '', route);
  const unrelated = pane();
  document.body.replaceChildren(unrelated);
  const stop = restoreAdminScroll(login);
  expect(unrelated.scrollTop).toBe(0);
  directory.scrollTop = 0;
  document.body.append(filters, directory);
  await Promise.resolve();
  expect(directory.scrollTop).toBe(268);
  stop?.();
});

it('waits for the original profile pane even if lazy content shifts its layout', async () => {
  const article = document.createElement('article');
  article.setAttribute('aria-labelledby', 'selected-user-name');
  const title = document.createElement('h2');
  title.id = 'selected-user-name';
  const detail = pane();
  detail.className = 'overflow-y-auto';
  detail.scrollTop = 345;
  article.append(title, detail);
  document.body.append(article);
  rememberAdminLocation(login, 'employee');
  window.history.replaceState(null, '', adminReturnUrl(login));
  const unrelated = pane();
  document.body.replaceChildren(pane(), unrelated);
  detail.scrollTop = 0;
  const stop = restoreAdminScroll(login);
  expect(unrelated.scrollTop).toBe(0);
  document.body.append(article);
  await Promise.resolve();
  expect(detail.scrollTop).toBe(345);
  stop?.();
});

it.each([null, '/administrator', '/admin/../settings', '//outside.invalid/admin',
  'javascript:alert(1)', 'https://outside.invalid/admin?section=users', '/admin%2F..%2Fsettings',
])('rejects an unsafe or unrelated return path %j', value => {
  expect(safeAdminUrl(value)).toBe('/admin');
});

it('restores nested scroll after asynchronous directory mounting, once, including a strict-mode remount', async () => {
  const original = pane();
  document.body.append(original);
  original.scrollTop = 317;
  original.scrollLeft = 20;
  rememberAdminLocation(login);
  expect(adminReturnUrl(login)).toBe(route);
  document.body.replaceChildren();
  expect(restoreAdminScroll('login-b')).toBeUndefined();
  restoreAdminScroll(login)?.();
  const stop = restoreAdminScroll(login);
  const next = pane();
  document.body.append(next);
  await Promise.resolve();
  expect([next.scrollTop, next.scrollLeft]).toEqual([317, 20]);
  expect(restoreAdminScroll(login)).toBeUndefined();
  stop?.();
});

it('stops waiting for a panel after manual navigation and never overrides the new scroll', async () => {
  const original = pane();
  document.body.append(original);
  original.scrollTop = 391;
  rememberAdminLocation(login);
  adminReturnUrl(login);
  const placeholder = pane(225);
  document.body.replaceChildren(placeholder);
  const stop = restoreAdminScroll(login);
  window.dispatchEvent(new Event('wheel'));
  const next = pane();
  document.body.replaceChildren(next);
  await Promise.resolve();
  expect(next.scrollTop).toBe(0);
  stop?.();
});
