import { formHarness } from '@/src/lib/drafts/__tests__/formHarness';
import { formDraft } from '@/src/lib/drafts/registry';
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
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
  mocks.rpc.mockImplementation(name => name === 'assign_projects_v1' ? Promise.resolve({ data:{count:1} })
    : { abortSignal: () => Promise.resolve({data:sample}) })
})
afterEach(() => { cleanup(); vi.resetAllMocks(); vi.useRealTimers() })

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
  mocks.rpc.mockResolvedValueOnce({ data:{count:1} })
  fireEvent.change(row,{target:{value:'a'}})
  await screen.findByText('已将 1 个项目指派给林青')
  expect(mocks.rpc).toHaveBeenCalledWith('assign_projects_v1',{p_ids:['3'],p_user_id:'a',p_kind:'future',p_year:2099,p_quarter:2})
  fireEvent.change(await screen.findByLabelText('搜索项目'), {target:{value:'项目0'}})
  expect(screen.queryByText('项目3')).toBeNull()
  fireEvent.click(await screen.findByText('导出未分配清单'))
  await waitFor(()=>expect(mocks.save).toHaveBeenCalledOnce())
  expect(mocks.authorize).toHaveBeenCalledWith('EXPORT_DATA','unassigned_future',3)
})

it('uses the reviewed originals, persists the latest batch receipt and restores it in one click', async () => {
  const batchId = '12345678-1234-4123-8123-123456789012'
  let latestBatch: { batchId: string; count: number } | null = null
  mocks.rpc.mockImplementation(name => {
    if (name === 'assign_projects_v1') {
      latestBatch = { batchId, count: 2 }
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
  await screen.findByText('已将 1 个项目指派给李航')
  expect(mocks.rpc).toHaveBeenCalledWith('assign_projects_v1', {
    p_kind: 'future', p_year: 2026, p_quarter: 3, p_ids: ['3'], p_user_id: 'b',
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
