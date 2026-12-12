import { createClient, type PostgrestError } from '@supabase/supabase-js';
import { rolloverOperation } from '@/src/lib/quarterlyRollover';
import { IMPERSONATION_REQUEST_HEADER } from '@/src/lib/server/impersonationAuth';

const headers = { 'Cache-Control': 'private, no-store' };

function errorResponse(error: string, status: number) {
  return Response.json({ error }, { status, headers });
}

function getRolloverClient(request: Request) {
  const authorization = request.headers.get('authorization') ?? '';
  if (!/^Bearer\s+\S+$/i.test(authorization)) return errorResponse('请先登录', 401);
  if (request.headers.get(IMPERSONATION_REQUEST_HEADER)?.trim()) {
    return errorResponse('请退出用户模拟后再操作', 403);
  }

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) return errorResponse('填报服务暂时不可用', 503);

  // Forward the caller JWT so the database checks the current role and records auth.uid().
  return createClient(url, key, {
    auth: { autoRefreshToken: false, persistSession: false },
    global: { headers: { Authorization: authorization } },
  });
}

function rpcResponse(data: unknown, error: PostgrestError | null) {
  if (!error) return Response.json(data, { headers });
  if (['PGRST301', 'PGRST303'].includes(error.code)) return errorResponse('登录已失效，请重新登录', 401);
  if (error.code === '42501') return errorResponse('仅管理员本人可操作季度结转', 403);
  if (['submission_period_changed', 'quarterly_rollover_snapshot_changed'].includes(error.message)) {
    return Response.json({ error: '填报季度或收数已变化，请重新体检', stale: true }, { status: 409, headers });
  }
  if (error.message === 'quarterly_rollover_confirm_gaps') return errorResponse('请确认仍有楼宇缺少上季对照', 409);
  if (error.code === '55P03') return errorResponse('当前有其他填报或结转操作，请稍后重试', 409);
  if (error.message === 'invalid_submission_period') return errorResponse('当前填报周期无效，请核对配置', 409);
  console.error('[quarterly-rollover] RPC failed', { code: error.code });
  return errorResponse('季度操作未能完成，请重试', 503);
}

export async function GET(request: Request) {
  const client = getRolloverClient(request);
  if (client instanceof Response) return client;
  const { data, error } = await client.rpc('get_quarterly_rollover_preview');
  return rpcResponse(data, error);
}

export async function POST(request: Request) {
  const client = getRolloverClient(request);
  if (client instanceof Response) return client;

  const parsed = rolloverOperation.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return errorResponse('季度或确认参数无效', 400);
  const input = parsed.data;
  const args = { p_year: input.year, p_quarter: input.quarter, p_version: input.version };

  // Both writes include transaction audit records and leave no persisted result on failure.
  const { data, error } = input.action === 'publish'
    ? await client.rpc('publish_quarterly_rollover', args)
    : await client.rpc('open_next_quarterly_rollover', { ...args, p_confirm_gaps: input.confirmGaps });
  return rpcResponse(data, error);
}
