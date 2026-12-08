// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

vi.mock('server-only', () => ({}));

import { GET } from './route';

const mock = vi.hoisted(() => ({ getUser: vi.fn(), role: vi.fn() }));

vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
    auth: { getUser: mock.getUser },
    from: (table: string) => {
      if (table === 'user_roles') {
        return {
          select: () => ({
            eq: (_: string, id: string) => ({
              maybeSingle: () => mock.role(table, id),
            }),
          }),
        };
      }
      if (table === 'building_metrics') {
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                order: () => ({
                  order: () => ({
                    limit: async () => ({
                      data: [{ record_year: 2026, record_quarter: 3 }],
                      error: null,
                    }),
                  }),
                }),
              }),
            }),
          }),
        };
      }
      return {
        select: () => ({
          eq: () => ({ limit: async () => ({ data: [], error: null }) }),
        }),
      };
    },
  }),
}));

function makeRequest(token: string | null = 'admin', target?: string) {
  const headers = new Headers();
  if (token) headers.set('Authorization', `Bearer ${token}`);
  if (target) headers.set('x-colliers-impersonate-user', target);
  return new NextRequest('https://synthetic.invalid/api/research/ai', { headers });
}

beforeEach(() => {
  vi.clearAllMocks();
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
    data: { user_id: id, role: ['admin', 'reset'].includes(id) ? 'admin' : id },
    error: null,
  }));
});

afterEach(() => vi.unstubAllEnvs());

describe('research hub api endpoint security and summary payload', () => {
  it('rejects unauthenticated requests with private no-store headers', async () => {
    const res = await GET(makeRequest(null));
    expect(res.status).toBe(401);
    expect(res.headers.get('cache-control')).toContain('no-store');
  });

  it('returns real quarterly edition summaries, publications catalog, and latest data period for authorized admins', async () => {
    const res = await GET(makeRequest('admin'));
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      payload: {
        canAccessQuarterly: boolean;
        latestDataPeriod: string | null;
        publications?: Array<{ id: string; featured?: boolean }>;
        quarterlyEditions?: Array<{ edition: string; metrics: Array<{ label: string; value: string }> }>;
      };
    };
    expect(body.payload.canAccessQuarterly).toBe(true);
    expect(body.payload.latestDataPeriod).toBe('2026 Q3');
    expect(body.payload.publications?.map(p => p.id)).toEqual(['beijing-office-quarterly', 'occupier-insights']);
    expect(body.payload.publications?.[0].featured).toBe(true);
    expect(body.payload.quarterlyEditions?.map(e => e.edition)).toEqual(['2026Q3', '2026Q2']);
    expect(body.payload.quarterlyEditions?.[0].metrics.some(m => m.value.includes('56.9'))).toBe(true);
    expect(body.payload.quarterlyEditions?.[1].metrics.some(m => m.value.includes('17.5'))).toBe(true);
  });

  it('omits quarterly edition summaries and quarterly publication for viewer, editor, and impersonated sessions', async () => {
    for (const req of [makeRequest('viewer'), makeRequest('editor'), makeRequest('admin', 'viewer')]) {
      const res = await GET(req);
      expect(res.status).toBe(200);
      const body = (await res.json()) as {
        payload: {
          canAccessQuarterly: boolean;
          publications?: Array<{ id: string; featured?: boolean }>;
          quarterlyEditions?: unknown;
        };
      };
      expect(body.payload.canAccessQuarterly).toBe(false);
      expect(body.payload.quarterlyEditions).toBeUndefined();
      expect(body.payload.publications?.map(p => p.id)).toEqual(['occupier-insights']);
      expect(body.payload.publications?.[0].featured).toBe(true);
    }
  });
});
