import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { setImpersonationTransition } from '@/src/services/impersonationHeaders';
import { draftRequest } from '../api';
import { draftIdentity } from '../identity';

const { check } = vi.hoisted(() => ({ check: vi.fn() }));
vi.mock('@/src/services/Auth', () => ({ getSessionFast: check }));
const identity = draftIdentity(crypto.randomUUID(), 'update', 'quarter:2026-Q4');
const user = { id: identity.owner_id };
const account = { session: { user, access_token: 'mock' }, user };
const stuck = () => new Promise<never>(() => {});

beforeEach(() => {
  vi.useFakeTimers();
  check.mockReset().mockResolvedValue(account);
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => ({ draft: null }) }));
});
afterEach(() => { setImpersonationTransition(false); vi.useRealTimers(); vi.unstubAllGlobals(); });

it.each(['first', 'fetch', 'body', 'last'])('总时限覆盖 %s 阶段，无需等待下游配合取消', async where => {
  if (where === 'first') check.mockImplementationOnce(stuck);
  if (where === 'fetch') vi.mocked(fetch).mockImplementationOnce(stuck);
  if (where === 'body') vi.mocked(fetch).mockResolvedValueOnce(Object.assign(new Response(), { json: stuck }));
  if (where === 'last') check.mockResolvedValueOnce(account).mockImplementationOnce(stuck);
  const checkResult = expect(draftRequest('get', identity)).rejects.toMatchObject({ name: 'TimeoutError' });
  await vi.dynamicImportSettled();
  await vi.advanceTimersByTimeAsync(20_000);
  await checkResult;
  expect(check.mock.calls.length).toBe(where === 'last' ? 2 : 1);
  expect(vi.mocked(fetch).mock.calls.length).toBe(where === 'first' ? 0 : 1);
});

it('超时后迟到的身份检查不能重新发请求', async () => {
  const later = Promise.withResolvers<typeof account>();
  check.mockImplementationOnce(() => later.promise);
  const timed = expect(draftRequest('get', identity)).rejects.toMatchObject({ name: 'TimeoutError' });
  await vi.dynamicImportSettled();
  await vi.advanceTimersByTimeAsync(20_000);
  await timed;
  later.resolve(account);
  await vi.advanceTimersByTimeAsync(1);
  expect(vi.mocked(fetch).mock.calls.length).toBe(0);
});

it('读取期间切换身份时拒绝旧响应', async () => {
  check.mockResolvedValueOnce(account).mockResolvedValueOnce(null);
  await expect(draftRequest('get', identity)).rejects.toMatchObject({ status: 401 });
});

it.each([401, 403, 409])('状态 %i 已知时不等待挂起的错误正文或后置检查', async status => {
  vi.mocked(fetch).mockResolvedValueOnce(Object.assign(new Response(null, { status }), { json: stuck }));
  const denied = expect(draftRequest('get', identity)).rejects.toMatchObject({ status });
  await vi.dynamicImportSettled();
  await vi.advanceTimersByTimeAsync(110);
  await denied;
  expect(check.mock.calls.length).toBe(1);
});

it('模拟切换中不读管理员草稿，也不提交本地队列', async () => {
  setImpersonationTransition(true);
  await expect(draftRequest('get', identity)).rejects.toMatchObject({ status: 403 });
  await expect(draftRequest('save', identity)).rejects.toMatchObject({ status: 403 });
  expect(check).not.toHaveBeenCalled();
  expect(fetch).not.toHaveBeenCalled();
});

it('读取响应中切换模拟时拒绝旧回执', async () => {
  vi.mocked(fetch).mockImplementationOnce(async () => {
    setImpersonationTransition(true);
    return Response.json({ draft: null });
  });
  await expect(draftRequest('get', identity)).rejects.toMatchObject({ status: 403 });
});

it('同一账号重新登录也不接收上一个登录的草稿结果', async () => {
  check.mockResolvedValueOnce({ ...account, sessionId: 'first' }).mockResolvedValueOnce({ ...account, sessionId: 'next' });
  await expect(draftRequest('get', identity)).rejects.toMatchObject({ status: 401 });
});
