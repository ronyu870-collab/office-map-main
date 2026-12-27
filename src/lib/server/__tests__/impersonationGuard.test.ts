// @vitest-environment node
import { beforeEach, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { proxy } from '@/src/proxy';
import { permitsSimulationRead } from '../impersonationGuard';
import {
  IMPERSONATION_REQUEST_HEADER as user, IMPERSONATION_SESSION_HEADER as session,
} from '@/src/services/impersonationHeaders';

const db = vi.hoisted(() => ({ config: vi.fn(), rpc: vi.fn(), response: vi.fn() }));
vi.mock('@/src/lib/system-config/service', () => ({ configClient: db.config }));
const target = '22222222-2222-4222-8222-222222222222';
const sid = '33333333-3333-4333-8333-333333333333';
const auth = { Authorization: 'Bearer synthetic' };
const projection = { ...auth, [user]: target, [session]: sid };
const request = (path: string, method = 'GET', headers: HeadersInit = projection) =>
  new NextRequest('https://site.example.test/api/' + path, { method, headers });

beforeEach(() => {
  vi.resetAllMocks();
  db.config.mockReturnValue({ rpc: db.rpc });
  db.rpc.mockReturnValue({ abortSignal: db.response });
  db.response.mockResolvedValue({ data: target, error: null });
});

it.each(['notifications', 'communication?before=1', 'company-registry?q=test', 'lease-transactions/expiry',
  'intelligence/lease-expiry', 'stacking-plan/bldg-1', 'map/building-photos?preview=1',
  'v2/ai/conversations', 'v2/ai/conversations/thread-1', 'intelligence/pitch/v2/drafts',
  'intelligence/pitch/v2/projects', 'intelligence/pitch/v2/access', 'system-config',
])('admits a verified GET for %s under the original caller and both markers', async path => {
  const req = request(path);
  expect((await proxy(req)).headers.get('x-middleware-next')).toBe('1');
  expect(db.config).toHaveBeenCalledWith('synthetic', req.headers);
  expect(db.rpc).toHaveBeenCalledWith('impersonation_target_v1', {}, { get: true });
  expect(db.response).toHaveBeenCalledWith(expect.any(AbortSignal));
});

it.each([
  ['notifications', 'POST'], ['communication', 'PATCH'], ['company-registry', 'POST'],
  ['v2/ai/conversations', 'POST'], ['intelligence/pitch/v2/drafts', 'DELETE'],
  ['auth/complete-password-change', 'POST'], ['admin/users', 'GET'], ['oss', 'GET'],
  ['map/building-photos?download=1', 'GET'], ['map/sales-materials?download=1', 'GET'],
  ['stacking-plan/test?original=source', 'GET'], ['stacking-plan/test?export_history=1', 'GET'],
  ['lease-transactions/expiry?format=xlsx', 'GET'], ['intelligence/pitch/v2/shares', 'GET'],
  ['v2/ai/conversations/test/more', 'GET'], ['new-unreviewed-route', 'GET'],
])('blocks %s %s before touching privileged handlers', async (path, method) => {
  expect((await proxy(request(path, method))).status).toBe(403);
  expect(db.config).not.toHaveBeenCalled();
});

it('never treats a similarly named page or an unpaired marker as a simulation read', async () => {
  expect(permitsSimulationRead(new Request('https://site.example.test/notifications'))).toBe(false);
  const invalid: HeadersInit[] = [{ ...auth, [user]: target }, { ...auth, [session]: sid },
    { ...projection, [session]: 'pending' }, { [user]: target, [session]: sid }];
  for (const headers of invalid) {
    expect((await proxy(request('notifications', 'GET', headers))).status).toBe(403);
  }
  expect(db.config).not.toHaveBeenCalled();
});

it('rejects a mismatched target, a stale session and omission of both markers on a privileged write', async () => {
  db.response.mockResolvedValueOnce({ data: sid }).mockResolvedValueOnce({ data: null })
    .mockResolvedValueOnce({ error: { code: '42501' } });
  for (const req of [request('notifications'), request('communication'), request('admin/create-user', 'POST', auth)]) {
    const result = await proxy(req);
    expect(result.status).toBe(403);
    expect(result.headers.get('Cache-Control')).toBe('private, no-store');
  }
});

it('distinguishes revoked draft logins without reclassifying missing simulation markers or other routes', async () => {
  db.response.mockResolvedValue({ error: { code: '42501', message: 'LOGIN_REVOKED' } });
  const drafts = 'intelligence/pitch/v2/drafts';
  for (const method of ['GET', 'PUT', 'DELETE']) {
    const response = await proxy(request(drafts, method, auth));
    expect(response.status).toBe(403);
    expect(response.headers.get('Cache-Control')).toContain('no-store');
    expect(await response.json()).toMatchObject({ code:'LOGIN_REVOKED', error:expect.stringContaining('重新登录') });
  }
  expect(await (await proxy(request('communication', 'POST', auth))).json()).not.toHaveProperty('code');
  db.response.mockResolvedValue({ error: { code: '42501', message: 'IMPERSONATION_MISSING' } });
  const missing = await proxy(request(drafts, 'PUT', auth));
  expect(missing.status).toBe(403);
  expect(await missing.json()).not.toHaveProperty('code');
});

it('fails closed on a timeout, malformed reply, invalid JWT or missing migration', async () => {
  db.response.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({})
    .mockResolvedValueOnce({ error: { code: 'PGRST301' } }).mockResolvedValueOnce({ error: { code: 'PGRST202' } });
  for (const status of [503, 403, 401, 503]) expect((await proxy(request('notifications'))).status).toBe(status);
  expect((await proxy(request('notifications', 'GET', { Authorization: 'Bearer' }))).status).toBe(401);
});

it('leaves control and anonymous routes to their own gates and checks unmarked authenticated writes', async () => {
  db.response.mockResolvedValue({ data: null, error: null });
  for (const req of [request('admin/impersonate', 'POST'), request('public', 'GET', {}),
    request('notifications', 'POST', auth)]) {
    expect((await proxy(req)).headers.get('x-middleware-next')).toBe('1');
  }
  expect(db.rpc).toHaveBeenCalledTimes(1);
});

it.each(['v2/ai/conversations', 'v2/ai/conversations/thread-1/'])(
  'returns the AI history login error for a revoked ordinary GET to %s', async path => {
    db.response.mockResolvedValue({ error: { code: '42501', message: 'LOGIN_REVOKED' } });
    const response = await proxy(request(path, 'GET', auth));
    expect(response.status).toBe(401);
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    expect(await response.json()).toEqual({ error: { code: 'UNAUTHENTICATED', message: '请登录后重试。' } });
  },
);

it('keeps simulation denials, writes, unrelated routes and probe failures distinct from expired history logins', async () => {
  const history = 'v2/ai/conversations';
  db.response.mockResolvedValue({ error: { code: '42501', message: 'LOGIN_REVOKED' } });
  for (const req of [request(history), request(history, 'POST', auth), request(history + '/id/export', 'GET', auth),
    request('communication', 'GET', auth), request('v2/ai/status', 'GET', auth)]) {
    const response = await proxy(req);
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: expect.any(String) });
  }
  db.response.mockResolvedValueOnce({ error: { code: '42501', message: 'IMPERSONATION_MISSING' } })
    .mockResolvedValueOnce({ error: { code: 'PGRST202', message: 'LOGIN_REVOKED' } });
  expect((await proxy(request(history, 'GET', auth))).status).toBe(403);
  expect((await proxy(request(history, 'GET', auth))).status).toBe(503);
});
