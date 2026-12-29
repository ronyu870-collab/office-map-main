'use client'
import { useFormDraft } from '@/src/hooks/useFormDraft'
import { FormDraftPanel } from '@/src/components/drafts/FormDraftPanel'
import { formDraft } from '@/src/lib/drafts/registry'
import React, { useState, useRef } from 'react'
import type { GridRecord } from '../recordModel'
import { Button, Dialog, Input } from '@/src/components/ui'

interface UnlockConfirmModalProps {
  row: GridRecord
  isDemo?: boolean
  onConfirm: (reason: string) => void | Promise<void>
  onCancel: () => void
}

export function UnlockConfirmModal({ row, isDemo = false, onConfirm, onCancel }: UnlockConfirmModalProps) {
  const [confirmText, setConfirmText] = useState('')
  const [loading, setLoading] = useState(false)
  const busy = useRef(false)
  const [error, setError] = useState('')

  const [reason, setReason] = useState('')
  // Keep the original draft ID. The current editor never removes a row lock.
  const draft = useFormDraft({
    form: formDraft('rowUnlock', row.id ?? ''), enabled: !isDemo && row.id != null, value: { reason }, dirty: !!reason,
    onRecover: item => {
      if (typeof item.reason !== 'string' || item.reason.length > 500) throw new Error('请重新填写编辑原因。')
      setReason(item.reason)
      setConfirmText('')
    },
  })
  const name = isDemo ? '受保护项目' : String(row._displayName || row.name || row.id || '')
  const blocked = loading || draft.busy
  async function close() {
    if (blocked || busy.current) return
    try { await draft.waitLocal(); onCancel() }
    catch { setError('本机草稿未保存，请先导出草稿。') }
  }
  async function handleConfirm() {
    if (confirmText !== '我确认修改数据' || busy.current || blocked || draft.offered) return
    busy.current = true
    setLoading(true)
    setError('')
    try {
      const revision = reason ? await draft.prepare({ reason }) : null
      await onConfirm(reason.trim())
      if (revision) await draft.complete(revision)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '未能打开编辑，请重试。')
    } finally {
      busy.current = false
      setLoading(false)
    }
  }

  return (
    <Dialog open title="编辑锁定记录" size="sm" dismissible={!blocked} onOpenChange={open => { if (!open) void close() }}
      footer={<>
        <Button variant="secondary" disabled={blocked} onClick={() => void close()}>取消</Button>
        <Button disabled={blocked || draft.offered || confirmText !== '我确认修改数据'} onClick={handleConfirm}>确认编辑</Button>
      </>}>
      <div className="space-y-3 text-sm">
        <p className="font-semibold">{name} · {row.record_year}Q{row.record_quarter}</p>
        <p>编辑和取消都不会解锁。保存时将核对原版本并一次写入修改，完成后仍保持锁定。</p>
        <FormDraftPanel draft={draft} />
        <Input aria-label="编辑原因" placeholder="编辑原因（选填）" disabled={blocked} maxLength={500}
          value={reason} onChange={event => setReason(event.target.value)} />
        <label className="block">输入“我确认修改数据”继续
          <Input aria-label="锁定记录编辑确认" className="mt-2 min-h-11" disabled={blocked}
            value={confirmText} onChange={event => setConfirmText(event.target.value)} />
        </label>
        {error && <p role="alert" className="text-sm text-[var(--cd-color-danger)]">{error}</p>}
      </div>
    </Dialog>
  )
}
