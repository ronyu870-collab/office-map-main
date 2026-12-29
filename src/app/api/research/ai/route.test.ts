// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { isProjectedFixture, simulationFixture, simulatedEmployee, withProjectionFixture, type ClientFixtureOptions } from '@/src/lib/permissions/testing';
import type { ResearchHubPayload } from '@/src/lib/research-studio/aiReportTypes';
import { DEFAULT_SYSTEM_CONFIG } from '@/src/lib/system-config/defaults';

vi.mock('server-only', () => ({}));

import { GET } from './route';

const mock = vi.hoisted(() => ({
  getUser: vi.fn(), role: vi.fn(), publications: [] as Record<string, unknown>[],
  locked: { record_year: 2026, record_quarter: 3 } as Record<string, unknown> | null,
  metricFilter: vi.fn(), areaFilter: vi.fn(),
}));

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
          select: (columns: string) => ({
            in: (column: string, values: string[]) => {
              const rows = mock.publications.filter(row => values.includes(String(row[column])));
              return {
                order: async () => ({ data: rows, error: null }),
                in: async (key: string, allowed: string[]) => {
                  mock.areaFilter(columns, column, values, key, allowed);
                  return { data: rows.filter(row => allowed.includes(String(row[key]))), error: null };
                },
              };
            },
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
            eq: (column: string, value: boolean) => {
              mock.metricFilter(column, value);
              return {
                eq: (column: string, value: boolean) => {
                  mock.metricFilter(column, value);
                  return {
                    order: () => ({
                      order: () => ({
                        limit: async () => ({ data: mock.locked ? [mock.locked] : [], error: null }),
                      }),
                    }),
                  };
                },
              };
            },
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
  mock.locked = { record_year: 2026, record_quarter: 3 };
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
    const body = (await res.json()) as { payload: ResearchHubPayload };
    expect(mock.metricFilter.mock.calls).toEqual([['is_locked', true], ['is_draft', false]]);
    expect(body.payload.latestOfficialQuarter).toBe('2026Q3');
    expect(mock.areaFilter).not.toHaveBeenCalled();
    expect(body.payload.submarkets).toHaveLength(16);
    expect(body.payload.submarkets).toContain('四季青');
    expect(body.payload.canAccessQuarterly).toBe(true);
    expect(body.payload.latestDataPeriod).toBe('2026 Q3');
    expect(body.payload.publications?.map(p => p.id)).toEqual(['beijing-office-quarterly', 'occupier-insights']);
    expect(body.payload.publications?.[0].featured).toBe(true);
    expect(body.payload.quarterlyEditions?.map(e => e.edition)).toEqual(['2026Q3', '2026Q2']);
    expect(body.payload.quarterlyEditions?.[0].metrics.some(m => m.value.includes('56.9'))).toBe(true);
    expect(body.payload.quarterlyEditions?.[1].metrics.some(m => m.value.includes('17.5'))).toBe(true);
    const [quarterly, insights] = body.payload.publications!;
    expect(quarterly.defaultEditionId).toBe('2026Q3');
    expect(quarterly.href).toBe(quarterly.editions?.[0].href);
    expect(quarterly.archiveLinks?.map(link => link.href)).toEqual([
      '/quarterly-research?edition=2026Q3', '/quarterly-research?edition=2026Q2',
    ]);
    for (const ed of quarterly.editions!) {
      expect(ed.defaultVersionId).toBe('reading');
      expect(ed.versions).toEqual([
        { id: 'reading', label: '最新阅读版', href: '/quarterly-research/v3?edition=' + ed.id },
        { id: 'current', label: '历史阅读版', href: '/quarterly-research/v2?edition=' + ed.id },
        { id: 'classic', label: '传统演示稿', href: '/quarterly-research/compare?reader=classic&edition=' + ed.id },
      ]);
      expect(ed.href).toBe(ed.versions?.[0].href);
      expect(ed.compareOptions).toEqual([{ label: ed.label + ' 版本对照', href: '/quarterly-research/compare/readings?edition=' + ed.id }]);
      expect(ed.compareHref).toBe(ed.compareOptions?.[0].href);
      expect(ed.keywords).toContain('东城商务区');
    }
    expect(quarterly.editions?.[0].summary).toContain('56.9');
    expect(quarterly.editions?.[1].summary).toContain('14.6');
    expect(quarterly.editions?.[1].metrics).toContainEqual({ label: '甲级空置率', value: '17.5%' });
    expect(insights.summary).toBe('受访企业中，71.6% 处于优化或整合阶段。报告另列三类行业在北京看楼时的核查要点。');
    expect(insights.metrics).toEqual([
      { label: '优化阶段', value: '45.7%' }, { label: '整合阶段', value: '25.9%' },
      { label: '北京看楼建议', value: '3 类行业' },
    ]);
    expect(insights.editions).toMatchObject([{
      id: '2026-11', periodLabel: '2026 年 11 月刊', summary: insights.summary, metrics: insights.metrics,
      defaultVersionId: 'reading', href: '/occupier-insights/v3', versions: [
        { id: 'reading', href: '/occupier-insights/v3', label: '最新阅读版' },
        { id: 'current', href: '/occupier-insights/v2', label: '历史阅读版' },
      ],
      compareOptions: [{ href: '/occupier-insights/compare', label: '版本对照' }],
    }]);
  });

  it('merges published reports with the archive while keeping restricted editions out of other roles', async () => {
    const posted = {
      id: 'f83f3e44-c8fb-4a4a-8ef8-dc759af71ef8', quarter_key: '2026Q4',
      title: '北京写字楼市场观察', subtitle: '', executive_summary: '本季市场概况。',
      edition: '2026Q4', areas: ['北清路', '亦庄', '北清路', '', null],
      cover_image_url: 'https://covers.synthetic.invalid/q4.webp', cover_storage_path: null,
      visibility: 'all', published_at: '2026-12-15T08:00:00Z', updated_at: '2026-12-15T08:00:00Z',
      city_summary: { rent: 200, rentDisplay: '200.0', vacancy: 20, vacancyDisplay: '20.0%' },
    };
    mock.publications = [
      posted,
      { ...posted, quarter_key: '2027Q1', edition: '2027Q1', areas: ['四季青'], visibility: 'admin_only' },
      { ...posted, quarter_key: '2027Q2', edition: '2027Q2', areas: ['丽泽'], visibility: 'draft' },
      { ...posted, quarter_key: '2026Q3', title: '不应覆盖归档' },
    ];
    const admin = await GET(makeRequest('admin'));
    expect(admin.status).toBe(200);
    const { payload } = await admin.json();
    expect(payload.quarterlyEditions.map((item: { edition: string }) => item.edition))
      .toEqual(['2027Q1', '2026Q4', '2026Q3', '2026Q2']);
    expect(payload.quarterlyEditions[2].title).not.toBe('不应覆盖归档');
    expect(payload.latestOfficialQuarter).toBe('2026Q3');
    expect(payload.publications[0].defaultEditionId).toBe('2027Q1');
    expect(payload.publications[0].href).toBe('/quarterly-research/v2?edition=2027Q1');
    expect(payload.publications[0].editions[0].versions).toHaveLength(1);
    expect(payload.publications[0].editions[0].keywords).toEqual(['四季青']);
    expect(payload.publications[0].editions[1].keywords).toEqual(['北清路', '亦庄']);

    for (const request of [makeRequest('viewer'), makeRequest('editor'), makeRequest('admin', 'viewer')]) {
      const result = await GET(request);
      expect(result.status).toBe(200);
      const { payload: visible } = await result.json();
      expect(visible.quarterlyEditions).toMatchObject([{
        edition: '2026Q4', publicationSource: 'dynamic', coverImageUrl: 'https://covers.synthetic.invalid/q4.webp',
      }]);
      expect(visible.publications[0].editions).toMatchObject([{
        id: '2026Q4', summary: posted.executive_summary, coverImageUrl: posted.cover_image_url,
        keywords: ['北清路', '亦庄'],
        metrics: [{ label: '净有效租金', value: '200.0 元/㎡/月' }, { label: '空置率', value: '20.0%' }],
        defaultVersionId: 'current', versions: [{ id: 'current', href: '/quarterly-research/v2?edition=2026Q4' }],
        compareOptions: [],
      }]);
      expect(JSON.stringify(visible.publications)).not.toMatch(/2026Q[23]|2027Q[12]|classic|56\.9|17\.5/);
      expect(JSON.stringify(visible.publications[0])).not.toMatch(/reading|compareHref/);
      expect(visible.publications[1].href).toBe('/occupier-insights/v3');
      expect(visible.publications[0].archiveLinks).toEqual([]);
      expect(mock.areaFilter).toHaveBeenLastCalledWith(
        'quarter_key,edition:snapshot_payload->>edition,areas:snapshot_payload->coreAreas',
        'quarter_key', ['2026Q4'], 'visibility', ['all'],
      );
    }
    mock.publications = [{ ...posted, edition: '2026Q2', areas: ['不属于本期'] }];
    const mismatched = await (await GET(makeRequest('viewer'))).json();
    expect(mismatched.payload.publications[0].editions[0].keywords).toBeUndefined();
  });

  it('omits quarterly edition summaries and quarterly publication for viewer, editor, and impersonated sessions', async () => {
    for (const req of [makeRequest('viewer'), makeRequest('editor'), makeRequest('admin', 'viewer')]) {
      const res = await GET(req);
      expect(res.status).toBe(200);
      const body = (await res.json()) as { payload: ResearchHubPayload };
      expect(body.payload.publications?.[0].editions?.[0]).toMatchObject({
        defaultVersionId: 'reading', href: '/occupier-insights/v3', compareHref: '/occupier-insights/compare',
        versions: [{ id: 'reading', href: '/occupier-insights/v3' }, { id: 'current', href: '/occupier-insights/v2' }],
      });
      expect(body.payload.canAccessQuarterly).toBe(false);
      expect(body.payload.quarterlyEditions).toBeUndefined();
      expect(body.payload.publications?.map(p => p.id)).toEqual(['occupier-insights']);
      expect(body.payload.publications?.[0].featured).toBe(true);
    }
  });

  it.each([
    null, { record_year: 2026, record_quarter: 0 }, { record_year: 2026, record_quarter: 5 },
    { record_year: 2026, record_quarter: 2.5 }, { record_year: 2026, record_quarter: '3' },
    { record_year: 26, record_quarter: 1 }, { record_year: 2026.5, record_quarter: 2 },
    { record_year: 10000, record_quarter: 1 }, { record_year: null, record_quarter: 3 },
  ])('不把无效或缺失楼宇季度 %j 改成季报刊期', async row => {
    mock.locked = row;
    const res = await GET(makeRequest());
    const { payload } = await res.json();
    expect(res.status).toBe(200);
    expect(payload.latestOfficialQuarter).toBeNull();
    expect(payload.latestDataPeriod).toBeNull();
    expect(payload.publications[0].defaultEditionId).toBe('2026Q3');
  });

  it('读者请求不能通过网址选择审阅或受限期次', async () => {
    const request = makeRequest('viewer');
    request.nextUrl.search = '?canReview=1&version=reading&edition=2026Q2&series=quarterly-research';
    const response = await GET(request);
    const { payload } = await response.json();
    expect(payload.canAccessQuarterly).toBe(false);
    expect(payload.publications.map((p: { id: string }) => p.id)).toEqual(['occupier-insights']);
    expect(payload.publications[0].href).toBe('/occupier-insights/v3');
    expect(JSON.stringify(payload.publications)).not.toMatch(/reviewOnly|classic|quarterly-research|2026Q2/);
    expect(response.headers.get('cache-control')).toContain('private');
    expect(response.headers.get('vary')).toContain('X-Colliers-Impersonate-User');
  });
});
