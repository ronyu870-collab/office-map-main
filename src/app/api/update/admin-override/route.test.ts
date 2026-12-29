// @vitest-environment node
import { beforeEach, expect, it, vi } from 'vitest'
import { POST } from './route'

const rpc = vi.hoisted(() => vi.fn())
vi.mock('@/src/app/api/admin/managementAccess', () => ({ managementClient: () => ({ rpc }) }))

const project = '11111111-1111-4111-8111-111111111111'
const period = { p_request_id: 'restore-test', p_year: 2026, p_quarter: 4, p_tab: 'GradeA' }
const restore = {
  ...period, p_restore_version_id: 'old', p_sync_master: false, p_expected_master: null,
  p_regular_rows: [{ building_id: project, expected_id: 'latest', owner: '旧业主' }], p_future_rows: [],
}
const snapshot = { master_version: project, owner: '当前业主', property_management: null }
const send = (body: object) => POST(new Request('https://example.test/api/update/admin-override', {
  method: 'POST', body: JSON.stringify(body),
}))

beforeEach(() => {
  rpc.mockReset().mockResolvedValue({ data: { regular_count: 1, future_count: 0, submitted_at: '2026-10-10T01:00:00Z' } })
})

it('requires explicit restore intent and a reviewed master version on direct changes', async () => {
  expect((await send(restore)).status).toBe(200)
  expect(rpc).toHaveBeenCalledWith('submit_quarterly_admin_override_v1', {
    ...restore, p_reason: null, p_sync_master: false, p_expected_master: null,
  })
  const direct = { ...period, p_regular_rows: [{ building_id: project, expected_id: 'v1', owner: '业主', master_expected: snapshot }], p_future_rows: [] }
  expect((await send(direct)).status).toBe(200)
  expect(rpc).toHaveBeenLastCalledWith('submit_quarterly_admin_override_v1', direct)
  for (const legacy of [
    { ...restore, p_sync_master: undefined }, { ...restore, p_expected_master: undefined },
    { ...restore, p_sync_master: true, p_expected_master: { ...snapshot, master_version: undefined } },
    { ...direct, p_regular_rows: [{ building_id: project, expected_id:'v1', notes:'旧恢复', owner:'业主' }] },
    { ...direct, p_regular_rows: [{ ...direct.p_regular_rows[0], property_management:'其他物业' }] },
  ]) {
    const response = await send(legacy)
    expect(response.status).toBe(400)
    expect(await response.json()).toMatchObject({ error: expect.stringContaining('刷新') })
  }
  expect(rpc).toHaveBeenCalledTimes(2)
})

it('requires a single historical target, latest ID and a master snapshot before accepting opt-in sync', async () => {
  for (const payload of [
    { ...restore, p_sync_master: true },
    { ...restore, p_sync_master: 'true', p_expected_master: snapshot },
    { ...restore, p_sync_master: true, p_expected_master: { owner: '当前业主' } },
    { ...restore, p_regular_rows: [{ building_id: project }] },
    { ...restore, p_future_rows: [{ future_supply_id: project, expected_id: 'v2' }] },
    { ...restore, p_restore_version_id: undefined, p_sync_master: true, p_expected_master: snapshot },
  ]) expect((await send(payload)).status).toBe(400)
  expect(rpc).not.toHaveBeenCalled()
  const optIn = { ...restore, p_sync_master: true, p_expected_master: snapshot }
  rpc.mockResolvedValueOnce({ error: { code: '40001', message: 'quarterly_master_conflict' } })
  expect((await send(optIn)).status).toBe(409)
  expect(rpc).toHaveBeenCalledWith('submit_quarterly_admin_override_v1', { ...optIn, p_reason: null })
})

it('requires a checked latest brochure or explicit absence only for a stock property manager change', async () => {
  const sync = { ...restore, p_sync_master: true, p_expected_master: snapshot,
    p_regular_rows: [{ ...restore.p_regular_rows[0], property_management: '历史物业' }] }
  expect((await send(sync)).status).toBe(400)
  expect((await send({ ...sync, p_expected_master: { ...snapshot, latest_brochure: {} } })).status).toBe(400)
  expect(rpc).not.toHaveBeenCalled()
  for (const latest_brochure of [null, { id: project, master_version: project, property_management: '楼书现物业' }]) {
    const payload = { ...sync, p_expected_master: { ...snapshot, latest_brochure } }
    expect((await send(payload)).status).toBe(200)
    expect(rpc).toHaveBeenLastCalledWith('submit_quarterly_admin_override_v1', { ...payload, p_reason: null })
  }
  const future = { ...sync, p_regular_rows: [], p_future_rows: [{ future_supply_id: project,
    expected_id: 'latest', property_management: '历史物业' }] }
  expect((await send(future)).status).toBe(200)
})

it('protects master changes even when no draft could be saved and never reroutes a restore', async () => {
  const row = { building_id: project, expected_id: 'v1', owner: '新业主', master_expected: snapshot,
    master: { before: { owner: '当前业主', notes: '旧备注' }, notes: '新备注' } }
  const direct = { ...period, p_request_id: project, p_regular_rows: [row], p_future_rows: [] }
  expect((await send(direct)).status).toBe(200)
  expect(rpc).toHaveBeenCalledWith('submit_quarterly_admin_override_draft_v1', { ...direct, p_draft: null })
  const p_draft = { draft_pk: project, version: 3, operation_id: project, final: false }
  expect((await send({ ...direct, p_draft })).status).toBe(200)
  expect(rpc).toHaveBeenLastCalledWith('submit_quarterly_admin_override_draft_v1', { ...direct, p_draft })
  expect((await send({ ...direct, p_regular_rows: [{ ...row, master_expected: undefined }], p_draft })).status).toBe(400)
  expect((await send({ ...restore, p_draft })).status).toBe(400)
  expect((await send({ ...restore, p_regular_rows: [{ ...restore.p_regular_rows[0], master: row.master }] })).status).toBe(400)
  expect(rpc).toHaveBeenCalledTimes(2)
})
