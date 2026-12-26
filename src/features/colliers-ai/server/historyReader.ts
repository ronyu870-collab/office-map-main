import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { VerifiedQueryIdentity } from '@/src/lib/business-core';
import { resolveEffectiveRequestIdentity } from '@/src/lib/server/impersonationAuth';
import { hasImpersonationHeaders, IMPERSONATION_REQUEST_HEADER, IMPERSONATION_SESSION_HEADER } from '@/src/services/impersonationHeaders';
import { getSessionIdFromAccessToken } from '@/src/utils/authSession';

const aiReads = new Set(['ai_query_authority', 'ai_query_snapshot_read', 'ai_query_available_periods',
  'ai_business_research_snapshot', 'ai_lease_research_snapshot', 'ai_lease_expiry_leads',
  'ai_knowledge_read_passage', 'ai_knowledge_access']);
const evidenceTables = new Set(['buildings', 'building_brochure_data', 'building_photos', 'lease_building_name_map',
  'lease_building_project_map', 'lease_transactions_read_v1', 'map_submarket_profiles']);
const pitchReads = new Set(['pitch_query_authority', 'pitch_history_drafts', 'pitch_history_projects']);
const readClients = new WeakSet<SupabaseClient>();

export function hasHistoryHeaders(request: Request) {
  return hasImpersonationHeaders(request.headers);
}

export function isHistoryReader(client: SupabaseClient) {
  return readClients.has(client);
}

/** Only the GET history handlers can obtain this adapter. Never hand it to
 * the normal model, writing, delivery or administrative code paths. */
export async function historyReader(request: Request, service: SupabaseClient, source: 'ai' | 'pitch') {
  const targetId = request.headers.get(IMPERSONATION_REQUEST_HEADER);
  const sessionId = request.headers.get(IMPERSONATION_SESSION_HEADER);
  const token = request.headers.get('authorization')?.match(/^Bearer\s+(\S+)$/i)?.[1];
  if (request.method !== 'GET' || !sessionId || !targetId) throw new Error('QUERY_DENIED');
  if (!token || token.length > 16377) throw new Error('QUERY_UNAUTHENTICATED');
  const resolved = await resolveEffectiveRequestIdentity(request, service);
  if ('response' in resolved) {
    if (resolved.response.status === 401) throw new Error('QUERY_UNAUTHENTICATED');
    throw new Error(resolved.response.status >= 500 ? 'QUERY_AUTHORITY_UNAVAILABLE' : 'QUERY_DENIED');
  }
  const { identity } = resolved;
  const adminId = identity.caller.id;
  if (!identity.isImpersonating || identity.callerRole !== 'admin' || identity.caller.app_metadata?.must_change_password
    || identity.impersonationSessionId !== sessionId || identity.effectiveUserId !== targetId || adminId === targetId) {
    throw new Error('QUERY_DENIED');
  }
  // Decode only after the auth service has verified this exact login.
  const loginId = getSessionIdFromAccessToken(token);
  let expiresAt: number;
  try {
    const claims = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8'));
    if (claims.sub !== adminId || !Number.isSafeInteger(claims.exp)) throw new Error();
    expiresAt = claims.exp * 1000;
  } catch { throw new Error('QUERY_UNAUTHENTICATED'); }
  if (!loginId || expiresAt <= Date.now()) throw new Error('QUERY_UNAUTHENTICATED');

  // Records and encrypted objects live in the employee/employee partition.
  // sessionId here is the simulation id, never a usable employee login.
  const actor: VerifiedQueryIdentity = { actorId: targetId, effectiveUserId: targetId, sessionId, expiresAt };
  const allowed = source === 'ai' ? aiReads : pitchReads;
  const client = {
    rpc(name: string, input: Record<string, unknown> = {}) {
      const { p_actor, p_effective, p_session, ...query } = input;
      if (!allowed.has(name) || (p_actor !== undefined && p_actor !== targetId)
        || (p_effective !== undefined && p_effective !== targetId) || (p_session !== undefined && p_session !== sessionId)
        || (name === 'ai_knowledge_access' && (query.p_input as { action?: string })?.action !== 'catalog')) {
        throw new Error('QUERY_DENIED');
      }
      return service.rpc('impersonation_history_read_v1', {
        p_admin: adminId, p_login: loginId, p_session: sessionId, p_target: targetId, p_read: name, p_input: query,
      });
    },
    from(table: string) {
      if (source !== 'ai' || !evidenceTables.has(table)) throw new Error('QUERY_DENIED');
      const rows = service.from(table);
      return { select: rows.select.bind(rows) };
    },
    storage: {
      from(bucket: string) {
        if (bucket !== 'pitch-studio-private') throw new Error('QUERY_DENIED');
        const objects = service.storage.from(bucket);
        const partition = 'colliers-ai-v2/current/' + targetId + '/' + targetId;
        function check(path: string) {
          if (path.includes('..') || !/^[a-zA-Z0-9_/.-]+$/.test(path) || (source === 'ai' && path !== partition && !path.startsWith(partition + '/'))
            || (source === 'pitch' && !path.startsWith('media/') && !path.startsWith('media-blobs/'))) throw new Error('QUERY_DENIED');
        }
        return {
          list(...args: Parameters<typeof objects.list>) {
            if (source !== 'ai') throw new Error('QUERY_DENIED');
            check(args[0] ?? '');
            return objects.list(...args);
          },
          download(...args: Parameters<typeof objects.download>) {
            check(args[0]);
            return objects.download(...args);
          },
        };
      },
    },
  } as unknown as SupabaseClient;
  // Existing evidence readers accept the SDK type. The object they receive
  // has no storage mutation, table mutation, model or signing capabilities.
  readClients.add(client);
  return { client, actor };
}
