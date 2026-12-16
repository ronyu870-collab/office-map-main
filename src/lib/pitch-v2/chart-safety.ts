import type { DatasetComponentOption } from 'echarts';
import type { PitchChart } from './types';

function scaleSeries(series: PitchChart['series'], unit: string, extras: number[] = []) {
  const values = [...series.flatMap(row => row.values), ...extras].filter(Number.isFinite);
  const largest = Math.max(0, ...values.map(Math.abs));
  if (!largest || largest >= 1e-8 && largest < 1e8) return { series, unit, divisor: 1 };
  const exponent = Math.max(-308, Math.min(308, Math.floor(Math.log10(largest))));
  const divisor = 10 ** exponent;
  return { series: series.map(row => ({ ...row, values: row.values.map(value => value / divisor) })),
    unit: `${unit} ×10^${exponent}`, divisor };
}

export function normalizePitchChart(chart: PitchChart): PitchChart {
  if (chart.type === 'combo' && chart.secondaryUnit) {
    const primary = scaleSeries(chart.series.slice(0, -1), chart.unit);
    const secondary = scaleSeries(chart.series.slice(-1), chart.secondaryUnit);
    return { ...chart, series: [...primary.series, ...secondary.series], unit: primary.unit, secondaryUnit: secondary.unit };
  }
  if (chart.xAxis) {
    const axis = scaleSeries([chart.xAxis], chart.xAxis.unit);
    const vertical = scaleSeries(chart.series, chart.unit);
    return { ...chart, unit: vertical.unit, series: vertical.series, xAxis: { ...axis.series[0], unit: axis.unit } };
  }
  const scale = scaleSeries(chart.series, chart.unit, chart.budget === undefined ? [] : [chart.budget]);
  return scale.divisor === 1 ? chart : {
    ...chart, unit: scale.unit, series: scale.series,
    budget: chart.budget === undefined ? undefined : chart.budget / scale.divisor,
  };
}

// Numeric columns preserve coordinate order, duplicate display labels and units across ECharts and Office.
export function pitchChartDataset(chart: PitchChart) {
  const measures = [...chart.series, ...[chart.xAxis, chart.size, chart.changes].filter(item => item !== undefined)];
  const source = chart.categories.map((category, index) => [category, ...measures.map(series => series.values[index])]);
  return { sourceHeader: false, dimensions: ['category', ...measures.map((_, index) => 'value' + index)], source } satisfies DatasetComponentOption;
}

export function pitchOfficeSeries(chart: PitchChart) {
  const { source } = pitchChartDataset(chart);
  return chart.series.map(({ name }, index) => ({
    name, labels: source.map(row => String(row[0])), values: source.map(row => Number(row[index + 1])),
  }));
}
