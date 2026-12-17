'use client'

import { useEffect, useId, useState } from 'react'
import Link from 'next/link'
import { Building2, Images, MapPin, X } from 'lucide-react'
import { BuildingForm, type BuildingFormSection } from './BuildingForm'
import { BuildingMedia } from './BuildingMedia'
import { type Building, type Directory, grades, hasMissingArea, hasValidCoords, isQuarterlyExempt, ledgerHref } from './model'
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
  onDirtyChange,
}: {
  building: Building
  people: Directory['people']
  gap: string
  initialSection?: BuildingFormSection
  onClose: () => void
  onSave: (id: string) => Promise<void>
  onDirtyChange: (dirty: boolean) => void
}) {
  const [activeSection, setActiveSection] = useState<BuildingFormSection>(initialSection)
  const [dirty, setDirty] = useState(false)
  const [busy, setBusy] = useState(false)
  const formId = useId()
  const titleId = useId()

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !busy) {
        event.preventDefault()
        onClose()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [busy, onClose])

  function handleDirty(next: boolean) {
    setDirty(next)
    onDirtyChange(next)
  }

  const exempt = isQuarterlyExempt(building)
  const missingCoords = !hasValidCoords(building)
  const missingArea = hasMissingArea(building)
  const missingQuarterlyTotal = gap === 'missing_area' && !exempt && !(Number(building.total_area) > 0)

  return (
    <div
      className={s.drawerBackdrop}
      onMouseDown={e => {
        if (e.target === e.currentTarget && !busy) onClose()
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
              {missingArea && <span className={s.pillWarn}>缺面积</span>}
            </div>
            <Link className={s.drawerLedgerLink} href={ledgerHref(building.id)}>
              查看本楼资料与招商附件台账 →
            </Link>
          </div>
          <button
            type="button"
            className={s.drawerCloseBtn}
            aria-label="关闭楼宇档案"
            disabled={busy}
            onClick={onClose}
          >
            <X size={18} aria-hidden="true" />
          </button>
        </header>

        <nav className={s.drawerTabs} aria-label="楼宇档案分区">
          {sections.map(section => {
            const Icon = section.icon
            const selected = activeSection === section.id
            const showDot = section.id === 'location' && missingCoords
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
                {showDot && <span className={s.warnDot} aria-label="存在待补项" />}
              </button>
            )
          })}
        </nav>

        <div className={s.drawerBody}>
          {missingQuarterlyTotal && (
            <p className={s.warnBanner}>最近一期总面积缺失，请到填报管理核对季度数据。</p>
          )}
          <BuildingForm
            key={building.id + building.revision}
            row={building}
            people={people}
            formId={formId}
            activeSection={activeSection}
            hideSubmit
            onSave={async id => {
              await onSave(id)
              handleDirty(false)
            }}
            onDirty={handleDirty}
            onBusyChange={setBusy}
          />
          {activeSection === 'media' && <BuildingMedia key={building.id} id={building.id} />}
        </div>

        <footer className={s.drawerFooter}>
          <div className={s.drawerFooterStatus}>
            {dirty ? (
              <span className={s.dirtyHint}>有未保存的修改</span>
            ) : (
              <span className={s.mutedMeta}>
                {activeSection === 'media' ? '照片与附件操作即时生效' : '修改字段后点击右侧保存'}
              </span>
            )}
          </div>
          <div className={s.drawerFooterActions}>
            <button type="button" className={s.ghostBtn} disabled={busy} onClick={onClose}>
              关闭
            </button>
            {(activeSection !== 'media' || dirty) && (
              <button type="submit" form={formId} className={s.primaryBtn} disabled={busy || !dirty}>
                {busy ? '正在保存…' : '保存档案'}
              </button>
            )}
          </div>
        </footer>
      </aside>
    </div>
  )
}
