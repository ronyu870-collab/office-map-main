import 'server-only';
import { resolvePermissionContext } from '@/src/lib/permissions/server';
import type { SupabaseClient } from '@supabase/supabase-js';
import { buildingPhotoPreviewMode, leaseExpiryReviewEnabled, pitchStudioEnabled } from '@/src/config/runtimeModuleFlags';
import { colliersAiRolloutSummary, getColliersAiV2Status } from '@/src/features/colliers-ai/server/featureFlag';
import { modelReadinessSummary, readModelControl } from '@/src/features/colliers-ai/server/modelControl';
import { errorDetails } from '@/src/features/colliers-ai/server/errors';
import { configuredKnowledgeEmbeddingProvider } from '@/src/lib/shared-intelligence/knowledge/embeddings';
import { loadDataAuthority, verifyQueryIdentity, type VerifiedQueryIdentity } from '@/src/lib/intelligence/query/serverAuthority';
import { IMPERSONATION_REQUEST_HEADER } from '@/src/lib/server/impersonationAuth';
import { readinessSchema, type AiReadiness } from './readinessView';

export function knowledgeReadiness(
  provider: typeof configuredKnowledgeEmbeddingProvider = configuredKnowledgeEmbeddingProvider,
): AiReadiness['model']['knowledge'] {
  try {
    return provider().execution === 'local' ? 'local' : 'vector-configured';
  } catch {
    return 'unavailable';
  }
}

async function currentAccess(client: SupabaseClient, actor: VerifiedQueryIdentity, signal: AbortSignal, pitch = false) {
  try {
    const authority = await loadDataAuthority(client, actor, signal, pitch ? 'pitch' : undefined);
    return authority.grants.includes('query:catalog') && (!pitch || authority.grants.includes('export:internal'))
      ? 'available' : 'denied';
  } catch (error) {
    signal.throwIfAborted();
    return error instanceof Error && ['QUERY_DENIED', 'QUERY_UNAUTHENTICATED'].includes(error.message) ? 'denied' : 'unknown';
  }
}

async function currentTeamAccess(client: SupabaseClient, actor: VerifiedQueryIdentity, signal: AbortSignal) {
  try {
    const { data, error } = await client.rpc('pitch_v2_team_has_access', {
      p_actor: actor.actorId, p_session: actor.sessionId,
    }).abortSignal(signal);
    if (!error && typeof data === 'boolean') return data ? 'available' : 'denied';
  } catch {
    signal.throwIfAborted();
  }
  return 'unknown';
}

async function queryGate(client: SupabaseClient, actor: VerifiedQueryIdentity, signal: AbortSignal) {
  // The control RPC continues to decide who may read this flag. Only its boolean is projected.
  try {
    const { data, error } = await client.rpc('ai_control_manage', {
      p_actor: actor.actorId, p_session: actor.sessionId, p_action: 'read', p_input: {},
    }).abortSignal(signal);
    if (!error && data?.allowed === true && typeof data.globalControl?.enabled === 'boolean') {
      return data.globalControl.enabled ? 'open' : 'paused';
    }
  } catch {
    signal.throwIfAborted();
  }
  return 'unknown';
}

export const readinessJson = (body: unknown, status = 200) => Response.json(body, {
  status,
  headers: { 'Cache-Control': 'private, no-store', Vary: `Authorization, ${IMPERSONATION_REQUEST_HEADER}`, 'X-Content-Type-Options': 'nosniff' },
});

export async function handleAiReadiness(request: Request, client: SupabaseClient) {
  if (request.headers.has(IMPERSONATION_REQUEST_HEADER)) return readinessJson({ status: 'denied' }, 403);
  try {
    const actor = await verifyQueryIdentity(request, client, { requireAdmin: true });
    const signal = AbortSignal.any([request.signal, AbortSignal.timeout(6000)]);
    const control = await readModelControl(client, actor, signal);
    const permissions = resolvePermissionContext(control.permission_context);
    const pitch = pitchStudioEnabled(permissions);
    const [aiAccess, pitchAccess, teamAccess, gate] = await Promise.all([
      getColliersAiV2Status(permissions).enabled ? currentAccess(client, actor, signal) : 'denied',
      pitch ? currentAccess(client, actor, signal, true) : 'denied',
      pitch ? currentTeamAccess(client, actor, signal) : 'denied',
      queryGate(client, actor, signal),
    ]);
    signal.throwIfAborted();
    if (actor.expiresAt <= Date.now()) return readinessJson({ status: 'denied' }, 401);
    return readinessJson(readinessSchema.parse({
      model: { ...modelReadinessSummary(control, actor.actorId), knowledge: knowledgeReadiness() },
      modules: {
        ai: { ...colliersAiRolloutSummary(permissions), access: aiAccess, paidPaused: control.paused, queryGate: gate },
        pitch: { enabled: pitch, access: pitchAccess, teamAccess },
        leaseReview: leaseExpiryReviewEnabled(permissions),
        photoPreview: buildingPhotoPreviewMode(permissions),
      },
    }));
  } catch (error) {
    const { status } = errorDetails(error);
    return status === 401 || status === 403
      ? readinessJson({ status: 'denied' }, status)
      : readinessJson({ status: 'unavailable' }, 503);
  }
}
