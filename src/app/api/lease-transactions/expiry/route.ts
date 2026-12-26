import { NextResponse } from 'next/server';
import { assigneeFilterSchema } from '@/src/lib/leaseExpiry/contracts';
import { requireLeaseExpiryAccess, requestedExpirySource, reviewJson, reviewListAllowed, reviewListResponse, reviewRpcError } from '@/src/lib/leaseExpiry/server';

export async function GET(request: Request) {
  try {
    const context = await requireLeaseExpiryAccess(request);
    if (context instanceof NextResponse) return context;
    const params = new URL(request.url).searchParams;
    const source = requestedExpirySource(params, context.canReadHistory);
    if (source instanceof NextResponse) return source;
    const page = Number(params.get('page') ?? 1);
    const assignee = assigneeFilterSchema.safeParse(params.get('assignedTo') ?? '');
    const format = params.get('format') ?? '';
    if (!assignee.success || !['', 'xlsx'].includes(format) || !Number.isInteger(page) || page < 1 || page > 10000 || (params.get('scope') ?? 'window') !== 'window') return reviewJson({ error: '筛选条件不正确' }, 400);
    if (format === 'xlsx' && context.isImpersonating) return reviewJson({ error: '模拟期间不能导出线索' }, 403);
    const { data, error } = await context.readList('timeline', {
      p_source_kind: source, p_page: format === 'xlsx' ? 1 : page,
      ...(assignee.data && { p_assignee: assignee.data }),
      ...(format === 'xlsx' && { p_export: true }),
    });
    if (error) return reviewRpcError(error);
    if (context.confirmRead && !await context.confirmRead()) return reviewJson({ error: '查看权限已变更，请刷新' }, 403);
    if (format !== 'xlsx' || !reviewListAllowed(data, source)) {
      return reviewListResponse(context.isImpersonating ? { ...data, can_assign: false } : data, source);
    }
    if (data.total > 10_000) return reviewJson({ error: '线索超过一万条，请按顾问缩小范围后导出' }, 413);
    const [{ buildLeaseExpiryWorkbook }, { workbookBytes, XLSX_MIME }] = await Promise.all([
      import('@/src/lib/leaseExpiry/exportLeaseExpiryExcel'), import('@/src/lib/excel'),
    ]);
    const bytes = await workbookBytes(buildLeaseExpiryWorkbook(data));
    const current = await requireLeaseExpiryAccess(request);
    if (current instanceof NextResponse) return current;
    if (current.isImpersonating || context.actorId !== current.actorId || (source === 'history' && !current.canReadHistory)) {
      return reviewJson({ error: '导出权限已变更' }, 403);
    }
    return new Response(bytes.buffer, {
      headers: {
        'Content-Type': XLSX_MIME,
        'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(`租约到期线索-${context.asOf}.xlsx`)}`,
        'Cache-Control': 'private, no-store',
        Vary: 'Authorization, x-colliers-impersonate-user, x-colliers-impersonate-session',
      },
    });
  } catch { return reviewJson({ error: '读取未完成，请重试' }, 503); }
}
