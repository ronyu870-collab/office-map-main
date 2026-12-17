'use client'

import * as React from 'react'
import { AppHeader, Button, Dialog, LoadingState } from '@/src/components/ui'
import { supabase } from '@/src/services/supabaseClient'
import { adminSubmission } from '@/src/services/adminSubmission'
import { useSystemConfig } from '@/src/lib/system-config/client'
import { baselineComparator } from '@/src/lib/buildings/baselineSort'
import { readQuarterlyPages } from '../quarterlyReadPages'
import { BATCH_COLUMNS, restoreQuarterlyNotes } from '../quarterlyBatch'
import { buildQuarterlySubmissionPayload, getQuarterlyRowIssues, type QuarterlyDraftRow } from '../quarterlyDataEntry'
import { quarterlyPresentation } from '../quarterlyPresentation'
import type { SubmissionReceipt } from '../quarterlySubmissionAttempt'
import { useDocumentTitle } from '@/src/hooks/useDocumentTitle'

const management='/admin?section=submissions'
const tabs={GradeA:'甲级',GradeB:'乙级',BP:'产业园'}
type Tab=keyof typeof tabs
export function categoryForGrade(grade:unknown):Tab {
  const value=String(grade??'').trim().toUpperCase()
  return value.includes('BP')||value==='BUSINESS PARK'?'BP':value.startsWith('B')?'GradeB':'GradeA'
}

export const draftFields=[...BATCH_COLUMNS,{field:'qOwner',label:'业主'},{field:'qPropMan',label:'物业公司'}]
export function formalDraft(row:Record<string,unknown>):QuarterlyDraftRow {
  const draft:QuarterlyDraftRow=restoreQuarterlyNotes(String(row.notes??''))
  for (const [field,column] of Object.entries({qQuote:'asking_rent',qProp:'management_fee',qFace:'face_rent',qFree:'rent_free_period',qVacArea:'vacant_area',qOwner:'owner',qPropMan:'property_management'}))
    draft[field]=String(row[column]??'')
  return draft
}

export function AdminScope({all=false}:{all?:boolean}) {
  return <nav aria-label="填报范围" className="flex flex-wrap items-center gap-x-3 border-t border-slate-200 bg-white px-3 text-sm sm:px-5">
    <a href="/update?mode=mine" aria-current={!all?'page':undefined} className="py-3 aria-current:font-semibold aria-current:text-[#003e7e]">我的楼宇</a>
    <a href="/update?mode=all" aria-current={all?'page':undefined} className="py-3 aria-current:font-semibold aria-current:text-[#003e7e]">全部楼宇</a>
    <a href={management} className="ml-auto py-3 font-medium text-[#003e7e]">进入填报管理 →</a>
  </nav>
}

type Project={sort_order?:number|null;id:string;name:string;grade:string;submarket:string;total_area:number;owner:string;property_management:string}
type Row=Project & {prior?:Formal;future:boolean;tab:Tab;key:string;assigned:string;baseline:QuarterlyDraftRow;expected:string|null}
type Snapshot={projects:{id:string;owners:string[]}[];people:{id:string;name:string}[]}
type Formal=Record<string,unknown>&{id:string;building_id:string;future_supply_id:string;total_area:number}
async function readScope(year:number,quarter:number,future:boolean):Promise<Row[]> {
  const [projects,formal,scope]=await Promise.all([
    readQuarterlyPages<Project>((from,to)=>(future
      ?supabase.from('future_supplies').select('id,name,grade,submarket,total_area,owner,property_management').not('is_entered_market','is',true).eq('quarterly_reporting_enabled',true)
      :supabase.from('buildings').select('id,name,grade,submarket,sort_order,total_area:leasable_area,owner,property_management').eq('is_active',true).eq('project_type','stock').eq('tracking_scope','tracked').eq('quarterly_reporting_enabled',true)
    ).order('id').range(from,to)),
    readQuarterlyPages<Formal>((from,to)=>supabase.from(future?'future_supply_submissions':'quarterly_submissions')
      .select('*').eq('record_year',year).eq('record_quarter',quarter).order('created_at',{ascending:false}).order('id',{ascending:false}).range(from,to)),
    supabase.rpc('project_assignment_snapshot_v1',{p_kind:future?'future':'stock',p_year:year,p_quarter:quarter}),
  ])
  if (scope.error||!scope.data) throw new Error('分配信息读取失败')
  const {people,projects:assignments}=scope.data as Snapshot
  const names=new Map(people.map(p=>[p.id,p.name]))
  const byId=new Map(assignments.map(a=>[a.id,a.owners.map(id=>names.get(id)).filter(Boolean).join('、')]))
  const last=new Map(formal.reverse().map(r=>[future?r.future_supply_id:r.building_id,r]))
  return projects.map(project=>{
    const prior=last.get(project.id)
    return {...project,prior,future,tab:categoryForGrade(project.grade),key:(future?'future:':'stock:')+project.id,
      assigned:byId.get(project.id)||'未分配',baseline:formalDraft(prior??project),expected:prior?.id??null,
      total_area:Number(prior?.total_area && Number(prior.total_area)>0 ? prior.total_area : project.total_area)}
  })
}

interface Props {year:number;quarter:number;actorId:string;target:string|null;returnTo:string|null;lag:boolean}
export function AdminQuarterlyEditor({year,quarter,actorId,target,returnTo,lag}:Props) {
  useDocumentTitle(`${year} Q${quarter} 全量填报`)
  const orders=useSystemConfig().submarket_order
  const [rows,setRows]=React.useState<Row[]>()
  const [tab,setTab]=React.useState<Tab>('GradeA')
  const [query,setQuery]=React.useState('')
  const [edits,setEdits]=React.useState<Record<string,QuarterlyDraftRow>>({})
  const [confirm,setConfirm]=React.useState(false)
  const [reason,setReason]=React.useState('')
  const [busy,setBusy]=React.useState(false)
  const [error,setError]=React.useState('')
  const [saved,setSaved]=React.useState(0)
  const [reload,setReload]=React.useState(0)
  const pending=React.useRef<{body:string;key:string}|null>(null)
  const back=returnTo?.startsWith('/admin?') && new URLSearchParams(returnTo.slice(7)).get('section')==='submissions'?returnTo:management
  React.useEffect(()=>{
    let alive=true
    Promise.all([readScope(year,quarter,false),readScope(year,quarter,true)]).then(groups=>{
      if (!alive) return
      const projects=groups.flat()
      const focused=projects.find(r=>r.id===target)
      if (target&&!focused) setError('当前季度找不到该在跟项目，请核对分配范围。')
      if (!reload) setTab(focused?.tab??projects.find(r=>r.tab==='GradeA')?.tab??projects[0]?.tab??'GradeA')
      setRows(projects)
    }).catch(()=>{if (alive) setError('无法读取全部项目，请刷新重试。')})
    return ()=>{alive=false}
  },[year,quarter,target,reload])
  React.useEffect(()=>{
    if (!target) return
    const item=document.getElementById('project-'+target)
    const viewport=item?.parentElement
    if (!item || !viewport) return
    // Scroll only the project list. Scrolling its ancestors can hide the fixed workspace header.
    const box=item.getBoundingClientRect()
    viewport.scrollTop+=box.top-viewport.getBoundingClientRect().top-(viewport.clientHeight-box.height)/2
  },[rows,target])
  const dirty=Object.keys(edits).length
  React.useEffect(()=>{
    if (!dirty) return
    const guard=(e:BeforeUnloadEvent)=>{e.preventDefault();e.returnValue=''}
    window.addEventListener('beforeunload',guard)
    return ()=>window.removeEventListener('beforeunload',guard)
  },[dirty])
  const visible=(rows??[]).filter(r=>r.tab===tab&&[r.name,r.submarket,r.assigned].join(' ').toLowerCase().includes(query.trim().toLowerCase()))
    .sort(baselineComparator(orders))
  const changed=(rows??[]).filter(r=>edits[r.key])
  const label='仅提交已修改的 '+dirty+' 栋'
  const payload=(r:Row,draft:QuarterlyDraftRow)=>buildQuarterlySubmissionPayload(draft,{userId:null,userName:'',year,quarter,totalArea:r.total_area})
  function patch(r:Row) {
    const edited=payload(r,edits[r.key])
    const original=payload(r,r.baseline)
    // Compare with the stored submission before applying project defaults.
    // Preserve existing rent and vacancy on unrelated note-only changes.
    const fields=Object.entries(edited).filter(([field,value])=>{
      if (['user_id','user_name','record_year','record_quarter'].includes(field)) return false
      if (!r.prior || value!==original[field as keyof typeof original]) return true
      if (value == null) return false
      if (field==='total_area') return Number(r.prior.total_area)!==value
      if (field==='vacancy_rate' && !(Number(r.prior.total_area)>0)) return true
      return r.prior[field] == null && ['vacancy_rate','net_effective_rent'].includes(field)
    })
    return {...Object.fromEntries(fields),[r.future?'future_supply_id':'building_id']:r.id,expected_id:r.expected}
  }
  function edit(r:Row,field:string,value:string) {
    setSaved(0);setError('')
    setEdits(prev=>{
      const next={...prev,[r.key]:{...(prev[r.key]??r.baseline),[field]:value}}
      if (JSON.stringify(payload(r,next[r.key]))===JSON.stringify(payload(r,r.baseline))) delete next[r.key]
      return next
    })
  }
  function review() {
    for (const r of changed) {
      const issue=getQuarterlyRowIssues(edits[r.key],r.total_area).find(i=>i.severity==='error')
      if (issue) {setError(r.name+' · '+issue.message);return}
    }
    setError('');setConfirm(true)
  }
  async function submit() {
    if (!dirty||busy) return
    setBusy(true);setError('')
    try {
      const group=(future:boolean)=>changed.filter(r=>r.future===future).map(patch)
      const args={p_regular_rows:group(false),p_future_rows:group(true),p_year:year,p_quarter:quarter,p_tab:tab,p_reason:reason.trim()||null}
      const body=JSON.stringify(args)
      if (pending.current?.body!==body) pending.current={body,key:crypto.randomUUID()}
      const receipt=await adminSubmission<SubmissionReceipt>('update/admin-override',{...args,p_request_id:pending.current.key},actorId)
      if (receipt.regular_count!==args.p_regular_rows.length||receipt.future_count!==args.p_future_rows.length) throw new Error('提交数量未确认，请核对后重试。')
      setSaved(dirty);setEdits({});setRows(undefined);setReload(n=>n+1);setConfirm(false);setReason('');pending.current=null
    } catch (cause) {setError(cause instanceof Error?cause.message:'未确认提交结果，请重试。')}
    finally {setBusy(false)}
  }
  return <main className="flex h-dvh min-w-0 flex-col bg-slate-50 text-sm text-slate-800">
    <header className="shrink-0 bg-white"><AppHeader title={'季度数据填报 · '+year+' Q'+quarter} homeHref="/"/><AdminScope all/></header>
    {lag&&<p className="bg-amber-50 px-4 py-2 text-amber-900">填报季度待切换　<a href={management} className="underline">进入填报管理 →</a></p>}
    <div className="flex flex-wrap items-center gap-2 border-y border-slate-200 px-3 py-2 sm:px-5">
      {(Object.keys(tabs) as Tab[]).map(t=><button key={t} aria-pressed={t===tab} disabled={!!dirty&&t!==tab} onClick={()=>{setTab(t);setQuery('')}} className="min-h-10 rounded-md px-3 aria-pressed:bg-white aria-pressed:font-semibold aria-pressed:text-[#003e7e] disabled:opacity-50">{tabs[t]}</button>)}
      <input type="search" value={query} onChange={e=>setQuery(e.target.value)} placeholder="项目、商圈或负责人" aria-label="搜索全部楼宇" className="min-h-10 min-w-0 flex-1 rounded-md border border-slate-300 bg-white px-3 max-sm:order-3 max-sm:basis-40 sm:max-w-md"/>
      <span className="ml-auto">{visible.length} 栋</span>
      <Button className="max-sm:order-4" disabled={!dirty||busy} onClick={review}>{label}</Button>
    </div>
    {saved>0&&<div role="status" className="flex flex-wrap items-center gap-4 bg-emerald-50 px-4 py-3 text-emerald-900">已提交 {saved} 栋<a href={back} className="rounded-md bg-[#003e7e] px-4 py-2 font-medium text-white">返回填报管理</a></div>}
    {error&&!confirm&&<p role="alert" className="p-3 text-red-800">{error}</p>}
    <section className="min-h-0 flex-1 overflow-auto px-3 sm:px-5" aria-label="全部楼宇填报">
      {!rows&&!error&&<LoadingState label="正在读取全部楼宇" rows={5}/>}
      {rows&&!visible.length&&<p className="p-5">当前分类没有匹配的项目。</p>}
      <div className="sticky top-0 z-10 hidden grid-cols-[1.5fr_repeat(5,1fr)_1.5fr] gap-3 border-b border-slate-300 bg-slate-100 py-3 font-medium xl:grid">
        <span>项目 · 负责人</span><span>报价</span><span>物业费</span><span>表面租金</span><span>免租期（月）</span><span>空置面积（㎡）</span><span>备注</span>
      </div>
      {visible.map(r=>{
        const draft=edits[r.key]??r.baseline
        const {current}=quarterlyPresentation(draft,r.total_area,null,r.future)
        return <article id={'project-'+r.id} key={r.key} className={'grid grid-cols-2 items-start gap-3 border-b border-slate-200 py-3 md:grid-cols-4 xl:grid-cols-[1.5fr_repeat(5,1fr)_1.5fr] '+(target===r.id?'bg-amber-50 ring-2 ring-inset ring-amber-500 max-xl:px-3':edits[r.key]?'bg-blue-50':'')}>
        <div className="col-span-2 min-w-0 break-words xl:col-span-1 xl:pl-2"><strong>{r.name}</strong>{r.future?' · 未来供应':''}<p className="mt-1 text-slate-600">{r.submarket} · {r.assigned}</p>
          <details className="mt-1 text-slate-700"><summary className="cursor-pointer text-[#003e7e]">业主与物业</summary>
            {draftFields.slice(-2).map(({field,label})=><label key={field}>{label}<input aria-label={r.name+' '+label} className="mb-2 block min-h-10 w-full rounded-md border bg-white px-2" value={draft[field]??''} onChange={e=>edit(r,field,e.target.value)}/></label>)}
          </details></div>
        {BATCH_COLUMNS.map(({label,field})=><label key={field} className="min-w-0 text-slate-700"><span className="xl:sr-only">{label}{field==='qFree'?'（月）':field==='qVacArea'?'（㎡）':''}</span>
          <input aria-label={r.name+' '+label} type={field==='qRemark'?'text':'number'} step="any" value={draft[field]??''} onChange={e=>edit(r,field,e.target.value)} className="mt-1 block min-h-10 w-full rounded-md border border-slate-300 bg-white px-2 text-base tabular-nums focus:border-blue-800"/>
          {field==='qVacArea'&&current.vacancy!=='—'&&<span className="text-xs">空置率 {current.vacancy}</span>}
          {field==='qFace'&&current.net!=='—'&&<span className="text-xs">净有效 {current.net}</span>}
        </label>)}
      </article>})}
    </section>
    <Dialog open={confirm} onOpenChange={v=>{if(!busy)setConfirm(v)}} title={label} footer={<><Button variant="secondary" disabled={busy} onClick={()=>setConfirm(false)}>取消</Button><Button disabled={busy} onClick={submit}>{busy?'正在提交':'确认提交'}</Button></>}>
      {changed.map(r=><div key={r.key} className="mb-3 text-sm"><strong>{r.name} · {r.assigned}</strong>
        {draftFields.filter(c=>r.baseline[c.field]!==edits[r.key][c.field]).map(c=><p key={c.field} className="break-words">{c.label}　{r.baseline[c.field]||'—'} → {edits[r.key][c.field]||'—'}</p>)}</div>)}
      <label>修改原因（选填）<textarea value={reason} maxLength={2000} disabled={busy} onChange={e=>setReason(e.target.value)} className="mt-1 w-full rounded-md border p-2"/></label>
      {error&&<p role="alert" className="text-red-800">{error}</p>}
    </Dialog>
  </main>
}
