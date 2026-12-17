import 'server-only'
import { createOpenAI } from '@ai-sdk/openai'
import { createOpenAICompatible } from '@ai-sdk/openai-compatible'
import { generateText } from 'ai'
import { z } from 'zod'
import { deepSeekModelForMode } from '@/src/lib/shared-intelligence/models/environment'
import { callStructuredJson } from '@/src/lib/shared-intelligence/models/structuredJson'
import {
  ENRICHABLE_FIELD_KEYS,
  ENRICHABLE_FIELD_META,
  type EnrichableFieldKey,
  type EnrichmentConfidence,
  type PendingSourceKind,
} from './enrichment'

export interface EnrichmentCandidate {
  field_key: EnrichableFieldKey
  value: string
  source_kind: PendingSourceKind
  source_label: string
  source_url: string | null
  evidence: string
  confidence: EnrichmentConfidence
  model: string
}

const rawCandidateSchema = z.object({
  field_key: z.string().trim(),
  value: z.union([z.string(), z.number()]).nullable(),
  source_label: z.string().trim().max(200).optional().nullable(),
  source_url: z.string().trim().max(400).optional().nullable(),
  evidence: z.string().trim().max(600).optional().nullable(),
  confidence: z.enum(['high', 'medium', 'low']).optional().nullable(),
})

const aiResponseSchema = z.object({
  candidates: z.array(rawCandidateSchema).max(30),
})

const allowedKeys = new Set<string>(ENRICHABLE_FIELD_KEYS)

function safeHttpUrl(value: string | null | undefined): string | null {
  if (!value) return null
  try {
    const parsed = new URL(value.trim())
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.href : null
  } catch {
    return null
  }
}

export function sanitizeEnrichmentCandidates(
  raw: z.infer<typeof aiResponseSchema>['candidates'],
  targetFields: readonly EnrichableFieldKey[],
  sourceKind: PendingSourceKind,
  fallbackSourceLabel: string,
  modelId: string,
): EnrichmentCandidate[] {
  const requested = new Set<string>(targetFields)
  const seen = new Set<string>()
  const output: EnrichmentCandidate[] = []

  for (const item of raw) {
    if (!allowedKeys.has(item.field_key) || !requested.has(item.field_key) || seen.has(item.field_key)) continue
    if (item.value === null || item.value === undefined) continue

    const fieldKey = item.field_key as EnrichableFieldKey
    const meta = ENRICHABLE_FIELD_META[fieldKey]
    let normalized = String(item.value).trim()
    if (!normalized || /^(未知|暂无|不详|null|n\/a|none|—|-)$/i.test(normalized)) continue

    if (meta.type === 'number' || meta.type === 'integer') {
      const cleaned = normalized.replace(/[,，\s]+/g, '').replace(/(?:平方米|平米|㎡|m²|m2|米|层|部|个)$/i, '')
      const num = Number(cleaned)
      if (!Number.isFinite(num) || num <= 0) continue
      if (meta.type === 'integer') {
        const intVal = Math.round(num)
        if (intVal <= 0 || intVal > 100000) continue
        normalized = String(intVal)
      } else {
        if (num > 1e8) continue
        normalized = String(Number(num.toFixed(2)))
      }
    } else if (normalized.length > 300) {
      normalized = normalized.slice(0, 300)
    }

    seen.add(fieldKey)
    output.push({
      field_key: fieldKey,
      value: normalized,
      source_kind: sourceKind,
      source_label: item.source_label?.trim() || fallbackSourceLabel,
      source_url: safeHttpUrl(item.source_url),
      evidence: item.evidence?.trim() || (sourceKind === 'brochure_extract' ? '提取自本楼已归档楼书正文' : '基于公开权威资料整理'),
      confidence: item.confidence ?? (sourceKind === 'brochure_extract' ? 'high' : 'medium'),
      model: modelId,
    })
  }

  return output
}

function resolveEnrichmentProvider(env: NodeJS.ProcessEnv = process.env) {
  const deepseekKey = env.DEEPSEEK_API_KEY?.trim()
  if (deepseekKey) {
    const rawBase = env.DEEPSEEK_API_BASE_URL?.trim() || 'https://api.deepseek.com'
    let baseURL = 'https://api.deepseek.com'
    try {
      const url = new URL(rawBase)
      if (url.origin === 'https://api.deepseek.com') baseURL = url.href.replace(/\/$/, '')
    } catch { /* use default */ }
    const { model: modelId } = deepSeekModelForMode('quick', env)
    const model = createOpenAICompatible({
      name: 'deepseek',
      apiKey: deepseekKey,
      baseURL,
      transformRequestBody: (body: Record<string, unknown>) => ({ ...body, thinking: { type: 'disabled' } }),
    }).languageModel(modelId)
    return { provider: 'deepseek' as const, modelId, model }
  }

  const openaiKey = env.OPENAI_API_KEY?.trim()
  if (env.AI_OPENAI_ENABLED === 'true' && openaiKey) {
    const modelId = env.OPENAI_AGENT_MODEL_QUICK?.trim() || env.OPENAI_AGENT_MODEL?.trim() || 'gpt-4o-mini'
    const model = createOpenAI({ apiKey: openaiKey, baseURL: 'https://api.openai.com/v1' }).chat(modelId)
    return { provider: 'openai' as const, modelId, model }
  }

  return null
}

function fieldSpecPrompt(fields: readonly EnrichableFieldKey[]): string {
  return fields
    .map(key => {
      const meta = ENRICHABLE_FIELD_META[key]
      const typeDesc = meta.type === 'integer' ? '正整数' : meta.type === 'number' ? '纯数字（不要带单位）' : '简洁中文文本'
      return `- ${key}（${meta.label}${meta.unit ? `，单位：${meta.unit}` : ''}，格式：${typeDesc}）`
    })
    .join('\n')
}

export async function generateBuildingEnrichmentCandidates(input: {
  building: {
    name: string
    submarket?: string | null
    grade?: string | null
    district?: string | null
    address?: string | null
    former_names?: string[] | null
  }
  fields: readonly EnrichableFieldKey[]
  mode: 'brochure_first' | 'public_research'
  brochureDocs: readonly { name: string; content: string }[]
  signal?: AbortSignal
}): Promise<{ candidates: EnrichmentCandidate[]; modelId: string; usedBrochure: boolean }> {
  if (input.fields.length === 0) {
    return { candidates: [], modelId: 'none', usedBrochure: false }
  }

  const resolved = resolveEnrichmentProvider()
  if (!resolved) {
    throw new Error('AI_NOT_CONFIGURED')
  }

  const collected: EnrichmentCandidate[] = []
  let remaining: EnrichableFieldKey[] = [...input.fields]
  const usedBrochure = input.brochureDocs.length > 0

  const buildingContext = [
    `楼宇名称：${input.building.name}`,
    input.building.former_names?.length ? `曾用名/简称：${input.building.former_names.join('、')}` : null,
    input.building.submarket ? `所在商圈：${input.building.submarket}` : null,
    input.building.district ? `行政区：${input.building.district}` : null,
    input.building.address ? `已知地址：${input.building.address}` : null,
  ]
    .filter(Boolean)
    .join('\n')

  if (input.mode === 'brochure_first' && input.brochureDocs.length > 0) {
    const docText = input.brochureDocs
      .map(doc => `【文件：${doc.name}】\n${doc.content.slice(0, 12000)}`)
      .join('\n\n')
      .slice(0, 24000)

    const extracted = await callStructuredJson({
      provider: resolved.provider,
      schema: aiResponseSchema,
      send: async ({ correction }) => {
        const res = await generateText({
          model: resolved.model,
          abortSignal: input.signal,
          temperature: 0.1,
          system:
            '你是高力国际北京办公楼研究部的数据整理助手。任务：仅根据提供的本楼招商楼书/资料原文提取指定缺失字段。严格遵守：1) 绝对禁止猜测、推算或编造原文未写明的参数；原文没有就不要输出该字段。2) 数值字段只返回纯数字（不含单位）。3) 每项必须给出简短原文摘录（evidence）和对应文件名（source_label）。4) 仅输出 JSON 对象 {"candidates":[...]}。',
          prompt: `${buildingContext}\n\n待提取的缺失字段：\n${fieldSpecPrompt(remaining)}\n\n本楼已归档资料正文：\n${docText}${correction ? `\n\n修正要求：${correction}` : ''}`,
        })
        return res.text
      },
    })

    const brochureCandidates = sanitizeEnrichmentCandidates(
      extracted.candidates,
      remaining,
      'brochure_extract',
      input.brochureDocs[0]?.name || '本楼招商楼书',
      resolved.modelId,
    )
    collected.push(...brochureCandidates)
    const filledKeys = new Set(brochureCandidates.map(c => c.field_key))
    remaining = remaining.filter(k => !filledKeys.has(k))
  }

  if (remaining.length > 0) {
    const researched = await callStructuredJson({
      provider: resolved.provider,
      schema: aiResponseSchema,
      send: async ({ correction }) => {
        const res = await generateText({
          model: resolved.model,
          abortSignal: input.signal,
          temperature: 0.15,
          system:
            '你是高力国际北京办公楼研究部的数据整理助手。任务：为北京写字楼/产业园提供待核验的公开建筑参数候选。严格遵守：1) 只输出你有明确把握的真实公开信息；如果不确定或没有公开数据，必须跳过该字段，宁缺毋滥，绝不编造数字。2) 数值字段仅返回纯数字（面积单位平方米、高度和净高单位米、楼层/客梯/车位为正整数）。3) 每项标注具体来源名称（source_label，如开发商官网、北京市规自委公开信息、LEED 官方目录等）、依据简述（evidence）和把握程度（confidence: high/medium/low）；仅在确有可靠公开网址时填 source_url，不编造网址。4) 仅输出 JSON 对象 {"candidates":[...]}。',
          prompt: `${buildingContext}\n\n待整理的缺失字段：\n${fieldSpecPrompt(remaining)}${correction ? `\n\n修正要求：${correction}` : ''}`,
        })
        return res.text
      },
    })

    const publicCandidates = sanitizeEnrichmentCandidates(
      researched.candidates,
      remaining,
      'ai_public',
      'AI 公开资料整理',
      resolved.modelId,
    )
    collected.push(...publicCandidates)
  }

  return { candidates: collected, modelId: resolved.modelId, usedBrochure }
}
