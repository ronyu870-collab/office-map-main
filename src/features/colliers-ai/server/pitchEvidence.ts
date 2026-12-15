import 'server-only';
import { splitAnswer } from '../answerText';
import { isTextUIPart, type UIMessage } from 'ai';
import { z } from 'zod';
import { loadDataAuthority, mayReadBusinessEvidence, verifyEvidence } from '@/src/lib/business-core';
import { quarterSchema, quarterKey } from '@/src/lib/business-core/queries/contracts';
import { resultViewSchema } from '@/src/lib/shared-intelligence/delivery/query-results/presentation';
import { documentDataVersion } from '@/src/lib/pitch-shared/business/document-version';
import { leadPitchSentences } from '@/src/lib/pitch-v2/sentence-copy';
import { pitchEvidenceDomain, pitchEvidenceSourceKind, type AiEvidenceSource } from '@/src/lib/pitch-shared/contracts/ai-evidence';
import type { PitchContext } from '@/src/lib/pitch-shared/data/store';
import { ColliersError } from './errors';
import { privateConversationStore, type Turn } from './conversations';
import { conversationDisclosureMode } from './disclosurePolicy';
import { getColliersAiV2Status } from './featureFlag';
import { confirmStackingDelivery, needsStackingManagement } from './deliveryPolicy';
import { legacyBrochureHandoff } from './legacyBrochureHandoff';
import { refreshReceipt, validateStoredReceipt } from './history';
import { brochureMatrixToQueryResult, buildBrochureMatrix, canExportBrochureMatrix, resolveBrochureBuildingNames } from './tools/brochureClauses';
import { normalizeHistoricalLeaseEconomicsLabel } from './tools/economics';
import { restoreKnowledgeCitations } from './tools/knowledge';

export async function readAiPitchEvidence(ctx: PitchContext, ref: AiEvidenceSource, includeLegacyBrochure = false) {
  try { return await readReceipt(ctx, ref, includeLegacyBrochure); }
  catch (error) {
    if (error instanceof ColliersError && error.code === 'CONFLICT') throw new Error('PITCH_HANDOFF_CHANGED');
    if (error instanceof ColliersError && ['NOT_FOUND','INVALID_EVIDENCE','FORBIDDEN'].includes(error.code)) throw new Error('QUERY_DENIED');
    throw error;
  }
}

function messageText(message?: UIMessage) {
  return message?.parts.filter(isTextUIPart).map(part => part.text).join('\n').replace(/\s+/g, ' ').trim() ?? '';
}

function buildConversationBrief(turn: Turn | undefined) {
  if (!turn) return undefined;
  const question = messageText(turn.user).slice(0, 240);
  return question ? `提问：${question}` : undefined;
}

async function readReceipt(ctx: PitchContext, ref: AiEvidenceSource, includeLegacyBrochure: boolean) {
  const { client, identity: actor, signal } = ctx;
  const authority = await loadDataAuthority(client, actor, signal);
  if (!authority.permissions || !getColliersAiV2Status(authority.permissions).enabled || !authority.grants.includes('query:catalog')) throw new Error('QUERY_DENIED');
  const key = process.env.AI_QUERY_AUDIT_ENCRYPTION_KEY;
  if (!key || !/^[a-f0-9]{64}$/i.test(key)) throw new Error('PITCH_UNAVAILABLE');
  const account = privateConversationStore(client, actor, Buffer.from(key, 'hex'));
  const { conversation, turns } = await account.read(ref.conversationId);
  if (conversation.permissionRevision !== authority.permissionRevision) throw new Error('QUERY_DENIED');
  const ownerTurn = turns.find(turn => (!ref.turnId || turn.assistant.id === ref.turnId) && turn.evidence.some(item => item.evidence[0]?.evidenceId === ref.evidenceId));
  const receipt = ownerTurn?.evidence.find(item => item.evidence[0]?.evidenceId === ref.evidenceId);
  const primary = receipt?.evidence[0];
  const domain = receipt && pitchEvidenceDomain(receipt.name);
  const sourceKind = receipt && pitchEvidenceSourceKind(receipt.name);
  const isBrochureMatrix = sourceKind === 'brochure';
  if (!receipt || (!isBrochureMatrix && !receipt.result) || !primary || !verifyEvidence(primary, ref.digest) || !domain) {
    throw new Error('QUERY_DENIED');
  }
  const context = { client, actor, request: new Request('http://localhost/', { signal }) };
  await confirmStackingDelivery(context, receipt.name, receipt.result, authority.permissionRevision);
  let result: ReturnType<typeof resultViewSchema.parse>;
  let charts: Awaited<ReturnType<typeof refreshReceipt>>['charts'];
  let chart: Awaited<ReturnType<typeof refreshReceipt>>['chart'];
  let legacyBrochure: ReturnType<typeof legacyBrochureHandoff> | undefined;
  if (isBrochureMatrix) {
    if (!authority.grants.includes('export:internal')) throw new Error('QUERY_DENIED');
    validateStoredReceipt(context, receipt, false);
    if (receipt.evidence.filter(item => item.sourceType !== 'compare_brochure_clauses').length === 0) {
      throw new Error('QUERY_DENIED');
    }
    const read = await restoreKnowledgeCitations(context, receipt.evidence, receipt.knowledgeRevision, {
      mode: conversationDisclosureMode(), historical: true,
    });
    if (read.unavailable > 0) throw new Error('PITCH_HANDOFF_CHANGED');
    if (read.liveEvidence.some(item => item.accessPolicy.classification === 'restricted')) throw new Error('QUERY_DENIED');
    if (!canExportBrochureMatrix(read.liveEvidence, read.citations, true, read.unavailable)) throw new Error('QUERY_DENIED');
    const buildingNames = await resolveBrochureBuildingNames(context, receipt.input, read.citations);
    result = resultViewSchema.parse(brochureMatrixToQueryResult(
      receipt.input, buildBrochureMatrix(receipt.input, read.citations, buildingNames), read.citations, read.liveEvidence,
    ));
    if (includeLegacyBrochure) {
      legacyBrochure = legacyBrochureHandoff(receipt.input, read.citations, read.liveEvidence, buildingNames);
    }
  } else {
    const refreshed = await refreshReceipt(context, receipt, true);
    await confirmStackingDelivery(context, receipt.name, refreshed.result, authority.permissionRevision);
    const stored = resultViewSchema.parse(receipt.result);
    const comparable = sourceKind === 'economics' ? normalizeHistoricalLeaseEconomicsLabel(stored) : stored;
    if (!refreshed.result || documentDataVersion([comparable]) !== documentDataVersion([resultViewSchema.parse(refreshed.result)])) {
      throw new Error('PITCH_HANDOFF_CHANGED');
    }
    // The saved handoff fingerprint uses the original column labels.
    result = stored;
    chart = refreshed.chart;
    charts = refreshed.charts;
  }
  await mayReadBusinessEvidence(context, authority.permissionRevision);
  await account.read(ref.conversationId);
  const conversationBrief = buildConversationBrief(ownerTurn);
  const periods = z.array(quarterSchema).safeParse(Array.isArray(primary.period) ? primary.period : [primary.period]);
  const quarters = periods.success ? periods.data.sort((a,b) => a.year - b.year || a.quarter - b.quarter) : [];
  const end = quarters.at(-1);
  const range = z.object({ from: z.iso.date(), to: z.iso.date() }).safeParse(primary.period);
  const dataAsOf = sourceKind === 'economics' ? null : range.success ? range.data.to : end
    ? new Date(Date.UTC(end.year, end.quarter * 3, 0)).toISOString().slice(0,10)
    : null;
  const period = sourceKind === 'economics' ? null : end ?? (dataAsOf
    ? { year: Number(dataAsOf.slice(0,4)), quarter: Math.ceil(Number(dataAsOf.slice(5,7))/3) } : null);
  const { permissionRevision, policyVersion } = primary.accessPolicy;
  const pitchSources = isBrochureMatrix ? [primary] : receipt.evidence;
  const { areaSqm, termMonths } = result.parameters;
  // The fragment contains an opaque pointer only. Resolve sibling receipts on the server.
  const peers = ref.turnId && ownerTurn ? ownerTurn.evidence.flatMap(item => {
    const peer = item.evidence[0];
    return peer && peer.evidenceId !== ref.evidenceId && pitchEvidenceDomain(item.name)
      && !needsStackingManagement(item.name, item.result)
      && (item.result || item.name === 'compare_brochure_clauses')
      && item.evidence.every(row => row.accessPolicy.exportAllowedAtRead)
      ? [{ kind: ref.kind, conversationId: ref.conversationId, turnId: ref.turnId, evidenceId: peer.evidenceId, digest: peer.digest }] : [];
  }) : [];
  const summary = ref.turnId && ownerTurn && ownerTurn.evidence.every(item => pitchEvidenceDomain(item.name)
    && !needsStackingManagement(item.name, item.result)
    && item.evidence.every(row => row.accessPolicy.exportAllowedAtRead))
    ? leadPitchSentences(splitAnswer(ownerTurn.assistant.parts.filter(isTextUIPart).map(part => part.text).join('\n')).brief
      .split(/\n+/).find(line => !/^\s*[#|]/.test(line))?.replace(/\*\*/g, ''), 300) : undefined;
  const question = ref.turnId && ownerTurn ? messageText(ownerTurn.user).slice(0, 4000) : undefined;
  return { result, chart, charts, peers, summary, question, tool: receipt.name, evidence: pitchSources, domain, period, periodKey: period && end ? quarterKey(end) : '',
    ...(legacyBrochure && { legacyBrochure }),
    from: sourceKind !== 'economics' && range.success ? range.data.from : dataAsOf, dataAsOf, conversationBrief,
    periodLabel: sourceKind === 'economics' && typeof areaSqm === 'number' && typeof termMonths === 'number'
      ? `${areaSqm.toLocaleString('zh-CN')} ㎡ · ${termMonths} 个月`
      : range.success ? range.data.from + ' – ' + range.data.to
      : end ? [...new Set([quarterKey(quarters[0]), quarterKey(end)])].join(' – ') : undefined,
    binding: { domain, permissionRevision, policyVersion } as const };
}
