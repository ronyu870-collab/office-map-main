import { isResearchEdition, type ResearchEdition } from '@/src/config/quarterlyResearch';
import { publicationSourceLabel, researchViewSchema, type PublicationView } from '@/src/lib/quarterly-research/readingView';
import type { SlideContent } from '@/src/lib/pitch/contracts/content';
import { PITCH_COMPACT_HANDOFF_PAGE_ID } from './outline-types';
import { pitchChartSchema, pitchSlideSchema, type PitchSlide } from './types';

type Chart = Omit<Extract<SlideContent['blocks'][number], { kind: 'chart' }>, 'kind' | 'sourceIds'>;
export type QuarterlyProjection = {
  edition: ResearchEdition;
  view: PublicationView;
  title: string;
  note?: string;
  sourceLabel: string;
  chart: Chart;
};

const invalid = () => { throw new Error('PITCH_DATA_UNAVAILABLE'); };

// 图、表共用准入，先核对服务端重读的正式来源，再决定能否按 Pitch 图形绘制。
export function validateQuarterlyProjection(input: QuarterlyProjection) {
  const { edition, view, chart, title, note, sourceLabel } = input;
  const selected = researchViewSchema.safeParse(view);
  if (!isResearchEdition(edition) || !selected.success || selected.data.reader !== 'publication') return invalid();
  const { chartType, categories, series, xAxis, emphasis } = chart;
  const count = categories.length;
  const labels = [title, note, sourceLabel, ...categories, ...series.map(item => item.name), xAxis?.label].join(' ');
  if (!title.trim() || !sourceLabel.trim() || !count || count >= 29 || new Set(categories).size !== count
    || categories.some(label => !label.trim()) || !series.length
    || !['column', 'bar', 'line', 'scatter'].includes(chartType)
    || /示意|模拟|待核|存在争议|环比|区域份额|区域占比|illustrative|simulated|qoq/iu.test(labels)
    || (chartType === 'scatter') !== !!xAxis || xAxis && series.length !== 1
    || [...series, ...(xAxis ? [xAxis] : [])].some(({ values, unit }) =>
      !unit.trim() || !Array.isArray(values) || values.length !== count || values.some(value => value !== null && !Number.isFinite(value)))
    || emphasis && (emphasis.kind !== 'target' || !Number.isInteger(emphasis.category) || !categories[emphasis.category]
      || series.length !== 1 || chartType === 'line')) return invalid();

  const { unit, filters } = view;
  if (unit === 'forecast') {
    if (chartType !== 'column' || series.length !== 1 || series[0].unit !== '万㎡'
      || categories.some((label, i) => {
        if (label === '2027 年全年' || label === '2028 年全年') return false;
        if (edition === '2026Q2') return label !== '2026F 预测';
        return filters.scope === 'ab' || label !== '2026 年内剩余' || series[0].values[i] === 43;
      })) return invalid();
  } else if (unit === 'industry') {
    if (chartType !== 'bar' || series.length !== 1 || series[0].unit !== '%' || !note?.includes('不含续租')) return invalid();
  } else if (unit === 'scatter' || unit === 'vacancy' || unit === 'absorption') {
    if (count !== 8 || series.length !== 1 || series[0].unit !== (unit === 'absorption' ? '千㎡' : '%')
      || (unit === 'scatter' ? chartType !== 'scatter' || xAxis?.unit !== '元/㎡/月' : chartType !== 'bar')
      || filters.area && (emphasis?.kind !== 'target' || categories[emphasis.category] !== filters.area)
      || filters.peer && !categories.includes(filters.peer)) return invalid();
  } else if (categories.at(-1) !== edition || categories.some(label => !/^\d{4}Q[1-4]$/.test(label))
    || unit === 'current-supply' && count !== 1 || !['column', 'line'].includes(chartType)) return invalid();
  return input;
}

function attributes({ title, note, view, edition }: QuarterlyProjection) {
  return { id: PITCH_COMPACT_HANDOFF_PAGE_ID + '1', title, subtitle: note,
    sourceNote: '内部引用 · ' + publicationSourceLabel(edition, view),
    sourcePeriods: [edition.replace('Q', '-Q')], provenance: 'unverified' as const };
}

// 单页矩阵最多六行。分栏时每组重列分类与单位，末尾空格与原数据缺失明确区分。
export function buildQuarterlyFallbackTable(input: QuarterlyProjection): Extract<PitchSlide, { kind: 'comparison' }> {
  const { chart: { categories, series, xAxis }, view } = validateQuarterlyProjection(input);
  const fields = [...(xAxis ? [{ ...xAxis, name: xAxis.label }] : []), ...series];
  const groups = Math.ceil(categories.length / 6);
  const height = Math.ceil(categories.length / groups);
  const rowHeading = view.unit === 'industry' ? '行业' :
    ['scatter', 'vacancy', 'absorption'].includes(view.unit) ? '子市场' : '期间';
  const columns = Array.from({ length: groups }, (_, group) => [
    ...(group ? [{ key: 'name' + group, label: rowHeading }] : []),
    ...fields.map(({ name, unit }, i) => ({ key: group + '-' + i, label: name + '（' + unit + '）', numeric: true })),
  ]).flat();
  const options = categories.slice(0, height).map((name, row) => {
    const values: Record<string, string | number> = {};
    for (let group = 0; group < groups; group++) {
      const index = group * height + row;
      if (index >= categories.length) break;
      if (group) values['name' + group] = categories[index];
      fields.forEach((field, i) => { values[group + '-' + i] = field.values[index] ?? '—'; });
    }
    return { name, values };
  });
  const slide = pitchSlideSchema.parse({ ...attributes(input), kind: 'comparison', variant: 'matrix-table', rowHeading, columns, options });
  if (slide.kind !== 'comparison') return invalid();
  return slide;
}

function continuousQuarters(labels: string[]) {
  const periods = labels.map(value => Number(value.slice(0, 4)) * 4 + Number(value.at(-1)));
  return periods.length >= 3 && periods.every((period, index) => !index || period === periods[index - 1] + 1);
}

export function projectQuarterlyChart(input: QuarterlyProjection): PitchSlide {
  const { chart: { chartType, categories, series, xAxis, emphasis } } = validateQuarterlyProjection(input);
  if (chartType === 'line' && !continuousQuarters(categories) || series.some(item => item.unit !== series[0].unit)) {
    return buildQuarterlyFallbackTable(input);
  }
  const chart = pitchChartSchema.safeParse({
    type: chartType === 'column' ? 'bar' : chartType === 'bar' ? 'horizontal-bar' : chartType,
    unit: series[0].unit, categories,
    series: series.map(({ name, values }) => ({ name, values })),
    ...(chartType === 'column' && { stacked: false }),
    ...(xAxis && { xAxis: { name: xAxis.label, unit: xAxis.unit, values: xAxis.values } }),
    ...(emphasis?.kind === 'target' && { focusIndex: emphasis.category }),
  });
  if (!chart.success) return buildQuarterlyFallbackTable(input);
  const { data } = chart;
  const selected = [data.focusIndex, categories.indexOf(input.view.filters.peer)].filter((i): i is number =>
    i !== undefined && i >= 0);
  const insights = selected.length ? selected.map(index => ({
    heading: categories[index],
    body: [
      ...(data.xAxis ? [data.xAxis.name + ' ' + data.xAxis.values[index] + ' ' + data.xAxis.unit] : []),
      ...data.series.map(row => row.name + ' ' + row.values[index] + ' ' + data.unit),
    ].join('，'),
  })) : categories.length <= 3 ? categories.map((heading, i) => ({
    heading, body: data.series.map(row => row.name + ' ' + row.values[i] + ' ' + data.unit).join('，'),
  })) : [{ heading: '统计口径', body: input.note || input.title }];
  return pitchSlideSchema.parse({ ...attributes(input), kind: 'chart-insight', variant: 'wide-chart',
    chart: data, insights });
}
