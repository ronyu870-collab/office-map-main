'use client'

import * as React from 'react'
import Link from 'next/link'
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  ArrowUpDown,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  Copy,
  Download,
  KeyRound,
  LogOut,
  MoreHorizontal,
  Plus,
  RefreshCw,
  RotateCcw,
  ScanEye,
  Search,
  ShieldCheck,
  UserX,
  Users,
  X,
} from 'lucide-react'

import { useAdminEditProtection } from './AdminEditProtection'
import { UserProfileHeader } from './UserProfileHeader'
import { ProfileSection, UserPermissionsCard, UserRecentActivityCard, profileAuditHref } from './UserActivityOverview'
import { UserAssignmentsSection } from './UserAssignmentsSection'
import {
  accountStatus,
  assignmentSnapshotSchema,
  assignmentTotal,
  canBatchManage,
  reviewedImpact,
  buildUserRosterCsv,
  formatCompactDateTime,
  isUserDeparted,
  sortUsers,
  userDisplayName,
  type AssignmentCountRecord,
  type DirectoryUserRow,
  type SortDirection,
  type SortField,
} from './userDirectoryHelpers'
import { useAdminOperator } from '@/src/app/admin/adminOperatorEmail'
import { Button, Dialog, EmptyState, ErrorState, LoadingState } from '@/src/components/ui'
import { authFetch } from './adminRequest'
import { useFormDraft } from '@/src/hooks/useFormDraft'
import { DraftPicker, FormDraftPanel } from '@/src/components/drafts/FormDraftPanel'
import { useDraftTarget, useDraftEntry } from '@/src/hooks/useDraftTarget'
import { formDraft } from '@/src/lib/drafts/registry'
import { RolePermissionPanel } from './RolePermissionPanel'
import { useUserDirectoryLocation, type RoleFilter, type StatusFilter } from './useUserDirectoryLocation'
import { useStartUserSimulation } from './useStartUserSimulation'
import { usePermissionContext } from '@/src/lib/system-config/client'
import { evaluatePermission, explainPermission } from '@/src/lib/permissions'
import { getUserRoleLabel } from '@/src/types/auth'

type UserRole = 'admin' | 'editor' | 'viewer'
type DirectoryTab = 'directory' | 'permissions'

type UserRow = DirectoryUserRow
type AssignmentCounts = AssignmentCountRecord
type BatchKind = 'role_editor' | 'role_viewer' | 'offboard' | 'force_logout'
type BatchResult = {
  succeeded: number
  failed: Array<{ user: UserRow; message: string }>
}
type AssignmentState = { status: 'loading' | 'failed' } | { status: 'ready'; byUser: Map<string, AssignmentCounts>; period: { year: number; quarter: number } }

type UserForm = {
  role: UserRole
  chinese_name: string
  full_name: string
  email: string
  phone: string
  gender: string
  title: string
  internal_number: string
}

type OneTimeCredential = {
  email: string
  phone: string
  password: string
}

type CreateUserResult = {
  temporaryPassword: string
  success: boolean
  message: string
  userId: string
}

const EMPTY_FORM: UserForm = {
  role: 'viewer',
  chinese_name: '',
  full_name: '',
  email: '',
  phone: '',
  gender: '',
  title: '',
  internal_number: '',
}

// Keep one-time credentials, auth metadata and all directory-only fields outside both
// draft directions. Even a legacy or malformed draft cannot inject fields into a PATCH.
export function userProfileFields(input: UserForm): UserForm {
  const result = { ...EMPTY_FORM }
  for (const key of Object.keys(EMPTY_FORM) as (keyof UserForm)[]) {
    if (key === 'role') {
      if (['admin', 'viewer', 'editor'].includes(input.role)) result.role = input.role
    } else if (typeof input[key] === 'string') result[key] = input[key]
  }
  return result
}

const GENDER_OPTIONS = [
  { value: '', label: '未填写' },
  { value: 'M', label: '男' },
  { value: 'F', label: '女' },
] as const

function normalizeGenderValue(value: string | null | undefined): string {
  const raw = (value ?? '').trim()
  if (!raw) return ''
  const upper = raw.toUpperCase()
  if (upper === 'M' || upper === 'MALE' || raw === '男') return 'M'
  if (upper === 'F' || upper === 'FEMALE' || raw === '女') return 'F'
  return raw
}

function toForm(row: UserRow): UserForm {
  return {
    role: ['admin', 'editor', 'viewer'].includes(row.role ?? '') ? row.role as UserRole : 'viewer',
    chinese_name: row.chinese_name ?? '',
    full_name: row.full_name ?? '',
    email: row.email ?? '',
    phone: row.phone ?? '',
    gender: normalizeGenderValue(row.gender),
    title: row.title ?? '',
    internal_number: row.internal_number ?? '',
  }
}

const formFields = Object.keys(EMPTY_FORM) as (keyof UserForm)[]
function sameForm(left: UserForm, right: UserForm) {
  return formFields.every(field => left[field] === right[field])
}

function formatDateTime(value: string | null) {
  if (!value) return '从未登录'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '—'
  return new Intl.DateTimeFormat('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone: 'Asia/Shanghai',
  }).format(date)
}

function formatShortDate(value: string | null) {
  if (!value) return null
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return null
  return new Intl.DateTimeFormat('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    timeZone: 'Asia/Shanghai',
  }).format(date)
}

function formatRelativeDays(value: string | null) {
  if (!value) return ''
  const ms = Date.parse(value)
  if (Number.isNaN(ms)) return ''
  const days = Math.floor((Date.now() - ms) / 86_400_000)
  if (days <= 0) return '今天'
  if (days === 1) return '昨天'
  if (days < 30) return `${days}天前`
  if (days < 365) return `${Math.floor(days / 30)}月前`
  return `${Math.floor(days / 365)}年前`
}

async function createUser(form: UserForm): Promise<CreateUserResult> {
  return authFetch('/api/admin/create-user', {
    method: 'POST',
    body: JSON.stringify(form),
  })
}

async function resetUserPassword(userId: string) {
  return authFetch('/api/admin/reset-password', {
    method: 'POST',
    body: JSON.stringify({ userId }),
  })
}

function Field({
  label,
  field,
  form,
  setForm,
  required = false,
  type = 'text',
  placeholder,
}: {
  label: string
  field: keyof UserForm
  form: UserForm
  setForm: React.Dispatch<React.SetStateAction<UserForm>>
  required?: boolean
  type?: string
  placeholder?: string
}) {
  const isPhone = field === 'phone'
  return (
    <label className="block text-[12px] font-medium text-[#4b5563]">
      {label}
      <input
        required={required}
        type={type}
        placeholder={placeholder}
        inputMode={isPhone ? 'numeric' : undefined}
        pattern={isPhone ? '\\d{11}' : undefined}
        maxLength={isPhone ? 11 : undefined}
        value={form[field]}
        onChange={(event) => setForm((current) => ({ ...current, [field]: event.target.value }))}
        className="mt-1 h-9 w-full rounded-lg border border-[#e5e9f0] bg-[#f8fafc] px-2.5 text-[13px] text-[#111827] outline-none transition placeholder:text-[#9ca3af] hover:bg-[#f2f5f9] focus:border-[#003e7e]/45 focus:bg-white focus:ring-2 focus:ring-[var(--cd-color-focus)]"
      />
    </label>
  )
}

function RoleField({
  form,
  setForm,
}: {
  form: UserForm
  setForm: React.Dispatch<React.SetStateAction<UserForm>>
}) {
  return (
    <label className="block text-[12px] font-medium text-[#4b5563]">
      角色
      <select
        value={form.role}
        onChange={(event) => setForm((current) => ({ ...current, role: event.target.value as UserRole }))}
        className="mt-1 h-9 w-full rounded-lg border border-[#e5e9f0] bg-[#f8fafc] px-2.5 text-[13px] text-[#111827] outline-none transition hover:bg-[#f2f5f9] focus:border-[#003e7e]/45 focus:bg-white focus:ring-2 focus:ring-[var(--cd-color-focus)]"
      >
        <option value="viewer">查看用户</option>
        <option value="editor">编辑用户</option>
        <option value="admin">管理员</option>
      </select>
    </label>
  )
}

function GenderField({
  form,
  setForm,
}: {
  form: UserForm
  setForm: React.Dispatch<React.SetStateAction<UserForm>>
}) {
  const current = normalizeGenderValue(form.gender)
  return (
    <fieldset className="block">
      <legend className="text-[12px] font-medium text-[#4b5563]">性别</legend>
      <div className="mt-1 grid min-h-9 grid-cols-3 rounded-lg bg-[#f3f5f8] p-0.5">
        {GENDER_OPTIONS.map(option => {
          const active = current === option.value
          return (
            <button
              key={option.label}
              type="button"
              aria-pressed={active}
              onClick={() => setForm(state => ({ ...state, gender: option.value }))}
              className={`rounded-md text-[12.5px] font-medium transition focus-visible:outline-2 focus-visible:outline-[var(--cd-color-brand)] ${
                active
                  ? 'bg-white text-[#111827] shadow-[0_1px_2px_rgba(15,23,42,0.08)]'
                  : 'text-[#6b7280] hover:text-[#111827]'
              }`}
            >
              {option.label}
            </button>
          )
        })}
      </div>
    </fieldset>
  )
}

function SortableHeader({
  label,
  field,
  activeField,
  direction,
  onToggle,
}: {
  label: string
  field: SortField
  activeField: SortField
  direction: SortDirection
  onToggle: (field: SortField) => void
}) {
  const active = activeField === field
  return (
    <button
      type="button"
      onClick={() => onToggle(field)}
      className={`inline-flex items-center gap-1 rounded px-1 -mx-1 py-0.5 text-[12px] font-medium transition hover:text-[#111827] focus-visible:outline-2 focus-visible:outline-[var(--cd-color-brand)] ${
        active ? 'text-[#003e7e]' : 'text-[#6b7280]'
      }`}
    >
      {label}
      {active ? (
        direction === 'asc' ? <ArrowUp size={12} aria-hidden="true" /> : <ArrowDown size={12} aria-hidden="true" />
      ) : (
        <ArrowUpDown size={11} aria-hidden="true" className="opacity-35" />
      )}
    </button>
  )
}

export function UserManager({ initialDormant = false, initialUserId = null }: { initialDormant?: boolean; initialUserId?: string | null } = {}) {
  const targetDraft = useDraftTarget()
  const [activeTab, setActiveTab] = React.useState<DirectoryTab>('directory')
  const [selectedIds, setSelectedIds] = React.useState<Set<string>>(() => new Set())
  const [rowMenu, setRowMenu] = React.useState<{ user: UserRow; top: number; right: number } | null>(null)
  const [copiedCell, setCopiedCell] = React.useState<string>('')
  const [rows, setRows] = React.useState<UserRow[]>([])
  const [loading, setLoading] = React.useState(true)
  const [error, setError] = React.useState('')
  const [assignmentRead, setAssignmentState] = React.useState<AssignmentState>({ status: 'loading' })
  const [offboardReview, setOffboardReview] = React.useState<Array<{ user: UserRow; impact: AssignmentCounts }> | null>(null)
  const [batchResult, setBatchResult] = React.useState<BatchResult | null>(null)
  const batchPending = React.useRef(false)
  const directoryRequest = React.useRef<AbortController | null>(null)
  const assignmentRequest = React.useRef<AbortController | null>(null)
  const operator = useAdminOperator()
  const permissions = usePermissionContext()
  const canManage = evaluatePermission(permissions, 'manage')
  const { simulate, entering: simulatingId, isImpersonating, error: simulationError, clearError } = useStartUserSimulation(operator?.userId)
  const searchKey = operator ? `admin:user-search:${operator.userId}:${operator.sessionId}` : null
  const { userId: linkedUser, statusFilter, roleFilter, sortField, sortDirection, offboardedExpanded,
    search, changeText, update } = useUserDirectoryLocation(initialDormant, initialUserId, searchKey)
  const changeSearch = (text: string) => {
    changeText(text)
    update({ search: text ? 'local' : null })
    setSelectedIds(new Set())
  }
  const [newTask, setNewTask] = React.useState('')
  const [showCreate, setShowCreate] = React.useState(false)
  const [createForm, setCreateForm] = React.useState<UserForm>(EMPTY_FORM)
  const [copyStatus, setCopyStatus] = React.useState('')
  const [oneTimeCredential, setOneTimeCredential] = React.useState<OneTimeCredential | null>(null)
  // The live account status can change during an edit. Only a clean form
  // can adopt a refreshed profile as its optimistic write baseline.
  const [profileBase, setProfileBase] = React.useState<UserRow | null>(null)
  const latestProfile = profileBase && rows.find(row => row.user_id === profileBase.user_id)
  const selected = latestProfile ?? profileBase
  const [expandProfileOnOpen, setExpandProfileOnOpen] = React.useState(true)
  const [auditRevision, setAuditRevision] = React.useState(0)
  const profile = React.useRef<HTMLElement>(null)
  const directorySearch = React.useRef<HTMLLabelElement>(null)
  const selectedId = selected?.user_id
  const [editForm, setEditForm] = React.useState<UserForm>(EMPTY_FORM)
  const loadProfile = React.useCallback((row: UserRow) => {
    setProfileBase(row)
    setEditForm(toForm(row))
  }, [])
  const originalForm = profileBase ? toForm(profileBase) : EMPTY_FORM
  const profileDirty = profileBase !== null && !sameForm(editForm, originalForm)
  const profileConflict = profileBase !== null && (!latestProfile || latestProfile.role !== profileBase.role
    || latestProfile.profile_version !== profileBase.profile_version || !sameForm(toForm(latestProfile), originalForm))
  const roleOnly = editForm.role !== 'admin' && editForm.role !== originalForm.role
    && sameForm(editForm, { ...originalForm, role: editForm.role })
  const [busy, setBusy] = React.useState('')
  const [notice, setNotice] = React.useState<{ text: string; success: boolean } | null>(null)
  const showNotice = React.useCallback((text: string, success: boolean) => {
    setNotice({ text, success })
    window.setTimeout(() => setNotice(null), 5000)
  }, [])

  React.useEffect(() => {
    if (!rowMenu) return
    const close = () => setRowMenu(null)
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') close() }
    window.addEventListener('click', close)
    window.addEventListener('scroll', close, true)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('click', close)
      window.removeEventListener('scroll', close, true)
      window.removeEventListener('keydown', onKey)
    }
  }, [rowMenu])

  const fetchAssignmentCounts = React.useCallback(async () => {
    assignmentRequest.current?.abort()
    const controller = new AbortController()
    assignmentRequest.current = controller
    setAssignmentState({ status: 'loading' })
    try {
      const { period, assignments } = assignmentSnapshotSchema.parse(
        await authFetch('/api/admin/users?view=assignments', { signal: controller.signal }),
      )
      const byUser = new Map(assignments.map(row => [row.user_id, row]))
      if (!controller.signal.aborted) setAssignmentState({ status: 'ready', byUser, period })
    } catch {
      if (!controller.signal.aborted) setAssignmentState({ status: 'failed' })
    }
  }, [])

  const fetchUsers = React.useCallback(async (): Promise<UserRow[]> => {
    directoryRequest.current?.abort()
    const controller = new AbortController()
    directoryRequest.current = controller
    setLoading(true)
    setError('')
    void fetchAssignmentCounts()
    try {
      const data = await authFetch('/api/admin/users?view=directory', { signal: controller.signal })
      if (controller.signal.aborted) return []
      if (!Array.isArray(data.users)) throw new Error('用户列表加载失败')
      const users = data.users as UserRow[]
      setRows(users)
      setSelectedIds(prev => {
        if (!prev.size) return prev
        const valid = new Set(users.map(u => u.user_id))
        const next = new Set([...prev].filter(id => valid.has(id)))
        return next.size === prev.size ? prev : next
      })
      return users
    } catch (fetchError) {
      if (controller.signal.aborted) return []
      setRows([])
      setError(fetchError instanceof Error ? fetchError.message : '用户列表加载失败')
      return []
    } finally {
      if (!controller.signal.aborted) setLoading(false)
    }
  }, [fetchAssignmentCounts])

  // A new URL selects a profile without re-fetching the directory. Refreshes
  // of the same profile must never replace an in-progress edit.
  React.useEffect(() => {
    if (linkedUser === (selectedId ?? null)) return
    const target = rows.find(row => row.user_id === linkedUser)
    let cancelled = false
    queueMicrotask(() => {
      if (cancelled) return
      if (target) {
        setExpandProfileOnOpen(window.innerWidth >= 768 || (targetDraft?.form === 'userEdit' && targetDraft.parts[0] === linkedUser))
        loadProfile(target)
      } else setProfileBase(null)
    })
    return () => { cancelled = true }
  }, [linkedUser, selectedId, rows, loadProfile, targetDraft])

  React.useEffect(() => {
    let cancelled = false
    queueMicrotask(() => { if (!cancelled) void fetchUsers() })
    return () => {
      cancelled = true
      directoryRequest.current?.abort()
      assignmentRequest.current?.abort()
    }
  }, [fetchUsers])

  const assignmentState: AssignmentState = assignmentRead.status === 'ready' && rows.some(row => !assignmentRead.byUser.has(row.user_id))
    ? { status: 'failed' } : assignmentRead
  const countsByUser = assignmentState.status === 'ready' ? assignmentState.byUser : null
  const exportBlocked = loading || Boolean(busy) || !countsByUser
  const demoting = selected && !profileConflict && editForm.role === 'viewer' && selected.role !== 'viewer'
  const handoverRequired = demoting && (!countsByUser?.has(selected.user_id)
    || assignmentTotal(countsByUser, selected.user_id) > 0)

  const summary = React.useMemo(() => {
    let active = 0
    let activeAdmin = 0
    let activeEditor = 0
    let activeViewer = 0
    let offboarded = 0
    let disabled = 0
    let dormant = 0
    let pendingPassword = 0
    let handoverNeeded = 0
    for (const row of rows) {
      if (isUserDeparted(row)) {
        offboarded++
        if (assignmentTotal(countsByUser, row.user_id) > 0) handoverNeeded++
      } else if (row.disabled) {
        disabled++
      } else {
        active++
        if (row.role === 'admin') activeAdmin++
        else if (row.role === 'editor') activeEditor++
        else activeViewer++
      }
      if (row.isDormant && !row.disabled && !isUserDeparted(row)) dormant++
      if (row.must_change_password && !row.disabled && !isUserDeparted(row)) pendingPassword++
    }
    return { total: rows.length, active, activeAdmin, activeEditor, activeViewer, disabled, offboarded, dormant, pendingPassword, handoverNeeded }
  }, [rows, countsByUser])

  const visibleRows = React.useMemo(() => {
    const keyword = search.trim().toLowerCase()
    const filtered = rows.filter(row => {
      const departed = isUserDeparted(row)
      const inactive = departed || row.disabled
      if (statusFilter === 'active' && inactive) return false
      if (statusFilter === 'disabled' && (departed || !row.disabled)) return false
      if (statusFilter === 'offboarded' && !departed) return false
      if (statusFilter === 'dormant' && (!row.isDormant || inactive)) return false
      if (statusFilter === 'pending_password' && (!row.must_change_password || inactive)) return false
      if (roleFilter !== 'all' && row.role !== roleFilter) return false
      if (!keyword) return true
      return [
        row.chinese_name,
        row.full_name,
        row.email,
        row.phone,
        row.role,
        getUserRoleLabel(row.role),
        row.title,
        row.internal_number,
        accountStatus(row),
        row.must_change_password ? '待改密' : '',
      ].some(value => value?.toLowerCase().includes(keyword))
    })
    return sortUsers(filtered, sortField, sortDirection, countsByUser)
  }, [rows, search, statusFilter, roleFilter, sortField, sortDirection, countsByUser])

  const groupedVisible = React.useMemo(() => {
    const active: UserRow[] = []
    const offboarded: UserRow[] = []
    for (const row of visibleRows) {
      if (isUserDeparted(row)) offboarded.push(row)
      else active.push(row)
    }
    return { active, offboarded }
  }, [visibleRows])

  const showTierDividers = statusFilter === 'all' && !search.trim()
  const showOffboardedRows = !showTierDividers || offboardedExpanded || groupedVisible.active.length === 0

  const selectableRows = React.useMemo(
    () => canManage && !isImpersonating && !loading && !error
      ? visibleRows.filter(row => canBatchManage(row, operator?.userId)) : [],
    [canManage, isImpersonating, loading, error, visibleRows, operator?.userId],
  )
  const selectedRows = React.useMemo(
    () => selectableRows.filter(row => selectedIds.has(row.user_id)),
    [selectableRows, selectedIds],
  )

  const hasActiveFilters = statusFilter !== 'all' || roleFilter !== 'all' || sortField !== 'smart' || search.trim().length > 0

  React.useEffect(() => {
    if (!selectedId || !profile.current) return
    profile.current.scrollTop = 0
    profile.current.focus({ preventScroll: true })
  }, [selectedId])

  const toggleSort = (field: SortField) => {
    if (sortField === field && sortDirection === 'asc') {
      update({ sort: null, direction: null })
    } else {
      update({ sort: field, direction: sortField === field || field === 'name' || field === 'role' ? 'asc' : 'desc' })
    }
  }

  const openManager = (row: UserRow) => {
    if (row.user_id === selectedId || busy) return
    if (profileDirty && !window.confirm('用户资料尚未保存，放弃修改并切换用户？')) return
    clearError()
    update({ userId: row.user_id })
    setRowMenu(null)
    setExpandProfileOnOpen(window.innerWidth >= 768)
    loadProfile(row)
  }

  const openCreate = (task = crypto.randomUUID() as string) => {
    setNewTask(task)
    setNotice(null)
    setCreateForm(EMPTY_FORM)
    setShowCreate(true)
  }

  useDraftEntry(['rolePermission', 'userCreate'], target => {
    if (!canManage) return false
    if (target.form === 'rolePermission') setActiveTab('permissions')
    else if (/^[a-f\d-]{36}$/i.test(target.parts[0])) openCreate(target.parts[0])
    else return false
    return true
  })

  const createDirty = showCreate && (JSON.stringify(createForm) !== JSON.stringify(EMPTY_FORM))
  const createDraft = useFormDraft({
    form: formDraft('userCreate', newTask), enabled: canManage && showCreate, dirty: createDirty,
    value: userProfileFields(createForm), onRecover: value => setCreateForm(userProfileFields(value)),
  })
  const profileDraft = useFormDraft({
    form: formDraft('userEdit', selectedId ?? 'none'),
    enabled: canManage && !!selected && !selected.is_offboarded && (expandProfileOnOpen || profileDirty),
    dirty: profileDirty,
    value: { fields: userProfileFields(editForm), original: originalForm },
    onRecover: ({ fields, original }) => {
      if (!selected || !fields || !original) throw Error('无法核对用户资料。')
      const next = originalForm
      const changed = Object.entries(userProfileFields(fields)).filter(([key, value]) => original[key as keyof UserForm] !== value)
      setEditForm(userProfileFields({ ...next, ...Object.fromEntries(changed) }))
      if (changed.some(([key]) => next[key as keyof UserForm] !== original[key as keyof UserForm])) {
        showNotice('用户资料已变化，请核对修改后再保存。', false)
      }
    },
  })
  const { register } = useAdminEditProtection()
  React.useEffect(() => {
    if (!createDirty && !profileDirty && !busy) return
    return register(Symbol('user-profile'), async () => !busy && window.confirm('用户资料尚未保存，放弃修改并离开？'))
  }, [createDirty, profileDirty, register, busy])

  const closeCreate = () => {
    if (busy || (createDirty && !window.confirm('新用户资料尚未保存，放弃填写？'))) return
    setShowCreate(false)
  }
  const closeManager = () => {
    if (busy) return
    if (profileDirty && !window.confirm('用户资料尚未保存，放弃修改并关闭？')) return
    update({ userId: null })
    setProfileBase(null)
    requestAnimationFrame(() => directorySearch.current?.querySelector('input')?.focus({ preventScroll: true }))
  }

  const handleCopyCell = async (key: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value)
      setCopiedCell(key)
      window.setTimeout(() => setCopiedCell(current => current === key ? '' : current), 1400)
    } catch { /* ignore */ }
  }

  const handleExportCsv = (targetRows: UserRow[]) => {
    if (exportBlocked || !targetRows.length || targetRows.some(user => !countsByUser?.has(user.user_id))) {
      showNotice('任务统计未就绪，请重试统计后再导出', false)
      return
    }
    try {
      const csv = buildUserRosterCsv(targetRows, countsByUser, formatDateTime)
      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      const stamp = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' }).format(new Date())
      a.href = url
      a.download = `用户花名册_${stamp}.csv`
      document.body.appendChild(a)
      a.click()
      a.remove()
      URL.revokeObjectURL(url)
      showNotice(`已导出 ${targetRows.length} 名用户名单（CSV）`, true)
    } catch {
      showNotice('名单导出未完成，请重试', false)
    }
  }

  const handleCreate = async (event: React.FormEvent) => {
    event.preventDefault()
    const phone = createForm.phone.trim()
    if (!/^\d{11}$/.test(phone)) {
      showNotice('请输入有效的 11 位手机号', false)
      return
    }
    if (busy || createDraft.busy || createDraft.offered) return
    if (createForm.role === 'admin' && !window.confirm(
      `确认将 ${createForm.chinese_name.trim() || createForm.full_name.trim() || createForm.email.trim()}（${createForm.email.trim()}）创建为管理员？\n该账号将能管理用户、权限及项目分配。`,
    )) return
    setBusy('create')
    try {
      const revision = await createDraft.prepare(userProfileFields(createForm))
      const result = await createUser({ ...userProfileFields(createForm), phone })
      await createDraft.complete(revision)
      setShowCreate(false)
      setCopyStatus('')
      setOneTimeCredential({ email: createForm.email.trim(), phone, password: result.temporaryPassword })
      setCreateForm(EMPTY_FORM)

      const refreshedUsers = await fetchUsers()
      const createdUser = refreshedUsers.find((row) => row.user_id === result.userId)
      if (!createdUser) {
        showNotice('用户已创建，但列表刷新失败，请点击刷新后核对', false)
      } else {
        showNotice('用户创建成功', true)
      }
    } catch (createError) {
      showNotice(createError instanceof Error ? createError.message : '创建失败', false)
    } finally {
      setBusy('')
    }
  }

  const saveProfile = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!profileBase || !selected || selected.is_offboarded || busy || handoverRequired || !profileDirty || profileConflict || profileDraft.busy || profileDraft.offered) return
    const phone = editForm.phone.trim()
    if (!roleOnly && !/^\d{11}$/.test(phone)) {
      showNotice('请输入有效的 11 位手机号', false)
      return
    }
    const { role: requestedRole, ...profileFields } = editForm
    const currentRole = profileBase.role ?? 'viewer'
    if (requestedRole !== currentRole) {
      const currentRoleLabel = getUserRoleLabel(currentRole)
      const requestedRoleLabel = getUserRoleLabel(requestedRole)
      if (!window.confirm(`确认将「${userDisplayName(selected)}」的角色从「${currentRoleLabel}」改为「${requestedRoleLabel}」？`)) return
    }
    setBusy('profile')
    try {
      const revision = await profileDraft.prepare({ fields: userProfileFields(editForm), original: originalForm })
      const change = { userId: profileBase.user_id, expectedRole: profileBase.role, role: requestedRole }
      await authFetch('/api/admin/users', {
        method: 'PATCH',
        body: JSON.stringify(roleOnly
          ? { action: 'update_role', ...change }
          : { action: 'update_profile', ...change, ...profileFields, phone,
              expectedProfileVersion: profileBase.profile_version, expectedEmail: profileBase.email }),
      })
      const refreshedUsers = await fetchUsers()
      const savedUser = refreshedUsers.find((row) => row.user_id === selected.user_id)
      if (!savedUser) {
        throw new Error('保存后无法重新读取该用户，请刷新用户列表后核对')
      }
      if (savedUser.role !== requestedRole) {
        const actualRole = getUserRoleLabel(savedUser.role)
        throw new Error(`保存未生效，当前角色仍为「${actualRole}」；请刷新后重试`)
      }
      if (!roleOnly) {
        const confirmed = toForm(savedUser)
        if (!formFields.every(field => confirmed[field].trim() === editForm[field].trim())) {
          throw new Error('保存后的资料与本次修改不一致，请核对最新资料。')
        }
      }
      if (!await profileDraft.completeIfCurrent(revision)) {
        showNotice('本次资料已更新，后续输入仍保留，请再次核对。', true)
        return
      }
      showNotice('用户资料和角色已更新', true)
      setAuditRevision(value => value + 1)
      loadProfile(savedUser)
    } catch (saveError) {
      showNotice(saveError instanceof Error ? saveError.message : '保存失败', false)
    } finally {
      setBusy('')
    }
  }

  const refreshAfterAccountAction = async (target: UserRow) => {
    const refreshed = await fetchUsers()
    const latest = refreshed.find(row => row.user_id === target.user_id)
    if (latest && selected?.user_id === latest.user_id && !profileDirty) loadProfile(latest)
    return latest
  }

  const reloadProfile = async () => {
    if (busy || !selected) return
    if (latestProfile) {
      if (!profileDirty || window.confirm('确认放弃当前草稿并载入最新资料？')) loadProfile(latestProfile)
      return
    }
    setBusy('refresh')
    try { await refreshAfterAccountAction(selected) } finally { setBusy('') }
  }

  const forceLogoutFor = async (target: UserRow) => {
    if (busy || target.user_id === operator?.userId || target.disabled || isUserDeparted(target)) return
    if (!window.confirm(`确认强制「${userDisplayName(target)}」下线？\n\n当前登录会话将立即失效，对方下次操作需重新输入凭据登录。`)) return
    setBusy('logout')
    try {
      const result = await authFetch('/api/admin/users', {
        method: 'PATCH',
        body: JSON.stringify({ action: 'force_logout', userId: target.user_id }),
      })
      showNotice(result.message || '已强制下线', true)
      setAuditRevision(value => value + 1)
      setProfileBase(current => current?.user_id === target.user_id ? { ...current, has_active_session: false } : current)
      await refreshAfterAccountAction(target)
    } catch (logoutError) {
      showNotice(logoutError instanceof Error ? logoutError.message : '强制下线失败', false)
    } finally {
      setBusy('')
    }
  }

  const changeAccountStatus = async (target: UserRow) => {
    if (busy || !operator?.userId || target.user_id === operator.userId || target.is_offboarded) return
    const disabled = !target.disabled
    const effect = disabled ? '登录将立即停用，项目分配和历史记录保留。' : '该账号可重新登录并使用原角色权限。'
    if (!window.confirm(`确认${disabled ? '临时停用' : '重新启用'}「${userDisplayName(target)}」（${target.email || target.user_id}）？\n${effect}`)) return
    setBusy('status')
    try {
      const result = await authFetch('/api/admin/users', {
        method: 'PATCH', body: JSON.stringify({ action: 'set_status', userId: target.user_id, disabled }),
      })
      const latest = await refreshAfterAccountAction(target)
      if (latest?.is_offboarded || latest?.disabled !== disabled) {
        throw new Error('已提交账号状态变更，请刷新列表核对最新状态')
      }
      setAuditRevision(value => value + 1)
      showNotice(result.message, true)
    } catch (statusError) {
      showNotice(statusError instanceof Error ? statusError.message : '未确认账号状态，请刷新核对', false)
    } finally { setBusy('') }
  }

  const resetPasswordFor = async (target: UserRow) => {
    if (busy || target.disabled || target.is_offboarded) return
    if (!window.confirm(`确认重置「${userDisplayName(target)}」的密码吗？\n\n系统将生成临时密码，对方首次登录后必须修改。`)) return
    setBusy('password')
    try {
      const { temporaryPassword } = await resetUserPassword(target.user_id)
      setCopyStatus('')
      setAuditRevision(value => value + 1)
      setProfileBase(current => current?.user_id === target.user_id ? { ...current, must_change_password: true } : current)
      setRows(current => current.map(row => row.user_id === target.user_id ? { ...row, must_change_password: true } : row))
      setOneTimeCredential({
        email: target.email ?? '',
        phone: target.phone ?? '',
        password: temporaryPassword,
      })
      await refreshAfterAccountAction(target)
      setRows(current => current.map(row => row.user_id === target.user_id ? { ...row, must_change_password: true } : row))
    } catch (resetError) {
      showNotice(resetError instanceof Error ? resetError.message : '重置失败', false)
    } finally {
      setBusy('')
    }
  }

  const runBatchAction = async (kind: BatchKind, confirmed = false) => {
    if (busy || batchPending.current || !selectedRows.length) return
    const nextRole = kind === 'role_editor' ? 'editor' : kind === 'role_viewer' ? 'viewer' : null
    const targets = selectedRows.filter(user => !nextRole || user.role !== nextRole)
    if (!targets.length) {
      showNotice('所选用户已经是目标角色，无需修改', true)
      return
    }
    if (kind === 'offboard' || nextRole === 'viewer') {
      if (!countsByUser || targets.some(user => !countsByUser.has(user.user_id))) {
        setOffboardReview(null)
        showNotice('请先完成任务统计，再核对名下项目', false)
        return
      }
    }
    if (kind === 'offboard') {
      const reviewed = targets.map(user => ({ user, impact: countsByUser!.get(user.user_id)! }))
      if (!confirmed) {
        setOffboardReview(reviewed)
        return
      }
      const reviewedById = new Map(offboardReview?.map(item => [item.user.user_id, item]))
      if (reviewedById.size !== reviewed.length || reviewed.some(({ user, impact }) => {
        const item = reviewedById.get(user.user_id)
        return !item || item.user.role !== user.role || item.impact.review_version !== impact.review_version
          || item.impact.stock_assignment_count !== impact.stock_assignment_count
          || item.impact.future_assignment_count !== impact.future_assignment_count
      })) {
        setOffboardReview(null)
        showNotice('可操作人员或任务已变化，请重新选择和核对', false)
        return
      }
    } else {
      const action = nextRole ? `设为「${getUserRoleLabel(nextRole)}」` : '强制下线'
      const names = targets.map(user => `${userDisplayName(user)}（${user.email || user.user_id}）`).join('、')
      const handovers = nextRole === 'viewer' && targets.some(user => assignmentTotal(countsByUser, user.user_id) > 0)
      if (!window.confirm(`确认将以下 ${targets.length} 人${action}？\n${names}${handovers ? '\n仍有项目的人员将跳过，交接后可重试。' : ''}`)) return
    }
    batchPending.current = true
    setBusy('batch')
    setNotice(null)
    const failed: BatchResult['failed'] = []
    try {
      for (const user of targets) {
        try {
          if (nextRole === 'viewer' && assignmentTotal(countsByUser, user.user_id) > 0) {
            throw new Error('名下仍有项目，请从用户详情交接后再设为查看用户')
          }
          const payload = nextRole
            ? { action: 'update_role', userId: user.user_id, role: nextRole, expectedRole: user.role }
            : kind === 'offboard'
              ? { action: 'offboard', userId: user.user_id, expectedImpact: reviewedImpact(countsByUser!.get(user.user_id)!) }
              : { action: 'force_logout', userId: user.user_id }
          const result = await authFetch('/api/admin/users', { method: 'PATCH', body: JSON.stringify(payload) })
          if (result.success !== true) throw new Error('未确认操作结果，请刷新核对')
        } catch (err) {
          failed.push({ user, message: err instanceof Error ? err.message : '未确认操作结果' })
        }
      }
      setSelectedIds(new Set())
      await fetchUsers()
      const succeeded = targets.length - failed.length
      if (failed.length) setBatchResult({ succeeded, failed })
      else showNotice(`批量操作完成，共更新 ${succeeded} 人`, true)
    } finally {
      batchPending.current = false
      setOffboardReview(null)
      setBusy('')
    }
  }

  const offboardUser = async (target: UserRow) => {
    if (busy || !operator?.userId || target.is_offboarded || target.user_id === operator.userId) return
    if (selected?.user_id === target.user_id && profileDirty && !window.confirm('用户资料尚未保存，放弃修改并继续？')) return
    setBusy('offboard')
    try {
      const snapshot = assignmentSnapshotSchema.safeParse(await authFetch('/api/admin/users?view=assignments'))
      if (!snapshot.success) throw new Error('无法确认释放数量，请刷新重试')
      const counts = snapshot.data.assignments.find(row => row.user_id === target.user_id)
      if (!counts) throw new Error('无法确认释放数量，请刷新重试')
      if (!window.confirm(`确认将「${userDisplayName(target)}」（${target.email || target.user_id}）标记为已离职？\n将立即停用登录，释放存量楼宇 ${counts.stock_assignment_count} 栋、${snapshot.data.period.year}Q${snapshot.data.period.quarter} 起的未来供应 ${counts.future_assignment_count} 项。全部历史记录保留。`)) return
      const result = await authFetch('/api/admin/users', {
        method: 'PATCH', body: JSON.stringify({ action: 'offboard', userId: target.user_id, expectedImpact: reviewedImpact(counts) }),
      })
      if (selected?.user_id === target.user_id) {
        const departed = { ...target, is_offboarded: true, disabled: true, has_active_session: false }
        loadProfile(departed)
        setRows(current => current.map(row => row.user_id === target.user_id ? departed : row))
      }
      setAuditRevision(value => value + 1)
      showNotice(result.message, true)
      await fetchUsers()
    } catch (offboardError) {
      showNotice(offboardError instanceof Error ? offboardError.message : '离职操作未确认，请重试', false)
    } finally {
      setBusy('')
    }
  }

  async function copyCredential() {
    if (!oneTimeCredential) return
    try {
      await navigator.clipboard.writeText(`邮箱：${oneTimeCredential.email}\n手机号：${oneTimeCredential.phone}\n临时密码：${oneTimeCredential.password}`)
      setCopyStatus('已复制登录信息')
    } catch {
      setCopyStatus('复制失败，请手动选择登录信息')
    }
  }

  const resetAllFilters = () => {
    update({ filter: null, role: null, sort: null, direction: null, search: null, expanded: null })
    changeText('')
    setSelectedIds(new Set())
  }

  const adminAi = explainPermission({ ...permissions, role: 'admin' }, 'ai_chat')
  const aiSummaryLabel = !adminAi.allowed ? adminAi.reason
    : evaluatePermission({ ...permissions, role: 'editor' }, 'ai_chat') ? 'AI 已向编辑开放' : 'AI 仅管理员可用'

  const statusTabs: Array<{ id: StatusFilter; label: string; count: number; show?: boolean; warn?: boolean }> = [
    { id: 'all', label: '全部', count: summary.total },
    { id: 'active', label: '在职', count: summary.active },
    { id: 'disabled', label: '临时停用', count: summary.disabled },
    { id: 'offboarded', label: '已离职', count: summary.offboarded },
    { id: 'dormant', label: statusFilter === 'dormant' ? '超180天未登录 · 取消筛选' : '超180天', count: summary.dormant },
    { id: 'pending_password', label: '待改密', count: summary.pendingPassword, show: summary.pendingPassword > 0 || statusFilter === 'pending_password' },
  ]

  const allSelectableChecked = selectableRows.length > 0 && selectableRows.every(r => selectedIds.has(r.user_id))
  const retryIds = new Set(batchResult?.failed.map(item => item.user.user_id))
  const retryable = selectableRows.filter(row => retryIds.has(row.user_id))
  const selectedIndex = selected ? visibleRows.findIndex(r => r.user_id === selected.user_id) : -1
  const prevUser = selectedIndex > 0 ? visibleRows[selectedIndex - 1] : null
  const nextUser = selectedIndex >= 0 && selectedIndex < visibleRows.length - 1 ? visibleRows[selectedIndex + 1] : null

  const renderUserRow = (row: UserRow) => {
    const counts = countsByUser?.get(row.user_id)
    const stockCount = counts?.stock_assignment_count ?? 0
    const futureCount = counts?.future_assignment_count ?? 0
    const totalCount = stockCount + futureCount
    const departed = isUserDeparted(row)
    const muted = departed || row.disabled
    const needsHandover = departed && totalCount > 0
    const relativeLogin = formatRelativeDays(row.last_sign_in_at)
    const canSelect = canManage && !isImpersonating && canBatchManage(row, operator?.userId)
    const checked = canSelect && selectedIds.has(row.user_id)
    const canQuickSimulate = Boolean(
      operator?.userId
      && operator.userId !== row.user_id
      && !muted
      && row.role
      && !isImpersonating,
    )

    return (
      <tr
        key={row.user_id}
        className={`group grid grid-cols-[auto_1fr_auto] items-center gap-x-2 px-3 py-2 transition-colors md:table-row ${
          checked
            ? 'bg-[#eef4fb]/70'
            : muted
              ? 'bg-[#fafbfc] hover:bg-[#f4f6fa]'
              : 'bg-white hover:bg-[#f8fafd]'
        }`}
      >
        <td className="row-start-1 flex min-h-11 min-w-7 items-center justify-center md:table-cell md:w-7 md:py-2 md:pl-3 md:pr-1">
          {canSelect ? (
            <input
              type="checkbox"
              aria-label={`选择 ${userDisplayName(row)}`}
              checked={checked}
              disabled={Boolean(busy)}
              onChange={event => {
                setSelectedIds(prev => {
                  const next = new Set(prev)
                  if (event.target.checked) next.add(row.user_id)
                  else next.delete(row.user_id)
                  return next
                })
              }}
              className="h-3.5 w-3.5 rounded border-slate-300 accent-[#003e7e]"
            />
          ) : null}
        </td>

        <td className="col-start-2 min-w-0 py-1 md:whitespace-nowrap md:px-1.5 md:py-2">
          <div className={`inline text-[13.5px] font-medium tracking-[-0.01em] ${muted ? 'text-[#6b7280]' : 'text-[#111827]'}`}>
            {userDisplayName(row)}
          </div>
          {row.full_name && row.chinese_name && (
            <span data-user-english-name className="ml-1.5 text-[12.5px] text-[#8a94a6]">
              {row.full_name}
            </span>
          )}
          <details className="mt-0.5 text-sm text-slate-600 md:hidden">
            <summary className="min-h-11 cursor-pointer rounded-md py-2 text-xs font-medium text-[#003e7e] focus-visible:outline-2">详情</summary>
            <div className="space-y-0.5 pb-1.5 text-xs text-[#6b7280]">
              {row.title && <p>{row.title}{row.internal_number ? ` · ${row.internal_number}` : ''}</p>}
              <p>{row.email || '—'}{row.phone ? ` · ${row.phone}` : ''}</p>
              <p>负责楼宇 · {assignmentState.status === 'ready' ? `${stockCount} 存量 · ${futureCount} 未来` : assignmentState.status === 'loading' ? '统计加载中…' : '—'}</p>
              <p>最近登录 · {formatDateTime(row.last_sign_in_at)}</p>
            </div>
          </details>
        </td>

        <td className="hidden max-w-[130px] truncate px-1.5 py-2 text-[12.5px] text-[#4b5563] md:table-cell" title={[row.title, row.internal_number].filter(Boolean).join(' · ')}>
          <span>{row.title || '—'}</span>
          {row.internal_number && <span className="ml-1 text-[12px] tabular-nums text-[#9ca3af]">{row.internal_number}</span>}
        </td>

        <td className="row-start-2 md:whitespace-nowrap md:px-1.5 md:py-2">
          <div className="inline-flex flex-wrap items-center gap-1 md:flex-nowrap">
            <span className={`inline-flex items-center gap-1.5 text-[12.5px] ${departed ? 'text-[#9ca3af]' : 'text-[#374151]'}`}>
              <span
                aria-hidden="true"
                className={`h-1.5 w-1.5 shrink-0 rounded-full ${departed ? 'bg-rose-400' : row.disabled ? 'bg-amber-500' : 'bg-emerald-500'}`}
              />
              {accountStatus(row)}
            </span>
            {needsHandover && (
              <span className="inline-block rounded-full bg-amber-50 px-1.5 py-0.5 text-xs font-medium text-amber-700" title="离职账号仍分配有楼宇，建议释放交接">
                仍挂楼
              </span>
            )}
            {row.must_change_password && !muted && (
              <span className="inline-block rounded-full bg-sky-50 px-1.5 py-0.5 text-xs font-medium text-sky-700">
                待改密
              </span>
            )}
            {row.isDormant && !muted && (
              <span className="inline-block rounded-full bg-amber-50 px-1.5 py-0.5 text-xs font-medium text-amber-700">
                超180天未登录
              </span>
            )}
          </div>
        </td>

        <td className="row-start-2 md:whitespace-nowrap md:px-1.5 md:py-2">
          <span className={`text-[12.5px] ${row.role === 'admin' ? 'font-medium text-[#003e7e]' : row.role === 'editor' ? 'text-[#374151]' : 'text-[#6b7280]'}`}>
            {getUserRoleLabel(row.role)}
          </span>
        </td>

        <td className="hidden max-w-[172px] whitespace-nowrap px-1.5 py-2 text-[12.5px] text-[#4b5563] md:table-cell">
          {row.email ? (
            <span className="inline-flex max-w-full items-center gap-0.5">
              <span className="truncate" title={row.email}>{row.email}</span>
              <button
                type="button"
                title="复制邮箱"
                aria-label={`复制 ${userDisplayName(row)} 的邮箱`}
                onClick={() => void handleCopyCell(`email:${row.user_id}`, row.email!)}
                className="shrink-0 rounded p-0.5 text-[#9ca3af] opacity-0 transition hover:bg-slate-200/70 hover:text-[#374151] group-hover:opacity-100 focus:opacity-100"
              >
                {copiedCell === `email:${row.user_id}` ? <Check size={11} className="text-emerald-600" /> : <Copy size={11} />}
              </button>
            </span>
          ) : '—'}
        </td>

        <td className="hidden whitespace-nowrap px-1.5 py-2 text-[12.5px] tabular-nums text-[#6b7280] xl:table-cell">
          {row.phone ? (
            <span className="inline-flex items-center gap-0.5">
              <span>{row.phone}</span>
              <button
                type="button"
                title="复制手机号"
                aria-label={`复制 ${userDisplayName(row)} 的手机号`}
                onClick={() => void handleCopyCell(`phone:${row.user_id}`, row.phone!)}
                className="rounded p-0.5 text-[#9ca3af] opacity-0 transition hover:bg-slate-200/70 hover:text-[#374151] group-hover:opacity-100 focus:opacity-100"
              >
                {copiedCell === `phone:${row.user_id}` ? <Check size={11} className="text-emerald-600" /> : <Copy size={11} />}
              </button>
            </span>
          ) : '—'}
        </td>

        <td className="hidden whitespace-nowrap px-1.5 py-2 text-[12.5px] tabular-nums md:table-cell">
          {assignmentState.status === 'loading' ? (
            <span className="text-[#9ca3af]">统计加载中…</span>
          ) : assignmentState.status === 'failed' ? (
            <span className="text-[#9ca3af]">—</span>
          ) : totalCount === 0 ? (
            <span className="text-[#d1d5db]">—</span>
          ) : (
            <button
              type="button"
              onClick={() => openManager(row)}
              title="点击查看名下楼宇明细"
              className={`rounded px-1.5 -mx-1.5 py-0.5 text-left transition hover:bg-[#eef4fb] ${needsHandover ? 'font-medium text-amber-700' : 'text-[#4b5563]'}`}
            >
              <span className={`font-medium ${needsHandover ? 'text-amber-700' : 'text-[#111827]'}`}>{stockCount} 个存量</span>
              {futureCount > 0 && <span className="ml-1 text-[#9ca3af]">/ {futureCount} 未来</span>}
            </button>
          )}
        </td>

        <td className="hidden whitespace-nowrap px-1.5 py-2 text-[12.5px] tabular-nums text-[#6b7280] md:table-cell" title={formatDateTime(row.last_sign_in_at)}>
          <span>{formatCompactDateTime(row.last_sign_in_at)}</span>
          {relativeLogin && <span className="ml-1 text-[12px] text-[#9ca3af]">{relativeLogin}</span>}
        </td>

        <td className="col-start-3 row-start-1 row-span-2 whitespace-nowrap text-right md:pl-1 md:pr-2.5 md:py-2">
          <div className="inline-flex items-center justify-end gap-0.5">
            {canQuickSimulate && (
              <button
                type="button"
                title={`模拟 ${userDisplayName(row)} 的视角`}
                aria-label={`模拟 ${userDisplayName(row)}`}
                disabled={Boolean(busy) || Boolean(simulatingId)}
                onClick={() => void simulate({ id: row.user_id, name: userDisplayName(row), disabled: row.disabled })}
                className="inline-flex h-11 w-11 items-center justify-center rounded-md text-[13px] font-medium text-[#003e7e] transition hover:bg-[#eef4fb] hover:text-[#003e7e] focus-visible:outline-2 focus-visible:outline-[var(--cd-color-brand)] disabled:opacity-40 md:h-7 md:w-7 md:text-slate-500"
              >
                <ScanEye className="hidden md:block" size={14} aria-hidden="true" />
                <span className="md:hidden">模拟</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => openManager(row)}
              disabled={Boolean(busy)}
              className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-md px-2 text-[12.5px] font-medium text-[#003e7e] transition hover:bg-[#eef4fb] focus-visible:outline-2 focus-visible:outline-[var(--cd-color-brand)] md:min-h-0 md:h-7"
            >
              管理
            </button>
            {!departed && (
              <button
                type="button"
                aria-label={`更多操作 ${userDisplayName(row)}`}
                title="更多快捷操作"
                disabled={Boolean(busy)}
                onClick={event => {
                  event.stopPropagation()
                  const rect = event.currentTarget.getBoundingClientRect()
                  setRowMenu(current => current?.user.user_id === row.user_id ? null : {
                    user: row,
                    top: Math.min(rect.bottom + 4, window.innerHeight - 170),
                    right: Math.max(12, window.innerWidth - rect.right),
                  })
                }}
                className="hidden h-7 w-7 items-center justify-center rounded-md text-[#9ca3af] transition hover:bg-[#f3f5f8] hover:text-[#111827] group-hover:text-[#6b7280] md:inline-flex"
              >
                <MoreHorizontal size={14} aria-hidden="true" />
              </button>
            )}
          </div>
        </td>
      </tr>
    )
  }

  return (
    <div className="flex h-full min-h-0 w-full flex-col gap-3 px-4 py-3.5 sm:px-6 sm:py-4">
      {!selected && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#e8ecf2] pb-2.5">
          <div className="flex items-center gap-5" role="tablist" aria-label="用户与权限视图">
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'directory'}
              onClick={() => setActiveTab('directory')}
              className={`relative inline-flex items-center gap-1.5 pb-1 text-[14px] font-medium transition ${
                activeTab === 'directory'
                  ? 'text-[#111827] after:absolute after:inset-x-0 after:-bottom-[11px] after:h-[2px] after:rounded-full after:bg-[#003e7e]'
                  : 'text-[#6b7280] hover:text-[#111827]'
              }`}
            >
              <Users size={15} aria-hidden="true" className={activeTab === 'directory' ? 'text-[#003e7e]' : 'text-[#9ca3af]'} />
              人员目录
              {!loading && !error && (
                <span className="text-[12.5px] font-normal tabular-nums text-[#8a94a6]">{rows.length}</span>
              )}
            </button>
            {canManage && (
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'permissions'}
                onClick={() => setActiveTab('permissions')}
                className={`relative inline-flex items-center gap-1.5 pb-1 text-[14px] font-medium transition ${
                  activeTab === 'permissions'
                    ? 'text-[#111827] after:absolute after:inset-x-0 after:-bottom-[11px] after:h-[2px] after:rounded-full after:bg-[#003e7e]'
                    : 'text-[#6b7280] hover:text-[#111827]'
                }`}
              >
                <ShieldCheck size={15} aria-hidden="true" className={activeTab === 'permissions' ? 'text-[#003e7e]' : 'text-[#9ca3af]'} />
                角色权限规则
                <span className="hidden items-center gap-1 rounded-full bg-[#eef4fb] px-2 py-0.5 text-xs font-normal text-[#003e7e] sm:inline-flex">
                  {aiSummaryLabel}
                </span>
              </button>
            )}
          </div>

          {activeTab === 'directory' && (
            <div className="flex items-center gap-1">
              <button
                type="button"
                disabled={exportBlocked || visibleRows.length === 0}
                onClick={() => handleExportCsv(visibleRows)}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-[12.5px] font-medium text-[#4b5563] transition hover:bg-[#eef1f6] hover:text-[#111827] disabled:opacity-40"
              >
                <Download size={13.5} aria-hidden="true" />
                导出名单
              </button>
              <button
                type="button"
                onClick={() => void fetchUsers()}
                disabled={loading || Boolean(busy)}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-[12.5px] font-medium text-[#4b5563] transition hover:bg-[#eef1f6] hover:text-[#111827] disabled:opacity-40"
              >
                <RefreshCw size={13} aria-hidden="true" className={loading ? 'animate-spin' : undefined} />
                {loading ? '加载中…' : '刷新'}
              </button>
              <Button type="button" size="sm" className="ml-1 h-8 rounded-lg px-3 text-[12.5px] font-medium shadow-[0_1px_2px_rgba(0,62,126,0.18)]" disabled={Boolean(busy)} onClick={() => openCreate()}>
                <Plus size={14} aria-hidden="true" />
                新增用户
              </Button>
            </div>
          )}
        </div>
      )}

      {notice && (
        <div
          role="status"
          className={`flex items-center justify-between gap-3 rounded-lg border px-3 py-1.5 text-xs ${
            notice.success
              ? 'border-emerald-200 bg-emerald-50/90 text-emerald-800'
              : 'border-red-200 bg-red-50/90 text-red-800'
          }`}
        >
          <span>{notice.text}</span>
          <button type="button" aria-label="关闭提示" onClick={() => setNotice(null)} className="rounded p-0.5 opacity-70 hover:opacity-100">
            <X size={13} aria-hidden="true" />
          </button>
        </div>
      )}

      {!selected && activeTab === 'directory' && linkedUser && !loading && !error && !rows.some(row => row.user_id === linkedUser) && (
        <div role="status" className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-amber-50 px-3 text-sm text-amber-900">
          <span>当前目录中未找到该用户，请核对链接或刷新列表。</span>
          <button type="button" onClick={() => update({ userId: null })} className="min-h-11 px-2 font-medium underline">
            返回用户列表
          </button>
        </div>
      )}

      {!selected && activeTab === 'directory' && simulationError && (
        <div role="alert" className="flex items-center justify-between gap-3 rounded-lg bg-red-50 px-3 py-1.5 text-sm text-red-800">
          <span>未能进入模拟。{simulationError}</span>
          <button type="button" aria-label="关闭模拟错误" onClick={clearError} className="inline-flex min-h-11 min-w-11 items-center justify-center rounded">
            <X size={16} aria-hidden="true" />
          </button>
        </div>
      )}

      {!selected && activeTab === 'permissions' ? (
        <div className="min-h-0 flex-1 overflow-y-auto pb-2">
          <RolePermissionPanel />
        </div>
      ) : selected ? (
        <article
          ref={profile}
          tabIndex={-1}
          aria-labelledby="selected-user-name"
          onKeyDown={event => { if (event.key === 'Escape' && !event.defaultPrevented) closeManager() }}
          className="flex min-h-0 min-w-0 w-full max-w-[1680px] flex-1 flex-col gap-2.5 self-center outline-none [&_button]:min-h-11 [&_button]:min-w-11 [&_summary]:min-h-11 [&_a]:min-h-11 [&_form_input]:min-h-12 [&_form_select]:min-h-12"
        >
          <div className="flex shrink-0 items-center gap-2 rounded-xl border border-[#e8ecf2] bg-white px-3 py-1.5 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
            <button
              type="button"
              onClick={closeManager}
              disabled={Boolean(busy)}
              className="inline-flex h-7 shrink-0 items-center gap-1 rounded-md px-2 text-[12.5px] font-medium text-[#003e7e] transition hover:bg-[#eef4fb]"
            >
              <ArrowLeft size={13} aria-hidden="true" />
              返回用户列表
            </button>
            <div className="inline-flex shrink-0 items-center gap-0.5 border-l border-[#eef1f5] pl-2">
              <button
                type="button"
                disabled={!prevUser || Boolean(busy)}
                onClick={() => prevUser && openManager(prevUser)}
                title={prevUser ? `上一位：${userDisplayName(prevUser)}` : '已是第一位'}
                aria-label="上一位用户"
                className="inline-flex h-7 w-7 items-center justify-center rounded-md text-[#6b7280] transition hover:bg-[#f3f5f8] hover:text-[#111827] disabled:opacity-30"
              >
                <ChevronLeft size={14} aria-hidden="true" />
              </button>
              <button
                type="button"
                disabled={!nextUser || Boolean(busy)}
                onClick={() => nextUser && openManager(nextUser)}
                title={nextUser ? `下一位：${userDisplayName(nextUser)}` : '已是最后一位'}
                aria-label="下一位用户"
                className="inline-flex h-7 w-7 items-center justify-center rounded-md text-[#6b7280] transition hover:bg-[#f3f5f8] hover:text-[#111827] disabled:opacity-30"
              >
                <ChevronRight size={14} aria-hidden="true" />
              </button>
            </div>
            <label className="relative hidden w-32 shrink-0 sm:block">
              <Search aria-hidden="true" className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#9ca3af]" />
              <input
                value={search}
                onChange={event => changeSearch(event.target.value)}
                placeholder="快速切人…"
                aria-label="快速切换用户"
                className="h-7 w-full rounded-lg border border-transparent bg-[#f4f6f9] pl-7 pr-2 text-[12.5px] text-[#111827] outline-none transition focus:border-[#003e7e]/35 focus:bg-white"
              />
            </label>
            <div className="hidden min-w-0 flex-1 items-center gap-1 overflow-x-auto py-0.5 sm:flex" role="navigation" aria-label="切换用户">
              {visibleRows.map(row => {
                const active = row.user_id === selectedId
                return (
                  <button
                    key={row.user_id}
                    type="button"
                    aria-current={active || undefined}
                    disabled={Boolean(busy)}
                    onClick={() => openManager(row)}
                    className={`inline-flex h-6 shrink-0 items-center gap-1.5 rounded-full px-2.5 text-[12.5px] transition ${
                      active
                        ? 'bg-[#eef4fb] font-medium text-[#003e7e]'
                        : row.disabled || row.is_offboarded
                          ? 'text-[#9ca3af] hover:bg-[#f3f5f8] hover:text-[#4b5563]'
                          : 'text-[#4b5563] hover:bg-[#f3f5f8] hover:text-[#111827]'
                    }`}
                  >
                    <span
                      aria-hidden="true"
                      className={`h-1.5 w-1.5 rounded-full ${
                        active ? 'bg-[#003e7e]' : isUserDeparted(row) ? 'bg-rose-400' : row.disabled ? 'bg-amber-500' : 'bg-emerald-500'
                      }`}
                    />
                    {userDisplayName(row)}
                  </button>
                )
              })}
            </div>
          </div>

          <div data-user-profile-scroll className="min-h-0 flex-1 overflow-y-auto pr-0.5" key={selected.user_id}>
            <div className="space-y-3 pb-4">
              <UserProfileHeader
                id={selected.user_id}
                name={userDisplayName(selected)}
                englishName={selected.full_name}
                title={selected.title}
                internalNumber={selected.internal_number}
                email={selected.email}
                phone={selected.phone}
                role={selected.role}
                offboarded={selected.is_offboarded}
                disabled={selected.disabled}
                isDormant={selected.isDormant}
                mustChangePassword={selected.must_change_password}
                hasActiveSession={selected.has_active_session}
                lastLogin={formatDateTime(selected.last_sign_in_at)}
                createdAt={formatShortDate(selected.created_at)}
                operatorId={operator?.userId}
                busy={Boolean(busy)}
              />

              {profileConflict && !selected.is_offboarded && (
                <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-950">
                  <span>{latestProfile
                    ? '该用户的资料或角色已在其他页面更新。已保留当前草稿，重新载入前不能保存。'
                    : '未能核对该用户的最新资料，已暂停保存。请重试读取。'}</span>
                  <Button type="button" size="sm" variant="secondary" disabled={Boolean(busy)} onClick={reloadProfile}>
                    {latestProfile ? '载入最新资料' : '重试读取'}
                  </Button>
                </div>
              )}
              <div className="grid grid-cols-1 gap-3 xl:grid-cols-12 xl:items-start">
                <div className="space-y-3 xl:col-span-7">
                  {!selected.is_offboarded && (
                    <ProfileSection
                      title="基本资料与角色"
                      badge={profileDirty ? '有未保存修改' : undefined}
                      initialOpen={expandProfileOnOpen}
                    >
                      <div onFocusCapture={() => setExpandProfileOnOpen(true)}>
                      <FormDraftPanel draft={profileDraft} />
                      <form onSubmit={(event) => void saveProfile(event)}>
                        <fieldset disabled={Boolean(busy)} className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-12">
                          <div className="lg:col-span-2"><Field label="中文名" field="chinese_name" form={editForm} setForm={setEditForm} /></div>
                          <div className="lg:col-span-3"><Field label="英文名" field="full_name" form={editForm} setForm={setEditForm} /></div>
                          <div className="lg:col-span-4"><Field label="邮箱 *" field="email" form={editForm} setForm={setEditForm} required type="email" /></div>
                          <div className="lg:col-span-3"><Field label="手机号 *" field="phone" form={editForm} setForm={setEditForm} required type="tel" /></div>
                          <div className="lg:col-span-3"><GenderField form={editForm} setForm={setEditForm} /></div>
                          <div className="lg:col-span-4"><Field label="职位" field="title" form={editForm} setForm={setEditForm} /></div>
                          <div className="lg:col-span-2"><Field label="分机号" field="internal_number" form={editForm} setForm={setEditForm} /></div>
                          <div className="lg:col-span-3"><RoleField form={editForm} setForm={setEditForm} /></div>
                        </fieldset>
                        {handoverRequired && (
                          <div role="alert" className="mt-3 flex flex-wrap items-center gap-2 text-sm text-amber-900">
                            {countsByUser?.has(selected.user_id)
                              ? '名下仍有项目，请在下方「负责楼宇与未来供应」完成交接后再设为查看用户。'
                              : '尚未确认名下项目，暂不能设为查看用户。'}
                            <Button size="sm" variant="secondary" type="button" disabled={assignmentState.status === 'loading' || Boolean(busy)}
                              onClick={() => { void fetchAssignmentCounts(); setAuditRevision(value => value + 1) }}>
                              重新核对项目
                            </Button>
                          </div>
                        )}
                        <div className="mt-3.5 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3">
                          <p className="text-xs text-slate-500">
                            {profileConflict ? '请先核对最新资料。' : selected.role !== editForm.role
                              ? `角色将改为「${getUserRoleLabel(editForm.role)}」，右侧权限清单已实时预览。`
                              : '手机号用于登录核验，修改后立即生效。'}
                          </p>
                          <div className="flex items-center gap-2">
                            {profileDirty && !profileConflict && (
                              <Button type="button" variant="secondary" size="sm" disabled={Boolean(busy)} onClick={() => setEditForm(toForm(selected))}>
                                <RotateCcw size={13} aria-hidden="true" />
                                还原
                              </Button>
                            )}
                            <Button type="submit" size="sm" formNoValidate={roleOnly} disabled={Boolean(busy || profileDraft.busy || profileDraft.offered || handoverRequired || profileConflict || !profileDirty)}>
                              {busy === 'profile'
                                ? '保存中…'
                                : !profileConflict && selected.role !== editForm.role
                                  ? `保存并设为${getUserRoleLabel(editForm.role)}`
                                  : '保存资料'}
                            </Button>
                          </div>
                        </div>
                      </form>
                      </div>
                    </ProfileSection>
                  )}

                  <UserAssignmentsSection userId={selected.user_id} revision={auditRevision} />

                  {operator && (
                    <UserRecentActivityCard
                      userId={selected.user_id}
                      email={selected.email}
                      revision={auditRevision}
                    />
                  )}
                </div>

                <div className="space-y-3 xl:col-span-5">
                  {operator && (
                    <UserPermissionsCard
                      role={selected.role}
                      previewRole={!selected.is_offboarded && !profileConflict ? editForm.role : selected.role}
                      offboarded={selected.is_offboarded}
                      disabled={selected.disabled}
                      mustChangePassword={selected.must_change_password}
                    />
                  )}

                  {!selected.is_offboarded && (
                    <ProfileSection title="账号安全" initialOpen>
                      <div className="space-y-3">
                        {selected.must_change_password && (
                          <p role="status" className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs leading-relaxed text-amber-800">
                            该账号已有待使用的临时密码（首次登录后需修改）；如其他管理员刚处理过，请先核对再决定是否重新生成。
                          </p>
                        )}
                        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-600">
                          <span>
                            密码：<strong className="font-medium text-slate-900">{selected.must_change_password ? '待首次改密' : '正式密码'}</strong>
                          </span>
                          <span className="text-slate-300">|</span>
                          <span>
                            会话：<strong className="font-medium text-slate-900">{selected.has_active_session ? '当前在线' : '未登录'}</strong>
                          </span>
                          <span className="text-slate-300">|</span>
                          <span>
                            状态：<strong className="font-medium text-slate-900">{accountStatus(selected)}</strong>
                          </span>
                        </div>

                        <div className="divide-y divide-slate-100">
                          <div className="flex items-center justify-between gap-3 py-2.5 first:pt-0">
                            <div className="min-w-0">
                              <div className="text-sm font-medium text-slate-900">重置登录密码</div>
                              <p className="text-xs text-slate-500">生成一次性临时密码，对方下次登录须修改。</p>
                            </div>
                            <Button type="button" variant="secondary" size="sm" onClick={() => void resetPasswordFor(selected)} disabled={Boolean(busy) || selected.disabled}>
                              <KeyRound size={13} aria-hidden="true" />
                              {busy === 'password' ? '生成中…' : '生成临时密码'}
                            </Button>
                          </div>

                          {operator?.userId && selected.user_id !== operator.userId && (
                            <div className="flex items-center justify-between gap-3 py-2.5">
                              <div className="min-w-0">
                                <div className="text-sm font-medium text-slate-900">{selected.disabled ? '恢复登录' : '临时停用登录'}</div>
                                <p className="text-xs text-slate-600">保留原角色、项目分配和历史记录。</p>
                              </div>
                              <Button type="button" variant="secondary" size="sm" onClick={() => void changeAccountStatus(selected)}
                                disabled={Boolean(busy)}>
                                {busy === 'status' ? '处理中…' : selected.disabled ? '重新启用账号' : '临时停用账号'}
                              </Button>
                            </div>
                          )}

                          {selected.user_id !== operator?.userId && !selected.disabled && (
                            <div className="flex items-center justify-between gap-3 py-2.5">
                              <div className="min-w-0">
                                <div className="text-sm font-medium text-slate-900">强制下线</div>
                                <p className="text-xs text-slate-500">立即失效当前单设备会话，须重新登录。</p>
                              </div>
                              <Button type="button" variant="secondary" size="sm" onClick={() => void forceLogoutFor(selected)} disabled={Boolean(busy)}>
                                <LogOut size={13} aria-hidden="true" />
                                {busy === 'logout' ? '处理中…' : '强制下线'}
                              </Button>
                            </div>
                          )}

                          {selected.user_id !== operator?.userId && (
                            <div className="flex items-center justify-between gap-3 py-2.5 last:pb-0">
                              <div className="min-w-0">
                                <div className="text-sm font-medium text-red-700">标记已离职</div>
                                <p className="text-xs text-slate-500">永久停用登录，释放存量楼宇及开放季度起的未来供应，保留历史记录。</p>
                              </div>
                              <Button
                                type="button"
                                size="sm"
                                variant="danger"
                                onClick={() => void offboardUser(selected)}
                                disabled={Boolean(busy)}
                              >
                                {busy === 'offboard' ? '处理中…' : '标记已离职'}
                              </Button>
                            </div>
                          )}
                        </div>
                      </div>
                    </ProfileSection>
                  )}
                </div>
              </div>
            </div>
          </div>
        </article>
      ) : (
        <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-xl border border-[#e8ecf2] bg-white shadow-[0_1px_3px_rgba(15,23,42,0.03)]">
          {selectedRows.length > 0 && (
            <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[#d6e4f5] bg-[#eef4fb]/80 px-3.5 py-2 text-[12.5px]">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="mr-1 font-semibold text-[#003e7e]">已选 {selectedRows.length} 人</span>
                <button type="button" disabled={Boolean(busy)} onClick={() => void runBatchAction('role_editor')} className="inline-flex h-7 items-center rounded-md bg-white px-2.5 text-[12px] font-medium text-[#374151] shadow-[0_1px_1px_rgba(15,23,42,0.05)] transition hover:text-[#111827] disabled:opacity-40">
                  设为编辑
                </button>
                <button type="button" disabled={exportBlocked} onClick={() => void runBatchAction('role_viewer')} className="inline-flex h-7 items-center rounded-md bg-white px-2.5 text-[12px] font-medium text-[#374151] shadow-[0_1px_1px_rgba(15,23,42,0.05)] transition hover:text-[#111827] disabled:opacity-40">
                  设为查看
                </button>
                <button type="button" disabled={Boolean(busy)} onClick={() => void runBatchAction('force_logout')} className="inline-flex h-7 items-center rounded-md bg-white px-2.5 text-[12px] font-medium text-[#374151] shadow-[0_1px_1px_rgba(15,23,42,0.05)] transition hover:text-[#111827] disabled:opacity-40">
                  批量下线
                </button>
                <button type="button" disabled={exportBlocked} onClick={() => void runBatchAction('offboard')} className="inline-flex h-7 items-center rounded-md bg-white px-2.5 text-[12px] font-medium text-red-700 shadow-[0_1px_1px_rgba(15,23,42,0.05)] transition hover:bg-red-50 disabled:opacity-40">
                  批量标记离职
                </button>
                <button type="button" disabled={exportBlocked} onClick={() => handleExportCsv(selectedRows)} className="inline-flex h-7 items-center gap-1 rounded-md bg-white px-2.5 text-[12px] font-medium text-[#374151] shadow-[0_1px_1px_rgba(15,23,42,0.05)] transition hover:text-[#003e7e]">
                  <Download size={12} aria-hidden="true" />
                  导出选中
                </button>
              </div>
              <button
                type="button"
                disabled={Boolean(busy)}
                onClick={() => setSelectedIds(new Set())}
                className="rounded-md px-2 py-1 text-[12px] font-medium text-[#6b7280] transition hover:bg-white/70 hover:text-[#111827]"
              >
                取消选择
              </button>
            </div>
          )}
            <fieldset disabled={Boolean(busy)} className="flex min-w-0 shrink-0 flex-col gap-2 border-b border-[#eff2f6] bg-white px-3.5 py-2.5 xl:flex-row xl:items-center xl:justify-between">
              <div className="flex flex-wrap items-center gap-1" role="group" aria-label="按账号状态筛选">
                {statusTabs.filter(item => item.show !== false).map(item => {
                  const active = statusFilter === item.id
                  return (
                    <button
                      key={item.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => {
                        setSelectedIds(new Set())
                        update({ filter: item.id === 'all' || (item.id === 'dormant' && active) ? null : item.id })
                      }}
                      className={`inline-flex h-7 items-center gap-1.5 rounded-full px-2.5 text-[12.5px] transition focus-visible:outline-2 focus-visible:outline-[var(--cd-color-brand)] ${
                        active
                          ? 'bg-[#eef4fb] font-medium text-[#003e7e]'
                          : item.warn
                            ? 'bg-amber-50 font-medium text-amber-700 hover:bg-amber-100/80'
                            : 'text-[#6b7280] hover:bg-[#f4f6f9] hover:text-[#111827]'
                      }`}
                    >
                      <span>{item.label}</span>
                      {!loading && !error && (
                        <span className={`text-[12px] tabular-nums ${active ? 'text-[#003e7e]/80' : item.warn ? 'text-amber-600' : 'text-[#9ca3af]'}`}>
                          {item.count}
                        </span>
                      )}
                    </button>
                  )
                })}
              </div>

              <div className="flex flex-wrap items-center gap-1.5 max-md:[&_select]:min-h-11 max-md:[&_input]:min-h-11 max-md:[&_button]:min-h-11">
                <label ref={directorySearch} className="relative w-full min-w-0 sm:w-56 lg:w-64">
                  <Search aria-hidden="true" className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#9ca3af]" />
                  <input
                    value={search}
                    onChange={(event) => changeSearch(event.target.value)}
                    placeholder="搜索姓名、邮箱、电话或角色"
                    className="h-8 w-full rounded-lg border border-transparent bg-[#f4f6f9] pl-8 pr-2.5 text-[12.5px] text-[#111827] outline-none transition placeholder:text-[#9ca3af] hover:bg-[#eef1f6] focus:border-[#003e7e]/35 focus:bg-white focus:ring-2 focus:ring-[var(--cd-color-focus)]"
                  />
                </label>

                <select
                  aria-label="按角色筛选"
                  value={roleFilter}
                  onChange={event => { setSelectedIds(new Set()); update({ role: event.target.value === 'all' ? null : event.target.value as RoleFilter }) }}
                  className="h-8 rounded-lg border border-transparent bg-[#f4f6f9] pl-2.5 pr-7 text-[12.5px] text-[#374151] outline-none transition hover:bg-[#eef1f6] focus:border-[#003e7e]/35 focus:bg-white"
                >
                  <option value="all">全部角色</option>
                  <option value="admin">管理员</option>
                  <option value="editor">编辑用户</option>
                  <option value="viewer">查看用户</option>
                </select>

                <select
                  aria-label="目录排序"
                  value={sortField === 'smart' ? 'smart' : `${sortField}:${sortDirection}`}
                  onChange={event => {
                    const [field, direction] = event.target.value.split(':')
                    update(field === 'smart'
                      ? { sort: null, direction: null }
                      : { sort: field as SortField, direction: direction === 'asc' ? 'asc' : 'desc' })
                  }}
                  className="min-w-0 flex-1 rounded-lg border border-transparent bg-[#f4f6f9] px-2 text-[13px] text-slate-700 md:hidden"
                >
                  <option value="smart">默认排序</option>
                  <option value="name:asc">姓名升序</option>
                  <option value="name:desc">姓名降序</option>
                  <option value="role:asc">角色升序</option>
                  <option value="role:desc">角色降序</option>
                  <option value="buildings:desc">项目从多到少</option>
                  <option value="buildings:asc">项目从少到多</option>
                  <option value="last_login:desc">最近登录优先</option>
                  <option value="last_login:asc">较早登录优先</option>
                </select>

                {hasActiveFilters && (
                  <button
                    type="button"
                    onClick={resetAllFilters}
                    className="h-8 self-start rounded-lg px-2 text-[12.5px] font-medium text-[#003e7e] hover:bg-[#eef4fb] sm:self-auto"
                  >
                    重置筛选
                  </button>
                )}
              </div>
            </fieldset>

          {!loading && !error && assignmentState.status === 'loading' && (
            <p className="px-3.5 py-1 text-xs text-slate-600" role="status">正在统计项目，完成后可导出名单和核对离职范围。</p>
          )}
          {!loading && !error && assignmentState.status === 'failed' && (
            <div className="flex shrink-0 items-center justify-between gap-3 border-b border-amber-200 bg-amber-50/80 px-3 py-1 text-xs text-amber-900" role="status">
              <span>任务统计加载失败</span>
              <Button type="button" variant="secondary" size="sm" className="h-6 text-xs" onClick={() => void fetchAssignmentCounts()}>重试统计</Button>
            </div>
          )}

          <div className="min-h-0 flex-1 overflow-auto">
            {loading ? (
              <div className="p-6"><LoadingState label="正在加载用户列表" /></div>
            ) : error ? (
              <div className="p-6"><ErrorState title="用户列表加载失败" description={error} action={<Button variant="secondary" onClick={() => void fetchUsers()}>重试</Button>} /></div>
            ) : visibleRows.length === 0 ? (
              <div className="p-6">
                <EmptyState
                  title="没有找到匹配的用户"
                  action={hasActiveFilters ? <Button variant="secondary" size="sm" onClick={resetAllFilters}>重置筛选条件</Button> : undefined}
                />
              </div>
            ) : (
              <table className="block w-full border-collapse text-left md:table">
                <thead className="sticky top-0 z-10 hidden bg-[#fafbfc] text-[12px] font-medium text-[#6b7280] md:table-header-group">
                  <tr className="whitespace-nowrap">
                    <th className="w-7 border-b border-[#eff2f6] pl-3 pr-1 py-2">
                      <input
                        type="checkbox"
                        aria-label="全选可操作用户"
                        checked={allSelectableChecked}
                        disabled={Boolean(busy) || !selectableRows.length}
                        onChange={event => {
                          if (event.target.checked) setSelectedIds(new Set(selectableRows.map(r => r.user_id)))
                          else setSelectedIds(new Set())
                        }}
                        className="h-3.5 w-3.5 rounded border-slate-300 accent-[#003e7e]"
                      />
                    </th>
                    <th className="border-b border-[#eff2f6] px-1.5 py-2">
                      <SortableHeader label="姓名" field="name" activeField={sortField} direction={sortDirection} onToggle={toggleSort} />
                    </th>
                    <th className="border-b border-[#eff2f6] px-1.5 py-2">职位 / 分机</th>
                    <th className="border-b border-[#eff2f6] px-1.5 py-2">状态</th>
                    <th className="border-b border-[#eff2f6] px-1.5 py-2">
                      <SortableHeader label="角色" field="role" activeField={sortField} direction={sortDirection} onToggle={toggleSort} />
                    </th>
                    <th className="border-b border-[#eff2f6] px-1.5 py-2">邮箱</th>
                    <th className="hidden border-b border-[#eff2f6] px-1.5 py-2 xl:table-cell">手机号</th>
                    <th className="border-b border-[#eff2f6] px-1.5 py-2">
                      <SortableHeader label="负责楼宇" field="buildings" activeField={sortField} direction={sortDirection} onToggle={toggleSort} />
                    </th>
                    <th className="border-b border-[#eff2f6] px-1.5 py-2">
                      <SortableHeader label="最近登录" field="last_login" activeField={sortField} direction={sortDirection} onToggle={toggleSort} />
                    </th>
                    <th className="border-b border-[#eff2f6] pl-1 pr-2.5 py-2 text-right">操作</th>
                  </tr>
                </thead>
                <tbody className="block divide-y divide-[#f2f4f8] md:table-row-group">
                  {groupedVisible.active.map(renderUserRow)}

                  {showTierDividers && groupedVisible.offboarded.length > 0 && groupedVisible.active.length > 0 && (
                    <tr className="block bg-[#f8fafc] md:table-row">
                      <td colSpan={10} className="block px-3.5 py-1.5 text-[12px] md:table-cell">
                        <button
                          type="button"
                          onClick={() => update({ expanded: offboardedExpanded ? null : 'departed' })}
                          className="inline-flex items-center gap-1.5 font-medium text-[#6b7280] transition hover:text-[#111827]"
                        >
                          <ChevronDown size={13} className={`transition-transform ${offboardedExpanded ? '' : '-rotate-90'}`} aria-hidden="true" />
                          <span>已离职人员（{groupedVisible.offboarded.length} 人，自动沉底收起）</span>
                          {summary.handoverNeeded > 0 && (
                            <span className="rounded-full bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-700">{summary.handoverNeeded} 人仍挂楼宇</span>
                          )}
                          <span className="text-[#003e7e]">{offboardedExpanded ? '收起' : '点击展开'}</span>
                        </button>
                      </td>
                    </tr>
                  )}
                  {showOffboardedRows && groupedVisible.offboarded.map(renderUserRow)}
                </tbody>
              </table>
            )}
          </div>

          {!loading && !error && (
            <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-[#eff2f6] bg-[#fafbfc] px-4 py-2 text-[12px] text-[#6b7280] tabular-nums">
              <span>
                在职 <strong className="font-medium text-[#111827]">{summary.active}</strong>（管理员 {summary.activeAdmin} · 编辑 {summary.activeEditor} · 查看 {summary.activeViewer}）
                {' · '}临时停用 {summary.disabled} · 已离职 {summary.offboarded}
                {summary.handoverNeeded > 0 ? `（${summary.handoverNeeded} 人待释放楼宇）` : ''}
              </span>
              <span className="text-[#9ca3af]">当前显示 {visibleRows.length} / {rows.length} 人 · 在职优先、离职沉底</span>
            </div>
          )}
        </div>
      )}

      {/* 行内快捷操作浮层（fixed 脱离滚动裁剪） */}
      {rowMenu && (
        <div
          role="menu"
          onClick={event => event.stopPropagation()}
          style={{ top: rowMenu.top, right: rowMenu.right }}
          className="fixed z-50 w-44 rounded-lg border border-slate-200 bg-white p-1 text-xs shadow-lg"
        >
          <button
            type="button"
            role="menuitem"
            disabled={rowMenu.user.disabled}
            onClick={() => { const u = rowMenu.user; setRowMenu(null); void resetPasswordFor(u) }}
            className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-slate-700 hover:bg-slate-100"
          >
            <KeyRound size={13} aria-hidden="true" className="text-slate-500" />
            生成临时密码
          </button>
          {operator?.userId && rowMenu.user.user_id !== operator.userId && (
            <button type="button" role="menuitem"
              onClick={() => { const user = rowMenu.user; setRowMenu(null); void changeAccountStatus(user) }}
              className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-slate-700 hover:bg-slate-100">
              <RotateCcw size={13} aria-hidden="true" />
              {rowMenu.user.disabled ? '重新启用账号' : '临时停用账号'}
            </button>
          )}
          {rowMenu.user.user_id !== operator?.userId && !rowMenu.user.disabled && (
            <button
              type="button"
              role="menuitem"
              onClick={() => { const u = rowMenu.user; setRowMenu(null); void forceLogoutFor(u) }}
              className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-slate-700 hover:bg-slate-100"
            >
              <LogOut size={13} aria-hidden="true" className="text-slate-500" />
              强制下线
            </button>
          )}
          {rowMenu.user.user_id !== operator?.userId && !rowMenu.user.is_offboarded && (
            <button
              type="button"
              role="menuitem"
              onClick={() => { const u = rowMenu.user; setRowMenu(null); void offboardUser(u) }}
              className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-red-700 hover:bg-red-50"
            >
              <UserX size={13} aria-hidden="true" />
              标记已离职
            </button>
          )}
          <div className="my-1 border-t border-slate-100" />
          <Link
            role="menuitem"
            href={profileAuditHref(rowMenu.user.user_id)}
            prefetch={false}
            onClick={() => setRowMenu(null)}
            className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-slate-700 hover:bg-slate-100"
          >
            <ClipboardList size={13} aria-hidden="true" className="text-slate-500" />
            查看全部审计
          </Link>
        </div>
      )}

      {offboardReview && (
        <Dialog open title="确认批量离职" size="md" dismissible={!busy}
          onOpenChange={open => { if (!open && !busy) setOffboardReview(null) }}
          description={`以下 ${offboardReview.length} 人将永久停用登录，并释放存量项目和${assignmentState.status === 'ready'
            ? `${assignmentState.period.year}Q${assignmentState.period.quarter}` : '开放季度'}起的未来供应。保留历史记录。`}
          footer={<>
            <Button variant="secondary" disabled={Boolean(busy)} onClick={() => setOffboardReview(null)}>取消</Button>
            <Button variant="danger" disabled={exportBlocked || !selectedRows.length}
              onClick={() => void runBatchAction('offboard', true)}>
              {busy === 'batch' ? '正在处理…' : `确认 ${offboardReview.length} 人离职`}
            </Button>
          </>}>
          <ul className="divide-y divide-slate-200 text-sm">
            {offboardReview.map(({ user, impact }) => (
              <li key={user.user_id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <div className="min-w-0 break-all">
                  <strong className="font-medium">{userDisplayName(user)}</strong>
                  <p className="text-xs text-slate-600">{user.email || user.user_id}</p>
                </div>
                <span className="tabular-nums">存量 {impact.stock_assignment_count} 栋 · 未来供应 {impact.future_assignment_count} 项</span>
              </li>
            ))}
          </ul>
        </Dialog>
      )}
      {batchResult && (
        <Dialog open title="批量操作结果" size="md"
          onOpenChange={open => { if (!open) setBatchResult(null) }}
          description={`成功 ${batchResult.succeeded} 人，失败 ${batchResult.failed.length} 人。${retryable.length < batchResult.failed.length
            ? '仅可保留当前可操作的失败项。' : ''}`}
          footer={<>
            <Button variant="secondary" onClick={() => setBatchResult(null)}>关闭</Button>
            <Button disabled={!retryable.length} onClick={() => {
              setSelectedIds(new Set(retryable.map(user => user.user_id)))
              setBatchResult(null)
            }}>仅保留失败项重试</Button>
          </>}>
          <ul className="divide-y divide-slate-200 text-sm">
            {batchResult.failed.map(({ user, message }) => (
              <li key={user.user_id} className="break-words py-2">
                <strong className="font-medium">{userDisplayName(user)} · {user.email || user.user_id}</strong>
                <p className="text-red-800">{message}</p>
              </li>
            ))}
          </ul>
        </Dialog>
      )}
      <Dialog
        open={showCreate}
        onOpenChange={(open) => { if (!open) closeCreate() }}
        title="新增用户"
        description="创建后自动生成临时密码，对方首次登录时需修改密码。"
        size="lg"
        dismissible={!busy}
        footer={(
          <>
            <Button variant="secondary" onClick={closeCreate} disabled={Boolean(busy)}>取消</Button>
            <Button type="submit" form="create-user-form" disabled={Boolean(busy)}>{busy === 'create' ? '创建中…' : '创建用户'}</Button>
          </>
        )}
      >
        {notice && !notice.success && <p role="alert" className="mb-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{notice.text}</p>}
        <FormDraftPanel draft={createDraft}>
          <DraftPicker prefix={formDraft('userCreate')} disabled={!!busy} onSelect={async id => {
            await createDraft.waitLocal()
            openCreate(id.slice('user-new:'.length))
          }} />
        </FormDraftPanel>
        <form id="create-user-form" onSubmit={(event) => void handleCreate(event)}>
          <fieldset disabled={Boolean(busy)} className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
          <Field label="中文名" field="chinese_name" form={createForm} setForm={setCreateForm} placeholder="例如：张明" />
          <Field label="英文名" field="full_name" form={createForm} setForm={setCreateForm} placeholder="例如：Ming Zhang" />
          <Field label="邮箱 *" field="email" form={createForm} setForm={setCreateForm} required type="email" placeholder="name@colliers.com" />
          <Field label="手机号 *" field="phone" form={createForm} setForm={setCreateForm} required type="tel" />
          <RoleField form={createForm} setForm={setCreateForm} />
          <GenderField form={createForm} setForm={setCreateForm} />
          <Field label="职位" field="title" form={createForm} setForm={setCreateForm} placeholder="例如：Senior Associate" />
          <Field label="分机号" field="internal_number" form={createForm} setForm={setCreateForm} placeholder="例如：COS1029" />
          </fieldset>
        </form>
      </Dialog>

      {oneTimeCredential && (
        <Dialog
          open
          onOpenChange={(open) => { if (!open) setOneTimeCredential(null) }}
          title="临时登录信息"
          description="密码仅在此处显示一次，请复制后安全地交给用户。"
          size="sm"
          footer={(
            <>
              <Button type="button" variant="secondary" onClick={() => void copyCredential()}>
                一键复制
              </Button>
              <Button type="button" onClick={() => setOneTimeCredential(null)}>我已保存</Button>
            </>
          )}
        >
          {copyStatus && <p role="status" className="mb-2 text-sm text-emerald-700">{copyStatus}</p>}
          <div className="space-y-2.5 rounded-xl border border-[var(--cd-color-border)] bg-slate-50 p-3.5">
            <div>
              <div className="text-xs text-slate-500">邮箱</div>
              <div className="mt-0.5 break-all text-sm font-medium text-slate-900">{oneTimeCredential.email || '—'}</div>
            </div>
            <div>
              <div className="text-xs text-slate-500">手机号</div>
              <div className="mt-0.5 text-sm font-medium tabular-nums text-slate-900">{oneTimeCredential.phone || '—'}</div>
            </div>
            <div>
              <div className="text-xs text-slate-500">临时密码</div>
              <div className="mt-0.5 break-all font-mono text-base font-semibold text-slate-900">{oneTimeCredential.password}</div>
            </div>
          </div>
        </Dialog>
      )}
    </div>
  )
}
