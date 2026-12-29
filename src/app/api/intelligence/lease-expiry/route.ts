import { withAuditOutcome } from '@/src/lib/audit/routeOutcome';
import { NextResponse } from 'next/server';
import { assigneeFilterSchema, assignExpirySchema, saveReviewSchema } from '@/src/lib/leaseExpiry/contracts';
import { requireLeaseExpiryAccess, requestedExpirySource, reviewJson, reviewListResponse, reviewRpcError, writeAuditLeaseExpiryReview } from '@/src/lib/leaseExpiry/server';

export async function GET(request: Request) {
  try {
    const context = await requireLeaseExpiryAccess(request);
    if (context instanceof NextResponse) return context;
    const params = new URL(request.url).searchParams;
    const source = requestedExpirySource(params, context.canReadHistory);
    if (source instanceof NextResponse) return source;
    const page = Number(params.get('page') ?? 1);
    const query = params.get('query')?.trim() ?? '';
    const scope = params.get('scope') ?? 'window';
    const assignee = assigneeFilterSchema.safeParse(params.get('assignedTo') ?? '');
    if (!assignee.success || !Number.isInteger(page) || page < 1 || page > 10000 || query.length > 100 || !['window', 'saved'].includes(scope)) return reviewJson({ error: '筛选条件不正确' }, 400);
    const { data, error } = await context.readList('reviews', {
      p_source_kind: source, p_page: page, p_query: query, p_scope: scope,
      ...(assignee.data && { p_assignee: assignee.data }),
    });
    if (error) return reviewRpcError(error);
    if (context.confirmRead && !await context.confirmRead()) return reviewJson({ error: '查看权限已变更，请刷新' }, 403);
    return reviewListResponse(data, source);
  } catch { return reviewJson({ error: '读取未完成，请重试' }, 503); }
}
export const POST = withAuditOutcome('intelligence/lease-expiry', async function (request: Request) {
  try {
    const context = await requireLeaseExpiryAccess(request);
    if (context instanceof NextResponse) return context;
    const raw = await request.text();
    if (raw.length > 20000) return reviewJson({ error: '核实备注过长' }, 413);
    let body: unknown;
    try { body = JSON.parse(raw); } catch { return reviewJson({ error: '请求格式不正确' }, 400); }
    const assignment = assignExpirySchema.safeParse(body);
    if (assignment.success) {
      if (!context.canWrite || (!context.canReadHistory && assignment.data.items.some(item => item.source_kind !== 'live'))) {
        return reviewJson({ error: '当前角色无权分派该来源' }, 403);
      }
      const { data, error } = await context.client.rpc('lease_expiry_review_save', {
        p_actor: context.actorId, p_assignments: assignment.data.items, p_assigned_to: assignment.data.assigned_to,
      });
      return error ? reviewRpcError(error) : reviewJson(data);
    }
    const input = saveReviewSchema.safeParse(body);
    if (!input.success) return reviewJson({ error: '请检查状态、备注和来源依据；资料不足或来源差异必须说明原因' }, 400);
    if (!context.canWrite || (!context.canReadHistory && input.data.source_kind !== 'live')) {
      return reviewJson({ error: '当前角色无权修改该来源' }, 403);
    }
    const { data, error } = await writeAuditLeaseExpiryReview(context.client, context.actorId, input.data);
    if (error) return reviewRpcError(error);
    return reviewJson(data);
  } catch { return reviewJson({ error: '保存结果未确认。保留当前输入，可重试同一请求。' }, 503); }
});
