import { withAuditOutcome } from '@/src/lib/audit/routeOutcome';
import { scheduleCoreAudit, type CoreAuditEvent } from '@/src/lib/audit/coreEvents';
import { createHash } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { resolveEffectiveRequestIdentity } from '@/src/lib/server/impersonationAuth';
import { parseUserRole } from '@/src/types/auth';
import { BENCHMARK_SCENARIOS, loadAiWebReport } from '@/src/lib/research-studio/aiReportService';
import { ColliersError } from '@/src/features/colliers-ai/server/errors';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const privateHeaders = {
  'Cache-Control': 'private, no-store, max-age=0',
  Vary: 'Authorization, X-Colliers-Impersonate-User',
  'X-Content-Type-Options': 'nosniff',
  'X-Robots-Tag': 'noindex, nofollow, noarchive',
};

export const GET = withAuditOutcome('research/ai/item', async function (
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const reject = (error: string, status: number) =>
    NextResponse.json({ error }, { status, headers: privateHeaders });

  const authHeader = request.headers.get('authorization') || '';
  if (!/^Bearer\s+\S+$/i.test(authHeader)) return reject('请先登录平台账号', 401);

  const { id } = await context.params;
  if (!id || id.length > 100) return reject('研究报告编号无效', 400);

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const secret = process.env.SUPABASE_SECRET_KEY;
  if (!url || !secret) return reject('AI 研究报告服务配置不完整', 503);

  const client = createClient(url, secret, { auth: { persistSession: false, autoRefreshToken: false } });
  let event: CoreAuditEvent | undefined;
  const failure = async (message: string, status: number) => {
    if (event) scheduleCoreAudit(client, event, status === 403 ? 'denied' : 'failed', status);
    return reject(message, status);
  };
  try {
    const resolved = await resolveEffectiveRequestIdentity(request, client, 'business-read');
    if ('response' in resolved) {
      for (const [k, v] of Object.entries(privateHeaders)) resolved.response.headers.set(k, v);
      return resolved.response;
    }

    const { identity } = resolved;
    const benchmark = BENCHMARK_SCENARIOS.find(scenario => scenario.id === id);
    if (benchmark) event = { action: 'RESEARCH_AI_GENERATE', module: 'research', actorId: identity.caller.id,
      target: 'AI 研究报告', title: benchmark.title, operation: 'prepare_view' };
    const role = parseUserRole(identity.effectiveRole);
    if (!role || identity.caller.app_metadata?.must_change_password) {
      return failure('当前账号无权查看 AI 研究报告', 403);
    }

    const tokenDigest = createHash('sha256').update(authHeader).digest('hex').slice(0, 16);
    const payload = await loadAiWebReport(client, id, {
      actorId: identity.caller.id,
      effectiveUserId: identity.effectiveUserId,
      sessionId: `ai-report-${tokenDigest}`,
      role,
    }, request);

    if (!payload) return failure('未找到该 AI 研究报告或无权访问', 404);
    if (event) scheduleCoreAudit(client, { ...event, targetId: id }, 'success', 200);
    return NextResponse.json({ payload }, { status: 200, headers: privateHeaders });
  } catch (error) {
    if ((error instanceof ColliersError && error.code === 'FORBIDDEN')
      || (error instanceof Error && error.message === 'QUERY_DENIED')) return failure('当前账号无权查看 AI 研究报告', 403);
    if (error instanceof Error && error.message === 'QUERY_UNAUTHENTICATED') return reject('请先登录平台账号', 401);
    return failure('暂时无法生成 AI 研究报告，请稍后重试', 503);
  }
});
