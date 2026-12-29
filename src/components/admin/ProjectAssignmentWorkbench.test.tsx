import { formHarness } from '@/src/lib/drafts/__tests__/formHarness';
import { formDraft } from '@/src/lib/drafts/registry';
import { rememberDraft } from '@/src/lib/drafts/resume';
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createWorkbook, workbookBytes } from '@/src/lib/excel'
import { SUBMARKET_ORDER } from '@/src/lib/system-config/defaults'
import { assignmentModel, gapWorkbook } from './projectAssignments'
import { ProjectAssignmentWorkbench } from './ProjectAssignmentWorkbench'

const mocks = vi.hoisted(() => ({ rpc: vi.fn(), authorize: vi.fn(), save: vi.fn() }))
vi.mock('@/src/lib/system-config/client', async () => {
  const { adminPermissions } = await import('@/src/lib/permissions/testing')
  return { usePermissionContext: () => adminPermissions, useSystemConfig: () => ({ submarket_order: SUBMARKET_ORDER }) }
})
vi.mock('@/src/services/supabaseClient', () => ({ supabase: { rpc: mocks.rpc } }))
vi.mock('@/src/utils/criticalExport', () => ({ authorizeCriticalExport: mocks.authorize }))
vi.mock('file-saver', () => ({ default: mocks.save }))

const receipt = { count: 1, batchId: '12345678-1234-4123-8123-123456789012' }
const sample = {
  people: [{ id: 'a', name:'林青' }, { id:'b', name:'李航' }],
  projects: ['P','A','B','BP','P'].map((grade,i) => ({
    id:String(i), name:'项目'+i, grade, submarket:i===2?'望京':'东城',
    owners:i===0?['a','a']:i===1?['a']:i===3?['inactive']:[],
    owner_names:i<2?['林青']:i===3?['已停用负责人']:[],
    review_version:String(i),
  })),
}
beforeEach(() => {
  mocks.rpc.mockImplementation(name => name === 'assign_projects_v1' ? Promise.resolve({ data: receipt })
    : { abortSignal: () => Promise.resolve({data:sample}) })
})
afterEach(() => { window.history.replaceState(null, '', '/'); cleanup(); vi.resetAllMocks(); vi.useRealTimers() })

it('groups premium stock with grade A, excludes invalid owners, and exports only gaps through ExcelJS', async () => {
  const m = assignmentModel(sample,SUBMARKET_ORDER)
  expect(m.distribution).toEqual([1,1,1])
  const history=assignmentModel(sample,SUBMARKET_ORDER,{inactive:'原负责人'})
  expect(history.projects.find(row=>row.id==='3')?.owners).toEqual(['inactive'])
  expect(history.people.get('inactive')).toBe('原负责人')
  expect(m.loads.map(p=>[p.total,...p.distribution])).toEqual([[2,2,0,0],[0,0,0,0]])
  const book = createWorkbook()
  await book.xlsx.load(new Uint8Array(await workbookBytes(await gapWorkbook(m.projects,'存量楼宇'))).buffer)
  const sheet = book.worksheets[0]
  expect(sheet.rowCount).toBe(4)
  expect(sheet.getCell('A1').value).toBe('项目名称')
  expect(sheet.getCell('A1').fill.type).toBe('pattern')
  expect(sheet.getCell('D2').value).toBe('未分配')
  expect(sheet.getColumn(1).values).not.toContain('项目0')
})

it('filters by colleague and project fields, bulk assigns, reassigns inline, exports and switches scope', async () => {
  mocks.rpc.mockImplementation(name => name === 'assign_projects_v1'
    ? Promise.resolve({data:{count:2}}) : {abortSignal:()=>Promise.resolve({data:sample})})
  render(<ProjectAssignmentWorkbench year={2099} quarter={2} activePeriod={{ year: 2026, quarter: 3 }} />)
  await screen.findByText('未分配 3 栋')
  fireEvent.click(screen.getAllByRole('button',{name:/林青/})[0])
  expect(screen.queryByText('项目2')).toBeNull()
  fireEvent.click(screen.getByText('清空筛选'))
  fireEvent.change(screen.getByLabelText('商圈'),{target:{value:'望京'}})
  expect(screen.queryByText('项目1')).toBeNull()
  fireEvent.click(screen.getByText('清空筛选'))
  fireEvent.change(screen.getByLabelText('大类'),{target:{value:'甲级（含超甲）'}})
  fireEvent.change(screen.getByLabelText('分配状态'),{target:{value:'已分配'}})
  fireEvent.click(screen.getByLabelText(/全选/))
  fireEvent.change(screen.getByLabelText('批量指派给'),{target:{value:'b'}})
  fireEvent.click(screen.getByText('批量指派'))
  const review = screen.getByRole('dialog', { name: '确认批量指派' })
  expect(within(review).getByText(/受影响的 2 栋楼/)).toBeVisible()
  expect(within(review).getByRole('row', { name: '项目0 林青' })).toBeVisible()
  expect(within(review).getByRole('row', { name: '项目1 林青' })).toBeVisible()
  expect(mocks.rpc.mock.calls.some(([name]) => name === 'assign_projects_v1')).toBe(false)
  mocks.rpc.mockResolvedValueOnce({data:{count:2,batchId:'12345678-1234-4123-8123-123456789012'}})
  fireEvent.click(within(review).getByRole('button', { name: '确认指派' }))
  await screen.findByText('已将 2 个项目指派给李航')
  expect(mocks.rpc).toHaveBeenCalledWith('assign_projects_v1',expect.objectContaining({
    p_ids:['0','1'],p_user_id:'b',p_kind:'stock',p_expected_versions:{0:'0',1:'1'},
  }))
  fireEvent.click(screen.getByText('未来供应'))
  const row = await screen.findByLabelText('项目3负责人')
  expect(within(row).getAllByRole('option')).toHaveLength(3)
  mocks.rpc.mockResolvedValueOnce({ data: receipt })
  fireEvent.change(row,{target:{value:'a'}})
  const single = within(screen.getByRole('dialog', { name: '确认项目改派' }))
  expect(single.getByRole('row', { name: '项目3 已停用负责人' })).toBeVisible()
  expect(mocks.rpc.mock.calls.filter(([name]) => name === 'assign_projects_v1')).toHaveLength(1)
  fireEvent.click(single.getByRole('button', { name: '确认指派' }))
  await screen.findByText('已将 1 个项目指派给林青')
  expect(mocks.rpc).toHaveBeenCalledWith('assign_projects_v1',{p_ids:['3'],p_user_id:'a',p_kind:'future',p_year:2099,p_quarter:2,p_expected_versions:{3:'3'}})
  fireEvent.change(await screen.findByLabelText('搜索项目'), {target:{value:'项目0'}})
  expect(screen.queryByText('项目3')).toBeNull()
  expect(screen.getByRole('button', { name: /导出未分配清单（筛选内 0 栋）/ })).toBeDisabled()
  fireEvent.change(screen.getByLabelText('搜索项目'), { target: { value: '项目2' } })
  fireEvent.click(screen.getByRole('button', { name: /导出未分配清单（筛选内 1 栋）/ }))
  await waitFor(()=>expect(mocks.save).toHaveBeenCalledOnce())
  expect(mocks.authorize).toHaveBeenCalledWith('EXPORT_DATA','unassigned_future',1)
})

it('uses the reviewed originals, persists the latest batch receipt and restores only after confirmation', async () => {
  const batchId = '12345678-1234-4123-8123-123456789012'
  let latestBatch: { batchId: string; count: number; projectIds: string[]; createdAt: string } | null = null
  mocks.rpc.mockImplementation(name => {
    if (name === 'assign_projects_v1') {
      latestBatch = { batchId, count: 2, projectIds: ['3', '4'], createdAt: '2026-12-25T10:00:00Z' }
      return Promise.resolve({ data: latestBatch })
    }
    if (name === 'undo_project_assignment_batch_v1') {
      latestBatch = null
      return Promise.resolve({ data: { batchId, count: 2 } })
    }
    return { abortSignal: () => Promise.resolve({ data: { ...sample, latestBatch } }) }
  })
  const props = { year: 2026, quarter: 3, activePeriod: { year: 2026, quarter: 3 } }
  const initial = render(<ProjectAssignmentWorkbench {...props} />)
  fireEvent.click(await screen.findByRole('checkbox', { name: '选择项目3' }))
  fireEvent.click(screen.getByRole('checkbox', { name: '选择项目4' }))
  fireEvent.change(screen.getByLabelText('批量指派给'), { target: { value: 'b' } })
  fireEvent.click(screen.getByRole('button', { name: '批量指派' }))
  const review = screen.getByRole('dialog', { name: '确认批量指派' })
  expect(within(review).getByRole('row', { name: '项目3 已停用负责人' })).toBeVisible()
  expect(within(review).getByRole('row', { name: '项目4 未分配' })).toBeVisible()
  fireEvent.click(within(review).getByRole('button', { name: '确认指派' }))
  await screen.findByRole('button', { name: '撤回最近一次批量指派' }, { timeout: 5000 })
  initial.unmount()

  render(<ProjectAssignmentWorkbench {...props} />)
  fireEvent.click(await screen.findByRole('button', { name: '撤回最近一次批量指派' }))
  const undo = within(screen.getByRole('dialog', { name: '确认撤回指派' }))
  expect(undo.getByText(/恢复存量楼宇中 2 个项目/)).toBeVisible()
  expect(undo.getByText('项目3')).toBeVisible()
  expect(undo.getByText('项目4')).toBeVisible()
  expect(mocks.rpc.mock.calls.some(([name]) => name === 'undo_project_assignment_batch_v1')).toBe(false)
  fireEvent.click(undo.getByText('确认撤回'))
  expect(mocks.rpc).toHaveBeenCalledWith('undo_project_assignment_batch_v1', { p_batch_id: batchId })
  expect(await screen.findByText('已撤回批量指派，恢复 2 栋楼的原负责人')).toBeVisible()
  expect(screen.queryByRole('button', { name: '撤回最近一次批量指派' })).not.toBeInTheDocument()
})
it('keeps project search focus and caret while correcting text and filtering rows', async () => {
  const user = userEvent.setup()
  render(<ProjectAssignmentWorkbench year={2099} quarter={2} activePeriod={{ year: 2026, quarter: 3 }} />)
  const input = await screen.findByRole<HTMLInputElement>('searchbox', { name: '搜索项目' })
  await user.click(input)
  await user.keyboard('项0')
  expect(screen.getByText('没有符合条件的项目')).toBeVisible()

  input.setSelectionRange(1, 1)
  await user.keyboard('目')
  expect(screen.getByRole('searchbox', { name: '搜索项目' })).toBe(input)
  expect(input).toHaveValue('项目0')
  expect(input).toHaveFocus()
  expect([input.selectionStart, input.selectionEnd]).toEqual([2, 2])
  expect(screen.getByRole('checkbox', { name: '选择项目0' })).toBeVisible()
  expect(screen.queryByRole('checkbox', { name: '选择项目2' })).not.toBeInTheDocument()

  input.setSelectionRange(2, 3)
  await user.keyboard('2')
  expect(input).toHaveValue('项目2')
  expect(input).toHaveFocus()
  expect([input.selectionStart, input.selectionEnd]).toEqual([3, 3])
  expect(screen.getByRole('checkbox', { name: '选择项目2' })).toBeVisible()
  expect(screen.queryByRole('checkbox', { name: '选择项目0' })).not.toBeInTheDocument()
})

it('does not fabricate gaps on a snapshot error', async () => {
  mocks.rpc.mockReturnValueOnce({abortSignal:()=>Promise.resolve({error:{message:'error'}})})
  render(<ProjectAssignmentWorkbench year={2026} quarter={2} activePeriod={{ year: 2026, quarter: 3 }} />)
  await screen.findByRole('alert')
  expect(screen.queryByText('导出未分配清单')).toBeNull()
})

it('reassigns future supply in the open previous quarter and preserves earlier owners', async () => {
  vi.setSystemTime(new Date('2026-10-01T02:00:00Z'))
  const activePeriod = { year: 2026, quarter: 3 }
  const historicalNames = { inactive: '原负责人' }
  const props = { year: 2026, activePeriod, historicalNames }
  const view = render(<ProjectAssignmentWorkbench {...props} quarter={3} />)
  fireEvent.click(screen.getByRole('button', { name: '未来供应' }))
  const owner = await screen.findByLabelText('项目3负责人')
  expect(owner).toBeEnabled()
  expect(owner).toHaveValue('')
  expect(within(owner).queryByRole('option', { name: '原负责人' })).not.toBeInTheDocument()
  fireEvent.change(owner, { target: { value: 'b' } })
  fireEvent.click(screen.getByRole('button', { name: '确认指派' }))
  await screen.findByText('已将 1 个项目指派给李航')
  expect(mocks.rpc).toHaveBeenCalledWith('assign_projects_v1', {
    p_kind: 'future', p_year: 2026, p_quarter: 3, p_ids: ['3'], p_user_id: 'b', p_expected_versions: { 3: '3' },
  })

  view.rerender(<ProjectAssignmentWorkbench {...props} quarter={2} />)
  const historicalOwner = await screen.findByLabelText('项目3负责人')
  expect(historicalOwner).toBeDisabled()
  expect(historicalOwner).toHaveValue('inactive')
  expect(within(historicalOwner).getByRole('option', { name: '原负责人', selected: true })).toBeVisible()
  expect(screen.getByText('历史季度仅供查看')).toBeVisible()
  expect(mocks.rpc.mock.calls.filter(([name]) => name === 'assign_projects_v1')).toHaveLength(1)
})

it('keeps future assignments read-only when the open quarter could not be confirmed', async () => {
  render(<ProjectAssignmentWorkbench year={2026} quarter={3} activePeriod={undefined} />)
  fireEvent.click(screen.getByRole('button', { name: '未来供应' }))
  expect(await screen.findByLabelText('项目3负责人')).toBeDisabled()
  expect(screen.getByText('当前填报季度读取失败，暂无法调整未来供应负责人')).toBeVisible()
})

it('只恢复版本未变化的勾选和目标负责人，不替代最终确认', async () => {
  const ws = formHarness()
  try {
    ws.seed(formDraft('projectAssignment', 'stock', 2099, 2), {
      selected: ['0', '1', 'missing'], versions: { '0': '0', '1': 'old' }, recipient: 'b',
      filter: { grade: '', market: '', status: '', owner: '', search: '' },
    })
    const page = render(<ProjectAssignmentWorkbench year={2099} quarter={2} activePeriod={{ year: 2026, quarter: 3 }} />)
    const open = await screen.findByText('继续分配草稿')
    expect(ws.actions).toHaveLength(0)
    fireEvent.click(open)
    fireEvent.click(await screen.findByRole('button', { name: '继续编辑' }))
    expect(await screen.findByText(/已取消勾选/)).toBeVisible()
    expect(screen.getByLabelText('批量指派给')).toHaveValue('b')
    expect(screen.getByLabelText('选择项目0')).toBeChecked()
    expect(screen.getByLabelText('选择项目1')).not.toBeChecked()
    expect(screen.queryByRole('dialog', { name: '确认批量指派' })).toBeNull()
    expect(mocks.rpc.mock.calls.some(([name]) => name === 'assign_projects_v1')).toBe(false)
    page.unmount()
  } finally { ws.restore() }
})

const handoverProps = { year: 2027, quarter: 1, activePeriod: { year: 2026, quarter: 4 } }

it('reloads an in-place handover by owner and kind, dropping the previous confirmation', async () => {
  const link = (owner: string, kind: string) =>
    '/admin?section=submissions&tab=assign&ownerId=' + owner + '&kind=' + kind + '&returnYear=2027&returnQuarter=1'
  window.history.replaceState(null, '', link('a', 'stock'))
  render(<ProjectAssignmentWorkbench {...handoverProps} />)
  fireEvent.change(await screen.findByLabelText('项目0负责人'), { target: { value: 'b' } })
  expect(screen.getByRole('dialog', { name: '确认项目改派' })).toBeVisible()
  function go(owner: string, kind: string) {
    act(() => {
      history.replaceState(null, '', link(owner, kind))
      window.dispatchEvent(new PopStateEvent('popstate'))
    })
  }
  go('inactive', 'stock')
  expect(await screen.findByLabelText('负责人')).toHaveValue('inactive')
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(screen.queryByText('项目0')).toBeNull()
  expect(screen.getByText('项目3')).toBeVisible()
  go('a', 'future')
  expect(await screen.findByLabelText('负责人')).toHaveValue('a')
  expect(screen.getByRole('button', { name: '未来供应' })).toHaveAttribute('aria-pressed', 'true')
  expect(mocks.rpc).toHaveBeenLastCalledWith('project_assignment_snapshot_v1', { p_kind: 'future', p_year: 2027, p_quarter: 1 })
  expect(mocks.rpc).toHaveBeenCalledTimes(3)
  fireEvent.click(screen.getByText('清空筛选'))
  expect(location.search).toBe('?section=submissions&tab=assign&quarter=2027Q1')
  await screen.findByText('项目3')
})

it('keeps manual filters while changing owners and never expands a gap selection to all projects', async () => {
  const link = '/admin?section=submissions&tab=assign&ownerId=a&kind=stock&returnYear=2027&returnQuarter=1'
  history.replaceState(null, '', link)
  render(<ProjectAssignmentWorkbench {...handoverProps} />)
  fireEvent.change(await screen.findByLabelText('搜索项目'), { target: { value: '项目' } })
  fireEvent.change(screen.getByLabelText('商圈'), { target: { value: '东城' } })
  fireEvent.change(screen.getByLabelText('负责人'), { target: { value: 'b' } })
  expect(await screen.findByLabelText('负责人')).toHaveValue('b')
  expect(screen.getByLabelText('商圈')).toHaveValue('东城')
  expect(screen.getByLabelText('搜索项目')).toHaveValue('项目')
  expect(location.search).not.toContain('东城')
  fireEvent.click(screen.getByRole('button', { name: '未分配 3 栋' }))
  expect(await screen.findByRole('button', { name: '未分配 3 栋' })).toHaveAttribute('aria-pressed', 'true')
  expect(screen.queryByText('项目0')).toBeNull()
  expect(screen.queryByText('项目1')).toBeNull()
  expect(screen.getByText('项目4')).toBeVisible()
  fireEvent.click(screen.getByLabelText('全选'))
  expect(screen.getByText('全选（3/3）')).toBeVisible()
  act(() => {
    history.replaceState(null, '', link)
    window.dispatchEvent(new PopStateEvent('popstate'))
  })
  expect(await screen.findByLabelText('负责人')).toHaveValue('a')
  expect(screen.getByLabelText('搜索项目')).toHaveValue('')
  expect(screen.getByLabelText('全选')).not.toBeChecked()
})

it('prefills future handovers, distinguishes duplicate names and cancels single changes without a write', async () => {
  window.history.replaceState(null, '', '/admin?section=submissions&tab=assign&ownerId=a&kind=future&returnYear=2027&returnQuarter=1')
  mocks.rpc.mockReturnValueOnce({ abortSignal: async () => ({ data: { ...sample, people: [
    { id: 'a', name: '林青', email: 'a@example.test' }, { id: 'b', name: '林青', department: '项目组' },
  ] } }) })
  render(<ProjectAssignmentWorkbench {...handoverProps} />)
  expect(await screen.findByLabelText('负责人')).toHaveValue('a')
  expect(mocks.rpc).toHaveBeenCalledWith('project_assignment_snapshot_v1', { p_kind: 'future', p_year: 2027, p_quarter: 1 })
  expect(screen.queryByText('项目3')).toBeNull()
  const owner = screen.getByLabelText('项目0负责人')
  expect(within(owner).getByRole('option', { name: '林青 · 项目组' })).toBeVisible()
  fireEvent.change(owner, { target: { value: 'b' } })
  const review = within(screen.getByRole('dialog', { name: '确认项目改派' }))
  expect(review.getByText('林青 · a@example.test')).toBeVisible()
  fireEvent.click(review.getByText('取消'))
  expect(owner).toHaveValue('a')
  expect(mocks.rpc).toHaveBeenCalledTimes(1)
})

it('keeps unavailable historical owners filterable during handover but excludes them from recipients', async () => {
  window.history.replaceState(null, '', '/admin?ownerId=inactive&kind=stock&returnYear=2027&returnQuarter=1')
  render(<ProjectAssignmentWorkbench {...handoverProps} />)
  expect(await screen.findByRole('alert')).toHaveTextContent('待交接项目')
  expect(screen.queryByText('项目1')).toBeNull()
  expect(screen.getByLabelText('负责人')).toHaveValue('inactive')
  expect(within(screen.getByLabelText('项目3负责人')).queryByRole('option', { name: '已停用负责人' })).toBeNull()
})

it.each(['ownerId=a', 'kind=stock&returnYear=2027&returnQuarter=1',
  'ownerId=a&kind=stock&returnYear=2027&returnQuarter=2',
  'ownerId=a&kind=stock&returnYear=2027&returnQuarter=1.0', 'ownerId=&kind=future&returnYear=2027&returnQuarter=1',
  'ownerId=a&ownerId=b&kind=stock&returnYear=2027&returnQuarter=1', 'ownerId=a&kind=stock&returnYear=2027&returnQuarter=8'])(
  'rejects a malformed handover without opening the unfiltered directory %s', async query => {
    window.history.replaceState(null, '', '/admin?' + query)
    render(<ProjectAssignmentWorkbench {...handoverProps} />)
    expect(await screen.findByRole('alert')).toHaveTextContent('交接链接')
    expect(mocks.rpc).not.toHaveBeenCalled()
  })

it('refuses a missing revision, and reports a stale single assignment after review', async () => {
  mocks.rpc.mockReturnValueOnce({ abortSignal: async () => ({ data: {
    ...sample, projects: sample.projects.map(row => row.id === '0' ? { ...row, review_version: undefined } : row),
  } }) })
  render(<ProjectAssignmentWorkbench {...handoverProps} />)
  fireEvent.change(await screen.findByLabelText('项目0负责人'), { target: { value: 'b' } })
  expect(screen.getByRole('alert')).toHaveTextContent('未能核对')
  expect(mocks.rpc).toHaveBeenCalledTimes(1)
  mocks.rpc.mockResolvedValueOnce({ error: { code: '40001' } })
  fireEvent.change(screen.getByLabelText('项目1负责人'), { target: { value: 'b' } })
  fireEvent.click(screen.getByText('确认指派'))
  expect(await screen.findByRole('alert')).toHaveTextContent('重新核对')
  expect(screen.queryByText(/已将 1 个项目/)).toBeNull()
})

it('从草稿中心进入当前季度的未来供应，只恢复版本匹配的勾选，不触发交接', async () => {
  const ws = formHarness()
  try {
    const item = ws.seed(formDraft('projectAssignment', 'future', 2027, 1), {
      selected: ['0'], versions: { '0': '0' }, recipient: 'b',
      filter: { grade: '', market: '', status: '', owner: '', search: '' },
    })
    history.replaceState(null, '', '/admin?section=submissions&tab=assign&returnYear=2027&returnQuarter=1#my-draft')
    expect(rememberDraft(item)).toBe(true)
    render(<ProjectAssignmentWorkbench {...handoverProps} />)
    expect(await screen.findByLabelText('批量指派给')).toHaveValue('b')
    expect(screen.getByRole('button', { name: '未来供应' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByLabelText('选择项目0')).toBeChecked()
    expect(location.hash).toBe('')
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(mocks.rpc.mock.calls.some(([name]) => name === 'assign_projects_v1')).toBe(false)
  } finally { ws.restore() }
})
