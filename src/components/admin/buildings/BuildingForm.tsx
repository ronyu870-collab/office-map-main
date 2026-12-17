import { useEffect, useState } from 'react'
import { defaultQuarterlyReportingEnabled } from '@/src/lib/buildings/quarterlyScope'
import { useSystemConfig } from '@/src/lib/system-config/client'
import { Coordinates } from './Coordinates'
import { type Directory, type Building, grades, root, send, useGuard, useOperation } from './model'
import s from './workspace.module.css'

const profileFields = [
  ['city', '城市'],
  ['district', '行政区'],
  ['leasable_area', '可租面积（㎡）'],
  ['completion_year', '竣工年份'],
] as const

const managementFields = [
  ['owner', '业主'],
  ['property_management', '物业公司'],
  ['contact_phone', '联系电话'],
] as const

const basic = [...profileFields, ...managementFields]

const hardware = [
  ['building_height', '建筑高度（米）'],
  ['building_floors', '楼层数'],
  ['standard_floor_area', '标准层面积（㎡）'],
  ['clear_height', '净高（米）'],
  ['elevator_passenger', '客梯数'],
  ['parking_total', '车位数'],
  ['hvac_system', '空调系统'],
] as const

const numbers = new Set<string>(['leasable_area', 'location_lng', 'location_lat', ...hardware.slice(0, -1).map(([key]) => key)])
const integers = new Set<string>(['building_floors', 'elevator_passenger', 'parking_total'])

export type BuildingFormSection = 'basic' | 'location' | 'media'

export function BuildingForm({
  row,
  people,
  promote = false,
  onSave,
  onDirty,
  onBusyChange,
  formId,
  activeSection,
  hideSubmit = false,
}: {
  row?: Building
  people: Directory['people']
  promote?: boolean
  onSave: (id: string) => Promise<void>
  onDirty: (state: boolean) => void
  onBusyChange?: (busy: boolean) => void
  formId?: string
  activeSection?: BuildingFormSection
  hideSubmit?: boolean
}) {
  const [grade, setGrade] = useState<Building['grade']>(row?.grade || 'A')
  const [market, setMarket] = useState(row?.submarket || '')
  const [reportingEnabled, setReportingEnabled] = useState(() =>
    row && !promote ? row.quarterly_reporting_enabled !== false : defaultQuarterlyReportingEnabled(row?.submarket),
  )
  const [reportingTouched, setReportingTouched] = useState(false)
  const [assigneeId, setAssigneeId] = useState('')
  const [changed, setChanged] = useState(false)
  const { busy, error, run } = useOperation()
  const orders = useSystemConfig().submarket_order
  const markets = Array.from(
    new Set([...(orders[grade] || []), ...(grade === row?.grade && row?.submarket ? [row.submarket] : [])]),
  )

  useEffect(() => {
    onBusyChange?.(busy)
  }, [busy, onBusyChange])

  const mark = () => {
    setChanged(true)
    onDirty(true)
  }

  useGuard(changed, busy)

  const renderFields = (entries: readonly (readonly [string, string])[]) =>
    entries.map(([key, label]) => (
      <label key={key} className={s.fieldLabel}>
        <span>{label}</span>
        <input
          name={key}
          defaultValue={String(row?.[key] ?? (key === 'city' ? '北京' : ''))}
          type={numbers.has(key) ? 'number' : 'text'}
          maxLength={300}
          step={integers.has(key) ? 1 : 'any'}
          min={key === 'leasable_area' ? 0.01 : 0}
        />
      </label>
    ))

  const segmented = activeSection !== undefined && Boolean(row) && !promote
  const showBasic = !segmented || activeSection === 'basic'
  const showLocation = !segmented || activeSection === 'location'

  return (
    <form
      id={formId}
      className={s.form}
      hidden={segmented && activeSection === 'media'}
      onChange={mark}
      onSubmit={e => {
        e.preventDefault()
        const form = new FormData(e.currentTarget)
        const body: Record<string, unknown> = {}
        form.forEach((v, key) => {
          if (key === 'quarterly_reporting_enabled') return
          const text = String(v).trim()
          body[key] = text && numbers.has(key) ? Number(text) : text || null
        })
        body.quarterly_reporting_enabled = reportingEnabled
        if (!reportingEnabled) body.assignee_id = null
        if (row) Object.assign(body, { id: row.id, revision: row.revision })
        if (!promote) {
          if (row) body.brochure_revision = row.brochure_revision
          body.former_names = Array.from(
            new Set(
              String(form.get('former_names') || '')
                .split(/[、，,；;\n]/)
                .map(n => n.trim())
                .filter(Boolean),
            ),
          )
          if (!row) for (const [key] of [...basic, ...hardware]) body[key] ??= null
        }
        void run(async () => {
          const result = await send(root + (promote ? '/pipeline' : ''), body, row && !promote ? 'PATCH' : 'POST')
          await onSave(result.id)
          onDirty(false)
          setChanged(false)
        })
      }}
    >
      <fieldset disabled={busy} className={s.fieldset}>
        <div className={s.formSectionStack} hidden={!showBasic}>
          {!promote && (
            <section className={s.formGroup}>
              <h3 className={s.groupHeading}>名称与别名</h3>
              <div className={s.fieldGrid2}>
                <label className={s.fieldLabel}>
                  <span>楼宇名称</span>
                  <input name="name" maxLength={160} required defaultValue={row?.name} />
                </label>
                <label className={s.fieldLabel}>
                  <span>曾用名或简称</span>
                  <input
                    name="former_names"
                    placeholder="多个名称用顿号分隔"
                    defaultValue={Array.isArray(row?.former_names) ? row.former_names.join('、') : ''}
                  />
                </label>
              </div>
            </section>
          )}

          <section className={s.formGroup}>
            <h3 className={s.groupHeading}>归属与季度填报</h3>
            <div className={s.fieldGrid2}>
              <label className={s.fieldLabel}>
                <span>大类</span>
                <select
                  name="grade"
                  value={grade}
                  onChange={e => {
                    setGrade(e.target.value as Building['grade'])
                    setMarket('')
                  }}
                >
                  {Object.entries(grades).map(([key, label]) => (
                    <option key={key} value={key}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
              <label className={s.fieldLabel}>
                <span>商圈</span>
                <select
                  name="submarket"
                  value={market}
                  required
                  onChange={e => {
                    const next = e.target.value
                    setMarket(next)
                    if ((!row || promote) && !reportingTouched) {
                      const nextEnabled = defaultQuarterlyReportingEnabled(next)
                      setReportingEnabled(nextEnabled)
                      if (!nextEnabled) setAssigneeId('')
                    }
                  }}
                >
                  <option value="">选择商圈</option>
                  {markets.map(m => (
                    <option key={m}>{m}</option>
                  ))}
                </select>
              </label>
              <label className={s.fieldLabel}>
                <span>季度数据填报</span>
                <select
                  name="quarterly_reporting_enabled"
                  value={reportingEnabled ? 'enabled' : 'exempt'}
                  onChange={e => {
                    const nextEnabled = e.target.value === 'enabled'
                    setReportingTouched(true)
                    setReportingEnabled(nextEnabled)
                    if (!nextEnabled) setAssigneeId('')
                  }}
                >
                  <option value="enabled">参与填报</option>
                  <option value="exempt">免填报</option>
                </select>
              </label>
              <label className={s.fieldLabel}>
                <span>填报负责人</span>
                <select
                  name="assignee_id"
                  value={reportingEnabled ? assigneeId : ''}
                  disabled={!reportingEnabled}
                  required={!row && reportingEnabled}
                  onChange={e => setAssigneeId(e.target.value)}
                >
                  <option value="">
                    {!reportingEnabled ? '免填报无需分配' : !row ? '请选择负责人' : row.assignee ? '保留原负责人' : '暂不分配'}
                  </option>
                  {people.map(p => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          </section>

          {!promote && (
            <section className={s.formGroup}>
              <h3 className={s.groupHeading}>基础概况</h3>
              <div className={s.fieldGrid2}>{renderFields(row ? profileFields : profileFields.slice(0, 3))}</div>
            </section>
          )}

          {!promote && row && (
            <section className={s.formGroup}>
              <h3 className={s.groupHeading}>业主与物业</h3>
              <div className={s.fieldGrid2}>{renderFields(managementFields)}</div>
            </section>
          )}
        </div>

        {!promote && (
          <div className={s.formSectionStack} hidden={!showLocation}>
            <section className={s.formGroup}>
              <h3 className={s.groupHeading}>地址与坐标</h3>
              <Coordinates row={row} dirty={mark} visible={showLocation} />
            </section>
            {row && (
              <section className={s.formGroup}>
                <h3 className={s.groupHeading}>楼书硬件参数</h3>
                <div className={s.fieldGrid2}>{renderFields(hardware)}</div>
              </section>
            )}
          </div>
        )}

        {(!row || promote) && (
          <p className={s.helperNote}>
            {reportingEnabled ? '保存后将排在目标商圈末尾，负责人同步到填报管理。' : '保存后仅在地图与楼宇档案中展示，不进入季度填报。'}
          </p>
        )}
        {error && <p className={s.alertBanner} role="alert">{error}</p>}
        {!hideSubmit && (
          <div className={s.formFooterActions}>
            <button className={s.primaryBtn} disabled={busy || (!!row && !promote && !changed)}>
              {busy ? '正在保存…' : promote ? '确认转正' : row ? '保存档案' : '保存并进入档案'}
            </button>
          </div>
        )}
      </fieldset>
    </form>
  )
}
