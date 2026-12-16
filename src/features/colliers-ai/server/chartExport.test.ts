// @vitest-environment node
import { expect, it } from 'vitest';
import type { ResultChart } from '@/src/lib/shared-intelligence/delivery/query-results/charts';
import { buildOption } from '../chartOptions';
import { englishChartLabels, renderChartPng, renderChartSvg } from './chartExport';

const bar: ResultChart = {
  version: 'result-chart/1', resultId: 'test', tableId: 'test', request: { kind: 'bar', field: 'totalTermCost' },
  kind: 'bar', title: '总成本比较', xLabel: '楼宇', xUnit: null, yLabel: '36 个月全租期净总成本', yUnit: 'CNY',
  points: [
    { label: '国贸三期', x: '国贸三期', xText: '国贸三期', y: 13248180.48, yText: '13,248,180.48',
      xCell: null, yCell: { entityId: 'a', key: 'totalTermCost', sourceIds: [] }, state: 'valid' },
    { label: '北京银泰中心', x: '北京银泰中心', xText: '北京银泰中心', y: 13148492.88, yText: '13,148,492.88',
      xCell: null, yCell: { entityId: 'b', key: 'totalTermCost', sourceIds: [] }, state: 'valid' },
  ],
  summary: [], limitations: [], renderedCount: 2, unknownCount: 0, connectNulls: false, zeroBaseline: true,
};

const style = { color: '#364f5c', fontFamily: 'Noto Sans SC', fontSize: 16 };
const build = (chart: ResultChart, english: boolean) => buildOption(chart, 960, style, () => '#ccc', english);

it('renders an English PNG from archived Chinese labels with M ticks and preserves Chinese 万 ticks', async () => {
  const svg = await renderChartSvg(bar, { english: true });
  expect(svg).not.toMatch(/\p{Script=Han}/u);
  for (const text of ['3M', '15M', 'China World Tower A', 'Beijing Yintai Centre', '13,248,180.48', '(CNY)']) {
    expect(svg).toContain(text);
  }
  const png = await renderChartPng(bar, { english: true });
  expect(Buffer.from(png.bytes.subarray(0, 8)).toString('hex')).toBe('89504e470d0a1a0a');
  expect(png).toMatchObject({ width: 1920, height: 820 });
  expect(await renderChartSvg(bar)).toMatch(/(?:300|1,500)万/u);
});

it('formats K and negative ticks and keeps complete exact values and English units in tooltips', () => {
  const chart = englishChartLabels(bar);
  const option = build(chart, true);
  const axis = option.yAxis as { axisLabel: { formatter: (value: number) => string } };
  expect([0, 300000, 3000000, -15000000].map(axis.axisLabel.formatter)).toEqual(['0', '300K', '3M', '-15M']);
  const rentChart = { ...chart, yUnit: 'CNY/m2/month', yLabel: 'Net Effective Rent', points: [
    { ...chart.points[0], y: 260.56, yText: '260.56' },
  ] };
  const { tooltip } = build(rentChart, true);
  const tooltipFormatter = (tooltip as { formatter: (params: unknown) => string }).formatter;
  expect(tooltipFormatter([{ dataIndex: 0 }])).toBe('China World Tower A\nNet Effective Rent  260.56 CNY/m²/mo');
});

it('localizes histogram, trend and scatter labels before rendering', async () => {
  const forms: ResultChart[] = [
    { ...bar, kind: 'histogram', xLabel: '范围', yLabel: '楼宇数量', yUnit: 'building_count', points:
      bar.points.map((p, i) => ({ ...p, label: `租金 [${100 * i}, ${100 * (i + 1)})`, y: i + 1, yText: String(i + 1) })) },
    { ...bar, kind: 'faceted_line', xLabel: '季度', facets: [{ key: '1', label: '望京 / 甲级', points:
      bar.points.map((p, i) => ({ ...p, label: `2026 年第${i + 1}季度`, x: String(i), xText: `2026 年第${i + 1}季度` })) }] },
    { ...bar, kind: 'scatter', xLabel: '空置率', xUnit: 'ratio',
      points: bar.points.map((p, i) => ({ ...p, x: 5 + i, xText: String(5 + i) })) },
  ];
  for (const chart of forms) expect(await renderChartSvg(chart, { english: true })).not.toMatch(/\p{Script=Han}/u);
});

it('orders localized quarter labels chronologically across years', () => {
  const chart: ResultChart = { ...bar, kind: 'line', xLabel: '季度', points: [
    { ...bar.points[0], label: '2025 年第四季度', x: '2025Q4', xText: '2025 年第四季度' },
    { ...bar.points[1], label: '2026 年第一季度', x: '2026Q1', xText: '2026 年第一季度' },
  ] };
  expect(build(englishChartLabels(chart), true).xAxis).toMatchObject({ data: ['Q4 2025', 'Q1 2026'] });
});
