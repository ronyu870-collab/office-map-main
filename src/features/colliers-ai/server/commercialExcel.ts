import 'server-only';
import type { QueryResult } from '@/src/lib/business-core';
import { addSheet, createWorkbook, formats, safeDivideFormula, safeSumFormula, workbookBytes, writeFormulaCell } from '@/src/lib/excel';
import { hasRestrictedClientCopy, isRestrictedClientRecord, sanitizeForClientEdition, stripRestrictedSentences } from '@/src/lib/shared-intelligence/delivery/desensitization';
import type { SourceRef } from '@/src/lib/intelligence/query/contracts';
import { formatUnitLabel } from '../client/types';
import { ColliersError } from './errors';

export type Edition = 'client' | 'internal';
const privateText = /佣金|租户名单|租户名称|内部|restricted tenant|tenant (?:names?|list|details?)|confidential|internal only|sha-?256|(?:^|\s)[0-9a-f]{64}\b/i;

export function deliverable(text: string, edition: Edition) {
  return edition === 'internal' || (!privateText.test(text) && !hasRestrictedClientCopy(text));
}

export function clientText(text: string) {
  return stripRestrictedSentences(text, sentence => !deliverable(sentence, 'client'));
}

// These keys are the rendered business fields, not the evidence or model input.
const clientColumns = new Set([
  'name', 'submarket', 'grade', 'period', 'group', 'count', 'area', 'areaValidCount', 'value', 'usedCount', 'availableCount',
  'coverage', 'denominator', 'ask', 'rent', 'vacancy', 'netEffectiveRent', 'totalArea', 'vacantArea', 'height', 'floors', 'parking',
  'base', 'current', 'difference', 'change', 'baseUsedCount', 'currentUsedCount', 'baseDenominator', 'currentDenominator', 'bin', 'outlier', 'joint', 'rentChange', 'vacancyChange',
  'faceMonthlyRent', 'managementFee', 'rentFreeMonths', 'fitoutMonths', 'faceDailyRent', 'paidRent', 'totalManagementFee',
  'fitoutNet', 'deltaVsFirst', 'nextFreeMonthSaving', 'monthlyAvgOutlay', 'rentFreeSaving', 'effectiveDiscount', 'totalTermCost',
]);
const brochureFields = new Set(['hvac', 'height', 'management', 'delivery', 'parking', 'power', 'fitout', 'security', 'elevator']);
const metricField = /^(?:rent|vacancy|totalArea)_/;
const marketFields = /^(?:20\d{2}-?Q[1-4])\/(?:rent|vacancy|totalArea)$/;
const approvedSourceFields = new Map<string, ReadonlySet<string>>([
  ['buildings', new Set(['name', 'submarket', 'grade', 'location_lng', 'location_lat'])],
  ['building_metrics', new Set(['net_effective_rent', 'total_area', 'vacant_area'])],
  ['building_brochure_data', new Set(['building_height', 'building_floors', 'parking_total'])],
  ['lease_research_snapshot', new Set(['authorized_projection'])],
  ['lease_economics_input', new Set(['label', 'monthlyRentPerSqm', 'dailyRentPerSqm', 'terms'])],
]);

function approvedSource(source: SourceRef, result: QueryResult) {
  if (isRestrictedClientRecord(source) || isRestrictedClientRecord(source.rawValue && typeof source.rawValue === 'object'
    ? source.rawValue as Record<string, unknown> : {}) || !deliverable(source.field, 'client')) return false;
  if (result.table.id === 'compare_brochure_clauses' && source.table === 'building_sales_materials') {
    return brochureFields.has(source.field);
  }
  if (source.table === 'lease_research_snapshot' &&
    (result.parameters.scope as Record<string, unknown> | undefined)?.source !== 'live') return false;
  return approvedSourceFields.get(source.table)?.has(source.field) === true;
}

export function commercialData(result: QueryResult, edition: Edition) {
  const { table, parameters } = result;
  const client = edition === 'client';
  const columns = table.columns.filter(col => col.key && col.label && (!client ||
    ((clientColumns.has(col.key) || clientColumns.has(col.key.replace(metricField, '')) || marketFields.test(col.key) ||
      table.id === 'compare_brochure_clauses' && brochureFields.has(col.key)) &&
      sanitizeForClientEdition(col) !== null && deliverable(col.label, edition) && deliverable(col.unit ?? '', edition))));
  if (!columns.length) throw new ColliersError(client ? 'FORBIDDEN' : 'NO_DATA');
  const allowedSources = new Set<string>();
  // Mixed source text may only justify its own sanitized text cell, never a numeric value or a raw chart.
  const mixedSources = new Map<string, string>();
  if (client) for (const source of result.sources) {
    if (!approvedSource(source, result)) continue;
    const raw = source.rawValue;
    if (typeof raw === 'string' && hasRestrictedClientCopy(raw)) {
      if (clientText(raw)) mixedSources.set(source.id, raw);
    } else allowedSources.add(source.id);
  }
  const rows = table.rows.flatMap(row => {
    const { cells, ...metadata } = row;
    if (!cells || (client && (isRestrictedClientRecord(metadata) || Object.values(metadata).some(value =>
      typeof value === 'string' && hasRestrictedClientCopy(value))))) return [];
    const values: (string | number | null)[] = [];
    for (const { key } of columns) {
      const cell = cells[key];
      if (client && cell && (isRestrictedClientRecord(cell) || cell.sourceIds.some(id =>
        !allowedSources.has(id) && !(cell.kind === 'text' && mixedSources.get(id) === cell.value)))) return [];
      if (cell?.kind === 'text') {
        if (typeof cell.value !== 'string') return [];
        const text = client ? clientText(cell.value) : cell.value;
        if (client && !text.trim() && (key === 'name' || key === 'group' || key === 'bin')) return [];
        values.push(text || null);
      } else {
        values.push(cell?.kind === 'number' && Number.isFinite(cell.value?.numeric) ? cell.value.numeric : null);
      }
    }
    return client && values.every(value => value === null) ? [] : [values];
  });
  const scope = parameters.scope && typeof parameters.scope === 'object' ? parameters.scope as Record<string, unknown> : parameters;
  const periods = [parameters.period, parameters.start, parameters.end, parameters.base, parameters.current,
    ...(Array.isArray(parameters.periods) ? parameters.periods : [])].flatMap(p =>
    p && typeof p === 'object' && 'year' in p && 'quarter' in p && /^\d{4}Q[1-4]$/.test(p.year + 'Q' + p.quarter)
      ? [p.year + 'Q' + p.quarter] : []);
  const markets = Array.isArray(scope.submarkets) ? scope.submarkets : [];
  const coverage = parameters.coverageByMetric as Record<string, { formalBuildings?: unknown; catalogBuildings?: unknown }> | undefined;
  const counts = client && coverage ? Object.entries({ rent: '租金', vacancy: '空置率', totalArea: '总面积' }).flatMap(([metric, label]) => {
    const { formalBuildings, catalogBuildings } = coverage[metric] ?? {};
    return typeof formalBuildings === 'number' && typeof catalogBuildings === 'number'
      && Number.isSafeInteger(formalBuildings) && Number.isSafeInteger(catalogBuildings)
      && formalBuildings >= 0 && formalBuildings <= catalogBuildings ? [label + '正式样本 ' + formalBuildings + ' / ' + catalogBuildings + ' 栋'] : [];
  }) : [];
  const notes = [...new Set([...periods, ...markets, ...counts, ...(client ? [] : result.limitations)]
    .map(v => client && typeof v === 'string' ? clientText(v) : v).filter((v): v is string =>
    typeof v === 'string' && !!v.trim() && deliverable(v, edition) && !/(?:证据|来源)(?:编号|标识)|数据库|快照|哈希|sha-?256/i.test(v)))];
  return { columns, rows, notes, allowedSources };
}

export async function commercialExcel(result: QueryResult, edition: Edition = 'client', title = '核心对比与汇总') {
  const { columns, rows, notes } = commercialData(result, edition);
  const book = createWorkbook();
  const labels = columns.map(({ label, unit }) => label + (unit ? '（' + formatUnitLabel(unit) + '）' : ''));
  const style = columns.map(({ unit }, i) => unit === 'ratio' ? formats.precisePercent
    : /CNY|元|RMB|USD/i.test(unit ?? '') ? formats.currency
    : rows.some(row => typeof row[i] === 'number' && !Number.isInteger(row[i])) ? '#,##0.####' : formats.integer);
  const heading = edition === 'client' ? clientText(title) : title;
  const sheet = addSheet(book, '数据', [[heading ? 'Colliers   /   ' + heading : 'Colliers'], labels, ...rows], {
    headerRow: 2, freezeRows: 2, roles: { 1: 'title' }, autoFilter: true,
    formats: Object.fromEntries(style.map((format, i) => [i + 1, format])),
  });
  if (columns.length > 1) sheet.mergeCells(1, 1, 1, columns.length);
  else sheet.getColumn(1).width = Math.max(42, sheet.getColumn(1).width ?? 0);
  const metrics = columns.flatMap((col, i) => {
    const values = rows.map(row => row[i]).filter((v): v is number => typeof v === 'number');
    if (!values.length) return [];
    const letter = sheet.getColumn(i + 1).letter;
    return [{ label: labels[i], range: "'数据'!" + letter + '3:' + letter + (rows.length + 2),
      count: values.length, sum: values.reduce((a, b) => a + b, 0), format: style[i] }];
  });
  const noteStart = metrics.length + 3;
  const summary = addSheet(book, '口径说明', [
    ['核心对比与汇总'], ['指标', '有效样本', '样本均值'], ...metrics.map(m => [m.label, null, null]),
    ['明细与参数'], ...notes.map(note => [note]),
  ], { headerRow: 2, widths: [42, 20, 24], roles: { 1: 'title', [noteStart]: 'group' },
    formats: { 2: formats.integer, 3: formats.decimal } });
  for (const i of [1, noteStart, ...notes.map((_, j) => noteStart + j + 1)]) summary.mergeCells(i, 1, i, 3);
  metrics.forEach(({ range, count, sum, format }, i) => {
    const row = i + 3;
    writeFormulaCell(summary.getCell('B' + row), 'IFERROR(COUNT(' + range + '),0)', count, formats.integer);
    writeFormulaCell(summary.getCell('C' + row), safeDivideFormula(safeSumFormula(range), 'B' + row), sum / count, format);
  });
  if (!metrics.length) {
    summary.getCell('A2').value = '数据行数';
    summary.getCell('C2').value = null;
    const range = "'数据'!A3:A" + Math.max(3, rows.length + 2);
    writeFormulaCell(summary.getCell('B2'), 'IFERROR(COUNTA(' + range + '),0)', rows.filter(r => r[0] !== null).length);
  }
  return workbookBytes(book);
}
