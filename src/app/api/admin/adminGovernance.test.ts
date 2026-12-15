// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import JSZip from 'jszip'
import { permissionFixture } from '@/src/lib/permissions/testing'
import { DEFAULT_SYSTEM_CONFIG } from '@/src/lib/system-config'
import { GET as health, POST as clean, PATCH as restore } from './health-check/route'
import { GET as scope, POST as backup } from './backup/route'
import { GET as industry, PATCH as edit } from './industry-dictionary/route'

const admin = '12345678-1234-4123-8123-123456789012'
const tables = ['buildings', 'building_metrics', 'user_roles', 'audit_logs', 'site_system_config']
const mock = vi.hoisted(() => ({ rpc: vi.fn(), service: vi.fn(), insert: vi.fn() }))
vi.mock('@/src/lib/system-config/service', () => ({
  configClient: (jwt?: string) => jwt ? { rpc: mock.rpc } : {
    rpc: mock.service, from: () => ({ insert: mock.insert }), auth: { getUser: async () => ({ data: { user: { id: admin } } }) },
  },
}))
const request = (body?: object, simulated = false) => new Request('https://app.invalid/api/admin', {
  method: body ? 'POST' : 'GET', headers: { authorization: 'Bearer session', ...(simulated && { 'x-colliers-impersonate-user': 'demo' }) },
  body: body && JSON.stringify(body),
})
const confirmation = { confirm: true, operatorId: admin, tables }
beforeEach(() => {
  mock.rpc.mockImplementation(name => Promise.resolve({ data: name === 'unified_permission_context' ? permissionFixture() : null }))
  mock.insert.mockResolvedValue({})
  mock.service.mockImplementation((name, args) => {
    if (name === 'admin_backup_catalog_v1') return { data: tables }
    if (name === 'audit_complete_operation') return { data: true }
    return { data: { total: 2, rows: [JSON.stringify({ id: args.p_offset, nested: { n: 1 } })] } }
  })
})
afterEach(() => vi.resetAllMocks())

it.each(['editor', 'viewer', 'simulated'] as const)('rejects every administrative operation for %s before privileged reads', async role => {
  mock.rpc.mockResolvedValue({ data: permissionFixture(role === 'simulated' ? 'admin' : role) })
  for (const route of [health, clean, restore, scope, backup, industry, edit]) {
    expect((await route(request(confirmation, role === 'simulated'))).status).toBe(403)
  }
  expect(mock.service).not.toHaveBeenCalled()
  expect(mock.insert).not.toHaveBeenCalled()
})

it('refuses missing confirmation, binds exports to the current operator, and includes all capped pages in the audited ZIP', async () => {
  expect(await (await scope(request())).json()).toEqual({ tables })
  expect((await backup(request({ tables }))).status).toBe(409)
  expect((await backup(request({ ...confirmation, operatorId: crypto.randomUUID() }))).status).toBe(403)
  const response = await backup(request(confirmation))
  expect(response.status).toBe(200)
  expect(response.headers.get('content-disposition')).toContain('business-table-snapshot.zip')
  const zip = await JSZip.loadAsync(await response.arrayBuffer())
  expect(JSON.parse(await zip.file('业务表快照清单.json')!.async('text'))).toMatchObject({
    title: '业务表快照导出（ZIP）', description: expect.stringContaining('全库事务级灾备需另行配置'),
  })
  for (const table of tables) {
    expect(JSON.parse(await zip.file(table + '/000000000001.json')!.async('text'))).toEqual([{ id: 1, nested: { n: 1 } }])
  }
  expect(mock.insert).toHaveBeenCalledWith(expect.objectContaining({ action_type: 'EXPORT_BACKUP', actor_id: admin }))
  expect(mock.service).toHaveBeenCalledWith('audit_complete_operation', expect.objectContaining({ p_state: 'success' }))
})

it.each(['short', 'audit'])('fails closed on a %s backup failure', async failure => {
  mock.service.mockImplementation((name, args) => {
    if (name === 'admin_backup_catalog_v1') return { data: tables }
    if (name === 'audit_complete_operation') return { data: failure !== 'audit' }
    return { data: { total: 2, rows: failure === 'short' && args.p_offset ? [] : ['{}'] } }
  })
  expect((await backup(request(confirmation))).status).toBe(503)
})

it('requires the exact reviewed scope before cleanup and forwards verified dictionary writes', async () => {
  const snapshot = 'a'.repeat(32)
  const cleanupId = crypto.randomUUID()
  mock.rpc.mockImplementation((name, args) => {
    if (name === 'unified_permission_context') return { data: permissionFixture() }
    if (name === 'admin_health_v1') return { data: args.p_confirm ? { cleared: 2, cleanupId } : { snapshot, inactive: [] } }
    return { data: { rows: args.p_rows ?? [] } }
  })
  expect((await health(request())).status).toBe(200)
  expect((await clean(request({ snapshot }))).status).toBe(400)
  expect(await (await clean(request({ snapshot, confirm: true }))).json()).toEqual({ cleared: 2, cleanupId })
  expect(mock.rpc).toHaveBeenCalledWith('admin_health_v1', { p_confirm: snapshot })
  const rows = [{ id: crypto.randomUUID(), industry_level1: '金融', sub_industry: '银行', aliases: ['银行业'], sort_order: 1, is_active: true }]
  expect((await edit(request({ snapshot, config: DEFAULT_SYSTEM_CONFIG.industry_dictionary, rows }))).status).toBe(200)
  expect(mock.rpc).toHaveBeenCalledWith('admin_industry_v1', expect.objectContaining({ p_expected: snapshot, p_rows: rows }))
})

it('needs a valid cleanup receipt and propagates version conflicts without retrying', async () => {
  const cleanupId = crypto.randomUUID()
  const recoveryRpc = vi.fn().mockResolvedValueOnce({ error: { code: '40001' } })
    .mockResolvedValueOnce({ data: { restored: 2, cleanupId } })
  mock.rpc.mockImplementation((name, args) => name === 'unified_permission_context'
    ? { data: permissionFixture() } : recoveryRpc(name, args))
  expect((await restore(request({ cleanupId: 'bad' }))).status).toBe(400)
  expect(recoveryRpc).not.toHaveBeenCalled()
  expect((await restore(request({ cleanupId }))).status).toBe(409)
  expect(recoveryRpc).toHaveBeenCalledExactlyOnceWith('restore_inactive_cleanup_v1', { p_cleanup_id: cleanupId })
  expect(await (await restore(request({ cleanupId }))).json()).toEqual({ restored: 2, cleanupId })
})
