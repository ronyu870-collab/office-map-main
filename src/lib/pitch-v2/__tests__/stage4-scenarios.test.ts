// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { exportPitchV2Pdf } from '../export-pdf';
import { exportPitchV2Pptx } from '../export-pptx';
import { generateDeckFromOutline } from '../generator';
import type { PitchMarketSnapshot } from '../outline-types';
import { planPitchOutline } from '../planner';
import type { PitchBuilding, PitchDataPort } from '../server-data';
import { pitchDeckSchema } from '../types';

const quarterLabel = '2026-Q2';
const catalog: PitchBuilding[] = [
  {
    id: 'av-1', name: '艾维克大厦', submarket: 'CBD', grade: 'B',
    effectiveRent: 133.33, rentPerSqmDay: 5.5, managementFee: 28, totalArea: 29_000, vacantArea: 5_200, vacancyRate: 0.1793, quarterLabel,
  },
  {
    id: 'gm-3', name: '国贸大厦A座(三期)', submarket: 'CBD', grade: 'P',
    effectiveRent: 340.0, rentPerSqmDay: 14.5, managementFee: 45, totalArea: 112_000, vacantArea: 8_960, vacancyRate: 0.08, quarterLabel,
  },
  {
    id: 'gm-1', name: '国贸写字楼1座', submarket: 'CBD', grade: 'A',
    effectiveRent: 280.5, rentPerSqmDay: 12.6, managementFee: 42, totalArea: 86_000, vacantArea: 11_180, vacancyRate: 0.13, quarterLabel,
  },
  {
    id: 'bs-1', name: '宝钢大厦', submarket: 'CBD', grade: 'A',
    effectiveRent: 157.5, rentPerSqmDay: 10.85, managementFee: 34, totalArea: 47_000, vacantArea: 1_800, vacancyRate: 0.0383, quarterLabel,
  },
  {
    id: 'jrj-1', name: '金融街中心', submarket: '金融街', grade: 'P',
    effectiveRent: 345.0, rentPerSqmDay: 15.2, managementFee: 46, totalArea: 72_000, vacantArea: 4_320, vacancyRate: 0.06, quarterLabel,
  },
  {
    id: 'zgc-1', name: '中关村融科资讯中心', submarket: '中关村', grade: 'A',
    effectiveRent: 218.0, rentPerSqmDay: 9.8, managementFee: 35, totalArea: 68_000, vacantArea: 9_520, vacancyRate: 0.14, quarterLabel,
  },
  {
    id: 'wj-1', name: '望京浦项中心', submarket: '望京-酒仙桥', grade: 'A',
    effectiveRent: 145.0, rentPerSqmDay: 6.5, managementFee: 32, totalArea: 60_000, vacantArea: 12_000, vacancyRate: 0.2, quarterLabel,
  },
];

const market: PitchMarketSnapshot = {
  quarterLabel,
  series: [
    { name: 'CBD', categories: ['2025-Q4', '2026-Q1', '2026-Q2'], values: [255.09, 211.59, 205.32], metric: 'rent' },
    { name: '金融街', categories: ['2025-Q4', '2026-Q1', '2026-Q2'], values: [338.2, 326.5, 319.4], metric: 'rent' },
    { name: 'CBD', categories: ['2025-Q4', '2026-Q1', '2026-Q2'], values: [0.15, 0.16, 0.1632], metric: 'vacancy' },
    { name: '金融街', categories: ['2025-Q4', '2026-Q1', '2026-Q2'], values: [0.09, 0.095, 0.102], metric: 'vacancy' },
  ],
  headlineMetrics: [
    { label: 'CBD净有效租金', value: '205.32 元/㎡/月', detail: quarterLabel },
    { label: 'CBD空置率', value: '16.32%', detail: quarterLabel },
    { label: '金融街净有效租金', value: '319.4 元/㎡/月', detail: quarterLabel },
    { label: '金融街空置率', value: '10.2%', detail: quarterLabel },
  ],
  sourceNote: '高力国际北京写字楼正式季度统计，按当期有效样本面积加权。',
};

function makePorts(): PitchDataPort {
  return {
    readAiReference: vi.fn(async () => ({ buildingIds: [], title: '参考', caption: quarterLabel, sections: [{ heading: '摘要', body: '已核对' }] })),
    readTopic: vi.fn(async topic => ({
      available: true,
      title: topic === 'floors' ? '楼层销控与单元状态' : '同楼成交参照',
      caption: '高力国际正式授权底表',
      sections: [{ heading: '高区整层 · 2,100 ㎡', body: '状态可租，预计次月交付，须向业主书面复核。' }],
    })),
    searchBuildings: vi.fn(async query => catalog.filter(row =>
      (!query.buildingIds || query.buildingIds.includes(row.id))
      && (!query.keyword || row.name.includes(query.keyword))
      && (!query.submarkets?.length || query.submarkets.includes(row.submarket)),
    ).slice(0, query.limit ?? catalog.length)),
    getMarketTrends: vi.fn(async () => market),
    searchBrochureHighlights: vi.fn(async () => []),
  };
}

describe('Stage 4 四大高频提案场景统一复用', () => {
  it('招商代理场景锁定主推楼宇、自动补齐同商圈竞品并导出原生 PPTX 与矢量 PDF', async () => {
    const ports = makePorts();
    const plan = await planPitchOutline({
      prompt: '为「国贸写字楼1座」做一份招商代理提案，对标 CBD 核心竞品，梳理楼层销控与招租去化策略。',
    }, ports);

    expect(plan.scenario).toBe('leasing-agency');
    expect(plan.themeId).toBe('executive-navy');
    expect(plan.candidates[0].name).toBe('国贸写字楼1座');
    expect(plan.candidates[1].grade).toMatch(/^[AP]$/);
    expect(plan.candidates.length).toBeGreaterThanOrEqual(2);
    expect(plan.slides.map(s => s.kind)).toEqual(expect.arrayContaining([
      'cover', 'kpi-showcase', 'chart-insight', 'comparison', 'spotlight', 'freeform', 'key-points', 'timeline',
    ]));

    const deck = await generateDeckFromOutline(plan, ports);
    expect(pitchDeckSchema.parse(deck)).toEqual(deck);
    expect(deck.slides.some(s => s.kind === 'key-points' && s.points.some(p => p.heading.includes('目标租户')))).toBe(true);
    const agencyKpi = deck.slides.find(s => s.kind === 'kpi-showcase');
    expect(agencyKpi?.kind === 'kpi-showcase' && agencyKpi.metrics[0].value).toBe('280.5');
    expect(agencyKpi?.kind === 'kpi-showcase' && agencyKpi.metrics[0].detail).toBe('元/㎡/月');
    expect(agencyKpi?.kind === 'kpi-showcase' && agencyKpi.conclusion).not.toContain('1,000 ㎡');
    const [pptx, pdf] = await Promise.all([exportPitchV2Pptx(deck), exportPitchV2Pdf(deck)]);
    expect(pptx.byteLength).toBeGreaterThan(20_000);
    expect(Buffer.from(pdf.subarray(0, 5)).toString('ascii')).toBe('%PDF-');
  });

  it('单楼推介精确匹配带括号期数后缀的楼宇名称，未提销控时招商提案不强插空页', async () => {
    const ports = makePorts();
    const singlePlan = await planPitchOutline({
      prompt: '为「国贸大厦A座(三期)」做一份单楼办公推介，约 1,200 ㎡，突出地铁通勤与租赁成本测算。',
    }, ports);

    expect(singlePlan.scenario).toBe('single-building');
    expect(singlePlan.themeId).toBe('architectural-stone');
    expect(singlePlan.candidates).toHaveLength(1);
    expect(singlePlan.candidates[0].name).toBe('国贸大厦A座(三期)');

    const agencyNoFloor = await planPitchOutline({
      prompt: '为「国贸写字楼1座」做一份招商代理提案，梳理竞品对标、客群画像与去化节奏。',
    }, ports);
    expect(agencyNoFloor.slides.some(s => s.customTopic === '楼层销控与单元状态')).toBe(false);
  });

  it('季度市场简报场景默认覆盖四大核心商圈、同时输出租金与空置双走势图并正常导出', async () => {
    const ports = makePorts();
    const plan = await planPitchOutline({
      prompt: '出一份北京甲级写字楼季度市场简报，分析核心商圈租金与空置走势。',
    }, ports);

    expect(plan.scenario).toBe('quarterly-brief');
    expect(plan.themeId).toBe('colliers-ink');
    expect(ports.getMarketTrends).toHaveBeenCalledWith(['CBD', '金融街', '中关村', '望京-酒仙桥']);

    const deck = await generateDeckFromOutline(plan, ports);
    expect(pitchDeckSchema.parse(deck)).toEqual(deck);
    const charts = deck.slides.filter(s => s.kind === 'chart-insight');
    expect(charts).toHaveLength(2);
    expect(charts[0].kind === 'chart-insight' && charts[0].chart.unit).toContain('净有效租金');
    expect(charts[1].kind === 'chart-insight' && charts[1].chart.unit).toContain('空置率');
    const kpi = deck.slides.find(s => s.kind === 'kpi-showcase');
    expect(kpi?.kind === 'kpi-showcase' && kpi.metrics[0].label).toBe('CBD净有效租金');
    expect(kpi?.kind === 'kpi-showcase' && kpi.metrics[0].value).toBe('205.32');
    expect(kpi?.kind === 'kpi-showcase' && kpi.metrics[0].detail).toContain('元/㎡/月');
    expect(plan.candidates.find(c => c.submarket === 'CBD')?.grade).toMatch(/^[AP]$/);

    const [pptx, pdf] = await Promise.all([exportPitchV2Pptx(deck), exportPitchV2Pdf(deck)]);
    expect(pptx.byteLength).toBeGreaterThan(20_000);
    expect(Buffer.from(pdf.subarray(0, 5)).toString('ascii')).toBe('%PDF-');
  });
});
