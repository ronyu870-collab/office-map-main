'use client'

import { useDraftEntry } from '@/src/hooks/useDraftTarget';
import { formDraft } from '@/src/lib/drafts/registry';
import { useFormDraft } from '@/src/hooks/useFormDraft';
import { FormDraftPanel } from '@/src/components/drafts/FormDraftPanel';
import { draftOriginal, useFileFormDraft } from '@/src/hooks/useFileFormDraft';
import { useEffect, useEffectEvent, useMemo, useRef, useState } from 'react'
import { ArrowUpRight } from 'lucide-react'
import { Button } from '@/src/components/ui'
import { evaluatePermission } from '@/src/lib/permissions'
import {
  reportTextLimits,
  type QuarterlyReportAdminPayload,
  type QuarterlyReportPublication,
  type QuarterlyReportVisibility,
} from '@/src/lib/quarterly-research/publicationTypes'
import { usePermissionContext } from '@/src/lib/system-config/client'
import { useAdminEditProtection } from '../AdminEditProtection'
import { authFetch } from '../adminRequest'
import { send, useGuard, useRead } from '../buildings/model'
import s from './publicationPanel.module.css'

const endpoint = '/api/admin/quarterly-reports'
const choices = [
  { value: 'draft', label: '草稿' },
  { value: 'admin_only', label: '仅管理员' },
  { value: 'all', label: '全员可见' },
] as const
const acceptedCoverTypes = ['image/jpeg', 'image/png', 'image/webp']

type ReportContent = Pick<QuarterlyReportPublication, 'title' | 'subtitle' | 'executiveSummary' | 'commentaryMarkdown'>
type CoverChange = { url: string } | { upload: true }
type Message = { text: string; error?: boolean }
type ReportPatch = Partial<ReportContent> & {
  quarterKey: string
  updatedAt: string
  coverImageUrl?: string | null
  visibility?: QuarterlyReportVisibility
}

function readingHref(quarterKey: string, preview = false) {
  return '/quarterly-research/v2?edition=' + encodeURIComponent(quarterKey) + (preview ? '&preview=1' : '')
}

function safeCoverUrl(value: string) {
  try {
    return new URL(value).protocol === 'https:' ? value : ''
  } catch {
    return ''
  }
}

function Feedback({ message }: { message?: Message }) {
  if (!message) return null
  return <p className={message.error ? s.error : s.notice} role={message.error ? 'alert' : 'status'}>{message.text}</p>
}

function CoverImage({ src, reload }: { src: string; reload?: () => Promise<unknown> }) {
  const [failed, setFailed] = useState(false)
  const [retrying, setRetrying] = useState(false)
  const [retryError, setRetryError] = useState('')
  async function retry() {
    if (!reload || retrying) return
    setRetrying(true)
    setRetryError('')
    try { await reload() }
    catch (error) { setRetryError(error instanceof Error ? error.message : '未能读取封面。') }
    finally { setRetrying(false) }
  }
  if (failed) return <div className={s.coverFailure}>
    <p className={s.error} role="alert">{retryError || '封面无法显示。'}</p>
    {reload && <button className={s.remove} type="button" disabled={retrying} onClick={() => void retry()}>
      {retrying ? '正在读取…' : '重新读取封面'}
    </button>}
  </div>
  // An administrator-supplied URL is shown directly without routing it through the image optimizer.
  // eslint-disable-next-line @next/next/no-img-element
  return <img className={s.cover} src={src} alt="季报封面预览" referrerPolicy="no-referrer" onError={() => setFailed(true)} />
}

function formFromReport(report: QuarterlyReportPublication): ReportContent {
  return {
    title: report.title,
    subtitle: report.subtitle,
    executiveSummary: report.executiveSummary,
    commentaryMarkdown: report.commentaryMarkdown,
  }
}

function ReportEditor({ report, disabled, onSave, reloadCover }: {
  report: QuarterlyReportPublication
  disabled: boolean
  onSave: (publication: QuarterlyReportPublication) => Promise<unknown>
  reloadCover: () => Promise<unknown>
}) {
  const [edits, setEdits] = useState<Partial<ReportContent>>({})
  const [coverChange, setCoverChange] = useState<CoverChange>()
  const [coverError, setCoverError] = useState('')
  const [operation, setOperation] = useState<'content' | 'visibility'>()
  const [contentMessage, setContentMessage] = useState<Message>()
  const [scopeMessage, setScopeMessage] = useState<Message>()
  const running = useRef(false)
  const fileInput = useRef<HTMLInputElement>(null)
  const base = formFromReport(report)
  const fields = { ...base, ...edits }
  const contentDirty = Object.keys(edits).some(key => fields[key as keyof ReportContent] !== base[key as keyof ReportContent])
  const dirty = contentDirty || Boolean(coverChange)
  const [editContent, setEditContent] = useState(false)
  const [editScope, setEditScope] = useState(false)
  const [scopeRequest, setScopeRequest] = useState<QuarterlyReportVisibility>()
  const [scopeIntent, setScopeIntent] = useState<QuarterlyReportVisibility>()
  const [editedAt, setEditedAt] = useState('')
  const draftValue = { edits, coverChange: coverChange ?? null, updatedAt: editedAt || report.updatedAt }
  const content = useFileFormDraft({
    form: formDraft('quarterlyPublish', report.quarterKey, report.id, 'content'), enabled: !disabled && (editContent || dirty),
    value: draftValue, dirty,
    onRecover: value => {
      const change = value.coverChange
      setEditedAt(value.updatedAt)
      setEdits(Object.fromEntries(Object.entries(value.edits ?? {}).filter(([, entry]) => typeof entry === 'string')))
      setCoverChange(change && 'upload' in change && change.upload ? { upload: true }
        : change && 'url' in change && typeof change.url === 'string' ? { url: change.url } : undefined)
      setCoverError(''); setContentMessage(undefined)
    },
  })
  const scope = useFormDraft({
    form: formDraft('quarterlyPublish', report.quarterKey, report.id, 'visibility'), enabled: !disabled && editScope,
    value: { visibility: scopeIntent }, dirty: !!scopeIntent,
    onRecover: value => { setScopeIntent(value.visibility); setScopeMessage(undefined) },
  })
  useDraftEntry('quarterlyPublish', target => {
    if (disabled || target.parts[0] !== report.quarterKey || target.parts[1] !== report.id) return false
    if (target.parts[2] === 'content') setEditContent(true)
    else if (target.parts[2] === 'visibility') setEditScope(true)
    else return false
    return true
  })
  const stale = !!editedAt && editedAt !== report.updatedAt
  const busy = Boolean(operation) || content.busy || scope.busy
  useGuard(dirty, busy)

  const externalCover = report.coverKind === 'external' ? (report.coverImageUrl ?? '') : ''
  const file = content.files[0]
  const uploadPreviewUrl = useMemo(() => file && typeof URL.createObjectURL === 'function' ? URL.createObjectURL(file) : undefined, [file])
  useEffect(() => {
    if (uploadPreviewUrl) return () => URL.revokeObjectURL(uploadPreviewUrl)
  }, [uploadPreviewUrl])
  const coverInputUrl = !coverChange ? externalCover : 'url' in coverChange ? coverChange.url : ''
  const coverPreview = file ? uploadPreviewUrl : coverChange ? safeCoverUrl(coverInputUrl.trim()) : report.coverImageUrl
  const coverPresent = Boolean(file || coverInputUrl || (!coverChange && report.hasCover))

  function edit(field: keyof ReportContent, value: string) {
    if (!editedAt) setEditedAt(report.updatedAt)
    setEdits(current => ({ ...current, [field]: value }))
    setContentMessage(undefined)
  }

  function changeCover(url: string) {
    if (fileInput.current) fileInput.current.value = ''
    if (!editedAt) setEditedAt(report.updatedAt)
    content.setItems([]); setCoverChange({ url })
    setCoverError('')
    setContentMessage(undefined)
  }

  function chooseCover(file: File | undefined) {
    if (!file) return
    if (!acceptedCoverTypes.includes(file.type) || file.size > 4 * 1024 * 1024) {
      if (fileInput.current) fileInput.current.value = ''
      setCoverError('请选择不超过 4 MB 的 JPG、PNG 或 WebP 图片。')
      return
    }
    try { content.setItems([draftOriginal(file)]) }
    catch { setCoverError('请检查封面文件名和大小。'); return }
    if (!editedAt) setEditedAt(report.updatedAt)
    setCoverChange({ upload: true })
    setCoverError('')
    setContentMessage(undefined)
  }

  async function save(visibility?: QuarterlyReportVisibility) {
    if (running.current || disabled || busy || (visibility ? scope.offered : content.offered || stale)) return
    const patch: ReportPatch = { quarterKey: report.quarterKey, updatedAt: report.updatedAt }
    if (visibility) {
      setScopeIntent(visibility)
      patch.visibility = visibility
      setScopeMessage(undefined)
    } else {
      const url = coverChange && 'url' in coverChange ? coverChange.url.trim() : undefined
      if (url && !safeCoverUrl(url)) {
        setCoverError('请输入以 https:// 开头的图片链接。')
        return
      }
      Object.assign(patch, fields)
      if (url !== undefined) patch.coverImageUrl = url || null
      setContentMessage(undefined)
    }
    let body: ReportPatch | FormData = patch
    if (file && !visibility) {
      const multipart = new FormData()
      multipart.set('payload', JSON.stringify(patch))
      multipart.set('cover', file)
      body = multipart
    }

    running.current = true
    setOperation(visibility ? 'visibility' : 'content')
    try {
      const revision = visibility ? await scope.prepare({ visibility }) : await content.prepare()
      const { publication } = await send(endpoint, body) as { publication: QuarterlyReportPublication }
      if (visibility) {
        await scope.complete(revision)
        setScopeIntent(undefined)
        if (editedAt && !stale) setEditedAt(publication.updatedAt)
      } else {
        await content.complete(revision)
        setEditedAt('')
      }
      await onSave(publication)
      if (visibility) {
        setScopeMessage({ text: visibility === 'draft' ? '季报已下架并转为草稿。' : '季报可见范围已更新。' })
      } else {
        setEdits({})
        setCoverChange(undefined)
        setCoverError('')
        if (fileInput.current) fileInput.current.value = ''
        setContentMessage({ text: '内容已保存。' })
      }
    } catch (error) {
      const message = { text: error instanceof Error ? error.message : '未能保存，请重试。', error: true }
      if (visibility) setScopeMessage(message)
      else setContentMessage(message)
    } finally {
      running.current = false
      setOperation(undefined)
    }
  }

  // Only an explicit click in this live editor can change visibility. The
  // queued click is never serialised and cannot survive a reload or recovery.
  const submitScope = useEffectEvent((visibility: QuarterlyReportVisibility) => {
    setScopeRequest(undefined)
    if (!scope.offered) void save(visibility)
  })
  useEffect(() => {
    if (!scopeRequest || !editScope) return
    let live = true
    queueMicrotask(() => { if (live) submitScope(scopeRequest) })
    return () => { live = false }
  }, [scopeRequest, editScope])

  return <article className={s.editor}>
    <div className={s.editorHeader}>
      <h3>季报内容</h3>
      {dirty ? <span className={s.pending}>有未保存的修改</span> :
        <a className={s.link} href={readingHref(report.quarterKey, true)} target="_blank" rel="noreferrer">
          预览季报 <ArrowUpRight size={16} aria-hidden="true" />
        </a>}
    </div>
    {!editContent && !dirty && !disabled && <button type="button" className={s.remove}
      onClick={() => setEditContent(true)}>继续编辑季报草稿</button>}
    <FormDraftPanel draft={content} />
    {stale && <p role="alert">季报已更新，请核对恢复的内容。
      <Button variant="secondary" onClick={() => setEditedAt(report.updatedAt)}>已核对最新季报</Button></p>}
    <form onFocus={() => setEditContent(true)} onSubmit={event => { event.preventDefault(); void save() }}>
      <fieldset disabled={disabled || busy} className={s.fields}>
        <div className={s.textFields}>
          <label>标题<input required maxLength={reportTextLimits.title} value={fields.title} onChange={event => edit('title', event.target.value)} /></label>
          <label>副标题<input maxLength={reportTextLimits.subtitle} value={fields.subtitle} onChange={event => edit('subtitle', event.target.value)} /></label>
          <label>执行摘要<textarea rows={3} maxLength={reportTextLimits.executiveSummary} value={fields.executiveSummary}
            onChange={event => edit('executiveSummary', event.target.value)} /></label>
          <label>市场点评<textarea rows={5} maxLength={reportTextLimits.commentaryMarkdown} value={fields.commentaryMarkdown}
            onChange={event => edit('commentaryMarkdown', event.target.value)} /></label>
        </div>
        <section className={s.coverFields} aria-label="封面图片">
          <label>上传封面<input type="file" ref={fileInput} accept={acceptedCoverTypes.join(',')}
            onChange={event => chooseCover(event.target.files?.[0])} /></label>
          <label>或填写图片链接<input type="url" value={coverInputUrl}
            onChange={event => changeCover(event.target.value)} placeholder="https://" /></label>
          {coverError && <p className={s.error} role="alert">{coverError}</p>}
          {coverPreview && <CoverImage key={coverPreview} src={coverPreview}
            reload={report.coverKind === 'uploaded' && !coverChange ? reloadCover : undefined} />}
          {coverPresent && <button className={s.remove} type="button" onClick={() => changeCover('')}>移除封面</button>}
        </section>
      </fieldset>
      <div className={s.save}>
        <Button type="submit" disabled={!dirty || !fields.title.trim() || disabled || busy || stale || content.offered || !!content.progress.missing}>
          {operation === 'content' ? '正在保存…' : '保存内容'}
        </Button>
        <Feedback message={contentMessage} />
      </div>
    </form>
    <section className={s.visibility} aria-label="发布范围">
      <div>
        <h3>发布范围</h3>
        {dirty ? <p>保存内容后可发布。</p> :
          report.visibility !== 'draft' ? <p>选择草稿即可下架。</p> : null}
      </div>
      {!editScope && !disabled && <button type="button" className={s.remove}
        onClick={() => setEditScope(true)}>找回上次选择的范围</button>}
      <FormDraftPanel draft={scope} allowDialog={!content.showRecovery} />
      {scopeIntent && !busy && <p>上次选择了“{choices.find(choice => choice.value === scopeIntent)?.label}”，尚未确认。请重新选择后应用。</p>}
      <div className={s.choices}>
        {choices.map(choice => <button key={choice.value} type="button" aria-pressed={report.visibility === choice.value}
          disabled={disabled || busy || scope.offered || (dirty && choice.value !== 'draft')}
          onFocus={() => setEditScope(true)}
          onClick={() => {
            if (choice.value === report.visibility) return
            setEditScope(true)
            setScopeRequest(choice.value)
          }}>
          {choice.label}
        </button>)}
      </div>
      {operation === 'visibility' && <p role="status">正在更新发布范围…</p>}
      <Feedback message={scopeMessage} />
    </section>
  </article>
}

export function QuarterlyReportPublishPanel({ initialQuarter }: { initialQuarter?: string | null }) {
  const allowed = evaluatePermission(usePermissionContext(), 'manage')
  const read = useRead<QuarterlyReportAdminPayload>(allowed ? endpoint : null)
  const { requestNavigation } = useAdminEditProtection()
  const [selection, setSelection] = useState<string>()
  const [generating, setGenerating] = useState(false)
  const [generation, setGeneration] = useState(0)
  const [message, setMessage] = useState<Message>()
  const generationLock = useRef(false)
  useGuard(false, generating)

  const data = read.data
  const available = new Set(data?.availableQuarters.map(entry => entry.quarterKey))
  const staticKeys = new Set(data?.staticEditions.map(entry => entry.quarterKey))
  const quarters = Array.from(new Set([
    ...Array.from(available).filter(quarter => !staticKeys.has(quarter)),
    ...(data?.publications ?? []).map(entry => entry.quarterKey),
  ])).sort().reverse()
  const preferred = selection ?? initialQuarter
  const staticEdition = data?.staticEditions.find(entry => entry.quarterKey === preferred)
  const quarter = (preferred && (quarters.includes(preferred) || staticEdition) ? preferred : quarters[0]) ?? ''
  const publication = data?.publications.find(entry => entry.quarterKey === quarter)
  const canGenerate = available.has(quarter) && !staticKeys.has(quarter) && (!publication || publication.visibility === 'draft')

  function savePublication(saved: QuarterlyReportPublication) {
    return read.mutate(current => current ? {
      ...current,
      publications: [saved, ...current.publications.filter(entry => entry.quarterKey !== saved.quarterKey)],
    } : current, { revalidate: false })
  }

  async function reloadCover(report: QuarterlyReportPublication) {
    const fresh = await authFetch(endpoint) as QuarterlyReportAdminPayload
    const next = fresh.publications.find(entry => entry.id === report.id)
    if (!next || next.updatedAt !== report.updatedAt) throw new Error('季报已更新，请重新打开后核对。')
    return read.mutate(current => current ? {
      ...current,
      publications: current.publications.map(entry => entry.id === report.id && entry.updatedAt === report.updatedAt
        ? { ...entry, coverImageUrl: next.coverImageUrl } : entry),
    } : current, { revalidate: false })
  }

  async function generate() {
    if (!canGenerate || generationLock.current) return
    generationLock.current = true
    setGenerating(true)
    setMessage(undefined)
    try {
      const { publication: generated } = await send(endpoint, { action: 'generate_draft', quarterKey: quarter }, 'POST') as {
        publication: QuarterlyReportPublication
      }
      if (publication) setGeneration(current => current + 1)
      await savePublication(generated)
      setMessage({ text: publication ? '草稿的季度数据已更新。' : '季报草稿已生成。' })
    } catch (error) {
      setMessage({ text: error instanceof Error ? error.message : '未能生成草稿，请重试。', error: true })
    } finally {
      generationLock.current = false
      setGenerating(false)
    }
  }

  return <div className={s.workspace}>
    <div className={s.content}>
      <header className={s.header}>
        <h2>季度研究报告</h2>
        <p>根据已发布的季度数据生成。</p>
      </header>
      {!allowed ? <p>此栏目由管理员管理。</p> : read.error && !data ?
        <div className={s.loading}>
          <p role="alert" className={s.error}>未能读取季报列表，请重试。</p>
          <Button variant="secondary" onClick={() => void requestNavigation(() => { void read.mutate() })}>重试</Button>
        </div> : !data ? <p role="status">正在读取季报…</p> : <>
          {quarters.length || staticEdition ? <>
            <section className={s.source} aria-label="选择季度">
              <div className={s.sourceActions}>
                <label>报告季度
                  <select value={quarter} disabled={generating} onChange={event => {
                    const value = event.target.value
                    void requestNavigation(() => { setSelection(value); setMessage(undefined) })
                  }}>
                    {staticEdition && <option value={staticEdition.quarterKey}>{staticEdition.quarterKey.replace('Q', ' Q')}</option>}
                    {quarters.map(option => <option key={option} value={option}>{option.replace('Q', ' Q')}</option>)}
                  </select>
                </label>
                {staticEdition ?
                  <a className={s.link} href={readingHref(staticEdition.quarterKey)} target="_blank" rel="noreferrer">
                    查看往期季报 <ArrowUpRight size={16} aria-hidden="true" />
                  </a> : <Button variant={publication ? 'secondary' : 'primary'} disabled={!canGenerate || generating}
                    onClick={() => void requestNavigation(() => { void generate() })}>
                    {generating ? '正在生成…' : publication ? '刷新季度数据' : '生成季报草稿'}
                  </Button>}
              </div>
              {publication && publication.visibility !== 'draft' && <p>下架后可以刷新季度数据。</p>}
              <Feedback message={message} />
            </section>
            {publication && <ReportEditor key={publication.id + ':' + generation} report={publication} disabled={generating}
              onSave={savePublication} reloadCover={() => reloadCover(publication)} />}
          </> : <p className={s.empty}>暂无可生成季报的季度。请先到填报管理发布季度数据。</p>}
          {data.staticEditions.length > 0 && <details className={s.archive}>
            <summary>往期季报<span> · 只读</span></summary>
            <ul>{data.staticEditions.map(item => <li key={item.quarterKey}>
              <span>{item.title}</span>
              <a className={s.link} href={readingHref(item.quarterKey)} target="_blank" rel="noreferrer">
                查看 {item.quarterKey.replace('Q', ' Q')} <ArrowUpRight size={16} aria-hidden="true" />
              </a>
            </li>)}</ul>
          </details>}
        </>}
    </div>
  </div>
}
