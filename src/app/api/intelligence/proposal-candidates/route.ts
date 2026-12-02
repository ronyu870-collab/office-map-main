import { NextResponse } from 'next/server';
import { z } from 'zod';
import { createIntelligenceRequestScope, IntelligenceAIError, intelligenceErrorResponse,
  readIntelligenceJson, requireIntelligenceAccess, runAuditedIntelligence } from '@/src/lib/intelligence/serverContext';
import { readOwnResult } from '@/src/lib/intelligence/query/recovery';
import { decodeGeneratedArchive } from '@/src/lib/intelligence/query/resultArchive';
import { quarterSchema } from '@/src/lib/intelligence/query/contracts';
import { buildRecommendationUniverse, loadRecommendationCatalog, loadRecommendationEvidence,
  recommendationCandidateDigest } from '@/src/lib/intelligence/recommendationServer';

export const runtime = 'nodejs';
export const maxDuration = 30;

const inputSchema = z.strictObject({ reference: z.uuid(), buildingIds: z.array(z.uuid()).min(1).max(5) });
const proposalSchema = z.object({ kind: z.literal('legacy_intelligence_proposal/1'), sessionId: z.uuid(),
  permissionRevision: z.string(), policyVersion: z.string(), period: quarterSchema.nullable(), candidates: z.array(z.object({ id: z.uuid(), digest: z.string().regex(/^[0-9a-f]{64}$/) })).max(50) });

export async function POST(request: Request) {
  const { signal, deadline, close } = createIntelligenceRequestScope(request);
  try {
    const context = await requireIntelligenceAccess(request, signal);
    const parsed = inputSchema.safeParse(await readIntelligenceJson(request, context.keys.digestKey));
    if (!parsed.success || new Set(parsed.data.buildingIds).size !== parsed.data.buildingIds.length)
      throw new IntelligenceAIError('候选方案引用无效。', 400);
    const { reference, buildingIds } = parsed.data;
    const result = await runAuditedIntelligence(context, 'AI_PROPOSAL_CANDIDATES', JSON.stringify(parsed.data), signal, async () => {
      const { client, identity, keys, authority } = context;
      const archive = await readOwnResult(client, identity, reference, 'archive', signal);
      if (archive.state !== 'succeeded' || archive.permission_revision !== authority.permissionRevision
        || archive.events.length !== archive.head_sequence
        || archive.events.some((event, index) => event.request_id !== reference || event.sequence !== index + 1)
        || archive.events.some(event => event.kind === 'correction')) throw new Error('QUERY_DENIED');
      const { result } = decodeGeneratedArchive(archive.events.filter(event => event.kind === 'response_generated'),
        { requestId: reference, actorId: identity.actorId, effectiveUserId: identity.effectiveUserId },
        new Map([[keys.keyId, keys]]));
      const proposal = proposalSchema.safeParse(result);
      if (!proposal.success || proposal.data.sessionId !== identity.sessionId
        || proposal.data.permissionRevision !== authority.permissionRevision || proposal.data.policyVersion !== authority.policyVersion)
        throw new Error('QUERY_DENIED');

      const { buildings } = await loadRecommendationCatalog(client, authority, signal, buildingIds);
      const evidence = await loadRecommendationEvidence(client, buildings, proposal.data.period, authority, signal);
      const candidates = buildRecommendationUniverse(buildings, evidence);
      const digests = new Map(proposal.data.candidates.map(candidate => [candidate.id, candidate.digest]));
      if (candidates.some(candidate => digests.has(candidate.id)
        && digests.get(candidate.id) !== recommendationCandidateDigest(candidate, evidence)))
        throw new IntelligenceAIError('推荐所用资料已变化，请重新生成选址结果。', 409);
      return { reference, period: proposal.data.period, candidates };
    });
    return NextResponse.json(result, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) {
    return intelligenceErrorResponse(error, request, deadline);
  } finally {
    close();
  }
}
