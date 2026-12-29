import { withAuditOutcome } from '@/src/lib/audit/routeOutcome';
import { FIRST_LEASE_YEAR, LAST_LEASE_YEAR, matchesLeasePeriod } from '@/src/app/lease-submission/leaseEntryModel'
import { z } from 'zod'
import { managementClient } from '@/src/app/api/admin/managementAccess'
import { mutationResult, unavailable } from '@/src/app/api/lease-submission/adminResult'

const text = z.string().nullable()
const numeric = z.number().nonnegative().nullable()
const patch = z.strictObject({
  company:text, suspected_company_fullname:text, enterprise_type:text,
  // Accept the legacy field pair from older admin tabs, but never write
  // stale classifications back over the stored industry.
  industry:text, sub_industry:text,
  lease_start_month:z.iso.date().endsWith('-01').nullable(), is_lease_start_unknown:z.boolean(),
  demand_type:text, new_building:text, sub_market:text, district:text, building_grade:text, floor_info:text,
  old_address:text, old_sub_market:text, old_building_grade:text, relocation_area_change:text, floor:text,
  old_district:text, remarks:text, area_sqm:numeric, face_rent:numeric, lease_term_months:numeric,
  fit_out_months:numeric, rent_free_months:numeric, effective_rent:numeric,
  transaction_date:z.iso.date().nullable(), transaction_year:z.int().min(FIRST_LEASE_YEAR).max(LAST_LEASE_YEAR).nullable(),
  transaction_quarter:z.enum(['Q1','Q2','Q3','Q4']).nullable(),
  is_manual_building:z.boolean(), is_manual_old_building:z.boolean(),
  is_face_rent_estimated:z.boolean().nullable(), is_effective_rent_estimated:z.boolean().nullable(),
}).partial().refine(value=>Object.keys(value).length>0)
  .refine(value => ('industry' in value) === ('sub_industry' in value))
  .refine(value => !('industry' in value && 'lease_start_month' in value))
  .refine(value => ('lease_start_month' in value) === ('is_lease_start_unknown' in value))
  .refine(value => !(value.is_lease_start_unknown && value.lease_start_month))
  .transform(value => {
    const edit = { ...value }
    delete edit.industry
    delete edit.sub_industry
    return edit
  })
  .refine(value => Object.keys(value).length > 0)

const revisionSource = z.object({
  family_id:z.uuid(), version_no:z.int().positive(), submitter_id:z.string().trim().min(1),
})

const schema = z.strictObject({
  p_request_id:z.string().trim().min(1).max(256), p_reason:z.string().trim().min(1).max(2000).nullish(),
  p_source_id:z.uuid(), p_expected_updated_at:z.iso.datetime({offset:true}),
  p_patch:patch,
})

export const POST = withAuditOutcome('lease-submission/revise', async function (request:Request) {
  try {
    const client=await managementClient(request)
    if (!client) return Response.json({error:'需要管理员身份'},{status:403})
    const input=schema.safeParse(await request.json().catch(()=>null))
    if (!input.success) return Response.json({error:'请核对提交内容'},{status:400})
    const fields = input.data.p_patch
    // Partial revisions are checked again on the locked, merged row by the RPC.
    if (fields.transaction_date && fields.transaction_year !== undefined && fields.transaction_quarter !== undefined &&
      !matchesLeasePeriod(fields.transaction_date,fields.transaction_year,fields.transaction_quarter))
      return Response.json({error:'成交日期须落在所选年份和季度内'},{status:400})
    // A retry can target an already superseded row. Match the exact source, not the latest version.
    const {data:versions, error:readError} = await client.rpc('admin_lease_versions_v1', {
      p_family_id:null, p_source_id:input.data.p_source_id, p_voided:false,
    })
    if (readError || !Array.isArray(versions)) return unavailable()
    const source = revisionSource.safeParse(versions.find(row => row?.id === input.data.p_source_id))
    if (!source.success) return unavailable()

    let {data,error}=await client.rpc('revise_lease_transaction_v1', input.data)
    if (error?.message?.includes('INVALID_LEASE_PATCH') && ('is_manual_building' in fields || 'is_manual_old_building' in fields)) {
      const legacyPatch = { ...fields }
      delete legacyPatch.is_manual_building
      delete legacyPatch.is_manual_old_building
      if (Object.keys(legacyPatch).length > 0) {
        ({data,error}=await client.rpc('revise_lease_transaction_v1', { ...input.data, p_patch: legacyPatch }))
      }
    }
    return mutationResult(data,error,'revise',input.data,source.data)
  } catch { return unavailable() }
});
