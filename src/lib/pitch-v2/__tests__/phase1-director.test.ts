// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { advisoryCopy, groundedDocumentCopy } from '../copy-guard';
import { buildVerifiedFactLedger, compactFactLedger } from '../fact-ledger';
import { generateDeckFromOutline } from '../generator';
import { compactCatalogForScenario, hasRepeatedPitchLayout, isScenarioLayout, pitchLayoutCatalog } from '../layout-catalog';
import { matchesPitchMarketSource } from '../market-request';
import { redactPitchForModel, restorePitchPlaceholders } from '../model-input';
import { outlineCopySchema, type PitchMarketSnapshot } from '../outline-types';
import { planPitchOutline, type PitchGeneratedSources, type PitchWritingPort } from '../planner';
import type { PitchBuilding, PitchDataPort } from '../server-data';
import { pitchDeckSchema } from '../types';

const buildings: PitchBuilding[] = [
  { id: 'east', name: '华宁大厦', submarket: 'CBD', effectiveRent: 200, rentPerSqmDay: 6, managementFee: 30, quarterLabel: '2026-Q2' },
  { id: 'west', name: '启明大厦', submarket: 'CBD', effectiveRent: 250, rentPerSqmDay: 8, managementFee: 30, quarterLabel: '2026-Q2' },
];
const market: PitchMarketSnapshot = {
  quarterLabel: '2026-Q2',
  series: [{ name: 'CBD', metric: 'rent', categories: ['2025-Q4', '2026-Q1', '2026-Q2'], values: [250, 225, 180] }],
  headlineMetrics: [{ label: 'CBD净有效租金', value: '180 元/㎡/月', detail: '2026-Q2' }],
  sourceNote: '正式季度数据',
};
const makePorts = (snapshot = market): PitchDataPort => ({
  searchBuildings: async query => buildings.filter(row => !query.buildingIds || query.buildingIds.includes(row.id)),
  getMarketTrends: async () => snapshot,
  searchBrochureHighlights: async () => [],
  readTopic: vi.fn(),
  readAiReference: vi.fn(),
});
const office = { scenario: 'site-selection', authoring: 'guided', prompt: '为客户比较 CBD 办公选址，面积 1000 ㎡，租期 12 个月',
  pageCount: 5, pinnedBuildingIds: buildings.map(row => row.id) } as const;
const executive = { scenario: 'executive-report', pageCount: 5,
  prompt: '项目交付汇报\n完成率：92%\n交付日期：2026年6月30日\n本轮决策：批准交接方案并统一验收' } as const;

const proposal = {
  title: '先批准交接方案',
  summary: '先核对交付范围，再统一验收',
  slides: [
    { kind: 'cover', variant: 'minimal-center', title: '请批准交接方案' },
    { kind: 'executive-summary', variant: 'board-brief', title: '按完成率核对验收范围', coreClaim: '以 92% 的完成率安排交接', visualIntent: 'metrics' },
    { kind: 'key-points', variant: 'anchor-split', title: '先对齐验收口径' },
    { kind: 'timeline', variant: 'milestone-track', title: '按交接顺序推进验收' },
    { kind: 'closing-contact', variant: 'contact', title: '确定交接责任' },
  ],
};

describe('PPT Studio Phase 1', () => {
  it('offers rich commercial and consulting layouts, separates office layouts, and detects a third consecutive layout', () => {
    expect(Object.keys(pitchLayoutCatalog)).toHaveLength(32);
    expect(compactCatalogForScenario('executive-report').map(({ kind }) => kind))
      .toEqual(expect.arrayContaining(['cover', 'key-points', 'chart-insight', 'process-flow', 'matrix-2x2']));
    expect(compactCatalogForScenario('executive-report').map(({ kind }) => kind)).not.toContain('cost-waterfall');
    expect(compactCatalogForScenario('site-selection').map(({ kind }) => kind))
      .toEqual(expect.arrayContaining(['cost-waterfall', 'dual-showcase', 'positioning-matrix', 'location-schematic', 'chapter-divider']));
    expect(compactCatalogForScenario('site-selection').map(({ kind }) => kind)).not.toContain('renewal-relocation');
    expect(isScenarioLayout('site-selection', 'mep-esg', 'specification')).toBe(false);
    expect(isScenarioLayout('executive-report', 'cover', 'minimal-center')).toBe(true);
    expect(isScenarioLayout('site-selection', 'cover', 'numbered-brief')).toBe(false);
    const points = { kind: 'key-points', variant: 'anchor-split' } as const;
    const shell = { kind: 'agenda', variant: 'clean-index' } as const;
    expect(hasRepeatedPitchLayout([points, points, points])).toBe(true);
    expect(hasRepeatedPitchLayout([points, shell, points, points])).toBe(false);
  });

  it('accepts autonomous slides with grounded claims, and preserves the legacy response format', async () => {
    const write = vi.fn<PitchWritingPort>().mockImplementation(async ({ brief }) => {
      const input = JSON.parse(brief);
      const fact = input.factLedger.find(({ value }: { value: string }) => value.includes('92%'));
      const slides = proposal.slides.map(slide => slide.coreClaim ? { ...slide, evidenceIds: [fact.id] } : slide);
      return { ...proposal, slides };
    });
    expect(outlineCopySchema.safeParse({ title: '汇报', summary: '核对交付', titles: ['交接方案'] }).success).toBe(true);
    const plan = await planPitchOutline(executive, makePorts(), { write });
    expect(plan).toMatchObject({ engineMode: 'ai', title: proposal.title });
    expect(plan.slides.map(({ kind, variant }) => [kind, variant])).toEqual(proposal.slides.map(({ kind, variant }) => [kind, variant]));
    expect(plan.slides[1]).toMatchObject({ coreClaim: proposal.slides[1].coreClaim, visualIntent: 'metrics', evidenceIds: [expect.any(String)] });
    const deck = await generateDeckFromOutline(plan, makePorts());
    expect(JSON.stringify(deck.slides.find(slide => slide.id === plan.slides[1].id))).toContain('92%');
    expect(pitchDeckSchema.parse(deck).generation?.pageSources).toEqual(
      Object.fromEntries(deck.slides.map(({ id }) => [id, 'ai'])),
    );
  });

  it.each([
    ['variant', { kind: 'key-points', variant: 'matrix-table' }],
    ['scenario', { kind: 'comparison', variant: 'matrix-table' }],
    ['wrong count', undefined],
  ])('falls back to the original outline for an invalid %s', async (_, change) => {
    const baseline = await planPitchOutline(executive, makePorts());
    const slides = change ? proposal.slides.map((slide, index) => index === 1 ? { ...slide, ...change } : slide) : proposal.slides.slice(0, 3);
    const plan = await planPitchOutline(executive, makePorts(), { write: async () => ({ ...proposal, slides }) });
    expect(plan).toMatchObject({ engineMode: 'structured', generationFallback: true });
    expect(plan.slides).toEqual(baseline.slides);
  });

  it('adds the cover and closing page around the authored body and retains verified evidence', async () => {
    const ports = makePorts();
    const evidence = { kind: 'ai-evidence' as const, conversationId: 'ac809d86-09ed-46e0-ad47-5ad8df35542e',
      evidenceId: 'ev1-' + 'b'.repeat(64), digest: 'c'.repeat(64) };
    vi.mocked(ports.readAiReference).mockResolvedValue({
      buildingIds: ['east'], title: '对话原件', caption: '正式数据', sections: [{ heading: '核验结果', body: '保留原件内容' }],
    });
    const brief = { ...office, pinnedBuildingIds: [...office.pinnedBuildingIds], aiEvidence: evidence };
    const baseline = await planPitchOutline(brief, ports);
    const body = proposal.slides.slice(1, -1).map(slide => ({ ...slide, coreClaim: undefined }));
    const plan = await planPitchOutline(brief, ports, { write: async () => ({ ...proposal, slides: body }) });
    expect(plan).toMatchObject({ engineMode: 'ai' });
    expect(plan.slides.map(({ kind }) => kind)).toEqual(['cover', ...body.map(({ kind }) => kind), 'freeform', 'closing-contact']);
    expect(plan.slides.at(-2)).toEqual(baseline.slides.find(page => page.aiEvidence));
    const deck = await generateDeckFromOutline(plan, ports);
    expect(deck.generation?.pageSources?.[plan.slides.at(-2)!.id]).toBe('structured');
    expect(ports.readAiReference).toHaveBeenCalledTimes(3);

    const repeated = await planPitchOutline(brief, ports, { write: async () => ({ ...proposal, slides: Array(3).fill(body[1]) }) });
    expect(repeated).toMatchObject({ generationFallback: true, engineMode: 'structured', slides: baseline.slides });
  });

  it('precomputes sourced rent, trend and occupancy-cost comparisons and rejects fabricated references', async () => {
    const plan = await planPitchOutline({ ...office, pinnedBuildingIds: [...office.pinnedBuildingIds], briefMaterial: {
      markets: ['CBD'], areaSqm: 1000, termMonths: 12, quotes: [],
    } }, makePorts());
    const ledger = buildVerifiedFactLedger({ plan, buildings, market });
    expect(compactFactLedger(ledger)).toEqual(expect.arrayContaining([
      expect.objectContaining({ label: expect.stringContaining('最高与最低差额'), value: '50 元/㎡/月' }),
      expect.objectContaining({ label: expect.stringContaining('最高较最低增幅'), value: '25%' }),
      expect.objectContaining({ label: expect.stringContaining('环比下降'), value: '20%' }),
      expect.objectContaining({ label: expect.stringContaining('首末期下降'), value: '28%' }),
      expect.objectContaining({ label: expect.stringContaining('全租期成本差额'), value: '730000 元' }),
    ]));
    const recommendation = 'CBD 净有效租金环比下降 20%，可据此重谈报价';
    expect(advisoryCopy(recommendation, 90)).toBeUndefined();
    expect(advisoryCopy(recommendation, 90, { factLedger: ledger })).toBe(recommendation);
    expect(advisoryCopy('优先以华宁大厦的 200 元/㎡/月询价', 90, { factLedger: ledger })).toContain('华宁大厦');
    expect(advisoryCopy('启明大厦净有效租金比华宁大厦高 25%', 90, { factLedger: ledger })).toContain('25%');
    expect(advisoryCopy('华宁大厦净有效租金比启明大厦低 20%', 90, { factLedger: ledger })).toContain('20%');
    for (const claim of ['CBD 净有效租金环比下降 21%', 'CBD 净有效租金环比升 20%', 'CBD 2026-Q2 净有效租金 225 元/㎡/月',
      '星河大厦净有效租金为 200 元/㎡/月', '优先安排未来华宁大厦带看', '华宁大厦净有效租金为 250 元/㎡/月',
      '华宁大厦净有效租金比启明大厦高 25%', '华宁大厦净有效租金比启明大厦低 25%',
      '华宁大厦将在 2027 年 8 月 1 日交付', '华宁大厦获得 LEED 铂金认证', '转交私密底价 200 元/㎡/月']) {
      expect(advisoryCopy(claim, 90, { factLedger: ledger })).toBeUndefined();
    }
    const text = '完成率：92%\n交付日期：2026年6月30日';
    const documentLedger = buildVerifiedFactLedger({ sourceText: text });
    expect(groundedDocumentCopy('按 92% 的完成率安排交接', text, 'zh', { factLedger: documentLedger })).toBe(true);
    expect(groundedDocumentCopy('安排 2026年7月1日 交接', text, 'zh', { factLedger: documentLedger })).toBe(false);
  });

  it('sends public tenant budgets and masks contact details and private notes', async () => {
    const text = '为客户做办公选址，重点是审批安排\n租户租金预算：216 万元\n手机：13800138000\n内部备注：隐藏记录\n对外信息：统一询价';
    const publicAmount = '公开租金预算：人民币 96 万元';
    const redacted = redactPitchForModel(text + '\n' + publicAmount, true);
    const markers = [...redacted.placeholders.keys()];
    expect(redacted.text).not.toMatch(/13800138000|隐藏记录|REDACTED_BUDGET/);
    expect(redacted.text).toContain('216 万元');
    expect(redacted.text).toContain(publicAmount);
    expect(redacted.text).toMatch(/REDACTED_CONTACT/);
    expect(redacted.text).toMatch(/REDACTED_PRIVATE/);
    expect(restorePitchPlaceholders(markers.join(' '), redacted.placeholders)).toBe('');
    expect(restorePitchPlaceholders('{{REDACTED_BUDGET_999}}', redacted.placeholders)).toBe('');

    const write = vi.fn<PitchWritingPort>().mockResolvedValue({ title: '先统一询价', summary: '再核对审批安排', titles: [] });
    const plan = await planPitchOutline({ ...office, pinnedBuildingIds: [...office.pinnedBuildingIds], prompt: text }, makePorts(), { write });
    expect(plan.engineMode).toBe('ai');
    const sent = write.mock.calls[0][0].brief;
    expect(sent).toContain('216 万元');
    expect(sent).toContain('统一询价');
    expect(sent).not.toMatch(/13800138000|隐藏记录/);

    await generateDeckFromOutline({ ...plan, intake: { answers: [{ id: 'budget', value: '每月 219 万元' },
      { id: 'focus:budget', value: '每月 221 万元' }], materials: [] } }, makePorts(), { write });
    const insights = write.mock.calls.find(([request]) => request.stage === 'insights')?.[0].brief;
    expect(insights).toContain('216 万元');
    expect(JSON.stringify(write.mock.calls)).toContain('219 万元');
  });

  it('distinguishes AI insights from structured pages and records the source periods', async () => {
    const allSeries = { ...market, series: [...market.series,
      { name: 'CBD', metric: 'vacancy' as const, categories: ['2026-Q1', '2026-Q2'], values: [0.12, 0.14] },
      { name: '金融街', metric: 'rent' as const, categories: ['2026-Q1', '2026-Q2'], values: [250, 200] },
    ] };
    const ports = makePorts(allSeries);
    const plan = await planPitchOutline({ ...office, pinnedBuildingIds: [...office.pinnedBuildingIds] }, ports);
    let sources: PitchGeneratedSources | undefined;
    const deck = await generateDeckFromOutline({ ...plan, marketRequest: { submarkets: ['CBD', '金融街'] } }, ports, {
      write: async ({ stage }) => stage === 'insights' ? { insights: { 'opening.summary': 'CBD 净有效租金环比降 20%，建议重新询价' } } : { pages: [] },
      captureSources: actual => { sources = actual; },
    });
    expect(deck.slides.find(({ id }) => id === 'opening')).toMatchObject({ recommendation: expect.stringContaining('20%') });
    expect(deck.generation?.pageSources).toMatchObject({ opening: 'ai', close: 'structured' });
    expect(Object.keys(deck.generation?.pageSources ?? {})).toEqual(deck.slides.map(({ id }) => id));
    expect(sources?.market).toEqual({
      submarkets: ['CBD'], period: '2026-Q2', series: [{ name: 'CBD', metric: 'rent', periods: ['2026-Q1', '2026-Q2'] }],
    });
    expect(matchesPitchMarketSource({ ...market,
      series: [{ ...market.series[0], categories: ['2026-Q1', '2026-Q2'], values: [225, 180] }],
    }, sources!.market!)).toBe(true);
  });

  it('uses fresh building IDs and leaves ambiguous single-property pages pending', async () => {
    const readStacking = vi.fn<NonNullable<PitchDataPort['readStacking']>>();
    const ports = { ...makePorts(), readStacking };
    const plan = await planPitchOutline({ ...office, pinnedBuildingIds: [...office.pinnedBuildingIds] }, ports);
    const deck = await generateDeckFromOutline({ ...plan, slides: [
      { id: 'east-profile', kind: 'spotlight', variant: 'data-only', title: '华宁大厦精讲', purpose: '核对交付' },
      { id: 'west-profile', kind: 'spotlight', variant: 'data-only', title: '启明大厦精讲', purpose: '核对交付' },
      { id: 'unbound', kind: 'spotlight', variant: 'data-only', title: '楼宇精讲', purpose: '核对交付' },
      { id: 'floors', kind: 'stacking-plan', variant: 'vertical', title: '楼层分布', purpose: '核对交付' },
    ] }, ports);
    expect(deck.slides).toMatchObject([
      { kind: 'spotlight', buildingName: '华宁大厦' }, { kind: 'spotlight', buildingName: '启明大厦' },
      { generationStatus: 'failed', failureMessage: expect.stringContaining('楼宇') }, { generationStatus: 'failed' },
    ]);
    expect(readStacking).not.toHaveBeenCalled();
  });

  it('ignores search thumbnails and renders only the bound property data', async () => {
    const base = makePorts();
    const ports = { ...base, searchBuildings: async (query: Parameters<PitchDataPort['searchBuildings']>[0]) =>
      (await base.searchBuildings(query)).map(row => ({ ...row, photoSrc: `/${row.id}-verified.jpg` })) };
    const plan = await planPitchOutline({ ...office, pinnedBuildingIds: [...office.pinnedBuildingIds] }, ports);
    const deck = await generateDeckFromOutline({ ...plan, slides: [
      { id: 'monograph', kind: 'monograph-spread', variant: 'detail-pair-tall', title: '启明大厦实景', purpose: '核对楼宇条件',
        buildingId: 'west', copySource: 'ai' },
    ] }, ports);
    expect(deck.slides[0]).toMatchObject({ kind: 'spotlight', variant: 'data-only', buildingName: '启明大厦' });
    expect(JSON.stringify(deck.slides[0])).not.toContain('west-verified');
    expect(JSON.stringify(deck.slides[0])).not.toMatch(/east-verified|图库|室内示例|detailLeft|detailRight/);
  });

  it('replays a verified market headline even when its single-property page needs confirmation', async () => {
    const ports = makePorts();
    const plan = await planPitchOutline({ ...office, pinnedBuildingIds: [...office.pinnedBuildingIds] }, ports);
    let sources: PitchGeneratedSources | undefined;
    const deck = await generateDeckFromOutline({ ...plan, engineMode: 'ai', slides: [
      { id: 'single', kind: 'spotlight', variant: 'data-only', title: 'CBD 净有效租金环比下降 20%',
        purpose: '核对交付', copySource: 'ai' },
    ] }, ports, { captureSources: actual => { sources = actual; } });
    expect(deck.slides[0]).toMatchObject({ generationStatus: 'failed', title: 'CBD 净有效租金环比下降 20%' });
    expect(deck.generation?.pageSources).toEqual({ single: 'ai' });
    expect(sources?.market?.series).toEqual([{ name: 'CBD', metric: 'rent', periods: ['2026-Q1', '2026-Q2'] }]);
  });

  it('plots the rent headline even when a legacy page ID and its purpose refer to vacancy', async () => {
    const vacancy = { name: 'CBD', metric: 'vacancy' as const, categories: ['2026-Q1', '2026-Q2'], values: [0.12, 0.14] };
    const ports = makePorts({ ...market, series: [vacancy, ...market.series] });
    const plan = await planPitchOutline({ ...office, pinnedBuildingIds: [...office.pinnedBuildingIds] }, ports);
    const edited = { ...plan, slides: [
      { id: 'vacancy-trend', kind: 'chart-insight' as const, variant: 'wide-chart', title: '净有效租金走势',
        purpose: '结合空置率解读租金变化' },
    ] };
    const deck = await generateDeckFromOutline(edited, ports);
    expect(deck.slides[0]).toMatchObject({ kind: 'chart-insight', chart: { series: [{ name: 'CBD', values: [250, 225, 180] }] } });
    const missing = await generateDeckFromOutline(edited, makePorts({ ...market, series: [vacancy] }));
    expect(missing.slides[0].generationStatus).toBe('failed');
  });

  it('preserves manually edited deck and page titles while checking untouched model titles', async () => {
    const ports = makePorts();
    const plan = await planPitchOutline({ ...office, pinnedBuildingIds: [...office.pinnedBuildingIds] }, ports);
    const deck = await generateDeckFromOutline({ ...plan, engineMode: 'ai', title: '2027 年选址计划', manualTitle: true,
      slides: plan.slides.map((draft, index) => index === 0 ? { ...draft, title: '2027 年启动安排', manualTitle: true, copySource: 'ai' }
        : index === 1 ? { ...draft, title: '2028 年动作', copySource: 'ai' } : draft),
    }, ports);
    expect(deck.title).toBe('2027 年选址计划');
    expect(deck.slides[0].title).toBe('2027 年启动安排');
    expect(deck.slides[1].title).not.toContain('2028');
  });

  it('protects a manually edited document page title during enrichment', async () => {
    const ports = makePorts();
    const plan = await planPitchOutline({ prompt: '# 交付复盘\n## 现场交付\n核对部门交接清单并集中登记问题。\n## 后续工作\n汇总各小组确认意见。',
      scenario: 'general-document' }, ports);
    const page = plan.slides.find(draft => draft.kind === 'freeform' || draft.kind === 'key-points')!;
    const deck = await generateDeckFromOutline({ ...plan, slides: plan.slides.map(draft => draft.id === page.id
      ? { ...draft, title: '2027 年现场交接安排', manualTitle: true } : draft) }, ports, {
      write: async () => ({ pages: [{ pageId: page.id, title: '重新梳理交接' }] }),
    });
    expect(deck.slides.find(slide => slide.id === page.id)).toMatchObject({ title: '2027 年现场交接安排' });
    expect(deck.generation?.pageSources?.[page.id]).toBe('structured');
  });

  it('grounds the finished recommendation in a public budget and masks a private limit', async () => {
    const plan = await planPitchOutline({ ...office, pinnedBuildingIds: [...office.pinnedBuildingIds], prompt:
      '比较 CBD 办公楼\n公开租金预算：人民币 96 万元\n底价保密：216 万元' }, makePorts());
    const write = vi.fn<PitchWritingPort>().mockImplementation(async ({ stage, brief }) => {
      if (stage !== 'insights') return { pages: [] };
      const request: string = JSON.parse(brief).clientRequest;
      expect(request).toContain('人民币 96 万元');
      return { insights: { 'opening.summary': '公开租金预算：人民币 96 万元' } };
    });
    const deck = await generateDeckFromOutline(plan, makePorts(), { write });
    expect(JSON.stringify(write.mock.calls)).not.toMatch(/216 万元/);
    expect(deck.slides.find(({ id }) => id === 'opening')).toMatchObject({ recommendation: '公开租金预算：人民币 96 万元' });
    expect(JSON.stringify(deck)).not.toMatch(/216 万元|REDACTED_/);
  });
});
