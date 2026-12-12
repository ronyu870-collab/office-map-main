import type { VerifiedFactLedger, VerifiedPitchFact } from './fact-ledger';
import { publicPitchModelText } from './model-input';
import type { PitchChart, PitchSlide } from './types';
import { budgetLabel, header, measure, waterfallTable, weightedMatrix } from './commercial-table';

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

export function documentComparisonChart(table: Pick<Table, 'headers' | 'rows'>): PitchChart | undefined {
  const categories = table.rows.map(row => row[0]);
  if (table.headers.length !== 2 || categories.length < 2 || categories.length > 8 || !unique(categories)) return;
  const { label: name, unit } = header(table.headers[1]);
  const values = table.rows.map(row => measure(row[1], unit));
  const observedUnit = values[0]?.unit;
  if (values.some(value => !value || value.unit !== observedUnit)) return;
  return { type: 'horizontal-bar', categories, unit: unit || observedUnit || '无单位',
    series: [{ name, values: values.map(value => value!.value) }] };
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
  if (chart.type === 'waterfall') {
    const bridges = tables.map(table => waterfallTable(table, table.section ?? '')).filter(bridge => bridge
      && same(bridge.end, chart.categories.at(-1) ?? ''));
    if (bridges.length) {
      const eq = (items: readonly string[], other: readonly string[]) => items.length === other.length && items.every((item, i) => same(item, other[i]));
      return bridges.some(bridge => {
        const source = bridge?.chart;
        return source && eq(source.categories, chart.categories) && same(source.unit, chart.unit)
          && same(source.series[0].name, chart.series[0].name) && source.series[0].values.every((value, i) => value === chart.series[0].values[i])
          && (chart.budget === undefined || chart.budget === source.budget)
          && (!chart.budgetLabel || chart.budgetLabel === source.budgetLabel);
      }) ? [] : undefined;
    }
  }
  const matchingDataset = (records: Observation[]) => {
    const used: VerifiedPitchFact[] = [];
    const snapshotPeriods = new Set<string>();
    const measures = chart.series.map((series, index) => ({
      ...series, unit: chart.type === 'combo' && index === chart.series.length - 1 ? chart.secondaryUnit! : chart.unit,
    })).concat([chart.xAxis, chart.size, chart.changes].filter(item => item !== undefined));
    for (const { name, unit, values } of measures) {
      for (const [index, category] of chart.categories.entries()) {
        const matches = pointMatches(records, category, name, unit, values[index]);
        if (!matches.length) return;
        for (const { fact } of matches) if (fact) {
          used.push(fact);
          if (fact.period && !same(category, fact.period)) snapshotPeriods.add(fact.period);
        }
      }
    }
    if (snapshotPeriods.size > 1) return;
    if (chart.budget !== undefined) {
      const matches = records.filter(item => budgetLabel.test(item.category) && (!chart.budgetLabel || same(chart.budgetLabel, item.category)) && same(item.series, chart.series[0].name)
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

const weightLabel = /^(?:权重|维度权重|weight|criterion weight)$/i;

export function groundPitchMatrix(matrix: Matrix, tables: readonly Table[], ledger: VerifiedFactLedger) {
  if (!unique(matrix.dimensions.map(dimension => dimension.label)) || !unique(matrix.options.map(option => option.name))
    || Math.abs(matrix.dimensions.reduce((sum, dimension) => sum + dimension.weight, 0) - 100) > 1e-9) return false;
  const matrixTables = tables.filter(table => table.headers.some(label => weightLabel.test(header(label).label))
    || table.rows.some(row => /[（(]\s*\d+(?:\.\d+)?\s*[%％]\s*[)）]$/u.test(row[0])));
  if (matrixTables.length) return matrixTables.some(table => {
    const authored = weightedMatrix(table);
    return authored && matrix.dimensions.length === authored.dimensions.length && matrix.options.length === authored.options.length
      && matrix.dimensions.every(({ label, weight }, i) => {
        const row = authored.dimensions.findIndex(item => same(item.label, label) && Math.abs(item.weight - weight) < 1e-9);
        return row >= 0 && matrix.options.every(option => authored.options.some(item =>
          same(item.name, option.name) && item.scores[row] === option.scores[i]));
      });
  });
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
