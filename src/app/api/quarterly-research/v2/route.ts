import { createHash } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { canReadQuarterlyResearch, isResearchEdition, LATEST_RESEARCH_EDITION } from '@/src/config/quarterlyResearch';
import { resolveEffectiveRequestIdentity } from '@/src/lib/server/impersonationAuth';
import { loadQuarterlyFlagshipPayload } from '@/src/lib/quarterly-research/flagshipAdapter';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const privateHeaders = {
  'Cache-Control': 'private, no-store, max-age=0',
  Vary: 'Authorization, X-Colliers-Impersonate-User',
  'X-Content-Type-Options': 'nosniff',
  'X-Robots-Tag': 'noindex, nofollow, noarchive',
};

async function serve(request: NextRequest, head = false) {
  const reject = (error: string, status: number) =>
    NextResponse.json({ error }, { status, headers: privateHeaders });

  const authHeader = request.headers.get('authorization') || '';
  if (!/^Bearer\s+\S+$/i.test(authHeader)) {
    return reject('请先登录管理员账号', 401);
  }

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const secret = process.env.SUPABASE_SECRET_KEY;
  if (!url || !secret) {
    return reject('报告服务暂不可用', 503);
  }

  try {
    const client = createClient(url, secret, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const result = await resolveEffectiveRequestIdentity(request, client);
    if ('response' in result) {
      for (const [key, value] of Object.entries(privateHeaders)) {
        result.response.headers.set(key, value);
      }
      return result.response;
    }

    const { identity } = result;
    if (
      !canReadQuarterlyResearch(identity.callerRole, identity.isImpersonating)
      || !canReadQuarterlyResearch(identity.effectiveRole)
      || identity.caller.app_metadata?.must_change_password
    ) {
      return reject('此报告仅限管理员访问', 403);
    }

    const edition = request.nextUrl.searchParams.get('edition') || LATEST_RESEARCH_EDITION;
    if (!isResearchEdition(edition)) {
      return reject('该季度报告不可用', 404);
    }

    if (head) {
      return new NextResponse(null, { status: 204, headers: privateHeaders });
    }

    const tokenDigest = createHash('sha256').update(authHeader).digest('hex').slice(0, 16);
    const payload = await loadQuarterlyFlagshipPayload(
      edition,
      {
        actorId: identity.caller.id,
        effectiveUserId: identity.effectiveUserId,
        sessionId: `qr-v2-${tokenDigest}`,
      },
      client,
    );

    return NextResponse.json({ payload }, { status: 200, headers: privateHeaders });
  } catch {
    return reject('暂时无法读取报告，请稍后重试', 503);
  }
}

export async function GET(request: NextRequest) {
  return serve(request, false);
}

export async function HEAD(request: NextRequest) {
  return serve(request, true);
}
