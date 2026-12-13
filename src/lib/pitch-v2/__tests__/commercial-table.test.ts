// @vitest-environment node
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import JSZip from 'jszip';
import { PDFDocument } from 'pdf-lib';
import { expect, it } from 'vitest';
import { balancedTableRows, weightedMatrix, commercialTableCharts } from '../commercial-table';
import { generateDeckFromOutline } from '../generator';
import { planPitchOutline } from '../planner';
import { exportPitchV2Pdf } from '../export-pdf';
import { exportPitchV2Pptx } from '../export-pptx';
import { balancePitchRhythm } from '../business-slides';
import { buildStructuredPage } from '../structured-page';
import type { PitchChart } from '../types';
import { documentVisuals } from '../document-visuals';
import { groundPitchChart } from '../chart-grounding';
import { buildVerifiedFactLedger } from '../fact-ledger';
import type { PitchDataPort } from '../server-data';

const ports: PitchDataPort = {
  searchBuildings: async () => [], getMarketTrends: async () => undefined,
  readTopic: async () => ({ title: '', caption: '', sections: [], available: false }),
  readAiReference: async () => ({ title: '', caption: '', sections: [], buildingIds: [] }), searchBrochureHighlights: async () => [],
};
const table = (headers: string[], ...rows: string[][]) => ({ kind: 'table' as const, headers, rows });
type Table = ReturnType<typeof table>;
const bridge = table(['项目', '金额（万元）'], ['基准牌价', '4,680'], ['折让', '-466'], ['免租', '-442'], ['装修', '+490'],
  ['装补', '-642'], ['追加免租', '-135'], ['目标净支出', '3,485'], ['客户预算上限', '4,200']);
const matrix = table(['维度', '权重', '甲方案', '乙方案'], ['成本', '35%', '9.3', '8.1'], ['交付', '0.65', '9', '8.4']);
const position = table(['区域', '租金（元）', '空置率（%）', '存量（万㎡）'], ['核心区', '200', '15', '90'], ['新区', '160', '24', '60']);
const longTable = table(['条款', '公开要求'], ...Array.from({ length: 8 }, (_, i) => ['核查项目' + (i + 1), '提交书面说明']));
const market: [string, Table][] = [
  ['市场经营指标', table(['指标', '本期值', '环比', '解读'], ['净吸纳量', '11.8万㎡', '+24.2%', '成交回暖'], ['空置率', '19.6%', '-0.4pct', '去化加快'])],
  ['租金与空置走势', table(['季度', '租金（元）', '空置率（%）'], ['2026 Q1', '180', '18'], ['2026 Q2', '170', '19'], ['2026 Q3', '161', '20'])],
  ['行业成交构成', table(['行业', '成交占比（%）', '同比（pct）'], ['金融', '24', '-1.5'], ['科技', '34.5', '+5.2'], ['教育', '8', '-1'])],
  ['新增供应分区域', table(['年份', '核心区（万㎡）', '新区（万㎡）'], ['2026', '18', '4.5'], ['2027', '42', '8'], ['2028', '26.5', '3.5'])],
];
const cases: [string, [string, Table][], string[]][] = [
  ['选址财务决策', [['租赁成本拆解', bridge], ['候选加权评分', matrix], ['交易核查清单', longTable]], ['waterfall', 'decision-matrix', 'comparison', 'comparison']],
  ['2026 Q3 市场研究', market, ['kpi-showcase', 'combo', 'horizontal-bar', 'stacked-bar']],
  ['企业季度盈利复盘', [['利润桥接', table(['项目', '金额（万元）'], ['期初利润', '1200'], ['降本', '+100'], ['研发投入', '-60'], ['期末利润', '1240'])],
    ['组合定位', position], ['多维能力评估', table(['维度', '本期', '上期'], ['成本效率', '9', '7'], ['响应速度', '8', '6'], ['扩展性', '7', '6'])]],
  ['waterfall', 'bubble', 'radar']],
];

it.each(cases)('从 Markdown 生成并导出 %s', async (title, sections, expected) => {
  const prompt = ['# ' + title, ...sections.map(([name, { headers, rows }]) => [
    '## ' + name, ...[headers, headers.map(() => '---'), ...rows].map(row => '| ' + row.join(' | ') + ' |'),
  ].join('\n'))].join('\n\n');
  const themeId = title.includes('市场') ? 'pine-editorial' : title.includes('选址') ? 'warm-atelier' : 'swiss-slate';
  const plan = await planPitchOutline({ prompt, themeId, scenario: 'general-document', documentMode: 'enrich', commercialSources: false }, ports);
  const deck = await generateDeckFromOutline(plan, ports);
  const pages = deck.slides.filter(page => ['chart-insight', 'comparison', 'decision-matrix', 'kpi-showcase'].includes(page.kind));
  expect(pages.map(page => page.kind === 'chart-insight' ? page.chart.type : page.kind)).toEqual(expected);
  if (title === '选址财务决策') expect(pages.flatMap(page => page.kind === 'comparison' ? [page.options.length] : [])).toEqual([4, 4]);
  const [pptx, pdf] = await Promise.all([exportPitchV2Pptx(deck), exportPitchV2Pdf(deck)]);
  expect((await PDFDocument.load(pdf)).getPageCount()).toBe(deck.slides.length);
  const zip = await JSZip.loadAsync(pptx, { checkCRC32: true });
  for (const page of pages.filter(page => page.kind === 'chart-insight')) {
    const xml = await zip.file(`ppt/slides/slide${deck.slides.indexOf(page) + 1}.xml`)!.async('string');
    expect(xml).toContain('name="Business chart"');
    expect(xml).toContain(page.chart.categories[0]);
    expect(xml).not.toContain('NaN');
  }
  if (process.env.PITCH_STEP4_OUTPUT) await Promise.all([['pptx', pptx], ['pdf', pdf]].map(([ext, bytes]) =>
    writeFile(join(process.env.PITCH_STEP4_OUTPUT!, title + '.' + ext), bytes)));
}, 60_000);

it('routes four captioned tables inside a single market research chapter', async () => {
  const prompt = ['# 季度市场研究', '## 本季市场表现', ...market.map(([caption, { headers, rows }]) =>
    [caption, '', ...[headers, headers.map(() => '---'), ...rows].map(cells => '| ' + cells.join(' | ') + ' |')].join('\n')),
  ].join('\n\n');
  const outline = await planPitchOutline({ prompt, scenario: 'general-document', documentMode: 'enrich', commercialSources: false }, ports);
  const deck = await generateDeckFromOutline(outline, ports);
  expect(deck.slides.flatMap(slide => slide.kind === 'chart-insight' ? [slide.chart.type] : slide.kind === 'kpi-showcase' ? [slide.kind] : []))
    .toEqual(['kpi-showcase', 'combo', 'horizontal-bar', 'stacked-bar']);
});

it('rejects an unbalanced bridge and preserves all authored rows in editable tables', () => {
  const rows = bridge.rows.map(row => row[0] === '目标净支出' ? [row[0], '3500'] : row);
  const slides = documentVisuals('成本桥接', [{ ...bridge, rows }], 'zh');
  expect(slides.every(page => page.kind === 'comparison')).toBe(true);
  expect(slides.flatMap(page => page.kind === 'comparison' ? page.options.map(item => item.name) : [])).toEqual(rows.map(row => row[0]));
});
it('checks weights, annotation coordinates, missing cells and balanced page sizes', () => {
  expect(weightedMatrix(matrix)?.totals[0]).toBeCloseTo(9.105);
  expect(weightedMatrix({ ...matrix, rows: [['成本', '25%', '9', '7'], matrix.rows[1]] })).toBeUndefined();
  const [chart] = commercialTableCharts(position, '组合定位');
  const ledger = buildVerifiedFactLedger({});
  expect(groundPitchChart(chart, ledger, [position])).toBeTruthy();
  expect(groundPitchChart({ ...chart, size: { ...chart.size!, values: [90, 61] } }, ledger, [position])).toBeUndefined();
  expect(commercialTableCharts(table(['季度', '收入（万元）'], ['2026 Q1', 'N/A'], ['2026 Q2', '13元']), '季度趋势')).toEqual([]);
  for (const [n, expected] of [[6, [6]], [8, [4, 4]], [9, [5, 4]], [10, [5, 5]]] as const) {
    expect(balancedTableRows(Array.from({ length: n })).map(page => page.length)).toEqual(expected);
  }
});

it('accepts semantic area, radar, scatter and bubble only with verified coordinates', () => {
  const source = [position.headers, position.headers.map(() => '---'), ...position.rows].map(row => '| ' + row.join(' | ') + ' |').join('\n');
  const [bubble] = commercialTableCharts(position, '组合定位');
  const chartBase = { id: 'position', title: '市场数据', kind: 'chart-insight' as const, variant: 'wide-chart' };
  const accepts = (chart: PitchChart) => buildStructuredPage({ chart, insights: [{ heading: '核心区', body: '核心区' }] },
    chartBase, { sources: [source], ledger: buildVerifiedFactLedger({ sourceText: source }), language: 'zh' });
  for (const chart of [bubble, { ...bubble, type: 'scatter' as const, size: undefined },
    { ...bubble, type: 'area' as const, xAxis: undefined, size: undefined }]) {
    expect(accepts(chart)?.page).toMatchObject({ chart: { type: chart.type } });
  }
  expect(accepts({ ...bubble, xAxis: { ...bubble.xAxis!, values: [15, 25] } })).toBeUndefined();
  const table = cases[2][1][2][1];
  const [radar] = commercialTableCharts(table, '多维能力评估');
  expect(groundPitchChart(radar, buildVerifiedFactLedger({}), [table])).toBeTruthy();
});

it('varies repeated data pages without losing measurements or moving a locked page', () => {
  const [trend] = documentVisuals(market[1][0], [market[1][1]], 'zh');
  const pages = balancePitchRhythm([trend, trend, { ...trend, id: 'third' }]);
  expect(pages[2]).toMatchObject({ kind: 'comparison', options: [{ values: { 0: 180, 1: 18 } }, { values: { 0: 170, 1: 19 } }, { values: { 0: 161, 1: 20 } }] });
  expect(balancePitchRhythm([trend, trend, { ...trend, locked: true }])[2]).toEqual({ ...trend, locked: true });
});
