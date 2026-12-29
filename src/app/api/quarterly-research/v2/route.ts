import { withAuditOutcome } from '@/src/lib/audit/routeOutcome';
import { createHash } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { isResearchEdition, LATEST_RESEARCH_EDITION } from '@/src/config/quarterlyResearch';
import { parseUserRole } from '@/src/types/auth';
import { resolveEffectiveRequestIdentity } from '@/src/lib/server/impersonationAuth';
import { loadQuarterlyFlagshipPayload } from '@/src/lib/quarterly-research/flagshipAdapter';
import {
  formatDynamicPublication, loadVisibleDynamicPublication, quarterKeySchema, quarterlyHeaders, quarterlyReadContext,
} from '@/src/lib/quarterly-research/dynamicPublications';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

async function serve(request: NextRequest, head = false) {
  const reject = (error: string, status: number) => head
    ? new NextResponse(null, { status, headers: quarterlyHeaders })
    : NextResponse.json({ error }, { status, headers: quarterlyHeaders });

  const authHeader = request.headers.get('authorization') ?? '';
  const token = authHeader.match(/^Bearer\s+(\S+)$/i)?.[1];
  if (!token) return reject('请先登录平台账号', 401);

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const secret = process.env.SUPABASE_SECRET_KEY;
  if (!url || !secret) return reject('报告服务暂不可用', 503);

  try {
    const client = createClient(url, secret, { auth: { persistSession: false, autoRefreshToken: false } });
    const result = await resolveEffectiveRequestIdentity(request, client);
    if ('response' in result) {
      if (head) return new NextResponse(null, { status: result.response.status, headers: quarterlyHeaders });
      for (const [key, value] of Object.entries(quarterlyHeaders)) result.response.headers.set(key, value);
      return result.response;
    }
    const { identity } = result;
    if (!parseUserRole(identity.effectiveRole) || identity.caller.app_metadata?.must_change_password) {
      return reject('当前账号无权访问季报', 403);
    }
    const access = await quarterlyReadContext(token, identity, request.headers);
    if (!access?.canRead) return reject('当前账号无权访问季报', 403);

    const edition = request.nextUrl.searchParams.get('edition') || LATEST_RESEARCH_EDITION;
    const preview = request.nextUrl.searchParams.get('preview') === '1';
    if (preview && !access.canManage) return reject('当前账号无权预览季报', 403);
    const allowed = new NextResponse(null, { status: 204, headers: quarterlyHeaders });

    if (isResearchEdition(edition)) {
      if (!access.canManage) return reject('当前账号无权访问这期季报', 403);
      if (head) return allowed;
      const tokenDigest = createHash('sha256').update(authHeader).digest('hex').slice(0, 16);
      const payload = await loadQuarterlyFlagshipPayload(edition, {
        actorId: identity.caller.id,
        effectiveUserId: identity.effectiveUserId,
        sessionId: `qr-v2-${tokenDigest}`,
      }, client);
      return NextResponse.json({ payload }, { headers: quarterlyHeaders });
    }

    if (!quarterKeySchema.safeParse(edition).success) return reject('该季度报告不可用', 404);
    const publication = await loadVisibleDynamicPublication(access.client, edition, access.canManage, preview);
    if (!publication) return reject('该季度报告不可用', 404);
    if (head) return allowed;
    return NextResponse.json({ payload: await formatDynamicPublication(publication, client) }, { headers: quarterlyHeaders });
  } catch {
    return reject('暂时无法读取报告，请稍后重试', 503);
  }
}

export const GET = withAuditOutcome('quarterly-research/v2', async function (request: NextRequest) {
  return serve(request, false);
});

export async function HEAD(request: NextRequest) {
  return serve(request, true);
}
