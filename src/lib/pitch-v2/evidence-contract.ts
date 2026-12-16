import { z } from 'zod';
import type { PitchMarketSnapshot } from './outline-types';
import type { PitchBuilding } from './server-data';
import type { PitchDataProvenance } from './types';

const buildingIds = z.array(z.uuid()).min(1).max(20);
const submarkets = z.array(z.string().trim().min(1).max(40)).max(8);
const period = z.string().regex(/^20\d{2}-Q[1-4]$/);
const query = z.string().trim().min(1).max(180);
export const pitchEvidenceRequestSchema = z.discriminatedUnion('tool', [
  z.strictObject({ tool: z.literal('search_buildings'), query: query.optional(), buildingIds: buildingIds.optional(),
    submarkets: submarkets.optional(), period: period.optional(), limit: z.number().int().min(1).max(20).optional(),
    metrics: z.array(z.enum(['effectiveRent', 'askingRent', 'managementFee', 'vacantArea', 'vacancyRate', 'totalArea'])).min(1).max(6).optional(),
    relaxed: z.array(z.enum(['area', 'rent', 'submarket'])).max(3).optional(),
    maxRentPerMonth: z.number().positive().optional(), minAreaSqm: z.number().positive().optional() }),
  z.strictObject({ tool: z.literal('same_building_transactions'), buildingIds,
    from: z.iso.date().optional(), to: z.iso.date().optional() }),
  z.strictObject({ tool: z.literal('floor_availability'), buildingIds }),
  z.strictObject({ tool: z.literal('quarterly_market'), submarkets: submarkets.optional(), period: period.optional() }),
  z.strictObject({ tool: z.literal('search_brochures'), buildingIds, query }),
  z.strictObject({ tool: z.literal('search_research'), query, period: period.optional(),
    reportType: z.enum(['quarterly', 'occupier', 'all']).optional() }),
]);
export type PitchEvidenceRequest = z.infer<typeof pitchEvidenceRequestSchema>;

const sha256 = z.string().regex(/^[a-f0-9]{64}$/);
export const pitchEvidenceReferenceSchema = z.strictObject({
  request: pitchEvidenceRequestSchema,
  version: sha256,
  permissionRevision: sha256,
  signature: sha256,
});
export type PitchEvidenceReference = z.infer<typeof pitchEvidenceReferenceSchema>;

export type PitchRetrievedFact = {
  id: string;
  label: string;
  value: string;
  subject?: string;
  period?: string;
  source: string;
  modelAllowed: boolean;
  provenance?: PitchDataProvenance;
};
export type PitchEvidenceResult = {
  status: 'ok' | 'empty' | 'denied' | 'error';
  facts: PitchRetrievedFact[];
  buildings?: PitchBuilding[];
  market?: PitchMarketSnapshot;
  reference?: PitchEvidenceReference;
};

export const PITCH_EVIDENCE_PAGE_ID = 'pitch-evidence-';
export const PITCH_EVIDENCE_MAX_REFERENCES = 10;
