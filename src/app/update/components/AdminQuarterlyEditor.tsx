'use client'

import * as React from 'react'
import { AlertCircle, AlertTriangle, Building2, CheckCircle2, ChevronDown, ChevronRight, History, User } from 'lucide-react'
import { SubmarketSummaryDialog, useMarketReport } from './SubmarketSummaryDialog'
import { SubmarketSummaryBar } from './SubmarketSummaryBar'
import { AppHeader, Button, Dialog, LoadingState } from '@/src/components/ui'
import { supabase } from '@/src/services/supabaseClient'
import { useFormDraft } from '@/src/hooks/useFormDraft'
import { FormDraftPanel } from '@/src/components/drafts/FormDraftPanel'
import { formDraft } from '@/src/lib/drafts/registry'
import { activeEntries, isDraftObject } from '@/src/lib/drafts/form'
import { sendOverride, type OverrideRequest } from '@/src/lib/drafts/quarterly'
import { masterConfirmation, stockMasterColumns, type MasterSource } from '@/src/components/admin/quarterly-report/quarterlyMasterPatch'
import { useSystemConfig } from '@/src/lib/system-config/client'
import { quarterlyAnomalies } from '@/src/lib/system-config/defaults'
import { baselineComparator, baselineGrade } from '@/src/lib/buildings/baselineSort'
import { draftEntries } from '@/src/components/admin/submissionReliability'
import { exportUnifiedQuarterlyWorkbook } from '@/src/components/admin/quarterly-report/exportQuarterlyWorkbook'
import { QuarterlyExcelActions } from '@/src/components/admin/quarterly-report/QuarterlyExcelActions'
import { RestoreVersionDialog } from '@/src/components/admin/quarterly-report/RestoreVersionDialog'
import type { QuarterlyExportScope } from '@/src/components/admin/quarterly-report/workbook'
import { createUserNameResolver, type User as ReportUser } from '@/src/components/admin/quarterly-report/model'
import { readQuarterlyPages } from '../quarterlyReadPages'
import { BATCH_COLUMNS, restoreQuarterlyNotes } from '../quarterlyBatch'
import { buildQuarterlySubmissionPayload, getQuarterlyRowIssues, type QuarterlyDraftRow } from '../quarterlyDataEntry'
import { readSubmissionAreas } from '../readAssignedBuildings'
import { formatArea, resolveAdminArea, verifiedMasterAreas } from '../quarterlyArea'
import { quarterlyPresentation } from '../quarterlyPresentation'
import {
  MobileThreeQuarterComparison,
  THREE_QUARTER_COL_COUNT,
  ThreeQuarterCells,
  ThreeQuarterColumnHeaders,
  ThreeQuarterGroupHeaders,
  periodLabel,
  previousThreePeriods,
} from './ThreeQuarterComparison'
import { formatShanghaiDateTime } from '../quarterlyPeriodStatus'
import { isMasterAreaChanged } from '@/src/lib/quarterly/masterAreaError'
import { useDocumentTitle } from '@/src/hooks/useDocumentTitle'

const management = '/admin?section=submissions'
const tabs = { GradeA: '甲级', GradeB: '乙级', BP: '产业园' } as const
type Tab = keyof typeof tabs
const TAB_KEYS: readonly Tab[] = ['GradeA', 'GradeB', 'BP']

export function categoryForGrade(grade: unknown): Tab {
  const value = String(grade ?? '').trim().toUpperCase()
  return value.includes('BP') || value === 'BUSINESS PARK' ? 'BP' : value.startsWith('B') ? 'GradeB' : 'GradeA'
}

// Match report navigation without changing the server's historical submission categories.
function displayTab(grade: string): Tab {
  const group = baselineGrade(grade)
  return group === 'B' ? 'GradeB' : group === 'BP' ? 'BP' : categoryForGrade(grade)
}

export const draftFields = [...BATCH_COLUMNS, { field: 'qOwner', label: '业主' }, { field: 'qPropMan', label: '物业公司' }]
const masterFields = [...draftFields.slice(-2), { field: 'qMasterNotes', label: '主档备注' }]
const adminFields = [...draftFields, masterFields[2]]
export function formalDraft(row: Record<string, unknown>): QuarterlyDraftRow {
  const draft: QuarterlyDraftRow = restoreQuarterlyNotes(String(row.notes ?? ''))
  for (const [field, column] of Object.entries({
    qQuote: 'asking_rent',
    qProp: 'management_fee',
    qFace: 'face_rent',
    qFree: 'rent_free_period',
    qVacArea: 'vacant_area',
    qOwner: 'owner',
    qPropMan: 'property_management',
  })) {
    draft[field] = String(row[column] ?? '')
  }
  return draft
}

export function AdminScope({
  all = false,
  year,
  quarter,
  actorId,
  onImported,
  children,
}: {
  all?: boolean
  year?: number
  quarter?: number
  actorId?: string
  onImported?: (savedCount: number) => void
  children?: React.ReactNode
}) {
  const config = useSystemConfig()
  const [exporting, setExporting] = React.useState(false)
  const [exportError, setExportError] = React.useState('')
  const mounted = React.useRef(true)
  React.useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])

  async function handleExport(scope: QuarterlyExportScope = 'all') {
    if (!year || !quarter || exporting) return
    setExporting(true)
    setExportError('')
    try {
      await exportUnifiedQuarterlyWorkbook({
        period: { year, quarter },
        scope,
        config,
        isCurrent: () => mounted.current,
      })
    } catch (cause) {
      if (mounted.current) {
        setExportError(cause instanceof Error ? cause.message : '导出失败，请重试')
      }
    } finally {
      if (mounted.current) setExporting(false)
    }
  }

  return (
    <div className="border-t border-slate-200/90 bg-[#f8fafc]">
      <nav aria-label="填报范围" className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2 text-sm sm:px-5">
        <div className="inline-flex items-center rounded-[10px] border border-[#cfdbe8] bg-[#e9eff6] p-[3px]">
          <a
            href="/update?mode=mine"
            aria-current={!all ? 'page' : undefined}
            className={`inline-flex h-8 items-center gap-1.5 rounded-[7px] px-3 text-[13px] transition ${
              !all
                ? 'bg-white font-semibold text-[#003e7e] shadow-[0_1px_2px_rgba(15,23,42,0.08)] ring-1 ring-slate-900/5'
                : 'font-medium text-[#334155] hover:bg-white/75 hover:text-[#003e7e]'
            }`}
          >
            <User size={14} aria-hidden="true" className={!all ? 'text-[#003e7e]' : 'text-[#64748b]'} />
            我的楼宇
          </a>
          <a
            href="/update?mode=all"
            aria-current={all ? 'page' : undefined}
            className={`inline-flex h-8 items-center gap-1.5 rounded-[7px] px-3 text-[13px] transition ${
              all
                ? 'bg-white font-semibold text-[#003e7e] shadow-[0_1px_2px_rgba(15,23,42,0.08)] ring-1 ring-slate-900/5'
                : 'font-medium text-[#334155] hover:bg-white/75 hover:text-[#003e7e]'
            }`}
          >
            <Building2 size={14} aria-hidden="true" className={all ? 'text-[#003e7e]' : 'text-[#64748b]'} />
            全部楼宇
          </a>
        </div>
        {children ? (
          <>
            <span aria-hidden="true" className="hidden h-5 w-px bg-slate-200 sm:inline-block" />
            {children}
          </>
        ) : null}
        <div className="ml-auto flex flex-wrap items-center gap-2.5">
          {year && quarter ? (
            <>
              <QuarterlyExcelActions
                onExport={handleExport}
                exporting={exporting}
                openPeriod={{ year, quarter }}
                actorId={actorId}
                onImported={onImported}
              />
              <span aria-hidden="true" className="hidden h-4 w-px bg-slate-200 sm:inline-block" />
            </>
          ) : null}
          <a href={management} className="inline-flex items-center py-1 text-[13.5px] font-medium text-[#003e7e] hover:underline">
            进入填报管理 →
          </a>
        </div>
      </nav>
      {exportError ? (
        <p role="alert" className="border-t border-rose-200 bg-rose-50 px-3 py-1.5 text-xs text-rose-700 sm:px-5">
          导出失败：{exportError}
        </p>
      ) : null}
    </div>
  )
}

type Project = MasterSource & {
  sort_order?: number | null
  id: string
  name: string
  grade: string
  submarket: string
  total_area: number
  owner: string
  property_management: string
  notes?: string | null
  launch_year?: string | number | null
  launch_quarter?: string | null
}
type Formal = Record<string, unknown> & {
  id: string
  building_id?: string
  future_supply_id?: string
  total_area?: number | string | null
  created_at?: string
  actual_operator_name?: string | null
  user_name?: string | null
  submission_source?: string | null
}
type PriorMetric = Record<string, unknown> & {
  building_id: string
  record_year?: number | null
  record_quarter?: number | null
  is_draft?: boolean | null
  total_area?: number | string | null
  asking_rent?: number | string | null
  management_fee?: number | string | null
  face_rent?: number | string | null
  rent_free_period?: number | string | null
  net_effective_rent?: number | string | null
  vacant_area?: number | string | null
  vacancy_rate?: number | string | null
}
type Snapshot = { projects: { id: string; owners: string[] }[]; people: { id: string; name: string }[] }
type StatusKind = 'submitted' | 'draft' | 'untouched'

type Row = Project & {
  correctArea: boolean
  prior?: Formal
  priorMetric?: PriorMetric | null
  priorMetricsByPeriod: Record<string, PriorMetric | undefined>
  future: boolean
  tab: Tab
  key: string
  assigned: string
  assignedIds: string[]
  status: StatusKind
  baseline: QuarterlyDraftRow
  expected: string | null
  lastOperator: string
  lastSubmittedAt: string
  isAdminOverride: boolean
}

const STATUS_META: Record<StatusKind, { label: string; className: string }> = {
  submitted: { label: '已提交', className: 'bg-emerald-50 text-emerald-800 border-emerald-200' },
  draft: { label: '有草稿', className: 'bg-amber-50 text-amber-800 border-amber-200' },
  untouched: { label: '未填', className: 'bg-slate-100 text-slate-600 border-slate-200' },
}

const mobileQuery = '(max-width: 767px)'
function subscribeMobile(notify: () => void) {
  const media = typeof window !== 'undefined' ? window.matchMedia?.(mobileQuery) : undefined
  media?.addEventListener?.('change', notify)
  return () => media?.removeEventListener?.('change', notify)
}
const getIsMobile = () => (typeof window !== 'undefined' ? window.matchMedia?.(mobileQuery)?.matches ?? false : false)

function parseNum(value: unknown): number | null {
  if (value === null || value === undefined || String(value).trim() === '') return null
  const n = Number(value)
  return Number.isFinite(n) ? n : null
}

function vacancyRatioToPercent(value: unknown): number | null {
  const n = parseNum(value)
  if (n === null) return null
  return n <= 1 ? n * 100 : n
}

async function readScope(year: number, quarter: number): Promise<{ rows: Row[]; people: { id: string; name: string }[] }> {
  const lastYear = quarter === 1 ? year - 1 : year
  const lastQuarter = quarter === 1 ? 4 : quarter - 1
  const comparisonPeriods = previousThreePeriods(year, quarter)
  const lastPeriodKey = periodLabel(lastYear, lastQuarter)

  const [
    stockProjects,
    futureProjects,
    stockFormal,
    futureFormal,
    stockScope,
    futureScope,
    priorMetricsByQuarter,
    draftRowsResult,
    rawUsersResult,
    rawStockAssignments,
    rawFutureAssignments,
  ] = await Promise.all([
    readQuarterlyPages<Project>((from, to) =>
      supabase
        .from('buildings')
        .select(`id,name,grade,submarket,sort_order,total_area:leasable_area,owner,property_management,notes,${stockMasterColumns}`)
        .order('created_at', { referencedTable: 'brochures', ascending: false })
        .order('id', { referencedTable: 'brochures', ascending: false })
        .limit(1, { referencedTable: 'brochures' })
        .eq('is_active', true)
        .eq('project_type', 'stock')
        .eq('tracking_scope', 'tracked')
        .eq('quarterly_reporting_enabled', true)
        .order('id')
        .range(from, to),
    ),
    readQuarterlyPages<Project>((from, to) =>
      supabase
        .from('future_supplies')
        .select('id,name,grade,submarket,total_area,owner,property_management,notes,master_version,launch_year,launch_quarter')
        .not('is_entered_market', 'is', true)
        .eq('quarterly_reporting_enabled', true)
        .order('id')
        .range(from, to),
    ),
    readQuarterlyPages<Formal>((from, to) =>
      supabase
        .from('quarterly_submissions')
        .select('*')
        .eq('record_year', year)
        .eq('record_quarter', quarter)
        .order('created_at', { ascending: false })
        .order('id', { ascending: false })
        .range(from, to),
    ),
    readQuarterlyPages<Formal>((from, to) =>
      supabase
        .from('future_supply_submissions')
        .select('*')
        .eq('record_year', year)
        .eq('record_quarter', quarter)
        .order('created_at', { ascending: false })
        .order('id', { ascending: false })
        .range(from, to),
    ),
    supabase.rpc('project_assignment_snapshot_v1', { p_kind: 'stock', p_year: year, p_quarter: quarter }),
    supabase.rpc('project_assignment_snapshot_v1', { p_kind: 'future', p_year: year, p_quarter: quarter }),
    Promise.all(
      comparisonPeriods.map(p =>
        readQuarterlyPages<PriorMetric>((from, to) =>
          supabase
            .from('building_metrics')
            .select('building_id,record_year,record_quarter,is_draft,asking_rent,management_fee,face_rent,rent_free_period,net_effective_rent,vacancy_rate,vacant_area,total_area')
            .eq('record_year', p.year)
            .eq('record_quarter', p.quarter)
            .not('is_draft', 'is', true)
            .order('building_id')
            .range(from, to),
        ).catch(() => [] as PriorMetric[]),
      ),
    ),
    readQuarterlyPages<{ user_id: string; draft_data: unknown }>((from, to) =>
      supabase
        .from('update_drafts')
        .select('user_id,draft_data')
        .eq('record_year', year)
        .eq('record_quarter', quarter)
        .order('updated_at', { ascending: false })
        .order('id')
        .range(from, to),
    ).catch(() => [] as { user_id: string; draft_data: unknown }[]),
    readQuarterlyPages<ReportUser>((from, to) =>
      supabase
        .from('user_roles')
        .select('user_id,chinese_name,full_name,is_offboarded')
        .order('user_id')
        .range(from, to),
    ).catch(() => [] as ReportUser[]),
    readQuarterlyPages<{ building_id: string; user_id: string }>((from, to) =>
      supabase
        .from('building_assignments')
        .select('building_id,user_id')
        .neq('user_id', '')
        .order('id')
        .range(from, to),
    ).catch(() => [] as { building_id: string; user_id: string }[]),
    readQuarterlyPages<{ future_supply_id: string; user_id: string }>((from, to) =>
      supabase
        .from('future_supply_assignments')
        .select('future_supply_id,user_id')
        .eq('record_year', year)
        .eq('record_quarter', quarter)
        .order('id')
        .range(from, to),
    ).catch(() => [] as { future_supply_id: string; user_id: string }[]),
  ])

  if (stockScope.error || !stockScope.data || futureScope.error || !futureScope.data) {
    throw new Error('分配信息读取失败')
  }

  const stockSnap = stockScope.data as Snapshot
  const futureSnap = futureScope.data as Snapshot
  const userResolver = createUserNameResolver(rawUsersResult)
  const peopleMap = new Map<string, string>()
  for (const p of [...(stockSnap.people ?? []), ...(futureSnap.people ?? [])]) {
    if (p.id && p.name) peopleMap.set(p.id, p.name)
  }

  const offboardedStockMap = new Map<string, string[]>()
  for (const a of rawStockAssignments) {
    if (!a.building_id || !userResolver.isOffboarded(a.user_id)) continue
    const label = userResolver.resolve(a.user_id)
    const list = offboardedStockMap.get(a.building_id) ?? []
    if (label && !list.includes(label)) list.push(label)
    offboardedStockMap.set(a.building_id, list)
  }
  const offboardedFutureMap = new Map<string, string[]>()
  for (const a of rawFutureAssignments) {
    if (!a.future_supply_id || !userResolver.isOffboarded(a.user_id)) continue
    const label = userResolver.resolve(a.user_id)
    const list = offboardedFutureMap.get(a.future_supply_id) ?? []
    if (label && !list.includes(label)) list.push(label)
    offboardedFutureMap.set(a.future_supply_id, list)
  }

  const wantedPeriods = new Set(comparisonPeriods.map(p => p.label))
  const priorMetricsMap = new Map<string, Record<string, PriorMetric>>()
  for (const batch of priorMetricsByQuarter) {
    for (const m of batch) {
      if (!m.building_id || m.is_draft === true) continue
      const y = Number(m.record_year)
      const q = Number(m.record_quarter)
      const key = Number.isInteger(y) && Number.isInteger(q) ? periodLabel(y, q) : lastPeriodKey
      if (!wantedPeriods.has(key)) continue
      const entry = priorMetricsMap.get(m.building_id) ?? {}
      if (!entry[key]) entry[key] = m
      priorMetricsMap.set(m.building_id, entry)
    }
  }

  const draftSet = new Set<string>()
  for (const d of draftRowsResult) {
    for (const entry of draftEntries(d.draft_data)) {
      draftSet.add(`${entry.kind === 'future' ? 'future' : 'stock'}:${entry.id}`)
    }
  }

  const buildRows = (projects: Project[], formal: Formal[], snap: Snapshot, future: boolean): Row[] => {
    const ownersById = new Map<string, string[]>(snap.projects.map(a => [a.id, a.owners]))
    const offboardedById = future ? offboardedFutureMap : offboardedStockMap
    const last = new Map<string, Formal>()
    for (const r of [...formal].reverse()) {
      const pid = future ? r.future_supply_id : r.building_id
      if (pid) last.set(pid, r)
    }
    return projects.map(project => {
      const prior = last.get(project.id)
      const priorMetricsByPeriod = future ? {} : priorMetricsMap.get(project.id) ?? {}
      const priorMetric = future ? null : priorMetricsByPeriod[lastPeriodKey] ?? null
      const assignedIds = ownersById.get(project.id) ?? []
      const activeNames = assignedIds.map(id => peopleMap.get(id)).filter(Boolean)
      const offboardedNames = offboardedById.get(project.id) ?? []
      const assigned = activeNames.length
        ? activeNames.join('、')
        : offboardedNames.length
          ? offboardedNames.join('、')
          : '未分配'
      const key = (future ? 'future:' : 'stock:') + project.id
      const status: StatusKind = prior ? 'submitted' : draftSet.has(key) ? 'draft' : 'untouched'
      const { totalArea, correctArea } = resolveAdminArea(project.total_area, prior, priorMetric, future)
      const rawOperatorId = prior ? String(prior.actual_operator_id || prior.user_id || '') : ''
      const rawOperatorName = prior ? String(prior.actual_operator_name || prior.user_name || '') : ''
      return {
        ...project,
        prior,
        priorMetric,
        priorMetricsByPeriod,
        future,
        tab: displayTab(project.grade),
        key,
        assigned,
        assignedIds,
        status,
        // Quarterly notes may contain cell annotations. They are never a
        // default for the master or vice versa. Show the current master even
        // when a previous submission still carries a historical owner.
        baseline: {
          ...formalDraft(prior ?? {}),
          qOwner: String(project.owner ?? ''), qPropMan: String(project.property_management ?? ''),
          qMasterNotes: String(project.notes ?? ''),
        },
        expected: prior?.id ?? null,
        total_area: totalArea,
        correctArea,
        lastOperator: prior ? (userResolver.resolve(rawOperatorId, rawOperatorName) || rawOperatorName) : '',
        lastSubmittedAt: prior?.created_at ? String(prior.created_at) : '',
        isAdminOverride: prior?.submission_source === 'admin_override',
      }
    })
  }

  const rows = [
    ...buildRows(stockProjects, stockFormal, stockSnap, false),
    ...buildRows(futureProjects, futureFormal, futureSnap, true),
  ]
  const people = [...peopleMap.entries()]
    .map(([id, name]) => ({ id, name }))
    .sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'))
  return { rows, people }
}

// Only retain typed fields. The rest always comes from the latest formal row.
type FieldEdit = { original: string; value: string }
type RowEdits = Record<string, FieldEdit>

function sameField(field: string, a: string, b: string) {
  if (['qQuote', 'qProp', 'qFace', 'qFree', 'qVacArea'].includes(field) && a.trim() && b.trim()) {
    const normalize = field === 'qQuote' || field === 'qProp' ? Math.round : Number
    return normalize(Number(a)) === normalize(Number(b))
  }
  return a === b
}

function draftFor(row: Row, edits?: RowEdits): QuarterlyDraftRow {
  if (!edits) return row.baseline
  const draft = { ...row.baseline }
  for (const [field, edit] of Object.entries(edits)) draft[field] = edit.value
  return draft
}

interface Props {
  year: number
  quarter: number
  actorId: string
  target: string | null
  returnTo: string | null
  lag: boolean
}

export function AdminQuarterlyEditor({ year, quarter, actorId, target, returnTo, lag }: Props) {
  useDocumentTitle(`${year} Q${quarter} 全量填报`)
  const config = useSystemConfig()
  const orders = config.submarket_order
  const limits = config.anomaly_thresholds
  const isMobile = React.useSyncExternalStore(subscribeMobile, getIsMobile, () => false)

  const lastYear = quarter === 1 ? year - 1 : year
  const lastQuarter = quarter === 1 ? 4 : quarter - 1
  const comparisonPeriods = React.useMemo(() => previousThreePeriods(year, quarter), [year, quarter])
  const [showThreeQuarters, setShowThreeQuarters] = React.useState(false)
  const desktopScrollRef = React.useRef<HTMLDivElement>(null)
  const totalCols = showThreeQuarters ? 22 - 7 + THREE_QUARTER_COL_COUNT : 22

  const [rows, setRows] = React.useState<Row[]>()
  const [people, setPeople] = React.useState<{ id: string; name: string }[]>([])
  const [tab, setTab] = React.useState<Tab>('GradeA')
  const [query, setQuery] = React.useState('')
  const [summaryOpen, setSummaryOpen] = React.useState(false)
  const [submarketFilter, setSubmarketFilter] = React.useState('')
  const [ownerFilter, setOwnerFilter] = React.useState('')
  const [statusFilter, setStatusFilter] = React.useState('')
  const [anomalyOnly, setAnomalyOnly] = React.useState(false)
  const [expandedMetaKey, setExpandedMetaKey] = React.useState<string | null>(null)
  const [historyRow, setHistoryRow] = React.useState<Row | null>(null)
  const periodObj = React.useMemo(() => ({ year, quarter }), [year, quarter])
  const [editedOnly, setEditedOnly] = React.useState(false)
  const [edits, setEdits] = React.useState<Record<string, RowEdits>>({})
  const [corrections, setCorrections] = React.useState(() => new Set<string>())
  const [refreshing, setRefreshing] = React.useState(false)
  const [refreshFailed, setRefreshFailed] = React.useState(false)
  const [confirm, setConfirm] = React.useState(false)
  const [reason, setReason] = React.useState('')
  const [busy, setBusy] = React.useState(false)
  const [error, setError] = React.useState('')
  const [saved, setSaved] = React.useState(0)
  const [reload, setReload] = React.useState(0)
  const pending = React.useRef<Map<string, { body: string; key: string }>>(new Map())

  const [request, setRequest] = React.useState<OverrideRequest | null>(null)
  const [completed, setCompleted] = React.useState<string[]>([])
  const stateFor = (done: string[], attempt: OverrideRequest | null) => ({
    edits: Object.fromEntries(Object.entries(edits).filter(([key]) => !done.includes(key))),
    corrections: [...corrections].filter(key => !done.includes(key)),
    reason, request: attempt, completed: done,
  })
  const protectedDraft = useFormDraft({
    form: formDraft('adminQuarter', year, 'Q' + quarter, target ? 'target' : 'all', target || 'scope'),
    enabled: !!actorId && !!rows, dirty: !!Object.keys(edits).length || !!corrections.size || !!reason,
    value: busy ? undefined : stateFor(completed, request),
    onRecover: data => {
      if ((data.reason != null && typeof data.reason !== 'string')
        || [data.corrections, data.completed].some(list => list != null &&
          (!Array.isArray(list) || !list.every(key => typeof key === 'string')))
        || (data.request && (typeof data.request.id !== 'string' || typeof data.request.body !== 'string'
          || typeof data.request.tab !== 'string' || !/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(data.request.id)))
        || (data.edits != null && !isDraftObject(data.edits))) throw new Error('无法载入这份代改草稿。')
      const restored: Record<string, RowEdits> = {}
      for (const [key, fields] of Object.entries(activeEntries(data.edits))) {
        if (!isDraftObject(fields) || ['constructor', 'prototype', '__proto__'].includes(key)
          || Object.values(activeEntries(fields)).some(edit => typeof edit.value !== 'string'
            || typeof edit.original !== 'string')) throw new Error('无法载入这份代改草稿。')
        const row = rows?.find(item => item.key === key)
        const remaining = Object.entries(activeEntries(fields)).filter(([field, edit]) =>
          !row || !sameField(field, edit.value, String(row.baseline[field] ?? '')))
        if (remaining.length) restored[key] = Object.fromEntries(remaining)
      }
      setEdits(restored)
      setCorrections(new Set(data.corrections ?? []))
      setReason(data.reason ?? '')
      setRequest(data.request ?? null)
      if (data.request) pending.current.set(data.request.tab, { body: data.request.body, key: data.request.id })
      setCompleted(data.completed ?? [])
      setEditedOnly(true)
      setConfirm(false)
    },
  })

  function refresh() {
    setConfirm(false)
    setRefreshing(true)
    setRefreshFailed(false)
    setReload(n => n + 1)
  }

  const back =
    returnTo?.startsWith('/admin?') && new URLSearchParams(returnTo.slice(7)).get('section') === 'submissions'
      ? returnTo
      : management

  React.useEffect(() => {
    let alive = true
    readScope(year, quarter)
      .then(({ rows: loadedRows, people: loadedPeople }) => {
        if (!alive) return
        const focused = target ? loadedRows.find(r => r.id === target) : undefined
        if (target && !focused) setError('当前季度找不到该在跟项目，请核对分配范围。')
        if (!reload) {
          setTab(focused?.tab ?? loadedRows.find(r => r.tab === 'GradeA')?.tab ?? loadedRows[0]?.tab ?? 'GradeA')
        }
        const latest = new Map(loadedRows.map(r => [r.key, r]))
        setCorrections(prev => new Set([...prev].filter(key => !latest.has(key) || latest.get(key)?.correctArea)))
        setEdits(prev => {
          const next = { ...prev }
          for (const [key, fields] of Object.entries(prev)) {
            const row = latest.get(key)
            if (!row) continue
            const remaining = Object.entries(fields).filter(([field, edit]) =>
              !sameField(field, edit.value, String(row.baseline[field] ?? '')))
            if (remaining.length) next[key] = Object.fromEntries(remaining)
            else delete next[key]
          }
          return next
        })
        setRefreshing(false)
        setRows(loadedRows)
        setPeople(loadedPeople)
      })
      .catch(() => {
        if (!alive) return
        setRefreshing(false)
        setRefreshFailed(true)
        setError('无法读取最新主档和提交记录，未提交的修改已保留。')
      })
    return () => { alive = false }
  }, [year, quarter, target, reload])

  React.useEffect(() => {
    if (!target || !rows) return
    const item = document.getElementById('project-' + target)
    item?.scrollIntoView?.({ block: 'center', inline: 'nearest' })
  }, [rows, target, tab])

  const modified = React.useMemo(() => new Set([...Object.keys(edits), ...corrections]), [edits, corrections])
  const dirty = modified.size
  React.useEffect(() => {
    if (!dirty) return
    const guard = (e: BeforeUnloadEvent) => {
      e.preventDefault()
      e.returnValue = ''
    }
    window.addEventListener('beforeunload', guard)
    return () => window.removeEventListener('beforeunload', guard)
  }, [dirty])

  const evaluateRow = React.useCallback(
    (r: Row) => {
      const draft = draftFor(r, edits[r.key])
      const presentation = quarterlyPresentation(draft, r.total_area, r.priorMetric, r.future)
      const issues = getQuarterlyRowIssues(draft, r.total_area)
      const hardErrors = issues.filter(i => i.severity === 'error')

      const currFace = parseNum(draft.qFace)
      const currFree = parseNum(draft.qFree)
      const currNet = currFace !== null && currFace >= 0 && currFree !== null && currFree >= 0 && currFree <= 36
        ? (currFace * (36 - currFree)) / 36
        : null
      const currVacArea = parseNum(draft.qVacArea)
      const currVacPct =
        currVacArea !== null && currVacArea >= 0 && r.total_area > 0 && currVacArea <= r.total_area
          ? (currVacArea / r.total_area) * 100
          : null

      const prevNet = r.future ? null : parseNum(r.priorMetric?.net_effective_rent)
      const prevVacPct = r.future ? null : vacancyRatioToPercent(r.priorMetric?.vacancy_rate)
      const rentPctDelta = currNet !== null && prevNet !== null && prevNet > 0 ? ((currNet - prevNet) / prevNet) * 100 : null
      const vacPpDelta = currVacPct !== null && prevVacPct !== null ? currVacPct - prevVacPct : null

      const anomalies = r.future
        ? { rent: false, vacancy: false }
        : quarterlyAnomalies(rentPctDelta, vacPpDelta, limits)
      const anomalyLabels: string[] = []
      if (anomalies.rent && rentPctDelta !== null) {
        anomalyLabels.push(`租金环比 ${rentPctDelta > 0 ? '+' : ''}${rentPctDelta.toFixed(1)}%`)
      }
      if (anomalies.vacancy && vacPpDelta !== null) {
        anomalyLabels.push(`空置率变化 ${vacPpDelta > 0 ? '+' : ''}${vacPpDelta.toFixed(1)} pp`)
      }

      const vacPpText =
        vacPpDelta === null
          ? '—'
          : `${vacPpDelta > 0 ? '+' : ''}${Math.abs(vacPpDelta) < 0.05 ? '0.0' : vacPpDelta.toFixed(1)} pp`

      return {
        draft,
        presentation,
        hardErrors,
        anomalyLabels,
        hasError: hardErrors.length > 0,
        hasWarning: anomalyLabels.length > 0,
        hasAnomaly: hardErrors.length > 0 || anomalyLabels.length > 0,
        rentPctDelta,
        vacPpDelta,
        vacPpText,
      }
    },
    [edits, limits],
  )

  const tabRows = React.useMemo(() => {
    const comparator = baselineComparator(orders)
    const list = (rows ?? []).filter(r => r.tab === tab)
    const stock = list.filter(r => !r.future).sort(comparator)
    const future = list.filter(r => r.future).sort(comparator)
    // User requirement: future supply stays mixed in GradeA/GradeB/BP, placed at the bottom of each tab
    return [...stock, ...future]
  }, [rows, tab, orders])

  const submarkets = React.useMemo(
    () => [...new Set(tabRows.map(r => r.submarket?.trim() || '未分类'))],
    [tabRows],
  )

  const tabMetrics = React.useMemo(() => {
    const map: Record<Tab, { total: number; edited: number; submitted: number }> = {
      GradeA: { total: 0, edited: 0, submitted: 0 },
      GradeB: { total: 0, edited: 0, submitted: 0 },
      BP: { total: 0, edited: 0, submitted: 0 },
    }
    for (const r of rows ?? []) {
      map[r.tab].total++
      if (modified.has(r.key)) map[r.tab].edited++
      if (r.status === 'submitted') map[r.tab].submitted++
    }
    return map
  }, [rows, modified])

  const evaluatedTabRows = React.useMemo(
    () => tabRows.map(row => ({ row, evalInfo: evaluateRow(row) })),
    [tabRows, evaluateRow],
  )

  const tabAnomalyCount = React.useMemo(
    () => evaluatedTabRows.filter(item => item.evalInfo.hasAnomaly).length,
    [evaluatedTabRows],
  )

  const visible = React.useMemo(() => {
    const q = query.trim().toLowerCase()
    return evaluatedTabRows.filter(({ row, evalInfo }) => {
      if (q && ![row.name, row.submarket, row.assigned, row.owner, row.property_management].join(' ').toLowerCase().includes(q)) {
        return false
      }
      if (submarketFilter && (row.submarket?.trim() || '未分类') !== submarketFilter) return false
      if (ownerFilter) {
        if (ownerFilter === 'none') {
          if (row.assignedIds.length > 0) return false
        } else if (!row.assignedIds.includes(ownerFilter)) {
          return false
        }
      }
      if (statusFilter && row.status !== statusFilter) return false
      if (anomalyOnly && !evalInfo.hasAnomaly) return false
      if (editedOnly && !modified.has(row.key)) return false
      return true
    })
  }, [evaluatedTabRows, query, submarketFilter, ownerFilter, statusFilter, anomalyOnly, editedOnly, modified])

  const visibleStock = visible.filter(item => !item.row.future)
  const visibleFuture = visible.filter(item => item.row.future)

  const changed = React.useMemo(() => (rows ?? []).filter(r => modified.has(r.key)), [rows, modified])
  const unavailable = React.useMemo(() => {
    const inScope = new Set(changed.map(row => row.key))
    return [...modified].filter(key => !inScope.has(key))
  }, [changed, modified])
  const [deferredScope, setDeferredScope] = React.useState('')
  const deferred = unavailable.length > 0 && JSON.stringify(unavailable) === deferredScope
  const conflicts = changed.flatMap(row => adminFields.flatMap(({ field, label }) => {
    const edit = edits[row.key]?.[field]
    const latest = String(row.baseline[field] ?? '')
    return edit && !sameField(field, edit.original, latest) ? [{ row, field, label, latest, edit }] : []
  }))
  const conflictedStock = new Set(conflicts.filter(({ row }) => !row.future).map(({ row }) => row.key))
  const hasFilters = Boolean(query.trim() || submarketFilter || ownerFilter || statusFilter || anomalyOnly || editedOnly)
  const resetFilters = () => {
    setQuery('')
    setSubmarketFilter('')
    setOwnerFilter('')
    setStatusFilter('')
    setAnomalyOnly(false)
    setEditedOnly(false)
  }

  const label = '仅提交已修改的 ' + (deferred ? changed.length : dirty) + ' 栋'
  const payload = (draft: QuarterlyDraftRow, totalArea: number) =>
    buildQuarterlySubmissionPayload(draft, { userId: null, userName: '', year, quarter, totalArea })

  function masterPatch(r: Row) {
    const changes = edits[r.key]
    return masterConfirmation(r, r.future, {
      ...(changes?.qOwner && { owner: changes.qOwner.value.trim() || null }),
      ...(changes?.qPropMan && { property_management: changes.qPropMan.value.trim() || null }),
    })
  }

  function patch(r: Row) {
    const edited = payload(draftFor(r, edits[r.key]), r.total_area)
    const areaOnly = r.correctArea && !edits[r.key]
    const original = payload(r.baseline, r.correctArea ? 0 : r.total_area)
    // Compare with the stored submission before applying project defaults.
    // Preserve existing rent and vacancy on unrelated note-only changes.
    const fields = Object.entries(edited).filter(([field, value]) => {
      if (['user_id', 'user_name', 'record_year', 'record_quarter', 'owner', 'property_management'].includes(field)) return false
      // The baseline already uses the master. Persist the new denominator
      // and its rate together, even when vacant area was left untouched.
      if (r.correctArea && (field === 'total_area' || field === 'vacancy_rate')) return true
      if (areaOnly) return false
      if (!r.prior || value !== original[field as keyof typeof original]) return true
      if (value == null) return false
      if (field === 'total_area') return Number(r.prior.total_area) !== value
      if (field === 'vacancy_rate' && !(Number(r.prior.total_area) > 0)) return true
      return r.prior[field] == null && ['vacancy_rate', 'net_effective_rent'].includes(field)
    })
    const changes = edits[r.key]
    const before = {
      ...(changes?.qOwner && { owner: changes.qOwner.original }),
      ...(changes?.qPropMan && { property_management: changes.qPropMan.original }),
      ...(changes?.qMasterNotes && { notes: changes.qMasterNotes.original }),
    }
    const master = Object.keys(before).length
      ? { before, ...(changes?.qMasterNotes && { notes: changes.qMasterNotes.value }) } : undefined
    // A master-only annotation must leave the original serialized quarterly
    // annotation untouched, including cell notes unknown to this UI.
    if (changes?.qMasterNotes && !fields.length) fields.push(['notes', r.prior?.notes == null ? null : String(r.prior.notes)])
    return { ...Object.fromEntries(fields), ...masterPatch(r).fields, ...(master && { master }), [r.future ? 'future_supply_id' : 'building_id']: r.id, expected_id: r.expected }
  }

  const market = rows && !refreshing && !refreshFailed ? submarketFilter : ''
  const report = useMarketReport(year, quarter, config, JSON.stringify([actorId, year, quarter, reload]), market, summaryOpen)
  const summaryPatches = (scope?: Set<string>) => changed.filter(r =>
    !r.future && !conflictedStock.has(r.key) && (!scope || scope.has(r.id))
  ).map(r => {
    if (evaluateRow(r).hasError) throw new Error('请先修正填报错误后再预览。')
    return { id: r.id, expected: r.expected, fields: patch(r) }
  })
  const summaryBar = market && <SubmarketSummaryBar report={report} name={market} tab={tab}
    config={config} getPatches={summaryPatches} conflicts={changed.filter(r => conflictedStock.has(r.key)).map(r => r.id)} />

  function edit(r: Row, field: string, value: string) {
    if (busy) return
    setSaved(0)
    setCompleted(prev => prev.filter(key => key !== r.key))
    setError('')
    setEdits(prev => {
      const original = String(r.baseline[field] ?? '')
      const fields = { ...prev[r.key] }
      if (sameField(field, value, original)) delete fields[field]
      else fields[field] = { original, value }
      const next = { ...prev, [r.key]: fields }
      if (!Object.keys(fields).length) delete next[r.key]
      return next
    })
  }

  function areaCorrection(r: Row) {
    if (!r.correctArea) return null
    const selected = corrections.has(r.key)
    const fieldsEdited = Boolean(edits[r.key])
    return (
      <div className="mt-1 text-[13px] leading-5 tabular-nums text-amber-900">
        <p>原提交 {formatArea(r.prior?.total_area)} ㎡，空置率按主档 {formatArea(r.total_area)} ㎡ 计算。</p>
        {!fieldsEdited && (
          <button type="button" disabled={busy} aria-pressed={selected}
            className="min-h-11 font-semibold text-[#003e7e] hover:underline"
            onClick={() => {
              setSaved(0)
              setError('')
              setCompleted(prev => prev.filter(key => key !== r.key))
              setCorrections(prev => {
                const next = new Set(prev)
                if (selected) next.delete(r.key)
                else next.add(r.key)
                return next
              })
            }}>
            {selected ? '取消面积纠正' : '仅纠正面积'}
          </button>
        )}
      </div>
    )
  }

  function handleCellKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.key !== 'Enter' || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return
    const inputs = Array.from(document.querySelectorAll<HTMLInputElement>('[data-admin-entry-cell]'))
    const idx = inputs.indexOf(event.currentTarget)
    const next = idx >= 0 ? inputs[idx + 1] : undefined
    if (next) {
      event.preventDefault()
      next.focus()
      next.select()
    }
  }

  async function review() {
    if (!changed.length || (changed.length !== dirty && !deferred)) {
      setError('部分已改楼宇已不在当前范围内，修改已保留，请核对填报范围。')
      return
    }
    const errors = changed.flatMap(row => evaluateRow(row).hardErrors.map(issue => ({ row, issue })))
    if (errors.length) {
      if (!errors.every(({ row, issue }) => !row.future && issue.code === 'vacant_area_exceeds_total')) {
        setError(errors[0].row.name + ' · ' + errors[0].issue.message)
        return
      }
      setBusy(true)
      try {
        const latest = await readSubmissionAreas(errors.map(({ row }) => row.id))
        const affected = errors.map(({ row }) => row)
        const areas = verifiedMasterAreas(affected, latest)
        const updated = affected.map(row => {
          const { totalArea, correctArea } = resolveAdminArea(areas.get(row.id), row.prior, row.priorMetric ?? null, false)
          return { ...row, total_area: totalArea, correctArea }
        })
        const replacements = new Map(updated.map(r => [r.key, r]))
        setRows(prev => prev?.map(row => replacements.get(row.key) ?? row))
        setCorrections(prev => new Set([...prev].filter(key => replacements.get(key)?.correctArea !== false)))
        for (const row of updated) {
          const issue = evaluateRow(row).hardErrors[0]
          if (issue) {
            setError(row.name + ' · ' + issue.message)
            return
          }
        }
        if (updated.some(row => !row.correctArea && !edits[row.key])) {
          setError('最新主档面积与原提交一致，已取消对应的面积纠正。请核对其余修改。')
          return
        }
      } catch {
        setError('无法核实最新主档面积，修改已保留，请重试。')
        return
      } finally {
        setBusy(false)
      }
    }
    setError('')
    setConfirm(true)
  }

  async function submit() {
    if (!changed.length || (unavailable.length && !deferred) || busy) return
    setBusy(true)
    setError('')
    const succeededKeys = new Set<string>()
    let activeTab: Tab | undefined
    try {
      // Group changed rows by tab so cross-tab edits obey the RPC's per-tab check cleanly.
      const tabsToSubmit = TAB_KEYS.filter(t => changed.some(r => categoryForGrade(r.grade) === t))
      for (const targetTab of tabsToSubmit) {
        activeTab = targetTab
        const subset = changed.filter(r => categoryForGrade(r.grade) === targetTab)
        const regularRows = subset.filter(r => !r.future).map(patch)
        const futureRows = subset.filter(r => r.future).map(patch)
        const args = {
          p_regular_rows: regularRows,
          p_future_rows: futureRows,
          p_year: year,
          p_quarter: quarter,
          p_tab: targetTab,
          p_reason: reason.trim() || null,
        }
        const body = JSON.stringify(args)
        const existing = pending.current.get(targetTab)
        const requestId = existing?.body === body ? existing.key : crypto.randomUUID()
        pending.current.set(targetTab, { body, key: requestId })
        const final = !unavailable.length && targetTab === tabsToSubmit.at(-1)
        const attempt = { id: requestId, tab: targetTab, body, final }
        setRequest(attempt)
        const revision = protectedDraft.cloud.identity
          ? await protectedDraft.prepare(stateFor([...completed, ...succeededKeys], attempt)) : null
        const receipt = await sendOverride(args, requestId, actorId, revision, final)
        if (receipt.regular_count !== regularRows.length || receipt.future_count !== futureRows.length) {
          throw new Error('提交数量未确认，请核对后重试。')
        }
        pending.current.delete(targetTab)
        setRequest(null)
        subset.forEach(r => succeededKeys.add(r.key))
        if (final) {
          await protectedDraft.complete(revision, true)
          setCompleted([])
        } else {
          const keys = [...completed, ...succeededKeys]
          setCompleted(keys)
          // Acknowledged categories are committed independently. A slow
          // recovery queue may not prevent the next real business request.
          void protectedDraft.capture(stateFor(keys, null)).catch(() => undefined)
        }
      }
      if (!unavailable.length) setReason('')
    } catch (cause) {
      if (isMasterAreaChanged(cause) || (cause instanceof Error && isMasterAreaChanged(cause.cause))) {
        if (activeTab) pending.current.delete(activeTab)
        setRequest(null)
        setError('主档面积已变化，已保留未提交的修改。请核对最新面积和重算的空置率后再次确认。')
        if (!succeededKeys.size) refresh()
      } else {
        setError(cause instanceof Error ? cause.message : '未确认提交结果，请重试。')
      }
    } finally {
      // A later tab may fail after earlier tabs have already committed.
      if (succeededKeys.size) {
        setSaved(succeededKeys.size)
        setEdits(prev => Object.fromEntries(Object.entries(prev).filter(([key]) => !succeededKeys.has(key))))
        setCorrections(prev => new Set([...prev].filter(key => !succeededKeys.has(key))))
        refresh()
      }
      setBusy(false)
    }
  }

  const renderDesktopRow = (item: { row: Row; evalInfo: ReturnType<typeof evaluateRow> }, idx: number) => {
    const { row: r, evalInfo } = item
    const { draft, presentation, hardErrors, anomalyLabels, hasError, hasWarning, rentPctDelta, vacPpDelta, vacPpText } = evalInfo
    const isModified = modified.has(r.key)
    const isFocused = target === r.id
    const statusBadge = STATUS_META[r.status]
    const issueFor = (field: string) => hardErrors.find(i => i.field === field)?.message

    const rowBg = isFocused
      ? 'bg-amber-50/90'
      : isModified
        ? 'bg-sky-50/75'
        : r.future
          ? 'bg-amber-50/30 hover:bg-amber-50/55'
          : 'bg-white hover:bg-slate-50/80'

    const stickyBg = isFocused
      ? 'bg-amber-50'
      : isModified
        ? 'bg-sky-50'
        : r.future
          ? 'bg-[#fffaf0]'
          : 'bg-white'

    const deltaTone = (val: number | null) =>
      val === null || Math.abs(val) < 0.05 ? 'text-slate-500' : val > 0 ? 'text-[#b4232c] font-semibold' : 'text-[#003e7e] font-semibold'

    const isMetaOpen = expandedMetaKey === r.key
    const isOwnerOrPropEdited = Boolean(
      edits[r.key]
      && ((draft.qOwner ?? '') !== (r.baseline.qOwner ?? '') || (draft.qPropMan ?? '') !== (r.baseline.qPropMan ?? '') || !!edits[r.key]?.qMasterNotes),
    )
    const ownerText = String(draft.qOwner ?? '').trim()
    const propText = String(draft.qPropMan ?? '').trim()
    const metaTooltip = [
      ownerText ? `业主：${ownerText}` : '',
      propText ? `物业：${propText}` : '',
    ].filter(Boolean).join(' ｜ ') || '点击编辑业主与物业公司'

    return (
      <React.Fragment key={r.key}>
        <tr
          id={'project-' + r.id}
          className={`border-b border-slate-200 transition-colors ${rowBg} ${isFocused ? 'ring-2 ring-inset ring-amber-500' : ''}`}
        >
          <td className="px-2 py-1.5 text-center text-xs tabular-nums text-slate-400">{idx + 1}</td>
          <td className={`sticky left-0 z-10 min-w-[248px] max-w-[300px] border-r border-slate-200 px-2.5 py-1.5 align-middle ${stickyBg}`}>
            <div className="flex items-center justify-between gap-1.5">
              <div className="flex min-w-0 items-center gap-1.5">
                <strong className="truncate text-[13.5px] font-semibold text-[#0f2947]" title={r.name}>
                  {r.name}
                </strong>
                {r.future ? (
                  <span className="inline-flex shrink-0 rounded bg-amber-100 px-1.5 py-0.5 text-xs font-semibold text-amber-900">
                    未来供应
                  </span>
                ) : null}
                {isModified ? (
                  <span className="inline-flex shrink-0 rounded bg-[#003e7e] px-1.5 py-0.5 text-xs font-medium text-white">
                    已改
                  </span>
                ) : null}
              </div>
              <span className={`inline-flex shrink-0 rounded border px-1.5 py-0 text-xs font-medium ${statusBadge.className}`}>
                {statusBadge.label}
              </span>
            </div>
            <div className="mt-0.5 flex items-center justify-between gap-2 text-xs text-slate-500">
              <span className="truncate" title={`${r.submarket || '未分类'} · ${r.assigned}`}>
                {r.submarket || '未分类'} · {r.assigned}
              </span>
              <button
                type="button"
                aria-expanded={isMetaOpen}
                aria-label={`${r.name} 业主与物业`}
                title={metaTooltip}
                onClick={() => setExpandedMetaKey(prev => (prev === r.key ? null : r.key))}
                className={`inline-flex shrink-0 items-center gap-0.5 rounded px-1.5 py-0.5 text-xs font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#003e7e]/30 ${
                  isMetaOpen
                    ? 'bg-[#e8f1fb] text-[#003e7e]'
                    : isOwnerOrPropEdited
                      ? 'bg-sky-50 text-[#003e7e]'
                      : 'text-[#4a6482] hover:bg-slate-100 hover:text-[#003e7e]'
                }`}
              >
                <span>业主/物业</span>
                <ChevronDown size={12} aria-hidden="true" className={`transition-transform duration-150 ${isMetaOpen ? 'rotate-180' : ''}`} />
              </button>
            </div>
            {areaCorrection(r)}
            {hasError ? (
              <p className="mt-1 flex items-center gap-1 text-xs font-medium text-rose-700">
                <AlertCircle size={12} className="shrink-0" aria-hidden="true" />
                {hardErrors.map(e => e.message).join('；')}
              </p>
            ) : null}
            {hasWarning ? (
              <p className="mt-1 flex items-center gap-1 text-xs font-medium text-amber-800">
                <AlertTriangle size={12} className="shrink-0" aria-hidden="true" />
                {anomalyLabels.join(' · ')}
              </p>
            ) : null}
          </td>
          <td className="border-r border-slate-200 px-2 py-1.5 text-right tabular-nums text-slate-700">
            {r.total_area > 0 ? formatArea(r.total_area) : '—'}
          </td>

          {/* Previous quarter 7 columns or 3-quarter 24 columns */}
          {showThreeQuarters ? (
            <ThreeQuarterCells periods={comparisonPeriods} metricsByPeriod={r.priorMetricsByPeriod} isFuture={r.future} />
          ) : (
            <>
              <td className="bg-slate-50/70 px-2 py-1.5 text-right tabular-nums text-slate-500">{presentation.historical.asking_rent}</td>
              <td className="bg-slate-50/70 px-2 py-1.5 text-right tabular-nums text-slate-500">{presentation.historical.management_fee}</td>
              <td className="bg-slate-50/70 px-2 py-1.5 text-right tabular-nums text-slate-500">{presentation.historical.face_rent}</td>
              <td className="bg-slate-50/70 px-2 py-1.5 text-right tabular-nums text-slate-500">{presentation.historical.rent_free_period}</td>
              <td className="bg-slate-50/70 px-2 py-1.5 text-right font-medium tabular-nums text-slate-600">{presentation.historical.net_effective_rent}</td>
              <td className="bg-slate-50/70 px-2 py-1.5 text-right tabular-nums text-slate-500">{presentation.historical.vacant_area}</td>
              <td className="border-r border-slate-200 bg-slate-50/70 px-2 py-1.5 text-right font-medium tabular-nums text-slate-600">
                {presentation.historical.vacancy_rate}
              </td>
            </>
          )}

          {/* Current quarter 5 editable numeric fields */}
          {BATCH_COLUMNS.slice(0, 5).map(({ field, label: fieldLabel }) => {
            const fieldErr = issueFor(field)
            return (
              <td key={field} className="px-1 py-1">
                <input
                  aria-label={r.name + ' ' + fieldLabel}
                  data-admin-entry-cell=""
                  type="number"
                  step="any"
                  value={draft[field] ?? ''}
                  title={fieldErr}
                  aria-invalid={Boolean(fieldErr)}
                  onKeyDown={handleCellKeyDown}
                  onChange={e => edit(r, field, e.target.value)}
                  className={`block h-8 w-[86px] rounded border px-1.5 text-right text-[13px] tabular-nums outline-none transition focus:border-[#003e7e] focus:ring-1 focus:ring-[#003e7e]/20 ${
                    fieldErr ? 'border-rose-400 bg-rose-50/60 text-rose-900' : 'border-slate-300 bg-white text-slate-900'
                  }`}
                />
              </td>
            )
          })}

          {/* Live derived metrics & QoQ deltas */}
          <td className="border-l border-slate-200 bg-[#f6f9fc] px-2 py-1.5 text-right font-semibold tabular-nums text-[#0b3a6e]">
            {presentation.current.net}
          </td>
          <td className={`bg-[#f6f9fc] px-2 py-1.5 text-right tabular-nums ${deltaTone(rentPctDelta)}`}>
            {presentation.current.rentDelta}
          </td>
          <td className="bg-[#f6f9fc] px-2 py-1.5 text-right tabular-nums text-slate-700">
            {presentation.current.areaDelta}
          </td>
          <td className="bg-[#f6f9fc] px-2 py-1.5 text-right font-semibold tabular-nums text-[#003e7e]">
            {presentation.current.vacancy}
          </td>
          <td className={`border-r border-slate-200 bg-[#f6f9fc] px-2 py-1.5 text-right tabular-nums ${deltaTone(vacPpDelta)}`}>
            {vacPpText}
          </td>

          {/* Remark & latest submission attribution */}
          <td className="px-1.5 py-1">
            <input
              aria-label={r.name + ' 备注'}
              data-admin-entry-cell=""
              type="text"
              value={draft.qRemark ?? ''}
              onKeyDown={handleCellKeyDown}
              onChange={e => edit(r, 'qRemark', e.target.value)}
              className="block h-8 w-[160px] rounded border border-slate-300 bg-white px-2 text-[13px] text-slate-800 outline-none focus:border-[#003e7e] focus:ring-1 focus:ring-[#003e7e]/20"
            />
          </td>
          <td className="min-w-[164px] px-2 py-1.5 text-xs text-slate-600">
            {r.lastOperator || r.lastSubmittedAt ? (
              <div className="space-y-0.5">
                <div className="flex flex-wrap items-center gap-1 font-medium text-slate-800">
                  <span>{r.lastOperator || '—'}</span>
                  {r.isAdminOverride ? (
                    <span className="rounded bg-blue-50 px-1 py-0 text-xs text-[#003e7e]">代改</span>
                  ) : null}
                </div>
                <div className="flex items-center gap-2">
                  {r.lastSubmittedAt ? (
                    <span className="tabular-nums text-slate-500">{formatShanghaiDateTime(r.lastSubmittedAt)}</span>
                  ) : null}
                  {r.status === 'submitted' ? (
                    <button
                      type="button"
                      aria-label={`${r.name} 历史版本`}
                      onClick={() => setHistoryRow(r)}
                      className="inline-flex shrink-0 items-center gap-0.5 font-medium text-[#003e7e] hover:underline"
                    >
                      <History size={11} aria-hidden="true" />
                      版本
                    </button>
                  ) : null}
                </div>
              </div>
            ) : (
              <span className="text-slate-400">暂无提交</span>
            )}
          </td>
        </tr>
        {isMetaOpen ? (
          <tr className="border-b border-slate-200 bg-[#f5f9ff]">
            <td colSpan={totalCols} className="px-3 py-2">
              <div className="sticky left-3 inline-flex flex-wrap items-center gap-3">
                <span className="text-xs font-semibold text-[#003e7e]">
                  {r.name} · 业主与物业
                </span>
                {masterFields.map(({ field, label: fieldLabel }) => (
                  <label key={field} className="inline-flex items-center gap-1.5 text-xs text-slate-600">
                    <span className="shrink-0 font-medium">{fieldLabel}</span>
                    {field === 'qMasterNotes'
                      ? <textarea aria-label={r.name + ' ' + fieldLabel} rows={2} maxLength={20000}
                          className="w-72 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-[13px] text-slate-900"
                          value={draft[field] ?? ''} onChange={e => edit(r, field, e.target.value)} />
                      : <input
                      aria-label={r.name + ' ' + fieldLabel}
                      className="h-8 w-64 rounded-md border border-slate-300 bg-white px-2.5 text-[13px] text-slate-900 outline-none focus:border-[#003e7e] focus:ring-1 focus:ring-[#003e7e]/20"
                      value={draft[field] ?? ''}
                      onChange={e => edit(r, field, e.target.value)}
                    />}
                  </label>
                ))}
                <button
                  type="button"
                  onClick={() => setExpandedMetaKey(null)}
                  className="rounded-md px-2 py-1 text-xs font-medium text-[#003e7e] hover:bg-[#e8f1fb]"
                >
                  收起
                </button>
              </div>
            </td>
          </tr>
        ) : null}
      </React.Fragment>
    )
  }

  const renderMobileCard = (item: { row: Row; evalInfo: ReturnType<typeof evaluateRow> }) => {
    const { row: r, evalInfo } = item
    const { draft, presentation, hardErrors, anomalyLabels, hasError, hasWarning, vacPpText } = evalInfo
    const isModified = modified.has(r.key)
    const isFocused = target === r.id
    const statusBadge = STATUS_META[r.status]

    return (
      <article
        id={'project-' + r.id}
        key={r.key}
        className={`rounded-xl border p-3.5 shadow-xs ${
          isFocused
            ? 'border-amber-400 bg-amber-50/80 ring-2 ring-amber-400/50'
            : isModified
              ? 'border-[#003e7e]/40 bg-sky-50/50'
              : r.future
                ? 'border-amber-200 bg-amber-50/30'
                : 'border-slate-200 bg-white'
        }`}
      >
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5">
              <strong className="break-words text-sm font-semibold text-[#0f2947]">{r.name}</strong>
              {r.future ? (
                <span className="rounded bg-amber-100 px-1.5 py-0.5 text-xs font-semibold text-amber-900">未来供应</span>
              ) : null}
            </div>
            <p className="mt-0.5 text-xs text-slate-600">
              {r.submarket || '未分类'} · {r.assigned} · 总面积 {r.total_area > 0 ? `${formatArea(r.total_area)} ㎡` : '未知'}
            </p>
          </div>
          <span className={`shrink-0 rounded border px-2 py-0.5 text-xs font-medium ${statusBadge.className}`}>
            {statusBadge.label}
          </span>
        </div>

        {areaCorrection(r)}
        {hasError ? (
          <p className="mt-2 rounded bg-rose-50 px-2.5 py-1.5 text-xs font-medium text-rose-700">
            {hardErrors.map(e => e.message).join('；')}
          </p>
        ) : null}
        {hasWarning ? (
          <p className="mt-2 rounded bg-amber-50 px-2.5 py-1.5 text-xs font-medium text-amber-800">
            {anomalyLabels.join(' · ')}
          </p>
        ) : null}

        {showThreeQuarters && !r.future ? (
          <MobileThreeQuarterComparison
            periods={comparisonPeriods}
            metricsByPeriod={r.priorMetricsByPeriod}
            name={r.name}
          />
        ) : null}

        <div className="mt-3 grid grid-cols-2 gap-2.5">
          {BATCH_COLUMNS.slice(0, 5).map(({ field, label: fieldLabel }) => {
            const histKey =
              field === 'qQuote'
                ? 'asking_rent'
                : field === 'qProp'
                  ? 'management_fee'
                  : field === 'qFace'
                    ? 'face_rent'
                    : field === 'qFree'
                      ? 'rent_free_period'
                      : 'vacant_area'
            return (
              <label key={field} className="block text-xs text-slate-700">
                <span className="flex items-center justify-between gap-1 font-medium">
                  <span>{fieldLabel}</span>
                  <span className="font-normal text-slate-400">上季 {presentation.historical[histKey]}</span>
                </span>
                <input
                  aria-label={r.name + ' ' + fieldLabel}
                  type="number"
                  step="any"
                  value={draft[field] ?? ''}
                  onChange={e => edit(r, field, e.target.value)}
                  className="mt-1 block min-h-10 w-full rounded-md border border-slate-300 bg-white px-2.5 text-right text-sm tabular-nums focus:border-[#003e7e] focus:outline-none"
                />
              </label>
            )
          })}
          <label className="col-span-2 block text-xs text-slate-700">
            <span className="font-medium">备注</span>
            <input
              aria-label={r.name + ' 备注'}
              type="text"
              value={draft.qRemark ?? ''}
              onChange={e => edit(r, 'qRemark', e.target.value)}
              className="mt-1 block min-h-10 w-full rounded-md border border-slate-300 bg-white px-2.5 text-sm focus:border-[#003e7e] focus:outline-none"
            />
          </label>
        </div>

        <div className="mt-3 grid grid-cols-2 gap-2 rounded-lg bg-slate-50 px-3 py-2 text-xs tabular-nums">
          <div>
            <span className="text-slate-500">净有效租金：</span>
            <strong className="text-[#003e7e]">{presentation.current.net}</strong>
            <span className="ml-1.5 text-slate-500">({presentation.current.rentDelta})</span>
          </div>
          <div>
            <span className="text-slate-500">空置率：</span>
            <strong className="text-[#003e7e]">{presentation.current.vacancy}</strong>
            <span className="ml-1.5 text-slate-500">({vacPpText})</span>
          </div>
        </div>

        <div className="mt-2 flex items-center justify-between text-xs text-slate-600">
          <button
            type="button"
            aria-expanded={expandedMetaKey === r.key}
            onClick={() => setExpandedMetaKey(prev => (prev === r.key ? null : r.key))}
            className="inline-flex items-center gap-1 py-1 font-medium text-[#003e7e]"
          >
            <span>业主与物业</span>
            <ChevronDown size={13} aria-hidden="true" className={`transition-transform duration-150 ${expandedMetaKey === r.key ? 'rotate-180' : ''}`} />
          </button>
          {r.status === 'submitted' ? (
            <button
              type="button"
              aria-label={`${r.name} 历史版本`}
              onClick={() => setHistoryRow(r)}
              className="inline-flex items-center gap-1 py-1 font-medium text-[#003e7e]"
            >
              <History size={12} aria-hidden="true" />
              历史版本
            </button>
          ) : null}
        </div>
        {expandedMetaKey === r.key ? (
          <div className="mt-1 grid grid-cols-2 gap-2 text-xs text-slate-600">
            {masterFields.map(({ field, label: fieldLabel }) => (
              <label key={field} className={field === 'qMasterNotes' ? 'col-span-2 block' : 'block'}>
                <span>{fieldLabel}</span>
                {field === 'qMasterNotes' ?
                  <textarea aria-label={r.name + ' ' + fieldLabel} rows={2} maxLength={20000}
                    className="mt-1 block w-full rounded-md border border-slate-300 bg-white px-2 py-1 text-sm"
                    value={draft[field] ?? ''} onChange={e => edit(r, field, e.target.value)} />
                  : <input
                  aria-label={r.name + ' ' + fieldLabel}
                  className="mt-1 block min-h-10 w-full rounded-md border border-slate-300 bg-white px-2 text-sm"
                  value={draft[field] ?? ''}
                  onChange={e => edit(r, field, e.target.value)}
                />}
              </label>
            ))}
          </div>
        ) : null}
      </article>
    )
  }

  return (
    <main className="flex h-dvh min-w-0 flex-col bg-[#f4f6f9] text-sm text-slate-800">
      <header className="shrink-0 bg-white shadow-[0_1px_0_rgba(15,23,42,0.06)]">
        <AppHeader title={`季度数据填报 · ${year} Q${quarter}`} homeHref="/" />
        <AdminScope
          all
          year={year}
          quarter={quarter}
          actorId={actorId}
          onImported={count => {
            setError('')
            setSaved(count)
            refresh()
          }}
        >
          <div className="inline-flex items-center rounded-[10px] border border-[#dce4ee] bg-white p-[3px]">
            {TAB_KEYS.map(t => {
              const info = tabMetrics[t]
              const active = t === tab
              return (
                <button
                  key={t}
                  type="button"
                  aria-pressed={active}
                  onClick={() => {
                    setTab(t)
                    setSubmarketFilter('')
                    setExpandedMetaKey(null)
                  }}
                  className={`inline-flex h-8 items-center gap-1.5 rounded-[7px] px-3 text-[13px] transition ${
                    active
                      ? 'bg-[#eef4fb] font-semibold text-[#003e7e]'
                      : 'font-medium text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                  }`}
                >
                  <span>{tabs[t]}</span>
                  {rows ? <span className={`text-xs tabular-nums ${active ? 'text-[#003e7e]/75' : 'text-slate-400'}`}>{info.total}</span> : null}
                  {info.edited > 0 ? (
                    <span className="rounded-full bg-[#003e7e] px-1.5 py-0 text-xs font-semibold text-white">
                      改 {info.edited}
                    </span>
                  ) : null}
                </button>
              )
            })}
          </div>
        </AdminScope>
      </header>

      {lag ? (
        <div className="flex shrink-0 flex-wrap items-center gap-3 border-b border-amber-200 bg-amber-50 px-4 py-2 text-xs font-medium text-amber-900">
          <span>当前填报季度待切换，请在后台确认最新开放季度。</span>
          <a href={management} className="underline">
            进入填报管理 →
          </a>
        </div>
      ) : null}

      <FormDraftPanel draft={protectedDraft} />
      {/* Filter + Submit Toolbar */}
      <div className="shrink-0 border-b border-slate-200 bg-white px-3 py-2 sm:px-5">
        <div className="flex flex-wrap items-center gap-2">

          <input
            type="search"
            value={query}
            onChange={e => setQuery(e.target.value)}
            placeholder="搜索项目、子市场、负责人或业主"
            aria-label="搜索全部楼宇"
            className="min-h-9 min-w-[180px] flex-1 rounded-md border border-slate-300 bg-white px-3 text-[13.5px] outline-none focus:border-[#003e7e] focus:ring-2 focus:ring-[#003e7e]/10 sm:max-w-xs"
          />

          <select
            aria-label="子市场"
            value={submarketFilter}
            onChange={e => setSubmarketFilter(e.target.value)}
            className="min-h-9 rounded-md border border-slate-300 bg-white px-2.5 text-[13px] text-slate-700 outline-none focus:border-[#003e7e]"
          >
            <option value="">全部子市场</option>
            {submarketFilter && !submarkets.includes(submarketFilter) && (
              <option value={submarketFilter}>{submarketFilter}（本季无项目）</option>
            )}
            {submarkets.map(m => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </select>

          <select
            aria-label="负责人"
            value={ownerFilter}
            onChange={e => setOwnerFilter(e.target.value)}
            className="min-h-9 rounded-md border border-slate-300 bg-white px-2.5 text-[13px] text-slate-700 outline-none focus:border-[#003e7e]"
          >
            <option value="">全部负责人</option>
            <option value="none">未分配</option>
            {people.map(p => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>

          <select
            aria-label="提交状态"
            value={statusFilter}
            onChange={e => setStatusFilter(e.target.value)}
            className="min-h-9 rounded-md border border-slate-300 bg-white px-2.5 text-[13px] text-slate-700 outline-none focus:border-[#003e7e]"
          >
            <option value="">全部状态</option>
            <option value="submitted">已提交</option>
            <option value="draft">有草稿</option>
            <option value="untouched">未填</option>
          </select>

          <button
            type="button"
            aria-expanded={showThreeQuarters}
            onClick={() => {
              if (desktopScrollRef.current) desktopScrollRef.current.scrollLeft = 0
              setShowThreeQuarters(v => !v)
            }}
            className={`inline-flex min-h-9 items-center gap-1 rounded-md border px-2.5 text-[13px] font-medium transition ${
              showThreeQuarters
                ? 'border-[#003e7e]/40 bg-[#eef5fc] text-[#003e7e]'
                : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
            }`}
          >
            {showThreeQuarters ? <ChevronDown size={14} aria-hidden="true" /> : <ChevronRight size={14} aria-hidden="true" />}
            前三季度对比
          </button>

          {showThreeQuarters && !isMobile ? (
            <button
              type="button"
              onClick={() => {
                if (desktopScrollRef.current) desktopScrollRef.current.scrollLeft = desktopScrollRef.current.scrollWidth
              }}
              className="inline-flex min-h-9 items-center rounded-md border border-slate-300 bg-white px-2.5 text-[13px] font-medium text-[#003e7e] hover:bg-slate-50"
            >
              定位本季填报列
            </button>
          ) : null}

          <button
            type="button"
            aria-pressed={anomalyOnly}
            onClick={() => setAnomalyOnly(v => !v)}
            className={`inline-flex min-h-9 items-center gap-1.5 rounded-md border px-2.5 text-[13px] font-medium transition ${
              anomalyOnly
                ? 'border-amber-400 bg-amber-50 text-amber-900'
                : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
            }`}
          >
            <AlertTriangle size={13} aria-hidden="true" />
            仅看异常 {tabAnomalyCount > 0 ? tabAnomalyCount : ''}
          </button>

          {dirty > 0 ? (
            <button
              type="button"
              aria-pressed={editedOnly}
              onClick={() => setEditedOnly(v => !v)}
              className={`inline-flex min-h-9 items-center rounded-md border px-2.5 text-[13px] font-medium transition ${
                editedOnly
                  ? 'border-[#003e7e] bg-[#003e7e]/10 text-[#003e7e]'
                  : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              仅看已改 {dirty}
            </button>
          ) : null}

          {hasFilters ? (
            <button
              type="button"
              onClick={resetFilters}
              className="min-h-9 px-2 text-[13px] font-medium text-[#003e7e] hover:underline"
            >
              重置
            </button>
          ) : null}

          <div className="ml-auto flex flex-wrap items-center gap-3">
            <span className="whitespace-nowrap text-xs tabular-nums text-slate-500">
              共 {visible.length} 栋
              {visibleFuture.length > 0 ? `（含未来供应 ${visibleFuture.length}）` : ''}
            </span>
            <Button variant="secondary" disabled={!rows || busy || refreshing || refreshFailed} onClick={() => setSummaryOpen(true)}>子市场汇总</Button>
            <Button disabled={!changed.length || (unavailable.length > 0 && !deferred) || busy || refreshing || refreshFailed || protectedDraft.busy || protectedDraft.offered || conflicts.length > 0} onClick={review}>
              {label}
            </Button>
          </div>
        </div>
      </div>

      {rows && summaryOpen && <SubmarketSummaryDialog key={reload} report={report} onClose={() => setSummaryOpen(false)}
        year={year} quarter={quarter} mobile={isMobile} config={config} initialTab={tab} selected={submarketFilter}
        conflictCount={conflictedStock.size}
        futureCount={changed.filter(r => r.future).length}
        getPatches={summaryPatches}
        onSelect={(next, name) => {
          resetFilters()
          setTab(next)
          setExpandedMetaKey(null)
          setSubmarketFilter(name)
          setSummaryOpen(false)
        }} />}

      {saved > 0 ? (
        <div
          role="status"
          className="flex shrink-0 flex-wrap items-center gap-3 border-b border-emerald-200 bg-emerald-50 px-4 py-2.5 text-sm text-emerald-900"
        >
          <CheckCircle2 size={16} aria-hidden="true" className="shrink-0" />
          <span>已成功提交 {saved} 栋楼宇的修改记录</span>
          <a
            href={back}
            className="ml-auto rounded-md bg-[#003e7e] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[#003266]"
          >
            返回填报管理
          </a>
        </div>
      ) : null}

      {refreshFailed && (
        <button type="button" className="min-h-11 text-[#003e7e]" onClick={() => { setError(''); refresh() }}>
          重新读取最新数据
        </button>
      )}
      {unavailable.length > 0 && (
        <div role="alert" className="max-h-48 shrink-0 overflow-auto bg-amber-50 px-4 py-2 text-sm text-amber-900">
          <p>{unavailable.length} 栋已不在当前填报范围。修改仍保留在私人草稿中。</p>
          {unavailable.map((key, index) => (
            <details key={key} className="break-words">
              <summary>范围外项目 {index + 1} · {key}</summary>
              {adminFields.map(({ field, label }) => {
                const local = edits[key]?.[field]
                return local ? <p key={field}>{label}　{local.value || '清空'}</p> : null
              })}
              {corrections.has(key) && <p>同步主档面积</p>}
            </details>
          ))}
          {!!changed.length && <label className="inline-flex min-h-11 items-center gap-2">
            <input type="checkbox" checked={deferred} disabled={busy}
              onChange={event => setDeferredScope(event.target.checked ? JSON.stringify(unavailable) : '')} />
            本次仅提交范围内的 {changed.length} 栋
          </label>}
        </div>
      )}
      {conflicts.length > 0 && (
        <div role="alert" className="max-h-48 shrink-0 overflow-auto bg-amber-50 px-4 py-2 text-sm text-amber-900">
          <p>正式记录与本地修改有冲突，请逐项选择后提交。</p>
          {conflicts.map(({ row, field, label, latest, edit: local }) => (
            <div key={row.key + field} className="flex flex-wrap items-center gap-x-4 break-words">
              <strong>{row.name} · {label}</strong>
              <button type="button" className="min-h-11 underline" onClick={() => edit(row, field, latest)}>
                采用最新值（{latest || '空'}）
              </button>
              <button type="button" className="min-h-11 underline" onClick={() => edit(row, field, local.value)}>
                保留本地值（{local.value || '空'}）
              </button>
            </div>
          ))}
        </div>
      )}
      {error && !confirm ? (
        <p role="alert" className="shrink-0 border-b border-rose-200 bg-rose-50 px-4 py-2 text-sm text-rose-800">
          {error}
        </p>
      ) : null}

      <section className="min-h-0 flex-1 scroll-pt-28 overflow-auto p-2 sm:p-3" aria-label="全部楼宇填报">
        {!rows && !error ? (
          <div className="rounded-lg border border-slate-200 bg-white p-6">
            <LoadingState label="正在读取全部楼宇与上季对照" rows={6} />
          </div>
        ) : null}

        {rows && !visible.length && summaryBar}
        {rows && !visible.length ? (
          <div className="rounded-lg border border-slate-200 bg-white p-10 text-center text-sm text-slate-500">
            当前筛选条件下没有匹配的项目。
          </div>
        ) : null}

        {rows && visible.length > 0 && !isMobile ? (
          <div ref={desktopScrollRef} className="@container h-full scroll-pt-44 overflow-auto rounded-lg border border-slate-200 bg-white shadow-2xs">
            <table className={`w-full border-collapse text-[13px] ${showThreeQuarters ? 'min-w-[3480px]' : 'min-w-[2050px]'}`}>
              <thead className="sticky top-0 z-20 bg-white shadow-[0_1px_0_#cbd5e1]">
                <tr className="border-b border-slate-200 text-xs font-semibold">
                  <th colSpan={3} className="border-r border-slate-200 bg-slate-100 px-2.5 py-1.5 text-left text-slate-700">
                    楼宇与状态
                  </th>
                  {showThreeQuarters ? (
                    <ThreeQuarterGroupHeaders periods={comparisonPeriods} />
                  ) : (
                    <th colSpan={7} className="border-r border-slate-200 bg-slate-50 px-2.5 py-1.5 text-center text-slate-600">
                      上季度参考 · {lastYear} Q{lastQuarter}
                    </th>
                  )}
                  <th colSpan={5} className="border-r border-slate-200 bg-[#eef5fc] px-2.5 py-1.5 text-center text-[#003e7e]">
                    本季度编辑 · {year} Q{quarter}
                  </th>
                  <th colSpan={5} className="border-r border-slate-200 bg-[#f6f9fc] px-2.5 py-1.5 text-center text-[#0b3a6e]">
                    实时算值与环比变化
                  </th>
                  <th colSpan={2} className="bg-slate-50 px-2.5 py-1.5 text-left text-slate-600">
                    备注与留痕
                  </th>
                </tr>
                <tr className="border-b border-slate-200 bg-white text-xs font-semibold text-slate-600">
                  <th className="w-10 px-2 py-2 text-center">#</th>
                  <th className="sticky left-0 z-30 min-w-[230px] border-r border-slate-200 bg-white px-2.5 py-2 text-left">
                    项目 · 子市场 · 负责人
                  </th>
                  <th className="whitespace-nowrap border-r border-slate-200 px-2 py-2 text-right">总面积(㎡)</th>
                  {/* Prev 7 or 3Q 24 */}
                  {showThreeQuarters ? (
                    <ThreeQuarterColumnHeaders periods={comparisonPeriods} />
                  ) : (
                    <>
                      <th className="whitespace-nowrap bg-slate-50/70 px-2 py-2 text-right">报价</th>
                      <th className="whitespace-nowrap bg-slate-50/70 px-2 py-2 text-right">物业费</th>
                      <th className="whitespace-nowrap bg-slate-50/70 px-2 py-2 text-right">表面租金</th>
                      <th className="whitespace-nowrap bg-slate-50/70 px-2 py-2 text-right">免租期</th>
                      <th className="whitespace-nowrap bg-slate-50/70 px-2 py-2 text-right">净有效</th>
                      <th className="whitespace-nowrap bg-slate-50/70 px-2 py-2 text-right">空置面积</th>
                      <th className="whitespace-nowrap border-r border-slate-200 bg-slate-50/70 px-2 py-2 text-right">空置率</th>
                    </>
                  )}
                  {/* Curr 5 inputs */}
                  <th className="whitespace-nowrap bg-[#f7fbff] px-2 py-2 text-right text-[#003e7e]">报价</th>
                  <th className="whitespace-nowrap bg-[#f7fbff] px-2 py-2 text-right text-[#003e7e]">物业费</th>
                  <th className="whitespace-nowrap bg-[#f7fbff] px-2 py-2 text-right text-[#003e7e]">表面租金</th>
                  <th className="whitespace-nowrap bg-[#f7fbff] px-2 py-2 text-right text-[#003e7e]">免租期(月)</th>
                  <th className="whitespace-nowrap border-r border-slate-200 bg-[#f7fbff] px-2 py-2 text-right text-[#003e7e]">
                    空置面积(㎡)
                  </th>
                  {/* Live calc & deltas */}
                  <th className="whitespace-nowrap bg-[#f6f9fc] px-2 py-2 text-right">净有效租金</th>
                  <th className="whitespace-nowrap bg-[#f6f9fc] px-2 py-2 text-right">租金环比</th>
                  <th className="whitespace-nowrap bg-[#f6f9fc] px-2 py-2 text-right">面积变化</th>
                  <th className="whitespace-nowrap bg-[#f6f9fc] px-2 py-2 text-right">空置率</th>
                  <th className="whitespace-nowrap border-r border-slate-200 bg-[#f6f9fc] px-2 py-2 text-right">空置率变化</th>
                  {/* Notes & meta */}
                  <th className="whitespace-nowrap px-2 py-2 text-left">备注</th>
                  <th className="whitespace-nowrap px-2 py-2 text-left">最新提交</th>
                </tr>
                {summaryBar && <tr><td colSpan={totalCols} className="bg-[#e7f2ff] p-0">
                  <div className="sticky left-0 w-[100cqw]">{summaryBar}</div>
                </td></tr>}
              </thead>
              <tbody>
                {visibleStock.map((item, i) => renderDesktopRow(item, i))}
                {visibleFuture.length > 0 ? (
                  <tr className="border-y border-amber-200 bg-amber-50/70">
                    <td colSpan={totalCols} className="px-3 py-1.5 text-xs font-semibold text-amber-900">
                      <span className="sticky left-3 inline-block">
                        {tabs[tab]} · 未来供应项目（{visibleFuture.length} 栋）
                      </span>
                    </td>
                  </tr>
                ) : null}
                {visibleFuture.map((item, i) => renderDesktopRow(item, visibleStock.length + i))}
              </tbody>
            </table>
          </div>
        ) : null}

        {rows && visible.length > 0 && isMobile ? (
          <div className="space-y-3">
            {summaryBar && <div className="sticky -top-2 z-20 sm:-top-3">{summaryBar}</div>}
            {visibleStock.map(renderMobileCard)}
            {visibleFuture.length > 0 ? (
              <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-900">
                {tabs[tab]} · 未来供应项目（{visibleFuture.length} 栋）
              </div>
            ) : null}
            {visibleFuture.map(renderMobileCard)}
          </div>
        ) : null}
      </section>

      <Dialog
        open={confirm}
        onOpenChange={v => {
          if (!busy) setConfirm(v)
        }}
        title={label}
        size="lg"
        footer={
          <>
            <Button variant="secondary" disabled={busy} onClick={() => setConfirm(false)}>
              取消
            </Button>
            <Button disabled={busy} onClick={() => void submit()}>
              {busy ? '正在提交…' : '确认提交'}
            </Button>
          </>
        }
      >
        <div className="max-h-72 space-y-3 overflow-y-auto pr-1 text-sm">
          {changed.map(r => (
            <div key={r.key} className="rounded-lg border border-slate-200 bg-slate-50/70 p-3">
              <div className="flex flex-wrap items-center gap-2 font-semibold text-slate-900">
                <span>{r.name}</span>
                <span className="rounded bg-slate-200/80 px-1.5 py-0.5 text-xs font-medium text-slate-700">
                  {tabs[r.tab]}
                </span>
                {r.future ? (
                  <span className="rounded bg-amber-100 px-1.5 py-0.5 text-xs font-medium text-amber-900">未来供应</span>
                ) : null}
                <span className="ml-auto text-xs font-normal text-slate-500">负责人：{r.assigned}</span>
              </div>
              <div className="mt-1.5 space-y-1 text-xs text-slate-700">
                {masterPatch(r).notice && <p className="font-medium text-amber-900">{masterPatch(r).notice}</p>}
                {r.correctArea && (
                  <p className="text-[13px] tabular-nums">
                    总面积 {formatArea(r.prior?.total_area)} → {formatArea(r.total_area)} ㎡ · 空置率 {evaluateRow(r).presentation.current.vacancy}
                  </p>
                )}
                {adminFields
                  .filter(c => edits[r.key]?.[c.field])
                  .map(c => (
                    <p key={c.field} className="break-words tabular-nums">
                      <span className="font-medium text-slate-600">{c.label}：</span>
                      <span className="text-slate-500">{String(r.baseline[c.field] ?? '') || '—'}</span>
                      <span className="mx-1.5 text-slate-400">→</span>
                      <strong className="text-[#003e7e]">{edits[r.key][c.field].value || '—'}</strong>
                    </p>
                  ))}
              </div>
            </div>
          ))}
        </div>
        <label className="mt-3 block text-sm font-medium text-slate-700">
          修改原因（选填）
          <textarea
            rows={2}
            value={reason}
            maxLength={2000}
            disabled={busy}
            placeholder="例如：核对业主最新销控表后修正"
            onChange={e => setReason(e.target.value)}
            className="mt-1 w-full rounded-md border border-slate-300 p-2 text-sm font-normal focus:border-[#003e7e] focus:outline-none"
          />
        </label>
        {error ? (
          <p role="alert" className="mt-2 text-sm text-rose-700">
            {error}
          </p>
        ) : null}
      </Dialog>

      {historyRow ? (
        <RestoreVersionDialog
          open
          onClose={() => setHistoryRow(null)}
          kind={historyRow.future ? 'future' : 'stock'}
          entityId={historyRow.id}
          projectName={historyRow.name}
          period={periodObj}
          isOpenPeriod
          actorId={actorId}
          onRestored={() => {
            setEdits(prev => {
              if (!prev[historyRow.key]) return prev
              const next = { ...prev }
              delete next[historyRow.key]
              return next
            })
            setCorrections(prev => new Set([...prev].filter(key => key !== historyRow.key)))
            setSaved(1)
            refresh()
          }}
        />
      ) : null}
    </main>
  )
}
