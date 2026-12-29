'use client'

import { useDraftEntry } from '@/src/hooks/useDraftTarget';
import { formDraft } from '@/src/lib/drafts/registry';
import { LongTextArea } from '@/src/components/drafts/LongTextArea';
import { FormDraftPanel } from '@/src/components/drafts/FormDraftPanel';
import { draftOriginal, useFileFormDraft } from '@/src/hooks/useFileFormDraft';
import { containsSensitiveText } from '@/src/lib/drafts/security'
import { useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { ArrowUpRight, ChevronLeft, ChevronRight, FileText, Search, Upload, X } from 'lucide-react'
import { Dialog } from '@/src/components/ui'
import { authFetch } from '../adminRequest'
import {
  type Material,
  type Building,
  bound,
  ledger,
  ledgerHref,
  ledgerReadPath,
  send,
  useGuard,
  useOperation,
  useRead,
  useRefreshLedger,
} from './model'
import s from './workspace.module.css'

const labels = { indexed: '已生效', indexing: '索引中', not_indexed: '未加入', failed: '入库失败' } as const
const sources = {
  markdown_direct: 'Markdown 直入',
  offline_converted_markdown: '离线转 Markdown',
  raw_document: '原件提取',
} as const

type LedgerStatusFilter = 'all' | 'indexed' | 'pending_index' | 'unlinked' | 'archived'
type Edit = { item?: Material; original?: File; filename: string; content: string; building_id: string; dirty: boolean }

function indexAction(item: Material, indexing: string) {
  if (item.original_location !== 'cloud' || item.status !== 'ready' || !item.linked || !item.ai_enabled
    || item.ai_index_status === 'indexing' || item.id === indexing) return null
  return item.ai_index_status === 'indexed' ? '重新入库' : '加入知识库'
}

const PAGE_SIZE = 25

export function KnowledgeLedger({ buildings, buildingId }: { buildings: Building[]; buildingId?: string | null }) {
  const { data, error, mutate } = useRead<{ items: Material[] }>(ledgerReadPath(buildingId))
  const refreshLedger = useRefreshLedger()
  const [term, setTerm] = useState('')
  const [statusFilter, setStatusFilter] = useState<LedgerStatusFilter>('all')
  const [page, setPage] = useState(1)
  const [edit, setEdit] = useState<Edit>()
  const [indexing, setIndexing] = useState('')
  const { run, error: warning, busy } = useOperation()
  const upload = useRef<HTMLInputElement>(null)
  const target = useRef<Material | undefined>(undefined)

  const matchingBuilding = buildingId ? buildings.find(building => building.id === buildingId) : undefined
  const buildingLabel =
    matchingBuilding?.name ?? data?.items.find(item => item.building_id === buildingId)?.building_name ?? '指定楼宇'

  const rawItems = data?.items
  const scopedItems = useMemo(() => {
    if (!rawItems) return undefined
    const q = term.trim().toLowerCase()
    return rawItems.filter(item => (!buildingId || item.building_id === buildingId) &&
      (!q || [item.building_name, item.original_name, item.markdown_filename].join(' ').toLowerCase().includes(q)))
  }, [rawItems, buildingId, term])

  function editLinked(item: Material) {
    void run(async () => {
      const detail = await authFetch(ledger + '?id=' + item.id)
      if (detail.id !== item.id) throw Error('资料已变化，请刷新后核对。')
      setEdit({ item: detail, content: detail.markdown_inline_content, filename: detail.markdown_filename || '资料.md',
        building_id: '', dirty: false })
    })
  }
  useDraftEntry('knowledge', request => {
    if (!scopedItems || edit || busy) return false
    const [id, kind] = request.parts
    const item = scopedItems.find(row => row.id === id)
    if (id === 'new' && kind === (buildingId ?? 'all')) {
      setEdit({ filename: '资料.md', content: '', building_id: matchingBuilding?.id ?? '', dirty: false })
    } else if (item && kind === 'edit') {
      if (item.linked) editLinked(item)
      else if (item.mime_type === 'application/pdf')
        setEdit({ item, filename: '资料.md', content: '', building_id: item.building_id, dirty: false })
      else return false
    } else return false
    return true
  })

  const counts = useMemo(() => {
    const items = scopedItems ?? []
    return {
      all: items.length,
      indexed: items.filter(i => i.ai_index_status === 'indexed').length,
      pending_index: items.filter(item => indexAction(item, indexing) === '加入知识库').length,
      unlinked: items.filter(i => !i.linked).length,
      archived: items.filter(i => i.status === 'archived').length,
    }
  }, [scopedItems, indexing])

  const rows = useMemo(() => {
    if (!scopedItems) return undefined
    return scopedItems.filter(item => {
      if (statusFilter === 'indexed' && item.ai_index_status !== 'indexed') return false
      if (statusFilter === 'pending_index' && indexAction(item, indexing) !== '加入知识库') return false
      if (statusFilter === 'unlinked' && item.linked) return false
      if (statusFilter === 'archived' && item.status !== 'archived') return false
      return true
    })
  }, [scopedItems, statusFilter, indexing])

  useGuard(!!edit?.dirty, busy)

  function choose(item?: Material) {
    target.current = item
    upload.current?.click()
  }

  function update(item: Material, action: string, changes: object = {}) {
    void run(async () => {
      if (action === 'index') setIndexing(item.id)
      try {
        await send(ledger, { action, ...bound(item), ...changes })
      } finally {
        try { await refreshLedger(item.building_id) } finally { setIndexing('') }
      }
    })
  }

  function open(item: Material, mode: string) {
    void run(async () => {
      const original = await authFetch(ledger + '?id=' + item.id + '&original=' + mode)
      const link = document.createElement('a')
      link.href = original.url
      link.target = '_blank'
      link.rel = 'noopener noreferrer'
      link.click()
    })
  }

  const totalPages = rows ? Math.max(1, Math.ceil(rows.length / PAGE_SIZE)) : 1
  const safePage = Math.min(page, totalPages)
  const pagedRows = rows ? rows.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE) : undefined

  const filters: { id: LedgerStatusFilter; label: string; count: number; warn?: boolean }[] = [
    { id: 'all', label: '全部资料', count: counts.all },
    { id: 'indexed', label: 'AI 已生效', count: counts.indexed },
    { id: 'pending_index', label: '待入库', count: counts.pending_index, warn: counts.pending_index > 0 },
    { id: 'unlinked', label: '未关联 Markdown', count: counts.unlinked, warn: counts.unlinked > 0 },
    { id: 'archived', label: '已下架', count: counts.archived },
  ]

  return (
    <section className={s.workspace}>
      <div className={s.container}>
        <div className={s.summaryBar}>
          <div className={s.statusStrip} role="group" aria-label="资料状态快速筛选">
            {filters.map(item => (
              <button
                key={item.id}
                type="button"
                aria-pressed={statusFilter === item.id}
                className={statusFilter === item.id ? s.filterChipActive : s.filterChip}
                onClick={() => {
                  setStatusFilter(item.id)
                  setPage(1)
                }}
              >
                {item.warn && <span className={s.warnDot} aria-hidden="true" />}
                <span>{item.label}</span>
                <span className={s.chipCount}>{item.count}</span>
              </button>
            ))}
          </div>
          <div className={s.summaryActions}>
            <Link href="/oss" className={s.secondaryLinkBtn}>
              研究资料库
              <ArrowUpRight size={14} aria-hidden="true" />
            </Link>
            <button type="button" className={s.primaryBtn} disabled={busy} onClick={() => choose()}>
              <Upload size={15} aria-hidden="true" />
              上传独立 Markdown 文档
            </button>
            <button type="button" className={s.inlineActionBtn} disabled={busy}
              onClick={() => setEdit({ filename: '资料.md', content: '', building_id: matchingBuilding?.id ?? '', dirty: false })}>
              继续独立文档草稿
            </button>
          </div>
          <input
            type="file"
            ref={upload}
            hidden
            accept=".md,text/markdown"
            onChange={e => {
              const file = e.target.files?.[0]
              const item = target.current
              e.target.value = ''
              if (!file) return
              void run(async () => {
                if (!/\.md$/i.test(file.name) || file.size > 3000000 || !file.size) {
                  throw Error('请选择 3 MB 以内的 .md 文档')
                }
                let content: string
                try {
                  content = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer())
                } catch {
                  throw Error('请将文档另存为 UTF-8 后重传')
                }
                if (containsSensitiveText(content)) throw new Error('文档含敏感信息，请移除后再上传。')
                draftOriginal(file)
                setEdit({ item, original: file, filename: file.name, building_id: matchingBuilding?.id ?? '', content, dirty: true })
              })
            }}
          />
        </div>

        <div className={s.filterBar}>
          <div className={s.searchBox}>
            <Search size={16} aria-hidden="true" className={s.searchIcon} />
            <input
              aria-label="查找资料"
              type="search"
              placeholder="检索楼宇、原件文件名或 Markdown 文件名"
              value={term}
              onChange={e => {
                setTerm(e.target.value)
                setPage(1)
              }}
            />
          </div>
          {buildingId && (
            <div className={s.scopeBadge}>
              <span>当前楼宇 · {buildingLabel}</span>
              <Link href={ledgerHref()} className={s.scopeClearLink}>
                <X size={13} aria-hidden="true" />
                清除楼宇筛选
              </Link>
            </div>
          )}
          {(term || statusFilter !== 'all') && (
            <button
              type="button"
              className={s.ghostBtn}
              onClick={() => {
                setTerm('')
                setStatusFilter('all')
                setPage(1)
              }}
            >
              重置筛选
            </button>
          )}
        </div>

        {error ? (
          <p className={s.alertBanner} role="alert">
            台账读取失败，<button type="button" className={s.inlineLinkBtn} onClick={() => void mutate()}>重试</button>
          </p>
        ) : !rows ? (
          <div className={s.loadingBox}>正在读取资料…</div>
        ) : !rows.length ? (
          <div className={s.emptyBox}>
            <p>没有符合条件的资料</p>
            {(term || statusFilter !== 'all') && (
              <button
                type="button"
                className={s.secondaryBtn}
                onClick={() => {
                  setTerm('')
                  setStatusFilter('all')
                  setPage(1)
                }}
              >
                查看全部资料
              </button>
            )}
          </div>
        ) : (
          <>
            {warning && !edit && <p className={s.alertBanner} role="alert">{warning}</p>}
            <div className={s.dirCard}>
              <div className={s.ledgerHead} aria-hidden="true">
                <span>原始文件 · {rows.length} 份</span>
                <span>Markdown 关联</span>
                <span>AI 知识库</span>
                <span>AI 读取与范围</span>
                <span className={s.alignRight}>发布管理</span>
              </div>
              <div className={s.dirBody}>
                {pagedRows?.map(item => {
                  const standalone = item.mime_type === 'text/markdown'
                  const online = item.original_location === 'cloud'
                  const status = indexing === item.id ? 'indexing' : item.ai_index_status
                  const action = indexAction(item, indexing)
                  return (
                    <article key={item.id} className={s.ledgerRow}>
                      <div className={s.ledgerCol}>
                        <div className={s.ledgerFileTitle}>
                          <FileText size={16} aria-hidden="true" className={s.fileIcon} />
                          <strong>{item.original_name}</strong>
                        </div>
                        <span className={s.ledgerSub}>
                          {item.building_name}
                          {!standalone &&
                            ' · ' + (item.status === 'ready' ? '已上架' : item.status === 'pending' ? '待审核' : '已下架')}
                        </span>
                        <div role="group" aria-label="查看原件" className={s.inlineActions}>
                          {online ? (
                            <>
                              {item.mime_type === 'application/pdf' && (
                                <button
                                  type="button"
                                  className={s.inlineActionBtn}
                                  disabled={busy}
                                  onClick={() => open(item, 'preview')}
                                >
                                  预览
                                </button>
                              )}
                              <button
                                type="button"
                                className={s.inlineActionBtn}
                                disabled={busy}
                                onClick={() => open(item, 'download')}
                              >
                                下载
                              </button>
                            </>
                          ) : (
                            <span className={s.mutedMeta}>本地归档</span>
                          )}
                        </div>
                      </div>

                      <div className={s.ledgerCol}>
                        <span className={item.linked ? s.pillGood : s.pillWarn}>
                          {standalone ? '独立 Markdown' : item.linked ? '已关联 Markdown' : '未关联'}
                        </span>
                        {item.markdown_filename && !standalone && (
                          <span className={s.ledgerSub}>{item.markdown_filename}</span>
                        )}
                        <div className={s.inlineActions}>
                          {item.linked && (
                            <button
                              type="button"
                              className={s.inlineActionBtn}
                              disabled={busy}
                              onClick={() =>
                                editLinked(item)
                              }
                            >
                              查看与编辑
                            </button>
                          )}
                          {!item.linked && item.mime_type === 'application/pdf' &&
                            <button type="button" className={s.inlineActionBtn} disabled={busy}
                              onClick={() => setEdit({ item, filename: '资料.md', content: '', building_id: item.building_id, dirty: false })}>
                              继续关联草稿
                            </button>}
                          {(item.linked || item.mime_type === 'application/pdf') && (
                            <button
                              type="button"
                              className={s.inlineActionBtn}
                              disabled={busy}
                              onClick={() => choose(item)}
                            >
                              {item.linked ? '替换' : '关联 .md'}
                            </button>
                          )}
                        </div>
                      </div>

                      <div className={s.ledgerCol}>
                        <span className={status === 'indexed' ? s.pillGood : status === 'failed' ? s.pillWarn : s.pillNeutral}>
                          {labels[status]}
                        </span>
                        {item.ai_index_source && (
                          <span className={s.ledgerSub}>
                            {sources[item.ai_index_source]} · <span className={s.tabularNum}>{item.ai_chunk_count} 个切片</span>
                          </span>
                        )}
                        {item.ai_last_synced_at && (
                          <span className={s.ledgerSub}>
                            同步于{' '}
                            {new Date(item.ai_last_synced_at).toLocaleString('zh-CN', {
                              timeZone: 'Asia/Shanghai',
                              dateStyle: 'short',
                              timeStyle: 'short',
                            })}
                          </span>
                        )}
                        {item.ai_last_error && <span className={s.errorSub}>{item.ai_last_error}</span>}
                        {action && (
                          <button
                            type="button"
                            className={s.inlineActionBtn}
                            disabled={busy}
                            onClick={() => update(item, 'index')}
                          >
                            {action}
                          </button>
                        )}
                        {status === 'indexing' && (
                          <button type="button" className={s.inlineActionBtn} disabled={busy} onClick={() => void mutate()}>
                            刷新进度
                          </button>
                        )}
                      </div>

                      <div className={s.ledgerCol}>
                        <button
                          className={s.switchBtn}
                          type="button"
                          role="switch"
                          aria-checked={item.ai_enabled}
                          disabled={busy}
                          onClick={() => update(item, 'access', { ai_enabled: !item.ai_enabled })}
                        >
                          <span className={s.switchTrack} aria-hidden="true" />
                          <span>AI 读取{item.ai_enabled ? '已开启' : '已关闭'}</span>
                        </button>
                        <select
                          className={s.compactSelect}
                          disabled={busy}
                          aria-label={item.original_name + '可见范围'}
                          value={item.ai_visibility}
                          onChange={e => update(item, 'access', { ai_visibility: e.target.value })}
                        >
                          <option value="admin_only">仅管理员</option>
                          <option value="all">全员可读</option>
                        </select>
                      </div>

                      <div className={s.ledgerColRight}>
                        {!standalone && item.status !== 'pending' ? (
                          <div role="group" aria-label="资料发布管理" className={s.inlineActions}>
                            {item.status === 'ready' ? (
                              <button
                                type="button"
                                className={s.inlineDangerBtn}
                                disabled={busy}
                                onClick={() => {
                                  if (window.confirm(`确认下架「${item.original_name}」？`)) {
                                    update(item, 'publish', { published: false })
                                  }
                                }}
                              >
                                下架
                              </button>
                            ) : (
                              <button
                                type="button"
                                className={s.inlineActionBtn}
                                disabled={busy}
                                onClick={() => update(item, 'publish', { published: true })}
                              >
                                上架
                              </button>
                            )}
                          </div>
                        ) : (
                          <span className={s.mutedMeta}>—</span>
                        )}
                      </div>
                    </article>
                  )
                })}
              </div>

              {totalPages > 1 && (
                <footer className={s.paginationBar}>
                  <div className={s.paginationSummary}>
                    <span>
                      第 <strong className={s.tabularNum}>{(safePage - 1) * PAGE_SIZE + 1}–{Math.min(safePage * PAGE_SIZE, rows.length)}</strong> 份，共{' '}
                      <strong className={s.tabularNum}>{rows.length}</strong> 份
                    </span>
                  </div>
                  <nav className={s.paginationControls} aria-label="资料分页导航">
                    <button type="button" className={s.pageBtn} disabled={safePage <= 1} onClick={() => setPage(safePage - 1)}>
                      <ChevronLeft size={15} aria-hidden="true" />
                      上一页
                    </button>
                    <span className={s.pageIndicator}>
                      {safePage} / {totalPages}
                    </span>
                    <button type="button" className={s.pageBtn} disabled={safePage >= totalPages} onClick={() => setPage(safePage + 1)}>
                      下一页
                      <ChevronRight size={15} aria-hidden="true" />
                    </button>
                  </nav>
                </footer>
              )}
            </div>
          </>
        )}

        {edit && <KnowledgeEditor key={edit.item?.id ?? 'new'} edit={edit} setEdit={setEdit}
          buildingId={buildingId} buildings={buildings} busy={busy} warning={warning} run={run} refresh={() => refreshLedger(edit.item?.building_id ?? edit.building_id)} />}
      </div>
    </section>
  )
}

// Larger UTF-8 bodies can exceed the 2 MiB JSONB envelope even though a ledger
// accepts 3 MB. Keep an editable copy separate from the unmodified import.
const inlineLimit = 320_000
function KnowledgeEditor({ edit, setEdit, buildingId, buildings, busy, warning, run, refresh }: {
  edit: Edit; setEdit: (value?: Edit) => void; buildingId?: string | null; buildings: Building[]
  busy: boolean; warning: string; run: (task: () => Promise<void>) => Promise<void>; refresh: () => Promise<unknown>
}) {
  const [initial] = useState(() => edit.original ? [draftOriginal(edit.original)] : [])
  const [base, setBase] = useState(edit.item?.revision ?? null)
  const [operationId, setOperationId] = useState<string>(() => crypto.randomUUID())
  const [bodySlot, setBodySlot] = useState(initial[0] && edit.content.length > inlineLimit ? initial[0].slot : '')
  const [originalSlot, setOriginalSlot] = useState(initial[0]?.slot ?? '')
  const [reading, setReading] = useState('')
  const [problem, setProblem] = useState('')
  const [pendingBody, setPendingBody] = useState('')
  const [closing, setClosing] = useState(false)
  const stale = base !== (edit.item?.revision ?? null)
  const draft = useFileFormDraft({
    form: formDraft('knowledge', edit.item?.id ?? 'new', edit.item ? 'edit' : buildingId ?? 'all'),
    initial, paused: !!reading || busy || !!problem || !!pendingBody, value: { filename: edit.filename, building_id: edit.building_id,
      content: edit.content.length > inlineLimit ? '' : edit.content, bodySlot, originalSlot, base, operationId },
    dirty: edit.dirty,
    onRecover: (value, sources) => {
      if (value.bodySlot && !sources.some(source => source.slot === value.bodySlot)) throw new Error('找不到完整正文。')
      if (value.operationId) setOperationId(value.operationId)
      setBase(value.base); setOriginalSlot(value.originalSlot || ''); setBodySlot(value.bodySlot || '')
      setReading(value.bodySlot || ''); setProblem(''); setPendingBody('')
      setEdit({ item: edit.item, content: value.content ?? '', building_id: value.building_id ?? '',
        filename: value.filename, dirty: true })
    },
  })
  const largeFile = reading && draft.items.find(source => source.slot === reading)?.file
  useEffect(() => {
    if (!largeFile) return
    let live = true
    void largeFile.arrayBuffer().then(bytes => {
      if (!live) return
      const content = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
      setEdit({ ...edit, content }); setReading('')
    }).catch(() => { if (live) setProblem('正文解码失败，请从原设备重试。') })
    return () => { live = false }
  }, [largeFile, edit, setEdit])
  const { setItems: setBodyFiles } = draft
  // Wait for a pause before minting a new immutable upload for a large body.
  // The original import remains distinct even after editing back below the limit.
  useEffect(() => {
    if (!pendingBody || !draft.cloud.identity) return
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = '' }
    const stage = () => {
      const body = draftOriginal(new File([pendingBody], '编辑正文.md', { type: 'text/markdown' }))
      setBodyFiles(current => [...current.filter(source => source.slot === originalSlot), body])
      setBodySlot(body.slot)
      setPendingBody('')
    }
    const hidden = () => { if (document.visibilityState === 'hidden') stage() }
    const timer = window.setTimeout(stage, closing ? 0 : 750)
    window.addEventListener('beforeunload', warn)
    document.addEventListener('visibilitychange', hidden)
    return () => {
      window.clearTimeout(timer)
      window.removeEventListener('beforeunload', warn)
      document.removeEventListener('visibilitychange', hidden)
    }
  }, [pendingBody, draft.cloud.identity, setBodyFiles, originalSlot, closing])
  useEffect(() => {
    if (!closing || pendingBody) return
    let live = true
    void draft.waitLocal().then(() => { if (live) setEdit() }).catch(() => {
      if (live) { setClosing(false); setProblem('本机未能保存，请保留页面重试。') }
    })
    return () => { live = false }
  }, [closing, pendingBody, draft, setEdit])
  function change(content: string) {
    const sensitive = containsSensitiveText(content)
    setProblem(sensitive ? '正文含敏感信息，本次内容不会写入草稿。' : '')
    if (!sensitive) {
      const large = !!draft.cloud.identity && content.length > inlineLimit
      setPendingBody(large ? content : '')
      if (!large && bodySlot) {
        draft.setItems(current => current.filter(source => source.slot === originalSlot))
        setBodySlot('')
      }
    } else setPendingBody('')
    setEdit({ ...edit, dirty: true, content })
  }
  const blocked = busy || closing || !!pendingBody || draft.busy || draft.offered || !!draft.progress.missing || stale || !!problem || !!reading
  return (
    <Dialog
      open
      soft
      size="lg"
      title={edit.item ? '查看与编辑 Markdown' : '上传独立 Markdown 文档'}
      dismissible={!busy}
      onOpenChange={open => {
        if (open) return
        if (draft.cloud.identity && !problem) setClosing(true)
        else if (!edit.dirty || window.confirm('放弃尚未保存的修改？')) setEdit()
      }}
    >
      <FormDraftPanel draft={draft} />
      {stale && <p role="alert">台账版本已更新，请核对新正文后再决定是否替换。
        <button className={s.inlineActionBtn} onClick={() => setBase(edit.item?.revision ?? null)}>已核对最新版本</button></p>}
      {problem && <p role="alert">{problem}</p>}
      {!!pendingBody && <p role="status">正在整理长文…</p>}
      <form
        className={s.form}
        onSubmit={e => {
          e.preventDefault()
          if (blocked) return
          void run(async () => {
            const revision = await draft.prepare()
            const action = edit.item
              ? { action: 'markdown', ...bound(edit.item) }
              : { action: 'standalone', building_id: edit.building_id, operation_id: operationId }
            await send(ledger, { ...action, filename: edit.filename, content: edit.content }, edit.item ? 'PATCH' : 'POST')
            await draft.complete(revision)
            setEdit()
            await refresh()
          })
        }}
      >
        {edit.item ? (
          <strong className={s.dialogSubject}>{edit.item.original_name}</strong>
        ) : (
          <label className={s.fieldLabel}>
            <span>所属楼宇</span>
            <select required disabled={busy} value={edit.building_id} onChange={e => setEdit({ ...edit, dirty: true, building_id: e.target.value })}>
              <option value="">选择楼宇</option>
              {buildings.map(row => (
                <option value={row.id} key={row.id}>
                  {row.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <label className={s.fieldLabel}>
          <span>{edit.filename}</span>
          <LongTextArea
            required
            rows={14}
            disabled={busy || closing || !!reading}
            value={edit.content}
            onValue={change}
          />
        </label>
        {edit.item?.linked && edit.dirty && (
          <p className={s.helperNote}>保存会替换现有正文并移除旧切片，请重新入库。</p>
        )}
        {warning && <p className={s.alertBanner} role="alert">{warning}</p>}
        <div className={s.formFooterActions}>
          <button className={s.primaryBtn} disabled={blocked || !edit.dirty || !edit.content.trim()}>
            {busy ? '正在保存…' : '保存 Markdown'}
          </button>
        </div>
      </form>
    </Dialog>
  )
}
