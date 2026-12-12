import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { GET, POST } from './route';

const { rpc, createClient } = vi.hoisted(() => ({
  rpc: vi.fn(),
  createClient: vi.fn(),
}));
vi.mock('@supabase/supabase-js', () => ({ createClient }));

const url = 'https://app.invalid/api/admin/quarterly-rollover';
const authorization = { Authorization: 'Bearer synthetic-jwt' };
const payload = { action: 'open', year: 2026, quarter: 4, version: 'a'.repeat(32), confirmGaps: true };
const post = (body: unknown, headers: HeadersInit = authorization) =>
  POST(new Request(url, { method: 'POST', headers, body: JSON.stringify(body) }));

beforeEach(() => {
  rpc.mockReset();
  createClient.mockReset().mockReturnValue({ rpc });
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://fixture.invalid');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', 'synthetic-public');
});
afterEach(() => vi.unstubAllEnvs());

it('blocks unauthenticated and simulated requests before calling the database', async () => {
  expect((await GET(new Request(url))).status).toBe(401);
  expect((await post(payload, {})).status).toBe(401);
  expect((await post(payload, { ...authorization, 'X-Colliers-Impersonate-User': 'fixture-user' })).status).toBe(403);
  expect(createClient).not.toHaveBeenCalled();
});

it('forwards the caller token and returns permission denial from the database', async () => {
  rpc.mockResolvedValue({ data: null, error: { code: '42501', message: 'admin access required' } });
  expect((await GET(new Request(url, { headers: authorization }))).status).toBe(403);
  expect((await post(payload)).status).toBe(403);
  expect(createClient).toHaveBeenCalledWith('https://fixture.invalid', 'synthetic-public',
    expect.objectContaining({ global: { headers: authorization } }));
});

it('validates confirmation and tells the admin to review again after concurrent changes', async () => {
  expect((await post({ ...payload, confirmGaps: 'yes' })).status).toBe(400);
  expect(rpc).not.toHaveBeenCalled();
  rpc.mockResolvedValue({ data: null, error: { code: '22023', message: 'quarterly_rollover_snapshot_changed' } });
  const response = await post(payload);
  expect(response.status).toBe(409);
  expect(await response.json()).toMatchObject({ stale: true });
  expect(rpc).toHaveBeenCalledWith('open_next_quarterly_rollover', {
    p_year: 2026, p_quarter: 4, p_version: payload.version, p_confirm_gaps: true,
  });
});
