// @vitest-environment node
import { expect, it, vi } from 'vitest';
import { writeFile } from 'node:fs/promises';
import { PDFDocument } from 'pdf-lib';
import JSZip from 'jszip';
import { createWorkbook, assertWpsCompatibleFormula } from '@/src/lib/excel';
import type { QueryResult } from '@/src/lib/business-core';
import { commercialData, commercialExcel } from './commercialExcel';
import { briefPdf, briefPdfHtml, publicNarrative } from './briefPdfHtml';
import {
  ambiguousMixedQuotes, clientCopyPlaceholder, colloquialRentFloorClauses, crossSentenceFloorReferences,
  explicitRentFloorClauses, internalPriceLabels, naturalRentFloorClauses,
} from '@/src/lib/shared-intelligence/delivery/client-copy.fixture';
import { brochureMatrixToQueryResult, buildBrochureMatrix } from './tools/brochureClauses';
import type { KnowledgeCitation } from './tools/knowledge';
import { PARSER_VERSION } from '@/src/lib/intelligence/knowledge/parser';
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

it('does not hide rendering errors and falls back cleanly without Chrome or Trigger', async () => {
  const print = vi.spyOn(printer, 'wysiwygPdf').mockRejectedValueOnce(Error('PDF_INVALID_OUTPUT'))
    .mockRejectedValueOnce(Error('CHROME_NOT_INSTALLED'))
    .mockRejectedValueOnce(Error('TRIGGER_SECRET_KEY missing'));
  try {
    await expect(briefPdf(...args)).rejects.toThrow('PDF_INVALID_OUTPUT');
    const noChrome = await briefPdf(...args);
    expect((await PDFDocument.load(noChrome)).getPageCount()).toBe(1);
    expect(await readPdfText(noChrome)).toContain('第1/1页');
    vi.stubEnv('NODE_ENV', 'production');
    const noTrigger = await briefPdf(...args);
    expect((await PDFDocument.load(noTrigger)).getPageCount()).toBe(1);
    expect(await readPdfText(noTrigger)).toContain('Colliers');
  } finally {
    vi.unstubAllEnvs();
    print.mockRestore();
  }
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
    { ...row, internalRemark: '仅供内部判断', cells: { ...row.cells, value: text(naturalRentFloorClauses[0]) } },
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

function brochureQuoteResult(passages: Pick<KnowledgeCitation['passages'][number], 'sectionLabel' | 'excerpt'>[]) {
  const buildingIds = passages.map((_, i) => '11111111-1111-4111-8111-' + String(i + 1).padStart(12, '0'));
  const citations: KnowledgeCitation[] = buildingIds.map((buildingId, index) => ({
    documentId: buildingId, buildingId, buildingName: ['甲楼', '乙楼'][index] ?? '楼宇' + index,
    title: '原始楼书', submarket: null, documentType: 'brochure',
    sourceVersion: 'a'.repeat(64), sourceSha256: 'a'.repeat(64), parserVersion: PARSER_VERSION,
    passages: [{ chunkId: buildingId, chunkSha256: 'b'.repeat(64), locator: '交付标准',
      pageNumber: 1, lineStart: 1, lineEnd: 2, modelAllowed: false, ...passages[index],
    }],
  }));
  const input = { buildingIds, topics: ['delivery'] };
  return brochureMatrixToQueryResult(input, buildBrochureMatrix(input, citations), citations, []);
}

it.each(colloquialRentFloorClauses)('keeps structured brochure quotes while clearing excerpts and %s', async floor => {
  const result = brochureQuoteResult([
    { sectionLabel: '交付标准', excerpt: '精装交付另送保洁服务。挂牌报价 350 元。' + floor + '。' },
    { sectionLabel: '交付标准', excerpt: '毛坯交付。' },
  ]);
  const { name, ask, delivery } = result.table.rows[0].cells;
  expect(new Set([...name.sourceIds, ...ask.sourceIds, ...delivery.sourceIds]).size).toBe(3);
  expect(delivery).toMatchObject({ kind: 'text', value: expect.stringContaining(floor) });
  expect(commercialData(result, 'client').rows).toEqual([['甲楼', '350 元', null], ['乙楼', null, null]]);

  const bytes = await commercialExcel(result);
  const book = createWorkbook();
  await book.xlsx.load(Uint8Array.from(bytes).buffer);
  const [detail] = book.worksheets;
  expect(detail.getCell('A3').value).toBe('甲楼');
  expect(detail.getCell('B3').value).toBe('350 元');
  expect(detail.getCell('C3').value).toBeNull();
  const zip = await JSZip.loadAsync(bytes);
  const xml = (await Promise.all(zip.file(/\.xml$/).map(file => file.async('string')))).join('');
  const narrative = '公开最低报价 350 元。' + floor + '。加班空调最低起计时长为 2 小时。';
  const { html } = await briefPdfHtml(result, '挂牌报价', narrative);
  expect(html).toContain('甲楼</td><td>350 元</td>');
  expect(html).toContain('加班空调最低起计时长为 2 小时');
  for (const rendered of [xml, html]) {
    expect(rendered).not.toMatch(/211\s*元|另送保洁|毛坯交付|原始楼书/);
    expect(rendered).not.toMatch(clientCopyPlaceholder);
  }
});

it('discards marked floors and ambiguous quotes in Excel cells and PDF prose', async () => {
  const acrossLines = [
    'Listed rent is CNY 350 and 211.\nThe latter is the lowest acceptable rent.',
    '挂牌报价 350 和 211 元。\n后者是能签的最低水平。',
  ];
  const remarks = [...explicitRentFloorClauses, ...ambiguousMixedQuotes, ...crossSentenceFloorReferences, ...acrossLines];
  const safeRemark = '挂牌报价 350 元/㎡/月。最低起租面积 100 平方米。加班空调最低起计时长为 2 小时。';
  const rows = remarks.map((remark, index) => ({
    ...mixedQuoteData.table.rows[0],
    entityId: String(index),
    cells: { ...mixedQuoteData.table.rows[0].cells, value: { kind: 'text' as const, sourceIds: [], value: remark + '\n' + safeRemark } },
  }));
  const result = { ...mixedQuoteData, table: { ...mixedQuoteData.table, rows } };
  const book = createWorkbook();
  await book.xlsx.load(Uint8Array.from(await commercialExcel(result)).buffer);
  for (const i of rows.keys()) {
    const row = book.worksheets[0].getRow(i + 3);
    expect(row.getCell(1).value).toBe('写字楼1');
    expect(row.getCell(2).value).toBe(301);
    expect(row.getCell(4).value).toBe(safeRemark);
  }
  const { html } = await briefPdfHtml(result, '报价对比', [...remarks, safeRemark].join('\n'));
  expect(html).toContain(safeRemark);
  expect(html).not.toMatch(/\b211\b/);
  expect(html).not.toMatch(clientCopyPlaceholder);
});

it.each([
  '严禁外传', '不得对外披露', '仅限内部', '**严 禁 外 传**', 'Do not disclose',
  '保密资料', '内部保密', '机密', '内部资料', '严禁对外传播', 'Confidential', 'Internal Only', 'Do Not Distribute',
])(
  'blocks the same disclosure warning in brochure section titles and passage bodies (%s)', async warning => {
    const result = brochureQuoteResult([
      { sectionLabel: '挂牌报价', excerpt: '挂牌报价 350 元。' },
      { sectionLabel: warning, excerpt: '挂牌报价 211 元。' },
      { sectionLabel: '挂牌报价', excerpt: warning + '\n挂牌报价 211 元。' },
    ]);
    expect(result.sources.filter(source => source.field === 'public_asking_quote').map(source => source.rawValue))
      .toEqual(['350 元']);
    const book = createWorkbook();
    await book.xlsx.load(Uint8Array.from(await commercialExcel(result)).buffer);
    const [detail] = book.worksheets;
    expect(detail.getCell('B3').value).toBe('350 元');
    expect(detail.getCell('B4').value).toBeNull();
    expect(detail.getCell('B5').value).toBeNull();
    const { html } = await briefPdfHtml(result, '挂牌报价', '');
    expect(html).toContain('甲楼</td><td>350 元</td>');
    expect(html).not.toContain('211 元');
  },
);

it('retains the delta only if the baseline actually reaches the client table', () => {
  const table = {
    id: 'calculate_lease_economics',
    columns: [data.table.columns[0], { key: 'deltaVsFirst', label: '较首方案差额（负为节省）', unit: 'CNY' }],
    rows: data.table.rows.slice(0, 2).map(({ entityId, cells }) => ({
      entityId, cells: { name: cells.name, deltaVsFirst: cells.ask },
    })),
  };
  expect(commercialData({ ...data, table }, 'client').rows).toEqual([['甲座', 0], ['乙座', 8]]);
  const rows = [{ ...table.rows[0], classification: 'confidential' }, table.rows[1]];
  const filtered = commercialData({ ...data, table: { ...table, rows } }, 'client');
  expect(filtered.columns.map(column => column.key)).toEqual(['name']);
  expect(filtered.rows).toEqual([['乙座']]);
});

it.each([
  ...internalPriceLabels, '挂牌报价 350 元。内部租金 211 元。', '内部装修成本', '内部装修的预估成本',
  '仅作内 部 试 算', '内部邮件商定的备选',
])('suppresses a lease economics option labelled %s and its baseline delta', async privateLabel => {
  const publicLabels = ['乙楼内部空间可灵活分割', '内部楼梯', '内部装修', '内部电梯', '内部采光', '内部配套'];
  const labels = [privateLabel, ...publicLabels];
  const sources: QueryResult['sources'] = labels.map((rawValue, index) => ({
    id: 'label-' + index, entityId: 'option-' + index, recordId: 'option-' + index,
    table: 'lease_economics_input', field: 'label', recordVersion: 'calculator/1',
    rawValue, unit: 'text', period: null, recordedAt: null, businessAsOf: null, verification: 'database_only', original: null,
  }));
  const amount = (numeric: number) => ({ kind: 'number' as const, sourceIds: [],
    value: { numeric, exact: { numerator: String(numeric), denominator: '1' } } });
  const result: QueryResult = { ...data, sources, table: {
    id: 'calculate_lease_economics',
    columns: [
      { key: 'name', label: '方案 / 楼宇', unit: null },
      { key: 'faceMonthlyRent', label: '表观月租金', unit: 'CNY/m2/month' },
      { key: 'deltaVsFirst', label: '较首方案差额（负为节省）', unit: 'CNY' },
    ],
    rows: sources.map((source, index) => ({
      entityId: source.entityId!,
      cells: {
        name: { kind: 'text', value: labels[index], sourceIds: [source.id] },
        faceMonthlyRent: amount(index ? 350 : 211),
        deltaVsFirst: amount(index ? 139 : 0),
      },
    })),
  } };
  expect(commercialData(result, 'internal').rows[0]).toEqual([privateLabel, 211, 0]);
  expect(commercialData(result, 'client').rows).toEqual(publicLabels.map(label => [label, 350]));
  const book = createWorkbook();
  await book.xlsx.load(Uint8Array.from(await commercialExcel(result)).buffer);
  const [detail] = book.worksheets;
  expect(detail.rowCount).toBe(publicLabels.length + 2);
  expect(detail.getCell('A3').value).toBe(labels[1]);
  expect(detail.getCell('B3').value).toBe(350);
  expect(detail.getCell('C2').value).toBeNull();
  const { html } = await briefPdfHtml(result, '费用对比', '');
  expect(html).toContain(labels[1] + '</td><td class="n">350</td>');
  expect(html).not.toMatch(/\b211\b|较首方案差额（负为节省）/);
  const unlabeledSources = {
    ...result,
    sources: sources.slice(1),
    table: { ...result.table, rows: [{ ...result.table.rows[0], cells: {
      ...result.table.rows[0].cells, name: { kind: 'text' as const, value: privateLabel, sourceIds: [] },
    } }, ...result.table.rows.slice(1)] },
  };
  expect(commercialData(unlabeledSources, 'client').rows).toEqual(publicLabels.map(label => [label, 350]));
});


it('derives explicit client briefs from the approved rows even if a caller supplies contradictory prose', async () => {
  const { html } = await briefPdfHtml(data, '对比', 'Recommend unverified Tower X for CNY 123,456.', undefined, 'client', true);
  expect(html).not.toMatch(/Tower X|123,456|\p{Script=Han}/u);
  expect(html).toContain('lowest reported');
  expect(html).toContain('contiguous space');
});

it('renders a 20-building shortlist into a branded Colliers 2-page advisory brief with logo, KPI cards, chart and zero orphan page', async () => {
  const rows20: [string, string, number, number, number][] = [
    ['浦项中心', 'A', 108.33, 8095, 89177],
    ['诺金写字楼', 'A', 133.33, 3331, 30000],
    ['恒通国际商务园', 'BP', 132.92, 20000, 230000],
    ['首开广场', 'B', 85.0, 13049, 56000],
    ['望京大厦', 'B', 84.44, 18300, 25525],
    ['万科时代中心.望京', 'B', 124.44, 3814, 55000],
    ['望京诚盈中心', 'B', 101.11, 4886, 74448],
    ['大望京中心', 'B', 90.42, 4898, 60000],
    ['西门子大厦', 'B', 129.17, 2172, 36000],
    ['锐创国际中心', 'B', 83.33, 15791, 40000],
    ['瀚海国际', 'B', 91.67, 3341, 46317],
    ['宝能中心', 'B', 58.33, 5352, 31497],
    ['樱辉大厦', 'B', 80.0, 6597, 17000],
    ['环球创意广场', 'B', 161.33, 6570, 17870],
    ['望京科技园G座（启明国际大厦）-电子城部分', 'BP', 145.83, 7780, 19500],
    ['望京生命科学创新园一期2号楼-数字医疗创新港', 'BP', 112.5, 17028, 28380],
    ['望京生命科学创新园一期3号楼-时代凌宇大厦', 'BP', 116.25, 3628, 18100],
    ['洛娃大厦A/B/C/D/E', 'BP', 99.0, 6600, 30000],
    ['望京科创大厦', 'BP', 104.0, 5100, 22722],
    ['阳光878商务中心', 'BP', 80.0, 4200, 13769],
  ];
  const num = (n: number) => ({ kind: 'number' as const, sourceIds: [], value: { numeric: n, exact: { numerator: String(Math.round(n * 100)), denominator: '100' } } });
  const shortlist: QueryResult = {
    ...data,
    operation: 'list',
    parameters: { period: { year: 2026, quarter: 3 }, submarket: '望京-酒仙桥' },
    limitations: [],
    table: {
      id: 'search_buildings',
      columns: [
        { key: 'name', label: '楼宇', unit: null },
        { key: 'submarket', label: '子市场', unit: null },
        { key: 'grade', label: '等级', unit: null },
        { key: 'netEffectiveRent', label: '净有效租金', unit: 'CNY/m2/month' },
        { key: 'vacantArea', label: '季度空置面积', unit: 'm2' },
        { key: 'totalArea', label: '季度总面积', unit: 'm2' },
      ],
      rows: rows20.map(([name, grade, rent, vac, tot], i) => ({
        entityId: String(i),
        cells: {
          name: { kind: 'text', value: name, sourceIds: [] },
          submarket: { kind: 'text', value: '望京-酒仙桥', sourceIds: [] },
          grade: { kind: 'text', value: grade, sourceIds: [] },
          netEffectiveRent: num(rent),
          vacantArea: num(vac),
          totalArea: num(tot),
        },
      })),
    },
  };
  const { html } = await briefPdfHtml(shortlist, '望京-酒仙桥 写字楼选址筛选简报', '', undefined, 'client', false);
  expect(html).toContain('alt="Colliers"');
  expect(html).toContain('class="kpis"');
  expect(html).toContain('浦项中心');
  expect(html).toContain('<figure><img');
  const print = vi.spyOn(printer, 'wysiwygPdf').mockRejectedValueOnce(Error('CHROME_NOT_INSTALLED'));
  try {
    const builtIn = await briefPdf(shortlist, '望京-酒仙桥 写字楼选址筛选简报', '', undefined, 'client', false, false);
    if (dir) await writeFile(dir + '/wangjing-20-builtin.pdf', builtIn);
    const builtInDoc = await PDFDocument.load(builtIn);
    expect(builtInDoc.getPageCount()).toBe(2);
    const builtInText = await readPdfText(builtIn);
    expect(builtInText).toContain('望京-酒仙桥写字楼选址筛选简报');
    expect(builtInText).toContain('第1/2页');
    expect(builtInText).toContain('第2/2页');
  } finally {
    print.mockRestore();
  }
  const chromePdf = await briefPdf(shortlist, '望京-酒仙桥 写字楼选址筛选简报', '', undefined, 'client', false, false);
  if (dir) await writeFile(dir + '/wangjing-20-chrome.pdf', chromePdf);
  expect((await PDFDocument.load(chromePdf)).getPageCount()).toBeLessThanOrEqual(2);
});

it('renders an illustrated multi-submarket trend advisory brief with AI viewpoints, dual charts, KPI cards and clean schedule', async () => {
  const num = (n: number) => ({ kind: 'number' as const, sourceIds: [], value: { numeric: n, exact: { numerator: String(Math.round(n * 100)), denominator: '100' } } });
  const miss = { kind: 'unknown' as const, state: 'missing' as const, reason: 'no_valid_sample', sourceIds: [] };
  const rawSeries: [string, (number | null)[], (number | null)[]][] = [
    ['金融街', [null, 375.4, 359.8, 356.17, null], [null, 0.113, 0.109, 0.091, null]],
    ['CBD', [null, 255.09, 243.61, 237.57, 239.12], [null, 0.135, 0.15, 0.138, 0.125]],
    ['中关村', [null, 215.03, 209.56, 207.71, 206.67], [null, 0.181, 0.174, 0.163, 0.106]],
    ['丽泽', [null, 139.98, 138.55, 138.08, 146.39], [null, 0.203, 0.212, 0.194, 0.06]],
  ];
  const quarters = ['2025-Q3', '2025-Q4', '2026-Q1', '2026-Q2', '2026-Q3'];
  const trendResult: QueryResult = {
    ...data,
    operation: 'group_trend',
    parameters: { start: { year: 2025, quarter: 3 }, end: { year: 2026, quarter: 3 }, scope: { submarkets: ['CBD', '金融街', '中关村', '丽泽'] } },
    limitations: [],
    table: {
      id: 'query_market_trend',
      columns: [
        { key: 'name', label: '子市场', unit: null },
        { key: 'period', label: '季度', unit: null },
        { key: 'value', label: '面积加权净有效租金', unit: 'CNY/m2/month' },
        { key: 'usedCount', label: '实际参与', unit: 'building_count' },
        { key: 'availableCount', label: '有效样本', unit: 'building_count' },
      ],
      rows: rawSeries.flatMap(([sub, rents]) => quarters.map((q, qi) => ({
        entityId: `${sub}/${q}`,
        cells: {
          name: { kind: 'text', value: sub, sourceIds: [] },
          period: { kind: 'text', value: q, sourceIds: [] },
          value: rents[qi] == null ? miss : num(rents[qi]!),
          usedCount: num(rents[qi] == null ? 0 : 20),
          availableCount: num(rents[qi] == null ? 0 : 20),
        },
      }))),
    },
  };
  const makeLineChart = (title: string, yLabel: string, yUnit: string, isRatio: boolean) => ({
    version: 'result-chart/1' as const,
    resultId: 'trend-' + yUnit,
    tableId: 'query_market_trend',
    request: { kind: 'grouped_time_series' as const, title },
    kind: 'faceted_line' as const,
    title,
    xLabel: '季度',
    yLabel,
    xUnit: null,
    yUnit,
    points: [],
    series: rawSeries.map(([sub, rents, vacs]) => ({
      key: sub,
      label: sub,
      points: quarters.map((q, qi) => {
        const val = isRatio ? (vacs[qi] == null ? null : Number((vacs[qi]! * 100).toFixed(1))) : rents[qi];
        return {
          label: q, x: q, xText: q, y: val,
          yText: val == null ? '—' : isRatio ? `${val}%` : String(val),
          xCell: null,
          yCell: { entityId: `${sub}/${q}`, key: 'value', sourceIds: [] },
          state: val == null ? 'unknown' as const : 'valid' as const,
        };
      }),
    })),
    summary: [],
    limitations: [],
    renderedCount: 15,
    unknownCount: 5,
    connectNulls: false as const,
    zeroBaseline: true as const,
  });
  const rentChart = makeLineChart('北京四大核心商圈净有效租金走势', '净有效租金', 'CNY/m2/month', false);
  const vacancyChart = makeLineChart('北京四大核心商圈甲级空置率走势', '空置率', 'ratio', true);
  const advisoryMemo = [
    '# 北京四大核心商圈甲级写字楼走势对比与丽泽招商建议',
    '',
    '## 核心结论',
    '四个片区里，**金融街基本面最稳、最抗跌；丽泽压力最大**。金融街净有效租金虽从 2025Q4 约 375 元/㎡/月回调到 2026Q2 约 356 元（-5.1%），但空置率仅 9.1% 且连续下行，是四区唯一进入个位数的片区。丽泽租金长期垫底在 138–140 元/㎡/月，空置率压在 19%–21%，去化高度依赖低价与补贴。',
    '',
    '## 逐片区研判',
    '- **金融街——最抗跌**：空置率 11.3%→9.1%，累计收窄 2.2 个百分点，总部型租户黏性高，租赁基本面最扎实。',
    '- **中关村——次稳且改善最快**：租金 215→207 元（-3.4%），跌幅温和；空置率从 18.1% 降至 2026Q3 的 10.6%，改善最实。',
    '- **CBD——高位承压但有回稳迹象**：租金 255→238 元（-6.9%），空置率 Q1 冲高至 15.0% 后回落至 12.5%。',
    '- **丽泽——压力最大**：空置率长期 19%–21% 四区最高，叠加存量与增量供应持续释放，去化压力最大。',
    '',
    '## 丽泽甲级招商：三条务实建议',
    '1. **定价锚定同商圈竞品，用“净有效租金”口径守价**：丽泽 138–140 元约为 CBD 的 55%、金融街的 38%，直接贴合同商圈主流净有效区间报价，避免表观高挂导致首轮出局。',
    '2. **产品分层抓搬迁主力，用楼层价差制造去化梯度**：主攻金融街与西二环外溢的 2,000–5,000㎡ 整层客户，高区守价树形象，中低区给足交付弹性换长租期。',
    '3. **建立带看—报价反馈闭环，先填满、再提价**：以带看转化率和折让率为触发器按季复核挂牌价，用长租期换稳定出租率后再逐步收窄让价。',
    '',
    '## 下一步建议',
    '先摸清同商圈 12 栋甲级竞品的最新净有效租金、空置面积与交付标准，锁定 3–5 栋直接竞品做挂牌价对表，待下一季度完整样本恢复后再评估是否具备提价窗口。',
  ].join('\n');

  const { html } = await briefPdfHtml(trendResult, '北京四大核心商圈甲级写字楼走势对比与丽泽招商建议', advisoryMemo, rentChart, 'client', false, false, {
    includeNarrative: true,
    extraCharts: [vacancyChart],
  });
  expect(html).toContain('金融街基本面最稳');
  expect(html).toContain('逐片区研判');
  expect(html).toContain('丽泽甲级招商：三条务实建议');
  expect(html).toContain('<div class="charts-pair">');
  expect(html).not.toContain('实际参与');
  expect(html).not.toContain('2025-Q3');

  const print = vi.spyOn(printer, 'wysiwygPdf').mockRejectedValueOnce(Error('CHROME_NOT_INSTALLED'));
  try {
    const builtIn = await briefPdf(trendResult, '北京四大核心商圈甲级写字楼走势对比与丽泽招商建议', advisoryMemo, rentChart, 'client', false, false, false, {
      includeNarrative: true,
      extraCharts: [vacancyChart],
    });
    if (dir) await writeFile(dir + '/trend-advisory-builtin.pdf', builtIn);
    const builtInText = await readPdfText(builtIn);
    expect(builtInText).toContain('金融街基本面最稳');
    expect(builtInText).toContain('逐片区研判');
    expect(builtInText).toContain('丽泽甲级招商：三条务实建议');
    expect(builtInText).not.toContain('实际参与');
  } finally {
    print.mockRestore();
  }
  const chromePdf = await briefPdf(trendResult, '北京四大核心商圈甲级写字楼走势对比与丽泽招商建议', advisoryMemo, rentChart, 'client', false, false, false, {
    includeNarrative: true,
    extraCharts: [vacancyChart],
  });
  if (dir) await writeFile(dir + '/trend-advisory-chrome.pdf', chromePdf);

  // Verify H1-title + inline "核心结论：" memo does not duplicate the title, drop into auto-summary fallback,
  // leave an orphan stripped-table heading, or promote bold thesis sentences into section dividers.
  const realisticMemo = [
    '# 北京四个甲级商务片区 2025Q4–2026Q3 走势与租户抄底策略（顾问备忘录）',
    '',
    '**核心结论**：去化势头最猛的是亚奥——空置率四个季度累计下降约 10.6 个百分点，最适合租户趁现在抄底的也是亚奥。',
    '',
    '## 一、租金与空置率走势速览',
    '| 片区 | 指标 | 2025Q4 | 2026Q3 |',
    '| --- | --- | --- | --- |',
    '| 亚奥 | 净有效租金 | 200.01 | 183.89 |',
    '口径提示：2026Q3 为部分样本，跨季读数宜作趋势参考。',
    '',
    '## 二、谁的去化势头最好',
    '**亚奥第一，望京第二，燕莎最弱。**',
    '- **亚奥**：空置率从 36.69% 压到 26.10%，累计去化 10.59 个百分点。',
    '- **望京—酒仙桥**：空置率小幅降至 16.45%，去化稳健。',
    '',
    '## 三、3 条可落地谈判策略',
    '**策略一：以亚奥为主战场，用望京做跨片区压价杠杆。**',
    '谈判主攻亚奥，报价直接锚在 183.89 元/㎡/月以下。',
  ].join('\n');
  const realisticHtml = await briefPdfHtml(trendResult, '北京四个甲级商务片区 2025Q4–2026Q3 走势与租户抄底策略', realisticMemo, rentChart, 'client', false, false, {
    includeNarrative: true,
    extraCharts: [vacancyChart],
  });
  expect(realisticHtml.layout.lead).toContain('去化势头最猛的是亚奥');
  expect(realisticHtml.layout.advisorySections.map(s => s.heading)).toEqual(['二、谁的去化势头最好', '三、3 条可落地谈判策略']);
  expect(realisticHtml.html).not.toContain('一、租金与空置率走势速览');
  expect(realisticHtml.html).not.toContain('<div class="advisory-h"><i></i>亚奥第一');
  if (dir) {
    const realisticPdf = await briefPdf(trendResult, '北京四个甲级商务片区 2025Q4–2026Q3 走势与租户抄底策略', realisticMemo, rentChart, 'client', false, false, false, {
      includeNarrative: true,
      extraCharts: [vacancyChart],
    });
    await writeFile(dir + '/realistic-advisory-chrome.pdf', realisticPdf);
  }
});
