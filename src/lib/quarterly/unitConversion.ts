/** submission.quarterly_submissions.vacancy_rate is percentage points (0..100).
 * official.building_metrics.vacancy_rate is a ratio (0..1). Never infer units from magnitude.
 */
export type VacancyPercent = number & { readonly __unit: 'submission' };
export type VacancyRatio = number & { readonly __unit: 'official' };

function bounded(value: number, max: number, code: string) {
  if (!Number.isFinite(value) || value < 0 || value > max) throw new RangeError(code);
}

export function vacancyPercentToRatio(pct: number): VacancyRatio {
  bounded(pct, 100, 'INVALID_VACANCY_PERCENT');
  return (pct / 100) as VacancyRatio;
}

export function vacancyRatioToPercent(ratio: number): VacancyPercent {
  bounded(ratio, 1, 'INVALID_VACANCY_RATIO');
  return (ratio * 100) as VacancyPercent;
}

/** Invalid historical values are unavailable for display and filters. */
export function officialVacancyPercent(ratio: number): VacancyPercent | null {
  return Number.isFinite(ratio) && ratio >= 0 && ratio <= 1 ? vacancyRatioToPercent(ratio) : null;
}

export function deriveVacancyPercentFromArea(vacantArea: number, totalArea: number): VacancyPercent {
  if (!Number.isFinite(totalArea) || totalArea <= 0) throw new RangeError('INVALID_TOTAL_AREA');
  bounded(vacantArea, totalArea, 'INVALID_VACANT_AREA');
  return vacancyRatioToPercent(vacantArea / totalArea);
}

export type QuarterlySubmissionMetrics = {
  vacant_area: number;
  total_area: number;
  vacancy_rate: number;
  asking_rent?: number | null;
  management_fee?: number | null;
  face_rent?: number | null;
  net_effective_rent?: number | null;
  rent_free_period?: number | null;
};

/** Validate a complete submission before publication. The tolerance is in percentage points. */
export function validateQuarterlyMetricUnits(row: QuarterlySubmissionMetrics, tolerance = 0.011): VacancyRatio {
  const ratio = vacancyPercentToRatio(row.vacancy_rate);
  const derived = deriveVacancyPercentFromArea(row.vacant_area, row.total_area);
  bounded(tolerance, 100, 'INVALID_VACANCY_TOLERANCE');
  if (Math.abs(row.vacancy_rate - derived) > tolerance + 1e-12) throw new RangeError('VACANCY_AREA_MISMATCH');
  for (const rent of [row.asking_rent, row.management_fee, row.face_rent, row.net_effective_rent]) {
    if (rent != null) bounded(rent, Number.MAX_VALUE, 'INVALID_RENT');
  }
  if (row.rent_free_period != null) bounded(row.rent_free_period, 36, 'INVALID_RENT_FREE_PERIOD');
  return ratio;
}
