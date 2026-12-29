import { withAuditOutcome } from '@/src/lib/audit/routeOutcome';
import { z } from 'zod';
import { configClient } from '@/src/lib/system-config/service';
import { hasImpersonationHeaders, IMPERSONATION_REQUEST_HEADER, IMPERSONATION_SESSION_HEADER } from '@/src/services/impersonationHeaders';

const mark = z.union([z.strictObject({ id: z.uuid() }), z.strictObject({ all: z.literal(true) })]);
const inbox = z.object({
  unreadCount: z.int().nonnegative(),
  notifications: z.array(z.object({
    id: z.uuid(), category: z.enum(['quarter_open','admin_override','lease_transfer_mention','admin_feedback','tour_request','lease_expiry_assignment']),
    title: z.string(), summary: z.string().nullable(), target_href: z.string().regex(/^\/(?![\\/])/),
    is_read: z.boolean(), read_at: z.string().nullable(), created_at: z.string(),
    quarter_buildings: z.array(z.object({
      id: z.guid(), name: z.string().min(1), target_href: z.string().regex(/^\/update\?/),
    })).max(3).nullish(),
  })),
});

async function handle(request: Request, update: boolean) {
  const token = request.headers.get('authorization')?.match(/^Bearer\s+(\S+)$/i)?.[1];
  if (!token) return Response.json({error:'请先登录'},{status:401});
  const target = request.headers.get(IMPERSONATION_REQUEST_HEADER)?.trim();
  const simulation = request.headers.get(IMPERSONATION_SESSION_HEADER)?.trim();
  if (hasImpersonationHeaders(request.headers) && (update || !target || !simulation)) {
    return Response.json({ error: update ? '只读模拟期间无法标记已读。' : '请先确认模拟身份。' }, { status: 403 });
  }
  try {
    const action = update ? mark.safeParse(await request.json().catch(()=>null)) : null;
    if (action && !action.success) return Response.json({error:'请选择一条提醒或全部已读'},{status:400});
    const client = configClient(token);
    // Both paths authenticate the original JWT in PostgreSQL. A preview is a stable GET
    // with a mandatory session binding, even if the browser forged one of the headers.
    const { data, error } = target && simulation
      ? await client.rpc('impersonation_user_inbox_v1', {}, { get: true })
        .setHeader(IMPERSONATION_REQUEST_HEADER, target)
        .setHeader(IMPERSONATION_SESSION_HEADER, simulation)
      : await client.rpc('user_inbox_v1', {
        p_id: action?.data && 'id' in action.data ? action.data.id : null,
        p_all: !!action?.data && 'all' in action.data,
      });
    if (error?.code==='P0002') return Response.json({error:'提醒不存在'},{status:404});
    if (error?.code==='42501') return Response.json({error:'无权查看提醒'},{status:403});
    if (error) throw error;
    return Response.json(inbox.parse(data),{headers:{'Cache-Control':'private, no-store'}});
  } catch {
    return Response.json({error:'暂时无法同步提醒，请重试'},{status:503});
  }
}

export async function GET(request: Request) { return handle(request,false); }
export const PATCH = withAuditOutcome('notifications', async function (request: Request) { return handle(request,true); });
export const POST = withAuditOutcome('notifications', async function (request: Request) { return handle(request,true); });
