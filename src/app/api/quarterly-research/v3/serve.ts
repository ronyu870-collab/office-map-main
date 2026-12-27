import 'server-only';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { NextResponse, type NextRequest } from 'next/server';
import {
  canReadQuarterlyResearch, isResearchEdition, LATEST_RESEARCH_EDITION, type ResearchEdition,
} from '@/src/config/quarterlyResearch';
import { quarterlyHeaders, quarterlyReadContext } from '@/src/lib/quarterly-research/dynamicPublications';
import type { IllustrativeHistory, OfficialReport } from '@/src/lib/quarterly-research/reading/types';
import { resolvePublicationVersion } from '@/src/lib/research-studio/publicationVersions';
import { resolveEffectiveRequestIdentity } from '@/src/lib/server/impersonationAuth';

type Loader = (edition: ResearchEdition, client: SupabaseClient) => Promise<OfficialReport | IllustrativeHistory>;

/** HEAD 只检查访问资格和内置期次，不加载报告和楼宇资料。 */
export async function serveReading(request: NextRequest, load: Loader | null) {
  const reject = (error: string, status: number) => load
    ? NextResponse.json({ error }, { status, headers: quarterlyHeaders })
    : new NextResponse(null, { status, headers: quarterlyHeaders });
  const token = request.headers.get('authorization')?.match(/^Bearer\s+(\S+)$/i)?.[1];
  if (!token) return reject('请先登录平台账号', 401);
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const secret = process.env.SUPABASE_SECRET_KEY;
  if (!url || !secret) return reject('报告服务暂不可用', 503);

  try {
    const client = createClient(url, secret, { auth: { persistSession: false, autoRefreshToken: false } });
    const result = await resolveEffectiveRequestIdentity(request, client);
    if ('response' in result) {
      if (!load) return new NextResponse(null, { status: result.response.status, headers: quarterlyHeaders });
      for (const [key, value] of Object.entries(quarterlyHeaders)) result.response.headers.set(key, value);
      return result.response;
    }
    const { identity } = result;
    if (!canReadQuarterlyResearch(identity.effectiveRole, identity.isImpersonating)
      || identity.caller.id !== identity.effectiveUserId || identity.caller.app_metadata?.must_change_password) {
      return reject('当前账号无权访问这期季报', 403);
    }
    const access = await quarterlyReadContext(token, identity);
    if (!access?.canRead || !access.canManage) return reject('当前账号无权访问这期季报', 403);

    const values = request.nextUrl.searchParams.getAll('edition');
    if (values.length > 1) return reject('请指定一个季报期次', 400);
    const edition = values[0] ?? LATEST_RESEARCH_EDITION;
    if (!isResearchEdition(edition)) return reject('该季度报告不可用', 404);
    const version = resolvePublicationVersion(
      { series: 'quarterly-research', edition, version: 'reading' },
      { canRead: access.canRead, canReview: access.canManage },
    );
    if (!version) return reject('该季度报告不可用', 404);
    if (!load) return new NextResponse(null, { status: 204, headers: quarterlyHeaders });
    return NextResponse.json({ payload: await load(edition, client) }, { headers: quarterlyHeaders });
  } catch {
    return reject('暂时无法读取报告，请稍后重试', 503);
  }
}
