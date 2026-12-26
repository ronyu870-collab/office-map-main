'use client'

import { useEffect, useRef, useState } from 'react'
import { saveAs } from 'file-saver'
import { Button, Dialog } from '@/src/components/ui'
import { backupScope, BUSINESS_TABLE_SNAPSHOT_LABEL, BUSINESS_TABLE_SNAPSHOT_SCOPE, businessTableSnapshotFilename } from '@/src/lib/adminBackup'
import { adminRequest, authFetch } from './adminRequest'
import { useAdminOperator } from '@/src/app/admin/adminOperatorEmail'

export function BackupModal({ onClose }: { onClose: () => void }) {
  const operator = useAdminOperator()
  const [tables, setTables] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const working = useRef(false)
  const [attempt, setAttempt] = useState(0)
  const [error, setError] = useState('')
  useEffect(() => {
    const controller = new AbortController()
    void authFetch('/api/admin/backup', { signal: controller.signal })
      .then(data => {
        if (controller.signal.aborted) return
        if (!Array.isArray(data?.tables) || !data.tables.length ||
          !data.tables.every((item: unknown) => typeof item === 'string' && item.trim()) ||
          new Set(data.tables).size !== data.tables.length) throw new Error()
        setTables(data.tables)
      })
      .catch(() => { if (!controller.signal.aborted) setError('无法核对导出范围，请重新加载后再试。') })
    return () => controller.abort()
  }, [attempt])
  async function download() {
    if (!operator || !tables.length || working.current) return
    working.current = true
    setBusy(true)
    setError('')
    try {
      const response = await adminRequest('/api/admin/backup', {
        method: 'POST', body: JSON.stringify({ confirm: true, tables, operatorId: operator.userId }),
      })
      if (!response.ok || response.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/zip') throw new Error()
      const blob = await response.blob()
      if (!blob.size) throw new Error()
      saveAs(blob, businessTableSnapshotFilename())
      onClose()
    } catch { setError('未能完成导出，请重新核对范围后再试。') }
    finally { working.current = false; setBusy(false) }
  }
  return <Dialog soft open dismissible={!busy} title={BUSINESS_TABLE_SNAPSHOT_LABEL} size="md" onOpenChange={open => { if (!open && !busy) onClose() }}
    footer={<Button disabled={!tables.length || !operator || busy} onClick={download}>{busy ? '正在核对并打包…' : '确认导出并下载 ZIP'}</Button>}>
    <div className="space-y-4 text-sm text-slate-800">
      <p className="break-all">当前管理员 · {operator?.email}</p>
      {tables.length > 0 ? <>
        <p>导出以下 {tables.length} 张表的全部记录，含个人信息和历史记录。请妥善保管下载文件。</p>
        <ul className="grid grid-cols-2 gap-3 break-words rounded-[var(--cd-radius-lg)] bg-[var(--cd-color-surface-alt)] p-4 sm:grid-cols-3">
          {backupScope(tables).map(item => <li key={item.table}>{item.label}</li>)}
        </ul>
        <p>{BUSINESS_TABLE_SNAPSHOT_SCOPE} 登录凭据与附件原件不在导出范围内。</p>
      </> : !error && <p>正在核对导出范围…</p>}
      {error && <div className="flex flex-wrap items-center gap-2">
        <p role="alert" className="text-[var(--cd-color-danger)]">{error}</p>
        <Button variant="secondary" disabled={busy} onClick={() => { setTables([]); setError(''); setAttempt(value => value + 1) }}>
          重新核对范围
        </Button>
      </div>}
    </div>
  </Dialog>
}
