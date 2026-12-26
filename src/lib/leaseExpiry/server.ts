import { getSystemConfig } from '@/src/lib/system-config/service';
import { leaseExpiryReviewEnabled } from '@/src/config/runtimeModuleFlags';
import { NextResponse } from 'next/server';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { evaluatePermission } from '@/src/lib/permissions';
import { resolveEffectiveRequestIdentity } from '@/src/lib/server/impersonationAuth';
import { hasSimulationHeaders, impersonationBusinessRead, impersonationReadRpc } from '@/src/lib/server/impersonationBusinessRead';
import { chinaToday, type SaveReview, type SourceKind } from './contracts';

export function reviewJson(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: { 'Cache-Control': 'private, no-store', Vary: 'Authorization, x-colliers-impersonate-user, x-colliers-impersonate-session' } });
}
export async function requireLeaseExpiryAccess(request: Request) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY;
  if (!url || !key) return reviewJson({ error: '核实服务配置未就绪' }, 503);
  const client = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  const result = await resolveEffectiveRequestIdentity(request, client);
  if ('response' in result) {
    result.response.headers.set('Cache-Control', 'private, no-store');
    return result.response;
  }
  const { identity } = result;
  if (identity.isImpersonating || hasSimulationHeaders(request)) {
    if (request.method !== 'GET') return reviewJson({ error: '模拟期间不能核实或分派线索' }, 403);
    const readScope = () => impersonationBusinessRead(request, identity, 'lease_expiry');
    const scope = await readScope();
    const readRpc = impersonationReadRpc(request, identity);
    if (!scope || !readRpc) return reviewJson({ error: '当前账号无权查看租约到期记录' }, 403);
    return {
      client, actorId: identity.effectiveUserId, canReadHistory: scope.can_read_history, canWrite: false,
      isImpersonating: true, asOf: null,
      readList: (view: 'reviews' | 'timeline', args: Record<string, unknown>) =>
        readRpc('impersonation_lease_expiry_v1', { p_view: view, ...args }),
      // A switch, expiry or revocation during a slow list request invalidates the whole response.
      confirmRead: async () => (await readScope())?.can_read_history === scope.can_read_history,
    };
  }
  const permissions = { config: await getSystemConfig(client), role: identity.effectiveRole,
    isImpersonating: identity.isImpersonating,
    active: !identity.caller.app_metadata?.must_change_password, aiPaused: true, budgetExhausted: true };
  if (!leaseExpiryReviewEnabled(permissions) || !evaluatePermission(permissions, 'business_read')) {
    return reviewJson({ error: '当前账号无权查看租约到期记录' }, 403);
  }
  const asOf = chinaToday();
  // Both list RPCs check the effective account and current access in their transaction.
  return { client, actorId: identity.caller.id, asOf, canReadHistory: evaluatePermission(permissions, 'manage'),
    canWrite: evaluatePermission(permissions, 'business_write'), isImpersonating: false, confirmRead: null,
    readList: (view: 'reviews' | 'timeline', args: Record<string, unknown>) =>
      client.rpc(view === 'timeline' ? 'lease_expiry_context_list' : 'lease_expiry_review_list', { p_actor: identity.caller.id, p_as_of: asOf, ...args }) };
}
export function requestedExpirySource(params: URLSearchParams, canReadHistory: boolean): SourceKind | NextResponse {
  const source = params.get('record_source') ?? params.get('source') ?? 'live';
  if (source === 'live') return source;
  if (source !== 'history') return reviewJson({ error: '成交来源无效' }, 400);
  return canReadHistory ? source : reviewJson({ error: '无权查看历史线索' }, 403);
}

export function reviewListAllowed(data: { items?: { source_kind?: string }[] }, source: SourceKind) {
  return Array.isArray(data?.items) && data.items.every(row => row.source_kind === source);
}

export function reviewListResponse(data: { items?: { source_kind?: string }[] }, source: SourceKind) {
  if (!reviewListAllowed(data, source)) {
    return reviewJson({ error: '核实清单来源权限已变化，请刷新' }, 403);
  }
  return reviewJson(data);
}
export function reviewRpcError(error: { code?: string; message?: string }) {
  if (error.code === '42501') return reviewJson({ error: '权限已变更或账号已停用，请重新登录' }, 403);
  if (error.message === 'F6_ASSIGNEE_UNAVAILABLE') return reviewJson({ error: '该顾问当前无法查看所选线索，请选择其他顾问' }, 400);
  if (error.code === '22023') return reviewJson({ error: '核实资料格式不正确' }, 400);
  if (error.code === 'P0002') return reviewJson({ error: '原始记录已不可用' }, 404);
  if (error.message === 'F6_SOURCE_CHANGED') return reviewJson({ error: '原始资料已变化。请保留当前备注，重新载入后核对。', code: 'source_changed' }, 409);
  if (error.message === 'F6_REVISION_CONFLICT') return reviewJson({ error: '另一位管理员已更新草稿。请保留当前备注，重新载入后核对。', code: 'revision_conflict' }, 409);
  if (error.message === 'F6_REQUEST_CONFLICT') return reviewJson({ error: '保存请求内容不一致，请重新载入后核对。', code: 'request_conflict' }, 409);
  return reviewJson({ error: '核实服务暂时不可用，请稍后重试' }, 503);
}
// Awaiting this RPC persists both the draft and its before/after audit event atomically.
export async function writeAuditLeaseExpiryReview(client: SupabaseClient, actorId: string, input: SaveReview) {
  return await client.rpc('lease_expiry_review_save', {
    p_source_kind: input.source_kind, p_actor: actorId, p_source_id: input.source_id, p_expected_revision: input.expected_revision,
    p_source_fingerprint: input.source_fingerprint, p_request_id: input.request_id,
    p_status: input.status, p_notes: input.notes, p_evidence_reference: input.evidence_reference,
    ...(input.assigned_to !== undefined && { p_assigned_to: input.assigned_to, p_update_assignment: true }),
  });
}
