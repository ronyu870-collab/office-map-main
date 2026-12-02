import { FORMAL_QUARTER_SAMPLE_POLICY } from '../../marketSamplePolicy';
import { quarterKey, type Quarter } from '../../intelligence/query/contracts';
import type { QuarterlyCoverage } from '../../intelligence/query/quarterlySources';
import { FORMULAS, numericFields } from '../../intelligence/query/registry';

export { officeGrade } from '@/src/app/map/model/marketIdentity';

export const BUSINESS_SEMANTICS_VERSION = 'business-semantics/1';
export const metricSemantics = {
  netEffectiveRent: {
    ...numericFields.netEffectiveRent, basis: FORMULAS.rent, input: '同季度正净有效租金以同楼宇正总面积加权',
    excludes: ['表面租金', '报价', '未核验成交有效租金'],
  },
  vacancyRate: {
    unit: 'ratio', basis: FORMULAS.vacancy, input: '同记录有效空置面积之和除以对应总面积之和',
    deltaUnit: 'percentage_point', excludes: ['地图估算空置率', '实时可租面积'],
  },
  netAbsorption: {
    unit: 'm2', basis: 'net-change-in-occupied-office-area', input: '可比统计范围内，期末已占用面积减期初已占用面积',
    excludes: ['成交面积', '新租面积', '潜在需求'], availability: 'requires_verified_research_source',
  },
  newSupply: {
    unit: 'm2', basis: 'office-stock-entered-market-during-period', input: '统计期内按已核验口径实际入市的新增办公供应面积',
    excludes: ['预计供应', '未发布季度填报', '存量总面积'], availability: 'requires_verified_research_source',
  },
  transactionArea: { unit: 'm2', basis: 'single-transaction', input: '单笔成交记录面积，须保留期间精度和校验状态' },
  tenantCumulativeArea: {
    unit: 'm2', basis: 'verified-tenant-and-period-deduplicated-sum', input: '已核实同一租户、明确期间、按已核验重复关系去重后的有效面积合计',
    availability: 'requires_verified_tenant_identity', excludes: ['按名称猜测合并', '单笔成交排名'],
  },
  grossBuildingArea: { unit: 'm2', basis: 'brochure-gfa-total', field: 'gfaTotal', input: '楼书总建筑面积' },
  grossOfficeArea: { unit: 'm2', basis: 'brochure-gfa-office', field: 'gfaOffice', input: '楼书办公用途建筑面积' },
  leasableArea: {
    unit: 'm2', basis: 'catalog-leasable-area', field: 'leasableArea', input: '目录可租面积',
    excludes: ['实时可租单元面积', '季度空置面积', '总建筑面积'],
  },
  quarterlyTotalArea: { ...numericFields.totalArea, basis: FORMULAS.totalArea, input: '同季度入样楼宇统计面积' },
} as const;

export const officeGradeSemantics = {
  a: { label: '甲级（含超甲级）', catalogCodes: ['A', 'P'] },
  b: { label: '乙级', catalogCodes: ['B'] },
  park: { label: '产业园', catalogCodes: ['BP'] },
} as const;

export const formalQuarterSemantics = {
  ...FORMAL_QUARTER_SAMPLE_POLICY,
  source: 'building_metrics',
  lockRequired: true,
  draftAllowed: false,
  availability: 'latest_eligible_period_for_same_authorized_scope_and_metric',
} as const;

/** Pass periods from the authorized availability reader for the same fields and scope. */
export function latestFormalQuarter(periods: readonly Quarter[]): Quarter | null {
  const latest = periods.reduce<Quarter | null>((current, period) =>
    !current || quarterKey(period) > quarterKey(current) ? period : current, null);
  return latest && { ...latest };
}

/** Catalog population coverage is descriptive. Comparability needs separately verified aligned samples. */
export function assessPeriodCoverage(coverage: QuarterlyCoverage, options: Readonly<{
  formalPeriods?: readonly Quarter[];
  comparison?: Readonly<{ populationAligned: boolean; methodologyAligned: boolean; validPairedBuildings: number }>;
}> = {}) {
  const period = { year: coverage.year, quarter: coverage.quarter };
  const count = coverage.formal.valid_buildings;
  const population = coverage.catalog_buildings;
  if (!Number.isSafeInteger(count) || !Number.isSafeInteger(population) || count < 0 || count > population) {
    throw new Error('PERIOD_COVERAGE_INVALID');
  }
  const latest = latestFormalQuarter([...(options.formalPeriods ?? []), ...(count ? [period] : [])]);
  const comparison = options.comparison;
  return {
    period, latestFormal: latest,
    formalStatus: count === 0 ? 'no_formal_sample' : count < population ? 'insufficient_coverage' : 'full_catalog_coverage',
    formalBuildings: count, catalogBuildings: population, coverageRatio: population ? count / population : null,
    reference: { source: coverage.submitted.source, buildings: coverage.submitted.buildings, latestFieldComplete: coverage.submitted.latest_field_complete },
    conflictingBuildings: coverage.overlap.conflicting_values,
    historical: latest !== null && quarterKey(period) < quarterKey(latest),
    comparability: count === 0 ? 'no_formal_sample' : comparison?.populationAligned && comparison.methodologyAligned
      && Number.isSafeInteger(comparison.validPairedBuildings) && comparison.validPairedBuildings > 0
      && comparison.validPairedBuildings <= count ? 'paired_sample_only' : 'unverified',
  } as const;
}
