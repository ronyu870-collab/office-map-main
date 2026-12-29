import { withAuditOutcome } from '@/src/lib/audit/routeOutcome';
import { evaluatePermission } from '@/src/lib/permissions';
import { resolvePermissionContext } from '@/src/lib/permissions/server';
import { configClient } from '@/src/lib/system-config/service';
import { isQuerySameOrigin } from '@/src/lib/intelligence/query/sameOrigin';
import { verifyQueryIdentity } from '@/src/lib/intelligence/query/serverAuthority';
import { resolveEffectiveRequestIdentity } from '@/src/lib/server/impersonationAuth';
import { hasSimulationHeaders, impersonationBusinessRead } from '@/src/lib/server/impersonationBusinessRead';
import { lookupOfficialCompanies } from '@/src/lib/company-registry/aliyunInvoice';
import { suggestCompanyBrands } from '@/src/lib/company-registry/brandHints';
import { signOfficialCandidate, validateOfficialCandidate } from '@/src/lib/company-registry/officialCandidate';
import { companyRegistryAction, companyText, searchCompanyRegistry } from '@/src/lib/company-registry/repository';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const reply = (body: unknown, status = 200) => Response.json(body, { status, headers: {
  'Cache-Control': 'private, no-store',
  Vary: 'Authorization, X-Colliers-Impersonate-User, X-Colliers-Impersonate-Session',
} });

async function permissions(token: string, signal: AbortSignal) {
  const { data, error } = await configClient(token).rpc('unified_permission_context').abortSignal(signal);
  if (error?.code === 'PGRST301' || error?.code === 'PGRST303') throw new Error('QUERY_UNAUTHENTICATED');
  if (error) throw error;
  if (!data?.active) throw new Error('QUERY_DENIED');
  return resolvePermissionContext(data);
}

function tokenFrom(request: Request) {
  return request.headers.get('authorization')?.match(/^Bearer\s+(\S{1,16377})$/i)?.[1];
}

function handleError(error: unknown) {
  const code = error instanceof Error ? error.message : null;
  if (code === 'QUERY_UNAUTHENTICATED') return reply({ message: '请登录后再查找企业名称。' }, 401);
  if (code === 'QUERY_DENIED' || (error && typeof error === 'object' && 'code' in error && error.code === '42501'))
    return reply({ message: '当前账号无法执行此操作。您仍可手动填写。' }, 403);
  return reply({ message: '企业名称服务暂不可用。您仍可手动填写。' }, 503);
}

export async function GET(request: Request) {
  const token = tokenFrom(request);
  if (!token) return handleError(new Error('QUERY_UNAUTHENTICATED'));
  const signal = AbortSignal.any([request.signal, AbortSignal.timeout(5000)]);
  try {
    const query = companyText.safeParse(new URL(request.url).searchParams.get('q'));
    if (hasSimulationHeaders(request)) {
      const result = await resolveEffectiveRequestIdentity(request, configClient());
      if ('response' in result) return reply({ message: '请重新确认模拟身份。' }, result.response.status);
      const scope = await impersonationBusinessRead(request, result.identity, 'company_registry', query.success ? query.data : undefined);
      if (!scope) return reply({ message: '当前身份无权查询企业库。' }, 403);
      return reply({ candidates: scope.candidates, lookupEnabled: false });
    }
    // This permission RPC also rejects an active session with its headers omitted.
    const context = await permissions(token, signal);
    if (!evaluatePermission(context, 'business_read')) return handleError(new Error('QUERY_DENIED'));
    const includeHistory = evaluatePermission(context, 'manage');
    const db = configClient();
    const admin = query.success && includeHistory ? await verifyQueryIdentity(request, db, { requireAdmin: true }) : undefined;
    const candidates = query.success ? await searchCompanyRegistry(db, query.data, signal, admin) : [];
    const current = query.success ? await permissions(token, signal) : context;
    if (!evaluatePermission(current, 'business_read') || (includeHistory && !evaluatePermission(current, 'manage'))) {
      return handleError(new Error('QUERY_DENIED'));
    }
    return reply({ candidates, lookupEnabled: evaluatePermission(current, 'company_lookup') });
  } catch (error) {
    return handleError(error);
  }
}

export const POST = withAuditOutcome('company-registry', async function (request: Request) {
  const token = tokenFrom(request);
  if (!token) return handleError(new Error('QUERY_UNAUTHENTICATED'));
  if (hasSimulationHeaders(request) || !isQuerySameOrigin(request))
    return handleError(new Error('QUERY_DENIED'));
  const maxBody = 4096;
  if (Number(request.headers.get('content-length')) > maxBody) return reply({ message: '企业名称过长。' }, 413);
  const signal = AbortSignal.any([request.signal, AbortSignal.timeout(18000)]);
  try {
    const raw = await request.text();
    if (new TextEncoder().encode(raw).byteLength > maxBody) return reply({ message: '企业名称过长。' }, 413);
    const input = companyRegistryAction.safeParse(JSON.parse(raw));
    if (!input.success) return reply({ message: '请核对企业名称或税号。' }, 400);
    const context = await permissions(token, signal);
    const { data } = input;
    const db = configClient();
    if (data.action === 'confirm_save') {
      if (!evaluatePermission(context, 'business_write')) return handleError(new Error('QUERY_DENIED'));
      const identity = await verifyQueryIdentity(request, db);
      if (data.source === 'aliyun_invoice') {
        if (!evaluatePermission(context, 'company_lookup')) return handleError(new Error('QUERY_DENIED'));
        const secret = process.env.SUPABASE_SECRET_KEY;
        if (!secret || !validateOfficialCandidate(secret, identity, data, data.candidateToken)) {
          return reply({ message: '请重新查询并选择企业全称。' }, 400);
        }
      }
      // This RPC commits both the confirmation and its audit row together.
      const result = await db.rpc('confirm_standard_company_registry_v1', {
        p_actor: identity.actorId, p_session: identity.sessionId, p_canonical_name: data.canonicalName,
        p_tax_id: data.taxId ?? null, p_alias: data.alias ?? null, p_brand_keyword: data.brandKeyword ?? null,
        p_source: data.source,
      }).abortSignal(signal);
      if (result.error) throw result.error;
      return reply(result.data);
    }
    if (!evaluatePermission(context, 'company_lookup')) return handleError(new Error('QUERY_DENIED'));
    if (data.action === 'official_lookup') {
      const identity = await verifyQueryIdentity(request, db);
      const result = await lookupOfficialCompanies(data.query, { signal });
      if (!result.configured) return reply(result);
      const secret = process.env.SUPABASE_SECRET_KEY;
      if (!secret) throw new Error('CONFIG_UNAVAILABLE');
      return reply({ ...result, candidates: result.candidates.map(candidate => ({
        ...candidate, candidateToken: signOfficialCandidate(secret, identity, candidate),
      })) });
    }
    if (!evaluatePermission(context, 'ai_model')) {
      return reply({ keywords: [], message: context.budgetExhausted
        ? 'AI 提示已达到使用额度。您仍可查找或手动填写。'
        : 'AI 提示当前不可用。您仍可查找或手动填写。' });
    }
    const identity = await verifyQueryIdentity(request, db);
    return reply(await suggestCompanyBrands(db, identity, data.brand, async (liveSignal) => {
      const current = await permissions(token, liveSignal);
      if (!evaluatePermission(current, 'company_lookup') || !evaluatePermission(current, 'ai_model')) {
        throw new Error('QUERY_DENIED');
      }
    }, signal));
  } catch (error) {
    if (error instanceof SyntaxError) return reply({ message: '请核对企业名称或税号。' }, 400);
    return handleError(error);
  }
});
