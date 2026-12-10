import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GET } from './route';

const mocks = vi.hoisted(() => ({
  callerRole: 'admin',
  targetRole: 'editor' as string | null,
  ranges: [] as Array<{ from: number; to: number; filters: Record<string, unknown> }>,
}));
vi.mock('@supabase/supabase-js', () => ({ createClient: () => ({
  auth: { getUser: async (token: string) => ({ data: { user: token === 'authenticated' ? { id: 'caller' } : null }, error: null }) },
  from: (table: string) => {
    const filters: Record<string, unknown> = {};
    const chain = {
      select: () => chain,
      eq: (key: string, value: unknown) => { filters[key] = value; return chain; },
      maybeSingle: async () => ({ error: null, data: filters.user_id === 'caller' ? { role: mocks.callerRole }
        : mocks.targetRole ? { user_id: 'target', role: mocks.targetRole } : null }),
      order: () => chain,
      range: async (from: number, to: number) => {
        if (table !== 'quarterly_submission_provenance') throw new Error('unexpected source');
        mocks.ranges.push({ from, to, filters });
        return { data: from === 0 ? [{ submission_id: 'receipt', entity_kind: 'regular', source: 'user_confirmed_submission' }] : [], error: null };
      },
    };
    return chain;
  },
}) }));

function request(target = 'target', token = 'authenticated', params = 'year=2026&quarter=4') {
  return new Request(`https://test.invalid/api/update/preview-provenance?${params}`, {
    headers: { Authorization: `Bearer ${token}`, 'X-Colliers-Impersonate-User': target },
  });
}

beforeEach(() => {
  mocks.callerRole = 'admin'; mocks.targetRole = 'editor'; mocks.ranges = [];
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://synthetic.invalid');
  vi.stubEnv('SUPABASE_SECRET_KEY', 'synthetic-secret');
});
afterEach(() => vi.unstubAllEnvs());

describe('quarterly preview provenance', () => {
  it('returns scoped provenance with real administrator authorization', async () => {
    const response = await GET(request());
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(await response.json()).toEqual([{ submission_id: 'receipt', entity_kind: 'regular', source: 'user_confirmed_submission' }]);
    expect(mocks.ranges).toHaveLength(2);
    expect(mocks.ranges.every(range => range.filters.user_id === 'target' && range.filters.record_year === 2026 && range.filters.record_quarter === 4)).toBe(true);
  });

  it('rejects missing or untrusted simulation identity before reading records', async () => {
    expect((await GET(request('target', 'invalid'))).status).toBe(401);
    expect((await GET(request(''))).status).toBe(403);
    mocks.callerRole = 'editor';
    expect((await GET(request())).status).toBe(403);
    mocks.callerRole = 'admin'; mocks.targetRole = null;
    expect((await GET(request())).status).toBe(403);
    expect(mocks.ranges).toEqual([]);
  });

  it('rejects an invalid quarter', async () => {
    expect((await GET(request('target', 'authenticated', 'year=2026&quarter=5'))).status).toBe(400);
    expect(mocks.ranges).toEqual([]);
  });
});
