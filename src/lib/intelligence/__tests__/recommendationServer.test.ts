import { expect, it, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { buildRecommendationUniverse, loadLatestRecommendationPeriod, loadRecommendationCatalog,
  loadRecommendationEvidence, recheckRecommendationEvidence } from '../recommendationServer';
import { POST } from '@/src/app/api/intelligence/recommend/route';
import { POST as readProposal } from '@/src/app/api/intelligence/proposal-candidates/route';
import type { DataAuthority } from '../query/serverAuthority';

type Row = Record<string, string | number | boolean | null>;
const authority: DataAuthority = {
  actorId: 'admin', effectiveUserId: 'admin', sessionId: 'session', sessionActive: true,
  policyVersion: 'test', permissionRevision: 'revision', grants: ['query:catalog', 'query:quarter', 'query:brochure'],
  fields: ['netEffectiveRent', 'totalArea'], allSubmarkets: false, submarkets: ['CBD'], allBuildings: false, buildingIds: ['B'],
};
const building = (id: string, submarket = 'CBD') => ({ id, name: id, grade: 'A', district: '朝阳区', submarket,
  is_active: true, tracking_scope: 'tracked', merged_into_id: null });
const tables: Record<string, Row[]> = {
  buildings: [building('A'), building('B'), building('C', '望京')],
  building_metrics: [
    { id: 1, building_id: 'B', record_year: 2026, record_quarter: 1, is_locked: true, is_draft: null, net_effective_rent: 90 },
    { id: 2, building_id: 'B', record_year: 2026, record_quarter: 2, is_locked: true, is_draft: false, net_effective_rent: 100,
      total_area: 1000, vacant_area: 150, vacancy_rate: 0.42, asking_rent: 500, management_fee: 40 },
    { id: 3, building_id: 'B', record_year: 2026, record_quarter: 3, is_locked: false, is_draft: false, net_effective_rent: 999 },
    { id: 4, building_id: 'B', record_year: 2026, record_quarter: 4, is_locked: true, is_draft: true, net_effective_rent: 999 },
    { id: 5, building_id: 'A', record_year: 2027, record_quarter: 2, is_locked: true, is_draft: false, net_effective_rent: 999 },
  ],
  building_brochure_data: Array.from({ length: 504 }, (_, id) => ({ id: String(id).padStart(3, '0'),
    building_id: 'B', created_at: String(id).padStart(3, '0'), address: `地址 ${id}` })),
};

const stubs = vi.hoisted(() => ({ access: vi.fn(), parse: vi.fn(), append: vi.fn(), readArchive: vi.fn(), decodeArchive: vi.fn() }));
vi.mock('../serverContext', async original => ({
  ...await original<typeof import('../serverContext')>(), requireIntelligenceAccess: stubs.access,
}));
vi.mock('../deepSeekRequirementParser', () => ({ parseRequirementWithDeepSeek: stubs.parse }));
vi.mock('../query/recovery', () => ({ readOwnResult: stubs.readArchive }));
vi.mock('../query/resultArchive', () => ({ decodeGeneratedArchive: stubs.decodeArchive }));
vi.mock('../query/auditStore', async original => ({
  ...await original<typeof import('../query/auditStore')>(),
  createRpcAuditPort: () => ({ receive: async () => ({ replayed: false }), append: stubs.append }),
}));

function database(drift: 'none' | 'count' | 'duplicate' | 'limit' = 'none') {
  const initialTables = structuredClone(tables);
  const selections = vi.fn();
  const read = vi.fn((table: string, from: number, to: number, rows: Row[]) => {
    const data = rows.slice(from, Math.min(to + 1, from + 300));
    if (table === 'buildings' && from > 0 && drift === 'duplicate') data[0] = rows[0];
    const count = table === 'buildings'
      ? rows.length + (drift === 'count' && from > 0 ? 1 : drift === 'limit' ? 20_000 : 0) : rows.length;
    return { data, count, error: null };
  });
  const from = (table: string) => {
    let rows = [...initialTables[table]], start = 0, end = 499;
    const order: [string, number][] = [];
    const filter = (test: (row: Row) => boolean) => { rows = rows.filter(test); return query; };
    const sort = () => rows.sort((a, b) => {
      for (const [key, direction] of order) {
        if (a[key] === b[key]) continue;
        return String(a[key]).localeCompare(String(b[key]), 'en', { numeric: true }) * direction;
      }
      return 0;
    });
    const query = {
      select: (fields: string) => { selections(table, fields.split(',')); return query; },
      eq: (key: string, value: Row[string]) => filter(row => row[key] === value),
      is: (key: string, value: Row[string]) => filter(row => row[key] === value),
      not: (key: string, _op: string, value: Row[string]) => filter(row => row[key] !== value),
      in: (key: string, values: Row[string][]) => filter(row => values.includes(row[key])),
      gte: (key: string, value: number) => filter(row => Number(row[key]) >= value),
      lte: (key: string, value: number) => filter(row => Number(row[key]) <= value),
      order: (key: string, options?: { ascending: boolean }) => { order.push([key, options?.ascending === false ? -1 : 1]); return query; },
      range: (from: number, to: number) => { start = from; end = to; return query; },
      limit: () => query,
      abortSignal: () => query,
      maybeSingle: async () => ({ data: sort()[0] ?? null, error: null }),
      then: (resolve: (value: ReturnType<typeof read>) => unknown) => Promise.resolve(read(table, start, end, sort())).then(resolve),
    };
    return query;
  };
  return { client: { from } as unknown as SupabaseClient, read, selections, tables: initialTables };
}

it('admits only formal rows and projects only granted metrics in the read, archive and candidate', async () => {
  const { client, selections } = database();
  const signal = new AbortController().signal;
  const { buildings } = await loadRecommendationCatalog(client, authority, signal);
  expect(buildings.map(row => row.id)).toEqual(['B']);
  await expect(loadRecommendationCatalog(client, authority, signal, ['A'])).rejects.toThrow('QUERY_DENIED');
  const period = await loadLatestRecommendationPeriod(client, buildings, signal);
  expect(period).toEqual({ year: 2026, quarter: 2 });
  const evidence = await loadRecommendationEvidence(client, buildings, period, authority, signal);
  expect(evidence.metrics[0]).not.toHaveProperty('vacant_area');
  expect(selections.mock.calls.flat().join(',')).not.toMatch(/vacancy_rate|vacant_area|asking_rent|management_fee|building_brochure_data/);
  expect(buildRecommendationUniverse(buildings, evidence)[0]).toMatchObject({
    metricPeriod: '2026 Q2', metrics: { netEffectiveRentMonthly: 100, totalArea: 1000 }, brochure: null,
  });
  expect(buildRecommendationUniverse(buildings, evidence)[0].metrics).toEqual({ netEffectiveRentMonthly: 100, totalArea: 1000 });
  const withVacancy = await loadRecommendationEvidence(client, buildings, period, { ...authority,
    fields: [...authority.fields, 'vacantArea'] }, signal);
  expect(buildRecommendationUniverse(buildings, withVacancy)[0].metrics).toMatchObject({ vacancyRate: 0.15 });
});

it('reports a complete catalog even with shorter pages from PostgREST', async () => {
  const { client, read, tables } = database();
  tables.buildings = Array.from({ length: 504 }, (_, index) => building(String(index)));
  const { buildings } = await loadRecommendationCatalog(client, { ...authority, allBuildings: true }, new AbortController().signal);
  expect(buildings).toHaveLength(504);
  expect(read.mock.calls.map(([, offset]) => offset)).toEqual([0, 300]);
});

it.each(['count', 'duplicate', 'limit'] as const)('fails visibly on incomplete or oversized catalog (%s)', async kind => {
  const { client, tables } = database(kind);
  tables.buildings = Array.from({ length: 504 }, (_, index) => building(String(index)));
  await expect(loadRecommendationCatalog(client, { ...authority, allBuildings: true }, new AbortController().signal))
    .rejects.toThrow(kind === 'limit' ? /超过安全读取上限/ : /不完整|发生变化/);
});

it.each(['unchanged', 'unlocked', 'draft'] as const)('rechecks the formal source at HTTP delivery after model completion (%s)', async state => {
  const { client, tables } = database();
  stubs.append.mockClear();
  stubs.access.mockResolvedValue({ client, authority, identity: authority, keys: { digestKey: new Uint8Array(32) }, revalidate: async () => {} });
  stubs.parse.mockImplementation(async () => {
    const row = tables.building_metrics.find(row => row.id === 2)!;
    if (state === 'unlocked') row.is_locked = false;
    if (state === 'draft') row.is_draft = true;
    return { meta: { model: 'fixture' }, parsed: { city: '北京', locations: [], grades: ['A'], unresolved: [],
      area: { minSqm: null, maxSqm: null }, rent: { minDailyRmbSqm: null, maxDailyRmbSqm: null, basis: 'unspecified' },
      moveInMonth: null, metro: { preferred: false, maxDistanceMeters: null }, greenCertifications: [], otherPreferences: [] } };
  });
  const response = await POST(new Request('http://localhost/api/intelligence/recommend', { method: 'POST',
    headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ requirement: '北京甲级写字楼' }) }));
  const body = await response.json();
  if (state === 'unchanged') {
    expect(response.status).toBe(200);
    expect(body.plan.recommendations[0].metrics).toEqual({ netEffectiveRentMonthly: 100, totalArea: 1000 });
    const archived = stubs.append.mock.calls.find(([, kind]) => kind === 'response_generated')?.[2];
    expect(JSON.stringify(archived)).not.toMatch(/asking_rent|management_fee|vacancy_rate|vacant_area/);
  } else {
    expect(response.status).toBe(409);
    expect(body.error).toContain('重新生成选址');
    expect(body).not.toHaveProperty('plan');
    expect(stubs.append.mock.calls.at(-1)?.[1]).toBe('correction');
  }
});

it('also rejects a changed authorized metric on the same still-locked record', async () => {
  const { client, tables } = database();
  const signal = new AbortController().signal, buildings = [building('B')], period = { year: 2026, quarter: 2 };
  const evidence = await loadRecommendationEvidence(client, buildings, period, authority, signal);
  tables.building_metrics[1].net_effective_rent = 101;
  await expect(recheckRecommendationEvidence(client, buildings, period, authority, evidence, signal)).rejects.toThrow(/重新生成选址/);
});

it.each(['unchanged', 'revoked'] as const)('delivers only authorized advisory snapshots and rechecks them (%s)', async state => {
  const { client, tables } = database();
  const id = randomUUID();
  const scope = { ...authority, allBuildings: true, buildingIds: [] };
  tables.buildings = [building(id)];
  tables.building_metrics[1].building_id = id;
  stubs.append.mockClear();
  const version = 'a'.repeat(64);
  const asOf = '2026-06-12';
  const evidence = (table: string, values: Record<string, string | null>, date: string | null = null) =>
    ({ table, id: randomUUID(), version, recordedAt: null, asOf: date, period: null, values });
  const profile = { id, buildingId: id, name: id, data: [
    evidence('buildings', { name: id }),
    evidence('building_brochure_data', { metro: '步行约450米', standardFloorArea: '2000', hvac: '未授权示例' }),
  ] };
  const stack = (area: string, verification: string) => ({ id: randomUUID(), buildingId: id, name: id, data: [
    evidence('stacking_plan_floors', { use: 'office' }),
    evidence('stacking_plan_spaces', { verification, unitArea: area, status: 'vacant' }),
    evidence('stacking_plan_sources', { sourceDate: asOf, review: 'verified' }, asOf),
    evidence('stacking_plan_sources', { floorSourceDate: asOf, floorReview: 'verified' }, asOf),
  ] });
  const supply = (supplyStatus: string, entered: string) => ({ id: randomUUID(), buildingId: null, name: '供应', data: [
    evidence('future_supplies', { submarket: 'CBD', status: supplyStatus, entered }),
  ] });
  const records: Record<string, unknown[]> = {
    query_building_dossier: [profile],
    query_stacking_plan: [stack('1800', 'verified'), stack('9999', 'source_unverified')],
    query_future_supply: [supply('future', 'false'), supply('cancelled', 'false'), supply('future', 'true')],
  };
  let profileReads = 0;
  const rpc = vi.fn((_name: string, { p_plan }: { p_plan: { tool: string } }) => ({ abortSignal: async () => {
    if (p_plan.tool === 'capabilities') return { data: { allowed: true, modules: ['profile', 'stacking', 'supply'],
      profileFields: ['metro', 'standardFloorArea'], submissions: false, export: false }, error: null };
    if (p_plan.tool === 'query_building_dossier' && ++profileReads === 2 && state === 'revoked')
      return { data: { allowed: false }, error: null };
    return { data: { allowed: true, version: 'business-research/1', permission_revision: version, export: false,
      records: records[p_plan.tool] }, error: null };
  } }));
  Object.assign(client, { rpc });
  stubs.access.mockResolvedValue({ client, authority: scope, identity: { ...scope, expiresAt: Date.now() + 60_000 },
    keys: { digestKey: new Uint8Array(32) }, revalidate: async () => {} });
  stubs.parse.mockResolvedValue({ meta: { model: 'fixture' }, parsed: {
    city: '北京', locations: [], grades: [], unresolved: [], area: { minSqm: 1500, maxSqm: null },
    rent: { minDailyRmbSqm: null, maxDailyRmbSqm: null, basis: 'unspecified' }, moveInMonth: null,
    metro: { preferred: true, maxDistanceMeters: 500 }, greenCertifications: [], otherPreferences: [],
  } });
  const response = await POST(new Request('http://localhost/api/intelligence/recommend', { method: 'POST',
    headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ requirement: 'CBD 办公并看地铁' }) }));
  const body = await response.json();
  expect(profileReads).toBe(2);
  expect(rpc.mock.calls.find(([, params]) => params.p_plan.tool === 'query_building_dossier')?.[1].p_plan)
    .toEqual({ tool: 'query_building_dossier', buildingIds: [id], fields: ['metro', 'standardFloorArea'] });
  if (state === 'revoked') {
    expect(response.status).toBe(403);
    expect(body).not.toHaveProperty('plan');
    expect(stubs.append.mock.calls.at(-1)?.[1]).toBe('correction');
    return;
  }
  expect(response.status).toBe(200);
  const [candidate] = body.plan.recommendations;
  expect(candidate.advisorySummary.join(' ')).toMatch(/1,800㎡.*多 300㎡.*步行 450 米/);
  expect(candidate.negotiationLevers.join(' ')).toContain('1 个未入市');
  expect(JSON.stringify(candidate)).not.toMatch(/9999|未授权示例/);
  const generated = stubs.append.mock.calls.find(([, kind]) => kind === 'response_generated')?.[2];
  expect(generated.result.evidence.businessBindings).toHaveLength(3);
});

it('delivers only currently authorized fields through the scheme candidate HTTP route', async () => {
  const { client, selections, tables } = database();
  const buildingId = randomUUID(), sessionId = randomUUID(), reference = randomUUID();
  const currentAuthority = { ...authority, sessionId, buildingIds: [buildingId] };
  tables.buildings = [building(buildingId)];
  tables.building_metrics[1].building_id = buildingId;
  stubs.access.mockResolvedValue({ client, authority: currentAuthority, identity: currentAuthority,
    keys: { keyId: 'test', digestKey: new Uint8Array(32) }, revalidate: async () => {} });
  stubs.readArchive.mockResolvedValue({ state: 'succeeded', permission_revision: authority.permissionRevision, head_sequence: 1,
    events: [{ request_id: reference, sequence: 1, kind: 'response_generated' }] });
  stubs.decodeArchive.mockReturnValue({ result: { kind: 'legacy_intelligence_proposal/1', sessionId,
    permissionRevision: authority.permissionRevision, policyVersion: authority.policyVersion,
    period: { year: 2026, quarter: 2 }, candidates: [] } });
  const response = await readProposal(new Request('http://localhost/api/intelligence/proposal-candidates', { method: 'POST',
    headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ reference, buildingIds: [buildingId] }) }));
  const body = await response.json();
  expect(response.status).toBe(200);
  expect(body.candidates[0].metrics).toEqual({ netEffectiveRentMonthly: 100, totalArea: 1000 });
  expect(body.candidates[0].brochure).toBeNull();
  expect(selections.mock.calls.flat().join(',')).not.toMatch(/district|vacancy_rate|vacant_area|asking_rent|management_fee|building_brochure_data/);
});
