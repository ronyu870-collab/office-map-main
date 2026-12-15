import { expect, it } from 'vitest';
import { briefInsights } from './briefInsights';
import { isEnglishRequest, weekendHvacOnly } from './deliveryLanguage';

const name = { key: 'name', label: '楼宇', unit: null };
const total = { key: 'totalTermCost', label: '全期总成本', unit: 'CNY' };
const rent = { key: 'netEffectiveRent', label: '净有效租金', unit: 'CNY/m2/month' };

it('uses the original request or its explicit language, including short follow-ups', () => {
  expect(isEnglishRequest('Compare 国贸三期 and 北京银泰中心 in Beijing')).toBe(true);
  expect(isEnglishRequest('比较两栋楼，请用英文撰写')).toBe(true);
  expect(isEnglishRequest('导出客户版 PDF', ['In English only, compare the buildings.'])).toBe(true);
  expect(isEnglishRequest('Write a summary in Chinese', ['Use English'])).toBe(false);
  expect(isEnglishRequest('请比较 CBD 两栋楼的 TCO')).toBe(false);
  expect(weekendHvacOnly('单列周末加时空调费，别混入工作日价格')).toBe(true);
  expect(weekendHvacOnly('对比工作日和周末加时空调费')).toBe(false);
});

it('compares only viable projected costs and does not manufacture savings on ties', () => {
  const compare = (rows: (string | number | null)[][]) => briefInsights({ columns: [name, total, rent], rows }, 'calculate_lease_economics', true);
  const { lead, tail } = compare([['A', 400, 26], ['B', 150.4, 23.1], ['C', 155, 21], ['D', null, 0]]);
  expect(lead).toContain('recommend B');
  expect(lead).toContain('CNY 23.10/m²/mo');
  expect(lead).toContain('CNY 4.60 versus C');
  expect(tail).toContain('service charges');
  expect(compare([['A', 100, 21], ['B', 100, 22]]).lead).not.toMatch(/recommend|saving/);
  expect(compare([['A', 100.006, 20], ['B', 100.004, 20]]).lead).toContain('within CNY 0.01');
  expect(compare([['A', 0, 0]]).lead).toContain('CNY 0.00');
  expect(compare([['A', null, 0]]).lead).not.toMatch(/recommend|CNY/);
});

it('distinguishes a screening rent from the availability of a contiguous unit', () => {
  const data = { columns: [name, rent, { key: 'vacantArea', label: '空置面积', unit: 'm2' }],
    rows: [['甲', 265, 7200], ['乙', 245, 7920]] };
  const { lead, tail } = briefInsights(data, 'compare_buildings', false);
  expect(lead).toMatch(/乙.*245.*7,920/);
  expect(tail).toContain('连续可租面积');
});

it('uses the same market series across periods and never re-sums displayed transaction groups', () => {
  const market = { columns: [{ key: 'period', label: '季度', unit: null }, { key: 'value', label: '空置率', unit: 'ratio' }],
    rows: [['2026Q1', .18], ['2026Q2', null], ['2026Q3', .1234]] };
  const trend = briefInsights(market, 'quarter_trend', true);
  expect(trend.lead).toMatch(/Vacancy Rate.*2026Q1.*18%.*2026Q3.*12.34%/);
  expect(trend.tail).toContain('coverage');
  const transactions = { columns: [{ key: 'group', label: '季度', unit: null }, { key: 'count', label: '成交记录数', unit: 'transaction_count' }],
    rows: [['2026Q1', 13], ['2026Q2', 19]] };
  const summary = briefInsights(transactions, 'lease-research', false);
  expect(summary.lead).toContain('2026Q2录得 19 笔成交');
  expect(summary.tail).toContain('可比租约');
});
