import { z } from 'zod';
import { resolveEffectiveRequestIdentity } from '@/src/lib/server/impersonationAuth';
import { configClient } from '@/src/lib/system-config/service';
import { resolveLeaseReadAccess } from '@/src/app/api/lease-transactions/read/access';

const text = z.string().trim().max(200).optional();
const scalar = z.coerce.number().nonnegative().optional();
const schema = z.object({
  q:text, company:text, building:text, company_exact:text, building_id:z.uuid().optional(),
  year_from:scalar, year_to:scalar, area_min:scalar, area_max:scalar,
  record_source:z.enum(['live','history','all']).optional(), scope:z.enum(['live','history','all']).optional(),
  limit:z.coerce.number().int().min(1).max(200).default(50), offset:z.coerce.number().int().min(0).default(0),
  mine:z.literal('1').optional(), count_only:z.literal('1').optional(), include_count:z.enum(['0','1']).optional(),
});
const displayFields = 'read_id,record_source,building_id,building_match_scope,related_building_ids,company,industry,sub_industry,demand_type,new_building,sub_market,district,area_sqm,face_rent,effective_rent,lease_term_months,transaction_year,transaction_quarter,transaction_period,transaction_time_precision,lease_start_month,is_lease_start_unknown,remarks,agency_company,agency_person,quality_status';
const headers = {'Cache-Control':'private, no-store'};

export async function GET(request: Request) {
  const token = request.headers.get('authorization')?.match(/^Bearer\s+(\S+)$/i)?.[1];
  if (!token) return Response.json({error:'请先登录'},{status:401});
  const input = schema.safeParse(Object.fromEntries(new URL(request.url).searchParams));
  if (!input.success) return Response.json({error:'请核对查询条件'},{status:400});
  const p = input.data;
  const terms = [p.q,p.company,p.building].filter(Boolean).join(' ');
  if (!terms || terms.length>400) return Response.json({error:'请输入搜索词'},{status:400});
  try {
    const result = await resolveEffectiveRequestIdentity(request,configClient(), 'business-read');
    if ('response' in result) return result.response;
    const {effectiveRole,effectiveUserId,isImpersonating} = result.identity;
    const source = p.record_source ?? p.scope ?? (p.q ? 'live' : undefined);
    const access = resolveLeaseReadAccess(effectiveRole,source);
    if (!access.authorized || (source==='all' && !access.canReadHistory)) {
      return Response.json({error:'无权查询该成交范围'},{status:403});
    }
    const scope = p.mine ? 'live' : access.enforcedSource ?? 'all';
    const client = configClient(token, request.headers);
    const countOnly = !!p.count_only;
    const count = countOnly || p.include_count!=='0' ? 'exact' : undefined;
    // Counts and advanced filters must see all matches, including those beyond the first page.
    const filtered = p.building_id || p.company_exact || [p.year_from,p.year_to,p.area_min,p.area_max].some(v=>v!==undefined);
    const candidateLimit = count || filtered ? 2147483647 : Math.min(2147483647,p.offset+p.limit);
    let query = client.rpc('search_lease_transactions_fuzzy_v1',{
      p_query:terms,p_scope:scope,p_submitter_id:p.mine ? effectiveUserId : null,
      p_limit:candidateLimit,
    },{count}).select(p.mine || countOnly
      ? 'id,read_id,transaction_year,transaction_quarter,area_sqm,company,related_building_ids'
      : displayFields);
    if (p.building_id) query = query.contains('related_building_ids',[p.building_id]);
    if (p.company_exact) query = query.regexIMatch('company','^[[:space:]]*'+p.company_exact.replace(/[.*+?^$()|[\]\\]/g,'\\$&')+'[[:space:]]*$');
    if (p.year_from!==undefined) query = query.gte('transaction_year',p.year_from);
    if (p.year_to!==undefined) query = query.lte('transaction_year',p.year_to);
    if (p.area_min!==undefined) query = query.gte('area_sqm',p.area_min);
    if (p.area_max!==undefined) query = query.lte('area_sqm',p.area_max);
    const response = await query.order('transaction_year',{ascending:false}).order('transaction_quarter',{ascending:false})
      .order('read_id').range(countOnly ? 0 : p.offset,countOnly ? 0 : p.offset+p.limit-1).abortSignal(request.signal);
    if (response.error?.code==='42501') return Response.json({error:'无权读取成交'},{status:403});
    if (response.error || !response.data || (count && response.count===null)) throw response.error;
    if (p.mine) {
      const ids = z.array(z.object({id:z.uuid()})).parse(response.data).map(row=>row.id);
      if (!ids.length) return Response.json({records:[]},{headers});
      const personal = await client.from('lease_transactions_active_v1').select('*')
        .eq('submitter_id',effectiveUserId).in('id',ids).order('created_at',{ascending:false}).abortSignal(request.signal);
      if (personal.error) throw personal.error;
      return Response.json({records:personal.data},{headers});
    }
    return Response.json({records:countOnly ? [] : response.data,count:response.count,limit:p.limit,offset:p.offset,
      access:{canReadHistory:access.canReadHistory,effectiveRole,effectiveSource:scope,impersonating:isImpersonating}},{headers});
  } catch {
    return Response.json({error:'暂时无法查询成交，请重试'},{status:503});
  }
}
