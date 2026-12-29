import { formHarness } from '@/src/lib/drafts/__tests__/formHarness';
import { formDraft } from '@/src/lib/drafts/registry';
import * as React from 'react'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { AdminEditProtection } from './AdminEditProtection'
import { BuildingSortManager } from './BuildingSortManager'
const mocks = vi.hoisted(()=>({save:vi.fn()}))
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }))
vi.mock('@/src/services/adminSubmission',()=>({adminSubmission:mocks.save}))
vi.mock('@/src/lib/system-config/client',async()=>{
  const {DEFAULT_SYSTEM_CONFIG}=await import('@/src/lib/system-config/defaults')
  return {useSystemConfig:()=>DEFAULT_SYSTEM_CONFIG}
})
vi.mock('@/src/services/supabaseClient',()=>({supabase:{from:()=>{
  const rows = [{id:'1',name:'一号楼',grade:'P',submarket:'CBD',sort_order:1},{id:'2',name:'二号楼',grade:'A',submarket:'CBD',sort_order:2}]
  const query = {select:()=>query,eq:()=>query,in:()=>query,order:()=>query,range:(from:number)=>({abortSignal:async()=>({data:rows.slice(from),error:null})})}
  return query
}}}))
beforeEach(()=>{ mocks.save.mockReset().mockImplementation(async(_,body)=>({requestId:body.requestId})) })
afterEach(cleanup)
it('stages a whole group, retains adjustments after disconnection, retries with the same key',async()=>{
  const saved = vi.fn()
  render(<BuildingSortManager onSaved={saved}/>)
  const move = await screen.findByRole('button',{name:'下移一号楼'})
  expect(screen.queryByRole('spinbutton')).toBeNull()
  fireEvent.click(move)
  expect(screen.getAllByRole('listitem')[0]).toHaveTextContent('1二号楼')
  expect(mocks.save).not.toHaveBeenCalled()
  mocks.save.mockRejectedValueOnce(new Error('网络中断'))
  fireEvent.click(screen.getByText('保存整组'))
  expect(await screen.findByRole('alert')).toHaveTextContent('网络中断')
  expect(mocks.save.mock.calls[0][1].expectedOrderedIds).toEqual(['1','2'])
  expect(mocks.save.mock.calls[0][1].group.ordered_building_ids).toEqual(['2','1'])
  fireEvent.click(screen.getByText('保存整组'))
  await screen.findByText('本组顺序已保存')
  expect(mocks.save.mock.calls[0]).toEqual(mocks.save.mock.calls[1])
  expect(saved).toHaveBeenCalledOnce()
})
it('protects pasted text and imported previews even before sorting rows by hand',async()=>{
  render(<AdminEditProtection><BuildingSortManager/></AdminEditProtection>)
  fireEvent.click(await screen.findByText('一键导入研究部基准顺序表'))
  expect(window.dispatchEvent(new Event('beforeunload',{cancelable:true}))).toBe(true)
  fireEvent.change(screen.getByRole('textbox'),{target:{value:'二号楼'}})
  expect(window.dispatchEvent(new Event('beforeunload',{cancelable:true}))).toBe(false)
  fireEvent.click(screen.getByText('取消导入'))
  fireEvent.click(await screen.findByText('继续编辑'))
  expect(screen.getByRole('textbox')).toHaveValue('二号楼')
  fireEvent.click(screen.getByText('预览匹配'))
  await screen.findByText('已匹配 1 栋 · 未匹配 0 项')
  fireEvent.click(screen.getByText('取消导入'))
  fireEvent.click(await screen.findByText('放弃修改'))
  await waitFor(()=>expect(screen.queryByRole('textbox')).toBeNull())
  expect(window.dispatchEvent(new Event('beforeunload',{cancelable:true}))).toBe(true)
  expect(mocks.save).not.toHaveBeenCalled()
})
it('imports only confirmed matches after preview',async()=>{
  render(<BuildingSortManager/>)
  fireEvent.click(await screen.findByText('一键导入研究部基准顺序表'))
  fireEvent.change(screen.getByRole('textbox'),{target:{value:'二号楼\n不在库内'}})
  fireEvent.click(screen.getByText('预览匹配'))
  await screen.findByText('已匹配 1 栋 · 未匹配 1 项')
  expect(mocks.save).not.toHaveBeenCalled()
  fireEvent.click(screen.getByText('确认导入 1 栋'))
  await waitFor(()=>expect(mocks.save).toHaveBeenCalledOnce())
  expect(mocks.save.mock.calls[0][1].groups).toEqual([{grade_group:'A',submarket:'CBD',ordered_building_ids:['2'],expectedOrderedIds:['1','2']}])
})
it('keeps the failed preview intact until the operator refreshes after a sort conflict',async()=>{
  render(<BuildingSortManager/>)
  fireEvent.click(await screen.findByText('一键导入研究部基准顺序表'))
  fireEvent.change(screen.getByRole('textbox'),{target:{value:'二号楼'}})
  fireEvent.click(screen.getByText('预览匹配'))
  await screen.findByText('已匹配 1 栋 · 未匹配 0 项')
  mocks.save.mockRejectedValueOnce(new Error('楼宇分组或顺序已变动，请刷新后合并调整'))
  fireEvent.click(screen.getByText('确认导入 1 栋'))
  expect(await screen.findByRole('alert')).toHaveTextContent('请刷新后合并调整')
  expect(screen.queryByText('已导入 1 栋楼宇')).toBeNull()
  expect(screen.getByText('确认导入 1 栋')).toBeEnabled()
  fireEvent.click(screen.getByText('放弃修改并重新读取'))
  await screen.findByText('预览匹配')
  expect(screen.queryByText('确认导入 1 栋')).toBeNull()
  expect(screen.getByRole('textbox')).toHaveValue('二号楼')
})

it('列表阅读不取草稿，恢复上次排序仍以原组为校验依据', async () => {
  const ws = formHarness()
  try {
    const rows = [{id:'2',name:'二号楼',grade:'A',submarket:'CBD',sort_order:2},{id:'1',name:'一号楼',grade:'P',submarket:'CBD',sort_order:1}]
    ws.seed(formDraft('buildingSort','A'), { edit: { market: 'CBD', rows, expectedOrderedIds: ['1','2'], requestId: crypto.randomUUID() } })
    const page = render(<BuildingSortManager/>)
    await screen.findByText('继续排序草稿')
    expect(ws.actions).toHaveLength(0)
    fireEvent.click(screen.getByText('继续排序草稿'))
    fireEvent.click(await screen.findByRole('button',{name:'继续编辑'}))
    expect(screen.getAllByRole('listitem')[0]).toHaveTextContent('1二号楼')
    expect(mocks.save).not.toHaveBeenCalled()
    fireEvent.click(screen.getByText('保存整组'))
    await waitFor(()=>expect(mocks.save).toHaveBeenCalledOnce())
    expect(mocks.save.mock.calls[0][1].expectedOrderedIds).toEqual(['1','2'])
    await waitFor(()=>expect(ws.first().status).toBe('archived'))
    page.unmount()
  } finally { ws.restore() }
})
it('重新打开导入预览能找回粘贴文本但不自动导入', async () => {
  const ws = formHarness()
  try {
    ws.seed(formDraft('baselineImport','stock'), {list:'二号楼\n不在库内', preview:null, rebuild:false, originals:[]})
    const page = render(<BuildingSortManager/>)
    fireEvent.click(await screen.findByText('一键导入研究部基准顺序表'))
    fireEvent.click(await screen.findByRole('button',{name:'继续编辑'}))
    expect(screen.getByRole('textbox')).toHaveValue('二号楼\n不在库内')
    fireEvent.click(screen.getByText('预览匹配'))
    await screen.findByText('已匹配 1 栋 · 未匹配 1 项')
    expect(mocks.save).not.toHaveBeenCalled()
    page.unmount()
  } finally { ws.restore() }
})
