// @vitest-environment node
import { afterEach, expect, it, vi } from 'vitest';
import { POST } from '@/src/app/api/intelligence/pitch/v2/download/route';
import { POST as sync } from '@/src/app/api/intelligence/pitch/v2/sync/route';
import { createStackingVisual } from '@/src/lib/pitch-shared/visual-data/stacking';
import { nativeHistoricalFloors } from '../stacking-source';
import { exportPitchV2Pdf } from '../export-pdf';
import { generateDeckFromOutline } from '../generator';
import { refinePitchDeck, type PitchRefineWritingPort } from '../refine';
import { createPitchPreset, createSampleSiteSelectionDeck } from '../sample-deck';
import { createCommercialTemplate } from '../commercial-templates';
import type { PitchDataPort } from '../server-data';
import type { PitchSlide } from '../types';
import type { PitchMarketSource } from '../market-request';
import type { PitchGeneratedSources } from '../planner';
import { extendPitchSourceReceipt, issuePitchRegenerationReceipt, issuePitchSourceReceipt, readPitchSourceReceipt } from '../server-source-receipt';

const mock = vi.hoisted(() => ({ ports: {} as PitchDataPort, audit: vi.fn(), manage: vi.fn(), render: vi.fn(), actorId: 'fixture-actor' }));
vi.mock('server-only', () => ({}));
vi.mock('@/src/lib/business-core', async original => ({
  ...await original<typeof import('@/src/lib/business-core')>(), requireStackingPlanManagement: mock.manage,
}));
vi.mock('@/src/lib/pitch-v2/http', () => ({
  pitchJson: (body: unknown, status = 200) => Response.json(body, { status }),
  withPitchRequest: (handler: (context: unknown, summarize: () => void) => Promise<Response>) => (request: Request) =>
    handler({ request, client: {}, authority: { permissionRevision: 'current' }, actor: { actorId: mock.actorId }, ports: () => mock.ports }, () => {}),
}));
vi.mock('@/src/lib/pitch-shared/visual-data/stacking-delivery', () => ({ withAuditedStackingDelivery: mock.audit }));
vi.mock('../download', () => ({ renderDownload: mock.render }));

const buildingId = '11111111-1111-4111-8111-111111111111';
const towerId = '22222222-2222-4222-8222-222222222222';
const sourceId = '33333333-3333-4333-8333-333333333333';
const floorId = '44444444-4444-4444-8444-444444444444';
const floorId2 = '55555555-5555-4555-8555-555555555555';
const marketPage: PitchSlide = {
  id: 'official-market', kind: 'chart-insight', variant: 'wide-chart', title: 'Market',
  sourceNote: 'Colliers Beijing office data, weighted by valid sample area.',
  chart: { type: 'line', unit: 'RMB/m²/mo', categories: ['2026-Q2'], series: [{ name: 'CBD', values: [180] }] },
  insights: [{ heading: 'Effective rent', body: 'Published quarterly figure' }],
};
const pin = {
  id: floorId, kind: 'stacking-plan' as const, buildingIds: [buildingId], version: 1,
  versionHash: 'a'.repeat(64), contentHash: 'b'.repeat(64),
  origin: { type: 'stacking-snapshot' as const, buildingId, selection: { towerIds: [towerId] } },
};
afterEach(() => vi.unstubAllEnvs());

it('锁页重做允许已签行情的一组指标和期间子集，拒绝新增季度、商圈、指标或期间', () => {
  vi.stubEnv('SUPABASE_SECRET_KEY', 'local-test-signing-key');
  const { deck, plan } = createPitchPreset('law-firm');
  const market: PitchMarketSource = { period: '2026-Q2', submarkets: ['CBD', '望京'], series: [
    { name: 'CBD', metric: 'rent', periods: ['2026-Q1', '2026-Q2'] },
    { name: 'CBD', metric: 'vacancy', periods: ['2026-Q2'] },
    { name: '望京', metric: 'rent', periods: ['2026-Q1', '2026-Q2'] },
  ] };
  const actual: PitchGeneratedSources = { buildingIds: [], topics: [], market };
  const signed = issuePitchSourceReceipt(deck, plan, actual, mock.actorId);
  const previous = readPitchSourceReceipt(signed, mock.actorId);
  const rent = { name: '望京', metric: 'rent' as const, periods: ['2026-Q2'] };
  const subset = { ...market, submarkets: ['望京'], series: [rent] };
  const regenerate = (market: PitchMarketSource) => issuePitchRegenerationReceipt(signed, plan, { ...actual, market }, mock.actorId, previous);
  expect(regenerate(subset)).toBe(signed);
  expect(regenerate({ ...market, submarkets: [...market.submarkets].reverse(), series: [...market.series].reverse() })).toBe(signed);
  for (const outside of [
    { ...subset, period: '2026-Q3' },
    { ...subset, submarkets: ['中关村'] },
    { ...subset, series: [{ ...rent, name: '中关村' }] },
    { ...subset, series: [{ ...rent, metric: 'vacancy' as const }] },
    { ...subset, series: [{ ...rent, periods: ['2025-Q4', '2026-Q2'] }] },
  ]) expect(() => regenerate(outside)).toThrow('PITCH_SOURCE_CHANGED');
});

function post(plan: unknown, deck: unknown) {
  return POST(new Request('https://example.test/api/intelligence/pitch/v2/download', {
    method: 'POST', body: JSON.stringify({ plan, deck, format: 'pdf' }),
  }));
}

it('原叠楼选择按真实 level_order 保留非数字楼层及空单元，审核与日期分别判断', () => {
  const building = { id: buildingId, name: '楼宇' };
  const floors = [
    { id: floorId2, tower_id: towerId, floor_code: 'M', level_order: 4, floor_area_sqm: 900, zone: null, use_type: 'office', source_id: sourceId },
    { id: floorId, tower_id: towerId, floor_code: 'Sky', level_order: 5, floor_area_sqm: 800, zone: null, use_type: 'office', source_id: sourceId },
  ];
  const snapshot = { towers: [{ id: towerId, building_id: buildingId, code: 'A', display_name: 'A 座' }], floors,
    spaces: [{ id: pin.id, floor_id: floorId, unit_code: 'S', occupancy_status: 'vacant', tenant_name: null,
      area_sqm: 800, verification_status: 'verified', source_id: sourceId, revision: 1 }],
    sources: [{ id: sourceId, building_id: buildingId, title: '核验', source_as_of: '2026-01-01', review_state: 'verified', as_of_kind: 'owner_confirmed' }],
  };
  const selected = createStackingVisual(building, snapshot, { towerIds: [towerId], levelRange: [4, 5] })!;
  expect(nativeHistoricalFloors(selected.structured)).toEqual([
    { label: 'Sky', area: 800, status: 'available' }, { label: 'M', area: 900, status: 'unconfirmed' },
  ]);
  const wrongReview = { ...snapshot, sources: snapshot.sources.map(source => ({ ...source, review_state: 'owner_confirmed' })) };
  const unconfirmed = createStackingVisual(building, wrongReview, { levelRange: [5, 5] })!;
  expect(nativeHistoricalFloors(unconfirmed.structured)).toEqual([{ label: 'Sky', area: 800, status: 'unconfirmed' }]);
});

it('下载对比生成时的交接指纹，同页号删行或旧稿也拒绝', async () => {
  const { deck, plan } = createPitchPreset('law-firm');
  const evidence = { ...plan.slides[0], handoffEvidence: true as const };
  const pinned = { ...plan, projectId: buildingId, handoffFingerprint: 'a'.repeat(64), slides: [evidence] };
  mock.ports = { readHandoff: vi.fn(async () => ({ pages: [deck.slides[0]], buildingIds: [], fingerprint: 'b'.repeat(64) })) } as unknown as PitchDataPort;
  await expect(post(pinned, { ...deck, handoffFingerprint: 'a'.repeat(64) })).rejects.toThrow('PITCH_HANDOFF_CHANGED');
  await expect(post({ ...pinned, handoffFingerprint: undefined }, deck)).rejects.toThrow('PITCH_HANDOFF_CHANGED');
});

it('原生销控记录生成所读楼宇，下载在原范围撤权时拒绝释放', async () => {
  const preset = createPitchPreset('law-firm');
  const page = { ...createCommercialTemplate('stacking-plan', 'real-stack', '楼层分布'),
    floors: [{ label: 'M', area: 900, status: 'unconfirmed' as const }], stackingReference: pin, delivery: undefined, sourceNote: '历史记录' };
  const plan = { ...preset.plan, candidates: [{ id: buildingId, name: '项目', submarket: 'CBD', matchStatus: 'pinned' as const, matchReason: '选定' }],
    slides: [{ id: page.id, kind: page.kind, variant: page.variant, title: page.title, purpose: '核对', buildingId }] };
  const building = { id: buildingId, name: '项目', submarket: 'CBD' };
  mock.ports = { searchBuildings: vi.fn(async () => [building]), searchBrochureHighlights: vi.fn(async () => []),
    getMarketTrends: vi.fn(), readTopic: vi.fn(), readAiReference: vi.fn(), readStacking: vi.fn(async () => [page]) };
  const deck = await generateDeckFromOutline(plan, mock.ports);
  expect(mock.ports.readStacking).toHaveBeenCalledWith(buildingId, plan.language);
  expect(deck.slides[0]).toMatchObject({ stackingReference: pin });
  mock.manage.mockRejectedValueOnce(new Error('QUERY_DENIED'));
  await expect(post(plan, deck)).rejects.toThrow('QUERY_DENIED');
  expect(mock.manage).toHaveBeenCalledWith(expect.any(Object), 'current');
  expect(mock.audit).not.toHaveBeenCalled();
  mock.audit.mockRejectedValueOnce(new Error('QUERY_DENIED'));
  await expect(post(plan, deck)).rejects.toThrow('QUERY_DENIED');
  expect(mock.audit).toHaveBeenCalledWith(expect.any(Object), [pin], { audience: 'internal', format: 'pdf', stage: 'download' }, expect.any(Function));
  expect(mock.render).not.toHaveBeenCalled();
});

it('原生销控分页逐页保留手填验收事项和原快照，PDF 正文显示完整验收文字', async () => {
  const preset = createPitchPreset('law-firm');
  const building = { id: buildingId, name: '项目', submarket: 'CBD' };
  const page = { ...createCommercialTemplate('stacking-plan', 'real-stack', '历史楼层分布'),
    specs: [{ label: '楼宇', value: building.name }], stackingReference: pin, delivery: undefined, sourceNote: '历史销控快照' };
  const nativePages = [
    { ...page, floors: [{ label: 'M', area: 900, status: 'unconfirmed' as const }] },
    { ...page, id: 'real-stack-other', floors: [{ label: 'Sky', area: 800, status: 'available' as const }] },
  ];
  const purpose = '验收逐项确认送风口竣工图、隔音检测记录及夜间排风测试结果。确认疏散指示与消防门启闭状态后，由工程经理签字记录。承租团队在交接清单填写未完事项、复验安排和责任人，并标注竣工资料的存放位置。最后核对交付楼层的弱电接入和门禁移交日期。';
  const plan = { ...preset.plan, language: 'bilingual' as const,
    candidates: [{ ...building, matchStatus: 'pinned' as const, matchReason: '选定' }],
    slides: [{ id: page.id, kind: page.kind, variant: page.variant, title: page.title, purpose, manualPurpose: true as const, buildingId }],
  };
  const ports: PitchDataPort = { searchBuildings: vi.fn(async () => [building]), searchBrochureHighlights: vi.fn(async () => []),
    getMarketTrends: vi.fn(), readTopic: vi.fn(), readAiReference: vi.fn(), readStacking: vi.fn(async () => nativePages) };
  const deck = await generateDeckFromOutline(plan, ports);
  expect(deck.restrictedSource).toBe(true);
  expect(deck.slides.map(({ id }) => id)).toEqual([page.id, `${page.id}-floors-2`]);
  deck.slides.forEach((slide, index) => {
    expect(slide).toMatchObject({ kind: 'stacking-plan', subtitle: purpose, floors: nativePages[index].floors, stackingReference: pin });
  });

  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const task = getDocument({ data: await exportPitchV2Pdf(deck), useSystemFonts: false, useWorkerFetch: false });
  try {
    const document = await task.promise;
    expect(document.numPages).toBe(2);
    const text = await Promise.all(deck.slides.map(async (_, index) => {
      const page = await document.getPage(index + 1);
      const { items } = await page.getTextContent();
      return items.flatMap(item => 'str' in item ? [item.str] : []).join('').replace(/\s+/g, '');
    }));
    for (const pageText of text) expect(pageText).toContain(purpose);
  } finally {
    await task.destroy();
  }
});

it('客户端删去场景和候选后仍按签发范围复核楼宇及成交，撤权时不渲染', async () => {
  vi.stubEnv('SUPABASE_SECRET_KEY', 'test-signing-fixture');
  const { deck, plan } = createPitchPreset('law-firm');
  const attested = issuePitchSourceReceipt({ ...deck, slides: [deck.slides[0]] }, { ...plan, handoff: undefined, projectId: undefined }, {
    buildingIds: [buildingId], topics: ['transactions'],
  }, mock.actorId);
  const changed = { ...plan, scenario: 'executive-report', candidates: [], slides: [plan.slides[0]] };
  const search = vi.fn(async () => [{ id: buildingId, name: '项目', submarket: 'CBD' }]);
  const readTopic = vi.fn(async () => ({ available: false, sections: [], title: '成交', caption: '来源' }));
  mock.ports = { searchBuildings: search, readTopic } as unknown as PitchDataPort;
  mock.render.mockClear();
  const response = await post(changed, attested);
  expect(response.status).toBe(409);
  expect(search).toHaveBeenCalledWith({ buildingIds: [buildingId], limit: 1 });
  expect(readTopic).toHaveBeenCalledWith('transactions', [buildingId]);
  expect(mock.render).not.toHaveBeenCalled();
  await expect(post(changed, { ...attested, sourceReceipt: attested.sourceReceipt + 'x' })).rejects.toThrow('PITCH_SOURCE_CHANGED');
  await expect(post(changed, { ...attested, sourceReceipt: undefined })).rejects.toThrow('PITCH_SOURCE_CHANGED');
  const unrelated = issuePitchSourceReceipt(deck, plan, { buildingIds: [buildingId], topics: [] }, mock.actorId);
  await expect(post(changed, { ...attested, sourceReceipt: unrelated.sourceReceipt, sourceRecordId: unrelated.sourceRecordId }))
    .rejects.toThrow('PITCH_SOURCE_CHANGED');
});

it('十九页选址样稿压到八页时优先保留季报、首选、结论与首尾页', async () => {
  const deck = createSampleSiteSelectionDeck();
  expect(deck.slides).toHaveLength(19);
  const result = await refinePitchDeck({ deck, activeSlideId: 'fallback', scope: 'deck', instruction: '整体压到 8 页' });
  expect(result.rejected).toBeUndefined();
  const kept = result.deck.slides.map(({ id }) => id);
  expect(kept).toHaveLength(8);
  expect(kept).toEqual(expect.arrayContaining(['recommendation', 'strategy', 'trade-offs', 'market', 'first-choice', 'contact']));
  expect(kept).not.toContain('fallback');
  expect(kept[0]).toBe('recommendation');
  expect(kept.at(-1)).toBe('contact');
});

it('逐页带签发编号的旧稿可精修缩页，交接原件和签名仍完整', async () => {
  vi.stubEnv('SUPABASE_SECRET_KEY', 'test-signing-fixture');
  const { plan } = createPitchPreset('law-firm');
  const sample = createSampleSiteSelectionDeck();
  const original = { id: 'handoff-reference-1', kind: 'freeform', variant: 'two-column-story', title: '客户交接原件',
    sections: [{ heading: '验收记录', body: '归档原页' }] } satisfies PitchSlide;
  const chapter = { id: 'basis', kind: 'chapter-divider', variant: 'dark-split',
    title: '结论与主要依据', verdict: '说明选址路径', agenda: ['首选推荐'], chapter: 1 } satisfies PitchSlide;
  const fingerprint = 'a'.repeat(64);
  const deck = issuePitchSourceReceipt({ ...sample, restrictedSource: true, handoffFingerprint: fingerprint,
    slides: [...sample.slides.slice(0, -1), original, chapter, sample.slides.at(-1)!] }, {
    ...plan, projectId: sourceId, handoffFingerprint: fingerprint,
    slides: [...plan.slides, { id: original.id, kind: original.kind, variant: original.variant,
      title: original.title, purpose: '来源资料', handoffEvidence: true }],
  }, { buildingIds: [buildingId], topics: [] }, mock.actorId);
  expect(deck.slides.every(page => page.sourceRecordId === deck.sourceRecordId)).toBe(true);

  const write = vi.fn<PitchRefineWritingPort>().mockResolvedValue({ title: '财富金融中心作为备选' });
  const regular = await refinePitchDeck({ deck, activeSlideId: 'fallback', scope: 'slide', instruction: '改写标题' }, { write });
  expect(regular.deck.slides.find(page => page.id === 'fallback')).toMatchObject({
    title: '财富金融中心作为备选', sourceRecordId: deck.sourceRecordId,
  });
  expect(write).toHaveBeenCalledOnce();

  const pinned = await refinePitchDeck({ deck: regular.deck, activeSlideId: original.id, scope: 'slide', instruction: '改写标题' }, { write });
  expect(pinned.deck).toEqual(regular.deck);
  expect(write).toHaveBeenCalledOnce();

  const compacted = await refinePitchDeck({ deck: regular.deck, activeSlideId: chapter.id, scope: 'deck', instruction: '整体压到 8 页' });
  expect(compacted.rejected).toBeUndefined();
  expect(compacted.deck.slides).toHaveLength(8);
  expect(compacted.deck.slides.find(page => page.id === original.id)).toEqual({ ...original, sourceRecordId: deck.sourceRecordId });
  expect(compacted.deck.slides.map(page => page.id)).not.toContain(chapter.id);
  expect(compacted.deck).toMatchObject({ sourceReceipt: deck.sourceReceipt, restrictedSource: true, handoffFingerprint: fingerprint });
  expect(readPitchSourceReceipt(compacted.deck, mock.actorId)).toMatchObject({ buildingIds: [buildingId], projectId: sourceId,
    handoffFingerprint: fingerprint, handoffPageIds: [original.id] });
  expect(() => readPitchSourceReceipt(compacted.deck, 'unrelated-actor')).toThrow('PITCH_SOURCE_CHANGED');
});

it('只有市场图表的旧稿也不能绕过来源复核', async () => {
  const { deck, plan } = createPitchPreset('law-firm');
  const legacy = { ...deck, slides: [marketPage] };
  await expect(post({ ...plan, candidates: [], scenario: 'project-review' }, legacy)).rejects.toThrow('PITCH_SOURCE_CHANGED');
  const searchBuildings = vi.fn();
  mock.ports = { searchBuildings } as unknown as PitchDataPort;
  const response = await sync(new Request('https://example.test/api/intelligence/pitch/v2/sync', {
    method: 'POST', body: JSON.stringify({ deck: legacy, buildingIds: [buildingId] }),
  }));
  expect(response.status).toBe(409);
  expect(searchBuildings).not.toHaveBeenCalled();
});

it('市场稿无候选楼宇仍复核签发季度，同步也记入新市场范围', async () => {
  vi.stubEnv('SUPABASE_SECRET_KEY', 'test-signing-fixture');
  const { deck, plan } = createPitchPreset('law-firm');
  const original: PitchMarketSource = { submarkets: ['CBD'], period: '2026-Q2', series: [{ name: 'CBD', metric: 'rent', periods: ['2026-Q2'] }] };
  const sealed = issuePitchSourceReceipt({ ...deck, slides: [marketPage] }, plan, {
    buildingIds: [], topics: [], market: original,
  }, mock.actorId);
  const market = vi.fn(async () => undefined);
  mock.ports = { getMarketTrends: market } as unknown as PitchDataPort;
  await expect(post({ ...plan, candidates: [], scenario: 'executive-report' }, sealed)).rejects.toThrow('PITCH_SOURCE_CHANGED');
  expect(market).toHaveBeenCalledWith(original.submarkets, original.period);
  const refreshed: PitchMarketSource = { submarkets: ['金融街'], period: '2026-Q3', series: [{ name: '金融街', metric: 'vacancy', periods: ['2026-Q3'] }] };
  const updated = extendPitchSourceReceipt(sealed, readPitchSourceReceipt(sealed, mock.actorId), mock.actorId, [buildingId], refreshed);
  expect(updated.sourceRecordId).not.toBe(sealed.sourceRecordId);
  expect(readPitchSourceReceipt(updated, mock.actorId)).toMatchObject({ buildingIds: [buildingId], markets: [original, refreshed] });
});

it('同季度仍能查空置率但租金已撤权时，签发过的租金市场稿不可下载', async () => {
  vi.stubEnv('SUPABASE_SECRET_KEY', 'test-signing-fixture');
  const { plan } = createPitchPreset('law-firm');
  const requestPlan = { ...plan, scenario: 'quarterly-brief' as const, candidates: [],
    slides: [{ id: marketPage.id, kind: marketPage.kind, variant: marketPage.variant, title: '净有效租金趋势', purpose: '核对正式租金趋势' }],
    marketRequest: { submarkets: ['CBD'], period: '2026-Q2' } };
  const vacancy = { name: 'CBD', categories: ['2026-Q2'], values: [0.12], metric: 'vacancy' as const };
  const rent = { ...vacancy, values: [180], metric: 'rent' as const };
  const snapshot = { quarterLabel: '2026-Q2', headlineMetrics: [], sourceNote: '正式市场资料' };
  const market = vi.fn<PitchDataPort['getMarketTrends']>()
    .mockResolvedValueOnce({ ...snapshot, series: [rent] })
    .mockResolvedValueOnce({ ...snapshot, series: [vacancy] })
    .mockResolvedValueOnce({ ...snapshot, series: [vacancy, { ...rent, categories: ['2026-Q1'] }] })
    .mockResolvedValueOnce({ ...snapshot, series: [vacancy, rent] });
  mock.ports = { getMarketTrends: market } as unknown as PitchDataPort;
  let recorded: PitchGeneratedSources | undefined;
  const deck = await generateDeckFromOutline(requestPlan, mock.ports, { captureSources: sources => { recorded = sources; } });
  const sealed = issuePitchSourceReceipt(deck, requestPlan, recorded, mock.actorId);
  expect(readPitchSourceReceipt(sealed, mock.actorId)?.markets).toEqual([{
    submarkets: ['CBD'], period: '2026-Q2', series: [{ name: 'CBD', metric: 'rent', periods: ['2026-Q2'] }],
  }]);
  mock.render.mockClear();
  await expect(post(requestPlan, sealed)).rejects.toThrow('PITCH_SOURCE_CHANGED');
  await expect(post(requestPlan, sealed)).rejects.toThrow('PITCH_SOURCE_CHANGED');
  expect(mock.render).not.toHaveBeenCalled();
  mock.audit.mockImplementationOnce((_context, _pins, _options, render: () => Promise<Response>) => render());
  mock.render.mockResolvedValueOnce(new Response('PDF'));
  await expect(post(requestPlan, sealed)).resolves.toMatchObject({ status: 200 });
});

it('宽幅租金图不签发未展示的空置序列和指标卡，缺失该序列时仍能下载', async () => {
  vi.stubEnv('SUPABASE_SECRET_KEY', 'test-signing-fixture');
  const { plan } = createPitchPreset('law-firm');
  const requestPlan = { ...plan, scenario: 'quarterly-brief' as const, candidates: [],
    slides: [{ id: marketPage.id, kind: marketPage.kind, variant: marketPage.variant, title: '净有效租金趋势', purpose: '季度租金' }],
    marketRequest: { submarkets: ['CBD'], period: '2026-Q2' } };
  const rent = { name: 'CBD', metric: 'rent' as const, categories: ['2026-Q2'], values: [180] };
  const vacancy = { ...rent, metric: 'vacancy' as const, values: [0.12] };
  const snapshot = { quarterLabel: '2026-Q2', sourceNote: marketPage.sourceNote! };
  const market = vi.fn<PitchDataPort['getMarketTrends']>()
    .mockResolvedValueOnce({ ...snapshot, series: [rent, vacancy],
      headlineMetrics: [{ label: 'CBD空置率', value: '12%', detail: '2026-Q2' }] })
    .mockResolvedValueOnce({ ...snapshot, series: [rent], headlineMetrics: [] });
  mock.ports = { getMarketTrends: market } as unknown as PitchDataPort;
  let recorded: PitchGeneratedSources | undefined;
  const deck = await generateDeckFromOutline(requestPlan, mock.ports, { captureSources: sources => { recorded = sources; } });
  expect(deck.slides[0]).not.toHaveProperty('metrics');
  expect(recorded?.market?.series).toEqual([{ name: 'CBD', metric: 'rent', periods: ['2026-Q2'] }]);
  const sealed = issuePitchSourceReceipt(deck, requestPlan, recorded, mock.actorId);
  mock.audit.mockImplementationOnce((_context, _pins, _options, render: () => Promise<Response>) => render());
  mock.render.mockResolvedValueOnce(new Response('PDF'));
  await expect(post(requestPlan, sealed)).resolves.toMatchObject({ status: 200 });
});

it('旧稿标为内部场景也须核验实际展示的成交与楼宇名称', async () => {
  const { deck, plan } = createPitchPreset('law-firm');
  const stale = { ...plan, scenario: 'project-review', candidates: [], slides: [plan.slides[0]] };
  const search = vi.fn(async () => [{ id: buildingId, name: '华辰中心', submarket: 'CBD' }]);
  const readTopic = vi.fn(async () => ({ available: false, sections: [], title: '成交', caption: '来源' }));
  mock.ports = { searchBuildings: search, readTopic } as unknown as PitchDataPort;
  mock.render.mockClear();
  const response = await post(stale, { ...deck, slides: [
    { id: 'building', kind: 'spotlight', variant: 'data-only', title: '楼宇', buildingName: '华辰中心',
      sourceNote: '高力国际正式季度数据 · 2026-Q3', facts: [{ label: '空置率', value: '12%' }], highlights: [{ heading: '记录', body: '2026-Q3' }] },
    { id: 'leasing-results', kind: 'freeform', variant: 'two-column-story', title: '成交',
      sourceNote: '候选楼宇成交汇总', sections: [{ heading: '成交面积', body: '1200 平方米' }] },
  ] });
  expect(response.status).toBe(409);
  expect(search).toHaveBeenCalledWith({ keyword: '华辰中心', limit: 4 });
  expect(readTopic).toHaveBeenCalledWith('transactions', [buildingId]);
  expect(mock.render).not.toHaveBeenCalled();
});
