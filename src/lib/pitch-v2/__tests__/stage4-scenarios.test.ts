// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { exportPitchV2Pdf } from '../export-pdf';
import { exportPitchV2Pptx } from '../export-pptx';
import { generateDeckFromOutline } from '../generator';
import type { PitchMarketSnapshot } from '../outline-types';
import { planPitchOutline, type PitchWritingPort } from '../planner';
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

    expect(plan.scenario).toBe('landlord-leasing');
    expect(plan.themeId).toBe('swiss-slate');
    expect(plan.candidates[0].name).toBe('国贸写字楼1座');
    expect(plan.candidates[1].grade).toMatch(/^[AP]$/);
    expect(plan.candidates.length).toBeGreaterThanOrEqual(2);
    expect(plan.slides.map(s => s.kind)).toEqual(expect.arrayContaining([
      'cover', 'executive-summary', 'chart-insight', 'comparison', 'spotlight', 'freeform', 'key-points', 'timeline',
    ]));

    const deck = await generateDeckFromOutline(plan, ports);
    expect(pitchDeckSchema.parse(deck)).toEqual(deck);
    expect(deck.slides.some(s => s.kind === 'key-points' && s.points.some(p => p.heading.includes('目标租户')))).toBe(true);
    const agencyKpi = deck.slides.find(s => s.kind === 'executive-summary');
    expect(agencyKpi?.kind === 'executive-summary' && agencyKpi.metrics[0].value).toBe('280.5');
    expect(agencyKpi?.kind === 'executive-summary' && agencyKpi.metrics[0].detail).toBe('元/㎡/月');
    expect(agencyKpi?.kind === 'executive-summary' && agencyKpi.verdict).not.toContain('1,000 ㎡');
    const [pptx, pdf] = await Promise.all([exportPitchV2Pptx(deck), exportPitchV2Pdf(deck)]);
    expect(pptx.byteLength).toBeGreaterThan(20_000);
    expect(Buffer.from(pdf.subarray(0, 5)).toString('ascii')).toBe('%PDF-');
  });

  it('单楼推介精确匹配带括号期数后缀的楼宇名称，未提销控时招商提案不强插空页', async () => {
    const ports = makePorts();
    const singlePlan = await planPitchOutline({
      prompt: '为「国贸大厦A座(三期)」做一份单楼办公推介，约 1,200 ㎡，突出地铁通勤与租赁成本测算。',
    }, ports);

    expect(singlePlan.scenario).toBe('landlord-leasing');
    expect(singlePlan.themeId).toBe('swiss-slate');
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
    expect(plan.themeId).toBe('pine-editorial');
    expect(ports.getMarketTrends).toHaveBeenCalledWith(['CBD', '金融街', '中关村', '望京-酒仙桥']);

    const deck = await generateDeckFromOutline(plan, ports);
    expect(pitchDeckSchema.parse(deck)).toEqual(deck);
    const charts = deck.slides.filter(s => s.kind === 'chart-insight');
    expect(charts).toHaveLength(2);
    expect(charts[0].kind === 'chart-insight' && charts[0].chart.unit).toContain('净有效租金');
    expect(charts[1].kind === 'chart-insight' && charts[1].chart.unit).toContain('空置率');
    const kpi = deck.slides.find(s => s.kind === 'executive-summary');
    expect(kpi?.kind === 'executive-summary' && kpi.metrics[0].label).toBe('CBD净有效租金');
    expect(kpi?.kind === 'executive-summary' && kpi.metrics[0].value).toBe('205.32');
    expect(kpi?.kind === 'executive-summary' && kpi.metrics[0].detail).toContain('元/㎡/月');
    expect(plan.candidates.find(c => c.submarket === 'CBD')?.grade).toMatch(/^[AP]$/);

    const [pptx, pdf] = await Promise.all([exportPitchV2Pptx(deck), exportPitchV2Pdf(deck)]);
    expect(pptx.byteLength).toBeGreaterThan(20_000);
    expect(Buffer.from(pdf.subarray(0, 5)).toString('ascii')).toBe('%PDF-');
  });
});

describe('四类提案的定制策略落到成稿正文', () => {
  it.each([
    ['site-selection', '为律所做 CBD 选址方案，关注来访动线与进驻审批', {
      'opening.summary': '先看具备独立接待动线的方案，审批无法按期落地再转备选。',
      'decision.choice': '优先推进接待区可隔离的方案，访客与员工必须同梯则淘汰。',
      'decision.inspect': '请行政实走落客至前台，请物业确认会议区私密性及审批时点。',
      'decision.terms': '用同商圈可比成交争取压价，以提前确认交付换装修补贴。',
    }, 'decision', '请行政实走落客至前台'],
    ['landlord-leasing', '为「国贸写字楼1座」做单楼推介并回应租金溢价', {
      'opening.summary': '先看早高峰到岗时效和交付改造支出能否接受，再判断租金溢价。',
      'next.0': '由客户行政按早高峰实走员工通勤和访客落客路线。',
      'next.1': '按计费时段核加时空调账单，争取包时或封顶并写明超额规则。',
      'next.2': '请工程与物业同场复尺，书面约定机电改造和恢复责任。',
    }, 'next', '争取包时或封顶'],
    ['landlord-leasing', '为「国贸写字楼1座」做招商代理提案，对标同商圈竞品', {
      'opening.summary': '先邀约有整合面积需求的同片区专业服务企业。',
      'agency-strategy.0': '优先邀约租约临期的律所，先核独立接待动线和保密条件。',
      'agency-strategy.1': '对照同等级同交付竞品，保留面价并为扩租客群谈交付和免租弹性。',
    }, 'agency-strategy', '租约临期的律所'],
    ['quarterly-brief', '做 CBD 季度市场简报并评估入市时点未定的新增供应', {
      'opening.summary': '租户先复核续租与替代楼条件，按实际交付进展调整谈判窗口。',
      'rent-trend.action': '核对样本构成、成交和优惠条款，确认租金变动是否源于让利。',
      'market-horizon.1': '新增项目如按期入市，租户可同步询价，业主优先稳租。',
      'market-horizon.2': '新增项目若延期，先推进续租比选，待交付状态确认再调整。',
    }, 'rent-trend', '净有效租金下行、空置率上行'],
  ] as const)('用真实底表策略写入 %s', async (scenario, prompt, insights, pageId, expected) => {
    const ports = makePorts();
    const plan = await planPitchOutline({ prompt }, ports);
    expect(plan.scenario).toBe(scenario);
    const write = vi.fn<PitchWritingPort>().mockResolvedValue({ insights });
    const deck = await generateDeckFromOutline(plan, ports, { write });
    const [call] = write.mock.calls[0];
    expect(call.stage).toBe('insights');
    expect(JSON.parse(call.brief)).toMatchObject({ scenario, clientRequest: prompt, candidates: expect.any(Array) });
    const cover = deck.slides[0];
    expect(cover.kind === 'cover' && cover.variant === 'atelier-editorial' ? cover.recommendation : cover.subtitle)
      .toBe(insights['opening.summary']);
    expect(JSON.stringify(deck.slides.find(slide => slide.id === pageId))).toContain(expected);

    if (scenario === 'quarterly-brief') {
      const rent = deck.slides.find(slide => slide.id === 'rent-trend');
      expect(rent?.kind === 'chart-insight' && rent.insights.map(note => note.heading)).toEqual(['同口径走势', '成因待核']);
      expect(rent).toMatchObject({ provenance: 'unverified', sourcePeriods: market.series[0].categories,
        sourceNote: '参考口径（非正式季度库） · 2025-Q4–2026-Q2 · 按当期有效样本面积加权。' });
      expect(rent?.kind === 'chart-insight' && rent.chart.series[0].values).toEqual(market.series[0].values);
      const timeline = deck.slides.find(slide => slide.id === 'market-horizon');
      expect(timeline?.kind === 'timeline' && timeline.milestones.slice(1).map(item => item.heading)).toEqual(['按期入市', '延期入市']);
    }
  });

  it('拒收新数字、认证、承诺和越权字段，超时降回原有文案', async () => {
    const ports = makePorts();
    const plan = await planPitchOutline({ prompt: '为「国贸写字楼1座」做招商代理提案' }, ports);
    const baseline = await generateDeckFromOutline(plan, ports);
    const invalid = {
      insights: {
        'opening.summary': '建议给予三 个月免租。',
        'agency-strategy.0': '项目获得 LEED 铂金认证。',
        'agency-strategy.1': '确保签约并保底去化。',
        'agency-strategy.2': '二〇二七年一月交付，租金下浮１０％。',
        'project-baseline.metrics.0.value': '999',
      },
    };
    await expect(generateDeckFromOutline(plan, ports, { write: async () => invalid })).resolves.toEqual({ ...baseline, generation: { pageSources: expect.any(Object), engineMode: 'structured' } });
    await expect(generateDeckFromOutline(plan, ports, {
      write: async () => { throw new DOMException('timeout', 'TimeoutError'); },
    })).resolves.toEqual({ ...baseline, generation: { pageSources: expect.any(Object), engineMode: 'structured' } });
  });
});
