// @vitest-environment node
import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import JSZip from 'jszip';
import { PDFDocument } from 'pdf-lib';
import { createEvidence, type Evidence, type QueryResult } from '@/src/lib/business-core';
import { assertWpsCompatibleFormula, createWorkbook } from '@/src/lib/excel';
import { PARSER_VERSION } from '@/src/lib/intelligence/knowledge/parser';
import { commercialData, commercialExcel, commercialNotes } from './commercialExcel';
import { commercialCellText } from './commercialLocale';
import { briefPdf, briefPdfHtml } from './briefPdfHtml';
import * as printer from '@/src/lib/pdf/wysiwygPdf';
import { publicBrochureQuotes } from './publicBrochureQuote';
import { buildingId, cbdBuildingId, dataAuthority, fixture, identity, requestFor } from './testFixture';
import { brochureMatrixToQueryResult, buildBrochureMatrix } from './tools/brochureClauses';
import { calculateLeaseEconomics } from './tools/economics';
import type { KnowledgeCitation } from './tools/knowledge';

const sha = (value: string) => createHash('sha256').update(value).digest('hex');

const scenario = {
  areaSqm: 1200,
  termMonths: 36,
  options: [
    { label: '国贸三期', monthlyRentPerSqm: 288, managementFeePerSqmMonth: 35, rentFreeMonths: 3, fitoutMonths: 1,
      annualEscalationPct: 3, fitoutAllowanceTotal: 180000, fitoutCostTotal: 480000 },
    { label: '北京银泰中心', dailyRentPerSqm: 8.6, managementFeePerSqmMonth: 39, rentFreeMonths: 2.5,
      annualEscalationPct: 4, fitoutAllowanceTotal: 90000, fitoutCostTotal: 580000 },
  ],
};

const empty: Omit<QueryResult, 'table'> = {
  resultId: 'basis-test', snapshotId: 'snapshot-test', createdAt: '', dataVersion: '', scopeFingerprint: '',
  registryVersion: '', operation: 'list', analysis: null, sources: [], parameters: {}, limitations: [],
};

async function readWorkbook(bytes: Uint8Array) {
  const workbook = createWorkbook();
  await workbook.xlsx.load(Uint8Array.from(bytes).buffer);
  return workbook;
}
async function workbookXml(bytes: Uint8Array) {
  const zip = await JSZip.loadAsync(bytes, { checkCRC32: true });
  return (await Promise.all(zip.file(/\.xml$/).filter(file => !file.name.startsWith('xl/theme/')).map(file => file.async('string')))).join('');
}

describe('client workbook basis', () => {
  it.each([false, true])('preserves public assumptions and exact signed costs in the workbook (English=%s)', async english => {
    const { client } = fixture();
    const { result } = await calculateLeaseEconomics({ client, actor: identity(), request: requestFor('/export') }, scenario);
    const bytes = await commercialExcel(result, 'client', '租期成本与 TCO 试算', english);
    const [details, summary] = (await readWorkbook(bytes)).worksheets;
    expect(details.name).toBe(english ? 'Data' : '数据');
    expect(summary.name).toBe(english ? 'Basis and Summary' : '口径说明');
    expect(details.getCell('K2').text).toBe(english ? 'Difference vs. Option 1 (Negative = Savings) (CNY)' : '较首方案差额（负为节省）（元）');
    expect(details.getCell('P3').value).toBe(13248180.48);
    expect(details.getCell('P4').value).toBe(13148492.88);
    expect(details.getCell('K4').value).toBe(-99687.6);
    expect(details.getCell('C3').value).toBeCloseTo(260.56, 2);
    expect(details.getCell('C4').value).toBeCloseTo(251.94, 2);
    const xml = await workbookXml(bytes);
    expect(xml).toContain('365/12');
    expect(xml).toMatch(english ? /1,200 m² · Lease term 36 mo/ : /1,200 ㎡ · 租期 36 个月/);
    expect(xml).toMatch(english ? /Rent-free period 3 mo \+ 1 mo rent-free fit-out/ : /免租期 3 个月，另加 1 个月免租装修期/);
    expect(xml).not.toMatch(/_xl(?:fn|ws)\.|#(?:DIV\/0!|VALUE!|N\/A|REF!|NAME\?)/);
    if (english) expect(xml).not.toMatch(/\p{Script=Han}/u);
  });

  it('recalculates text row membership across all columns and keeps matching cached results', async () => {
    const result: QueryResult = {
      ...empty,
      table: {
        id: 'text-report',
        columns: [{ key: 'period', label: 'Period', unit: null }, { key: 'value', label: 'Description', unit: null }],
        rows: Array.from({ length: 320 }, (_, index) => ({
          entityId: 'row-' + index,
          cells: { ...(index % 2 ? { period: { kind: 'text' as const, sourceIds: [], value: 'Q2' } } : {}),
            ...(index % 7 ? { value: { kind: 'text' as const, sourceIds: [], value: 'Leasing terms' } } : {}) },
        })),
      },
    };
    const bytes = await commercialExcel(result, 'internal', 'Leasing terms', true);
    const [details, summary] = (await readWorkbook(bytes)).worksheets;
    expect(details.getCell('A5').value).toBeNull();
    expect(details.getCell('B5').value).toBe('Leasing terms');
    expect(summary.getColumn(4).hidden).toBe(true);
    const expected = Array.from({ length: 320 }, (_, i) =>
      ['A', 'B'].some(col => details.getCell(col + (i + 3)).value !== null) ? 1 : 0);
    expect(expected[0]).toBe(0);
    expect(expected[2]).toBe(1);
    expected.forEach((value, i) => {
      const cell = summary.getCell('D' + (i + 3));
      expect(cell.result).toBe(value);
      expect(cell.formula).toBe("IFERROR(IF(COUNTA('Data'!A" + (i + 3) + ':B' + (i + 3) + ')>0,1,0),0)');
      assertWpsCompatibleFormula(cell.formula);
    });
    expect(summary.getCell('B2').formula).toBe('IFERROR(SUM(D3:D322),0)');
    expect(summary.getCell('B2').result).toBe(expected.reduce<number>((sum, n) => sum + n, 0));
    expect(await workbookXml(bytes)).not.toMatch(/_xl(?:fn|ws)\.|#(?:DIV\/0!|VALUE!|N\/A|REF!|NAME\?)/);
  });
});

const brochures = ['国贸三期', '北京银泰中心'].map((buildingName, index): KnowledgeCitation => {
  const title = buildingName + ' · 模拟楼书';
  return {
    documentId: index === 0 ? 'brochure-a' : 'brochure-b',
    title, buildingId: index === 0 ? buildingId : cbdBuildingId, buildingName, submarket: 'CBD',
    documentType: 'brochure', sourceVersion: sha(title), sourceSha256: sha(title), parserVersion: PARSER_VERSION,
    passages: [['物业管理', '物业费 ' + (index === 0 ? '35 元/平方米/月，含工作日标准时段空调。' : '39 元/平方米/月，空调另计。')],
      ['加时空调', index === 0
        ? '周末加时空调 380 元/小时/区，最低 3 小时起计。\n工作日加时空调 260 元/小时/区，最低 2 小时起计。'
        : '周末加时空调 450 元/小时/层，最低 2 小时起计。\n工作日加时空调 300 元/小时/层，最低 1 小时起计。']]
      .map(([section, content], i) => {
        const sectionLabel = title + ' / ' + section;
        const excerpt = sectionLabel + '\n' + content;
        const lineStart = 3 + i * 2;
        return { chunkId: 'chunk-' + index + '-' + i, chunkSha256: sha(excerpt), modelAllowed: true,
          pageNumber: null, lineStart, lineEnd: lineStart, sectionLabel, locator: sectionLabel + ' · 行 ' + lineStart, excerpt };
      }),
  };
});
const input = { buildingIds: [buildingId, cbdBuildingId], topics: ['management', 'hvac'] };
function evidenceFor(citations: KnowledgeCitation[], classification: Evidence['accessPolicy']['classification'] = 'internal') {
  return citations.flatMap(citation => citation.passages.map(passage => createEvidence({
    sourceType: 'building_sales_materials', sourceVersion: citation.sourceVersion,
    observedAt: null, period: null, metric: 'original_text', value: passage.excerpt, unit: 'text',
    entityIds: [citation.documentId, citation.buildingId, passage.chunkId],
    scope: { documentId: citation.documentId, buildingId: citation.buildingId, title: citation.title,
      sourceSha256: citation.sourceSha256, chunkId: passage.chunkId, chunkSha256: passage.chunkSha256,
      locator: passage.locator, sectionLabel: passage.sectionLabel, pageNumber: passage.pageNumber,
      lineStart: passage.lineStart, lineEnd: passage.lineEnd },
    quality: { verification: 'unreviewed' },
    accessPolicy: {
      actorId: dataAuthority.actorId, effectiveUserId: dataAuthority.effectiveUserId, sessionId: dataAuthority.sessionId,
      classification, policyVersion: dataAuthority.policyVersion, permissionRevision: dataAuthority.permissionRevision,
      exportAllowedAtRead: false, externalModel: 'prohibited',
    },
  })));
}

describe('brochure clause collection and public charge projection', () => {
  it('retains the service charge, separately billed air conditioning, and minimum billing with one source title per reference', () => {
    const matrix = buildBrochureMatrix(input, brochures);
    const second = matrix.buildings[1];
    expect(second.clauses[0].summary).toBe('物业费 39 元/平方米/月，空调另计');
    expect(second.clauses[0].sources[0].locator).toBe('物业管理 · 行 3');
    expect(second.clauses[1].summary).toContain('周末加时空调 450 元/小时/层，最低 2 小时起计');
    const result = brochureMatrixToQueryResult(input, matrix, brochures, evidenceFor(brochures));
    expect(result.table.rows[1].cells.management).toMatchObject({
      value: '物业费 39 元/平方米/月，空调另计（北京银泰中心 · 模拟楼书 · 物业管理 · 行 3）',
    });
    const client = commercialData(result, 'client');
    expect(client.rows[0]).toContain('物业费 35 元/平方米/月，含工作日标准时段空调');
    expect(client.rows[1]).toContain('物业费 39 元/平方米/月，空调另计');
    expect(commercialCellText(String(client.rows[1][1]), 'management', true)).toBe('Service charge CNY 39/m²/mo, HVAC charged separately.');
    expect(commercialCellText(String(client.rows[1][2]), 'hvac', true)).toContain('Weekend after-hours HVAC CNY 450/hr/floor, 2-hour minimum.');
    expect(commercialNotes(client, false)).toContain('北京银泰中心 · 模拟楼书 · 物业管理 · 行 3');
    expect(commercialNotes(client, true)).toContain('Beijing Yintai Centre · Illustrative brochure · Property management · line 3');
  });

  it.each(['未含', '未包含', '未包括', '不含', '不包含', '不包括'])(
    'reports contradictory HVAC inclusion even when both service charges match (%s)', excluded => {
      const [original, alternative] = brochures;
      const included = '物业费30元/㎡/月，含空调';
      const notIncluded = '物业费30元/㎡/月，' + excluded + '空调';
      const citations = [original, alternative].map((citation, index) => {
        const excerpt = (index ? notIncluded : included) + '。';
        return { ...citation, buildingId: original.buildingId, passages: [{
          ...citation.passages[0], excerpt, chunkSha256: sha(excerpt),
        }] };
      });
      expect(buildBrochureMatrix(input, citations).buildings[0].clauses[0]).toMatchObject({
        status: 'conflict', summary: included + ' / ' + notIncluded,
        sources: [{ excerpt: included }, { excerpt: notIncluded }],
      });
      const excludingOnly = citations.slice(1);
      const result = brochureMatrixToQueryResult(input, buildBrochureMatrix(input, excludingOnly), excludingOnly, evidenceFor(excludingOnly));
      expect(commercialData(result, 'client').rows[0][1]).toBe(notIncluded);
      expect(commercialCellText(notIncluded, 'management', true)).toBe('Service charge CNY 30/m²/mo, HVAC excluded.');
    },
  );

  it.each(['excludes HVAC', 'excluding HVAC', 'excludes standard air conditioning', 'does not include HVAC',
    'do not include HVAC', "doesn't include HVAC", 'doesn’t include HVAC', 'without HVAC'])(
    'identifies English active-voice HVAC exclusions as source conflicts (%s)', exclusion => {
      const [original, alternative] = brochures;
      const included = 'Service charge CNY 39/m²/mo, includes HVAC';
      const excluded = 'Service charge CNY 39/m²/mo' + (exclusion.startsWith('excl') ? '; ' : ', ') + exclusion;
      const citations = [original, alternative].map((citation, index) => {
        const excerpt = (index ? excluded : included) + '.';
        return { ...citation, buildingId: original.buildingId, passages: [{
          ...citation.passages[0], excerpt, chunkSha256: sha(excerpt),
        }] };
      });
      const matrix = buildBrochureMatrix(input, citations);
      expect(matrix.buildings[0].clauses[0]).toMatchObject({
        status: 'conflict',
        sources: [{ excerpt: included }, { excerpt: excluded.replace('; ', '；') }],
      });
      const result = brochureMatrixToQueryResult(input, matrix, citations, evidenceFor(citations));
      expect(result.table.rows[0].cells.management).toMatchObject({
        value: expect.stringContaining('版本冲突'),
      });
      expect(commercialData(result, 'client').rows[0][1]).toBeNull();
    },
  );

  it.each(['仅适用于低区', '仅限高区', '限特定楼层', 'Applies only to the low zone', 'Low zone only'])(
    'never projects a scoped charge without its separate restriction (%s)', scope => {
      const [original] = brochures;
      const price = /[A-Z]/.test(scope) ? 'Service charge CNY 39/m²/mo. ' : '物业费 39 元/平方米/月。';
      const excerpt = price + scope + '。';
      const citations = [{ ...original, passages: [{ ...original.passages[0], excerpt, chunkSha256: sha(excerpt) }] }];
      const matrix = buildBrochureMatrix(input, citations);
      expect(matrix.buildings[0].clauses[0].summary).toContain(scope);
      const result = brochureMatrixToQueryResult(input, matrix, citations, evidenceFor(citations));
      expect(result.sources.some(source => source.field === 'public_management_charge')).toBe(false);
      expect(commercialData(result, 'client').rows[0][1]).toBeNull();
    },
  );

  it('keeps a scope before a charge even without a section heading', () => {
    const [original] = brochures;
    const excerpt = '仅适用于低区。物业费 39 元/平方米/月。';
    const citations = [{ ...original, passages: [{ ...original.passages[0], sectionLabel: null, excerpt, chunkSha256: sha(excerpt) }] }];
    const matrix = buildBrochureMatrix(input, citations);
    expect(matrix.buildings[0].clauses[0].summary).toContain('仅适用于低区');
    const result = brochureMatrixToQueryResult(input, matrix, citations, evidenceFor(citations));
    expect(commercialData(result, 'client').rows[0][1]).toBeNull();
  });

  it.each([
    ['2-hour minimum', '4-hour minimum', 'conflict'],
    ['min. 2 hours', 'minimum 3 hours', 'conflict'],
    ['2-hour minimum', 'minimum 120 minutes', 'disclosed'],
    ['min. 2 hours', 'minimum 2 hours', 'disclosed'],
    ['2-hour minimum', 'minimum 90 minutes', 'conflict'],
  ])('compares minimum HVAC billing across units and sentence breaks (%s, %s)', (left, right, status) => {
    const citations = brochures.map((citation, i) => {
      const excerpt = 'Weekend after-hours HVAC CNY 450/hr/floor' + (i ? '. ' + right : ', ' + left) + '.';
      return { ...citation, buildingId, passages: [{ ...citation.passages[1], excerpt, chunkSha256: sha(excerpt) }] };
    });
    const cell = buildBrochureMatrix(input, citations).buildings[0].clauses[1];
    expect(cell.status).toBe(status);
    expect(cell.summary).toContain(left);
    expect(cell.summary).toContain(right);
  });

  it('matches qualifiers attached to the correct English subject', () => {
    const [original, alternative] = brochures;
    const excerpts = [
      'Includes HVAC.',
      'Service charge CNY 30/m²/mo, excluding parking, includes HVAC.',
    ];
    const citations = [original, alternative].map((citation, index) => ({
      ...citation, buildingId: original.buildingId, passages: [{ ...citation.passages[0],
        excerpt: excerpts[index], chunkSha256: sha(excerpts[index]) }],
    }));
    const cell = buildBrochureMatrix(input, citations).buildings[0].clauses[0];
    expect(cell.status).toBe('disclosed');
    expect(cell.summary).toContain('Includes HVAC');
  });

  it.each([
    ['delivery', '现状交付，保留前租户的定制隔声装修'],
    ['height', '吊顶净高 2.8 米，局部梁下空间需现场复尺'],
    ['parking', '提供共用预约停车位，分区规则由业主另行确认'],
    ['power', '提供双回路供电，专用实验设备接入须书面确认'],
    ['fitout', '装修押金 5000 元，完工验收后依协议退还'],
    ['security', '配置访客门禁，临时人员须提前登记'],
    ['elevator', '配置高低区电梯，货梯需向物业申请使用'],
  ])('exports authorized %s wording in English internal files only', async (topic, clause) => {
    const [original] = brochures;
    const excerpt = clause + '。';
    const citations = [{
      ...original,
      passages: [{ ...original.passages[0], excerpt, chunkSha256: sha(excerpt), sectionLabel: null, locator: '第 3 页' }],
    }];
    const request = { ...input, topics: [topic] };
    const result = brochureMatrixToQueryResult(request, buildBrochureMatrix(request, citations), citations, evidenceFor(citations));
    expect(result.table.rows[0].cells[topic]).toMatchObject({ value: expect.stringContaining(clause) });
    const internalBook = await readWorkbook(await commercialExcel(result, 'internal', 'English internal brochure', true));
    const clientBook = await readWorkbook(await commercialExcel(result, 'client', 'English client brochure', true));
    const internal = await briefPdfHtml(result, 'English internal brochure', '', undefined, 'internal', true);
    const client = await briefPdfHtml(result, 'English client brochure', '', undefined, 'client', true);
    expect(internalBook.worksheets[0].getCell('B3').text).toContain(clause);
    expect(clientBook.worksheets[0].getCell('B3').text).not.toContain(clause);
    expect(internal.html).toContain(clause);
    expect(client.html).not.toContain(clause);
    if (topic === 'delivery') {
      const chrome = vi.spyOn(printer, 'wysiwygPdf').mockRejectedValueOnce(Error('CHROME_NOT_INSTALLED'));
      try {
        const bytes = await briefPdf(result, 'English internal brochure', '', undefined, 'internal', false, true);
        expect(chrome.mock.calls[0][0]).toContain(clause);
        expect((await PDFDocument.load(bytes)).getPageCount()).toBeGreaterThan(0);
      } finally { chrome.mockRestore(); }
    }
  });

  it.each(['空调另收', '空调另行计费', '不含空调', '不包含空调', '空调除外', '仅限工作日', '空调需另行约定', '空调单独计费',
    'standard HVAC excluded', 'standard HVAC not included', 'standard HVAC charged separately'] as const)(
    'retains the complete billing boundary %s through line and clause separation', boundary => {
      const [original] = brochures;
      const passage = { ...original.passages[0], excerpt: '物业费 39 元/平方米/月；\n' + boundary + '。' };
      const matrix = buildBrochureMatrix(input, [{ ...original, passages: [passage] }]);
      const summary = matrix.buildings[0].clauses[0].summary;
      expect(summary).toContain('物业费 39 元/平方米/月');
      expect(summary).toContain(boundary);
    },
  );

  it('keeps long exclusion text past the old 180-character cutoff', () => {
    const [original] = brochures;
    const excerpt = '物业费 39 元/平方米/月，' + '共同使用区域按业主确认的交付清单管理，'.repeat(14) + '夜间空调需另行约定。';
    const matrix = buildBrochureMatrix(input, [{ ...original, passages: [{ ...original.passages[0], excerpt }] }]);
    expect(matrix.buildings[0].clauses[0].summary).toContain('夜间空调需另行约定');
  });

  it.each([
    ['仅限工作日', 'weekdays only'],
    ['仅限工作日标准时段', 'standard weekday hours only'],
    ['仅限工作日标准时段空调', 'HVAC during standard weekday hours only'],
  ])('exports the complete service charge condition %s without copying arbitrary locator text', (boundary, english) => {
    const [first] = brochures;
    const excerpt = '物业费 35 元/平方米/月，含标准时段空调；' + boundary + '。';
    const citations = [{ ...first, title: first.title + ' · 211', passages: [{
      ...first.passages[0], excerpt, chunkSha256: sha(excerpt), locator: '物业管理 · 行 3 · 211',
    }] }];
    const result = brochureMatrixToQueryResult(input, buildBrochureMatrix(input, citations), citations, evidenceFor(citations));
    const projected = commercialData(result, 'client');
    const terms = projected.rows[0][1];
    expect(terms).toBe('物业费 35 元/平方米/月，含标准时段空调；' + boundary);
    expect(commercialCellText(String(terms), 'management', true)).toContain(english);
    expect(commercialNotes(projected, false).join(' ')).not.toContain('211');
  });

  it('rejects unattested charges, confidential passages, and hidden rent terms in neighboring text', () => {
    const matrix = buildBrochureMatrix(input, brochures);
    for (const evidence of [[], evidenceFor(brochures, 'confidential')]) {
      const result = brochureMatrixToQueryResult(input, matrix, brochures, evidence);
      expect(commercialData(result, 'client').rows[1]).toEqual(['北京银泰中心', null, null]);
    }
    const [first, second] = brochures;
    const corrupted = { ...second, passages: second.passages.map(passage => ({
      ...passage, excerpt: passage.excerpt + '\n业主能接受的最低月租为 211 元。',
    })) };
    const citations = [first, corrupted];
    const result = brochureMatrixToQueryResult(input, buildBrochureMatrix(input, citations), citations, evidenceFor(citations));
    const projected = commercialData(result, 'client');
    expect(projected.rows[1]).toEqual(['北京银泰中心', null, null]);
    expect(JSON.stringify(projected.rows)).not.toContain('211');
  });
});

describe('brochure confidentiality at client export', () => {
  const marked = ['保密', '保密信息', '保密报价', '机密', 'Confidential', 'Secret', '**保 密**', 'Confidential_Brochure.pdf', 'Office_Secret.pdf'];
  const publicExcerpt = '挂牌报价 211 元。';
  it.each(marked)('rejects %s in a title, section, or body before extracting an asking quote', marker => {
    expect(publicBrochureQuotes(publicExcerpt)).toEqual(['211 元']);
    expect(publicBrochureQuotes(publicExcerpt, '报价', '写字楼 · ' + marker)).toEqual([]);
    expect(publicBrochureQuotes(publicExcerpt, marker)).toEqual([]);
    expect(publicBrochureQuotes(marker + '\n' + publicExcerpt, '报价')).toEqual([]);
  });

  it.each(['title', 'section', 'body', 'sibling', 'legacySource'] as const)(
    'keeps a marked %s out of both client export formats and retains unrelated public quotes', async markedAt => {
      const { briefPdfHtml } = await import('./briefPdfHtml');
      const [first, second] = brochures;
      const internal = { ...second.passages[0], sectionLabel: '报价',
        excerpt: publicExcerpt, chunkSha256: sha(publicExcerpt) };
      const publicPassage = { ...first.passages[0], excerpt: '挂牌报价 350 元。', chunkSha256: sha('挂牌报价 350 元。') };
      const legacyMarker = 'Secret';
      const next = {
        ...second, title: markedAt === 'title' ? second.title + ' · 保密报价' : second.title,
        passages: [{ ...internal, sectionLabel: markedAt === 'section' ? '保密' : internal.sectionLabel,
          excerpt: markedAt === 'body' ? 'Confidential\n' + internal.excerpt : internal.excerpt },
        ...(markedAt === 'sibling' ? [{ ...second.passages[1], sectionLabel: '机密' }] : [])],
      };
      const citations = [{ ...first, passages: [publicPassage] }, next];
      const result = brochureMatrixToQueryResult(input, buildBrochureMatrix(input, citations), citations, evidenceFor(citations));
      const source = result.sources.find(item => item.field === 'public_asking_quote' && item.entityId === second.buildingId);
      if (markedAt === 'legacySource') {
        expect(source?.original).toBeTruthy();
        source!.original!.documentId += ' · ' + legacyMarker;
      } else expect(source).toBeUndefined();
      const { html } = await briefPdfHtml(result, '楼书对比', '', undefined, 'client', false);
      const bytes = await commercialExcel(result, 'client', '楼书对比');
      for (const content of [html, await workbookXml(bytes)]) {
        expect(content).toContain('350 元');
        expect(content).not.toMatch(/211\s*元|保密|Confidential|Secret|机密/);
      }
    },
  );
});

it.each([
  ['周末加时空调 450 元/小时/层；最低 2 小时起计。', '最低 2 小时起计', false],
  ['Weekend after-hours HVAC CNY 450/hr/floor; minimum 2 hours.', 'minimum 2 hours', true],
] as const)('retains minimum billing in weekend-only attachments for %s', async (excerpt, minimum, english) => {
  const { briefPdfHtml } = await import('./briefPdfHtml');
  const [original] = brochures;
  const passage = { ...original.passages[1], excerpt, chunkSha256: sha(excerpt) };
  const citations = [{ ...original, passages: [passage] }];
  const result = brochureMatrixToQueryResult(input, buildBrochureMatrix(input, citations), citations, evidenceFor(citations));
  const { html } = await briefPdfHtml(result, '楼书对比', '', undefined, 'client', english, true);
  const bytes = await commercialExcel(result, 'client', '楼书对比', english, true);
  expect(html).toContain(minimum);
  expect(await workbookXml(bytes)).toContain(minimum);
  if (english) expect(html).not.toMatch(/\p{Script=Han}/u);
});
