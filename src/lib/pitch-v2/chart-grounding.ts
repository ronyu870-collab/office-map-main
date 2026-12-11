import type { VerifiedFactLedger, VerifiedPitchFact } from './fact-ledger';
import { publicPitchModelText } from './model-input';
import type { PitchChart, PitchSlide } from './types';

type Table = { headers: string[]; rows: string[][]; section?: string };
type Observation = { category: string; series: string; value: number; unit: string; fact?: VerifiedPitchFact };
type Matrix = NonNullable<Extract<PitchSlide, { kind: 'decision-matrix' }>['matrix']>;

const key = (value: string) => value.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();
const same = (a: string, b: string) => key(a) === key(b);
const unique = (values: string[]) => new Set(values.map(key)).size === values.length;
const unitKey = (unit: string) => key(unit).replace(/\s+/g, '').replace(/^无单位$|^unitless$/u, '');
const separator = (line: string) => line.includes('|') || line.includes('\t');
const cells = (line: string) => (line.includes('\t') ? line.trim().split('\t')
  : line.trim().replace(/^\||(?<!\\)\|$/g, '').split(/(?<!\\)\|/u))
  .map(cell => cell.trim().replace(/^(?:\*\*|__|`)|(?:\*\*|__|`)$/g, '').replace(/\\\|/g, '|'));

function header(text: string) {
  const match = /^(.+?)\s*[（(]([^()（）]+)[)）]$/u.exec(text);
  return match ? { label: match[1], unit: match[2] } : { label: text, unit: '' };
}

function measure(text: string, columnUnit = '') {
  const match = /^([¥$€£])?\s*([+−-]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?)\s*([^\d\s].*)?$/u.exec(key(text));
  if (!match || match[1] && match[3]) return;
  const raw = match[2].replace(/,/g, '').replace('−', '-');
  const value = Number(raw);
  const unit = unitKey(match[1] || match[3] || columnUnit);
  const digits = raw.replace(/[^0-9]/g, '').replace(/^0+|0+$/g, '');
  if (!Number.isFinite(value) || digits.length > 15 || columnUnit && unit !== unitKey(columnUnit)
    || /^(?:e[+-]?\d+|[–—-]|\.)/i.test(unit) || /[^\p{L}\p{N}¥$€£%‰㎡²³./·^-]/u.test(unit)) return;
  return { value, unit };
}

/** Each source is scanned independently so adjacent tables never share a header. */
export function pitchGroundingTables(sources: readonly string[], office = false): Table[] {
  return sources.flatMap(source => {
    const lines = publicPitchModelText(source, office).split(/\r?\n/);
    const tables: Table[] = [];
    let section: string | undefined;
    for (let index = 0; index < lines.length; index++) {
      const heading = /^\s*#{1,6}\s+(.+?)\s*#*$/u.exec(lines[index]);
      if (heading) {
        section = heading[1];
        continue;
      }
      if (!separator(lines[index])) continue;
      const headers = cells(lines[index]);
      if (headers.length < 2 || headers.some(label => !label) || !unique(headers)) continue;
      const rows: string[][] = [];
      if (cells(lines[index + 1] ?? '').every(cell => /^:?-{3,}:?$/.test(cell))) index++;
      while (lines[index + 1] && separator(lines[index + 1])) {
        const row = cells(lines[index + 1]);
        if (row.length !== headers.length || !row[0] || /^\s*#/.test(row[0])) break;
        index++;
        rows.push(row);
      }
      if (rows.length) tables.push({ headers, rows, section });
    }
    return tables;
  });
}

function numericDatasets(tables: readonly Table[]) {
  return tables.filter(table => unique(table.rows.map(row => row[0]))).map(tableObservations);
}

function tableObservations({ headers, rows }: Table): Observation[] {
  return rows.flatMap(([category, ...values]) => values.flatMap((text, index) => {
    const series = header(headers[index + 1]);
    const amount = measure(text, series.unit);
    return amount ? [{ category, series: series.label, ...amount }] : [];
  }));
}

export function documentTrendCharts(table: Table): PitchChart[] {
  const categories = table.rows.map(row => row[0]);
  if (categories.length < 3 || categories.length > 8 || !unique(categories)
    || !categories.every(value => /^(?:\d{4}\s*(?:Q[1-4]|年(?:第?[一二三四1-4]季(?:度)?|\d{1,2}月))|\d{4}-\d{2})$/i.test(value))) return [];
  const measures = table.headers.slice(1).map((raw, index) => {
    const { label: name, unit: displayUnit } = header(raw);
    const observations = table.rows.map(row => measure(row[index + 1], displayUnit));
    const unit = observations[0]?.unit;
    if (!unit || observations.some(item => !item || item.unit !== unit)) return;
    return { unit, displayUnit: displayUnit || unit, name, values: observations.map(item => item!.value) };
  });
  if (measures.some(item => !item) || !unique(table.headers)) return [];
  return [...Map.groupBy(measures.filter(item => item !== undefined), item => item.unit).values()]
    .flatMap((items): PitchChart[] => Array.from({ length: Math.ceil(items.length / 4) }, (_, index) => ({
      type: 'line', categories, unit: items[0].displayUnit,
      series: items.slice(index * 4, index * 4 + 4).map(({ name, values }) => ({ name, values })),
    })));
}

export function pitchTableFacts(tables: readonly Table[]): VerifiedPitchFact[] {
  return tables.flatMap(tableObservations).map(({ category, series, value, unit }, index) => ({
    id: `table-${index + 1}`, source: 'brief', label: series, subject: category, value: [value, unit].filter(part => part !== '').join(' '),
  }));
}

function ledgerObservations({ facts }: VerifiedFactLedger): Observation[] {
  return facts.flatMap(fact => {
    if (fact.source === 'document') return [];
    const metric = header(fact.label);
    const amount = measure(fact.value, metric.unit);
    if (!amount) return [];
    const { subject, period } = fact;
    return [
      // A period series must identify the entity when the record has one.
      ...(period ? [{ category: period, series: subject ? `${subject} · ${metric.label}` : metric.label, ...amount, fact }] : []),
      ...(subject ? [{ category: subject, series: metric.label, ...amount, fact }] : []),
      ...(!subject && !period ? [{ category: metric.label, series: metric.label, ...amount, fact }] : []),
    ];
  });
}

function pointMatches(records: Observation[], category: string, series: string, unit: string, value: number) {
  const matches = records.filter(item => same(item.category, category) && same(item.series, series) && item.unit === unitKey(unit));
  return matches.length && matches.every(item => item.value === value) ? matches : [];
}

/** Ground the complete cell coordinates and reject conflicting values at the same coordinate. */
export function groundPitchChart(chart: PitchChart, ledger: VerifiedFactLedger, tables: readonly Table[] = []) {
  if (!unique(chart.categories) || !unique(chart.series.map(series => series.name))
    || chart.secondaryUnit && chart.type !== 'combo') return;
  const matchingDataset = (records: Observation[]) => {
    const used: VerifiedPitchFact[] = [];
    const snapshotPeriods = new Set<string>();
    for (const [seriesIndex, series] of chart.series.entries()) {
      const unit = seriesIndex === 1 && chart.type === 'combo' ? chart.secondaryUnit! : chart.unit;
      for (const [index, category] of chart.categories.entries()) {
        const matches = pointMatches(records, category, series.name, unit, series.values[index]);
        if (!matches.length) return;
        for (const { fact } of matches) if (fact) {
          used.push(fact);
          if (fact.period && !same(category, fact.period)) snapshotPeriods.add(fact.period);
        }
      }
    }
    if (snapshotPeriods.size > 1) return;
    if (chart.budget !== undefined) {
      const matches = records.filter(item => budgetLabel.test(item.category) && same(item.series, chart.series[0].name)
        && item.unit === unitKey(chart.unit));
      if (!matches.length || matches.some(item => item.value !== chart.budget)) return;
      used.push(...matches.flatMap(item => item.fact ?? []));
    }
    return used;
  };
  // A table is one dataset. A chart may not mix cells from unrelated tables.
  return matchingDataset(ledgerObservations(ledger))
    ?? numericDatasets(tables).map(matchingDataset).find(Boolean);
}

const budgetLabel = /^(?:预算|预算上限|budget|budget cap)$/i;
const weightLabel = /^(?:权重|维度权重|weight|criterion weight)$/i;

export function groundPitchMatrix(matrix: Matrix, tables: readonly Table[], ledger: VerifiedFactLedger) {
  if (!unique(matrix.dimensions.map(dimension => dimension.label)) || !unique(matrix.options.map(option => option.name))
    || Math.abs(matrix.dimensions.reduce((sum, dimension) => sum + dimension.weight, 0) - 100) > 1e-9) return false;
  const matches = (records: Observation[], transpose: boolean) => matrix.dimensions.every(({ label, weight }, index) => {
    function find(category: string, series: string, value: number, units: string[]) {
      const points = records.filter(record => same(record.category, category) && same(record.series, series));
      return points.length > 0 && points.every(point => units.includes(point.unit) && point.value === value);
    }
    const weightRecord = records.find(record => transpose ? weightLabel.test(record.category) : weightLabel.test(record.series));
    return weightRecord && (transpose
      ? find(weightRecord.category, label, weight, ['', '%'])
      : find(label, weightRecord.series, weight, ['', '%']))
      && matrix.options.every(({ name, scores }) => transpose
        ? find(name, label, scores[index], ['', '分', 'points'])
        : find(label, name, scores[index], ['', '分', 'points']));
  });
  return [...numericDatasets(tables), ledgerObservations(ledger)]
    .some(records => matches(records, false) || matches(records, true));
}

export function groundPitchMetric(label: string, value: string, ledger: VerifiedFactLedger, tables: readonly Table[]) {
  const measureLabel = header(label);
  const amount = measure(value, measureLabel.unit);
  if (!amount) return false;
  const matches = [...ledgerObservations(ledger), ...tables.flatMap(tableObservations)].filter(record =>
    record.unit === amount.unit && (same(record.series, measureLabel.label) || same(record.category, measureLabel.label)
      || same(`${record.category} · ${record.series}`, measureLabel.label) || same(`${record.category}${record.series}`, measureLabel.label)
      || same(`${record.category} ${record.series}`, measureLabel.label)));
  return matches.length > 0 && matches.every(record => record.value === amount.value);
}

export function groundPitchTextFact(label: string, value: string, ledger: VerifiedFactLedger, tables: readonly Table[], sources: readonly string[]) {
  const matchesField = (field: string, observed: string) => same(field, label) && same(observed, value);
  return ledger.facts.some(fact => matchesField(fact.label, fact.value))
    || tables.some(({ headers, rows }) => rows.some(([subject, ...values]) => values.some((observed, index) => {
      const field = headers[index + 1];
      return matchesField(field, observed) || values.length === 1 && matchesField(subject, observed)
        || matchesField(`${subject} · ${field}`, observed);
    })))
    || sources.some(source => source.split(/\r?\n/u).some(line => {
      const pair = /^\s*(?:[-*]\s+)?([^：:]+)[：:]\s*(.+?)\s*$/u.exec(line);
      return pair !== null && matchesField(pair[1], pair[2]);
    }));
}

export function pitchTableReferencesFact(table: Table, fact: VerifiedPitchFact) {
  if (fact.source === 'document') {
    return separator(fact.value) && [table.headers, ...table.rows].some(row =>
      JSON.stringify(row.map(key)) === JSON.stringify(cells(fact.value).map(key)));
  }
  return tableObservations(table).some(({ category, series, unit, value }) => {
    const amount = measure(fact.value, header(fact.label).unit);
    if (!amount || amount.value !== value || amount.unit !== unit || !same(header(fact.label).label, series)) return false;
    return (!fact.subject || same(fact.subject, category)) && (!fact.period || same(fact.period, category)
      || fact.subject && same(`${fact.subject} · ${fact.period}`, category));
  });
}
