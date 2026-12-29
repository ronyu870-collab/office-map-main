'use client'

import { useDraftEntry } from '@/src/hooks/useDraftTarget';
import { formDraft } from '@/src/lib/drafts/registry';
import { useFormDraft } from '@/src/hooks/useFormDraft';
import { FormDraftPanel } from '@/src/components/drafts/FormDraftPanel';
import { draftOriginal, useFileFormDraft } from '@/src/hooks/useFileFormDraft';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ArrowUpRight } from 'lucide-react'
import { Button, Dialog } from '@/src/components/ui'
import { businessError } from '@/src/components/ui/businessError'
import { evaluatePermission } from '@/src/lib/permissions'
import {
  reportTextLimits,
  type QuarterlyReportAdminPayload,
  type QuarterlyReportPublication,
  type QuarterlyReportVisibility,
} from '@/src/lib/quarterly-research/publicationTypes'
import { usePermissionContext } from '@/src/lib/system-config/client'
import { useAdminDirtyGuard, useAdminEditProtection } from '../AdminEditProtection'
import { QuarterlyStatusBar, useQuarterQuery, useQuarterlySummary } from './ReviewWorkspace'
import { snapshotLabel } from './model'
import { authFetch } from '../adminRequest'
import { send, useRead } from '../buildings/model'
import s from './publicationPanel.module.css'

const endpoint = '/api/admin/quarterly-reports'
const choices = [
  { value: 'admin_only', label: '仅管理员' },
  { value: 'all', label: '全员可见' },
] as const
const acceptedCoverTypes = ['image/jpeg', 'image/png', 'image/webp']

type Catalog = QuarterlyReportAdminPayload & { drafts: QuarterlyReportPublication[] }
type ReportContent = Pick<QuarterlyReportPublication, 'title' | 'subtitle' | 'executiveSummary' | 'commentaryMarkdown'>
type CoverChange = { url: string } | { upload: true }
type Message = { text: string; error?: boolean }
type ReportPatch = Partial<ReportContent> & {
  quarterKey: string
  updatedAt: string
  coverImageUrl?: string | null
}

function readingHref(quarterKey: string) {
  return '/quarterly-research/v2?edition=' + encodeURIComponent(quarterKey)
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
    catch (error) { setRetryError(businessError(error, '未能读取封面。')) }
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

function ReportEditor({ report, live, releaseUpdatedAt, disabled, sourceVerified, onSave, reloadCover }: {
  report: QuarterlyReportPublication
  live?: QuarterlyReportPublication
  releaseUpdatedAt: string | null
  disabled: boolean
  sourceVerified: boolean
  onSave: (type: 'drafts' | 'publications', saved: QuarterlyReportPublication | null) => Promise<unknown>
  reloadCover: () => Promise<unknown>
}) {
  const [edits, setEdits] = useState<Partial<ReportContent>>({})
  const [coverChange, setCoverChange] = useState<CoverChange>()
  const [coverError, setCoverError] = useState('')
  const [operation, setOperation] = useState<'content' | 'preview' | 'visibility'>()
  const [decision, setDecision] = useState<{ visibility: QuarterlyReportVisibility; releaseUpdatedAt: string | null }>()
  const confirm = decision?.visibility
  const setConfirm = (visibility?: QuarterlyReportVisibility) => setDecision(visibility ? { visibility, releaseUpdatedAt } : undefined)
  const [preview, setPreview] = useState<ReactNode>()
  const [checked, setChecked] = useState<string>()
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
  const [scopeIntent, setScopeIntent] = useState<QuarterlyReportVisibility>()
  const [editedAt, setEditedAt] = useState('')
  const draftValue = { edits, coverChange: coverChange ?? null, updatedAt: editedAt || report.updatedAt }
  const content = useFileFormDraft({
    form: formDraft('quarterlyPublish', report.quarterKey, report.id, 'content'), enabled: !disabled && (editContent || dirty),
    value: draftValue, dirty,
    onRecover: value => {
      const change = value.coverChange
      setEditedAt(value.updatedAt)
      setEdits(Object.fromEntries(Object.entries(value.edits ?? {}).filter(([key, entry]) =>
        Object.hasOwn(base, key) && typeof entry === 'string')))
      setChecked(undefined)
      setConfirm(undefined)
      setCoverChange(change && 'upload' in change && change.upload ? { upload: true }
        : change && 'url' in change && typeof change.url === 'string' ? { url: change.url } : undefined)
      setCoverError(''); setContentMessage(undefined)
    },
  })
  const scope = useFormDraft({
    form: formDraft('quarterlyPublish', report.quarterKey, report.id, 'visibility'), enabled: !disabled && editScope,
    value: { visibility: scopeIntent }, dirty: !!scopeIntent,
    onRecover: value => {
      if (!['admin_only', 'all', 'draft'].includes(String(value.visibility))) throw new Error('请重新选择发布范围。')
      setScopeIntent(value.visibility)
      setConfirm(undefined)
      setScopeMessage(undefined)
    },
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
  useAdminDirtyGuard(dirty || busy, '放弃尚未保存的季报草稿修改？', busy)
  const canPublish = !scope.offered && !stale && !content.offered && !disabled && !busy && !dirty && checked === report.updatedAt && sourceVerified
  const canConfirm = !scope.offered && decision?.releaseUpdatedAt === releaseUpdatedAt &&
    (confirm === 'draft' ? Boolean(live) && !disabled && !busy : canPublish)

  // A recovered choice can never create a publish or withdrawal confirmation.
  function chooseScope(visibility: QuarterlyReportVisibility) {
    setEditScope(true)
    setScopeIntent(visibility)
    setConfirm(visibility)
  }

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
    content.setItems([])
    setCoverChange(report.coverKind !== 'uploaded' && url === externalCover ? undefined : { url })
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

  async function save() {
    if (running.current || disabled || !dirty || busy || content.offered || stale || content.progress.missing) return
    const patch: ReportPatch = { quarterKey: report.quarterKey, updatedAt: report.updatedAt, ...fields }
    const url = coverChange && 'url' in coverChange ? coverChange.url.trim() : undefined
    if (url && !safeCoverUrl(url)) {
      setCoverError('请输入以 https:// 开头的图片链接。')
      return
    }
    if (url !== undefined) patch.coverImageUrl = url || null
    let body: ReportPatch | FormData = patch
    if (file) {
      const multipart = new FormData()
      multipart.set('payload', JSON.stringify(patch))
      multipart.set('cover', file)
      body = multipart
    }
    running.current = true
    setOperation('content')
    setContentMessage(undefined)
    setScopeMessage(undefined)
    try {
      const revision = await content.prepare()
      const { draft } = await send(endpoint, body) as { draft: QuarterlyReportPublication }
      if (draft?.quarterKey !== report.quarterKey || draft.visibility !== 'draft' || !draft.updatedAt) {
        throw new Error('草稿保存未确认，请重新读取后核对。')
      }
      await content.complete(revision)
      setEditedAt('')
      content.setItems([])
      await onSave('drafts', draft)
      setEdits({})
      setChecked(undefined)
      setCoverChange(undefined)
      setCoverError('')
      if (fileInput.current) fileInput.current.value = ''
      setContentMessage({ text: live ? '已保存草稿，线上版本保持不变。' : '已保存草稿。' })
    } catch (error) {
      setContentMessage({ text: businessError(error, '未能保存，请重试。'), error: true })
    } finally {
      running.current = false
      setOperation(undefined)
    }
  }

  async function openPreview() {
    if (running.current || disabled || dirty) return
    setContentMessage(undefined)
    setScopeMessage(undefined)
    running.current = true
    setOperation('preview')
    try {
      const params = new URLSearchParams({ preview: report.quarterKey, updatedAt: report.updatedAt })
      const [result, { PublishedQuarter }] = await Promise.all([
        authFetch(endpoint + '?' + params, { cache: 'no-store' }),
        import('@/src/app/quarterly-research/v2/components/PublishedQuarter'),
      ])
      if (result.updatedAt !== report.updatedAt || result.payload?.edition !== report.quarterKey || !result.payload.publication) {
        throw new Error('草稿版本已变化，请重新读取。')
      }
      setPreview(<PublishedQuarter payload={result.payload} preview offline={false} />)
    } catch (error) {
      setContentMessage({ text: businessError(error, '未能预览，请重试。'), error: true })
    } finally {
      running.current = false
      setOperation(undefined)
    }
  }

  async function release() {
    if (running.current || !confirm || !canConfirm) return
    const withdraw = confirm === 'draft'
    running.current = true
    setOperation('visibility')
    setScopeMessage(undefined)
    try {
      const revision = await scope.prepare({ visibility: confirm })
      const { publication } = await send(endpoint, {
        quarterKey: report.quarterKey, updatedAt: report.updatedAt, liveUpdatedAt: releaseUpdatedAt,
        ...(withdraw ? { action: 'withdraw' } : { action: 'publish', visibility: confirm }),
      }, 'POST') as { publication: QuarterlyReportPublication | null }
      if (withdraw ? publication !== null : publication?.quarterKey !== report.quarterKey || publication.visibility !== confirm) {
        throw new Error('未确认季报发布结果，请重新读取。')
      }
      await scope.complete(revision)
      setScopeIntent(undefined)
      await onSave('publications', publication)
      setScopeMessage({ text: withdraw ? '已下架，草稿已保留。' : '季报已发布。' })
    } catch (error) {
      setScopeMessage({ text: businessError(error, '未能更新发布状态，请重试。'), error: true })
    } finally {
      running.current = false
      setOperation(undefined)
      setConfirm(undefined)
    }
  }

  return <article className={s.editor}>
    <div className={s.editorHeader}>
      <h3>管理员草稿</h3>
      {dirty ? <span className={s.pending}>有未保存的修改</span> :
        <button type="button" className={s.link} disabled={disabled || busy || content.offered || stale} onClick={openPreview}>
          {operation === 'preview' ? '正在读取…' : '预览草稿'}
        </button>}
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
          {operation === 'content' ? '正在保存…' : '保存草稿'}
        </Button>
        <Feedback message={contentMessage} />
      </div>
    </form>
    <section className={s.visibility} aria-label="发布范围">
      <div>
        <h3>发布范围</h3>
        <p>{dirty ? '请先保存，再预览草稿。' : !sourceVerified ? '请先核对季度来源。'
          : checked === report.updatedAt ? '本版草稿已核对，可选择发布范围。' : '请先预览并核对本版草稿。'}</p>
      </div>
      {!editScope && !disabled && <button type="button" className={s.remove}
        onClick={() => setEditScope(true)}>找回上次选择的范围</button>}
      <FormDraftPanel draft={scope} allowDialog={!content.showRecovery} />
      {scopeIntent && !confirm && !busy && <p>上次选择了“{scopeIntent === 'draft' ? '下架季报' : choices.find(choice => choice.value === scopeIntent)?.label}”，尚未确认。请重新选择后应用。</p>}
      <div className="flex flex-wrap gap-2">
        {choices.map(choice => <Button key={choice.value} variant={choice.value === 'all' ? 'primary' : 'secondary'}
          disabled={!canPublish} onClick={() => chooseScope(choice.value)}>
          {choice.label}
        </Button>)}
        {live && <Button variant="danger" disabled={disabled || busy || scope.offered} onClick={() => chooseScope('draft')}>下架季报</Button>}
      </div>
      <Feedback message={scopeMessage} />
    </section>
    {preview && <Dialog open presentation="fullscreen" title={report.quarterKey + ' · 仅管理员预览'}
      onOpenChange={open => { if (!open) setPreview(undefined) }}
      footer={<>
        <Button variant="secondary" onClick={() => setPreview(undefined)}>返回编辑</Button>
        <Button onClick={() => { setChecked(report.updatedAt); setPreview(undefined) }}>已核对草稿</Button>
      </>}>
      <div className="max-md:[&_nav]:flex-wrap max-md:[&_nav_a]:inline-flex max-md:[&_nav_a]:min-h-11 max-md:[&_nav_a]:items-center">
        {preview}
      </div>
    </Dialog>}
    {confirm && <Dialog open title={(confirm === 'draft' ? '下架' : '发布') + ' ' + report.quarterKey + ' 季报'}
      dismissible={!busy} onOpenChange={open => { if (!open) setConfirm(undefined) }}
      footer={<>
        <Button variant="secondary" disabled={busy} onClick={() => setConfirm(undefined)}>取消</Button>
        <Button variant={confirm === 'draft' ? 'danger' : 'primary'} disabled={!canConfirm} onClick={release}>
          {busy ? '正在提交…' : confirm === 'draft' ? '确认下架' : '确认发布'}
        </Button>
      </>}>
      {!busy && !canConfirm && <p className={s.error} role="alert">版本或来源正在核对，请返回检查最新状态。</p>}
      {confirm === 'draft'
        ? <p>下架《{live?.title}》后，读者将无法继续访问。管理员草稿和本页尚未保存的修改都会保留。</p>
        : <p>将已核对的《{report.title}》（{snapshotLabel(report.updatedAt)} 保存）发布为
          <strong>{confirm === 'all' ? '全员可见' : '仅管理员可见'}</strong>。
          {live && '当前线上版本会被替换。'}</p>}
    </Dialog>}
  </article>
}

export function QuarterlyReportPublishPanel({ initialQuarter }: { initialQuarter?: string | null }) {
  const allowed = evaluatePermission(usePermissionContext(), 'manage')
  const read = useRead<Catalog>(allowed ? endpoint : null)
  const { requestNavigation } = useAdminEditProtection()
  const { query, navigate } = useQuarterQuery()
  const [generating, setGenerating] = useState(false)
  const [generation, setGeneration] = useState(0)
  const [message, setMessage] = useState<Message>()
  const generationLock = useRef(false)
  useAdminDirtyGuard(generating, undefined, generating)

  const data = read.data
  const available = new Set(data?.availableQuarters.map(entry => entry.quarterKey))
  const staticKeys = new Set(data?.staticEditions.map(entry => entry.quarterKey))
  const preferred = (query.get('quarter') ?? initialQuarter)?.toUpperCase()
  const selected = preferred && /^(20\d{2}|2100)Q[1-4]$/.test(preferred) ? preferred : ''
  const quarters = Array.from(new Set([
    ...Array.from(available).filter(quarter => !staticKeys.has(quarter)),
    ...(data?.publications ?? []).map(entry => entry.quarterKey),
    ...(data?.drafts ?? []).map(entry => entry.quarterKey),
    ...(selected ? [selected] : []),
  ])).sort().reverse()
  const quarter = selected || quarters[0] || ''
  const staticEdition = data?.staticEditions.find(entry => entry.quarterKey === quarter)
  const draft = data?.drafts?.find(entry => entry.quarterKey === quarter)
  const live = data?.publications.find(entry => entry.quarterKey === quarter)
  const summary = useQuarterlySummary(quarter, [draft?.updatedAt, live?.updatedAt].join('/'), allowed && !!data)
  const status = summary.data
  const mismatched = status && !staticEdition && (status.live?.updatedAt !== live?.updatedAt || status.draft?.updatedAt !== draft?.updatedAt)
  // Older locked quarters can predate whole-quarter snapshots. The server excludes rollbacks.
  const hasSource = Boolean(status && !status.rolledBack && available.has(quarter) && status.lockedCount > 0)
  const canGenerate = Boolean(hasSource && !mismatched && !staticEdition && !read.error)

  function savePublication(type: 'drafts' | 'publications', saved: QuarterlyReportPublication | null) {
    return read.mutate(current => current ? {
      ...current,
      [type]: [...(saved ? [saved] : []), ...current[type].filter(entry => entry.quarterKey !== quarter)],
    } : current, { revalidate: false })
  }

  function reload() {
    void requestNavigation(() => {
      setMessage(undefined)
      setGeneration(value => value + 1)
      void read.mutate()
      summary.reload()
    })
  }

  async function reloadCover(report: QuarterlyReportPublication) {
    const fresh = await authFetch(endpoint) as Catalog
    const next = fresh.drafts.find(entry => entry.id === report.id)
    if (!next || next.updatedAt !== report.updatedAt) throw new Error('季报已更新，请重新打开后核对。')
    return read.mutate(current => current ? {
      ...current,
      drafts: current.drafts.map(entry => entry.id === report.id && entry.updatedAt === report.updatedAt
        ? { ...entry, coverImageUrl: next.coverImageUrl } : entry),
    } : current, { revalidate: false })
  }

  async function generate() {
    if (!canGenerate || generationLock.current) return
    generationLock.current = true
    setGenerating(true)
    setMessage(undefined)
    try {
      const { draft: generated } = await send(endpoint, { action: 'generate_draft', quarterKey: quarter,
        updatedAt: draft?.updatedAt }, 'POST') as { draft: QuarterlyReportPublication }
      if (generated?.quarterKey !== quarter || generated.visibility !== 'draft' || !generated.updatedAt) {
        throw new Error('草稿生成未确认，请重新读取后核对。')
      }
      if (draft) setGeneration(current => current + 1)
      await savePublication('drafts', generated)
      setMessage({ text: draft ? '草稿的季度数据已更新。' : '季报草稿已生成。' })
    } catch (error) {
      setMessage({ text: businessError(error, '未能生成草稿，请重试。'), error: true })
    } finally {
      generationLock.current = false
      setGenerating(false)
    }
  }

  return <div className={`${s.workspace} max-md:[&_:is(button,a,summary)]:min-h-11!`}>
    <div className={s.content}>
      {!allowed ? <p>此栏目由管理员管理。</p> : read.error && !data ?
        <div className={s.loading}>
          <p role="alert" className={s.error}>未能读取季报列表，请重试。</p>
          <Button variant="secondary" onClick={() => void requestNavigation(() => { void read.mutate() })}>重试</Button>
        </div> : !data ? <p role="status">正在读取季报…</p> : <>
          {quarters.length ? <>
            <section className={s.source} aria-label="选择季度">
              <div className={s.sourceActions}>
                <label>报告季度
                  <select value={quarter} disabled={generating} onChange={event => {
                    const value = event.target.value
                    void requestNavigation(() => {
                      navigate({ section: 'buildings-materials', tab: 'quarterly-reports', quarter: value })
                      setMessage(undefined)
                    })
                  }}>
                    {quarters.map(option => <option key={option} value={option}>{option.replace('Q', ' Q')}</option>)}
                  </select>
                </label>
                {staticEdition ?
                  <a className={s.link} href={readingHref(staticEdition.quarterKey)} target="_blank" rel="noreferrer">
                    查看往期季报 <ArrowUpRight size={16} aria-hidden="true" />
                  </a> : <Button variant={draft ? 'secondary' : 'primary'} disabled={!canGenerate || generating}
                    onClick={() => void requestNavigation(() => { void generate() })}>
                    {generating ? '正在生成…' : draft ? '刷新季度数据' : '生成季报草稿'}
                  </Button>}
                <Button variant="secondary" disabled={generating || read.isValidating} onClick={reload}>重新读取</Button>
                {live && <a className={s.link} href={readingHref(quarter)} target="_blank" rel="noreferrer">
                  查看线上版 <ArrowUpRight size={16} aria-hidden="true" />
                </a>}
              </div>
              <QuarterlyStatusBar {...summary} editor />
              {read.error || mismatched ? <p className={s.error} role="alert">版本可能已更新，请重新读取后核对。</p> :
                !staticEdition && status && !hasSource ? <p>本季暂无可用数据，请先到
                  <a href={'/admin?section=submissions&tab=review&quarter=' + quarter} className={s.link}>填报管理发布地图数据</a>。</p> :
                !staticEdition && status && !status.fullSnapshotId ? <p>本季使用历史锁定数据，暂无整季快照。</p> :
                draft && live && status?.draft && <p>管理员草稿来源 · {status.draft.sourceSnapshotAt
                  ? snapshotLabel(status.draft.sourceSnapshotAt) : '历史锁定数据'}。保存草稿不会改变线上内容。</p>}
              <Feedback message={message} />
            </section>
            {draft && !staticEdition && <ReportEditor key={quarter + ':' + generation} report={draft} live={live}
              disabled={generating || read.isValidating || Boolean(read.error || mismatched)}
              releaseUpdatedAt={status?.releaseUpdatedAt ?? live?.updatedAt ?? null}
              sourceVerified={Boolean(hasSource && status?.draft && !status.draft.sourceChanged)}
              onSave={savePublication} reloadCover={() => reloadCover(draft)} />}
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
