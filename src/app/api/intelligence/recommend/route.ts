import { createHash } from 'node:crypto';
import { NextResponse } from 'next/server';
import { createIsolatedRequestTiming } from '@/src/lib/server/isolatedRequestTiming';
import { parseRequirementWithDeepSeek } from '@/src/lib/intelligence/deepSeekRequirementParser';
import { addRecommendationAdvisory, buildRecommendationPlan, RECOMMENDATION_RANKING_VERSION,
  type RecommendationResponse } from '@/src/lib/intelligence/recommendationEngine';
import { loadRecommendationAdvisory } from '@/src/lib/intelligence/recommendationAdvisoryServer';
import { buildRecommendationUniverse, loadRecommendationCatalog, loadRecommendationEvidence,
  loadLatestRecommendationPeriod, recommendationPeriodLabel, recommendationCandidateDigest, recheckRecommendationEvidence } from '@/src/lib/intelligence/recommendationServer';
import { normalizeRequirementAgainstVocabulary, resolveRequirementCapabilities } from '@/src/lib/intelligence/requirementResolver';
import { createIntelligenceRequestScope, intelligenceErrorResponse, readIntelligenceRequirement,
  requireIntelligenceAccess, runAuditedIntelligence } from '@/src/lib/intelligence/serverContext';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 30;

export async function POST(request: Request) {
  const timing = createIsolatedRequestTiming(request);
  const { signal, deadline, close } = createIntelligenceRequestScope(request);
  try {
    const context = await timing.measure('auth', () => requireIntelligenceAccess(request, signal));
    const requirement = await readIntelligenceRequirement(request, context.keys.digestKey);
    let recheckSources: (() => Promise<void>) | undefined;
    const { response } = await runAuditedIntelligence(context, 'AI_RECOMMENDATION', requirement, signal, async (requestId, audit) => {
      const { client, authority } = context;
      const { buildings, vocabulary } = await timing.measure('vocabulary', () => loadRecommendationCatalog(client, authority, signal));
      const { period, evidence } = await timing.measure('candidates', async () => {
        const period = await loadLatestRecommendationPeriod(client, buildings, signal);
        return { period, evidence: await loadRecommendationEvidence(client, buildings, period, authority, signal) };
      });
      const startedAt = Date.now();
      const ai = await timing.measure('model', () => parseRequirementWithDeepSeek(requirement, vocabulary, signal, context, requestId, audit));
      const rankStarted = timing.start();
      const parsed = normalizeRequirementAgainstVocabulary(ai.parsed, vocabulary);
      const latestMetricPeriod = recommendationPeriodLabel(period);
      const universe = buildRecommendationUniverse(buildings, evidence);
      const fullPlan = buildRecommendationPlan({
        parsed, capabilities: resolveRequirementCapabilities(parsed, { latestMetricPeriod }), proposalReference: requestId,
        meta: { ...ai.meta, durationMs: Date.now() - startedAt },
      }, requirement, universe);
      timing.finish('rank', rankStarted);
      const shortlist = fullPlan.recommendations.slice(0, 50);
      const advisory = await loadRecommendationAdvisory(context, shortlist, signal);
      const plan = addRecommendationAdvisory(fullPlan, shortlist, universe, advisory?.data);
      recheckSources = async () => {
        await Promise.all([
          recheckRecommendationEvidence(client, buildings, period, authority, evidence, signal),
          advisory?.recheck(),
        ]);
      };
      const { recommendations } = plan;
      const response: RecommendationResponse = {
        plan,
        meta: { generatedAt: new Date().toISOString(), universeCount: universe.length, latestMetricPeriod,
          returnedCount: recommendations.length, rankingVersion: RECOMMENDATION_RANKING_VERSION },
      };
      const included = new Set(recommendations.map(item => item.id));
      const candidates = universe.filter(candidate => included.has(candidate.id))
        .map(candidate => ({ id: candidate.id, digest: recommendationCandidateDigest(candidate, evidence) }));
      return { kind: 'legacy_intelligence_proposal/1', sessionId: context.identity.sessionId,
        permissionRevision: authority.permissionRevision, policyVersion: authority.policyVersion, period, candidates, response,
        evidence: {
          metrics: evidence.metrics.filter(row => included.has(row.building_id)),
          quarterScopeDigest: createHash('sha256').update(JSON.stringify([buildings, evidence])).digest('hex'),
          businessBindings: advisory?.businessBindings ?? [],
        },
      };
    }, async () => { await recheckSources?.(); });
    return timing.response(() => NextResponse.json(response, { headers: { 'Cache-Control': 'private, no-store' } }));
  } catch (error) {
    return intelligenceErrorResponse(error, request, deadline);
  } finally {
    close();
  }
}
