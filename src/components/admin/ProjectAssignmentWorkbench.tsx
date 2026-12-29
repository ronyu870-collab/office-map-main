'use client'

import { useDraftEntry } from '@/src/hooks/useDraftTarget';
import styles from './submission.module.css'
import { formDraft } from '@/src/lib/drafts/registry';
import { useFormDraft } from '@/src/hooks/useFormDraft';
import { FormDraftPanel } from '@/src/components/drafts/FormDraftPanel';
import * as React from 'react'
import { Button, Dialog } from '@/src/components/ui'
import { evaluatePermission } from '@/src/lib/permissions'
import { usePermissionContext, useSystemConfig } from '@/src/lib/system-config/client'
import { supabase } from '@/src/services/supabaseClient'
import { authorizeCriticalExport } from '@/src/utils/criticalExport'
import { closedPeriod, readHandover, type AssignmentPeriod } from './assignmentOwners'
import { useWorkspaceSearch, writeWorkspaceLocation } from '@/src/components/ui/useWorkspaceSearch'
import { useAdminDirtyGuard } from './AdminEditProtection'
import { useSubmissionRead } from './useSubmissionRead'
import { assignmentModel, categories, gapWorkbook, snapshotSchema, assignmentReceiptSchema, type AssignmentKind, type Snapshot } from './projectAssignments'

type Props = AssignmentPeriod & {
  activePeriod: AssignmentPeriod | undefined
  historicalNames?: Record<string,string>
}
type AssignmentReview = { single: boolean; user: string; projects: { id: string; name: string; owners: string[]; version: string }[] }
const control = 'min-h-11 min-w-0 max-w-full rounded-lg border border-slate-300 bg-slate-50 px-2 text-sm text-slate-800 md:min-h-9'
const filters = { grade: '', market: '', status: '', owner: '', search: '' }
const columns = styles.load

export function ProjectAssignmentWorkbench({ year, quarter, activePeriod, historicalNames }: Props) {
  const handover = readHandover(useWorkspaceSearch())
  const [localKind, setKind] = React.useState<AssignmentKind>('stock')
  const kind = handover?.kind ?? localKind
  useDraftEntry('projectAssignment', target => {
    if (handover || target.parts[1] !== String(year) || target.parts[2] !== String(quarter)) return false
    if (target.parts[0] !== 'stock' && target.parts[0] !== 'future') return false
    setKind(target.parts[0])
    return true
  })
  const historical = closedPeriod({ year, quarter }, activePeriod)
  const scopeKey = (owner = '') => JSON.stringify([kind, year, quarter, historical, owner])
  const requestKey = scopeKey(handover?.owner)
  // Retain only filters applied by the operator on this transition. Following
  // another link starts a clean view, even if the previous owner is revisited.
  const [carry, setCarry] = React.useState<{ key: string; value: typeof filters } | null>(null)
  if (carry && carry.key !== requestKey) setCarry(null)
  const [writing, setWriting] = React.useState(false)
  useAdminDirtyGuard(writing, undefined, writing)
  function changeHandover(owner?: string, scope: AssignmentKind = kind) {
    setKind(scope)
    if (!handover) return
    const url = new URL(window.location.href)
    if (owner) {
      url.searchParams.set('ownerId', owner)
      url.searchParams.set('kind', scope)
    } else {
      for (const key of ['ownerId', 'kind', 'returnYear', 'returnQuarter']) url.searchParams.delete(key)
      url.searchParams.set('quarter', year + 'Q' + quarter)
    }
    writeWorkspaceLocation(url.pathname + url.search + url.hash, true)
  }
  const period = handover?.period
  const handoverError = handover?.error ?? (period && (period.year !== year || period.quarter !== quarter)
    ? `交接链接指定 ${period.year}Q${period.quarter}，当前为 ${year}Q${quarter}。请切回指定季度或清空交接条件。`
    : '')
  if (handoverError) return <p role="alert" className="text-red-800">
    {handoverError} <button type="button" className="underline" onClick={() => changeHandover()}>清空交接条件</button>
  </p>
  return <section aria-label="项目分配工作台" className={styles.desk}>
    <div data-scope>
      {(['stock','future'] as const).map(key => <button type="button" key={key} aria-pressed={key === kind}
        disabled={writing} onClick={() => changeHandover(handover?.owner, key)}>
        {key === 'stock' ? '存量楼宇' : '未来供应'}
      </button>)}
      {kind === 'future' && <span>{year} Q{quarter}</span>}
    </div>
    <Assignments key={requestKey} kind={kind} year={year} quarter={quarter}
      ownerId={handover?.owner ?? ''} initialFilter={carry?.key === requestKey ? carry.value : undefined}
      onOwnerChange={value => {
        setCarry({ key: scopeKey(value.owner), value })
        changeHandover(value.owner)
      }} onWriting={setWriting}
      historical={historical} historicalNames={historical ? historicalNames : undefined}
      periodUnavailable={kind === 'future' && !activePeriod} />
  </section>
}

function Assignments({ kind, year, quarter, historical, historicalNames, periodUnavailable, ownerId, initialFilter, onOwnerChange, onWriting }:
  AssignmentPeriod & Pick<Props, 'historicalNames'> & { kind: AssignmentKind; historical: boolean; periodUnavailable: boolean
    ownerId: string; initialFilter?: typeof filters; onOwnerChange: (value: typeof filters) => void; onWriting: (writing: boolean) => void }) {
  const orders = useSystemConfig().submarket_order
  const permissions = usePermissionContext()
  const allowed = evaluatePermission(permissions, 'manage')
  const [filter, setFilter] = React.useState(() => initialFilter ?? ({ ...filters, owner: ownerId, status: !ownerId && kind === 'stock' && typeof window !== 'undefined'
    && new URLSearchParams(window.location.search).get('filter') === 'unassigned' ? '未分配' : '' }))
  const [expanded, setExpanded] = React.useState(Boolean(ownerId))
  const [selected, setSelected] = React.useState<string[]>([])
  const [recipient, setRecipient] = React.useState('')
  const [busy, setBusy] = React.useState(false)
  const [undoReview, setUndoReview] = React.useState<NonNullable<Snapshot['latestBatch']> | null>(null)
  const inFlight = React.useRef(false)
  function lock(value: boolean) {
    inFlight.current = value
    setBusy(value)
    onWriting(value)
  }
  React.useEffect(() => () => onWriting(false), [onWriting])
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
  const [editing, setEditing] = React.useState(false)
  const readOnly = historical || periodUnavailable
  const [selectedVersions, setSelectedVersions] = React.useState<Record<string, string>>({})
  useDraftEntry('projectAssignment', target => {
    if (!allowed || readOnly || !model || ownerId ||
        target.draft_id !== formDraft('projectAssignment', kind, year, quarter).draftId) return false
    setEditing(true)
    return true
  })
  const draftValue = { selected, recipient, filter, versions: selectedVersions }
  const protection = useFormDraft({
    form: formDraft('projectAssignment', kind, year, quarter),
    enabled: allowed && !readOnly && editing, paused: !model || busy,
    value: draftValue, dirty: !!(selected.length || recipient),
    onRecover: value => {
      if (!model) return
      const restoredFilter = ownerId ? { ...value.filter, owner: ownerId } : value.filter
      const ids = model.projects.filter(row => value.selected.includes(row.id)
        && (!ownerId || row.recordedOwners.includes(ownerId))
        && row.review_version !== undefined && row.review_version === value.versions?.[row.id]).map(row => row.id)
      setReview(null); setFilter(restoredFilter); setSelected(ids)
      setSelectedVersions(Object.fromEntries(ids.map(id => [id, value.versions[id]])))
      setRecipient(ids.length && model.people.has(value.recipient) ? value.recipient : '')
      if (ids.length !== value.selected.length) setFailure('部分项目负责人或版本已变化，已取消勾选，请重新核对。')
    },
  })
  if (permissions.configError) {
    return <p role="alert" className="text-red-800">管理权限校验失败，请稍后重试 <button type="button" className="ml-2 underline" onClick={() => permissions.reloadConfig?.()}>重试</button></p>
  }
  if (!allowed) return <p role="status">{permissions.configLoading ? '正在核对管理权限…' : '当前账号暂无法管理分配'}</p>
  if (!model) return read.error ? <p role="alert">{notice} {read.error} <button className="underline" onClick={read.reload}>重试</button></p>
    : <p role="status">正在读取项目…</p>

  const { projects, gaps, loads, people, distribution } = model
  const scope = kind === 'stock' ? '存量楼宇' : `未来供应_${year}Q${quarter}`
  const rows = projects.filter(row => (!filter.grade || row.category === filter.grade)
    && (!filter.market || (row.submarket || '未划分') === filter.market)
    && (!filter.status || (row.owners.length ? '已分配' : '未分配') === filter.status)
    && (!filter.owner || row.recordedOwners.includes(filter.owner))
    && [row.name, row.submarket, ...row.owners.map(id => people.get(id))].join(' ').toLowerCase().includes(filter.search.trim().toLowerCase()))
  const filteredGaps = rows.filter(row => !row.owners.length)
  const recorded = projects.find(row => row.recordedOwners.includes(filter.owner))
  const unavailableOwner = filter.owner && !people.has(filter.owner)
  const handoverEmpty = ownerId && filter.owner === ownerId && !recorded
  const options = [...people].map(([id,name]) => <option key={id} value={id}>{name}</option>)
  const markets = [...new Set(projects.map(row => row.submarket || '未划分'))]
  const grades = [...categories, ...(projects.some(p => p.category === '未分类') ? ['未分类'] : [])]
  const latestBatch = read.data?.latestBatch?.batchId === undoneBatchId ? null : read.data?.latestBatch
  function change(next: Partial<typeof filters>) {
    if (inFlight.current) return
    if (ownerId && 'owner' in next && next.owner !== ownerId) {
      onOwnerChange({ ...filter, ...next })
      return
    }
    setReview(null)
    setRecipient('')
    setFilter(current => ({ ...current, ...next }))
    setSelected([])
    setSelectedVersions({})
  }
  function select(ids: string[]) {
    const byId = new Map(projects.map(row => [row.id, row.review_version ?? '']))
    setEditing(true)
    setSelected(ids)
    setSelectedVersions(Object.fromEntries(ids.map(id => [id, selectedVersions[id] ?? byId.get(id) ?? ''])))
    if (!ids.length) setRecipient('')
  }
  function reviewAssignment(user: string, ids: string[], single = false) {
    if (readOnly || inFlight.current || !people.has(user)) return
    const list = rows.filter(row => ids.includes(row.id))
    if (!single && list.some(row => selectedVersions[row.id] !== row.review_version)) {
      setFailure('勾选后项目负责人已有变更，请取消原勾选并重新核对。')
      return
    }
    if (!list.length || list.length !== ids.length
      || list.some(row => row.review_version === undefined || row.owner_names === undefined
        || (row.recordedOwners.length > 0 && !row.owner_names.length))) {
      setFailure('未能核对原负责人，请刷新项目后重试。')
      return
    }
    setFailure('')
    setNotice('')
    setReview({ user, single, projects: list.map(row => ({
      id: row.id, name: row.name,
      owners: row.recordedOwners.length && row.recordedOwners.every(id => people.has(id))
        ? row.recordedOwners.map(id => people.get(id)!) : row.owner_names ?? [],
      version: row.review_version ?? '',
    })) })
  }
  async function assign(confirmed: AssignmentReview) {
    if (inFlight.current || readOnly) return
    const { user, projects: reviewed } = confirmed
    const ids = reviewed.map(row => row.id)
    if (!people.has(user) || reviewed.some(item => !rows.some(row =>
      row.id === item.id && row.review_version === item.version))) {
      setReview(null)
      setFailure('项目或负责人已更新，请重新核对。')
      return
    }
    lock(true)
    setFailure('')
    setNotice('')
    try {
      const revision = !confirmed.single ? await protection.prepare(draftValue) : null
      const { data, error } = await supabase.rpc('assign_projects_v1', {
        ...params, p_ids: ids, p_user_id: user,
        p_expected_versions: Object.fromEntries(reviewed.map(row => [row.id, row.version])),
      })
      if (error || data?.count !== ids.length || !assignmentReceiptSchema.safeParse(data).success) throw error ?? new Error()
      if (!confirmed.single) { await protection.complete(revision); setEditing(false) }
      setNotice(`已将 ${ids.length} 个项目指派给${people.get(user)}`)
      if (!confirmed.single) { setSelected([]); setSelectedVersions({}); setRecipient('') }
      read.reload()
    } catch (error) {
      const code = error && typeof error === 'object' && 'code' in error ? error.code : null
      setFailure(code === '40001' || code === '55P03'
        ? '分配正在变更或已更新，请刷新后重新核对原负责人。'
        : '未能确认指派结果，请刷新后核对项目和负责人。')
    } finally { setReview(null); lock(false) }
  }
  async function undoBatch(batchId: string, count: number) {
    if (inFlight.current || readOnly || batchId !== latestBatch?.batchId) return
    lock(true)
    setFailure('')
    setNotice('')
    try {
      const { data, error } = await supabase.rpc('undo_project_assignment_batch_v1', { p_batch_id: batchId })
      if (error || data?.batchId !== batchId || data.count !== count) throw error ?? new Error()
      setUndoneBatchId(batchId)
      setSelected([])
      setSelectedVersions({})
      setRecipient('')
      setNotice(`已撤回批量指派，恢复 ${count} 栋楼的原负责人`)
    } catch (error) {
      const code = error && typeof error === 'object' && 'code' in error ? error.code : null
      setFailure(code === '40001' || code === '55P03'
        ? '楼宇或分配已有变化，暂无法撤回。请刷新后核对。'
        : '未能确认撤回结果，请刷新后核对。')
    } finally { setUndoReview(null); lock(false); read.reload() }
  }
  async function download() {
    if (inFlight.current || !filteredGaps.length) return
    lock(true)
    setFailure('')
    try {
      const [book, { downloadWorkbook }] = await Promise.all([gapWorkbook(filteredGaps,scope), import('@/src/lib/excel')])
      await authorizeCriticalExport('EXPORT_DATA', 'unassigned_' + kind, filteredGaps.length)
      await downloadWorkbook(book, scope + '_未分配清单.xlsx')
    } catch { setFailure('导出未完成，请重试。') }
    finally { lock(false) }
  }
  const count = [filter.grade, filter.market, filter.owner, filter.status].filter(Boolean).length
  const maxLoad = Math.max(1, ...loads.map(p => p.total))
  const loadList = <>
    <div className={columns + ' py-2 text-slate-600'}><span className="text-left">负责人</span><span>合计</span><span>甲级</span><span>乙级</span><span>园区</span></div>
    {loads.map(person => <button key={person.id} aria-pressed={filter.owner === person.id}
      className={columns + ' min-h-11 w-full border-t border-slate-200 py-2 hover:bg-blue-50 aria-pressed:bg-blue-100'}
      onClick={() => change({ ...filters, owner: filter.owner === person.id ? '' : person.id })}>
      <span className="break-all text-left">{person.name}</span><strong><i style={{width: (100 * person.total / maxLoad) + '%'}} />{person.total}</strong>
      {person.distribution.map((count,index) => <span key={index}>{count}</span>)}
    </button>)}
    {!loads.length && <p>没有可指派的同事</p>}
  </>
  return <>
    {!readOnly && !editing && <Button variant="ghost" onClick={() => setEditing(true)}>继续分配草稿</Button>}
    <FormDraftPanel draft={protection} />
    <div data-summary>
      <button type="button" aria-pressed={filter.status === '未分配'} onClick={() => change(filter.status === '未分配' ? filters : {...filters,status:'未分配'})}>未分配 {gaps.length} 栋</button>
      {grades.map((name,i) => {
        const total = distribution[i] ?? gaps.filter(g => g.category === name).length
        return total ? <span key={name}>{name} {total}</span> : null
      })}
      <button type="button" disabled={busy || !filteredGaps.length} onClick={download}>
        导出未分配清单{(count > 0 || filter.search) && `（筛选内 ${filteredGaps.length} 栋）`}
      </button>
    </div>
    {failure && <p role="alert" className="text-red-700">{failure} <button className="underline" disabled={busy} onClick={() => {
      setSelected([])
      setSelectedVersions({})
      setRecipient('')
      setFailure('')
      setNotice('')
      read.reload()
    }}>刷新</button></p>}
    {(notice || (latestBatch && !readOnly)) && <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
      {notice && <p role="status" className="text-emerald-800">{notice}</p>}
      {latestBatch && !readOnly && <Button variant="secondary" disabled={busy}
        onClick={() => setUndoReview(latestBatch)}>撤回最近一次批量指派</Button>}
    </div>}
    <div data-layout>
      <aside>
        <details><summary>负责人工作量</summary>{loadList}</details>
        <div><h3>负责人工作量</h3>{loadList}</div>
      </aside>
      <div data-list>
        <div data-tools>
          <input aria-label="搜索项目" type="search" placeholder={count ? '搜索项目' : '搜索项目、商圈或负责人'} value={filter.search} onChange={e => change({ search: e.target.value })} />
          <button type="button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>筛选{count ? ' (' + count + ')' : ''}</button>
          {(count > 0 || filter.search) && <button type="button" onClick={() => change(filters)}>清空筛选</button>}
        </div>
        {(unavailableOwner || handoverEmpty) && <p role="alert" className="py-2 text-amber-900">
          {recorded ? '该负责人当前不可接收任务，仅显示其名下待交接项目。' : '本季度未找到该负责人的可交接项目，请核对负责人和项目类型。'}
        </p>}
        <div data-filters hidden={!expanded}>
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
            <option value="">全部负责人</option>
            {unavailableOwner && <option value={filter.owner}>{recorded?.owner_names?.join('、') || '原负责人不可用'}</option>}
            {options}
          </select>
        </div>

        {readOnly ? <p className="py-2">{historical ? '历史季度仅供查看' : '当前填报季度读取失败，暂无法调整未来供应负责人'}</p> :
          <div data-batch data-active={selected.length > 0}>
            <label className="flex min-h-11 items-center gap-2"><input type="checkbox" disabled={busy || !rows.length} checked={!!rows.length && rows.every(r => selected.includes(r.id))}
              onChange={e => select(e.target.checked ? [...new Set([...selected, ...rows.map(r => r.id)])]
                : selected.filter(id => !rows.some(r => r.id === id)))} />{selected.length ? '全选（' + rows.filter(row => selected.includes(row.id)).length + '/' + rows.length + '）' : '全选'}</label>
            {selected.some(id => !rows.some(r => r.id === id)) && <span>共选 {selected.length} 个，包含筛选外项目</span>}
            {selected.length > 0 && <><select aria-label="批量指派给" className={control + ' w-32 flex-1 sm:ml-auto sm:flex-none'} disabled={busy} value={recipient} onChange={e => setRecipient(e.target.value)}>
              <option value="">指派给</option>{options}
            </select>
            <Button disabled={busy || protection.offered || protection.busy || !selected.length || !recipient} onClick={() => reviewAssignment(recipient, selected)}>批量指派</Button></>}
          </div>}
        <div data-heading><span /><span>楼宇名称（{rows.length}）</span><span>商圈</span><span>类别</span><span>负责人</span></div>
        {rows.map(row => <div key={row.id} data-project data-selected={selected.includes(row.id)}>
          <input aria-label={'选择' + row.name} className="h-4 w-4" type="checkbox" disabled={busy || readOnly} checked={selected.includes(row.id)}
            onChange={e => select(e.target.checked ? [...selected,row.id] : selected.filter(id => id !== row.id))} />
          <span data-name>{row.name}</span>
          <span data-market>{row.submarket || '—'}</span>
          <span data-grade>{row.category}</span>
          <select data-gap={!row.owners.length} aria-label={row.name + '负责人'} disabled={busy || readOnly}
            value={row.owners.length === 1 ? row.owners[0] : ''} onChange={e => reviewAssignment(e.target.value, [row.id], true)}>
            <option value="" disabled>{row.owners.length ? row.owners.map(id => people.get(id)).join('、')
              : row.recordedOwners.length ? '待交接 · ' + (row.owner_names?.join('、') || '原负责人不可用') : '未分配'}</option>{options}
          </select>
        </div>)}
        {!rows.length && <p className="py-8 text-center">没有符合条件的项目</p>}
      </div>
    </div>
    {undoReview && <Dialog soft open title="确认撤回指派" size="md" dismissible={!busy}
      onOpenChange={open => { if (!open && !busy) setUndoReview(null) }}
      description={`将恢复${scope}中 ${undoReview.count} 个项目指派前的负责人。${undoReview.createdAt
        ? '指派时间 ' + new Date(undoReview.createdAt).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' }) : ''}`}
      footer={<>
        <Button variant="secondary" disabled={busy} onClick={() => setUndoReview(null)}>取消</Button>
        <Button variant="danger" disabled={busy} onClick={() => void undoBatch(undoReview.batchId, undoReview.count)}>
          {busy ? '正在撤回…' : '确认撤回'}
        </Button>
      </>}>
      <p className="text-xs text-slate-600">下方列出本次撤回涉及的项目及当前负责人。</p>
      <ul className="divide-y divide-slate-200 text-sm">
        {undoReview.projectIds?.map(id => {
          const row = projects.find(entry => entry.id === id)
          return <li key={id} className="flex flex-wrap justify-between gap-2 py-2">
            <span>{row?.name || '项目状态已变更'}</span>
            <span>{row?.recordedOwners.length && row.recordedOwners.every(id => people.has(id))
              ? row.recordedOwners.map(id => people.get(id)).join('、') : row?.owner_names?.join('、') || '未分配'}</span>
          </li>
        })}
      </ul>
    </Dialog>}
    {review && <Dialog soft open title={review.single ? '确认项目改派' : '确认批量指派'} size="md" dismissible={!busy}
      onOpenChange={open => { if (!open && !busy) setReview(null) }}
      description={<span>受影响的 {review.projects.length} 栋楼，将统一指派给 <strong>{people.get(review.user)}</strong>。</span>}
      footer={<>
        <Button variant="secondary" disabled={busy} onClick={() => setReview(null)}>取消</Button>
        <Button disabled={busy} onClick={() => void assign(review)}>{busy ? '正在指派…' : '确认指派'}</Button>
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
