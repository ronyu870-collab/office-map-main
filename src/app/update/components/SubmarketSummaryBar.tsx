import * as React from 'react'
import { Pin } from 'lucide-react'
import { formatNumber, formatRate, gradeOf, previousPeriod, type Aggregate } from '@/src/components/admin/quarterly-report/model'
import type { SystemConfig } from '@/src/lib/system-config/schema'
import { grades, previewMarkets, type Patch, type useMarketReport } from './SubmarketSummaryDialog'

type Props = {
  report: ReturnType<typeof useMarketReport>
  name: string
  tab: keyof typeof grades
  config: SystemConfig
  getPatches: (scope: Set<string>) => Patch[]
  conflicts: string[]
}

function values(data?: Aggregate, area = data?.totalArea) {
  return [formatNumber(data?.rent ?? null), formatNumber(area ?? null, 0),
    formatNumber(data?.vacantArea ?? null, 0), formatRate(data?.vacancy ?? null)]
}

const labels = ['平均租金', '总供应面积', '总空置面积', '空置率']

export function SubmarketSummaryBar({ report, name, tab, config, getPatches, conflicts }: Props) {
  const { base, failed, refresh } = report
  // Narrow the preview before recalculation. Owner, search and status filters
  // affect the working list, never the market's denominator.
  const scope = React.useMemo(() => {
    if (!base) return
    const { input } = base
    const buildings = input.buildings.filter(b => gradeOf(b.grade) === grades[tab] && (b.submarket?.trim() || '未分类') === name)
    const ids = new Set(buildings.map(b => b.id))
    return { ids, input: {
      ...input, buildings, assignments: [], users: [], yoyMetrics: [],
      submissions: input.submissions.filter(r => ids.has(r.building_id)),
      previousMetrics: input.previousMetrics.filter(r => ids.has(r.building_id)),
    } }
  }, [base, name, tab])

  const preview = React.useMemo(() => {
    if (!scope || !base) return
    try {
      const patches = getPatches(scope.ids)
      const markets = patches.length ? previewMarkets(scope.input, patches, config) : base.markets
      const row = markets.find(g => g.key === grades[tab])?.rows.find(r => !r.total && r.name === name)
      return { row, edited: patches.length > 0, conflict: conflicts.some(id => scope.ids.has(id)) }
    } catch (error) {
      return { error: error instanceof Error ? error.message : '请检查未提交的数据。' }
    }
  }, [base, config, conflicts, getPatches, name, scope, tab])

  const period = base?.input.period
  const row = preview?.row
  const partialRent = row && row.current.rentCount < row.trackedCount
  const partialVacancy = row && row.current.vacancyCount < row.trackedCount
  const quarters = period && [
    { quarter: previousPeriod(period), metrics: values(row?.previous) },
    { quarter: period, metrics: values(row?.current, row?.stockArea) },
  ]
  return <section title="平均租金只计面积和净有效租金均有效的楼宇，按面积加权，单位为元/㎡/月。空置率只计总面积和空置面积均有效的楼宇。总供应面积不含未来供应。" aria-label={name + ' 汇总'}
    className="flex flex-wrap items-center gap-1 border-b-2 border-[#6da7dd] bg-[#e7f2ff] px-2 py-1.5 text-xs font-medium text-[#123b63] tabular-nums xl:flex-nowrap xl:gap-4 xl:px-4 xl:py-2">
    <div className="flex min-w-0 items-center flex-wrap gap-x-1.5 gap-y-0.5 xl:w-[18%] xl:shrink-0">
      <Pin size={16} aria-hidden className="shrink-0 rotate-45 text-[#0067b9]" />
      <strong className="truncate text-sm font-semibold xl:text-base" title={name}>{name} 汇总</strong>
      {preview?.edited && <span className="shrink-0 text-[#005099]">含未提交</span>}
      {(partialRent || partialVacancy) && <div className="flex flex-wrap gap-x-1.5 gap-y-0.5">
        {partialRent && <span className="shrink-0">本季租金计入 {row.current.rentCount}/{row.trackedCount} 栋</span>}
        {partialVacancy && <span className="shrink-0">本季空置计入 {row.current.vacancyCount}/{row.trackedCount} 栋</span>}
      </div>}
      {preview && !preview.error && !row?.trackedCount && <span>本季暂无计入的存量楼宇</span>}
      {preview?.conflict && <span className="text-amber-900">已跳过冲突</span>}
    </div>
    {failed ? <button type="button" className="min-h-11 underline" onClick={refresh}>汇总加载失败，重试</button>
      : preview?.error ? <span role="alert">{preview.error}</span>
      : !quarters ? <span>正在汇总…</span> :
      <div className="grid w-full min-w-0 grid-cols-1 gap-1 xl:flex-1 xl:grid-cols-2 xl:gap-0">
        {quarters.map(({ quarter, metrics }, index) => (
          <div key={quarter.quarter} aria-label={quarter.year + ' Q' + quarter.quarter} role="group"
            className="grid grid-cols-[auto_1fr_1.4fr_1.4fr_1fr] items-center gap-1 text-right xl:border-l xl:border-[#bdd6ef] xl:px-4">
            <span className="text-center font-semibold text-[#005099] xl:text-sm">
              {period?.quarter === 1 && <span className="block text-xs">{quarter.year}</span>}
              Q{quarter.quarter}
            </span>
            {metrics.map((value, i) => <div key={labels[i]}>
              <span className={index ? 'hidden xl:block' : 'block'}>{labels[i]}{(i === 1 || i === 2) && <span className="hidden sm:inline"> (㎡)</span>}</span>
              <strong className="block font-semibold text-[#102f50] sm:text-sm xl:text-base">{value}</strong>
            </div>)}
          </div>
        ))}
      </div>}
  </section>
}
