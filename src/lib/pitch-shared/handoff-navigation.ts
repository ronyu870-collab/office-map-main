import { researchViewSchema } from '@/src/lib/quarterly-research/readingView';
import { z } from "zod";
import { aiEvidenceSourceSchema } from '@/src/lib/pitch-shared/contracts/ai-evidence';
import { researchEditions } from "@/src/config/quarterlyResearch";
import { buildingHandoffSchema } from '@/src/lib/pitch-shared/comparison';
import { pitchLanguageSchema } from '../pitch-v2/locale';

export const pitchHandoffPrefix = "#add-to-pitch=";
export const MAX_PITCH_BUILDINGS = 20;
export const pitchLeaseSearchSourceSchema = z.strictObject({
  kind: z.literal("lease-search"),
  dataset: z.enum(["live", "history", "combined"]),
  from: z.iso.date(),
  to: z.iso.date(),
  buildingIds: z.array(z.uuid()).max(20),
  submarkets: z.array(z.string().trim().min(1).max(80)).max(30),
  view: z.enum(["transactions", "industry-count", "industry-area"]),
  direction: z.enum(["asc", "desc"]),
}).refine(
  ({ from, to }) => from <= to && Number(to.slice(0, 4)) - Number(from.slice(0, 4)) <= 20,
);
export type PitchLeaseSearchSource = z.infer<typeof pitchLeaseSearchSourceSchema>;
export const pitchStackingSourceSchema = z.strictObject({
  kind: z.literal("stacking-plan"), buildingId: z.uuid(),
  selection: z.strictObject({
    towerIds: z.array(z.uuid()).min(1).max(2).refine(ids => new Set(ids).size === ids.length).optional(),
    levelRange: z.tuple([z.number().int().min(-200).max(300), z.number().int().min(-200).max(300)])
      .refine(([first, last]) => first <= last).optional(),
  }).default({}),
});

export const quarterlyHandoffSourceSchema = z.strictObject({
  kind: z.literal('quarterly-research'), edition: z.enum(researchEditions), view: researchViewSchema.optional(),
});

const sourceSchema = z.discriminatedUnion("kind", [
  buildingHandoffSchema,
  z.object({ kind: z.literal("submarket"), key: z.string().trim().min(1).max(80) }),
  quarterlyHandoffSourceSchema,
  z.strictObject({ kind: z.literal("analysis-result"), id: z.uuid(), resultId: z.uuid().optional() }),
  aiEvidenceSourceSchema,
  pitchLeaseSearchSourceSchema,
  pitchStackingSourceSchema,
]);
export const pitchHandoffNavigationSchema = z.object({
  source: sourceSchema,
  caseProject: z.uuid().optional(),
  caseSubset: z.literal(true).optional(),
  period: z.string().regex(/^\d{4}-Q[1-4]$/).optional(),
  language: pitchLanguageSchema.optional(),
}).refine(input => !["lease-search", "stacking-plan", "quarterly-research", "ai-evidence"].includes(input.source.kind) || !input.period);

export type PitchHandoffNavigation = z.infer<typeof pitchHandoffNavigationSchema>;

export function isPublicationHandoff(handoff?: PitchHandoffNavigation | null) {
  return handoff?.source.kind === 'quarterly-research' && handoff.source.view?.reader === 'publication';
}

export function readPitchHandoff(hash: string): PitchHandoffNavigation | null {
  if (!hash.startsWith(pitchHandoffPrefix) || hash.length > 8000) return null;
  try {
    const result = pitchHandoffNavigationSchema.safeParse(JSON.parse(decodeURIComponent(hash.slice(pitchHandoffPrefix.length))));
    return result.success && (hash.length <= 3000 || result.data.source.kind === 'buildings' && result.data.source.comparison)
      ? result.data : null;
  } catch {
    return null;
  }
}
