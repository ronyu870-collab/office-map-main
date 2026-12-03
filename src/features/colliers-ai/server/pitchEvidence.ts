import 'server-only';
import { z } from 'zod';
import { loadDataAuthority, mayReadBusinessEvidence, verifyEvidence } from '@/src/lib/business-core';
import { quarterSchema, quarterKey } from '@/src/lib/intelligence/query/contracts';
import { resultViewSchema } from '@/src/lib/intelligence/query/presentation';
import { documentDataVersion } from '@/src/lib/pitch/business/document-version';
import { pitchEvidenceDomain, type AiEvidenceSource } from '@/src/lib/pitch/contracts/ai-evidence';
import type { PitchContext } from '@/src/lib/pitch/data/store';
import { ColliersError } from './errors';
import { privateConversationStore } from './conversations';
import { getColliersAiV2Status } from './featureFlag';
import { refreshReceipt } from './history';

export async function readAiPitchEvidence(ctx: PitchContext, ref: AiEvidenceSource) {
  try { return await readReceipt(ctx, ref); }
  catch (error) {
    if (error instanceof ColliersError && error.code === 'CONFLICT') throw new Error('PITCH_HANDOFF_CHANGED');
    if (error instanceof ColliersError && ['NOT_FOUND','INVALID_EVIDENCE','FORBIDDEN'].includes(error.code)) throw new Error('QUERY_DENIED');
    throw error;
  }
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
  const receipt = turns.flatMap(turn => turn.evidence).find(item => item.evidence[0]?.evidenceId === ref.evidenceId);
  const primary = receipt?.evidence[0];
  const domain = receipt && pitchEvidenceDomain(receipt.name);
  if (!receipt?.result || !primary || !verifyEvidence(primary, ref.digest) || !domain) throw new Error('QUERY_DENIED');
  const context = { client, actor, request: new Request('http://localhost/', { signal }) };
  const { result: live, chart } = await refreshReceipt(context, receipt, true);
  const result = resultViewSchema.parse(receipt.result);
  if (!live || documentDataVersion([result]) !== documentDataVersion([resultViewSchema.parse(live)]))
    throw new Error('PITCH_HANDOFF_CHANGED');
  await mayReadBusinessEvidence(context, authority.permissionRevision);
  await account.read(ref.conversationId);
  const periods = z.array(quarterSchema).safeParse(Array.isArray(primary.period) ? primary.period : [primary.period]);
  const quarters = periods.success ? periods.data.sort((a,b) => a.year - b.year || a.quarter - b.quarter) : [];
  const end = quarters.at(-1);
  const range = z.object({ from: z.iso.date(), to: z.iso.date() }).safeParse(primary.period);
  const dataAsOf = z.iso.date().parse(range.success ? range.data.to : end
    ? new Date(Date.UTC(end.year, end.quarter * 3, 0)).toISOString().slice(0,10)
    : (primary.observedAt ?? result.createdAt).slice(0,10));
  const period = end ?? { year: Number(dataAsOf.slice(0,4)), quarter: Math.ceil(Number(dataAsOf.slice(5,7))/3) };
  const { permissionRevision, policyVersion } = primary.accessPolicy;
  return { result, chart, tool: receipt.name, evidence: receipt.evidence, domain, period, periodKey: end ? quarterKey(end) : '',
    from: range.success ? range.data.from : dataAsOf, dataAsOf,
    periodLabel: range.success ? range.data.from + ' – ' + range.data.to
      : quarters.length ? [...new Set([quarterKey(quarters[0]), quarterKey(quarters.at(-1)!)])].join(' – ') : dataAsOf,
    binding: { domain, permissionRevision, policyVersion } as const };
}
