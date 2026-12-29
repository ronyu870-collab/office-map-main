'use client'

import { useDraftEntry } from '@/src/hooks/useDraftTarget';
import { formDraft } from '@/src/lib/drafts/registry';
import { useFormDraft } from '@/src/hooks/useFormDraft';
import { FormDraftPanel } from '@/src/components/drafts/FormDraftPanel';
import { draftOriginal, useFileFormDraft } from '@/src/hooks/useFileFormDraft';
import * as React from 'react'
import { useAdminOperator } from '@/src/app/admin/adminOperatorEmail'
import { useSystemConfig } from '@/src/lib/system-config/client'
import { baselineComparator, baselineGrade, gradeGroups, gradeLabels, type BaselineBuilding, type GradeGroup } from '@/src/lib/buildings/baselineSort'
import { matchBaseline, readBaseline } from '@/src/lib/buildings/baselineImport'
import { adminSubmission } from '@/src/services/adminSubmission'
import { supabase } from '@/src/services/supabaseClient'
import { fetchAllSubmissionPages } from './submissionReliability'
import { useAdminDirtyGuard } from './AdminEditProtection'
import { useSubmissionRead } from './useSubmissionRead'

const button = 'min-h-11 rounded-lg px-3 text-sm font-medium text-[#003e7e] hover:bg-blue-50 disabled:cursor-not-allowed disabled:opacity-40'
const primary = 'min-h-11 rounded-lg bg-[#003e7e] px-4 font-medium text-white hover:bg-[#003268] disabled:opacity-50'
type Edit = { expectedOrderedIds: string[]; market: string; rows: BaselineBuilding[]; requestId: string }
type Preview = ReturnType<typeof matchBaseline> & { requestId: string }

export function BuildingSortManager({ onSaved }: { onSaved?: () => void } = {}) {
  const orders = useSystemConfig().submarket_order
  const operator = useAdminOperator()
  const directory = useSubmissionRead('baseline', signal => fetchAllSubmissionPages<BaselineBuilding>((from,to) =>
    supabase.from('buildings').select('id,name,grade,submarket,sort_order')
      .eq('is_active',true).eq('tracking_scope','tracked').eq('project_type','stock')
      .in('grade',['P','A','B','BP']).order('id').range(from,to).abortSignal(signal), signal))
  const [grade,setGrade] = React.useState<GradeGroup>('A')
  const [edit,setEdit] = React.useState<Edit>()
  const [busy,setBusy] = React.useState(false)
  const [message,setMessage] = React.useState('')
  const [error,setError] = React.useState('')
  const [importing,setImporting] = React.useState(false)
  const [list,setList] = React.useState('')
  const [preview,setPreview] = React.useState<Preview>()
  const [sorting, setSorting] = React.useState(false)
  useDraftEntry('buildingSort', target => {
    const group = gradeGroups.find(key => key === target.parts[0])
    if (!group) return false
    setGrade(group)
    setSorting(true)
    return true
  })
  useDraftEntry('baselineImport', target => {
    if (target.parts[0] !== 'stock') return false
    setImporting(true)
    return true
  })
  const groups = React.useMemo(() => {
    const map = new Map<string,BaselineBuilding[]>()
    for (const b of (directory.data ?? []).filter(b => baselineGrade(b.grade) === grade).sort(baselineComparator(orders))) {
      const market = b.submarket?.trim() ?? ''
      if (!map.has(market)) map.set(market,[])
      map.get(market)!.push(b)
    }
    return map
  },[directory.data,grade,orders])
  const sortDraft = useFormDraft({
    form: formDraft('buildingSort', grade), enabled: sorting && !importing && !!directory.data,
    value: { edit: edit ?? null }, dirty: !!edit,
    onRecover: value => {
      if (value.edit && !groups.has(value.edit.market)) throw new Error('当前商圈已变更')
      setEdit(value.edit ?? undefined)
    },
  })
  const largePreview = !!preview && (preview.matched.length + preview.unmatched.length > 2000)
  const importDraft = useFileFormDraft({
    form: formDraft('baselineImport', 'stock'), enabled: importing && !!directory.data,
    value: { list, preview: largePreview ? null : preview ?? null, rebuild: largePreview },
    dirty: !!(list || preview),
    onRecover: value => {
      setList(value.list); setPreview(value.preview ?? undefined)
      if (value.rebuild) setMessage('清单较大，请用保存的原件重新预览匹配结果。')
    },
  })
  React.useEffect(() => {
    if (!edit && !busy) return
    const guard = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = '' }
    window.addEventListener('beforeunload',guard)
    return () => window.removeEventListener('beforeunload',guard)
  },[edit,busy])
  const dirty = Boolean(edit || list.trim() || preview || busy)
  const discard = useAdminDirtyGuard(dirty, '楼宇排序、粘贴清单或导入预览尚未保存，确定放弃？', busy)

  function clear() {
    setMessage(''); setError(''); setPreview(undefined)
  }
  function move(market: string, source: number, target: number) {
    if (busy || importing || (edit && edit.market !== market) || source === target) return
    setSorting(true)
    const original = groups.get(market)!
    const rows = [...(edit?.rows ?? original)]
    if (!rows[source] || !rows[target]) return
    rows.splice(target,0,...rows.splice(source,1))
    clear()
    const expectedOrderedIds = edit?.expectedOrderedIds ?? original.map(row => row.id)
    setEdit(rows.every((b,i) => b.id === expectedOrderedIds[i]) ? undefined
      : { market, rows, expectedOrderedIds, requestId: crypto.randomUUID() })
  }
  async function inspect(input: File | string) {
    if (busy || (typeof input !== 'string' && input !== importDraft.files[0] && dirty && !await discard())) return
    setBusy(true); setError(''); setMessage('')
    try {
      if (typeof input !== 'string' && input !== importDraft.files[0]) {
        if (input.size > 5_000_000 || !/\.(csv|xlsx)$/i.test(input.name)) throw new Error('文件无效')
        importDraft.setItems([draftOriginal(input)])
      }
      const result = matchBaseline(await readBaseline(input), directory.data ?? [], baselineComparator(orders))
      if (!result.matched.length && !result.unmatched.length) throw new Error('清单为空')
      if (typeof input !== 'string') setList('')
      setPreview({ ...result, requestId: crypto.randomUUID() })
    } catch {
      setError('无法读取清单，请检查内容或改用 5 MB 以内的 XLSX、CSV 文件')
    } finally { setBusy(false) }
  }
  async function save() {
    if (busy || (!edit && !preview) || (edit ? sortDraft.offered || sortDraft.busy
      : importDraft.offered || importDraft.busy || importDraft.progress.missing)) return
    const body = edit ? {
      action: 'save', requestId: edit.requestId, expectedOrderedIds: edit.expectedOrderedIds,
      group: { grade_group: grade, submarket: edit.market, ordered_building_ids: edit.rows.map(b => b.id) },
    } : { action: 'import', requestId: preview!.requestId, groups: preview!.groups }
    setBusy(true); setError('')
    try {
      const revision = edit ? await sortDraft.prepare({ edit }) : await importDraft.prepare()
      const receipt = await adminSubmission<{requestId:string}>('admin/building-sort',body,operator?.userId)
      if (receipt?.requestId !== body.requestId) throw new Error('暂未确认保存结果，请重试')
      if (edit) await sortDraft.complete(revision)
      else await importDraft.complete(revision)
      setSorting(false)
      setMessage(edit ? '本组顺序已保存' : '已导入 ' + preview!.matched.length + ' 栋楼宇')
      setEdit(undefined); setPreview(undefined); setImporting(false); setList('')
      directory.reload()
      onSaved?.()
    } catch (e) {
      setError(e instanceof Error && !/fetch|network|json/i.test(e.message) ? e.message : '未能确认保存结果，请重试')
    } finally { setBusy(false) }
  }

  if (directory.error) return <div role="alert">楼宇读取失败<button className={button} onClick={directory.reload}>重新读取</button></div>
  if (!directory.data) return <p className="py-6 text-sm">正在读取楼宇…</p>
  return <section className="space-y-4 text-sm text-slate-800" data-sort-dirty={dirty ? 'true' : undefined}>
    <header className="flex flex-wrap items-center justify-between gap-2">
      <div className="flex flex-wrap gap-1">
        {gradeGroups.map(key => <button key={key} aria-pressed={key === grade} disabled={busy || !!edit || importing}
          className={button+' aria-pressed:bg-blue-50 aria-pressed:font-semibold'} onClick={() => { clear(); setGrade(key) }}>
          {gradeLabels[key]}</button>)}
      </div>
      <button className={button+' border border-slate-300'} disabled={busy || !!edit}
        onClick={async () => {
          if (importing && !await discard()) return
          const toggle = () => { clear(); setList(''); importDraft.setItems([]); setImporting(!importing) }
          if (importing && importDraft.cloud.identity) void importDraft.waitLocal().then(toggle).catch(() => setError('本机尚未保存原件'))
          else toggle()
        }}>{importing ? '取消导入' : '一键导入研究部基准顺序表'}</button>
    </header>
    {!sorting && !importing && <button className={button} onClick={() => setSorting(true)}>继续排序草稿</button>}
    <FormDraftPanel draft={sortDraft} />
    <FormDraftPanel draft={importDraft} />
    {message && <p role="status" className="text-emerald-800">{message}</p>}
    {importing && <div className="space-y-3 border-y border-slate-200 py-4">
      <label className="block font-medium">上传基准表
        <input type="file" className="mt-2 block min-h-11 w-full file:mr-3 file:rounded-lg file:bg-blue-50 file:p-3 file:text-[#003e7e]"
          accept=".xlsx,.csv" disabled={busy} onChange={e => {
            const file = e.target.files?.[0]
            if (file) void inspect(file)
            e.target.value = ''
          }}/></label>
      <textarea aria-label="粘贴楼宇清单" placeholder="或粘贴楼宇清单，每行一个楼名" className="block min-h-24 w-full rounded-lg border border-slate-300 p-3"
        disabled={busy} value={list} onChange={e => { clear(); importDraft.setItems([]); setList(e.target.value) }}/>
      <button className={button+' border border-slate-300'} disabled={busy || !list.trim()} onClick={() => void inspect(list)}>预览匹配</button>
      {importDraft.files[0] && <button className={button} disabled={busy} onClick={() => void inspect(importDraft.files[0])}>
        重新预览 {importDraft.files[0].name}
      </button>}
      {preview && <>
        <h3 className="font-semibold">已匹配 {preview.matched.length} 栋 · 未匹配 {preview.unmatched.length} 项</h3>
        <div className="max-h-72 space-y-1 overflow-y-auto break-words">
          {preview.unmatched.map((text,i) => <p key={i} className="text-orange-800">{text}</p>)}
          {preview.matched.map(row => <p key={row.id}>{row.name} · {gradeLabels[baselineGrade(row.grade)!]} · {row.submarket || '未分商圈'}</p>)}
        </div>
        <p>按清单行序导入匹配项，同组其余楼宇按原顺序排在末尾。</p>
        <button className={primary} disabled={busy || !preview.groups.length || importDraft.offered || importDraft.busy || !!importDraft.progress.missing} onClick={() => void save()}>
          {busy ? '正在导入…' : '确认导入 '+preview.matched.length+' 栋'}</button>
      </>}
    </div>}
    {edit && <div className="sticky top-0 z-10 flex flex-wrap items-center gap-2 border-b border-blue-200 bg-[var(--cd-color-surface)] py-2">
      <span className="mr-auto font-medium">{edit.market || '未分商圈'} · 未保存</span>
      <button className={button} disabled={busy} onClick={() => { clear(); setEdit(undefined) }}>撤销调整</button>
      <button className={primary} disabled={busy || sortDraft.offered || sortDraft.busy} onClick={() => void save()}>{busy ? '保存中…' : '保存整组'}</button>
    </div>}
    {error && <div role="alert" className="sticky top-20 z-10 bg-[var(--cd-color-surface)] text-red-800">{error}
      <button className={button} disabled={busy} onClick={() => { clear(); setEdit(undefined); directory.reload() }}>放弃修改并重新读取</button></div>}
    {!importing && !groups.size && <p>该大类没有在跟楼宇</p>}
    {!importing && [...groups].map(([market,original]) => {
      const rows = edit?.market === market ? edit.rows : original
      const disabled = busy || (!!edit && edit.market !== market)
      return <section key={market} aria-label={market || '未分商圈'}>
        <h3 className="flex items-center gap-3 rounded-lg bg-slate-100 px-3 py-3 font-semibold">{market || '未分商圈'}
          <span className="font-normal text-slate-600">{rows.length} 栋</span></h3>
        <ol className="divide-y divide-slate-100">
          {rows.map((b,i) => <li key={b.id} draggable={!disabled} onDragStart={e => {
            e.dataTransfer.setData('application/x-building-id',b.id)
            e.dataTransfer.effectAllowed = 'move'
          }} onDragOver={e => { if (!disabled) e.preventDefault() }}
          onDrop={e => {
            e.preventDefault()
            const id = e.dataTransfer.getData('application/x-building-id')
            move(market,rows.findIndex(row => row.id === id),i)
          }} className="flex items-center gap-2 py-1 hover:bg-blue-50/50 sm:px-3">
            <span aria-hidden className="hidden cursor-grab text-slate-500 sm:inline">⠿</span>
            <span className="w-8 shrink-0 text-center tabular-nums text-slate-600">{i+1}</span>
            <span className="min-w-0 flex-1 break-words">{b.name}</span>
            {([-1,1] as const).map(step => <button key={step} disabled={disabled || !rows[i+step]} className={button+' shrink-0'}
              aria-label={(step < 0 ? '上移' : '下移')+b.name} onClick={() => move(market,i,i+step)}>{step < 0 ? '上移' : '下移'}</button>)}
          </li>)}
        </ol>
      </section>
    })}
  </section>
}
