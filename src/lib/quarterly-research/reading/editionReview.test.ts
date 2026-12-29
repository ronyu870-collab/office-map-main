// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { readSource } from './readSource';
import { officialMetrics } from './comparison';
import * as reviews from './editionReview';
import { buildOfficialReport } from './officialReport';

const { resolveEditionReview } = reviews;
const pending = { currentYear: { gradeA: 'remaining_year', combined: 'unconfirmed' } } as const;
const confirmedPeriods = { gradeA: 'remaining_year', combined: 'remaining_year' } as const;
const disputed = [
  ['东城商务区', '+0.3%', 0.3, 20.8, 20.2, -0.6, 0.9],
  ['金融街', '-1.8%', -1.8, 9.1, 8.4, -0.7, -1.1],
  ['燕莎', '+1.0%', 1, 27.1, 27.3, 0.2, 0.8],
  ['中关村', '-1.1%', -1.1, 16.3, 13.5, -2.8, 1.7],
  ['望京-酒仙桥', '0.0%', 0, 16.8, 29.1, 12.3, -12.3],
  ['亚奥', '-2.4%', -2.4, 18.7, 18.3, -0.4, -2],
  ['丽泽', '-1.8%', -1.8, 19.4, 17.8, -1.6, -0.2],
] as const;
const confirmedAreas = Object.fromEntries(disputed.map(([area], index) => [
  area, { valuePp: index / 10, sourceRef: '核定样例' },
]));

describe('空置率原列与披露水平之差的集中复核', () => {
  it('Q3 只暂停七区环比，原列数值、两期水平、差值与出处同时保留', async () => {
    const source = await readSource('2026Q3');
    const review = resolveEditionReview(source, pending);
    const metrics = officialMetrics(source, review);
    expect(review).toMatchObject({ status: 'pending', vacancyRanking: 'paused' });
    expect(review.vacancyChanges).toHaveLength(7);
    for (const [area, reportedText, reportedPp, priorVacancy, currentVacancy, disclosedDifferencePp, gapPp] of disputed) {
      const entry = review.vacancyChanges.find(row => row.area === area);
      expect(entry).toMatchObject({
        reportedText, reportedPp, priorVacancy, currentVacancy, disclosedDifferencePp, gapPp,
        status: 'pending', approvedPp: null,
      });
      expect(entry?.sourceRefs).toEqual(['2026Q3:P09/S09', '2026Q2:S9']);
      expect(metrics.find(row => row.area === area)).toMatchObject({ vacancy: currentVacancy, vacancyQoqPp: null });
    }
    expect(metrics.find(row => row.area === '全市')?.vacancyQoqPp).toBe(2.3);
    expect(metrics.find(row => row.area === 'CBD')?.vacancyQoqPp).toBe(7.8);
    expect(JSON.stringify(metrics)).not.toMatch(/改善|恶化|color|direction/);
  });

  it('Q2 保留本期原列变化，不承接 Q3 的复核状态', async () => {
    const source = await readSource('2026Q2');
    const review = resolveEditionReview(source, { currentYear: { gradeA: 'reported_year', combined: 'reported_year' } });
    const metrics = officialMetrics(source, review);
    expect(review).toMatchObject({ status: 'accepted', vacancyRanking: 'available', vacancyChanges: [] });
    expect(metrics.find(row => row.area === 'CBD')?.vacancyQoqPp).toBe(-1.3);
    expect(metrics.find(row => row.area === '望京-酒仙桥')?.vacancyQoqPp).toBe(0);
  });

  it('只核定一个区时真实零值生效，其余六区及供应期间继续等待核定', async () => {
    const source = await readSource('2026Q3');
    const review = resolveEditionReview(source, {
      ...pending, vacancy: { 东城商务区: { valuePp: 0, sourceRef: '核定样例' } },
    });
    expect(review.vacancyRanking).toBe('paused');
    expect(review.vacancyChanges.filter(row => row.status === 'pending')).toHaveLength(6);
    const rows = officialMetrics(source, review);
    expect(rows.find(row => row.area === '东城商务区')?.vacancyQoqPp).toBe(0);
    expect(rows.find(row => row.area === '金融街')?.vacancyQoqPp).toBeNull();
    expect(review.currentYear.combined).toBe('unconfirmed');
    expect(resolveEditionReview(source, pending).vacancyChanges[0].approvedPp).toBeNull();
  });

  it('核定信息只需从一个配置出口传入即可更新正式指标、排名许可、图表和引用范围', async () => {
    const vacancy = confirmedAreas;
    const spy = vi.spyOn(reviews, 'resolveEditionReview').mockImplementationOnce(source =>
      resolveEditionReview(source, { vacancy, currentYear: confirmedPeriods }));
    try {
      const report = await buildOfficialReport('2026Q3');
      expect(spy).toHaveBeenCalledTimes(1);
      expect(report.review).toMatchObject({ vacancyRanking: 'available', status: 'accepted' });
      for (const [area, { valuePp }] of Object.entries(vacancy)) {
        expect(report.metrics.find(row => row.area === area)?.vacancyQoqPp).toBe(valuePp);
      }
      expect(report.review.vacancyChanges[0]).toMatchObject({
        reportedPp: 0.3, disclosedDifferencePp: -0.6, approvedPp: 0,
        sourceRefs: ['2026Q3:P09/S09', '2026Q2:S9', '核定样例'],
      });
      expect(report.forecast.appendix).toEqual([]);
      expect(report.forecast.chart.find(row => row.data === 43)).toMatchObject({
        period: 'remaining_year', outputs: ['reading', 'print', 'pitch'], provenance: { review: 'accepted' },
      });
    } finally {
      spy.mockRestore();
    }
  });

  it('七区逐一漏填时，即使其他六区和供应期间已核定，仍隔离漏项并暂停排名', async () => {
    const source = await readSource('2026Q3');
    for (const [missing] of disputed) {
      const vacancy = { ...confirmedAreas };
      delete vacancy[missing];
      const review = resolveEditionReview(source, { currentYear: confirmedPeriods, vacancy });
      expect(review).toMatchObject({ edition: '2026Q3', status: 'pending', vacancyRanking: 'paused' });
      expect(review.vacancyChanges).toHaveLength(7);
      expect(review.vacancyChanges.filter(row => row.status === 'pending').map(row => row.area)).toEqual([missing]);
      const incomplete = { ...review, vacancyChanges: review.vacancyChanges.filter(row => row.area !== missing) };
      for (const result of [review, incomplete]) {
        expect(officialMetrics(source, result).find(row => row.area === missing)?.vacancyQoqPp).toBeNull();
      }
    }
  });

  it('两季的复核结果不能交叉用于正式指标', async () => {
    const [q2, q3] = await Promise.all([readSource('2026Q2'), readSource('2026Q3')]);
    expect(() => officialMetrics(q3, resolveEditionReview(q2, {}))).toThrow('期次');
    expect(() => officialMetrics(q2, resolveEditionReview(q3, pending))).toThrow('期次');
  });

  it.each(['2026Q2', '2026Q3'] as const)('%s 正式报告遵循该期的实际配置', async edition => {
    const { vacancy } = reviews.editionReviewPolicies[edition];
    const { review, metrics } = await buildOfficialReport(edition);
    const areas = edition === '2026Q3' ? disputed.map(([area]) => area) : [];
    expect(review.edition).toBe(edition);
    expect(review.vacancyChanges.map(row => row.area)).toEqual(areas);
    const pendingChange = areas.some(area => !vacancy?.[area]);
    expect(review.vacancyRanking).toBe(pendingChange ? 'paused' : 'available');
    const pendingPeriod = Object.values(review.currentYear).includes('unconfirmed');
    expect(review.status).toBe(pendingChange || pendingPeriod ? 'pending' : 'accepted');
    for (const area of areas) {
      const decision = vacancy?.[area];
      const approvedPp = decision?.valuePp ?? null;
      expect(review.vacancyChanges.find(row => row.area === area)).toMatchObject({
        status: decision ? 'accepted' : 'pending', approvedPp,
      });
      expect(metrics.find(row => row.area === area)?.vacancyQoqPp).toBe(approvedPp);
    }
  });

  it('缺正式水平时不补零，拒绝没有出处或越界的核定值', async () => {
    const source = await readSource('2026Q3');
    source.pack.prior_disclosed.find(row => row.area === '燕莎')!.vacancy = null;
    expect(resolveEditionReview(source, pending).vacancyChanges.find(row => row.area === '燕莎')).toMatchObject({
      priorVacancy: null, disclosedDifferencePp: null, gapPp: null, status: 'pending',
    });
    for (const decision of [{ valuePp: 1, sourceRef: '' }, { valuePp: 101, sourceRef: '核定样例' }]) {
      expect(() => resolveEditionReview(source, { ...pending, vacancy: { 燕莎: decision } })).toThrow();
    }
  });
});
