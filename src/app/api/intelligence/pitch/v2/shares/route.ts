import { withAuditOutcome } from '@/src/lib/audit/routeOutcome';
import { configClient } from '@/src/lib/system-config/service';
import { bookingReceipt, revokeReceipt, shareManagementMutation, shareManagementSnapshot } from '@/src/lib/pitch-v2/share-management';
import { IMPERSONATION_REQUEST_HEADER } from '@/src/services/impersonationHeaders';

function json(body: unknown, status = 200) {
  return Response.json(body, { status, headers: { 'Cache-Control': 'private, no-store', Vary: 'Authorization' } });
}

function replyForDatabaseError(error: { code: string; message: string }) {
  if (['PGRST301', 'PGRST302', 'PGRST303', '28000'].includes(error.code)) return json({ error: '登录已失效，请重新登录。' }, 401);
  if (error.code === '42501') return json({ error: '当前账号没有操作权限。' }, 403);
  if (error.code === 'P0002') return json({ error: '这条记录已不可用，请刷新列表。' }, 404);
  if (error.message === 'PITCH_TOUR_ASSIGNEE_UNAVAILABLE') return json({ error: '这位顾问暂不可接单，请刷新后重新选择。' }, 400);
  if (error.code === '22023') return json({ error: '请检查操作内容。' }, 400);
  return unavailable();
}

function unavailable() {
  return json({ error: '暂时无法同步分享与预约，请重试。' }, 503);
}

function identity(request: Request) {
  if (request.headers.has(IMPERSONATION_REQUEST_HEADER)) return json({ error: '请切回本人账号管理分享与预约。' }, 403);
  const token = request.headers.get('authorization')?.match(/^Bearer\s+(\S+)$/i)?.[1];
  return token ?? json({ error: '请先登录。' }, 401);
}

export async function GET(request: Request) {
  const token = identity(request);
  if (typeof token !== 'string') return token;
  try {
    const { data, error } = await configClient(token).rpc('pitch_v2_share_management_list_v1').abortSignal(request.signal);
    return error ? replyForDatabaseError(error) : json(shareManagementSnapshot.parse(data));
  } catch {
    return unavailable();
  }
}

export const POST = withAuditOutcome('intelligence/pitch/v2/shares', async function (request: Request) {
  const token = identity(request);
  if (typeof token !== 'string') return token;
  try {
    if (Number(request.headers.get('content-length')) > 20_000) return json({ error: '内容过长。' }, 413);
    const raw = await request.text();
    if (raw.length > 20_000) return json({ error: '内容过长。' }, 413);
    let body: unknown;
    try { body = JSON.parse(raw); } catch { return json({ error: '请检查操作内容。' }, 400); }
    const parsed = shareManagementMutation.safeParse(body);
    if (!parsed.success) return json({ error: '请检查操作内容。' }, 400);
    const input = parsed.data;
    const client = configClient(token);
    // The caller's JWT supplies the actor. The write and audit entry commit together.
    if (input.action === 'revoke') {
      const { data, error } = await client.rpc('pitch_v2_share_revoke_v1', {
        p_share_id: input.shareId,
        ...(input.reason !== undefined && { p_reason: input.reason }),
      }).abortSignal(request.signal);
      return error ? replyForDatabaseError(error) : json(revokeReceipt.parse(data));
    }

    const { data, error } = await client.rpc('pitch_v2_tour_request_update_v1', {
      p_request_id: input.requestId,
      p_follow_up_status: input.followUpStatus,
      ...(input.assignedTo !== undefined && { p_assigned_to: input.assignedTo }),
      ...(input.followUpNote !== undefined && { p_follow_up_note: input.followUpNote }),
    }).abortSignal(request.signal);
    return error ? replyForDatabaseError(error) : json(bookingReceipt.parse(data));
  } catch {
    return unavailable();
  }
});
