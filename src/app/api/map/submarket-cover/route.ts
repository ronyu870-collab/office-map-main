import { canReadBusiness } from '@/src/lib/permissions/businessRead';
import type { NextRequest } from 'next/server';
import { publicBriefReviewErrors } from '@/src/app/map/model/submarketPublication';
import { readSubmarketProfileRow } from '@/src/app/map/model/submarketProfile';
import { IMPERSONATION_REQUEST_HEADER, resolveEffectiveRequestIdentity } from '@/src/lib/server/impersonationAuth';
import { canReadSubmarketDraft, submarketAdminClient, validateName } from '@/src/lib/server/submarketRequest';
import { isSubmarketCoverPath, SUBMARKET_COVER_BUCKET, SUBMARKET_COVER_CONTENT_TYPES } from '@/src/lib/submarket-covers/model';
import { parseUserRole } from '@/src/types/auth';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

function json(error: string, status: number) {
  return Response.json({ error }, { status, headers: { 'Cache-Control': 'private, no-store' } });
}

const notFound = () => json('暂无商圈封面', 404);

export async function GET(request: NextRequest) {
  const name = validateName(request);
  if (!name) return json('不支持的子市场', 400);
  const admin = submarketAdminClient();
  if (!admin) return json('服务器数据连接未配置', 500);

  try {
    const result = await resolveEffectiveRequestIdentity(request, admin, 'business-read');
    if ('response' in result) return result.response;
    if (!parseUserRole(result.identity.effectiveRole)) return json('无权读取子市场', 403);

    const { data, error } = await admin.from('map_submarket_profiles')
      .select('cover_storage_path,is_published,headline,overview,industries,transport,demographics,policies,insights,research')
      .eq('submarket', name).maybeSingle();
    if (error) {
      if (['42P01', '42703', 'PGRST204', 'PGRST205'].includes(error.code)) return notFound();
      throw error;
    }
    const path = data?.cover_storage_path;
    if (!data || !isSubmarketCoverPath(path, name)) return notFound();
    if (!canReadSubmarketDraft(result.identity)
      && (data.is_published !== true || publicBriefReviewErrors(readSubmarketProfileRow(data, name)).length > 0)) {
      return notFound();
    }

    const { data: image, error: storageError } = await admin.storage.from(SUBMARKET_COVER_BUCKET).download(path);
    if (storageError || !image?.size) return notFound();
    if (!await canReadBusiness(request, result.identity, admin)) return json('无权读取子市场', 403);
    const extension = path.slice(path.lastIndexOf('.') + 1) as keyof typeof SUBMARKET_COVER_CONTENT_TYPES;
    return new Response(image.stream(), { headers: {
      'Content-Type': SUBMARKET_COVER_CONTENT_TYPES[extension],
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
      Vary: 'Authorization, ' + IMPERSONATION_REQUEST_HEADER,
    } });
  } catch (error) {
    console.error('[api/map/submarket-cover] read failed', error);
    return json('商圈封面暂不可用', 500);
  }
}
