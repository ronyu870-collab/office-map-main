import { createHash } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { resolveEffectiveRequestIdentity } from '@/src/lib/server/impersonationAuth';
import { parseUserRole } from '@/src/types/auth';
import { loadBuildingAssetDossier } from '@/src/lib/research-studio/atlasService';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const uuidSchema = z.uuid();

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
  if (!/^Bearer\s+\S+$/i.test(authHeader)) {
    return reject('请先登录平台账号', 401);
  }

  const { id } = await context.params;
  if (!uuidSchema.safeParse(id).success) {
    return reject('楼宇编号格式无效', 400);
  }

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const secret = process.env.SUPABASE_SECRET_KEY;
  if (!url || !secret) {
    return reject('资产档案服务配置不完整', 503);
  }

  try {
    const client = createClient(url, secret, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const resolved = await resolveEffectiveRequestIdentity(request, client, 'business-read');
    if ('response' in resolved) {
      for (const [k, v] of Object.entries(privateHeaders)) resolved.response.headers.set(k, v);
      return resolved.response;
    }

    const { identity } = resolved;
    if (!parseUserRole(identity.effectiveRole) || identity.caller.app_metadata?.must_change_password) {
      return reject('当前账号无权查看楼宇资产档案', 403);
    }

    const tokenDigest = createHash('sha256').update(authHeader).digest('hex').slice(0, 16);
    const payload = await loadBuildingAssetDossier(client, id, {
      actorId: identity.caller.id,
      effectiveUserId: identity.effectiveUserId,
      sessionId: `dossier-${tokenDigest}`,
    });

    if (!payload) {
      return reject('未找到该楼宇或不在当前可见范围内', 404);
    }

    return NextResponse.json({ payload }, { status: 200, headers: privateHeaders });
  } catch {
    return reject('暂时无法读取楼宇资产档案，请稍后重试', 503);
  }
}
