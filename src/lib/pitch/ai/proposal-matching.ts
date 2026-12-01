import { z } from "zod";
import { Decimal } from "@/src/lib/intelligence/query/decimal";
import type { ProposalArea, ProposalBudget, ProposalRange, ProposalRequirements } from "./proposal-requirements";

type Price = {
  value: number;
  unit: ProposalBudget["unit"];
  period: NonNullable<ProposalBudget["period"]>;
  basis: Exclude<ProposalBudget["basis"], "unknown">;
  tax?: ProposalBudget["tax"];
  managementFee?: ProposalBudget["managementFee"];
  areaBasis?: ProposalArea["basis"];
  billingDaysPerMonth?: number;
};

export const proposalInventoryRelationSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.enum(["component", "combined_option"]), groupKey: z.string().min(1).max(100) }),
  z.strictObject({ kind: z.literal("unverified") }),
]);
type ProposalInventoryRelation = z.infer<typeof proposalInventoryRelationSchema>;

export type ProposalMatchingUnit = {
  label: string;
  areaSqm: number | null;
  areaBasis: ProposalArea["basis"];
  quote: Price | null;
  availability: "available" | "unavailable" | "unknown";
  asOf: string | null;
  validThrough: string | null;
  sourceLabel: string;
  sourceVersion: string;
  sourceRow: string;
  inventoryRelation?: ProposalInventoryRelation;
  deliveryCondition?: string;
};

const quarterSchema = z.strictObject({
  period: z.string().regex(/^20\d{2}-Q[1-4]$/),
  sourceLabel: z.string().min(1),
  netEffectiveRent: z.number().positive().nullable(),
  vacantArea: z.number().nonnegative().nullable(),
});
export type ProposalMatchingQuarter = z.infer<typeof quarterSchema>;
const inventoryRestrictionSchema = z.enum(["component", "unverified"]);
type InventoryRestriction = z.infer<typeof inventoryRestrictionSchema>;

export type ProposalMatchingCandidate = {
  id: string;
  name: string;
  explicit?: boolean;
  units?: readonly ProposalMatchingUnit[];
  quarter?: ProposalMatchingQuarter;
};

export const proposalCandidateReviewSchema = z.strictObject({
  id: z.string().min(1),
  name: z.string().min(1),
  explicit: z.boolean(),
  status: z.enum(["exact", "relaxed", "reference", "unverified", "outside"]),
  tier: z.union([z.literal(0), z.literal(5), z.literal(10)]).nullable(),
  reason: z.string().min(1),
  unit: z.strictObject({
    label: z.string().min(1),
    asOf: z.iso.date(),
    sourceLabel: z.string().min(1),
    sourceVersion: z.string().min(1),
    sourceRow: z.string().min(1),
    areaSqm: z.number().positive(),
    quoteLabel: z.string().min(1),
    budget: z.number().nonnegative().nullable(),
    areaDelta: z.number(),
    budgetDelta: z.number(),
    inventoryRelation: proposalInventoryRelationSchema.optional(),
    deliveryCondition: z.string().min(1).max(100).optional(),
  }).optional(),
  quarter: quarterSchema.optional(),
  inventoryRestriction: inventoryRestrictionSchema.optional(),
});
export type ProposalCandidateReview = z.infer<typeof proposalCandidateReviewSchema>;

type Language = "zh" | "en";
type EligibleUnit = ProposalMatchingUnit & { asOf: string; areaSqm: number; areaBasis: NonNullable<ProposalArea["basis"]>; quote: Price };
type Difference = { delta: number; ratio: Decimal; blocked: boolean };
type Assessment = { review: ProposalCandidateReview; differences: Difference[]; targetDistance: number };
const day = z.iso.date();
const one = Decimal.parse(1)!;
const twelve = Decimal.parse(12)!;
const zero = Decimal.zero();
const fivePercent = Decimal.parse("0.05")!;
const tenPercent = Decimal.parse("0.10")!;
const rankByStatus = { exact: 0, relaxed: 1, reference: 2, unverified: 3, outside: 4 } as const;

const areaBasisNames = {
  gross: ["建筑面积", "gross area"],
  usable: ["使用面积", "usable area"],
  office: ["办公面积", "office area"],
  leasable: ["计租面积", "leasable area"],
} as const;
const priceBasisNames = {
  asking: ["报价租金", "asking rent"],
  "net-effective": ["净有效租金", "net effective rent"],
  "all-in": ["综合费用", "occupancy cost"],
  unknown: ["预算口径待确认", "budget basis unconfirmed"],
} as const;
const periodNames = { day: ["天", "day"], month: ["月", "month"], year: ["年", "year"] } as const;
const localized = (names: readonly [string, string], language: Language) => names[language === "en" ? 1 : 0];
const format = (value: number, language: Language) => value.toLocaleString(language === "en" ? "en-US" : "zh-CN", { maximumFractionDigits: 8 });

export function inventoryRestrictionNote(restriction: InventoryRestriction | undefined, language: Language) {
  if (restriction === "component") return localized(["组合明细须核实能否单独出租", "Confirm whether individual components can be leased separately"], language);
  return restriction === "unverified" ? localized(["组合出租关系待核实", "Confirm the leasing arrangement"], language) : "";
}

function eligible(unit: ProposalMatchingUnit, asOfDate: string): unit is EligibleUnit {
  return (!unit.inventoryRelation || unit.inventoryRelation.kind === "combined_option")
    && unit.availability === "available" && !!unit.areaBasis && unit.areaSqm !== null
    && Number.isFinite(unit.areaSqm) && unit.areaSqm > 0 && !!unit.quote && Number.isFinite(unit.quote.value)
    && unit.quote.value >= 0 && !!unit.asOf && !!unit.validThrough && day.safeParse(unit.asOf).success
    && day.safeParse(unit.validThrough).success && unit.asOf <= asOfDate && asOfDate <= unit.validThrough
    && !!unit.label.trim() && !!unit.sourceLabel.trim() && !!unit.sourceVersion.trim() && !!unit.sourceRow.trim();
}

function convertQuote(unit: EligibleUnit, budget: ProposalBudget) {
  const { quote, areaBasis, areaSqm } = unit;
  if (!budget.period || budget.basis === "unknown" || budget.basis !== quote.basis
    || (budget.tax && budget.tax !== quote.tax) || (budget.managementFee && budget.managementFee !== quote.managementFee)) return null;

  let price = Decimal.parse(quote.value);
  const area = Decimal.parse(areaSqm);
  if (!price || !area) return null;
  if (quote.unit !== budget.unit) {
    if (!quote.areaBasis || quote.areaBasis !== areaBasis) return null;
    price = quote.unit === "sqm" ? price.multiply(area) : price.divide(area);
  }
  if (quote.period === budget.period) return price;
  const days = quote.billingDaysPerMonth;
  if ((quote.period === "day" || budget.period === "day") && (!days || !Number.isFinite(days) || days < 28 || days > 31)) return null;
  const months = { day: Decimal.parse(days) ?? one, month: one, year: one.divide(twelve) };
  return price.multiply(months[quote.period]).divide(months[budget.period]);
}

function difference(value: Decimal, range: ProposalRange): Difference {
  const min = Decimal.parse(range.min);
  const max = Decimal.parse(range.max);
  const hardLower = Decimal.parse(range.hardLower?.value);
  const hardUpper = Decimal.parse(range.hardUpper?.value);
  const violatesLower = hardLower && (value.compare(hardLower) < 0 || (range.hardLower?.exclusive && value.compare(hardLower) === 0));
  const violatesUpper = hardUpper && (value.compare(hardUpper) > 0 || (range.hardUpper?.exclusive && value.compare(hardUpper) === 0));
  if (min && (value.compare(min) < 0 || (range.exclusiveMin && value.compare(min) === 0))) {
    return { delta: value.subtract(min).toNumber(), ratio: min.subtract(value).divide(min), blocked: range.hardMin || !!violatesLower };
  }
  if (max && (value.compare(max) > 0 || (range.exclusiveMax && value.compare(max) === 0))) {
    return { delta: value.subtract(max).toNumber(), ratio: value.subtract(max).divide(max), blocked: range.hardMax || !!violatesUpper };
  }
  return { delta: 0, ratio: zero, blocked: false };
}

function priceText(value: number, unit: Price["unit"], period: Price["period"], language: Language) {
  const rate = localized(periodNames[period], language);
  return language === "en"
    ? `CNY ${format(value, language)}${unit === "sqm" ? "/m²" : ""}/${rate}`
    : `${format(value, language)}元${unit === "sqm" ? "/㎡" : ""}/${rate}`;
}

function quoteText(quote: Price, language: Language) {
  const fees: readonly (readonly [string, string])[] = [
    quote.managementFee ? (quote.managementFee === "included" ? ["含物业费", "includes management fee"] : ["不含物业费", "excludes management fee"]) : ["物业费口径未注明", "management fee unspecified"],
    quote.tax ? (quote.tax === "included" ? ["含税", "tax included"] : ["不含税", "tax excluded"]) : ["税费口径未注明", "tax unspecified"],
  ];
  return [
    `${localized(priceBasisNames[quote.basis], language)} ${priceText(quote.value, quote.unit, quote.period, language)}`,
    ...fees.map(fee => localized(fee, language)),
  ].join(language === "en" ? ", " : "，");
}

function reviewUnit(unit: EligibleUnit, requirements: ProposalRequirements, language: Language): Omit<Assessment, "review"> & {
  detail: NonNullable<ProposalCandidateReview["unit"]>; status: ProposalCandidateReview["status"]; tier: ProposalCandidateReview["tier"]; reason: string;
} | null {
  const { area, budget } = requirements;
  if (area?.basis && area.basis !== unit.areaBasis) return null;
  const exactArea = Decimal.parse(unit.areaSqm);
  if (!exactArea) return null;
  const exactCost = budget ? convertQuote(unit, budget) : null;
  if (budget && !exactCost) return null;
  const cost = exactCost?.toNumber() ?? null;
  const areaDifference = area ? difference(exactArea, area) : null;
  const budgetDifference = budget && exactCost ? difference(exactCost, budget) : null;
  const differences = [areaDifference, budgetDifference].filter((value): value is Difference => value !== null);
  const maximum = differences.reduce((max, value) => max.compare(value.ratio) < 0 ? value.ratio : max, zero);
  const blocked = differences.some(value => value.blocked);
  const tier = blocked || maximum.compare(tenPercent) > 0 ? null : maximum.compare(zero) === 0 ? 0 : maximum.compare(fivePercent) <= 0 ? 5 : 10;
  const status = tier === null ? "outside" : tier === 0 ? "exact" : "relaxed";
  const quoteLabel = quoteText(unit.quote, language);
  const budgetDelta = budgetDifference?.delta ?? 0;
  const areaDelta = areaDifference?.delta ?? 0;
  const targetDistance = [
    area?.target ? (Math.abs(unit.areaSqm - area.target) / area.target) : 0,
    budget?.target && cost !== null ? Math.abs(cost - budget.target) / budget.target : 0,
  ].reduce((total, value) => total + value, 0);
  const detail = { label: unit.label, asOf: unit.asOf, sourceLabel: unit.sourceLabel, sourceVersion: unit.sourceVersion, sourceRow: unit.sourceRow,
    areaSqm: unit.areaSqm, quoteLabel, budget: cost, areaDelta, budgetDelta,
    ...(unit.inventoryRelation && { inventoryRelation: unit.inventoryRelation }),
    ...(unit.deliveryCondition && { deliveryCondition: unit.deliveryCondition }) };
  const areaText = `${localized(areaBasisNames[unit.areaBasis], language)} ${format(unit.areaSqm, language)}${language === "en" ? " m²" : "㎡"}`;
  const budgetText = budget && budget.period && cost !== null
    ? `${language === "en" ? "Comparable" : "按需求口径折算"} ${priceText(cost, budget.unit, budget.period, language)}`
    : "";
  const areaGap = areaDelta ? (language === "en" ? `area ${areaDelta > 0 ? "over" : "under"} by ${format(Math.abs(areaDelta), language)} m²`
    : `面积${areaDelta > 0 ? "超出" : "少于"}边界 ${format(Math.abs(areaDelta), language)}㎡`) : "";
  const budgetGap = budgetDelta && budget?.period
    ? (language === "en" ? `budget ${budgetDelta > 0 ? "over" : "under"} by ${priceText(Math.abs(budgetDelta), budget.unit, budget.period, language)}`
      : `预算${budgetDelta > 0 ? "超出" : "少于"}边界 ${priceText(Math.abs(budgetDelta), budget.unit, budget.period, language)}`) : "";
  const date = language === "en" ? `${unit.sourceLabel}, as of ${unit.asOf}` : `${unit.sourceLabel} · 截至 ${unit.asOf}`;
  const hardLimit = blocked ? (language === "en" ? "Outside a hard limit" : "超出硬性条件") : "";
  const combined = unit.inventoryRelation?.kind === "combined_option"
    ? localized(["业主列明的组合出租方案，按整组核算", "Owner-listed combined option, evaluated as a whole"], language) : "";
  const delivery = unit.deliveryCondition
    ? `${localized(["交付条件", "Delivery conditions"], language)} ${unit.deliveryCondition}` : "";
  return { differences, targetDistance, detail, status, tier,
    reason: [unit.label, combined, areaText, quoteLabel, budgetText, areaGap, budgetGap, hardLimit, delivery, date].filter(Boolean).join(" · ") };
}

function compareAssessments(left: Assessment, right: Assessment) {
  const ratios = ({ differences }: Assessment) => differences.filter(value => value.ratio.compare(zero) > 0)
    .map(value => value.ratio).sort((a, b) => b.compare(a));
  const leftRatios = ratios(left);
  const rightRatios = ratios(right);
  return rankByStatus[left.review.status] - rankByStatus[right.review.status]
    || (left.review.tier ?? 0) - (right.review.tier ?? 0)
    || leftRatios.length - rightRatios.length
    || (leftRatios[0] ?? zero).compare(rightRatios[0] ?? zero)
    || leftRatios.reduce((sum, value) => sum.add(value), zero).compare(rightRatios.reduce((sum, value) => sum.add(value), zero))
    || (left.review.status === "exact" ? left.targetDistance - right.targetDistance : 0)
    || left.review.id.localeCompare(right.review.id, "en")
    || (left.review.unit?.sourceVersion ?? "").localeCompare(right.review.unit?.sourceVersion ?? "", "en")
    || (left.review.unit?.sourceRow ?? "").localeCompare(right.review.unit?.sourceRow ?? "", "en");
}

function quarterReason(quarter: ProposalMatchingQuarter, language: Language) {
  const area = quarter.vacantArea !== null ? `${language === "en" ? "quarterly vacant area" : "季度空置面积"} ${format(quarter.vacantArea, language)}㎡` : "";
  const cost = quarter.netEffectiveRent !== null
    ? `${localized(priceBasisNames["net-effective"], language)} ${priceText(quarter.netEffectiveRent, "sqm", "month", language)}` : "";
  const caution = language === "en" ? "Available units and quotes need verification" : "具体可租单元和报价待核验";
  return [quarter.sourceLabel, quarter.period, area, cost, caution].filter(Boolean).join(" · ");
}

export function rankProposalCandidates(
  requirements: ProposalRequirements, candidates: readonly ProposalMatchingCandidate[], asOfDate: string, language: Language = "zh",
): ProposalCandidateReview[] {
  const canAssess = !requirements.ambiguities.length && !!(requirements.area || requirements.budget) && day.safeParse(asOfDate).success;
  return candidates.map((candidate): Assessment => {
    const common = { id: candidate.id, name: candidate.name, explicit: candidate.explicit ?? false };
    const units = canAssess ? (candidate.units ?? []).flatMap(unit => {
      const match = eligible(unit, asOfDate) ? reviewUnit(unit, requirements, language) : null;
      if (!match) return [];
      const { detail, status, tier, reason, differences, targetDistance } = match;
      return [{ review: { ...common, status, tier, reason, unit: detail }, differences, targetDistance }];
    }) : [];
    const best = units.sort(compareAssessments)[0];
    if (best) return best;
    const quarter = candidate.quarter && quarterSchema.safeParse(candidate.quarter).success
      && (candidate.quarter.netEffectiveRent !== null || candidate.quarter.vacantArea !== null) ? candidate.quarter : undefined;
    const inventoryRestriction = candidate.units?.some(unit => unit.inventoryRelation?.kind === "component") ? "component"
      : candidate.units?.some(unit => unit.inventoryRelation?.kind === "unverified") ? "unverified" : undefined;
    const restriction = inventoryRestrictionNote(inventoryRestriction, language);
    const noEvidence = localized(["缺少时效、面积与报价口径均可核验的房源资料", "No verified availability record with comparable area, quote and validity"], language);
    const reason = quarter ? [quarterReason(quarter, language), restriction].filter(Boolean).join(" · ") : restriction || noEvidence;
    return { review: { ...common, tier: null, status: quarter ? "reference" : "unverified", reason,
      ...(quarter && { quarter }), ...(inventoryRestriction && { inventoryRestriction }) }, differences: [], targetDistance: 0 };
  }).sort(compareAssessments).map(({ review }) => review);
}
