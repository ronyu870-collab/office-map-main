import { handleAiReadiness, readinessJson } from '@/src/lib/intelligence/control/readiness';
import { queryHttpDependencies } from '@/src/lib/intelligence/query/dependencies';
import { IMPERSONATION_REQUEST_HEADER } from '@/src/lib/server/impersonationAuth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  if (request.headers.has(IMPERSONATION_REQUEST_HEADER)) return readinessJson({ status: 'denied' }, 403);
  if (!request.headers.has('authorization')) return readinessJson({ status: 'denied' }, 401);
  try {
    return await handleAiReadiness(request, queryHttpDependencies().client);
  } catch {
    return readinessJson({ status: 'unavailable' }, 503);
  }
}
