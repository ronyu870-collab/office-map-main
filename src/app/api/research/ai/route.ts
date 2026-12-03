import { createHash } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { canReadQuarterlyResearch } from '@/src/config/quarterlyResearch';
import { resolveEffectiveRequestIdentity } from '@/src/lib/server/impersonationAuth';
import { parseUserRole } from '@/src/types/auth';
import { listAiWebReports } from '@/src/lib/research-studio/aiReportService';
import type { ResearchHubPayload } from '@/src/lib/research-studio/aiReportTypes';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const privateHeaders = {
  'Cache-Control': 'private, no-store, max-age=0',
  Vary: 'Authorization, X-Colliers-Impersonate-User',
  'X-Content-Type-Options': 'nosniff',
  'X-Robots-Tag': 'noindex, nofollow, noarchive',
};

const QUICK_SUBMARKETS = ['CBD', '金融街', '中关村', '望京-酒仙桥', '丽泽', '亦庄', '北清路', '上地'];

export async function GET(request: NextRequest) {
  const reject = (error: string, status: number) =>
    NextResponse.json({ error }, { status, headers: privateHeaders });

  const authHeader = request.headers.get('authorization') || '';
  if (!/^Bearer\s+\S+$/i.test(authHeader)) return reject('请先登录平台账号', 401);

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const secret = process.env.SUPABASE_SECRET_KEY;
  if (!url || !secret) return reject('报告中心服务配置不完整', 503);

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
      return reject('当前账号无权访问报告中心', 403);
    }

    const tokenDigest = createHash('sha256').update(authHeader).digest('hex').slice(0, 16);
    const aiReports = await listAiWebReports(client, {
      actorId: identity.caller.id,
      effectiveUserId: identity.effectiveUserId,
      sessionId: `hub-${tokenDigest}`,
      role,
    });

    const payload: ResearchHubPayload = {
      generatedAt: new Date().toISOString(),
      userRole: role,
      canAccessQuarterly:
        canReadQuarterlyResearch(identity.callerRole, identity.isImpersonating)
        && canReadQuarterlyResearch(identity.effectiveRole),
      aiReports,
      quickSubmarkets: QUICK_SUBMARKETS,
    };

    return NextResponse.json({ payload }, { status: 200, headers: privateHeaders });
  } catch {
    return reject('暂时无法读取报告中心，请稍后重试', 503);
  }
}
