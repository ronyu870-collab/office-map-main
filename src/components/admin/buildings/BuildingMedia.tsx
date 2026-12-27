import Image from 'next/image'
import { useEffect, useRef } from 'react'
import { ImagePlus, Paperclip, Star, Trash2 } from 'lucide-react'
import { type Material, bound, ledger, ledgerReadPath, root, send, useGuard, useOperation, useRead, useRefreshLedger } from './model'
import s from './workspace.module.css'

type Photo = { id: string; url: string | null; is_cover: boolean; eligible: boolean; caption: string }
const path = root + '/photos'

export function BuildingMedia({ id, onBusyChange }: { id: string; onBusyChange?: (busy: boolean) => void }) {
  const params = '?building_id=' + id
  const photos = useRead<{ photos: Photo[] }>(path + params)
  const materials = useRead<{ items: Material[] }>(ledgerReadPath(id))
  const refreshLedger = useRefreshLedger()
  const input = useRef<HTMLInputElement>(null)
  const { busy, error, run } = useOperation()
  useGuard(false, busy)
  useEffect(() => { onBusyChange?.(busy) }, [busy, onBusyChange])
  const attachments = materials.data?.items.filter(item => item.mime_type !== 'text/markdown')

  function update(body: object, method: string) {
    void run(async () => {
      await send(path, body, method)
      await photos.mutate()
    })
  }

  return (
    <div className={s.mediaStack}>
      <section className={s.formGroup}>
        <div className={s.sectionHeadRow}>
          <h3 className={s.groupHeading}>实景照片</h3>
          <input
            ref={input}
            hidden
            type="file"
            accept="image/jpeg,image/png,image/webp"
            onChange={e => {
              const file = e.target.files?.[0]
              e.target.value = ''
              if (!file) return
              const form = new FormData()
              form.set('file', file)
              form.set('building_id', id)
              update(form, 'POST')
            }}
          />
          <button type="button" className={s.secondaryBtn} disabled={busy} onClick={() => input.current?.click()}>
            <ImagePlus size={15} aria-hidden="true" />
            上传外观实景
          </button>
        </div>

        {error && <p className={s.alertBanner} role="alert">{error}</p>}

        {photos.error ? (
          <p className={s.alertBanner} role="alert">照片读取失败</p>
        ) : !photos.data ? (
          <p className={s.mutedState}>正在读取实景照片…</p>
        ) : photos.data.photos.length === 0 ? (
          <div className={s.emptyInline}>尚未上传实景图，可点击右上角上传建筑外观照片。</div>
        ) : (
          <div className={s.photoGrid}>
            {photos.data.photos.map(photo => (
              <figure key={photo.id} className={s.photoCard}>
                <div className={s.photoThumb}>
                  {photo.url ? (
                    <Image unoptimized width={320} height={200} src={photo.url} alt={photo.caption || '楼宇实景照片'} />
                  ) : (
                    <span className={s.mutedState}>照片暂不可用</span>
                  )}
                </div>
                <figcaption className={s.photoCaption}>
                  {photo.is_cover ? (
                    <span className={s.pillGood}>
                      <Star size={12} aria-hidden="true" />封面 · AI 首选
                    </span>
                  ) : photo.eligible ? (
                    <button
                      type="button"
                      className={s.inlineActionBtn}
                      disabled={busy}
                      onClick={() => update({ id: photo.id, building_id: id }, 'PATCH')}
                    >
                      设为封面
                    </button>
                  ) : (
                    <span className={s.mutedMeta}>实景图</span>
                  )}
                  <button
                    type="button"
                    className={s.inlineDangerBtn}
                    disabled={busy}
                    onClick={() => {
                      if (window.confirm('从本楼移除这张照片？')) update({ id: photo.id, building_id: id }, 'DELETE')
                    }}
                  >
                    <Trash2 size={13} aria-hidden="true" />删除
                  </button>
                </figcaption>
              </figure>
            ))}
          </div>
        )}
      </section>

      <section className={s.formGroup}>
        <h3 className={s.groupHeading}>招商附件</h3>
        {materials.error ? (
          <p className={s.alertBanner} role="alert">附件读取失败</p>
        ) : !materials.data ? (
          <p className={s.mutedState}>正在读取招商附件…</p>
        ) : attachments?.length === 0 ? (
          <div className={s.emptyInline}>本楼还没有招商附件。</div>
        ) : (
          <div className={s.attachmentList}>
            {attachments?.map(item => (
              <div className={s.attachmentRow} key={item.id}>
                <div className={s.attachmentInfo}>
                  <Paperclip size={15} aria-hidden="true" className={s.attachmentIcon} />
                  <span className={s.attachmentName}>{item.original_name}</span>
                </div>
                <div className={s.attachmentAction}>
                  {item.status === 'pending' ? (
                    <span className={s.pillWarn}>待审核</span>
                  ) : (
                    <>
                      <span className={item.status === 'ready' ? s.pillGood : s.pillNeutral}>
                        {item.status === 'ready' ? '已上架' : '已下架'}
                      </span>
                      <button
                        type="button"
                        className={item.status === 'ready' ? s.inlineDangerBtn : s.inlineActionBtn}
                        disabled={busy}
                        onClick={() => {
                          const published = item.status !== 'ready'
                          if (!published && !window.confirm(`确认下架「${item.original_name}」？`)) return
                          void run(async () => {
                            try {
                              await send(ledger, { action: 'publish', ...bound(item), published })
                            } finally {
                              await refreshLedger(id)
                            }
                          })
                        }}
                      >
                        {item.status === 'ready' ? '下架' : '上架'}
                      </button>
                    </>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  )
}
