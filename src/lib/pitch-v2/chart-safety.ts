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
