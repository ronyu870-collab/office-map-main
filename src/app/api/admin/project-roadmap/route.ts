import { getProjectRoadmapData } from '@/src/lib/admin/projectRoadmapData';
import { authorizePitch, pitchDependencies, pitchRpc, type PitchDependencies } from '@/src/lib/pitch/data/store';
import { IMPERSONATION_REQUEST_HEADER, resolveEffectiveRequestIdentity } from '@/src/lib/server/impersonationAuth';
import { canAccessAdminConsole } from '@/src/utils/adminAccess';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const headers = {
  'Cache-Control': 'no-store',
  'Vary': `Authorization, ${IMPERSONATION_REQUEST_HEADER}`,
  'X-Content-Type-Options': 'nosniff',
};

async function hasPitchAccess(request: Request, dependencies: PitchDependencies) {
  if (!dependencies.enabled) return false;

  try {
    const context = await authorizePitch(request, dependencies);
    // The read-only catalog rechecks live session, database switch and account grants.
    const catalog = await pitchRpc(context, { action: 'catalog' });
    return !!catalog && typeof catalog === 'object' && 'scopes' in catalog
      && Array.isArray(catalog.scopes) && catalog.scopes.length > 0;
  } catch {
    return false;
  }
}

export async function GET(request: Request): Promise<Response> {
  if (!/^Bearer\s+\S+$/i.test(request.headers.get('authorization') ?? '')) {
    return Response.json({ error: '请先登录管理员账号' }, { status: 401, headers });
  }

  try {
    const dependencies = pitchDependencies();
    const result = await resolveEffectiveRequestIdentity(request, dependencies.client);
    if ('response' in result) {
      for (const [name, value] of Object.entries(headers)) result.response.headers.set(name, value);
      return result.response;
    }

    const { identity } = result;
    if (!canAccessAdminConsole({
      role: identity.callerRole,
      impersonationActive: identity.isImpersonating || request.headers.has(IMPERSONATION_REQUEST_HEADER),
    }) || identity.caller.app_metadata?.must_change_password) {
      return Response.json({ error: '项目管理仅限真实管理员访问' }, { status: 403, headers });
    }

    const pitchAllowed = await hasPitchAccess(request, dependencies);
    return Response.json(getProjectRoadmapData(pitchAllowed), { headers });
  } catch {
    return Response.json({ error: '项目路线图暂时无法读取' }, { status: 503, headers });
  }
}
