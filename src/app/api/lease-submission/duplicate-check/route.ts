import { withAuditOutcome } from '@/src/lib/audit/routeOutcome';
import { z } from 'zod';
import { configClient } from '@/src/lib/system-config/service';
import { IMPERSONATION_REQUEST_HEADER } from '@/src/services/impersonationHeaders';

const schema = z.strictObject({
  p_company:z.string().trim().min(1).max(400), p_building:z.string().trim().min(1).max(400),
  p_year:z.int().min(1).max(9999), p_quarter:z.enum(['Q1','Q2','Q3','Q4']),
  p_area:z.number().positive(), p_exclude_family_id:z.uuid().nullish(),
});

export const POST = withAuditOutcome('lease-submission/duplicate-check', async function (request: Request) {
  const token = request.headers.get('authorization')?.match(/^Bearer\s+(\S+)$/i)?.[1];
  if (!token) return Response.json({error:'请先登录'},{status:401});
  if (request.headers.has(IMPERSONATION_REQUEST_HEADER)) return Response.json({error:'请切回本人账号'},{status:403});
  const input = schema.safeParse(await request.json().catch(()=>null));
  if (!input.success) return Response.json({error:'请核对成交信息'},{status:400});
  try {
    const client = configClient(token);
    const {data,error} = await client.rpc('check_lease_fuzzy_duplicates_v1',input.data);
    if (error?.code==='42501') return Response.json({error:'无权读取成交'},{status:403});
    if (error || !Array.isArray(data)) throw error;
    return Response.json({hasDuplicate:data.length>0,duplicates:data},{headers:{'Cache-Control':'private, no-store'}});
  } catch {
    return Response.json({error:'暂时无法检查相似成交'},{status:503});
  }
});
