'use client'
import { RequiredMark } from './RequiredMark';
import * as React from 'react'
import { Button, Dialog } from '@/src/components/ui'
import { adminSubmission } from '@/src/services/adminSubmission'
import type { LeaseTransaction } from '@/src/types/lease-transaction'
import { buildLeaseTransactionChanges } from '../leaseTransactionChangeHistory'

const statuses={active:'当前生效',superseded:'历史旧版',voided:'已作废'}
const actionClass='min-h-8 text-sm font-medium text-[#003e7e] hover:underline max-md:min-h-11'
export function leaseVersions(sourceId:string,familyId?:string) {
  return adminSubmission<LeaseTransaction[]>('lease-submission/versions?'+new URLSearchParams(familyId?{family_id:familyId}:{source_id:sourceId}))
}
export function LeaseVersions({sourceId,familyId}:{sourceId:string;familyId?:string}) {
  const [rows,setRows]=React.useState<LeaseTransaction[]>()
  const [failed,setFailed]=React.useState(false)
  React.useEffect(()=>{
    let alive=true
    leaseVersions(sourceId,familyId).then(rows=>{if(alive)setRows(rows.sort((a,b)=>(b.version_no??1)-(a.version_no??1)))})
      .catch(()=>{if(alive)setFailed(true)})
    return ()=>{alive=false}
  },[sourceId,familyId])
  return <section aria-label="成交版本" className="divide-y divide-slate-200 bg-white px-5 text-sm">
    {!rows&&<p className="py-3">{failed?'版本读取失败，请重新打开。':'正在读取版本…'}</p>}
    {rows?.map(row=>{
      const previous=rows.find(r=>r.id===row.supersedes_id)
      return <div key={row.id} className="space-y-1 break-words py-3">
        <strong>V{row.version_no}　<span className={row.record_status==='active'?'text-emerald-800':row.record_status==='voided'?'text-red-800':'text-slate-600'}>{statuses[row.record_status??'active']}</span></strong>
        <p>原录入人　{row.original_submitter_name||row.submitter_name||'—'}{row.modified_by_name&&'　修改人　'+row.modified_by_name}</p>
        {row.modification_reason&&<p>修改原因　{row.modification_reason}</p>}
        {row.void_reason&&<p>作废原因　{row.void_reason} · {row.voided_by_name} · {time(row.voided_at)}</p>}
        {previous&&buildLeaseTransactionChanges(previous,row).map(c=><p key={c.key}>{c.label}　{c.beforeText} → {c.afterText}</p>)}
      </div>
    })}
  </section>
}
function time(value?:string|null) {
  return value?new Date(value).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false}):'—'
}

export function VoidLease({id,name,onClose,onChange}:{id:string;name:string;onClose:()=>void;onChange:(id:string)=>void}) {
  const [reason,setReason]=React.useState('')
  const [error,setError]=React.useState('')
  const [busy,setBusy]=React.useState(false)
  const pending=React.useRef<{reason:string;key:string}|null>(null)
  async function submit(){
    if (busy||!reason.trim()) return
    setBusy(true);setError('')
    if (pending.current?.reason!==reason) pending.current={key:crypto.randomUUID(),reason}
    try {
      await adminSubmission('lease-submission/void',{p_id:id,p_reason:reason.trim(),p_request_id:pending.current.key})
      onChange(id);onClose()
    } catch(cause) {setError(cause instanceof Error?cause.message:'作废未确认，请重试。')}
    finally {setBusy(false)}
  }
  return <Dialog open onOpenChange={open=>{if(!open&&!busy)onClose()}} title="作废 / 删除" footer={<>
    <Button variant="secondary" disabled={busy} onClick={onClose}>取消</Button>
    <Button disabled={busy||!reason.trim()} onClick={submit}>确认作废</Button></>}>
    <p className="mb-3 break-words">{name} 作废后将移出统计，可从已作废列表恢复。</p>
    <label>作废原因<RequiredMark /><textarea required value={reason} maxLength={2000} onChange={e=>setReason(e.target.value)} disabled={busy} className="mt-2 block min-h-24 w-full rounded-md border border-slate-300 p-2"/></label>
    {error&&<p role="alert" className="text-red-800">{error}</p>}
  </Dialog>
}

export function VoidedLeases({onChange}:{onChange:()=>void}) {
  const [rows,setRows]=React.useState<LeaseTransaction[]>()
  const [busy,setBusy]=React.useState('')
  const [error,setError]=React.useState('')
  const [notice,setNotice]=React.useState('')
  const [expanded,setExpanded]=React.useState('')
  const pending=React.useRef(new Map<string,string>())
  React.useEffect(()=>{
    let alive=true
    adminSubmission<LeaseTransaction[]>('lease-submission/versions?status=voided').then(data=>{if(alive)setRows(data)})
      .catch(()=>{if(alive)setError('无法读取已作废记录，请重新打开。')})
    return ()=>{alive=false}
  },[])
  async function restore(id:string) {
    if (busy) return
    setBusy(id);setError('');setNotice('')
    if (!pending.current.has(id)) pending.current.set(id,crypto.randomUUID())
    try {
      await adminSubmission('lease-submission/restore',{p_id:id,p_request_id:pending.current.get(id)})
      setRows(prev=>prev?.filter(r=>r.id!==id));setNotice('已恢复，成交重新计入统计。');onChange()
    } catch(cause) {setError(cause instanceof Error?cause.message:'恢复未确认，请重试。')}
    finally {setBusy('')}
  }
  return <section aria-label="已作废成交" className="divide-y divide-slate-200 bg-white px-4 text-sm">
    {error&&<p role="alert" className="py-3 text-red-800">{error}</p>}
    {notice&&<p role="status" className="py-3 text-emerald-800">{notice}</p>}
    {!error&&!rows?.length&&<p className="py-4">{rows?'没有已作废的成交':'正在读取…'}</p>}
    {rows?.map(r=><div key={r.id} className="flex flex-wrap items-start justify-between gap-3 py-3">
      <div className="min-w-0 flex-1 break-words"><strong>{r.company} · {r.new_building}</strong>
        <p className="my-1">作废原因　{r.void_reason}</p><p>{r.voided_by_name} · {time(r.voided_at)}</p>
        <button className={actionClass} aria-expanded={expanded===r.id} onClick={()=>setExpanded(expanded===r.id?'':r.id??'')}>查看版本</button>
        {r.id&&expanded===r.id&&<LeaseVersions key={r.id} sourceId={r.id} familyId={r.family_id}/>}
      </div>
      <Button variant="secondary" disabled={!!busy||!r.id} onClick={()=>r.id&&restore(r.id)}>恢复</Button>
    </div>)}
  </section>
}
