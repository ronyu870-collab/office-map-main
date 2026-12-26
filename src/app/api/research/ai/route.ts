import { createHash } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import {
  loadMergedQuarterlyEditionSummaries, quarterlyReadContext,
} from '@/src/lib/quarterly-research/dynamicPublications';
import { resolveEffectiveRequestIdentity } from '@/src/lib/server/impersonationAuth';
import { parseUserRole } from '@/src/types/auth';
import { listAiWebReports } from '@/src/lib/research-studio/aiReportService';
import { buildResearchPublications } from '@/src/lib/research-studio/publicationCatalog';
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

async function readLatestFormalQuarter(client: SupabaseClient): Promise<string | null> {
  try {
    const { data, error } = await client
      .from('building_metrics')
      .select('record_year,record_quarter')
      .eq('is_locked', true)
      .eq('is_draft', false)
      .order('record_year', { ascending: false })
      .order('record_quarter', { ascending: false })
      .limit(1);
    if (error || !Array.isArray(data) || !data.length) return null;
    const row = data[0] as { record_year?: number | null; record_quarter?: number | null };
    if (typeof row.record_year === 'number' && typeof row.record_quarter === 'number') {
      return `${row.record_year} Q${row.record_quarter}`;
    }
    return null;
  } catch {
    return null;
  }
}

export async function GET(request: NextRequest) {
  const reject = (error: string, status: number) =>
    NextResponse.json({ error }, { status, headers: privateHeaders });

  const authHeader = request.headers.get('authorization') || '';
  const token = authHeader.match(/^Bearer\s+(\S+)$/i)?.[1];
  if (!token) return reject('请先登录平台账号', 401);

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

    const access = await quarterlyReadContext(token, identity, request.headers);
    if (!access?.canRead) return reject('当前账号无权访问报告中心', 403);
    const canAccessStaticQuarterly = access.canManage;

    const tokenDigest = createHash('sha256').update(authHeader).digest('hex').slice(0, 16);
    const [aiReports, quarterlyEditions, latestDataPeriod] = await Promise.all([
      listAiWebReports(client, {
        actorId: identity.caller.id,
        effectiveUserId: identity.effectiveUserId,
        sessionId: `hub-${tokenDigest}`,
        role,
      }),
      loadMergedQuarterlyEditionSummaries(access.client, client, canAccessStaticQuarterly),
      readLatestFormalQuarter(client),
    ]);

    const canAccessQuarterly = canAccessStaticQuarterly || quarterlyEditions.length > 0;
    const publications = buildResearchPublications({
      canAccessQuarterly,
      canAccessStaticQuarterly,
      quarterlyEditions,
    });

    const payload: ResearchHubPayload = {
      generatedAt: new Date().toISOString(),
      userRole: role,
      canAccessQuarterly,
      publications,
      ...(canAccessQuarterly ? { quarterlyEditions } : {}),
      latestDataPeriod,
      aiReports,
      quickSubmarkets: QUICK_SUBMARKETS,
    };

    return NextResponse.json({ payload }, { status: 200, headers: privateHeaders });
  } catch {
    return reject('暂时无法读取报告中心，请稍后重试', 503);
  }
}
