import { getToolName, isToolUIPart, type UIMessage } from 'ai';
import type { ResultChart } from '@/src/lib/intelligence/query/charts';
import { verifyEvidence, type BusinessQueryContext, type DataAuthority, type Evidence, type EvidenceValue } from '@/src/lib/business-core';
import type { ConversationHistory } from './conversations';
import { ColliersError } from './errors';
import { summarizeEvidence, type ToolReceipt } from './tools';
import { isKnowledgeTool, restoreKnowledgeCitations, type KnowledgeCitation } from './tools/knowledge';
import { readBusinessTool } from './tools/read';

export async function refreshReceipt(context: BusinessQueryContext, receipt: ToolReceipt, exporting = false) {
  const actor = context.actor;
  if (!actor || (!receipt.evidence.length && receipt.name !== 'search_knowledge_base') || receipt.evidence.some(item => !verifyEvidence(item)
    || item.accessPolicy.actorId !== actor.actorId || item.accessPolicy.effectiveUserId !== actor.effectiveUserId
    || (exporting && !item.accessPolicy.exportAllowedAtRead))) throw new ColliersError(exporting ? 'FORBIDDEN' : 'INVALID_EVIDENCE');
  if (isKnowledgeTool(receipt.name)) {
    if (exporting) throw new ColliersError('FORBIDDEN');
    return { citations: await restoreKnowledgeCitations(context, receipt.evidence, receipt.knowledgeRevision) };
  }
  const current = await readBusinessTool(context, receipt.name, receipt.input);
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
  // Historic data is restored only when the currently authorized row/source
  // projection still contains the original evidence. Read timestamps are volatile.
  if (receipt.result && 'result' in current && (!sameTable(receipt.result.table, current.result.table)
    || JSON.stringify(receipt.result.sources.map(source => source.id).sort()) !==
       JSON.stringify(current.result.sources.map(source => source.id).sort()))) throw new ColliersError('CONFLICT');
  return { result: 'result' in current ? current.result : undefined, chart: 'chart' in current ? current.chart as ResultChart : undefined };
}

export async function recheckToolReceipt(context: BusinessQueryContext, receipt: ToolReceipt, exporting = false) {
  return (await refreshReceipt(context, receipt, exporting)).result;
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
  if (history.conversation.permissionRevision !== authority.permissionRevision) throw new ColliersError('FORBIDDEN');
  const receipts = history.turns.flatMap(turn => turn.evidence);
  const receiptKey = (r: ToolReceipt) => JSON.stringify([r.name, r.input, r.knowledgeRevision, r.evidence.map(item => item.digest)]);
  const unique = [...new Map(receipts.map(receipt => [receiptKey(receipt), receipt])).entries()];
  const refreshed = new Map<string, KnowledgeCitation[]>();
  for (let offset = 0; offset < unique.length; offset += 4) {
    await Promise.all(unique.slice(offset, offset + 4).map(async ([key, receipt]) => {
      const read = await refreshReceipt(context, receipt);
      if (read.citations) refreshed.set(key, read.citations);
    }));
  }
  const messages: UIMessage[] = history.turns.flatMap(turn => {
    const parts = turn.assistant.parts.map(part => {
      if (!isToolUIPart(part) || part.state !== 'output-available' || !isKnowledgeTool(getToolName(part))) return part;
      if (part.output && typeof part.output === 'object' && 'status' in part.output && part.output.status === 'error') return part;
      const receipt = turn.evidence.find(item => item.name === getToolName(part) && item.toolCallId === part.toolCallId);
      const citations = receipt && refreshed.get(receiptKey(receipt));
      if (!receipt || !citations) throw new ColliersError('INVALID_EVIDENCE');
      return { ...part, output: { status: citations.length ? 'ok' : 'no_data', citations, unindexedAuthorizedCount: receipt.unindexedAuthorizedCount,
        evidence: receipt.evidence.map(summarizeEvidence), modelAllowed: false } };
    });
    return [turn.user, { ...turn.assistant, parts }];
  });
  const lastTurn = history.turns.at(-1);
  return { messages, businessState: lastTurn?.businessState,
    evidence: receipts.flatMap(receipt => receipt.evidence.map(({ evidenceId, digest, accessPolicy }) => ({
      evidenceId, digest, permissionRevision: accessPolicy.permissionRevision,
    }))),
  };
}
