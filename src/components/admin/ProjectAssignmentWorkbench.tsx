'use client'

import * as React from 'react'
import { Button, Dialog } from '@/src/components/ui'
import { evaluatePermission } from '@/src/lib/permissions'
import { usePermissionContext, useSystemConfig } from '@/src/lib/system-config/client'
import { supabase } from '@/src/services/supabaseClient'
import { authorizeCriticalExport } from '@/src/utils/criticalExport'
import { closedPeriod, type AssignmentPeriod } from './assignmentOwners'
import { useSubmissionRead } from './useSubmissionRead'
import { assignmentModel, categories, gapWorkbook, snapshotSchema, type AssignmentKind } from './projectAssignments'

type Props = AssignmentPeriod & {
  activePeriod: AssignmentPeriod | undefined
  historicalNames?: Record<string,string>
}
type AssignmentReview = { user: string; projects: { id: string; name: string; owners: string[]; version: string }[] }
const control = 'min-h-11 min-w-0 max-w-full rounded-lg border border-slate-300 bg-slate-50 px-2 text-sm text-slate-800 md:min-h-9'
const filters = { grade: '', market: '', status: '', owner: '', search: '' }
const columns = 'grid grid-cols-[minmax(0,1fr)_3rem_2rem_2rem_2rem] items-center gap-1 text-center tabular-nums'

export function ProjectAssignmentWorkbench({ year, quarter, activePeriod, historicalNames }: Props) {
  const [kind, setKind] = React.useState<AssignmentKind>('stock')
  const historical = closedPeriod({ year, quarter }, activePeriod)
  return <section aria-label="项目分配工作台" className="min-w-0 space-y-4 text-sm text-slate-800">
    <div className="flex flex-wrap items-center gap-2">
      {(['stock','future'] as const).map(key => <Button key={key} aria-pressed={key === kind}
        variant={key === kind ? 'primary' : 'secondary'} onClick={() => setKind(key)}>
        {key === 'stock' ? '存量楼宇' : '未来供应'}
      </Button>)}
      {kind === 'future' && <span>{year} Q{quarter}</span>}
    </div>
    <Assignments key={`${kind}:${year}:${quarter}:${historical}`} kind={kind} year={year} quarter={quarter}
      historical={historical} historicalNames={historical ? historicalNames : undefined}
      periodUnavailable={kind === 'future' && !activePeriod} />
  </section>
}

function Assignments({ kind, year, quarter, historical, historicalNames, periodUnavailable }:
  AssignmentPeriod & Pick<Props, 'historicalNames'> & { kind: AssignmentKind; historical: boolean; periodUnavailable: boolean }) {
  const orders = useSystemConfig().submarket_order
  const permissions = usePermissionContext()
  const allowed = evaluatePermission(permissions, 'manage')
  const [filter, setFilter] = React.useState(() => ({ ...filters, status: kind === 'stock' && typeof window !== 'undefined'
    && new URLSearchParams(window.location.search).get('filter') === 'unassigned' ? '未分配' : '' }))
  const [selected, setSelected] = React.useState<string[]>([])
  const [recipient, setRecipient] = React.useState('')
  const [busy, setBusy] = React.useState(false)
  const [notice, setNotice] = React.useState('')
  const [failure, setFailure] = React.useState('')
  const [review, setReview] = React.useState<AssignmentReview | null>(null)
  const [undoneBatchId, setUndoneBatchId] = React.useState('')
  const params = { p_kind: kind, p_year: year, p_quarter: quarter }
  const read = useSubmissionRead(kind + year + quarter, async signal => {
    const { data, error } = await supabase.rpc('project_assignment_snapshot_v1', params).abortSignal(signal)
    const parsed = snapshotSchema.safeParse(data)
    if (error || !parsed.success) throw new Error('项目和负责人读取失败')
    return parsed.data
  }, allowed)
  const model = React.useMemo(() => read.data && assignmentModel(read.data, orders, historical ? historicalNames ?? {} : undefined),
    [read.data, orders, historical, historicalNames])
  if (permissions.configError) {
    return <p role="alert" className="text-red-800">管理权限校验失败，请稍后重试 <button type="button" className="ml-2 underline" onClick={() => permissions.reloadConfig?.()}>重试</button></p>
  }
  if (!allowed) return <p role="status">{permissions.configLoading ? '正在核对管理权限…' : '当前账号暂无法管理分配'}</p>
  if (!model) return read.error ? <p role="alert">{notice} {read.error} <button className="underline" onClick={read.reload}>重试</button></p>
    : <p role="status">正在读取项目…</p>

  const { projects, gaps, loads, people, distribution } = model
  const scope = kind === 'stock' ? '存量楼宇' : `未来供应_${year}Q${quarter}`
  const readOnly = historical || periodUnavailable
  const rows = projects.filter(row => (!filter.grade || row.category === filter.grade)
    && (!filter.market || (row.submarket || '未划分') === filter.market)
    && (!filter.status || (row.owners.length ? '已分配' : '未分配') === filter.status)
    && (!filter.owner || row.owners.includes(filter.owner))
    && [row.name, row.submarket, ...row.owners.map(id => people.get(id))].join(' ').toLowerCase().includes(filter.search.trim().toLowerCase()))
  const options = [...people].map(([id,name]) => <option key={id} value={id}>{name}</option>)
  const markets = [...new Set(projects.map(row => row.submarket || '未划分'))]
  const grades = [...categories, ...(projects.some(p => p.category === '未分类') ? ['未分类'] : [])]
  const latestBatch = read.data?.latestBatch?.batchId === undoneBatchId ? null : read.data?.latestBatch
  function change(next: Partial<typeof filters>) {
    setFilter(current => ({ ...current, ...next }))
    setSelected([])
  }
  function reviewBatch() {
    const list = rows.filter(row => selected.includes(row.id))
    if (!list.length || list.length !== selected.length
      || list.some(row => row.review_version === undefined || row.owner_names === undefined)) {
      setFailure('未能核对原负责人，请刷新项目后重试。')
      return
    }
    setFailure('')
    setReview({ user: recipient, projects: list.map(row => ({
      id: row.id, name: row.name, owners: row.owner_names ?? [], version: row.review_version ?? '',
    })) })
  }
  async function assign(ids: string[], user: string, versions?: Record<string,string>) {
    if (!user || !ids.length || busy || readOnly) return
    setBusy(true)
    setFailure('')
    setNotice('')
    try {
      const { data, error } = await supabase.rpc('assign_projects_v1', {
        ...params, p_ids: ids, p_user_id: user, ...(versions && { p_expected_versions: versions }),
      })
      if (error || data?.count !== ids.length || (versions && !data.batchId)) throw error ?? new Error()
      setNotice(`已将 ${ids.length} 个项目指派给${people.get(user)}`)
      setSelected([])
      setRecipient('')
      read.reload()
    } catch (error) {
      const code = error && typeof error === 'object' && 'code' in error ? error.code : null
      setFailure(code === '40001' || code === '55P03'
        ? '分配正在变更或已更新，请刷新后重新核对原负责人。'
        : '未能确认指派结果，请刷新后核对项目和负责人。')
    } finally { setReview(null); setBusy(false) }
  }
  async function undoBatch(batchId: string, count: number) {
    if (busy || readOnly) return
    setBusy(true)
    setFailure('')
    setNotice('')
    try {
      const { data, error } = await supabase.rpc('undo_project_assignment_batch_v1', { p_batch_id: batchId })
      if (error || data?.batchId !== batchId || data.count !== count) throw error ?? new Error()
      setUndoneBatchId(batchId)
      setNotice(`已撤回批量指派，恢复 ${count} 栋楼的原负责人`)
    } catch (error) {
      const code = error && typeof error === 'object' && 'code' in error ? error.code : null
      setFailure(code === '40001' || code === '55P03'
        ? '楼宇或分配已有变化，暂无法撤回。请刷新后核对。'
        : '未能确认撤回结果，请刷新后核对。')
    } finally { setBusy(false); read.reload() }
  }
  async function download() {
    setBusy(true)
    setFailure('')
    try {
      const [book, { downloadWorkbook }] = await Promise.all([gapWorkbook(gaps,scope), import('@/src/lib/excel')])
      await authorizeCriticalExport('EXPORT_DATA', 'unassigned_' + kind, gaps.length)
      await downloadWorkbook(book, scope + '_未分配清单.xlsx')
    } catch { setFailure('导出未完成，请重试。') }
    finally { setBusy(false) }
  }
  const loadList = <>
    <div className={columns + ' py-2 text-slate-600'}><span className="text-left">负责人</span><span>总栋数</span><span>甲</span><span>乙</span><span>产</span></div>
    {loads.map(person => <button key={person.id} aria-pressed={filter.owner === person.id}
      className={columns + ' min-h-11 w-full border-t border-slate-200 py-2 hover:bg-blue-50 aria-pressed:bg-blue-100'}
      onClick={() => change({ ...filters, owner: filter.owner === person.id ? '' : person.id })}>
      <span className="break-all text-left">{person.name}</span><strong>{person.total}</strong>
      {person.distribution.map((count,index) => <span key={index}>{count}</span>)}
    </button>)}
    {!loads.length && <p>没有可指派的同事</p>}
  </>
  return <>
    <div className="flex flex-wrap items-center gap-x-5 gap-y-2 border-b border-slate-200 pb-3">
      <strong>未分配 {gaps.length} 栋</strong>
      {grades.map((name,i) => <span key={name}>{name} <b className="tabular-nums">{distribution[i] ?? gaps.filter(g => g.category === name).length}</b></span>)}
      <Button variant="secondary" className="sm:ml-auto" disabled={busy || !gaps.length} onClick={download}>导出未分配清单</Button>
    </div>
    {failure && <p role="alert" className="text-red-700">{failure} <button className="underline" onClick={read.reload}>刷新</button></p>}
    {(notice || (latestBatch && !readOnly)) && <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
      {notice && <p role="status" className="text-emerald-800">{notice}</p>}
      {latestBatch && !readOnly && <Button variant="secondary" disabled={busy}
        onClick={() => void undoBatch(latestBatch.batchId, latestBatch.count)}>撤回最近一次批量指派</Button>}
    </div>}
    <div className="grid min-w-0 items-start gap-5 lg:grid-cols-[minmax(0,1fr)_20rem]">
      <aside className="min-w-0 rounded-xl bg-slate-100 px-4 py-3 lg:sticky lg:top-0 lg:col-start-2 lg:row-start-1 lg:max-h-[70vh] lg:overflow-y-auto">
        <details className="lg:hidden"><summary className="cursor-pointer py-1 font-semibold">人员手里负荷参考</summary>{loadList}</details>
        <div className="hidden lg:block"><h3 className="py-1 font-semibold">人员手里负荷参考</h3>{loadList}</div>
      </aside>
      <div className="min-w-0 lg:col-start-1 lg:row-start-1">
        <div className="grid grid-cols-2 gap-2 xl:grid-cols-4">
          <select aria-label="大类" className={control} value={filter.grade} onChange={e => change({ grade: e.target.value })}>
            <option value="">全部大类</option>{grades.map(g => <option key={g}>{g}</option>)}
          </select>
          <select aria-label="商圈" className={control} value={filter.market} onChange={e => change({ market: e.target.value })}>
            <option value="">全部商圈</option>{markets.map(m => <option key={m}>{m}</option>)}
          </select>
          <select aria-label="分配状态" className={control} value={filter.status} onChange={e => change({ status: e.target.value })}>
            <option value="">分配状态</option><option>未分配</option><option>已分配</option>
          </select>
          <select aria-label="负责人" className={control} value={filter.owner} onChange={e => change({ owner: e.target.value })}>
            <option value="">全部负责人</option>{options}
          </select>
        </div>
        <div className="my-2 flex gap-3">
          <input aria-label="搜索项目" type="search" className={control + ' flex-1'} placeholder="搜索项目、商圈或负责人" value={filter.search} onChange={e => change({ search: e.target.value })} />
          <button className="shrink-0 text-blue-800" onClick={() => change(filters)}>清空筛选</button>
        </div>
        {readOnly ? <p className="py-2">{historical ? '历史季度仅供查看' : '当前填报季度读取失败，暂无法调整未来供应负责人'}</p> :
          <div className="flex flex-wrap items-center gap-2 py-2">
            <label className="flex min-h-11 items-center gap-2"><input type="checkbox" disabled={busy || !rows.length} checked={!!rows.length && rows.every(r => selected.includes(r.id))}
              onChange={e => setSelected(e.target.checked ? rows.map(r => r.id) : [])} />全选（{selected.length}/{rows.length}）</label>
            <select aria-label="批量指派给" className={control + ' w-32 flex-1 sm:ml-auto sm:flex-none'} disabled={busy} value={recipient} onChange={e => setRecipient(e.target.value)}>
              <option value="">指派给</option>{options}
            </select>
            <Button disabled={busy || !selected.length || !recipient} onClick={reviewBatch}>批量指派</Button>
          </div>}
        {rows.map(row => <div key={row.id} className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3 gap-y-1 border-t border-slate-200 py-3 sm:grid-cols-[auto_minmax(0,1fr)_9rem]">
          <input aria-label={'选择' + row.name} className="h-4 w-4" type="checkbox" disabled={busy || readOnly} checked={selected.includes(row.id)}
            onChange={e => setSelected(e.target.checked ? [...selected,row.id] : selected.filter(id => id !== row.id))} />
          <div className="min-w-0 break-words">
            <span className="font-medium">{row.name}</span>
            {!row.owners.length && <span className="ml-2 inline-block rounded-md bg-red-100 px-2 py-0.5 text-red-800">未分配</span>}
            <p className="mt-1 text-slate-600">{row.category} · {row.submarket || '—'}</p>
          </div>
          <select aria-label={row.name + '负责人'} className={control + ' col-start-2 sm:col-start-3'} disabled={busy || readOnly}
            value={row.owners.length === 1 ? row.owners[0] : ''} onChange={e => assign([row.id],e.target.value)}>
            <option value="" disabled>{row.owners.length ? row.owners.map(id => people.get(id)).join('、') : '选择负责人'}</option>{options}
          </select>
        </div>)}
        {!rows.length && <p className="py-8 text-center">没有符合条件的项目</p>}
      </div>
    </div>
    {review && <Dialog soft open title="确认批量指派" size="md" dismissible={!busy}
      onOpenChange={open => { if (!open && !busy) setReview(null) }}
      description={<span>受影响的 {review.projects.length} 栋楼，将统一指派给 <strong>{people.get(review.user)}</strong>。</span>}
      footer={<>
        <Button variant="secondary" disabled={busy} onClick={() => setReview(null)}>取消</Button>
        <Button disabled={busy} onClick={() => void assign(review.projects.map(row => row.id), review.user,
          Object.fromEntries(review.projects.map(row => [row.id,row.version])))}>{busy ? '正在指派…' : '确认指派'}</Button>
      </>}>
      <table className="w-full table-fixed text-left text-sm text-slate-800">
        <thead><tr className="border-b border-slate-300">
          <th scope="col" className="py-2 pr-3 font-semibold">楼宇</th>
          <th scope="col" className="py-2 font-semibold">原负责人</th>
        </tr></thead>
        <tbody className="divide-y divide-slate-200">{review.projects.map(row => <tr key={row.id}>
          <th scope="row" className="break-words py-2 pr-3 font-medium">{row.name}</th>
          <td className="break-words py-2">{row.owners.join('、') || '未分配'}</td>
        </tr>)}</tbody>
      </table>
    </Dialog>}
  </>
}
