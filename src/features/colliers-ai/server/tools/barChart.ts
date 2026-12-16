import { numericFields, type Quarter, type QueryResult } from '@/src/lib/business-core';
import { quarterKey } from '@/src/lib/business-core/queries/contracts';
import { quarterRange } from '@/src/lib/business-core/queries/plan';
import { buildResultChart, type ChartPoint, type ResultChart } from '@/src/lib/shared-intelligence/delivery/query-results/charts';
import { resultMetricColumns, type ResultMetric } from '@/src/lib/shared-intelligence/delivery/query-results/multiMetricView';
import { cellText, resultViewSchema } from '@/src/lib/shared-intelligence/delivery/query-results/presentation';

export function resultBarChart(
  result: QueryResult,
  field: string,
  orientation: NonNullable<ResultChart['orientation']>,
  title: string,
  metric?: ResultMetric,
) {
  const view = resultViewSchema.parse(result);
  const resolvedField = metric ? resultMetricColumns(view, metric)[field] ?? field : field;
  const { rows } = view.table;
  if (rows.length < 2 || rows.length > 20 || !rows.some(row => row.cells[resolvedField]?.kind === 'number')) return;
  const chart = buildResultChart(view, { kind: 'bar', field, title, ...(metric ? { metric } : {}) });
  return { ...chart, title, orientation };
}

export function compareCrossQuarterCharts(result: QueryResult, periods: readonly Quarter[]): ResultChart[] {
  if (periods.length < 2 || result.table.rows.length < 1 || result.table.rows.length > 10) return [];
  const view = resultViewSchema.parse(result);
  const ordered = [...periods].sort((a, b) => a.year - b.year || a.quarter - b.quarter);
  const queriedKeys = new Set(ordered.map(quarterKey));
  // Preserve real quarter spacing across non-contiguous selections so unqueried quarters break the line instead of bridging across gaps.
  const timelineKeys = quarterRange(ordered[0], ordered[ordered.length - 1]).map(quarterKey);
  const specs = [
    { suffix: 'rent', label: '净有效租金', unit: numericFields.netEffectiveRent.unit, title: '多楼宇净有效租金季度走势' },
    { suffix: 'vacancy', label: '空置率', unit: 'ratio', title: '多楼宇空置率季度走势' },
  ] as const;
  const charts: ResultChart[] = [];
  for (const spec of specs) {
    const facets = view.table.rows.map(row => {
      const name = row.cells.name?.kind === 'text' ? row.cells.name.value : row.entityId;
      const points: ChartPoint[] = timelineKeys.map(period => {
        const key = `${period}/${spec.suffix}`;
        if (!queriedKeys.has(period)) {
          return {
            label: period,
            x: period,
            y: null,
            xText: period,
            yText: '未查询',
            xCell: null,
            yCell: { entityId: row.entityId, key, sourceIds: [] },
            state: 'unknown',
          };
        }
        const cell = row.cells[key];
        const valid = cell?.kind === 'number';
        const numeric = valid ? cell.value.numeric * (spec.unit === 'ratio' ? 100 : 1) : null;
        return {
          label: period,
          x: period,
          y: numeric !== null && Number.isFinite(numeric) ? numeric : null,
          xText: period,
          yText: cell ? cellText(cell, spec.unit) : '—',
          xCell: null,
          yCell: { entityId: row.entityId, key, sourceIds: cell?.sourceIds ?? [] },
          state: numeric !== null && Number.isFinite(numeric) ? 'valid' : 'unknown',
        };
      });
      return { key: row.entityId, label: name, points };
    });
    const points = facets.flatMap(facet => facet.points);
    const renderedCount = points.filter(point => point.state === 'valid').length;
    if (renderedCount < 2) continue;
    const hasUnqueriedGap = timelineKeys.length > queriedKeys.size;
    charts.push({
      version: 'result-chart/1',
      resultId: view.resultId,
      tableId: view.table.id,
      request: { kind: 'grouped_time_series', title: spec.title },
      kind: 'faceted_line',
      title: `${timelineKeys[0]}–${timelineKeys.at(-1)} ${spec.title}`,
      xLabel: '季度',
      yLabel: spec.label,
      xUnit: null,
      yUnit: spec.unit,
      points,
      facets,
      summary: [`对比 ${facets.length} 栋楼宇在 ${timelineKeys[0]} 至 ${timelineKeys.at(-1)} 的${spec.label}变化。`],
      limitations: [
        ...view.limitations,
        hasUnqueriedGap ? '横轴保留真实季度间距，未查询及缺值季度均断线留空，不作插值。' : '按所选季度排列；缺值季度断线留空，不作插值。',
      ],
      renderedCount,
      unknownCount: points.length - renderedCount,
      connectNulls: false,
      zeroBaseline: true,
    });
  }
  return charts;
}
