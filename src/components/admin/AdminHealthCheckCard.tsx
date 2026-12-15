'use client'

import { useId, useState } from 'react'
import { ChevronDown } from 'lucide-react'
import useSWR from 'swr'
import Link from 'next/link'
import { Button, Dialog } from '@/src/components/ui'
import { useAdminOperator } from '@/src/app/admin/adminOperatorEmail'
import { evaluatePermission } from '@/src/lib/permissions'
import { usePermissionContext } from '@/src/lib/system-config/client'
import { authFetch } from './adminRequest'

type Project = { id: string; name: string }
type Recovery = { cleanupId: string; count: number; createdAt?: string }
type Health = {
  coordinates: Project[]; area: Project[]; dormant: number; unassigned: number; snapshot: string
  inactive: (Project & { assignments: number; drafts: number })[]
  recovery?: Recovery | null
}
const path = '/api/admin/health-check'
function useHealth() {
  const operator = useAdminOperator()
  const allowed = evaluatePermission(usePermissionContext(), 'manage') && !!operator
  const read = useSWR<Health>(allowed ? [path, operator.userId, operator.sessionId] : null,
    () => authFetch(path), { shouldRetryOnError: false, revalidateOnMount: true })
  return { ...read, allowed }
}
const link = 'inline-flex min-h-11 items-center gap-2 rounded-lg px-2 text-blue-900 hover:bg-blue-100 focus-visible:outline-2'
export function AdminHealthCheckCard() {
  const { data, allowed, error, mutate, isValidating } = useHealth()
  const controlsId = useId()
  const [expanded, setExpanded] = useState(false)
  const [review, setReview] = useState<Health | null>(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [failure, setFailure] = useState('')
  if (!allowed) return null
  async function clear() {
    if (!review || busy || !window.confirm('确认清理这些分配和草稿条目？本次记录可以恢复。')) return
    setBusy(true)
    setFailure('')
    setMessage('')
    try {
      const result = await authFetch(path, { method: 'POST', body: JSON.stringify({ confirm: true, snapshot: review.snapshot }) })
      await mutate(current => current && { ...current, inactive: [], recovery: { cleanupId: result.cleanupId, count: result.cleared } }, false)
      setMessage('已清理 ' + result.cleared + ' 条记录')
    } catch (error) { setFailure(error instanceof Error ? error.message : '清理结果未确认，请刷新后重新核对。') }
    finally { setBusy(false); setReview(null); void mutate() }
  }
  async function restore(cleanupId: string) {
    if (busy) return
    setBusy(true)
    setFailure('')
    setMessage('')
    try {
      const result = await authFetch(path, { method: 'PATCH', body: JSON.stringify({ cleanupId }) })
      await mutate(current => current && { ...current, recovery: null }, false)
      setMessage('已恢复 ' + result.restored + ' 条记录')
    } catch (error) { setFailure(error instanceof Error ? error.message : '恢复结果未确认，请刷新后重新核对。') }
    finally { setBusy(false); void mutate() }
  }
  const issues = data && [
    ['缺地图坐标', data.coordinates.length, 'buildings-materials&filter=missing_coords'],
    ['面积缺失', data.area.length, 'buildings-materials&filter=missing_area'],
    ['未分配负责人', data.unassigned, 'submissions&tab=assign&filter=unassigned'],
    ['超180天未登录', data.dormant, 'users&filter=dormant'],
  ] as const
  const pending = issues && data ? issues.reduce((total, [, count]) => total + count, data.inactive.length) : null
  const cleanupId = data?.recovery?.cleanupId
  return <section className="max-h-[40dvh] shrink-0 overflow-y-auto bg-[#eaf1f6] px-3 py-1 text-sm text-slate-800 sm:flex sm:items-center sm:gap-x-3 sm:px-5" aria-label="全站数据健康体检">
    <div className="flex min-w-0 items-center justify-between gap-2 sm:hidden">
      <h2 className="min-w-0 truncate font-semibold">
        全站健康体检<span className="ml-1 font-normal text-slate-700"> · {error ? '读取失败' : pending === null ? '正在检查' : `${pending} 项待处理`}</span>
      </h2>
      <button type="button" className="inline-flex min-h-11 shrink-0 items-center gap-1 rounded-lg px-2 font-medium text-blue-900 hover:bg-blue-100 focus-visible:outline-2"
        aria-label={expanded ? '收起体检' : '展开体检'} aria-expanded={expanded} aria-controls={controlsId}
        onClick={() => setExpanded(!expanded)}>
        {expanded ? '收起' : '展开'}<ChevronDown size={16} aria-hidden="true" className={expanded ? 'rotate-180' : undefined} />
      </button>
    </div>
    <h2 className="hidden shrink-0 font-semibold sm:block">全站数据健康体检</h2>
    <div id={controlsId} className={`flex min-w-0 flex-wrap items-center gap-x-3 sm:flex-1 ${expanded ? '' : 'max-sm:hidden'}`}>
      {error ? <p role="alert">体检读取失败</p> : issues && data && <>
        {issues.map(([label, count, target]) => <Link key={label} href={'/admin?section=' + target} prefetch={false} className={link}>
          {label}<strong className={count ? 'text-amber-900' : ''}>{count}</strong>
        </Link>)}
        <button className={link} disabled={busy || !data.inactive.length} onClick={() => setReview(data)}>
          停用楼宇残留<strong>{data.inactive.length}</strong>
        </button>
      </>}
      {cleanupId && <button className={link} disabled={busy}
        onClick={() => void restore(cleanupId)}>恢复最近一次清理</button>}
      <button className={`${link} sm:ml-auto`} disabled={isValidating} onClick={() => void mutate()}>
        {isValidating ? '体检中…' : '刷新体检'}
      </button>
      {message && <p role="status">{message}</p>}
      {failure && <p role="alert" className="text-red-700">{failure}</p>}
    </div>
    {review && <Dialog soft open title="清理停用楼宇残留" size="md" onOpenChange={value => { if (!value && !busy) setReview(null) }}
      footer={<Button variant="danger" disabled={busy} onClick={clear}>{busy ? '正在清理…' : '清理这些记录'}</Button>}>
      <p>将清理下列楼宇的分配和草稿条目。其他楼宇及正式填报会保留。</p>
      <ul className="mt-4 space-y-3 text-sm">{review.inactive.map(row => <li key={row.id} className="flex flex-wrap justify-between gap-2">
        <strong>{row.name}</strong><span>分配 {row.assignments} 条 · 草稿 {row.drafts} 条</span>
      </li>)}</ul>
    </Dialog>}
  </section>
}

export function BuildingHealthList({ filter }: { filter: string | null }) {
  const { data, allowed, error, mutate } = useHealth()
  if (!allowed) return null
  const repair = '/admin?section=database&tab=tables&repair='
  return <section className="h-full overflow-y-auto p-4 text-sm text-slate-800 sm:p-6">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="text-lg font-semibold">楼宇档案</h2>
      <Link href={repair + 'buildings'} className={link}>管理全部存量楼宇</Link>
    </div>
    {error ? <button className={link} onClick={() => void mutate()}>无法读取，重新检查</button> : !data ? <p>正在核对楼宇…</p> :
      (['coordinates', 'area'] as const).filter(key => filter !== 'coordinates' && filter !== 'area' || key === filter).map(key =>
        <div key={key} className="mt-5">
          <h3 className="mb-3 font-semibold">{key === 'coordinates' ? '缺地图坐标' : '缺可租面积或最近季度总面积'} · {data[key].length} 栋</h3>
          <ul className="divide-y divide-slate-200">{data[key].map(row => {
            const name = '&name=' + encodeURIComponent(row.name)
            return <li key={row.id} className="flex flex-wrap items-center gap-x-3 py-2">
              <span className="mr-auto break-all">{row.name}</span>
              <Link className={link} href={repair + 'buildings' + name}>{key === 'coordinates' ? '补坐标' : '补可租面积'}</Link>
              {key === 'area' && <Link className={link} href={repair + 'building_metrics' + name}>补季度总面积</Link>}
            </li>
          })}</ul>
        </div>)}
  </section>
}
