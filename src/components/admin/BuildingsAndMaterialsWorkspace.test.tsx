import { formHarness } from '@/src/lib/drafts/__tests__/formHarness';
import { formDraft } from '@/src/lib/drafts/registry';
import { BuildingMedia } from './buildings/BuildingMedia'
import { KnowledgeLedger } from './buildings/KnowledgeLedger'
import { buildingReceipt } from './buildings/identity'
import { BuildingDetailDrawer } from './buildings/BuildingDetailDrawer'
import { DataEnrichmentDashboard } from './buildings/DataEnrichmentDashboard'
import type { Building } from './buildings/model'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { SWRConfig } from 'swr'
import { beforeEach, expect, it, vi } from 'vitest'
import { AdminOperatorContext } from '@/src/app/admin/adminOperatorEmail'
import { AdminEditProtection } from './AdminEditProtection'
import { BuildingsAndMaterialsWorkspace } from './BuildingsAndMaterialsWorkspace'

const mock = vi.hoisted(() => ({ fetch: vi.fn() }))
vi.mock('./adminRequest', () => ({ authFetch: mock.fetch }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }))
vi.mock('@/src/lib/system-config/client', async () => {
  const { DEFAULT_SYSTEM_CONFIG } = await import('@/src/lib/system-config/defaults')
  const { adminPermissions } = await import('@/src/lib/permissions/testing')
  return { useSystemConfig: () => DEFAULT_SYSTEM_CONFIG, usePermissionContext: () => adminPermissions }
})

const row = {
  id: 'stock',
  revision: '10',
  name: '中环大厦',
  grade: 'A',
  submarket: 'CBD',
  leasable_area: 1200,
  total_area: 1200,
  location_lng: null,
  location_lat: null,
}
const material = {
  id: 'doc',
  revision: '21',
  original_name: '招商手册.pdf',
  building_id: 'stock',
  building_name: '中环大厦',
  mime_type: 'application/pdf',
  original_location: 'cloud',
  markdown_filename: '招商手册.md',
  status: 'ready',
  linked: true,
  ai_visibility: 'admin_only',
  ai_enabled: true,
  ai_index_status: 'not_indexed',
  markdown_inline_content: '原文',
}

function workspace(tab: 'buildings' | 'data-enrichment' | 'library' | 'pipeline', filter: string | null = null, ledgerBuildingId?: string | null) {
  return render(
    <SWRConfig value={{ provider: () => new Map() }}>
      <AdminOperatorContext.Provider value={{ userId: 'admin', sessionId: 'session', email: 'admin@example.test' }}>
        <AdminEditProtection>
          <BuildingsAndMaterialsWorkspace tab={tab} filter={filter} ledgerBuildingId={ledgerBuildingId} />
        </AdminEditProtection>
      </AdminOperatorContext.Provider>
    </SWRConfig>,
  )
}

beforeEach(() => {
  mock.fetch.mockReset().mockImplementation(async (path: string, options?: RequestInit) => {
    if (options?.body) return { id: 'stock' }
    if (path.includes('photos')) return { photos: [] }
    if (path.includes('knowledge-ledger')) return path.includes('?id=') ? material : { items: [material] }
    return {
      buildings: [row, { ...row, id: 'second', name: '中心楼', location_lng: 116, location_lat: 39, leasable_area: null }],
      people: [{ name: '张经理', id: 'owner' }],
    }
  })
})

it('keeps health filters, browser history and reset in sync without clearing unrelated state', async () => {
  const base = '/admin?section=buildings-materials&tab=buildings&quarter=2026Q2'
  history.replaceState(null, '', base + '&filter=area#health')
  try {
    workspace('buildings', 'area')
    await screen.findByRole('button', { name: /中心楼/ })
    const search = screen.getByPlaceholderText(/楼宇名称、曾用名/)
    fireEvent.change(search, { target: { value: '中' } })
    fireEvent.click(screen.getByRole('button', { name: /缺坐标/ }))
    await screen.findByRole('button', { name: /中环大厦/ })
    expect(location.pathname + location.search + location.hash).toBe(base + '&filter=missing_coords#health')
    act(() => {
      history.replaceState(null, '', base + '&filter=missing_area#health')
      window.dispatchEvent(new PopStateEvent('popstate'))
    })
    expect(screen.getByRole('button', { name: /缺可租面积/ })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.queryByRole('button', { name: /中环大厦/ })).toBeNull()
    expect(search).toHaveValue('中')
    fireEvent.click(screen.getByRole('button', { name: '重置' }))
    await screen.findByRole('button', { name: /中环大厦/ })
    expect(location.pathname + location.search + location.hash).toBe(base + '#health')
    expect(search).toHaveValue('')
  } finally { history.replaceState(null, '', '/') }
})

it('counts only actionable additions, with the same search and eligibility rules as the pending list', async () => {
  const items = [{}, { ai_index_status: 'failed' }, { linked: false }, { status: 'archived' },
    { ai_enabled: false }, { original_location: 'local' }, { ai_index_status: 'indexed' },
    { ai_index_status: 'indexing' }, { status: 'pending' }].map((extra, index) => ({
      ...material, ...extra, id: String(index), original_name: '测试文件' + index + '.pdf',
    }))
  const read = mock.fetch.getMockImplementation()!
  mock.fetch.mockImplementation((url, init) => url.includes('knowledge-ledger') ? Promise.resolve({ items }) : read(url, init))
  workspace('library')
  const pending = await screen.findByRole('button', { name: /待入库\s*2/ })
  expect(screen.getAllByRole('button', { name: '加入知识库' })).toHaveLength(2)
  expect(screen.getByRole('button', { name: '重新入库' })).toBeEnabled()
  fireEvent.click(pending)
  expect(screen.getAllByRole('article')).toHaveLength(2)
  expect(screen.queryByRole('button', { name: '重新入库' })).toBeNull()
  fireEvent.change(screen.getByLabelText('查找资料'), { target: { value: '文件1' } })
  expect(pending).toHaveTextContent('待入库1')
  expect(screen.getByRole('button', { name: '加入知识库' })).toBeEnabled()
})

it('keeps a pending attachment update visible through Escape, backdrop and section changes', async () => {
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)
  const pending = Promise.withResolvers<void>()
  const read = mock.fetch.getMockImplementation()!
  mock.fetch.mockImplementation((url, init) => init?.body ? pending.promise : read(url, init))
  try {
    workspace('buildings')
    fireEvent.click(await screen.findByRole('button', { name: /中环大厦/ }))
    const dialog = await screen.findByRole('dialog')
    const drawer = within(dialog)
    fireEvent.click(drawer.getByRole('button', { name: '照片与附件' }))
    fireEvent.click(await drawer.findByRole('button', { name: '下架' }))
    const close = drawer.getByRole('button', { name: '关闭楼宇档案' })
    const basic = drawer.getByRole('button', { name: /基础信息/ })
    expect(close).toBeDisabled()
    expect(basic).toBeDisabled()
    fireEvent.keyDown(window, { key: 'Escape' })
    fireEvent.mouseDown(dialog.parentElement!)
    fireEvent.click(basic)
    expect(drawer.getByText('正在更新照片或附件…')).toBeVisible()
    await act(async () => pending.reject(new Error('附件下架未完成')))
    expect(await drawer.findByText('附件下架未完成')).toBeVisible()
    expect(close).toBeEnabled()
    expect(basic).toBeEnabled()
    fireEvent.click(close)
    expect(screen.queryByRole('dialog')).toBeNull()
  } finally { confirm.mockRestore() }
})

it('confirms media unpublishing, then updates the building and aggregate ledger in both directions', async () => {
  const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true)
  let current = material
  const read = mock.fetch.getMockImplementation()!
  mock.fetch.mockImplementation(async (url, init) => {
    if (!url.includes('knowledge-ledger')) return read(url, init)
    if (!init?.body) return { items: [current] }
    const { published } = JSON.parse(init.body)
    current = { ...material, status: published ? 'ready' : 'archived' }
    return { id: current.id }
  })
  try {
    render(<SWRConfig value={{ provider: () => new Map() }}>
      <AdminOperatorContext.Provider value={{ userId: 'admin', sessionId: 'session', email: 'admin@example.test' }}>
        <section aria-label="附件面板"><BuildingMedia id="stock" /></section>
        <KnowledgeLedger buildings={[]} />
      </AdminOperatorContext.Provider>
    </SWRConfig>)
    const media = within(screen.getByRole('region', { name: '附件面板' }))
    const remove = await media.findByRole('button', { name: '下架' })
    await screen.findByRole('button', { name: /待入库\s*1/ })
    fireEvent.click(remove)
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining(material.original_name))
    expect(mock.fetch.mock.calls.some(([, init]) => init?.body)).toBe(false)
    fireEvent.click(remove)
    await media.findByRole('button', { name: '上架' })
    expect(screen.getByRole('button', { name: /待入库\s*0/ })).toBeVisible()
    const publish = within(screen.getByRole('group', { name: '资料发布管理' })).getByRole('button', { name: '上架' })
    fireEvent.click(publish)
    await media.findByRole('button', { name: '下架' })
    expect(screen.getByRole('button', { name: /待入库\s*1/ })).toBeVisible()
    expect(mock.fetch.mock.calls.filter(([, init]) => init?.body).map(([, init]) => JSON.parse(init.body))).toEqual([
      { action: 'publish', id: 'doc', revision: '21', published: false },
      { action: 'publish', id: 'doc', revision: '21', published: true },
    ])
  } finally { confirm.mockRestore() }
})

it('drills into the health gaps via status filter strip and saves the geocoded fields from the create wizard', async () => {
  workspace('buildings', 'missing_area')
  expect(await screen.findByRole('button', { name: /中心楼/ })).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: /中环大厦/ })).toBeNull()

  const statusGroup = screen.getByRole('group', { name: '档案状态筛选' })
  fireEvent.click(within(statusGroup).getByRole('button', { name: /缺坐标/ }))
  expect(await screen.findByRole('button', { name: /中环大厦/ })).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: /中心楼/ })).toBeNull()

  fireEvent.click(screen.getByRole('button', { name: /新增在跟楼宇/ }))
  const modal = within(await screen.findByRole('dialog'))
  fireEvent.change(modal.getByLabelText('楼宇名称'), { target: { value: '测试一号楼' } })
  fireEvent.change(modal.getByLabelText('曾用名或简称'), { target: { value: '原名、简称' } })
  fireEvent.change(modal.getByLabelText('商圈'), { target: { value: 'CBD' } })
  fireEvent.change(modal.getByLabelText('填报负责人'), { target: { value: 'owner' } })
  fireEvent.change(modal.getByLabelText('经度'), { target: { value: '116.4' } })
  fireEvent.change(modal.getByLabelText('纬度'), { target: { value: '39.9' } })
  fireEvent.click(modal.getByRole('button', { name: '保存并进入档案' }))
  await waitFor(() => expect(mock.fetch).toHaveBeenCalledWith('/api/admin/buildings', expect.objectContaining({ method: 'POST' })))
  const request = mock.fetch.mock.calls.find(([, init]) => init?.body)?.[1]
  expect(JSON.parse(request.body)).toMatchObject({
    name: '测试一号楼',
    former_names: ['原名', '简称'],
    location_lng: 116.4,
    location_lat: 39.9,
    assignee_id: 'owner',
  })
})

it('opens the building detail drawer on demand and preserves edits across drawer section switches', async () => {
  workspace('buildings')
  expect(await screen.findByRole('button', { name: /中环大厦/ })).toBeVisible()
  expect(screen.queryByRole('dialog')).toBeNull()

  fireEvent.click(screen.getByRole('button', { name: /中环大厦/ }))
  const drawer = within(await screen.findByRole('dialog'))
  expect(drawer.getByRole('heading', { name: '中环大厦' })).toBeVisible()

  fireEvent.change(drawer.getByLabelText('业主'), { target: { value: '测试业主集团' } })
  fireEvent.click(drawer.getByRole('button', { name: /地址与硬件/ }))
  expect(drawer.getByLabelText('详细地址')).toBeVisible()
  fireEvent.click(drawer.getByRole('button', { name: '保存档案' }))

  await waitFor(() => expect(mock.fetch).toHaveBeenCalledWith('/api/admin/buildings', expect.objectContaining({ method: 'PATCH' })))
  const request = mock.fetch.mock.calls.find(([, init]) => init?.method === 'PATCH')?.[1]
  expect(JSON.parse(request.body)).toMatchObject({ id: 'stock', owner: '测试业主集团' })
})

it('paginates large directories and supports grouping by submarket', async () => {
  mock.fetch.mockImplementation(async (path: string) => {
    if (path.includes('photos')) return { photos: [] }
    if (path.includes('knowledge-ledger')) return { items: [] }
    const buildings = Array.from({ length: 30 }, (_, index) => ({
      ...row,
      id: `b-${index + 1}`,
      name: `测试写字楼 ${index + 1} 号`,
      submarket: index < 15 ? 'CBD' : '金融街',
      location_lng: 116.4,
      location_lat: 39.9,
    }))
    return { buildings, people: [] }
  })

  workspace('buildings')
  expect(await screen.findByRole('button', { name: /测试写字楼 1 号/ })).toBeVisible()
  expect(screen.queryByRole('button', { name: /测试写字楼 26 号/ })).toBeNull()

  fireEvent.click(screen.getByRole('button', { name: /下一页/ }))
  expect(await screen.findByRole('button', { name: /测试写字楼 26 号/ })).toBeVisible()
  expect(screen.queryByRole('button', { name: /测试写字楼 1 号/ })).toBeNull()

  fireEvent.click(screen.getByRole('button', { name: /按商圈/ }))
  expect(screen.getByRole('button', { name: /CBD.*15 栋/ })).toBeVisible()
  expect(screen.getByRole('button', { name: /金融街.*15 栋/ })).toBeVisible()
})

it('retains PDF identity when editing the linked Markdown and switching scope', async () => {
  workspace('library')
  fireEvent.click(await screen.findByText('查看与编辑'))
  const modal = within(await screen.findByRole('dialog'))
  fireEvent.change(modal.getByDisplayValue('原文'), { target: { value: '更新正文' } })
  fireEvent.click(modal.getByText('保存 Markdown'))
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  fireEvent.change(screen.getByLabelText('招商手册.pdf可见范围'), { target: { value: 'all' } })
  await waitFor(() => expect(mock.fetch.mock.calls.filter(([, init]) => init?.body)).toHaveLength(2))
  expect(mock.fetch.mock.calls.filter(([, init]) => init?.body).map(([, init]) => JSON.parse(init.body))).toEqual([
    { action: 'markdown', id: 'doc', revision: '21', filename: '招商手册.md', content: '更新正文' },
    { action: 'access', id: 'doc', revision: '21', ai_visibility: 'all' },
  ])
})

it('opens the material ledger with the exact building ID and a clearable filter', async () => {
  const archive = workspace('buildings')
  fireEvent.click(await screen.findByRole('button', { name: /中环大厦/ }))
  const link = await screen.findByRole('link', { name: /查看本楼资料与招商附件台账 →/ })
  expect(link).toHaveAttribute('href', '/admin?section=buildings-materials&tab=library&building_id=stock')
  const scope = new URL(link.getAttribute('href')!, window.location.origin).searchParams.get('building_id')
  archive.unmount()

  const read = mock.fetch.getMockImplementation()!
  mock.fetch.mockImplementation((url, init) =>
    url.startsWith('/api/admin/knowledge-ledger?building_id=')
      ? Promise.resolve({ items: [material, { ...material, id: 'other', building_id: 'second', original_name: '同名楼的招商文件.pdf' }] })
      : read(url, init),
  )
  workspace('library', null, scope)
  expect(await screen.findByText('招商手册.pdf')).toBeVisible()
  expect(mock.fetch).toHaveBeenCalledWith('/api/admin/knowledge-ledger?building_id=stock')
  expect(screen.getByText('当前楼宇 · 中环大厦')).toBeVisible()
  expect(screen.queryByText('同名楼的招商文件.pdf')).toBeNull()
  expect(screen.getByRole('link', { name: /清除楼宇筛选/ })).toHaveAttribute('href', '/admin?section=buildings-materials&tab=library')
})

it('separates original viewing from publication changes and confirms unpublishing', async () => {
  const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true)
  try {
    workspace('library')
    const viewing = within(await screen.findByRole('group', { name: '查看原件' }))
    expect(viewing.getByRole('button', { name: '预览' })).toBeEnabled()
    expect(viewing.getByRole('button', { name: '下载' })).toBeEnabled()
    expect(viewing.queryByRole('button', { name: '下架' })).toBeNull()
    const publication = within(screen.getByRole('group', { name: '资料发布管理' }))
    expect(publication.queryByRole('button', { name: '下载' })).toBeNull()
    const unpublish = publication.getByRole('button', { name: '下架' })
    fireEvent.click(unpublish)
    expect(mock.fetch.mock.calls.some(([, init]) => init?.body)).toBe(false)
    fireEvent.click(unpublish)
    await waitFor(() =>
      expect(mock.fetch.mock.calls.filter(([, init]) => init?.body).map(([, init]) => JSON.parse(init.body))).toEqual([
        { action: 'publish', id: 'doc', revision: '21', published: false },
      ]),
    )
  } finally {
    confirm.mockRestore()
  }
})

function deferRead(path: string) {
  let finish!: (data: unknown) => void
  const pending = new Promise(resolve => {
    finish = resolve
  })
  const read = mock.fetch.getMockImplementation()!
  mock.fetch.mockImplementation((url: string, init?: RequestInit) => (url === path ? pending : read(url, init)))
  return finish
}

function typeSearch(input: HTMLInputElement, value: string, caret: number) {
  fireEvent.change(input, { target: { value, selectionStart: caret, selectionEnd: caret } })
  expect(input).toHaveValue(value)
  expect(input).toHaveFocus()
  expect(input.selectionStart).toBe(caret)
}

it('preserves building search focus and caret as the directory loads and matches change', async () => {
  const finish = deferRead('/api/admin/buildings')
  workspace('buildings')
  const input = screen.getByRole<HTMLInputElement>('searchbox', { name: '检索楼宇' })
  input.focus()
  typeSearch(input, '环大', 1)
  expect(screen.getByText('正在读取楼宇…')).toBeVisible()

  await act(async () =>
    finish({
      buildings: [row, { ...row, id: 'second', name: '中心楼' }],
      people: [],
    }),
  )
  expect(await screen.findByRole('button', { name: /中环大厦/ })).toBeVisible()
  expect(screen.queryByRole('button', { name: /中心楼/ })).toBeNull()
  expect(screen.getByRole('searchbox', { name: '检索楼宇' })).toBe(input)
  expect(input).toHaveFocus()
  expect(input.selectionStart).toBe(1)

  typeSearch(input, '环在大', 2)
  expect(screen.getByText('没有符合条件的楼宇')).toBeVisible()
  typeSearch(input, '环大', 1)
  expect(screen.getByRole('button', { name: /中环大厦/ })).toBeVisible()
})

it('preserves material search focus and caret as the ledger loads and matches change', async () => {
  const finish = deferRead('/api/admin/knowledge-ledger')
  workspace('library')
  const input = screen.getByRole<HTMLInputElement>('searchbox', { name: '查找资料' })
  input.focus()
  typeSearch(input, '手册', 1)
  expect(screen.getByText('正在读取资料…')).toBeVisible()

  await act(async () =>
    finish({
      items: [material, { ...material, id: 'doc-2', original_name: '租赁指南.pdf', markdown_filename: '租赁指南.md' }],
    }),
  )
  expect(await screen.findByText('招商手册.pdf')).toBeVisible()
  expect(screen.queryByText('租赁指南.pdf')).toBeNull()
  expect(screen.getByRole('searchbox', { name: '查找资料' })).toBe(input)
  expect(input).toHaveFocus()
  expect(input.selectionStart).toBe(1)

  typeSearch(input, '手快册', 2)
  expect(screen.getByText('没有符合条件的资料')).toBeVisible()
  typeSearch(input, '手册', 1)
  expect(screen.getByText('招商手册.pdf')).toBeVisible()
})

it('treats quarterly-exempt buildings as non-reporting without flagging missing quarterly area', async () => {
  mock.fetch.mockImplementation(async (path: string, options?: RequestInit) => {
    if (options?.body) return { id: 'exempt-1' }
    if (path.includes('photos')) return { photos: [] }
    if (path.includes('knowledge-ledger')) return { items: [] }
    return {
      buildings: [
        {
          ...row,
          id: 'exempt-1',
          name: '四季慧谷数字产业园',
          latest_report_quarter: null,
          grade: 'BP',
          submarket: '四季青',
          leasable_area: 2400,
          total_area: null,
          location_lng: 116.27,
          location_lat: 39.94,
          quarterly_reporting_enabled: false,
        },
        {
          ...row,
          id: 'normal-missing',
          name: '待补面积楼',
          leasable_area: null,
          location_lng: 116.4,
          location_lat: 39.9,
          total_area: null,
          quarterly_reporting_enabled: true,
        },
      ],
      people: [{ name: '张经理', id: 'owner' }],
    }
  })

  workspace('buildings', 'missing_area')
  expect(await screen.findByRole('button', { name: /待补面积楼/ })).toBeVisible()
  expect(screen.queryByRole('button', { name: /四季慧谷数字产业园/ })).toBeNull()

  const statusGroup = screen.getByRole('group', { name: '档案状态筛选' })
  fireEvent.click(within(statusGroup).getByRole('button', { name: /全部在跟/ }))
  fireEvent.click(await screen.findByRole('button', { name: /四季慧谷数字产业园/ }))
  const drawer = within(await screen.findByRole('dialog'))
  expect(drawer.queryByText('尚未填报')).toBeNull()
  expect(drawer.getByText('不参与季度填报')).toBeVisible()
  expect(drawer.getByLabelText('填报负责人')).toBeDisabled()
})

it('renders the data enrichment dashboard, triggers AI staging, and accepts pending candidates', async () => {
  mock.fetch.mockImplementation(async (path: string, options?: RequestInit) => {
    if (path.includes('/enrichment') && options?.method === 'POST') {
      return { building_id: 'stock', staged_fields: ['building_height'], count: 1 }
    }
    if (path.includes('/enrichment') && options?.method === 'PATCH') {
      return { building_id: 'stock', action: 'accept', fields: ['building_height'], count: 1 }
    }
    if (path.includes('photos')) return { photos: [] }
    if (path.includes('knowledge-ledger')) return { items: [] }
    return {
      buildings: [
        {
          ...row,
          building_height: null,
          photo_count: 1,
          material_count: 1,
          field_provenance: {
            building_height: {
              source_kind: 'manual',
              pending_value: '168',
              pending_generated_at: '2026-12-25T07:00:00.000001Z',
              pending_source_kind: 'brochure_extract',
              pending_source_label: '中环大厦楼书.md',
              pending_evidence: '建筑总高 168 米',
              pending_confidence: 'high',
            },
            parking_total: {
              source_kind: 'ai_legacy',
              source_note: '历史 AI 批量补齐',
            },
          },
        },
      ],
      people: [{ name: '张经理', id: 'owner' }],
    }
  })

  workspace('data-enrichment')
  expect(await screen.findByText('综合数据完整度')).toBeVisible()
  expect(screen.getByRole('button', { name: /AI 待核验队列/ })).toBeVisible()

  // Switch to pending review queue and accept the staged candidate
  fireEvent.click(screen.getByRole('button', { name: /AI 待核验队列/ }))
  expect(await screen.findByText('中环大厦楼书.md', { exact: false })).toBeVisible()
  const valueInput = screen.getByLabelText('中环大厦 建筑高度 待采纳值')
  expect(valueInput).toHaveValue(168)
  fireEvent.click(screen.getByRole('button', { name: /^采纳$/ }))

  await waitFor(() =>
    expect(mock.fetch).toHaveBeenCalledWith(
      '/api/admin/buildings/enrichment',
      expect.objectContaining({
        method: 'PATCH',
        body: JSON.stringify({
          action: 'accept', building_id: 'stock', fields: ['building_height'],
          expected_versions: { building_height: { pending_value: '168', pending_generated_at: '2026-12-25T07:00:00.000001Z' } },
        }),
      }),
    ),
  )
})

it('preserves enrichment dashboard search focus and caret as matches and empty results change', async () => {
  workspace('data-enrichment')
  const input = await screen.findByRole<HTMLInputElement>('searchbox', { name: '检索数据建设楼宇' })
  input.focus()
  typeSearch(input, '环大', 1)
  expect(await screen.findByRole('button', { name: /中环大厦.*CBD/ })).toBeVisible()
  expect(screen.queryByRole('button', { name: /中心楼.*CBD/ })).toBeNull()
  expect(screen.getByRole('searchbox', { name: '检索数据建设楼宇' })).toBe(input)
  expect(input).toHaveFocus()
  expect(input.selectionStart).toBe(1)

  typeSearch(input, '环在大', 2)
  expect(screen.getByText('当前筛选条件下没有楼宇记录')).toBeVisible()
  expect(input).toHaveFocus()
  expect(input.selectionStart).toBe(2)

  typeSearch(input, '环大', 1)
  expect(await screen.findByRole('button', { name: /中环大厦.*CBD/ })).toBeVisible()
  expect(input).toHaveFocus()
  expect(input.selectionStart).toBe(1)
})

it.each([true,false])('keeps failed edits and reports a committed rename independently of refresh (%s)', async refresh=>{
  const old={...row,name:'远洋锐中心',former_names:['丽泽远洋锐中心','锐中心']}
  const name='平安中心C座'
  const updated={...old,name,former_names:[...old.former_names,old.name],revision:'11'}
  let saves=0
  mock.fetch.mockImplementation(async(path:string,options?:RequestInit)=>{
    if(options?.method==='PATCH'){
      expect(JSON.parse(String(options.body)).former_names).toEqual(['丽泽远洋锐中心','锐中心','远洋锐中心'])
      if(++saves===1) throw new Error('名称「平安中心C座」已是其他楼宇的现名，请核对后重试。')
      return {...updated,renamed_from:old.name,auto_added_former_name:true}
    }
    if(saves===2&&!refresh)throw new Error('offline')
    return {buildings:[saves===2?updated:old],people:[]}
  })
  workspace('buildings')
  fireEvent.click(await screen.findByRole('button',{name:/远洋锐中心/}))
  const drawer=within(await screen.findByRole('dialog'))
  const input=drawer.getByLabelText('楼宇名称')
  fireEvent.change(input,{target:{value:name}})
  fireEvent.change(drawer.getByLabelText('曾用名或简称'),{target:{value:'丽泽远洋锐中心、锐中心、 远洋锐中心、锐中心、平安中心c座'}})
  expect(drawer.getByText(/将自动加入曾用名/)).toBeVisible()
  const save=drawer.getByRole('button',{name:'保存档案'})
  fireEvent.click(save)
  expect(await drawer.findByText(/已是其他楼宇的现名/)).toBeVisible()
  expect(input).toHaveValue(name)
  await waitFor(()=>expect(save).toBeEnabled())
  fireEvent.click(save)
  await waitFor(()=>expect(saves).toBe(2))
  const status=await drawer.findByText(/楼宇已更名为「平安中心C座」，原名称「远洋锐中心」已自动保留为曾用名。/)
  expect(status.textContent?.includes('目录刷新失败')).toBe(!refresh)
  expect(saves).toBe(2)
})

it('searches the renamed directory by every former and current name',async()=>{
  const project={...row,name:'平安中心C座',former_names:['丽泽远洋锐中心','锐中心','远洋锐中心']}
  mock.fetch.mockResolvedValue({buildings:[project],people:[]})
  workspace('buildings')
  const search=await screen.findByRole('searchbox',{name:'检索楼宇'})
  for(const value of [project.name,...project.former_names]){
    fireEvent.change(search,{target:{value}})
    expect(await screen.findByRole('button',{name:/平安中心C座/})).toBeVisible()
  }
})

it('does not claim automatic retention when a name was already present or a save did not rename', () => {
  const prior = { id: 'test', name: '新楼', renamed_from: '旧楼', former_names: ['旧楼'], auto_added_former_name: false }
  expect(buildingReceipt(prior)).toBe('楼宇已更名为「新楼」，原名称「旧楼」已在曾用名中。')
  expect(buildingReceipt({ ...prior, renamed_from: null })).toBe('档案已保存')
  expect(buildingReceipt({ ...prior, former_names: [] })).toBe('楼宇已更名为「新楼」。')
})

it('打开知识台账不读私稿，编辑时恢复关联原件的十万字 Markdown 和版本', async () => {
  const ws = formHarness()
  const body = ('楼宇资料正文\n').repeat(14285).padEnd(100000, '甲')
  try {
    ws.seed(formDraft('knowledge', material.id, 'edit'), {
      content: body, filename: material.markdown_filename, building_id: material.building_id,
      base: material.revision, bodySlot: '', originalSlot: '', originals: [],
    })
    const page = workspace('library')
    const edit = await screen.findByText('查看与编辑')
    expect(ws.actions).toHaveLength(0)
    fireEvent.click(edit)
    fireEvent.click(await screen.findByRole('button', { name: '继续编辑' }))
    expect((await screen.findByDisplayValue(body, { normalizer: text => text })).tagName).toBe('TEXTAREA')
    expect(mock.fetch.mock.calls.filter(([, options]) => !!options?.body)).toHaveLength(0)
    page.unmount()
  } finally { ws.restore() }
})


it('楼宇实景照片按楼宇编号找回，未点击继续上传不写入正式照片库', async () => {
  const ws = formHarness()
  try {
    const { draftOriginal, sourceMetadata } = await import('@/src/hooks/useFileFormDraft')
    const { draftStore } = await import('@/src/lib/drafts/localStore')
    const photo = new File(['test-photo'], '楼宇实景.png', { type: 'image/png' })
    const original = draftOriginal(photo)
    vi.spyOn(draftStore, 'original').mockImplementation(async (_owner, slot) => slot === original.slot ? photo : undefined)
    ws.seed(formDraft('buildingMedia', 'stock'), { buildingId: 'stock', originals: [sourceMetadata(original)] })
    const view = render(<SWRConfig value={{ provider: () => new Map() }}><BuildingMedia id="stock" /></SWRConfig>)
    const resume = await screen.findByRole('button', { name: '找回未上传照片' })
    expect(ws.actions).toEqual([])
    fireEvent.click(resume)
    fireEvent.click(await screen.findByRole('button', { name: '继续编辑' }))
    expect(await screen.findByText('楼宇实景.png')).toBeVisible()
    await waitFor(() => expect(screen.getByRole('button', { name: '继续上传照片' })).toBeEnabled())
    expect(mock.fetch.mock.calls.some(([, options]) => options?.method === 'POST')).toBe(false)
    view.unmount()
  } finally { ws.restore() }
})

it('expands every group explicitly when there are more than six markets', async () => {
  mock.fetch.mockResolvedValue({ buildings: Array.from({ length: 8 }, (_, i) => ({
    ...row, id: String(i), submarket: '商圈' + i, name: '测试项目' + i,
  })), people: [] })
  workspace('buildings')
  fireEvent.click(await screen.findByRole('button', { name: /按商圈/ }))
  expect(screen.queryByRole('button', { name: /测试项目7/ })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: '展开全部商圈' }))
  expect(screen.getByRole('button', { name: /测试项目7/ })).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: '收起全部商圈' }))
  expect(screen.queryByRole('button', { name: /测试项目0/ })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: '展开全部商圈' }))
  expect(screen.getAllByRole('button', { name: /测试项目/ })).toHaveLength(8)
})

it('opens hidden invalid sections and focuses the named coordinate before sending any edits', async () => {
  workspace('buildings')
  fireEvent.click(await screen.findByRole('button', { name: /中心楼/ }))
  const drawer = within(await screen.findByRole('dialog'))
  fireEvent.click(drawer.getByRole('button', { name: /地址与硬件/ }))
  const lng = drawer.getByLabelText('经度')
  fireEvent.change(lng, { target: { value: '0.00000001' } })
  fireEvent.click(drawer.getByRole('button', { name: /基础信息/ }))
  fireEvent.click(drawer.getByRole('button', { name: '保存档案' }))
  await waitFor(() => expect(lng).toHaveFocus())
  expect(lng).toHaveAttribute('aria-invalid', 'true')
  expect(drawer.getByRole('alert')).toHaveTextContent(/经度/)
  expect(mock.fetch.mock.calls.some(([, init]) => init?.method === 'PATCH')).toBe(false)
  fireEvent.change(lng, { target: { value: '116.5' } })
  fireEvent.change(drawer.getByLabelText('纬度'), { target: { value: '0' } })
  fireEvent.click(drawer.getByRole('button', { name: '保存档案' }))
  expect(drawer.getByLabelText('纬度')).toHaveFocus()
  expect(drawer.getByRole('alert')).toHaveTextContent(/纬度/)
  fireEvent.change(drawer.getByLabelText('纬度'), { target: { value: '39.8' } })
  fireEvent.click(drawer.getByRole('button', { name: /基础信息/ }))
  fireEvent.change(drawer.getByLabelText('楼宇名称'), { target: { value: '' } })
  fireEvent.click(drawer.getByRole('button', { name: /地址与硬件/ }))
  fireEvent.click(drawer.getByRole('button', { name: '保存档案' }))
  await waitFor(() => expect(drawer.getByLabelText('楼宇名称')).toHaveFocus())
  expect(drawer.getByLabelText('楼宇名称')).toHaveAttribute('aria-invalid', 'true')
  expect(mock.fetch.mock.calls.some(([, init]) => init?.method === 'PATCH')).toBe(false)
})

const suggestionStamp = '2026-12-25T07:00:00.123456Z'
const suggestions = {
  owner: { pending_value: '建议业主', pending_generated_at: suggestionStamp },
  developer: { pending_value: '建议开发商', pending_generated_at: suggestionStamp },
  building_height: { pending_value: '168', pending_generated_at: suggestionStamp },
}
const pendingRow: Building = {
  ...row, grade: 'A', brochure_revision: '4', project_type: 'stock', field_provenance: suggestions,
  assignee: null, address: null, city: null, former_names: null,
}

it('keeps manual changes safe from AI generation and review in the drawer', async () => {
  mock.fetch.mockResolvedValue({ buildings: [pendingRow], people: [] })
  workspace('buildings')
  fireEvent.click(await screen.findByRole('button', { name: /中环大厦/ }))
  const drawer = within(await screen.findByRole('dialog'))
  const owner = drawer.getByLabelText('业主')
  fireEvent.change(owner, { target: { value: '手工修改' } })
  expect(drawer.getByRole('button', { name: /AI 补齐缺口/ })).toBeDisabled()
  expect(drawer.getAllByRole('button', { name: '采纳' }).every(el => el.hasAttribute('disabled'))).toBe(true)
  expect(drawer.getAllByRole('button', { name: '驳回' }).every(el => el.hasAttribute('disabled'))).toBe(true)
  expect(owner).toHaveValue('手工修改')
  expect(mock.fetch.mock.calls.some(([, init]) => init?.method)).toBe(false)
})

it('batch review keeps cleared suggestions pending, edited values explicit, and reports the server count', async () => {
  mock.fetch.mockImplementation(async (_path: string, init?: RequestInit) =>
    init?.method === 'PATCH'
      ? { building_id: 'stock', action: 'accept', fields: ['developer', 'building_height'], count: 2 }
      : { buildings: [pendingRow], people: [] })
  workspace('data-enrichment')
  fireEvent.click(await screen.findByRole('button', { name: /AI 待核验队列/ }))
  fireEvent.change(screen.getByLabelText('中环大厦 业主方 待采纳值'), { target: { value: '   ' } })
  fireEvent.change(screen.getByLabelText('中环大厦 开发商 待采纳值'), { target: { value: '人工核定' } })
  fireEvent.click(screen.getByRole('button', { name: '整栋一键采纳' }))
  await waitFor(() => expect(mock.fetch.mock.calls.some(([, init]) => init?.method === 'PATCH')).toBe(true))
  const request = mock.fetch.mock.calls.find(([, init]) => init?.method === 'PATCH')?.[1]
  expect(JSON.parse(request.body)).toMatchObject({
    action: 'accept', building_id: 'stock', expected_versions: suggestions,
    overrides: { owner: '', developer: '人工核定' },
  })
  expect((await screen.findByRole('status')).textContent).toMatch(/采纳.*2 项/)
  expect(screen.getByLabelText('中环大厦 业主方 待采纳值')).toHaveValue('   ')
})

it('keeps the original edit revision and values if a late AI refresh changes the directory', async () => {
  const form = (building: Building) => (
    <AdminEditProtection>
      <BuildingDetailDrawer building={building} people={[{ id:'second', name:'替换负责人' }]} onClose={vi.fn()} onDirtyChange={vi.fn()} onSave={vi.fn()} />
    </AdminEditProtection>
  )
  const initial = { ...pendingRow, assignment_version: '17' }
  const { rerender } = render(form(initial))
  fireEvent.change(screen.getByLabelText('业主'), { target: { value: '未保存业主' } })
  fireEvent.change(screen.getByLabelText('填报负责人'), { target: { value: 'second' } })
  rerender(form({ ...initial, assignment_version: '18', revision: '11', brochure_revision: '5', owner: '另一管理员', field_provenance: {} }))
  expect(screen.getByLabelText('业主')).toHaveValue('未保存业主')
  mock.fetch.mockRejectedValueOnce(new Error('记录已变化'))
  fireEvent.click(screen.getByRole('button', { name: '保存档案' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('记录已变化')
  expect(JSON.parse(mock.fetch.mock.calls[0][1].body)).toMatchObject({
    revision: '10', brochure_revision: '4', owner: '未保存业主', assignment_version: '17', assignee_id: 'second',
  })
  expect(screen.getByLabelText('业主')).toHaveValue('未保存业主')
})

it('locks manual inputs during generation, reviews the displayed version and prevents a cleared batch', async () => {
  let resolve!: (result: object) => void
  mock.fetch.mockImplementation(async (_path: string, init?: RequestInit) => {
    if (init?.method === 'POST') return new Promise(done => { resolve = done })
    if (init?.method === 'PATCH') return { building_id: 'stock', action: 'accept', fields: ['developer'], count: 1 }
    return { buildings: [pendingRow], people: [] }
  })
  workspace('data-enrichment')
  fireEvent.click(await screen.findByRole('button', { name: /AI 待核验队列/ }))
  fireEvent.click(screen.getByRole('button', { name: '查看完整档案' }))
  const drawer = within(await screen.findByRole('dialog'))
  fireEvent.click(drawer.getByRole('button', { name: /AI 补齐缺口/ }))
  expect(drawer.getByLabelText('业主')).toBeDisabled()
  expect(drawer.getByRole('button', { name: '关闭楼宇档案' })).toBeDisabled()
  await act(async () => { resolve({ building_id: 'stock', count: 0 }) })
  await waitFor(() => expect(drawer.getByLabelText('业主')).toBeEnabled())
  fireEvent.click(drawer.getAllByRole('button', { name: '采纳' })[0])
  expect(await drawer.findByText(/已采纳 1 项/)).toBeVisible()
  const patch = mock.fetch.mock.calls.find(([, init]) => init?.method === 'PATCH')?.[1]
  expect(JSON.parse(patch.body)).toMatchObject({ action: 'accept', fields: ['developer'], expected_versions: { developer: suggestions.developer } })
  await waitFor(() => expect(drawer.getByRole('button', { name: '关闭楼宇档案' })).toBeEnabled())
  fireEvent.click(drawer.getByRole('button', { name: '关闭楼宇档案' }))
  for (const field of screen.getAllByLabelText(/待采纳值/)) fireEvent.change(field, { target: { value: '' } })
  expect(screen.getByRole('button', { name: '整栋一键采纳' })).toBeDisabled()
  expect(mock.fetch.mock.calls.filter(([, init]) => init?.method === 'PATCH')).toHaveLength(1)
})

it('does not transfer edits or explicit clears to a replacement suggestion', async () => {
  const fresh = {
    ...suggestions,
    owner: { ...suggestions.owner, pending_generated_at: '2026-12-26T05:39:02.345678Z' },
    developer: { ...suggestions.developer, pending_value: '新开发商' },
  }
  const queue = (field_provenance: Building['field_provenance']) => (
    <DataEnrichmentDashboard buildings={[{ ...pendingRow, field_provenance }]} people={[]} onMutate={vi.fn()} />
  )
  const { rerender } = render(queue(suggestions))
  fireEvent.click(screen.getByRole('button', { name: /AI 待核验队列/ }))
  const owner = () => screen.getByLabelText('中环大厦 业主方 待采纳值')
  const developer = () => screen.getByLabelText('中环大厦 开发商 待采纳值')
  fireEvent.change(owner(), { target: { value: '' } })
  fireEvent.change(developer(), { target: { value: '手工编辑' } })
  mock.fetch.mockRejectedValueOnce(new Error('建议已变化'))
  fireEvent.click(screen.getByRole('button', { name: '整栋一键采纳' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('建议已变化')
  expect(owner()).toHaveValue('')
  expect(developer()).toHaveValue('手工编辑')
  rerender(queue(fresh))
  expect(owner()).toHaveValue(suggestions.owner.pending_value)
  expect(developer()).toHaveValue(fresh.developer.pending_value)
  mock.fetch.mockResolvedValueOnce({ fields: Object.keys(fresh), count: 3 })
  fireEvent.click(screen.getByRole('button', { name: '整栋一键采纳' }))
  expect(await screen.findByRole('status')).toHaveTextContent('3 项')
  const body = JSON.parse(mock.fetch.mock.calls[1][1].body)
  expect(body.expected_versions).toEqual(fresh)
  expect(body).not.toHaveProperty('overrides')
})

it('楼宇待核验草稿只恢复同一建议，部分采纳后保留手工清空项', async () => {
  const ws = formHarness()
  const open = () => {
    const view = render(<DataEnrichmentDashboard buildings={[pendingRow]} people={[]} onMutate={vi.fn()} />)
    fireEvent.click(screen.getByRole('button', { name: /AI 待核验队列/ }))
    return view
  }
  const owner = () => screen.getByLabelText('中环大厦 业主方 待采纳值')
  const developer = () => screen.getByLabelText('中环大厦 开发商 待采纳值')
  try {
    const first = open()
    expect(ws.actions).toHaveLength(0)
    fireEvent.focus(owner())
    fireEvent.change(owner(), { target: { value: '' } })
    fireEvent.change(developer(), { target: { value: '人工核对开发商' } })
    await waitFor(() => expect(ws.first()?.data.form).toMatchObject({
      changes: expect.arrayContaining([expect.objectContaining({ field: 'developer', value: '人工核对开发商' })]),
    }), { timeout: 4000 })
    first.unmount()
    const second = open()
    fireEvent.focus(owner())
    fireEvent.click(await screen.findByRole('button', { name: '继续编辑' }))
    await waitFor(() => expect(developer()).toHaveValue('人工核对开发商'))
    expect(owner()).toHaveValue('')
    expect(mock.fetch).not.toHaveBeenCalled()
    mock.fetch.mockResolvedValueOnce({ building_id: 'stock', action: 'accept', fields: ['developer', 'building_height'], count: 2 })
    fireEvent.click(screen.getByRole('button', { name: '整栋一键采纳' }))
    await waitFor(() => expect(ws.first()?.data.form).toMatchObject({
      changes: [{ field: 'owner', value: '' }],
    }), { timeout: 4000 })
    expect(ws.first().status).toBe('active')
    expect(mock.fetch).toHaveBeenCalledTimes(1)
    second.unmount()
  } finally { ws.restore() }
})

it('新生成的待核验建议不加载相同楼宇的旧版人工值', async () => {
  const ws = formHarness()
  try {
    const original = ws.seed(formDraft('buildingReview', pendingRow.id), {
      changes: [{ field: 'owner', candidate: JSON.stringify([pendingRow.id, 'owner', '旧版', suggestions.owner.pending_value]), value: '旧版核对值' }],
    })
    const view = render(<DataEnrichmentDashboard buildings={[pendingRow]} people={[]} onMutate={vi.fn()} />)
    fireEvent.click(screen.getByRole('button', { name: /AI 待核验队列/ }))
    const input = screen.getByLabelText('中环大厦 业主方 待采纳值')
    fireEvent.focus(input)
    fireEvent.click(await screen.findByRole('button', { name: '继续编辑' }))
    expect(await screen.findByText(/无法恢复这份草稿/)).toBeVisible()
    expect(input).toHaveValue(suggestions.owner.pending_value)
    expect(ws.first()).toEqual(original)
    expect(mock.fetch).not.toHaveBeenCalled()
    view.unmount()
  } finally { ws.restore() }
})

it.each([
  [null, '尚未填报'],
  ['2026Q3', '季度面积待补'],
] as const)('keeps a valid profile out of area gaps for latest report %s', async (period, label) => {
  const building = { ...row, name: '测试商务楼', project_type: 'stock', quarterly_reporting_enabled: true,
    location_lng: 116.4, location_lat: 39.9, leasable_area: 12000, gfa_total: 16000,
    latest_report_quarter: period, total_area: null }
  mock.fetch.mockResolvedValue({ buildings: [building], people: [], photos: [], items: [] })
  workspace('buildings')
  expect(await screen.findByText(label)).toBeVisible()
  expect(screen.getByRole('button', { name: /缺可租面积\s*0/ })).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: /测试商务楼/ }))
  const drawer = within(await screen.findByRole('dialog'))
  expect(drawer.getByText(label)).toBeVisible()
  expect(drawer.queryByText(/缺可租面积|最近一期总面积缺失/)).toBeNull()
  const link = drawer.queryByRole('link', { name: /前往填报管理/ })
  if (period) {
    expect(link).toHaveAttribute('href', '/admin?section=submissions&tab=overview&q=' + encodeURIComponent(building.name) + '&quarter=' + period)
  } else expect(link).toBeNull()
})
