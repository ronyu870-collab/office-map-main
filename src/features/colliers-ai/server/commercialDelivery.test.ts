// @vitest-environment node
import { expect, it, vi } from 'vitest';
import { writeFile } from 'node:fs/promises';
import { PDFDocument } from 'pdf-lib';
import JSZip from 'jszip';
import { createWorkbook, assertWpsCompatibleFormula } from '@/src/lib/excel';
import type { QueryResult } from '@/src/lib/business-core';
import { commercialData, commercialExcel } from './commercialExcel';
import { briefPdf, briefPdfHtml, publicNarrative } from './briefPdfHtml';
import { clientCopyPlaceholder, naturalRentFloorClauses } from '@/src/lib/shared-intelligence/delivery/client-copy.fixture';
import * as printer from '@/src/lib/pdf/wysiwygPdf';

const data: QueryResult = {
  resultId: '1', createdAt: '', snapshotId: '2', dataVersion: '', scopeFingerprint: '', registryVersion: '',
  operation: 'compare', analysis: null, sources: [], parameters: { period: { year: 2026, quarter: 2 } },
  limitations: ['按楼宇公开报价比较。', '内部口径 87654'],
  table: {
    id: 'comparison',
    columns: [{ key: 'name', label: '楼宇', unit: null }, { key: 'ask', label: '租金', unit: 'CNY/m2/day' },
      { key: 'vacancy', label: '空置率', unit: 'ratio' }, { key: 'cost', label: '内部底价', unit: 'CNY' },
      { key: 'clientList', label: '受限租户明细', unit: null }],
    rows: ['甲座', '乙座', '丙座'].map((name, i) => ({
      entityId: String(i), cells: {
        name: { kind: 'text', value: name, sourceIds: [] },
        ask: i === 2 ? { kind: 'unknown', state: 'missing', reason: 'missing', sourceIds: [] }
          : { kind: 'number', sourceIds: [], value: { numeric: i * 8, exact: { numerator: String(i * 8), denominator: '1' } } },
        vacancy: { kind: 'number', sourceIds: [], value: { numeric: .15, exact: { numerator: '15', denominator: '100' } } },
        cost: { kind: 'number', sourceIds: [], value: { numeric: 987654, exact: { numerator: '987654', denominator: '1' } } },
        clientList: { kind: 'text', sourceIds: [], value: '秘密客户九号' },
      },
    })),
  },
};
const args = [data, '租赁报价对比', '乙座可按期交付，建议优先看房。\n## 下一步\n请核对物业服务范围。\n## 内部备注\n评估数据 54321\n## 受限租户明细\n秘密客户九号'] as const;
const dir = process.env.PITCH_DELIVERY_OUTPUT;
const leak = /987654|秘密客户九号|87654|54321|已脱敏|受控不披露|\*{3}/;
const publicQuote = '挂牌报价 258 元。市场均价 178 元。';
const mixedQuotes = naturalRentFloorClauses.map(clause =>
  '挂牌报价 258 元。' + clause.replace(/。$/, '') + '。市场均价 178 元。');
const mixedQuoteData: QueryResult = {
  ...data,
  table: {
    ...data.table,
    columns: [...data.table.columns, { key: 'value', label: '报价备注', unit: null }],
    rows: mixedQuotes.map((value, index) => ({
      entityId: String(index),
      cells: {
        name: { kind: 'text', value: '写字楼' + (index + 1), sourceIds: [] },
        ask: { kind: 'number', sourceIds: [],
          value: { numeric: 301 + index, exact: { numerator: String(301 + index), denominator: '1' } } },
        value: { kind: 'text', value, sourceIds: [] },
      },
    })),
  },
};

async function readPdfText(bytes: Uint8Array) {
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const task = getDocument({ data: new Uint8Array(bytes), useSystemFonts: false, useWorkerFetch: false });
  try {
    const pdf = await task.promise;
    const pages = await Promise.all(Array.from({ length: pdf.numPages }, async (_, i) =>
      (await (await pdf.getPage(i + 1)).getTextContent()).items.map(item => 'str' in item ? item.str : '').join('')));
    return pages.join('').replace(/\s+/g, '');
  } finally {
    await task.destroy();
  }
}

it.each(['internal', 'client'] as const)('prints %s brief with consistent audience and pagination', async edition => {
  const { html } = await briefPdfHtml(...args, undefined, edition);
  expect(html).toContain('请核对物业服务范围');
  expect(html).toContain('data:image/png;base64,');
  expect(html).toContain('table-header-group');
  expect(html).toContain('break-inside: avoid');
  expect(leak.test(html)).toBe(edition === 'internal');
  const bytes = await briefPdf(...args, undefined, edition);
  if (dir) await writeFile(dir + '/brief-' + edition + '.pdf', bytes);
  expect((await PDFDocument.load(bytes)).getPageCount()).toBe(1);
});

it('does not hide rendering errors and falls back only without Chrome', async () => {
  const print = vi.spyOn(printer, 'wysiwygPdf').mockRejectedValueOnce(Error('PDF_INVALID_OUTPUT'))
    .mockRejectedValueOnce(Error('CHROME_NOT_INSTALLED'));
  try {
    await expect(briefPdf(...args)).rejects.toThrow('PDF_INVALID_OUTPUT');
    expect((await PDFDocument.load(await briefPdf(...args))).getPageCount()).toBe(1);
  } finally { print.mockRestore(); }
});

it.each(['internal', 'client'] as const)('exports %s Excel with numeric zero, true blanks, WPS-safe cached formulas and no hidden raw data', async edition => {
  const bytes = await commercialExcel(data, edition);
  if (dir) await writeFile(dir + '/brief-' + edition + '.xlsx', bytes);
  const zip = await JSZip.loadAsync(bytes, { checkCRC32: true });
  const xml = (await Promise.all(zip.file(/\.xml$/).map(f => f.async('string')))).join('');
  expect(leak.test(xml)).toBe(edition === 'internal');
  expect(xml).not.toMatch(/_xlfn\.|#DIV\/0!|#VALUE!|#N\/A|#REF!/);
  const book = createWorkbook();
  await book.xlsx.load(Uint8Array.from(bytes).buffer);
  const [detail, summary] = book.worksheets;
  expect(detail.views[0]).toMatchObject({ state: 'frozen', ySplit: 2 });
  expect(detail.getCell('B3').value).toBe(0);
  expect(detail.getCell('B5').value).toBeNull();
  expect(detail.getCell('C3').numFmt).toContain('%');
  expect(summary.getCell('C3').result).toBe(4);
  const formula = summary.getCell('C3').formula;
  assertWpsCompatibleFormula(formula);
  expect(formula).toMatch(/^IFERROR\(IF\(AND\(ISNUMBER/);
  expect(formula).toContain('(B3)<>0');
  expect(xml).toMatch(/<f>[^<]+<\/f><v>4<\/v>/);
});

it('limits cloud rendering to independently verified public data without private prose', async () => {
  vi.stubEnv('WYSIWYG_PDF_ADAPTER', 'cloud_browser_rendering');
  vi.stubEnv('WYSIWYG_PDF_CLOUD_VENDOR', 'browserless');
  vi.stubEnv('BROWSERLESS_TOKEN', 'fixture');
  const fetcher = vi.fn(async () => new Response('%PDF-1'));
  vi.stubGlobal('fetch', fetcher);
  try {
    await expect(briefPdf(...args, undefined, 'client', true)).rejects.toThrow('DISCLOSURE_DENIED');
    await expect(briefPdf(data, '报价', '', undefined, 'internal', true)).rejects.toThrow('DISCLOSURE_DENIED');
    await expect(briefPdf(data, '报价', '', undefined, 'client')).rejects.toThrow('DISCLOSURE_DENIED');
    expect(fetcher).not.toHaveBeenCalled();
    await briefPdf(data, '报价', '', undefined, 'client', true);
    expect(fetcher).toHaveBeenCalledOnce();
  } finally {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  }
});

it('sets an English brief with English labels and percent units', async () => {
  const result = structuredClone(data);
  result.table.columns.slice(0, 3).forEach((column, i) => { Object.assign(column, { label: ['Office', 'Rent', 'Vacancy'][i] }); });
  result.table.rows.forEach((row, i) => { Object.assign(row.cells.name, { value: ['North', 'South', 'West'][i] }); });
  Object.assign(result, { limitations: ['Based on asking rents.'] });
  const args = [result, 'Asking rents', 'South is available for the planned move.\n## Next steps\nConfirm handover before booking a visit.'] as const;
  const { html } = await briefPdfHtml(...args);
  expect(html).toContain('Vacancy (%)');
  expect(html).toContain('Rent (CNY/m²/day)');
  expect(html).toContain('Colliers   /   Beijing');
  expect(html).not.toMatch(/秘密客户|已脱敏|987654/);
  const bytes = await briefPdf(...args);
  if (dir) await writeFile(dir + '/brief-en.pdf', bytes);
  expect((await PDFDocument.load(bytes)).getPageCount()).toBe(1);
});

it('omits free-form customer lists and their unlabelled continuation rows', async () => {
  const { html } = await briefPdfHtml(data, '报价', '核对交付条件。\n## 下一步\n| 租户名单 | 房号 |\n| --- | --- |\n| 秘密客户九号 | 201 |');
  expect(html).not.toMatch(/秘密客户九号|租户名单/);
});

it('removes a restricted heading and nested section even with Markdown decoration and pipe characters', async () => {
  const narrative = [
    '甲座对比数据。', '## 业主最低可接受租金 | 顾问记录', '841239', '**单独加粗的段落**', '712345',
    '### 补充报价', '398772', '## 下一步', '先核对交付日期。', '## 受限租户名单', '星井实业',
    '### 分楼说明', '园澄合伙', '## 实地安排', '周二见面。', '**底线租金**', '493857',
    '**交付节点**', '三月交付。', '受限租户名录', '==================', '柳渡咨询',
  ].join('\n');
  const output = publicNarrative(narrative);
  expect(output).toContain('三月交付');
  expect(output).toContain('周二见面');
  expect(output).not.toMatch(/841239|712345|398772|493857|星井实业|园澄合伙|柳渡咨询/);
  const { html } = await briefPdfHtml(data, '楼宇对比', narrative);
  expect(html).toContain('周二见面');
  expect(html).not.toMatch(/841239|712345|398772|493857|星井实业|园澄合伙|柳渡咨询|已脱敏/);
});

it('allows only client fields and drops any row tied to forbidden sources or marked as confidential', async () => {
  const textCell = (value: string, sourceIds: string[] = []) => ({ kind: 'text' as const, value, sourceIds });
  const source = { id: 'private-source', table: 'buildings', field: 'tenant_company', recordId: '1', entityId: '1',
    recordVersion: '1', rawValue: '映湖合伙', unit: 'text', period: null, recordedAt: null, businessAsOf: null,
    verification: 'database_only' as const, original: null };
  const result = { ...data, sources: [source], table: {
    ...data.table,
    columns: [...data.table.columns, { key: 'submarket', label: '最低可接受租金', unit: null },
      { key: 'fallback', label: '可读但未知字段', unit: null }],
    rows: [{ ...data.table.rows[0], cells: { ...data.table.rows[0].cells, submarket: textCell('917185'), fallback: textCell('119875') } },
      { ...data.table.rows[1], classification: 'confidential' },
      { ...data.table.rows[2], cells: { ...data.table.rows[2].cells, name: textCell('映湖合伙', [source.id]) } }],
  } };
  expect(commercialData(result, 'client').rows).toHaveLength(1);
  const zip = await JSZip.loadAsync(await commercialExcel(result));
  const xml = (await Promise.all(zip.file(/\.xml$/).map(file => file.async('string')))).join('');
  expect(xml).toContain('甲座');
  expect(xml).not.toMatch(/917185|119875|映湖合伙|乙座|已遮蔽|已脱敏/);
});

it('removes all four natural rent floors from the client Excel and the actual PDF', async () => {
  const cell = (value: string) => ({ kind: 'text' as const, value, sourceIds: [] });
  const sample = data.table.rows[0];
  const result = { ...data, parameters: { scope: { submarkets: ['市场均价 178 元', ...naturalRentFloorClauses] } }, table: {
    ...data.table,
    rows: [sample, ...naturalRentFloorClauses.map((clause, index) => ({ ...sample, entityId: String(index + 1),
      cells: { ...sample.cells, name: cell(clause), ask: { kind: 'number' as const, sourceIds: [],
        value: { numeric: 81230 + index, exact: { numerator: String(81230 + index), denominator: '1' } } } },
    }))],
  } };
  const workbook = await JSZip.loadAsync(await commercialExcel(result, 'client', naturalRentFloorClauses[3]));
  const xml = (await Promise.all(workbook.file(/\.xml$/).map(file => file.async('string')))).join('');
  expect(xml).toContain('甲座');
  expect(xml).toContain('市场均价 178 元');
  expect(xml).not.toMatch(/123 元|8123[0-3]/);
  expect(xml).not.toMatch(clientCopyPlaceholder);

  const prose = ['挂牌报价 258 元。', ...naturalRentFloorClauses, '市场均价 178 元。'].join('\n');
  const text = await readPdfText(await briefPdf(result, naturalRentFloorClauses[2], prose));
  expect(text).toContain('挂牌报价258元');
  expect(text).toContain('市场均价178元');
  expect(text).toContain('甲座');
  expect(text).not.toMatch(/123元|81,?23[0-3]/);
  expect(text).not.toMatch(clientCopyPlaceholder);
});

it('keeps a public metric when the entire remark is private, but skips restricted records and empty names', () => {
  const row = mixedQuoteData.table.rows[0];
  const text = (value: string) => ({ kind: 'text' as const, value, sourceIds: [] });
  const rows = [
    { ...row, cells: { ...row.cells, value: text(naturalRentFloorClauses[0]) } },
    { ...row, isRestrictedTenant: true },
    { ...row, cells: { ...row.cells, name: text('受限租户明细') } },
    { ...row, cells: { ...row.cells, name: text(' ') } },
  ];
  const result = { ...mixedQuoteData, table: { ...mixedQuoteData.table, rows } };
  expect(commercialData(result, 'client').rows).toEqual([['写字楼1', 301, null, null]]);
  expect(commercialData(result, 'internal').rows[0]).toContain(naturalRentFloorClauses[0]);
});

it('does not treat a private clause in the middle of prose as a heading', () => {
  expect(publicNarrative('挂牌报价 258 元。内部备注：底价 123 元。市场均价 178 元。\n周三看房。'))
    .toBe(publicQuote + '\n周三看房。');
});

it('keeps both public quotes and each related metric when an Excel remark mixes in a rent floor', async () => {
  const bytes = await commercialExcel(mixedQuoteData);
  const book = createWorkbook();
  await book.xlsx.load(Uint8Array.from(bytes).buffer);
  const [detail] = book.worksheets;
  expect(detail.rowCount).toBe(2 + mixedQuotes.length);
  mixedQuotes.forEach((_, index) => {
    const row = index + 3;
    expect(detail.getCell('A' + row).value).toBe('写字楼' + (index + 1));
    expect(detail.getCell('B' + row).value).toBe(301 + index);
    expect(detail.getCell('D' + row).value).toBe(publicQuote);
  });
  const zip = await JSZip.loadAsync(bytes);
  const xml = (await Promise.all(zip.file(/\.xml$/).map(file => file.async('string')))).join('');
  expect(xml).not.toMatch(/123\s*元|最低可接受|不能低于|能接受的最低/);
  expect(xml).not.toMatch(clientCopyPlaceholder);
});

it('keeps both public quotes in every mixed paragraph and table cell in the actual client PDF', async () => {
  const narrative = mixedQuotes.join('\n\n');
  const text = await readPdfText(await briefPdf(mixedQuoteData, '报价对比', narrative));
  expect(text.split('挂牌报价258元。市场均价178元。')).toHaveLength(1 + 2 * mixedQuotes.length);
  mixedQuotes.forEach((_, index) => expect(text).toContain('写字楼' + (index + 1) + (301 + index)));
  expect(text).not.toMatch(/123元|最低可接受|不能低于|能接受的最低/);
  expect(text).not.toMatch(clientCopyPlaceholder);
});

it('drops wrapped floor terms and their unlabeled amounts while keeping normal market quotes', () => {
  const narrative = [
    '最低挂牌报价 123 元。', '业主最低 **可接受** 的', '月租金为 123 元。',
    '房东要求月租不得低于', '213 元。', '市场均价 178 元。',
  ].join('\n');
  expect(publicNarrative(narrative)).toBe('最低挂牌报价 123 元。\n市场均价 178 元。');
});

it.each(['最低可接受租金', '业主底价', '保底价', '底线租金', '最低能接受的租金', 'minimum acceptable rent'])(
  'removes the heading and its unlabeled value from the customer brief for %s',
  text => expect(publicNarrative('## ' + text + '\n572819\n## 看房\n周五')).toBe('## 看房\n周五'),
);
