'use client'

import { useEffect, useId, useState } from 'react'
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
  hasValidCoords,
  isInactiveBuilding,
  isQuarterlyExempt,
  ledgerHref,
  root,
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
  gap,
  initialSection = 'basic',
  onClose,
  onSave,
  onToggleActive,
  feedback,
  onRefresh,
  onDirtyChange,
}: {
  building: Building
  people: Directory['people']
  gap: string
  initialSection?: BuildingFormSection
  onClose: () => void
  feedback?: string
  onSave: (id: string, result?: SavedBuilding) => Promise<void>
  onToggleActive?: (building: Building, active: boolean) => Promise<void>
  onRefresh?: () => Promise<void>
  onDirtyChange: (dirty: boolean) => void
}) {
  const [activeSection, setActiveSection] = useState<BuildingFormSection>(initialSection)
  const [dirty, setDirty] = useState(false)
  const [busy, setBusy] = useState(false)
  const [aiNotice, setAiNotice] = useState('')
  const aiOp = useOperation()
  const toggleOp = useOperation()
  const formId = useId()
  const titleId = useId()
  const inactive = isInactiveBuilding(building)
  const pendingAction = busy || aiOp.busy || toggleOp.busy

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !pendingAction) {
        event.preventDefault()
        onClose()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [pendingAction, onClose])

  function handleDirty(next: boolean) {
    setDirty(next)
    onDirtyChange(next)
  }

  function triggerToggleActive(nextActive: boolean) {
    if (pendingAction) return
    if (!nextActive && dirty && !window.confirm('当前档案有未保存修改，停用将放弃未保存修改，确定继续？')) return
    const prompt = nextActive
      ? `确认恢复启用「${building.name}」？\n恢复后将重新在地图和在跟楼宇清单中显示。`
      : `确认停用「${building.name}」？\n停用后将不再显示在地图、季度填报与补录中，所有历史数据完整保留，且随时可在「已停用」列表恢复启用。`
    if (!window.confirm(prompt)) return
    void toggleOp.run(async () => {
      await send(root, {
        action: nextActive ? 'reactivate' : 'deactivate',
        id: building.id,
        revision: building.revision,
      })
      handleDirty(false)
      if (onToggleActive) await onToggleActive(building, nextActive)
    })
  }

  function triggerAiEnrich() {
    setAiNotice('')
    void aiOp.run(async () => {
      const result = await send(
        enrichmentRoot,
        { action: 'generate', building_id: building.id, mode: 'brochure_first' },
        'POST',
      )
      if (onRefresh) await onRefresh()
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
  const missingQuarterlyTotal = gap === 'missing_area' && !exempt && !(Number(building.total_area) > 0)
  const enrichmentSummary = summarizeBuildingEnrichment(building)

  return (
    <div
      className={s.drawerBackdrop}
      onMouseDown={e => {
        if (e.target === e.currentTarget && !pendingAction) onClose()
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
              {inactive && <span className={s.pillDanger}>已停用</span>}
              <span className={enrichmentSummary.coveragePct >= 80 ? s.pillGood : s.pillNeutral}>
                核心参数 {enrichmentSummary.completed}/{enrichmentSummary.total}
              </span>
            </div>
            <div className={s.drawerMetaRow}>
              <span>{building.submarket || '商圈待定'}</span>
              <span className={s.metaDot} aria-hidden="true">·</span>
              <span>
                {inactive
                  ? '已停用（历史数据完整保留）'
                  : exempt
                    ? '不参与季度填报'
                    : building.assignee
                      ? `填报负责人 ${building.assignee}`
                      : '尚未分配负责人'}
              </span>
              {!inactive && missingCoords && <span className={s.pillWarn}>缺坐标</span>}
              {!inactive && missingArea && <span className={s.pillWarn}>缺面积</span>}
              {!inactive && enrichmentSummary.pendingFields.length > 0 && (
                <span className={s.pillWarn}>{enrichmentSummary.pendingFields.length} 项待核验</span>
              )}
            </div>
            <div className={s.drawerQuickRow}>
              <Link className={s.drawerLedgerLink} href={ledgerHref(building.id)}>
                查看本楼资料与招商附件台账 →
              </Link>
              {!inactive && enrichmentSummary.missingAiFields.length > 0 && (
                <button
                  type="button"
                  className={s.aiMiniBtn}
                  disabled={pendingAction}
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
            disabled={pendingAction}
            onClick={onClose}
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
          {inactive && (
            <p className={s.warnBanner} role="status">
              该楼宇已停用，不再显示在地图、季度填报与补录中，全部历史数据完整保留。如需编辑档案或重新上线，请先点击下方「恢复启用」。
            </p>
          )}
          {!inactive && missingQuarterlyTotal && (
            <p className={s.warnBanner}>最近一期总面积缺失，请到填报管理核对季度数据。</p>
          )}
          {aiNotice && (
            <p className={s.statusBanner} role="status" style={{ marginBottom: 14 }}>
              {aiNotice}
            </p>
          )}
          {(aiOp.error || toggleOp.error) && (
            <p className={s.alertBanner} role="alert" style={{ marginBottom: 14 }}>
              {toggleOp.error || aiOp.error}
            </p>
          )}
          <BuildingForm
            key={building.id + building.revision + JSON.stringify(building.field_provenance ?? {})}
            row={building}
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
            onBusyChange={setBusy}
          />
          {activeSection === 'media' && <BuildingMedia key={building.id} id={building.id} />}
        </div>

        <footer className={s.drawerFooter}>
          <div className={s.drawerFooterStatus}>
            {dirty ? (
              <span className={s.dirtyHint}>有未保存的修改</span>
            ) : feedback ? <span role="status">{feedback}</span> : (
              <span className={s.mutedMeta}>
                {activeSection === 'media' ? '照片与附件操作即时生效' : ''}
              </span>
            )}
          </div>
          <div className={s.drawerFooterActions}>
            {!inactive && onToggleActive && (
              <button
                type="button"
                className={s.dangerGhostBtn}
                disabled={pendingAction}
                onClick={() => triggerToggleActive(false)}
              >
                {toggleOp.busy ? '正在停用…' : '停用楼宇'}
              </button>
            )}
            <button type="button" className={s.ghostBtn} disabled={pendingAction} onClick={onClose}>
              关闭
            </button>
            {inactive && onToggleActive ? (
              <button
                type="button"
                className={s.primaryBtn}
                disabled={pendingAction}
                onClick={() => triggerToggleActive(true)}
              >
                {toggleOp.busy ? '正在恢复…' : '恢复启用'}
              </button>
            ) : (
              (activeSection !== 'media' || dirty) && (
                <button type="submit" form={formId} className={s.primaryBtn} disabled={pendingAction || !dirty}>
                  {busy ? '正在保存…' : '保存档案'}
                </button>
              )
            )}
          </div>
        </footer>
      </aside>
    </div>
  )
}
