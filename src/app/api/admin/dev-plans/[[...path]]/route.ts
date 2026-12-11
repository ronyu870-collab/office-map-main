import { handleDevPlanRequest } from '@/src/lib/admin/dev-plans/server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Context = { params: Promise<{ path?: string[] }> };
async function route(request: Request, context: Context) {
  return handleDevPlanRequest(request, (await context.params).path ?? []);
}

export { route as GET, route as POST, route as PATCH, route as DELETE };
