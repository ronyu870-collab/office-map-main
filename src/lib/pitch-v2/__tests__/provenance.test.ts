// @vitest-environment node
import JSZip from 'jszip';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { syncDeckWithCandidates } from '../deck-sync';
import { exportPitchV2Pptx } from '../export-pptx';
import { generateDeckFromOutline } from '../generator';
import type { PitchMarketSnapshot, PitchOutlinePlan } from '../outline-types';
import { pitchPrintPage } from '../print-slides';
import { combinePitchProvenance, normalizePitchSlideSource } from '../provenance';
import { applyRegeneratedPitchOutline } from '../regenerate';
import type { PitchBuilding, PitchDataPort } from '../server-data';
import { appendPitchPageReceipt, issuePitchRegenerationReceipt, issuePitchSourceReceipt, readPitchSourceReceipt,
  retainVerifiedOfficialPitchPages } from '../server-source-receipt';
import { requiresPitchSourceReplay } from '../source-replay';
import { layoutPitchPage } from '../themes';
import type { PitchDataProvenance, PitchDeck, PitchSlide } from '../types';

vi.mock('server-only', () => ({}));
const officialCopy = /高力国际正式季度数据|Colliers Official Quarterly Data/i;
const plan: PitchOutlinePlan = {
  title: '北京写字楼租赁简报', themeId: 'swiss-slate', scenario: 'quarterly-brief',
  prompt: '制作北京写字楼季度租赁简报', clientSummary: '对比本季度租金与空置。',
  engineMode: 'structured', dataNotes: [], assumptions: { areaSqm: 800, termMonths: 36, fitOutPerSqm: 0, depositMonths: 0 },
  candidates: [], slides: [
    { id: 'cover', kind: 'cover', variant: 'editorial-split', title: '北京写字楼租赁简报', purpose: '本季度写字楼租赁行情' },
    { id: 'compare', kind: 'comparison', variant: 'matrix-table', title: '两栋楼宇的季度指标', purpose: '比较净有效租金与空置率' },
    { id: 'market-rent', kind: 'chart-insight', variant: 'wide-chart', title: '北京净有效租金走势', purpose: '阅读租金季度变化', marketMetric: 'rent' },
    { id: 'overview', kind: 'kpi-showcase', variant: 'hero-four-up', title: '季度租金与空置率', purpose: '阅读北京写字楼季度指标' },
    { id: 'cost', kind: 'cost-model', variant: 'summary-breakdown', title: '租赁成本测算', purpose: '比较已报条款的租期总成本' },
  ],
};
const footprint = (provenance: PitchDataProvenance | undefined, quarterLabel: string) => {
  const buildings: PitchBuilding[] = [210, 240].map((effectiveRent, index) => ({
    id: String(index + 1), name: index ? 'East Tower' : 'West Tower', submarket: 'CBD', grade: 'A',
    effectiveRent, totalArea: 10_000, vacantArea: 1000, vacancyRate: 0.1, rentPerSqmDay: 10, managementFee: 25,
    provenance, quarterLabel,
  }));
  const snapshot: PitchMarketSnapshot = { quarterLabel, provenance, sourceNote: '高力国际正式季度数据',
    series: [{ name: 'CBD', categories: ['2026-Q1', quarterLabel], values: [260, 245], metric: 'rent' }],
    headlineMetrics: [{ label: 'CBD净有效租金', value: '245 元/㎡/月', detail: quarterLabel }],
  };
  const ports: PitchDataPort = {
    searchBuildings: async () => buildings, getMarketTrends: async () => snapshot,
    readTopic: async () => ({ available: false, title: '', caption: '', sections: [] }),
    readAiReference: async () => ({ buildingIds: [], title: '', caption: '', sections: [] }),
    searchBrochureHighlights: async () => [],
  };
  return { outline: { ...plan, quarterLabel, candidates: buildings.map(row => ({
    ...row, matchStatus: 'pinned' as const, matchReason: '本次比较',
  })) }, ports, buildings };
};

async function pptxPages(deck: PitchDeck) {
  const zip = await JSZip.loadAsync(await exportPitchV2Pptx(deck));
  const pages = await Promise.all(Object.keys(zip.files).filter(path => /^ppt\/slides\/slide\d+\.xml$/.test(path))
    .map(path => zip.file(path)!.async('string')));
  return pages.map(xml => [...xml.matchAll(/<a:t>([^<]*)<\/a:t>/g)].map(match => match[1]).join(''));
}

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('Offline fixture'); }));
  vi.stubEnv('SUPABASE_SECRET_KEY', 'local-test-key');
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('季度来源须由服务端数据提供', () => {
  it.each(['wide-chart', 'kpi-band-chart'] as const)('%s 的脚注和指标只采用实际绘制的季度', async variant => {
    const { outline, ports } = footprint('official_locked', '2026-Q3');
    const rent = { ...outline.slides[2], variant };
    const vacancy = { ...rent, id: 'market-vacancy', title: '北京空置率走势', purpose: '阅读空置率变化', marketMetric: 'vacancy' as const };
    ports.getMarketTrends = async () => ({
      quarterLabel: '2026-Q3', provenance: 'official_locked',
      sourceNote: '高力国际正式季度数据 · 2026-Q3 · 按当期有效样本面积加权',
      series: [
        { name: 'CBD', categories: ['2025-Q4', '2026-Q1', '2026-Q2'], values: [270, 260, 245], metric: 'rent' },
        { name: '金融街', categories: ['2026-Q1', '2026-Q2', '2026-Q3'], values: [280, 270, 265], metric: 'rent' },
        { name: 'CBD', categories: ['2026-Q2', '2026-Q3'], values: [0.1, 0.12], metric: 'vacancy' },
      ],
      headlineMetrics: [
        { label: 'CBD净有效租金', value: '245 元/㎡/月', detail: '2026-Q2' },
        { label: '金融街净有效租金', value: '265 元/㎡/月', detail: '2026-Q3' },
        { label: 'CBD空置率', value: '12%', detail: '2026-Q3' },
      ],
    });
    const deck = await generateDeckFromOutline({ ...outline, slides: [rent, vacancy] }, ports);
    const [rentPage, vacancyPage] = deck.slides;
    expect(rentPage).toMatchObject({
      chart: { categories: ['2026-Q1', '2026-Q2'] }, sourcePeriods: ['2026-Q1', '2026-Q2'],
      sourceNote: '高力国际正式季度数据 · 2026-Q1、2026-Q2 · 按当期有效样本面积加权',
    });
    expect(JSON.stringify(rentPage)).not.toContain('2026-Q3');
    if (variant === 'kpi-band-chart') expect(rentPage).toMatchObject({ metrics: [{ label: 'CBD净有效租金' }] });
    expect(vacancyPage.sourcePeriods).toEqual(['2026-Q2', '2026-Q3']);
    expect(vacancyPage.sourceNote).toContain('2026-Q2、2026-Q3');
    const xml = await pptxPages(deck);
    expect(xml[0]).not.toContain('2026-Q3');
    expect(xml[1]).toContain('2026-Q3');
    expect(await pitchPrintPage(deck, 0, Date.now())).not.toContain('2026-Q3');
  });

  it.each([
    ['comparison', 'title', 'West Tower 净有效租金为 88 元'],
    ['comparison', 'purpose', 'West Tower 净有效租金为 240 元'],
    ['spotlight', 'title', 'West Tower 净有效租金为八十八元'],
    ['comparison', 'title', 'West Tower 净有效租金降至八十八'],
    ['comparison', 'title', 'West Tower’s net effective rent is eighty-eight per square metre'],
    ['comparison', 'purpose', 'Net effective rent is CNY eighty-eight'],
    ['spotlight', 'purpose', 'West Tower vacancy is 88%'],
    ['chart-insight', 'title', 'CBD 净有效租金为 88 元'],
  ] as const)('%s 的 %s 不得用锁定行替手填数值背书（%s）', async (kind, field, text) => {
    const { outline, ports } = footprint('official_locked', '2026-Q2');
    const page = kind === 'spotlight' ? { id: 'west', kind, variant: 'data-only', buildingId: '1',
      title: 'West Tower', purpose: '楼宇指标' } : outline.slides.find(row => row.kind === kind)!;
    const edited: PitchOutlinePlan = { ...outline, slides: [{ ...page, [field]: text,
      manualTitle: true, manualPurpose: true }] };
    const draft = await generateDeckFromOutline(edited, ports);
    expect(draft.slides[0]).toMatchObject({ provenance: 'unverified', [field === 'purpose' ? 'subtitle' : 'title']: text });
    expect(JSON.stringify(draft.slides)).not.toMatch(officialCopy);
    // The signing boundary also rejects an independently reintroduced official claim.
    const forged: PitchDeck = { ...draft, slides: draft.slides.map(item => ({
      ...item, provenance: 'official_locked', sourceNote: '高力国际正式季度数据',
    })) };
    const signed = issuePitchSourceReceipt(forged, edited, { buildingIds: ['1', '2'], topics: [] }, 'actor');
    const receipt = readPitchSourceReceipt(signed, 'actor');
    expect(receipt?.officialPages?.[page.id]).toBeUndefined();
    expect(signed.slides[0].provenance).toBe('unverified');
    expect(await pitchPrintPage(signed, 0, Date.now())).not.toMatch(officialCopy);
    expect((await pptxPages(signed)).join('')).not.toMatch(officialCopy);
  });

  it.each(['freeform', 'key-points'] as const)('手填要点进入 %s 正文时也须核对该页来源', kind => {
    const base = { id: 'summary', title: '季度租金', provenance: 'official_locked' as const };
    const notes = [{ heading: '本页要点', body: '甲楼实际净租金为 88 元' }, { heading: '甲楼', body: '210 元/㎡/月' }];
    const page = normalizePitchSlideSource<PitchSlide>(kind === 'freeform'
      ? { ...base, kind, variant: 'open-story', sections: notes }
      : { ...base, kind, variant: 'anchor-split', points: notes });
    expect(page.provenance).toBe('unverified');
    expect(page.sourceNote).not.toMatch(officialCopy);
  });

  it('旧锁页保留原摘要，编辑大纲后新生成的锁页单独签发', async () => {
    const { outline, ports } = footprint('official_locked', '2026-Q2');
    const original = { ...outline.slides[1], locked: true as const };
    const priorPlan = { ...outline, slides: [original] };
    const actual = { buildingIds: ['1', '2'], topics: [] };
    const prior = issuePitchSourceReceipt(await generateDeckFromOutline(priorPlan, ports), priorPlan, actual, 'actor');
    const receipt = readPitchSourceReceipt(prior, 'actor');
    const next = { ...outline, slides: [original, { ...original, id: 'added', title: '2026 年第二季度楼宇对比' }] };
    const generated = await generateDeckFromOutline(next, ports);
    const updated = applyRegeneratedPitchOutline(prior, generated, new Set(['compare']));
    const result = issuePitchRegenerationReceipt(updated, next, actual, 'actor', receipt, new Set(['added']));
    const current = readPitchSourceReceipt(result, 'actor');
    expect(current?.officialPages?.compare).toBe(receipt?.officialPages?.compare);
    expect(current?.officialPages?.added).toMatch(/^[a-f0-9]{64}$/);
    expect(retainVerifiedOfficialPitchPages(result, current).slides.map(slide => slide.provenance))
      .toEqual(['official_locked', 'official_locked']);
  });

  it('首次锁定页在整稿和逐页签发后仍显示正式来源，沿用锁定页不能重签篡改内容', async () => {
    const { outline, ports } = footprint('official_locked', '2026-Q2');
    const locked: PitchOutlinePlan = { ...outline, slides: [{ ...outline.slides[1], locked: true, title: '2026Q2 楼宇比较' }] };
    const draft = await generateDeckFromOutline(locked, ports);
    const sources = { buildingIds: ['1', '2'], topics: [] };
    expect(draft.slides[0]).toMatchObject({ locked: true, provenance: 'official_locked' });
    for (const sign of [issuePitchSourceReceipt, appendPitchPageReceipt]) {
      const signed = sign(draft, locked, sources, 'actor');
      const receipt = readPitchSourceReceipt(signed, 'actor');
      expect(receipt?.officialPages?.compare).toMatch(/^[a-f0-9]{64}$/);
      const checked = retainVerifiedOfficialPitchPages(signed, receipt);
      expect(checked.slides).toEqual(signed.slides);
      expect(await pitchPrintPage(checked, 0, Date.now())).toMatch(officialCopy);
      expect((await pptxPages(checked)).join('')).toMatch(officialCopy);
      const edited: PitchDeck = { ...signed, slides: signed.slides.map(page => page.kind === 'comparison'
        ? { ...page, options: page.options.map(option => ({ ...option, values: { ...option.values, rent: 88 } })) } : page) };
      const regen = issuePitchRegenerationReceipt(edited, locked, sources, 'actor', receipt);
      expect(readPitchSourceReceipt(regen, 'actor')?.officialPages).toEqual(receipt?.officialPages);
      expect(regen.slides[0].provenance).toBe('unverified');
      expect(regen.slides[0].sourceNote).not.toMatch(officialCopy);
    }
  });

  it('意外来源值降级，未绑定类别的正式标记也必须重放', () => {
    expect(combinePitchProvenance(['official_locked', 'unexpected' as PitchDataProvenance])).toBe('unverified');
    expect(requiresPitchSourceReplay({ title: '租金', themeId: 'swiss-slate', slides: [{
      id: 'manual', kind: 'freeform', variant: 'two-column-story', title: '租金', provenance: 'official_locked',
      sections: [{ heading: '报价', body: '240 元' }],
    }] })).toBe(true);
  });

  it.each(['2026Q2', '2026-Q2'])('模拟数据使用 %s 时生成稿、预览、PPTX 全页保持模拟口径', async quarter => {
    const { outline, ports } = footprint('simulated', quarter);
    const deck = await generateDeckFromOutline(outline, ports);
    expect(deck.slides.some(page => page.provenance === 'simulated')).toBe(true);
    expect(JSON.stringify(deck)).not.toMatch(officialCopy);
    expect(deck.slides.flatMap((slide, i) => layoutPitchPage(deck, slide, i).marks)).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: 'text', text: expect.stringContaining('模拟/测算数据 · 2026-Q2') }),
    ]));
    const xml = await pptxPages(deck);
    expect(xml).toHaveLength(deck.slides.length);
    expect(xml.join('\n')).toContain('模拟/测算数据');
    expect(xml.join('\n')).not.toMatch(officialCopy);
  });

  it.each([['zh', '高力国际正式季度数据'], ['en', 'Colliers Official Quarterly Data']] as const)(
    '锁定来源在 %s 保留正式标注，成本测算单独说明', async (language, official) => {
      const { outline, ports } = footprint('official_locked', '2026-Q2');
      const deck = await generateDeckFromOutline({ ...outline, language }, ports);
      const compare = deck.slides.find(page => page.id === 'compare')!;
      const cost = deck.slides.find(page => page.id === 'cost')!;
      expect(compare.provenance).toBe('official_locked');
      expect(compare.sourceNote).toContain(official + ' · 2026-Q2');
      expect(cost.provenance).toBe('simulated');
      expect(cost.sourceNote).not.toMatch(officialCopy);
      const xml = await pptxPages(deck);
      expect(xml.join('\n')).toContain(official);
      const html = await pitchPrintPage(deck, deck.slides.indexOf(compare), Date.now());
      expect(html).toContain(official);
    },
  );

  it('用户报价和历史来源文案按各自口径展示，刷新楼宇时清除旧标注', async () => {
    const { buildings } = footprint('user_quote', '2026-Q2');
    const deck: PitchDeck = { title: '楼宇对比', themeId: 'swiss-slate', slides: [{
      id: 'comparison', kind: 'comparison', variant: 'matrix-table', title: '楼宇对比',
      columns: [{ key: 'rent', label: '租金' }],
      options: buildings.map(row => ({ name: row.name, values: { rent: row.effectiveRent! } })),
      provenance: 'official_locked', sourceKind: 'building', sourceNote: '高力国际正式季度数据 · 2026-Q2',
    }] };
    expect(normalizePitchSlideSource({ ...deck.slides[0], provenance: undefined }).sourceNote).toBe('参考口径（非正式季度库） · 2026-Q2');
    const synced = await syncDeckWithCandidates(deck, buildings);
    expect(synced.deck.slides[0]).toMatchObject({ provenance: 'user_quote', sourceNote: '用户输入报价 · 2026-Q2' });
  });

  it('内部导出保留签名页，拒绝沿用其他页或手改值的正式署名', async () => {
    const { outline, ports, buildings } = footprint('official_locked', '2026-Q2');
    const draft = await generateDeckFromOutline(outline, ports);
    const actor = 'test-actor';
    const signed = issuePitchSourceReceipt(draft, outline, { buildingIds: ['1', '2'], topics: [] }, actor);
    const receipt = readPitchSourceReceipt(signed, actor);
    const checked = retainVerifiedOfficialPitchPages(signed, receipt);
    expect(checked.slides.find(page => page.id === 'compare')?.provenance).toBe('official_locked');
    const tampered: PitchDeck = { ...signed, slides: signed.slides.map(page => page.kind === 'comparison'
      ? { ...page, options: page.options.map(option => ({ ...option, values: { ...option.values, rent: 88 } })) }
      : page) };
    const unconfirmed = retainVerifiedOfficialPitchPages(tampered, receipt);
    expect(unconfirmed.slides.find(page => page.kind === 'comparison')).toMatchObject({
      provenance: 'unverified', sourceNote: '参考口径（非正式季度库） · 2026-Q2',
    });
    expect(retainVerifiedOfficialPitchPages(signed, undefined).slides.some(page => page.provenance === 'official_locked')).toBe(false);
    const refreshed = await syncDeckWithCandidates(unconfirmed, buildings);
    expect(refreshed.deck.slides.find(page => page.kind === 'comparison')).toMatchObject({
      provenance: 'unverified', sourceNote: '参考口径（非正式季度库） · 2026-Q2',
    });
  });
});
