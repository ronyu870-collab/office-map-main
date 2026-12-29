import { reportedCell, type QuarterSource } from './readSource';
import type { EditionReview, ForecastPeriod, VacancyReview } from './types';

const Q3_DISPUTED_AREAS = Object.freeze([
  '东城商务区', '金融街', '燕莎', '中关村', '望京-酒仙桥', '亚奥', '丽泽',
] as const);
type DisputedArea = typeof Q3_DISPUTED_AREAS[number];

export function disputedAreas(edition: QuarterSource['edition']): readonly DisputedArea[] {
  return edition === '2026Q3' ? Q3_DISPUTED_AREAS : [];
}

type Confirmation = Readonly<{ valuePp: number; sourceRef: string }>;
type ReviewPolicy = Readonly<{
  vacancy?: Readonly<Partial<Record<DisputedArea, Confirmation>>>;
  currentYear?: Partial<EditionReview['currentYear']>;
}>;

// 只回填已核定的 { valuePp, sourceRef }。漏填始终待核，名单独立于核定结果。
// 供应期间单独核定。Q2 原表仅标 2026F，保留原年度标签，不推断覆盖月份。
export const editionReviewPolicies: Readonly<Record<QuarterSource['edition'], ReviewPolicy>> = {
  '2026Q2': {
    currentYear: { gradeA: 'reported_year', combined: 'reported_year' },
  },
  '2026Q3': {
    vacancy: {},
    currentYear: { gradeA: 'remaining_year', combined: 'unconfirmed' },
  },
};

export function forecastPeriod(value: unknown): ForecastPeriod {
  return value === 'remaining_year' || value === 'full_year' || value === 'reported_year' ? value : 'unconfirmed';
}

function difference(current: number | null, prior: number | null) {
  return current == null || prior == null ? null : Number((current - prior).toFixed(2));
}

export function resolveEditionReview(
  { edition, pack, report }: QuarterSource,
  policy: ReviewPolicy = editionReviewPolicies[edition],
): EditionReview {
  const currentYear = {
    gradeA: forecastPeriod(policy.currentYear?.gradeA),
    combined: forecastPeriod(policy.currentYear?.combined),
  };
  const vacancyChanges = disputedAreas(edition).map((area): VacancyReview => {
    const confirmation = policy.vacancy?.[area];
    const current = pack.metrics.find(row => row.area === area && row.period === edition);
    const prior = pack.prior_disclosed.find(row => row.area === area && row.period === report.previous_id);
    const currentVacancy = reportedCell(current, 'vacancy');
    const priorVacancy = reportedCell(prior, 'vacancy');
    const reportedPp = current?.vacancy_qoq_original ?? reportedCell(current, 'vacancy_qoq_reported');
    const disclosedDifferencePp = difference(currentVacancy, priorVacancy);
    if (confirmation && (!Number.isFinite(confirmation.valuePp) || Math.abs(confirmation.valuePp) > 100
      || !confirmation.sourceRef.trim())) {
      throw new Error('核定环比须有数值和来源');
    }
    return {
      area, reportedPp, currentVacancy, priorVacancy, disclosedDifferencePp,
      reportedText: current?.vacancy_qoq_reported == null ? null : String(current.vacancy_qoq_reported),
      gapPp: difference(reportedPp, disclosedDifferencePp),
      status: confirmation ? 'accepted' : 'pending',
      approvedPp: confirmation?.valuePp ?? null,
      sourceRefs: [current?.source, prior?.source, confirmation?.sourceRef].filter(
        (value): value is string => !!value,
      ),
    };
  });
  const pending = vacancyChanges.some(change => change.status === 'pending');
  return {
    edition,
    status: pending || Object.values(currentYear).includes('unconfirmed') ? 'pending' : 'accepted',
    vacancyRanking: pending ? 'paused' : 'available',
    vacancyChanges,
    currentYear,
  };
}
