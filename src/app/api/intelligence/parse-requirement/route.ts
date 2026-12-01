import { NextResponse } from 'next/server';
import { parseRequirementWithDeepSeek } from '@/src/lib/intelligence/deepSeekRequirementParser';
import { normalizeRequirementAgainstVocabulary, resolveRequirementCapabilities } from '@/src/lib/intelligence/requirementResolver';
import { loadLatestRecommendationPeriod, loadRecommendationCatalog, recommendationPeriodLabel } from '@/src/lib/intelligence/recommendationServer';
import { createIntelligenceRequestScope, intelligenceErrorResponse, readIntelligenceRequirement,
  requireIntelligenceAccess, runAuditedIntelligence } from '@/src/lib/intelligence/serverContext';
import type { RequirementParseResult } from '@/src/lib/intelligence/requirementSchema';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 30;

export async function POST(request: Request) {
  const { signal, deadline, close } = createIntelligenceRequestScope(request);
  try {
    const context = await requireIntelligenceAccess(request, signal);
    const requirement = await readIntelligenceRequirement(request, context.keys.digestKey);
    const { response } = await runAuditedIntelligence(context, 'AI_REQUIREMENT_PARSE', requirement, signal, async (requestId, audit) => {
      const { client, authority } = context;
      const { buildings, vocabulary } = await loadRecommendationCatalog(client, authority, signal);
      const period = await loadLatestRecommendationPeriod(client, buildings, signal);
      const startedAt = Date.now();
      const ai = await parseRequirementWithDeepSeek(requirement, vocabulary, signal, context, requestId, audit);
      const parsed = normalizeRequirementAgainstVocabulary(ai.parsed, vocabulary);
      const response: RequirementParseResult = {
        parsed, capabilities: resolveRequirementCapabilities(parsed, { latestMetricPeriod: recommendationPeriodLabel(period) }),
        proposalReference: requestId, meta: { ...ai.meta, durationMs: Date.now() - startedAt },
      };
      return { kind: 'legacy_intelligence_proposal/1', sessionId: context.identity.sessionId,
        permissionRevision: authority.permissionRevision, policyVersion: authority.policyVersion, period, candidates: [], response };
    });
    return NextResponse.json(response, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) {
    return intelligenceErrorResponse(error, request, deadline);
  } finally {
    close();
  }
}
