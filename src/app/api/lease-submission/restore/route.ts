import { withAuditOutcome } from '@/src/lib/audit/routeOutcome';
import { z } from 'zod'
import { managementClient } from '@/src/app/api/admin/managementAccess'
import { mutationResult, unavailable } from '@/src/app/api/lease-submission/adminResult'

const schema = z.strictObject({
  p_request_id:z.string().trim().min(1).max(256), p_reason:z.string().trim().min(1).max(2000).nullish(),
  p_id:z.uuid(),
})

export const POST = withAuditOutcome('lease-submission/restore', async function (request:Request) {
  try {
    const client=await managementClient(request)
    if (!client) return Response.json({error:'需要管理员身份'},{status:403})
    const input=schema.safeParse(await request.json().catch(()=>null))
    if (!input.success) return Response.json({error:'请核对提交内容'},{status:400})
    const {data,error}=await client.rpc('restore_lease_transaction_v1', input.data)
    return mutationResult(data,error,'restore')
  } catch { return unavailable() }
});
