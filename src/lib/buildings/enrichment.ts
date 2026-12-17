export type FieldSourceKind =
  | 'manual'
  | 'brochure_extract'
  | 'ai_verified'
  | 'ai_legacy'
  | 'not_applicable'

export type PendingSourceKind = 'brochure_extract' | 'ai_public'
export type EnrichmentConfidence = 'high' | 'medium' | 'low'

export type FieldProvenanceEntry = {
  source_kind?: FieldSourceKind
  source_note?: string | null
  source_url?: string | null
  verified_at?: string | null
  pending_value?: string | null
  pending_source_kind?: PendingSourceKind | null
  pending_source_label?: string | null
  pending_source_url?: string | null
  pending_evidence?: string | null
  pending_confidence?: EnrichmentConfidence | null
  pending_model?: string | null
  pending_generated_at?: string | null
}

export type FieldProvenanceMap = Record<string, FieldProvenanceEntry>

export const ENRICHABLE_FIELD_KEYS = [
  'address',
  'completion_year',
  'developer',
  'owner',
  'property_management',
  'leasable_area',
  'gfa_total',
  'building_height',
  'building_floors',
  'standard_floor_area',
  'clear_height',
  'elevator_passenger',
  'parking_total',
  'hvac_system',
  'metro_access',
  'leed_certification',
  'delivery_standard',
] as const

export type EnrichableFieldKey = (typeof ENRICHABLE_FIELD_KEYS)[number]

export type CoreMetricGroupId = 'positioning' | 'hardware' | 'amenities' | 'media'

export type CoreMetricId =
  | 'coordinates'
  | 'completion_year'
  | 'developer'
  | 'owner'
  | 'property_management'
  | 'area_scale'
  | 'building_height'
  | 'building_floors'
  | 'standard_floor_area'
  | 'clear_height'
  | 'elevator_passenger'
  | 'parking_total'
  | 'hvac_system'
  | 'metro_access'
  | 'leed_certification'
  | 'delivery_standard'
  | 'exterior_photo'
  | 'sales_material'

export interface CoreMetricDefinition {
  id: CoreMetricId
  label: string
  shortLabel: string
  group: CoreMetricGroupId
  unit?: string
  /** Underlying editable/provenance field keys in `building_field_provenance`. */
  fieldKeys: readonly EnrichableFieldKey[]
  aiSupported: boolean
  canMarkNA?: boolean
  drawerSection: 'basic' | 'location' | 'media'
}

export const CORE_METRIC_GROUPS: readonly { id: CoreMetricGroupId; label: string }[] = [
  { id: 'positioning', label: '定位与产权' },
  { id: 'hardware', label: '体量与硬件' },
  { id: 'amenities', label: '配置与认证' },
  { id: 'media', label: '实景与资料' },
]

/**
 * Phase 1 core dataset: 18 building metrics tracked on the Data Construction Dashboard.
 */
export const CORE_BUILDING_METRICS: readonly CoreMetricDefinition[] = [
  // 定位与产权 (5)
  { id: 'coordinates', label: '地图坐标', shortLabel: '坐标', group: 'positioning', fieldKeys: [], aiSupported: false, drawerSection: 'location' },
  { id: 'completion_year', label: '入市年份', shortLabel: '年份', group: 'positioning', fieldKeys: ['completion_year'], aiSupported: true, drawerSection: 'basic' },
  { id: 'developer', label: '开发商', shortLabel: '开发商', group: 'positioning', fieldKeys: ['developer'], aiSupported: true, drawerSection: 'basic' },
  { id: 'owner', label: '业主方', shortLabel: '业主', group: 'positioning', fieldKeys: ['owner'], aiSupported: true, drawerSection: 'basic' },
  { id: 'property_management', label: '物业公司', shortLabel: '物业', group: 'positioning', fieldKeys: ['property_management'], aiSupported: true, drawerSection: 'basic' },
  // 体量与硬件 (7)
  { id: 'area_scale', label: '可租 / 总建面', shortLabel: '面积', group: 'hardware', unit: '㎡', fieldKeys: ['leasable_area', 'gfa_total'], aiSupported: true, drawerSection: 'basic' },
  { id: 'building_height', label: '建筑高度', shortLabel: '高度', group: 'hardware', unit: '米', fieldKeys: ['building_height'], aiSupported: true, drawerSection: 'location' },
  { id: 'building_floors', label: '楼层数', shortLabel: '楼层', group: 'hardware', unit: '层', fieldKeys: ['building_floors'], aiSupported: true, drawerSection: 'location' },
  { id: 'standard_floor_area', label: '标准层面积', shortLabel: '标准层', group: 'hardware', unit: '㎡', fieldKeys: ['standard_floor_area'], aiSupported: true, drawerSection: 'location' },
  { id: 'clear_height', label: '净高', shortLabel: '净高', group: 'hardware', unit: '米', fieldKeys: ['clear_height'], aiSupported: true, drawerSection: 'location' },
  { id: 'elevator_passenger', label: '客梯数', shortLabel: '客梯', group: 'hardware', unit: '部', fieldKeys: ['elevator_passenger'], aiSupported: true, drawerSection: 'location' },
  { id: 'parking_total', label: '车位数', shortLabel: '车位', group: 'hardware', unit: '个', fieldKeys: ['parking_total'], aiSupported: true, drawerSection: 'location' },
  // 配置与认证 (4)
  { id: 'hvac_system', label: '空调系统', shortLabel: '空调', group: 'amenities', fieldKeys: ['hvac_system'], aiSupported: true, drawerSection: 'location' },
  { id: 'metro_access', label: '地铁交通', shortLabel: '地铁', group: 'amenities', fieldKeys: ['metro_access'], aiSupported: true, canMarkNA: true, drawerSection: 'location' },
  { id: 'leed_certification', label: 'LEED / 绿建', shortLabel: '绿建', group: 'amenities', fieldKeys: ['leed_certification'], aiSupported: true, canMarkNA: true, drawerSection: 'location' },
  { id: 'delivery_standard', label: '交付标准', shortLabel: '交付', group: 'amenities', fieldKeys: ['delivery_standard'], aiSupported: true, drawerSection: 'location' },
  // 实景与资料 (2)
  { id: 'exterior_photo', label: '外观实景', shortLabel: '实景', group: 'media', fieldKeys: [], aiSupported: false, drawerSection: 'media' },
  { id: 'sales_material', label: '招商楼书', shortLabel: '楼书', group: 'media', fieldKeys: [], aiSupported: false, drawerSection: 'media' },
]

export const ENRICHABLE_FIELD_META: Readonly<Record<EnrichableFieldKey, {
  label: string
  unit?: string
  type: 'text' | 'number' | 'integer'
  canMarkNA?: boolean
}>> = {
  address: { label: '详细地址', type: 'text' },
  completion_year: { label: '入市年份', type: 'text' },
  developer: { label: '开发商', type: 'text' },
  owner: { label: '业主方', type: 'text' },
  property_management: { label: '物业公司', type: 'text' },
  leasable_area: { label: '可租面积', unit: '㎡', type: 'number' },
  gfa_total: { label: '总建筑面积', unit: '㎡', type: 'number' },
  building_height: { label: '建筑高度', unit: '米', type: 'number' },
  building_floors: { label: '楼层数', unit: '层', type: 'integer' },
  standard_floor_area: { label: '标准层面积', unit: '㎡', type: 'number' },
  clear_height: { label: '净高', unit: '米', type: 'number' },
  elevator_passenger: { label: '客梯数', unit: '部', type: 'integer' },
  parking_total: { label: '车位数', unit: '个', type: 'integer' },
  hvac_system: { label: '空调系统', type: 'text' },
  metro_access: { label: '地铁交通', type: 'text', canMarkNA: true },
  leed_certification: { label: 'LEED / 绿建认证', type: 'text', canMarkNA: true },
  delivery_standard: { label: '交付标准', type: 'text' },
}

export const SOURCE_KIND_LABELS: Readonly<Record<FieldSourceKind, string>> = {
  manual: '人工核验',
  brochure_extract: '楼书提取',
  ai_verified: 'AI 核验',
  ai_legacy: '历史 AI · 待复核',
  not_applicable: '已确认无此项',
}

export const PENDING_SOURCE_LABELS: Readonly<Record<PendingSourceKind, string>> = {
  brochure_extract: '楼书提取 · 待核验',
  ai_public: 'AI 公开检索 · 待核验',
}

export const CONFIDENCE_LABELS: Readonly<Record<EnrichmentConfidence, string>> = {
  high: '高把握',
  medium: '中把握',
  low: '低把握',
}

export type MetricCellState = 'verified' | 'pending' | 'legacy' | 'partial' | 'missing' | 'na'

export interface EnrichmentBuildingLike {
  id: string
  name: string
  grade?: string | null
  submarket?: string | null
  location_lng?: number | null
  location_lat?: number | null
  leasable_area?: number | null
  gfa_total?: number | null
  completion_year?: string | null
  developer?: string | null
  owner?: string | null
  property_management?: string | null
  building_height?: number | null
  building_floors?: number | null
  standard_floor_area?: number | null
  clear_height?: number | null
  elevator_passenger?: number | null
  parking_total?: number | null
  hvac_system?: string | null
  metro_access?: string | null
  leed_certification?: string | null
  delivery_standard?: string | null
  address?: string | null
  photo_count?: number | null
  material_count?: number | null
  has_markdown?: boolean | null
  field_provenance?: FieldProvenanceMap | null
}

function hasPositiveNumber(value: unknown): boolean {
  const num = Number(value)
  return Number.isFinite(num) && num > 0
}

function hasNonEmptyText(value: unknown): boolean {
  return typeof value === 'string' && value.trim().length > 0
}

export function isEnrichableFieldFilled(b: EnrichmentBuildingLike, key: EnrichableFieldKey): boolean {
  const meta = ENRICHABLE_FIELD_META[key]
  const raw = b[key]
  return meta.type === 'text' ? hasNonEmptyText(raw) : hasPositiveNumber(raw)
}

export function evaluateCoreMetric(b: EnrichmentBuildingLike, metric: CoreMetricDefinition): {
  state: MetricCellState
  detail: string
  pendingCount: number
  legacyCount: number
} {
  const prov = b.field_provenance ?? {}

  if (metric.id === 'coordinates') {
    const valid = Boolean(
      b.location_lng &&
      b.location_lat &&
      Math.abs(b.location_lng) <= 180 &&
      Math.abs(b.location_lat) <= 90 &&
      Math.abs(b.location_lng) >= 0.000001 &&
      Math.abs(b.location_lat) >= 0.000001,
    )
    return {
      state: valid ? 'verified' : 'missing',
      detail: valid ? `${Number(b.location_lng).toFixed(4)}, ${Number(b.location_lat).toFixed(4)}` : '缺坐标',
      pendingCount: 0,
      legacyCount: 0,
    }
  }

  if (metric.id === 'exterior_photo') {
    const count = Number(b.photo_count) || 0
    return {
      state: count > 0 ? 'verified' : 'missing',
      detail: count > 0 ? `${count} 张实景图` : '缺外观图',
      pendingCount: 0,
      legacyCount: 0,
    }
  }

  if (metric.id === 'sales_material') {
    const count = Number(b.material_count) || 0
    return {
      state: count > 0 ? 'verified' : 'missing',
      detail: count > 0 ? `${count} 份资料${b.has_markdown ? '（含楼书文本）' : ''}` : '缺招商楼书',
      pendingCount: 0,
      legacyCount: 0,
    }
  }

  if (metric.id === 'area_scale') {
    const hasLeasable = isEnrichableFieldFilled(b, 'leasable_area')
    const hasGfa = isEnrichableFieldFilled(b, 'gfa_total')
    const pLeasable = prov.leasable_area
    const pGfa = prov.gfa_total
    const pendingCount = Number(Boolean(pLeasable?.pending_value)) + Number(Boolean(pGfa?.pending_value))
    const legacyCount = Number(pLeasable?.source_kind === 'ai_legacy') + Number(pGfa?.source_kind === 'ai_legacy')
    if (pendingCount > 0) {
      return { state: 'pending', detail: `有 ${pendingCount} 项面积待核验`, pendingCount, legacyCount }
    }
    if (hasLeasable && hasGfa) {
      return {
        state: legacyCount > 0 ? 'legacy' : 'verified',
        detail: `可租 ${Number(b.leasable_area).toLocaleString('zh-CN')} / 总建 ${Number(b.gfa_total).toLocaleString('zh-CN')} ㎡`,
        pendingCount: 0,
        legacyCount,
      }
    }
    if (hasLeasable || hasGfa) {
      return {
        state: 'partial',
        detail: hasLeasable ? '已有可租面积，缺总建面' : '已有总建面，缺可租面积',
        pendingCount: 0,
        legacyCount,
      }
    }
    return { state: 'missing', detail: '缺可租面积与总建面', pendingCount: 0, legacyCount: 0 }
  }

  const key = metric.fieldKeys[0]
  if (!key) return { state: 'missing', detail: '缺失', pendingCount: 0, legacyCount: 0 }
  const entry = prov[key]
  const hasPending = Boolean(entry?.pending_value)
  const filled = isEnrichableFieldFilled(b, key)
  const isLegacy = entry?.source_kind === 'ai_legacy'
  const isNA = entry?.source_kind === 'not_applicable'

  if (hasPending) {
    return {
      state: 'pending',
      detail: `待核验：${entry?.pending_value}${metric.unit ? ` ${metric.unit}` : ''}`,
      pendingCount: 1,
      legacyCount: isLegacy ? 1 : 0,
    }
  }
  if (isNA) {
    return { state: 'na', detail: entry?.source_note || '已确认无此项', pendingCount: 0, legacyCount: 0 }
  }
  if (filled) {
    const raw = b[key]
    const formatted = typeof raw === 'number'
      ? `${raw.toLocaleString('zh-CN')}${metric.unit ? ` ${metric.unit}` : ''}`
      : String(raw)
    return {
      state: isLegacy ? 'legacy' : 'verified',
      detail: formatted,
      pendingCount: 0,
      legacyCount: isLegacy ? 1 : 0,
    }
  }
  return { state: 'missing', detail: `缺${metric.label}`, pendingCount: 0, legacyCount: 0 }
}

export interface BuildingEnrichmentSummary {
  total: number
  completed: number
  missing: number
  pendingFields: EnrichableFieldKey[]
  legacyFields: EnrichableFieldKey[]
  missingAiFields: EnrichableFieldKey[]
  coveragePct: number
  cells: Record<CoreMetricId, ReturnType<typeof evaluateCoreMetric>>
}

export function summarizeBuildingEnrichment(b: EnrichmentBuildingLike): BuildingEnrichmentSummary {
  const prov = b.field_provenance ?? {}
  const cells = {} as Record<CoreMetricId, ReturnType<typeof evaluateCoreMetric>>
  let completed = 0
  let missing = 0

  for (const metric of CORE_BUILDING_METRICS) {
    const cell = evaluateCoreMetric(b, metric)
    cells[metric.id] = cell
    if (cell.state === 'verified' || cell.state === 'na' || cell.state === 'legacy') {
      completed++
    } else {
      missing++
    }
  }

  const pendingFields = ENRICHABLE_FIELD_KEYS.filter(key => Boolean(prov[key]?.pending_value))
  const legacyFields = ENRICHABLE_FIELD_KEYS.filter(key => prov[key]?.source_kind === 'ai_legacy')
  const missingAiFields = ENRICHABLE_FIELD_KEYS.filter(key => {
    if (key === 'address') return !isEnrichableFieldFilled(b, 'address') && prov.address?.source_kind !== 'not_applicable'
    return !isEnrichableFieldFilled(b, key) && prov[key]?.source_kind !== 'not_applicable'
  })

  return {
    total: CORE_BUILDING_METRICS.length,
    completed,
    missing,
    pendingFields,
    legacyFields,
    missingAiFields,
    coveragePct: Math.round((completed / CORE_BUILDING_METRICS.length) * 100),
    cells,
  }
}

export interface PortfolioGroupCoverage {
  id: CoreMetricGroupId
  label: string
  metricCount: number
  verifiedPct: number
  pendingCount: number
  missingCount: number
}

export function summarizePortfolioEnrichment(buildings: readonly EnrichmentBuildingLike[]): {
  buildingCount: number
  avgCoveragePct: number
  totalPendingFields: number
  pendingBuildings: number
  totalLegacyFields: number
  legacyBuildings: number
  groups: PortfolioGroupCoverage[]
} {
  if (buildings.length === 0) {
    return {
      buildingCount: 0,
      avgCoveragePct: 0,
      totalPendingFields: 0,
      pendingBuildings: 0,
      totalLegacyFields: 0,
      legacyBuildings: 0,
      groups: CORE_METRIC_GROUPS.map(g => ({
        id: g.id,
        label: g.label,
        metricCount: CORE_BUILDING_METRICS.filter(m => m.group === g.id).length,
        verifiedPct: 0,
        pendingCount: 0,
        missingCount: 0,
      })),
    }
  }

  let totalCompleted = 0
  let totalPendingFields = 0
  let pendingBuildings = 0
  let totalLegacyFields = 0
  let legacyBuildings = 0

  const groupStats = new Map<CoreMetricGroupId, { completed: number; total: number; pending: number; missing: number }>()
  for (const g of CORE_METRIC_GROUPS) {
    groupStats.set(g.id, { completed: 0, total: 0, pending: 0, missing: 0 })
  }

  for (const b of buildings) {
    const summary = summarizeBuildingEnrichment(b)
    totalCompleted += summary.completed
    totalPendingFields += summary.pendingFields.length
    if (summary.pendingFields.length > 0) pendingBuildings++
    totalLegacyFields += summary.legacyFields.length
    if (summary.legacyFields.length > 0) legacyBuildings++

    for (const metric of CORE_BUILDING_METRICS) {
      const stat = groupStats.get(metric.group)!
      const cell = summary.cells[metric.id]
      stat.total++
      if (cell.state === 'verified' || cell.state === 'na' || cell.state === 'legacy') {
        stat.completed++
      } else if (cell.state === 'pending') {
        stat.pending++
      } else {
        stat.missing++
      }
    }
  }

  return {
    buildingCount: buildings.length,
    avgCoveragePct: Math.round((totalCompleted / (buildings.length * CORE_BUILDING_METRICS.length)) * 100),
    totalPendingFields,
    pendingBuildings,
    totalLegacyFields,
    legacyBuildings,
    groups: CORE_METRIC_GROUPS.map(g => {
      const stat = groupStats.get(g.id)!
      return {
        id: g.id,
        label: g.label,
        metricCount: CORE_BUILDING_METRICS.filter(m => m.group === g.id).length,
        verifiedPct: stat.total > 0 ? Math.round((stat.completed / stat.total) * 100) : 0,
        pendingCount: stat.pending,
        missingCount: stat.missing,
      }
    }),
  }
}
