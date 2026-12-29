import { withAuditOutcome } from '@/src/lib/audit/routeOutcome';
import { handleDevPlanRequest } from '@/src/lib/admin/dev-plans/server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Context = { params: Promise<{ path?: string[] }> };
async function route(request: Request, context: Context) {
  return handleDevPlanRequest(request, (await context.params).path ?? []);
}

const auditedRoute = withAuditOutcome('admin/dev-plans/item', route);
export { auditedRoute as GET, auditedRoute as POST, auditedRoute as PATCH, auditedRoute as DELETE };
