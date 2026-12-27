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
const version = { pending_value: '155', pending_generated_at: '2026-12-25T07:00:00.123456+00:00' }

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
      expected_versions: { building_height: version },
    }),
  )
  expect(res.status).toBe(200)
  expect(mock.rpc).toHaveBeenCalledWith('admin_building_enrichment_review_v1', {
    p_building_id: buildingId,
    p_action: 'accept',
    p_fields: ['building_height'],
    p_overrides: { building_height: '158' },
    p_expected_versions: { building_height: version },
    p_note: null,
  })
})

it('preserves explicit clears, sends valid edits and reports the actual subset processed', async () => {
  const expected = { building_height: version, owner: { ...version, pending_value: '建议业主' } }
  mock.rpc.mockImplementation((name: string) => name === 'unified_permission_context'
    ? { data: permissionFixture() }
    : { data: { building_id: buildingId, action: 'accept', fields: ['owner'], count: 1 } })
  const res = await route.PATCH(req('PATCH', {
    action: 'accept', building_id: buildingId, fields: ['building_height', 'owner'],
    expected_versions: expected, overrides: { building_height: '  ' },
  }))
  expect(res.status).toBe(200)
  expect(mock.rpc).toHaveBeenLastCalledWith('admin_building_enrichment_review_v1', {
    p_action: 'accept', p_building_id: buildingId, p_fields: ['building_height', 'owner'],
    p_expected_versions: expected, p_overrides: { building_height: '' }, p_note: null,
  })
  expect(await res.json()).toMatchObject({ count: 1, fields: ['owner'] })
})

it('rejects missing versions, unselected edits, duplicate fields and mismatched server responses', async () => {
  const base = { action: 'accept', building_id: buildingId, fields: ['building_height'], expected_versions: { building_height: version } }
  for (const payload of [
    { ...base, expected_versions: undefined },
    { ...base, action: 'mark_na' },
    { ...base, expected_versions: { building_height: { ...version, pending_generated_at: null } } },
    { ...base, fields: ['building_height', 'building_height'] },
    { ...base, overrides: { owner: '无关改动' } },
    { ...base, action: 'reject', overrides: { building_height: '123' } },
    { ...base, overrides: { building_height: '-1' } },
  ]) expect((await route.PATCH(req('PATCH', payload))).status).toBe(400)
  expect(mock.rpc.mock.calls.every(([name]) => name === 'unified_permission_context')).toBe(true)
  mock.rpc.mockImplementation((name: string) => name === 'unified_permission_context'
    ? { data: permissionFixture() }
    : { error: { message: 'STALE_ENRICHMENT', code: '40001' } })
  expect((await route.PATCH(req('PATCH', base))).status).toBe(409)
  expect((await route.PATCH(req('PATCH', { ...base, action:'mark_na', fields:['metro_access'],
    expected_versions: { metro_access: { pending_value: null, pending_generated_at: null } } }))).status).toBe(409)
  mock.rpc.mockImplementation((name: string) => name === 'unified_permission_context'
    ? { data: permissionFixture() }
    : { data: { building_id: buildingId, action: 'accept', fields: ['owner'], count: 1 } })
  expect((await route.PATCH(req('PATCH', base))).status).toBe(503)
})
