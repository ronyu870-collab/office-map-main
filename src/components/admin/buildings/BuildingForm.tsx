import { useDraftEntry } from '@/src/hooks/useDraftTarget';
import { cleanAliases, type SavedBuilding } from './identity'
import { useEffect, useId, useLayoutEffect, useRef, useState, useImperativeHandle, type ComponentProps, type Ref } from 'react'
import { useFormDraft } from '@/src/hooks/useFormDraft'
import { formDraft } from '@/src/lib/drafts/registry'
import { DraftPicker, FormDraftPanel } from '@/src/components/drafts/FormDraftPanel'
import { Check, ExternalLink, Sparkles, X } from 'lucide-react'
import {
  CONFIDENCE_LABELS,
  ENRICHABLE_FIELD_META,
  PENDING_SOURCE_LABELS,
  SOURCE_KIND_LABELS,
  type EnrichableFieldKey,
  type FieldProvenanceEntry,
} from '@/src/lib/buildings/enrichment'
import { defaultQuarterlyReportingEnabled } from '@/src/lib/buildings/quarterlyScope'
import { useSystemConfig } from '@/src/lib/system-config/client'
import { Coordinates } from './Coordinates'
import { type Directory, type Building, enrichmentRoot, grades, root, send, useGuard, useOperation } from './model'
import s from './workspace.module.css'

const profileFields = [
  ['city', '城市'],
  ['district', '行政区'],
  ['leasable_area', '可租面积（㎡）'],
  ['gfa_total', '总建筑面积（㎡）'],
  ['completion_year', '入市 / 竣工年份'],
] as const

const managementFields = [
  ['developer', '开发商'],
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

const amenities = [
  ['metro_access', '地铁交通'],
  ['leed_certification', 'LEED / 绿建认证'],
  ['delivery_standard', '交付标准'],
] as const

const numbers = new Set<string>([
  'leasable_area',
  'gfa_total',
  'location_lng',
  'location_lat',
  ...hardware.slice(0, -1).map(([key]) => key),
])
const integers = new Set<string>(['building_floors', 'elevator_passenger', 'parking_total'])

export type BuildingFormSection = 'basic' | 'location' | 'media'

export async function reviewBuildingFields(
  row: Building,
  action: 'accept' | 'reject' | 'mark_na' | 'confirm_legacy',
  fields: EnrichableFieldKey[],
  overrides: Partial<Record<EnrichableFieldKey, string>> = {},
): Promise<{ fields: EnrichableFieldKey[]; count: number }> {
  const expected_versions = Object.fromEntries(fields.map(key => {
    const entry = row.field_provenance?.[key]
    return [key, {
      pending_value: entry?.pending_value ?? null,
      pending_generated_at: entry?.pending_generated_at ?? null,
    }]
  }))
  return send(enrichmentRoot, {
    action, building_id: row.id, fields, expected_versions,
    ...(Object.keys(overrides).length ? { overrides } : {}),
  }, 'PATCH')
}

function FieldSourceTag({
  fieldKey,
  entry,
  busy,
  onReview,
}: {
  fieldKey: string
  entry?: FieldProvenanceEntry
  busy: boolean
  onReview?: (action: 'accept' | 'reject' | 'mark_na' | 'confirm_legacy', key: EnrichableFieldKey) => void
}) {
  if (!entry) return null
  const isEnrichable = Object.hasOwn(ENRICHABLE_FIELD_META, fieldKey)
  const kind = entry.source_kind

  return (
    <span className={s.sourceMetaInline}>
      {kind && kind !== 'manual' && (
        <span
          className={
            kind === 'brochure_extract' || kind === 'ai_verified'
              ? s.sourceTagGood
              : kind === 'ai_legacy'
                ? s.sourceTagLegacy
                : s.sourceTagMuted
          }
          title={entry.source_note || SOURCE_KIND_LABELS[kind]}
        >
          {SOURCE_KIND_LABELS[kind]}
        </span>
      )}
      {kind === 'ai_legacy' && isEnrichable && onReview && (
        <button
          type="button"
          className={s.microActionBtn}
          disabled={busy}
          onClick={e => {
            e.preventDefault()
            onReview('confirm_legacy', fieldKey as EnrichableFieldKey)
          }}
        >
          确认无误
        </button>
      )}
    </span>
  )
}

function PendingSuggestionBox({
  fieldKey,
  entry,
  busy,
  onReview,
}: {
  fieldKey: EnrichableFieldKey
  entry: FieldProvenanceEntry
  busy: boolean
  onReview: (action: 'accept' | 'reject', key: EnrichableFieldKey) => void
}) {
  if (!entry.pending_value) return null
  const meta = ENRICHABLE_FIELD_META[fieldKey]
  const sourceLabel = entry.pending_source_kind ? PENDING_SOURCE_LABELS[entry.pending_source_kind] : 'AI 建议 · 待核验'
  return (
    <div className={s.pendingCard}>
      <div className={s.pendingHead}>
        <span className={entry.pending_source_kind === 'brochure_extract' ? s.pillGood : s.pillWarn}>
          <Sparkles size={12} aria-hidden="true" />
          {sourceLabel}
        </span>
        {entry.pending_confidence && (
          <span className={s.mutedMeta}>{CONFIDENCE_LABELS[entry.pending_confidence]}</span>
        )}
      </div>
      <div className={s.pendingValueRow}>
        <strong>
          {entry.pending_value}
          {meta.unit ? ` ${meta.unit}` : ''}
        </strong>
        <div className={s.pendingBtns}>
          <button
            type="button"
            className={s.acceptMiniBtn}
            disabled={busy}
            onClick={() => onReview('accept', fieldKey)}
          >
            <Check size={13} aria-hidden="true" />采纳
          </button>
          <button
            type="button"
            className={s.rejectMiniBtn}
            disabled={busy}
            onClick={() => onReview('reject', fieldKey)}
          >
            <X size={13} aria-hidden="true" />驳回
          </button>
        </div>
      </div>
      {(entry.pending_source_label || entry.pending_evidence) && (
        <div className={s.pendingEvidence}>
          {entry.pending_source_label && (
            <span>
              来源：{entry.pending_source_label}
              {entry.pending_source_url && (
                <>
                  {' '}
                  <a href={entry.pending_source_url} target="_blank" rel="noopener noreferrer" className={s.evidenceLink}>
                    查看出处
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
  )
}

type CloseGuard = () => Promise<void>

export function BuildingForm(props: Omit<ComponentProps<typeof BuildingEditor>, 'draftId' | 'switchDraft'>) {
  const [draftId, setDraftId] = useState(() => formDraft('buildingNew', crypto.randomUUID()).draftId)
  useDraftEntry('buildingNew', target => {
    if (props.row || !/^[a-f0-9-]{36}$/i.test(target.parts[0])) return false
    setDraftId(target.draft_id)
    return true
  })
  return <BuildingEditor {...props} key={props.row?.id ?? draftId} draftId={draftId} switchDraft={id => {
    props.onDirty(false)
    setDraftId(id)
  }} />
}

function BuildingEditor({
  draftId,
  switchDraft,
  closeGuard,
  row,
  people,
  promote = false,
  onSave,
  onDirty,
  onBusyChange,
  onRefresh,
  formId,
  activeSection,
  onSectionChange,
  onReviewNotice,
  aiBusy = false,
  hideSubmit = false,
}: {
  draftId: string
  switchDraft: (id: string) => void
  closeGuard?: Ref<CloseGuard>
  row?: Building
  people: Directory['people']
  promote?: boolean
  onSave: (id: string, result?: SavedBuilding) => Promise<void>
  onDirty: (state: boolean) => void
  onBusyChange?: (busy: boolean) => void
  onRefresh?: () => Promise<void>
  formId?: string
  activeSection?: BuildingFormSection
  onSectionChange?: (section: BuildingFormSection) => void
  onReviewNotice?: (message: string) => void
  aiBusy?: boolean
  hideSubmit?: boolean
}) {
  const [name, setName] = useState(row?.name ?? '')
  const [grade, setGrade] = useState<Building['grade']>(row?.grade || 'A')
  const [market, setMarket] = useState(row?.submarket || '')
  const [reportingEnabled, setReportingEnabled] = useState(() =>
    row && !promote ? row.quarterly_reporting_enabled !== false : defaultQuarterlyReportingEnabled(row?.submarket),
  )
  const [reportingTouched, setReportingTouched] = useState(false)
  const [assigneeId, setAssigneeId] = useState('')
  const [aliases, setAliases] = useState(Array.isArray(row?.former_names) ? row.former_names.join('、') : '')
  const [points, setPoints] = useState(() => ({
    address: row?.address ?? '', lng: String(row?.location_lng ?? ''), lat: String(row?.location_lat ?? ''),
  }))
  const fieldsFor = (fields: readonly (readonly [string, string])[]) =>
    Object.fromEntries(fields.map(([key]) => [key, String(row?.[key] ?? (key === 'city' ? '北京' : ''))]))
  const [profile, setProfile] = useState(() => fieldsFor(!row ? profileFields.slice(0, 3) : basic))
  const [details, setDetails] = useState(() => fieldsFor([...hardware, ...amenities]))
  const [changed, setChanged] = useState(false)
  const [areas, setAreas] = useState({ basic: false, location: false, coordinates: false })
  const base = { revision: row?.revision ?? null, brochure: row?.brochure_revision ?? null, assignment: row?.assignment_version ?? null }
  const [versions, setVersions] = useState({ basic: base, location: base, coordinates: base })
  const [visited, setVisited] = useState({ basic: false, location: false })
  const { busy, error, run } = useOperation()
  const [locating, setLocating] = useState(false)
  const locked = busy || aiBusy || locating
  const reviewLocked = locked || changed
  const formRef = useRef<HTMLFormElement>(null)
  const errorId = useId()
  const [invalid, setInvalid] = useState<{ name: string; message: string } | null>(null)

  useLayoutEffect(() => {
    if (!invalid) return
    const field = formRef.current?.elements.namedItem(invalid.name)
    if (!(field instanceof HTMLElement)) return
    const previousOutline = field.style.outline
    field.style.outline = '2px solid var(--danger-ink)'
    field.setAttribute('aria-invalid', 'true')
    field.setAttribute('aria-describedby', errorId)
    field.focus({ preventScroll: true })
    field.scrollIntoView?.({ block: 'center' })
    return () => {
      field.style.outline = previousOutline
      field.removeAttribute('aria-invalid')
      field.removeAttribute('aria-describedby')
    }
  }, [invalid, errorId])
  const orders = useSystemConfig().submarket_order
  const markets = Array.from(
    new Set([...(orders[grade] || []), ...(grade === row?.grade && row?.submarket ? [row.submarket] : [])]),
  )

  useEffect(() => {
    onBusyChange?.(busy || locating)
  }, [busy, locating, onBusyChange])

  const mark = (area: keyof typeof areas) => {
    setInvalid(null)
    setAreas(old => ({ ...old, [area]: true }))
    setChanged(true)
    onDirty(true)
  }
  const showBasic = !activeSection || activeSection === 'basic'
  const showLocation = !activeSection || activeSection === 'location'
  const segmented = activeSection !== undefined && Boolean(row) && !promote
  if ((showBasic && !visited.basic) || (showLocation && !visited.location)) {
    setVisited({ basic: showBasic || visited.basic, location: showLocation || visited.location })
  }
  const validVersion = (version: typeof base) => version &&
    (typeof version.revision === 'string' || (!row && version.revision === null)) &&
    (version.brochure === null || typeof version.brochure === 'string') &&
    (version.assignment == null || typeof version.assignment === 'string')
  const textFields = (fields: Record<string, unknown>) => !!fields && typeof fields === 'object' &&
    !Array.isArray(fields) && Object.values(fields).every(value => typeof value === 'string')
  const validPoints = (value: typeof points) => textFields(value) &&
    [value.address, value.lat, value.lng].every(field => typeof field === 'string')
  const basicDraft = useFormDraft({
    enabled: visited.basic || showBasic,
    form: row ? formDraft('buildingEdit', row.id, promote ? 'promote' : 'basic')
      : { ...formDraft('buildingNew'), draftId },
    value: { name, grade, market, assigneeId, reportingEnabled, reportingTouched, aliases, profile,
      points: row ? null : points, base: versions.basic },
    dirty: areas.basic || (!row && areas.coordinates),
    onRecover: saved => {
      if (!validVersion(saved.base) || !textFields(saved.profile) || !Object.hasOwn(grades, saved.grade)
        || [saved.name, saved.market, saved.aliases, saved.assigneeId].some(value => typeof value !== 'string')
        || typeof saved.reportingEnabled !== 'boolean' || typeof saved.reportingTouched !== 'boolean'
        || (!row && saved.points && !validPoints(saved.points))) throw new Error('这份楼宇草稿缺少版本或基础字段。')
      setName(saved.name)
      setGrade(saved.grade)
      setMarket(saved.market)
      setAliases(saved.aliases)
      setAssigneeId(saved.assigneeId)
      setReportingEnabled(saved.reportingEnabled)
      setReportingTouched(saved.reportingTouched)
      setProfile(saved.profile)
      if (!row && saved.points) setPoints(saved.points)
      setVersions(old => ({ ...old, basic: saved.base }))
      mark('basic')
    },
  })
  const locationActive = !!row && !promote && (showLocation || visited.location)
  const detailDraft = useFormDraft({
    enabled: locationActive, form: formDraft('buildingDetail', row?.id ?? 'new', 'location'),
    value: { details, base: versions.location }, dirty: areas.location,
    onRecover: saved => {
      if (!validVersion(saved.base) || !textFields(saved.details)) throw new Error('这份楼宇草稿缺少版本或硬件字段。')
      setDetails(saved.details)
      setVersions(old => ({ ...old, location: saved.base }))
      mark('location')
    },
  })
  const pointDraft = useFormDraft({
    enabled: locationActive, form: formDraft('coordinates', row?.id ?? 'new', 'point'),
    value: { points, base: versions.coordinates }, dirty: areas.coordinates,
    onRecover: saved => {
      if (!validVersion(saved.base) || !validPoints(saved.points)) throw new Error('这份楼宇草稿缺少版本或坐标。')
      setPoints(saved.points)
      setVersions(old => ({ ...old, coordinates: saved.base }))
      mark('coordinates')
    },
  })
  const stale = (Object.keys(areas) as (keyof typeof areas)[]).filter(area => areas[area] &&
    (versions[area].revision !== base.revision || versions[area].brochure !== base.brochure ||
      (area === 'basic' && !!assigneeId && (versions[area].assignment ?? null) !== base.assignment)))
  const editing = [basicDraft, detailDraft, pointDraft].filter((_, i) =>
    i === 0 ? areas.basic || !row || promote : i === 1 ? areas.location : !!row && areas.coordinates)
  const missingAssignee = !!assigneeId && reportingEnabled && !people.some(person => person.id === assigneeId)
  const blocked = missingAssignee || !!stale.length || editing.some(item => item.busy || item.offered)
  useImperativeHandle(closeGuard, () => async () => {
    await Promise.all(editing.map(item => item.waitLocal()))
  })
  useGuard(changed, locked)

  function handleFieldReview(action: 'accept' | 'reject' | 'mark_na' | 'confirm_legacy', key: EnrichableFieldKey) {
    if (!row || reviewLocked) return
    onReviewNotice?.('')
    void run(async () => {
      const result = await reviewBuildingFields(row, action, [key])
      const verb = { accept: '采纳', reject: '驳回', mark_na: '标记', confirm_legacy: '复核' }[action]
      onReviewNotice?.(result.count ? '已' + verb + ' ' + result.count + ' 项参数。' : '未更改任何参数，请核对最新建议。')
      try {
        if (onRefresh) await onRefresh()
        else await onSave(row.id)
      } catch {
        throw new Error('核验已完成，档案刷新失败。请刷新核对，无需重复操作。')
      }
    })
  }

  const provenance = row?.field_provenance ?? {}

  const renderFields = (entries: readonly (readonly [string, string])[]) =>
    entries.map(([key, label]) => {
      const entry = provenance[key]
      const isEnrichable = Object.hasOwn(ENRICHABLE_FIELD_META, key)
      const meta = isEnrichable ? ENRICHABLE_FIELD_META[key as EnrichableFieldKey] : undefined
      const currentVal = row?.[key]
      const primary = basic.some(([name]) => name === key)
      const isEmpty = currentVal === null || currentVal === undefined || String(currentVal).trim() === ''
      const canMarkNA = Boolean(row && !promote && meta?.canMarkNA && isEmpty && entry?.source_kind !== 'not_applicable')

      return (
        <div key={key} className={s.fieldBlock}>
          <label className={s.fieldLabel}>
            <span className={s.fieldLabelRow}>
              <span>{label}</span>
              <FieldSourceTag
                fieldKey={key}
                entry={entry}
                busy={reviewLocked}
                onReview={row && !promote ? handleFieldReview : undefined}
              />
              {canMarkNA && (
                <button
                  type="button"
                  className={s.microActionBtn}
                  disabled={reviewLocked}
                  onClick={e => {
                    e.preventDefault()
                    handleFieldReview('mark_na', key as EnrichableFieldKey)
                  }}
                >
                  无此项
                </button>
              )}
            </span>
            <input
              name={key}
              value={(primary ? profile : details)[key] ?? ''}
              onChange={event => {
                const next = event.target.value
                if (primary) setProfile(previous => ({ ...previous, [key]: next }))
                else setDetails(previous => ({ ...previous, [key]: next }))
                mark(primary ? 'basic' : 'location')
              }}
              type={numbers.has(key) ? 'number' : 'text'}
              maxLength={300}
              step={integers.has(key) ? 1 : 'any'}
              min={key === 'leasable_area' ? 0.01 : 0}
              max={numbers.has(key) && key !== 'leasable_area' ? integers.has(key) ? 100000 : 100000000 : undefined}
              placeholder={entry?.source_kind === 'not_applicable' ? '已确认无此项' : undefined}
            />
          </label>
          {row && !promote && isEnrichable && entry?.pending_value && (
            <PendingSuggestionBox
              fieldKey={key as EnrichableFieldKey}
              entry={entry}
              busy={reviewLocked}
              onReview={(action, fieldKey) => handleFieldReview(action, fieldKey)}
            />
          )}
        </div>
      )
    })

  return (
    <form
      ref={formRef}
      id={formId}
      noValidate
      className={s.form}
      hidden={segmented && activeSection === 'media'}
      onSubmit={e => {
        e.preventDefault()
        if (locked) return
        // Native form validation cannot focus a control in another (hidden) drawer tab.
        for (const field of Array.from(e.currentTarget.elements)) {
          if (!(field instanceof HTMLInputElement || field instanceof HTMLSelectElement) || !field.willValidate) continue
          const empty = field.required && !field.value.trim()
          if (field.validity.valid && !empty) continue
          const caption = field.labels?.[0]?.querySelector('span')
          const label = (caption?.querySelector('span') ?? caption)?.textContent?.trim() || field.name
          const message = field.validity.customError ? field.validationMessage
            : empty ? '请填写' + label : '请检查' + label + '的格式或取值范围'
          if (segmented) onSectionChange?.(field.closest('[data-section="location"]') ? 'location' : 'basic')
          setInvalid({ name: field.name, message })
          return
        }
        setInvalid(null)
        const form = new FormData(e.currentTarget)
        const body: Record<string, unknown> = {}
        form.forEach((v, key) => {
          if (key === 'quarterly_reporting_enabled') return
          const text = String(v).trim()
          body[key] = text && numbers.has(key) ? Number(text) : text || null
        })
        body.quarterly_reporting_enabled = reportingEnabled
        if (!reportingEnabled) body.assignee_id = null
        if (row) {
          Object.assign(body, { id: row.id, revision: row.revision })
          if (body.assignee_id) {
            if (!row.assignment_version) {
              setInvalid({ name: 'assignee_id', message: '负责人版本缺失，请刷新后重新核对。' })
              return
            }
            body.assignment_version = row.assignment_version
          }
        }
        if (!promote) {
          if (row) body.brochure_revision = row.brochure_revision
          body.former_names = cleanAliases(String(form.get('former_names') ?? ''), String(body.name ?? ''))
          if (!row) for (const [key] of [...basic, ...hardware, ...amenities]) body[key] ??= null
        }
        void run(async () => {
          if (blocked) throw new Error('请先核对本次修改的草稿和档案版本。')
          const revisions = await Promise.all(editing.map(item => item.prepare()))
          const result = await send(root + (promote ? '/pipeline' : ''), body, row && !promote ? 'PATCH' : 'POST')
          if (!result?.id || (row && !promote && result.id !== row.id)) throw new Error('未确认保存的楼宇，请刷新后核对。')
          await Promise.all(editing.map((item, index) => item.complete(revisions[index])))
          setAreas({ basic: false, location: false, coordinates: false })
          await onSave(result.id, result)
          onDirty(false)
          setChanged(false)
        })
      }}
    >
      {!row && <DraftPicker prefix={formDraft('buildingNew')} disabled={locked} label="继续新增楼宇"
        onSelect={async id => { await basicDraft.waitLocal(); switchDraft(id) }} />}
      {showBasic && <FormDraftPanel draft={basicDraft} />}
      {showLocation && row && !promote && <>
        <FormDraftPanel draft={pointDraft}><span>地址与坐标</span></FormDraftPanel>
        <FormDraftPanel draft={detailDraft} allowDialog={!pointDraft.showRecovery}><span>硬件与配套</span></FormDraftPanel>
      </>}
      {missingAssignee && <p className={s.warnBanner} role="alert">原负责人已不在可选名单，请重新选择。</p>}
      {!!stale.length && <div className={s.warnBanner} role="alert">
        楼宇档案在这份草稿之后有过更新，请核对草稿与当前档案再保存。
        <details><summary>查看已更新的档案</summary>
          <p>{row?.name} · {row?.submarket} · {row?.address} · {row?.location_lng}，{row?.location_lat}</p>
          {[...basic, ...hardware, ...amenities].map(([key, label]) =>
            <p key={key}>{label}　{String(row?.[key] ?? '—')}</p>)}
        </details>
        <button type="button" className={s.secondaryBtn} onClick={() => setVersions({ basic: base, location: base, coordinates: base })}>
          已核对，保留草稿内容
        </button>
      </div>}
      <fieldset disabled={busy || aiBusy} className={s.fieldset}>
        {invalid && <p role="alert" id={errorId} className={s.alertBanner}>{invalid.message}</p>}
        <div className={s.formSectionStack} hidden={!showBasic} onChange={() => mark('basic')}>
          {!promote && (
            <section className={s.formGroup}>
              <h3 className={s.groupHeading}>名称与别名</h3>
              <div className={s.fieldGrid2}>
                <label className={s.fieldLabel}>
                  <span>楼宇名称</span>
                  <input name="name" maxLength={160} required value={name} onChange={e => setName(e.target.value)} />
                </label>
                <label className={s.fieldLabel}>
                  <span>曾用名或简称</span>
                  <input
                    name="former_names"
                    placeholder="多个名称用顿号分隔"
                    value={aliases} onChange={e => setAliases(e.target.value)}
                  />
                </label>
              </div>
              {row && name.trim() && name.trim() !== row.name && <p role="status" className="mt-2 text-sm text-slate-600">
                保存后，原名称「{row.name}」将自动加入曾用名，已有别名会保留。
              </p>}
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
              <h3 className={s.groupHeading}>基础概况与体量</h3>
              <div className={s.fieldGrid2}>{renderFields(row ? profileFields : profileFields.slice(0, 3))}</div>
            </section>
          )}

          {!promote && row && (
            <section className={s.formGroup}>
              <h3 className={s.groupHeading}>开发商、业主与物业</h3>
              <div className={s.fieldGrid2}>{renderFields(managementFields)}</div>
            </section>
          )}
        </div>

        {!promote && (
          <div className={s.formSectionStack} data-section="location" hidden={!showLocation}>
            <section className={s.formGroup}>
              <h3 className={s.groupHeading}>地址与坐标</h3>
              <Coordinates row={row} value={points} visible={showLocation} disabled={busy || aiBusy} onBusyChange={setLocating}
                onChange={next => { setPoints(next); mark('coordinates') }} />
              {row && provenance.address?.pending_value && (
                <PendingSuggestionBox
                  fieldKey="address"
                  entry={provenance.address}
                  busy={reviewLocked}
                  onReview={(action, fieldKey) => handleFieldReview(action, fieldKey)}
                />
              )}
            </section>
            {row && (
              <>
                <section className={s.formGroup}>
                  <h3 className={s.groupHeading}>楼书硬件参数</h3>
                  <div className={s.fieldGrid2}>{renderFields(hardware)}</div>
                </section>
                <section className={s.formGroup}>
                  <h3 className={s.groupHeading}>交通、绿色认证与交付</h3>
                  <div className={s.fieldGrid2}>{renderFields(amenities)}</div>
                </section>
              </>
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
            <button className={s.primaryBtn} disabled={locked || blocked || (!!row && !promote && !changed)}>
              {busy ? '正在保存…' : promote ? '确认转正' : row ? '保存档案' : '保存并进入档案'}
            </button>
          </div>
        )}
      </fieldset>
    </form>
  )
}
