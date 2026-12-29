// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { DEFAULT_SYSTEM_CONFIG } from '@/src/lib/system-config/defaults';
import { LATEST_RESEARCH_EDITION } from '@/src/config/quarterlyResearch';

vi.mock('server-only', () => ({}));

import { GET, HEAD } from './route';

const mock = vi.hoisted(() => ({ getUser: vi.fn(), role: vi.fn() }));

vi.mock('@supabase/supabase-js', () => ({
  createClient: (_url: string, _key: string, options: { accessToken?: () => Promise<string> }) => ({
    rpc: async (name: string) => {
      if (name !== 'unified_permission_context') throw new Error('Unexpected RPC: ' + name);
      const role = await options.accessToken?.();
      return {
        data: role ? {
          role, active: true, aiPaused: false, budgetExhausted: false,
          config: { module_flags: DEFAULT_SYSTEM_CONFIG.module_flags, role_ai_policy: DEFAULT_SYSTEM_CONFIG.role_ai_policy },
        } : null,
        error: null,
      };
    },
    auth: { getUser: mock.getUser },
    from: (table: string) => {
      if (table === 'quarterly_research_publications') {
        return {
          select: () => ({
            eq: () => ({ in: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }),
          }),
        };
      }
      if (table === 'user_roles') {
        return {
          select: () => ({
            eq: (_: string, id: string) => ({
              maybeSingle: () => mock.role(table, id),
            }),
          }),
        };
      }
      return {
        select: () => ({
          eq: () => ({
            eq: () => ({ limit: async () => ({ data: [], error: null }) }),
            in: () => ({ limit: async () => ({ data: [], error: null }) }),
          }),
          in: () => ({
            eq: () => ({
              order: () => ({ limit: async () => ({ data: [], error: null }) }),
            }),
          }),
        }),
      };
    },
  }),
}));

function makeRequest(token: string | null = 'admin', edition?: string, target?: string) {
  const headers = new Headers();
  if (token) headers.set('Authorization', `Bearer ${token}`);
  if (target) headers.set('x-colliers-impersonate-user', target);
  return new NextRequest(
    `https://synthetic.invalid/api/quarterly-research/v2${edition === undefined ? '' : `?edition=${encodeURIComponent(edition)}`}`,
    { headers },
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', 'synthetic-public-key');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://synthetic.invalid');
  vi.stubEnv('SUPABASE_SECRET_KEY', 'synthetic-service-key');
  mock.getUser.mockImplementation(async (token: string) =>
    token === 'invalid'
      ? { data: { user: null }, error: { message: 'expired' } }
      : {
          data: {
            user: {
              id: token,
              app_metadata: { must_change_password: token === 'reset' },
            },
          },
          error: null,
        },
  );
  mock.role.mockImplementation(async (_: string, id: string) => ({
    data: { user_id: id, session_id: 'active', role: ['admin', 'reset'].includes(id) ? 'admin' : id },
    error: null,
  }));
});

afterEach(() => vi.unstubAllEnvs());

describe('quarterly research v2 endpoint security and payload contract', () => {
  it('uses the latest published edition when no edition is supplied', async () => {
    const response = await GET(makeRequest());
    expect(response.status).toBe(200);
    expect((await response.json()).payload.edition).toBe(LATEST_RESEARCH_EDITION);
  });

  it.each([GET, HEAD])('rejects missing or expired auth with private no-store headers', async handler => {
    for (const token of [null, 'invalid']) {
      const res = await handler(makeRequest(token));
      expect(res.status).toBe(401);
      expect(res.headers.get('cache-control')).toContain('no-store');
    }
  });

  it.each(['viewer', 'editor', 'broker', 'reset'])('denies %s role on GET and HEAD', async role => {
    expect((await GET(makeRequest(role))).status).toBe(403);
    expect((await HEAD(makeRequest(role))).status).toBe(403);
  });

  it('denies admin impersonation and invalid editions', async () => {
    expect((await GET(makeRequest('admin', '2026Q3', 'viewer'))).status).toBe(403);
    expect((await GET(makeRequest('admin', '2025Q4'))).status).toBe(404);
  });

  it('returns 204 on HEAD revalidation and structured EvidencePackage payload on GET', async () => {
    const headRes = await HEAD(makeRequest('admin', '2026Q3'));
    expect(headRes.status).toBe(204);
    expect(headRes.headers.get('cache-control')).toContain('no-store');

    const getRes = await GET(makeRequest('admin', '2026Q3'));
    expect(getRes.status).toBe(200);
    expect(getRes.headers.get('cache-control')).toContain('no-store');
    expect(getRes.headers.get('vary')).toContain('Authorization');
    const body = await getRes.json();
    expect(body.payload.edition).toBe('2026Q3');
    expect(body.payload.citySummary.rent).toBe(199.66);
    expect(body.payload.evidence.verified).toBe(true);
    expect(body.payload.coreAreas).toHaveLength(8);
  });
});
