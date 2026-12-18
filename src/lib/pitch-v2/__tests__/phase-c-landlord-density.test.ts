// @vitest-environment node
import JSZip from 'jszip';
import { PDFDocument } from 'pdf-lib';
import { describe, expect, it, vi } from 'vitest';
import { hasRestrictedClientCopy } from '@/src/lib/shared-intelligence/delivery/desensitization';
import { studioLayoutKinds } from '@/src/lib/shared-intelligence/design/spec';
import { createSlide } from '@/src/components/pitch-v2/slide-templates';
import { exportPitchV2Pdf } from '../export-pdf';
import { exportPitchV2Pptx } from '../export-pptx';
import { generateDeckFromOutline } from '../generator';
import type { PitchMarketSnapshot } from '../outline-types';
import { planPitchOutline } from '../planner';
import type { PitchBuilding, PitchDataPort } from '../server-data';
import { layoutPitchPage } from '../themes';
import { pitchDeckSchema, pitchSlideSchema } from '../types';
import { auditPitchDeck } from '../visual-audit';

const quarterLabel = '2026-Q3';
const wfcCatalog: PitchBuilding[] = [
  {
    id: 'wfc-1', name: '环球金融中心', submarket: 'CBD', grade: 'P',
    effectiveRent: 186.67, rentPerSqmDay: 8.6, managementFee: 38,
    totalArea: 177_847, vacantArea: 39_372, vacancyRate: 0.2214, completionYear: 2008, quarterLabel,
  },
  {
    id: 'pvg-1', name: '北京侨福芳草地', submarket: 'CBD', grade: 'P',
    effectiveRent: 202.36, rentPerSqmDay: 9.4, managementFee: 40,
    totalArea: 120_000, vacantArea: 18_228, vacancyRate: 0.1519, completionYear: 2012, quarterLabel,
  },
  {
    id: 'cp-1', name: '正大中心', submarket: 'CBD', grade: 'P',
    effectiveRent: 233.33, rentPerSqmDay: 11.2, managementFee: 42,
    totalArea: 196_000, vacantArea: 24_128, vacancyRate: 0.1231, completionYear: 2019, quarterLabel,
  },
  {
    id: 'tk-1', name: '泰康集团大厦', submarket: 'CBD', grade: 'P',
    effectiveRent: 241.67, rentPerSqmDay: 11.8, managementFee: 44,
    totalArea: 145_000, vacantArea: 4_350, vacancyRate: 0.03, completionYear: 2018, quarterLabel,
  },
];

const cbdMarket: PitchMarketSnapshot = {
  quarterLabel,
  series: [
    { name: 'CBD', categories: ['2025-Q4', '2026-Q1', '2026-Q2', '2026-Q3'], values: [255.09, 211.59, 205.32, 217.55], metric: 'rent' },
    { name: 'CBD', categories: ['2025-Q4', '2026-Q1', '2026-Q2', '2026-Q3'], values: [0.1348, 0.1714, 0.1632, 0.1544], metric: 'vacancy' },
  ],
  headlineMetrics: [
    { label: 'CBD净有效租金', value: '217.55 元/㎡/月', detail: quarterLabel },
    { label: 'CBD空置率', value: '15.44%', detail: quarterLabel },
  ],
  sourceNote: '高力国际北京甲级写字楼正式季度统计 · 2026-Q3',
};

function makeWfcPorts(): PitchDataPort {
  return {
    searchBuildings: vi.fn(async query => wfcCatalog.filter(row =>
      (!query.buildingIds || query.buildingIds.includes(row.id))
      && (!query.keyword || row.name.includes(query.keyword))
      && (!query.submarkets?.length || query.submarkets.includes(row.submarket)),
    ).slice(0, query.limit ?? wfcCatalog.length)),
    getMarketTrends: vi.fn(async () => cbdMarket),
    searchBrochureHighlights: vi.fn(async () => []),
    readAiReference: vi.fn(),
    readTopic: vi.fn(),
  };
}

describe('Phase C · 高密度商业模板库与招商代理全链路质量', () => {
  it('正常商务短语「前期保密 / 交易保密」不再误判为机密遮蔽，同时保留真实机密拦截', () => {
    expect(hasRestrictedClientCopy('前期保密')).toBe(false);
    expect(hasRestrictedClientCopy('错峰接待与交易保密机制')).toBe(false);
    expect(hasRestrictedClientCopy('看房保密安排')).toBe(false);
    expect(hasRestrictedClientCopy('保密')).toBe(true);
    expect(hasRestrictedClientCopy('【保密】')).toBe(true);
    expect(hasRestrictedClientCopy('保密条款：年租金 180 元')).toBe(true);
    expect(hasRestrictedClientCopy('保密底价 165 元/㎡/月')).toBe(true);
  });

  it('环球金融中心 12 页招商代理提案使用多元高密度版式、检测租金企稳拐点、零误遮蔽并导出完整 PPTX/PDF', async () => {
    const ports = makeWfcPorts();
    const prompt = [
      '我们正在竞标北京 CBD 核心区「环球金融中心」独家招商代理委托，汇报对象是业主资管委员会与租赁总监。',
      '该项目当前存在 35,000–40,000 ㎡ 集中去化压力，业主最关注如何在未来 6 个月内提升出租率并守住净有效租金底线。',
      '请制作一份 12 页正式招商代理竞标提案，覆盖市场与竞品对标、三类主力客群画像、分层定价激励、渠道动员与 6 个月并行执行路线图。',
    ].join('\n');

    const plan = await planPitchOutline({
      prompt,
      scenario: 'landlord-leasing',
      authoring: 'guided',
      commercialSources: true,
      pageCount: 12,
      themeId: 'colliers-official',
    }, ports);

    expect(plan.scenario).toBe('landlord-leasing');
    const deck = await generateDeckFromOutline(plan, ports);
    expect(pitchDeckSchema.parse(deck)).toEqual(deck);

    // 1. Cover contains building name and landlord meta items
    const cover = deck.slides[0];
    expect(cover.kind).toBe('cover');
    expect(cover.title).toContain('环球金融中心');

    // 2. High-density layout diversity (no 4 consecutive sparse key-points!)
    const kinds = deck.slides.map(s => s.kind);
    expect(kinds).toEqual(expect.arrayContaining([
      'project-highlights',
      'scenario-options',
      'chart-insight',
      'comparison',
      'layered-architecture',
      'funnel-stages',
      'workstream-roadmap',
      'closing-contact',
    ]));

    // 3. Chart insights distinguish vacancy vs rent AND detect Q3 rebound (+5.95% QoQ)
    const charts = deck.slides.filter((s): s is Extract<typeof s, { kind: 'chart-insight' }> => s.kind === 'chart-insight');
    expect(charts.length).toBe(2);
    const vacancyChart = charts.find(c => c.chart.unit.includes('空置'))!;
    const rentChart = charts.find(c => c.chart.unit.includes('租金'))!;
    expect(vacancyChart.insights[0].body).not.toBe(rentChart.insights[0].body);
    expect(JSON.stringify(rentChart.insights)).toMatch(/环比回升|企稳/);
    expect(JSON.stringify(vacancyChart.insights)).toContain('环球金融中心');

    // 4. Comparison drops redundant constant submarket/quarter columns and adds rentGap
    const comp = deck.slides.find((s): s is Extract<typeof s, { kind: 'comparison' }> => s.kind === 'comparison')!;
    const colKeys = comp.columns.map(c => c.key);
    expect(colKeys).not.toContain('market');
    expect(colKeys).not.toContain('quarter');
    expect(colKeys).toContain('rentGap');
    expect(comp.options[0].recommended).toBe(true);
    expect(comp.subtitle).toContain('环球金融中心');

    // 5. Closing colliers-signature visibly lays out contacts cards
    const closing = deck.slides.at(-1)!;
    expect(closing.kind).toBe('closing-contact');
    if (closing.kind === 'closing-contact') {
      expect(closing.contacts.length).toBeGreaterThanOrEqual(2);
      const rendered = layoutPitchPage(deck, closing, deck.slides.length - 1);
      const renderedText = rendered.marks.filter(m => m.kind === 'text').map(m => m.text).join(' ');
      expect(renderedText).toContain(closing.contacts[0].label);
    }

    // 6. Zero false redaction & zero visual-audit blockers
    expect(JSON.stringify(deck)).not.toContain('〔已遮蔽〕');
    expect(auditPitchDeck(deck).filter(item => item.kind === 'text-overflow')).toEqual([]);

    // 7. Native PPTX & PDF export cleanly with zero 〔已遮蔽〕
    const [pptx, pdf] = await Promise.all([exportPitchV2Pptx(deck), exportPitchV2Pdf(deck)]);
    const zip = await JSZip.loadAsync(pptx, { checkCRC32: true });
    const slideXmls = await Promise.all(
      Object.keys(zip.files).filter(name => /^ppt\/slides\/slide\d+\.xml$/.test(name))
        .map(name => zip.file(name)!.async('string')),
    );
    expect(slideXmls.join('\n')).not.toContain('已遮蔽');
    const pdfDoc = await PDFDocument.load(pdf);
    expect(pdfDoc.getPageCount()).toBe(deck.slides.length);
  });

  it('全部 32 套模板库预设通过 Schema 校验且不含单行空白占位敷衍文案', () => {
    for (const kind of studioLayoutKinds) {
      const slide = createSlide(kind, `tpl-${kind}`, []);
      expect(pitchSlideSchema.safeParse(slide).success).toBe(true);
      expect(JSON.stringify(slide)).not.toContain('在此填写内容');
    }
  });
});
