'use client'

import { useState } from 'react'
import { Button, Dialog } from '@/src/components/ui'
import type { DictBundle, TableConfig } from '../../types'
import type { useXlsxImport } from '../useXlsxImport'

type Import = ReturnType<typeof useXlsxImport>
type Props = Pick<Import, 'confirmImport' | 'uploading'> & {
  cancelImport: () => void
  children?: React.ReactNode; blocked?: boolean
  preview: NonNullable<Import['preview']>; config: TableConfig; dicts: DictBundle
}
type Row = Record<string, unknown>

function dealSummary(row: Row) {
  const quarter = [row.transaction_year, row.transaction_quarter].filter(Boolean).join('')
  const period = row.transaction_date || quarter || '期间不明'
  return [
    row.company, row.new_building, row.area_sqm != null && `${row.area_sqm} ㎡`, period, row.floor_info || row.floor,
    row.face_rent != null && `表面租金 ${row.face_rent}`, row.effective_rent != null && `有效租金 ${row.effective_rent}`,
  ].filter(Boolean).join(' · ')
}

function OldDeals({ rows }: { rows: Row[] }) {
  const [limit, setLimit] = useState(3)
  if (!rows.length) return null
  return <ul aria-label="旧成交" className="mt-1 space-y-1 text-sm text-slate-700">
    {rows.slice(0, limit).map(row => <li key={String(row.id)}>旧成交 · {dealSummary(row)}</li>)}
    {rows.length > limit && <li><button type="button" className="text-primary underline" onClick={() => setLimit(n => n + 20)}>
      查看更多旧成交（余 {rows.length - limit} 条）
    </button></li>}
  </ul>
}

function ErrorSummary({ errors }: { errors: string[] }) {
  const groups = new Map<string, number>()
  for (const error of errors) {
    const problem = error.replace(/^第 \d+ 行 - /, '').split('：')[0]
    groups.set(problem, (groups.get(problem) ?? 0) + 1)
  }
  if (!groups.size) return null
  return <section aria-label="错误汇总" className="space-y-1 text-red-800">
    <p className="font-medium">校验错误共 {errors.length} 处</p>
    <ul className="flex flex-wrap gap-x-4 gap-y-1">
      {Array.from(groups, ([problem, count]) => <li key={problem}>{problem} · {count} 处</li>)}
    </ul>
    <details open={errors.length <= 5}>
      <summary className="cursor-pointer py-2">查看出错行和原因</summary>
      <ul className="max-h-[32dvh] space-y-2 overflow-y-auto break-words">
        {errors.map((error, i) => <li key={i}>{error}</li>)}
      </ul>
    </details>
  </section>
}

export function ImportPreviewModal({ children, blocked, preview, config, dicts, uploading, cancelImport, confirmImport }: Props) {
  const { entries, invalid, reviews, quarters } = preview
  const [reviewLimit, setReviewLimit] = useState(30)
  const lock = config.table === 'building_metrics' && !invalid && quarters.length > 0
  const priorDeals = config.table === 'lease_transactions' ? entries.filter(item => item.existing) : []
  return <Dialog soft open title="导入预检预览" size="lg" dismissible={!uploading}
    onOpenChange={open => { if (!open && !uploading) cancelImport() }}
    footer={<>
      <Button variant="secondary" disabled={uploading} onClick={cancelImport}>取消</Button>
      <Button disabled={!entries.length || uploading || blocked} onClick={confirmImport}>
        {lock ? `导入 ${entries.length} 条并锁定 ${quarters.length} 个季度` : `仅导入通过校验的 ${entries.length} 条`}
      </Button>
    </>}>
    <div className="space-y-4 break-words text-sm leading-6 text-slate-800">
      {children}
      <p className="rounded-lg bg-blue-50 px-3 py-2 font-medium">
        将新增 {preview.inserted} 条、更新 {preview.updated} 条，跳过 {invalid} 行
      </p>
      {lock && <section aria-label="整季锁定范围" className="rounded-lg bg-amber-50 px-3 py-2 text-amber-950">
        <p className="font-medium">全部导入成功后将锁定整季，包含本次未导入的项目。</p>
        <ul>
          {quarters.map(({ year, quarter, existing, inserted }) => <li key={`${year}Q${quarter}`}>
            {year}Q{quarter} · 预计锁定 {existing + inserted} 行（现有 {existing} 行，本次新增 {inserted} 行）
          </li>)}
        </ul>
      </section>}
      {invalid > 0 && config.table === 'building_metrics' && <p>本次有未通过的记录，不会自动锁定季度。</p>}
      {reviews.length > 0 && <section aria-label="待复核成交">
        <h3 className="font-medium text-amber-900">{reviews.length} 行需人工复核，已从本次导入中排除</h3>
        <ul className="max-h-[36dvh] divide-y divide-slate-200 overflow-y-auto">
          {reviews.slice(0, reviewLimit).map(({ line, reason, matches }) => <li key={line} className="py-2">
            <p>第 {line} 行 · {reason}</p>
            <OldDeals rows={matches} />
          </li>)}
        </ul>
        {reviews.length > reviewLimit && <button type="button" className="text-primary underline" onClick={() => setReviewLimit(n => n + 30)}>
          查看更多待复核行（余 {reviews.length - reviewLimit} 行）
        </button>}
      </section>}
      <ErrorSummary errors={preview.errors} />
      {priorDeals.length > 0 && <section aria-label="待更新的成交">
        <h3 className="font-medium">请核对将被更新的 {priorDeals.length} 条成交</h3>
        <ul className="max-h-[36dvh] divide-y divide-slate-200 overflow-y-auto">
          {priorDeals.map(({ line, existing, row }) => <li key={line} className="py-2">
            <p>第 {line} 行 · {row.transaction_date && existing?.transaction_date ? '按成交日期匹配' : '按年份和季度匹配'}</p>
            <OldDeals rows={[existing!]} />
          </li>)}
        </ul>
      </section>}
      {entries.length > 0 && <details>
        <summary className="min-h-11 cursor-pointer">查看通过的记录</summary>
        <ul className="max-h-56 overflow-auto">
          {entries.map(({ line, existing, row }) => <li key={line} className="break-all py-1">
            第 {line} 行 · {existing ? '更新' : '新增'} · {config.cols.filter(col => col.key in row).map(col => {
              const raw = row[col.key]
              const value = col.foreignKey ? dicts[col.foreignKey]?.[String(raw)] ?? '已匹配'
                : col.uploadUnit === 'vacancy-percent' ? Number((Number(raw) * 100).toFixed(6)) + '%'
                : typeof raw === 'boolean' ? raw ? '是' : '否' : String(raw)
              return col.label + ' ' + value
            }).join('、')}
          </li>)}
        </ul>
      </details>}
    </div>
  </Dialog>
}
