'use client'

import { useCallback, useEffect, useId, useRef, useState } from 'react'
import Link from 'next/link'
import { Building2, Images, MapPin, Sparkles, X } from 'lucide-react'
import { summarizeBuildingEnrichment } from '@/src/lib/buildings/enrichment'
import type { SavedBuilding } from './identity'
import { BuildingForm, type BuildingFormSection } from './BuildingForm'
import { BuildingMedia } from './BuildingMedia'
import {
  type Building,
  type Directory,
  enrichmentRoot,
  grades,
  hasMissingArea,
  quarterlyAreaStatus,
  hasValidCoords,
  isQuarterlyExempt,
  ledgerHref,
  submissionHref,
  send,
  useOperation,
} from './model'
import s from './workspace.module.css'

const sections: { id: BuildingFormSection; label: string; icon: typeof Building2 }[] = [
  { id: 'basic', label: '基础信息', icon: Building2 },
  { id: 'location', label: '地址与硬件', icon: MapPin },
  { id: 'media', label: '照片与附件', icon: Images },
]

export function BuildingDetailDrawer({
  building,
  people,
  initialSection = 'basic',
  onClose,
  onSave,
  feedback,
  onRefresh,
  onDirtyChange,
}: {
  building: Building
  people: Directory['people']
  initialSection?: BuildingFormSection
  onClose: () => void
  feedback?: string
  onSave: (id: string, result?: SavedBuilding) => Promise<void>
  onRefresh?: () => Promise<void>
  onDirtyChange: (dirty: boolean) => void
}) {
  const [activeSection, setActiveSection] = useState<BuildingFormSection>(initialSection)
  // Freeze building, brochure and assignment revisions and the form values while local edits exist.
  // A late directory refresh must not replace the draft or advance its write lock.
  const [draftBase, setDraftBase] = useState<Building | null>(null)
  const dirty = draftBase !== null
  const formBuilding = draftBase ?? building
  const [formBusy, setFormBusy] = useState(false)
  const [mediaBusy, setMediaBusy] = useState(false)
  const busy = formBusy || mediaBusy
  const [aiNotice, setAiNotice] = useState('')
  const aiOp = useOperation()
  const formId = useId()
  const titleId = useId()
  const closeGuard = useRef<() => Promise<void>>(null)
  const [closeError, setCloseError] = useState('')
  const close = useCallback(async () => {
    if (busy || aiOp.busy) return
    try { if (dirty) await closeGuard.current?.(); onClose() }
    catch { setCloseError('本机草稿保存失败，请先导出本机草稿。') }
  }, [busy, aiOp.busy, dirty, onClose])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented && !busy && !aiOp.busy) {
        event.preventDefault()
        void close()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [busy, aiOp.busy, close])

  function handleDirty(next: boolean) {
    setDraftBase(previous => next ? previous ?? building : null)
    onDirtyChange(next)
  }

  function triggerAiEnrich() {
    if (dirty || busy || aiOp.busy) return
    setAiNotice('')
    void aiOp.run(async () => {
      const result = await send(
        enrichmentRoot,
        { action: 'generate', building_id: building.id, mode: 'brochure_first' },
        'POST',
      )
      try {
        await onRefresh?.()
      } catch {
        throw new Error('AI 补齐已完成，档案刷新失败。请刷新核对，无需重复生成。')
      }
      if (result.count > 0) {
        setAiNotice(`已生成 ${result.count} 项待核验建议，请在下方字段核对后采纳。`)
      } else {
        setAiNotice(result.message || '本次未发现可补充的新参数。')
      }
    })
  }

  const exempt = isQuarterlyExempt(building)
  const missingCoords = !hasValidCoords(building)
  const missingArea = hasMissingArea(building)
  const quarterlyStatus = quarterlyAreaStatus(building)
  const enrichmentSummary = summarizeBuildingEnrichment(building)

  return (
    <div
      className={s.drawerBackdrop}
      onMouseDown={e => {
        if (e.target === e.currentTarget && !busy && !aiOp.busy) void close()
      }}
    >
      <aside className={s.drawerPanel} role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <header className={s.drawerHeader}>
          <div className={s.drawerTitleBlock}>
            <div className={s.drawerTitleRow}>
              <h2 id={titleId} className={s.drawerTitle}>{building.name}</h2>
              <span className={s.gradeBadge} data-grade={building.grade}>
                {grades[building.grade] || '未分级'}
              </span>
              <span className={enrichmentSummary.coveragePct >= 80 ? s.pillGood : s.pillNeutral}>
                核心参数 {enrichmentSummary.completed}/{enrichmentSummary.total}
              </span>
            </div>
            <div className={s.drawerMetaRow}>
              <span>{building.submarket || '商圈待定'}</span>
              <span className={s.metaDot} aria-hidden="true">·</span>
              <span>
                {exempt
                  ? '不参与季度填报'
                  : building.assignee
                    ? `填报负责人 ${building.assignee}`
                    : '尚未分配负责人'}
              </span>
              {missingCoords && <span className={s.pillWarn}>缺坐标</span>}
              {missingArea && <span className={s.pillWarn}>缺可租面积</span>}
              {quarterlyStatus && <span className={s.pillNeutral}>{quarterlyStatus}</span>}
              {enrichmentSummary.pendingFields.length > 0 && (
                <span className={s.pillWarn}>{enrichmentSummary.pendingFields.length} 项待核验</span>
              )}
            </div>
            <div className={s.drawerQuickRow}>
              <Link className={s.drawerLedgerLink} href={ledgerHref(building.id)}>
                查看本楼资料与招商附件台账 →
              </Link>
              {quarterlyStatus === '季度面积待补' && (
                <Link className={s.drawerLedgerLink} href={submissionHref(building)}>
                  前往填报管理核对 {building.latest_report_quarter} 总面积 →
                </Link>
              )}
              {enrichmentSummary.missingAiFields.length > 0 && (
                <button
                  type="button"
                  className={s.aiMiniBtn}
                  disabled={aiOp.busy || busy || dirty}
                  onClick={triggerAiEnrich}
                >
                  <Sparkles size={13} aria-hidden="true" />
                  {aiOp.busy ? '正在 AI 补齐…' : `AI 补齐缺口（${enrichmentSummary.missingAiFields.length} 项）`}
                </button>
              )}
            </div>
          </div>
          <button
            type="button"
            className={s.drawerCloseBtn}
            aria-label="关闭楼宇档案"
            disabled={busy || aiOp.busy}
            onClick={() => void close()}
          >
            <X size={18} aria-hidden="true" />
          </button>
        </header>

        <nav className={s.drawerTabs} aria-label="楼宇档案分区">
          {sections.map(section => {
            const Icon = section.icon
            const selected = activeSection === section.id
            const showDot =
              (section.id === 'location' && missingCoords) ||
              (section.id === 'basic' &&
                enrichmentSummary.pendingFields.some(k =>
                  ['completion_year', 'developer', 'owner', 'property_management', 'leasable_area', 'gfa_total'].includes(k),
                )) ||
              (section.id === 'location' &&
                enrichmentSummary.pendingFields.some(k =>
                  ['address', 'building_height', 'building_floors', 'standard_floor_area', 'clear_height', 'elevator_passenger', 'parking_total', 'hvac_system', 'metro_access', 'leed_certification', 'delivery_standard'].includes(k),
                ))
            return (
              <button
                key={section.id}
                type="button"
                aria-current={selected ? 'page' : undefined}
                className={selected ? s.drawerTabActive : s.drawerTab}
                disabled={mediaBusy || (section.id === 'media' && (formBusy || aiOp.busy))}
                onClick={() => setActiveSection(section.id)}
              >
                <Icon size={15} aria-hidden="true" />
                <span>{section.label}</span>
                {showDot && <span className={s.warnDot} aria-label="存在待处理项" />}
              </button>
            )
          })}
        </nav>

        <div className={s.drawerBody}>
          {aiNotice && (
            <p className={s.statusBanner} role="status" style={{ marginBottom: 14 }}>
              {aiNotice}
            </p>
          )}
          {aiOp.error && (
            <p className={s.alertBanner} role="alert" style={{ marginBottom: 14 }}>
              {aiOp.error}
            </p>
          )}
          {closeError && <p role="alert" className={s.alertBanner}>{closeError}</p>}
          <BuildingForm
            closeGuard={closeGuard}
            key={[formBuilding.id, formBuilding.revision, formBuilding.brochure_revision, formBuilding.assignment_version, JSON.stringify(formBuilding.field_provenance ?? {})].join(':')}
            row={formBuilding}
            aiBusy={aiOp.busy}
            onReviewNotice={setAiNotice}
            onSectionChange={setActiveSection}
            people={people}
            formId={formId}
            activeSection={activeSection}
            hideSubmit
            onSave={async (id,result) => {
              await onSave(id,result)
              handleDirty(false)
            }}
            onRefresh={onRefresh}
            onDirty={handleDirty}
            onBusyChange={setFormBusy}
          />
          {activeSection === 'media' && <BuildingMedia key={building.id} id={building.id} onBusyChange={setMediaBusy} />}
        </div>

        <footer className={s.drawerFooter}>
          <div className={s.drawerFooterStatus}>
            {mediaBusy ? <span role="status">正在更新照片或附件…</span> : dirty ? (
              <span className={s.dirtyHint}>有未保存的修改，保存后可使用 AI 补齐和核验。</span>
            ) : feedback ? <span role="status">{feedback}</span> : (
              <span className={s.mutedMeta}>
                {activeSection === 'media' ? '照片与附件操作即时生效' : ''}
              </span>
            )}
          </div>
          <div className={s.drawerFooterActions}>
            <button type="button" className={s.ghostBtn} disabled={busy || aiOp.busy} onClick={() => void close()}>
              关闭
            </button>
            {(activeSection !== 'media' || dirty) && (
              <button type="submit" form={formId} className={s.primaryBtn} disabled={busy || aiOp.busy || !dirty}>
                {formBusy ? '正在保存…' : '保存档案'}
              </button>
            )}
          </div>
        </footer>
      </aside>
    </div>
  )
}
