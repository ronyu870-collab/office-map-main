import { createHash } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { resolveEffectiveRequestIdentity } from '@/src/lib/server/impersonationAuth';
import { parseUserRole } from '@/src/types/auth';
import { loadAiWebReport } from '@/src/lib/research-studio/aiReportService';
import { ColliersError } from '@/src/features/colliers-ai/server/errors';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const privateHeaders = {
  'Cache-Control': 'private, no-store, max-age=0',
  Vary: 'Authorization, X-Colliers-Impersonate-User',
  'X-Content-Type-Options': 'nosniff',
  'X-Robots-Tag': 'noindex, nofollow, noarchive',
};

export async function GET(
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

  try {
    const client = createClient(url, secret, { auth: { persistSession: false, autoRefreshToken: false } });
    const resolved = await resolveEffectiveRequestIdentity(request, client);
    if ('response' in resolved) {
      for (const [k, v] of Object.entries(privateHeaders)) resolved.response.headers.set(k, v);
      return resolved.response;
    }

    const { identity } = resolved;
    const role = parseUserRole(identity.effectiveRole);
    if (!role || identity.caller.app_metadata?.must_change_password) {
      return reject('当前账号无权查看 AI 研究报告', 403);
    }

    const tokenDigest = createHash('sha256').update(authHeader).digest('hex').slice(0, 16);
    const payload = await loadAiWebReport(client, id, {
      actorId: identity.caller.id,
      effectiveUserId: identity.effectiveUserId,
      sessionId: `ai-report-${tokenDigest}`,
      role,
    }, request);

    if (!payload) return reject('未找到该 AI 研究报告或无权访问', 404);
    return NextResponse.json({ payload }, { status: 200, headers: privateHeaders });
  } catch (error) {
    if ((error instanceof ColliersError && error.code === 'FORBIDDEN')
      || (error instanceof Error && error.message === 'QUERY_DENIED')) return reject('当前账号无权查看 AI 研究报告', 403);
    if (error instanceof Error && error.message === 'QUERY_UNAUTHENTICATED') return reject('请先登录平台账号', 401);
    return reject('暂时无法生成 AI 研究报告，请稍后重试', 503);
  }
}
