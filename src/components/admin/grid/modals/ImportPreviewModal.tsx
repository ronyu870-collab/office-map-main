'use client'

import { Button, Dialog } from '@/src/components/ui'
import type { DictBundle, TableConfig } from '../../types'
import type { useXlsxImport } from '../useXlsxImport'

type Import = ReturnType<typeof useXlsxImport>
type Props = Pick<Import, 'cancelImport' | 'confirmImport' | 'uploading'> & {
  children?: React.ReactNode; blocked?: boolean
  preview: NonNullable<Import['preview']>; config: TableConfig; dicts: DictBundle
}

export function ImportPreviewModal({ children, blocked, preview, config, dicts, uploading, cancelImport, confirmImport }: Props) {
  return <Dialog soft open title="导入预检预览" size="md" onOpenChange={open => { if (!open) cancelImport() }}
        footer={<div className="flex flex-wrap gap-2">
          <Button variant="secondary" disabled={uploading} onClick={cancelImport}>关闭</Button>
          <Button disabled={!preview.entries.length || uploading || blocked} onClick={confirmImport}>仅导入通过校验的 {preview.entries.length} 条</Button>
        </div>}>
        <div className="space-y-4 text-sm text-slate-800">
          {children}
          <p className="rounded-lg bg-blue-50 p-3 font-semibold">将新增 {preview.inserted} 条、更新 {preview.updated} 条、错误 {preview.invalid} 行</p>
          {!!preview.invalid && <ul className="max-h-[32dvh] space-y-2 overflow-y-auto break-all text-red-800">
            {preview.errors.map((error, i) => <li key={i}>{error}</li>)}
          </ul>}
          {preview.invalid > 0 && config.table === 'building_metrics' && <p>本次有未通过的记录，不会自动锁定季度。</p>}
          <details>
            <summary className="min-h-11 cursor-pointer">查看通过的记录</summary>
            <ul className="max-h-56 overflow-auto">
              {preview.entries.map(({ line, existing, row }) => <li key={line} className="break-all py-1">
                第 {line} 行 · {existing ? '更新' : '新增'} · {config.cols.filter(col => col.key in row).map(col => {
                  const raw = row[col.key]
                  const value = col.foreignKey ? dicts[col.foreignKey]?.[String(raw)] ?? '已匹配'
                    : col.uploadUnit === 'vacancy-percent' ? Number((Number(raw) * 100).toFixed(6)) + '%'
                    : typeof raw === 'boolean' ? raw ? '是' : '否' : String(raw)
                  return col.label + ' ' + value
                }).join('、')}
              </li>)}
            </ul>
          </details>
        </div>
      </Dialog>
}
