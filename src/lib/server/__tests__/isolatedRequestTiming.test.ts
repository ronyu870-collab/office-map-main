vi.mock('@/src/app/api/admin/managementAccess', () => ({ managementClient: async () => ({
  rpc: async () => ({ data: {
    period: { year: 2026, quarter: 4 },
    assignments: [{ user_id: 'admin', stock_assignment_count: 1, future_assignment_count: 1, review_version: 'a'.repeat(32) }],
  } }),
}) }));
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const fixture = vi.hoisted(() => ({
  identity: vi.fn(), profiles: vi.fn(), authDirectory: vi.fn(),
}));
vi.mock('@/src/lib/server/impersonationAuth', () => ({ resolveEffectiveRequestIdentity: fixture.identity }));
vi.mock('@supabase/supabase-js', () => ({ createClient: () => ({
  auth: { admin: { listUsers: fixture.authDirectory } },
  from: (table: string) => ({ select: () => table === 'user_roles' ? { order: () => ({ order: () => ({ range: fixture.profiles }) }) }
    : { order: () => ({ range: (from: number) => Promise.resolve({ data: from ? [] : [{ user_id: 'admin', record_year: 2099, record_quarter: 1 }], error: null }) }) } }),
}) }));
import { GET as listUsers } from '@/src/app/api/admin/users/route';

const phases = (response: Response) => (response.headers.get('server-timing') ?? '').split(', ')
  .map(entry => entry.match(/^colliers-([a-z-]+);dur=\d+\.\d$/)?.[1]).sort();
beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv('PERF_ISOLATED_SERVER_TIMING', 'preview');
  vi.stubEnv('VERCEL_ENV', 'preview');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://synthetic.invalid');
  vi.stubEnv('SUPABASE_SECRET_KEY', 'synthetic');
});
afterEach(() => vi.unstubAllEnvs());

it('separates the admin directory dependencies while preserving the real role gate and assignment counts', async () => {
  const request = new NextRequest('https://example.test/api/admin/users');
  fixture.identity.mockResolvedValueOnce({ identity: { effectiveRole: 'viewer' } });
  const denied = await listUsers(request);
  expect(denied.status).toBe(403);
  expect(denied.headers.get('server-timing')).toBeNull();
  expect(fixture.profiles).not.toHaveBeenCalled();
  fixture.identity.mockResolvedValueOnce({ identity: { effectiveRole: 'admin', caller: { id: 'admin' } } });
  fixture.profiles.mockResolvedValueOnce({ data: [{ user_id: 'admin', role: 'admin' }], error: null });
  fixture.authDirectory.mockResolvedValueOnce({ data: { users: [{ id: 'admin', email: 'test@example.test' }] }, error: null });
  const result = await listUsers(request);
  expect(result.status).toBe(200);
  expect((await result.json()).users).toMatchObject([{ email: 'test@example.test', stock_assignment_count: 1, future_assignment_count: 1 }]);
  expect(phases(result)).toEqual(['auth', 'auth-directory', 'database', 'handler', 'json', 'profiles']);
});

it('paginates profiles and authentication independently and marks active accounts after 180 full days only', async () => {
  fixture.identity.mockResolvedValue({ identity: { effectiveRole: 'admin', caller: { id: 'admin' } } });
  const now = Date.parse('2026-12-15T00:00:00Z');
  vi.spyOn(Date, 'now').mockReturnValue(now);
  const old = new Date(now - 181 * 86400000).toISOString();
  const users = Array.from({ length: 1005 }, (_, i) => ({ id: String(i), created_at: old,
    last_sign_in_at: i === 1000 ? old : i === 1001 ? new Date(now - 180 * 86400000).toISOString() : null,
    banned_until: i === 1002 ? '2099-01-01' : null }));
  fixture.authDirectory.mockImplementation(({ page }) => Promise.resolve({
    data: { users: users.slice((page - 1) * 1000, page * 1000), total: users.length }, error: null,
  }));
  fixture.profiles.mockImplementation((from, to) => Promise.resolve({
    data: users.slice(from, to + 1).map(user => ({ user_id: user.id, is_offboarded: user.id === '1003', role: 'viewer' })),
    count: users.length, error: null,
  }));
  try {
    const result = await listUsers(new NextRequest('https://example.test/api/admin/users?view=directory'));
    const body = await result.json();
    expect(body.users).toHaveLength(1005);
    expect(body.users.slice(1000).map((user: { isDormant: boolean }) => user.isDormant)).toEqual([true, false, false, false, true]);
    expect(fixture.authDirectory).toHaveBeenCalledTimes(2);
    expect(fixture.profiles).toHaveBeenCalledTimes(3);
  } finally { vi.restoreAllMocks(); }
});
