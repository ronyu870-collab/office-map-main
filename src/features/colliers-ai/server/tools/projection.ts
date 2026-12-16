import type { ResultChart } from '@/src/lib/shared-intelligence/delivery/query-results/charts';
import type { QueryResult } from '@/src/lib/business-core';
import type { LeaseExpirySummary } from '../../client/types';
import { exactValue } from './quarterlyAnalysis';
import { Decimal } from '@/src/lib/business-core/queries/decimal';

export function safeExpirySummary(summary: LeaseExpirySummary): LeaseExpirySummary {
  if (summary.total >= 3) return summary;
  return { total: summary.total, truncated: summary.truncated, disclosedAreaSqm: null, peakMonth: null,
    priorityCount: null, submarkets: [], industries: [], followUps: [] };
}

export function expiryProjection(summary: LeaseExpirySummary, charts: ResultChart[] = []) {
  if (summary.total < 3) return { total: summary.total, truncated: summary.truncated, message: '样本较少，仅显示数量。' };
  const quarters = new Map<string, number>();
  for (const point of charts.find(chart => chart.xLabel === '到期月份')?.points ?? []) {
    if (point.y == null || !/^\d{4}-\d{2}$/.test(point.label)) continue;
    const key = point.label.slice(0, 4) + 'Q' + Math.ceil(Number(point.label.slice(5)) / 3);
    quarters.set(key, (quarters.get(key) ?? 0) + point.y);
  }
  return { total: summary.total, truncated: summary.truncated, areaSqm: summary.disclosedAreaSqm,
    submarkets: summary.submarkets.map(({ label, count }) => ({ label, count })),
    industries: summary.industries.map(({ label, count }) => ({ label, count, share: count / summary.total })),
    expiryStartQuarters: Object.fromEntries(quarters),
    areaBands: charts.find(chart => chart.xLabel === '面积段')?.points.map(({ label, y }) => ({ label, count: y })) };
}

export function echartsOption(chart: ResultChart) {
  const series = chart.series ?? chart.facets ?? [{ label: chart.yLabel, points: chart.points }];
  const scatter = chart.kind === 'scatter';
  const line = chart.kind === 'line' || chart.kind === 'faceted_line';
  const labels = [...new Set(series.flatMap(s => s.points.map(p => String(line ? p.x : p.label))))];
  const category = { type: 'category', data: labels };
  const value = { type: 'value', name: chart.yUnit };
  const horizontal = chart.orientation === 'horizontal';
  return { title: { text: chart.title }, tooltip: { trigger: scatter ? 'item' : 'axis' },
    xAxis: scatter ? { type: 'value', name: chart.xUnit } : horizontal ? value : category,
    yAxis: horizontal ? category : value,
    series: series.map(s => {
      const values = new Map(s.points.map(point => [String(line ? point.x : point.label), point.y]));
      return { name: s.label, type: scatter ? 'scatter' : line ? 'line' : 'bar', connectNulls: false,
        data: scatter ? s.points.map(p => [p.x, p.y]) : labels.map(key => values.get(key) ?? null) };
    }) };
}

export function trendChanges(table: QueryResult['table'], metric: string) {
  const series = new Map<string, Map<number, Decimal>>();
  for (const { cells } of table.rows) {
    if (cells.period?.kind !== 'text' || cells.value?.kind !== 'number') continue;
    const match = /^(\d{4})-?Q([1-4])$/.exec(cells.period.value);
    if (!match) continue;
    const name = cells.name?.kind === 'text' ? cells.name.value : '所选范围';
    const data = series.get(name) ?? new Map<number, Decimal>();
    data.set(Number(match[1]) * 4 + Number(match[2]) - 1, exactValue(cells.value.value));
    series.set(name, data);
  }
  const vacancy = metric === 'vacancy';
  return [...series].map(([name, data]) => {
    const last = Math.max(...data.keys());
    const change = (prior?: Decimal) => {
      if (!prior || !vacancy && prior.compare(Decimal.zero()) === 0) return null;
      const diff = data.get(last)!.subtract(prior);
      return (vacancy ? diff : diff.divide(prior)).multiply(Decimal.parse(100)!).toNumber();
    };
    return { name, metric, period: Math.floor(last / 4) + 'Q' + (last % 4 + 1), unit: vacancy ? '百分点' : '%',
      qoq: change(data.get(last - 1)), yoy: change(data.get(last - 4)) };
  });
}
