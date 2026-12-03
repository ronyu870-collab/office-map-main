import { z } from 'zod';

export const aiEvidenceSourceSchema = z.strictObject({
  kind: z.literal('ai-evidence'),
  conversationId: z.uuid(),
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
    case 'query_market_metrics':
    case 'query_market_trend': return 'quarter';
    case 'query_transaction_summary':
    case 'query_transaction_records': return 'lease';
    default: return undefined;
  }
}
