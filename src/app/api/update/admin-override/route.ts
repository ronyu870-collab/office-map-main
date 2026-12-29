import { withAuditOutcome } from '@/src/lib/audit/routeOutcome';
import { z } from 'zod'
import { managementClient } from '@/src/app/api/admin/managementAccess'
import { mutationResult, unavailable } from '@/src/app/api/lease-submission/adminResult'

const schema = z.strictObject({
  p_draft: z.strictObject({ draft_pk: z.uuid(), operation_id: z.uuid(), version: z.int().positive(), final: z.boolean().optional() }).optional(),
  p_request_id:z.string().trim().min(1).max(256), p_reason:z.string().trim().min(1).max(2000).nullish(),
  p_year: z.int().min(2020).max(2100), p_quarter: z.int().min(1).max(4), p_tab: z.enum(['GradeA','GradeB','BP']),
  p_regular_rows: z.array(z.looseObject({building_id:z.uuid()})),
  p_future_rows: z.array(z.looseObject({future_supply_id:z.uuid()})),
})

export const POST = withAuditOutcome('update/admin-override', async function (request:Request) {
  try {
    const client=await managementClient(request)
    if (!client) return Response.json({error:'需要管理员身份'},{status:403})
    const input=schema.safeParse(await request.json().catch(()=>null))
    if (!input.success) return Response.json({error:'请核对提交内容'},{status:400})
    // Master edits still use the checked writer (before values, row versions,
    // actor and request replay), even when no draft revision could be saved.
    const master=[...input.data.p_regular_rows, ...input.data.p_future_rows].some(row => 'master' in row)
    const {data,error}=input.data.p_draft || master
      ? await client.rpc('submit_quarterly_admin_override_draft_v1', { ...input.data, p_draft: input.data.p_draft ?? null })
      : await client.rpc('submit_quarterly_admin_override_v1', input.data)
    return mutationResult(data,error,'admin-override')
  } catch { return unavailable() }
});
