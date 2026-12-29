import React from 'react'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { TableConfig } from '../../types'
import type { GridRecord } from '../recordModel'
const db = vi.hoisted(() => ({ writeError: false, writes: vi.fn(), exported: [] as GridRecord[] }))
const excel = vi.hoisted(() => ({ uploading: false, count: -1, cancel: vi.fn() }))
const data = vi.hoisted(() => [{ id: 'a', name: '合成甲', amount: 10, enabled: false, building_id: 'b', updated_at: 'v1' }, { id: 'b', name: '合成乙', amount: 0, enabled: true, building_id: 'b', updated_at: 'v1' }])
vi.mock('ag-grid-react', () => ({ AgGridReact: React.forwardRef(function TestAgGrid() { return null }) }))
vi.mock('ag-grid-community', () => ({ ModuleRegistry: { registerModules: vi.fn() }, AllCommunityModule: {}, themeQuartz: { withParams: () => ({}) } }))
vi.mock('@/src/services/supabaseClient', () => ({ supabase: { from: () => {
  let writing = false
  const query = {
    select: () => query, range: () => query, order: () => query, eq: () => query,
    update: (value: unknown) => { writing = true; db.writes(value); return query },
    insert: (value: unknown) => { writing = true; db.writes(value); return query },
    then: (resolve: (response: unknown) => void) => Promise.resolve(resolve({
      data: writing && db.writeError ? null : data,
      error: writing && db.writeError ? { message: '离线，请重试' } : null,
    })),
  }
  return query
} } }))
vi.mock('@/src/services/Auth', () => ({ getSession: async () => ({ user: { id: 'test-user' } }) }))
vi.mock('@/src/utils/audit', () => ({ logAction: vi.fn() }))
vi.mock('../useXlsxImport', () => ({ useXlsxImport: () => ({
  uploading: excel.uploading, importErrors: [], fileInputRef: { current: null }, setImportErrors: vi.fn(),
  downloadTemplate: vi.fn(), triggerUpload: vi.fn(), handleFileSelect: vi.fn(), cancelImport: excel.cancel,
  preview: excel.count < 0 ? null : { inserted: excel.count, updated: 0, invalid: 0, errors: [], reviews: [], quarters: [],
    entries: excel.count ? [{ row: { name: '测试' }, line: 2 }] : [] },
}) }))
vi.mock('../useExcelExport', () => ({ useExcelExport: (_config: unknown, _dicts: unknown, rows: GridRecord[]) => ({ exportToExcel: () => { db.exported = rows } }) }))
import { GridPanel } from '../GridPanel'
import { AdminOperatorContext } from '@/src/app/admin/adminOperatorEmail'
import { useAppSession } from '@/src/components/SessionProvider'
import { formHarness } from '@/src/lib/drafts/__tests__/formHarness'
const config: TableConfig = { table: 'synthetic', label: '合成记录', cols: [{ key: 'id', label: 'ID', type: 'uuid', hidden: true, readOnly: true }, { key: 'name', label: '名称', type: 'text', required: true }, { key: 'amount', label: '面积', type: 'number' }, { key: 'enabled', label: '启用', type: 'boolean' }, { key: 'building_id', label: '关联项目', type: 'uuid', foreignKey: 'buildings' }] }
const dicts = { buildings: { b: '合成关联' } }
beforeEach(() => {
  excel.uploading = false; excel.count = -1; excel.cancel.mockReset()
  sessionStorage.clear(); db.writeError = false; db.writes.mockReset(); db.exported = []
  vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() }))
})
async function open() {
  render(<GridPanel config={config} dicts={dicts} />)
  await screen.findByRole('button', { name: '合成甲' })
  fireEvent.click(screen.getAllByRole('button', { name: '编辑' })[0])
  return await screen.findByRole('dialog', { name: '编辑记录' })
}
describe('mobile record controller and confirmation', () => {
  it('protects active imports and actionable previews, releasing the guard after writing or a blank preview', async () => {
    const confirm = vi.fn().mockReturnValueOnce(false).mockReturnValueOnce(true)
    vi.stubGlobal('confirm', confirm)
    const leave = () => !window.dispatchEvent(new Event('beforeunload', { cancelable: true }))
    const grid = () => <GridPanel config={config} dicts={dicts} />
    const view = render(grid())
    await screen.findByRole('button', { name: '合成甲' })
    expect(leave()).toBe(false)
    excel.count = 0
    view.rerender(grid())
    expect(leave()).toBe(false)
    excel.count = 1
    view.rerender(grid())
    expect(leave()).toBe(true)
    const cancel = within(screen.getByRole('dialog')).getByRole('button', { name: '取消' })
    await act(async () => { fireEvent.click(cancel) })
    expect(excel.cancel).not.toHaveBeenCalled()
    await act(async () => { fireEvent.click(cancel) })
    expect(excel.cancel).toHaveBeenCalledOnce()
    excel.count = -1
    excel.uploading = true
    view.rerender(grid())
    expect(leave()).toBe(true)
    excel.uploading = false
    view.rerender(grid())
    expect(leave()).toBe(false)
    vi.unstubAllGlobals()
  })
  it('continues editing or explicitly discards, without mutating saved list values', async () => {
    const editor = await open()
    fireEvent.change(within(editor).getByLabelText(/名称/), { target: { value: '未保存名称' } })
    fireEvent.click(within(editor).getByRole('button', { name: '取消' }))
    const confirmation = await screen.findByRole('dialog', { name: '未保存的修改' })
    fireEvent.click(within(confirmation).getByRole('button', { name: '继续编辑' }))
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '未保存的修改' })).toBeNull())
    expect(within(editor).getByLabelText(/名称/)).toHaveValue('未保存名称')
    fireEvent.click(within(editor).getByRole('button', { name: '取消' }))
    fireEvent.click(await screen.findByRole('button', { name: '放弃修改并继续' }))
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '编辑记录' })).toBeNull())
    expect(screen.getByRole('button', { name: '合成甲' })).toBeVisible()
    expect(db.writes).not.toHaveBeenCalled()
  })
  it('save-and-continue failure keeps both the intended action and input until successful retry', async () => {
    const editor = await open()
    fireEvent.change(within(editor).getByLabelText(/名称/), { target: { value: '重试保留' } })
    fireEvent.click(within(editor).getByRole('button', { name: '取消' }))
    db.writeError = true
    fireEvent.click(await screen.findByRole('button', { name: '保存并继续' }))
    expect(await screen.findByRole('alert', { name: '' })).toBeTruthy()
    await waitFor(() => expect(db.writes).toHaveBeenCalledTimes(1))
    expect(within(editor).getByLabelText(/名称/)).toHaveValue('重试保留')
    expect(screen.getByRole('dialog', { name: '未保存的修改' })).toBeVisible()
    db.writeError = false
    fireEvent.click(screen.getByRole('button', { name: '保存并继续' }))
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '未保存的修改' })).toBeNull())
    expect(db.writes).toHaveBeenCalledTimes(2)
  })
  it('returning to the original value avoids an unnecessary confirmation', async () => {
    const editor = await open()
    const input = within(editor).getByLabelText(/名称/)
    fireEvent.change(input, { target: { value: '变更' } }); fireEvent.change(input, { target: { value: '合成甲' } })
    fireEvent.click(within(editor).getByRole('button', { name: '取消' }))
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '编辑记录' })).toBeNull())
    expect(screen.queryByRole('dialog', { name: '未保存的修改' })).toBeNull()
  })
  it('boolean filters and export share the same formal record scope', async () => {
    render(<GridPanel config={config} dicts={dicts} />)
    await screen.findByRole('button', { name: '合成甲' })
    fireEvent.change(screen.getByLabelText('筛选启用'), { target: { value: 'false' } })
    await waitFor(() => expect(screen.queryByRole('button', { name: '合成乙' })).toBeNull())
    fireEvent.click(screen.getByRole('button', { name: '导出' }))
    expect(db.exported.map(row => row.id)).toEqual(['a'])
  })
  it('keeps the grid toolbar search input focused during result updates', async () => {
    render(<GridPanel config={config} dicts={dicts} />)
    await screen.findByRole('button', { name: '合成甲' })
    const input = screen.getByPlaceholderText('搜索') as HTMLInputElement
    input.focus()
    fireEvent.change(input, { target: { value: '甲' } })
    input.setSelectionRange(1, 1)
    await waitFor(() => expect(screen.queryByRole('button', { name: '合成乙' })).toBeNull())
    expect(input).toHaveFocus()
    expect(input.selectionStart).toBe(1)
    fireEvent.change(input, { target: { value: '乙' } })
    input.setSelectionRange(1, 1)
    await waitFor(() => expect(screen.queryByRole('button', { name: '合成甲' })).toBeNull())
    expect(screen.getByRole('button', { name: '合成乙' })).toBeVisible()
    expect(input).toHaveFocus()
    expect(input.selectionStart).toBe(1)
  })
  it('shows conflicting recovery values on desktop and never overwrites the newer record', async () => {
    vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }))
    const key = '__admin_record_draft_v1:test-user:' + JSON.stringify(['synthetic', null, null, ''])
    sessionStorage.setItem(key, JSON.stringify({ kind: 'edit', original: { ...data[0], updated_at: 'v0' }, values: { ...data[0], name: '离线修改' } }))
    render(<GridPanel config={config} dicts={dicts} />)
    fireEvent.click(await screen.findByRole('button', { name: '恢复暂存' }))
    const dialog = within(await screen.findByRole('dialog', { name: '核对暂存内容' }))
    expect(dialog.getByText('离线修改')).toBeVisible()
    expect(dialog.getByRole('alert')).toHaveTextContent('原记录已变化')
    expect(dialog.queryByRole('button', { name: '保存' })).toBeNull()
    fireEvent.click(dialog.getAllByRole('button', { name: '关闭' }).at(-1)!)
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(sessionStorage.getItem(key)).toContain('离线修改')
    expect(db.writes).not.toHaveBeenCalled()
  })
  it('displays official vacancy in percentage points and sends ratios from the mobile form', async () => {
    const cfg: TableConfig = { ...config, table: 'building_metrics', cols: [
      ...config.cols, { key: 'vacancy_rate', label: '空置率', type: 'number', suffix: '%' },
    ] }
    const measured = { ...data[0], vacancy_rate: 0.159, is_locked: true }
    const original = data[0]
    data[0] = measured
    try {
      render(<GridPanel config={cfg} dicts={dicts} />)
      fireEvent.click((await screen.findAllByRole('button', { name: '编辑' }))[0])
      const lock = within(await screen.findByRole('dialog', { name: '编辑锁定记录' }))
      expect(lock.getByRole('button', { name: '确认编辑' })).toBeDisabled()
      fireEvent.change(lock.getByLabelText('锁定记录编辑确认'), { target: { value: '我确认修改数据' } })
      fireEvent.click(lock.getByRole('button', { name: '确认编辑' }))
      const editor = within(await screen.findByRole('dialog', { name: '编辑记录' }))
      const input = editor.getByLabelText('空置率（%）')
      expect(input).toHaveValue(15.9)
      fireEvent.change(input, { target: { value: '0.5' } })
      fireEvent.click(editor.getByRole('button', { name: '保存' }))
      await waitFor(() => expect(db.writes).toHaveBeenCalledWith(expect.objectContaining({ vacancy_rate: 0.005 })))
      expect(db.writes).toHaveBeenCalledTimes(1)
    } finally { data[0] = original }
  })
  it('native unload warns and keeps a recoverable account-scoped snapshot', async () => {
    const editor = await open()
    fireEvent.change(within(editor).getByLabelText(/名称/), { target: { value: '返回恢复' } })
    const event = new Event('beforeunload', { cancelable: true })
    act(() => window.dispatchEvent(event))
    expect(event.defaultPrevented).toBe(true)
    await waitFor(() => expect(Object.keys(sessionStorage).some(key => key.includes('test-user') && sessionStorage.getItem(key)?.includes('返回恢复'))).toBe(true))
  })
})

it('后台同一管理员身份补齐时保留表格输入和文件框，注销后移除', async () => {
  const ws = formHarness()
  const operator = { userId: ws.owner, sessionId: null, email: 'operator@example.test' }
  const page = () => <AdminOperatorContext.Provider value={operator}>
    <GridPanel config={config} dicts={dicts} />
  </AdminOperatorContext.Provider>
  vi.mocked(useAppSession).mockReturnValue({ ...ws.account, session: null, status: 'loading' })
  const view = render(page())
  try {
    await screen.findByRole('button', { name: '合成甲' })
    fireEvent.click(screen.getAllByRole('button', { name: '编辑' })[0])
    const editor = await screen.findByRole('dialog', { name: '编辑记录' })
    const input = within(editor).getByLabelText(/名称/)
    fireEvent.change(input, { target: { value: '首次登录核对中' } })
    const picker = () => view.container.querySelector('input[type=file]')
    const original = picker()
    expect(original).toBeInTheDocument()
    vi.mocked(useAppSession).mockReturnValue(ws.account)
    view.rerender(page())
    expect(picker()).toBe(original)
    expect(input).toBeInTheDocument()
    expect(input).toHaveValue('首次登录核对中')
    vi.mocked(useAppSession).mockReturnValue({ ...ws.account, session: null, status: 'unauthenticated' })
    view.rerender(page())
    expect(original).not.toBeInTheDocument()
    expect(input).not.toBeInTheDocument()
    expect(db.writes).not.toHaveBeenCalled()
  } finally { view.unmount(); ws.restore() }
})
