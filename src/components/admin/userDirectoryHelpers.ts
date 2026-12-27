import { z } from 'zod'
import { getUserRoleLabel } from '@/src/types/auth'

export type DirectoryUserRow = {
  profile_version?: string
  user_id: string
  role: string | null
  chinese_name: string | null
  full_name: string | null
  email: string | null
  phone: string | null
  gender: string | null
  title: string | null
  internal_number: string | null
  created_at: string | null
  is_offboarded: boolean
  offboarded_at?: string | null
  disabled: boolean
  isDormant?: boolean
  must_change_password?: boolean
  has_active_session?: boolean
  banned_until: string | null
  last_sign_in_at: string | null
}

export const assignmentImpactSchema = z.strictObject({
  stock_assignment_count: z.int().nonnegative(),
  future_assignment_count: z.int().nonnegative(),
  review_version: z.string().regex(/^[0-9a-f]{32}$/),
})
export const assignmentCountSchema = assignmentImpactSchema.extend({ user_id: z.string().min(1) })
export const assignmentPeriodSchema = z.object({ year: z.int().min(2000).max(2100), quarter: z.int().min(1).max(4) })
export const assignmentSnapshotSchema = z.object({
  period: assignmentPeriodSchema,
  assignments: z.array(assignmentCountSchema).refine(rows => new Set(rows.map(row => row.user_id)).size === rows.length),
})
export type AssignmentCountRecord = z.infer<typeof assignmentCountSchema>

export function reviewedImpact(row: AssignmentCountRecord) {
  const { stock_assignment_count, future_assignment_count, review_version } = row
  return { stock_assignment_count, future_assignment_count, review_version }
}

export type SortField = 'smart' | 'name' | 'role' | 'buildings' | 'last_login'
export type SortDirection = 'asc' | 'desc'

const ROLE_WEIGHT: Record<string, number> = { admin: 0, editor: 1, viewer: 2 }

export function userDisplayName(row: Pick<DirectoryUserRow, 'chinese_name' | 'full_name' | 'email'>) {
  return row.chinese_name || row.full_name || row.email || '未命名用户'
}

export function isUserDeparted(row: Pick<DirectoryUserRow, 'disabled' | 'is_offboarded'>): boolean {
  return Boolean(row.is_offboarded)
}

export function statusTier(row: Pick<DirectoryUserRow, 'disabled' | 'is_offboarded'>): number {
  return row.is_offboarded ? 2 : row.disabled ? 1 : 0
}

export function accountStatus(row: Pick<DirectoryUserRow, 'disabled' | 'is_offboarded'>) {
  return row.is_offboarded ? '已离职' : row.disabled ? '临时停用' : '在职'
}

export function canBatchManage(row: DirectoryUserRow, operatorId?: string) {
  return Boolean(operatorId && row.user_id !== operatorId && !row.disabled && !row.is_offboarded
    && ['viewer', 'editor', 'admin'].includes(row.role ?? ''))
}

export function assignmentTotal(countsByUser: Map<string, AssignmentCountRecord> | null, userId: string): number {
  const rec = countsByUser?.get(userId)
  return (rec?.stock_assignment_count ?? 0) + (rec?.future_assignment_count ?? 0)
}

export function sortUsers(
  rows: DirectoryUserRow[],
  field: SortField,
  direction: SortDirection,
  countsByUser: Map<string, AssignmentCountRecord> | null,
): DirectoryUserRow[] {
  const list = [...rows]
  const dir = direction === 'asc' ? 1 : -1

  list.sort((a, b) => {
    // 始终保持：在职 -> 临时停用 -> 已离职（离职永远沉底）
    const tierDiff = statusTier(a) - statusTier(b)
    if (tierDiff !== 0) return tierDiff

    if (field === 'smart') {
      // 已离职分组内：如仍有遗留楼宇则排前面，方便优先交接
      if (isUserDeparted(a)) {
        const assignDiff = assignmentTotal(countsByUser, b.user_id) - assignmentTotal(countsByUser, a.user_id)
        if (assignDiff !== 0) return assignDiff
      }
      const roleDiff = (ROLE_WEIGHT[a.role ?? ''] ?? 9) - (ROLE_WEIGHT[b.role ?? ''] ?? 9)
      if (roleDiff !== 0) return roleDiff
      const assignDiff = assignmentTotal(countsByUser, b.user_id) - assignmentTotal(countsByUser, a.user_id)
      if (assignDiff !== 0) return assignDiff
      return userDisplayName(a).localeCompare(userDisplayName(b), 'zh-CN')
    }

    if (field === 'name') {
      return dir * userDisplayName(a).localeCompare(userDisplayName(b), 'zh-CN')
    }
    if (field === 'role') {
      const diff = (ROLE_WEIGHT[a.role ?? ''] ?? 9) - (ROLE_WEIGHT[b.role ?? ''] ?? 9)
      return diff !== 0 ? dir * diff : userDisplayName(a).localeCompare(userDisplayName(b), 'zh-CN')
    }
    if (field === 'buildings') {
      const diff = assignmentTotal(countsByUser, a.user_id) - assignmentTotal(countsByUser, b.user_id)
      return diff !== 0 ? dir * diff : userDisplayName(a).localeCompare(userDisplayName(b), 'zh-CN')
    }
    // last_login
    const at = a.last_sign_in_at ? Date.parse(a.last_sign_in_at) : (direction === 'desc' ? -1 : Number.MAX_SAFE_INTEGER)
    const bt = b.last_sign_in_at ? Date.parse(b.last_sign_in_at) : (direction === 'desc' ? -1 : Number.MAX_SAFE_INTEGER)
    if (at !== bt) return dir * (at - bt)
    return userDisplayName(a).localeCompare(userDisplayName(b), 'zh-CN')
  })
  return list
}

export function formatCompactDateTime(value: string | null): string {
  if (!value) return '从未登录'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '—'
  const nowYear = new Intl.DateTimeFormat('en-CA', { year: 'numeric', timeZone: 'Asia/Shanghai' }).format(new Date())
  const dateYear = new Intl.DateTimeFormat('en-CA', { year: 'numeric', timeZone: 'Asia/Shanghai' }).format(date)
  return new Intl.DateTimeFormat('zh-CN', {
    ...(dateYear !== nowYear ? { year: 'numeric' as const } : {}),
    month: '2-digit',
    day: '2-digit',
    timeZone: 'Asia/Shanghai',
  }).format(date)
}

function csvCell(value: unknown): string {
  const str = String(value ?? '')
  return /[",\r\n]/.test(str) ? `"${str.replace(/"/g, '""')}"` : str
}

export function buildUserRosterCsv(
  rows: DirectoryUserRow[],
  countsByUser: Map<string, AssignmentCountRecord> | null,
  formatFullDate: (value: string | null) => string,
): string {
  const headers = ['中文名', '英文名', '职位', '分机号', '角色', '状态', '待改密', '邮箱', '手机号', '负责存量楼宇', '未来供应项', '最近登录', '建号时间']
  const lines = [headers.map(csvCell).join(',')]
  for (const row of rows) {
    const counts = countsByUser?.get(row.user_id)
    if (!counts) throw new Error('任务统计尚未完成，请刷新后再导出')
    lines.push([
      row.chinese_name ?? '',
      row.full_name ?? '',
      row.title ?? '',
      row.internal_number ?? '',
      getUserRoleLabel(row.role),
      accountStatus(row),
      row.must_change_password && !row.disabled && !row.is_offboarded ? '是' : '否',
      row.email ?? '',
      row.phone ?? '',
      counts.stock_assignment_count,
      counts.future_assignment_count,
      formatFullDate(row.last_sign_in_at),
      row.created_at ? formatFullDate(row.created_at) : '',
    ].map(csvCell).join(','))
  }
  return '\uFEFF' + lines.join('\r\n')
}
