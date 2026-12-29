import { createElement } from 'react';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { PageViewTracker } from './PageViewTracker';

const fixture = vi.hoisted(() => ({
  user: undefined as unknown, status: 'loading', path: '/map',
  audit: { setCurrentUser: vi.fn(), clearCurrentUser: vi.fn(), pageView: vi.fn() },
}));
vi.mock('next/navigation', () => ({ usePathname: () => fixture.path }));
vi.mock('./SessionProvider', () => ({ useAppSession: () => ({
  session: {session: {user: fixture.user}}, status: fixture.status,
}) }));
vi.mock('@/src/services/auditService', () => ({ AuditService: fixture.audit }));

beforeEach(() => {
  vi.resetAllMocks();
  Object.assign(fixture, { user: {id: 'verified'}, status: 'authenticated', path: '/map' });
});
afterEach(cleanup);
const page = () => createElement('main', null, createElement('input'), createElement(PageViewTracker));

it.each(['pageView','setCurrentUser','clearCurrentUser'] as const)('追踪 %s 异常不影响当前表单', action => {
  const screen = render(page());
  const field = screen.getByRole('textbox') as HTMLInputElement;
  fireEvent.change(field, {target: {value: '尚未提交的修改'}});
  fixture.audit[action].mockImplementation(() => {throw new Error('unavailable');});
  if (action === 'clearCurrentUser') fixture.status = 'unauthenticated';
  fixture.path = '/update';
  screen.rerender(page());
  expect(screen.getByRole('textbox')).toBe(field);
  expect(field.value).toBe('尚未提交的修改');
});

it.each([null, undefined, {}, {id: 7}])('保留页面，缺用户标识的旧缓存不能归属给上一位用户 %o', user => {
  fixture.user = user;
  const screen = render(page());
  expect(screen.getByRole('textbox')).toBeTruthy();
  expect(fixture.audit.clearCurrentUser).toHaveBeenCalledOnce();
  expect(fixture.audit.setCurrentUser).not.toHaveBeenCalled();
  expect(fixture.audit.pageView).not.toHaveBeenCalled();
});

it('首屏先于身份就绪时仍只记录一次', () => {
  fixture.status = 'loading';
  fixture.user = undefined;
  const screen = render(page());
  fixture.status = 'authenticated';
  fixture.user = {id: 'verified'};
  screen.rerender(page());
  expect(fixture.audit.pageView).toHaveBeenCalledOnce();
  expect(fixture.audit.setCurrentUser).toHaveBeenCalledWith('verified');
});

it('模拟只读时不把员工页面访问记到真实管理员名下', () => {
  sessionStorage.setItem('__impersonation_state', JSON.stringify({targetUserId:'target',sessionId:'binding'}));
  try {
    render(page());
    expect(fixture.audit.pageView).not.toHaveBeenCalled();
    expect(fixture.audit.setCurrentUser).not.toHaveBeenCalled();
    expect(fixture.audit.clearCurrentUser).toHaveBeenCalledOnce();
  } finally { sessionStorage.removeItem('__impersonation_state'); }
});
