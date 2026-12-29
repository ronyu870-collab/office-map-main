import { withAuditOutcome } from '@/src/lib/audit/routeOutcome';
import { projectRoadmapWithActivity, roadmapOverride, roadmapOverrideInput, roadmapRead } from '@/src/lib/admin/roadmapUpdates';
import { getProjectRoadmapData } from '@/src/lib/admin/projectRoadmapData';
import { authorizePitch, pitchDependencies, pitchRpc, type PitchDependencies } from '@/src/lib/pitch-shared/data/store';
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

async function handleRoadmap(request: Request, update: boolean): Promise<Response> {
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

    const signal = AbortSignal.any([request.signal, AbortSignal.timeout(8_000)]);
    if (update) {
      const input = roadmapOverrideInput.safeParse(await request.json().catch(() => null));
      if (!input.success) return Response.json({ error: '请填写状态、0–100 的整数进度及阶段重点' }, { status: 400, headers });
      const value = input.data;
      const saved = await dependencies.client.rpc('admin_project_roadmap_save', {
        p_actor: identity.caller.id, p_project: value.project_id,
        p_project_title: getProjectRoadmapData(true).projects[value.project_id].title,
        p_expected_revision: value.expected_revision,
        p_status: value.status, p_progress: value.progress, p_focus: value.focus,
      }).abortSignal(signal);
      if (saved.error?.code === '40001') return Response.json({ error: '项目已被更新，请刷新总览后重新编辑' }, { status: 409, headers });
      if (saved.error?.code === '42501') return Response.json({ error: '项目管理仅限真实管理员访问' }, { status: 403, headers });
      if (saved.error) throw saved.error;
      return Response.json(roadmapOverride.parse(saved.data), { headers });
    }

    const [pitchAllowed, activity] = await Promise.all([
      hasPitchAccess(request, dependencies),
      dependencies.client.rpc('admin_project_roadmap_read', { p_actor: identity.caller.id }).abortSignal(signal),
    ]);
    if (activity.error?.code === '42501') return Response.json({ error: '项目管理仅限真实管理员访问' }, { status: 403, headers });
    if (activity.error) throw activity.error;
    return Response.json(projectRoadmapWithActivity(getProjectRoadmapData(pitchAllowed), roadmapRead.parse(activity.data)), { headers });
  } catch {
    return Response.json({ error: update ? '暂时无法保存项目状态，请刷新核对后重试' : '项目路线图暂时无法读取' }, { status: 503, headers });
  }
}

export const GET = withAuditOutcome('admin/project-roadmap', function (request: Request) {
  return handleRoadmap(request, false);
});

export const PATCH = withAuditOutcome('admin/project-roadmap', function (request: Request) {
  return handleRoadmap(request, true);
});
