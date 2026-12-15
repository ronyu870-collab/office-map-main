import 'server-only';
import type { QueryResult } from '@/src/lib/business-core';
import { addSheet, createWorkbook, displayWidth, formats, safeDivideFormula, safeSumFormula, workbookBytes, writeFormulaCell } from '@/src/lib/excel';
import { hasRestrictedClientCopy, isRestrictedClientRecord, sanitizeForClientEdition, stripRestrictedSentences } from '@/src/lib/shared-intelligence/delivery/desensitization';
import type { SourceRef } from '@/src/lib/business-core/queries/contracts';
import { commercialBrochureReference, commercialCellText, commercialColumnLabel, commercialGroupLabel, commercialReportTitle, commercialUnitLabel } from './commercialLocale';
import { isPublicBrochureChargeValue, mayProjectBrochureCharge } from './publicBrochureCharge';
import { ColliersError } from './errors';
import { hasBrochureConfidentialityMarker } from './brochureDisclosure';
import { isPublicBrochureQuoteValue } from './publicBrochureQuote';

export type Edition = 'client' | 'internal';
const privateText = /佣金|内部口播|restricted tenant|tenant (?:names?|list|details?)|confidential|internal only|sha-?256|(?:^|\s)[0-9a-f]{64}\b/i;
const facilityLabel = /(?:空间|楼梯|装修|电梯|采光|配套|结构|布局|动线|通道|设施|墙面)/.source;
const englishFacilityLabel = /[\s-]+(?:space|stairs?|staircase|fit[\s-]?out|elevators?|lifts?|lighting|daylight|amenities|layout|circulation|facilities)\b/.source;
const internalLabel = new RegExp(String.raw`内部(?!${facilityLabel})|\binternal\b(?!${englishFacilityLabel})`, 'iu');
const internalFacilityCost = new RegExp(String.raw`内部${facilityLabel}[^，,。；;！？!?\n]{0,20}(?:成本|费用|价格|报价|折扣|优惠|预算)|\binternal${englishFacilityLabel}\s+(?:costs?|fees?|prices?|quotes?|discounts?|budget)\b`, 'iu');

export function deliverable(text: string, edition: Edition) {
  return edition === 'internal' || (!privateText.test(text) && !hasRestrictedClientCopy(text));
}

export function clientText(text: string) {
  return stripRestrictedSentences(text, sentence => !deliverable(sentence, 'client'));
}

function deliverableLabel(label: string) {
  const normalized = label.normalize('NFKC').replace(/[\p{Cf}*_~]/gu, '')
    .replace(/(?<=\p{Script=Han})\s+(?=\p{Script=Han})/gu, '');
  return deliverable(label, 'client') && !internalLabel.test(normalized) && !internalFacilityCost.test(normalized);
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
  ['building_metrics', new Set(['asking_rent', 'net_effective_rent', 'total_area', 'vacant_area'])],
  ['building_brochure_data', new Set(['building_height', 'building_floors', 'parking_total'])],
  ['lease_research_snapshot', new Set(['authorized_projection'])],
  ['lease_economics_input', new Set(['label', 'monthlyRentPerSqm', 'dailyRentPerSqm', 'terms'])],
]);

function approvedSource(source: SourceRef, result: QueryResult) {
  if (isRestrictedClientRecord(source) || isRestrictedClientRecord(source.rawValue && typeof source.rawValue === 'object'
    ? source.rawValue as Record<string, unknown> : {}) || !deliverable(source.field, 'client')) return false;
  if (source.table === 'lease_research_snapshot' &&
    (result.parameters.scope as Record<string, unknown> | undefined)?.source !== 'live') return false;
  return approvedSourceFields.get(source.table)?.has(source.field) === true;
}

export function commercialData(result: QueryResult, edition: Edition, weekendOnly = false) {
  const { table, parameters } = result;
  const client = edition === 'client';
  // A private calculator label also identifies the input amounts and their
  // derived costs. A public option's delta can expose a private baseline.
  const privateOptions = new Set(client ? result.sources.filter(source =>
    source.table === 'lease_economics_input' && source.field === 'label' &&
    (isRestrictedClientRecord(source) || typeof source.rawValue === 'string' && !deliverableLabel(source.rawValue)))
    .map(source => source.entityId) : []);
  if (client && table.id === 'calculate_lease_economics') {
    for (const row of table.rows) {
      const label = row.cells?.name;
      if (label?.kind === 'text' && !deliverableLabel(label.value)) privateOptions.add(row.entityId);
    }
  }
  const columns = table.columns.filter(col => col.key && col.label && (!client ||
    ((clientColumns.has(col.key) || clientColumns.has(col.key.replace(metricField, '')) || marketFields.test(col.key) ||
      table.id === 'compare_brochure_clauses' && brochureFields.has(col.key)) &&
      sanitizeForClientEdition(col) !== null && deliverableLabel(col.label) && deliverable(col.unit ?? '', edition))));
  if (!columns.length) throw new ColliersError(client ? 'FORBIDDEN' : 'NO_DATA');
  const allowedSources = new Set<string>();
  // Mixed source text may only justify its own sanitized text cell, never a numeric value or a raw chart.
  const mixedSources = new Map<string, string>();
  const publicBrochureQuotes = new Map<string, SourceRef>();
  const publicBrochureCharges = new Map<string, SourceRef>();
  const brochureReferences = new Map<string, NonNullable<SourceRef['original']>>();
  if (client) for (const source of result.sources) {
    const topic = source.field === 'public_management_charge' ? 'management' : source.field === 'public_hvac_charge' ? 'hvac' : null;
    if (table.id === 'compare_brochure_clauses' && topic && source.table === 'building_sales_materials'
      && source.original && source.original.version === source.recordVersion
      && typeof source.rawValue === 'string' && isPublicBrochureChargeValue(topic, source.rawValue)
      && deliverableLabel(source.original.documentId) && mayProjectBrochureCharge(source.original.location ?? '')
      && !isRestrictedClientRecord(source)) {
      publicBrochureCharges.set(source.id, source);
      continue;
    }
    if (table.id === 'compare_brochure_clauses' && source.table === 'building_sales_materials'
      && source.field === 'public_asking_quote' && typeof source.rawValue === 'string'
      && ![source.original?.documentId ?? '', source.original?.location ?? ''].some(hasBrochureConfidentialityMarker)
      && isPublicBrochureQuoteValue(source.rawValue) && !isRestrictedClientRecord(source)) {
      publicBrochureQuotes.set(source.id, source);
      continue;
    }
    if (!approvedSource(source, result)) continue;
    const raw = source.rawValue;
    if (typeof raw === 'string' && !deliverable(raw, edition)) {
      if (clientText(raw)) mixedSources.set(source.id, raw);
    } else allowedSources.add(source.id);
  }
  let projectionChanged = columns.length !== table.columns.length;
  let baselineVisible = false;
  const rows = table.rows.flatMap((row, index) => {
    const { cells, ...metadata } = row;
    if (!cells || client && (privateOptions.has(row.entityId) || isRestrictedClientRecord(metadata))) return [];
    const rowReferences: NonNullable<SourceRef['original']>[] = [];
    const values = columns.map(({ key }) => {
      const cell = cells[key];
      if (client && table.id === 'compare_brochure_clauses' && (key === 'management' || key === 'hvac')
        && cell?.kind === 'text' && !isRestrictedClientRecord(cell)) {
        const charges = cell.sourceIds.flatMap(id => {
          const charge = publicBrochureCharges.get(id);
          return charge?.entityId === row.entityId && charge.field === 'public_' + key + '_charge' && charge.original
            ? [charge] : [];
        });
        if (charges.length && deliverable(cell.value, edition)) {
          projectionChanged = true;
          const values = charges.flatMap(charge => {
            const value = charge.rawValue as string;
            const parts = key === 'hvac' && weekendOnly ? value.split(/[；;]\s*(?=周末|周六|周日|节假日|工作日|weekday|weekend|holiday)/iu)
              .filter(part => /^(?:周末|周六|周日|weekend)/i.test(part.trim())) : [value];
            if (parts.length) rowReferences.push(charge.original!);
            return parts;
          });
          return [...new Set(values)].join('；') || null;
        }
      }
      const blocked = client && cell && (isRestrictedClientRecord(cell)
        || (table.id === 'compare_brochure_clauses' && brochureFields.has(key))
        || cell.sourceIds.some(id => {
          const quote = publicBrochureQuotes.get(id);
          return !allowedSources.has(id) && !(cell.kind === 'text' && (mixedSources.get(id) === cell.value
            || key === 'ask' && quote?.entityId === row.entityId && quote.rawValue === cell.value));
        }));
      if (blocked) {
        if (cell.kind !== 'unknown') projectionChanged = true;
        return null;
      }
      if (cell?.kind === 'text') {
        const raw = typeof cell.value === 'string' ? cell.value : '';
        const text = client ? clientText(raw) : raw;
        if (text !== cell.value) projectionChanged = true;
        return text.trim() ? text : null;
      }
      return cell?.kind === 'number' && Number.isFinite(cell.value?.numeric) ? cell.value.numeric : null;
    });
    if (client && (values.every(value => value === null) || columns.some(({ key }, i) =>
      ['name', 'group', 'bin'].includes(key) && values[i] === null))) return [];
    if (index === 0) baselineVisible = true;
    rowReferences.forEach(reference => brochureReferences.set(JSON.stringify([reference.documentId, reference.location]), reference));
    return [values];
  });
  // The first option can also disappear because its row or source is restricted.
  if (client && table.id === 'calculate_lease_economics' && !baselineVisible) {
    const delta = columns.findIndex(column => column.key === 'deltaVsFirst');
    if (delta >= 0) {
      columns.splice(delta, 1);
      rows.forEach(row => row.splice(delta, 1));
      projectionChanged = true;
    }
  }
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
  const { areaSqm, termMonths } = parameters;
  const leaseAssumptions = table.id === 'calculate_lease_economics' && parameters.businessTool === 'calculate_lease_economics'
    && typeof areaSqm === 'number' && Number.isFinite(areaSqm) && areaSqm >= 1 && areaSqm <= 1e6
    && typeof termMonths === 'number' && Number.isSafeInteger(termMonths) && termMonths >= 1 && termMonths <= 240
    && columns.some(({ key }, i) => key === 'totalTermCost' && rows.some(row => typeof row[i] === 'number'))
    ? {
        areaSqm, termMonths,
        rentFreeByOption: rows.flatMap(row => {
          const value = (key: string) => row[columns.findIndex(column => column.key === key)];
          const name = value('name');
          const months = value('rentFreeMonths');
          const fitout = value('fitoutMonths');
          return typeof name === 'string' && typeof months === 'number'
            ? [{ name, months, fitout: typeof fitout === 'number' ? fitout : null }] : [];
        }),
      } : undefined;
  return { columns, rows, notes, leaseAssumptions, brochureReferences: [...brochureReferences.values()], allowedSources,
    projectionChanged: projectionChanged || rows.length !== table.rows.length };
}

export function commercialNotes(data: ReturnType<typeof commercialData>, english: boolean) {
  const assumptions = data.leaseAssumptions;
  const notes = data.notes.flatMap(note => {
    if (assumptions && /^(?:试算条件|折算净有效租金按)/u.test(note)) return [];
    if (!english) return [note];
    const count = /^(租金|空置率|总面积)正式样本 (\d+ \/ \d+) 栋$/u.exec(note);
    if (count) {
      const labels: Record<string, string> = { 租金: 'Net effective rent', 空置率: 'Vacancy rate', 总面积: 'Stock' };
      return [labels[count[1]] + ' sample: ' + count[2] + ' buildings'];
    }
    const translated = commercialCellText(note, 'basis', true, '');
    return translated ? [translated] : [];
  });
  if (assumptions) {
    const { areaSqm, termMonths, rentFreeByOption } = assumptions;
    const number = (value: number) => value.toLocaleString(english ? 'en-US' : 'zh-CN', { maximumFractionDigits: 12 });
    notes.push(english
      ? 'Area ' + number(areaSqm) + ' m² · Lease term ' + termMonths + ' mo'
      : '测算面积 ' + number(areaSqm) + ' ㎡ · 租期 ' + termMonths + ' 个月');
    rentFreeByOption.forEach(({ name, months, fitout }, index) => {
      const option = commercialCellText(name, 'name', english, 'Option ' + (index + 1));
      notes.push(english
        ? option + ' · Rent-free period ' + number(months) + ' mo' + (fitout ? ' + ' + number(fitout) + ' mo rent-free fit-out' : '')
        : option + ' · 免租期 ' + number(months) + ' 个月' + (fitout ? '，另加 ' + number(fitout) + ' 个月免租装修期' : ''));
    });
    notes.push(...(english ? [
      'Daily rent × 365/12 gives monthly rent. Rent-free and rent-free fit-out periods run from lease commencement without overlap. Service charges apply throughout the lease.',
      'Net effective rent = (base rent paid − landlord fit-out allowance) ÷ area ÷ lease months. Total occupancy cost = base rent paid + service charges + tenant fit-out cost − landlord fit-out allowance.',
    ] : [
      '日租金按 365/12 折算月租金。免租期与另计免租装修期从租期首段依次抵扣，物业费按全租期计提。',
      '净有效租金＝（实付基本租金－业主装修补贴）÷面积÷租期月数。全期总成本＝实付基本租金＋全期物业费＋租户自付装修费－业主装修补贴。',
    ]));
  }
  notes.push(...data.brochureReferences.map(({ documentId, location }) => commercialBrochureReference(documentId, location, english)));
  return [...new Set(notes)];
}

export async function commercialExcel(result: QueryResult, edition: Edition = 'client', title = '核心对比与汇总', english = false, weekendOnly = false) {
  const data = commercialData(result, edition, weekendOnly);
  const { columns } = data;
  const notes = commercialNotes(data, english);
  const scope = result.parameters.scope;
  const byIndustry = scope != null && typeof scope === 'object' && 'groupBy' in scope && scope.groupBy === 'industry';
  const otherGroups = new Map<string, string>();
  const rows = data.rows.map((row, index) => row.map((value, columnIndex) => {
    if (typeof value !== 'string') return value;
    const { key } = columns[columnIndex];
    if (english && (key === 'group' || key === 'industry')) {
      const label = commercialGroupLabel(value, key === 'industry' || byIndustry);
      if (label) return label;
      if (edition === 'internal') return value;
      const group = value.trim();
      const placeholder = otherGroups.get(group) ?? 'Group ' + (otherGroups.size + 1);
      otherGroups.set(group, placeholder);
      return placeholder;
    }
    const fallback = key === 'name' ? (result.table.id === 'calculate_lease_economics' ? 'Option ' : 'Building ') + (index + 1) : '—';
    return commercialCellText(value, key, english, fallback, edition);
  }));
  const dataSheetName = english ? 'Data' : '数据';
  const notesSheetName = english ? 'Basis and Summary' : '口径说明';
  const dataSheetRef = "'" + dataSheetName + "'!";
  const book = createWorkbook();
  const labels = columns.map(column => {
    const unit = commercialUnitLabel(column.unit, english);
    return commercialColumnLabel(column, english) + (unit ? (english ? ' (' + unit + ')' : '（' + unit + '）') : '');
  });
  const style = columns.map(({ unit }, i) => unit === 'ratio' ? formats.precisePercent
    : /CNY|元|RMB|USD/i.test(unit ?? '') ? formats.currency
    : rows.some(row => typeof row[i] === 'number' && !Number.isInteger(row[i])) ? '#,##0.####' : formats.integer);
  const safeHeading = edition === 'client' ? clientText(title) : title;
  const heading = english ? commercialCellText(safeHeading, 'title', true, commercialReportTitle(result, true)) || commercialReportTitle(result, true) : safeHeading;
  const sheet = addSheet(book, dataSheetName, [[heading ? 'Colliers   /   ' + heading : 'Colliers'], labels, ...rows], {
    headerRow: 2, freezeRows: 2, roles: { 1: 'title' }, autoFilter: true,
    formats: Object.fromEntries(style.map((format, i) => [i + 1, format])),
  });
  if (columns.length > 1) sheet.mergeCells(1, 1, 1, columns.length);
  else sheet.getColumn(1).width = Math.max(42, sheet.getColumn(1).width ?? 0);
  const metrics = columns.flatMap((col, i) => {
    const values = rows.map(row => row[i]).filter((v): v is number => typeof v === 'number');
    if (!values.length) return [];
    const letter = sheet.getColumn(i + 1).letter;
    return [{ label: labels[i], range: dataSheetRef + letter + '3:' + letter + (rows.length + 2),
      count: values.length, sum: values.reduce((a, b) => a + b, 0), format: style[i] }];
  });
  const noteStart = metrics.length + 3;
  const summary = addSheet(book, notesSheetName, [
    [english ? 'Comparison Summary' : '核心对比与汇总'],
    english ? ['Measure', 'Valid Observations', 'Mean'] : ['指标', '有效样本', '样本均值'],
    ...metrics.map(m => [m.label, null, null]),
    [english ? 'Comparison Basis' : '明细与参数'], ...notes.map(note => [note]),
  ], { headerRow: 2, widths: [42, 22, 24], roles: { 1: 'title', [noteStart]: 'group' },
    formats: { 2: formats.integer, 3: formats.decimal } });
  for (const i of [1, noteStart, ...notes.map((_, j) => noteStart + j + 1)]) summary.mergeCells(i, 1, i, 3);
  notes.forEach((note, i) => {
    const lines = Math.max(1, Math.ceil(displayWidth(note) / 82));
    summary.getRow(noteStart + i + 1).height = lines * 18 + 7;
  });
  metrics.forEach(({ range, count, sum, format }, i) => {
    const row = i + 3;
    writeFormulaCell(summary.getCell('B' + row), 'IFERROR(COUNT(' + range + '),0)', count, formats.integer);
    writeFormulaCell(summary.getCell('C' + row), safeDivideFormula(safeSumFormula(range), 'B' + row), sum / count, format);
  });
  if (!metrics.length) {
    summary.getCell('A2').value = english ? 'Data Rows' : '数据行数';
    summary.getCell('C2').value = null;
    const last = sheet.getColumn(columns.length).letter;
    // A hidden scalar per row keeps the visible total below Excel's formula length limit.
    const helper = summary.getColumn(4);
    helper.hidden = true;
    let count = 0;
    rows.forEach((row, i) => {
      const populated = row.some(value => value !== null && value !== '') ? 1 : 0;
      count += populated;
      const n = i + 3;
      writeFormulaCell(summary.getCell(n, helper.number),
        'IFERROR(IF(COUNTA(' + dataSheetRef + 'A' + n + ':' + last + n + ')>0,1,0),0)', populated);
    });
    const formula = rows.length ? 'IFERROR(SUM(D3:D' + (rows.length + 2) + '),0)' : '0';
    writeFormulaCell(summary.getCell('B2'), formula, count, formats.integer);
  }
  return workbookBytes(book);
}
