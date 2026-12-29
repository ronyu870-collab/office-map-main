import { withAuditOutcome } from '@/src/lib/audit/routeOutcome';
import { z } from 'zod'
import { managementClient } from '../managementAccess'

const group = z.strictObject({
  grade_group: z.enum(['A', 'B', 'BP']),
  submarket: z.string().trim().max(200),
  ordered_building_ids: z.array(z.guid()).min(1).max(10000)
    .refine(ids => new Set(ids.map(id => id.toLowerCase())).size === ids.length),
})
const importGroup = group.extend({ expectedOrderedIds: group.shape.ordered_building_ids })
  .transform(({ expectedOrderedIds, ...fields }) => ({ ...fields, expected_ordered_ids: expectedOrderedIds }))
const input = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('save'), requestId: z.guid(), expectedOrderedIds: group.shape.ordered_building_ids, group }),
  z.strictObject({ action: z.literal('import'), requestId: z.guid(), groups: z.array(importGroup).min(1).max(1000) }),
])
const failure = (error: string, status: number) => Response.json({ error }, { status })

export const POST = withAuditOutcome('admin/building-sort', async function (request: Request) {
  try {
    const client = await managementClient(request)
    if (!client) return failure('请使用管理员本人账号操作', 403)
    const parsed = input.safeParse(await request.json().catch(() => null))
    if (!parsed.success) return failure('请核对楼宇清单和分组', 400)
    const body = parsed.data
    const { data, error } = body.action === 'save'
      ? await client.rpc('save_building_sort_group_v1', {
          p_grade_group: body.group.grade_group, p_submarket: body.group.submarket,
          p_expected_ordered_ids: body.expectedOrderedIds,
          p_ordered_building_ids: body.group.ordered_building_ids, p_request_id: body.requestId,
        })
      : await client.rpc('import_building_baseline_sort_v1', { p_groups: body.groups, p_request_id: body.requestId })
    if (error) {
      if (error.code === '42501') return failure('请使用管理员本人账号操作', 403)
      if (error.code === '40001') return failure('楼宇分组或顺序已变动，请刷新后合并调整', 409)
      if (error.code === '22023') return failure('清单有重复或无效楼宇，请核对', 400)
    }
    if (error || data?.requestId !== body.requestId || data.count !== (body.action === 'save' ? 1 : body.groups.length)) {
      return failure('暂未确认保存结果，请重试', 503)
    }
    return Response.json(data)
  } catch {
    return failure('暂未确认保存结果，请重试', 503)
  }
});
