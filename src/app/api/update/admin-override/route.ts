import { z } from 'zod'
import { managementClient } from '@/src/app/api/admin/managementAccess'
import { mutationResult, unavailable } from '@/src/app/api/lease-submission/adminResult'

const id = z.string().trim().min(1).max(256)
const master = z.strictObject({
  master_version: z.uuid(), owner: z.string().nullable(), property_management: z.string().nullable(),
  latest_brochure: z.strictObject({
    id: z.guid(), master_version: z.uuid(), property_management: z.string().nullable(),
  }).nullish(),
})
const fields = {
  owner: z.string().nullish(), property_management: z.string().nullish(), master_expected: master.nullish(),
}
const schema = z.strictObject({
  p_request_id: id, p_reason: z.string().trim().min(1).max(2000).nullish(),
  p_year: z.int().min(2020).max(2100), p_quarter: z.int().min(1).max(4), p_tab: z.enum(['GradeA','GradeB','BP']),
  p_regular_rows: z.array(z.looseObject({ building_id: z.uuid(), ...fields })),
  p_future_rows: z.array(z.looseObject({ future_supply_id: z.uuid(), ...fields })),
  p_restore_version_id: id.optional(), p_sync_master: z.boolean().optional(), p_expected_master: master.nullish(),
}).refine(input => {
  const restore = !!input.p_restore_version_id
  const rows = [...input.p_regular_rows, ...input.p_future_rows]
  if (restore) {
    if (rows.length !== 1 || !id.safeParse(rows[0].expected_id).success
        || input.p_sync_master === undefined || input.p_expected_master === undefined
        || input.p_sync_master !== Boolean(input.p_expected_master)) return false
  } else if (input.p_sync_master !== undefined || input.p_expected_master !== undefined) return false
  return rows.every((row, i) => {
    if (restore && row.master_expected !== undefined) return false
    if (!restore) {
      const changed = row.owner !== undefined || row.property_management !== undefined
      if (!changed) return row.master_expected === undefined
      if (row.master_expected === undefined || row.expected_id !== null && !id.safeParse(row.expected_id).success
          || Boolean(row.owner?.trim() || row.property_management?.trim()) !== Boolean(row.master_expected)) return false
    }
    const expected = restore ? input.p_expected_master : row.master_expected
    const pm = row.property_management?.trim()
    const syncBrochure = !!expected && i < input.p_regular_rows.length && !!pm
      && pm !== expected.property_management?.replace(/^ +| +$/g, '')
    return syncBrochure === (expected?.latest_brochure !== undefined)
  })
})

export async function POST(request: Request) {
  try {
    const client = await managementClient(request)
    if (!client) return Response.json({ error: '需要管理员身份' }, { status: 403 })
    const input = schema.safeParse(await request.json().catch(() => null))
    if (!input.success) return Response.json({ error: '无法确认本次主档修改范围或版本，请刷新后重新核对提交内容。' }, { status: 400 })
    const params = input.data.p_restore_version_id
      ? { ...input.data, p_reason: input.data.p_reason ?? null }
      : input.data
    const { data, error } = await client.rpc('submit_quarterly_admin_override_v1', params)
    if (error?.message === 'quarterly_master_conflict' || error?.message === 'quarterly_master_intent_required') {
      return Response.json({ error: '主档或最新楼书已变化，请刷新后重新核对业主和物业。' }, { status: 409 })
    }
    return mutationResult(data, error, 'admin-override')
  } catch { return unavailable() }
}
