import { describe, expect, it } from 'vitest';
import { approvedClientInteractions } from '@/src/lib/pitch-shared/workspace/client-share-interactions';
import { type SlideContent } from '@/src/lib/pitch/contracts/content';
import { type SceneElement, type SlideScene } from '@/src/lib/pitch/contracts/scene';
import { calculateClientTrial, clientInteractionSchema, priceClientLease, type CostInteraction } from '../client-interactions';
import { DAYS_PER_RENT_MONTH, YUAN_PER_WAN } from '../cost-model';

const box = { x: 48, y: 100, w: 552, h: 360 };
const lease = { areaSqm: 1000, candidates: [{ buildingName: '正大中心', quoteRentPerSqmDay: 10,
  managementFeePerSqmMonth: 20, rentFreeMonths: 2, annualEscalationPct: 0, fitOutPerSqm: 300 }] };
const cost = { kind: 'cost-model', ...lease, box } satisfies CostInteraction;
const bridge = { kind: 'cost-waterfall', ...lease, candidates: [lease.candidates[0]], box,
  start: { label: '原方案', value: 1200 }, adjustments: [{ label: '装修补贴', value: -40 }],
  endLabel: '谈判目标', budget: 1150 } satisfies CostInteraction;

describe('三年客户试算', () => {
  it.each(['cost-model', 'executive-summary'] as const)('%s 用年计租天数、全期物业和一次装修计算堆叠', kind => {
    const adjusted = calculateClientTrial({ ...cost, kind }, { areaSqm: 1200, freeMonths: 4 });
    const recurring = 32 * 1200 * 10 * DAYS_PER_RENT_MONTH + 36 * 1200 * 20;
    expect(adjusted.totals[0].totalCost).toBeCloseTo(recurring + 1200 * 300);
    expect(adjusted.chart.series[0].values[0]).toBeCloseTo(recurring / 10000);
    expect(adjusted.chart.series[1].values[0]).toBe(36);
    expect(cost.candidates[0].rentFreeMonths).toBe(2);
  });

  it('原报价、面积、免租与终值用同一口径，预算保持签发值', () => {
    const { chart, net, totals } = calculateClientTrial(bridge, { areaSqm: 1200, freeMonths: 4 });
    const adjustment = -2 * 1200 * 10 * DAYS_PER_RENT_MONTH / 10000;
    expect(chart.series[0].values).toEqual([1440, -48, expect.closeTo(adjustment), expect.closeTo(1440 - 48 + adjustment)]);
    expect(net).toBeCloseTo(-48 + adjustment);
    expect(totals[0].totalCost / 10000).toBeCloseTo(1440 - 48 + adjustment);
    expect(chart.budget).toBe(1150);
  });

  it.each([{ areaSqm: 0, freeMonths: -10 }, { areaSqm: -1, freeMonths: Infinity },
    { areaSqm: NaN, freeMonths: NaN }, { areaSqm: Number.MAX_VALUE, freeMonths: 1e20 },
    { areaSqm: 1000, freeMonths: 36 }])('异常或极值 %j 没有 NaN、溢出或负总额', input => {
    for (const model of [cost, bridge]) {
      const result = calculateClientTrial(model, input);
      expect(result.chart.series.flatMap(series => series.values).every(Number.isFinite)).toBe(true);
      expect(result.totals.every(row => Number.isFinite(row.totalCost) && row.totalCost >= 0)).toBe(true);
    }
  });

  it('极端免租把瀑布终值封在零，零成本可安全堆叠', () => {
    const tiny = { ...bridge, start: { label: '原方案', value: 40 } };
    expect(calculateClientTrial(tiny, { areaSqm: 1000, freeMonths: 36 }).chart.series[0].values.at(-1)).toBe(0);
    const zero = { ...cost, candidates: [{ ...lease.candidates[0], fitOutPerSqm: 0, managementFeePerSqmMonth: 0 }] };
    expect(calculateClientTrial(zero, { areaSqm: 1000, freeMonths: 36 }).totals[0].totalCost).toBe(0);
    expect(clientInteractionSchema.safeParse({ ...cost, areaSqm: Infinity }).success).toBe(false);
  });
});

const sourceId = '11111111-1111-4111-8111-111111111111';
const position = { x: 1, y: 1, w: 6, h: 4 };
function page(title: string, elements: SceneElement[], blocks: SlideContent['blocks']) {
  return {
    content: { title, blocks } as SlideContent,
    scene: { width: 13.333333, height: 7.5, layoutId: 'table-insight', elements } as SlideScene,
  };
}
function table(columns: string[], rows: (string | number)[][]): Extract<SceneElement, { kind: 'table' }> {
  return { kind: 'table', ...position, columns, rows, columnWidths: columns.map(() => 1), rowHeights: [1, ...rows.map(() => .6)] };
}
const block = ({ columns, rows }: ReturnType<typeof table>) => ({ kind: 'table' as const, columns, rows, sourceIds: [sourceId] });
const terms = table(['候选楼宇', '面积（㎡）', '租期（月）', '租金（元/㎡/天）', '物业费（元/㎡/月）', '免租（月）', '年递增（%）', '装修（元/㎡）'],
  [['正大中心', 1000, 36, 10, 20, 2, 0, 300]]);
const floors = table(['楼层', '单层面积（㎡）', '租赁状态'], [['20F', 800, '目标整层'], ['19F', 900, '可租'], ['18F', 810, '已租']]);

it('从已核对的可见条款、图表、楼层与封底生成客户能力，省略已租或隐藏楼宇', () => {
  const chart = { ...position, kind: 'chart' as const, chartType: 'stacked-column' as const, categories: ['正大中心'],
    series: [{ name: '持续支出', values: [priceClientLease(lease)[0].recurringCost / YUAN_PER_WAN], unit: '万元' }, { name: '装修', values: [30], unit: '万元' }] };
  const { interactions, tourBuildings } = approvedClientInteractions([
    page('租赁成本', [terms], [block(terms)]),
    page('执行摘要｜三年成本', [chart], [{ kind: 'chart', chartType: chart.chartType, categories: chart.categories, series: chart.series, sourceIds: [sourceId] }]),
    page('楼层分布', [floors], [block(floors)]),
    page('联系顾问', [], [block(table(['楼宇'], [['未经画面展示的楼']]))]),
  ]);
  expect(interactions[1]).toMatchObject({ kind: 'executive-summary', ...lease });
  expect(interactions[2]).toMatchObject({ kind: 'stacking-plan', floors: [{ label: '20F' }, { label: '19F' }] });
  expect(interactions[3]).toEqual({ kind: 'closing-contact' });
  expect(tourBuildings).toEqual(['正大中心']);
});

it('同口径桥图可试算，无法核对签发楼宇或图表来源时保持原页', () => {
  const start = priceClientLease(lease)[0].totalCost / YUAN_PER_WAN;
  const chart = { ...position, kind: 'chart' as const, chartType: 'column' as const,
    categories: ['原方案', '装修补贴', '谈判目标'], series: [{ name: '三年支出', values: [start, -40, start - 40], unit: '万元' }] };
  const blockChart = { kind: 'chart' as const, chartType: chart.chartType, categories: chart.categories, series: chart.series, sourceIds: [sourceId] };
  const { interactions } = approvedClientInteractions([
    page('租赁条款', [terms], [block(terms)]), page('正大中心谈判', [chart], [blockChart]),
    page('谈判成本（无楼宇）', [chart], [blockChart]), page('正大中心谈判', [chart], []),
  ]);
  expect(interactions[1]).toMatchObject({ kind: 'cost-waterfall', start: { ...bridge.start, value: start }, adjustments: bridge.adjustments, endLabel: bridge.endLabel });
  expect(interactions.slice(2)).toEqual([undefined, undefined]);
});

it('按楼宇及分项对账，金额错位、总额相同但分项不同和口径不明时均保留原图', () => {
  const names = ['另一座办公楼', '正大中心'];
  const priced = priceClientLease({ ...lease, candidates: [
    lease.candidates[0], { ...lease.candidates[0], buildingName: names[0], fitOutPerSqm: 400, rentFreeMonths: 6, quoteRentPerSqmDay: 9 },
  ] });
  const compared = table(terms.columns, [...terms.rows as (string | number)[][], [names[0], 1000, 36, 9, 20, 6, 0, 400]]);
  const recurrent = (name: string) => priced.find(row => row.buildingName === name)!.recurringCost / YUAN_PER_WAN;
  const correct = [recurrent(names[0]), recurrent(names[1])];
  const amounts = [
    { name: '装修', values: [40, 30], unit: '万元' },
    { name: '租金与物业费', values: correct, unit: '万元' },
  ];
  const chartPage = (series: typeof amounts) => {
    const item = { ...position, kind: 'chart' as const, chartType: 'stacked-column' as const, categories: names, series };
    return page('执行摘要｜三年成本', [item], [{ ...item, sourceIds: [sourceId] }]);
  };
  const { interactions } = approvedClientInteractions([
    page('租赁条款', [compared], [block(compared)]),
    chartPage(amounts),
    chartPage([amounts[0], { ...amounts[1], values: [correct[0], 1000] }]),
    chartPage([{ ...amounts[0], values: [40, 31] }, { ...amounts[1], values: [correct[0], correct[1] - 1] }]),
    chartPage([amounts[0], { ...amounts[1], values: [...correct].reverse() }]),
    chartPage([amounts[0], { ...amounts[1], name: '费用' }]),
  ]);
  const validated = interactions[1];
  expect(validated?.kind).toBe('executive-summary');
  expect(interactions.slice(2)).toEqual([undefined, undefined, undefined, undefined]);
  if (validated?.kind !== 'executive-summary') throw new Error('Missing verified chart');
  const result = calculateClientTrial(validated, { areaSqm: 1000, freeMonths: validated.candidates[0].rentFreeMonths + 2 });
  expect(priceClientLease(validated, 1000, 2).map(row => row.rentFreeMonths).sort()).toEqual([4, 8]);
  for (const total of result.totals) {
    expect(total.totalCost).toBeLessThan(priced.find(row => row.buildingName === total.buildingName)!.totalCost);
  }
});

it('瀑布起点无法与三年总支出对账时保留原页', () => {
  const item = { ...position, kind: 'chart' as const, chartType: 'column' as const,
    categories: ['原方案', '装修补贴', '谈判目标'], series: [{ name: '三年支出', values: [1200, -40, 1160], unit: '万元' }] };
  const { interactions } = approvedClientInteractions([
    page('租赁条款', [terms], [block(terms)]),
    page('正大中心谈判', [item], [{ ...item, sourceIds: [sourceId] }]),
  ]);
  expect(interactions[1]).toBeUndefined();
});

it.each(['联系项目顾问', '预约首轮带看', 'Contact your advisor', 'Book a tour'])('识别模板封底 %s，预约名单只取确认为候选的楼', title => {
  const shortlist = table(['楼宇'], [['第一候选楼']]);
  const explicit = table(['候选楼宇'], [['第二候选楼']]);
  const reference = table(['楼宇'], [['市场参照楼']]);
  const { interactions, tourBuildings } = approvedClientInteractions([
    page('选址候选项目', [shortlist], [block(shortlist)]),
    page('楼宇选项', [explicit], [block(explicit)]),
    page('市场对标', [reference], [block(reference)]),
    page('联系项目顾问', [], []),
    page(title, [], []),
  ]);
  expect(interactions[3]).toBeUndefined();
  expect(interactions[4]).toEqual({ kind: 'closing-contact' });
  expect(tourBuildings).toEqual(['第一候选楼', '第二候选楼']);
});

it('已审核的联系封底版型可使用自定义标题', () => {
  const closing = page('会后行动', [], []);
  closing.scene.layoutId = 'closing-contact';
  expect(approvedClientInteractions([closing]).interactions).toEqual([{ kind: 'closing-contact' }]);
});
