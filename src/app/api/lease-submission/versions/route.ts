import { z } from 'zod'
import { managementClient } from '@/src/app/api/admin/managementAccess'
import { mutationResult, unavailable } from '@/src/app/api/lease-submission/adminResult'

const schema = z.strictObject({
  family_id:z.uuid().optional(), source_id:z.uuid().optional(), status:z.literal('voided').optional(),
}).refine(input=>Object.keys(input).length===1)

export async function GET(request:Request) {
  try {
    const client=await managementClient(request)
    if (!client) return Response.json({error:'需要管理员身份'},{status:403})
    const input=schema.safeParse(Object.fromEntries(new URL(request.url).searchParams))
    if (!input.success) return Response.json({error:'请核对提交内容'},{status:400})
    const {data,error}=await client.rpc('admin_lease_versions_v1', {
      p_family_id:input.data.family_id??null,p_source_id:input.data.source_id??null,p_voided:input.data.status==='voided',
    })
    return mutationResult(data,error,'versions')
  } catch { return unavailable() }
}
