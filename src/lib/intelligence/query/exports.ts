import { z } from 'zod';
import { readWorkbookBundle } from './workbookBundle';
import { gradeLabel, projectResultTable, restoredResultTableView, type TableFilter } from './tableView';
import { quarterSchema } from './contracts';
import { QUESTION_SUBMARKETS } from './question';
import { Decimal } from './decimal';
import { presentWorkbook } from './workbookPresentation';
import { distributionAnalysisSchema, distributionStatLabels } from './distribution';
import { buildResultChart } from './charts';
import { resultViewSchema, resultSummary, sourceSchema, units } from './presentation';
import type { QueryResult, ResultCell } from './result';
import { resultDigest } from './result';
import { metricLabels, resultMetricColumns, resultMetrics } from './multiMetricView';

const statusLabels = { missing: '未记录', invalid: '无效', conflict: '冲突', unverified: '未核验' };

/** Text only: business numbers (including negative numbers) retain numeric type. */
export function spreadsheetSafeText(value: string): string {
  return /^[\s\p{Cf}]*[=+\-@]/u.test(value) || /^[\t\r\n]/.test(value) ? `'${value}` : value;
}

function cellValue(cell: ResultCell): string | number {
  return cell.kind === 'unknown' ? statusLabels[cell.state] : cell.kind === 'number' ? cell.value.numeric : cell.value;
}

function csvCell(value: string | number): string {
  const safe = typeof value === 'number' ? String(value) : spreadsheetSafeText(value);
  return `"${safe.replace(/"/g, '""')}"`;
}

export function referencedExportSources(result: Pick<QueryResult, 'table' | 'sources'>): QueryResult['sources'] {
  const ids = new Set<string>();
  for (const row of result.table.rows) {
    for (const column of result.table.columns) {
      for (const id of row.cells[column.key].sourceIds) ids.add(id);
    }
  }
  return result.sources.filter(source => ids.has(source.id)).map(source => {
    // Composite raw records can carry sibling fields. The delivered cell
    // already retains its typed value and the source retains its locator.
    const raw = source.rawValue;
    return sourceSchema.parse({ ...source, rawValue: raw !== null && typeof raw === 'object' ? null : raw });
  });
}

/** Authorization and lineage stay in the archive. File metadata describes
 * only the delivered table, using an allowlist rather than nested snapshots. */
const scopeMetadata = z.object({
  inventory: z.enum(['tracked', 'all_authorized']).optional(),
  submarkets: z.array(z.enum(QUESTION_SUBMARKETS)).max(30).optional(),
  from: z.iso.date().optional(), to: z.iso.date().optional(),
  source: z.enum(['live', 'history', 'combined']).optional(),
});
const periodMetadata = z.object({
  period: quarterSchema.nullable().optional(), base: quarterSchema.optional(), current: quarterSchema.optional(),
  start: quarterSchema.optional(), end: quarterSchema.optional(),
});
const snapshotMethod = z.object({
  mode: z.enum(['paired', 'per_period']).optional(),
  metric: z.enum(['rent', 'vacancy', 'totalArea']).optional(),
  metrics: z.array(z.enum(['rent', 'vacancy', 'totalArea'])).max(3).optional(),
  scope: z.unknown().optional(), executedPlan: z.object({ scope: z.unknown() }).optional(),
});
const exportSelection = z.object({
  filters: z.array(z.object({ field: z.string(), operator: z.enum(['eq', 'contains', 'gte', 'lte']),
    value: z.union([z.string().max(160), z.number().finite()]) })).max(10).optional(),
  topN: z.number().int().positive().max(50_000).optional(),
});
const exportDescriptor = z.object({
  selection: exportSelection.optional(),
  lineage: z.array(z.object({ resultId: z.uuid(), parameters: z.record(z.string(), z.unknown()) })).max(20).optional(),
});

const archivedFilters = z.object({
  filters: z.array(z.object({ key: z.string(), value: z.string().max(100),
    operator: z.enum(['eq', 'gte', 'lte']).optional() })).max(10),
});

function exportMetadata(result: Pick<QueryResult, 'table' | 'sources' | 'parameters'>, viewFilters: TableFilter[] = []) {
  const sources = referencedExportSources(result);
  const periods = new Map(sources.flatMap(({ period }) => period ? [[`${period.year}Q${period.quarter}`, period] as const] : []));
  const descriptor = exportDescriptor.safeParse(result.parameters.agentExport).data;
  const rowResultIds = new Set(result.table.rows.flatMap(row => {
    const cell = row.cells.export_result_id;
    return cell?.kind === 'text' ? [cell.value] : [];
  }));
  const snapshots = descriptor?.lineage?.filter(item => rowResultIds.has(item.resultId)
    || descriptor.lineage?.length === 1 && result.table.rows.length > 0)
    ?? [{ parameters: result.parameters, resultId: undefined }];
  const methods = snapshots.map(({ resultId, parameters }) => {
    const method = snapshotMethod.safeParse(parameters).data;
    const period = periodMetadata.safeParse(parameters).data;
    const metrics = method?.metrics ?? (method?.metric ? [method.metric] : []);
    const statistical = result.table.columns.some(column => column.unit !== null);
    const scope = scopeMetadata.safeParse(method?.executedPlan?.scope ?? method?.scope).data;
    return { ...(resultId && rowResultIds.size ? { resultId } : {}), periods: period, scope,
      sampling: statistical ? method?.mode === 'paired' ? '配对样本' : method?.mode === 'per_period' ? '各期样本' : undefined : undefined,
      calculation: statistical ? metrics.flatMap(metric => {
        const delivered = result.table.columns.some(column => metric === 'rent' ? column.unit === 'CNY/m2/month'
          : metric === 'vacancy' ? column.unit === 'ratio' || column.unit === 'percentage_point' : column.unit === 'm2' && /总面积/.test(column.label));
        if (!delivered) return [];
        return [metric === 'rent' ? '净有效租金按有效总面积加权' : metric === 'vacancy'
          ? '空置率为同批有效样本的空置面积合计除以总面积合计' : '季度总面积累加有效面积记录'];
      }) : [],
    };
  });
  const filters: Array<{ key: string; value: string; operator?: string; resultId?: string }> = [
    ...viewFilters,
    ...snapshots.flatMap(({ parameters, resultId }) =>
      (archivedFilters.safeParse(parameters.agentTableView).data?.filters ?? [])
        .map(filter => ({ ...filter, ...(resultId && rowResultIds.size ? { resultId } : {}) }))),
    ...(descriptor?.selection?.filters?.map(({ field, operator, value }) => ({ key: field, operator, value: String(value) })) ?? []),
  ];
  const deliveredFilters = filters.flatMap(filter => {
    const column = result.table.columns.find(column => column.key === filter.key);
    if (!column) return [];
    const operator = filter.operator ?? 'eq';
    const visible = column.unit !== null ? operator !== 'contains' && !!Decimal.parse(filter.value)
      : result.table.rows.some(row => {
        const cell = row.cells[filter.key];
        const owner = row.cells.export_result_id;
        if (filter.resultId && (owner?.kind !== 'text' || owner.value !== filter.resultId)) return false;
        if (cell?.kind !== 'text') return false;
        const value = filter.key === 'grade' ? gradeLabel(cell.value) : cell.value;
        return operator === 'eq' && (value === filter.value || cell.value === filter.value)
          || operator === 'contains' && value.toLocaleLowerCase().includes(filter.value.toLocaleLowerCase());
      });
    return visible ? [{ field: filter.key, operator, value: filter.value, resultId: filter.resultId }] : [];
  });
  const selection = z.object({ kind: z.enum(['filtered', 'selected']) }).safeParse(result.parameters.tableSelection).data;
  const scopeNotes = [
    ...(selection ? [selection.kind === 'filtered' ? '仅导出浏览器当前筛选行。' : '仅导出已选行。'] : []),
    ...(filters.length ? ['仅包含所用结果筛选条件命中的记录。'] : []),
    ...(descriptor?.selection?.topN ? [`取指定排序前 ${descriptor.selection.topN} 条，保留末位并列。`] : []),
  ];
  const limitations = [
    '仅反映获权数据范围。文件按交付行列裁剪，原统计和分母沿用原查询计算。',
    '未记录、无效或冲突的数值不按零处理。',
    ...(methods.some(method => method.sampling === '各期样本') ? ['各期有效样本可能不同，比对时应核对样本构成。'] : []),
    ...(methods.some(method => method.sampling === '配对样本') ? ['配对统计仅计入各期均有效的共同样本。'] : []),
    ...(sources.some(source => source.verification === 'database_only') ? ['部分来源只关联数据库记录，尚未关联核验原件。'] : []),
    ...(sources.some(source => source.verification === 'historical') ? ['历史来源不证明当前仍然有效。'] : []),
    ...(sources.some(source => source.verification === 'unreviewed') ? ['未独立核验的资料须与原件及适用日期对照。'] : []),
    ...(sources.some(source => source.table === 'lease_research_snapshot') ? ['成交面积不等于净吸纳量。未经核验的跨表重叠仍可能存在。'] : []),
  ];
  return { fields: result.table.columns.map(column => column.key), exportedRows: result.table.rows.length,
    periods: [...periods.values()], methods, scopeNotes, filters: deliveredFilters, limitations };
}

/** Return a package: the download layer must deliver both CSV and its manifest. */
export function buildCsvPackage(result: QueryResult) {
  const columns = result.table.columns;
  const agentExport = result.parameters.agentExport !== undefined;
  const metadata = agentExport ? exportMetadata(result) : undefined;
  const rows: (string | number)[][] = [
    ['result_id', 'entity_id', ...columns.flatMap(column => [`${column.label}${column.unit ? ` (${column.unit})` : ''}`, `${column.key}:状态`, `${column.key}:精确值`, `${column.key}:来源`])],
    ...result.table.rows.map(row => [result.resultId, row.entityId, ...columns.flatMap(column => {
      const cell = row.cells[column.key];
      return [cellValue(cell), cell.kind === 'unknown' ? cell.state : 'valid', cell.kind === 'number' ? `${cell.value.exact.numerator}/${cell.value.exact.denominator}` : '', cell.sourceIds.join(';')];
    })]),
  ];
  return {
    resultId: result.resultId,
    csv: '\uFEFF' + rows.map(row => row.map(csvCell).join(',')).join('\r\n') + '\r\n',
    manifest: JSON.stringify({ resultId: result.resultId, digest: resultDigest(result), snapshotId: result.snapshotId, dataVersion: result.dataVersion, parameters: metadata ?? result.parameters, analysis: agentExport ? null : result.analysis, sources: agentExport ? referencedExportSources(result) : result.sources, limitations: metadata?.limitations ?? result.limitations, numericRepresentation: 'numeric为展示近似值；精确值为未舍入分子/分母' }, null, 2),
  };
}

/** Lazy import keeps the existing map/home bundle free from spreadsheet code. */
export async function buildXlsx(result: QueryResult, options: { clientReady?: boolean } = {}): Promise<Uint8Array> {
  const XLSX = await import('xlsx');
  const workbook = XLSX.utils.book_new();
  const clientReady = options.clientReady === true;
  const singleSheet = !clientReady && (result.parameters.agentExport as { singleSheet?: boolean } | undefined)?.singleSheet === true;
  const append = (name: string, rows: (string | number | null)[][]) => {
    if (rows.length > 1048576 || rows.some(row => row.length > 16384)) throw new Error('XLSX_DIMENSION_LIMIT');
    if (rows.some(row => row.some(value => typeof value === 'string' && value.length > 32767))) throw new Error('XLSX_CELL_LIMIT');
    const sheet = XLSX.utils.aoa_to_sheet(rows);
    // AOA strings must remain explicit text even when a source begins with '='.
    for (const [key, cell] of Object.entries(sheet)) {
      if (key.startsWith('!') || !cell || typeof cell !== 'object') continue;
      const typed = cell as { t?: string; f?: string; v?: unknown };
      if (typeof typed.v === 'string') { typed.t = 's'; delete typed.f; }
    }
    const columnCount = rows.reduce((max, row) => Math.max(max, row.length), 0);
    sheet['!cols'] = Array.from({ length: columnCount }, (_, index) => ({
      wch: rows.reduce((width, row) => Math.max(width, Math.min(60,
        Array.from(String(row[index] ?? '')).reduce((sum, c) => sum + (c.charCodeAt(0) > 255 ? 2 : 1), 0))), 14),
    }));
    if (singleSheet && workbook.SheetNames.length) {
      const target = workbook.Sheets[workbook.SheetNames[0]];
      if (XLSX.utils.decode_range(target['!ref']!).e.r + rows.length + 3 > 1048576) throw new Error('XLSX_DIMENSION_LIMIT');
      XLSX.utils.sheet_add_aoa(target, [[], [name], ...rows], { origin: -1 });
      return target;
    }
    XLSX.utils.book_append_sheet(workbook, sheet, name);
    return sheet;
  };
  const metadataRows = (key: string, value: string): string[][] => {
    if (value.length <= 30000) return [[key, value]];
    const count = Math.ceil(value.length / 30000);
    return [[`${key}:parts`, String(count)], ...Array.from({ length: count }, (_, index) => [`${key}:part:${String(index + 1).padStart(6, '0')}`, value.slice(index * 30000, (index + 1) * 30000)])];
  };
  const bundle = readWorkbookBundle(result.parameters);
  if (bundle) {
    const provenance: (string | number | null)[][] = [
      ['工作表', '结果编号', '数据版本', '来源编号', '来源表', '记录编号', '字段', '期别', '核验状态'],
    ];
    const methods: (string | number | null)[][] = [['工作表', '元数据', '值']];
    let hasUnknown = false;
    for (const { name, snapshot } of bundle.sheets) {
      const { table } = projectResultTable(snapshot);
      const sheet = append(name, [
        ['实体编号', ...table.columns.map(column => column.label + (column.unit ? ` (${units[column.unit] ?? column.unit})` : ''))],
        ...table.rows.map(row => [row.entityId, ...table.columns.map(column => {
          const cell = row.cells[column.key];
          hasUnknown ||= cell.kind === 'unknown';
          return cellValue(cell);
        })]),
      ]);
      sheet['!autofilter'] = { ref: XLSX.utils.encode_range({ r: 0, c: 0 }, { r: table.rows.length, c: table.columns.length }) };
      for (const [index, column] of table.columns.entries()) if (column.unit === 'ratio') {
        for (let row = 1; row <= table.rows.length; row++) {
          const cell = sheet[XLSX.utils.encode_cell({ r: row, c: index + 1 })];
          if (cell?.t === 'n') cell.z = '0.00%';
        }
      }
      for (const source of referencedExportSources({ table, sources: snapshot.sources })) provenance.push([
        name, snapshot.resultId, snapshot.dataVersion, source.id, source.table, source.recordId, source.field,
        source.period ? `${source.period.year}Q${source.period.quarter}` : '', source.verification,
      ]);
      for (const [key, value] of [
        ['结果编号', snapshot.resultId], ['数据行数', String(table.rows.length)],
        ['交付范围与口径', JSON.stringify(exportMetadata({ ...snapshot, table }, restoredResultTableView(snapshot).filters))],
      ]) methods.push(...metadataRows(key, value).map(row => [name, ...row]));
    }
    if (hasUnknown) methods.push(['全部', '缺值状态', '未记录：缺少可用记录。无效：未通过指标有效性校验。冲突：候选值不一致。未核验：来源尚未达到核验要求。']);
    append('来源', provenance);
    append('口径与快照', methods);
    return presentWorkbook(new Uint8Array(XLSX.write(workbook, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer));
  }
  const includeEntityId = !clientReady && (!result.parameters.agentExport || !!result.parameters.tableSelection);
  const clientCellValue = (cell: ResultCell | undefined): string | number => {
    if (!cell) return '—';
    if (cell.kind === 'unknown') {
      if (cell.reason === 'disclosure_threshold') return '受控不披露';
      if (cell.reason === 'no_valid_sample') return '无有效样本';
      if (cell.reason === 'no_common_valid_sample') return '无共同有效样本';
      if (cell.state === 'missing') return '—';
    }
    return cellValue(cell);
  };
  const dataSheet = append('数据', [
    [...(includeEntityId ? ['entity_id'] : []), ...result.table.columns.map(column => {
      if (!column.unit) return column.label;
      return clientReady ? `${column.label}（${units[column.unit] ?? column.unit}）` : `${column.label} (${column.unit})`;
    })],
    ...result.table.rows.map(row => [...(includeEntityId ? [row.entityId] : []), ...result.table.columns.map(column => {
      const cell = row.cells[column.key];
      return clientReady ? clientCellValue(cell) : cellValue(cell);
    })]),
  ]);
  dataSheet['!autofilter'] = { ref: XLSX.utils.encode_range({ r: 0, c: 0 },
    { r: result.table.rows.length, c: result.table.columns.length - (includeEntityId ? 0 : 1) }) };
  result.table.columns.forEach((column, index) => {
    const colIndex = index + (includeEntityId ? 1 : 0);
    if (column.unit === 'ratio') {
      result.table.rows.forEach((_, row) => {
        const cell = dataSheet[XLSX.utils.encode_cell({ r: row + 1, c: colIndex })];
        if (cell?.t === 'n') cell.z = clientReady ? '0.0%' : '0.00%';
      });
    } else if (clientReady) {
      result.table.rows.forEach((_, row) => {
        const cell = dataSheet[XLSX.utils.encode_cell({ r: row + 1, c: colIndex })];
        if (cell?.t === 'n') cell.z = Number.isInteger(cell.v) ? '#,##0' : '#,##0.##';
      });
    }
  });
  if (clientReady) {
    const notes: (string | number | null)[][] = [['项目', '说明']];
    const formatQ = (value: unknown) => {
      const parsed = quarterSchema.safeParse(value);
      return parsed.success ? `${parsed.data.year}Q${parsed.data.quarter}` : null;
    };
    const params = result.parameters;
    const scopeObj = (params.scope && typeof params.scope === 'object' ? params.scope : params) as Record<string, unknown>;
    const periodText = (() => {
      if (Array.isArray(params.periods)) {
        const list = params.periods.map(formatQ).filter((item): item is string => Boolean(item));
        if (list.length) return list.join('、');
      }
      const single = formatQ(params.period);
      if (single) return single;
      const start = formatQ(params.start), end = formatQ(params.end);
      if (start && end) return `${start} 至 ${end}`;
      const base = formatQ(params.base), current = formatQ(params.current);
      if (base && current) return `${base} 对比 ${current}`;
      const from = typeof params.from === 'string' ? params.from : typeof scopeObj.from === 'string' ? scopeObj.from : null;
      const to = typeof params.to === 'string' ? params.to : typeof scopeObj.to === 'string' ? scopeObj.to : null;
      if (from && to) return `${from} 至 ${to}`;
      return null;
    })();
    if (periodText) notes.push(['统计期间', periodText]);
    const scopeParts: string[] = [];
    const submarkets = Array.isArray(scopeObj.submarkets) ? scopeObj.submarkets.filter((s): s is string => typeof s === 'string') : [];
    if (submarkets.length) scopeParts.push(`子市场：${submarkets.join('、')}`);
    const grade = typeof scopeObj.grade === 'string' ? gradeLabel(scopeObj.grade) : null;
    if (grade) scopeParts.push(`等级：${grade}`);
    const buildingIds = Array.isArray(scopeObj.buildingIds) ? scopeObj.buildingIds : Array.isArray(params.buildingIds) ? params.buildingIds : [];
    if (buildingIds.length) scopeParts.push(`指定楼宇 ${buildingIds.length} 栋`);
    const sourceMap: Record<string, string> = { live: '实时成交台账', history: '历史成交台账', combined: '合并成交台账', catalog: '供应目录', submitted_quarter: '季度填报' };
    const sourceText = typeof scopeObj.source === 'string' ? sourceMap[scopeObj.source] : typeof params.source === 'string' ? sourceMap[params.source] : null;
    if (sourceText) scopeParts.push(`数据口径：${sourceText}`);
    if (scopeParts.length) notes.push(['统计范围', scopeParts.join('；')]);
    for (const line of result.limitations) notes.push(['口径说明', line]);
    if (notes.length > 1) append('口径说明', notes);
    return presentWorkbook(new Uint8Array(XLSX.write(workbook, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer));
  }
  if (result.operation === 'cross_aggregate') {
    // Reuse the exact axis/cell validator, then copy original typed cells. No
    // regrouping, pivot aggregate, fresh data read or rounded recomputation.
    const view = resultViewSchema.parse(result), metrics = resultMetrics(view);
    for (const [index, metric] of metrics.entries()) {
    const chart = buildResultChart(view, { kind: 'heatmap', ...(metrics.length > 1 ? { metric } : {}) }), grid = chart.grid!;
    const mapped = resultMetricColumns(view, metric);
    for (const [field, name] of [['value', '交叉指标'], ['usedCount', '交叉样本'], ['denominator', '交叉分母']] as const) {
      const column = result.table.columns.find(c => c.key === mapped[field])!;
      const sheet = append(index === 0 ? name : `${metricLabels[metric]}${name}`, [
        ['result_id', result.resultId], ['指标', `${column.label} (${units[column.unit ?? ''] ?? column.unit ?? ''})`],
        ['子市场 / 等级', ...grid.columns.map(c => c.label)],
        ...grid.rows.map((row, i) => [row.label, ...grid.columns.map((_, j) => {
          const cell = result.table.rows[i * grid.columns.length + j].cells[mapped[field]];
          return cell.kind === 'unknown' ? '未知（无有效样本）' : cellValue(cell);
        })]),
      ]);
      if (column.unit === 'ratio') grid.rows.forEach((_, i) => grid.columns.forEach((_, j) => {
        const cell = sheet[XLSX.utils.encode_cell({ r: i + 3, c: j + 1 })];
        if (cell?.t === 'n') cell.z = '0.00%';
      }));
    }
    }
  }
  if (result.operation === 'distribution') {
    const d=distributionAnalysisSchema.parse(result.analysis);
    buildResultChart(resultViewSchema.parse(result),{kind:'histogram'});
    append('分位统计',[['result_id',result.resultId],['统计量',`数值 (${d.unit})`,'精确分子','精确分母'],
      ...(Object.keys(distributionStatLabels) as (keyof typeof distributionStatLabels)[]).map(key=>[distributionStatLabels[key],d.stats?.[key].numeric??'未知',d.stats?.[key].exact.numerator??'',d.stats?.[key].exact.denominator??'']),
      ...(d.p90 === undefined ? [] : [['P90', d.p90?.numeric ?? '未知', d.p90?.exact.numerator ?? '', d.p90?.exact.denominator ?? '']]),
      ['有效样本',d.coverage.valid],['排除样本',d.coverage.total-d.coverage.valid],['算法','Type 7；逐楼等权；1.5×IQR仅标记，不删除异常值'],
    ]);
    append('分箱统计',[['result_id',result.resultId],['区间','下界','上界','包含上界','栋数'],
      ...d.bins.map((b,i)=>[`区间 ${i+1}`,b.lower.numeric,b.upper.numeric,b.upperInclusive?'是':'否',b.count]),
      ['区间定义','左闭右开，最后一箱含上界；精确边界见口径与快照analysis'],
    ]);
    append('分箱成员',[['result_id',result.resultId],['区间','楼宇ID','来源ID'],...d.observations.filter(o=>o.bin!==null).map(o=>[`区间 ${o.bin!+1}`,o.entityId,o.sourceIds.join(';')])]);
  }
  if (result.operation === 'relationship') {
    const summary = resultSummary(resultViewSchema.parse(result));
    append('联合统计', [['result_id', result.resultId], ...summary.map(line => ['统计说明', line]),
      ['公式', 'r = (nΣxy−ΣxΣy) / sqrt((nΣx²−(Σx)²)(nΣy²−(Σy)²))；每栋等权'],
      ['精确计算', '未舍入矩与r²见口径与快照analysis；r为6位小数近似，不作显著性或因果推断。'],
    ]);
  }
  append('精确值与来源', [
    ['entity_id', 'field', 'state', 'numerator', 'denominator', 'source_ids'],
    ...result.table.rows.flatMap(row => result.table.columns.map(column => {
      const cell = row.cells[column.key];
      return [row.entityId, column.key, cell.kind === 'unknown' ? cell.state : 'valid', cell.kind === 'number' ? cell.value.exact.numerator : '', cell.kind === 'number' ? cell.value.exact.denominator : '', cell.sourceIds.join(';')];
    })),
  ]);
  const agentExport = result.parameters.agentExport !== undefined;
  const metadata = agentExport ? exportMetadata(result) : undefined;
  append('来源', [
    ['source_id', 'table', 'record_id', 'field', 'entity_id', 'record_version', 'raw_value', 'unit', 'period', 'verification', 'original', 'recorded_at', 'business_as_of'],
    ...(agentExport ? referencedExportSources(result) : result.sources).map(source => [source.id, source.table, source.recordId, source.field, source.entityId, source.recordVersion, typeof source.rawValue === 'string' ? source.rawValue : JSON.stringify(source.rawValue) ?? '', source.unit, JSON.stringify(source.period), source.verification, JSON.stringify(source.original), source.recordedAt, source.businessAsOf]),
  ]);
  append('口径与快照', [
    ['key', 'value'], ['result_id', result.resultId], ['snapshot_id', result.snapshotId], ['data_version', result.dataVersion],
    ['registry_version', result.registryVersion], ['digest', resultDigest(result)], ...metadataRows('parameters', JSON.stringify(metadata ?? result.parameters)),
    ...metadataRows('analysis', JSON.stringify(agentExport ? null : result.analysis)), ...metadataRows('limitations', (metadata?.limitations ?? result.limitations).join('\n')),
    ['metadata_parts', '超过单元格限制的元数据按 part 序号拼接后解析，不截断。'],
    ['numeric_precision', '数据页为数值型展示近似值；精确值与来源页保留未舍入分子/分母。'],
    ['intended_use', '仅供内部分析；对客成品须另行核验与授权。'],
  ]);
  return presentWorkbook(new Uint8Array(XLSX.write(workbook, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer));
}
