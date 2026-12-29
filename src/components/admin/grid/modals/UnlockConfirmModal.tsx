'use client'
import { useFormDraft } from '@/src/hooks/useFormDraft'
import { FormDraftPanel } from '@/src/components/drafts/FormDraftPanel'
import { formDraft } from '@/src/lib/drafts/registry'
import React, { useState, useRef } from 'react'
import { supabase } from '@/src/services/supabaseClient'
import { Button, Dialog, Input } from '@/src/components/ui'

interface UnlockConfirmModalProps {
  row: any
  onConfirm: () => void | Promise<void>
  onCancel: () => void
}

export function UnlockConfirmModal({ row, onConfirm, onCancel }: UnlockConfirmModalProps) {
  const [confirmText, setConfirmText] = useState('')
  const [loading, setLoading] = useState(false)
  const busy = useRef(false)
  const [error, setError] = useState('')

  const [reason, setReason] = useState('')
  const draft = useFormDraft({
    form: formDraft('rowUnlock', row.id), value: { reason }, dirty: !!reason,
    onRecover: item => { setReason(item.reason); setConfirmText('') },
  })
  const name = row._displayName || row.name || row.id

  async function handleConfirm() {
    if (confirmText !== '我确认修改数据' || busy.current) return
    busy.current = true; setLoading(true); setError('')
    try {
      const revision = reason || draft.offered ? await draft.prepare({ reason }) : null
      const { error } = await supabase.rpc(reason.trim() ? 'unlock_row_with_reason' : 'unlock_row', {
        p_id: row.id, ...(reason.trim() && { p_reason: reason.trim() }),
      })
      if (error) throw error
      if (revision) await draft.complete(revision)
      setConfirmText('')
      await onConfirm()
    } catch (error) { setError(String((error as any)?.message ?? '解锁失败，请重试')) }
    finally { busy.current = false; setLoading(false) }
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !busy.current) void draft.waitLocal().then(onCancel).catch(() => setError('请先导出草稿。')) }} dismissible={!loading} title="解锁编辑确认" size="sm">
        <div className="space-y-3">
          <p className="text-xs text-zinc-600">
            即将解锁 <span className="font-semibold text-zinc-900">{name}</span> 的 {row.record_year}Q{row.record_quarter} 数据。
          </p>
          <FormDraftPanel draft={draft} />
          <Input aria-label="解锁原因" placeholder="解锁原因（选填）" disabled={loading} maxLength={500}
            value={reason} onChange={event => setReason(event.target.value)} />
          <p className="text-xs text-amber-700 bg-amber-50 rounded px-2 py-1.5">
            请在下方输入"我确认修改数据"以继续。
          </p>
          {error && <p role="alert" className="text-sm text-[var(--cd-color-danger)]">{error}</p>}
          <Input
            type="text"
            placeholder="输入：我确认修改数据"
            value={confirmText}
            onChange={e => setConfirmText(e.target.value)}
            aria-label="解锁确认文字"
            disabled={loading}
            className="min-h-11"
            autoFocus
          />
          <div className="flex gap-2 pt-1">
            <Button
              onClick={handleConfirm}
              disabled={confirmText !== '我确认修改数据' || loading}
              className="min-h-11 flex-1"
            >
              {loading ? '处理中...' : '确认解锁并编辑'}
            </Button>
            <Button
              variant="secondary"
              className="min-h-11"
              disabled={loading}
              onClick={() => void draft.waitLocal().then(onCancel).catch(() => setError('请先导出草稿。'))}
            >
              取消
            </Button>
          </div>
        </div>
    </Dialog>
  )
}
