// @vitest-environment node
import { permissionFixture } from '@/src/lib/permissions/testing';
import { createClient } from '@supabase/supabase-js';
import { createHash } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readKnowledgePassage, HYBRID_KNOWLEDGE_VERSION } from '@/src/lib/shared-intelligence/knowledge';
import { PARSER_VERSION } from '@/src/lib/intelligence/knowledge/parser';
import { createEvidence, createEvidencePackage } from '@/src/lib/business-core/evidence';
import * as businessReads from '@/src/features/colliers-ai/server/tools/read';
import type { QueryResult } from '@/src/lib/intelligence/query/result';
import type { ConversationHistory } from '@/src/features/colliers-ai/server/conversations';
vi.mock('server-only', () => ({}));
const mocks = vi.hoisted(() => ({ read: vi.fn(), list: vi.fn(), verify: vi.fn() }));
vi.mock('@/src/features/colliers-ai/server/conversations', () => ({
  privateConversationStore: () => ({ read: mocks.read, list: mocks.list }),
}));
vi.mock('@/src/lib/business-core', async original => ({
  ...await original<typeof import('@/src/lib/business-core')>(),
  verifyQueryIdentity: mocks.verify,
}));
import { formatResearchGrade } from './researchGrade';
import { BENCHMARK_SCENARIOS, listAiWebReports, loadAiWebReport, selectAiReportComposition } from './aiReportService';

const actor = { actorId: 'u1', effectiveUserId: 'u1', sessionId: 's1', role: 'admin' };
afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
  vi.restoreAllMocks();
});
function metric(rent: number | null, vacant: number | null, quarter = 3) {
  return { record_year: 2026, record_quarter: quarter, total_area: 100, net_effective_rent: rent, vacant_area: vacant,
    is_locked: true, is_draft: false };
}
function row(id: string, submarket: string, grade: string, ...metrics: ReturnType<typeof metric>[]) {
  return { id, name: id, submarket, grade, building_metrics: metrics };
}
function client(tables: Record<string, object[]>) {
  return createClient('http://local.invalid', 'test', { auth: { persistSession: false }, global: { fetch: async input => {
    const url = new URL(String(input));
    const data = tables[url.pathname.split('/').at(-1)!];
    // The unavailable relation stays unavailable on retry. The fixture needs no backoff.
    if (!data) return Response.json({ message: 'relation unavailable' }, { status: 503, headers: { 'Retry-After': '0' } });
    const offset = Number(url.searchParams.get('offset'));
    return Response.json(data.slice(offset, offset + Number(url.searchParams.get('limit') || data.length)));
  } } });
}

describe('AI research report services', () => {
  it.each(['revoked', 'replaced'])('rechecks %s knowledge in replay and removes dependent saved prose', async change => {
    vi.stubEnv('AI_QUERY_AUDIT_ENCRYPTION_KEY', '1'.repeat(64));
    const id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const sessionId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
    const replayActor = { actorId: id, effectiveUserId: id, sessionId, role: 'admin' };
    const identity = { ...replayActor, expiresAt: Date.now() + 60_000 };
    const revision = '2'.repeat(64);
    const excerpt = '只在当前楼书版本内有效的约定';
    const passage = { documentId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
      chunkId: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', buildingId: id, buildingName: '样本楼',
      submarket: 'CBD', title: '内部楼书', documentType: 'application/pdf', sourceVersion: '3'.repeat(64),
      sourceSha256: '4'.repeat(64), chunkSha256: createHash('sha256').update(excerpt).digest('hex'),
      parserVersion: PARSER_VERSION, pageNumber: 3, sectionLabel: null, lineStart: null, lineEnd: null,
      locator: '第 3 页', excerpt, classification: 'internal' };
    let changed = false;
    const requests = vi.fn(async (input: RequestInfo | URL) => {
      const endpoint = new URL(String(input)).pathname.split('/').at(-1);
      if (endpoint === 'ai_query_authority') return Response.json({
        allowed: true, access_policy: 'unified-role/1', permission_context: permissionFixture(), actor_id: id, effective_user_id: id, session_id: sessionId,
        permission_revision: revision, policy_version: '1', capabilities: ['query:catalog'], fields: [],
        all_submarkets: true, submarkets: [], all_buildings: true, building_ids: [],
      });
      if (endpoint !== 'ai_knowledge_read_passage') return new Response(null, { status: 404 });
      if (changed && change === 'revoked') return Response.json({ allowed: false });
      return Response.json({ allowed: true, version: HYBRID_KNOWLEDGE_VERSION, permission_revision: revision,
        passage: changed ? { ...passage, sourceVersion: '5'.repeat(64) } : passage,
        original: { storagePath: `${id}/${passage.documentId}/original.pdf`, originalName: 'fixture.pdf',
          mimeType: 'application/pdf', fileSize: 200 } });
    });
    const db = createClient('https://example.invalid', 'fixture-only', { auth: { persistSession: false }, global: { fetch: requests } });
    const request = new Request('https://example.invalid/api/research/ai/' + id, { headers: { Authorization: 'Bearer fixture' } });
    const input = { documentId: passage.documentId, chunkId: passage.chunkId, expectedSourceSha256: passage.sourceSha256 };
    const original = await readKnowledgePassage({ client: db, identity, signal: request.signal }, input);
    if (!original.allowed) throw new Error('fixture passage could not be read');
    const turn = (index: number, answer: string): ConversationHistory['turns'][number] => ({
      user: { id: 'user-' + index, role: 'user', parts: [{ type: 'text', text: '选址问题 ' + index }] },
      assistant: { id: 'answer-' + index, role: 'assistant', parts: [{ type: 'text', text: answer }] }, evidence: [],
    });
    const cited = turn(2, '旧约定摘要 ' + excerpt);
    cited.evidence.push({ name: 'read_knowledge_passage', toolCallId: 'read', input, evidence: [original.evidence], knowledgeRevision: revision });
    cited.assistant.parts.push({ type: 'dynamic-tool', toolName: 'read_knowledge_passage', toolCallId: 'read',
      state: 'output-available', input, output: { status: 'ok', excerpt } });
    const history: ConversationHistory = {
      conversation: { ...identity, id, title: '自定义研报标题', createdAt: '2026-12-04T00:00:00Z', permissionRevision: revision },
      turns: [turn(1, '合法的既有摘要'), cited, turn(3, '追问复述 ' + excerpt)],
    };
    mocks.verify.mockResolvedValue(identity);
    mocks.read.mockResolvedValue(history);
    const before = await loadAiWebReport(db, id, replayActor, request);
    expect(before?.headline).toBe('自定义研报标题');
    expect(before?.executiveSummary).toContain(excerpt);
    expect(before?.table.rows).toHaveLength(1);

    changed = true;
    const after = await loadAiWebReport(db, id, replayActor, request);
    expect(after?.sections).toHaveLength(3);
    expect(after?.sections[0].body).toBe('合法的既有摘要');
    expect(after?.sections[1].body).not.toContain(excerpt);
    expect(after?.executiveSummary).not.toContain(excerpt);
    expect(after?.sections[1].evidenceRefs).toEqual([]);
    expect(after?.table.rows).toEqual([]);
    expect(after?.evidence.sources).toEqual([]);
    expect(JSON.stringify(after)).not.toContain(excerpt);
    expect(JSON.stringify(after)).not.toContain('旧约定摘要');
    expect(JSON.stringify(after)).not.toContain('追问复述');
    expect(requests.mock.calls.filter(([url]) => String(url).endsWith('/ai_knowledge_read_passage'))).toHaveLength(3);
  });

  it('revalidates saved business projections and withholds visuals and exports after permission changes', async () => {
    vi.stubEnv('AI_QUERY_AUDIT_ENCRYPTION_KEY', '1'.repeat(64));
    const id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const sessionId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
    const identity = { actorId: id, effectiveUserId: id, role: 'admin', sessionId, expiresAt: Date.now() + 60_000 };
    const revision = '2'.repeat(64);
    const makeEvidence = (permissionRevision: string) => createEvidence({ sourceType: 'fixture', sourceVersion: '1', observedAt: null,
      entityIds: [], metric: 'test', period: null, unit: null, scope: null, value: null, quality: null,
      accessPolicy: { actorId: id, effectiveUserId: id, sessionId, classification: 'internal', exportAllowedAtRead: true,
        externalModel: 'prohibited', permissionRevision, policyVersion: '1' },
    });
    const primary = makeEvidence(revision);
    const { evidenceId, digest } = primary;
    const table: QueryResult['table'] = { id: 'table', columns: [{ key: 'name', label: '楼宇', unit: null }],
      rows: [{ entityId: id, cells: { name: { kind: 'text', value: '样本楼', sourceIds: [] } } }] };
    const request = new Request('https://example.invalid/api/research/ai/' + id);
    let currentRevision = revision;
    let exportAllowed = true;
    let lostProjection = false;
    const result: QueryResult = { resultId: id, createdAt: '2026-12-04T00:00:00Z', snapshotId: revision,
      dataVersion: revision, scopeFingerprint: revision, registryVersion: 'fixture/1', operation: 'list',
      parameters: {}, table, analysis: null, sources: [], limitations: [],
    };
    const unlinked = { ...result, table: { ...table, rows: [{ ...table.rows[0], entityId: 'unlinked' }] } };
    const emptyAssets = { ...result, table: { ...table, rows: [] } };
    const refreshRead = vi.spyOn(businessReads, 'readBusinessTool').mockImplementation(async (_context, tool) => {
      if ((lostProjection && tool === 'search_buildings') || (currentRevision !== revision && tool === 'get_building_assets')) {
        throw new Error('QUERY_DENIED');
      }
      return {
        evidence: createEvidencePackage([makeEvidence(currentRevision)]),
        result: lostProjection && tool === 'query_inventory' ? { ...result, table: { ...table, rows: [] } }
          : tool === 'rank_buildings' ? unlinked : tool === 'get_building_assets' ? emptyAssets : result,
      };
    });
    const db = createClient('https://example.invalid', 'fixture-only', { auth: { persistSession: false }, global: { fetch: async () => Response.json({
      allowed: true, access_policy: 'unified-role/1', permission_context: permissionFixture(), actor_id: id, effective_user_id: id, session_id: sessionId,
      permission_revision: currentRevision, policy_version: '1', capabilities: ['query:catalog', ...(exportAllowed ? ['export:internal'] : [])], fields: [],
      all_submarkets: true, submarkets: [], all_buildings: true, building_ids: [],
    }) } });
    const outputs = [
      { name: 'query_inventory', status: 'ok', exportableRows: [id] },
      { name: 'search_buildings', status: 'ok', exportableRows: [id] },
      { name: 'rank_buildings', status: 'ok', exportableRows: undefined },
      { name: 'query_market_metrics', status: 'no_data', exportableRows: undefined },
      { name: 'get_building_assets', status: 'ok', exportableRows: undefined },
    ] as const;
    const history: ConversationHistory = {
      conversation: { ...identity, id, createdAt: '2026-12-04T00:00:00Z', permissionRevision: revision },
      turns: [{
        user: { id: 'ask', role: 'user', parts: [{ type: 'text', text: '查看楼宇' }] },
        assistant: { id: 'result', role: 'assistant', parts: outputs.map(({ name, ...output }) => ({
          type: 'dynamic-tool', toolName: name, toolCallId: name, state: 'output-available', input: {},
          output: { ...output, table: name === 'get_building_assets' ? emptyAssets.table : table, evidence: [primary] },
        })) },
        evidence: outputs.map(({ name }) => ({
          name, toolCallId: name, input: {}, evidence: [primary],
          result: name === 'rank_buildings' ? unlinked : name === 'get_building_assets' ? emptyAssets : result,
        })),
      }],
    };
    mocks.verify.mockResolvedValue(identity);
    mocks.read.mockResolvedValue(history);
    const report = await loadAiWebReport(db, id, identity, request);
    expect(report?.richVisuals).toHaveLength(3);
    expect(report?.richVisuals).toMatchObject([
      { turnIndex: 0, toolName: 'query_inventory', table, exportReference: { evidenceId, digest }, clientExportable: false },
      { turnIndex: 0, toolName: 'search_buildings', table, exportReference: { evidenceId, digest }, clientExportable: true },
      { turnIndex: 0, toolName: 'rank_buildings', table: { rows: [{ entityId: 'unlinked' }] } },
    ]);
    expect(report?.richVisuals?.[2]).not.toHaveProperty('exportReference');
    // Replay refreshes controlled receipts, including an empty result, before verifying report visuals.
    expect(refreshRead.mock.calls.map(([, tool]) => tool)).toEqual([
      'query_inventory', 'get_building_assets', 'query_inventory', 'search_buildings', 'rank_buildings',
    ]);

    exportAllowed = false;
    const readOnly = await loadAiWebReport(db, id, identity, request);
    expect(readOnly?.richVisuals).toHaveLength(3);
    expect(readOnly?.richVisuals?.every(item => !item.exportReference)).toBe(true);

    lostProjection = true;
    const scoped = await loadAiWebReport(db, id, identity, request);
    expect(scoped?.richVisuals?.map(item => item.toolName)).toEqual(['rank_buildings']);
    expect(scoped?.citedBuildings).toEqual([]);

    refreshRead.mockClear();
    lostProjection = false;
    currentRevision = '3'.repeat(64);
    const revoked = await loadAiWebReport(db, id, identity, request);
    expect(revoked?.richVisuals).toBeUndefined();
    expect(revoked?.citedBuildings).toEqual([]);
    expect(refreshRead.mock.calls.map(([, tool]) => tool)).toEqual(['query_inventory', 'get_building_assets']);
  });

  it('labels catalogue grades in Chinese without changing the stored code', () => {
    expect(['P', 'A ', 'B', 'BP', '超甲级', '未分类', null].map(formatResearchGrade))
      .toEqual(['超甲级', '甲级', '乙级', '产业园', '超甲级', '未分类', null]);
  });
  it('selects the report composition from the question', () => {
    expect(selectAiReportComposition('分析未来供应')).toBe('supply_outlook');
    expect(selectAiReportComposition('选址')).toBe('site_selection');
    expect(selectAiReportComposition('多个资产比较')).toBe('asset_comparison');
    expect(selectAiReportComposition('比较片区')).toBe('submarket_comparison');
  });
  it('uses the latest formal quarter, excludes other products and responds to reversed gaps', async () => {
    const db = client({ buildings: [
      row('核心一', 'CBD', 'A', metric(100, 0), { ...metric(999, 20, 4), is_draft: true }),
      row('核心三', 'CBD', 'A', metric(100, 0)),
      row('望京二', '望京酒仙桥', 'B', metric(200, 20)),
      row('核心二', 'CBD', 'P', metric(200, 10, 2)),
      row('望京一', '望京酒仙桥', 'B', metric(200, 20)),
      row('园区一', '望京酒仙桥', 'BP', metric(999, 88)),
    ] });
    expect(await listAiWebReports(db, actor)).toHaveLength(BENCHMARK_SCENARIOS.length);
    const report = await loadAiWebReport(db, 'benchmark-cbd-vs-wangjing', actor);
    expect(report?.headline).toContain('低 100');
    expect(report?.chart.items.map(i => [i.primaryValue, i.secondaryValue])).toEqual([[100, 0], [200, 20]]);
    expect(report?.citedBuildings.map(b => b.name).sort()).toEqual(['核心一', '核心三', '望京一', '望京二'].sort());
    expect(report?.evidence.sources.at(-1)?.period).toBe('2026Q3');
    expect(report?.table.rows[0].cells.grade).toBe('甲级');
    expect(report?.citedBuildings[0].grade).toBe('A');
    expect(report?.evidence.verified).toBe(true);
    const site = await loadAiWebReport(db, 'benchmark-site-selection', actor);
    expect(site?.citedBuildings.map(b => b.name).sort()).toEqual(['望京一', '望京二'].sort());
    const assets = await loadAiWebReport(db, 'benchmark-asset-comparison', actor);
    expect(assets?.citedBuildings).toHaveLength(4);
  });
  it('shows enough precision to reproduce the vacancy gap without rounding either input first', async () => {
    const office = (name: string, market: string, vacant: number) => row(name, market, 'A', metric(100, vacant));
    const db = client({ buildings: [
      office('CBD一', 'CBD', 16.324821943), office('CBD二', 'CBD', 16.324821943),
      office('望京一', '望京-酒仙桥', 17.566850510), office('望京二', '望京-酒仙桥', 17.566850510),
    ] });
    const report = await loadAiWebReport(db, 'benchmark-cbd-vs-wangjing', actor);
    expect(report?.chart.items.map(item => item.secondaryValue)).toEqual([16.325, 17.567]);
    expect(report?.keyMetrics.find(metric => metric.label === '空置率差额')?.value).toBe('-1.2 个百分点');
  });
  it('compares every park before truncating the representative building list', async () => {
    const buildings = Array.from({ length: 10 }, (_, i) => row('园区' + i, i === 9 ? '上地' : '亦庄', 'BP', metric(90 + i, 10)));
    const report = await loadAiWebReport(client({ buildings }), 'benchmark-park-comparison', actor);
    expect(report?.citedBuildings).toHaveLength(8);
    expect(report?.chart.items).toHaveLength(2);
    expect(report?.keyMetrics[0].value).toBe('10 栋');
  });
  it('reads only confirmed office / park future supply, distinguishes unknown area and year, and reports query failures', async () => {
    const supply = { id: 'a', grade: 'A', name: '项目', status: 'future', submarket: '通州', total_area: null, launch_year: null };
    const db = client({ future_supplies: [supply, { ...supply, id: 'b', is_entered_market: true }, { ...supply, id: 'c', status: 'pending' },
      { ...supply, id: 'd', type: '商业' }, { ...supply, id: 'e', submarket: '丽泽', launch_year: '2027', total_area: 120000 }] });
    const report = await loadAiWebReport(db, 'benchmark-future-supply', actor);
    expect(report?.chart.items.map(i => i.primaryValue)).toEqual([12, null]);
    expect(report?.table.rows).toHaveLength(2);
    expect(report?.keyMetrics.at(-1)?.value).toBe('2027');
    expect(report?.table.rows.at(-1)?.cells.area).toBeNull();
    await expect(loadAiWebReport(client({}), 'benchmark-future-supply', actor)).rejects.toBeTruthy();
    await expect(loadAiWebReport(client({}), 'benchmark-asset-comparison', actor)).rejects.toBeTruthy();
    const empty = await loadAiWebReport(client({ buildings: [] }), 'benchmark-cbd-vs-wangjing', actor);
    expect(empty?.headline).toContain('不足以比较');
    expect(empty?.chart.items.every(i => i.primaryValue === null && i.secondaryValue === null)).toBe(true);
  });

  it('surfaces real saved conversation titles and infers composition when listing AI reports', async () => {
    vi.stubEnv('AI_QUERY_AUDIT_ENCRYPTION_KEY', '1'.repeat(64));
    mocks.list.mockResolvedValueOnce([
      { id: '11111111-1111-4111-8111-111111111111', createdAt: '2026-12-06T09:00:00Z', title: '望京 3000 ㎡ 选址推荐' },
      { id: '22222222-2222-4222-8222-222222222222', createdAt: '2026-12-05T09:00:00Z' },
    ]);
    const items = await listAiWebReports(client({}), actor);
    const saved = items.filter(item => item.sourceKind === 'v2_conversation');
    expect(saved).toHaveLength(2);
    expect(saved[0].title).toBe('望京 3000 ㎡ 选址推荐');
    expect(saved[0].composition).toBe('site_selection');
    expect(saved[0].tag).toBe('我的研报');
    expect(saved[1].title).toBe('AI 研究会话（2026-12-05）');
  });
});
