import { z } from 'zod';
import { formatExact, type QueryResultView } from '@/src/lib/shared-intelligence/delivery/query-results/presentation';
import { resultMetrics, selectResultMetric } from '@/src/lib/shared-intelligence/delivery/query-results/multiMetricView';

const exactArea = z.object({
  exact: z.object({ numerator: z.string().regex(/^-?\d+$/), denominator: z.string().regex(/^[1-9]\d*$/) }),
  numeric: z.number().finite(),
});
const methodSchema = z.object({
  coverage: z.object({ valid: z.number().int().nonnegative() }).optional(),
  denominator: exactArea.optional(),
  denominatorUnit: z.string().optional(),
  periods: z.array(z.object({ denominator: exactArea, value: z.unknown() })).optional(),
});

export function leaseSlideMethod(english: boolean) {
  return english
    ? 'Verified matches are counted once. Unverified matches across datasets may still duplicate transactions. The sample does not cover the full market, and transaction area is distinct from net absorption.'
    : '已核实的同一成交只计一次，跨表未经核实的记录仍可能重复。统计仅覆盖样本，成交面积与净吸纳量口径不同。';
}

export function slideMethod(result: QueryResultView, english: boolean): string[] {
  if (result.parameters.dataDomain === 'lease-research/1') return [leaseSlideMethod(english)];

  const metrics = resultMetrics(result);
  const calculations = metrics.flatMap(metric => {
    const selected = selectResultMetric(result, metric);
    const analysis = methodSchema.safeParse(selected.analysis).data;
    const method = metric === 'rent' ? (english ? 'Net effective rent is weighted by eligible floor area.' : '净有效租金按有效总面积加权。')
      : metric === 'vacancy' ? (english ? 'Vacancy is vacant area divided by total area for the same sample.' : '空置率为同一样本的空置面积合计除以总面积合计。')
        : (english ? 'Total area sums the eligible quarterly floor areas.' : '总面积为各楼宇有效季度面积之和。');
    const coverage = analysis?.coverage;
    const denominator = analysis?.denominator;
    const denominatorText = denominator && analysis.denominatorUnit === 'm2' ? formatExact(denominator, null) : null;
    const floorAreas = metric === 'totalArea' ? [] : (analysis?.periods ?? [])
      .filter(period => period.value !== null && period.denominator.numeric > 0)
      .sort((one, other) => one.denominator.numeric - other.denominator.numeric);
    const min = floorAreas[0]?.denominator;
    const max = floorAreas.at(-1)?.denominator;
    const range = min && max ? [formatExact(min, null), ...(min.numeric === max.numeric ? [] : [formatExact(max, null)])].join('–') : null;
    return [method, ...(range ? [english ? `Eligible floor area by period: ${range} m².` : `各期有效面积 ${range} ㎡。`] : []), ...(coverage && result.operation === 'aggregate' ? [english
      ? `${coverage.valid} buildings included${denominatorText ? `, covering ${denominatorText} m²` : ''}.`
      : `纳入 ${coverage.valid} 栋楼宇${denominatorText ? `，统计面积 ${denominatorText} ㎡` : ''}。`] : [])];
  });
  const trends = ['trend', 'group_trend', 'cross_trend', 'compare'].includes(result.operation);
  const geography = z.object({ submarkets: z.array(z.string()).max(8).optional(), inventory: z.string().optional() })
    .safeParse(result.parameters.scope ?? (result.parameters.executedPlan as { scope?: unknown } | undefined)?.scope).data;
  const selection = geography?.submarkets?.length ? [english ? `Submarkets: ${geography.submarkets.join(', ')}.`
    : `统计范围为${geography.submarkets.join('、')}。`] : [];
  const scope = trends ? (result.parameters.mode === 'paired'
    ? (english ? 'Comparisons use the same eligible buildings.' : '比较采用各期均有有效记录的楼宇。')
    : (english ? 'The eligible sample can vary by period. Gaps indicate unavailable observations.' : '各期样本可能不同，缺期保留为空。'))
    : (english ? 'Figures cover the selected sample.' : '统计范围为本次选定的楼宇样本。');
  return [...calculations, ...selection, scope];
}

/** The archived result keeps all audit columns for the authorized inspector. */
export function slideResultColumns(result: Pick<QueryResultView, 'table'>) {
  return result.table.columns.filter(({ key }) => key !== 'coverage' && !key.endsWith('_coverage'));
}
