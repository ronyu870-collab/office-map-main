// @vitest-environment node
import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import { INDUSTRY_OPTIONS } from '@/src/app/lease-submission/schemas/leaseTransactionSchema';
import { createWorkbook } from '@/src/lib/excel';
import type { LeaseSnapshot } from '@/src/lib/intelligence/lease/protocol';
import { buildLeaseResult } from '@/src/lib/intelligence/lease/research';
import { briefPdfHtml, clientComparisonChart } from './briefPdfHtml';
import { commercialData, commercialExcel } from './commercialExcel';
import { commercialColumnLabel } from './commercialLocale';

const industries = [
  ['能源化工', 'Energy and Chemicals'], ['航空航天', 'Aerospace'],
  ['制造业', 'Manufacturing'], ['消费品', 'Consumer Goods'], ['批发零售', 'Wholesale and Retail'],
  ['物流运输', 'Logistics and Transportation'], ['专业服务', 'Professional Services'],
  ['汽车及零部件', 'Automotive and Parts'], ['酒店/餐饮/休闲娱乐', 'Hospitality, Food Service and Leisure'],
  ['教育培训', 'Education and Training'], ['广告媒体/娱乐出版', 'Advertising, Media, Entertainment and Publishing'],
  ['医疗健康', 'Healthcare'], ['金融', 'Financial Services'],
  ['房地产/建筑工程', 'Real Estate and Construction'], ['政府及公用事业', 'Government and Utilities'],
  ['互联网软件与服务', 'Internet Software and Services'], ['互联网硬件技术与设备', 'Internet Hardware and Equipment'],
  ['军事工程', 'Defense Engineering'], ['农林牧渔', 'Agriculture, Forestry and Fisheries'],
  ['互联网', 'Internet Services'], ['Finance', 'Financial Services'],
  ['消费零售', 'Consumer Goods and Retail'], ['房地产建筑', 'Real Estate and Construction'],
  ['文娱传媒', 'Entertainment and Media'], ['物流', 'Logistics'], ['tmt', 'TMT'],
  ['Healthcare', 'Healthcare'], ['房地产／ 建筑工程', 'Real Estate and Construction'],
] as const;

const period = { source: 'live', from: '2026-01-01', to: '2026-12-31', sort: 'area', direction: 'asc' } as const;
const area = (index: number) => index * 250 + 250;

function fixture(groups: readonly (string | null)[]): LeaseSnapshot {
  return {
    version: 'lease-research/1', permission_revision: 'a'.repeat(64),
    allowed: true, sources: ['live'], details: true, financials: false, export: true, minGroupSize: 3,
    rows: groups.map((industry, index) => ({
      id: 'live:12345678-1234-4321-8234-' + String(index).padStart(12, '0'),
      fingerprint: 'b'.repeat(64), source: 'live', building: '国贸三期', buildingId: null, alias: null,
      match: 'unmapped', submarket: index % 2 === 0 ? 'CBD' : '金融街', industry,
      start: '2026-04-01', end: '2026-04-01', precision: 'date', area: String(area(index)), quality: null, financials: {},
    })),
    links: [],
  };
}

async function dataSheet(bytes: Uint8Array, english = true) {
  const book = createWorkbook();
  await book.xlsx.load(Uint8Array.from(bytes).buffer);
  return book.getWorksheet(english ? 'Data' : '数据')!;
}

async function xml(bytes: Uint8Array) {
  const zip = await JSZip.loadAsync(bytes, { checkCRC32: true });
  return (await Promise.all(zip.file(/^xl\/(?:worksheets\/.*|sharedStrings)\.xml$/).map(file => file.async('string')))).join('');
}

it('uses the same English industries in the brief conclusion, table and rebuilt chart', async () => {
  const result = buildLeaseResult(fixture(['能源化工', '教育培训', '能源化工']), { ...period, groupBy: 'industry' });
  const { html } = await briefPdfHtml(result, 'Transactions', '', undefined, 'client', true);
  expect(html).toContain('Energy and Chemicals recorded 2 transactions');
  expect(html).toContain('<td>Education and Training</td>');
  expect(html).toContain('<td>Energy and Chemicals</td>');
  expect(html).not.toContain('Option 1');
  const chart = clientComparisonChart(commercialData(result, 'client'), true, 'count');
  expect(chart?.points.map(point => point.label)).toEqual(['Education and Training', 'Energy and Chemicals']);
});

it('keeps the metric and source quarter on both primary and prefixed English columns', () => {
  const header = (key: string, label: string) => commercialColumnLabel({ key, label }, true);
  expect(header('rent_usedCount', '有效样本')).toBe('Net Effective Rent · Valid Observations');
  expect(header('vacancy_usedCount', '空置率有效样本')).toBe('Vacancy Rate · Valid Observations');
  expect(header('usedCount', '季度总面积 · 有效样本')).toBe('Quarterly Stock · Valid Observations');
  expect(header('base', '净有效租金2026-Q1')).toBe('Net Effective Rent · 2026-Q1');
  expect(header('vacancy_base', '空置率2026-Q1')).toBe('Vacancy Rate · 2026-Q1');
  expect(header('vacancy_current', '2026Q2')).toBe('Vacancy Rate · 2026Q2');
  expect(header('rent_usedCount', '净有效租金2026-Q1有效样本')).toBe('Net Effective Rent · 2026-Q1 · Valid Observations');
  expect(header('vacancy_base', '基期')).toBe('Vacancy Rate · Base Period');
  expect(header('current', '2026-Q2')).toBe('2026-Q2');
  expect(header('vacancy_value', '空置率')).toBe('Vacancy Rate');
  expect(commercialColumnLabel({ key: 'base', label: '净有效租金2026-Q1' }, false)).toBe('净有效租金2026-Q1');
});

describe('English transaction workbooks', () => {
  it('translates industry statistics without changing counts, areas or source order in either edition', async () => {
    const catalog = new Set<string>(industries.map(([zh]) => zh));
    expect(INDUSTRY_OPTIONS.every(industry => catalog.has(industry))).toBe(true);
    const result = buildLeaseResult(fixture(industries.map(([industry]) => industry)), { ...period, groupBy: 'industry' });
    const outputs = await Promise.all((['internal', 'client'] as const).map(edition => commercialExcel(result, edition, 'Transactions', true)));
    for (const bytes of outputs) {
      const sheet = await dataSheet(bytes);
      expect(sheet.getCell('A2').text).toBe('Group');
      industries.forEach(([, label], index) => {
        const row = index + 3;
        expect([sheet.getCell('A' + row).value, sheet.getCell('B' + row).value, sheet.getCell('C' + row).value]).toEqual([label, 1, area(index)]);
      });
    }
    const chinese = await dataSheet(await commercialExcel(result, 'client'), false);
    expect(chinese.getCell('A3').value).toBe(industries[0][0]);
  });

  it('keeps original labels in internal transaction details and enforces existing client column permissions', async () => {
    const unknown = '合成行业自定义类别';
    const result = buildLeaseResult(fixture(['专业服务', unknown, 'Hypothetical Company LLC']), { ...period, mode: 'details' });
    const internal = await dataSheet(await commercialExcel(result, 'internal', 'Transactions', true));
    expect(['C2', 'C3', 'C4', 'C5'].map(cell => internal.getCell(cell).value))
      .toEqual(['Industry', 'Professional Services', unknown, 'Hypothetical Company LLC']);
    const client = await commercialExcel(result, 'client', 'Transactions', true);
    const publicXml = await xml(client);
    expect(publicXml).not.toContain('Hypothetical Company');
    expect(publicXml).not.toContain('Professional Services');
  });

  it('labels distinct unknown groups consistently after client projection without exporting the source names', async () => {
    const groups = ['甲类原名', 'Confidential Synthetic Company LLC', '另一个未分类组', '甲类原名', 'Hypothetical Company LLC'];
    const snapshot = fixture(groups);
    snapshot.rows[4].area = '1500';
    const statisticalResult = buildLeaseResult(snapshot, { ...period, groupBy: 'industry' });
    const retained = statisticalResult.table.rows.filter(row => row.cells.group?.kind === 'text' && row.cells.group.value === groups[0]);
    const result = { ...statisticalResult, table: { ...statisticalResult.table, rows: [...statisticalResult.table.rows, ...retained] } };
    const [internal, bytes] = await Promise.all([
      commercialExcel(result, 'internal', 'Transactions', true),
      commercialExcel(result, 'client', 'Transactions', true),
    ]);
    const internalSheet = await dataSheet(internal);
    expect(internalSheet.getCell('A3').value).toBe(groups[1]);
    expect(internalSheet.getCell('A4').value).toBe(groups[2]);
    const client = await dataSheet(bytes);
    const columns = (row: number) => ['A', 'B', 'C'].map(column => client.getCell(column + row).value);
    expect(Array.from({ length: 4 }, (_, index) => columns(index + 3))).toEqual([
      ['Group 1', 1, 750], ['Group 2', 2, 1250], ['Group 3', 1, 1500], ['Group 2', 2, 1250],
    ]);
    const publicXml = await xml(bytes);
    groups.forEach(group => expect(publicXml).not.toContain(group));
    expect(publicXml).not.toMatch(/[a-f0-9]{64}/u);
  });

  it.each([
    ['quarter', '2026-Q2'],
    ['total', 'All Transactions in Scope'],
    ['submarket', 'CBD'],
    ['area_band', '0–<500 m²'],
  ] as const)('preserves recognizable non-industry grouping for %s', async (groupBy, expected) => {
    const result = buildLeaseResult(fixture(['制造业']), { ...period, groupBy });
    const sheet = await dataSheet(await commercialExcel(result, 'client', 'Transactions', true));
    expect(sheet.getCell('A3').value).toBe(expected);
    expect(sheet.getCell('C3').value).toBe(area(0));
  });
});
