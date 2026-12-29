// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GET } from './route';
import { permissionFixture } from '@/src/lib/permissions/testing';
import type { UserRole } from '@/src/types/auth';

const employeeId = '22222222-2222-4222-8222-222222222222';
const mocks = vi.hoisted(() => ({
  callerRole: 'admin' as UserRole,
  targetRole: 'editor' as UserRole | null,
  targetMustChangePassword: false,
  targetBannedUntil: null as string | null,
  permissionContext: vi.fn(),
  getTargetAccount: vi.fn(),
  ranges: [] as Array<{ from: number; to: number; filters: Record<string, unknown> }>,
}));
vi.mock('@supabase/supabase-js', () => ({
  createClient: (_url: string, key: string, options?: { accessToken?: () => Promise<string> }) => {
    if (key === 'synthetic-publishable-key') {
      return {
        rpc: (name: string) => ({
          abortSignal: async (signal: AbortSignal) => mocks.permissionContext(name, await options?.accessToken?.(), signal),
        }),
      };
    }
    if (key !== 'synthetic-secret') throw new Error('unexpected Supabase key');

    return {
      auth: {
        getUser: async (token: string) => ({
          data: { user: token === 'authenticated' ? { id: 'caller' } : null },
          error: null,
        }),
        admin: { getUserById: mocks.getTargetAccount },
      },
      from: (table: string) => {
        const filters: Record<string, unknown> = {};
        const chain = {
          select: () => chain,
          eq: (key: string, value: unknown) => { filters[key] = value; return chain; },
          maybeSingle: async () => {
            if (table !== 'user_roles') throw new Error('unexpected role source');
            const data = filters.user_id === 'caller'
              ? { role: mocks.callerRole, session_id: 'active-session', is_offboarded: false }
              : filters.user_id === employeeId && mocks.targetRole
                ? { user_id: employeeId, role: mocks.targetRole, is_offboarded: false }
                : null;
            return { data, error: null };
          },
          order: () => chain,
          range: async (from: number, to: number) => {
            if (table !== 'quarterly_submission_provenance') throw new Error('unexpected provenance source');
            mocks.ranges.push({ from, to, filters });
            return { data: from === 0 ? [{ submission_id: 'receipt', entity_kind: 'regular', source: 'user_confirmed_submission' }] : [], error: null };
          },
        };
        return chain;
      },
    };
  },
}));

function request(target = employeeId, token = 'authenticated', params = 'year=2026&quarter=4') {
  return new Request(`https://test.invalid/api/update/preview-provenance?${params}`, {
    headers: { Authorization: `Bearer ${token}`, 'X-Colliers-Impersonate-User': target, 'X-Colliers-Impersonate-Session': '33333333-3333-4333-8333-333333333333' },
  });
}

beforeEach(() => {
  mocks.callerRole = 'admin';
  mocks.targetRole = 'editor';
  mocks.targetMustChangePassword = false;
  mocks.targetBannedUntil = null;
  mocks.ranges = [];
  mocks.permissionContext.mockReset().mockImplementation((name: string, token: string) => {
    if (name === 'impersonation_target_v1' && token === 'authenticated') return { data: employeeId, error: null };
    if (name !== 'unified_permission_context' || token !== 'authenticated') {
      throw new Error('expected caller-token authorization before reading provenance');
    }
    return { data: permissionFixture(mocks.targetRole ?? 'viewer'), error: null };
  });
  mocks.getTargetAccount.mockReset().mockImplementation(async (id: string) => ({
    data: { user: { id, app_metadata: { must_change_password: mocks.targetMustChangePassword }, banned_until: mocks.targetBannedUntil } },
    error: null,
  }));
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://synthetic.invalid');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', 'synthetic-publishable-key');
  vi.stubEnv('SUPABASE_SECRET_KEY', 'synthetic-secret');
});
afterEach(() => vi.unstubAllEnvs());

describe('quarterly preview provenance', () => {
  it('returns scoped provenance with real administrator authorization', async () => {
    const response = await GET(request());
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(response.headers.get('vary')).toBe('Authorization, x-colliers-impersonate-user');
    expect(mocks.permissionContext).toHaveBeenCalledWith('unified_permission_context', 'authenticated', expect.any(AbortSignal));
    expect(mocks.getTargetAccount).toHaveBeenCalledWith(employeeId);
    expect(await response.json()).toEqual([{ submission_id: 'receipt', entity_kind: 'regular', source: 'user_confirmed_submission' }]);
    expect(mocks.ranges).toHaveLength(2);
    expect(mocks.ranges.every(range => range.filters.user_id === employeeId && range.filters.record_year === 2026 && range.filters.record_quarter === 4)).toBe(true);
  });

  it('rejects missing or untrusted simulation identity before reading records', async () => {
    expect((await GET(request(employeeId, 'invalid'))).status).toBe(401);
    expect((await GET(request(''))).status).toBe(403);
    mocks.callerRole = 'editor';
    expect((await GET(request())).status).toBe(403);
    mocks.callerRole = 'admin';
    mocks.targetRole = null;
    expect((await GET(request())).status).toBe(403);
    mocks.targetRole = 'editor';
    mocks.targetMustChangePassword = true;
    expect((await GET(request())).status).toBe(403);
    mocks.targetMustChangePassword = false;
    mocks.ranges = [];
    mocks.targetBannedUntil = '2099-01-01T00:00:00Z';
    expect((await GET(request())).status).toBe(403);
    expect(mocks.ranges).toEqual([]);
  });

  it('rejects an invalid quarter', async () => {
    expect((await GET(request(employeeId, 'authenticated', 'year=2026&quarter=5'))).status).toBe(400);
    expect(mocks.ranges).toEqual([]);
  });
});
