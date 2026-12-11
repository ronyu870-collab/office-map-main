import 'server-only';
import { isTextUIPart, type UIMessage } from 'ai';
import { z } from 'zod';
import { loadDataAuthority, mayReadBusinessEvidence, verifyEvidence } from '@/src/lib/business-core';
import { quarterSchema, quarterKey } from '@/src/lib/intelligence/query/contracts';
import { resultViewSchema } from '@/src/lib/intelligence/query/presentation';
import { documentDataVersion } from '@/src/lib/pitch-shared/business/document-version';
import { pitchEvidenceDomain, pitchEvidenceSourceKind, type AiEvidenceSource } from '@/src/lib/pitch-shared/contracts/ai-evidence';
import type { PitchContext } from '@/src/lib/pitch-shared/data/store';
import { ColliersError } from './errors';
import { privateConversationStore, type Turn } from './conversations';
import { conversationDisclosureMode } from './disclosurePolicy';
import { getColliersAiV2Status } from './featureFlag';
import { refreshReceipt, validateStoredReceipt } from './history';
import { brochureMatrixToQueryResult, buildBrochureMatrix, canExportBrochureMatrix, resolveBrochureBuildingNames } from './tools/brochureClauses';
import { restoreKnowledgeCitations } from './tools/knowledge';

export async function readAiPitchEvidence(ctx: PitchContext, ref: AiEvidenceSource) {
  try { return await readReceipt(ctx, ref); }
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

async function readReceipt(ctx: PitchContext, ref: AiEvidenceSource) {
  const { client, identity: actor, signal } = ctx;
  if (!getColliersAiV2Status(actor).enabled) throw new Error('QUERY_DENIED');
  const authority = await loadDataAuthority(client, actor, signal);
  if (!authority.grants.includes('query:catalog')) throw new Error('QUERY_DENIED');
  const key = process.env.AI_QUERY_AUDIT_ENCRYPTION_KEY;
  if (!key || !/^[a-f0-9]{64}$/i.test(key)) throw new Error('PITCH_UNAVAILABLE');
  const account = privateConversationStore(client, actor, Buffer.from(key, 'hex'));
  const { conversation, turns } = await account.read(ref.conversationId);
  if (conversation.permissionRevision !== authority.permissionRevision) throw new Error('QUERY_DENIED');
  const ownerTurn = turns.find(turn => turn.evidence.some(item => item.evidence[0]?.evidenceId === ref.evidenceId));
  const receipt = ownerTurn?.evidence.find(item => item.evidence[0]?.evidenceId === ref.evidenceId);
  const primary = receipt?.evidence[0];
  const domain = receipt && pitchEvidenceDomain(receipt.name);
  const sourceKind = receipt && pitchEvidenceSourceKind(receipt.name);
  const isBrochureMatrix = sourceKind === 'brochure';
  if (!receipt || (!isBrochureMatrix && !receipt.result) || !primary || !verifyEvidence(primary, ref.digest) || !domain) {
    throw new Error('QUERY_DENIED');
  }
  const context = { client, actor, request: new Request('http://localhost/', { signal }) };
  let result: ReturnType<typeof resultViewSchema.parse>;
  let chart: Awaited<ReturnType<typeof refreshReceipt>>['chart'];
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
  } else {
    const refreshed = await refreshReceipt(context, receipt, true);
    const stored = resultViewSchema.parse(receipt.result);
    if (!refreshed.result || documentDataVersion([stored]) !== documentDataVersion([resultViewSchema.parse(refreshed.result)])) {
      throw new Error('PITCH_HANDOFF_CHANGED');
    }
    result = stored;
    chart = refreshed.chart;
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
  return { result, chart, tool: receipt.name, evidence: pitchSources, domain, period, periodKey: period && end ? quarterKey(end) : '',
    from: sourceKind !== 'economics' && range.success ? range.data.from : dataAsOf, dataAsOf, conversationBrief,
    periodLabel: sourceKind === 'economics' && typeof areaSqm === 'number' && typeof termMonths === 'number'
      ? `${areaSqm.toLocaleString('zh-CN')} ㎡ · ${termMonths} 个月`
      : range.success ? range.data.from + ' – ' + range.data.to
      : end ? [...new Set([quarterKey(quarters[0]), quarterKey(end)])].join(' – ') : undefined,
    binding: { domain, permissionRevision, policyVersion } as const };
}
