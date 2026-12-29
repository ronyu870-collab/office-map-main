import { withAuditOutcome } from '@/src/lib/audit/routeOutcome';
import { canReadBusiness } from '@/src/lib/permissions/businessRead';
import { after, NextRequest, NextResponse } from 'next/server';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { resolveLeaseReadAccess, type LeaseReadAccess } from './access';
import { readLeaseCompany } from './companyLookup';
import { asCompanyForAssessment, assessLeaseCompany, escapeLeaseCompanyRegex, getCompanyAssessmentConfig, resolveCompanyRuntime } from './companyAi';
import { IMPERSONATION_REQUEST_HEADER, resolveEffectiveRequestIdentity, type EffectiveRequestIdentity } from '@/src/lib/server/impersonationAuth';
import { verifyQueryIdentity } from '@/src/lib/intelligence/query/serverAuthority';
import { configClient } from '@/src/lib/system-config/service';
import { resolvePermissionContext } from '@/src/lib/permissions/server';
import { evaluatePermission } from '@/src/lib/permissions';
import { createIsolatedRequestTiming } from '@/src/lib/server/isolatedRequestTiming';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const readDenied = () => NextResponse.json({ error: '成交读取权限已变更' }, { status: 403 });
const MAX_LIMIT = 100;
const DEFAULT_LIMIT = 30;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function clampLimit(raw: string | null) {
  const value = Number(raw ?? DEFAULT_LIMIT);
  if (!Number.isFinite(value)) return DEFAULT_LIMIT;
  return Math.max(1, Math.min(MAX_LIMIT, Math.floor(value)));
}

function parseOptionalNumber(raw: string | null) {
  if (raw == null || raw.trim() === '') return null;
  const value = Number(raw);
  return Number.isFinite(value) ? value : null;
}

type ReadContext = { response: NextResponse } | {
  supabaseAdmin: SupabaseClient;
  params: URLSearchParams;
  access: LeaseReadAccess;
  identity: EffectiveRequestIdentity;
  allowAssessment: boolean;
};

async function getReadContext(req: NextRequest, timing?: ReturnType<typeof createIsolatedRequestTiming>): Promise<ReadContext> {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SECRET_KEY;
  if (!supabaseUrl || !serviceRoleKey) {
    return { response: NextResponse.json({ error: 'Server misconfiguration' }, { status: 500 }) };
  }
  const supabaseAdmin = createClient(supabaseUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const resolveIdentity = () => resolveEffectiveRequestIdentity(req, supabaseAdmin);
  const identityResult = await (timing ? timing.measure('auth', resolveIdentity) : resolveIdentity());
  if ('response' in identityResult) return identityResult;
  const { identity } = identityResult;
  const params = req.nextUrl.searchParams;
  const access = resolveLeaseReadAccess(identity.effectiveRole, params.get('record_source'));
  if (!access.authorized) {
    const error = access.denialReason === 'history'
      ? '当前角色无权读取历史租赁成交'
      : '当前角色无权读取租赁成交数据库';
    return { response: NextResponse.json({ error }, { status: 403 }) };
  }
  if (!await canReadBusiness(req, identity, supabaseAdmin)) return { response: readDenied() };
  const allowAssessment = !req.headers.has(IMPERSONATION_REQUEST_HEADER) && !identity.isImpersonating
    && identity.callerRole === identity.effectiveRole && identity.effectiveRole !== 'viewer'
    && identity.caller.id === identity.effectiveUserId;
  return { supabaseAdmin, params, access, identity, allowAssessment };
}

// Ordinary name and history queries do not invoke a model. Revalidate both
// permissions before reading AI hints and again at every deferred boundary.
async function createAssessmentGuard(req: NextRequest, role: EffectiveRequestIdentity['callerRole']) {
  const token = req.headers.get('authorization')?.match(/^Bearer\s+(\S+)$/i)?.[1];
  if (!token) throw new Error('QUERY_UNAUTHENTICATED');
  const client = configClient(token);
  const guard = async () => {
    const { data, error } = await client.rpc('unified_permission_context').abortSignal(AbortSignal.timeout(2500));
    if (error) throw new Error('AI_AUTHORITY_UNAVAILABLE');
    if (!data?.active || data.role !== role) throw new Error('AI_DENIED');
    const permissions = resolvePermissionContext(data, req.headers.has(IMPERSONATION_REQUEST_HEADER));
    if (!evaluatePermission(permissions, 'business_read') || !evaluatePermission(permissions, 'company_lookup') || !evaluatePermission(permissions, 'ai_model')) throw new Error('AI_DENIED');
  };
  await guard();
  return guard;
}

/** Explicit opt-in from the settled company-name field. Only the derived
 * assessment cache is mutated, never any deal or other business record. */
export const POST = withAuditOutcome('lease-transactions/read', async function (req: NextRequest) {
  const headers = { 'Cache-Control': 'private, no-store' };
  if (req.nextUrl.searchParams.get('company_lookup') !== 'assess') {
    return NextResponse.json({ error: '无效的企业查询' }, { status: 400, headers });
  }
  try {
    const context = await getReadContext(req);
    if ('response' in context) return context.response;
    if (!context.allowAssessment) return NextResponse.json({ error: '当前角色无权发起企业匹配' }, { status: 403, headers });
    const config = getCompanyAssessmentConfig();
    if (!config) return new NextResponse(null, { status: 204, headers });
    const guard = await createAssessmentGuard(req, context.identity.callerRole);
    const payload: unknown = await req.json().catch(() => null);
    const company = payload && typeof payload === 'object' && 'company' in payload && typeof payload.company === 'string'
      && payload.company.length <= 200 ? asCompanyForAssessment(payload.company) : null;
    if (!company) return NextResponse.json({ error: '无效的企业查询' }, { status: 400, headers });

    after(async () => {
      try {
        const actor = await verifyQueryIdentity(req, context.supabaseAdmin);
        if (actor.actorId !== context.identity.caller.id || actor.actorId !== actor.effectiveUserId) return;
        await assessLeaseCompany(context.supabaseAdmin, context.access.enforcedSource, company, guard, actor);
      }
      catch { console.warn('[lease-company-ai] deferred assessment did not complete'); }
    });
    return new NextResponse(null, { status: 202, headers });
  } catch (error) {
    if (error instanceof Error && ['AI_DENIED', 'QUERY_UNAUTHENTICATED'].includes(error.message)) {
      return NextResponse.json({ error: '企业匹配权限或登录状态已失效' }, { status: 403, headers });
    }
    if (error instanceof Error && error.message === 'AI_AUTHORITY_UNAVAILABLE') {
      return NextResponse.json({ error: '暂时无法校验企业匹配权限' }, { status: 503, headers });
    }
    return NextResponse.json({ error: '暂时无法安排企业匹配' }, { status: 500, headers });
  }
});

export async function GET(req: NextRequest) {
  const timing = createIsolatedRequestTiming(req);
  try {
    const context = await getReadContext(req, timing);
    if ('response' in context) return context.response;
    const { supabaseAdmin, params, access, identity, allowAssessment } = context;

    if (params.has('company_lookup')) {
      // Failure of the optional AI authority must not block ordinary name/history lookup.
      let assessment;
      if (allowAssessment && params.get('company_lookup') === 'suggestions' && getCompanyAssessmentConfig()) {
        try {
          const guard = await createAssessmentGuard(req, identity.callerRole);
          assessment = { guard, policy: async () => {
            const actor = await verifyQueryIdentity(req, supabaseAdmin);
            if (actor.actorId !== identity.caller.id || actor.actorId !== actor.effectiveUserId) throw new Error('AI_DENIED');
            return (await resolveCompanyRuntime(supabaseAdmin, actor, guard, AbortSignal.timeout(2500))).policy;
          } };
        } catch { /* ordinary lookup only */ }
      }
      const response = await readLeaseCompany(supabaseAdmin, access.enforcedSource, params, assessment);
      return response.ok && !await canReadBusiness(req, identity, supabaseAdmin) ? readDenied() : response;
    }

    const buildingId = params.get('building_id')?.trim();
    const buildingScope = params.get('building_scope');
    const liveRecordId = params.get('live_record_id');
    if (buildingScope !== null && (
      (buildingScope !== 'tower' && buildingScope !== 'project') ||
      !buildingId || !UUID.test(buildingId)
    )) {
      return NextResponse.json({ error: '无效的楼宇查询范围' }, { status: 400 });
    }
    if (liveRecordId !== null && (
      !UUID.test(liveRecordId) || buildingId || access.enforcedSource === 'history'
    )) {
      return NextResponse.json({ error: '无效的成交记录查询' }, { status: 400 });
    }

    const limit = liveRecordId ? 1 : clampLimit(params.get('limit'));
    const offsetRaw = Number(params.get('offset') ?? 0);
    const offset = Number.isFinite(offsetRaw) && offsetRaw > 0 ? Math.floor(offsetRaw) : 0;

    // Preserve the combined response for existing callers. The history workbench
    // can request a page and its exact total independently with the same filters.
    const countOnly = params.get('count_only') === '1';
    const includeCount = countOnly || params.get('include_count') !== '0';
    let query = supabaseAdmin
      .from('lease_transactions_read_v1')
      .select(
        countOnly ? 'read_id' : 'read_id,record_source,building_id,building_match_scope,related_building_ids,company,industry,sub_industry,demand_type,new_building,sub_market,district,area_sqm,face_rent,effective_rent,lease_term_months,transaction_year,transaction_quarter,transaction_period,transaction_time_precision,lease_start_month,is_lease_start_unknown,remarks,agency_company,agency_person,quality_status',
        countOnly ? { count: 'exact', head: true } : includeCount ? { count: 'exact' } : undefined,
      );

    const company = params.get('company')?.trim();
    const companyExact = params.get('company_exact')?.trim();
    if (companyExact && (companyExact.length > 200 || /[\x00-\x1f\x7f]/.test(companyExact))) {
      return NextResponse.json({ error: '无效的企业名称' }, { status: 400 });
    }
    const building = params.get('building')?.trim();
    const subMarket = params.get('sub_market')?.trim();
    const industry = params.get('industry')?.trim();
    const yearFrom = parseOptionalNumber(params.get('year_from'));
    const yearTo = parseOptionalNumber(params.get('year_to'));
    const areaMin = parseOptionalNumber(params.get('area_min'));
    const areaMax = parseOptionalNumber(params.get('area_max'));

    // related_building_ids contains the exact building for exact matches and every
    // current project member for project-level matches. Filtering on the array lets
    // Map surface governed project-level history without pretending it belongs to a
    // specific tower.
    if (buildingId) {
      if (buildingScope === 'tower') {
        query = query.eq('building_id', buildingId).in('building_match_scope', ['exact', 'reference']);
      } else {
        query = query.contains('related_building_ids', [buildingId]);
        if (buildingScope === 'project') query = query.eq('building_match_scope', 'project');
      }
    }
    if (liveRecordId) query = query.eq('source_record_id', liveRecordId);
    if (companyExact) query = query.regexIMatch('company', `^[[:space:]]*${escapeLeaseCompanyRegex(companyExact)}[[:space:]]*$`);
    else if (company) query = query.ilike('company', `%${company}%`);
    if (building) query = query.ilike('new_building', `%${building}%`);
    if (subMarket) query = query.eq('sub_market', subMarket);
    if (industry) query = query.eq('industry', industry);
    if (access.enforcedSource) query = query.eq('record_source', access.enforcedSource);
    else if (liveRecordId) query = query.eq('record_source', 'live');
    if (yearFrom !== null) query = query.gte('transaction_year', yearFrom);
    if (yearTo !== null) query = query.lte('transaction_year', yearTo);
    if (areaMin !== null) query = query.gte('area_sqm', areaMin);
    if (areaMax !== null) query = query.lte('area_sqm', areaMax);

    const dateOrder = buildingScope ? { ascending: false, nullsFirst: false } : { ascending: false };
    query = query.abortSignal(req.signal);
    const { data, error, count } = await timing.measure('database', () => {
      if (countOnly) return query;
      return query.order('transaction_year', dateOrder)
        .order('transaction_quarter', dateOrder)
        .order('read_id', { ascending: true })
        .range(offset, offset + limit - 1);
    });

    if (error || (countOnly && typeof count !== 'number')) {
      console.error('[lease-read] query failed', error);
      return NextResponse.json({ error: '查询租赁成交失败' }, { status: 500 });
    }

    if (!await canReadBusiness(req, identity, supabaseAdmin)) return readDenied();
    return timing.response(() => NextResponse.json(
      {
        records: data ?? [],
        count: includeCount ? count ?? 0 : null,
        limit,
        offset,
        access: {
          canReadHistory: access.canReadHistory,
          effectiveSource: access.enforcedSource ?? 'all',
          effectiveRole: identity.effectiveRole,
          impersonating: identity.isImpersonating,
        },
      },
      { headers: { 'Cache-Control': 'private, no-store' } },
    ));
  } catch (error) {
    console.error('[lease-read] unexpected error', error);
    return NextResponse.json({ error: '服务器内部错误' }, { status: 500 });
  }
}
