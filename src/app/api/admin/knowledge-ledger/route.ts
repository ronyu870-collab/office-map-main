import { withAuditOutcome } from '@/src/lib/audit/routeOutcome';
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { SALES_MATERIAL_BUCKET } from '@/src/lib/sales-materials/model'
import { configClient } from '@/src/lib/system-config/service'
import { synchronizeKnowledgeDocument, configuredKnowledgeEmbeddingProvider } from '@/src/lib/shared-intelligence/knowledge'
import { verifyQueryIdentity } from '@/src/lib/intelligence/query/serverAuthority'
import { managementClient } from '../managementAccess'
import { fail, invalid, problem, response, existing } from '../buildings/common'

const document = {
  filename: z.string().trim().min(4).max(160).regex(/^[^/\\]+\.md$/i),
  content: z.string().refine(text => !!text.trim() && !text.includes('\0') && Buffer.byteLength(text) <= 3000000),
}
const markdownRequired = '请先关联 Markdown 文档，再加入知识库'
const schema = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('standalone'), building_id: z.guid(), operation_id: z.uuid().optional(), ...document }),
  z.strictObject({ action: z.literal('markdown'), ...existing, ...document }),
  z.strictObject({ action: z.literal('index'), ...existing }),
  z.strictObject({ action: z.literal('publish'), ...existing, published: z.boolean() }),
  z.strictObject({ action: z.literal('access'), ...existing, ai_enabled: z.boolean().optional(),
    ai_visibility: z.enum(['admin_only','all']).optional() }).refine(v => v.ai_enabled !== undefined || v.ai_visibility !== undefined),
])
export const GET = withAuditOutcome('admin/knowledge-ledger', async function (request: Request) {
  const client = await managementClient(request)
  if (!client) return fail()
  const params = new URL(request.url).searchParams
  const query = z.strictObject({ id: z.guid().optional(), building_id: z.guid().optional(),
    original: z.enum(['preview','download']).optional() }).safeParse(Object.fromEntries(params))
  if (!query.success) return invalid()
  const { id, building_id, original } = query.data
  const { data, error } = await client.rpc('admin_ledger_read_v1', { p_id: id || null, p_building_id: building_id || null })
  if (error || !Array.isArray(data?.items)) return problem(error)
  if (!id) return response(data)
  const row = data.items[0]
  if (row?.id !== id) return fail('资料不存在', 404)
  const { storage_path, markdown_storage_path, ...item } = row
  const prefix = item.building_id + '/' + id + '/'
  if (original) {
    if (!storage_path?.startsWith(prefix) || !/^original\.[a-z0-9]+$/.test(storage_path.slice(prefix.length)))
      return fail('原件仅有本地归档', 409)
    const receipt = await client.rpc('admin_ledger_write_v1', { p_action: 'original', p_id: id, p_data: { revision: item.revision } })
    if (receipt.error || receipt.data?.id !== id) return problem(receipt.error)
    const signed = await configClient().storage.from(SALES_MATERIAL_BUCKET).createSignedUrl(storage_path, 120,
      { download: original === 'download' ? item.original_name : false })
    return signed.data?.signedUrl ? response({ url: signed.data.signedUrl }) : problem()
  }
  if (!item.markdown_inline_content && markdown_storage_path) {
    if (!markdown_storage_path.startsWith(prefix) || markdown_storage_path.includes('..')
      || !/^[\w.-]+\.md$/i.test(markdown_storage_path.slice(prefix.length))) return invalid()
    const stored = await configClient().storage.from(SALES_MATERIAL_BUCKET).download(markdown_storage_path)
    if (!stored.data || stored.data.size>3000000) return fail('文档过大或暂时无法读取，请核对原件', 409)
    try { item.markdown_inline_content = new TextDecoder('utf-8', { fatal: true }).decode(await stored.data.arrayBuffer()) }
    catch { return fail('请将文档另存为 UTF-8 后重传', 400) }
  }
  return response(item)
});

async function save(request: Request) {
  const client = await managementClient(request)
  if (!client) return fail()
  const parsed = schema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return invalid()
  const input = parsed.data
  const id = input.action === 'standalone' ? (input.operation_id ?? randomUUID()) : input.id
  if (input.action === 'index') {
    const { data, error } = await client.rpc('admin_ledger_read_v1', { p_id: id, p_building_id: null })
    if (error || !Array.isArray(data?.items)) return problem(error)
    const item = data.items[0]
    if (item?.id !== id) return fail('资料不存在', 404)
    if (item.revision !== input.revision) return problem({ message: 'STALE_MATERIAL' })
    if (item.linked !== true) return fail(markdownRequired, 409)
  }
  const write = async (action: string, fields: object) => await client.rpc('admin_ledger_write_v1',
    { p_id: id, p_action: action, p_data: fields })
  const path = input.action === 'standalone' ? input.building_id + '/' + id + '/original.md' : null
  // The upload and the database commit can each succeed without a reply.
  // Reuse the primary key and immutable path, and compare the actual material.
  const receipt = async () => {
    if (input.action !== 'standalone' || !input.operation_id) return null
    const { data, error } = await client.rpc('admin_ledger_read_v1', { p_id: id, p_building_id: null })
    if (error || !Array.isArray(data?.items)) return problem(error)
    const row = data.items[0]
    if (!row) return null
    return row.id === id && row.storage_path === path && row.building_id === input.building_id &&
      row.original_name === input.filename && row.markdown_inline_content === input.content
      ? response({ id }) : fail('此记录已更新，请核对台账后继续。', 409)
  }
  if (path && input.action === 'standalone') {
    const saved = await receipt()
    if (saved) return saved
    const bucket = configClient().storage.from(SALES_MATERIAL_BUCKET)
    const bytes = Buffer.from(input.content)
    const upload = await bucket.upload(path, bytes, { contentType: 'text/markdown', upsert: false })
    if (upload.error) {
      if (!input.operation_id) return problem()
      const prior = await bucket.download(path)
      if (prior.error || !prior.data || prior.data.size !== bytes.length ||
        !bytes.equals(Buffer.from(await prior.data.arrayBuffer()))) return fail('原件未确认，请核对原件后重试。', 409)
    }
  }
  const { data, error } = await write(input.action, input)
  if (error || data?.id !== id) {
    if (input.action === 'standalone' && input.operation_id) return await receipt() ?? problem(error)
    if (path && error?.code && !error.code.startsWith('PGRST')) await configClient().storage.from(SALES_MATERIAL_BUCKET).remove([path])
    return problem(error)
  }
  if (input.action !== 'index') return response({ id })
  try {
    const admin = configClient()
    const identity = await verifyQueryIdentity(request, admin, { requireAdmin: true })
    // The lease binds the phase 0.8 Markdown version. A replacement cannot publish stale chunks.
    const result = await synchronizeKnowledgeDocument({ client: admin, identity, signal: request.signal },
      { documentId: id, expectedSourceSha256: data.sha256, expectedSourceVersion: data.version },
      configuredKnowledgeEmbeddingProvider())
    if (!result.allowed) throw new Error('Permission changed')
    const receipt = await write('finish', { job: data.job, count: result.count })
    if (receipt.error || receipt.data?.id !== id) throw new Error('Unconfirmed')
    return response({ id, count: result.count })
  } catch (error) {
    await write('fail', { job: data.job })
    if (error instanceof Error && error.message === 'KNOWLEDGE_OFFLINE_INDEX_REQUIRED') return fail(markdownRequired, 409)
    return fail('入库未完成，请核对 Markdown 正文和 AI 读取权限后重试', 409)
  }
}
export const POST = withAuditOutcome('admin/knowledge-ledger', async function (request: Request) { return save(request) });
export const PATCH = withAuditOutcome('admin/knowledge-ledger', async function (request: Request) { return save(request) });
