// @vitest-environment node
import { createHash } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import JSZip from 'jszip';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { POST as download } from '@/src/app/api/intelligence/pitch/v2/download/route';
import { buildingId, dataAuthority, fixture, identity, viewerId } from '@/src/features/colliers-ai/server/testFixture';
import * as aiEvidence from '@/src/features/colliers-ai/server/pitchEvidence';
import * as reviewedData from '@/src/lib/pitch-shared/data/handoff';
import type { PitchEvidenceRequest } from '../evidence-contract';
import type { PitchOutlinePlan } from '../outline-types';
import { pitchRetrievedEvidencePage, pitchRetrievedEvidencePageId, refreshLegacyEvidencePage } from '../retrieved-evidence-page';
import { createPitchDataPort } from '../server-data';
import { signPitchEvidence } from '../server-evidence-receipt';
import { issuePitchSourceReceipt } from '../server-source-receipt';
import { resolvePitchHandoff } from '../server-handoff';
import { assertHandoffReplay } from '../source-replay';
import { pitchSlideSchema, type PitchDeck, type PitchSlide } from '../types';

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
  vi.stubEnv('SUPABASE_SECRET_KEY', 'pitch-legacy-fixture');
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

function serverFixture(scoped = false, actor = identity()) {
  const db = fixture();
  db.settings.marketValues = () => ({ netEffectiveRent: '210' });
  if (scoped) db.settings.authorizedBuildings = [buildingId];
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
  const authority = { ...dataAuthority, source: 'pitch' as const, ...(scoped && { allBuildings: false, buildingIds: [buildingId] }) };
  const ports = createPitchDataPort({ client: db.client, userClient, actor, authority, request: new Request('https://example.test/plan') });
  return { db, actor, authority, ports };
}

const period = '2026-Q2';
const sha = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
type LegacyFact = { label: string; value: string; source: string; subject?: string; period: string };
function oldReference(request: PitchEvidenceRequest, facts: ReadonlyArray<readonly [LegacyFact, string[]]>): ReturnType<typeof signPitchEvidence> {
  const version = sha(facts.map(sha));
  return signPitchEvidence({ request, version, permissionRevision: dataAuthority.permissionRevision }, identity().actorId);
}

const buildingSource = '高力国际正式季度数据';
const buildingRequest = { tool: 'search_buildings', buildingIds: [buildingId], period, metrics: ['effectiveRent'] } satisfies PitchEvidenceRequest;
const buildingFact = { label: '净有效租金', value: '210 元/㎡/月', source: buildingSource, subject: '合成金融大厦', period };

it('replays a signed building receipt issued before provenance and rejects changes in value, actor or permission', async () => {
  const { db, ports } = serverFixture();
  const old = oldReference(buildingRequest, [[buildingFact, [buildingId]]]);
  const current = await ports.readEvidence!(buildingRequest);
  expect(current.reference?.version).not.toBe(old.version);
  expect(current.facts).toMatchObject([{ value: '210 元/㎡/月', provenance: 'official_locked' }]);
  await expect(ports.replayEvidence!(old)).resolves.toEqual(current.facts);
  await expect(ports.replayEvidence!(current.reference!)).resolves.toEqual(current.facts);
  await expect(serverFixture(false, identity(viewerId)).ports.replayEvidence!(old)).rejects.toThrow('PITCH_SOURCE_CHANGED');
  await expect(ports.replayEvidence!({ ...old, version: current.reference!.version })).rejects.toThrow('PITCH_SOURCE_CHANGED');
  db.settings.marketValues = () => ({ netEffectiveRent: '211' });
  await expect(ports.replayEvidence!(old)).rejects.toThrow('PITCH_SOURCE_CHANGED');
  db.settings.marketValues = () => ({ netEffectiveRent: '210' });
  db.settings.revision = 'b'.repeat(64);
  await expect(ports.replayEvidence!(old)).rejects.toThrow('PITCH_SOURCE_CHANGED');
});

it.each([
  { scoped: false, market: '北京', source: '高力国际北京写字楼正式季度统计' },
  { scoped: true, market: '金融街', source: '高力正式季度统计 · 金融街部分楼宇，按获准样本面积加权。' },
])('replays old quarterly market receipts for $market with the current display attribution', async ({ scoped, market, source }) => {
  const { db, ports } = serverFixture(scoped);
  const request = { tool: 'quarterly_market', submarkets: [market], period } satisfies PitchEvidenceRequest;
  const old = oldReference(request, [
    [{ label: market + '净有效租金', value: '210 元/㎡/月', source, period }, []],
    [{ label: market + '空置率', value: '12%', source, period }, []],
  ]);
  const current = await ports.readEvidence!(request);
  expect(current.facts).toHaveLength(2);
  expect(current.facts[0]).toMatchObject({ label: market + '净有效租金', provenance: 'official_locked' });
  expect(current.facts[0].source).not.toEqual(source);
  await expect(ports.replayEvidence!(old)).resolves.toEqual(current.facts);
  await expect(serverFixture(!scoped).ports.replayEvidence!(old)).rejects.toThrow('PITCH_SOURCE_CHANGED');
  db.settings.marketValues = () => ({ netEffectiveRent: '211' });
  await expect(ports.replayEvidence!(old)).rejects.toThrow('PITCH_SOURCE_CHANGED');
});

const basePlan: PitchOutlinePlan = {
  title: '办公市场证据', prompt: '核对市场依据', clientSummary: '对比季度指标', themeId: 'colliers-official',
  assumptions: { areaSqm: 1, termMonths: 1, fitOutPerSqm: 0, depositMonths: 0 }, candidates: [], dataNotes: [], engineMode: 'structured',
  slides: [{ id: 'opening', kind: 'freeform', variant: 'open-story', title: '市场资料', purpose: '核对书面资料' }],
};

it('downloads an older signed evidence page with refreshed attribution and rejects modified business copy', async () => {
  const { db, actor, authority, ports } = serverFixture();
  const request = { tool: 'quarterly_market', submarkets: ['北京'], period } satisfies PitchEvidenceRequest;
  const source = '高力国际北京写字楼正式季度统计';
  const old = oldReference(request, [
    [{ label: '北京净有效租金', value: '210 元/㎡/月', source, period }, []],
    [{ label: '北京空置率', value: '12%', source, period }, []],
  ]);
  const page: PitchSlide = {
    id: pitchRetrievedEvidencePageId(old), kind: 'freeform', variant: 'open-story', title: '季度行情', sourceNote: source,
    speakerNotes: '与客户核对租金的预算口径。',
    sections: [{ heading: '北京净有效租金', body: '2026-Q2 · 210 元/㎡/月' }, { heading: '北京空置率', body: '2026-Q2 · 12%' }],
  };
  const deck: PitchDeck = { title: basePlan.title, themeId: basePlan.themeId, language: 'zh', slides: [page] };
  const signed = issuePitchSourceReceipt(deck, basePlan, { buildingIds: [], topics: [], retrievedEvidence: [old] }, actor.actorId);
  downloadContext.mockReturnValue({ client: db.client, actor, authority, ports: () => ports });
  const post = (patch: Partial<PitchSlide> = {}) => download(new Request('https://example.test/download', { method: 'POST', body: JSON.stringify({
    plan: basePlan, format: 'pptx', deck: { ...signed, slides: [{ ...signed.slides[0], ...patch }] },
  }) }));
  const response = await post();
  expect(response.status).toBe(200);
  const archive = await JSZip.loadAsync(await response.arrayBuffer());
  const xml = await archive.file('ppt/slides/slide1.xml')!.async('string');
  expect(xml).toContain('高力国际正式季度数据');
  expect(xml).toContain('210');
  expect(xml).not.toContain(source);
  expect(await archive.file('ppt/notesSlides/notesSlide1.xml')!.async('string')).toContain(page.speakerNotes);
  expect((await post({ title: '北京净有效租金为 88 元' })).status).toBe(409);
  expect((await post({ sections: [{ heading: '北京净有效租金', body: '2026-Q2 · 88 元/㎡/月' }] })).status).toBe(409);
  const forgedNote = await post({ sourceNote: '北京净有效租金为 88 元' });
  expect(forgedNote.status).toBe(200);
  const refreshed = await JSZip.loadAsync(await forgedNote.arrayBuffer());
  expect(await refreshed.file('ppt/slides/slide1.xml')!.async('string')).not.toContain('为 88 元');
  db.settings.export = false;
  expect((await post()).status).toBe(409);
});

it.each([
  { tool: 'search_brochures', buildingIds: [buildingId], query: '交付标准' },
  { tool: 'search_research', query: '租金展望' },
] satisfies PitchEvidenceRequest[])('downloads $tool evidence with its original 72-character attribution', async request => {
  const { db, actor, authority, ports } = serverFixture();
  const reference = signPitchEvidence({ request, version: sha(request), permissionRevision: authority.permissionRevision }, actor.actorId);
  const source = '办公市场及楼宇参考资料'.repeat(8).slice(0, 84);
  expect(source.length).toBe(84);
  const fact = { id: 'original', label: '书面资料摘要', source, modelAllowed: false, value: '见业主确认的交付条件' };
  const replay = vi.spyOn(ports, 'replayEvidence').mockResolvedValue([fact]);
  const current = pitchRetrievedEvidencePage(reference, [fact], 'zh')!;
  expect(current.sourceNote).toBe(source.slice(0, 79) + '…');
  const previous = { ...current, sourceNote: source.slice(0, 71) + '…', speakerNotes: '签约前同客户确认书面交付条件。' };
  const saved = { locked: true, sourceRecordId: buildingId, speakerNotes: previous.speakerNotes };
  expect(refreshLegacyEvidencePage({ ...previous, ...saved }, current)).toEqual({ ...current, ...saved });
  const deck: PitchDeck = { title: basePlan.title, themeId: basePlan.themeId, language: 'zh', slides: [previous] };
  const signed = issuePitchSourceReceipt(deck, basePlan, { buildingIds: [], topics: [], retrievedEvidence: [reference] }, actor.actorId);
  downloadContext.mockReturnValue({ client: db.client, actor, authority, ports: () => ports });
  const post = (patch: Partial<PitchSlide> = {}) => download(new Request('https://example.test/download', {
    method: 'POST', body: JSON.stringify({ plan: basePlan, format: 'pptx', deck: { ...signed, slides: [{ ...signed.slides[0], ...patch }] } }),
  }));
  for (const note of [previous.sourceNote, current.sourceNote]) {
    const response = await post({ sourceNote: note });
    expect(response.status).toBe(200);
    const archive = await JSZip.loadAsync(await response.arrayBuffer());
    expect(await archive.file('ppt/slides/slide1.xml')!.async('string')).toContain(fact.value);
    expect(await archive.file('ppt/notesSlides/notesSlide1.xml')!.async('string')).toContain(previous.speakerNotes);
  }
  expect((await post({ sourceNote: '未经核实' + previous.sourceNote.slice(4) })).status).toBe(409);
  expect((await post({ sections: [{ heading: fact.label, body: '交付条件已变更' }] })).status).toBe(409);
  replay.mockRejectedValue(Error('QUERY_DENIED'));
  expect((await post()).status).toBe(403);
});

it('replays the original AI handoff fingerprint after adding current attribution and rejects edited data and revoked access', async () => {
  const { db, actor } = serverFixture();
  const source = { kind: 'ai-evidence', conversationId: viewerId, turnId: 'turn-1', evidenceId: 'ev1-' + 'a'.repeat(64), digest: 'a'.repeat(64) } as const;
  const handoff = { source };
  const dataVersion = 'fixture-business-data';
  const read: Awaited<ReturnType<typeof aiEvidence.readAiPitchEvidence>> = {
    result: {
      resultId: viewerId, snapshotId: 'snapshot', createdAt: '2026-12-15T00:00:00.000Z', dataVersion,
      scopeFingerprint: 'fixture-scope', registryVersion: 'test', operation: 'compare', parameters: { buildingIds: [buildingId] },
      analysis: undefined, limitations: [], sources: [], table: {
        id: 'comparison', columns: [{ key: 'name', label: '楼宇', unit: null }, { key: 'effectiveRent', label: '净有效租金', unit: 'CNY/m2/month' }],
        rows: [{ entityId: buildingId, cells: {
          name: { kind: 'text', value: '合成金融大厦', sourceIds: [] },
          effectiveRent: { kind: 'number', value: { numeric: 210, exact: { numerator: '210', denominator: '1' } }, sourceIds: [] },
        } }],
      },
    },
    chart: undefined, charts: undefined, peers: [], summary: '列出选址项目租金', question: '金融街楼宇租金是多少？',
    tool: 'compare_buildings', evidence: [], domain: 'quarter', period: { year: 2026, quarter: 2 },
    periodKey: period, from: '2026-06-30', dataAsOf: '2026-06-30', conversationBrief: undefined, periodLabel: period,
    binding: { domain: 'quarter', permissionRevision: dataAuthority.permissionRevision, policyVersion: 'test' },
  };
  const load = vi.spyOn(aiEvidence, 'readAiPitchEvidence').mockResolvedValue(read);
  const ctx = { client: db.client, identity: actor, signal: new AbortController().signal };
  const legacyPage = pitchSlideSchema.parse({
    id: 'handoff-reference-1', title: '问答中的指标对比', kind: 'comparison', variant: 'matrix-table',
    columns: [{ key: 'effectiveRent', label: '净有效租金（元/㎡/月）' }], options: [{ name: '合成金融大厦', values: { effectiveRent: 210 } }],
    rowHeading: '楼宇', sourceNote: 'Colliers AI · 2026-Q2',
  });
  const fingerprint = sha([[dataVersion], [], [legacyPage]]);
  const plan = { ...basePlan, handoff, handoffFingerprint: fingerprint,
    slides: [{ ...basePlan.slides[0], id: legacyPage.id, handoffEvidence: true as const }] };
  const live = await resolvePitchHandoff(ctx, plan);
  expect(live.pages[0]).toMatchObject({ id: legacyPage.id, provenance: 'unverified',
    sourceNote: expect.stringContaining('参考口径（非正式季度库）') });
  expect(live.fingerprint).toBe(fingerprint);
  expect(() => assertHandoffReplay(plan, live)).not.toThrow();
  const precedingPage = pitchSlideSchema.parse({ ...legacyPage, provenance: 'unverified', sourcePeriods: [period],
    sourceNote: '参考口径（非正式季度库） · 2026-Q2 · Colliers AI' });
  const precedingFingerprint = sha([[dataVersion], [], [precedingPage]]);
  expect(live.compatibleFingerprint).toBe(precedingFingerprint);
  const precedingPlan = { ...plan, handoffFingerprint: precedingFingerprint };
  expect(() => assertHandoffReplay(precedingPlan, live)).not.toThrow();
  const otherDraft: PitchDeck = { title: plan.title, themeId: plan.themeId, handoffFingerprint: fingerprint, slides: [legacyPage] };
  expect(() => assertHandoffReplay(precedingPlan, live, otherDraft)).toThrow('PITCH_HANDOFF_CHANGED');
  const changed = structuredClone(read);
  const cell = changed.result.table.rows[0].cells.effectiveRent;
  if (cell.kind !== 'number') throw new Error('Expected numeric fixture');
  cell.value = { numeric: 211, exact: { numerator: '211', denominator: '1' } };
  load.mockResolvedValue(changed);
  const liveChanged = await resolvePitchHandoff(ctx, plan);
  expect(() => assertHandoffReplay(plan, liveChanged)).toThrow('PITCH_HANDOFF_CHANGED');
  expect(() => assertHandoffReplay(precedingPlan, liveChanged)).toThrow('PITCH_HANDOFF_CHANGED');
  load.mockRejectedValue(Error('QUERY_DENIED'));
  await expect(resolvePitchHandoff(ctx, plan)).rejects.toThrow('QUERY_DENIED');
});

it('replays reviewed submarket handoffs from both prior versions and rejects changes to the review binding', async () => {
  const { db, actor } = serverFixture();
  const quarter = { year: 2026, quarter: 2 } as const;
  const handoff = { source: { kind: 'submarket' as const, key: '金融街' }, period };
  const reviewed: Extract<Awaited<ReturnType<typeof reviewedData.reviewDataHandoff>>, { status: 'ready' }> = {
    status: 'ready', buildingIds: [], submarkets: ['金融街'], period, language: 'zh',
    binding: { domain: 'quarter', permissionRevision: dataAuthority.permissionRevision, policyVersion: 'test', dataVersion: 'version', dataAsOf: '2026-06-30' },
    version: 'data-version', fingerprint: 'review-fingerprint',
    parameters: { templateId: 'quarter-market-summary', buildingIds: [], submarkets: ['金融街'], inventory: 'all_authorized',
      period: quarter, start: quarter, end: quarter, fields: ['netEffectiveRent'], chart: 'table', direction: 'asc',
      from: '2026-01-01', to: '2026-12-31', leaseSource: 'live', measure: 'count' },
    pages: [{
      title: '季度行情', blocks: [{ kind: 'metric', label: '净有效租金', value: 210, unit: '元/㎡/月', sourceIds: [buildingId] }],
      sources: [{ id: buildingId, kind: 'record', label: '季度样本', locator: '金融街', version: 'version', dataAsOf: '2026-06-30' }],
    }],
  };
  const load = vi.spyOn(reviewedData, 'reviewDataHandoff').mockResolvedValue(reviewed);
  const oldNote = '来源资料 · 2026-Q2';
  const oldPage = { id: '', title: '季度行情', kind: 'kpi-showcase', variant: 'hero-four-up', sourceNote: oldNote,
    metrics: [{ label: '净有效租金', value: '210 元/㎡/月' }], conclusion: oldNote };
  const fingerprint = sha([reviewed.version, reviewed.fingerprint, [oldPage]]);
  const plan = { ...basePlan, handoff, handoffFingerprint: fingerprint };
  const ctx = { client: db.client, identity: actor, signal: new AbortController().signal };
  const live = await resolvePitchHandoff(ctx, plan);
  expect(live.pages).toMatchObject([{ id: 'handoff-reference-1', provenance: 'unverified', sourceNote: '参考口径（非正式季度库） · 2026-Q2 · 来源资料' }]);
  expect(live.fingerprint).toBe(fingerprint);
  expect(() => assertHandoffReplay(plan, live)).not.toThrow();
  const precedingPage = { id: '', title: oldPage.title, kind: oldPage.kind, variant: oldPage.variant,
    provenance: 'unverified', sourcePeriods: [period], sourceNote: '参考口径（非正式季度库） · 2026-Q2 · 来源资料',
    metrics: oldPage.metrics, conclusion: '来源资料' };
  const precedingFingerprint = sha([reviewed.version, reviewed.fingerprint, [precedingPage]]);
  expect(live.compatibleFingerprint).toBe(precedingFingerprint);
  const precedingPlan = { ...plan, handoffFingerprint: precedingFingerprint };
  expect(() => assertHandoffReplay(precedingPlan, live)).not.toThrow();
  load.mockResolvedValue({ ...reviewed, fingerprint: 'permission-changed' });
  const changed = await resolvePitchHandoff(ctx, plan);
  expect(() => assertHandoffReplay(plan, changed)).toThrow('PITCH_HANDOFF_CHANGED');
  expect(() => assertHandoffReplay(precedingPlan, changed)).toThrow('PITCH_HANDOFF_CHANGED');
});
