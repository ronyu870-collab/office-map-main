import { z } from 'zod'

export const group = z.strictObject({
  grade: z.enum(['A','P','B','BP']), submarket: z.string().trim().min(1).max(200),
  assignee_id: z.guid().nullable(),
  quarterly_reporting_enabled: z.boolean().optional(),
})
export const assignmentVersion = z.string().regex(/^(0|[1-9]\d{0,18})$/).optional()
export const existing = { id: z.guid(), revision: z.string().regex(/^\d+$/) }
export function fail(error = '需要管理员权限', status = 403) {
  return Response.json({ error }, { status })
}
const fieldNames: Record<string,string> = {
  name:'楼宇名称',former_names:'曾用名或简称',city:'城市',district:'区域',address:'地址',submarket:'子市场',grade:'楼宇等级',
  location_lat:'纬度',location_lng:'经度',assignee_id:'负责人',assignment_version:'分配版本',quarterly_reporting_enabled:'季度填报',developer:'开发商',
  owner:'项目业主',property_management:'物业公司',contact_phone:'联系电话',hvac_system:'空调系统',metro_access:'地铁',
  leed_certification:'LEED',delivery_standard:'交付标准',completion_year:'入市时间',leasable_area:'可租面积',
  gfa_total:'总面积',building_height:'建筑高度',building_floors:'楼层数',standard_floor_area:'标准层面积',
  clear_height:'净高',elevator_passenger:'客梯数',parking_total:'车位数',revision:'档案版本',brochure_revision:'楼书版本',id:'楼宇编号',
}
export function invalid(error?: z.ZodError) {
  const issue = error?.issues[0]
  const field = fieldNames[String(issue?.path[0])]
  if (issue?.path[0] === 'assignment_version') return fail('负责人版本已失效，请刷新档案后重试',409)
  if (!field) return fail('资料格式不正确，请检查必填项和数据类型',400)
  const detail = issue?.code === 'too_big' ? '超出上限 ' + issue.maximum : issue?.code === 'too_small' ? '未填写或低于下限' : '格式或取值不正确'
  return fail(field + detail,400)
}
export function problem(error?: {code?: string; message?: string} | null) {
  if (error?.code === '42501') return fail()
  const message = error?.message ?? ''
  if (error?.code === '23505') return fail(/^名称「[^「」\r\n]{1,160}」(?:已是其他楼宇的[现曾]用?名|已关联其他楼宇的成交记录|存在项目级歧义，无法唯一关联楼宇|与未关联本楼的未来供应项目重名)，请核对后重试。$/.test(message) ? message : '名称或关联记录重复，请检查楼宇名称及曾用名',409)
  if (error?.code === '22023') return fail(['项目名称不能为空','当前自动更名仅支持北京项目，请先核对项目城市','曾用名必须是名称列表，请核对后重试','曾用名只能包含文字名称','此未来供应项目尚未建立唯一楼宇关联，已取消保存；请先由管理员核对关联'].includes(message) ? message : '楼宇资料校验失败，请检查名称、城市和曾用名',400)
  if (message === 'INVALID_GROUP') return fail('请选择有效的大类和子市场',400)
  if (message === 'INCOMPLETE_BUILDING' || message === 'INVALID_BUILDING') return fail('请检查楼宇坐标、可租面积及季度填报负责人',400)
  if (message === 'ASSIGNMENT_CHANGED' || message === 'ASSIGNMENT_REVIEW_REQUIRED') return fail('负责人已变化，请刷新档案后重新核对', 409)
  if (error?.code === '55P03') return fail('分配正在变更，请刷新后重试',409)
  if (error?.code === '40001' || message.startsWith('STALE_')) return fail('记录已更新，请刷新后重新核对', 409)
  if (error?.message === 'INVALID_OWNER') return fail('负责人已停用，请重新选择', 409)
  if (error?.message === 'NOT_REVIEWED') return fail('请先确认原件归属并完成资料审核', 409)
  if (error?.message === 'INDEX_UNAVAILABLE') return fail('请确认原件已上架、已关联 Markdown 并开启 AI 读取', 409)
  return fail('楼宇服务未返回有效结果，请刷新档案核对后再试', 503)
}
export function response(data: unknown) {
  return Response.json(data, { headers: { 'Cache-Control': 'private, no-store' } })
}
