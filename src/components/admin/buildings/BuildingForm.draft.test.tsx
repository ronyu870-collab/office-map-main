import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { formDraft } from '@/src/lib/drafts/registry'
import { formHarness } from '@/src/lib/drafts/__tests__/formHarness'
import { BuildingDetailDrawer } from './BuildingDetailDrawer'
import { BuildingForm } from './BuildingForm'
import type { Building } from './model'

const api = vi.hoisted(() => vi.fn())
vi.mock('../adminRequest', () => ({ authFetch: api }))
vi.mock('@/src/lib/system-config/client', () => ({
  useSystemConfig: () => ({ submarket_order: { A: ['金融街'] } }),
  usePermissionContext: () => null,
}))

const row: Building = {
  id: 'synthetic-building', name: '合成楼宇', grade: 'A', submarket: '金融街', revision: 'r1',
  project_type: 'stock', former_names: [], assignee: null, quarterly_reporting_enabled: false,
  location_lng: 116.4, location_lat: 39.9, leasable_area: 7000, total_area: 8200,
  brochure_revision: 'b1', address: '原地址', city: '北京', owner: '原业主',
}
let workspace: ReturnType<typeof formHarness>
beforeEach(() => { workspace = formHarness(); api.mockReset() })
afterEach(() => { cleanup(); workspace.restore() })
const field = (name: string) => document.querySelector<HTMLInputElement>('input[name="' + name + '"]')!
const input = (name: string, value: string) => fireEvent.change(field(name), { target: { value } })

it.each([{ name: '缺版本' }, { name: [], base: { revision: 'r1' } }, { grade: {}, profile: [] }])(
  '隔离损坏的楼宇草稿，原有表单保持可编辑 %#', async broken => {
    const original = workspace.seed(formDraft('buildingEdit', row.id, 'basic'), broken)
    render(<BuildingForm row={row} people={[]} onSave={vi.fn()} onDirty={vi.fn()} />)
    fireEvent.click(await screen.findByRole('button', { name: '继续编辑' }))
    expect(await screen.findByText(/无法恢复这份草稿/)).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: '暂不恢复' }))
    expect(field('name')).toHaveValue(row.name)
    expect(workspace.first()).toBe(original)
    input('name','手工核对')
    expect(field('name')).toHaveValue('手工核对')
    expect(api).not.toHaveBeenCalled()
  })

it('新增楼宇各自保存名称和点位，选择旧草稿后一起恢复', async () => {
  const open = () => render(<BuildingForm people={[]} onSave={vi.fn()} onDirty={vi.fn()} />)
  const first = open()
  input('name', '东座')
  input('address', '新地址')
  input('location_lng', '116.51')
  await screen.findByText(/已保存到云端/, {}, { timeout: 4000 })
  expect(workspace.first().data.form).toMatchObject({ name: '东座', points: { address: '新地址', lng: '116.51' } })
  first.unmount()
  open()
  expect(field('name')).toHaveValue('')
  fireEvent.click(screen.getByText('继续新增楼宇'))
  fireEvent.click(await screen.findByRole('button', { name: '继续编辑' }))
  await screen.findByText('继续上次的编辑？')
  fireEvent.click(await screen.findByRole('button', { name: '继续编辑' }))
  expect(field('name')).toHaveValue('东座')
  expect(field('address')).toHaveValue('新地址')
  expect(api).not.toHaveBeenCalled()
})

it('抽屉只读当前分区，同时修改基础、硬件和坐标后关闭，重开核对并分别归档', async () => {
  const close = vi.fn()
  const save = vi.fn()
  const open = () => render(<BuildingDetailDrawer building={row} people={[]} gap=""
    onClose={close} onSave={save} onDirtyChange={vi.fn()} />)
  const first = open()
  await waitFor(() => expect(workspace.actions.map(item => item.action)).toEqual(['get']))
  input('name', '修正名称')
  fireEvent.click(screen.getByText('地址与硬件'))
  input('address', '核查地址')
  input('building_floors', '22')
  fireEvent.click(screen.getByText('关闭'))
  await waitFor(() => expect(close).toHaveBeenCalledTimes(1))
  first.unmount()
  await waitFor(() => expect(workspace.saved()).toHaveLength(3), { timeout: 4000 })
  expect(workspace.saved().map(item => item.draft_id).sort()).toEqual([
    'coordinates:synthetic-building:point', 'detail:synthetic-building:location', 'edit:synthetic-building:basic',
  ])
  open()
  fireEvent.click(await screen.findByText('继续编辑'))
  expect(field('name')).toHaveValue('修正名称')
  fireEvent.click(screen.getByText('地址与硬件'))
  for (let i = 0; i < 2; i++) {
    fireEvent.click(await screen.findByRole('button', { name: '继续编辑' }))
  }
  expect(field('address')).toHaveValue('核查地址')
  expect(field('building_floors').value).toBe('22')
  expect(api).not.toHaveBeenCalled()
  api.mockResolvedValueOnce({ id: row.id })
  fireEvent.submit(field('name').form!)
  await waitFor(() => expect(save).toHaveBeenCalledTimes(1))
  expect(workspace.saved().every(item => item.status === 'archived')).toBe(true)
  expect(JSON.parse(api.mock.calls[0][1].body)).toMatchObject({
    id: row.id, revision: 'r1', brochure_revision: 'b1', name: '修正名称', building_floors: 22, address: '核查地址',
  })
})

it('定位请求期间手动调整地址或点位，不会被延迟响应覆盖', async () => {
  const geocode = Promise.withResolvers<{ location_lng: number; location_lat: number }>()
  api.mockReturnValueOnce(geocode.promise)
  render(<BuildingForm row={row} people={[]} onSave={vi.fn()} onDirty={vi.fn()} />)
  fireEvent.click(screen.getByText('高德定位'))
  input('address', '后改地址')
  input('location_lng', '116.91')
  await act(async () => geocode.resolve({ location_lng: 116.22, location_lat: 39.99 }))
  expect(field('address')).toHaveValue('后改地址')
  expect(field('location_lng')).toHaveValue(116.91)
  expect(field('location_lat')).toHaveValue(39.9)
})

it('定位成功且输入未改动时，写入坐标并保存到当前坐标草稿', async () => {
  const geocode = Promise.withResolvers<{ location_lng: number; location_lat: number }>()
  api.mockReturnValueOnce(geocode.promise)
  render(<BuildingForm row={row} people={[]} onSave={vi.fn()} onDirty={vi.fn()} />)
  fireEvent.click(screen.getByText('高德定位'))
  expect(screen.getByText('保存档案')).toBeDisabled()
  await act(async () => geocode.resolve({ location_lng: 116.22, location_lat: 39.99 }))
  expect(field('location_lng')).toHaveValue(116.22)
  expect(field('location_lat')).toHaveValue(39.99)
  await waitFor(() => expect(workspace.first()?.data.form).toMatchObject({
    points: { lng: '116.220000', lat: '39.990000' },
  }), { timeout: 4000 })
})
