import { englishForTurn } from './deliveryLanguage';
import { cleanEnglishAnswer } from './deliveryConsistency';
import { getToolName, isToolUIPart, type UIMessage } from 'ai';
import type { ResultChart } from '@/src/lib/shared-intelligence/delivery/query-results/charts';
import { quarterSchema, verifyEvidence, type BusinessQueryContext, type DataAuthority, type Evidence, type EvidenceValue } from '@/src/lib/business-core';
import type { ConversationHistory } from './conversations';
import { ColliersError } from './errors';
import { clientEvidenceAllowed } from './deliveryPolicy';
import { summarizeEvidence, type ToolReceipt } from './tools';
import { restoreKnowledgeCitations } from './tools/knowledge';
import { isKnowledgeTool } from './tools/schemas';
import { buildBrochureMatrix, canExportBrochureMatrix, resolveBrochureBuildingNames } from './tools/brochureClauses';
import { normalizeHistoricalLeaseEconomicsLabel } from './tools/economics';
import { readBusinessTool } from './tools/read';

export function needsCurrentResult(name: ToolReceipt['name']) {
  return name === 'query_submarket_profile' || name === 'query_future_supply' || name === 'compare_buildings' || name === 'search_research_reports'
    || name === 'query_building_distribution' || name === 'query_rent_vacancy_relationship' || name === 'query_lease_expiry_leads'
    || name === 'search_vacant_units';
}

export function validateStoredReceipt(context: BusinessQueryContext, receipt: ToolReceipt, exporting = false) {
  const actor = context.actor;
  if (!actor || (!receipt.evidence.length && receipt.name !== 'search_knowledge_base' && receipt.name !== 'compare_brochure_clauses') || receipt.evidence.some(item => !verifyEvidence(item)
    || item.accessPolicy.actorId !== actor.actorId || item.accessPolicy.effectiveUserId !== actor.effectiveUserId
    || (exporting && !item.accessPolicy.exportAllowedAtRead))) throw new ColliersError(exporting ? 'FORBIDDEN' : 'INVALID_EVIDENCE');
}

// Pitch handoff continues to require an exact, currently authorized business result.
export async function refreshReceipt(context: BusinessQueryContext, receipt: ToolReceipt, exporting = false) {
  validateStoredReceipt(context, receipt, exporting);
  if (isKnowledgeTool(receipt.name)) throw new ColliersError('FORBIDDEN');
  const period = quarterSchema.safeParse(receipt.evidence[0]?.period);
  const input = receipt.name === 'compare_buildings' && period.success ? { ...receipt.input, period: period.data } : receipt.input;
  const current = await readBusinessTool(context, receipt.name, input);
  if (!('evidence' in current)) throw new ColliersError('FORBIDDEN');
  const evidence: readonly Evidence[] = [...current.evidence.evidence,
    ...('additionalEvidence' in current ? current.additionalEvidence : [])];
  if (evidence.length !== receipt.evidence.length || evidence.some((item, index) => {
    const prior = receipt.evidence[index];
    return item.accessPolicy.permissionRevision !== prior.accessPolicy.permissionRevision
      || item.accessPolicy.policyVersion !== prior.accessPolicy.policyVersion
      || (exporting && !item.accessPolicy.exportAllowedAtRead);
  })) throw new ColliersError('FORBIDDEN');
  if (evidence.some((item, index) => item.sourceType === 'quarterly-source-coverage'
    && !sameTable(coverageWithoutReadTime(receipt.evidence[index].value), coverageWithoutReadTime(item.value)))) {
    throw new ColliersError('CONFLICT');
  }
  // Return only data newly obtained under the active grants for exports.
  if (exporting && (!('result' in current) || !receipt.result)) throw new ColliersError('INVALID_EVIDENCE');
  if (receipt.name === 'query_lease_expiry_leads' && 'result' in current
    && receipt.result?.parameters.leaseRevision !== current.result?.parameters.leaseRevision) throw new ColliersError('FORBIDDEN');
  if (receipt.name === 'search_vacant_units' && 'result' in current
    && (!sameTable(receipt.result?.parameters.buildingTotals, current.result?.parameters.buildingTotals)
      || !sameTable(receipt.result?.parameters.floorUnitCounts, current.result?.parameters.floorUnitCounts)
      || !sameTable(receipt.result?.parameters.rentCoverage, current.result?.parameters.rentCoverage))) throw new ColliersError('CONFLICT');
  // Historic data is restored only when the currently authorized row/source
  // projection still contains the original evidence. Read timestamps are volatile.
  const comparable = receipt.result && receipt.name === 'calculate_lease_economics'
    ? normalizeHistoricalLeaseEconomicsLabel(receipt.result) : receipt.result;
  if (comparable && 'result' in current && (!sameTable(comparable.table, current.result.table)
    || JSON.stringify(comparable.sources.map(source => source.id).sort()) !==
       JSON.stringify(current.result.sources.map(source => source.id).sort()))) throw new ColliersError('CONFLICT');
  return {
    evidence,
    result: 'result' in current ? current.result : undefined,
    table: ('summaryTable' in current ? current.summaryTable : undefined) ?? ('result' in current ? current.result?.table : undefined),
    chart: 'chart' in current ? current.chart as ResultChart : undefined,
    charts: 'charts' in current ? current.charts as ResultChart[] : undefined,
  };
}

function coverageWithoutReadTime(value: EvidenceValue) {
  if (!value || typeof value !== 'object' || !('coverage' in value)) return value;
  const coverage = value.coverage;
  if (!coverage || typeof coverage !== 'object' || !('read_at' in coverage)) return value;
  return { ...value, coverage: Object.fromEntries(Object.entries(coverage)
    .filter(([name]) => name !== 'read_at' && name !== 'database_snapshot')) };
}

const sameTable = (left: unknown, right: unknown) => JSON.stringify(left) === JSON.stringify(right);

export async function restoreConversation(context: BusinessQueryContext, authority: DataAuthority, history: ConversationHistory) {
  const { conversation } = history;
  const { actor } = context;
  if (!actor || conversation.actorId !== actor.actorId || conversation.effectiveUserId !== actor.effectiveUserId
    || conversation.actorId !== authority.actorId || conversation.effectiveUserId !== authority.effectiveUserId) {
    throw new ColliersError('FORBIDDEN');
  }
  const receipts = history.turns.flatMap(turn => turn.evidence);
  for (const receipt of receipts) validateStoredReceipt(context, receipt);
  const receiptKey = (r: ToolReceipt) => JSON.stringify([r.name, r.input, r.knowledgeRevision, r.evidence.map(item => item.digest)]);
  const unique = [...new Map(receipts.filter(receipt => isKnowledgeTool(receipt.name)).map(receipt => [receiptKey(receipt), receipt])).entries()];
  const refreshed = new Map<string, Awaited<ReturnType<typeof restoreKnowledgeCitations>> & { buildingNames?: ReadonlyMap<string, string> }>();
  const unavailable = new Set<ToolReceipt>();
  const controlled = receipts.filter(receipt => ['query_lease_expiry_leads', 'search_vacant_units', 'query_transaction_records',
    'query_transaction_summary', 'get_building_assets', 'query_floor_info', 'query_inventory'].includes(receipt.name)
    || (receipt.name === 'query_future_supply' && (receipt.input.source ?? 'catalog') !== 'catalog'));
  for (let offset = 0; offset < unique.length; offset += 4) {
    await Promise.all(unique.slice(offset, offset + 4).map(async ([key, receipt]) => {
      const read = await restoreKnowledgeCitations(context, receipt.evidence, receipt.knowledgeRevision, { historical: true });
      const buildingNames = receipt.name === 'compare_brochure_clauses' && !read.unavailable
        ? await resolveBrochureBuildingNames(context, receipt.input, read.citations) : undefined;
      refreshed.set(key, { ...read, buildingNames });
    }));
  }
  for (let offset = 0; offset < controlled.length; offset += 4) {
    await Promise.all(controlled.slice(offset, offset + 4).map(async receipt => {
      try {
        await refreshReceipt(context, receipt);
      } catch {
        context.request.signal.throwIfAborted();
        unavailable.add(receipt);
      }
    }));
  }
  let unavailableInHistory = false;
  const messages: UIMessage[] = history.turns.flatMap((turn, index) => {
    const english = englishForTurn(history.turns, index);
    const turnUnavailable = turn.evidence.some(receipt =>
      isKnowledgeTool(receipt.name) && (refreshed.get(receiptKey(receipt))?.unavailable ?? 0) > 0
      || unavailable.has(receipt));
    // A follow-up without new tool evidence may reuse prior revoked synthesis; an independent grounded turn keeps its answer.
    const stripText = turnUnavailable || (unavailableInHistory && turn.evidence.length === 0);
    unavailableInHistory ||= turnUnavailable;
    const parts = turn.assistant.parts.map(part => {
      if (english && part.type === 'text') return { ...part, text: cleanEnglishAnswer(part.text) };
      if (!isToolUIPart(part) || part.state !== 'output-available') return part;
      const name = getToolName(part);
      const withdrawn = turn.evidence.find(receipt => receipt.name === name && receipt.toolCallId === part.toolCallId && unavailable.has(receipt));
      if (withdrawn) {
        const message = withdrawn.name === 'search_vacant_units' ? '原空置单元资料已变化或不可访问，请重新查询。'
          : withdrawn.name === 'query_lease_expiry_leads' ? '原到期线索已变化或不可访问，请重新查询。'
          : '原资料已变化或不可访问，请重新查询。';
        return { ...part, output: { status: 'error', code: 'FORBIDDEN', message, evidence: [] } };
      }
      if (!isKnowledgeTool(name)) return part;
      if (part.output && typeof part.output === 'object' && 'status' in part.output && part.output.status === 'error') return part;
      const receipt = turn.evidence.find(item => item.name === name && item.toolCallId === part.toolCallId);
      const read = receipt && refreshed.get(receiptKey(receipt));
      if (!receipt || !read) throw new ColliersError('INVALID_EVIDENCE');
      const { citations, accessibleEvidence, liveEvidence, buildingNames } = read;
      const matrix = receipt.name === 'compare_brochure_clauses' && !read.unavailable
        ? buildBrochureMatrix(receipt.input, citations, buildingNames) : undefined;
      const exportableRows = matrix && canExportBrochureMatrix(liveEvidence, citations, authority.grants.includes('export:internal'), read.unavailable)
        ? matrix.buildings.map(building => building.buildingId) : undefined;
      const buildings = matrix?.buildings.map(({ buildingId, buildingName }) => ({ buildingId, name: buildingName }));
      return { ...part, output: { status: citations.length ? 'ok' : 'no_data', citations,
        unindexedAuthorizedCount: receipt.name === 'compare_brochure_clauses' && (read.unavailable || !citations.length)
          ? undefined : receipt.unindexedAuthorizedCount,
        ...(matrix && { matrix, buildings }),
        ...(exportableRows && { exportableRows, clientExportable: clientEvidenceAllowed(name, [...accessibleEvidence, ...liveEvidence]) }),
        unavailableCitationCount: read.unavailable || undefined, evidence: accessibleEvidence.map(summarizeEvidence),
        modelAllowed: false } };
    });
    // A saved synthesis can quote a withdrawn passage. Keep the available result cards.
    return [turn.user, { ...turn.assistant, parts: stripText ? parts.filter(part => part.type !== 'text') : parts }];
  });
  // Older turns could save the knowledge query as their last business scope.
  const businessState = history.turns.findLast(turn => !turn.businessState || !isKnowledgeTool(turn.businessState.tool))?.businessState;
  return { messages, businessState,
    evidence: receipts.filter(receipt => !unavailable.has(receipt)).flatMap(receipt => (isKnowledgeTool(receipt.name)
      ? refreshed.get(receiptKey(receipt))?.accessibleEvidence ?? [] : receipt.evidence).map(({ evidenceId, digest, accessPolicy }) => ({
      evidenceId, digest, permissionRevision: accessPolicy.permissionRevision,
    }))),
  };
}
