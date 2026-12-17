// @vitest-environment node
import { randomUUID } from 'node:crypto'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { permissionFixture } from '@/src/lib/permissions/testing'
import * as route from './route'

const mock = vi.hoisted(() => ({
  rpc: vi.fn(),
  download: vi.fn(),
  generate: vi.fn(),
}))

vi.mock('@/src/lib/system-config/service', () => ({
  configClient: () => ({ rpc: mock.rpc, storage: { from: () => ({ download: mock.download }) } }),
}))
vi.mock('@/src/lib/buildings/enrichmentAi', () => ({
  generateBuildingEnrichmentCandidates: mock.generate,
}))

const buildingId = randomUUID()

function req(method: 'POST' | 'PATCH', body: object, impersonate = false) {
  return new Request('https://example.test/api/admin/buildings/enrichment', {
    method,
    headers: {
      authorization: 'Bearer fixture',
      ...(impersonate ? { 'X-Colliers-Impersonate-User': randomUUID() } : {}),
    },
    body: JSON.stringify(body),
  })
}

beforeEach(() => {
  mock.rpc.mockImplementation(name => ({
    data: name === 'unified_permission_context' ? permissionFixture() : null,
  }))
})

afterEach(() => {
  vi.resetAllMocks()
})

it.each(['viewer', 'editor', 'simulation'] as const)('denies %s before staging or reviewing enrichment data', async role => {
  mock.rpc.mockReturnValue({ data: permissionFixture(role === 'simulation' ? 'admin' : role) })
  const postRes = await route.POST(req('POST', { action: 'generate', building_id: buildingId }, role === 'simulation'))
  const patchRes = await route.PATCH(
    req('PATCH', { action: 'accept', building_id: buildingId, fields: ['building_height'] }, role === 'simulation'),
  )
  expect(postRes.status).toBe(403)
  expect(patchRes.status).toBe(403)
  expect(mock.generate).not.toHaveBeenCalled()
})

it('stages AI brochure-first candidates into the review queue without mutating official fields', async () => {
  mock.rpc.mockImplementation((name: string) => {
    if (name === 'unified_permission_context') return { data: permissionFixture() }
    if (name === 'admin_buildings_read_v1') {
      return {
        data: {
          buildings: [{ id: buildingId, name: '国贸写字楼1座', submarket: 'CBD', building_height: null, field_provenance: {} }],
        },
      }
    }
    if (name === 'admin_ledger_read_v1') {
      return {
        data: {
          items: [{ id: 'doc-1', status: 'ready', linked: true, markdown_filename: '国贸楼书.md', markdown_inline_content: '建筑高度155米' }],
        },
      }
    }
    if (name === 'admin_building_enrichment_stage_v1') {
      return { data: { building_id: buildingId, staged_fields: ['building_height'], count: 1 } }
    }
    return { data: null }
  })

  mock.generate.mockResolvedValue({
    modelId: 'deepseek-flash',
    usedBrochure: true,
    candidates: [
      {
        field_key: 'building_height',
        value: '155',
        source_kind: 'brochure_extract',
        source_label: '国贸楼书.md',
        source_url: null,
        evidence: '建筑高度155米',
        confidence: 'high',
        model: 'deepseek-flash',
      },
    ],
  })

  const res = await route.POST(
    req('POST', { action: 'generate', building_id: buildingId, fields: ['building_height'] }),
  )
  expect(res.status).toBe(200)
  const payload = await res.json()
  expect(payload).toMatchObject({ building_id: buildingId, count: 1, used_brochure: true })
  expect(mock.rpc).toHaveBeenCalledWith('admin_building_enrichment_stage_v1', {
    p_building_id: buildingId,
    p_candidates: expect.arrayContaining([expect.objectContaining({ field_key: 'building_height', value: '155' })]),
  })
  // Never calls admin_save_building_v1 during AI generation.
  expect(mock.rpc.mock.calls.some(([name]) => name === 'admin_save_building_v1')).toBe(false)
})

it('reviews staged candidates via admin_building_enrichment_review_v1 with optional edited overrides', async () => {
  mock.rpc.mockImplementation((name: string) => {
    if (name === 'unified_permission_context') return { data: permissionFixture() }
    if (name === 'admin_building_enrichment_review_v1') {
      return { data: { building_id: buildingId, action: 'accept', fields: ['building_height'], count: 1 } }
    }
    return { data: null }
  })

  const res = await route.PATCH(
    req('PATCH', {
      action: 'accept',
      building_id: buildingId,
      fields: ['building_height'],
      overrides: { building_height: '158' },
    }),
  )
  expect(res.status).toBe(200)
  expect(mock.rpc).toHaveBeenCalledWith('admin_building_enrichment_review_v1', {
    p_building_id: buildingId,
    p_action: 'accept',
    p_fields: ['building_height'],
    p_overrides: { building_height: '158' },
    p_note: null,
  })
})
