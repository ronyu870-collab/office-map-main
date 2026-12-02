import { type UIMessage } from 'ai';
import { verifyEvidence, type BusinessQueryContext, type DataAuthority, type Evidence, type EvidenceValue } from '@/src/lib/business-core';
import type { ConversationHistory } from './conversations';
import { ColliersError } from './errors';
import type { ToolReceipt } from './tools';
import { readBusinessTool } from './tools/read';

export async function recheckToolReceipt(context: BusinessQueryContext, receipt: ToolReceipt, exporting = false) {
  const actor = context.actor;
  if (!actor || !receipt.evidence.length || receipt.evidence.some(item => !verifyEvidence(item)
    || item.accessPolicy.actorId !== actor.actorId || item.accessPolicy.effectiveUserId !== actor.effectiveUserId
    || (exporting && !item.accessPolicy.exportAllowedAtRead))) throw new ColliersError(exporting ? 'FORBIDDEN' : 'INVALID_EVIDENCE');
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
  return 'result' in current ? current.result : undefined;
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
  const unique = [...new Map(receipts.map(receipt => [JSON.stringify([receipt.name, receipt.input, receipt.evidence.map(item => item.value)]), receipt])).values()];
  for (let offset = 0; offset < unique.length; offset += 4) {
    await Promise.all(unique.slice(offset, offset + 4).map(receipt => recheckToolReceipt(context, receipt)));
  }
  const messages: UIMessage[] = history.turns.flatMap(turn => [turn.user, turn.assistant]);
  const lastTurn = history.turns.at(-1);
  return { messages, businessState: lastTurn?.businessState,
    evidence: receipts.flatMap(receipt => receipt.evidence.map(({ evidenceId, digest, accessPolicy }) => ({
      evidenceId, digest, permissionRevision: accessPolicy.permissionRevision,
    }))),
  };
}
