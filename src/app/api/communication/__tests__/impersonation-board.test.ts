// @vitest-environment node
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { GET, POST } from '../route';
import { IMPERSONATION_REQUEST_HEADER, IMPERSONATION_SESSION_HEADER } from '@/src/services/impersonationHeaders';

const mock = vi.hoisted(() => ({
  identity: vi.fn(), config: vi.fn(), read: vi.fn(), from: vi.fn(), send: vi.fn(),
}));
vi.mock('@/src/lib/server/impersonationAuth', async importOriginal => ({
  ...await importOriginal<object>(), resolveEffectiveRequestIdentity: mock.identity,
}));
vi.mock('@/src/lib/system-config/service', () => ({ configClient: mock.config }));
vi.mock('@supabase/supabase-js', () => ({ createClient: () => ({ from: mock.from, rpc: mock.send }) }));

const login = '13000000-0000-4000-8000-000000000001';
const normal = { caller: { id: 'owner' }, callerRole: 'editor', effectiveUserId: 'owner', effectiveRole: 'editor',
  isImpersonating: false };
const simulated = { ...normal, callerRole: 'admin', effectiveUserId: 'employee', isImpersonating: true,
  impersonationSessionId: 'validated' };
function request(query = '', post = false) {
  return new NextRequest('https://synthetic.invalid/api/communication' + query, {
    headers: { authorization: post ? 'Bearer fixture.' + Buffer.from(JSON.stringify({ session_id: login })).toString('base64url') + '.fixture' : 'Bearer synthetic' },
    method: post ? 'POST' : 'GET',
    body: post ? JSON.stringify({ segments: [{ text: '进度已更新' }], replyToId: 10 }) : undefined,
  });
}
beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://synthetic.invalid');
  vi.stubEnv('SUPABASE_SECRET_KEY', 'synthetic');
  mock.identity.mockResolvedValue({ identity: simulated });
  mock.config.mockReturnValue({ rpc: mock.read });
});
afterEach(() => vi.unstubAllEnvs());

it('requests the linked post and total from the scoped reader, never the service role client', async () => {
  const data = { messages: [], parents: [], linkedMessage: { id: 42 }, unreadMentions: 101 };
  const setHeader = vi.fn().mockReturnThis();
  mock.read.mockReturnValue({ data, setHeader });
  const req = request('?view=board&message=42&userId=untrusted');
  const res = await GET(req);
  expect(res.status).toBe(200);
  expect(res.headers.get('cache-control')).toContain('no-store');
  expect(await res.json()).toEqual(data);
  expect(mock.identity).toHaveBeenCalledWith(req, expect.anything(), 'business-read');
  expect(mock.config).toHaveBeenCalledExactlyOnceWith('synthetic');
  expect(mock.read).toHaveBeenCalledExactlyOnceWith('impersonation_market_board_v1', { p_message_id: 42 }, { get: true });
  expect(setHeader.mock.calls).toEqual([[IMPERSONATION_REQUEST_HEADER, 'employee'], [IMPERSONATION_SESSION_HEADER, 'validated']]);
  expect(mock.from).not.toHaveBeenCalled();
  expect(mock.send).not.toHaveBeenCalled();
});

it('rejects missing or expired simulations and invalid links without a direct read fallback', async () => {
  for (const identity of [normal, { ...simulated, impersonationSessionId: null }, { ...simulated, effectiveRole: 'unknown' }]) {
    mock.identity.mockResolvedValueOnce({ identity });
    expect((await GET(request('?view=board'))).status).toBe(403);
  }
  expect((await GET(request('?view=board&message=-42'))).status).toBe(400);
  expect(mock.config).not.toHaveBeenCalled();
  mock.read.mockReturnValue({ error: { code: '42501' }, setHeader: vi.fn().mockReturnThis() });
  expect((await GET(request('?view=board'))).status).toBe(403);
  expect(mock.read).toHaveBeenCalledExactlyOnceWith('impersonation_market_board_v1', {}, { get: true });
  expect(mock.from).not.toHaveBeenCalled();
});

it('blocks simulated and ambiguous sends before writing or looking up any post', async () => {
  for (const identity of [simulated, { ...normal, isImpersonating: undefined }, { ...normal, effectiveUserId: 'other' }]) {
    mock.identity.mockResolvedValueOnce({ identity });
    expect((await POST(request('', true))).status).toBe(403);
  }
  mock.identity.mockResolvedValueOnce({ identity: normal });
  const unbound = request('', true);
  unbound.headers.set('authorization', 'Bearer synthetic');
  expect((await POST(unbound)).status).toBe(403);
  expect(mock.send).not.toHaveBeenCalled();
  expect(mock.from).not.toHaveBeenCalled();
});

it.each([true, false])('commits exactly once, returning the row when available (readback %s)', async success => {
  mock.identity.mockResolvedValue({ identity: normal });
  mock.send.mockResolvedValue({ data: 42, error: null });
  const message = { id: 42, content: '进度已更新', reply_to_id: 10 };
  const maybeSingle = success ? vi.fn().mockResolvedValue({ data: message }) : vi.fn().mockRejectedValue(new Error('offline'));
  const eq = vi.fn().mockReturnThis();
  mock.from.mockReturnValue({ select: () => ({ eq, maybeSingle }) });
  const res = await POST(request('', true));
  expect(res.status).toBe(201);
  expect(await res.json()).toEqual(success ? { id: 42, message } : { id: 42 });
  expect(mock.send).toHaveBeenCalledExactlyOnceWith('post_market_message',
    { p_actor_user_id: 'owner', p_login_id: login, p_segments: [{ text: '进度已更新' }], p_reply_to_id: 10 });
  expect(mock.from).toHaveBeenCalledExactlyOnceWith('messages');
  expect(eq.mock.calls).toEqual([['id', 42], ['is_hidden', false]]);
});

it('limits author names to visible messages without exposing email or directory data', async () => {
  mock.identity.mockResolvedValue({ identity: normal });
  const visible = vi.fn().mockResolvedValue({ data: [{ id: 2, user_email: 'a@example.test' }] });
  mock.config.mockReturnValue({ from: () => ({ select: () => ({ in: visible }) }) });
  const profiles = vi.fn().mockResolvedValue({ data: [{ email: 'a@example.test', full_name: 'Lily Liu' }] });
  mock.from.mockReturnValue({ select: () => ({ in: profiles }) });
  const res = await GET(request('?view=authors&ids=1,2'));
  expect(visible).toHaveBeenCalledWith('id', [1, 2]);
  expect(profiles).toHaveBeenCalledWith('email', ['a@example.test']);
  expect(await res.json()).toEqual({ names: { 2: 'Lily Liu' } });
});

it('rejects author lookups in simulation and malformed requests before querying profiles', async () => {
  expect((await GET(request('?view=authors&ids=1'))).status).toBe(403);
  mock.identity.mockResolvedValue({ identity: normal });
  expect((await GET(request('?view=authors&ids=bad'))).status).toBe(400);
  expect(mock.from).not.toHaveBeenCalled();
});
