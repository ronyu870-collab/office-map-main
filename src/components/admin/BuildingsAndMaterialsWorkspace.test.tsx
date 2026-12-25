import { buildingReceipt } from './buildings/identity'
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
      buildings: [row, { ...row, id: 'second', name: '中心楼', location_lng: 116, location_lat: 39, total_area: null }],
      people: [{ name: '张经理', id: 'owner' }],
    }
  })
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
        body: JSON.stringify({ action: 'accept', building_id: 'stock', fields: ['building_height'] }),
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

it('deactivates a building into the inactive filter and allows reactivating it', async () => {
  let isActive = true
  const target = { ...row, id: 'jiajie-1', name: '嘉捷科技园', revision: '9', is_active: true }
  mock.fetch.mockImplementation(async (path: string, init?: RequestInit) => {
    if (path === '/api/admin/buildings' && init?.method === 'PATCH') {
      const body = JSON.parse(String(init.body))
      isActive = body.action === 'reactivate'
      return { id: target.id, name: target.name, is_active: isActive, revision: isActive ? '11' : '10' }
    }
    if (path.includes('photos')) return { photos: [] }
    return {
      buildings: [{ ...target, is_active: isActive, revision: isActive ? '11' : '10' }],
      people: [],
    }
  })
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)
  try {
    workspace('buildings')
    fireEvent.click(await screen.findByRole('button', { name: /嘉捷科技园/ }))
    const drawer = within(await screen.findByRole('dialog'))
    fireEvent.click(drawer.getByRole('button', { name: '停用楼宇' }))

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(await screen.findByText(/已停用「嘉捷科技园」，历史数据完整保留/)).toBeVisible()
    expect(screen.queryByRole('button', { name: /嘉捷科技园/ })).toBeNull()

    // Switch to the inactive filter to find and reactivate the deactivated building
    fireEvent.click(screen.getByRole('button', { name: /已停用/ }))
    fireEvent.click(await screen.findByRole('button', { name: /嘉捷科技园/ }))
    const inactiveDrawer = within(await screen.findByRole('dialog'))
    expect(inactiveDrawer.getByText(/该楼宇已停用/)).toBeVisible()
    expect(inactiveDrawer.queryByRole('button', { name: '保存档案' })).toBeNull()
    fireEvent.click(inactiveDrawer.getByRole('button', { name: '恢复启用' }))

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(await screen.findByText('已恢复启用「嘉捷科技园」。')).toBeVisible()
    expect(await screen.findByRole('button', { name: /嘉捷科技园/ })).toBeVisible()
  } finally {
    confirm.mockRestore()
  }
})
