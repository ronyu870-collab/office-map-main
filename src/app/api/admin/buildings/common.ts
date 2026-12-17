import { z } from 'zod'

export const group = z.strictObject({
  grade: z.enum(['A','P','B','BP']), submarket: z.string().trim().min(1).max(200),
  assignee_id: z.guid().nullable(),
  quarterly_reporting_enabled: z.boolean().optional(),
})
export const existing = { id: z.guid(), revision: z.string().regex(/^\d+$/) }
export function fail(error = '需要管理员权限', status = 403) {
  return Response.json({ error }, { status })
}
export function invalid() { return fail('请核对资料内容后重试', 400) }
export function problem(error?: {code?: string; message?: string} | null) {
  if (error?.code === '42501') return fail()
  if (error?.code === '23505') return fail('已有相同记录，请刷新后核对', 409)
  if (error?.message?.startsWith('STALE_')) return fail('记录已更新，请刷新后重新核对', 409)
  if (error?.message === 'INVALID_OWNER') return fail('负责人已停用，请重新选择', 409)
  if (error?.message === 'NOT_REVIEWED') return fail('请先确认原件归属并完成资料审核', 409)
  if (error?.message === 'INDEX_UNAVAILABLE') return fail('请确认原件已上架、已关联 Markdown 并开启 AI 读取', 409)
  return fail('未能确认操作结果，请刷新核对', 503)
}
export function response(data: unknown) {
  return Response.json(data, { headers: { 'Cache-Control': 'private, no-store' } })
}
