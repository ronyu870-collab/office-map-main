'use client'

import { useMemo, useState, type Dispatch, type SetStateAction } from 'react'
import { useFormDraft } from '@/src/hooks/useFormDraft'
import { useDraftEntry } from '@/src/hooks/useDraftTarget'
import { formDraft } from '@/src/lib/drafts/registry'
import { FormDraftPanel } from '@/src/components/drafts/FormDraftPanel'
import {
  Check,
  CheckCheck,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Pencil,
  RotateCcw,
  Search,
  Sparkles,
  X,
} from 'lucide-react'
import { baselineGrade, gradeGroups, gradeLabels } from '@/src/lib/buildings/baselineSort'
import {
  CONFIDENCE_LABELS,
  CORE_BUILDING_METRICS,
  CORE_METRIC_GROUPS,
  ENRICHABLE_FIELD_META,
  PENDING_SOURCE_LABELS,
  summarizeBuildingEnrichment,
  summarizePortfolioEnrichment,
  type CoreMetricGroupId,
  type EnrichableFieldKey,
  type MetricCellState,
} from '@/src/lib/buildings/enrichment'
import { BuildingDetailDrawer } from './BuildingDetailDrawer'
import { reviewBuildingFields, type BuildingFormSection } from './BuildingForm'
import { type Building, type Directory, enrichmentRoot, grades, send } from './model'
import s from './workspace.module.css'

type DashboardView = 'matrix' | 'pending' | 'legacy'
type FilterScope = 'all' | 'has_gaps' | 'has_pending' | 'has_legacy' | 'complete'
type MatrixSort = 'pending_first' | 'gaps_desc' | 'default'

const PAGE_SIZE_OPTIONS = [25, 50, 100] as const

const CELL_STATE_LABEL: Record<MetricCellState, string> = {
  verified: '已核验',
  pending: 'AI 待核验',
  legacy: '历史 AI 待复核',
  partial: '部分缺失',
  missing: '缺失',
  na: '已确认无此项',
}

// An edit belongs to one exact candidate. Regeneration must never inherit the old override.
function reviewEditKey(building: Building, field: EnrichableFieldKey) {
  const entry = building.field_provenance?.[field]
  return JSON.stringify([building.id, field, entry?.pending_generated_at, entry?.pending_value])
}

type PrepareReview = () => Promise<(processed: EnrichableFieldKey[]) => Promise<void>>

function PendingReviewCard({ building, summary, edits, setEdits, resume, busy, runReview, openDrawer }: {
  building: Building
  summary: ReturnType<typeof summarizeBuildingEnrichment>
  edits: Record<string, string>
  setEdits: Dispatch<SetStateAction<Record<string, string>>>
  resume: boolean
  busy: boolean
  runReview: (building: Building, action: 'accept' | 'reject', fields: EnrichableFieldKey[], prepare?: PrepareReview) => Promise<void>
  openDrawer: (building: Building, section: BuildingFormSection) => void
}) {
  const prov = building.field_provenance ?? {}
  const clearedCount = summary.pendingFields.filter(field =>
    edits[reviewEditKey(building, field)]?.trim() === '',
  ).length
  const [editing, setEditing] = useState(false)
  const changes = summary.pendingFields.flatMap(field => {
    const candidate = reviewEditKey(building, field)
    return edits[candidate] === undefined ? [] : [{ field, candidate, value: edits[candidate] }]
  })
  const dirty = changes.length > 0
  const draft = useFormDraft({
    form: formDraft('buildingReview', building.id), enabled: editing || dirty || resume,
    value: { changes }, dirty, paused: !dirty && !resume, matchLoaded: true,
    onRecover: saved => {
      if (!Array.isArray(saved.changes) || !saved.changes.length ||
          saved.changes.some(row => !row || !summary.pendingFields.includes(row.field)
            || row.candidate !== reviewEditKey(building, row.field)
            || typeof row.value !== 'string' || row.value.length > 300)
          || new Set(saved.changes.map(row => row.field)).size !== saved.changes.length) {
        throw Error('待核验建议已变更，请核对最新候选值。')
      }
      setEditing(true)
      setEdits(previous => ({
        ...previous, ...Object.fromEntries(saved.changes.map(row => [row.candidate, row.value])),
      }))
    },
  })
  const locked = busy || draft.busy || draft.showRecovery
  const prepare = async () => {
    const revision = await draft.prepare({ changes })
    return async (processed: EnrichableFieldKey[]) => {
      const remaining = changes.filter(item => !processed.includes(item.field))
      if (!remaining.length) await draft.complete(revision)
      else if (remaining.length < changes.length) await draft.capture({ changes: remaining })
    }
  }
  const review = (action: 'accept' | 'reject', fields: EnrichableFieldKey[]) => {
    if (locked) return
    void runReview(building, action, fields, dirty ? prepare : undefined)
  }
  return (
    <section className={s.reviewCard} aria-label={`${building.name} 待核验参数`}>
      <header className={s.reviewCardHead}>
        <div className={s.reviewCardTitle}>
          <strong>{building.name}</strong>
          <span className={s.gradeBadge} data-grade={building.grade}>
            {grades[building.grade] || '待定'}
          </span>
          <span className={s.mutedMeta}>{building.submarket || '商圈待定'}</span>
          <span className={s.pillWarn}>{summary.pendingFields.length} 项待核验</span>
        </div>
        <div className={s.reviewHeadActions}>
          <button
            type="button"
            className={s.primaryBtn}
            disabled={locked || clearedCount === summary.pendingFields.length}
            onClick={() => review('accept', summary.pendingFields)}
          >
            <CheckCheck size={15} aria-hidden="true" />
            整栋一键采纳
          </button>
          <button
            type="button"
            className={s.secondaryBtn}
            onClick={() => openDrawer(building, 'basic')}
          >
            查看完整档案
          </button>
        </div>
      </header>

      <FormDraftPanel draft={draft} />
      {clearedCount > 0 && (
        <p className={s.warnBanner}>已清空 {clearedCount} 项，整栋采纳时会跳过这些字段，保留待核验建议。</p>
      )}
      <div className={s.reviewFieldList}>
        {summary.pendingFields.map(fieldKey => {
          const entry = prov[fieldKey]
          if (!entry?.pending_value) return null
          const meta = ENRICHABLE_FIELD_META[fieldKey]
          const editKey = reviewEditKey(building, fieldKey)
          const valueDraft = edits[editKey] ?? entry.pending_value
          const currentVal = building[fieldKey]
          return (
            <div key={fieldKey} className={s.reviewFieldRow}>
              <div className={s.reviewFieldInfo}>
                <div className={s.reviewFieldTop}>
                  <strong className={s.reviewFieldName}>
                    {meta.label}
                    {meta.unit ? `（${meta.unit}）` : ''}
                  </strong>
                  <span
                    className={
                      entry.pending_source_kind === 'brochure_extract' ? s.pillGood : s.pillWarn
                    }
                  >
                    {entry.pending_source_kind
                      ? PENDING_SOURCE_LABELS[entry.pending_source_kind]
                      : 'AI 建议 · 待核验'}
                  </span>
                  {entry.pending_confidence && (
                    <span className={s.pillNeutral}>
                      {CONFIDENCE_LABELS[entry.pending_confidence]}
                    </span>
                  )}
                </div>
                <div className={s.reviewCurrentVal}>
                  当前值：{currentVal !== null && currentVal !== undefined && String(currentVal).trim() ? String(currentVal) : '—'}
                </div>
                {(entry.pending_source_label || entry.pending_evidence) && (
                  <div className={s.pendingEvidence}>
                    {entry.pending_source_label && (
                      <span>
                        出处：{entry.pending_source_label}
                        {entry.pending_source_url && (
                          <>
                            {' '}
                            <a
                              href={entry.pending_source_url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className={s.evidenceLink}
                            >
                              查看来源
                              <ExternalLink size={11} aria-hidden="true" />
                            </a>
                          </>
                        )}
                      </span>
                    )}
                    {entry.pending_evidence && <span>依据：{entry.pending_evidence}</span>}
                  </div>
                )}
              </div>

              <div className={s.reviewFieldControl}>
                <input
                  type={meta.type === 'text' ? 'text' : 'number'}
                  aria-label={`${building.name} ${meta.label} 待采纳值`}
                  className={s.reviewInput}
                  value={valueDraft}
                  onFocus={() => setEditing(true)}
                  maxLength={300}
                  disabled={locked}
                  onChange={e =>
                    setEdits(prev => ({
                      ...prev,
                      [editKey]: e.target.value,
                    }))
                  }
                />
                <button
                  type="button"
                  className={s.acceptMiniBtn}
                  disabled={locked || !valueDraft.trim()}
                  onClick={() => review('accept', [fieldKey])}
                >
                  <Check size={14} aria-hidden="true" />
                  采纳
                </button>
                <button
                  type="button"
                  className={s.rejectMiniBtn}
                  disabled={locked}
                  onClick={() => review('reject', [fieldKey])}
                >
                  <X size={14} aria-hidden="true" />
                  驳回
                </button>
              </div>
            </div>
          )
        })}
      </div>
    </section>
  )
}

function MetricDot({ state }: { state: MetricCellState }) {
  if (state === 'verified') return <span className={s.dotVerified} aria-hidden="true"><Check size={11} strokeWidth={2.6} /></span>
  if (state === 'pending') return <span className={s.dotPending} aria-hidden="true" />
  if (state === 'legacy') return <span className={s.dotLegacy} aria-hidden="true" />
  if (state === 'partial') return <span className={s.dotPartial} aria-hidden="true" />
  if (state === 'na') return <span className={s.dotNa} aria-hidden="true">/</span>
  return <span className={s.dotMissing} aria-hidden="true">—</span>
}

export function DataEnrichmentDashboard({
  buildings,
  people,
  onMutate,
}: {
  buildings: Building[]
  people: Directory['people']
  onMutate: () => Promise<unknown>
}) {
  const [view, setView] = useState<DashboardView>('matrix')
  const [search, setSearch] = useState('')
  const [grade, setGrade] = useState('')
  const [market, setMarket] = useState('')
  const [scope, setScope] = useState<FilterScope>('all')
  const [sortBy, setSortBy] = useState<MatrixSort>('gaps_desc')
  const [groupFilter, setGroupFilter] = useState<CoreMetricGroupId | 'all'>('all')
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(25)

  const [activeId, setActiveId] = useState('')
  const [drawerSection, setDrawerSection] = useState<BuildingFormSection>('basic')
  const [dirty, setDirty] = useState(false)

  const [enrichingId, setEnrichingId] = useState('')
  const [reviewingKey, setReviewingKey] = useState('')
  const [edits, setEdits] = useState<Record<string, string>>({})
  const [reviewTarget, setReviewTarget] = useState('')
  useDraftEntry('buildingReview', target => {
    const row = buildings.find(building => formDraft('buildingReview', building.id).draftId === target.draft_id)
    if (!row || !summarizeBuildingEnrichment(row).pendingFields.length) return false
    setReviewTarget(row.id)
    setView('pending')
    return true
  })
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')

  const marketCounts = useMemo(() => {
    const counts = new Map<string, number>()
    for (const b of buildings) {
      if (!b.submarket) continue
      counts.set(b.submarket, (counts.get(b.submarket) ?? 0) + 1)
    }
    return Array.from(counts.entries())
  }, [buildings])

  const baseFiltered = useMemo(() => {
    const q = search.trim().toLowerCase()
    return buildings.filter(b => {
      if (grade && baselineGrade(b.grade) !== grade) return false
      if (market && b.submarket !== market) return false
      if (!q) return true
      return [b.name, b.submarket, b.address, ...(Array.isArray(b.former_names) ? b.former_names : [])]
        .join(' ')
        .toLowerCase()
        .includes(q)
    })
  }, [buildings, grade, market, search])

  const portfolio = useMemo(() => summarizePortfolioEnrichment(baseFiltered), [baseFiltered])

  const enrichedRows = useMemo(() => {
    return baseFiltered.map(building => ({
      building,
      summary: summarizeBuildingEnrichment(building),
    }))
  }, [baseFiltered])

  const matrixRows = useMemo(() => {
    const filtered = enrichedRows.filter(({ summary }) => {
      if (scope === 'has_gaps') return summary.missing > 0
      if (scope === 'has_pending') return summary.pendingFields.length > 0
      if (scope === 'has_legacy') return summary.legacyFields.length > 0
      if (scope === 'complete') return summary.missing === 0 && summary.pendingFields.length === 0
      return true
    })
    if (sortBy === 'default') return filtered
    const copy = [...filtered]
    if (sortBy === 'pending_first') {
      copy.sort(
        (a, b) =>
          b.summary.pendingFields.length - a.summary.pendingFields.length ||
          b.summary.missing - a.summary.missing,
      )
    } else if (sortBy === 'gaps_desc') {
      copy.sort(
        (a, b) =>
          b.summary.missing - a.summary.missing ||
          b.summary.pendingFields.length - a.summary.pendingFields.length,
      )
    }
    return copy
  }, [enrichedRows, scope, sortBy])

  const pendingRows = useMemo(
    () =>
      enrichedRows
        .filter(r => r.summary.pendingFields.length > 0)
        .sort((a, b) => Number(b.building.id === reviewTarget) - Number(a.building.id === reviewTarget)
          || b.summary.pendingFields.length - a.summary.pendingFields.length),
    [enrichedRows, reviewTarget],
  )

  const legacyRows = useMemo(
    () =>
      enrichedRows
        .filter(r => r.summary.legacyFields.length > 0)
        .sort((a, b) => b.summary.legacyFields.length - a.summary.legacyFields.length),
    [enrichedRows],
  )

  const visibleMetrics = useMemo(
    () =>
      groupFilter === 'all'
        ? CORE_BUILDING_METRICS
        : CORE_BUILDING_METRICS.filter(m => m.group === groupFilter),
    [groupFilter],
  )

  const activeBuilding = activeId ? buildings.find(b => b.id === activeId) : undefined
  const hasFilters = Boolean(search.trim() || grade || market || scope !== 'all' || groupFilter !== 'all')

  const totalPages = Math.max(1, Math.ceil(matrixRows.length / pageSize))
  const safePage = Math.min(page, totalPages)
  const pagedMatrixRows = matrixRows.slice((safePage - 1) * pageSize, safePage * pageSize)

  function openDrawer(building: Building, section: BuildingFormSection = 'basic') {
    setDrawerSection(section)
    setActiveId(building.id)
    setDirty(false)
  }

  function closeDrawer() {
    if (!dirty || window.confirm('放弃尚未保存的修改？')) {
      setActiveId('')
      setDirty(false)
    }
  }

  async function runAiEnrich(building: Building) {
    if (enrichingId || reviewingKey) return
    setEnrichingId(building.id)
    setError('')
    setNotice('')
    try {
      const result = await send(
        enrichmentRoot,
        { action: 'generate', building_id: building.id, mode: 'brochure_first' },
        'POST',
      )
      try {
        await onMutate()
      } catch {
        setError('AI 补齐已完成，列表刷新失败。请刷新核对，无需重复生成。')
        return
      }
      if (result.count > 0) {
        setNotice(`「${building.name}」已生成 ${result.count} 项待核验建议，已进入 AI 待核验队列。`)
      } else {
        setNotice(`「${building.name}」${result.message || '暂无可补充的新参数。'}`)
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'AI 补齐未完成，请稍后重试')
    } finally {
      setEnrichingId('')
    }
  }

  async function runReview(
    building: Building,
    action: 'accept' | 'reject' | 'mark_na' | 'confirm_legacy',
    fields: EnrichableFieldKey[],
    prepare?: PrepareReview,
  ) {
    const lockKey = `${building.id}:${action}:${fields.join(',')}`
    if (reviewingKey || enrichingId) return
    setReviewingKey(lockKey)
    setError('')
    setNotice('')
    try {
      const overrides: Partial<Record<EnrichableFieldKey, string>> = {}
      if (action === 'accept') {
        for (const field of fields) {
          const edited = edits[reviewEditKey(building, field)]
          // A deliberate clear stays explicit, including in whole-building acceptance.
          if (edited !== undefined) overrides[field] = edited.trim()
        }
      }
      const complete = await prepare?.()
      const result = await reviewBuildingFields(building, action, fields, overrides)
      await complete?.(result.fields)
      const verb = { accept: '采纳', reject: '驳回', confirm_legacy: '复核', mark_na: '标记' }[action]
      setNotice(result.count
        ? '已' + verb + '「' + building.name + '」的 ' + result.count + ' 项参数。'
        : '「' + building.name + '」未更改任何参数，请核对最新建议。')
      setEdits(current => {
        const next = { ...current }
        for (const field of result.fields) delete next[reviewEditKey(building, field)]
        return next
      })
      try {
        await onMutate()
      } catch {
        setError('操作已完成，列表刷新失败。请刷新后核对，无需重复操作。')
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : '核验操作未完成，请刷新后重试')
    } finally {
      setReviewingKey('')
    }
  }

  return (
    <div className={s.workspace}>
      <div className={s.container}>
        {/* Top Coverage Summary Cards */}
        <section className={s.coverageGrid} aria-label="18 项核心参数数据建设覆盖率">
          <div className={s.coverageCardPrimary}>
            <div className={s.coverageCardHead}>
              <span className={s.coverageLabel}>综合数据完整度</span>
              <span className={s.coverageMeta}>{portfolio.buildingCount} 栋 · 18 项核心参数</span>
            </div>
            <div className={s.coverageValueRow}>
              <strong className={s.coveragePct}>{portfolio.avgCoveragePct}%</strong>
              <div className={s.coveragePills}>
                {portfolio.totalPendingFields > 0 && (
                  <button
                    type="button"
                    className={s.coverageActionPillWarn}
                    onClick={() => setView('pending')}
                  >
                    <Sparkles size={12} aria-hidden="true" />
                    {portfolio.totalPendingFields} 项待核验
                  </button>
                )}
                {portfolio.totalLegacyFields > 0 && (
                  <button
                    type="button"
                    className={s.coverageActionPillLegacy}
                    onClick={() => setView('legacy')}
                  >
                    {portfolio.totalLegacyFields} 项历史 AI 待复核
                  </button>
                )}
              </div>
            </div>
            <div className={s.progressTrack} aria-hidden="true">
              <div className={s.progressFill} style={{ width: `${portfolio.avgCoveragePct}%` }} />
            </div>
          </div>

          {portfolio.groups.map(group => {
            const active = view === 'matrix' && groupFilter === group.id
            return (
              <button
                key={group.id}
                type="button"
                className={active ? s.coverageCardActive : s.coverageCard}
                onClick={() => {
                  setView('matrix')
                  setGroupFilter(current => (current === group.id ? 'all' : group.id))
                }}
              >
                <div className={s.coverageCardHead}>
                  <span className={s.coverageLabel}>{group.label}</span>
                  <span className={s.coverageMeta}>{group.metricCount} 项</span>
                </div>
                <div className={s.coverageValueRow}>
                  <strong className={s.coveragePct}>{group.verifiedPct}%</strong>
                  <span className={s.coverageMeta}>
                    {group.pendingCount > 0
                      ? `${group.pendingCount} 项待核验`
                      : group.missingCount > 0
                        ? `${group.missingCount} 处缺口`
                        : '已齐备'}
                  </span>
                </div>
                <div className={s.progressTrack} aria-hidden="true">
                  <div className={s.progressFill} style={{ width: `${group.verifiedPct}%` }} />
                </div>
              </button>
            )
          })}
        </section>

        {/* Mode Switch & Filter Bar */}
        <div className={s.summaryBar}>
          <div className={s.statusStrip} role="group" aria-label="数据建设视图切换">
            <button
              type="button"
              aria-pressed={view === 'matrix'}
              className={view === 'matrix' ? s.filterChipActive : s.filterChip}
              onClick={() => setView('matrix')}
            >
              <span>参数缺口矩阵</span>
              <span className={s.chipCount}>{matrixRows.length}</span>
            </button>
            <button
              type="button"
              aria-pressed={view === 'pending'}
              className={view === 'pending' ? s.filterChipActive : s.filterChip}
              onClick={() => setView('pending')}
            >
              {portfolio.totalPendingFields > 0 && <span className={s.warnDot} aria-hidden="true" />}
              <span>AI 待核验队列</span>
              <span className={s.chipCount}>{portfolio.totalPendingFields}</span>
            </button>
            {portfolio.totalLegacyFields > 0 && (
              <button
                type="button"
                aria-pressed={view === 'legacy'}
                className={view === 'legacy' ? s.filterChipActive : s.filterChip}
                onClick={() => setView('legacy')}
              >
                <span>历史 AI 待复核</span>
                <span className={s.chipCount}>{portfolio.totalLegacyFields}</span>
              </button>
            )}
          </div>

          {view === 'matrix' && (
            <div className={s.legendStrip} aria-label="状态图例">
              <span><MetricDot state="verified" /> 已核验</span>
              <span><MetricDot state="pending" /> AI 待核验</span>
              <span><MetricDot state="legacy" /> 历史 AI</span>
              <span><MetricDot state="partial" /> 缺一项</span>
              <span><MetricDot state="missing" /> 缺失</span>
              <span><MetricDot state="na" /> 无此项</span>
            </div>
          )}
        </div>

        <div className={s.filterBar}>
          <div className={s.searchBox}>
            <Search size={16} aria-hidden="true" className={s.searchIcon} />
            <input
              type="search"
              aria-label="检索数据建设楼宇"
              placeholder="楼宇名称、曾用名、商圈或地址"
              value={search}
              onChange={e => {
                setSearch(e.target.value)
                setPage(1)
              }}
            />
          </div>

          <div className={s.filterControls}>
            <select
              aria-label="按大类筛选"
              value={grade}
              onChange={e => {
                setGrade(e.target.value)
                setPage(1)
              }}
            >
              <option value="">全部大类</option>
              {gradeGroups.map(g => (
                <option key={g} value={g}>
                  {gradeLabels[g]}
                </option>
              ))}
            </select>

            <select
              aria-label="按商圈筛选"
              value={market}
              onChange={e => {
                setMarket(e.target.value)
                setPage(1)
              }}
            >
              <option value="">全部商圈（{marketCounts.length}）</option>
              {marketCounts.map(([m, count]) => (
                <option key={m} value={m}>
                  {m}（{count}）
                </option>
              ))}
            </select>

            {view === 'matrix' && (
              <>
                <select
                  aria-label="按完整度筛选"
                  value={scope}
                  onChange={e => {
                    setScope(e.target.value as FilterScope)
                    setPage(1)
                  }}
                >
                  <option value="all">全部楼宇</option>
                  <option value="has_gaps">存在缺失项</option>
                  <option value="has_pending">有 AI 待核验</option>
                  <option value="has_legacy">有历史 AI 待复核</option>
                  <option value="complete">18 项已齐备</option>
                </select>

                <select
                  aria-label="矩阵排序"
                  value={sortBy}
                  onChange={e => {
                    setSortBy(e.target.value as MatrixSort)
                    setPage(1)
                  }}
                >
                  <option value="gaps_desc">缺口最多优先</option>
                  <option value="pending_first">AI 待核验优先</option>
                  <option value="default">默认排序</option>
                </select>
              </>
            )}

            {hasFilters && (
              <button
                type="button"
                className={s.ghostBtn}
                onClick={() => {
                  setSearch('')
                  setGrade('')
                  setMarket('')
                  setScope('all')
                  setGroupFilter('all')
                  setPage(1)
                }}
              >
                <RotateCcw size={14} aria-hidden="true" />
                重置
              </button>
            )}
          </div>
        </div>

        {notice && <p className={s.statusBanner} role="status">{notice}</p>}
        {error && <p className={s.alertBanner} role="alert">{error}</p>}

        {/* View 1: 18-Metric Gap Matrix */}
        {view === 'matrix' && (
          matrixRows.length === 0 ? (
            <div className={s.emptyBox}>
              <p>当前筛选条件下没有楼宇记录</p>
            </div>
          ) : (
            <section className={s.dirCard} aria-label="楼宇 18 项核心参数缺口矩阵">
              <div className={s.matrixGroupBar}>
                <button
                  type="button"
                  className={groupFilter === 'all' ? s.matrixGroupTabActive : s.matrixGroupTab}
                  onClick={() => setGroupFilter('all')}
                >
                  全部 18 项
                </button>
                {CORE_METRIC_GROUPS.map(g => (
                  <button
                    key={g.id}
                    type="button"
                    className={groupFilter === g.id ? s.matrixGroupTabActive : s.matrixGroupTab}
                    onClick={() => setGroupFilter(g.id)}
                  >
                    {g.label}
                  </button>
                ))}
              </div>

              {/* Desktop scrollable matrix table */}
              <div className={s.matrixScrollWrap}>
                <table className={s.matrixTable}>
                  <thead>
                    <tr>
                      <th className={s.matrixStickyLeft}>楼宇与完成度</th>
                      {visibleMetrics.map(metric => (
                        <th key={metric.id} title={metric.label} className={s.matrixMetricTh}>
                          {metric.shortLabel}
                        </th>
                      ))}
                      <th className={s.matrixStickyRight}>补齐操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pagedMatrixRows.map(({ building, summary }) => {
                      const isEnriching = enrichingId === building.id
                      return (
                        <tr key={building.id} className={s.matrixTr}>
                          <td className={s.matrixStickyLeft}>
                            <button
                              type="button"
                              className={s.matrixBuildingBtn}
                              onClick={() => openDrawer(building, 'basic')}
                            >
                              <span className={s.dirNameText}>{building.name}</span>
                              <span className={s.matrixBuildingMeta}>
                                <span className={s.gradeBadge} data-grade={building.grade}>
                                  {grades[building.grade] || '待定'}
                                </span>
                                <span>{building.submarket || '商圈待定'}</span>
                                <span className={s.tabularNum}>
                                  {summary.completed}/{summary.total}
                                </span>
                              </span>
                            </button>
                          </td>

                          {visibleMetrics.map(metric => {
                            const cell = summary.cells[metric.id]
                            return (
                              <td key={metric.id} className={s.matrixCellTd}>
                                <button
                                  type="button"
                                  className={s.matrixCellBtn}
                                  title={`${building.name} · ${metric.label}：${CELL_STATE_LABEL[cell.state]}（${cell.detail}）`}
                                  aria-label={`${building.name} ${metric.label} ${CELL_STATE_LABEL[cell.state]}`}
                                  onClick={() => openDrawer(building, metric.drawerSection)}
                                >
                                  <MetricDot state={cell.state} />
                                </button>
                              </td>
                            )
                          })}

                          <td className={s.matrixStickyRight}>
                            <div className={s.matrixRowActions}>
                              {summary.missingAiFields.length > 0 ? (
                                <button
                                  type="button"
                                  className={s.aiMiniBtn}
                                  disabled={Boolean(enrichingId || reviewingKey)}
                                  onClick={() => void runAiEnrich(building)}
                                >
                                  <Sparkles size={13} aria-hidden="true" />
                                  {isEnriching ? '补齐中…' : 'AI 补齐'}
                                </button>
                              ) : (
                                <span className={s.pillGood}>已齐</span>
                              )}
                              <button
                                type="button"
                                className={s.rowActionBtn}
                                onClick={() => openDrawer(building, 'basic')}
                              >
                                <Pencil size={12} aria-hidden="true" />
                                核对
                              </button>
                            </div>
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>

              {/* Mobile card list (shown <= 768px) */}
              <div className={s.matrixMobileList}>
                {pagedMatrixRows.map(({ building, summary }) => {
                  const missingLabels = CORE_BUILDING_METRICS.filter(m => {
                    const st = summary.cells[m.id].state
                    return st === 'missing' || st === 'partial'
                  }).map(m => m.shortLabel)
                  return (
                    <article key={building.id} className={s.matrixMobileCard}>
                      <div className={s.matrixMobileHead}>
                        <div>
                          <div className={s.dirNameText}>{building.name}</div>
                          <div className={s.matrixBuildingMeta}>
                            <span className={s.gradeBadge} data-grade={building.grade}>
                              {grades[building.grade] || '待定'}
                            </span>
                            <span>{building.submarket || '商圈待定'}</span>
                          </div>
                        </div>
                        <span className={summary.coveragePct >= 80 ? s.pillGood : s.pillNeutral}>
                          {summary.completed}/{summary.total}
                        </span>
                      </div>
                      {missingLabels.length > 0 && (
                        <div className={s.matrixMobileGaps}>
                          <span className={s.mutedMeta}>待补：</span>
                          {missingLabels.slice(0, 6).map(label => (
                            <span key={label} className={s.pillWarn}>{label}</span>
                          ))}
                          {missingLabels.length > 6 && (
                            <span className={s.mutedMeta}>等 {missingLabels.length} 项</span>
                          )}
                        </div>
                      )}
                      {summary.pendingFields.length > 0 && (
                        <div className={s.matrixMobileGaps}>
                          <span className={s.pillWarn}>{summary.pendingFields.length} 项 AI 待核验</span>
                        </div>
                      )}
                      <div className={s.matrixRowActions}>
                        {summary.missingAiFields.length > 0 && (
                          <button
                            type="button"
                            className={s.aiMiniBtn}
                            disabled={Boolean(enrichingId || reviewingKey)}
                            onClick={() => void runAiEnrich(building)}
                          >
                            <Sparkles size={13} aria-hidden="true" />
                            {enrichingId === building.id ? '补齐中…' : 'AI 补齐'}
                          </button>
                        )}
                        <button
                          type="button"
                          className={s.rowActionBtn}
                          onClick={() => openDrawer(building, 'basic')}
                        >
                          <Pencil size={12} aria-hidden="true" />
                          核对档案
                        </button>
                      </div>
                    </article>
                  )
                })}
              </div>

              <footer className={s.paginationBar}>
                <div className={s.paginationSummary}>
                  <span>
                    第{' '}
                    <strong className={s.tabularNum}>
                      {(safePage - 1) * pageSize + 1}–{Math.min(safePage * pageSize, matrixRows.length)}
                    </strong>{' '}
                    栋，共 <strong className={s.tabularNum}>{matrixRows.length}</strong> 栋
                  </span>
                  <label className={s.pageSizeLabel}>
                    <span>每页</span>
                    <select
                      aria-label="每页显示楼宇数"
                      value={pageSize}
                      onChange={e => {
                        setPageSize(Number(e.target.value))
                        setPage(1)
                      }}
                    >
                      {PAGE_SIZE_OPTIONS.map(size => (
                        <option key={size} value={size}>
                          {size} 栋
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
                {totalPages > 1 && (
                  <nav className={s.paginationControls} aria-label="矩阵分页导航">
                    <button
                      type="button"
                      className={s.pageBtn}
                      disabled={safePage <= 1}
                      onClick={() => setPage(safePage - 1)}
                    >
                      <ChevronLeft size={15} aria-hidden="true" />
                      上一页
                    </button>
                    <span className={s.pageIndicator}>
                      {safePage} / {totalPages}
                    </span>
                    <button
                      type="button"
                      className={s.pageBtn}
                      disabled={safePage >= totalPages}
                      onClick={() => setPage(safePage + 1)}
                    >
                      下一页
                      <ChevronRight size={15} aria-hidden="true" />
                    </button>
                  </nav>
                )}
              </footer>
            </section>
          )
        )}

        {/* View 2: AI Pending Review Queue */}
        {view === 'pending' && (
          pendingRows.length === 0 ? (
            <div className={s.emptyBox}>
              <p>当前没有等待核验的 AI 补齐建议。</p>
              <button type="button" className={s.secondaryBtn} onClick={() => setView('matrix')}>
                回到缺口矩阵发起 AI 补齐
              </button>
            </div>
          ) : (
            <div className={s.reviewQueueList}>
              {pendingRows.map(({ building, summary }) => (
                <PendingReviewCard key={building.id} building={building} summary={summary}
                  edits={edits} setEdits={setEdits} resume={reviewTarget === building.id}
                  busy={Boolean(reviewingKey || enrichingId)} runReview={runReview} openDrawer={openDrawer} />
              ))}
            </div>
          )
        )}

        {/* View 3: Historical AI-filled fields awaiting verification */}
        {view === 'legacy' && (
          legacyRows.length === 0 ? (
            <div className={s.emptyBox}>
              <p>所有历史 AI 补齐记录均已复核完毕。</p>
            </div>
          ) : (
            <div className={s.reviewQueueList}>
              {legacyRows.map(({ building, summary }) => {
                const prov = building.field_provenance ?? {}
                return (
                  <section key={building.id} className={s.reviewCard} aria-label={`${building.name} 历史 AI 待复核`}>
                    <header className={s.reviewCardHead}>
                      <div className={s.reviewCardTitle}>
                        <strong>{building.name}</strong>
                        <span className={s.gradeBadge} data-grade={building.grade}>
                          {grades[building.grade] || '待定'}
                        </span>
                        <span className={s.mutedMeta}>{building.submarket || '商圈待定'}</span>
                        <span className={s.sourceTagLegacy}>{summary.legacyFields.length} 项历史 AI 待复核</span>
                      </div>
                      <div className={s.reviewHeadActions}>
                        <button
                          type="button"
                          className={s.primaryBtn}
                          disabled={Boolean(reviewingKey || enrichingId)}
                          onClick={() => void runReview(building, 'confirm_legacy', summary.legacyFields)}
                        >
                          <CheckCheck size={15} aria-hidden="true" />
                          整栋确认无误
                        </button>
                        <button
                          type="button"
                          className={s.secondaryBtn}
                          onClick={() => openDrawer(building, 'location')}
                        >
                          去修改
                        </button>
                      </div>
                    </header>

                    <div className={s.reviewFieldList}>
                      {summary.legacyFields.map(fieldKey => {
                        const meta = ENRICHABLE_FIELD_META[fieldKey]
                        const entry = prov[fieldKey]
                        const val = building[fieldKey]
                        return (
                          <div key={fieldKey} className={s.reviewFieldRow}>
                            <div className={s.reviewFieldInfo}>
                              <div className={s.reviewFieldTop}>
                                <strong className={s.reviewFieldName}>{meta.label}</strong>
                                <span className={s.tabularNum}>
                                  {val !== null && val !== undefined ? `${val}${meta.unit ? ` ${meta.unit}` : ''}` : '—'}
                                </span>
                                <span className={s.sourceTagLegacy}>历史 AI · 待复核</span>
                              </div>
                              {entry?.source_note && <div className={s.mutedMeta}>说明：{entry.source_note}</div>}
                            </div>
                            <div className={s.reviewFieldControl}>
                              <button
                                type="button"
                                className={s.acceptMiniBtn}
                                disabled={Boolean(reviewingKey || enrichingId)}
                                onClick={() => void runReview(building, 'confirm_legacy', [fieldKey])}
                              >
                                <Check size={14} aria-hidden="true" />
                                确认无误
                              </button>
                            </div>
                          </div>
                        )
                      })}
                    </div>
                  </section>
                )
              })}
            </div>
          )
        )}
      </div>

      {activeBuilding && (
        <BuildingDetailDrawer
          key={activeBuilding.id}
          building={activeBuilding}
          people={people}
          gap=""
          initialSection={drawerSection}
          onClose={closeDrawer}
          onSave={async () => {
            await onMutate()
            setDirty(false)
            setNotice('楼宇档案已保存')
          }}
          onRefresh={async () => {
            await onMutate()
          }}
          onDirtyChange={setDirty}
        />
      )}
    </div>
  )
}
