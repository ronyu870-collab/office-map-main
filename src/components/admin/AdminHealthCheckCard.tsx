'use client'

import { useState } from 'react'
import useSWR from 'swr'
import Link from 'next/link'
import { Button, Dialog } from '@/src/components/ui'
import { useAdminOperator } from '@/src/app/admin/adminOperatorEmail'
import { evaluatePermission } from '@/src/lib/permissions'
import { usePermissionContext } from '@/src/lib/system-config/client'
import { authFetch } from './adminRequest'

type Project = { id: string; name: string }
type Health = {
  coordinates: Project[]; area: Project[]; dormant: number; unassigned: number; snapshot: string
  inactive: (Project & { assignments: number; drafts: number })[]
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
  const [review, setReview] = useState<Health | null>(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  if (!allowed) return null
  async function clear() {
    if (!review || busy || !window.confirm('确认清理这些分配和草稿条目？清理后无法恢复。')) return
    setBusy(true)
    try {
      const result = await authFetch(path, { method: 'POST', body: JSON.stringify({ confirm: true, snapshot: review.snapshot }) })
      setMessage('已清理 ' + result.cleared + ' 条记录')
    } catch { setMessage('清理结果未确认，请刷新后重新核对。') }
    finally { setBusy(false); setReview(null); void mutate() }
  }
  const issues = data && [
    ['缺地图坐标', data.coordinates.length, 'buildings-materials&filter=missing_coords'],
    ['面积缺失', data.area.length, 'buildings-materials&filter=missing_area'],
    ['未分配负责人', data.unassigned, 'submissions&tab=assign&filter=unassigned'],
    ['超180天未登录', data.dormant, 'users&filter=dormant'],
  ] as const
  return <section className="flex max-h-[30dvh] shrink-0 flex-wrap overflow-y-auto items-center gap-x-3 bg-[#eaf1f6] px-3 py-1 text-sm text-slate-800 sm:px-5" aria-label="全站数据健康体检">
    <h2 className="font-semibold">全站数据健康体检</h2>
    {error ? <p role="alert">体检读取失败</p> : issues && data && <>
      {issues.map(([label, count, target]) => <Link key={label} href={'/admin?section=' + target} prefetch={false} className={link}>
        {label}<strong className={count ? 'text-amber-900' : ''}>{count}</strong>
      </Link>)}
      <button className={link} disabled={!data.inactive.length} onClick={() => setReview(data)}>
        停用楼宇残留<strong>{data.inactive.length}</strong>
      </button>
    </>}
    <button className="min-h-11 px-2 text-blue-900 sm:ml-auto" disabled={isValidating} onClick={() => void mutate()}>
      {isValidating ? '体检中…' : '刷新体检'}
    </button>
    {message && <p role="status">{message}</p>}
    {review && <Dialog soft open title="清理停用楼宇残留" size="md" onOpenChange={value => { if (!value && !busy) setReview(null) }}
      footer={<Button variant="danger" disabled={busy} onClick={clear}>{busy ? '正在清理…' : '清理这些记录'}</Button>}>
      <p>只清理下列楼宇的分配和草稿条目，保留其他楼宇及正式填报。</p>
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
