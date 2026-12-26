// @vitest-environment node
import { permissionFixture } from '@/src/lib/permissions/testing';
import { randomUUID, createHash } from 'node:crypto';
import type { UIMessage } from 'ai';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { canonicalBusinessSubmarket, queryProject, verifyEvidence } from '@/src/lib/business-core';
import { resultViewSchema } from '@/src/lib/shared-intelligence/delivery/query-results/presentation';
import { buildXlsx } from '@/src/lib/shared-intelligence/delivery/query-results/exports';
import type { KnowledgeCandidate } from '@/src/lib/shared-intelligence/knowledge';
import { getColliersAiV2Status } from './featureFlag';
import { conversationDisclosureMode } from './disclosurePolicy';
import { knowledgeDisclosure, knowledgeDisclosureLedger, modelKnowledgeCitations } from './tools/knowledge';
import { conversationMemory, inheritBusinessState } from './memory';
import { createBusinessReaders, type ToolReceipt } from './tools';
import { buildingId, cbdBuildingId, dataAuthority, fixture, identity, requestFor, sessionId, viewerId } from './testFixture';
import { refreshReceipt, restoreConversation } from './history';
import { buildColliersAiSystemPrompt, COLLIERS_AI_SYSTEM_PROMPT } from './prompt';
import { mapGroupTools, toolSchemas, type ToolName } from './tools/schemas';
import type { BuildingSelection } from '@/src/lib/business-core/entities/buildingNavigation';

vi.mock('server-only', () => ({}));

it('uses role policy and respects the emergency stop', () => {
  const editor = { ...permissionFixture('editor', true), isImpersonating: false };
  expect(getColliersAiV2Status(editor).enabled).toBe(true);
  vi.stubEnv('COLLIERS_AI_V2_PAUSED', '1');
  try { expect(getColliersAiV2Status(editor).enabled).toBe(false); } finally { vi.unstubAllEnvs(); }
});

it('rejects direct and stale-admin stacking queries when live authority is Editor', async () => {
  const { call, calls, client, settings } = toolsFixture();
  settings.role = 'editor';
  const context = { client, request: requestFor('/tools'), actor: identity() };
  await expect(queryProject(context, { tool: 'query_stacking_plan', buildingIds: [buildingId] })).rejects.toThrow('QUERY_DENIED');
  for (const name of ['query_floor_info', 'query_inventory', 'search_vacant_units'] as const) {
    await expect(call(name, name === 'search_vacant_units' ? { buildingIds: [buildingId] } : { building_id: buildingId }))
      .resolves.toMatchObject({ status: 'error', code: 'FORBIDDEN' });
  }
  expect(calls.some(call => (call.args.p_plan as { tool?: string } | undefined)?.tool === 'query_stacking_plan')).toBe(false);
});

function toolsFixture(mapIds?: string[], intent: BuildingSelection['intent'] = 'profile', signal?: AbortSignal, maxCalls?: number, disabledTools?: string[]) {
  const db = fixture();
  const receipts: ToolReceipt[] = [];
  const tools = createBusinessReaders({ context: { client: db.client, request: requestFor('/tools', undefined, { signal }), actor: identity() },
    mapSelection: mapIds ? { ids: mapIds, intent } : undefined, mapAction: !!mapIds && intent !== 'profile',
    authority: dataAuthority, destination: { provider: 'deepseek', modelId: 'fixture' },
    onResult: receipt => { receipts.push(receipt); }, maxCalls, disabledTools });
  const call = async (name: ToolName, input: Record<string, unknown>) => {
    const result = await tools[name]!.execute!(input, { toolCallId: name, messages: [], context: {} });
    if (Symbol.asyncIterator in result) throw new Error('Unexpected streaming tool fixture');
    return result;
  };
  return { ...db, tools, receipts, call };
}

function customizeKnowledgeSearch({ client }: ReturnType<typeof toolsFixture>,
  customize: (args: Record<string, unknown>, result: { candidates: KnowledgeCandidate[]; permission_revision: string }) => void) {
  const rpc = vi.mocked(client.rpc);
  const send = rpc.getMockImplementation()!;
  rpc.mockImplementation((name, args = {}) => {
    const request = send(name, args);
    if (name !== 'ai_knowledge_hybrid_search') return request;
    return { abortSignal: async (signal: AbortSignal) => {
      const response = await request.abortSignal(signal);
      if (response.data?.allowed) customize(args, response.data);
      return response;
    } } as unknown as typeof request;
  });
}

const q1 = { year: 2026, quarter: 1 };
const q2 = { year: 2026, quarter: 2 };
const q3 = { year: 2026, quarter: 3 };
const lease = { from: '2026-01-01', to: '2026-06-30', category: 'office', sort: 'area', direction: 'desc', limit: 10 };

beforeEach(() => {
  vi.stubEnv('KNOWLEDGE_EMBEDDING_API_URL', '');
  vi.stubEnv('COLLIERS_AI_DISCLOSURE_MODE', 'open');
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe('cross-building vacant units', () => {
  function vacantFixture() {
    const db = toolsFixture();
    db.stackingUnits.splice(0, 1,
      { buildingId, unit: 'A-1', area: '0.1' },
      { buildingId, unit: 'A-2', area: '0.2' },
      { buildingId, unit: 'B-1', area: '0.25', towerCode: 'B' },
      { buildingId: cbdBuildingId, unit: 'CBD-1', area: '0.15', sourceDate: '2026-10-01' },
      { buildingId: cbdBuildingId, unit: 'CBD-2', area: '0.16', sourceDate: '2026-10-01' },
      { buildingId, unit: 'Lobby', area: '1', use: 'lobby' },
      { buildingId, unit: 'Retail', area: '2', use: 'retail' },
      { buildingId, unit: 'Parking', area: '3', use: 'parking' },
      { buildingId, unit: 'Unverified', area: '4', verification: 'source_unverified' },
      { buildingId, unit: 'Rejected', area: '5', review: 'rejected' },
      { buildingId, unit: 'Pending', area: '6', review: 'pending_source_date' },
      { buildingId, unit: 'Occupied', area: '7', status: 'occupied' },
      { buildingId, unit: 'Missing', area: null },
      { buildingId, unit: 'Zero', area: '0' },
    );
    db.settings.marketValues = id => ({ netEffectiveRent: id === buildingId ? '230.10' : '270.01' });
    return db;
  }

  it('filters exact decimal unit and floor bounds, preserving every contributing source and the building comparison', async () => {
    const { call, receipts, settings } = vacantFixture();
    settings.truncatedPeriods = true;
    const name = 'search_vacant_units';
    const output = await call(name, { minUnitArea: 0.15, maxUnitArea: 0.2, minFloorVacantArea: 0.3, limit: 2 });
    expect(output).toMatchObject({
      status: 'ok', clientExportable: false,
      context: { scope: '单元 0.15–0.2 ㎡ · 同层空置 ≥ 0.3 ㎡' },
      buildings: [{ buildingId: cbdBuildingId, name: '合成 CBD 楼宇' }, { buildingId, name: '合成金融大厦' }],
      chart: { kind: 'bar', orientation: 'horizontal', title: '各楼宇匹配空置单元合计面积（㎡）',
        points: [{ y: 0.31 }, { y: 0.2 }] },
    });
    const receipt = receipts[0];
    const result = resultViewSchema.parse(receipt.result);
    expect(receipt.evidence.every(evidence => verifyEvidence(evidence))).toBe(true);
    expect(receipt.evidence[0]).toMatchObject({ period: q2,
      accessPolicy: { classification: 'restricted', externalModel: 'prohibited', exportAllowedAtRead: true } });
    expect(result.table.rows).toMatchObject([
      { buildingId: cbdBuildingId, cells: { unit: { value: 'CBD-2' }, floorVacantArea: { value: { exact: { numerator: '31', denominator: '100' } } } } },
      { buildingId: cbdBuildingId, cells: { unit: { value: 'CBD-1' }, submarket: { value: 'CBD' }, referenceRent: { value: { numeric: 270.01 } } } },
    ]);
    const cap = await call(name, { maxRent: 230.1, minUnitArea: 0.2, maxUnitArea: 0.2, minFloorVacantArea: 0.3 });
    expect(cap).toMatchObject({ status: 'ok', buildings: [{ buildingId }], table: { rows: [{ buildingId, cells: {
      unit: { value: 'A-2' }, floorVacantArea: { value: { exact: { numerator: '3', denominator: '10' } } },
    } }] } });
    const single = resultViewSchema.parse(receipts[1].result);
    const [unit] = single.table.rows;
    const floorSources = unit.cells.floorVacantArea.sourceIds.map(id => single.sources.find(source => source.id === id));
    expect(floorSources.map(source => [source?.field, source?.rawValue]).sort()).toEqual([['area_sqm', '0.1'], ['area_sqm', '0.2']]);
    expect(single.parameters.floorUnitCounts).toEqual({ [unit.entityId]: 2 });
    expect(unit.cells.referenceRent.sourceIds.map(id => single.sources.find(source => source.id === id))).toMatchObject([
      { entityId: buildingId, field: 'net_effective_rent', period: q2 },
    ]);
    await expect(call(name, { maxRent: 230.0999, minUnitArea: 0.2 })).resolves.toMatchObject({ status: 'no_data' });
    await expect(call(name, { maxRent: 230.1, minFloorVacantArea: 0.30000000000000004 })).resolves.toMatchObject({ status: 'no_data' });
    await expect(call(name, { minUnitArea: 1, maxUnitArea: 0.9 })).resolves.toMatchObject({ status: 'error', code: 'INVALID_INPUT' });
  });

  it('applies office and verification flags, scope, inheritance, sort and map binding', async () => {
    const { call } = vacantFixture();
    const tool = 'search_vacant_units';
    const rows = async (input: Record<string, unknown>) => {
      const output = await call(tool, input);
      if (output.status !== 'ok' || !output.table) throw new Error('Expected vacant units');
      return output.table.rows.map(row => row.cells.unit).map(cell => cell.kind === 'text' ? cell.value : '');
    };
    expect(await rows({ submarkets: ['Financial Street'], districts: ['西城区'], grade: 'a', minUnitArea: 0.1 })).toEqual(['B-1', 'A-2', 'A-1']);
    expect(await rows({ inherit: true, officeOnly: false, sort: 'unitArea', direction: 'asc' }))
      .toEqual(['A-1', 'A-2', 'B-1', 'Lobby', 'Retail', 'Parking']);
    expect(await rows({ inherit: true, includeUnverified: true, reset: ['officeOnly', 'minUnitArea'] }))
      .toEqual(['A-1', 'A-2', 'B-1', 'Unverified', 'Rejected', 'Pending', 'Missing', 'Zero']);
    expect(await rows({ buildingIds: [cbdBuildingId, buildingId], sort: 'sourceDate', direction: 'asc', limit: 2 })).toEqual(['CBD-2', 'CBD-1']);
    expect(await rows({ buildingIds: [buildingId, cbdBuildingId], sort: 'rent', direction: 'desc', limit: 2 })).toEqual(['CBD-2', 'CBD-1']);
    expect(toolSchemas.search_vacant_units.safeParse({ limit: 51 }).success).toBe(false);
    const mapped = toolsFixture([buildingId]);
    await mapped.call(tool, { buildingIds: [cbdBuildingId] });
    expect(mapped.calls.find(call => (call.args.p_plan as { tool?: string } | undefined)?.tool === 'query_stacking_plan')?.args.p_plan)
      .toEqual({ tool: 'query_stacking_plan', buildingIds: [buildingId] });
  });

  it('falls back to the catalog when a formal period is unavailable and refuses unsupported rent caps', async () => {
    const { call, settings, calls } = vacantFixture();
    settings.noFormalPeriods = true;
    const output = await call('search_vacant_units', {});
    expect(output).toMatchObject({ status: 'ok', evidence: [{ period: null }] });
    if (output.status !== 'ok') throw new Error('Expected catalog fallback');
    expect(output.table?.columns.map(column => column.key)).not.toContain('referenceRent');
    expect(calls.find(call => call.name === 'ai_query_snapshot_read')?.args).toMatchObject({ p_periods: [], p_fields: [] });
    await expect(call('search_vacant_units', { maxRent: 250 })).resolves.toMatchObject({ status: 'error', code: 'NO_DATA' });
    settings.deniedFields = ['netEffectiveRent'];
    await expect(call('search_vacant_units', { maxRent: 250 })).resolves.toMatchObject({ status: 'error', code: 'FORBIDDEN' });
  });

  it('prioritizes positive quarterly vacancy before the 20-building limit and retries in five-building batches', async () => {
    const { call, calls, settings, catalogBuildings } = toolsFixture();
    const more = Array.from({ length: 19 }, (_, index) => ({ id: 'bbbbbbbb-bbbb-4bbb-8bbb-' + String(100 + index).padStart(12, '0'),
      name: '合成候选' + index, submarket: 'CBD' }));
    catalogBuildings.push(...more);
    settings.marketValues = id => ({ vacantArea: id === more.at(-1)?.id ? '1' : '0' });
    settings.stackingMaxBuildings = 5;
    const output = await call('search_vacant_units', {});
    expect(output).toMatchObject({ status: 'ok', limitations: expect.arrayContaining([
      '单次跨楼销控检索最多覆盖 20 栋楼宇。本次已核查前 20 栋（共 21 栋获权目录楼宇），其中 20 栋纳入销控检索。如需排查其余楼宇请缩小范围或指定楼宇。',
    ]) });
    const plans = calls.filter(call => call.name === 'ai_business_research_snapshot')
      .map(call => call.args.p_plan as { tool: string; buildingIds: string[] }).filter(plan => plan.tool === 'query_stacking_plan');
    const [initial, ...batches] = plans.map(plan => plan.buildingIds);
    expect(initial).toHaveLength(20);
    expect(initial[0]).toBe(more.at(-1)?.id);
    expect(initial).not.toContain(more.at(-2)?.id);
    expect(batches.map(batch => batch.length)).toEqual([5, 5, 5, 5]);
    expect(batches.flat()).toEqual(initial);
    for (const changed of [{ revision: 'c'.repeat(64) }, { export: false }]) {
      settings.stackingPolicy = ids => ids.includes(initial[0]) ? {} : changed;
      await expect(call('search_vacant_units', {})).resolves.toMatchObject({ status: 'error', code: 'FORBIDDEN' });
    }
  });

  it('intersects catalog and stacking access by bisecting denied batches', async () => {
    const { call, calls, settings } = vacantFixture();
    settings.stackingAuthorizedBuildings = [buildingId];
    const output = await call('search_vacant_units', { submarkets: ['CBD', '金融街'], minUnitArea: 0.1 });
    expect(output).toMatchObject({ status: 'ok', buildings: [{ buildingId }],
      limitations: expect.arrayContaining(['部分目录楼宇未纳入本次销控授权范围。']) });
    expect(JSON.stringify(output)).not.toContain('CBD-1');
    expect(calls.flatMap(({ args }) => {
      const plan = args.p_plan as { tool: string; buildingIds: string[] } | undefined;
      return plan?.tool === 'query_stacking_plan' ? [plan.buildingIds] : [];
    }).slice(0, 3)).toEqual([[buildingId, cbdBuildingId], [buildingId], [cbdBuildingId]]);
    await expect(call('search_vacant_units', { buildingIds: [cbdBuildingId], maxRent: 200 }))
      .resolves.toMatchObject({ status: 'error', code: 'FORBIDDEN' });
  });

  it('backfills authorized buildings in candidate order and caps the number of buildings probed at 40', async () => {
    const { call, calls, settings, catalogBuildings, stackingUnits } = toolsFixture();
    const more = Array.from({ length: 44 }, (_, index) => ({
      id: 'bbbbbbbb-bbbb-4bbb-8bbb-' + String(100 + index).padStart(12, '0'), name: '候选' + index, submarket: 'CBD',
    }));
    catalogBuildings.push(...more);
    const replacement = more[18].id;
    stackingUnits.push({ buildingId: replacement, unit: 'AUTHORIZED-REPLACEMENT', area: '300' });
    settings.stackingAuthorizedBuildings = [buildingId, ...more.map(row => row.id)];
    const output = await call('search_vacant_units', {});
    expect(output).toMatchObject({ status: 'ok', buildings: [{ buildingId: replacement }, { buildingId }],
      limitations: expect.arrayContaining([expect.stringContaining('前 21 栋（共 46 栋获权目录楼宇），其中 20 栋')]) });

    calls.length = 0;
    settings.stackingAuthorizedBuildings = [buildingId];
    await expect(call('search_vacant_units', {})).resolves.toMatchObject({ status: 'ok', buildings: [{ buildingId }],
      limitations: expect.arrayContaining([expect.stringContaining('前 40 栋（共 46 栋获权目录楼宇），其中 1 栋')]) });
    const probedIds = calls.flatMap(({ args }) => {
      const plan = args.p_plan as { tool: string; buildingIds: string[] } | undefined;
      return plan?.tool === 'query_stacking_plan' ? plan.buildingIds : [];
    });
    expect(new Set(probedIds).size).toBe(40);
    expect(probedIds).not.toContain(more[38].id);
  });

  it('merges only identical source dates and keeps undated units independent', async () => {
    const { call, stackingUnits, receipts } = toolsFixture();
    stackingUnits.splice(0, 1,
      { buildingId, unit: 'DIFFERENT-1', area: '300', sourceDate: '2026-10-01' },
      { buildingId, unit: 'DIFFERENT-2', area: '300', sourceDate: '2026-10-02' },
      { buildingId, unit: 'SAME-1', area: '300', floor: '13', sourceDate: '2026-10-01' },
      { buildingId, unit: 'SAME-2', area: '300', floor: '13', sourceDate: '2026-10-01' },
      { buildingId, unit: 'UNDATED-1', area: '350', floor: '13', sourceDate: null },
      { buildingId, unit: 'UNDATED-2', area: '350', floor: '13', sourceDate: null },
    );
    const name = 'search_vacant_units';
    const threshold = await call(name, { minFloorVacantArea: 600, includeUnverified: true });
    expect(threshold).toMatchObject({ status: 'ok', table: { rows: ['SAME-1', 'SAME-2'].map(unit => ({
      cells: { unit: { value: unit }, floorVacantArea: { value: { numeric: 600 }, sourceIds: [expect.any(String), expect.any(String)] } },
    })) }, limitations: expect.arrayContaining([expect.stringContaining('不同日期或缺失来源日期的单元不跨时点合并')]) });
    await call(name, { includeUnverified: true });
    const result = resultViewSchema.parse(receipts[1].result);
    const undated = result.table.rows.filter(row => row.cells.sourceDate.kind === 'unknown');
    expect(undated).toHaveLength(2);
    for (const row of undated) {
      expect(row.cells.floorVacantArea).toMatchObject({ value: { numeric: 350 }, sourceIds: row.cells.unitArea.sourceIds });
      expect(result.parameters.floorUnitCounts).toMatchObject({ [row.entityId]: 1 });
    }
  });

  it('checks unit and floor sources by default and exposes each problem when explicitly included', async () => {
    const { call, stackingUnits, receipts } = toolsFixture();
    stackingUnits.push(
      { buildingId, unit: 'FLOOR-REJECTED', area: '150', floorReview: 'rejected' },
      { buildingId, unit: 'FLOOR-MISSING', area: '160', floorSourceDate: null },
      { buildingId, unit: 'FLOOR-INVALID', area: '170', floorSourceDate: '2026-02-30' },
      { buildingId, unit: 'FLOOR-PENDING', area: '180', floorReview: 'pending_source_date' },
      { buildingId, unit: 'UNIT-MISSING', area: '190', sourceDate: null, verification: 'source_unverified' },
    );
    await expect(call('search_vacant_units', {})).resolves.toMatchObject({ status: 'ok', table: { rows: [
      { cells: { unit: { value: '1201' }, verification: { value: '已核验记录' } } },
    ] } });
    await call('search_vacant_units', { includeUnverified: true });
    const view = resultViewSchema.parse(receipts[1].result);
    expect(view.table.rows.map(row => [row.cells.unit, row.cells.verification].map(cell => cell.kind === 'text' ? cell.value : null)))
      .toEqual([
        ['UNIT-MISSING', '单元未核验 · 单元来源缺日期'], ['FLOOR-PENDING', '楼层来源等待资料日期'],
        ['FLOOR-INVALID', '楼层来源日期无效'], ['FLOOR-MISSING', '楼层来源缺日期'],
        ['FLOOR-REJECTED', '楼层来源审核拒绝'], ['1201', '已核验记录'],
      ]);
    expect(view.sources.map(source => source.field)).toEqual(expect.arrayContaining(['source_as_of', 'review_state']));
  });

  it('reports missing rent in a common quarter separately from a budget exclusion', async () => {
    const { call, settings, receipts } = vacantFixture();
    settings.formalRentPeriods = ids => ids?.length === 1 && ids[0] === buildingId ? [q2] : [q2, q3];
    settings.marketValues = (id, period) => ({ netEffectiveRent: period.quarter === 2
      ? id === buildingId ? '180' : null
      : id === cbdBuildingId ? '220' : null });

    const name = 'search_vacant_units';
    const missingNote = expect.stringContaining('按 2026Q3 正式季度净有效租金初筛，另有 1 栋获权楼宇当季缺少正式租金记录未参与预算筛选，不代表超预算，可指定楼宇单独核查。目录楼宇示例：合成金融大厦。');
    await expect(call(name, { maxRent: 210 })).resolves.toMatchObject({ status: 'no_data', limitations: expect.arrayContaining([missingNote]) });
    await expect(call(name, { maxRent: 230 })).resolves.toMatchObject({ status: 'ok', buildings: [{ buildingId: cbdBuildingId }],
      limitations: expect.arrayContaining([missingNote]) });
    expect(receipts[1].result?.parameters.rentCoverage).toEqual({ missingRentCount: 1, sampleNames: ['合成金融大厦'] });
    await expect(call(name, { buildingIds: [buildingId], maxRent: 210 })).resolves.toMatchObject({ status: 'ok',
      buildings: [{ buildingId }], evidence: [{ period: q2 }] });
  });

  it.each(['open', 'strict'] as const)('delivers authorized rows while withholding unit fields from the %s model', async mode => {
    vi.stubEnv('COLLIERS_AI_DISCLOSURE_MODE', mode);
    const { call, tools, receipts, settings, client, calls, stackingUnits } = vacantFixture();
    stackingUnits.push({ buildingId, unit: 'CONTROLLED-VACANCY', area: '123.45', sourceDate: '2026-08-17' });
    settings.stackingPolicy = () => ({ export: false });
    const name = 'search_vacant_units';
    const input = { buildingIds: [buildingId, cbdBuildingId], minUnitArea: 0.1 };
    const output = await call(name, input);
    expect(output).toMatchObject({ status: 'ok', modelAllowed: false, clientExportable: false, exportableRows: undefined });
    expect(output).toMatchObject({ table: { rows: expect.arrayContaining([expect.objectContaining({ cells: expect.objectContaining({
      unit: { kind: 'text', value: 'CONTROLLED-VACANCY', sourceIds: expect.any(Array) },
      unitArea: { kind: 'number', value: { exact: { numerator: '2469', denominator: '20' }, numeric: 123.45 }, sourceIds: expect.any(Array) },
      sourceDate: { kind: 'text', value: '2026-08-17', sourceIds: expect.any(Array) },
    }) })]) } });
    const model = await tools[name].toModelOutput!({ output, input, toolCallId: name });
    expect(model).toMatchObject({ type: 'json', value: expect.objectContaining({ displayedUnits: expect.any(Number) }) });
    expect(JSON.stringify(model)).not.toMatch(/CONTROLLED-VACANCY|123\.45|2026-08-17/);
    const emptyInput = { ...input, minUnitArea: 9000 };
    const empty = await call(name, emptyInput);
    expect(empty).toMatchObject({ status: 'no_data', modelAllowed: false });
    expect(await tools[name].toModelOutput!({ output: empty, input: emptyInput, toolCallId: name }))
      .toMatchObject({ type: 'json', value: { displayedUnits: 0, matchingBuildings: 0 } });
    const context = { client, actor: identity(), request: requestFor('/refresh') };
    await expect(refreshReceipt(context, receipts[0])).resolves.toMatchObject({ chart: { orientation: 'horizontal' } });
    settings.stackingDenied = true;
    await expect(refreshReceipt(context, receipts[0])).rejects.toThrow('QUERY_DENIED');
    calls.length = 0;
    await expect(call(name, input)).resolves.toMatchObject({ status: 'error', code: 'FORBIDDEN' });
    expect(calls).toEqual([
      { name: 'ai_query_authority', args: expect.objectContaining({ p_actor: buildingId }) },
      { name: 'ai_business_research_snapshot', args: expect.objectContaining({ p_plan: { tool: 'capabilities' } }) },
    ]);
  });
});

describe('native tools use authoritative reads and sign delivered results', () => {
  it.each([
    ['resolve_entities', { name: 'Synthetic Tower', kind: 'building' }, 'entities'],
    ['search_buildings', { period: q2, minArea: 1000, maxRent: 250, districts: ['西城区'], grade: 'a' }, 'buildings'],
    ['get_building_profile', { building_id: buildingId }, 'query_building_dossier'],
    ['rank_buildings', { period: q2, field: 'netEffectiveRent' }, 'ranking'],
    ['query_market_metrics', { period: q2, submarkets: ['CBD', 'Financial Street'] }, 'grouped_quarters'],
    ['query_market_trend', { start: q2, end: q3 }, 'quarter_trend'],
    ['check_period_coverage', { period: q3 }, null],
    ['query_transaction_summary', { ...lease, groupBy: 'industry' }, 'lease-research'],
    ['query_transaction_records', lease, 'lease-research'],
    ['query_inventory', { building_id: buildingId }, 'query_stacking_plan'],
    ['query_floor_info', { building_id: buildingId }, 'query_stacking_plan'],
    ['get_building_assets', { building_id: buildingId }, 'building-assets'],
  ] as const)('%s produces verifiable evidence', async (name, input, table) => {
    const { call, receipts, tools } = toolsFixture();
    const output = await call(name, input);
    const transaction = name === 'query_transaction_records' || name === 'query_transaction_summary';
    const controlled = ['get_building_assets', 'query_inventory'].includes(name);
    expect(output).toMatchObject({ status: 'ok', modelAllowed: !transaction && !controlled && name !== 'query_floor_info' });
    expect(await tools[name]!.toModelOutput!({ input, output, toolCallId: name })).toMatchObject({
      type: controlled ? 'text' : 'json', value: transaction ? { summary: { count: 11, areaSqm: 10450 } }
        : name === 'query_floor_info' ? { floorCount: expect.any(Number), registeredUnits: expect.any(Number) }
        : controlled ? expect.stringContaining('不推断明细')
        : { status: 'ok', ...(table ? { table: { rows: expect.any(Array) } } : { coverage: expect.anything() }) },
    });
    expect(receipts).toHaveLength(1);
    expect(receipts[0].evidence.every(evidence => verifyEvidence(evidence))).toBe(true);
    expect(output).toMatchObject({ evidence: [expect.objectContaining({ digest: receipts[0].evidence[0].digest }),
      ...('evidence' in output && output.evidence && output.evidence.length > 1 ? [expect.anything()] : [])] });
    if (table) expect(receipts[0].result?.table.id).toBe(table);
  });

  it('filters by period and office category before ranking H1 deals, and retains the authorized private fields', async () => {
    const { call, receipts, tools } = toolsFixture();
    const output = await call('query_transaction_records', lease);
    const result = receipts[0].result!;
    expect(result.table.rows).toHaveLength(10);
    expect(result.table.rows[0].cells).toMatchObject({ tenant: { value: '合成租户2' }, building: { value: '合成金融大厦' },
      area: { value: { numeric: 1200 } }, period: { value: '2026-06-12' }, leaseType: { value: '新租' } });
    expect(result.table.rows.at(-1)?.cells.area).toMatchObject({ value: { numeric: 750 } });
    const projected = await tools.query_transaction_records.toModelOutput!({ output, input: lease, toolCallId: 'lease' });
    expect(projected).toMatchObject({ type: 'json', value: { summary: { count: 11, areaSqm: 10450,
      industries: [{ label: '金融', count: 11, share: 1 }], submarkets: [{ label: '金融街', count: 11 }] } } });
    expect(JSON.stringify(projected)).not.toMatch(/合成租户|请看下表|entityId/);
  });

  it('caps the model table at 50 rows and clips long cells without changing the UI table', async () => {
    const { call, tools } = toolsFixture();
    const input = { buildingIds: [buildingId], field: 'height' };
    const output = await call('rank_buildings', input);
    if (!output.table) throw new Error('Expected a building ranking table');
    const note = 'a'.repeat(500);
    const seed = output.table.rows[0];
    const rows = Array.from({ length: 51 }, () => ({ ...seed, cells: { ...seed.cells, note: { kind: 'text' as const, value: note, sourceIds: [] } } }));
    const model = await tools.rank_buildings.toModelOutput!({ input, output: { ...output, table: { ...output.table, rows } }, toolCallId: 'rank_buildings' });
    expect(model).toMatchObject({ type: 'json', value: { table: { rows: Array(50).fill(expect.objectContaining({
      cells: expect.objectContaining({ note: note.slice(0, 400) }),
    })), total: 51 } } });
  });

  it('delivers the authorized materials directory to the interface without sending document names or IDs', async () => {
    const { call, tools, knowledge, receipts } = toolsFixture();
    const input = { building_id: buildingId };
    const output = await call('get_building_assets', input);
    const title = '合成楼书';
    const { documentId } = knowledge.passages[0];
    expect(JSON.stringify(output)).toContain(title);
    expect(receipts[0].evidence[0].accessPolicy).toMatchObject({ externalModel: 'prohibited' });
    const model = JSON.stringify(await tools.get_building_assets.toModelOutput!({ input, output, toolCallId: 'get_building_assets' }));
    expect(model).not.toContain(title);
    expect(model).not.toContain(documentId);
  });

  it('keeps sample coverage and gap-aware chart data explicit', async () => {
    const { call } = toolsFixture();
    await expect(call('check_period_coverage', { period: q3 })).resolves.toMatchObject({
      coverage: { formalStatus: 'insufficient_coverage', formalBuildings: 2, comparability: 'unverified' },
    });
    await expect(call('query_market_trend', { start: q2, end: q3 })).resolves.toMatchObject({
      chart: { kind: 'line', connectNulls: false },
    });
  });

  it('returns the same gap-aware rent line chart for the map trend shortcut', async () => {
    const { call, tools } = toolsFixture([buildingId], 'rent_trend');
    const output = await call('query_map_selection', {});
    expect(output).toMatchObject({
      status: 'ok', modelAllowed: true, buildings: [{ buildingId, name: null }],
      chart: { kind: 'line', yUnit: 'CNY/m2/month', connectNulls: false, points: Array(4).fill(expect.anything()) },
    });
    expect(await tools.query_map_selection!.toModelOutput!({ input: {}, output, toolCallId: 'query_map_selection' })).toMatchObject({
      type: 'json', value: { table: { rows: expect.any(Array) } },
    });
  });

  it('explains insufficient map trend samples while retaining the result table', async () => {
    const { call, settings } = toolsFixture([buildingId], 'rent_trend');
    settings.singleMetricPeriod = true;
    await expect(call('query_map_selection', {})).resolves.toMatchObject({
      status: 'ok', table: { id: 'quarter_trend' }, chart: undefined,
      chartUnavailable: '可用正式季度不足，无法绘制可比折线。',
    });
  });

  it('explains that the map peers shortcut includes the selected building', async () => {
    const { call, receipts } = toolsFixture([buildingId], 'peers');
    const limitation = '同子市场目录包含当前项目，不以名称排除或合并楼座。';
    await expect(call('query_map_selection', {})).resolves.toMatchObject({
      status: 'ok', table: { rows: [expect.objectContaining({ entityId: buildingId })] },
      limitations: expect.arrayContaining([limitation]),
    });
    expect(receipts[0].result?.limitations).toContain(limitation);
  });

  it('inherits untouched business state and lets an explicit market or grade override it', async () => {
    const { call, receipts } = toolsFixture();
    await call('query_market_metrics', { period: q2, metric: 'vacancy', submarkets: ['CBD'] });
    await call('query_market_metrics', { inherit: true, submarkets: ['金融街'], grade: 'a' });
    expect(receipts[1].input).toEqual({ period: q2, metric: 'vacancy', submarkets: ['金融街'], grade: 'a' });
    expect(inheritBusinessState('query_market_trend', { inherit: true, start: q2, end: q3 }, {
      tool: 'query_market_metrics', input: receipts[1].input,
    })).toEqual({ start: q2, end: q3, metric: 'vacancy', submarkets: ['金融街'], grade: 'a' });
  });

  it('returns structured permission failures and does not query names under a summary-only grant', async () => {
    const { call, settings, client, receipts } = toolsFixture();
    settings.detail = false;
    await expect(call('query_transaction_records', lease)).resolves.toMatchObject({ status: 'error', code: 'FORBIDDEN', evidence: [expect.anything()] });
    expect(client.from).not.toHaveBeenCalled();
    expect(receipts).toHaveLength(0);
  });
});

describe('AI comparison charts and building handoffs', () => {
  it('keeps rank order and uses the actual ranking metric', async () => {
    const { call } = toolsFixture();
    const output = await call('rank_buildings', { period: q2, field: 'netEffectiveRent' });
    expect(output).toMatchObject({ status: 'ok', chart: { kind: 'bar', orientation: 'horizontal',
      request: { field: 'netEffectiveRent' }, renderedCount: 2 } });
    if (!('chart' in output)) throw new Error('Missing chart');
    expect(output.chart?.points.map(point => point.yCell.entityId)).toEqual(output.table?.rows.map(row => row.entityId));
    expect(output.buildings?.map(building => building.buildingId)).toEqual(output.table?.rows.map(row => row.entityId));
    await expect(call('rank_buildings', { field: 'height', buildingIds: [buildingId] }))
      .resolves.toMatchObject({ status: 'ok', chart: undefined, buildings: [{ buildingId, name: '合成金融大厦' }] });
  });

  it.each([['rent'], ['vacancy', 'rent']] as const)('charts the primary market metric (%s)', async (...metrics) => {
    const { call } = toolsFixture();
    const output = await call('query_market_metrics', { period: q2, metrics, submarkets: ['CBD', 'Financial Street'] });
    expect(output).toMatchObject({ status: 'ok', buildings: undefined, chart: {
      kind: 'bar', orientation: 'vertical', renderedCount: 2, yUnit: metrics[0] === 'vacancy' ? 'ratio' : 'CNY/m2/month',
      points: Array(2).fill(expect.objectContaining({ y: metrics[0] === 'vacancy' ? 12 : 230 })),
    } });
    if (metrics.length > 1 && 'charts' in output) {
      expect(output.charts).toHaveLength(2);
      expect(output.charts?.map(item => item.yUnit)).toEqual(['ratio', 'CNY/m2/month']);
    }
  });

  it('keeps a submarket without a rent sample on the bar chart axis', async () => {
    const { call, settings } = toolsFixture();
    settings.missingCbdRent = true;
    await expect(call('query_market_metrics', { period: q2, metric: 'rent', submarkets: ['CBD', 'Financial Street'] }))
      .resolves.toMatchObject({ status: 'ok', chart: { kind: 'bar', renderedCount: 1, unknownCount: 1, points: expect.arrayContaining([
        expect.objectContaining({ label: 'CBD', y: null, state: 'unknown' }),
        expect.objectContaining({ label: '金融街', y: 230, state: 'valid' }),
      ]) } });
  });

  it('charts grouped lease area without treating group identifiers as buildings', async () => {
    const { call } = toolsFixture();
    const output = await call('query_transaction_summary', { ...lease, groupBy: 'area_band' });
    expect(output).toMatchObject({ status: 'ok', buildings: undefined, chart: {
      kind: 'bar', orientation: 'horizontal', request: { field: 'area' }, renderedCount: 2,
      points: [expect.objectContaining({ label: '1,000–<3,000 ㎡' }), expect.objectContaining({ label: '500–<1,000 ㎡' })],
    } });
    await expect(call('query_transaction_summary', { ...lease, groupBy: 'industry' }))
      .resolves.toMatchObject({ status: 'ok', chart: undefined });
    await expect(call('query_transaction_summary', { ...lease, to: '2026-09-30', groupBy: 'quarter' }))
      .resolves.toMatchObject({ status: 'ok', chart: { kind: 'bar', orientation: 'vertical', title: '各季度租赁成交面积', request: { field: 'area' } } });
  });

  it('projects only building identities from profile, search and resolution', async () => {
    const { call } = toolsFixture();
    const buildings = [{ buildingId, name: '合成金融大厦' }];
    await expect(call('get_building_profile', { building_id: buildingId })).resolves.toMatchObject({ buildings });
    await expect(call('search_buildings', { submarkets: ['金融街'] })).resolves.toMatchObject({ buildings });
    await expect(call('resolve_entities', { name: 'Synthetic Tower', kind: 'building' })).resolves.toMatchObject({ buildings });
    await expect(call('resolve_entities', { name: '金融街', kind: 'submarket' })).resolves.toMatchObject({ buildings: undefined });
  });

  it.each(['望京', '望京商圈', '酒仙桥片区', '望酒', '望酒片区', 'ＷＡＮＧＪＩＮＧ'])('resolves %s to the canonical Wangjing market', async name => {
    const { call, catalogBuildings, receipts } = toolsFixture();
    catalogBuildings.push({ id: viewerId, name: '合成望京楼宇', submarket: '望京-酒仙桥' });
    await expect(call('resolve_entities', { name, kind: 'submarket' })).resolves.toMatchObject({
      status: 'ok', table: { rows: [{ entityId: '望京-酒仙桥', cells: { name: { value: '望京-酒仙桥' } } }] },
    });
    expect(receipts[0].result?.parameters.resolution).toBe('exact');
  });

  it('resolves a unique scoped building short name and retains ambiguity across candidates', async () => {
    const { call, catalogBuildings, receipts } = toolsFixture();
    const cbdId = randomUUID(), wangjingId = randomUUID();
    catalogBuildings.push({ id: cbdId, name: '合成校准中心', submarket: 'CBD' });
    const resolve = (name: string, submarket?: string) => call('resolve_entities', { name, kind: 'building', submarket });
    await expect(resolve('合成校准')).resolves.toMatchObject({
      buildings: [{ buildingId: cbdId, name: '合成校准中心' }], limitations: [],
    });
    await resolve('校准');
    catalogBuildings.push({ id: wangjingId, name: '合成校准大厦', submarket: '望京-酒仙桥' });
    const ambiguous = await resolve('合成校准');
    expect(ambiguous.buildings?.map(({ buildingId }) => buildingId)).toEqual(expect.arrayContaining([cbdId, wangjingId]));
    await expect(resolve('合成校准', '望酒')).resolves.toMatchObject({
      buildings: [{ buildingId: wangjingId, name: '合成校准大厦' }], limitations: [],
    });
    expect(receipts.map(receipt => receipt.result?.parameters.resolution)).toEqual(['short_name', 'candidate', 'candidate', 'short_name']);
  });

  it('deduplicates real submarkets and returns multiple candidates only for ambiguous substrings', async () => {
    const { call, catalogBuildings, receipts } = toolsFixture();
    catalogBuildings.push({ id: viewerId, name: '合成通惠河楼宇', submarket: '通惠河传媒走廊' },
      { id: randomUUID(), name: '另一栋通惠河楼宇', submarket: '通惠河传媒走廊' },
      { id: randomUUID(), name: '合成通州楼宇', submarket: '通州' });
    const resolve = (name: string) => call('resolve_entities', { name, kind: 'submarket' });
    expect((await resolve('传媒板块')).table?.rows.map(row => row.entityId)).toEqual(['通惠河传媒走廊']);
    expect((await resolve('通')).table?.rows.map(row => row.entityId)).toEqual(['通州', '通惠河传媒走廊']);
    await expect(resolve('无对应的商圈')).resolves.toMatchObject({ status: 'no_data' });
    expect(receipts.map(receipt => receipt.result?.parameters.resolution)).toEqual(['exact', 'candidate', 'missing']);
  });
});

describe('site research tools', () => {
  it.each([
    ['望京酒仙桥', '望京-酒仙桥'], ['jiuxianqiao', '望京-酒仙桥'], ['望酒', '望京-酒仙桥'], ['国贸商圈', 'CBD'], ['cbD', 'CBD'],
    ['东城商务区', '东城商务区'], ['东城区', '东城区'], ['东城区域', '东城商务区'], ['东二环', '东城商务区'], ['东直门', '东城商务区'], ['丽泽金融商务区', '丽泽'],
    ['奥运村板块', '亚奥'], ['北京经开区片区', '亦庄'], ['运河商务区', '通州'], ['丰科区域', '丰台科技园'],
  ])('canonicalizes %s as %s', (name, market) => {
    expect(canonicalBusinessSubmarket(name)).toBe(market);
  });

  it('signs a single joined multi-metric result for the latest shared formal quarter', async () => {
    const { call, calls, receipts, settings } = toolsFixture();
    settings.singleMetricPeriod = true;
    settings.coverageCounts = { rent: 2, vacancy: 1, combined: 0 };
    const output = await call('query_market_metrics', { metrics: ['rent', 'vacancy', 'rent'], metric: 'totalArea' });
    expect(output).toMatchObject({ status: 'ok', context: { metric: '净有效租金、空置率' }, limitations: expect.arrayContaining([
      expect.stringContaining('净有效租金正式样本 2 / 36 栋'), expect.stringContaining('空置率正式样本 1 / 36 栋'),
    ]) });
    expect(calls.filter(read => read.name === 'ai_query_quarterly_coverage').map(read => read.args.p_fields)).toEqual([
      ['netEffectiveRent', 'totalArea'], ['totalArea', 'vacantArea'],
    ]);
    expect(calls.filter(read => read.name === 'ai_query_snapshot_read').map(read => read.args)).toEqual([
      expect.objectContaining({ p_periods: [q2], p_fields: ['netEffectiveRent', 'totalArea', 'vacantArea'] }),
    ]);
    const availability = calls.filter(read => read.name === 'ai_query_available_periods').map(read => read.args.p_fields);
    expect(availability).toEqual(expect.arrayContaining([['netEffectiveRent', 'totalArea'], ['totalArea', 'vacantArea']]));
    const { result, evidence } = receipts[0];
    expect(result?.parameters.metrics).toEqual(['rent', 'vacancy']);
    expect(result?.parameters.coverageByMetric).toMatchObject({ rent: { period: q2, formalBuildings: 2 }, vacancy: { period: q2, formalBuildings: 1 } });
    expect(result?.table.rows).toHaveLength(1);
    expect(result?.table.rows[0].cells).toMatchObject({ value: { value: { numeric: 230 } }, vacancy_value: { value: { numeric: 0.12 } } });
    expect(evidence.map(item => item.sourceType)).toEqual(['authoritative-query', 'quarterly-source-coverage', 'quarterly-source-coverage']);
    expect(evidence.every(item => verifyEvidence(item))).toBe(true);
    await call('query_market_metrics', { inherit: true, submarkets: ['Financial Street'] });
    await call('query_market_metrics', { inherit: true, metric: 'totalArea' });
    expect(receipts[1].input).toEqual({ period: q2, metrics: ['rent', 'vacancy'], submarkets: ['Financial Street'] });
    expect(receipts[2].input).toEqual({ period: q2, metric: 'totalArea', submarkets: ['Financial Street'] });
  });

  it('asks the model for each inherited trend metric without silently selecting a default', async () => {
    const { call, calls, receipts, tools } = toolsFixture();
    await call('query_market_metrics', { metrics: ['rent', 'vacancy'], submarkets: ['CBD'], period: q2 });
    const input = { inherit: true, start: q2, end: q3 };
    const readCount = calls.length;
    const output = await call('query_market_trend', input);
    expect(output).toMatchObject({ status: 'clarification', reason: 'multiple_trend_metrics', detail: ['rent', 'vacancy'] });
    expect(calls).toHaveLength(readCount);
    expect(await tools.query_market_trend.toModelOutput!({ input, output, toolCallId: 'trend' })).toMatchObject({
      type: 'text', value: expect.stringContaining('净有效租金、空置率'),
    });
    for (const metric of ['rent', 'vacancy']) {
      await expect(call('query_market_trend', { ...input, metric })).resolves.toMatchObject({ status: 'ok' });
      expect(receipts.at(-1)?.input).toEqual({ metric, start: q2, end: q3, submarkets: ['CBD'] });
    }
  });

  it.each([
    { submarkets: undefined, kind: 'line', renderedCount: 2 },
    { submarkets: ['CBD', '金融街'], kind: 'faceted_line', renderedCount: 4 },
  ])('falls back to per-period samples when the initial quarter is empty ($kind)', async ({ submarkets, kind, renderedCount }) => {
    const { call, calls, receipts, settings } = toolsFixture();
    settings.missingMetricPeriod = q1;
    const limitation = '所选区间存在无样本早期季度，跨期配对交集为空，已改按各期有效样本展示并请留意跨期样本结构变化';
    const input = { start: q1, end: q3, submarkets };
    const output = await call('query_market_trend', input);
    expect(output).toMatchObject({ status: 'ok', chartUnavailable: undefined, limitations: expect.arrayContaining([limitation]),
      chart: { kind, renderedCount, limitations: expect.arrayContaining([limitation]), connectNulls: false, points: expect.arrayContaining([
        expect.objectContaining({ label: '2026-Q1', y: null, state: 'unknown' }),
        expect.objectContaining({ label: '2026-Q2', y: 230, state: 'valid' }),
        expect.objectContaining({ label: '2026-Q3', y: 230, state: 'valid' }),
      ]) } });
    expect(receipts[0].result?.parameters).toMatchObject({ mode: 'per_period', start: q1, end: q3 });
    expect(receipts[0].evidence[0].quality).toMatchObject({ limitations: expect.arrayContaining([limitation]) });
    expect(verifyEvidence(receipts[0].evidence[0])).toBe(true);
    expect(calls.filter(({ name }) => name === 'ai_query_snapshot_read')).toHaveLength(2);

    await expect(call('query_market_trend', { ...input, mode: 'paired' })).resolves.toMatchObject({
      status: 'ok', chart: undefined, chartUnavailable: '可用正式季度不足，无法绘制可比折线。',
    });
    expect(receipts[1].result?.parameters.mode).toBe('paired');
    expect(receipts[1].result?.limitations).not.toContain(limitation);
    expect(calls.filter(({ name }) => name === 'ai_query_snapshot_read')).toHaveLength(3);
  });

  it('compares the map-selected buildings in order with one dossier and one quarter table', async () => {
    const { call, calls, receipts, client, tools } = toolsFixture([cbdBuildingId, buildingId]);
    expect(toolSchemas.compare_buildings.safeParse({ building_ids: [buildingId, buildingId] }).success).toBe(false);
    const output = await call('compare_buildings', { building_ids: [viewerId, buildingId], fields: ['height'] });
    expect(output).toMatchObject({ status: 'ok', context: { scope: '所选 2 栋楼宇' }, table: { id: 'compare_buildings' },
      buildings: [{ buildingId: cbdBuildingId, name: '合成 CBD 楼宇' }, { buildingId, name: '合成金融大厦' }],
      chart: { kind: 'bar', orientation: 'horizontal', request: { field: 'netEffectiveRent' }, renderedCount: 2 },
    });
    if ('charts' in output) {
      expect(output.charts?.map(item => item.request.kind === 'bar' ? item.request.field : undefined)).toEqual(
        expect.arrayContaining(['netEffectiveRent', 'vacancy', 'height']),
      );
    }
    const receipt = receipts[0];
    expect(receipt.input.building_ids).toEqual([cbdBuildingId, buildingId]);
    const table = resultViewSchema.parse(receipt.result).table;
    expect(table.rows.map(row => row.entityId)).toEqual([cbdBuildingId, buildingId]);
    expect(table.rows[0].cells).toMatchObject({ name: { value: '合成 CBD 楼宇' }, submarket: { value: 'CBD' }, grade: { value: 'A' },
      height: { value: { numeric: 210 } }, netEffectiveRent: { value: { numeric: 230 } },
      totalArea: { value: { numeric: 10000 } }, vacantArea: { value: { numeric: 1200 } }, vacancy: { value: { numeric: 0.12 } } });
    expect(receipt.evidence).toHaveLength(3);
    expect(receipt.evidence.every(item => verifyEvidence(item))).toBe(true);
    expect(calls.filter(read => read.name === 'ai_query_snapshot_read')).toHaveLength(1);
    expect(await tools.compare_buildings.toModelOutput!({ input: { fields: ['height'] }, output, toolCallId: 'compare' }))
      .toMatchObject({ type: 'json', value: { status: 'ok', table: { rows: expect.arrayContaining([expect.objectContaining({ entityId: cbdBuildingId })]) } } });
    await expect(refreshReceipt({ actor: identity(), client, request: requestFor('/export') }, receipt, true))
      .resolves.toMatchObject({ result: { table } });
  });

  it('uses the default comparison columns and retains unknown fields', async () => {
    const { call, receipts } = toolsFixture();
    await expect(call('compare_buildings', { building_ids: [buildingId, cbdBuildingId], period: q2 })).resolves.toMatchObject({ status: 'ok' });
    const table = resultViewSchema.parse(receipts[0].result).table;
    expect(table.rows[0].cells).toMatchObject({ height: { value: { numeric: 210 } },
      metro: { kind: 'unknown', state: 'missing' }, hvac: { kind: 'unknown', state: 'missing' } });
  });

  it('uses a comparable dossier metric when quarterly rent is missing', async () => {
    const { call, settings } = toolsFixture();
    settings.singleMetricPeriod = true;
    await expect(call('compare_buildings', { building_ids: [buildingId, cbdBuildingId], period: q3, fields: ['height'] }))
      .resolves.toMatchObject({ status: 'ok', chart: { kind: 'bar', orientation: 'horizontal', request: { field: 'height' } } });
  });

  it('compares every requested quarter in one bound snapshot and leaves gaps unknown', async () => {
    const { call, receipts, calls, settings, client } = toolsFixture([buildingId, cbdBuildingId]);
    const q4 = { year: 2026, quarter: 4 };
    settings.missingMetricPeriod = q3;
    settings.marketValues = (id, period) => period.quarter === 4
      ? id === buildingId ? { netEffectiveRent: '207', vacantArea: '1300' } : { totalArea: null }
      : {};
    const output = await call('compare_buildings', { start: q2, end: q4, building_ids: [viewerId, buildingId] });
    expect(output).toMatchObject({
      status: 'ok',
      table: { id: 'compare_buildings' },
      chart: { kind: 'faceted_line', yUnit: 'CNY/m2/month', connectNulls: false },
    });
    if ('charts' in output) {
      expect(output.charts).toHaveLength(2);
      expect(output.charts?.map(item => item.yUnit)).toEqual(['CNY/m2/month', 'ratio']);
    }
    const receipt = receipts[0];
    const table = resultViewSchema.parse(receipt.result).table;
    expect(table.rows.map(row => row.entityId)).toEqual([buildingId, cbdBuildingId]);
    expect(table.rows[0].cells).toMatchObject({
      '2026-Q2/rent': { value: { numeric: 230 } }, '2026-Q2/vacancy': { value: { numeric: 0.12 } },
      '2026-Q3/rent': { kind: 'unknown', state: 'missing' }, '2026-Q3/vacancy': { kind: 'unknown', state: 'missing' },
      '2026-Q4/rent': { value: { numeric: 207 } }, '2026-Q4/vacancy': { value: { numeric: 0.13 } },
      rentChange: { value: { numeric: -0.1 } }, vacancyChange: { value: { numeric: 1 } },
    });
    expect(table.rows[1].cells).toMatchObject({ rentChange: { kind: 'unknown' }, vacancyChange: { kind: 'unknown' } });
    expect(receipt.evidence[0].period).toEqual([q2, q3, q4]);
    expect(calls.filter(call => call.name === 'ai_query_snapshot_read').map(call => call.args)).toEqual([
      expect.objectContaining({ p_building_ids: [buildingId, cbdBuildingId], p_periods: [q2, q3, q4] }),
    ]);
    await expect(refreshReceipt({ actor: identity(), client, request: requestFor('/export') }, receipt, true))
      .resolves.toMatchObject({ result: { table } });
    const nonContiguous = await call('compare_buildings', { periods: [q4, q2] });
    expect(nonContiguous).toMatchObject({ status: 'ok', chart: { kind: 'faceted_line', connectNulls: false } });
    if ('chart' in nonContiguous && nonContiguous.chart?.facets) {
      expect(nonContiguous.chart.facets[0].points.map(p => [p.x, p.state])).toEqual([
        ['2026-Q2', 'valid'], ['2026-Q3', 'unknown'], ['2026-Q4', 'valid'],
      ]);
    }
    expect(receipts[1].evidence[0].period).toEqual([q2, q4]);
    for (const input of [{ period: q2, periods: [q2, q4] }, { periods: [q2, q2] }, { start: q1, end: { year: 2028, quarter: 1 } }]) {
      await expect(call('compare_buildings', input)).resolves.toMatchObject({ code: 'INVALID_INPUT' });
    }
    settings.authorizedBuildings = [buildingId];
    calls.length = 0;
    await expect(call('compare_buildings', { periods: [q2, q4] })).resolves.toMatchObject({ code: 'FORBIDDEN' });
    expect(calls.some(call => call.name === 'ai_query_snapshot_read')).toBe(false);
  });

  it('interpolates Type 7 including P90 and keeps the target and outliers separate from the sample scope', async () => {
    const { call, settings, receipts, catalogBuildings, tools } = toolsFixture();
    const high = 'aaaaaaaa-aaaa-4aaa-8aaa-000000000070';
    const middle = 'aaaaaaaa-aaaa-4aaa-8aaa-000000000071';
    const missing = 'aaaaaaaa-aaaa-4aaa-8aaa-000000000072';
    for (const [id, name] of [[high, '高租金'], [middle, '梯队楼宇'], [missing, '缺项楼宇']]) catalogBuildings.push({ id, name, submarket: 'CBD' });
    settings.marketValues = id => ({ netEffectiveRent: ({ [high]: '1000', [middle]: '300', [cbdBuildingId]: '200', [buildingId]: '100',
      [missing]: null })[id] });
    catalogBuildings[0] = { ...catalogBuildings[0], submarket: 'CBD' };
    const input = { submarkets: ['国贸'], grade: 'a', period: q2, metric: 'rent', building_id: middle };
    const output = await call('query_building_distribution', input);
    expect(output).toMatchObject({ status: 'ok', chart: { kind: 'histogram', yUnit: 'building_count', distribution: { validCount: 4 } } });
    const primary = receipts[0].result!;
    const table = resultViewSchema.parse({ ...primary, table: primary.parameters.conversationSummary }).table;
    expect(table.rows.slice(0, 4).map(row => row.cells.value)).toEqual([175, 250, 475, 790]
      .map(numeric => expect.objectContaining({ value: expect.objectContaining({ numeric }) })));
    expect(table.rows[0].cells.detail).toMatchObject({ value: '有效样本 4 / 5 栋' });
    expect(table.rows.slice(4).map(row => row.cells.detail)).toMatchObject([{ value: 'P50–P75' }, { value: '高于P90 · IQR离群' }]);
    expect(verifyEvidence(receipts[0].evidence[0])).toBe(true);
    const modelOutput = await tools.query_building_distribution.toModelOutput!({ input, output, toolCallId: 'distribution' });
    expect(JSON.stringify(modelOutput)).toContain('IQR离群');
    expect((await buildXlsx(primary)).byteLength).toBeGreaterThan(0);
    await expect(call('query_building_distribution', { ...input, grade: 'b' })).resolves.toMatchObject({ code: 'NO_DATA' });
    settings.missingMetricPeriod = q2;
    await call('query_building_distribution', { ...input, building_id: missing });
    const empty = receipts.at(-1)!.result!;
    expect(resultViewSchema.parse({ ...empty, table: empty.parameters.conversationSummary }).table.rows[3].cells.value)
      .toMatchObject({ kind: 'unknown', state: 'missing' });
    settings.deniedFields = ['totalArea'];
    await expect(call('query_building_distribution', input)).resolves.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('uses the joint same-quarter sample for Pearson and labels both kinds of rent-vacancy divergence', async () => {
    const { call, settings, receipts, catalogBuildings } = toolsFixture();
    const middle = 'aaaaaaaa-aaaa-4aaa-8aaa-000000000073';
    const rentOnly = 'aaaaaaaa-aaaa-4aaa-8aaa-000000000074';
    for (const [id, name] of [[middle, '中位楼宇'], [rentOnly, '仅租金楼宇']]) catalogBuildings.push({ id, name, submarket: 'CBD' });
    catalogBuildings[0] = { ...catalogBuildings[0], submarket: 'CBD' };
    settings.marketValues = id => ({ netEffectiveRent: ({ [buildingId]: '100', [middle]: '200', [cbdBuildingId]: '300', [rentOnly]: '900' })[id],
      vacantArea: ({ [buildingId]: '0', [middle]: '1000', [cbdBuildingId]: '2000', [rentOnly]: null })[id] });
    const input = { submarkets: ['CBD'], grade: 'a', period: q2 };
    await expect(call('query_rent_vacancy_relationship', input)).resolves.toMatchObject({
      status: 'ok',
      chart: { kind: 'scatter', xUnit: 'CNY/m2/month', yUnit: 'ratio', renderedCount: 3 },
    });
    expect(receipts[0].result?.analysis).toMatchObject({ coverage: { jointValid: 3, rentValid: 4, vacancyValid: 3 },
      correlation: { value: 1 } });
    const primary = receipts[0].result!;
    expect(resultViewSchema.parse({ ...primary, table: primary.parameters.conversationSummary }).table.rows.slice(5).map(row => row.cells.joint)).toMatchObject([
      { value: '低租金、低空置' }, { value: '高租金、高空置' },
    ]);
    settings.authorizedBuildings = [buildingId, cbdBuildingId];
    await call('query_rent_vacancy_relationship', input);
    expect(receipts[1].result?.analysis).toMatchObject({ coverage: { jointValid: 2 }, correlation: { value: null } });
    settings.authorizedBuildings = [];
    await expect(call('query_rent_vacancy_relationship', { submarkets: ['CBD'], period: q3 })).resolves.toMatchObject({ status: 'no_data' });
    settings.authorizedBuildings = [buildingId, cbdBuildingId];
    settings.deniedFields = ['vacantArea'];
    await expect(call('query_rent_vacancy_relationship', input)).resolves.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('limits expiry leads to the verified actor, keeps sources, and links only eligible local alternatives', async () => {
    const local = 'aaaaaaaa-aaaa-4aaa-8aaa-000000000075';
    const small = 'aaaaaaaa-aaaa-4aaa-8aaa-000000000076';
    const secret = 'aaaaaaaa-aaaa-4aaa-8aaa-000000000077';
    const db = toolsFixture();
    const { call, tools, settings, receipts, calls, catalogBuildings, client } = db;
    const input = { submarkets: ['Financial Street'], industries: ['金融'], minArea: 800, maxArea: 1200, months: 3, includeAlternatives: true };
    settings.leaseOff = true;
    await expect(call('query_lease_expiry_leads', input)).resolves.toMatchObject({ code: 'FORBIDDEN' });
    expect(calls.some(call => call.name === 'ai_lease_expiry_leads')).toBe(false);
    settings.leaseOff = false;
    settings.detail = false;
    await expect(call('query_lease_expiry_leads', input)).resolves.toMatchObject({ code: 'FORBIDDEN' });
    expect(receipts).toHaveLength(0);
    settings.detail = true;
    await expect(call('query_lease_expiry_leads', input)).resolves.toMatchObject({ status: 'no_data' });
    for (const [id, name] of [[local, '同区获权楼'], [small, '空置过小楼'], [secret, '未获权楼']]) catalogBuildings.push({ id, name, submarket: '金融街' });
    settings.authorizedBuildings = [buildingId, cbdBuildingId, local, small];
    settings.marketValues = id => ({ vacantArea: id === small ? '300' : '1500' });
    settings.expiryItems = [{ sourceKind: 'live', sourceId: viewerId, fingerprint: 'b'.repeat(64), tenant: '获权租户', building: '合成金融大厦',
      buildingId, submarket: '金融街', industry: '金融', area: '1000', expiryStart: '2026-12-30', expiryEnd: '2027-01-20',
      sourceDate: '2025-11-01', sourceFile: '成交台账', sourceSheet: '记录', sourceRow: 8 }];
    const output = await call('query_lease_expiry_leads', input);
    const receipt = receipts.at(-1)!;
    expect(output).toMatchObject({ status: 'ok', modelAllowed: false, exportableRows: undefined });
    expect(receipt.evidence[0].accessPolicy).toMatchObject({ classification: 'restricted', exportAllowedAtRead: false });
    expect(output).toMatchObject({
      leaseExpirySummary: { total: 1, truncated: false, disclosedAreaSqm: null, priorityCount: null, peakMonth: null,
        submarkets: [], industries: [], followUps: [] }, charts: [], echarts: [], table: undefined,
    });
    if (output.status !== 'ok') throw new Error('Missing fixture result');
    expect(JSON.stringify([output.leaseExpirySummary, output.charts])).not.toContain('获权租户');
    await expect(tools.query_lease_expiry_leads.toModelOutput!({ input, output: { ...output, modelAllowed: true }, toolCallId: 'expiry' }))
      .resolves.toMatchObject({ type: 'json', value: { total: 1, truncated: false, message: expect.any(String) } });
    const result = resultViewSchema.parse(receipt.result);
    expect(result.table.rows[0].cells).toMatchObject({ tenant: { value: '获权租户' },
      alternatives: { value: '同区获权楼（空置 1,500 ㎡）' }, area: { value: { numeric: 1000 } } });
    expect(result.sources).toContainEqual(expect.objectContaining({ table: 'lease_transactions_active_v1',
      recordId: viewerId, original: expect.objectContaining({ documentId: '成交台账', sheet: '记录', row: 8 }) }));
    expect(receipt.evidence.every(item => verifyEvidence(item))).toBe(true);
    expect(calls).toContainEqual({ name: 'ai_lease_expiry_leads', args: expect.objectContaining({
      p_actor: buildingId, p_effective: buildingId, p_session: sessionId, p_submarkets: ['金融街'],
      p_months: 3, p_industries: ['金融'], p_min_area: 800, p_max_area: 1200,
    }) });
    const modelOutput = await tools.query_lease_expiry_leads.toModelOutput!({ input, output, toolCallId: 'expiry' });
    expect(modelOutput).toMatchObject({ type: 'json', value: { total: 1, truncated: false, message: expect.any(String) } });
    expect(JSON.stringify(modelOutput)).not.toContain('获权租户');
    const context = { actor: identity(), client, request: requestFor('/history') };
    settings.detail = false;
    await expect(refreshReceipt(context, receipt)).rejects.toThrow('QUERY_DENIED');
    expect(calls.some(call => call.name === 'ai_lease_research_snapshot')).toBe(false);

    settings.detail = true;
    settings.expiryItems.push({ ...settings.expiryItems[0], sourceId: secret, tenant: '截断租户', area: '1200' });
    const sample = await call('query_lease_expiry_leads', { ...input, limit: 1 });
    if (sample.status !== 'ok') throw new Error('Missing truncated sample');
    const boundary = expect.stringContaining('前 1 条样本');
    expect(sample).toMatchObject({
      limitations: expect.arrayContaining([boundary]),
      leaseExpirySummary: { total: 1, disclosedAreaSqm: null, truncated: true, followUps: [] }, charts: [],
    });
    expect(await call('query_lease_expiry_leads', input)).toMatchObject({
      leaseExpirySummary: { total: 2, disclosedAreaSqm: null, submarkets: [], industries: [] }, charts: [],
    });
    settings.expiryItems.push({ ...settings.expiryItems[0], sourceId: local, industry: '小样本行业' });
    const three = await call('query_lease_expiry_leads', input);
    expect(three).toMatchObject({ leaseExpirySummary: { total: 3, disclosedAreaSqm: 3200, industries: [],
      submarkets: [{ label: '金融街', count: 3 }] } });
    expect(JSON.stringify(three.charts)).not.toContain('小样本行业');
    expect(three.leaseExpirySummary?.followUps).toHaveLength(3);
    for (const { question } of three.leaseExpirySummary?.followUps ?? []) {
      expect(question).toMatch(/金融街.*未来 3 个月.*不少于 800 ㎡.*不超过 1,200 ㎡/);
      expect(question).not.toMatch(/获权租户|截断租户|合成金融大厦|历史台账/);
    }
  });

  it('binds new analyses to the selected buildings and never treats a tool-supplied ID as map scope', async () => {
    const { call, calls, receipts } = toolsFixture([buildingId]);
    vi.stubEnv('LEASE_EXPIRY_REVIEW_ENABLED', 'true');
    const names = ['query_building_distribution', 'query_rent_vacancy_relationship', 'query_lease_expiry_leads'] as const;
    const args = [{ period: q2, metric: 'rent' }, { period: q2 }, { months: 3 }];
    for (const [index, tool] of names.entries()) {
      expect(mapGroupTools).toContain(tool);
      await call(tool, { ...args[index], buildingIds: [cbdBuildingId] });
    }
    expect(receipts.map(receipt => receipt.input.buildingIds)).toEqual([[buildingId], [buildingId], [buildingId]]);
    expect(calls.filter(call => ['ai_query_snapshot_read', 'ai_lease_expiry_leads'].includes(call.name))
      .map(call => call.args.p_building_ids)).toEqual([[buildingId], [buildingId], [buildingId]]);
  });

  it('projects only published guides and complete legacy profiles without exposing editorial metadata', async () => {
    const { call, receipts, submarketProfiles, settings, client } = toolsFixture();
    submarketProfiles.push({ submarket: 'CBD', is_published: true, updated_at: '2026-12-03', headline: '旧市场定位', research: {
      version: 2, market: 'CBD', updatedOn: '2026-12-03', positioning: '总部商务区', tags: ['总部', '办公'], summary: '商务配套成熟。',
      guide: { location: { boundary: '东部商务板块', metroLines: ['1号线'], stations: ['国贸站'], commute: '步行直达车站' },
        industry: { summary: '专业服务集聚', industries: ['咨询'], representativeTenants: [] },
        amenities: { summary: '商业综合体配套', highlights: [] }, selectionAdvice: { suitableFor: [], considerations: [] } },
      highlights: [{ title: '办公需求', body: '企业关注高品质办公。', kind: 'demand' }],
      projects: [{ buildingId: cbdBuildingId, role: '地标楼宇', reason: '适合重视交通的团队' }],
    } }, { submarket: '金融街', is_published: true, headline: '金融办公板块', overview: '机构云集', industries: '金融服务', transport: '多线换乘',
      insights: [{ title: '总部邻近需求', body: '机构关注商务连接', author: '研究团队', asOf: '2026年' }] },
    { submarket: '丽泽', is_published: false, headline: '草稿', overview: '商务区', industries: '金融服务', transport: '地铁' },
    { submarket: '燕莎', is_published: true, headline: '未补全简报', overview: '商务区', industries: '商贸' });
    const detailed = await call('query_submarket_profile', { submarkets: ['Central Business District'] });
    expect(detailed).toMatchObject({ status: 'ok', table: { rows: [{ entityId: 'CBD', cells: {
      positioning: { value: '总部商务区' }, features: { value: expect.stringContaining('专业服务集聚') },
      transport: { value: expect.stringContaining('国贸站') }, observations: { value: expect.stringContaining('企业关注高品质办公') },
      projects: { value: '合成 CBD 楼宇（地标楼宇）：适合重视交通的团队' },
    } }] } });
    expect(JSON.stringify(detailed.table)).not.toMatch(/is_published|updatedOn|旧市场定位/);
    await expect(call('query_submarket_profile', {})).resolves.toMatchObject({ status: 'ok', table: { rows: [
      expect.objectContaining({ entityId: 'CBD' }), expect.objectContaining({ entityId: '金融街', cells: expect.objectContaining({
        observations: { kind: 'text', sourceIds: expect.any(Array), value: '总部邻近需求（2026年）：机构关注商务连接' },
      }) }),
    ] } });
    expect(receipts.every(receipt => receipt.evidence.every(item => verifyEvidence(item)))).toBe(true);
    vi.mocked(client.from).mockClear();
    settings.catalog = false;
    await expect(call('query_submarket_profile', {})).resolves.toMatchObject({ status: 'error', code: 'FORBIDDEN' });
    expect(client.from).not.toHaveBeenCalled();
  });

  it('uses the business grant intersection only for the default market scope', async () => {
    const { call, settings, submarketProfiles, client } = toolsFixture();
    settings.submarketProfileMarkets = ['CBD', '金融街'];
    submarketProfiles.push(...['CBD', '金融街', '燕莎'].map(submarket => ({ submarket, is_published: true,
      headline: '商务办公', overview: '机构云集', industries: '专业服务', transport: '地铁' })));
    const output = await call('query_submarket_profile', {});
    expect(output.table?.rows.map(row => row.entityId).sort()).toEqual(['CBD', '金融街']);
    vi.mocked(client.from).mockClear();
    await expect(call('query_submarket_profile', { submarkets: ['CBD', '燕莎'] })).resolves.toMatchObject({ status: 'error', code: 'FORBIDDEN' });
    expect(client.from).not.toHaveBeenCalled();
  });

  it('retains the full authorized profile table and clips long cells in model projection', async () => {
    const { call, tools, submarketProfiles } = toolsFixture();
    const markets = ['CBD', '金融街', '丽泽', '燕莎', '望京-酒仙桥'];
    const overview = '概'.repeat(450);
    submarketProfiles.push(...markets.map(submarket => ({ submarket, is_published: true,
      headline: '商务办公', overview, industries: '专业服务', transport: '地铁' })));
    for (const [input, total, limit] of [[{ submarkets: markets.slice(0, 4) }, 4, 400], [{}, 5, 160]] as const) {
      const output = await call('query_submarket_profile', input);
      expect(output.status).toBe('ok');
      expect(output.modelAllowed).toBe(true);
      expect(output.table?.rows).toHaveLength(total);
      expect(output.table?.rows[0].cells.features).toMatchObject({ value: `${overview}\n专业服务` });
      const projected = await tools.query_submarket_profile.toModelOutput!({ input, output, toolCallId: 'query_submarket_profile' });
      expect(projected).toMatchObject({
        type: 'json',
        value: { status: 'ok', table: { total, rows: expect.arrayContaining([expect.objectContaining({
          cells: expect.objectContaining({ features: overview.slice(0, limit) }),
        })]) } },
      });
    }
  });

  it('joins Beijing supply batches before limiting and supports scoped submission periods', async () => {
    const { call, calls, receipts, supplyRecords } = toolsFixture();
    supplyRecords.push(
      { id: 'supply-02', name: '合成丽泽供应', submarket: '丽泽', launchYear: '2026', launchQuarter: 'Q2', catalogArea: '4000' },
      { id: 'supply-01', name: '合成亦庄供应', submarket: '亦庄', launchYear: '2026', launchQuarter: 'H2', catalogArea: '6000' },
    );
    await expect(call('query_future_supply', {})).resolves.toMatchObject({
      status: 'ok',
      // Table keeps legacy entityId ordering for archive refresh compatibility; chart sorts chronologically with H2 after Q2.
      table: { rows: [expect.objectContaining({ entityId: 'supply-01' }), expect.objectContaining({ entityId: 'supply-02' })] },
      chart: {
        kind: 'bar', orientation: 'horizontal', title: '未来供应项目体量（目录口径）', renderedCount: 2,
        points: [expect.objectContaining({ label: '合成丽泽供应' }), expect.objectContaining({ label: '合成亦庄供应' })],
      },
    });
    const plans = calls.filter(read => read.name === 'ai_business_research_snapshot').map(read => read.args.p_plan as { submarkets: string[] });
    expect(plans.length).toBeGreaterThan(1);
    expect(plans.every(plan => plan.submarkets.length <= 8)).toBe(true);
    await expect(call('query_future_supply', { limit: 1 })).resolves.toMatchObject({ status: 'ok', table: { rows: [
      expect.objectContaining({ entityId: 'supply-01' }),
    ] } });
    await expect(call('query_future_supply', { submarkets: ['Lize'], source: 'submitted_quarter', period: q2 })).resolves.toMatchObject({
      status: 'ok', table: { rows: [{ entityId: 'supply-02', cells: { submittedArea: { value: { numeric: 5000 } } } }] },
    });
    expect(resultViewSchema.parse(receipts[1].result).sources.every(source => source.entityId === 'supply-01')).toBe(true);
    await expect(call('query_future_supply', { source: 'submitted_quarter' })).resolves.toMatchObject({ status: 'error', code: 'PERIOD_REQUIRED' });
  });

  it.each(['submitted_quarter', 'latest_submitted'])('withdraws past %s supply data and derived prose after losing management access', async source => {
    const { call, client, settings, receipts, supplyRecords } = toolsFixture();
    supplyRecords.push({ id: 'supply-02', name: '合成丽泽供应', submarket: '丽泽', launchYear: '2026', launchQuarter: 'Q2', catalogArea: '4000' });
    const input = { source, submarkets: ['Lize'], ...(source === 'submitted_quarter' && { period: q2 }) };
    const output = await call('query_future_supply', input);
    expect(output.status).toBe('ok');
    const actor = identity();
    const assistant: UIMessage = { id: 'supply', role: 'assistant', parts: [
      { type: 'dynamic-tool', toolName: 'query_future_supply', toolCallId: 'query_future_supply', state: 'output-available', input, output },
      { type: 'text', text: '仅管理员可见的历史结论' },
    ] };
    settings.role = 'editor';
    const restored = await restoreConversation({ actor, client, request: requestFor('/conversation') }, dataAuthority, {
      conversation: { ...actor, id: randomUUID(), createdAt: '2026-12-05T00:00:00Z', permissionRevision: dataAuthority.permissionRevision },
      turns: [{ user: { id: 'ask', role: 'user', parts: [{ type: 'text', text: '查看季度填报' }] }, assistant, evidence: receipts }],
    });
    expect(restored.messages.at(-1)?.parts).toMatchObject([{ output: { status: 'error', code: 'FORBIDDEN' } }]);
    expect(JSON.stringify(restored)).not.toMatch(/合成丽泽供应|仅管理员可见的历史结论/);
    expect(restored.evidence).toEqual([]);
  });

  it('searches both report types with edition and keyword filtering and a signed empty result', async () => {
    const { call, receipts, client } = toolsFixture();
    const overview = await call('search_research_reports', {});
    expect(overview).toMatchObject({ status: 'ok', table: { rows: expect.arrayContaining([
      expect.objectContaining({ entityId: '2026Q3-city' }), expect.objectContaining({ entityId: '2026Q2-city' }),
      expect.objectContaining({ entityId: 'occupier-location' }),
    ]) } });
    const markets = overview.table?.rows.find(row => row.entityId === '2026Q3-markets');
    expect(markets?.cells.citation).toMatchObject({ value: '2026年三季度北京甲级写字楼市场概览_CN.pdf · 2026Q3:P09/S09' });
    const reportSources = resultViewSchema.parse(receipts[0].result).sources;
    expect(reportSources.find(source => source.id === markets?.cells.finding.sourceIds[0])).toMatchObject({ original: {
      documentId: '2026年三季度北京甲级写字楼市场概览_CN.pdf', page: 9, location: '2026Q3:P09/S09',
    } });
    const city = await call('search_research_reports', { reportType: 'quarterly', edition: '2026 q2', query: '净吸纳量' });
    expect(city.status).toBe('ok');
    expect(city.table?.rows.every(row => row.entityId.startsWith('2026Q2-'))).toBe(true);
    expect(city.table?.rows[0].cells.finding).toMatchObject({ value: expect.stringContaining('净吸纳量') });
    await expect(call('search_research_reports', { reportType: 'occupier', edition: '2026-11', query: '租赁痛点' })).resolves.toMatchObject({
      status: 'ok', table: { rows: [expect.objectContaining({ entityId: 'occupier-lease', cells: expect.objectContaining({
        finding: expect.objectContaining({ value: expect.stringContaining('每项为受访者选择占比') }),
      }) })] },
    });
    await expect(call('search_research_reports', { reportType: 'occupier', query: 'zzzzxxyy' })).resolves.toMatchObject({ status: 'no_data', table: { rows: [] } });
    await expect(call('search_research_reports', { reportType: 'quarterly', edition: '2099Q1' })).resolves.toMatchObject({ status: 'no_data', table: { rows: [] } });
    expect(receipts).toHaveLength(5);
    expect(receipts.every(receipt => receipt.evidence.every(item => verifyEvidence(item)))).toBe(true);
    const actor = identity(), context = { actor, client, request: requestFor('/conversation') };
    const assistant: UIMessage = { id: 'reports', role: 'assistant', parts: [{ type: 'dynamic-tool', toolName: 'search_research_reports',
      toolCallId: 'report-tool', state: 'output-available', input: {}, output: overview }] };
    const restored = await restoreConversation(context, dataAuthority, {
      conversation: { ...actor, id: randomUUID(), createdAt: '2026-12-05T00:00:00Z', permissionRevision: dataAuthority.permissionRevision },
      turns: [{ user: { id: 'ask', role: 'user', parts: [{ type: 'text', text: '有哪些研究报告' }] }, assistant,
        evidence: [receipts[0]] }],
    });
    expect(restored.messages.at(-1)).toEqual(assistant);
    expect(restored.evidence).toHaveLength(1);
  });
});

it('retains bounded user history without recycling assistant text based on old knowledge results', () => {
  const messages: UIMessage[] = Array.from({ length: 18 }, (_, index) => ({
    id: String(index), role: index % 2 ? 'assistant' : 'user', parts: [{ type: 'text', text: '第 ' + index + ' 条' }],
  }));
  messages[3].parts.push({ type: 'dynamic-tool', toolName: 'search_knowledge_base', toolCallId: 'old', state: 'output-available',
    input: {}, output: '旧工具摘录' });
  const saved = conversationMemory(messages);
  expect(saved.map(message => message.id)).toEqual(messages.slice(2).filter(message => message.role === 'user').map(message => message.id));
  expect(JSON.stringify(saved)).not.toMatch(/第 3 条|旧工具摘录/);
});

it.each(['open', 'strict'])('binds a custom map question to the chosen IDs in %s mode', async mode => {
  vi.stubEnv('COLLIERS_AI_DISCLOSURE_MODE', mode);
  const { call, tools, receipts } = toolsFixture([buildingId]);
  expect(tools.query_map_selection).toBeUndefined();
  const output = await call('rank_buildings', { buildingIds: [viewerId], field: 'height', limit: 1 });
  expect(output).toMatchObject({ status: 'ok', modelAllowed: mode === 'open' });
  expect(receipts[0].input.buildingIds).toEqual([buildingId]);
  const projected = await tools.rank_buildings.toModelOutput!({ input: {}, output, toolCallId: 'rank' });
  if (mode === 'open') expect(JSON.stringify(projected)).toContain(buildingId);
  else expect(JSON.stringify(projected)).not.toContain(buildingId);
});

describe('shared knowledge tools', () => {
  it('defaults to strict disclosure unless explicitly configured for open mode', () => {
    vi.stubEnv('COLLIERS_AI_DISCLOSURE_MODE', undefined);
    expect(conversationDisclosureMode()).toBe('strict');
    vi.stubEnv('COLLIERS_AI_DISCLOSURE_MODE', 'unknown');
    expect(conversationDisclosureMode()).toBe('strict');
    vi.stubEnv('COLLIERS_AI_DISCLOSURE_MODE', 'open');
    expect(conversationDisclosureMode()).toBe('open');
  });
  it('merges distinct supplemental queries, preserving filters and deduplicating chunks', async () => {
    const db = toolsFixture();
    const [first] = db.knowledge.passages;
    const second = { ...first, chunkId: randomUUID(), pageNumber: 4 };
    db.knowledge.passages.push(second);
    customizeKnowledgeSearch(db, (args, result) => {
      if (args.p_query === '技术条款') result.candidates = result.candidates.slice(0, 1);
    });
    const filters = { buildingIds: [buildingId], documentTypes: ['application/pdf'] };
    const output = await db.call('search_knowledge_base', { query: '技术条款', extraQueries: ['物业管理费', '技术条款', ' 物业管理费 '], ...filters });
    expect('citations' in output && output.citations.flatMap(citation => citation.passages.map(p => p.chunkId))).toEqual([first.chunkId, second.chunkId]);
    const searches = db.calls.filter(({ name }) => name === 'ai_knowledge_hybrid_search');
    expect(searches.map(({ args }) => [args.p_query, args.p_filters])).toEqual([['技术条款', filters], ['物业管理费', filters]]);
  });

  it.each([0, 1, 2])('checks whether to expand a colloquial query after %i primary hits', async count => {
    const db = toolsFixture();
    const [first] = db.knowledge.passages;
    const second = { ...first, chunkId: randomUUID(), pageNumber: 4 };
    db.knowledge.passages.push(second);
    const query = '晚上的加班空调怎么收费';
    customizeKnowledgeSearch(db, (args, result) => {
      if (args.p_query === query) result.candidates = result.candidates.slice(0, count);
    });
    const output = await db.call('search_knowledge_base', { query });
    expect('citations' in output && output.citations.flatMap(citation => citation.passages.map(p => p.chunkId))).toEqual([first.chunkId, second.chunkId]);
    expect(db.calls.filter(({ name }) => name === 'ai_knowledge_hybrid_search').map(({ args }) => args.p_query))
      .toEqual(count < 2 ? [query, '空调加班费'] : [query]);
  });

  it.each([false, true])('balances citations across buildings and checks their permission revisions (changed: %s)', async changed => {
    const db = toolsFixture();
    const [first] = db.knowledge.passages;
    const other = { ...first, buildingId: cbdBuildingId, documentId: randomUUID(), chunkId: randomUUID() };
    db.knowledge.passages.push({ ...first, chunkId: randomUUID() }, other);
    customizeKnowledgeSearch(db, (_, result) => {
      if (result.candidates[0]?.buildingId !== cbdBuildingId) return;
      result.candidates[0].rrfScore = 0.015;
      if (changed) result.permission_revision = 'b'.repeat(64);
    });
    const output = await db.call('search_knowledge_base', { query: '技术条款', buildingIds: [buildingId, cbdBuildingId], limit: 2 });
    if (changed) {
      expect(output).toMatchObject({ status: 'error', code: 'FORBIDDEN' });
      expect(db.receipts).toHaveLength(0);
    } else {
      expect('citations' in output && output.citations.map(citation => [citation.buildingId, citation.passages.map(p => p.chunkId)]))
        .toEqual([[buildingId, [first.chunkId]], [cbdBuildingId, [other.chunkId]]]);
      expect(db.calls.filter(({ name }) => name === 'ai_knowledge_hybrid_search').map(({ args }) => [args.p_filters, args.p_limit]))
        .toEqual([[{ buildingIds: [buildingId, cbdBuildingId] }, 3], [{ buildingIds: [buildingId] }, 6], [{ buildingIds: [cbdBuildingId] }, 6]]);
    }
  });

  it('fills spare slots from the strongest remaining passages after representing every matching building', async () => {
    const db = toolsFixture();
    const [first] = db.knowledge.passages;
    const others = Array.from({ length: 5 }, () => ({ ...first, chunkId: randomUUID() }));
    const isolated = { ...first, buildingId: cbdBuildingId, documentId: randomUUID(), chunkId: randomUUID() };
    db.knowledge.passages.push(...others, isolated);
    customizeKnowledgeSearch(db, (_, result) => {
      for (const candidate of result.candidates) {
        if (candidate.chunkId === others[0].chunkId) candidate.rrfScore = 0.016;
        if (candidate.chunkId === isolated.chunkId) candidate.rrfScore = 0.01;
      }
    });
    const output = await db.call('search_knowledge_base', { query: '技术条款', buildingIds: [buildingId, cbdBuildingId], limit: 5 });
    expect(output).toMatchObject({ status: 'ok' });
    expect(db.receipts[0].evidence.map(({ scope }) => scope && typeof scope === 'object' && 'chunkId' in scope ? scope.chunkId : null)).toEqual([
      first.chunkId, isolated.chunkId, ...others.slice(1, 4).map(passage => passage.chunkId),
    ]);
  });

  it('在线跨楼检索只读已有片段，不调度解析或重新索引', async () => {
    const { call, client, knowledge } = toolsFixture();
    const rpc = vi.mocked(client.rpc);
    const download = vi.spyOn(client.storage, 'from');
    const [passage] = knowledge.passages.splice(0);
    knowledge.unindexedAuthorizedCount = 1;
    knowledge.passages.push({ ...passage, buildingId: cbdBuildingId, documentId: randomUUID(), chunkId: randomUUID() });
    const output = await call('search_knowledge_base', { query: '技术条款', buildingIds: [buildingId, cbdBuildingId], limit: 2 });
    expect(output).toMatchObject({ status: 'ok', unindexedAuthorizedCount: 1, citations: [{ buildingId: cbdBuildingId }] });
    expect(download).not.toHaveBeenCalled();
    expect(rpc.mock.calls.map(([name]) => name)).not.toContain('ai_knowledge_pending_sync_documents');
    expect(rpc.mock.calls.map(([name]) => name)).not.toContain('ai_knowledge_upsert_chunk_embeddings');
  });

  it('builds a scoped matrix with version conflicts, disclosed terms and missing terms', async () => {
    const db = toolsFixture();
    const [first] = db.knowledge.passages.splice(0);
    const make = (excerpt: string, overrides = {}) => ({ ...first, documentId: randomUUID(), chunkId: randomUUID(),
      excerpt, chunkSha256: createHash('sha256').update(excerpt).digest('hex'), ...overrides });
    const older = make('工作日加班空调按区计费 400 元/区/小时。', { title: '2024 年楼书' });
    const newer = make('工作日空调加时费按区计费 500 元/区/小时。', { title: '2025 年楼书', sourceVersion: 'a'.repeat(64), pageNumber: 4, locator: '第 4 页' });
    const height = make('吊顶下净高 2.80 米。');
    const weekend = make('周末加班空调按区计费 450 元/区/小时。', { buildingId: cbdBuildingId });
    const weekday = make('工作日加班空调按区计费 550 元/区/小时。', { buildingId: cbdBuildingId });
    const ungranted = make('吊顶下净高 99 米。', { buildingId: cbdBuildingId, title: '未获权原件' });
    db.knowledge.passages.push(older, newer, height, weekend, weekday, ungranted);
    customizeKnowledgeSearch(db, (_, result) => { result.candidates = result.candidates.filter(citation => citation.documentId !== ungranted.documentId); });
    const input = { buildingIds: [buildingId, cbdBuildingId], topics: ['hvac', 'height', 'parking'] };
    const output = await db.call('compare_brochure_clauses', input);
    expect(output).toMatchObject({
      exportableRows: [buildingId, cbdBuildingId],
      buildings: [{ buildingId }, { buildingId: cbdBuildingId }],
      matrix: { buildings: [
      { buildingId, clauses: [
        { topic: 'hvac', status: 'conflict', sources: [{ title: older.title, pageNumber: 3 }, { title: newer.title, locator: '第 4 页' }] },
        { topic: 'height', status: 'disclosed', summary: '吊顶下净高 2.80 米' },
        { topic: 'parking', status: 'undisclosed', summary: null, sources: [] },
      ] },
      { buildingId: cbdBuildingId, clauses: [{ status: 'disclosed' }, { status: 'undisclosed' }, { status: 'undisclosed' }] },
    ] } });
    expect(JSON.stringify(output)).not.toContain(ungranted.title);
    expect(db.calls.filter(({ name }) => name === 'ai_knowledge_hybrid_search')).toHaveLength(7);
    const toModel = () => db.tools.compare_brochure_clauses.toModelOutput!({ input, output, toolCallId: 'compare_brochure_clauses' });
    await expect(toModel()).resolves.toMatchObject({ type: 'json', value: { matrix: expect.any(Object) } });
    newer.sourceVersion = 'c'.repeat(64);
    expect(JSON.stringify(await toModel())).not.toContain(older.title);
  });

  it.each(['open', 'strict'])('keeps restricted matrix excerpts and status out of %s model output', async mode => {
    vi.stubEnv('COLLIERS_AI_DISCLOSURE_MODE', mode);
    const { call, knowledge, tools } = toolsFixture();
    const excerpt = '物业管理费 30 元/平方米/月。';
    Object.assign(knowledge.passages[0], { classification: 'restricted', excerpt, chunkSha256: createHash('sha256').update(excerpt).digest('hex') });
    const input = { buildingIds: [buildingId, cbdBuildingId], topics: ['management'] };
    const output = await call('compare_brochure_clauses', input);
    expect(JSON.stringify(output)).toContain(excerpt.trim());
    expect(output).not.toHaveProperty('exportableRows');
    const model = await tools.compare_brochure_clauses.toModelOutput!({ input, output, toolCallId: 'compare_brochure_clauses' });
    expect(model).toEqual({ type: 'json', value: { citations: [] } });
    expect(JSON.stringify(model)).not.toMatch(/matrix|物业管理费|disclosed/);
  });

  it('builds the model matrix only from eligible passages when a protected document reports a conflicting term', async () => {
    const { call, knowledge, tools } = toolsFixture();
    const [privateSource] = knowledge.passages;
    const setExcerpt = (passage: typeof privateSource, value: string) => Object.assign(passage,
      { excerpt: value, chunkSha256: createHash('sha256').update(value).digest('hex') });
    privateSource.classification = 'confidential';
    setExcerpt(privateSource, '物业管理费 93 元/平方米/月。');
    const publicSource = { ...privateSource, classification: 'public' as const, documentId: randomUUID(), chunkId: randomUUID(), title: '公开楼书' };
    knowledge.passages.push(setExcerpt(publicSource, '物业管理费 30 元/平方米/月。'));
    const input = { buildingIds: [buildingId, cbdBuildingId], topics: ['management'] };
    const output = await call('compare_brochure_clauses', input);
    expect(JSON.stringify(output)).toContain('conflict');
    const model = await tools.compare_brochure_clauses.toModelOutput!({ input, output, toolCallId: 'compare_brochure_clauses' });
    const sent = JSON.stringify(model);
    expect(sent).toContain(publicSource.title);
    expect(sent).toContain('30 元');
    expect(sent).not.toContain('93 元');
    expect(sent).not.toContain(privateSource.title);
    expect(sent).not.toContain(privateSource.documentId);
    expect(sent).not.toContain('conflict');
  });

  it('blocks tools listed in disabledTools before running any backend query', async () => {
    const { call, calls, tools } = toolsFixture(undefined, 'profile', undefined, undefined, ['rank_buildings']);
    const output = await call('rank_buildings', { field: 'height', limit: 3 });
    expect(output).toMatchObject({ status: 'error', code: 'TOOL_DISABLED', message: '该查询能力当前已暂停。' });
    expect(calls.some(entry => entry.name === 'ai_query_snapshot_read')).toBe(false);
    const model = await tools.rank_buildings.toModelOutput!({ input: { field: 'height', limit: 3 }, output, toolCallId: 'rank_buildings' });
    expect(model).toEqual({ type: 'text', value: '该查询能力当前已暂停。' });
  });

  it('registers all native schemas and rejects forged disclosure or storage arguments', () => {
    const { tools } = toolsFixture();
    expect(Object.keys(tools).sort()).toEqual(Object.keys(toolSchemas).sort());
    expect(toolSchemas.search_knowledge_base.safeParse({ query: '资料', modelAllowed: true }).success).toBe(false);
    expect(toolSchemas.search_knowledge_base.safeParse({ extraQueries: ['空调'] }).success).toBe(false);
    expect(toolSchemas.search_knowledge_base.safeParse({ query: '资料', extraQueries: ['', '空调'] }).success).toBe(false);
    expect(toolSchemas.search_knowledge_base.safeParse({ query: '资料', extraQueries: ['A', 'B', 'C', 'D'] }).success).toBe(false);
    expect(toolSchemas.read_knowledge_passage.safeParse({ documentId: randomUUID(), chunkId: randomUUID(), storagePath: 'mine' }).success).toBe(false);
    expect(toolSchemas.compare_brochure_clauses.parse({ buildingIds: [buildingId, cbdBuildingId] }).topics).toHaveLength(5);
    expect(toolSchemas.compare_brochure_clauses.safeParse({ buildingIds: [buildingId, buildingId] }).success).toBe(false);
  });

  it.each([[2, 2], [undefined, 24], [28, 28], [40, 32]])('enforces a %s requested budget at %i calls', async (budget, limit) => {
    const { call } = toolsFixture(undefined, 'profile', undefined, budget);
    const results = await Promise.all(Array.from({ length: limit }, () => call('search_knowledge_base', { query: '参考', documentTypes: ['text/plain'] })));
    expect(results.every(result => result.status === 'no_data')).toBe(true);
    expect(await call('search_knowledge_base', { query: '参考' })).toMatchObject({ status: 'error', code: 'LIMIT_REACHED' });
  });

  it('groups authorized passages by original and redacts private text and metadata at the model boundary', async () => {
    vi.stubEnv('COLLIERS_AI_DISCLOSURE_MODE', 'strict');
    const { call, tools, receipts, knowledge, calls } = toolsFixture();
    const p = knowledge.passages[0];
    p.classification = 'confidential';
    knowledge.passages.push({ ...p, chunkId: randomUUID(), pageNumber: 4 });
    const input = { query: '技术条款', buildingIds: [p.buildingId], submarkets: ['金融街'], documentTypes: ['application/pdf'], limit: 2 };
    const output = await call('search_knowledge_base', input);
    expect(calls).toContainEqual({ name: 'ai_knowledge_hybrid_search', args: expect.objectContaining({
      p_embedding_model: 'local-deterministic-1024-v4', p_limit: 6, p_filters: { buildingIds: input.buildingIds, submarkets: input.submarkets, documentTypes: input.documentTypes },
    }) });
    expect(output).toMatchObject({ status: 'ok', unindexedAuthorizedCount: 0, modelAllowed: false, citations: [{ documentId: p.documentId, sourceSha256: p.sourceSha256,
      sourceVersion: p.sourceVersion, passages: [expect.objectContaining({ pageNumber: 3, sectionLabel: p.sectionLabel, lineStart: 4,
        lineEnd: 7, locator: p.locator, excerpt: p.excerpt }), expect.objectContaining({ pageNumber: 4 })] }] });
    expect(calls.map(({ name }) => name)).not.toContain('ai_knowledge_pending_sync_documents');
    expect(receipts[0].evidence.every(item => Object.isFrozen(item) && Object.isFrozen(item.scope) && verifyEvidence(item))).toBe(true);
    const model = await tools.search_knowledge_base.toModelOutput!({ output, input, toolCallId: 'search_knowledge_base' });
    expect(model).toEqual({ type: 'json', value: { citations: [] } });
    expect(JSON.stringify(model)).not.toContain(p.excerpt);
    expect(JSON.stringify(model)).not.toContain(p.title);
    if (!('citations' in output)) throw new Error('expected citations');
    // A changed UI projection must never act as an external-model disclosure grant.
    output.citations[0].passages[0].modelAllowed = true;
    expect(await tools.search_knowledge_base.toModelOutput!({ output, input, toolCallId: 'search_knowledge_base' })).toEqual(model);
    const args = { documentId: p.documentId, chunkId: p.chunkId };
    const read = await call('read_knowledge_passage', args);
    expect(read).toMatchObject({ status: 'ok', modelAllowed: false, citations: [{ passages: [expect.objectContaining({ excerpt: p.excerpt })] }] });
    expect(await tools.read_knowledge_passage.toModelOutput!({ output: read, input: args, toolCallId: 'read_knowledge_passage' })).toEqual(model);
    expect(JSON.stringify(read)).not.toContain('storagePath');
    expect(await call('read_knowledge_passage', { ...args, expectedSourceSha256: '0'.repeat(64) })).toMatchObject({ status: 'error', code: 'FORBIDDEN' });
    knowledge.allowed = false;
    expect(await call('read_knowledge_passage', args)).toMatchObject({ status: 'error', code: 'FORBIDDEN' });
  });

  it.each(['open', 'strict'])('projects authorized public and internal passages in %s without individual approvals', async mode => {
    vi.stubEnv('COLLIERS_AI_DISCLOSURE_MODE', mode);
    const prior = toolsFixture().knowledge;
    const bound = prior.passages[0];
    const { call, knowledge, tools } = toolsFixture();
    for (const classification of ['public', 'internal', 'restricted'] as const) {
      const excerpt = '片段-' + classification;
      knowledge.passages.push({ ...bound, classification, documentId: randomUUID(), chunkId: randomUUID(), excerpt,
        chunkSha256: createHash('sha256').update(excerpt).digest('hex') });
    }
    const input = { query: '条款' };
    const output = await call('search_knowledge_base', input);
    const model = JSON.stringify(await tools.search_knowledge_base.toModelOutput!({ input, output, toolCallId: 'search_knowledge_base' }));
    expect(model).toContain(bound.excerpt);
    expect(model).toContain('片段-public');
    expect(model).toContain('片段-internal');
    expect(model).not.toContain('片段-restricted');
  });

  it.each(['search_knowledge_base', 'read_knowledge_passage'] as const)('returns no external citations from %s for an explicitly prohibited passage', async name => {
    vi.stubEnv('COLLIERS_AI_DISCLOSURE_MODE', 'open');
    const { call, tools, knowledge, receipts } = toolsFixture();
    const p = knowledge.passages[0];
    p.classification = 'restricted';
    const input = name === 'search_knowledge_base' ? { query: '技术条款' } : { documentId: p.documentId, chunkId: p.chunkId };
    const output = await call(name, input);
    const project = () => tools[name].toModelOutput!({ input, output, toolCallId: name });
    expect(receipts[0].evidence[0].accessPolicy.externalModel).toBe('prohibited');
    expect(output).toMatchObject({ modelAllowed: false });
    expect(await project()).toEqual({ type: 'json', value: { citations: [] } });
    knowledge.online = false;
    expect(JSON.stringify(await project())).not.toContain(p.excerpt);
  });

  it.each(['open', 'strict'] as const)('blocks internal evidence marked prohibited in %s even when the live passage is otherwise eligible', async mode => {
    const { call, client, receipts } = toolsFixture();
    const context = { client, request: requestFor('/tools'), actor: identity() };
    const destination = { provider: 'deepseek', modelId: 'fixture' } as const;
    await call('search_knowledge_base', { query: '技术条款' });
    const prior = receipts[0].evidence[0];
    expect(prior.accessPolicy.classification).toBe('internal');
    const item = { ...prior, accessPolicy: { ...prior.accessPolicy, externalModel: 'prohibited' as const } };
    const called = vi.fn();
    await expect(modelKnowledgeCitations(context, [item], mode, knowledgeDisclosure(destination), called)).resolves.toEqual([]);
    expect(called).not.toHaveBeenCalled();
    const ledger = knowledgeDisclosureLedger();
    ledger.remember(item);
    await expect(ledger.check(context, destination)).rejects.toMatchObject({ code: 'POLICY_DENIED' });
  });

  it.each([0, 2])('distinguishes no matches from an incomplete index (pending %i)', async count => {
    const { call, knowledge, tools, calls } = toolsFixture();
    const input = { query: '示例', documentTypes: ['text/plain'] };
    knowledge.unindexedAuthorizedCount = count;
    const output = await call('search_knowledge_base', input);
    expect(output).toMatchObject({ status: 'no_data', unindexedAuthorizedCount: count, citations: [] });
    const model = await tools.search_knowledge_base.toModelOutput!({ input, output, toolCallId: 'search_knowledge_base' });
    if (count) {
      expect(model).toEqual({ type: 'text', value: '部分获权资料尚未完成知识库索引同步。' });
      expect(calls.some(call => call.name === 'ai_knowledge_pending_sync_documents')).toBe(false);
    } else expect(model).toEqual({ type: 'json', value: { citations: [] } });
  });

  it('uses the configured BGE adapter for the query alone', async () => {
    vi.stubEnv('KNOWLEDGE_EMBEDDING_API_URL', 'https://bge.example.test/v1');
    const fetcher = vi.fn<typeof fetch>(async () =>
      Response.json({ data: [{ index: 0, embedding: [1, ...Array(1023).fill(0)] }] }));
    vi.stubGlobal('fetch', fetcher);
    const { call, calls } = toolsFixture();
    expect(await call('search_knowledge_base', { query: '净高', buildingIds: [buildingId, cbdBuildingId] })).toMatchObject({ status: 'ok' });
    expect(fetcher.mock.calls.map(([, init]) => JSON.parse(String(init?.body)))).toEqual([
      { model: 'BAAI/bge-m3', input: ['净高'], encoding_format: 'float' },
      { model: 'BAAI/bge-m3', input: ['吊顶净高'], encoding_format: 'float' },
    ]);
    expect(calls).toContainEqual({ name: 'ai_knowledge_hybrid_search', args: expect.objectContaining({ p_embedding_model: 'BAAI/bge-m3' }) });
  });
});

it('guides the Colliers adviser to answer for the audience, combine tools and preserve evidence fidelity', () => {
  const prompt = COLLIERS_AI_SYSTEM_PROMPT;
  for (const phrase of ['资深商办顾问', '核心结论', 'ECharts', '客户微信', '邮件', '双语', '待与业主确认',
    'find_buildings_and_vacancies', 'building_profile_and_compare', 'calculate_lease_economics', 'market_trends_and_supply',
    'lease_deals_and_expiry', 'brochure_and_research_kb', '脱敏汇总', '禁止输出“请看下表”']) {
    expect(prompt).toContain(phrase);
  }
});

it('scopes advisory guidance to the current question', () => {
  const headings = ['租户选址：', '单楼推介：', '业主招商代理：', '季度市场简报：'];
  const active = (question: string) => headings.filter(heading => buildColliersAiSystemPrompt(question).includes(heading));
  expect(active('启衡做完吊顶的净高是多少？')).toEqual([]);
  expect(active('CBD 三季度净有效租金多少？')).toEqual([]);
  expect(active('给咨询团队做选址提案，优先看接待。')).toEqual(['租户选址：']);
  expect(active('给研发负责人写原点大厦单楼推介。')).toEqual(['单楼推介：']);
  expect(active('写知行招商代理策略，比较同片区竞品。')).toEqual(['业主招商代理：']);
  expect(active('写 CBD 季度简报，分析租金和空置。')).toEqual(['季度市场简报：']);
  expect(active('请同时写招商代理、季度简报、选址提案和单楼推介。')).toHaveLength(2);
});

describe('P2 business tools: expanded search, deterministic lease economics, and map context tools', () => {
  it('filters search_buildings by brochure height without requiring a quarter and supports vacancy rate & vacant area bounds', async () => {
    const { call, calls } = toolsFixture();
    const brochureOnly = await call('search_buildings', { submarkets: ['金融街'], minHeight: 200 });
    expect(brochureOnly).toMatchObject({ status: 'ok', table: { rows: [expect.objectContaining({ entityId: buildingId })] } });
    expect(calls.filter(c => c.name === 'ai_query_available_periods')).toHaveLength(0);

    // Fixture buildings have totalArea 10000 and vacantArea 1200 -> vacancyRate = 12%
    await expect(call('search_buildings', { period: q2, minVacantArea: 1000, maxVacancyPct: 15 }))
      .resolves.toMatchObject({ status: 'ok', table: { rows: expect.arrayContaining([expect.objectContaining({ entityId: buildingId })]) } });
    // Exact decimal threshold precision: 11.999999% must NOT round up to 12%
    await expect(call('search_buildings', { period: q2, maxVacancyPct: 11.999999 }))
      .resolves.toMatchObject({ status: 'no_data', table: { rows: [] } });
  });

  it('computes exact lease economics & TCO on server, emits comparison charts, and round-trips refreshReceipt', async () => {
    const { call, receipts, client } = toolsFixture();
    // Invalid input: rentFreeMonths > termMonths, or both monthly and daily rent provided
    await expect(call('calculate_lease_economics', {
      areaSqm: 1000, termMonths: 12, options: [{ label: 'A', monthlyRentPerSqm: 200, rentFreeMonths: 15 }],
    })).resolves.toMatchObject({ status: 'error', code: 'INVALID_INPUT' });
    await expect(call('calculate_lease_economics', {
      areaSqm: 1000, termMonths: 36, options: [{ label: 'A', monthlyRentPerSqm: 200, dailyRentPerSqm: 7 }],
    })).resolves.toMatchObject({ status: 'error', code: 'INVALID_INPUT' });

    const output = await call('calculate_lease_economics', {
      areaSqm: 1000,
      termMonths: 36,
      options: [
        { label: '方案甲（月租直报）', monthlyRentPerSqm: 300, managementFeePerSqmMonth: 30, rentFreeMonths: 3, fitoutAllowanceTotal: 180000 },
        { label: '方案乙（日租含递增）', dailyRentPerSqm: 9, managementFeePerSqmMonth: 35, rentFreeMonths: 2, annualEscalationPct: 3, fitoutCostTotal: 200000 },
      ],
    });
    expect(output).toMatchObject({
      status: 'ok',
      clientExportable: true,
      exportableRows: [expect.any(String), expect.any(String)],
      chart: { kind: 'bar', orientation: 'horizontal', renderedCount: 2 },
    });
    if ('charts' in output) {
      expect(output.charts).toHaveLength(3);
    }
    const rowA = output.status === 'ok' ? output.table?.rows[0].cells : undefined;
    // Paid base rent for option A: 300 * 1000 * (36 - 3) = 9,900,000; mgmt = 30 * 1000 * 36 = 1,080,000; TI allowance = -180,000 -> net TCO = 10,800,000
    expect(rowA?.totalTermCost).toMatchObject({ kind: 'number', value: { numeric: 10800000 } });
    // Effective rent = (9,900,000 - 180,000) / (1000 * 36) = 270
    expect(rowA?.netEffectiveRent).toMatchObject({ kind: 'number', value: { numeric: 270 } });
    expect(rowA?.rentFreeSaving).toMatchObject({ kind: 'number', value: { numeric: 900000 } });
    const receipt = receipts.at(-1)!;
    expect(verifyEvidence(receipt.evidence[0])).toBe(true);
    const refreshed = await refreshReceipt({ actor: identity(), client, request: requestFor('/export') }, receipt, true);
    expect(refreshed.charts).toHaveLength(3);
    expect(refreshed.result?.table.rows[0].cells.totalTermCost).toMatchObject({ value: { numeric: 10800000 } });
  });

  it('unlocks context/research/economics tools in map selection mode while binding brochure search & passage reads to selected buildings', async () => {
    vi.stubEnv('COLLIERS_AI_DISCLOSURE_MODE', 'strict');
    const { call, calls, submarketProfiles, knowledge } = toolsFixture([buildingId]);
    submarketProfiles.push({ submarket: '金融街', is_published: true, headline: '金融核心区', overview: '总部聚集', industries: '金融', transport: '地铁直达' });
    await expect(call('query_submarket_profile', { submarkets: ['金融街'] })).resolves.toMatchObject({ status: 'ok' });
    await expect(call('search_research_reports', { query: '净吸纳量' })).resolves.toMatchObject({ status: 'ok' });
    // Deterministic lease economics remains modelAllowed in strict map selection mode
    await expect(call('calculate_lease_economics', {
      areaSqm: 500, termMonths: 24, options: [{ label: '所选楼', monthlyRentPerSqm: 260, rentFreeMonths: 2 }],
    })).resolves.toMatchObject({ status: 'ok', modelAllowed: true });
    await expect(call('search_knowledge_base', { query: '技术说明', buildingIds: [cbdBuildingId] })).resolves.toMatchObject({ status: 'ok' });
    expect(calls.find(c => c.name === 'ai_knowledge_hybrid_search')?.args).toMatchObject({
      p_filters: expect.objectContaining({ buildingIds: [buildingId] }),
    });
    // read_knowledge_passage for a building outside map selection must be denied
    const outsideDoc = { ...knowledge.passages[0], documentId: randomUUID(), chunkId: randomUUID(), buildingId: cbdBuildingId, buildingName: '合成 CBD 楼宇' };
    knowledge.passages.push(outsideDoc);
    await expect(call('read_knowledge_passage', { documentId: outsideDoc.documentId, chunkId: outsideDoc.chunkId }))
      .resolves.toMatchObject({ status: 'error', code: 'FORBIDDEN' });
  });

  it('automatically falls back to the latest available formal quarter when an explicitly requested quarter has no data', async () => {
    const { call, settings } = toolsFixture();
    settings.missingMetricPeriod = q3;
    const metricsOut = await call('query_market_metrics', { period: q3, metric: 'rent', submarkets: ['CBD'] });
    expect(metricsOut).toMatchObject({
      status: 'ok',
      table: { rows: [expect.objectContaining({ cells: expect.objectContaining({ value: expect.objectContaining({ kind: 'number' }) }) })] },
    });
    expect(metricsOut.status === 'ok' ? metricsOut.limitations : []).toEqual(
      expect.arrayContaining([expect.stringContaining('2026-Q3 在当前范围内暂无正式数据，已自动采用库内最新可用季度 2026-Q2')]),
    );
    const searchOut = await call('search_buildings', { period: q3, submarkets: ['CBD'], includeQuarter: true });
    expect(searchOut).toMatchObject({ status: 'ok' });
    expect(searchOut.status === 'ok' ? searchOut.limitations : []).toEqual(
      expect.arrayContaining([expect.stringContaining('2026-Q3 在当前范围内暂无正式数据，已自动采用库内最新可用季度 2026-Q2')]),
    );
  });
});
