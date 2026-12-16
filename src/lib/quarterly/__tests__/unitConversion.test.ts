import { describe, expect, it } from 'vitest';
import { deriveVacancyPercentFromArea, officialVacancyPercent, validateQuarterlyMetricUnits, vacancyPercentToRatio, vacancyRatioToPercent } from '..';

describe('quarterly submission percentages and official ratios', () => {
  it.each([[0, 0], [0.5, 0.005], [1, 0.01], [12.5, 0.125], [100, 1]])('conserves %s percent', (pct, ratio) => {
    expect(vacancyPercentToRatio(pct)).toBe(ratio);
    expect(vacancyRatioToPercent(ratio)).toBe(pct);
    expect(deriveVacancyPercentFromArea(pct * 10, 1000)).toBe(pct);
    expect(validateQuarterlyMetricUnits({ total_area: 1000, vacant_area: pct * 10, vacancy_rate: pct })).toBe(ratio);
  });

  it('round trips every hundredth of a percentage point', () => {
    for (let i = 0; i <= 10000; i++) expect(vacancyRatioToPercent(vacancyPercentToRatio(i / 100))).toBeCloseTo(i / 100, 12);
  });

  it.each([-1, 101, NaN, Infinity, -Infinity])('rejects invalid input %s', value => {
    expect(() => vacancyPercentToRatio(value)).toThrow(RangeError);
    expect(() => vacancyRatioToPercent(value)).toThrow(RangeError);
    expect(officialVacancyPercent(value)).toBeNull();
  });

  it('never reinterprets invalid ratios and rejects inconsistent submissions', () => {
    expect(() => vacancyRatioToPercent(1.01)).toThrow();
    expect(officialVacancyPercent(12.5)).toBeNull();
    const row = { vacant_area: 1, total_area: 3, vacancy_rate: 33.33 };
    expect(validateQuarterlyMetricUnits({ ...row, face_rent: 0, rent_free_period: 36 })).toBeCloseTo(0.3333);
    for (const patch of [{ total_area: 0 }, { vacant_area: 4 }, { vacant_area: -1 }, { vacancy_rate: 0.3333 },
      { asking_rent: -1 }, { management_fee: Infinity }, { face_rent: -1 }, { net_effective_rent: NaN },
      { rent_free_period: 37 }, { rent_free_period: -1 }]) {
      expect(() => validateQuarterlyMetricUnits({ ...row, ...patch })).toThrow(RangeError);
    }
  });
});
