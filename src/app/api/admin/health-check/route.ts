import { z } from 'zod'
import { managementClient } from '../managementAccess'
import { isQuerySameOrigin } from '@/src/lib/intelligence/query/sameOrigin'

const schema = z.strictObject({ confirm: z.literal(true), snapshot: z.string().length(32) })

async function handle(request: Request, write: boolean) {
  try {
    const client = await managementClient(request)
    if (!client || !isQuerySameOrigin(request)) return Response.json({ error: '请使用管理员账号本人操作' }, { status: 403 })
    const input = write ? schema.safeParse(await request.json().catch(() => null)) : null
    if (input && !input.success) return Response.json({ error: '请核对确认信息和填写内容' }, { status: 400 })
    const { data, error } = await client.rpc('admin_health_v1', input ? {
      p_confirm: input.data.snapshot,
    } : {})
    if (error) {
      if (error.code === '42501') return Response.json({ error: '没有操作权限' }, { status: 403 })
      if (['40001', '55P03'].includes(error.code)) return Response.json({ error: '数据已变化，请刷新并重新核对' }, { status: 409 })
      throw error
    }
    if (!data || (write ? !Number.isInteger(data.cleared) : !Array.isArray(data.inactive))) throw new Error('MISSING_RESULT')
    return Response.json(data, { headers: { 'Cache-Control': 'private, no-store' } })
  } catch {
    return Response.json({ error: '操作结果尚未确认，请刷新核对' }, { status: 503 })
  }
}
export const GET = (request: Request) => handle(request, false)
export const POST = (request: Request) => handle(request, true)
