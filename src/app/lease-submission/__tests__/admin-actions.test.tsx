import {render,screen,fireEvent,waitFor} from '@testing-library/react'
import {vi,it,expect,beforeEach} from 'vitest'
import {LeaseVersions,VoidLease,VoidedLeases} from '../components/LeaseAdminActions'
const api=vi.hoisted(()=>vi.fn())
vi.mock('@/src/services/adminSubmission',()=>({adminSubmission:api}))
beforeEach(()=>{api.mockReset()})
it('版本链显示原录入人、修改人和相邻版本字段差异',async()=>{
  api.mockResolvedValueOnce([
    {id:'v1',version_no:1,record_status:'superseded',original_submitter_name:'李明',area_sqm:100},
    {id:'v2',version_no:2,record_status:'active',supersedes_id:'v1',original_submitter_name:'李明',modified_by_name:'王经理',area_sqm:210},
  ])
  render(<LeaseVersions familyId="family" sourceId="v2"/>)
  await screen.findByText('当前生效')
  expect(screen.getByText('历史旧版')).toBeVisible()
  expect(screen.getByText(/李明.*王经理/)).toBeVisible()
  expect(screen.getByText(/100 ㎡ → 210 ㎡/)).toBeVisible()
  expect(api).toHaveBeenCalledWith('lease-submission/versions?family_id=family')
})
it('作废必须填写原因，已作废列表可追溯并一键恢复',async()=>{
  const changed=vi.fn()
  api.mockResolvedValueOnce({id:'a',record_status:'voided'})
  const view=render(<VoidLease id="a" name="企业甲" onChange={changed} onClose={()=>{}}/>)
  const button=await screen.findByRole('button',{name:'确认作废'})
  fireEvent.change(screen.getByRole('textbox'),{target:{value:'  '}})
  expect(button).toBeDisabled()
  fireEvent.change(screen.getByRole('textbox'),{target:{value:'重复录入'}})
  fireEvent.click(button)
  await waitFor(()=>expect(changed).toHaveBeenCalledWith('a'))
  expect(api).toHaveBeenCalledWith('lease-submission/void',expect.objectContaining({p_id:'a',p_reason:'重复录入'}))
  api.mockResolvedValueOnce([{id:'a',company:'企业甲',void_reason:'重复录入',voided_by_name:'王经理',voided_at:'2026-12-15T01:00:00Z'}]).mockResolvedValue({id:'a',record_status:'active'})
  view.rerender(<VoidedLeases onChange={changed}/>)
  expect(await screen.findByText(/王经理/)).toBeVisible()
  expect(screen.getByText(/重复录入/)).toBeVisible()
  fireEvent.click(screen.getByRole('button',{name:'恢复'}))
  await screen.findByText('没有已作废的成交')
  expect(api).toHaveBeenCalledWith('lease-submission/restore',expect.objectContaining({p_id:'a'}))
})
