import { z } from 'zod';

const count = z.number().int().nonnegative();
const period = { year: z.number().int().min(2020).max(2100), quarter: z.number().int().min(1).max(4) };
const version = z.string().regex(/^[a-f0-9]{32}$/);
const metrics = z.record(z.string(), z.number().nullable());

export const rolloverOperation = z.discriminatedUnion('action', [
  z.strictObject({ ...period, version, action: z.literal('publish') }),
  z.strictObject({ ...period, version, action: z.literal('open'), confirmGaps: z.boolean() }),
]);
export const rolloverPreview = z.object({
  ...period, version, nextYear: z.number().int(), nextQuarter: period.quarter,
  assigned: count, submitted: count, locked: count, inserts: count, updates: count,
  readyToOpen: z.boolean(),
  gaps: z.array(z.object({
    buildingId: z.uuid(), buildingName: z.string(), owners: z.array(z.string()), hasComparison: z.boolean(),
  })),
  samples: z.array(z.object({
    buildingId: z.uuid(), buildingName: z.string(), operation: z.enum(['insert', 'update']),
    metrics, previous: metrics.nullable(),
  })),
});
export const rolloverOpened = z.object({ ...period, futureAssignmentsCreated: count });
export type RolloverOperation = z.infer<typeof rolloverOperation>;
export type RolloverPreview = z.infer<typeof rolloverPreview>;
export type RolloverOpened = z.infer<typeof rolloverOpened>;
