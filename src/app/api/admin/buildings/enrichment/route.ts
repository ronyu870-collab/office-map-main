import { withAuditOutcome } from '@/src/lib/audit/routeOutcome';
import { z } from 'zod'
import { ENRICHABLE_FIELD_KEYS, ENRICHABLE_FIELD_META, type EnrichableFieldKey } from '@/src/lib/buildings/enrichment'
import { generateBuildingEnrichmentCandidates } from '@/src/lib/buildings/enrichmentAi'
import { SALES_MATERIAL_BUCKET } from '@/src/lib/sales-materials/model'
import { configClient } from '@/src/lib/system-config/service'
import { managementClient } from '../../managementAccess'
import { fail, invalid, problem, response } from '../common'

const fieldKeyEnum = z.enum(ENRICHABLE_FIELD_KEYS)

const generateSchema = z.strictObject({
  action: z.literal('generate'),
  building_id: z.guid(),
  mode: z.enum(['brochure_first', 'public_research']).default('brochure_first'),
  fields: z.array(fieldKeyEnum).min(1).max(ENRICHABLE_FIELD_KEYS.length).optional(),
})

const reviewSchema = z.strictObject({
  action: z.enum(['accept', 'reject', 'mark_na', 'confirm_legacy']),
  building_id: z.guid(),
  fields: z.array(fieldKeyEnum).min(1).max(ENRICHABLE_FIELD_KEYS.length),
  expected_versions: z.partialRecord(fieldKeyEnum, z.strictObject({
    pending_value: z.string().max(300).nullable(),
    pending_generated_at: z.iso.datetime({ offset: true }).nullable(),
  })),
  // Absent means unchanged. A blank or null edit explicitly skips this suggestion.
  overrides: z.partialRecord(fieldKeyEnum, z.string().trim().max(300).nullable().transform(value => value ?? '')).optional(),
  note: z.string().trim().max(300).optional(),
}).refine(({ action, fields, expected_versions: versions, overrides = {} }) => {
  if (new Set(fields).size !== fields.length || Object.keys(versions).length !== fields.length) return false
  if (Object.keys(overrides).some(key => action !== 'accept' || !fields.includes(key as EnrichableFieldKey))) return false
  return fields.every(key => {
    if (action === 'mark_na' && key !== 'metro_access' && key !== 'leed_certification') return false
    const expected = versions[key]
    if (!expected) return false
    if (['accept', 'reject'].includes(action) && (!expected.pending_value?.trim() || !expected.pending_generated_at)) return false
    const value = overrides[key]
    if (!value || ENRICHABLE_FIELD_META[key].type === 'text') return true
    const number = Number(value)
    if (!Number.isFinite(number) || number <= 0 || number > 1e8) return false
    return ENRICHABLE_FIELD_META[key].type !== 'integer' || (Number.isInteger(number) && number <= 100000)
  })
})

export const POST = withAuditOutcome('admin/buildings/enrichment', async function (request: Request) {
  const client = await managementClient(request)
  if (!client) return fail()

  const parsed = generateSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return invalid()
  const { building_id, mode, fields } = parsed.data

  const { data: dirData, error: readErr } = await client.rpc('admin_buildings_read_v1', {
    p_pipeline: false,
    p_id: building_id,
  })
  if (readErr || !Array.isArray(dirData?.buildings)) return problem(readErr)
  const building = dirData.buildings[0]
  if (!building || building.id !== building_id) return fail('楼宇不存在或不在跟踪范围内', 404)

  const targetFields: EnrichableFieldKey[] =
    fields ??
    ENRICHABLE_FIELD_KEYS.filter(key => {
      const val = building[key]
      const prov = building.field_provenance?.[key]
      if (prov?.source_kind === 'not_applicable') return false
      if (typeof val === 'number') return !(val > 0)
      return !String(val ?? '').trim()
    })

  if (targetFields.length === 0) {
    return response({ building_id, staged_fields: [], count: 0, message: '该楼宇的核心参数已全部齐备' })
  }

  // Load linked Markdown brochure documents for brochure-first extraction when available.
  const brochureDocs: { name: string; content: string }[] = []
  if (mode === 'brochure_first') {
    const { data: ledgerData } = await client.rpc('admin_ledger_read_v1', { p_building_id: building_id, p_id: null })
    const readyLinked = (Array.isArray(ledgerData?.items) ? ledgerData.items : [])
      .filter((item: { status?: string; linked?: boolean; id?: string }) => item.status === 'ready' && item.linked && item.id)
      .slice(0, 3)

    for (const item of readyLinked) {
      const { data: detailData } = await client.rpc('admin_ledger_read_v1', { p_building_id: building_id, p_id: item.id })
      const row = detailData?.items?.[0]
      if (!row) continue
      let content: string = row.markdown_inline_content || ''
      if (!content && row.markdown_storage_path) {
        const prefix = `${building_id}/${row.id}/`
        if (row.markdown_storage_path.startsWith(prefix) && !row.markdown_storage_path.includes('..')) {
          const stored = await configClient().storage.from(SALES_MATERIAL_BUCKET).download(row.markdown_storage_path)
          if (stored.data && stored.data.size <= 3_000_000) {
            try {
              content = new TextDecoder('utf-8', { fatal: true }).decode(await stored.data.arrayBuffer())
            } catch {
              content = ''
            }
          }
        }
      }
      if (content.trim()) {
        brochureDocs.push({ name: row.markdown_filename || row.original_name || '本楼楼书', content })
      }
    }
  }

  try {
    const generated = await generateBuildingEnrichmentCandidates({
      building: {
        name: building.name,
        submarket: building.submarket,
        grade: building.grade,
        district: building.district,
        address: building.address,
        former_names: Array.isArray(building.former_names) ? building.former_names : null,
      },
      fields: targetFields,
      mode,
      brochureDocs,
      signal: request.signal,
    })

    if (generated.candidates.length === 0) {
      return response({
        building_id,
        staged_fields: [],
        count: 0,
        used_brochure: generated.usedBrochure,
        message: '本次未找到可核验的新参数，建议补充楼书或手动录入',
      })
    }

    const { data: staged, error: stageErr } = await client.rpc('admin_building_enrichment_stage_v1', {
      p_building_id: building_id,
      p_candidates: generated.candidates,
    })
    if (stageErr || staged?.building_id !== building_id) return problem(stageErr)

    return response({
      ...staged,
      used_brochure: generated.usedBrochure,
      model: generated.modelId,
      candidates: generated.candidates,
    })
  } catch (error) {
    if (error instanceof Error && error.message === 'AI_NOT_CONFIGURED') {
      return fail('当前环境尚未配置 AI 模型密钥，暂无法自动补齐，可直接在右侧抽屉手动录入', 503)
    }
    return fail('AI 补齐暂未完成，请稍后重试或改由人工录入', 503)
  }
});

export const PATCH = withAuditOutcome('admin/buildings/enrichment', async function (request: Request) {
  const client = await managementClient(request)
  if (!client) return fail()

  const parsed = reviewSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return invalid()

  const { action, building_id, fields, overrides, note, expected_versions } = parsed.data
  const { data, error } = await client.rpc('admin_building_enrichment_review_v1', {
    p_building_id: building_id,
    p_action: action,
    p_fields: fields,
    p_overrides: overrides ?? {},
    p_expected_versions: expected_versions,
    p_note: note ?? null,
  })
  if (error || data?.building_id !== building_id) {
    if (error?.message === 'STALE_ENRICHMENT') {
      return fail('建议已变更或已被他人核验，请刷新后重新核对。', 409)
    }
    if (error?.message === 'INVALID_ENRICHMENT_VALUE') {
      return fail('待采纳的参数数值格式不正确，请修改后再采纳', 400)
    }
    return problem(error)
  }
  const processed = z.array(fieldKeyEnum).safeParse(data.fields)
  if (!processed.success || data.action !== action || data.count !== processed.data.length
    || new Set(processed.data).size !== data.count
    || processed.data.some(key => !fields.includes(key) || overrides?.[key] === '')) {
    return problem()
  }
  return response(data)
});
