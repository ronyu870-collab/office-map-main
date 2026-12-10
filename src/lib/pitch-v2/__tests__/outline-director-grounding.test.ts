// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { resolveOutlineBuildingId, resolveOutlineMarketMetric } from '../outline-copy';
import { outlineCopySchema, outlineSlideDraftSchema, type PitchMarketSnapshot } from '../outline-types';
import { planPitchOutline } from '../planner';
import type { PitchBuilding, PitchDataPort } from '../server-data';

const candidates: PitchBuilding[] = [
  { id: 'east', name: '华宁大厦', submarket: 'CBD', effectiveRent: 180, vacancyRate: 0.08, quarterLabel: '2026-Q2' },
  { id: 'west', name: '启明大厦', submarket: 'CBD', effectiveRent: 210, vacancyRate: 0.12, quarterLabel: '2026-Q2' },
];
const market: PitchMarketSnapshot = {
  quarterLabel: '2026-Q2', sourceNote: '正式季度底表', headlineMetrics: [],
  series: [
    { name: 'CBD', metric: 'vacancy', categories: ['2026-Q1', '2026-Q2'], values: [0.1, 0.12] },
    { name: 'CBD', metric: 'rent', categories: ['2026-Q1', '2026-Q2'], values: [195, 180] },
  ],
};
const makePorts = (snapshot = market): PitchDataPort => ({
  searchBuildings: async query => candidates.filter(row => (!query.buildingIds || query.buildingIds.includes(row.id))
    && (!query.keyword || row.name === query.keyword)),
  getMarketTrends: async () => snapshot,
  searchBrochureHighlights: async () => [],
  readAiReference: vi.fn(), readTopic: vi.fn(),
});
const brief = { scenario: 'site-selection', pageCount: 4, prompt: '比较华宁大厦和启明大厦，核对交付条件',
  pinnedBuildingIds: candidates.map(({ id }) => id) } as const;
const cover = { kind: 'cover', variant: 'colliers-editorial', title: '优先核对交付条件' };
const closing = { kind: 'closing-contact', variant: 'colliers-signature', title: '确认踏勘安排' };
const spotlight = { kind: 'spotlight', variant: 'data-only' } as const;
const marketSlide = { kind: 'chart-insight', variant: 'wide-chart', title: '净有效租金走势', purpose: '结合空置率解读租金变化' };
const points = { kind: 'key-points', variant: 'anchor-split', title: '复核询价口径' };
const reply = (slides: object[]) => ({ title: '交付与询价安排', summary: '先核实交付条件，再安排踏勘', slides });

describe('outline subject binding', () => {
  it('binds each display page to the named candidate in its title or purpose', async () => {
    const plan = await planPitchOutline(brief, makePorts(), { write: async () => reply([
      cover,
      { ...spotlight, title: '华宁大厦｜复核交付条件', purpose: '参考启明大厦的交付安排' },
      { ...spotlight, title: '核对现有空置空间', purpose: '查看启明大厦的交付条件' },
      closing,
    ]) });
    expect(plan.engineMode).toBe('ai');
    expect(plan.slides.filter(({ kind }) => kind === 'spotlight').map(({ buildingId }) => buildingId)).toEqual(['east', 'west']);
  });

  it('requires unique subjects and rejects a conflicting explicit ID', async () => {
    expect(resolveOutlineBuildingId({ ...spotlight, title: '华宁大厦和启明大厦' }, candidates)).toBeUndefined();
    expect(resolveOutlineBuildingId({ ...spotlight, title: '华宁大厦B座' }, candidates)).toBeUndefined();
    expect(resolveOutlineBuildingId({ ...spotlight, title: '核对交付条件', buildingId: 'west' }, candidates)).toBe('west');
    const baseline = await planPitchOutline(brief, makePorts());
    for (const slide of [
      { ...spotlight, title: '复核交付条件' },
      { ...spotlight, title: '启明大厦｜复核交付条件', buildingId: 'east' },
    ]) {
      const plan = await planPitchOutline(brief, makePorts(), { write: async () => reply([cover, slide, points, closing]) });
      expect(plan).toMatchObject({ engineMode: 'structured', generationFallback: true, slides: baseline.slides });
    }
  });

  it('binds a guided single-building fallback to the only exact subject', async () => {
    const plan = await planPitchOutline({ ...brief, scenario: 'single-building', prompt: '单楼推介「启明大厦」', pageCount: 6 }, makePorts());
    expect(plan.slides.find(({ kind }) => kind === 'spotlight')).toMatchObject({ buildingId: 'west' });
  });

  it('uses the primary title within a bound market trend and requires a matching series', async () => {
    const plan = await planPitchOutline(brief, makePorts(), { write: async () => reply([
      cover, { ...marketSlide, id: 'rent-trend', visualIntent: '折线图展示季度走势' }, points, closing,
    ]) });
    expect(plan.engineMode).toBe('ai');
    expect(plan.slides[1]).toMatchObject({ marketMetric: 'rent', title: marketSlide.title });
    expect(plan.slides[1].visualIntent).toBeUndefined();
    expect(resolveOutlineMarketMetric({ ...marketSlide, title: '对照季度走势', marketMetric: 'vacancy' }, market)).toBe('vacancy');
    expect(resolveOutlineMarketMetric({ ...marketSlide, marketMetric: 'vacancy' }, market)).toBeUndefined();
    const vacancyOnly = { ...market, series: market.series.slice(0, 1) };
    const fallback = await planPitchOutline(brief, makePorts(vacancyOnly), {
      write: async () => reply([cover, { ...marketSlide, id: 'rent-trend' }, points, closing]),
    });
    expect(fallback).toMatchObject({ engineMode: 'structured', generationFallback: true });
  });

  it('drops unrecognized model intent without relaxing the stored draft schema', () => {
    const draft = { ...marketSlide, id: 'market', visualIntent: '用折线看趋势' };
    expect(outlineCopySchema.parse(reply([draft])).slides?.[0].visualIntent).toBeUndefined();
    expect(outlineCopySchema.parse(reply([{ ...draft, visualIntent: 'chart' }])).slides?.[0].visualIntent).toBe('chart');
    expect(outlineSlideDraftSchema.safeParse(draft).success).toBe(false);
  });
});
