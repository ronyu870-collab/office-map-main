import { z } from 'zod';

export const aiEvidenceSourceSchema = z.strictObject({
  kind: z.literal('ai-evidence'),
  conversationId: z.uuid(),
  turnId: z.string().trim().min(1).max(128).optional(),
  evidenceId: z.string().regex(/^ev1-[a-f0-9]{64}$/),
  digest: z.string().regex(/^[a-f0-9]{64}$/),
});
export type AiEvidenceSource = z.infer<typeof aiEvidenceSourceSchema>;

// Pitch reauthorizes these results through its quarter and lease delivery guards.
export function pitchEvidenceDomain(tool: string) {
  switch (tool) {
    case 'query_map_selection':
    case 'search_buildings':
    case 'rank_buildings':
    case 'compare_buildings':
    case 'query_market_metrics':
    case 'query_market_trend':
    case 'query_building_distribution':
    case 'query_rent_vacancy_relationship':
    case 'query_future_supply':
    case 'query_submarket_profile':
    case 'search_research_reports':
    case 'compare_brochure_clauses':
    case 'calculate_lease_economics': return 'quarter';
    case 'query_transaction_summary':
    case 'query_transaction_records': return 'lease';
    default: return undefined;
  }
}

export function pitchEvidenceSourceKind(tool: string): 'economics' | 'brochure' | 'lease' | 'market' {
  if (tool === 'calculate_lease_economics') return 'economics';
  if (tool === 'compare_brochure_clauses') return 'brochure';
  return pitchEvidenceDomain(tool) === 'lease' ? 'lease' : 'market';
}
