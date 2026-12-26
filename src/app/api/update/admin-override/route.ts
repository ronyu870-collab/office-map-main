import { z } from 'zod'
import { managementClient } from '@/src/app/api/admin/managementAccess'
import { mutationResult, unavailable } from '@/src/app/api/lease-submission/adminResult'

const id = z.string().trim().min(1).max(256)
const schema = z.strictObject({
  p_request_id: id, p_reason: z.string().trim().min(1).max(2000).nullish(),
  p_year: z.int().min(2020).max(2100), p_quarter: z.int().min(1).max(4), p_tab: z.enum(['GradeA','GradeB','BP']),
  p_regular_rows: z.array(z.looseObject({ building_id: z.uuid() })),
  p_future_rows: z.array(z.looseObject({ future_supply_id: z.uuid() })),
  p_restore_version_id: id.optional(),
  p_sync_master: z.boolean().optional(),
  p_expected_master: z.strictObject({
    owner: z.string().nullable(),
    property_management: z.string().nullable(),
    latest_brochure: z.strictObject({ id: z.guid(), property_management: z.string().nullable() }).nullish(),
  }).nullish(),
}).refine(input => {
  if (!input.p_restore_version_id) {
    return input.p_sync_master === undefined && input.p_expected_master === undefined
  }
  const rows = [...input.p_regular_rows, ...input.p_future_rows]
  const pm = input.p_regular_rows[0]?.property_management
  const master = input.p_expected_master
  const syncBrochure = !!master && typeof pm === 'string' && !!pm.trim()
    && pm.trim() !== master.property_management?.replace(/^ +| +$/g, '')
  return rows.length === 1 && id.safeParse(rows[0].expected_id).success
    && syncBrochure === (master?.latest_brochure !== undefined)
    && Boolean(input.p_sync_master) === Boolean(input.p_expected_master)
})

export async function POST(request: Request) {
  try {
    const client = await managementClient(request)
    if (!client) return Response.json({ error: '需要管理员身份' }, { status: 403 })
    const input = schema.safeParse(await request.json().catch(() => null))
    if (!input.success) return Response.json({ error: '请核对提交内容' }, { status: 400 })

    // Restores use the guarded overload exclusively. Ordinary edits and workbook imports
    // retain their original signature and idempotency ledger.
    const params = input.data.p_restore_version_id ? {
      ...input.data,
      p_reason: input.data.p_reason ?? null,
      p_sync_master: input.data.p_sync_master ?? false,
      p_expected_master: input.data.p_expected_master ?? null,
    } : input.data
    const { data, error } = await client.rpc('submit_quarterly_admin_override_v1', params)
    if (error?.message === 'quarterly_master_conflict') {
      return Response.json({ error: '楼宇主档已变化，请重新打开历史版本，核对业主和物业。' }, { status: 409 })
    }
    return mutationResult(data, error, 'admin-override')
  } catch { return unavailable() }
}
