'use client'

import * as React from 'react'
import Link from 'next/link'
import { ArrowUpRight } from 'lucide-react'
import { Button } from '@/src/components/ui'
import { authFetch } from './adminRequest'
import { ProfileSection } from './UserActivityOverview'

type StockBuildingItem = {
  id: string
  name: string
  grade: string | null
  submarket: string | null
  district: string | null
}

type FutureSupplyItem = {
  id: string
  name: string
  grade: string | null
  submarket: string | null
  district: string | null
  record_year: number
  record_quarter: number
}

type AssignmentDetailState =
  | { status: 'loading' }
  | { status: 'failed' }
  | { status: 'ready'; stockBuildings: StockBuildingItem[]; futureSupplies: FutureSupplyItem[] }

const INITIAL_VISIBLE = 18

export function UserAssignmentsSection({
  userId,
  revision,
}: {
  userId: string
  revision: number
}) {
  const [expanded, setExpanded] = React.useState(false)
  const [retryCount, setRetryCount] = React.useState(0)
  const requestKey = `${userId}:${revision}:${retryCount}`
  const [result, setResult] = React.useState<{ key: string; data: AssignmentDetailState }>({
    key: '',
    data: { status: 'loading' },
  })

  React.useEffect(() => {
    const controller = new AbortController()
    void authFetch(`/api/admin/users?view=user_assignments&userId=${encodeURIComponent(userId)}`, {
      signal: controller.signal,
    }).then(data => {
      if (controller.signal.aborted) return
      if (!Array.isArray(data?.stockBuildings) || !Array.isArray(data?.futureSupplies)) {
        setResult({ key: requestKey, data: { status: 'failed' } })
        return
      }
      setResult({
        key: requestKey,
        data: {
          status: 'ready',
          stockBuildings: data.stockBuildings as StockBuildingItem[],
          futureSupplies: data.futureSupplies as FutureSupplyItem[],
        },
      })
    }).catch(() => {
      if (!controller.signal.aborted) setResult({ key: requestKey, data: { status: 'failed' } })
    })
    return () => controller.abort()
  }, [userId, requestKey])

  const state = React.useMemo<AssignmentDetailState>(
    () => (result.key === requestKey ? result.data : { status: 'loading' }),
    [result, requestKey],
  )

  const groupedStock = React.useMemo(() => {
    if (state.status !== 'ready') return []
    const visible = expanded ? state.stockBuildings : state.stockBuildings.slice(0, INITIAL_VISIBLE)
    const map = new Map<string, StockBuildingItem[]>()
    for (const item of visible) {
      const market = item.submarket || '未分子市场'
      const list = map.get(market) ?? []
      list.push(item)
      map.set(market, list)
    }
    return [...map.entries()]
  }, [state, expanded])

  const summaryBadge = state.status === 'ready'
    ? `${state.stockBuildings.length} 栋存量 · ${state.futureSupplies.length} 项未来`
    : state.status === 'loading'
      ? '读取中…'
      : '读取失败'

  return (
    <ProfileSection
      title="负责楼宇与未来供应"
      badge={summaryBadge}
      initialOpen
      headerAction={(
        <Link
          href="/admin?section=submissions&tab=assign"
          prefetch={false}
          className="inline-flex h-7 items-center gap-1 rounded px-2 text-xs font-medium text-[var(--cd-color-brand)] transition hover:bg-[var(--cd-color-brand-soft)]"
        >
          前往任务分配交接
          <ArrowUpRight size={13} aria-hidden="true" />
        </Link>
      )}
    >
      {state.status === 'loading' && (
        <p role="status" className="text-xs text-slate-600">正在读取负责项目明细…</p>
      )}

      {state.status === 'failed' && (
        <div className="flex flex-wrap items-center gap-2.5 text-xs text-slate-600">
          <span>暂时无法读取负责项目明细。</span>
          <Button type="button" variant="secondary" size="sm" onClick={() => setRetryCount(c => c + 1)}>
            重试
          </Button>
        </div>
      )}

      {state.status === 'ready' && state.stockBuildings.length === 0 && state.futureSupplies.length === 0 && (
        <p className="text-xs text-slate-600">当前名下未分配存量楼宇或当季/未来供应项目。</p>
      )}

      {state.status === 'ready' && (state.stockBuildings.length > 0 || state.futureSupplies.length > 0) && (
        <div className="space-y-3">
          {groupedStock.length > 0 && (
            <div className="space-y-2">
              {groupedStock.map(([submarket, items]) => (
                <div key={submarket} className="grid grid-cols-1 gap-1.5 sm:grid-cols-[6.5rem_minmax(0,1fr)] sm:items-baseline">
                  <div className="text-xs font-medium text-slate-500">
                    {submarket} <span className="tabular-nums text-slate-400">({items.length})</span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {items.map(item => (
                      <span
                        key={item.id}
                        className="inline-flex items-center gap-1 rounded-md border border-slate-200/80 bg-slate-50 px-2 py-0.5 text-xs text-slate-800"
                      >
                        <span>{item.name}</span>
                        {item.grade && <span className="text-slate-500">{item.grade}</span>}
                      </span>
                    ))}
                  </div>
                </div>
              ))}
              {state.stockBuildings.length > INITIAL_VISIBLE && (
                <button
                  type="button"
                  onClick={() => setExpanded(value => !value)}
                  className="text-xs font-medium text-[var(--cd-color-brand)] hover:underline"
                >
                  {expanded ? '收起部分楼宇' : `展开全部 ${state.stockBuildings.length} 栋存量楼宇`}
                </button>
              )}
            </div>
          )}

          {state.futureSupplies.length > 0 && (
            <div className={`grid grid-cols-1 gap-1.5 sm:grid-cols-[6.5rem_minmax(0,1fr)] sm:items-baseline ${groupedStock.length > 0 ? 'border-t border-slate-100 pt-2.5' : ''}`}>
              <div className="text-xs font-medium text-slate-500">
                未来供应 <span className="tabular-nums text-slate-400">({state.futureSupplies.length})</span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {state.futureSupplies.map(item => (
                  <span
                    key={`${item.id}-${item.record_year}-${item.record_quarter}`}
                    className="inline-flex items-center gap-1.5 rounded-md border border-sky-200/70 bg-sky-50/60 px-2 py-0.5 text-xs text-slate-800"
                  >
                    <span>{item.name}</span>
                    <span className="tabular-nums font-medium text-sky-800">{item.record_year}Q{item.record_quarter}</span>
                  </span>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </ProfileSection>
  )
}
