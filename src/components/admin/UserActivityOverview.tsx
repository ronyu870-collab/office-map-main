'use client'

import { useEffect, useState, type ReactNode } from 'react'
import Link from 'next/link'
import { ChevronDown } from 'lucide-react'
import { applyAuditFilters, auditFiltersSchema } from '@/src/lib/audit/query'
import { usePermissionContext } from '@/src/lib/system-config/client'
import { evaluatePermission } from '@/src/lib/permissions'
import { supabase } from '@/src/services/supabaseClient'
import { auditOutcome } from '@/src/utils/auditRegistry'
import { parseAuditLog } from '@/src/utils/auditTranslator'
import { AUDIT_MODULE_NAMES } from './AuditLogRecord'
import { getUserRoleLabel } from '@/src/types/auth'

export const profileActionClass = 'inline-flex min-h-11 items-center rounded-md px-2 text-sm font-medium text-[var(--cd-color-brand)] hover:bg-[var(--cd-color-brand-soft)] focus-visible:outline-2 focus-visible:outline-[var(--cd-color-brand)]'
const profileSectionClass = 'border-t border-slate-200 py-3 [&_summary]:min-h-11 [&_label:has(input[type=checkbox])]:min-h-11 [&_input:not([type=checkbox])]:min-h-11 [&_select]:min-h-11 [&_button]:min-h-11'

export function profileAuditHref(userId: string) {
  return `/admin?section=logs&userId=${encodeURIComponent(userId)}`
}

export function ProfileSection({ title, children, initialOpen = false }: { title: string; children: ReactNode; initialOpen?: boolean }) {
  return <details className={`group ${profileSectionClass}`} open={initialOpen}>
    <summary className="flex cursor-pointer list-none items-center justify-between gap-3 rounded-sm text-base font-semibold text-slate-900 focus-visible:outline-2 focus-visible:outline-[var(--cd-color-brand)] [&::-webkit-details-marker]:hidden">
      {title}<ChevronDown className="shrink-0 transition-transform group-open:rotate-180" size={18} aria-hidden="true" />
    </summary>
    <div className="pt-3">{children}</div>
  </details>
}

const capabilities = [['ai_chat','Colliers AI'], ['ppt_studio','PPT Studio'], ['knowledge','知识检索']] as const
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

export function UserActivityOverview({ userId, role, email, revision }: {
  userId: string; role: string | null; email: string | null; operatorId: string; sessionId: string | null; revision: number
}) {
  const permissions = { ...usePermissionContext(role), role }
  const [recent, setRecent] = useState<Recent>({ state: 'loading' })

  useEffect(() => {
    const controller = new AbortController()
    const signal = controller.signal
    void readRecent(userId, email, AbortSignal.any([signal, AbortSignal.timeout(12_000)])).then(result => { if (!signal.aborted) setRecent(result) })
    return () => controller.abort()
  }, [email, userId, revision])

  return <>
    <ProfileSection title="功能权限一览" initialOpen>
      <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2 xl:grid-cols-3">
        <div><dt className="font-medium text-slate-800">系统角色</dt><dd className="mt-1 text-slate-600">{getUserRoleLabel(role)}</dd></div>
        {capabilities.map(([key, label]) => <div key={key}>
          <dt className="font-medium text-slate-800">{label}</dt>
          <dd className="mt-1 text-slate-600">{evaluatePermission(permissions, key) ? '开放' : '未开放'}</dd>
        </div>)}
      </dl>
    </ProfileSection>
    <ProfileSection title="近期关键操作" initialOpen>
      {recent.state === 'loading' && <p role="status" className="text-sm text-slate-600">正在读取近期操作…</p>}
      {recent.state === 'failed' && <p role="status" className="text-sm text-slate-600">暂时无法读取近期操作。</p>}
      {recent.state === 'ready' && <>
        {recent.incomplete && <p role="status" className="mb-2 text-sm text-slate-600">部分记录暂时无法读取。</p>}
        {recent.rows.length === 0 && !recent.incomplete && <p className="text-sm text-slate-600">没有近期关键操作。</p>}
        <ol className="divide-y divide-slate-200">
          {recent.rows.map(row => <li key={row.id} className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-1 py-3 text-sm xl:grid-cols-[minmax(0,1fr)_8rem_9.5rem_4.5rem]">
            <strong className="break-words font-medium text-slate-900">{row.summary}</strong>
            <span className={`col-start-2 row-start-1 text-right xl:col-start-4 ${row.outcome === '失败' || row.outcome === '拒绝' ? 'text-red-700' : 'text-slate-700'}`}>{row.outcome}</span>
            <span className="text-slate-600 xl:col-start-2 xl:row-start-1">{row.module}</span>
            <time className="text-right tabular-nums text-slate-600 xl:col-start-3 xl:row-start-1 xl:text-left" dateTime={row.at}>
              {Number.isFinite(Date.parse(row.at)) ? activityTime.format(new Date(row.at)) : '—'}
            </time>
          </li>)}
        </ol>
      </>}
      <Link href={profileAuditHref(userId)} prefetch={false} className={`mt-2 -ml-2 ${profileActionClass}`}>在审计中心查看完整轨迹 →</Link>
    </ProfileSection>
  </>
}
