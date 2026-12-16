import type { BusinessQueryContext, Evidence, QueryResult } from '@/src/lib/business-core';
import { requireStackingPlanManagement } from '@/src/lib/business-core';
import { ColliersError } from './errors';

type EvidenceSource = Pick<Evidence, 'sourceType' | 'accessPolicy'>;

const clientEvidenceTypes = new Map<string, readonly string[]>([
  ...['search_buildings', 'rank_buildings', 'query_market_trend',
    'query_building_distribution', 'query_rent_vacancy_relationship'].map(name => [name, ['authoritative-query']] as const),
  ['query_market_metrics', ['authoritative-query', 'quarterly-source-coverage']],
  ['resolve_entities', ['authorized-entity-catalog']],
  ['compare_buildings', ['compare_buildings']],
  ['calculate_lease_economics', ['calculate_lease_economics']],
  ['query_transaction_summary', ['lease-research/1']],
  ['compare_brochure_clauses', ['compare_brochure_clauses', 'building_sales_materials']],
]);

export function clientEvidenceAllowed(tool: string, evidence: readonly EvidenceSource[], result?: QueryResult) {
  const sources = clientEvidenceTypes.get(tool);
  return Boolean(sources && evidence.length && evidence.every(({ sourceType, accessPolicy }) =>
    sources.includes(sourceType) &&
    (accessPolicy.classification === 'public' || accessPolicy.classification === 'internal') &&
    (accessPolicy.exportAllowedAtRead || (tool === 'compare_brochure_clauses' && sourceType === 'building_sales_materials')))
    && (tool !== 'query_transaction_summary' || !result ||
      ((result.parameters.scope as Record<string, unknown> | undefined)?.source === 'live' &&
        (result.parameters.scope as Record<string, unknown> | undefined)?.mode === 'aggregate')));
}

export function needsStackingManagement(tool: string, result?: Pick<QueryResult, 'parameters' | 'table' | 'sources'>) {
  return ['query_floor_info', 'query_inventory', 'search_vacant_units', 'query_stacking_plan'].includes(tool)
    || (result?.parameters.businessTool === 'query_stacking_plan')
    || result?.table.id === 'query_stacking_plan'
    || Boolean(result?.sources.some(source => /stacking_plan|stacking_snapshot/i.test(source.table)));
}

export async function confirmStackingDelivery(context: BusinessQueryContext, tool: string, result?: QueryResult, revision?: string) {
  if (needsStackingManagement(tool, result)) await requireStackingPlanManagement(context, revision);
}

export function assertClientEvidence(tool: string, evidence: readonly EvidenceSource[], result?: QueryResult) {
  if (!clientEvidenceAllowed(tool, evidence, result)) throw new ColliersError('FORBIDDEN');
}
