import { describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import * as XLSX from 'xlsx';
import JSZip from 'jszip';
import { buildLeaseResult } from '../lease/research';
import { combineMetricResults } from '../query/multiMetric';
import { resultMetrics } from '../query/multiMetricView';
import { buildListResult, buildAggregateResult, buildCompareResult } from '../query/result';
import { fixture, nameSource, source } from '../query/__tests__/fixtures';
import { resolveNumericFact } from '../query/facts';
import { parseAgentToolArguments } from './toolRegistry';
import { AuthorizedResultWorkset, type WorksetOwner } from './resultWorkset';
import { exportAuthorizedTable, prepareExportResult } from './exportTableTool';
import { buildResultArtifact } from '../query/artifacts';

const owner: WorksetOwner = { requestId: randomUUID(), actorId: randomUUID(),
  effectiveUserId: randomUUID(), sessionId: randomUUID(), policyVersion: 'test', permissionRevision: 'r1' };
const plan = { operation: 'list', fields: ['height', 'netEffectiveRent', 'totalArea'],
  scope: { inventory: 'tracked', submarkets: ['CBD'] }, period: { year: 2026, quarter: 3 } };
function fullResult(quarter = 3, catalog = false) {
  const original = fixture({ year: 2026, quarter });
  const snap = { ...original, period: catalog ? null : original.period };
  const fields = catalog ? ['height'] as const : ['height', 'netEffectiveRent', 'totalArea'] as const;
  const rows = Array.from({ length: 137 }, (_, i) => {
    const id = randomUUID(), name = i === 0 ? '=恶意公式("中文")' : `北京合成楼宇${i}`;
    return { id, name, nameSource: nameSource(id, name),
      dimensions: { submarket: { value: 'CBD', source: { ...nameSource(id, 'CBD'), id: 'market/' + id, field: 'submarket' } } },
      facts: Object.fromEntries(fields.map(f => {
        return [f, resolveNumericFact(f, id, [source(id, f, 1000 + i, f === 'height' ? null : snap.period)], f === 'height' ? null : snap.period)];
      })) };
  });
  const result = buildListResult({ ...snap, rows, expectedCount: rows.length }, [...fields]);
  return { ...result, parameters: { ...result.parameters, executedPlan: { ...plan, fields, period: snap.period } } };
}
async function fileFor(result: ReturnType<typeof prepareExportResult>, format: 'xlsx' | 'csv_zip' = 'xlsx') {
  const file = await buildResultArtifact(result, { requestId: owner.requestId, resultId: result.resultId, action: 'export', format });
  if (file.type !== 'download') throw Error();
  return file;
}

describe('authorized Agent table exports read real final XLSX/CSV bytes', () => {
  it('inherits a view applied earlier in the same request before applying explicit export filters', async () => {
    const base = fullResult(), workset = new AuthorizedResultWorkset(owner);
    workset.register(base, owner);
    workset.applyView(base.resultId, { version: 'result-table-view/1',
      filters: [{ key: 'height', operator: 'gte', value: '1135' }], sort: { key: 'height', direction: 'desc' }, page: 1 }, owner);
    const out = await exportAuthorizedTable(workset, owner, { resultIds: [base.resultId], format: 'xlsx',
      filters: [{ field: 'height', operator: 'lte', value: 1135 }] }, ['export:internal']);
    const book = XLSX.read((await fileFor(out.result)).bytes, { type: 'array' });
    const rows = XLSX.utils.sheet_to_json(book.Sheets['数据'], { header: 1 });
    expect(rows).toHaveLength(2); expect(rows[1]).toContain(1135);
    expect(base.table.rows).toHaveLength(137);
  });
  it('exports all 137 Chinese rows, numeric types, source dates, widths and filter rather than a preview/page', async () => {
    const base = fullResult(), workset = new AuthorizedResultWorkset(owner);
    workset.register(base, owner);
    const out = await exportAuthorizedTable(workset, owner, { resultIds: [base.resultId], format: 'xlsx' }, ['export:internal']);
    expect(JSON.parse(out.content)).toMatchObject({ state: 'server_generated', exportedRows: 137, bytes: expect.any(Number) });
    const book = XLSX.read((await fileFor(out.result)).bytes, { type: 'array', cellStyles: true });
    const rows = XLSX.utils.sheet_to_json(book.Sheets['数据'], { header: 1 });
    expect(rows).toHaveLength(138);
    expect(book.Sheets['数据'].A2).toMatchObject({ t: 's', v: '=恶意公式("中文")' });
    expect(book.Sheets['数据'].A2.f).toBeUndefined();
    expect(book.Sheets['数据'].D2).toMatchObject({ t: 'n', v: 1000 });
    expect(book.Sheets['数据']['!autofilter']?.ref).toBe('A1:F138');
    expect(book.Sheets['数据']['!cols']?.[0].wch).toBeGreaterThan(14);
    expect(JSON.stringify(XLSX.utils.sheet_to_json(book.Sheets['来源'], { header: 1 }))).toContain('2026-10-01T00:00:00Z');
    expect(JSON.stringify(XLSX.utils.sheet_to_json(book.Sheets['口径与快照'], { header: 1 }))).toContain('exportedRows');
  });

  it('sorts Top 10 rent / Top 20 height and applies combined filters before selecting four requested columns', async () => {
    const base = fullResult();
    for (const [field, topN] of [['netEffectiveRent', 10], ['height', 20]] as const) {
      const result = prepareExportResult([base], { resultIds: [base.resultId], format: 'xlsx',
        sort: { field, direction: 'desc' }, topN });
      const book = XLSX.read((await fileFor(result)).bytes, { type: 'array' });
      const rows = XLSX.utils.sheet_to_json<(string | number)[]>(book.Sheets['数据'], { header: 1 });
      expect(rows).toHaveLength(topN + 1);
      expect(result.table.rows[0].cells[field]).toMatchObject({ value: { numeric: 1136 } });
      expect(result.table.rows.at(-1)?.cells[field]).toMatchObject({ value: { numeric: 1137 - topN } });
    }
    const result = prepareExportResult([base], { resultIds: [base.resultId], format: 'xlsx',
      fields: ['name', 'submarket', 'netEffectiveRent', 'totalArea'], singleSheet: true,
      filters: [{ field: 'submarket', operator: 'eq', value: 'CBD' }, { field: 'height', operator: 'gte', value: '1100' }] });
    const book = XLSX.read((await fileFor(result)).bytes, { type: 'array' });
    expect(book.SheetNames).toEqual(['数据']);
    const rows = XLSX.utils.sheet_to_json<(string | number)[]>(book.Sheets['数据'], { header: 1 });
    expect(rows[0]).toEqual(['楼宇', '子市场', '净有效租金 (CNY/m2/month)', '季度总面积 (m2)']);
    expect(result.table.rows).toHaveLength(37);
    expect(book.Sheets['数据']['!autofilter']?.ref).toBe('A1:D38');
    expect(rows.flat()).toContain('来源');
    expect(rows.flat()).toContain('口径与快照');
  });

  it('round-trips UTF-8 CSV and manifest, neutralizing formulas while keeping legitimate negative numbers numeric', async () => {
    const base = fullResult(), first = base.table.rows[0];
    const modified = { ...base, table: { ...base.table, rows: [{ ...first, cells: { ...first.cells,
      height: { kind: 'number' as const, value: { numeric: -12.5, exact: { numerator: '-25', denominator: '2' } }, sourceIds: first.cells.height.sourceIds } } }, ...base.table.rows.slice(1)] } };
    const result = prepareExportResult([modified], { resultIds: [base.resultId], format: 'csv_zip' });
    const zip = await JSZip.loadAsync((await fileFor(result, 'csv_zip')).bytes);
    const bytes = await zip.file('data.csv')!.async('uint8array');
    expect([...bytes.slice(0, 3)]).toEqual([239, 187, 191]);
    const text = new TextDecoder().decode(bytes);
    expect(text).toContain("'=恶意公式");
    const book = XLSX.read(text, { type: 'string', raw: true });
    const rows = XLSX.utils.sheet_to_json<(string | number)[]>(book.Sheets[book.SheetNames[0]], { header: 1 });
    expect(rows).toHaveLength(138);
    expect(rows[1].slice(14, 17)).toEqual(['-12.5', 'valid', "'-25/2"]);
    const manifest = JSON.parse(await zip.file('manifest.json')!.async('string'));
    expect(manifest.sources).toEqual(result.sources.filter(source =>
      result.table.rows.some(row => Object.values(row.cells).some(cell => cell.sourceIds.includes(source.id)))));
    expect(manifest.parameters.exportedRows).toBe(137);
  });

  it.each(['xlsx', 'csv_zip'] as const)('delivers only B 座名称 and its provenance in %s', async format => {
    const base = fullResult();
    const [a, b] = base.table.rows.slice(1, 3);
    const rows = [a, b].map((row, index) => ({ ...row, cells: { ...row.cells,
      name: { kind: 'text' as const, value: index ? 'B 座名称' : 'A 座限定名称', sourceIds: row.cells.name.sourceIds },
    } }));
    const sources = base.sources.filter(item => [a.entityId, b.entityId].includes(item.entityId)).map(item => ({ ...item,
      rawValue: item.field === 'name'
        ? item.entityId === b.entityId ? { name: 'B 座名称', siblingField: '隐藏租金原值998716' } : 'A 座限定名称'
        : '隐藏租金原值998716',
    }));
    const original = { ...base, table: { ...base.table, rows }, sources,
      parameters: { ...base.parameters, nestedSources: { sources }, scope: { sources } } };
    const derived = prepareExportResult([original], { resultIds: [base.resultId], format, fields: ['name'],
      filters: [{ field: 'height', operator: 'gte', value: '1001' }], sort: { field: 'height', direction: 'desc' }, topN: 1 });
    expect(derived.sources).toEqual(sources);
    expect(JSON.stringify(derived.parameters)).toContain('A 座限定名称');
    const file = await fileFor(derived, format);
    let content: string;
    if (format === 'xlsx') {
      const book = XLSX.read(file.bytes, { type: 'array' });
      content = JSON.stringify(book.SheetNames.map(name => XLSX.utils.sheet_to_json(book.Sheets[name], { header: 1 })));
      expect(XLSX.utils.sheet_to_json(book.Sheets['来源'], { header: 1 })).toHaveLength(2);
    } else {
      const zip = await JSZip.loadAsync(file.bytes);
      const manifest = await zip.file('manifest.json')!.async('string');
      expect(JSON.parse(manifest).sources).toEqual(sources.filter(item => rows[1].cells.name.sourceIds.includes(item.id))
        .map(item => ({ ...item, rawValue: null })));
      content = manifest + await zip.file('data.csv')!.async('string');
    }
    expect(content).toContain('B 座名称');
    expect(content).not.toContain('A 座限定名称');
    expect(content).not.toContain('隐藏租金原值998716');
    expect(content).not.toContain(a.entityId);
    expect(content).not.toContain('height');
    expect(content).toContain('仅包含所用结果筛选条件命中的记录');
    expect(content).toContain('保留末位并列');
  });

  it.each([['xlsx', 'paired', '配对样本'], ['csv_zip', 'per_period', '各期样本']] as const)
    ('preserves the verified comparison method in %s while projecting delivered fields only', async (format, mode, label) => {
      const base = { year: 2026, quarter: 2 }, current = { year: 2026, quarter: 3 };
      const raw = buildCompareResult(fixture(base), fixture(current), 'rent', mode);
      const result = { ...raw, parameters: { ...raw.parameters, executedPlan: { operation: 'compare', base, current, metric: 'rent', mode,
        scope: { inventory: 'tracked', submarkets: ['CBD'], buildingIds: [randomUUID()] } }, nested: { raw: '禁止交付的未选字段' } } };
      const derived = prepareExportResult([result], { resultIds: [result.resultId], format, fields: ['current'],
        filters: [{ field: 'current', operator: 'gte', value: 100 }] });
      const file = await fileFor(derived, format);
      const content = format === 'xlsx'
        ? JSON.stringify(XLSX.utils.sheet_to_json(XLSX.read(file.bytes, { type: 'array' }).Sheets['口径与快照'], { header: 1 }))
        : await (await JSZip.loadAsync(file.bytes)).file('manifest.json')!.async('string');
      expect(content).toContain(label);
      expect(content).toContain('净有效租金按有效总面积加权');
      expect(content).toContain('CBD');
      expect(content).toContain('原统计和分母沿用原查询计算');
      expect(content).toContain('gte');
      expect(content).not.toContain('buildingIds');
      expect(content).not.toContain('禁止交付的未选字段');
    });

  it('merges multi-quarter compatible results with original lineage without inventing values', async () => {
    const a = fullResult(2), b = fullResult(3);
    const out = prepareExportResult([a, b], { resultIds: [a.resultId, b.resultId], format: 'xlsx' });
    expect(out.table.rows).toHaveLength(274);
    const book = XLSX.read((await fileFor(out)).bytes, { type: 'array' });
    const rows = XLSX.utils.sheet_to_json<(string | number)[]>(book.Sheets['数据'], { header: 1 });
    expect(rows[1][0]).toBe(a.resultId); expect(rows[138][0]).toBe(b.resultId);
    expect(rows[1][1]).toContain('"quarter":2'); expect(rows[138][1]).toContain('"quarter":3');
    expect(out.parameters.exportPlans).toHaveLength(2);
    expect(rows).toHaveLength(275);
  });

  it('limits provenance and nested metadata independently for each heterogeneous worksheet', async () => {
    const catalog = fullResult(3, true);
    const quarter = fullResult(3);
    const workset = new AuthorizedResultWorkset(owner);
    for (const snapshot of [catalog, quarter]) {
      workset.register({ ...snapshot, parameters: { ...snapshot.parameters, nested: { sources: snapshot.sources } } }, owner);
      workset.applyView(snapshot.resultId, { version: 'result-table-view/1',
        filters: [{ key: 'height', operator: 'gte', value: '1136' }], page: 1 }, owner);
    }
    const exported = await exportAuthorizedTable(workset, owner, { resultIds: [catalog.resultId, quarter.resultId],
      format: 'xlsx', separateSheets: true }, ['export:internal']);
    const book = XLSX.read((await fileFor(exported.result)).bytes, { type: 'array' });
    const sheets = JSON.stringify(book.SheetNames.map(name => XLSX.utils.sheet_to_json(book.Sheets[name], { header: 1 })));
    expect(sheets).toContain('北京合成楼宇136');
    expect(sheets).not.toContain('北京合成楼宇135');
    expect(sheets).not.toContain(catalog.table.rows[135].entityId);
    expect(sheets).not.toContain(quarter.table.rows[135].entityId);
  });

  it('round-trips heterogeneous Excel status labels and a numeric zero', async () => {
    const catalog = fullResult(3, true), snapshot = fixture();
    const zero = resolveNumericFact('vacantArea', 'E', [source('E', 'vacantArea', 0)], snapshot.period);
    const raw = buildListResult({ ...snapshot, expectedCount: 5, rows: [...snapshot.rows,
      { id: 'E', name: 'E座', nameSource: nameSource('E', 'E座'), facts: { vacantArea: zero } }] }, ['vacantArea']);
    const quarter = { ...raw, parameters: { ...raw.parameters, executedPlan: { ...plan, fields: ['vacantArea'] } } };
    const states = ['missing', 'invalid', 'conflict', 'unverified'] as const;
    const rows = quarter.table.rows.map((row, index) => {
      const state = states[index];
      return state ? { ...row, cells: { ...row.cells,
        vacantArea: { kind: 'unknown' as const, state, reason: 'fixture', sourceIds: row.cells.vacantArea.sourceIds } } } : row;
    });
    const result = prepareExportResult([catalog, { ...quarter, table: { ...quarter.table, rows } }],
      { resultIds: [catalog.resultId, quarter.resultId], format: 'xlsx', separateSheets: true });
    const workbook = XLSX.read((await fileFor(result)).bytes, { type: 'array' });
    const sheet = workbook.Sheets[workbook.SheetNames[1]];
    const values = XLSX.utils.sheet_to_json<(string | number)[]>(sheet, { header: 1 });
    const column = values[0].findIndex(label => String(label).startsWith('季度空置面积'));
    expect(values.slice(1).map(row => row[column])).toEqual([undefined, undefined, undefined, undefined, 0]);
    expect([1, 2, 3, 4].map(r => sheet[XLSX.utils.encode_cell({ r, c: column })].c?.[0].t))
      .toEqual(['未记录', '无效', '冲突', '未核验']);
    expect(sheet[XLSX.utils.encode_cell({ r: 5, c: column })]).toMatchObject({ t: 'n', v: 0 });
    const methods = XLSX.utils.sheet_to_json(workbook.Sheets['口径与快照'], { header: 1 });
    expect(methods).toContainEqual(['全部', '缺值状态', expect.stringContaining('冲突：候选值不一致')]);
  });

  it('exports heterogeneous catalog, official statistic and transaction sheets in one verified workbook', async () => {
    const catalog = fullResult(3, true);
    const aggregate = buildAggregateResult(fixture(), 'rent');
    const quarter = { ...aggregate, parameters: { ...aggregate.parameters,
      executedPlan: { operation: 'aggregate', scope: plan.scope, period: plan.period, metric: 'rent' } } };
    const transaction = { source: 'live' as const, fingerprint: 'a'.repeat(64), buildingId: null,
      building: '=HYPERLINK("unsafe")', alias: null, match: 'unmapped' as const, submarket: 'CBD', industry: '金融',
      start: '2026-02-01', end: '2026-02-01', precision: 'date' as const, quality: 'SYNTHETIC', financials: {} };
    const lease = buildLeaseResult({ allowed: true, version: 'lease-research/1', permission_revision: 'b'.repeat(64),
      sources: ['live'], details: true, financials: false, export: true, minGroupSize: 3, links: [],
      rows: ['2300', '0', null].map(area => ({ ...transaction, id: 'live:' + randomUUID(), area })),
    }, { source: 'live', from: '2026-01-01', to: '2026-06-30', mode: 'details', sort: 'area' });
    const workset = new AuthorizedResultWorkset(owner);
    const snapshots = [catalog, quarter, lease];
    snapshots.forEach(snapshot => workset.register(snapshot, owner));
    const args = { resultIds: snapshots.map(result => result.resultId), format: 'xlsx' };
    const exported = await exportAuthorizedTable(workset, owner, args, ['export:internal']);
    const bytes = (await fileFor(exported.result)).bytes;
    const zip = await JSZip.loadAsync(bytes);
    const readXml = async (file: string) => new DOMParser().parseFromString(await zip.file(file)!.async('string'), 'application/xml');
    const workbook = await readXml('xl/workbook.xml');
    expect([...workbook.getElementsByTagName('sheet')].slice(0, 3).map(sheet => sheet.getAttribute('name')))
      .toEqual(['楼宇参数', '季度指标', '成交明细']);
    for (const [index, snapshot] of snapshots.entries()) {
      const worksheet = await readXml(`xl/worksheets/sheet${index + 1}.xml`);
      expect(worksheet.getElementsByTagName('row')).toHaveLength(snapshot.table.rows.length + 1);
      expect(worksheet.getElementsByTagName('f')).toHaveLength(0);
    }
    const details = XLSX.read(bytes, { type: 'array' });
    const detailRows = XLSX.utils.sheet_to_json<(string | number)[]>(details.Sheets['成交明细'], { header: 1 });
    const areaColumn = detailRows[0].findIndex(label => String(label).startsWith('成交面积'));
    expect(detailRows.slice(1).map(row => row[areaColumn])).toEqual([2300, 0, undefined]);
    expect(JSON.stringify(XLSX.utils.sheet_to_json(details.Sheets['来源'], { header: 1 }))).toContain(lease.resultId);
    await expect(exportAuthorizedTable(workset, owner, args, ['query:catalog'])).rejects.toThrow('AGENT_EXPORT_DENIED');
    expect(() => prepareExportResult(snapshots, { ...args, filters: [{ field: 'area', operator: 'gte', value: 500 }] }))
      .toThrow('AGENT_EXPORT_INCOMPATIBLE_COLUMNS');
  });

  it('respects separate sheets for same-column snapshots only when explicitly requested', async () => {
    const first = fullResult(3, true), second = fullResult(2, true);
    const selection = { resultIds: [first.resultId, second.resultId], format: 'xlsx' };
    const merged = prepareExportResult([first, second], selection);
    expect(merged.parameters.agentWorkbook).toBeUndefined();
    const separate = prepareExportResult([first, second], { ...selection, separateSheets: true });
    const book = XLSX.read((await fileFor(separate)).bytes, { type: 'array' });
    const sheetNames = book.SheetNames.slice(0, 2);
    expect(sheetNames).toEqual(['楼宇参数', '楼宇参数 2']);
    expect(sheetNames.map(name => XLSX.utils.sheet_to_json(book.Sheets[name], { header: 1 }).length))
      .toEqual([first.table.rows.length + 1, second.table.rows.length + 1]);
    expect(() => prepareExportResult([first, second], { ...selection, singleSheet: true, separateSheets: true }))
      .toThrow('AGENT_EXPORT_INCOMPATIBLE_COLUMNS');
  });

  it('exports combined metric summaries without retaining incompatible renderer metadata or stale research findings', async () => {
    const combined = combineMetricResults(['rent', 'vacancy'].map(metric => ({ metric: metric as 'rent' | 'vacancy',
      result: buildAggregateResult(fixture(), metric as 'rent' | 'vacancy') })));
    const base = { ...combined, parameters: { ...combined.parameters,
      executedPlan: { operation: 'aggregate', scope: plan.scope, metric: 'rent', metrics: ['rent', 'vacancy'], period: plan.period },
      researchAnalysis: { stale: true } } };
    const result = prepareExportResult([base], { resultIds: [base.resultId], format: 'xlsx' });
    expect(resultMetrics(result)).toEqual([]);
    expect(result.parameters.researchAnalysis).toBeUndefined();
    const book = XLSX.read((await fileFor(result)).bytes, { type: 'array' });
    expect(book.Sheets['数据'].A2).toMatchObject({ t: 'n', v: 170 });
    expect(book.Sheets['数据'].E2).toMatchObject({ t: 'n', v: .175 });
    expect(JSON.stringify(result.parameters.agentExport)).toContain('multi-metric/1');
  });

  it('refuses missing export qualification, foreign owner, invented columns/data/paths and oversized exports', async () => {
    const base = fullResult(), workset = new AuthorizedResultWorkset(owner);
    workset.register(base, owner);
    const args = { resultIds: [base.resultId], format: 'xlsx' };
    await expect(exportAuthorizedTable(workset, owner, args, ['query:catalog'])).rejects.toThrow('AGENT_EXPORT_DENIED');
    for (const foreign of [{ actorId: randomUUID() }, { permissionRevision: 'revoked' }, { sessionId: randomUUID() }])
      await expect(exportAuthorizedTable(workset, { ...owner, ...foreign }, args, ['export:internal'])).rejects.toThrow('QUERY_DENIED');
    await expect(exportAuthorizedTable(workset, owner, { ...args, resultIds: [randomUUID()] }, ['export:internal'])).rejects.toThrow('AGENT_RESULT_NOT_FOUND');
    for (const input of [{ ...args, path: '/tmp/x' }, { ...args, values: [9] }, { ...args, sql: 'select *' }, { ...args, source: 'https://x' }])
      expect(() => parseAgentToolArguments('export_table', input)).toThrow();
    expect(() => prepareExportResult([base], { ...args, fields: ['private_phone'] })).toThrow('AGENT_FIELD_NOT_AVAILABLE');
    const huge = { ...base, table: { ...base.table, rows: Array.from({ length: 50001 }, () => base.table.rows[0]) } };
    expect(() => prepareExportResult([huge], args)).toThrow('AGENT_WORKSET_LIMIT');
    expect(() => prepareExportResult([base, base], { ...args, resultIds: [base.resultId, base.resultId] })).toThrow();
  });
});
