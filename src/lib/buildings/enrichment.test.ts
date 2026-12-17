import { describe, expect, it } from 'vitest'
import {
  CORE_BUILDING_METRICS,
  summarizeBuildingEnrichment,
  summarizePortfolioEnrichment,
  type EnrichmentBuildingLike,
} from './enrichment'
import { sanitizeEnrichmentCandidates } from './enrichmentAi'

const baseBuilding: EnrichmentBuildingLike = {
  id: 'b-1',
  name: '国贸写字楼1座',
  grade: 'A',
  submarket: 'CBD',
  location_lng: 116.458,
  location_lat: 39.909,
  leasable_area: 72308,
  gfa_total: 98000,
  completion_year: '1990',
  developer: '中国国际贸易中心',
  owner: '商务部50%，嘉里集团50%',
  property_management: '国贸物业',
  building_height: 155,
  building_floors: 38,
  standard_floor_area: 2100,
  clear_height: 2.8,
  elevator_passenger: 16,
  parking_total: 800,
  hvac_system: '四管制中央空调',
  metro_access: '1号线/10号线国贸站直达',
  leed_certification: 'LEED 金级',
  delivery_standard: '吊顶白墙网络地板',
  photo_count: 2,
  material_count: 1,
  has_markdown: true,
  field_provenance: {},
}

describe('building enrichment core 18 metrics', () => {
  it('tracks exactly 18 core building parameters across 4 groups', () => {
    expect(CORE_BUILDING_METRICS).toHaveLength(18)
  })

  it('scores a complete building at 100% and surfaces missing, pending, legacy, and N/A states accurately', () => {
    const full = summarizeBuildingEnrichment(baseBuilding)
    expect(full.completed).toBe(18)
    expect(full.missing).toBe(0)
    expect(full.coveragePct).toBe(100)

    const partial = summarizeBuildingEnrichment({
      ...baseBuilding,
      gfa_total: null,
      building_height: null,
      leed_certification: null,
      delivery_standard: null,
      field_provenance: {
        building_height: {
          source_kind: 'manual',
          pending_value: '180',
          pending_source_kind: 'brochure_extract',
          pending_source_label: '国贸楼书.md',
        },
        leed_certification: {
          source_kind: 'not_applicable',
          source_note: '老楼无绿建认证',
        },
        parking_total: {
          source_kind: 'ai_legacy',
          source_note: '历史 AI 批量补齐',
        },
      },
    })

    expect(partial.cells.area_scale.state).toBe('partial')
    expect(partial.cells.building_height.state).toBe('pending')
    expect(partial.cells.leed_certification.state).toBe('na')
    expect(partial.cells.parking_total.state).toBe('legacy')
    expect(partial.cells.delivery_standard.state).toBe('missing')
    expect(partial.pendingFields).toEqual(['building_height'])
    expect(partial.legacyFields).toEqual(['parking_total'])
    // Completed counts verified + na + legacy (15/18)
    expect(partial.completed).toBe(15)
    expect(partial.missing).toBe(3)
  })

  it('aggregates portfolio coverage and pending/legacy counts cleanly', () => {
    const stats = summarizePortfolioEnrichment([
      baseBuilding,
      {
        ...baseBuilding,
        id: 'b-2',
        building_height: null,
        field_provenance: {
          building_height: { pending_value: '210', pending_source_kind: 'ai_public' },
          developer: { source_kind: 'ai_legacy' },
        },
      },
    ])
    expect(stats.buildingCount).toBe(2)
    expect(stats.totalPendingFields).toBe(1)
    expect(stats.pendingBuildings).toBe(1)
    expect(stats.totalLegacyFields).toBe(1)
    expect(stats.groups).toHaveLength(4)
  })
})

describe('sanitizeEnrichmentCandidates', () => {
  it('filters unknown fields, placeholders, invalid numbers, and unsafe URLs', () => {
    const cleaned = sanitizeEnrichmentCandidates(
      [
        { field_key: 'building_height', value: '155.5米', source_label: '官网', source_url: 'https://example.com/spec', evidence: '高度155.5m', confidence: 'high' },
        { field_key: 'building_floors', value: '38层', source_url: 'javascript:alert(1)', confidence: 'medium' },
        { field_key: 'parking_total', value: -10 },
        { field_key: 'developer', value: '未知' },
        { field_key: 'unknown_col', value: '恶意字段' },
        { field_key: 'hvac_system', value: '四管制中央空调', source_label: '楼书' },
      ],
      ['building_height', 'building_floors', 'parking_total', 'developer', 'hvac_system'],
      'ai_public',
      'AI 公开资料整理',
      'deepseek-flash',
    )

    expect(cleaned).toEqual([
      {
        field_key: 'building_height',
        value: '155.5',
        source_kind: 'ai_public',
        source_label: '官网',
        source_url: 'https://example.com/spec',
        evidence: '高度155.5m',
        confidence: 'high',
        model: 'deepseek-flash',
      },
      {
        field_key: 'building_floors',
        value: '38',
        source_kind: 'ai_public',
        source_label: 'AI 公开资料整理',
        source_url: null,
        evidence: '基于公开权威资料整理',
        confidence: 'medium',
        model: 'deepseek-flash',
      },
      {
        field_key: 'hvac_system',
        value: '四管制中央空调',
        source_kind: 'ai_public',
        source_label: '楼书',
        source_url: null,
        evidence: '基于公开权威资料整理',
        confidence: 'medium',
        model: 'deepseek-flash',
      },
    ])
  })
})
