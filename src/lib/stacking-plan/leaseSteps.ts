import { z } from 'zod';

const amount = z.number().nonnegative().max(1_000_000_000).nullish();
const date = z.iso.date().nullable();
export const leaseSteps = z.array(z.strictObject({
  start: date, end: date, face_rent_monthly: amount, monthly_total_rent: amount, area_sqm: amount,
  currency: z.string().max(12).optional(), unit: z.string().max(24).optional(),
}).refine(step => !step.start || !step.end || step.start <= step.end)).max(100);
export type LeaseStep = z.infer<typeof leaseSteps>[number];
export type LeaseStepInput = Omit<LeaseStep, 'face_rent_monthly' | 'monthly_total_rent' | 'area_sqm'> & {
  face_rent_monthly?: string; monthly_total_rent?: string; area_sqm?: string;
};

const numeric = ['face_rent_monthly', 'monthly_total_rent', 'area_sqm'] as const;
export function editSteps(steps: LeaseStep[]): LeaseStepInput[] {
  return steps.map(step => ({ ...step, face_rent_monthly: String(step.face_rent_monthly ?? ''),
    monthly_total_rent: String(step.monthly_total_rent ?? ''), area_sqm: String(step.area_sqm ?? '') }));
}
export function readSteps(steps: LeaseStepInput[]) {
  return leaseSteps.safeParse(steps.map(step => ({
    ...step, ...Object.fromEntries(numeric.map(key => [key, step[key]?.trim() ? Number(step[key]) : null])),
  })));
}
