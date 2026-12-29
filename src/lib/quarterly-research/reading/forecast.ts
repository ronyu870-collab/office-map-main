import { forecastPeriod, resolveEditionReview } from './editionReview';
import type { QuarterSource } from './readSource';
import type { AppendixForecast, ChartForecast, ForecastPeriod } from './types';

const periodLabel: Record<ForecastPeriod, string> = {
  remaining_year: '年内剩余',
  full_year: '全年',
  reported_year: '预测',
  unconfirmed: '预测期间待确认',
};

export function resolveForecastPeriods(source: QuarterSource, review = resolveEditionReview(source)) {
  const { edition, report: { forecast, source_label } } = source;
  if (review.edition !== edition) throw new Error('供应预测复核结果与季报期次不一致');
  const chart: ChartForecast[] = [];
  const appendix: AppendixForecast[] = [];
  const start = Number(edition.slice(0, 4));
  if (forecast.years.some((key, index) => key !== String(start + index) + 'F')) {
    throw new Error('预测年份与期次不一致');
  }
  for (const scope of ['gradeA', 'combined'] as const) {
    const label = scope === 'gradeA' ? '甲级' : '甲乙级合计';
    const values = (scope === 'gradeA' ? forecast.a : forecast.ab)[edition];
    if (values && values.length !== forecast.years.length) throw new Error('预测值与年份不对应');
    forecast.years.forEach((key, index) => {
      const year = key.slice(0, 4);
      const period = index === 0 ? forecastPeriod(review.currentYear?.[scope]) : 'full_year';
      const value = values?.[index] ?? null;
      const point = {
        id: [edition, 'supply', scope, year].join('/'),
        title: year + ' 年' + periodLabel[period] + ' · ' + label,
        data: value, scope, year,
      };
      const provenance = {
        status: 'forecast_total' as const, edition, comparisonPeriod: null, periodKind: period,
        unit: '万㎡', scopeStatement: '北京' + label + '写字楼新增供应预测',
        sourceRefs: [forecast.source], sourceLabel: source_label,
      };
      if (period === 'unconfirmed') {
        appendix.push({
          ...point, period, outputs: [],
          provenance: {
            ...provenance, review: 'pending', observationPeriod: null,
            limitations: ['预测覆盖期间尚未确认。'],
          },
        });
      } else {
        chart.push({
          // 输出资格由核定期间决定。数值缺失仍保留年份，图表层负责转成完整明细表。
          ...point, period, outputs: ['reading', 'print', 'pitch'],
          provenance: { ...provenance, review: 'accepted', observationPeriod: year, limitations: [] },
        });
      }
    });
  }
  return { chart, appendix };
}
