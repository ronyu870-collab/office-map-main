import React from 'react'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { formHarness } from '@/src/lib/drafts/__tests__/formHarness'
import { formDraft } from '@/src/lib/drafts/registry'
import { LockManagerModal } from '../modals/LockManagerModal'
const rpc = vi.hoisted(() => vi.fn())
vi.mock('@/src/services/supabaseClient', () => ({ supabase: { rpc } }))
import { UnlockConfirmModal } from '../modals/UnlockConfirmModal'
beforeEach(() => rpc.mockReset())
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals() })
describe('unlock confirmation', () => {
  it('retains confirmation after network failure and allows retry', async () => {
    const confirmed = vi.fn().mockRejectedValueOnce(new Error('网络失败')).mockResolvedValueOnce(undefined)
    render(<UnlockConfirmModal row={{ id: 'synthetic', record_year: 2026, record_quarter: 3 }} onConfirm={confirmed} onCancel={vi.fn()} />)
    fireEvent.change(screen.getByLabelText('锁定记录编辑确认'), { target: { value: '我确认修改数据' } })
    fireEvent.click(screen.getByRole('button', { name: '确认编辑' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('网络失败')
    expect(confirmed).toHaveBeenCalledOnce()
    fireEvent.click(screen.getByRole('button', { name: '确认编辑' }))
    await waitFor(() => expect(confirmed).toHaveBeenCalledTimes(2))
    expect(rpc).not.toHaveBeenCalled()
  })

  it('带锁编辑只保存原因，关闭重开确认文字为空，不会自动编辑或解锁', async () => {
    const workspace = formHarness()
    const row = { id: 731, record_year: 2026, record_quarter: 3 }
    const onConfirm = vi.fn()
    const onCancel = vi.fn()
    const view = <UnlockConfirmModal row={row} onConfirm={onConfirm} onCancel={onCancel} />
    const first = render(view)
    const reason = '复核楼宇面积勘误'
    fireEvent.change(screen.getByLabelText('编辑原因'), { target: { value: reason } })
    fireEvent.change(screen.getByLabelText('锁定记录编辑确认'), { target: { value: '我确认修改数据' } })
    expect(screen.getByRole('button', { name: '确认编辑' })).toBeEnabled()
    fireEvent.click(screen.getByRole('button', { name: '取消' }))
    await waitFor(() => expect(onCancel).toHaveBeenCalledTimes(1))
    first.unmount()
    await waitFor(() => expect(workspace.first()?.data.form).toEqual({ reason }))
    expect(workspace.first().draft_id).toBe(formDraft('rowUnlock', row.id).draftId)
    expect(JSON.stringify(workspace.actions)).not.toContain('我确认修改数据')
    render(view)
    fireEvent.click(await screen.findByRole('button', { name: '继续编辑' }))
    await waitFor(() => expect(screen.getByLabelText('编辑原因')).toHaveValue(reason))
    expect(screen.getByLabelText('锁定记录编辑确认')).toHaveValue('')
    expect(screen.getByRole('button', { name: '确认编辑' })).toBeDisabled()
    expect(onConfirm).not.toHaveBeenCalled()
    expect(rpc).not.toHaveBeenCalled()
    fireEvent.change(screen.getByLabelText('锁定记录编辑确认'), { target: { value: '我确认修改数据' } })
    fireEvent.click(screen.getByRole('button', { name: '确认编辑' }))
    await waitFor(() => expect(onConfirm).toHaveBeenCalledExactlyOnceWith(reason))
    expect(rpc).not.toHaveBeenCalled()
  })

  it('整季恢复保留锁定、解锁两条原因，不恢复解锁确认也不执行', async () => {
    const workspace = formHarness()
    const year = new Date().getFullYear()
    workspace.seed(formDraft('quarterLock'), {
      year, quarter: 2, lockReason: '季度数据复核完毕', unlockReason: '需更正一条原始记录', unlockConfirm: true,
    })
    const onSuccess = vi.fn()
    render(<LockManagerModal onClose={vi.fn()} onSuccess={onSuccess} />)
    fireEvent.click(await screen.findByRole('button', { name: '继续编辑' }))
    await waitFor(() => expect(screen.getByLabelText('锁定原因')).toHaveValue('季度数据复核完毕'))
    expect(screen.queryByRole('button', { name: '确认解锁' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '解锁 ' + year + 'Q2' }))
    expect(screen.getByPlaceholderText('请填写解锁原因（必填）')).toHaveValue('需更正一条原始记录')
    expect(screen.getByRole('button', { name: '确认解锁' })).toBeEnabled()
    expect(onSuccess).not.toHaveBeenCalled()
    expect(rpc).not.toHaveBeenCalled()
  })
})
