import { z } from 'zod';
import { computeLeaseCostModel, YUAN_PER_WAN } from './cost-model';
import { chartNumber } from './commercial-graphics';
import { pitchCopy, type PitchLanguage } from './locale';
import { pitchCostChart } from './themes';
import type { PitchChart } from './types';

const positiveArea = z.number().min(1).max(1_000_000);
const amount = z.number().min(0).max(1_000_000_000);
const shortText = z.string().trim().min(1).max(100);
const leaseCandidate = z.strictObject({
  buildingName: shortText,
  quoteRentPerSqmDay: z.number().min(0).max(1000),
  managementFeePerSqmMonth: z.number().min(0).max(10_000),
  rentFreeMonths: z.number().min(0).max(36),
  annualEscalationPct: z.number().min(-100).max(100),
  fitOutPerSqm: z.number().min(0).max(100_000),
});
export const trialLeaseSchema = z.strictObject({
  areaSqm: positiveArea,
  candidates: z.array(leaseCandidate).min(1).max(6),
});
export const clientBoxSchema = z.strictObject({
  x: z.number().nonnegative(), y: z.number().nonnegative(), w: z.number().positive(), h: z.number().positive(),
}).refine(({ x, y, w, h }) => x + w <= 960.001 && y + h <= 540.001);
const chartBox = clientBoxSchema.refine(box => box.w >= 260 && box.h >= 155);
const costFields = { ...trialLeaseSchema.shape, box: chartBox };
export const clientInteractionSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.enum(['cost-model', 'executive-summary']), ...costFields }),
  z.strictObject({
    kind: z.literal('cost-waterfall'), ...costFields, candidates: z.tuple([leaseCandidate]), netBox: clientBoxSchema.optional(),
    start: z.strictObject({ label: shortText, value: amount }),
    adjustments: z.array(z.strictObject({ label: shortText, value: z.number().min(-1e9).max(1e9) })).min(1).max(5),
    endLabel: shortText, budget: amount.optional(),
  }).refine(({ start, adjustments }) => {
    let balance = start.value;
    return adjustments.every(({ value }) => (balance += value) >= 0 && balance <= 1e9);
  }),
  z.strictObject({
    kind: z.literal('stacking-plan'),
    floors: z.array(z.strictObject({
      label: shortText, area: amount.optional(), status: z.enum(['target', 'available']), box: clientBoxSchema,
    })).min(1).max(30),
  }),
  z.strictObject({ kind: z.literal('closing-contact') }),
]);

export type ClientInteraction = z.infer<typeof clientInteractionSchema>;
export type TrialLease = z.infer<typeof trialLeaseSchema>;
export type CostInteraction = Extract<ClientInteraction, { candidates: unknown }>;
export type ClientFloors = Extract<ClientInteraction, { kind: 'stacking-plan' }>['floors'];

const clamp = (value: number, min: number, max: number, fallback: number) =>
  Number.isFinite(value) ? Math.max(min, Math.min(max, value)) : fallback;

export function trialLimits(model: CostInteraction) {
  const free = model.candidates.map(candidate => candidate.rentFreeMonths);
  return {
    areaSqm: model.areaSqm,
    freeMonths: free[0],
    relativeFreeMonths: free.some(months => months !== free[0]),
    minFreeDelta: -Math.min(...free),
    maxFreeDelta: 36 - Math.max(...free),
    minArea: Math.max(1, Math.floor(model.areaSqm / 2)),
    maxArea: Math.min(1_000_000, Math.ceil(model.areaSqm * 2)),
  };
}

export function priceClientLease(lease: TrialLease, areaSqm = lease.areaSqm, freeDelta = 0) {
  return computeLeaseCostModel({
    areaSqm, termMonths: 36, fitOutPerSqm: 0, depositMonths: 0,
  }, lease.candidates.map(candidate => ({
    ...candidate, submarket: candidate.buildingName, rentFreeMonths: clamp(candidate.rentFreeMonths + freeDelta, 0, 36, candidate.rentFreeMonths),
  }))).rows;
}

export function calculateClientTrial(model: CostInteraction, input: { areaSqm: number; freeMonths: number }, language?: PitchLanguage) {
  const baseline = trialLimits(model);
  const areaSqm = clamp(input.areaSqm, baseline.minArea, baseline.maxArea, baseline.areaSqm);
  const delta = clamp(input.freeMonths - baseline.freeMonths, baseline.minFreeDelta, baseline.maxFreeDelta, 0);
  const rows = priceClientLease(model, areaSqm, delta);

  if (model.kind !== 'cost-waterfall') {
    return { chart: { ...pitchCostChart(rows, language), type: 'stacked-bar' as const }, totals: rows.map(({ buildingName, totalCost }) => ({ buildingName, totalCost })) };
  }

  const unit = pitchCopy(language, '万元', 'RMB 10k');
  const areaRatio = areaSqm / baseline.areaSqm;
  const start = model.start.value * areaRatio;
  let target = start;
  const changes = model.adjustments.map(item => {
    const change = Math.max(-target, item.value * areaRatio);
    target += change;
    return change;
  });
  const rentDelta = (rows[0].totalRent - priceClientLease(model, areaSqm)[0].totalRent) / YUAN_PER_WAN;
  const additional = Math.max(-target, rentDelta);
  target += additional;
  const showFree = delta !== 0;
  const chart: PitchChart = {
    type: 'waterfall', unit, budget: model.budget,
    categories: [model.start.label, ...model.adjustments.map(item => item.label),
      ...(showFree ? [pitchCopy(language, '试算免租', 'Rent-free')] : []), model.endLabel],
    series: [{ name: unit, values: [start, ...changes, ...(showFree ? [additional] : []), target] }],
  };
  return { chart, totals: [{ buildingName: model.endLabel, totalCost: target * YUAN_PER_WAN }], net: target - start };
}

export function contiguousClientFloors(floors: ClientFloors, selected: ClientFloors[number]) {
  const ordinal = (label: string) => {
    const match = /^(?:L|F)?\s*(\d{1,3})\s*(?:层|F)?$/i.exec(label.trim());
    return match ? Number(match[1]) : undefined;
  };
  const index = ordinal(selected.label);
  if (index === undefined) return;
  const byNumber = new Map(floors.map(floor => [ordinal(floor.label), floor]));
  let low = index;
  let high = index;
  while (byNumber.has(low - 1)) low--;
  while (byNumber.has(high + 1)) high++;
  if (low === high) return;
  const group = Array.from({ length: high - low + 1 }, (_, i) => byNumber.get(low + i)!);
  const area = group.every(floor => floor.area !== undefined)
    ? ` · ${chartNumber(group.reduce((sum, floor) => sum + floor.area!, 0))} ㎡` : '';
  return `${group[0].label}–${group.at(-1)!.label}${area}`;
}
