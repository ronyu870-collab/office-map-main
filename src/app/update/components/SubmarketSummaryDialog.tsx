'use client'

import * as React from 'react'
import { Button, Dialog, LoadingState } from '@/src/components/ui'
import type { SystemConfig } from '@/src/lib/system-config/schema'
import { loadReport } from '@/src/components/admin/quarterly-report/data'
import {
  buildReport, formatNumber, formatRate, latestRows, snapshotLabel, type MetricRow, type ReportInput,
} from '@/src/components/admin/quarterly-report/model'

export const grades = { GradeA: 'A', GradeB: 'B', BP: 'BP' } as const
type Tab = keyof typeof grades
const labels = { GradeA: '甲级', GradeB: '乙级', BP: '产业园' }
export type Patch = { id: string; expected: string | null; fields: Partial<MetricRow> }
type Props = {
  report: ReturnType<typeof useMarketReport>
  year: number
  quarter: number
  mobile: boolean
  config: SystemConfig
  initialTab: Tab
  selected: string
  conflictCount: number
  futureCount: number
  getPatches: () => Patch[]
  onClose: () => void
  onSelect: (tab: Tab, name: string) => void
}

// Replace the winning submission only. Null is an explicit clear, absence preserves the original.
export function previewMarkets(input: ReportInput, patches: Patch[], config: SystemConfig) {
  const latest = new Map(latestRows(input.submissions).map(row => [row.building_id, row]))
  for (const { id, expected, fields } of patches) {
    const prior = latest.get(id)
    if (String(prior?.id ?? '') !== String(expected ?? '')) throw new Error('楼宇提交已更新，请刷新填报页后再预览。')
    latest.set(id, {
      id: 'preview-' + id, record_year: input.period.year, record_quarter: input.period.quarter,
      created_at: input.capturedAt, ...prior, ...fields, building_id: id,
    })
  }
  return buildReport({ ...input, submissions: [...latest.values()] }, config).markets
}

async function fetchBase(year: number, quarter: number, config: SystemConfig) {
  let input: ReportInput | undefined
  const report = await loadReport({ year, quarter }, config, undefined, source => { input = source }, 'formal')
  if (!input) throw new Error('缺少汇总数据')
  return { input, markets: report.markets }
}

type Base = Awaited<ReturnType<typeof fetchBase>>

// One snapshot for the pinned row and the dialog. Opening either can refresh
// an expired snapshot, but typing never issues another report request.
export function useMarketReport(year: number, quarter: number, config: SystemConfig,
  scope: string, selected: string, open: boolean) {
  const cache = React.useRef<{ scope: string; expires: number; request: Promise<Base> } | null>(null)
  const [result, setResult] = React.useState<{ scope: string; data: Base | null }>()
  const [retry, setRetry] = React.useState(0)
  const refresh = () => {
    cache.current = null
    setResult(undefined)
    setRetry(n => n + 1)
  }
  React.useEffect(() => {
    if (!open && !selected) return
    let active = true
    if (cache.current?.scope !== scope || cache.current.expires <= Date.now()) {
      cache.current = { scope, expires: Date.now() + 30000, request: fetchBase(year, quarter, config) }
    }
    const entry = cache.current
    entry.request.then(data => {
      if (active) setResult({ scope, data })
    }, () => {
      if (cache.current === entry) cache.current = null
      if (active) setResult({ scope, data: null })
    })
    return () => { active = false }
  }, [year, quarter, config, scope, selected, open, retry])
  const base = result?.scope === scope ? result.data : undefined
  return { base, failed: base === null, refresh }
}

export function SubmarketSummaryDialog({ year, quarter, mobile, config, initialTab, selected, getPatches, conflictCount, futureCount, onClose, onSelect, report }: Props) {
  const [tab, setTab] = React.useState(initialTab)
  const [expanded, setExpanded] = React.useState(false)
  const { base, failed, refresh } = report
  const preview = React.useMemo(() => {
    if (!base) return null
    try {
      const patches = getPatches()
      const markets = patches.length ? previewMarkets(base.input, patches, config) : base.markets
      return { markets, count: patches.length }
    } catch (error) {
      return { error: error instanceof Error ? error.message : '请检查未提交的数据。' }
    }
  }, [base, config, getPatches])

  const rows = preview?.markets?.find(group => group.key === grades[tab])?.rows ?? []
  const columns = ['子市场', '已交/计入', '存量 (㎡)', '净吸纳量 (㎡)', '平均空置率',
    ...(expanded ? ['空置环比 (pp)', '空置同比 (pp)'] : []), '平均租金',
    ...(expanded ? ['租金环比', '租金同比'] : [])]
  return <Dialog open onOpenChange={onClose} title={year + ' Q' + quarter + ' 子市场汇总'}
    size="xl" presentation={mobile ? 'fullscreen' : 'dialog'}>
    {base && <div className="flex flex-wrap items-center gap-x-3 text-xs text-slate-600">
      <span>数据更新于 {snapshotLabel(base.input.capturedAt)}（北京时间）</span>
      <button type="button" className="min-h-9 px-1 text-sm text-[#003e7e] hover:underline"
        onClick={refresh}>刷新</button>
    </div>}
    {conflictCount > 0 && <p role="status" className="mb-2 text-sm text-amber-800">
      已跳过 {conflictCount} 栋冲突草稿，按最新正式提交统计。请先解决冲突后再计入预览。
    </p>}
    {failed ? <div role="alert">汇总加载失败。<Button variant="secondary" onClick={refresh}>重试</Button></div> : !preview ? <LoadingState label="正在加载子市场汇总" rows={4} /> :
      preview.error ? <p role="alert">{preview.error}</p> : <>
        <p className="text-sm text-slate-700">
          {preview.count ? <strong className="font-semibold text-amber-800">实时预览 · 含 {preview.count} 栋未提交修改</strong> : '按本季最新正式提交统计'}
          {futureCount > 0 && ' · 另有 ' + futureCount + ' 栋未来供应修改未计入'}
        </p>
        <div className="my-3 flex flex-wrap items-center gap-1">
          {(Object.keys(grades) as Tab[]).map(key => <button key={key} type="button" aria-pressed={key === tab}
            onClick={() => setTab(key)} className="min-h-10 rounded-md px-3 text-sm aria-pressed:bg-slate-100 aria-pressed:font-semibold aria-pressed:text-[#003e7e]">{labels[key]}</button>)}
          <button type="button" className="ml-auto min-h-10 text-sm text-[#003e7e]" aria-expanded={expanded}
            onClick={() => setExpanded(!expanded)}>{expanded ? '收起环同比' : '展开环同比'}</button>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full whitespace-nowrap text-right text-[13px] tabular-nums">
            <thead className="bg-slate-100 text-slate-700"><tr>{columns.map(name =>
              <th key={name} className="px-2 py-3 font-semibold first:sticky first:left-0 first:bg-slate-100 first:text-left">{name}</th>)}</tr></thead>
            <tbody>{[...rows.slice(1), ...rows.slice(0, 1)].map(row => {
              const highlight = tab === initialTab && row.name === selected
              const select = () => onSelect(tab, row.name)
              const values = [row.current.count + '/' + row.trackedCount, formatNumber(row.stockArea, 0),
                formatNumber(row.netAbsorption, 0), formatRate(row.current.vacancy),
                ...(expanded ? [formatRate(row.vacancyChange, true, true), formatRate(row.vacancyYoyChange, true, true)] : []),
                formatNumber(row.current.rent), ...(expanded ? [formatRate(row.rentChange, true), formatRate(row.rentYoyChange, true)] : [])]
              return <tr key={row.total ? 'total' : 'market-' + row.name} onClick={row.total ? undefined : select}
                className={'border-b border-slate-200 ' + (row.total ? 'bg-slate-100 font-semibold' :
                  'cursor-pointer hover:bg-slate-50 ' + (highlight ? 'bg-blue-50 text-[#003e7e]' : 'bg-white'))}>
                <th scope="row" className="sticky left-0 bg-inherit px-2 text-left font-medium">{row.total ? labels[tab] + '合计' :
                  <button type="button" className="min-h-11 text-[#003e7e] hover:underline">{row.name}</button>}</th>
                {values.map((value, i) => <td key={columns[i + 1]} className="px-2 py-3">{value}</td>)}
              </tr>
            })}</tbody>
          </table>
        </div>
        <p className="mt-3 text-xs leading-5 text-slate-600">本季含已交后转免填或退出的楼宇，历史对比只计正式数据。<br />甲级含超甲。净有效租金按面积加权（元/㎡/月）。{expanded && '空置率变化单位为百分点。'}{preview.count ? '已交栋数按预览提交后计算。' : ''}</p>
      </>}
  </Dialog>
}
