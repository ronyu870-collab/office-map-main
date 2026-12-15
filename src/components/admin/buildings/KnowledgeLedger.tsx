import { useRef, useState } from 'react'
import Link from 'next/link'
import { FileText, Upload, Search } from 'lucide-react'
import { Dialog } from '@/src/components/ui'
import { authFetch } from '../adminRequest'
import { type Material, type Building, bound, ledger, ledgerHref, ledgerReadPath, send, useGuard, useOperation, useRead } from './model'
import s from './workspace.module.css'

const labels = { indexed:'已生效', indexing:'索引中', not_indexed:'未加入', failed:'入库失败' }
const sources = { markdown_direct:'Markdown 直入', offline_converted_markdown:'离线转 Markdown', raw_document:'原件提取' }
type Edit = { item?: Material; filename:string; content:string; building_id:string; dirty:boolean }
export function KnowledgeLedger({ buildings, buildingId }: { buildings: Building[]; buildingId?: string | null }) {
  const {data,error,mutate}=useRead<{items:Material[]}>(ledgerReadPath(buildingId))
  const [term,setTerm]=useState('')
  const [edit,setEdit]=useState<Edit>()
  const [indexing,setIndexing]=useState('')
  const {run,error:warning,busy}=useOperation()
  const upload=useRef<HTMLInputElement>(null)
  const target=useRef<Material | undefined>(undefined)
  const matchingBuilding = buildingId ? buildings.find(building => building.id === buildingId) : undefined
  const buildingLabel = matchingBuilding?.name ?? data?.items.find(item => item.building_id === buildingId)?.building_name ?? '指定楼宇'
  const rows=data?.items.filter(item=>(!buildingId || item.building_id === buildingId) &&
    [item.building_name,item.original_name,item.markdown_filename].join(' ').toLowerCase().includes(term.trim().toLowerCase()))
  useGuard(!!edit?.dirty,busy)
  function choose(item?:Material) { target.current=item; upload.current?.click() }
  function update(item:Material, action:string, changes:object={}) {
    void run(async()=>{
      if(action==='index') setIndexing(item.id)
      try { await send(ledger,{action,...bound(item),...changes}) }
      finally { setIndexing(''); await mutate() }
    })
  }
  function open(item:Material,mode:string) {
    void run(async()=>{
      const original=await authFetch(ledger+'?id='+item.id+'&original='+mode)
      const link=document.createElement('a')
      link.href=original.url;link.target='_blank';link.rel='noopener noreferrer';link.click()
    })
  }
  return <section className={s.workspace}>
    <header className={s.between}>
      <h2>资料库与 AI 知识库台账</h2>
      <Link href="/oss">研究资料库</Link>
      <div className={s.search}><Search size={17}/><input aria-label="查找资料" type="search" placeholder="楼宇或文件名" value={term} onChange={e=>setTerm(e.target.value)}/></div>
      <button className={s.primary} disabled={busy} onClick={()=>choose()}><Upload size={16}/>上传独立 Markdown 文档</button>
      <input type="file" ref={upload} hidden accept=".md,text/markdown" onChange={e=>{
        const file=e.target.files?.[0]
        const item=target.current
        e.target.value=''
        if(!file) return
        void run(async()=>{
          if(!/\.md$/i.test(file.name) || file.size>3000000 || !file.size) throw Error('请选择 3 MB 以内的 .md 文档')
          let content:string
          try {content=new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer())}
          catch {throw Error('请将文档另存为 UTF-8 后重传')}
          setEdit({item,filename:file.name,building_id:matchingBuilding?.id ?? '',content,dirty:true})
        })
      }}/>
    </header>
    {buildingId && <div className={s.ledgerScope}>
      <span className={s.neutral}>当前楼宇 · {buildingLabel}</span>
      <Link href={ledgerHref()}>清除楼宇筛选</Link>
    </div>}
    {error ? <p role="alert">台账读取失败，<button onClick={()=>void mutate()}>重试</button></p> :
      !rows ? <p>正在读取资料…</p> : !rows.length ? <p>没有符合条件的资料</p> : <>
        {warning && !edit && <p role="alert">{warning}</p>}
        <div className={s.ledger}>
          <div className={s.columns}><strong>原始文件 · {rows.length} 份</strong><strong>Markdown 关联</strong><strong>AI 知识库</strong><strong>AI 读取与范围</strong></div>
          {rows.map(item=>{
            const standalone=item.mime_type==='text/markdown'
            const online=item.original_location==='cloud'
            const status=indexing===item.id?'indexing':item.ai_index_status
            const available=online && item.status==='ready' && item.linked && item.ai_enabled
            return <article key={item.id} className={s.record}>
              <div>
                <strong><FileText size={16}/>{item.original_name}</strong>
                <span>{item.building_name}{!standalone && ' · '+(item.status==='ready'?'已上架':item.status==='pending'?'待审核':'已下架')}</span>
                <div role="group" aria-label="查看原件" className={s.actions}>
                  {online ? <>{item.mime_type==='application/pdf' && <button disabled={busy} onClick={()=>open(item,'preview')}>预览</button>}
                    <button disabled={busy} onClick={()=>open(item,'download')}>下载</button></> : '本地归档'}
                </div>
              </div>
              <div>
                <strong className={item.linked?s.good:s.warn}>{standalone?'独立 Markdown':item.linked?'已关联 Markdown':'未关联'}</strong>
                {item.markdown_filename && !standalone && <span>{item.markdown_filename}</span>}
                <div className={s.actions}>
                  {item.linked && <button disabled={busy} onClick={()=>void run(async()=>{
                    const detail=await authFetch(ledger+'?id='+item.id)
                    setEdit({item:detail,content:detail.markdown_inline_content,filename:detail.markdown_filename || '资料.md',building_id:'',dirty:false})
                  })}>查看与编辑</button>}
                  {(item.linked || item.mime_type==='application/pdf') && <button disabled={busy} onClick={()=>choose(item)}>{item.linked?'替换':'关联 .md'}</button>}
                </div>
              </div>
              <div>
                <strong className={status==='indexed'?s.good:status==='failed'?s.warn:s.neutral}>{labels[status]}</strong>
                {item.ai_index_source && <span>{sources[item.ai_index_source]} · <b className={s.count}>{item.ai_chunk_count} 个切片</b></span>}
                {item.ai_last_synced_at && <span>同步于 {new Date(item.ai_last_synced_at).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',dateStyle:'short',timeStyle:'short'})}</span>}
                {item.ai_last_error && <span>{item.ai_last_error}</span>}
                {available && status!=='indexing' && <button disabled={busy} onClick={()=>update(item,'index')}>{status==='indexed'?'重新入库':'加入知识库'}</button>}
                {status==='indexing' && <button disabled={busy} onClick={()=>void mutate()}>刷新进度</button>}
              </div>
              <div>
                <button className={s.toggle} type="button" role="switch" aria-checked={item.ai_enabled} disabled={busy}
                  onClick={()=>update(item,'access',{ai_enabled:!item.ai_enabled})}>AI 读取{item.ai_enabled?'已开启':'已关闭'}</button>
                <select disabled={busy} aria-label={item.original_name+'可见范围'} value={item.ai_visibility} onChange={e=>update(item,'access',{ai_visibility:e.target.value})}>
                  <option value="admin_only">仅管理员</option><option value="all">全员可读</option>
                </select>
              </div>
              {!standalone && item.status!=='pending' && <div role="group" aria-label="资料发布管理" className={s.publicationActions}>
                {item.status==='ready' ? <button type="button" className={s.unpublish} disabled={busy} onClick={()=>{
                  if (window.confirm(`确认下架「${item.original_name}」？`)) update(item,'publish',{published:false})
                }}>下架</button> : <button type="button" disabled={busy} onClick={()=>update(item,'publish',{published:true})}>上架</button>}
              </div>}
            </article>
          })}
        </div>
      </>}
    {edit && <Dialog open soft size="lg" title={edit.item?'查看与编辑 Markdown':'上传独立 Markdown 文档'}
      dismissible={!busy} onOpenChange={open=>{if(!open && (!edit.dirty || window.confirm('放弃尚未保存的修改？'))) setEdit(undefined)}}>
      <form className={s.form} onSubmit={e=>{
        e.preventDefault()
        void run(async()=>{
          const action=edit.item ? {action:'markdown',...bound(edit.item)} : {action:'standalone',building_id:edit.building_id}
          await send(ledger,{...action,filename:edit.filename,content:edit.content},edit.item?'PATCH':'POST')
          setEdit(undefined);await mutate()
        })
      }}>
        {edit.item ? <strong>{edit.item.original_name}</strong> : <label>所属楼宇<select required value={edit.building_id} onChange={e=>setEdit({...edit,building_id:e.target.value})}>
          <option value="">选择楼宇</option>{buildings.map(row=><option value={row.id} key={row.id}>{row.name}</option>)}</select></label>}
        <label>{edit.filename}<textarea required rows={14} disabled={busy} value={edit.content} onChange={e=>setEdit({...edit,dirty:true,content:e.target.value})}/></label>
        {edit.item?.linked && edit.dirty && <p>保存会替换现有正文并移除旧切片，请重新入库。</p>}
        {warning && <p role="alert">{warning}</p>}
        <button className={s.primary} disabled={busy || !edit.dirty || !edit.content.trim()}>{busy?'正在保存…':'保存 Markdown'}</button>
      </form>
    </Dialog>}
  </section>
}
