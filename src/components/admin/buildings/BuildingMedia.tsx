import Image from 'next/image'
import { useRef } from 'react'
import { type Material, bound, ledger, root, send, useOperation, useRead } from './model'
import s from './workspace.module.css'

type Photo = { id: string; url: string | null; is_cover: boolean; eligible: boolean; caption: string }
const path = root+'/photos'
export function BuildingMedia({ id }: {id: string}) {
  const params = '?building_id='+id
  const photos=useRead<{photos:Photo[]}>(path+params)
  const materials=useRead<{items:Material[]}>(ledger+params)
  const input=useRef<HTMLInputElement>(null)
  const {busy,error,run}=useOperation()
  const attachments=materials.data?.items.filter(item=>item.mime_type!=='text/markdown')
  function update(body: object, method: string) {
    void run(async()=>{ await send(path,body,method); await photos.mutate() })
  }
  return <section className={s.media}>
    <div className={s.between}>
      <h3>实景照片</h3>
      <input ref={input} hidden type="file" accept="image/jpeg,image/png,image/webp" onChange={e=>{
        const file=e.target.files?.[0]
        e.target.value=''
        if (!file) return
        const form=new FormData()
        form.set('file',file); form.set('building_id',id)
        update(form,'POST')
      }}/>
      <button className={s.secondary} disabled={busy} onClick={()=>input.current?.click()}>上传外观实景</button>
    </div>
    {error && <p role="alert">{error}</p>}
    {photos.error ? <p role="alert">照片读取失败</p> : photos.data?.photos.length===0 ? <p>尚未上传实景图</p> :
      <div className={s.photos}>{photos.data?.photos.map(photo=><figure key={photo.id}>
        {photo.url ? <Image unoptimized width={320} height={200} src={photo.url} alt={photo.caption}/> : <p>照片暂不可用</p>}
        <figcaption className={s.actions}>
          {photo.is_cover ? <strong className={s.good}>封面 · AI 首选</strong> : photo.eligible &&
            <button disabled={busy} onClick={()=>update({id:photo.id,building_id:id},'PATCH')}>设为封面</button>}
          <button disabled={busy} onClick={()=>{ if(window.confirm('从本楼移除这张照片？')) update({id:photo.id,building_id:id},'DELETE') }}>删除</button>
        </figcaption>
      </figure>)}</div>}
    <h3>招商附件</h3>
    {materials.error ? <p role="alert">附件读取失败</p> : attachments?.length===0 ? <p>本楼还没有招商附件</p> :
      attachments?.map(item=><div className={s.between} key={item.id}><span>{item.original_name}</span>
        {item.status==='pending' ? '待审核' : <button disabled={busy} onClick={()=>void run(async()=>{
          await send(ledger,{action:'publish',...bound(item),published:item.status!=='ready'}); await materials.mutate()
        })}>{item.status==='ready'?'下架':'上架'}</button>}</div>)}
  </section>
}
