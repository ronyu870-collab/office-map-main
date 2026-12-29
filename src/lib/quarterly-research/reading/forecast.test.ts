// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { readSource } from './readSource';
import { resolveForecastPeriods } from './forecast';
import { editionReviewPolicies, resolveEditionReview } from './editionReview';
import { buildOfficialReport } from './officialReport';
import type { EditionReview } from './types';

const q3Pending = { currentYear: { gradeA: 'remaining_year', combined: 'unconfirmed' } } as const;
const q2Forecast = { currentYear: { gradeA: 'reported_year', combined: 'reported_year' } } as const;

describe('供应预测按范围和实际覆盖期间逐项使用', () => {
  it('Q3 只展示甲级剩余 38 和两类范围的 2027、2028 全年数据', async () => {
    const source = await readSource('2026Q3');
    const forecast = resolveForecastPeriods(source, resolveEditionReview(source, q3Pending));
    expect(forecast.chart.map(row => [row.scope, row.year, row.period, row.data])).toEqual([
      ['gradeA', '2026', 'remaining_year', 38],
      ['gradeA', '2027', 'full_year', 53],
      ['gradeA', '2028', 'full_year', 17],
      ['combined', '2027', 'full_year', 53],
      ['combined', '2028', 'full_year', 17],
    ]);
    for (const item of forecast.chart) {
      expect(item.provenance).toMatchObject({
        status: 'forecast_total', review: 'accepted', periodKind: item.period,
        unit: '万㎡', comparisonPeriod: null,
      });
    }
    expect(JSON.stringify(forecast)).not.toMatch(/shares|同比|yoy|gradeB|illustrative/i);
    expect(forecast.chart[0].title).toContain('年内剩余');
    expect(forecast.appendix).toHaveLength(1);
    expect(forecast.appendix[0]).toMatchObject({
      scope: 'combined', year: '2026', data: 43, period: 'unconfirmed', outputs: [],
      provenance: {
        review: 'pending', status: 'forecast_total', periodKind: 'unconfirmed',
        observationPeriod: null, comparisonPeriod: null,
      },
    });
  });

  it('Q2 严格取自身两条序列，保留 2026F 原标签，不套用 Q3 的期间解释', async () => {
    const source = await readSource('2026Q2');
    const { chart, appendix } = resolveForecastPeriods(source, resolveEditionReview(source, q2Forecast));
    expect(chart.filter(row => row.scope === 'gradeA').map(row => row.data)).toEqual([95, 53, 17]);
    expect(chart.filter(row => row.scope === 'combined').map(row => row.data)).toEqual([101, 53, 17]);
    expect(chart.filter(row => row.year === '2026').map(row => row.period)).toEqual(['reported_year', 'reported_year']);
    expect(appendix).toEqual([]);
  });

  it('仅确认 43 的期间可以单独放行，七区争议仍暂停', async () => {
    const source = await readSource('2026Q3');
    const review = resolveEditionReview(source, { currentYear: { gradeA: 'remaining_year', combined: 'full_year' } });
    const result = resolveForecastPeriods(source, review);
    expect(review.vacancyRanking).toBe('paused');
    expect(result.chart.find(row => row.data === 43)?.period).toBe('full_year');
    expect(result.appendix).toHaveLength(0);
    expect(resolveForecastPeriods(source, resolveEditionReview(source, q3Pending)).appendix[0].period).toBe('unconfirmed');
  });

  it('两季的复核结果不能交叉用于供应预测', async () => {
    const [q2, q3] = await Promise.all([readSource('2026Q2'), readSource('2026Q3')]);
    expect(() => resolveForecastPeriods(q3, resolveEditionReview(q2, q2Forecast))).toThrow('期次');
    expect(() => resolveForecastPeriods(q2, resolveEditionReview(q3, q3Pending))).toThrow('期次');
  });

  it('复核配置缺失或期间不在允许列表时只进附录，不得引用', async () => {
    const source = await readSource('2026Q3');
    const missing = resolveEditionReview(source, { currentYear: { gradeA: 'remaining_year' } });
    expect(missing.currentYear.combined).toBe('unconfirmed');
    expect(resolveEditionReview(source, {}).currentYear).toEqual({
      gradeA: 'unconfirmed', combined: 'unconfirmed',
    });
    const review = resolveEditionReview(source, q3Pending);
    for (const currentYear of [undefined, {}, { combined: 'quarter' }, { combined: 'toString' }, { combined: null }]) {
      const malformed = { ...review, currentYear } as EditionReview;
      const { chart, appendix } = resolveForecastPeriods(source, malformed);
      expect(chart.every(row => row.year !== '2026')).toBe(true);
      expect(appendix.map(row => row.data)).toEqual([38, 43]);
      for (const row of appendix) {
        expect(row).toMatchObject({
          period: 'unconfirmed', outputs: [],
          provenance: { review: 'pending', periodKind: 'unconfirmed', observationPeriod: null },
        });
      }
    }
  });

  it.each(['2026Q2', '2026Q3'] as const)('%s 预测图表和附录与正式配置逐项一致', async edition => {
    const { currentYear } = editionReviewPolicies[edition];
    const { forecast, review } = await buildOfficialReport(edition);
    const year = edition.slice(0, 4);
    for (const scope of ['gradeA', 'combined'] as const) {
      const period = currentYear?.[scope] ?? 'unconfirmed';
      expect(review.currentYear[scope]).toBe(period);
      const pending = period === 'unconfirmed';
      const inChart = forecast.chart.filter(row => row.scope === scope && row.year === year);
      const inAppendix = forecast.appendix.filter(row => row.scope === scope && row.year === year);
      expect(inChart).toHaveLength(pending ? 0 : 1);
      expect(inAppendix).toHaveLength(pending ? 1 : 0);
      expect(inChart[0] ?? inAppendix[0]).toMatchObject({
        scope, year, period, outputs: pending ? [] : ['reading', 'print', 'pitch'],
        provenance: { periodKind: period, review: pending ? 'pending' : 'accepted' },
      });
    }
  });

  it('已核定期间保留输出资格，缺值不补零、不从前期借数', async () => {
    const source = await readSource('2026Q2');
    delete source.report.forecast.a['2026Q2'];
    source.report.forecast.ab['2026Q2'] = [null, 0, 17];
    const { chart } = resolveForecastPeriods(source, resolveEditionReview(source, q2Forecast));
    expect(chart.map(row => row.data)).toEqual([null, null, null, null, 0, 17]);
    expect(chart.filter(row => row.data === null).map(row => row.year)).toEqual(['2026', '2027', '2028', '2026']);
    for (const row of chart) expect(row.outputs).toEqual(['reading', 'print', 'pitch']);
    expect(chart.find(row => row.data === 0)?.outputs).toContain('reading');
  });

  it('年份错序、重复或数量错位时拒绝发布，避免将 43 移至其他年份', async () => {
    const source = await readSource('2026Q3');
    const forecast = source.report.forecast;
    const review = resolveEditionReview(source, q3Pending);
    forecast.years.reverse();
    expect(() => resolveForecastPeriods(source, review)).toThrow('预测年份');
    forecast.years = ['2026F', '2027F', '2027F'];
    expect(() => resolveForecastPeriods(source, review)).toThrow('预测年份');
    forecast.years[2] = '2028F';
    forecast.ab['2026Q3'].shift();
    expect(() => resolveForecastPeriods(source, review)).toThrow('预测值与年份不对应');
  });
});
