// @vitest-environment node
import { createHash } from 'node:crypto';
import { POST as download } from '@/src/app/api/intelligence/pitch/v2/download/route';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { buildingId, cbdBuildingId, dataAuthority, fixture, identity } from '@/src/features/colliers-ai/server/testFixture';
import { decryptAuditContent } from '@/src/lib/intelligence/query/auditCrypto';
import { parsePitchBriefSpec } from '../brief-spec';
import { hasConfirmedLeaseCostAssumptions } from '../cost-model';
import type { PitchEvidenceRequest, PitchEvidenceResult } from '../evidence-contract';
import { buildVerifiedFactLedger, compactFactLedger } from '../fact-ledger';
import { publicPitchModelText } from '../model-input';
import { generateDeckFromOutline } from '../generator';
import { pitchIntent, planPitchOutline, selectPitchCandidates } from '../planner';
import { pitchMarketSource } from '../market-request';
import { ensureEnglishPitchContent } from '../localized-copy';
import type { PitchOutlinePlan } from '../outline-types';
import type { PitchDeck } from '../types';
import { matchesRetrievedEvidencePage, pitchRetrievedEvidencePage } from '../retrieved-evidence-page';
import { createPitchDataPort, type PitchDataPort } from '../server-data';
import { extendPitchEvidenceReceipt, issuePitchSourceReceipt, readPitchSourceReceipt } from '../server-source-receipt';
import { auditPitchDeck } from '../visual-audit';
import { preparePitchExportDeck } from '../export-content';

vi.mock('server-only', () => ({}));
const { downloadContext } = vi.hoisted(() => ({ downloadContext: vi.fn() }));
vi.mock('@/src/lib/pitch-v2/http', async original => {
  const actual = await original<typeof import('@/src/lib/pitch-v2/http')>();
  return { ...actual, withPitchRequest: (handler: (context: unknown, summarize: () => void) => Promise<Response>) => async (request: Request) => {
    try { return await handler({ request, ...downloadContext() }, () => {}); }
    catch (error) { return actual.pitchFailure(error); }
  } };
});

beforeEach(() => {
  vi.stubEnv('AI_QUERY_AUDIT_KEY_ID', 'pitch-local-test');
  vi.stubEnv('AI_QUERY_AUDIT_ENCRYPTION_KEY', '1'.repeat(64));
  vi.stubEnv('AI_QUERY_AUDIT_DIGEST_KEY', '2'.repeat(64));
  vi.stubEnv('SUPABASE_SECRET_KEY', 'pitch-evidence-local-test');
});
afterEach(() => vi.unstubAllEnvs());

function serverFixture(settings?: (db: ReturnType<typeof fixture>) => void) {
  const db = fixture();
  settings?.(db);
  const actor = identity();
  const userClient = { from(table: string) {
    const query = {
      select: () => query, in: () => query, is: () => query, not: () => query,
      eq: () => query, order: () => query, range: () => query,
      abortSignal: async () => ({ error: null, data: table === 'buildings' ? db.catalogBuildings.map(building => ({
        ...building, grade: 'A', completion_year: '2020', former_names: [], location_lat: null, location_lng: null,
      })) : [] }),
    };
    return query;
  } } as unknown as SupabaseClient;
  const authority = { ...dataAuthority, source: 'pitch' as const,
    ...(db.settings.authorizedBuildings && { allBuildings: false, buildingIds: db.settings.authorizedBuildings }) };
  const ports = createPitchDataPort({ client: db.client, userClient, actor, authority, request: new Request('https://example.test/plan') });
  const toolEvents = () => db.calls.filter(call => call.args.p_kind === 'tool_finished').map(({ args }) =>
    JSON.parse(decryptAuditContent(args.p_cipher, { requestId: String(args.p_request_id), eventId: String(args.p_event_id),
      actorId: actor.actorId, effectiveUserId: actor.effectiveUserId }, new Map([['pitch-local-test', Buffer.from('1'.repeat(64), 'hex')]]))).content);
  return { db, actor, ports, toolEvents };
}

it('只采用逐字摘录，并以原始人数和期间核算面积及总预算', () => {
  const prompt = '金融行业，受众：财务委员会。团队规模 150 人，人均 12 平方米。年度预算 120 万元。必须在金融街。';
  const parsed = parsePitchBriefSpec(prompt, prompt.replace('年度预算 120 万元。', ''), {
    industry: '金融行业', audience: '财务委员会', coreIssues: ['12 万元/月', '必须在金融街'],
  });
  expect(parsed).toMatchObject({ headcount: 150, headcountAreaSqm: 1800, areaPerPerson: 12, industry: '金融行业', audience: '财务委员会',
    coreIssues: ['必须在金融街'], hardBudget: true, budget: { total: { period: 'year', amount: 1_200_000 } } });
  const packagePrompt = '办公租赁全期总包控制在 360 万元。租期 3 年。';
  expect(parsePitchBriefSpec(packagePrompt, publicPitchModelText(packagePrompt, true)).budget.total)
    .toEqual({ amount: 3_600_000, period: 'term' });
  expect(publicPitchModelText(packagePrompt, true)).toContain('360 万元');
});

it('真实取数拒绝越权与撤权，工具审计记录状态及事实编号', async () => {
  const { db, ports, toolEvents } = serverFixture(fixture => { fixture.settings.authorizedBuildings = [buildingId]; });
  await expect(ports.readEvidence!({ tool: 'same_building_transactions', buildingIds: [cbdBuildingId] }))
    .resolves.toEqual({ status: 'denied', facts: [] });
  expect(db.calls.some(({ name }) => name === 'ai_lease_research_snapshot')).toBe(false);
  const request = { tool: 'search_buildings', buildingIds: [buildingId], period: '2026-Q2', metrics: ['vacancyRate'] } as const;
  const result = await ports.readEvidence!({ ...request, buildingIds: [...request.buildingIds], metrics: [...request.metrics] });
  expect(result.status).toBe('ok');
  expect(result.facts).toEqual([expect.objectContaining({ label: '空置率', subject: '合成金融大厦', value: '12%', modelAllowed: true })]);
  expect(toolEvents()).toEqual([
    { tool: 'same_building_transactions', status: 'denied', evidence: [] },
    { tool: 'search_buildings', status: 'ok', evidence: [result.facts[0].id] },
  ]);
  expect(pitchRetrievedEvidencePage(result.reference!, result.facts, 'zh', true)?.sections[0].body).toContain('空置率 12%');
  await expect(ports.replayEvidence!(result.reference!)).resolves.toEqual(result.facts);
  await expect(ports.replayEvidence!({ ...result.reference!, version: 'b'.repeat(64) })).rejects.toThrow('PITCH_SOURCE_CHANGED');
  db.settings.revision = 'c'.repeat(64);
  await expect(ports.replayEvidence!(result.reference!)).rejects.toThrow('PITCH_SOURCE_CHANGED');
  expect(toolEvents().at(-1).status).toBe('denied');
});

it('审计配置缺失时在业务读取之前停止', async () => {
  vi.stubEnv('AI_QUERY_AUDIT_KEY_ID', undefined);
  const { db, ports } = serverFixture();
  await expect(ports.readEvidence!({ tool: 'search_buildings', buildingIds: [buildingId] }))
    .resolves.toEqual({ status: 'error', facts: [] });
  expect(db.calls).toEqual([]);
});

it('楼宇已命中但没有提供指定指标时仍保留成功状态', async () => {
  const { ports } = serverFixture();
  await expect(ports.readEvidence!({ tool: 'search_buildings', buildingIds: [buildingId], period: '2026-Q2', metrics: ['askingRent'] }))
    .resolves.toMatchObject({ status: 'ok', facts: [], buildings: [{ id: buildingId }] });
});

it('同楼成交走可导出的聚合数据，禁止进入写作模型', async () => {
  const { ports, toolEvents, db } = serverFixture();
  const args: PitchEvidenceRequest = { tool: 'same_building_transactions', buildingIds: [buildingId], from: '2026-01-01', to: '2026-12-01' };
  const result = await ports.readEvidence!(args);
  expect(result.facts[0]).toMatchObject({ source: '高力国际成交汇总', period: '2026-01-01 至 2026-12-01', modelAllowed: false });
  expect(toolEvents()[0]).toMatchObject({ status: 'ok', evidence: result.facts.map(fact => fact.id) });
  db.settings.export = false;
  await expect(ports.readEvidence!(args)).resolves.toEqual({ status: 'denied', facts: [] });
});

it.each(['admin', 'editor'] as const)('同楼成交默认只统计当前记录 (%s)', async role => {
  const { ports } = serverFixture(({ settings }) => { settings.role = role; settings.includeHistoricalDeals = true; });
  const result = await ports.readEvidence!({
    tool: 'same_building_transactions', buildingIds: [buildingId], from: '2026-01-01', to: '2026-12-01',
  });
  expect(result.status).toBe('ok');
  expect(result.facts[0]?.value).toMatch(/成交记录数 13(?:\D|$)/);
});

it('楼书只引用许可的条款，原件撤权和分类变更阻断重放', async () => {
  const { ports, db, toolEvents } = serverFixture();
  const excerpt = '吊顶下净高 2.80 米。';
  const passage = db.knowledge.passages[0];
  Object.assign(passage, { title: '正式楼书', excerpt, chunkSha256: createHash('sha256').update(excerpt).digest('hex') });
  const request: PitchEvidenceRequest = { tool: 'search_brochures', buildingIds: [buildingId], query: '净高' };
  const result = await ports.readEvidence!(request);
  expect(result.facts).toEqual([expect.objectContaining({ label: '净高与层高', subject: '合成金融大厦', value: '吊顶下净高 2.80 米', modelAllowed: false })]);
  expect(toolEvents()[0]).toMatchObject({ status: 'ok', evidence: result.facts.map(({ id }) => id) });
  db.knowledge.revision = 'd'.repeat(64);
  await expect(ports.replayEvidence!(result.reference!)).rejects.toThrow('PITCH_SOURCE_CHANGED');
  Object.assign(passage, { classification: 'restricted' });
  await expect(ports.readEvidence!(request)).resolves.toEqual({ status: 'denied', facts: [] });
});

it('楼层销控复用模块自身权限和导出资格', async () => {
  const { ports, db } = serverFixture();
  const request: PitchEvidenceRequest = { tool: 'floor_availability', buildingIds: [buildingId] };
  const result = await ports.readEvidence!(request);
  expect(result.facts[0]).toMatchObject({ source: '楼层销控来源快照', modelAllowed: false });
  db.settings.stackingPolicy = () => ({ export: false });
  await expect(ports.replayEvidence!(result.reference!)).rejects.toThrow('PITCH_SOURCE_CHANGED');
  await expect(ports.readEvidence!(request)).resolves.toEqual({ status: 'denied', facts: [] });
  db.settings.stackingPolicy = undefined;
  db.settings.role = 'editor';
  db.calls.length = 0;
  await expect(ports.readEvidence!(request)).resolves.toEqual({ status: 'denied', facts: [] });
  expect(db.calls.some(({ args }) => (args.p_plan as { tool?: string } | undefined)?.tool === 'query_stacking_plan')).toBe(false);
});

it('有审计的独立候选查询最多放宽两次，经典与引导流程保留硬预算和商圈', async () => {
  const building = { id: cbdBuildingId, name: '合成中心', submarket: 'CBD', effectiveRent: 250,
    vacantArea: 900, quarterLabel: '2026-Q2' };
  const searchBuildings = vi.fn<PitchDataPort['searchBuildings']>(async () => [building]);
  const readEvidence = vi.fn<(request: PitchEvidenceRequest) => Promise<PitchEvidenceResult>>(async request => {
    if (request.tool !== 'search_buildings' || request.minAreaSqm) return { status: 'empty', facts: [] };
    return { status: 'ok', buildings: [building], facts: [] };
  });
  const ports: PitchDataPort = { searchBuildings, readEvidence, getMarketTrends: vi.fn(), searchBrochureHighlights: vi.fn(),
    readAiReference: vi.fn(), readTopic: vi.fn() };
  const input = { prompt: 'CBD 办公选址。团队规模 120 人。预算不能超过 260 元/㎡/月。' };
  for (const variant of [input, { ...input, authoring: 'guided' as const }]) {
    readEvidence.mockClear();
    const plan = await planPitchOutline(variant, ports);
    expect(plan.assumptions.areaSqm).toBe(1200);
    expect(plan.areaEstimate).toEqual({ headcount: 120, sqmPerPerson: 10 });
    const withTerm = { ...plan, assumptions: { ...plan.assumptions, termMonths: 27 } };
    expect(hasConfirmedLeaseCostAssumptions(withTerm)).toBe(false);
    expect(hasConfirmedLeaseCostAssumptions({ ...withTerm, confirmedCostFields: ['areaSqm'] })).toBe(true);
    expect(plan.candidates[0]).toMatchObject({ matchStatus: 'relaxed', matchReason: expect.stringContaining('面积低于目标下限') });
    const searches = readEvidence.mock.calls.map(([args]) => args).filter(args => args.tool === 'search_buildings');
    expect(searches).toHaveLength(2);
    expect(searches[0]).toMatchObject({ submarkets: ['CBD'], maxRentPerMonth: 260, minAreaSqm: 1200 });
    expect(searches[1]).toMatchObject({ submarkets: ['CBD'], maxRentPerMonth: 260, relaxed: ['area'] });
  }
  const secured = await planPitchOutline({ ...input, prompt: '只看 CBD，必须不少于 1200 ㎡，预算上限 260 元/㎡/月。' }, ports);
  expect(secured.candidates).toEqual([]);
  readEvidence.mockResolvedValue({ status: 'error', facts: [] });
  const unavailable = await planPitchOutline(input, ports);
  expect(unavailable.candidates).toEqual([]);
  expect(searchBuildings).not.toHaveBeenCalled();
  expect(ports.getMarketTrends).not.toHaveBeenCalled();
});

it('真实研报观点入账，生成可复核来源页且不披露受限观点给模型', async () => {
  const { actor, ports, toolEvents, db } = serverFixture();
  const directEvidence = vi.fn(async ({ execute }: { execute: (tool: 'search_research') => Promise<PitchEvidenceResult> }) => {
    await execute('search_research');
    await execute('search_research');
  });
  const plan = await planPitchOutline({ prompt: '北京正式季度研报观点，关注净吸纳量和市场展望。',
    scenario: 'quarterly-brief', authoring: 'guided', pageCount: 4 }, ports, { directEvidence });
  const reference = plan.retrievedEvidence?.find(item => item.request.tool === 'search_research');
  expect(reference).toBeDefined();
  expect(toolEvents().filter(event => event.tool === 'search_research')).toHaveLength(1);
  const facts = await ports.replayEvidence!(reference!);
  expect(facts[0]).toMatchObject({ source: expect.stringMatching(/高力国际|北京写字楼/), modelAllowed: false });
  const ledger = buildVerifiedFactLedger({ plan, retrievedFacts: facts });
  expect(ledger.facts).toEqual(expect.arrayContaining([expect.objectContaining({ source: 'retrieved', value: facts[0].value, reference: facts[0].id })]));
  expect(compactFactLedger(ledger).some(fact => fact.source === 'retrieved')).toBe(false);
  let captured: Parameters<typeof issuePitchSourceReceipt>[2];
  const deck = await generateDeckFromOutline(plan, ports, { captureSources: sources => { captured = sources; } });
  const expected = pitchRetrievedEvidencePage(reference!, facts, deck.language);
  const sourcePage = deck.slides.find(page => page.id === expected?.id)!;
  expect(deck.restrictedSource).toBe(true);
  expect(matchesRetrievedEvidencePage(sourcePage, expected)).toBe(true);
  expect(matchesRetrievedEvidencePage({ ...sourcePage, title: '篡改' }, expected)).toBe(false);
  const signed = issuePitchSourceReceipt(deck, plan, captured, actor.actorId);
  expect(readPitchSourceReceipt(signed, actor.actorId)?.retrievedEvidence).toContainEqual(reference);
  expect(auditPitchDeck(deck).filter(issue => issue.slideId === sourcePage.id)).toEqual([]);
  downloadContext.mockReturnValue({ client: db.client, actor, authority: dataAuthority, ports: () => ports });
  const request = (patch?: { title?: string; id?: string }) => new Request('https://example.test/download', { method: 'POST', body: JSON.stringify({
    plan, format: 'pptx', deck: { ...signed, slides: signed.slides.filter(page => page.id === sourcePage.id)
      .map(page => ({ ...page, ...patch })) },
  }) });
  const response = await download(request());
  expect(response.status).toBe(200);
  expect(new Uint8Array(await response.arrayBuffer()).slice(0, 4)).toEqual(Uint8Array.of(80, 75, 3, 4));
  expect((await download(request({ title: '伪造来源' }))).status).toBe(409);
  expect((await download(request({ id: '伪造页面标识' }))).status).toBe(409);
  db.settings.export = false;
  expect((await download(request())).status).toBe(409);
});


const sourcePlan: PitchOutlinePlan = {
  title: '办公市场证据', prompt: '以书面资料为依据', clientSummary: '核对市场与项目资料', themeId: 'colliers-official',
  assumptions: { areaSqm: 1, termMonths: 1, fitOutPerSqm: 0, depositMonths: 0 }, candidates: [], dataNotes: [], engineMode: 'structured',
  slides: [{ id: 'opening', kind: 'freeform', variant: 'open-story', title: '市场与项目资料', purpose: '核对书面资料' }],
};
const sourceDeck: PitchDeck = {
  title: sourcePlan.title, themeId: sourcePlan.themeId, language: 'zh', slides: [{
    id: 'opening', kind: 'freeform', variant: 'open-story', title: '市场与项目资料', sections: [{ heading: '需核对', body: '核对书面资料' }],
  }],
};

it('keeps phone-shaped source UUIDs out of export text without weakening contact redaction', () => {
  const sourceRecordId = 'abcdefab-abcd-4abc-8abc-13800138000a';
  const deck = { ...sourceDeck, sourceRecordId, sourceReceipt: 'internal-receipt',
    slides: sourceDeck.slides.map(page => ({ ...page, sourceRecordId, subtitle: '联系电话 13800138000' })) };
  const original = structuredClone(deck);
  const exported = preparePitchExportDeck(deck);
  expect(exported.sourceRecordId).toBeUndefined();
  expect(exported.sourceReceipt).toBeUndefined();
  expect(exported.slides[0].sourceRecordId).toBeUndefined();
  expect(exported.slides[0].title).toBe(sourceDeck.slides[0].title);
  expect(JSON.stringify(exported)).not.toContain('13800138000');
  expect(deck).toEqual(original);
});

const supplementCases: { request: PitchEvidenceRequest; topic?: 'transactions' | 'floors' }[] = [
  { request: { tool: 'quarterly_market', submarkets: ['北京'], period: '2026-Q2' } },
  { request: { tool: 'same_building_transactions', buildingIds: [buildingId], from: '2026-01-01', to: '2026-12-01' }, topic: 'transactions' },
  { request: { tool: 'floor_availability', buildingIds: [buildingId] }, topic: 'floors' },
];

it.each(supplementCases)('通过签名原查询下载 $request.tool，旧专题仍按旧来源复核', async ({ request, topic }) => {
  const { ports, db, actor } = serverFixture();
  downloadContext.mockReturnValue({ client: db.client, actor, authority: dataAuthority, ports: () => ports });
  const { reference, facts, market } = await ports.readEvidence!(request);
  expect(reference).toBeDefined();
  const page = pitchRetrievedEvidencePage(reference!, facts, sourceDeck.language, true)!;
  const signed = extendPitchEvidenceReceipt({ ...sourceDeck, slides: [...sourceDeck.slides, page] }, undefined, actor.actorId, [reference!]);
  const loadTopic = vi.spyOn(ports, 'readTopic');
  const send = (deck: PitchDeck) => download(new Request('https://example.test/download', { method: 'POST', body: JSON.stringify({
    plan: sourcePlan, format: 'pptx', deck,
  }) }));
  const response = await send(signed);
  expect(response.status).toBe(200);
  expect(new Uint8Array(await response.arrayBuffer()).slice(0, 4)).toEqual(Uint8Array.of(80, 75, 3, 4));
  expect(loadTopic).not.toHaveBeenCalled();
  const oldPage = { ...page, id: 'legacy-topic' };
  // A second legacy page does not acquire permissions from an unrelated retrieved source receipt.
  expect((await send({ ...signed, slides: [...signed.slides, oldPage] })).status).toBe(409);
  expect((await send({ ...sourceDeck, slides: [page] })).status).toBe(409);
  const legacy = { ...sourceDeck, slides: [oldPage] };
  loadTopic.mockResolvedValue({ title: oldPage.title, caption: oldPage.sourceNote!, sections: oldPage.sections, available: true });
  const oldSource = topic ? { buildingIds: [buildingId], topics: [topic] }
    : { buildingIds: [], topics: [], market: pitchMarketSource(['北京'], market!.series.map(series => ({
      name: series.name, metric: series.metric ?? 'rent', periods: series.categories,
    })), market!.quarterLabel) };
  expect((await send(issuePitchSourceReceipt(legacy, sourcePlan, oldSource, actor.actorId))).status).toBe(200);
  if (topic) expect(loadTopic).toHaveBeenCalledWith(topic, [buildingId]);
}, 15_000);

it.each(['至少 1,200 ㎡', '1200 m² 及以上', 'at least 1200 sqm', '最低 0.12 万平方米',
  '面积 ≥ 1200 ㎡', '>=1200㎡', '面积＞＝１２００㎡'])('确定性下限 %s 不进入放宽', async area => {
  const prompt = 'CBD 办公选址。' + area;
  const proposal = { hardConstraints: [] };
  expect(parsePitchBriefSpec(prompt, prompt, proposal)).toMatchObject({ hardArea: true, hardMinimumAreaSqm: 1200 });
  const readEvidence = vi.fn<(request: PitchEvidenceRequest) => Promise<PitchEvidenceResult>>(async request => {
    if (request.tool !== 'search_buildings' || request.minAreaSqm) return { status: 'empty', facts: [] };
    return { status: 'ok', facts: [], buildings: [{ id: cbdBuildingId, name: '合成中心', submarket: 'CBD', vacantArea: 900 }] };
  });
  const ports: PitchDataPort = { searchBuildings: vi.fn(), readEvidence, getMarketTrends: vi.fn(), searchBrochureHighlights: vi.fn(),
    readAiReference: vi.fn(), readTopic: vi.fn() };
  const plan = await planPitchOutline({ prompt, authoring: 'guided', scenario: 'site-selection' }, ports, { parseBrief: async () => proposal });
  expect(plan.candidates).toEqual([]);
  expect(readEvidence.mock.calls.map(([request]) => request).filter(request => request.tool === 'search_buildings')).toEqual([
    expect.objectContaining({ minAreaSqm: 1200 }),
  ]);
});

it.each([
  { statuses: ['error'], attempts: 1 }, { statuses: ['denied'], attempts: 1 },
  { statuses: ['empty', 'error'], attempts: 2 }, { statuses: ['empty', 'denied'], attempts: 2 },
] as const)('检索状态 $statuses 不继续降档', async ({ statuses, attempts }) => {
  let count = 0;
  const readEvidence = vi.fn<(request: PitchEvidenceRequest) => Promise<PitchEvidenceResult>>(async request => {
    if (request.tool !== 'search_buildings') return { status: 'empty', facts: [] };
    const status = statuses[count++];
    if (status) return { status, facts: [] };
    return { status: 'ok', facts: [], buildings: [{ id: cbdBuildingId, name: '合成中心', submarket: 'CBD', vacantArea: 900 }] };
  });
  const ports: PitchDataPort = { searchBuildings: vi.fn(), readEvidence, getMarketTrends: vi.fn(), searchBrochureHighlights: vi.fn(),
    readAiReference: vi.fn(), readTopic: vi.fn() };
  const plan = await planPitchOutline({ prompt: 'CBD 办公选址。商圈可放宽。团队规模 120 人。', scenario: 'site-selection' }, ports);
  expect(count).toBe(attempts);
  expect(plan.candidates).toEqual([]);
  expect(plan.dataNotes.join(' ')).not.toMatch(/原条件无匹配|没有匹配楼宇/);
  expect(plan.dataNotes.join(' ')).toMatch(statuses.at(-1) === 'error' ? /查询暂不可用/ : /无法查询.*范围/);
});

it.each(['error', 'denied'] as const)('指定楼宇查询 %s 保留状态并停止扩大候选范围', async status => {
  const anchor = { id: buildingId, name: '合成旗舰大厦', submarket: 'CBD' };
  const linked = { id: cbdBuildingId, name: '合成补充大厦', submarket: 'CBD' };
  const note = status === 'error' ? /查询暂不可用/ : /无法查询.*范围/;
  const readEvidence = vi.fn<(request: PitchEvidenceRequest) => Promise<PitchEvidenceResult>>(async request => {
    if (request.tool !== 'search_buildings') return { status: 'empty', facts: [] };
    return request.query ? { status, facts: [] } : { status: 'ok', facts: [], buildings: [linked] };
  });
  const ports: PitchDataPort = { searchBuildings: vi.fn(), readEvidence, getMarketTrends: vi.fn(), searchBrochureHighlights: vi.fn(),
    readAiReference: vi.fn(), readTopic: vi.fn() };
  const single = await planPitchOutline({ prompt: '单楼推介。楼宇名称：合成旗舰大厦。', scenario: 'single-building' }, ports);
  expect(single.candidates).toEqual([]);
  expect(single.dataNotes.join(' ')).toMatch(note);
  expect(single.dataNotes.join(' ')).not.toContain('没有匹配楼宇');
  expect(readEvidence.mock.calls.map(([request]) => request)).toEqual([expect.objectContaining({ query: anchor.name })]);

  readEvidence.mockClear();
  const agency = await planPitchOutline({ prompt: '招商代理提案。楼宇名称：合成旗舰大厦。商圈：CBD。', pinnedBuildingIds: [linked.id] }, ports);
  expect(agency.scenario).toBe('landlord-leasing');
  expect(agency.authoring).toBeUndefined();
  expect(agency.candidates.map(({ id }) => id)).toEqual([linked.id]);
  expect(agency.dataNotes.join(' ')).toMatch(note);
  expect(readEvidence.mock.calls.map(([request]) => request).filter(request => request.tool === 'search_buildings')).toEqual([
    expect.objectContaining({ query: anchor.name }), expect.objectContaining({ buildingIds: [linked.id] }),
  ]);

  readEvidence.mockClear();
  readEvidence.mockImplementation(async request => {
    if (request.tool !== 'search_buildings') return { status: 'empty', facts: [] };
    return request.buildingIds ? { status, facts: [] } : { status: 'ok', facts: [], buildings: [anchor] };
  });
  const agencyWithFailedLink = await planPitchOutline({ prompt: '招商代理提案。楼宇名称：合成旗舰大厦。商圈：CBD。',
    pinnedBuildingIds: [linked.id] }, ports);
  expect(agencyWithFailedLink.candidates.map(({ id }) => id)).toEqual([anchor.id]);
  expect(agencyWithFailedLink.dataNotes.join(' ')).toMatch(note);
  expect(readEvidence.mock.calls.map(([request]) => request).filter(request => request.tool === 'search_buildings')).toEqual([
    expect.objectContaining({ query: anchor.name }), expect.objectContaining({ buildingIds: [linked.id] }),
  ]);
});

it('锁定楼宇清单部分分期查询被拒后保留已核验楼宇与真实状态', async () => {
  const accepted = { id: buildingId, name: '合成旗舰大厦', submarket: 'CBD' };
  const readEvidence = vi.fn<(request: PitchEvidenceRequest) => Promise<PitchEvidenceResult>>(async request =>
    request.tool === 'search_buildings' && request.buildingIds?.includes(accepted.id)
      ? { status: 'ok', facts: [], buildings: [accepted] } : { status: 'denied', facts: [] });
  const ports: PitchDataPort = { searchBuildings: vi.fn(), readEvidence, getMarketTrends: vi.fn(), searchBrochureHighlights: vi.fn(),
    readAiReference: vi.fn(), readTopic: vi.fn() };
  const input = { prompt: 'CBD 办公选址', pinnedBuildingIds: [accepted.id, cbdBuildingId] };
  const periods = { [accepted.id]: '2026-Q2', [cbdBuildingId]: '2026-Q3' };
  const result = await selectPitchCandidates(input, ports, pitchIntent(input.prompt), undefined, periods);
  expect(result).toMatchObject({ selected: [{ id: accepted.id, matchStatus: 'pinned' }], missingPins: true, searchStatus: 'denied' });
  expect(readEvidence.mock.calls.map(([request]) => request)).toEqual([
    expect.objectContaining({ buildingIds: [accepted.id], period: '2026-Q2' }),
    expect.objectContaining({ buildingIds: [cbdBuildingId], period: '2026-Q3' }),
  ]);
});

it('局部授权只返回指定商圈样本，全市混查也不推出全市结论', async () => {
  const { ports, db } = serverFixture(fixture => { fixture.settings.authorizedBuildings = [buildingId]; });
  await expect(ports.readEvidence!({ tool: 'quarterly_market', period: '2026-Q2' })).resolves.toMatchObject({ status: 'empty', facts: [] });
  expect(db.calls.some(call => call.name === 'pitch_query_snapshot_read')).toBe(false);
  const result = await ports.readEvidence!({ tool: 'quarterly_market', submarkets: ['北京', '金融街', 'CBD'], period: '2026-Q2' });
  expect(result.status).toBe('ok');
  expect(result.market?.series.map(series => series.name)).toEqual(['金融街', '金融街']);
  expect(result.market?.sourceNote).toContain('金融街部分楼宇');
  expect(result.facts).toEqual([expect.objectContaining({ label: '金融街净有效租金', source: expect.stringContaining('金融街部分楼宇') }),
    expect.objectContaining({ label: '金融街空置率', source: expect.stringContaining('金融街部分楼宇') })]);
  const source = pitchRetrievedEvidencePage(result.reference!, result.facts, 'zh', true)!;
  expect(source.sourceNote).toContain('金融街部分楼宇');
  expect(source.sections.map(section => section.heading).join(' ')).not.toContain('北京');
  expect(pitchRetrievedEvidencePage(result.reference!, result.facts, 'en', true)?.sourceNote).toContain('Partial sample in Financial Street');
  expect(ensureEnglishPitchContent({ sourceNote: result.market!.sourceNote }).sourceNote).toContain('Partial sample in Financial Street');
  const full = await serverFixture().ports.readEvidence!({ tool: 'quarterly_market', submarkets: ['北京'], period: '2026-Q2' });
  expect(full.facts[0]).toMatchObject({ label: '北京净有效租金', provenance: 'official_locked',
    source: expect.stringContaining('高力国际正式季度数据') });
});
