import type { QueryResult } from '@/src/lib/business-core';
import { buildResultChart, type ResultChart } from '@/src/lib/intelligence/query/charts';
import { resultViewSchema } from '@/src/lib/intelligence/query/presentation';

export function resultBarChart(result: QueryResult, field: string, orientation: NonNullable<ResultChart['orientation']>, title: string) {
  const { rows } = result.table;
  if (rows.length < 2 || rows.length > 20 || !rows.some(row => row.cells[field]?.kind === 'number')) return;
  const chart = buildResultChart(resultViewSchema.parse(result), { kind: 'bar', field, title });
  return { ...chart, orientation };
}
