// @vitest-environment node
import { permissionFixture } from '@/src/lib/permissions/testing';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { GET as access } from '@/src/app/api/intelligence/pitch/v2/access/route';
import { GET as buildings } from '@/src/app/api/intelligence/pitch/v2/buildings/route';
import { POST as plan } from '@/src/app/api/intelligence/pitch/v2/plan/route';
import { POST as generate } from '@/src/app/api/intelligence/pitch/v2/generate/route';
import { POST as download } from '@/src/app/api/intelligence/pitch/v2/download/route';
import { loadDataAuthority } from '@/src/lib/intelligence/query/serverAuthority';
import { createPitchDataPort } from '../server-data';

const mocks = vi.hoisted(() => ({ rpc: vi.fn(), from: vi.fn(), verify: vi.fn() }));
vi.mock('server-only', () => ({}));
vi.mock('@supabase/supabase-js', () => ({ createClient: () => ({ rpc: mocks.rpc, from: mocks.from }) }));
vi.mock('@/src/lib/business-core', async original => ({
  ...await original<typeof import('@/src/lib/business-core')>(), verifyQueryIdentity: mocks.verify,
}));

const actorId = 'ddbabcc3-4860-4d2f-af44-49413c6bba5b';
const sessionId = 'ddbabcc3-4860-4d2f-af44-49413c6bba5c';
const buildingId = 'ddbabcc3-4860-4d2f-af44-49413c6bba5d';
const building = { id: buildingId, name: '获权楼宇', submarket: 'CBD', grade: 'A', is_active: true, tracking_scope: 'tracked' };
const digest = 'a'.repeat(64);
const authorityRecord = {
  allowed: true, access_policy: 'unified-role/1', permission_context: permissionFixture(), policy_version: 'pitch-admin-default/1',
  actor_id: actorId, effective_user_id: actorId, session_id: sessionId, permission_revision: digest,
  capabilities: ['query:catalog', 'query:quarter', 'export:internal'], fields: ['totalArea', 'vacantArea', 'netEffectiveRent'],
  all_submarkets: true, submarkets: [], all_buildings: true, building_ids: [],
};
const identity = () => ({ actorId, effectiveUserId: actorId, sessionId, expiresAt: Date.now() + 60_000 });
const periods = [{ year: 2026, quarter: 2 }, { year: 2026, quarter: 3 }];
const readAt = '2026-10-01T00:00:00Z';
const request = (path: string, headers: HeadersInit = {}) => new Request('https://test.invalid/api/intelligence/pitch/v2/' + path, {
  headers: { Authorization: 'Bearer test-session', ...headers },
});
const post = (path: string, body: unknown) => new Request('https://test.invalid/api/intelligence/pitch/v2/' + path, {
  method: 'POST', headers: { Authorization: 'Bearer test-session', 'Content-Type': 'application/json' }, body: JSON.stringify(body),
});
const response = (data: unknown) => ({ abortSignal: async () => ({ data, error: null }) });

beforeEach(() => {
  vi.stubEnv('PITCH_STUDIO_ENABLED', 'true');
  vi.stubEnv('PITCH_STUDIO_V2_ENABLED', 'true');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://test.invalid');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', 'fixture-public');
  vi.stubEnv('SUPABASE_SECRET_KEY', 'fixture-service');
  vi.stubEnv('AI_QUERY_AUDIT_KEY_ID', '');
  mocks.verify.mockResolvedValue(identity());
  mocks.rpc.mockImplementation((name, args) => {
    if (name === 'pitch_query_authority') return response(authorityRecord);
    if (name === 'ai_query_authority') return response({ allowed: false });
    if (name === 'pitch_query_available_periods') return response({
      version: 'authorized-periods/1', permission_revision: digest, read_at: readAt, inventory_time: 'current_catalog',
      fields: args.p_fields, truncated: false, periods,
    });
    if (name === 'pitch_query_snapshot_read') return response({
      snapshot_id: sessionId, database_snapshot: 'fixture', read_at: readAt, expected_count: 1, complete: true,
      periods: args.p_periods, fields: args.p_fields, inventory_time: 'current_catalog',
      brochure_selection: 'all_unresolved_record_candidates',
      rows: [{ ...building, version: digest, brochures: [], metrics: periods.filter(period =>
        args.p_periods.some((item: typeof period) => item.quarter === period.quarter)).map(period => {
        const values = { netEffectiveRent: period.quarter === 3 ? '210' : '200', totalArea: '10000', vacantArea: '1000' };
        return { ...period, id: 'metric-' + period.quarter, version: digest, recorded_at: readAt,
          values: Object.fromEntries(Object.entries(values).filter(([key]) => args.p_fields.includes(key))) };
      }) }],
    });
    throw new Error('Unexpected RPC ' + name);
  });
  mocks.from.mockImplementation(table => {
    const chain = { insert: async () => ({ error: null }), select: () => chain, in: () => chain, eq: () => chain, is: () => chain, not: () => chain,
      order: () => chain, range: () => chain, abortSignal: async () => ({ data: table === 'buildings' ? [building] : [], error: null }) };
    return chain;
  });
});
afterEach(() => {
  vi.resetAllMocks();
  vi.unstubAllEnvs();
});

it.each(['admin', 'editor'] as const)('工作台入口按实时权限告知 %s 能否恢复叠楼明细', async role => {
  mocks.rpc.mockReturnValueOnce(response({ ...authorityRecord, permission_context: permissionFixture(role, true) }));
  const result = await access(request('access'));
  expect(result.status).toBe(200);
  expect(await result.json()).toEqual({ enabled: true, canManage: role === 'admin' });
});

it('默认管理员走实际季度查询路径，返回楼宇、正式租金、空置率和走势', async () => {
  expect((await access(request('access'))).status).toBe(200);
  const res = await buildings(request('buildings?q=获权'));
  expect(res.status).toBe(200);
  expect(await res.json()).toMatchObject({ buildings: [{ id: buildingId, effectiveRent: 210, vacancyRate: 0.1, quarterLabel: '2026-Q3', provenance: 'official_locked' }] });
  const client = { rpc: mocks.rpc, from: mocks.from } as unknown as Parameters<typeof loadDataAuthority>[0];
  const actor = identity();
  const req = request('plan');
  const authority = await loadDataAuthority(client, actor, req.signal, 'pitch');
  const trend = await createPitchDataPort({ client, userClient: client, actor, request: req, authority }).getMarketTrends(['CBD']);
  expect(trend?.provenance).toBe('official_locked');
  expect(trend?.series).toEqual([
    { name: 'CBD', metric: 'rent', categories: ['2026-Q2', '2026-Q3'], values: [200, 210] },
    { name: 'CBD', metric: 'vacancy', categories: ['2026-Q2', '2026-Q3'], values: [0.1, 0.1] },
  ]);
  expect(mocks.rpc.mock.calls.map(([name]) => name)).not.toContain('ai_query_snapshot_read');
  expect(authority.grants).not.toContain('query:brochure');
  await expect(loadDataAuthority(client, actor, req.signal)).rejects.toThrow('QUERY_DENIED');
});

it('显式收窄字段和楼宇后仍可查目录，季度接口只请求获权字段', async () => {
  mocks.rpc.mockReturnValueOnce(response({ ...authorityRecord, access_policy: 'unified-role/1',
    fields: ['netEffectiveRent'], all_buildings: false, building_ids: [buildingId] }));
  const res = await buildings(request('buildings?q=获权'));
  expect(res.status).toBe(200);
  expect(await res.json()).toMatchObject({ buildings: [{ effectiveRent: 210, vacantArea: null, vacancyRate: null }] });
  expect(mocks.rpc).toHaveBeenCalledWith('pitch_query_snapshot_read', expect.objectContaining({
    p_fields: ['netEffectiveRent'], p_building_ids: [buildingId],
  }));
});

it.each([['pptx', 'PK'], ['pdf', '%PDF']] as const)('默认管理员使用正式季度数据成稿，复核来源后导出 %s', async (format, signature) => {
  const planned = await plan(post('plan', { prompt: '用 CBD 正式季度租金和空置率制作市场简报', scenario: 'quarterly-brief' }));
  expect(planned.status).toBe(200);
  const outline = await planned.json();
  const generated = await generate(post('generate', { plan: outline }));
  expect(generated.status).toBe(200);
  const deck = await generated.json();
  expect(JSON.stringify(deck)).toContain('2026-Q3');
  expect(deck.slides).toEqual(expect.arrayContaining([expect.objectContaining({
    provenance: 'official_locked', sourceNote: expect.stringContaining('高力国际正式季度数据'),
  })]));
  const result = await download(post('download', { plan: outline, deck, format }));
  expect(result.status).toBe(200);
  expect(Buffer.from(await result.arrayBuffer()).subarray(0, signature.length).toString()).toBe(signature);
});

it('拦截禁权、过期会话和自指模拟头，分开返回状态', async () => {
  mocks.rpc.mockReturnValueOnce(response({ allowed: false })).mockReturnValueOnce(response({ allowed: false, reason: 'session' }));
  expect((await access(request('access'))).status).toBe(403);
  expect((await access(request('access'))).status).toBe(401);
  const simulated = await access(request('access', { 'X-Colliers-Impersonate-User': actorId }));
  expect(simulated.status).toBe(403);
  expect(await simulated.json()).toMatchObject({ code: 'PITCH_IMPERSONATION' });
  expect(mocks.verify).toHaveBeenCalledTimes(2);
  expect(mocks.from).not.toHaveBeenCalled();
});
