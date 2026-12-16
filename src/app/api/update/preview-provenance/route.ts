import { createClient } from '@supabase/supabase-js';
import { IMPERSONATION_REQUEST_HEADER, resolveEffectiveRequestIdentity } from '@/src/lib/server/impersonationAuth';
import { readPagedRows } from '@/src/utils/readPagedRows';

const headers = {
  'Cache-Control': 'private, no-store',
  Vary: `Authorization, ${IMPERSONATION_REQUEST_HEADER}`,
};

export async function GET(request: Request) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const secret = process.env.SUPABASE_SECRET_KEY;
  if (!url || !secret) return Response.json({ error: '提交来源暂不可用' }, { status: 500, headers });

  try {
    const client = createClient(url, secret, { auth: { autoRefreshToken: false, persistSession: false } });
    const result = await resolveEffectiveRequestIdentity(request, client, 'business-read');
    if ('response' in result) {
      for (const [key, value] of Object.entries(headers)) result.response.headers.set(key, value);
      return result.response;
    }
    const { identity } = result;
    if (!identity.isImpersonating || identity.callerRole !== 'admin' ||
      !['viewer', 'editor', 'admin'].includes(identity.effectiveRole)) {
      return Response.json({ error: '仅允许管理员查看模拟用户的提交来源' }, { status: 403, headers });
    }

    const params = new URL(request.url).searchParams;
    const year = Number(params.get('year'));
    const quarter = Number(params.get('quarter'));
    if (!Number.isInteger(year) || year < 2020 || year > 2100 || ![1, 2, 3, 4].includes(quarter)) {
      return Response.json({ error: '季度无效' }, { status: 400, headers });
    }

    const rows = await readPagedRows<{ submission_id: string; entity_kind: string; source: string }>((from, to) => client
      .from('quarterly_submission_provenance')
      .select('submission_id,entity_kind,source')
      .eq('user_id', identity.effectiveUserId).eq('record_year', year).eq('record_quarter', quarter)
      .order('submission_id').order('entity_kind').range(from, to));

    return Response.json(rows, { headers });
  } catch {
    return Response.json({ error: '提交来源暂不可用' }, { status: 503, headers });
  }
}
