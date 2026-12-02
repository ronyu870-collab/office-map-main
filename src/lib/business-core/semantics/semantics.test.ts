import { describe, expect, it } from 'vitest';
import { syntheticQ3 } from './coverage.fixture';
import { assessPeriodCoverage, latestFormalQuarter, metricSemantics, officeGrade } from './index';

const q2 = { year: 2026, quarter: 2 };

describe('formal market semantics', () => {
  it('keeps classification, formula and source boundaries machine-readable', () => {
    expect(['P', 'A', 'B', 'BP', 'unknown'].map(officeGrade)).toEqual(['a', 'a', 'b', 'park', 'other']);
    expect(metricSemantics.netEffectiveRent.unit).toBe('CNY/m2/month');
    expect(metricSemantics.vacancyRate.deltaUnit).toBe('percentage_point');
    expect(metricSemantics.netAbsorption.excludes).toContain('成交面积');
    expect(metricSemantics.newSupply.availability).toBe('requires_verified_research_source');
    expect(metricSemantics.tenantCumulativeArea.basis).not.toBe(metricSemantics.transactionArea.basis);
    expect([metricSemantics.grossBuildingArea.field, metricSemantics.grossOfficeArea.field, metricSemantics.leasableArea.field])
      .toEqual(['gfaTotal', 'gfaOffice', 'leasableArea']);
  });

  it('retains Q3 partial coverage and never fills it with submitted/reference rows', () => {
    const assessed = assessPeriodCoverage(syntheticQ3, { formalPeriods: [q2] });
    expect(assessed).toMatchObject({
      formalStatus: 'insufficient_coverage', formalBuildings: 2, coverageRatio: 2 / 36,
      reference: { buildings: 36 }, conflictingBuildings: 1, comparability: 'unverified', latestFormal: { year: 2026, quarter: 3 },
    });
    const noFormal = { ...syntheticQ3, formal: { ...syntheticQ3.formal, valid_buildings: 0 } };
    expect(assessPeriodCoverage(noFormal, { formalPeriods: [q2] })).toMatchObject({
      latestFormal: q2, historical: false, formalStatus: 'no_formal_sample', comparability: 'no_formal_sample',
    });
    expect(latestFormalQuarter([])).toBeNull();
    expect(latestFormalQuarter([{ year: 2025, quarter: 4 }, q2, { year: 2026, quarter: 1 }])).toEqual(q2);
  });

  it('requires aligned methodology and real overlap for paired comparisons', () => {
    const q4 = { year: 2026, quarter: 4 };
    const comparison = { populationAligned: true, methodologyAligned: true, validPairedBuildings: 1 };
    expect(assessPeriodCoverage(syntheticQ3, { formalPeriods: [q4], comparison })).toMatchObject({
      historical: true, comparability: 'paired_sample_only',
    });
    expect(assessPeriodCoverage(syntheticQ3, { comparison: { ...comparison, validPairedBuildings: 3 } }).comparability).toBe('unverified');
    expect(() => assessPeriodCoverage({ ...syntheticQ3, catalog_buildings: 1 })).toThrow('PERIOD_COVERAGE_INVALID');
  });
});
