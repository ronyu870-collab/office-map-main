'use client'

import { useEffect, useState, type ReactNode } from 'react'
import Link from 'next/link'
import { Check, ChevronDown, Lock } from 'lucide-react'
import { applyAuditFilters, auditFiltersSchema } from '@/src/lib/audit/query'
import { usePermissionContext } from '@/src/lib/system-config/client'
import { explainPermission, type Capability } from '@/src/lib/permissions'
import { supabase } from '@/src/services/supabaseClient'
import { auditOutcome } from '@/src/utils/auditRegistry'
import { parseAuditLog } from '@/src/utils/auditTranslator'
import { AUDIT_MODULE_NAMES } from './AuditLogRecord'
import { getUserRoleLabel } from '@/src/types/auth'

export const profileActionClass = 'inline-flex min-h-9 items-center rounded-md px-2 text-xs font-medium text-[var(--cd-color-brand)] hover:bg-[var(--cd-color-brand-soft)] focus-visible:outline-2 focus-visible:outline-[var(--cd-color-brand)]'

export function profileAuditHref(userId: string) {
  return `/admin?section=logs&userId=${encodeURIComponent(userId)}`
}

export function ProfileSection({
  title,
  badge,
  headerAction,
  children,
  initialOpen = false,
}: {
  title: string
  badge?: string
  headerAction?: ReactNode
  children: ReactNode
  initialOpen?: boolean
}) {
  return (
    <details
      className="group rounded-xl border border-[#e8ecf2] bg-white shadow-[0_1px_2px_rgba(15,23,42,0.03)]"
      open={initialOpen}
    >
      <summary className="flex min-h-10 cursor-pointer list-none items-center justify-between gap-2 px-4 py-2.5 text-[13.5px] font-semibold tracking-[-0.01em] text-[#111827] focus-visible:outline-2 focus-visible:outline-[var(--cd-color-brand)] [&::-webkit-details-marker]:hidden">
        <span className="flex min-w-0 flex-wrap items-center gap-2">
          <span>{title}</span>
          {badge && (
            <span className="rounded-full bg-[#f3f5f8] px-2 py-0.5 text-[12px] font-normal text-[#6b7280] tabular-nums">
              {badge}
            </span>
          )}
        </span>
        <span className="flex shrink-0 items-center gap-1.5">
          {headerAction && (
            <span onClick={event => event.stopPropagation()}>
              {headerAction}
            </span>
          )}
          <ChevronDown
            className="shrink-0 text-[#9ca3af] transition-transform duration-150 group-open:rotate-180"
            size={15}
            aria-hidden="true"
          />
        </span>
      </summary>
      <div className="border-t border-[#f2f4f8] px-4 py-3.5">{children}</div>
    </details>
  )
}

const CAPABILITY_ITEMS: ReadonlyArray<readonly [Capability, string]> = [
  ['business_read', '业务数据查阅'],
  ['business_write', '业务数据填报'],
  ['building_photo_previews', '楼宇图片预览'],
  ['lease_expiry', '租约到期线索'],
  ['company_lookup', '企业名称核验'],
  ['ai_chat', 'Colliers AI'],
  ['ppt_studio', 'PPT Studio'],
  ['knowledge', '知识检索'],
]

const activityTime = new Intl.DateTimeFormat('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Shanghai' })

type RecentRow = { id: string; at: string; summary: string; module: string; outcome: string }
type Recent = { state: 'loading' | 'failed' } | { state: 'ready'; rows: RecentRow[]; incomplete: boolean }

const RECENT_LIMIT = 10
// Select only the same allowed business metadata used by the audit center.
const summaryKeys = ['photo_count', 'material_count', 'parameter_and_note_count', 'operation', 'table', 'table_label',
  'outcome', 'business_outcome', 'count', 'field_name', 'format', 'page_count', 'grant_enabled', 'display_name', 'file_name', 'filename'] as const
const auditFields = ['id', 'action_type', 'occurred_at', 'created_at', 'request_source', 'module', 'target_name', 'error_message',
  ...summaryKeys.map(key => `${key}:details->${key}`)].join(',')
type BusinessRow = { id: number; action_type: string; occurred_at: string | null; created_at: string; module: string | null;
  request_source?: string; target_name?: string; error_message?: string } & Partial<Record<(typeof summaryKeys)[number], unknown>>
type LoginRow = { id: string; created_at: string; result: string | null }

async function readBusiness(userId: string, email: string | null, signal: AbortSignal): Promise<RecentRow[]> {
  const filters = auditFiltersSchema.parse({ view: 'important', users: email ? [userId, email] : [userId] })
  const { data, error } = await applyAuditFilters(supabase.from('audit_logs').select(auditFields), filters)
    .order('occurred_at', { ascending: false }).order('id', { ascending: false }).limit(RECENT_LIMIT).abortSignal(signal)
  signal.throwIfAborted()
  if (error) throw error
  return ((data ?? []) as unknown as BusinessRow[]).map(row => {
    const details = { ...Object.fromEntries(summaryKeys.map(key => [key, row[key]])), target_name: row.target_name }
    return { id: `business-${row.id}`, at: row.occurred_at || row.created_at, summary: parseAuditLog(row.action_type, details),
      module: AUDIT_MODULE_NAMES[row.module ?? ''] ?? '其他模块', outcome: auditOutcome({ ...row, details }) }
  })
}

async function readLogins(userId: string, action: 'login' | 'audit_failed_login', signal: AbortSignal): Promise<RecentRow[]> {
  const { data, error } = await supabase.rpc('admin_get_auth_audit_logs', {
    p_limit: RECENT_LIMIT, p_offset: 0, p_user_id: userId, p_action: action,
  }).select('id,created_at,result').abortSignal(signal)
  signal.throwIfAborted()
  if (error) throw error
  return ((data ?? []) as LoginRow[]).map(row => {
    const failed = action === 'audit_failed_login' || row.result === 'failed'
    return { id: `auth-${row.id}`, at: row.created_at, summary: parseAuditLog(failed ? 'LOGIN_FAILED' : 'LOGIN'),
      module: '账号安全', outcome: failed ? '失败' : row.result === 'success' ? '成功' : '已记录' }
  })
}

async function readRecent(userId: string, email: string | null, signal: AbortSignal): Promise<Recent> {
  const results = await Promise.allSettled([
    readBusiness(userId, email, signal), readLogins(userId, 'login', signal), readLogins(userId, 'audit_failed_login', signal),
  ])
  const available = results.flatMap(result => result.status === 'fulfilled' ? [result.value] : [])
  if (!available.length) return { state: 'failed' }
  const unique = new Map(available.flat().map(row => [row.id, row]))
  const rows = [...unique.values()].sort((left, right) => Date.parse(right.at) - Date.parse(left.at)).slice(0, RECENT_LIMIT)
  return { state: 'ready', rows, incomplete: available.length !== results.length }
}

export function UserPermissionsCard({
  role,
  previewRole,
  offboarded,
  disabled,
  mustChangePassword,
}: {
  role: string | null
  previewRole?: string | null
  offboarded?: boolean
  disabled?: boolean
  mustChangePassword?: boolean
}) {
  const restriction = offboarded ? '账号已离职' : disabled ? '账号临时停用' : mustChangePassword ? '须先完成密码修改' : ''
  const effectiveRole = restriction ? role : previewRole ?? role
  const isRolePreview = Boolean(!restriction && previewRole && previewRole !== role)
  const permissions = { ...usePermissionContext(effectiveRole), role: effectiveRole }
  const permission = (key: Capability) => restriction
    ? { allowed: false, reason: restriction }
    : explainPermission(permissions, key)
  const openCount = CAPABILITY_ITEMS.filter(([key]) => permission(key).allowed).length

  return (
    <ProfileSection
      title="功能权限一览"
      badge={`${getUserRoleLabel(effectiveRole)} · ${openCount}/${CAPABILITY_ITEMS.length}${isRolePreview ? '（未保存预览）' : ''}`}
      initialOpen
    >
      <div className="divide-y divide-[#f2f4f8]">
        {CAPABILITY_ITEMS.map(([key, label]) => {
          const state = permission(key)
          return (
            <div key={key} className="flex items-center justify-between gap-3 py-2 text-[13px] first:pt-0 last:pb-0">
              <span className="shrink-0 font-medium text-[#1f2937]">{label}</span>
              {state.allowed ? (
                <span className="inline-flex shrink-0 items-center gap-1 text-[12.5px] font-medium text-emerald-700">
                  <Check size={13} strokeWidth={2.2} aria-hidden="true" />
                  {isRolePreview ? '保存后可用' : '已开放'}
                </span>
              ) : (
                <span className="inline-flex min-w-0 items-center gap-1 text-right text-[12.5px] text-slate-600">
                  <Lock size={11} aria-hidden="true" />
                  {state.reason}
                </span>
              )}
            </div>
          )
        })}
      </div>
    </ProfileSection>
  )
}

export function UserRecentActivityCard({
  userId,
  email,
  revision,
}: {
  userId: string
  email: string | null
  revision: number
}) {
  const [recent, setRecent] = useState<Recent>({ state: 'loading' })

  useEffect(() => {
    const controller = new AbortController()
    const signal = controller.signal
    void readRecent(userId, email, AbortSignal.any([signal, AbortSignal.timeout(12_000)])).then(result => { if (!signal.aborted) setRecent(result) })
    return () => controller.abort()
  }, [email, userId, revision])

  return (
    <ProfileSection
      title="近期关键操作"
      badge={recent.state === 'ready' ? `${recent.rows.length} 条` : undefined}
      initialOpen
      headerAction={(
        <Link href={profileAuditHref(userId)} prefetch={false} className={profileActionClass}>
          在审计中心查看完整轨迹 →
        </Link>
      )}
    >
      {recent.state === 'loading' && <p role="status" className="text-xs text-slate-600">正在读取近期操作…</p>}
      {recent.state === 'failed' && <p role="status" className="text-xs text-slate-600">暂时无法读取近期操作。</p>}
      {recent.state === 'ready' && (
        <>
          {recent.incomplete && <p role="status" className="mb-1.5 text-xs text-slate-600">部分记录暂时无法读取。</p>}
          {recent.rows.length === 0 && !recent.incomplete && <p className="text-xs text-slate-600">没有近期关键操作。</p>}
          {recent.rows.length > 0 && (
            <ol className="divide-y divide-slate-100">
              {recent.rows.map(row => (
                <li
                  key={row.id}
                  className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-0.5 py-2 text-sm sm:grid-cols-[minmax(0,1fr)_6.5rem_9.25rem_3.75rem]"
                >
                  <strong className="truncate font-medium text-slate-800" title={row.summary}>{row.summary}</strong>
                  <span
                    className={`col-start-2 row-start-1 text-right text-xs font-medium sm:col-start-4 ${
                      row.outcome === '失败' || row.outcome === '拒绝' ? 'text-red-700' : 'text-emerald-700'
                    }`}
                  >
                    {row.outcome}
                  </span>
                  <span className="text-xs text-slate-500 sm:col-start-2 sm:row-start-1">{row.module}</span>
                  <time
                    className="text-right text-xs tabular-nums text-slate-500 sm:col-start-3 sm:row-start-1 sm:text-left"
                    dateTime={row.at}
                  >
                    {Number.isFinite(Date.parse(row.at)) ? activityTime.format(new Date(row.at)) : '—'}
                  </time>
                </li>
              ))}
            </ol>
          )}
        </>
      )}
    </ProfileSection>
  )
}

export function UserActivityOverview({
  userId,
  role,
  previewRole,
  email,
  revision,
}: {
  userId: string
  role: string | null
  previewRole?: string | null
  email: string | null
  operatorId: string
  sessionId: string | null
  revision: number
}) {
  return (
    <>
      <UserPermissionsCard role={role} previewRole={previewRole} />
      <UserRecentActivityCard userId={userId} email={email} revision={revision} />
    </>
  )
}
