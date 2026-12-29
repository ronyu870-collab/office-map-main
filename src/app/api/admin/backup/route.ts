import { withAuditOutcome } from '@/src/lib/audit/routeOutcome';
import JSZip from 'jszip'
import { z } from 'zod'
import { Readable } from 'node:stream'
import { managementClient } from '../managementAccess'
import { configClient } from '@/src/lib/system-config/service'
import { isQuerySameOrigin } from '@/src/lib/intelligence/query/sameOrigin'
import { BACKUP_TABLES, backupScope, BUSINESS_TABLE_SNAPSHOT_LABEL, BUSINESS_TABLE_SNAPSHOT_SCOPE, businessTableSnapshotFilename } from '@/src/lib/adminBackup'
import { withCriticalAudit } from '@/src/lib/serverAudit'

export const runtime = 'nodejs'
export const maxDuration = 300
const schema = z.strictObject({ confirm: z.literal(true), tables: z.array(z.string()).min(1), operatorId: z.uuid() })
const headers = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' }
const denied = () => Response.json({ error: '请使用管理员账号本人操作' }, { status: 403 })
async function handle(request: Request, write: boolean) {
  try {
    const actor = await managementClient(request)
    if (!actor || !isQuerySameOrigin(request)) return denied()
    const client = configClient()
    const catalog = await client.rpc('admin_backup_catalog_v1', { p_tables: BACKUP_TABLES.map(item => item.table) })
    if (catalog.error || !Array.isArray(catalog.data)) throw new Error('SCOPE_UNAVAILABLE')
    const scope = backupScope(catalog.data)
    const tables = scope.map(item => item.table)
    if (!['buildings', 'building_metrics', 'user_roles', 'audit_logs', 'site_system_config'].every(name => tables.includes(name))) {
      throw new Error('SCOPE_INCOMPLETE')
    }
    if (!write) return Response.json({ tables }, { headers })
    const input = schema.safeParse(await request.json().catch(() => null))
    if (!input.success || JSON.stringify(input.data.tables) !== JSON.stringify(tables)) {
      return Response.json({ error: '请重新确认导出清单' }, { status: 409 })
    }
    const { data: { user }, error } = await client.auth.getUser(request.headers.get('authorization')!.split(/\s+/)[1])
    if (error || user?.id !== input.data.operatorId) return denied()
    return await withCriticalAudit(client, { user_id: user.id, action_type: 'EXPORT_BACKUP', module: 'admin',
      details: { tables, format: 'zip', export_kind: 'business_table_snapshot' } }, 'admin/backup', async record => {
      const zip = new JSZip()
      const counts: Record<string, number> = {}
      for (const { table } of scope) {
        let offset = 0
        let expected: number | undefined
        do {
          request.signal.throwIfAborted()
          const { data, error } = await client.rpc('admin_backup_page_v1', { p_table: table, p_offset: offset, p_limit: 500 })
          if (error || !Number.isSafeInteger(data?.total) || data.total < 0 || !Array.isArray(data.rows)
            || data.rows.some((row: unknown) => typeof row !== 'string')
            || (expected !== undefined && data.total !== expected) || offset + data.rows.length > data.total
            || (!data.rows.length && offset < data.total)) throw new Error('INCOMPLETE_PAGE')
          expected = data.total
          zip.file(table + '/' + String(offset).padStart(12, '0') + '.json', '[' + data.rows.join(',\n') + ']')
          offset += data.rows.length
        } while (offset !== expected)
        counts[table] = offset
      }
      if (!await managementClient(request)) return denied()
      const createdAt = new Date()
      const filename = businessTableSnapshotFilename(createdAt)
      zip.file('业务表快照清单.json', JSON.stringify({
        title: BUSINESS_TABLE_SNAPSHOT_LABEL, description: BUSINESS_TABLE_SNAPSHOT_SCOPE, createdAt, scope, counts,
      }, null, 2))
      record({ counts, table_count: tables.length, file_name: filename })
      const stream = zip.generateNodeStream({ type: 'nodebuffer', streamFiles: true, compression: 'DEFLATE' })
      return new Response(Readable.toWeb(stream as Readable) as ReadableStream, {
        headers: { ...headers, 'Content-Type': 'application/zip',
          'Content-Disposition': `attachment; filename="business-table-snapshot.zip"; filename*=UTF-8''${encodeURIComponent(filename)}` },
      })
    }, true)
  } catch {
    return Response.json({ error: '未能完整导出业务表快照，请稍后重试' }, { status: 503 })
  }
}
export const GET = withAuditOutcome('admin/backup', (request: Request) => handle(request, false))
export const POST = withAuditOutcome('admin/backup', (request: Request) => handle(request, true))
