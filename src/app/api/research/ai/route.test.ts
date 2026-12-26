// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { isProjectedFixture, simulationFixture, simulatedEmployee, withProjectionFixture, type ClientFixtureOptions } from '@/src/lib/permissions/testing';
import { DEFAULT_SYSTEM_CONFIG } from '@/src/lib/system-config/defaults';

vi.mock('server-only', () => ({}));

import { GET } from './route';

const mock = vi.hoisted(() => ({ getUser: vi.fn(), role: vi.fn(), publications: [] as Record<string, unknown>[] }));

vi.mock('@supabase/supabase-js', () => ({
  createClient: (_url: string, _key: string, options: ClientFixtureOptions) => ({
    rpc: withProjectionFixture(options, async (name: string) => {
      if (name !== 'unified_permission_context') throw new Error('Unexpected RPC: ' + name);
      const role = isProjectedFixture(options) ? 'viewer' : await options.accessToken?.();
      return {
        data: role ? {
          role, active: true, aiPaused: false, budgetExhausted: false,
          config: { module_flags: DEFAULT_SYSTEM_CONFIG.module_flags, role_ai_policy: DEFAULT_SYSTEM_CONFIG.role_ai_policy },
        } : null,
        error: null,
      };
    }),
    auth: { getUser: mock.getUser },
    from: (table: string) => {
      if (table === 'quarterly_research_publications') {
        return {
          select: () => ({
            in: (column: string, visibility: string[]) => ({
              order: async () => ({ data: mock.publications.filter(row => visibility.includes(String(row[column]))), error: null }),
            }),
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

function makeRequest(token: string | null = 'admin', target?: 'viewer') {
  const headers = new Headers();
  if (token) headers.set('Authorization', `Bearer ${token}`);
  if (target) for (const [key, value] of Object.entries(simulationFixture)) headers.set(key, value);
  return new NextRequest('https://synthetic.invalid/api/research/ai', { headers });
}

beforeEach(() => {
  vi.clearAllMocks();
  mock.publications = [];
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
    data: { user_id: id, session_id: 'active', role: id === simulatedEmployee ? 'viewer' : ['admin', 'reset'].includes(id) ? 'admin' : id },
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

  it('merges published reports with the archive while keeping restricted editions out of other roles', async () => {
    const posted = {
      id: 'f83f3e44-c8fb-4a4a-8ef8-dc759af71ef8', quarter_key: '2026Q4',
      title: '北京写字楼市场观察', subtitle: '', executive_summary: '本季市场概况。',
      cover_image_url: 'https://covers.synthetic.invalid/q4.webp', cover_storage_path: null,
      visibility: 'all', published_at: '2026-12-15T08:00:00Z', updated_at: '2026-12-15T08:00:00Z',
      city_summary: { rent: 200, rentDisplay: '200.0', vacancy: 20, vacancyDisplay: '20.0%' },
    };
    mock.publications = [
      posted,
      { ...posted, quarter_key: '2027Q1', visibility: 'admin_only' },
      { ...posted, quarter_key: '2027Q2', visibility: 'draft' },
      { ...posted, quarter_key: '2026Q3', title: '不应覆盖归档' },
    ];
    const admin = await GET(makeRequest('admin'));
    expect(admin.status).toBe(200);
    const { payload } = await admin.json();
    expect(payload.quarterlyEditions.map((item: { edition: string }) => item.edition))
      .toEqual(['2027Q1', '2026Q4', '2026Q3', '2026Q2']);
    expect(payload.quarterlyEditions[2].title).not.toBe('不应覆盖归档');

    for (const request of [makeRequest('viewer'), makeRequest('editor'), makeRequest('admin', 'viewer')]) {
      const result = await GET(request);
      expect(result.status).toBe(200);
      const { payload: visible } = await result.json();
      expect(visible.quarterlyEditions).toMatchObject([{
        edition: '2026Q4', publicationSource: 'dynamic', coverImageUrl: 'https://covers.synthetic.invalid/q4.webp',
      }]);
      expect(visible.publications[0].editions).toMatchObject([{ id: '2026Q4' }]);
      expect(visible.publications[0].archiveLinks).toEqual([]);
    }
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
