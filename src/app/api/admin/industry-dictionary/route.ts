import { withAuditOutcome } from '@/src/lib/audit/routeOutcome';
import { z } from 'zod'
import { managementClient } from '../managementAccess'
import { isQuerySameOrigin } from '@/src/lib/intelligence/query/sameOrigin'
import { systemConfigSchema } from '@/src/lib/system-config/schema'

const label = z.string().trim().min(1).max(120)
const schema = z.strictObject({
  snapshot: z.string().length(32),
  config: systemConfigSchema.shape.industry_dictionary,
  rows: z.array(z.strictObject({
    id: z.uuid(), industry_level1: label, sub_industry: label.nullable(),
    is_active: z.boolean(), sort_order: z.number().int().nonnegative(), aliases: z.array(label),
  })).min(1).max(5000).refine(rows => new Set(rows.map(row => row.id)).size === rows.length
    && new Set(rows.map(row => JSON.stringify([row.industry_level1, row.sub_industry]))).size === rows.length),
})

async function handle(request: Request, write: boolean) {
  try {
    const client = await managementClient(request)
    if (!client || !isQuerySameOrigin(request)) return Response.json({ error: '请使用管理员账号本人操作' }, { status: 403 })
    const input = write ? schema.safeParse(await request.json().catch(() => null)) : null
    if (input && !input.success) return Response.json({ error: '请核对确认信息和填写内容' }, { status: 400 })
    const { data, error } = await client.rpc('admin_industry_v1', input ? {
      p_rows: input.data.rows, p_config: input.data.config, p_expected: input.data.snapshot,
    } : {})
    if (error) {
      if (error.code === '42501') return Response.json({ error: '没有操作权限' }, { status: 403 })
      if (['40001', '55P03'].includes(error.code)) return Response.json({ error: '数据已变化，请刷新并重新核对' }, { status: 409 })
      throw error
    }
    if (!data || !Array.isArray(data.rows)) throw new Error('MISSING_RESULT')
    return Response.json(data, { headers: { 'Cache-Control': 'private, no-store' } })
  } catch {
    return Response.json({ error: '操作结果尚未确认，请刷新核对' }, { status: 503 })
  }
}
export const GET = withAuditOutcome('admin/industry-dictionary', (request: Request) => handle(request, false))
export const PATCH = withAuditOutcome('admin/industry-dictionary', (request: Request) => handle(request, true))
