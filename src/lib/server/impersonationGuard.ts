import { NextResponse } from 'next/server';
import { configClient } from '@/src/lib/system-config/service';
import { isUuid } from '@/src/utils/authSession';
import {
  hasImpersonationHeaders, IMPERSONATION_REQUEST_HEADER, IMPERSONATION_SESSION_HEADER,
} from '@/src/services/impersonationHeaders';

const block = (status: number) => NextResponse.json({
  error: status === 503 ? '暂时无法核验只读状态，请稍后重试。' : '模拟期间仅能查看已授权的数据，请先退出模拟。',
}, { status, headers: { 'Cache-Control': 'private, no-store' } });

// Only audited, side-effect-free reads can opt in. Unknown endpoints,
// downloads, administrative routes and model calls are denied by default.
const reads = new Set([
  'brokers', 'communication', 'company-registry', 'intelligence/lease-expiry',
  'intelligence/pitch/v2/access', 'intelligence/pitch/v2/drafts', 'intelligence/pitch/v2/projects',
  'lease-submission/fuzzy-search', 'lease-submission/team-submissions',
  'lease-transactions/expiry', 'lease-transactions/read', 'map/building-photos', 'map/data',
  'map/sales-materials', 'map/submarket-cover', 'map/submarket', 'notifications',
  'quarterly-research', 'quarterly-research/v2', 'research/ai', 'research/submarkets',
  'submissions', 'system-config', 'update/preview-provenance', 'v2/ai/conversations',
]);

export function permitsSimulationRead(request: Request) {
  if (request.method !== 'GET' && request.method !== 'HEAD') return false;
  const { pathname, searchParams } = new URL(request.url);
  if (!pathname.startsWith('/api/') || searchParams.get('download') === '1'
    || searchParams.get('format') === 'xlsx' || searchParams.has('original')
    || searchParams.get('export_history') === '1') return false;
  const path = pathname.slice(5).replace(/\/$/, '');
  return reads.has(path) || /^(stacking-plan|v2\/ai\/conversations|research\/(ai|buildings))\/[\w-]+$/.test(path);
}

/** Recheck the actual JWT at the database, including when the caller omits
 * both markers. A missing migration, timeout or malformed reply never grants access. */
export async function projectionDenial(request: Request): Promise<NextResponse | null> {
  const token = request.headers.get('authorization')?.match(/^Bearer\s+(\S+)$/i)?.[1];
  const marked = hasImpersonationHeaders(request.headers);
  const target = request.headers.get(IMPERSONATION_REQUEST_HEADER);
  const sid = request.headers.get(IMPERSONATION_SESSION_HEADER);
  if (marked && (!token || !isUuid(target) || !isUuid(sid) || !permitsSimulationRead(request))) return block(403);
  if (!token && request.headers.has('authorization')) return block(401);
  if (!token) return null; // Unauthenticated and public endpoints keep their own access checks.
  try {
    const { data, error } = await configClient(token, request.headers)
      .rpc('impersonation_target_v1', {}, { get: true })
      .abortSignal(AbortSignal.any([request.signal, AbortSignal.timeout(4000)]));
    if (!marked && error?.code === '42501' && error.message === 'LOGIN_REVOKED') {
      const path = new URL(request.url).pathname.replace(/\/$/, '');
      if (path === '/api/intelligence/pitch/v2/drafts') {
        return NextResponse.json({ code: 'LOGIN_REVOKED', error: '当前登录已更新，请重新登录后继续同步草稿。' },
          { status: 403, headers: { 'Cache-Control': 'private, no-store' } });
      }
      // Preserve the history handlers' expired-login response when the proxy rejects first.
      if (request.method === 'GET' && /^\/api\/v2\/ai\/conversations(?:\/[\w-]+)?$/.test(path)) {
        return NextResponse.json({ error: { code: 'UNAUTHENTICATED', message: '请登录后重试。' } },
          { status: 401, headers: { 'Cache-Control': 'private, no-store' } });
      }
    }
    if (error) return block(error.code === '42501' ? 403 : error.code === 'PGRST301' ? 401 : 503);
    if (data !== target) return block(403);
    return null;
  } catch { return block(503); }
}
