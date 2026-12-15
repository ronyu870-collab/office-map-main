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
  })),
}
beforeEach(() => {
  mocks.rpc.mockImplementation(name => name === 'assign_projects_v1' ? Promise.resolve({ data:{count:1} })
    : { abortSignal: () => Promise.resolve({data:sample}) })
})
afterEach(() => { cleanup(); vi.resetAllMocks() })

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
  render(<ProjectAssignmentWorkbench year={2099} quarter={2} />)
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
  await screen.findByText('已将 2 个项目指派给李航')
  expect(mocks.rpc).toHaveBeenCalledWith('assign_projects_v1',expect.objectContaining({p_ids:['0','1'],p_user_id:'b',p_kind:'stock'}))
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
it('keeps project search focus and caret while correcting text and filtering rows', async () => {
  const user = userEvent.setup()
  render(<ProjectAssignmentWorkbench year={2099} quarter={2} />)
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
  render(<ProjectAssignmentWorkbench year={2026} quarter={2} />)
  await screen.findByRole('alert')
  expect(screen.queryByText('导出未分配清单')).toBeNull()
})
