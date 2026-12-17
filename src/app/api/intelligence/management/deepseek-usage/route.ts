import { handleDeepSeekUsage, usageJson } from '@/src/lib/intelligence/control/deepseekUsage';
import { queryHttpDependencies } from '@/src/lib/intelligence/query/dependencies';
import { IMPERSONATION_REQUEST_HEADER } from '@/src/lib/server/impersonationAuth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  if (request.headers.has(IMPERSONATION_REQUEST_HEADER)) return usageJson({ status: 'denied' }, 403);
  if (!request.headers.has('authorization')) return usageJson({ status: 'denied' }, 401);
  try {
    return await handleDeepSeekUsage(request, queryHttpDependencies().client);
  } catch {
    return usageJson({ status: 'unavailable' }, 503);
  }
}
