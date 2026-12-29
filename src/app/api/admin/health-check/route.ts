import { withAuditOutcome } from '@/src/lib/audit/routeOutcome';
import { z } from 'zod'
import { managementClient } from '../managementAccess'
import { isQuerySameOrigin } from '@/src/lib/intelligence/query/sameOrigin'

const schema = z.strictObject({ confirm: z.literal(true), snapshot: z.string().length(32) })
const recovery = z.strictObject({ cleanupId: z.uuid() })

async function handle(request: Request, action: 'read' | 'clear' | 'restore') {
  try {
    const client = await managementClient(request)
    if (!client || !isQuerySameOrigin(request)) return Response.json({ error: '请使用管理员账号本人操作' }, { status: 403 })
    const body = action === 'read' ? null : await request.json().catch(() => null)
    const input = action === 'clear' ? schema.safeParse(body) : null
    const restore = action === 'restore' ? recovery.safeParse(body) : null
    if (input?.success === false || restore?.success === false) {
      return Response.json({ error: '请核对确认信息和填写内容' }, { status: 400 })
    }
    const { data, error } = restore?.data
      ? await client.rpc('restore_inactive_cleanup_v1', { p_cleanup_id: restore.data.cleanupId })
      : await client.rpc('admin_health_v1', input?.data ? { p_confirm: input.data.snapshot } : {})
    if (error) {
      if (error.code === '42501') return Response.json({ error: '没有操作权限' }, { status: 403 })
      if (error.code === 'P0002') return Response.json({ error: '找不到本次清理记录，请刷新体检' }, { status: 404 })
      if (['40001', '55P03'].includes(error.code)) return Response.json({
        error: action === 'restore' ? '记录已恢复、已变化或正在编辑，请刷新后核对。' : '数据已变化，请刷新并重新核对。',
      }, { status: 409 })
      throw error
    }
    if (!data
      || (action === 'clear' && (!Number.isInteger(data.cleared) || !z.uuid().safeParse(data.cleanupId).success))
      || (action === 'restore' && (!Number.isInteger(data.restored) || data.cleanupId !== restore?.data?.cleanupId))
      || (action === 'read' && !Array.isArray(data.inactive))) throw new Error('MISSING_RESULT')
    return Response.json(data, { headers: { 'Cache-Control': 'private, no-store' } })
  } catch {
    return Response.json({ error: '操作结果尚未确认，请刷新核对' }, { status: 503 })
  }
}
export const GET = withAuditOutcome('admin/health-check', (request: Request) => handle(request, 'read'))
export const POST = withAuditOutcome('admin/health-check', (request: Request) => handle(request, 'clear'))
export const PATCH = withAuditOutcome('admin/health-check', (request: Request) => handle(request, 'restore'))
