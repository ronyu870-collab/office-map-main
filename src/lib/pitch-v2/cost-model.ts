import {
  leaseCostAssumptionsSchema, leaseCostCandidateSchema,
  type LeaseCostAssumptions, type LeaseCostCandidate, type LeaseCostModel,
} from './types';
import type { PitchOutlinePlan } from './outline-types';

export const DAYS_PER_RENT_MONTH = 365 / 12;
export const YUAN_PER_WAN = 10_000;
export const UNCONFIRMED_GUIDED_COST_INPUT = 1;
export const ESTIMATED_LEASE_AREA = 1000;
export const ESTIMATED_LEASE_TERM = 36;

export function currentLeaseCostAssumptions({ assumptions, scenarioAssumptions }: {
  assumptions: LeaseCostAssumptions; scenarioAssumptions?: Partial<LeaseCostAssumptions>;
}): LeaseCostAssumptions {
  return scenarioAssumptions ? { ...assumptions, ...scenarioAssumptions } : assumptions;
}

export function hasConfirmedLeaseCostAssumptions(plan: Pick<PitchOutlinePlan,
  'assumptions' | 'authoring' | 'briefMaterial' | 'confirmedCostFields' | 'areaEstimate'>) {
  const assumptions = leaseCostAssumptionsSchema.safeParse(plan.assumptions);
  if (!assumptions.success) return false;
  const defaultArea = plan.authoring ? UNCONFIRMED_GUIDED_COST_INPUT : ESTIMATED_LEASE_AREA;
  const defaultTerm = plan.authoring ? UNCONFIRMED_GUIDED_COST_INPUT : ESTIMATED_LEASE_TERM;
  const hasArea = plan.confirmedCostFields?.includes('areaSqm') || !plan.areaEstimate
    && (plan.briefMaterial?.areaSqm !== undefined || assumptions.data.areaSqm !== defaultArea);
  const hasTerm = plan.confirmedCostFields?.includes('termMonths') || plan.briefMaterial?.termMonths !== undefined
    || assumptions.data.termMonths !== defaultTerm;
  return hasArea && hasTerm;
}

// Historic map edits could be entered per day. Only the submitted monthly value
// matching the locked quarterly quote can be converted without guessing its unit.
export function confirmedDailyRent(locked: number | null, submittedMonthly?: number | null) {
  return locked !== null && locked > 0 && submittedMonthly === locked ? locked / DAYS_PER_RENT_MONTH : null;
}

export function computeLeaseCostModel(
  assumptions: LeaseCostAssumptions,
  candidates: readonly LeaseCostCandidate[],
): LeaseCostModel {
  const { areaSqm, termMonths, fitOutPerSqm, depositMonths } = leaseCostAssumptionsSchema.parse(assumptions);
  const priced = candidates.map((input) => {
    const candidate = leaseCostCandidateSchema.parse(input);
    const freeMonths = Math.min(termMonths, candidate.rentFreeMonths);
    const startMonthlyRent = areaSqm * candidate.quoteRentPerSqmDay * DAYS_PER_RENT_MONTH;
    const escalationFactor = 1 + candidate.annualEscalationPct / 100;
    const billableMonths = termMonths - freeMonths;
    let totalRent = 0;
    // Lease anniversaries run from commencement, including any up-front free rent.
    for (let year = Math.floor(freeMonths / 12); billableMonths > 0 && year * 12 < termMonths; year++) {
      const start = Math.max(year * 12, freeMonths);
      const end = Math.min((year + 1) * 12, termMonths);
      totalRent += (end - start) * startMonthlyRent * escalationFactor ** year;
    }
    const totalManagementFee = areaSqm * candidate.managementFeePerSqmMonth * termMonths;
    const recurringCost = totalRent + totalManagementFee;
    const appliedFitOutPerSqm = candidate.fitOutPerSqm ?? fitOutPerSqm;
    const fitOutCost = areaSqm * appliedFitOutPerSqm;
    const totalCost = recurringCost + fitOutCost;
    return {
      ...candidate, billableMonths, appliedFitOutPerSqm, totalRent, totalManagementFee,
      recurringCost, fitOutCost, totalCost, monthlyAverageCost: totalCost / termMonths,
      effectiveRentPerSqmDay: totalRent / (areaSqm * termMonths * DAYS_PER_RENT_MONTH),
      estimatedDeposit: startMonthlyRent * depositMonths,
    };
  }).sort((a, b) => a.totalCost - b.totalCost);

  const lowest = priced[0];
  const rows = priced.map((row, index) => ({
    ...row,
    rank: index + 1,
    differenceToLowestWan: (row.totalCost - lowest.totalCost) / YUAN_PER_WAN,
  }));
  const highest = rows.at(-1);
  return {
    rows,
    summary: {
      candidateCount: rows.length,
      lowestCostBuilding: lowest?.buildingName ?? null,
      lowestTotalCost: lowest?.totalCost ?? null,
      highestTotalCost: highest?.totalCost ?? null,
      spreadWan: highest?.differenceToLowestWan ?? 0,
    },
  };
}
