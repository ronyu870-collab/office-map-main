import { withAuditOutcome } from '@/src/lib/audit/routeOutcome';
import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import { readQueryBody } from '@/src/lib/intelligence/query/httpBody';
import { isQuerySameOrigin } from '@/src/lib/intelligence/query/sameOrigin';
import { authorizePitch, pitchDependencies, pitchRpc } from '@/src/lib/pitch-shared/data/store';
import { clientGenerationSchema } from '@/src/lib/pitch/business/protocol';
import { hasImpersonationHeaders } from '@/src/services/impersonationHeaders';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const headers = { 'Cache-Control': 'private, no-store', Vary: 'Authorization, x-colliers-impersonate-user, x-colliers-impersonate-session', 'X-Content-Type-Options': 'nosniff' };
const reply = (data: unknown, status = 200) => Response.json(data, { status, headers });
const readSchema = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('list_projects'), before: z.uuid().optional() }),
  z.strictObject({ action: z.literal('export_eligibility'), projectId: z.uuid(), audience: z.literal('client') }),
  z.strictObject({ action: z.literal('client_plan'), projectId: z.uuid(), before: z.uuid().optional() }),
]);

function failure(error: unknown) {
  const code = error instanceof Error ? error.message : '';
  if (code === 'QUERY_UNAUTHENTICATED') return reply({ error: '登录已失效，请重新登录。' }, 401);
  if (['QUERY_DENIED', 'PITCH_DENIED'].includes(code)) return reply({ error: '当前账号没有访问所选资料的权限。' }, 403);
  if (['PITCH_CONFLICT', 'PITCH_SOURCE_CHANGED'].includes(code)) return reply({ error: '项目或素材已变化，请重新读取。' }, 409);
  if (code === 'PITCH_INVALID' || error instanceof z.ZodError) return reply({ error: '请检查项目与素材。' }, 422);
  return reply({ error: '暂时无法处理对客项目，请稍后重试。' }, 503);
}

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  if (!isQuerySameOrigin(request)) return reply({ error: '当前请求无权读取对客项目。' }, 403);
  if (params.size !== new Set(params.keys()).size) return reply({ error: '读取参数重复。' }, 400);
  try {
    if (hasImpersonationHeaders(request.headers)) {
      const { readHistoryProject } = await import('@/src/lib/pitch-v2/history-reader');
      return reply(await readHistoryProject(request, params));
    }
    if (params.get('action') === 'share_v2_insights') {
      const { getShareInsights } = await import('@/src/lib/pitch-shared/workspace/sharing-v2');
      return await getShareInsights(request);
    }
    const input = readSchema.safeParse(Object.fromEntries(params));
    if (!input.success) return reply({ error: '读取参数不合法。' }, 400);
    const ctx = await authorizePitch(request, pitchDependencies());
    if (input.data.action === 'client_plan') {
      const { readClientProposalPlan } = await import('@/src/lib/pitch/business/client-proposal');
      return reply(await readClientProposalPlan(ctx, input.data));
    }
    const data = await pitchRpc(ctx, input.data);
    if (input.data.action === 'export_eligibility') return reply(data);
    const items = z.array(z.object({ id: z.uuid() }).passthrough()).parse(data);
    return reply({ items: items.slice(0, 50), next: items.length > 50 ? items[49].id : null });
  } catch (error) { return failure(error); }
}

export const POST = withAuditOutcome('intelligence/pitch/v2/projects', async function (request: Request) {
  const params = new URL(request.url).searchParams;
  try {
    if (hasImpersonationHeaders(request.headers)) return reply({ error: '当前请求无权生成对客项目。' }, 403);
    if (params.size === 1 && params.get('action') === 'share_v2_create') {
      const { createV2ClientShare } = await import('@/src/lib/pitch-shared/workspace/sharing-v2');
      return await createV2ClientShare(request);
    }
    // Non-simulated share denials are audited by createV2ClientShare, which
    // performs its same-origin check after authentication.
    if (!isQuerySameOrigin(request)) return reply({ error: '当前请求无权生成对客项目。' }, 403);
    if (params.size) return reply({ error: '操作不合法。' }, 400);
    if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type') ?? '')) return reply({ error: '需要 JSON 请求。' }, 415);
    const body = await readQueryBody(request, randomBytes(32));
    if (body.rejection) return reply({ error: '请求过大或未完整接收。' }, body.rejection === 'body_too_large' ? 413 : 400);
    let raw: unknown;
    try { raw = JSON.parse(body.text ?? ''); } catch { return reply({ error: 'JSON 格式不合法。' }, 400); }
    const input = clientGenerationSchema.safeParse(raw);
    if (!input.success) return reply({ error: '对客项目参数不合法。' }, 400);
    const ctx = await authorizePitch(request, pitchDependencies());
    const { generateClientProposal } = await import('@/src/lib/pitch/business/client-proposal');
    return reply(await generateClientProposal(ctx, input.data));
  } catch (error) { return failure(error); }
});
