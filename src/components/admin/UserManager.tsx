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
  UserCheck,
  UserX,
  Users,
  X,
} from 'lucide-react'

import { useAdminEditProtection } from './AdminEditProtection'
import { UserProfileHeader } from './UserProfileHeader'
import { ProfileSection, UserPermissionsCard, UserRecentActivityCard, profileAuditHref } from './UserActivityOverview'
import { UserAssignmentsSection } from './UserAssignmentsSection'
import {
  assignmentTotal,
  buildUserRosterCsv,
  formatCompactDateTime,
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
import { RolePermissionPanel } from './RolePermissionPanel'
import { useStartUserSimulation } from './useStartUserSimulation'
import { usePermissionContext } from '@/src/lib/system-config/client'
import { evaluatePermission } from '@/src/lib/permissions'
import { getUserRoleLabel } from '@/src/types/auth'

type UserRole = 'admin' | 'editor' | 'viewer'
type DirectoryTab = 'directory' | 'permissions'
type StatusFilter = 'all' | 'active' | 'disabled' | 'offboarded' | 'handover' | 'dormant' | 'pending_password'
type RoleFilter = 'all' | UserRole

type UserRow = DirectoryUserRow
type AssignmentCounts = AssignmentCountRecord
type AssignmentState = { status: 'loading' | 'failed' } | { status: 'ready'; byUser: Map<string, AssignmentCounts> }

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
      <div className="mt-1 grid h-9 grid-cols-3 rounded-lg bg-[#f3f5f8] p-0.5">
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
  const [activeTab, setActiveTab] = React.useState<DirectoryTab>('directory')
  const [statusFilter, setStatusFilter] = React.useState<StatusFilter>(initialDormant ? 'dormant' : 'all')
  const [roleFilter, setRoleFilter] = React.useState<RoleFilter>('all')
  const [sortField, setSortField] = React.useState<SortField>('smart')
  const [sortDirection, setSortDirection] = React.useState<SortDirection>('desc')
  const [offboardedExpanded, setOffboardedExpanded] = React.useState(false)
  const [disabledExpanded, setDisabledExpanded] = React.useState(true)
  const [selectedIds, setSelectedIds] = React.useState<Set<string>>(() => new Set())
  const [rowMenu, setRowMenu] = React.useState<{ user: UserRow; top: number; right: number } | null>(null)
  const [copiedCell, setCopiedCell] = React.useState<string>('')
  const [rows, setRows] = React.useState<UserRow[]>([])
  const [loading, setLoading] = React.useState(true)
  const [error, setError] = React.useState('')
  const [assignmentState, setAssignmentState] = React.useState<AssignmentState>({ status: 'loading' })
  const directoryRequest = React.useRef<AbortController | null>(null)
  const assignmentRequest = React.useRef<AbortController | null>(null)
  const autoOpenedUserRef = React.useRef<string | null>(null)
  const operator = useAdminOperator()
  const permissions = usePermissionContext()
  const canManage = evaluatePermission(permissions, 'manage')
  const { simulate, entering: simulatingId, isImpersonating } = useStartUserSimulation(operator?.userId)

  const searchKey = operator ? 'admin:user-search:' + operator.userId : null
  const [search, setSearch] = React.useState(() => {
    try { return !initialDormant && searchKey ? sessionStorage.getItem(searchKey) ?? '' : '' } catch { return '' }
  })
  const changeSearch = (text: string) => {
    setSearch(text)
    try { if (searchKey) sessionStorage.setItem(searchKey, text) } catch { /* Search remains usable. */ }
  }
  const [showCreate, setShowCreate] = React.useState(false)
  const [createForm, setCreateForm] = React.useState<UserForm>(EMPTY_FORM)
  const [copyStatus, setCopyStatus] = React.useState('')
  const [oneTimeCredential, setOneTimeCredential] = React.useState<OneTimeCredential | null>(null)
  const [selected, setSelected] = React.useState<UserRow | null>(null)
  const [expandProfileOnOpen, setExpandProfileOnOpen] = React.useState(true)
  const [auditRevision, setAuditRevision] = React.useState(0)
  const profile = React.useRef<HTMLElement>(null)
  const directorySearch = React.useRef<HTMLLabelElement>(null)
  const selectedId = selected?.user_id
  const [editForm, setEditForm] = React.useState<UserForm>(EMPTY_FORM)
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
      const data = await authFetch('/api/admin/users?view=assignments', { signal: controller.signal })
      if (!Array.isArray(data.assignments)) throw new Error('任务统计加载失败')
      const byUser = new Map((data.assignments as AssignmentCounts[]).map(row => [row.user_id, row]))
      if (!controller.signal.aborted) setAssignmentState({ status: 'ready', byUser })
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
      if (initialUserId && autoOpenedUserRef.current !== initialUserId) {
        const target = users.find((row) => row.user_id === initialUserId)
        if (target) {
          autoOpenedUserRef.current = initialUserId
          setExpandProfileOnOpen(false)
          setSelected(target)
          setEditForm(toForm(target))
        }
      }
      return users
    } catch (fetchError) {
      if (controller.signal.aborted) return []
      setRows([])
      setError(fetchError instanceof Error ? fetchError.message : '用户列表加载失败')
      return []
    } finally {
      if (!controller.signal.aborted) setLoading(false)
    }
  }, [fetchAssignmentCounts, initialUserId])

  React.useEffect(() => {
    let cancelled = false
    queueMicrotask(() => { if (!cancelled) void fetchUsers() })
    return () => {
      cancelled = true
      directoryRequest.current?.abort()
      assignmentRequest.current?.abort()
    }
  }, [fetchUsers])

  const countsByUser = assignmentState.status === 'ready' ? assignmentState.byUser : null

  const summary = React.useMemo(() => {
    let active = 0
    let activeAdmin = 0
    let activeEditor = 0
    let activeViewer = 0
    let disabled = 0
    let offboarded = 0
    let dormant = 0
    let pendingPassword = 0
    let handoverNeeded = 0
    for (const row of rows) {
      if (row.is_offboarded) {
        offboarded++
      } else if (row.disabled) {
        disabled++
        if (assignmentTotal(countsByUser, row.user_id) > 0) handoverNeeded++
      } else {
        active++
        if (row.role === 'admin') activeAdmin++
        else if (row.role === 'editor') activeEditor++
        else activeViewer++
      }
      if (row.isDormant) dormant++
      if (row.must_change_password && !row.disabled && !row.is_offboarded) pendingPassword++
    }
    return { total: rows.length, active, activeAdmin, activeEditor, activeViewer, disabled, offboarded, dormant, pendingPassword, handoverNeeded }
  }, [rows, countsByUser])

  const visibleRows = React.useMemo(() => {
    const keyword = search.trim().toLowerCase()
    const filtered = rows.filter(row => {
      if (statusFilter === 'active' && (row.disabled || row.is_offboarded)) return false
      if (statusFilter === 'disabled' && (!row.disabled || row.is_offboarded)) return false
      if (statusFilter === 'offboarded' && !row.is_offboarded) return false
      if (statusFilter === 'handover' && (!row.disabled || row.is_offboarded || assignmentTotal(countsByUser, row.user_id) === 0)) return false
      if (statusFilter === 'dormant' && !row.isDormant) return false
      if (statusFilter === 'pending_password' && (!row.must_change_password || row.disabled || row.is_offboarded)) return false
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
        row.is_offboarded ? '已离职' : row.disabled ? '已停用' : '正常',
        row.must_change_password ? '待改密' : '',
      ].some(value => value?.toLowerCase().includes(keyword))
    })
    return sortUsers(filtered, sortField, sortDirection, countsByUser)
  }, [rows, search, statusFilter, roleFilter, sortField, sortDirection, countsByUser])

  const groupedVisible = React.useMemo(() => {
    const active: UserRow[] = []
    const disabled: UserRow[] = []
    const offboarded: UserRow[] = []
    for (const row of visibleRows) {
      if (row.is_offboarded) offboarded.push(row)
      else if (row.disabled) disabled.push(row)
      else active.push(row)
    }
    return { active, disabled, offboarded }
  }, [visibleRows])

  const showTierDividers = statusFilter === 'all' && !search.trim()
  const showOffboardedRows = !showTierDividers || offboardedExpanded
  const showDisabledRows = !showTierDividers || disabledExpanded

  const selectableRows = React.useMemo(
    () => visibleRows.filter(row => !row.is_offboarded && row.user_id !== operator?.userId),
    [visibleRows, operator?.userId],
  )
  const selectedRows = React.useMemo(
    () => rows.filter(row => selectedIds.has(row.user_id)),
    [rows, selectedIds],
  )

  const hasActiveFilters = statusFilter !== 'all' || roleFilter !== 'all' || sortField !== 'smart' || search.trim().length > 0

  React.useEffect(() => {
    if (!selectedId || !profile.current) return
    profile.current.scrollTop = 0
    profile.current.focus({ preventScroll: true })
  }, [selectedId])

  const toggleSort = (field: SortField) => {
    if (sortField === field) {
      if (sortDirection === 'desc') setSortDirection('asc')
      else setSortField('smart')
    } else {
      setSortField(field)
      setSortDirection(field === 'name' || field === 'role' ? 'asc' : 'desc')
    }
  }

  const openManager = (row: UserRow) => {
    if (row.user_id === selectedId || busy) return
    if (profileDirty && !window.confirm('用户资料尚未保存，放弃修改并切换用户？')) return
    setRowMenu(null)
    setExpandProfileOnOpen(window.innerWidth >= 768)
    setSelected(row)
    setEditForm(toForm(row))
  }

  const openCreate = () => {
    setNotice(null)
    setCreateForm(EMPTY_FORM)
    setShowCreate(true)
  }

  const createDirty = showCreate && (JSON.stringify(createForm) !== JSON.stringify(EMPTY_FORM))
  const profileDirty = selected !== null && JSON.stringify(editForm) !== JSON.stringify(toForm(selected))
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
    setSelected(null)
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
  }

  const handleCreate = async (event: React.FormEvent) => {
    event.preventDefault()
    const phone = createForm.phone.trim()
    if (!/^\d{11}$/.test(phone)) {
      showNotice('请输入有效的 11 位手机号', false)
      return
    }
    setBusy('create')
    try {
      const result = await createUser({ ...createForm, phone })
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
    if (!selected) return
    const phone = editForm.phone.trim()
    if (!/^\d{11}$/.test(phone)) {
      showNotice('请输入有效的 11 位手机号', false)
      return
    }
    const { role: requestedRole, ...profileFields } = editForm
    const currentRole = selected.role ?? 'viewer'
    if (requestedRole !== currentRole) {
      const currentRoleLabel = getUserRoleLabel(currentRole)
      const requestedRoleLabel = getUserRoleLabel(requestedRole)
      if (!window.confirm(`确认将「${userDisplayName(selected)}」的角色从「${currentRoleLabel}」改为「${requestedRoleLabel}」？`)) return
    }
    setBusy('profile')
    try {
      await authFetch('/api/admin/users', {
        method: 'PATCH',
        body: JSON.stringify({
          action: 'update_profile',
          userId: selected.user_id,
          expectedRole: selected.role,
          ...profileFields,
          phone,
          role: requestedRole,
        }),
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
      showNotice('用户资料和角色已更新', true)
      setAuditRevision(value => value + 1)
      setSelected(savedUser)
      setEditForm(toForm(savedUser))
    } catch (saveError) {
      showNotice(saveError instanceof Error ? saveError.message : '保存失败', false)
    } finally {
      setBusy('')
    }
  }

  const toggleStatusFor = async (target: UserRow) => {
    const nextDisabled = !target.disabled
    const actionText = nextDisabled ? '停用' : '启用'
    if (!window.confirm(
      nextDisabled
        ? `确认停用「${userDisplayName(target)}」？\n\n该用户将无法再次登录，历史填报和任务记录不会删除。`
        : `确认重新启用「${userDisplayName(target)}」？`,
    )) return
    setBusy('status')
    try {
      const result = await authFetch('/api/admin/users', {
        method: 'PATCH',
        body: JSON.stringify({ action: 'set_status', userId: target.user_id, disabled: nextDisabled }),
      })
      showNotice(result.message, true)
      setAuditRevision(value => value + 1)
      const refreshedUsers = await fetchUsers()
      if (selected?.user_id === target.user_id) {
        const savedUser = refreshedUsers.find(row => row.user_id === target.user_id)
        setSelected(savedUser ?? { ...target, disabled: nextDisabled })
      }
    } catch (statusError) {
      showNotice(statusError instanceof Error ? statusError.message : `${actionText}失败`, false)
    } finally {
      setBusy('')
    }
  }

  const forceLogoutFor = async (target: UserRow) => {
    if (target.user_id === operator?.userId || target.is_offboarded) return
    if (!window.confirm(`确认强制「${userDisplayName(target)}」下线？\n\n当前登录会话将立即失效，对方下次操作需重新输入凭据登录。`)) return
    setBusy('logout')
    try {
      const result = await authFetch('/api/admin/users', {
        method: 'PATCH',
        body: JSON.stringify({ action: 'force_logout', userId: target.user_id }),
      })
      showNotice(result.message || '已强制下线', true)
      setAuditRevision(value => value + 1)
      const refreshedUsers = await fetchUsers()
      if (selected?.user_id === target.user_id) {
        const savedUser = refreshedUsers.find(row => row.user_id === target.user_id)
        setSelected(savedUser ?? { ...target, has_active_session: false })
      }
    } catch (logoutError) {
      showNotice(logoutError instanceof Error ? logoutError.message : '强制下线失败', false)
    } finally {
      setBusy('')
    }
  }

  const resetPasswordFor = async (target: UserRow) => {
    if (!window.confirm(`确认重置「${userDisplayName(target)}」的密码吗？\n\n系统将生成临时密码，对方首次登录后必须修改。`)) return
    setBusy('password')
    try {
      const { temporaryPassword } = await resetUserPassword(target.user_id)
      setCopyStatus('')
      setAuditRevision(value => value + 1)
      setSelected(current => current?.user_id === target.user_id ? { ...current, must_change_password: true } : current)
      setRows(current => current.map(row => row.user_id === target.user_id ? { ...row, must_change_password: true } : row))
      setOneTimeCredential({
        email: target.email ?? '',
        phone: target.phone ?? '',
        password: temporaryPassword,
      })
      const refreshedUsers = await fetchUsers()
      if (selected?.user_id === target.user_id) {
        const savedUser = refreshedUsers.find(row => row.user_id === target.user_id)
        if (savedUser) setSelected({ ...savedUser, must_change_password: true })
      }
    } catch (resetError) {
      showNotice(resetError instanceof Error ? resetError.message : '重置失败', false)
    } finally {
      setBusy('')
    }
  }

  const runBatchAction = async (kind: 'role_editor' | 'role_viewer' | 'disable' | 'enable' | 'force_logout') => {
    const targets = selectedRows.filter(row => !row.is_offboarded && row.user_id !== operator?.userId)
    if (!targets.length) return
    const labelMap = {
      role_editor: `将选中的 ${targets.length} 人批量设为「编辑用户」`,
      role_viewer: `将选中的 ${targets.length} 人批量设为「查看用户」`,
      disable: `批量停用选中的 ${targets.length} 个账号`,
      enable: `批量重新启用选中的 ${targets.length} 个账号`,
      force_logout: `批量强制下线选中的 ${targets.length} 个账号`,
    }
    if (!window.confirm(`确认${labelMap[kind]}？`)) return
    setBusy('batch')
    let ok = 0
    const failed: string[] = []
    try {
      for (const user of targets) {
        try {
          if (kind === 'role_editor' || kind === 'role_viewer') {
            const nextRole: UserRole = kind === 'role_editor' ? 'editor' : 'viewer'
            if (user.role === nextRole) { ok++; continue }
            const form = toForm(user)
            await authFetch('/api/admin/users', {
              method: 'PATCH',
              body: JSON.stringify({
                action: 'update_profile',
                userId: user.user_id,
                expectedRole: user.role,
                chinese_name: form.chinese_name,
                full_name: form.full_name,
                email: form.email,
                phone: form.phone,
                gender: form.gender,
                title: form.title,
                internal_number: form.internal_number,
                role: nextRole,
              }),
            })
          } else if (kind === 'disable' || kind === 'enable') {
            await authFetch('/api/admin/users', {
              method: 'PATCH',
              body: JSON.stringify({ action: 'set_status', userId: user.user_id, disabled: kind === 'disable' }),
            })
          } else {
            await authFetch('/api/admin/users', {
              method: 'PATCH',
              body: JSON.stringify({ action: 'force_logout', userId: user.user_id }),
            })
          }
          ok++
        } catch (err) {
          failed.push(`${userDisplayName(user)}（${err instanceof Error ? err.message : '失败'}）`)
        }
      }
      setSelectedIds(new Set())
      await fetchUsers()
      if (failed.length === 0) {
        showNotice(`批量操作完成，共更新 ${ok} 人`, true)
      } else {
        showNotice(`成功 ${ok} 人，失败 ${failed.length} 人：${failed.slice(0, 2).join('、')}`, false)
      }
    } finally {
      setBusy('')
    }
  }

  const offboard = async () => {
    if (!selected || busy || selected.is_offboarded || selected.user_id === operator?.userId) return
    if (profileDirty && !window.confirm('用户资料尚未保存，放弃修改并继续？')) return
    setBusy('offboard')
    try {
      const { assignments } = await authFetch('/api/admin/users?view=assignments')
      if (!Array.isArray(assignments)) throw new Error('无法确认释放数量，请刷新重试')
      const counts = assignments.find((row: AssignmentCounts) => row.user_id === selected.user_id)
      if (!window.confirm(`确认将「${userDisplayName(selected)}」标记为已离职？\n将立即停用登录，释放存量楼宇 ${counts?.stock_assignment_count ?? 0} 栋、当季及未来供应 ${counts?.future_assignment_count ?? 0} 项。全部历史记录保留。`)) return
      const result = await authFetch('/api/admin/users', {
        method: 'PATCH', body: JSON.stringify({ action: 'offboard', userId: selected.user_id }),
      })
      setSelected({ ...selected, is_offboarded: true, disabled: true, has_active_session: false })
      setEditForm(toForm(selected))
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
    setStatusFilter('all')
    setRoleFilter('all')
    setSortField('smart')
    setSortDirection('desc')
    changeSearch('')
  }

  const aiSummaryLabel = permissions.config.module_flags.ai_entry === 'off'
    ? 'AI 已关闭'
    : permissions.config.module_flags.ai_entry === 'role_based' && permissions.config.role_ai_policy.editor.ai_chat
      ? 'AI 已向编辑开放'
      : 'AI 仅管理员可用'

  const statusTabs: Array<{ id: StatusFilter; label: string; count: number; show?: boolean; warn?: boolean }> = [
    { id: 'all', label: '全部', count: summary.total },
    { id: 'active', label: '在职', count: summary.active },
    { id: 'disabled', label: '已停用', count: summary.disabled },
    { id: 'offboarded', label: '已离职', count: summary.offboarded },
    { id: 'handover', label: '停用仍挂楼', count: summary.handoverNeeded, show: summary.handoverNeeded > 0 || statusFilter === 'handover', warn: true },
    { id: 'dormant', label: statusFilter === 'dormant' ? '超180天未登录 · 取消筛选' : '超180天', count: summary.dormant },
    { id: 'pending_password', label: '待改密', count: summary.pendingPassword, show: summary.pendingPassword > 0 || statusFilter === 'pending_password' },
  ]

  const allSelectableChecked = selectableRows.length > 0 && selectableRows.every(r => selectedIds.has(r.user_id))
  const selectedIndex = selected ? visibleRows.findIndex(r => r.user_id === selected.user_id) : -1
  const prevUser = selectedIndex > 0 ? visibleRows[selectedIndex - 1] : null
  const nextUser = selectedIndex >= 0 && selectedIndex < visibleRows.length - 1 ? visibleRows[selectedIndex + 1] : null

  const renderUserRow = (row: UserRow) => {
    const counts = countsByUser?.get(row.user_id)
    const stockCount = counts?.stock_assignment_count ?? 0
    const futureCount = counts?.future_assignment_count ?? 0
    const totalCount = stockCount + futureCount
    const muted = row.disabled || row.is_offboarded
    const needsHandover = row.disabled && !row.is_offboarded && totalCount > 0
    const relativeLogin = formatRelativeDays(row.last_sign_in_at)
    const canSelect = !row.is_offboarded && row.user_id !== operator?.userId
    const checked = selectedIds.has(row.user_id)
    const canQuickSimulate = Boolean(
      operator?.userId
      && operator.userId !== row.user_id
      && !row.disabled
      && !row.is_offboarded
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
        <td className="hidden w-7 pl-3 pr-1 py-2 md:table-cell">
          {canSelect ? (
            <input
              type="checkbox"
              aria-label={`选择 ${userDisplayName(row)}`}
              checked={checked}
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

        <td className="col-span-2 min-w-0 py-1 md:whitespace-nowrap md:px-1.5 md:py-2">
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
            <span className={`inline-flex items-center gap-1.5 text-[12.5px] ${row.is_offboarded ? 'text-[#9ca3af]' : row.disabled ? 'text-[#6b7280]' : 'text-[#374151]'}`}>
              <span
                aria-hidden="true"
                className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                  row.is_offboarded ? 'bg-rose-400' : row.disabled ? 'bg-slate-300' : 'bg-emerald-500'
                }`}
              />
              {row.is_offboarded ? '已离职' : row.disabled ? '已停用' : '正常'}
            </span>
            {needsHandover && (
              <span className="inline-block rounded-full bg-amber-50 px-1.5 py-0.5 text-[11px] font-medium text-amber-700" title="停用账号仍分配有楼宇，建议交接">
                仍挂楼
              </span>
            )}
            {row.must_change_password && !muted && (
              <span className="inline-block rounded-full bg-sky-50 px-1.5 py-0.5 text-[11px] font-medium text-sky-700">
                待改密
              </span>
            )}
            {row.isDormant && (
              <span className="inline-block rounded-full bg-amber-50 px-1.5 py-0.5 text-[11px] font-medium text-amber-700">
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
                className="hidden h-7 w-7 items-center justify-center rounded-md text-[#9ca3af] transition hover:bg-[#eef4fb] hover:text-[#003e7e] group-hover:text-[#6b7280] focus-visible:outline-2 focus-visible:outline-[var(--cd-color-brand)] disabled:opacity-40 md:inline-flex"
              >
                <ScanEye size={14} aria-hidden="true" />
              </button>
            )}
            <button
              type="button"
              onClick={() => openManager(row)}
              className="inline-flex min-h-10 items-center justify-center rounded-md px-2 text-[12.5px] font-medium text-[#003e7e] transition hover:bg-[#eef4fb] focus-visible:outline-2 focus-visible:outline-[var(--cd-color-brand)] md:min-h-0 md:h-7"
            >
              管理
            </button>
            {!row.is_offboarded && (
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
                <span className="hidden items-center gap-1 rounded-full bg-[#eef4fb] px-2 py-0.5 text-[11.5px] font-normal text-[#003e7e] sm:inline-flex">
                  {aiSummaryLabel}
                </span>
              </button>
            )}
          </div>

          {activeTab === 'directory' && (
            <div className="flex items-center gap-1">
              <button
                type="button"
                disabled={loading || visibleRows.length === 0}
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
              <Button type="button" size="sm" className="ml-1 h-8 rounded-lg px-3 text-[12.5px] font-medium shadow-[0_1px_2px_rgba(0,62,126,0.18)]" disabled={Boolean(busy)} onClick={openCreate}>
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
          className="flex min-h-0 min-w-0 flex-1 flex-col gap-2.5 outline-none"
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
                        active ? 'bg-[#003e7e]' : row.is_offboarded ? 'bg-rose-400' : row.disabled ? 'bg-slate-300' : 'bg-emerald-500'
                      }`}
                    />
                    {userDisplayName(row)}
                  </button>
                )
              })}
            </div>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto pr-0.5" key={selected.user_id}>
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

              <div className="grid grid-cols-1 gap-3 xl:grid-cols-12 xl:items-start">
                <div className="space-y-3 xl:col-span-7">
                  {!selected.is_offboarded && (
                    <ProfileSection
                      title="基本资料与角色"
                      badge={profileDirty ? '有未保存修改' : undefined}
                      initialOpen={expandProfileOnOpen}
                    >
                      <form onSubmit={(event) => void saveProfile(event)}>
                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-12">
                          <div className="lg:col-span-2"><Field label="中文名" field="chinese_name" form={editForm} setForm={setEditForm} /></div>
                          <div className="lg:col-span-3"><Field label="英文名" field="full_name" form={editForm} setForm={setEditForm} /></div>
                          <div className="lg:col-span-4"><Field label="邮箱 *" field="email" form={editForm} setForm={setEditForm} required type="email" /></div>
                          <div className="lg:col-span-3"><Field label="手机号 *" field="phone" form={editForm} setForm={setEditForm} required type="tel" /></div>
                          <div className="lg:col-span-3"><GenderField form={editForm} setForm={setEditForm} /></div>
                          <div className="lg:col-span-4"><Field label="职位" field="title" form={editForm} setForm={setEditForm} /></div>
                          <div className="lg:col-span-2"><Field label="分机号" field="internal_number" form={editForm} setForm={setEditForm} /></div>
                          <div className="lg:col-span-3"><RoleField form={editForm} setForm={setEditForm} /></div>
                        </div>

                        <div className="mt-3.5 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3">
                          <p className="text-xs text-slate-500">
                            {selected.role !== editForm.role
                              ? `角色将改为「${getUserRoleLabel(editForm.role)}」，右侧权限清单已实时预览。`
                              : '手机号用于登录核验，修改后立即生效。'}
                          </p>
                          <div className="flex items-center gap-2">
                            {profileDirty && (
                              <Button type="button" variant="secondary" size="sm" disabled={Boolean(busy)} onClick={() => setEditForm(toForm(selected))}>
                                <RotateCcw size={13} aria-hidden="true" />
                                还原
                              </Button>
                            )}
                            <Button type="submit" size="sm" disabled={Boolean(busy)}>
                              {busy === 'profile'
                                ? '保存中…'
                                : selected.role !== editForm.role
                                  ? `保存并设为${getUserRoleLabel(editForm.role)}`
                                  : '保存资料'}
                            </Button>
                          </div>
                        </div>
                      </form>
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
                      previewRole={!selected.is_offboarded ? editForm.role : selected.role}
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
                            状态：<strong className="font-medium text-slate-900">{selected.disabled ? '已停用' : '正常'}</strong>
                          </span>
                        </div>

                        <div className="divide-y divide-slate-100">
                          <div className="flex items-center justify-between gap-3 py-2.5 first:pt-0">
                            <div className="min-w-0">
                              <div className="text-sm font-medium text-slate-900">重置登录密码</div>
                              <p className="text-xs text-slate-500">生成一次性临时密码，对方下次登录须修改。</p>
                            </div>
                            <Button type="button" variant="secondary" size="sm" onClick={() => void resetPasswordFor(selected)} disabled={Boolean(busy)}>
                              <KeyRound size={13} aria-hidden="true" />
                              {busy === 'password' ? '生成中…' : '生成临时密码'}
                            </Button>
                          </div>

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
                            <>
                              <div className="flex items-center justify-between gap-3 py-2.5">
                                <div className="min-w-0">
                                  <div className="text-sm font-medium text-slate-900">
                                    {selected.disabled ? '重新启用账号' : '暂时停用账号'}
                                  </div>
                                  <p className="text-xs text-slate-500">
                                    {selected.disabled ? '恢复登录权限。' : '暂停登录，保留历史数据与楼宇分配，可随时恢复。'}
                                  </p>
                                </div>
                                <button
                                  type="button"
                                  onClick={() => void toggleStatusFor(selected)}
                                  disabled={Boolean(busy)}
                                  className={`inline-flex h-8 shrink-0 items-center justify-center rounded-lg border px-3 text-[12.5px] font-medium transition disabled:opacity-40 ${
                                    selected.disabled
                                      ? 'border-emerald-200 bg-emerald-50/70 text-emerald-700 hover:bg-emerald-100/80'
                                      : 'border-rose-200 bg-rose-50/70 text-rose-700 hover:bg-rose-100/80'
                                  }`}
                                >
                                  {busy === 'status' ? '处理中…' : selected.disabled ? '重新启用账号' : '停用账号'}
                                </button>
                              </div>

                              <div className="flex items-center justify-between gap-3 py-2.5 last:pb-0">
                                <div className="min-w-0">
                                  <div className="text-sm font-medium text-red-700">标记已离职</div>
                                  <p className="text-xs text-slate-500">不可恢复。停用登录并释放全部楼宇与未来供应分配。</p>
                                </div>
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="danger"
                                  onClick={() => void offboard()}
                                  disabled={Boolean(busy)}
                                >
                                  {busy === 'offboard' ? '处理中…' : '标记已离职'}
                                </Button>
                              </div>
                            </>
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
          {/* 单行紧凑工具栏：白底通透融合，选中多人时切换批量操作栏 */}
          {selectedIds.size > 0 ? (
            <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[#d6e4f5] bg-[#eef4fb]/80 px-3.5 py-2 text-[12.5px]">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="mr-1 font-semibold text-[#003e7e]">已选 {selectedIds.size} 人</span>
                <button type="button" disabled={Boolean(busy)} onClick={() => void runBatchAction('role_editor')} className="inline-flex h-7 items-center rounded-md bg-white px-2.5 text-[12px] font-medium text-[#374151] shadow-[0_1px_1px_rgba(15,23,42,0.05)] transition hover:text-[#111827] disabled:opacity-40">
                  设为编辑
                </button>
                <button type="button" disabled={Boolean(busy)} onClick={() => void runBatchAction('role_viewer')} className="inline-flex h-7 items-center rounded-md bg-white px-2.5 text-[12px] font-medium text-[#374151] shadow-[0_1px_1px_rgba(15,23,42,0.05)] transition hover:text-[#111827] disabled:opacity-40">
                  设为查看
                </button>
                <button type="button" disabled={Boolean(busy)} onClick={() => void runBatchAction('disable')} className="inline-flex h-7 items-center rounded-md bg-white px-2.5 text-[12px] font-medium text-[#374151] shadow-[0_1px_1px_rgba(15,23,42,0.05)] transition hover:text-red-700 disabled:opacity-40">
                  批量停用
                </button>
                <button type="button" disabled={Boolean(busy)} onClick={() => void runBatchAction('enable')} className="inline-flex h-7 items-center rounded-md bg-white px-2.5 text-[12px] font-medium text-[#374151] shadow-[0_1px_1px_rgba(15,23,42,0.05)] transition hover:text-emerald-700 disabled:opacity-40">
                  批量启用
                </button>
                <button type="button" disabled={Boolean(busy)} onClick={() => void runBatchAction('force_logout')} className="inline-flex h-7 items-center rounded-md bg-white px-2.5 text-[12px] font-medium text-[#374151] shadow-[0_1px_1px_rgba(15,23,42,0.05)] transition hover:text-[#111827] disabled:opacity-40">
                  批量下线
                </button>
                <button type="button" onClick={() => handleExportCsv(selectedRows)} className="inline-flex h-7 items-center gap-1 rounded-md bg-white px-2.5 text-[12px] font-medium text-[#374151] shadow-[0_1px_1px_rgba(15,23,42,0.05)] transition hover:text-[#003e7e]">
                  <Download size={12} aria-hidden="true" />
                  导出选中
                </button>
              </div>
              <button
                type="button"
                onClick={() => setSelectedIds(new Set())}
                className="rounded-md px-2 py-1 text-[12px] font-medium text-[#6b7280] transition hover:bg-white/70 hover:text-[#111827]"
              >
                取消选择
              </button>
            </div>
          ) : (
            <div className="flex shrink-0 flex-col gap-2 border-b border-[#eff2f6] bg-white px-3.5 py-2.5 xl:flex-row xl:items-center xl:justify-between">
              <div className="flex flex-wrap items-center gap-1" role="group" aria-label="按账号状态筛选">
                {statusTabs.filter(item => item.show !== false).map(item => {
                  const active = statusFilter === item.id
                  return (
                    <button
                      key={item.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setStatusFilter(current => item.id === 'dormant' && current === 'dormant' ? 'all' : item.id)}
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

              <div className="flex flex-col gap-1.5 sm:flex-row sm:flex-wrap sm:items-center">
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
                  onChange={event => setRoleFilter(event.target.value as RoleFilter)}
                  className="h-8 rounded-lg border border-transparent bg-[#f4f6f9] pl-2.5 pr-7 text-[12.5px] text-[#374151] outline-none transition hover:bg-[#eef1f6] focus:border-[#003e7e]/35 focus:bg-white"
                >
                  <option value="all">全部角色</option>
                  <option value="admin">管理员</option>
                  <option value="editor">编辑用户</option>
                  <option value="viewer">查看用户</option>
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
            </div>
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

                  {showTierDividers && groupedVisible.disabled.length > 0 && (
                    <tr className="block bg-[#f8fafc] md:table-row">
                      <td colSpan={10} className="block px-3.5 py-1.5 text-[12px] md:table-cell">
                        <button
                          type="button"
                          onClick={() => setDisabledExpanded(v => !v)}
                          className="inline-flex items-center gap-1.5 font-medium text-[#6b7280] transition hover:text-[#111827]"
                        >
                          <ChevronDown size={13} className={`transition-transform ${disabledExpanded ? '' : '-rotate-90'}`} aria-hidden="true" />
                          <span>已停用账号（{groupedVisible.disabled.length} 人）</span>
                          {summary.handoverNeeded > 0 && (
                            <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[11.5px] font-medium text-amber-700">{summary.handoverNeeded} 人仍挂楼宇</span>
                          )}
                          <span className="text-[#9ca3af]">{disabledExpanded ? '收起' : '展开'}</span>
                        </button>
                      </td>
                    </tr>
                  )}
                  {showDisabledRows && groupedVisible.disabled.map(renderUserRow)}

                  {showTierDividers && groupedVisible.offboarded.length > 0 && (
                    <tr className="block bg-[#f8fafc] md:table-row">
                      <td colSpan={10} className="block px-3.5 py-1.5 text-[12px] md:table-cell">
                        <button
                          type="button"
                          onClick={() => setOffboardedExpanded(v => !v)}
                          className="inline-flex items-center gap-1.5 font-medium text-[#6b7280] transition hover:text-[#111827]"
                        >
                          <ChevronDown size={13} className={`transition-transform ${offboardedExpanded ? '' : '-rotate-90'}`} aria-hidden="true" />
                          <span>已离职人员（{groupedVisible.offboarded.length} 人，自动沉底收起）</span>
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
                {' · '}停用 {summary.disabled}
                {summary.handoverNeeded > 0 ? `（${summary.handoverNeeded} 人待交接楼宇）` : ''}
                {' · '}离职 {summary.offboarded}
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
            onClick={() => { const u = rowMenu.user; setRowMenu(null); void resetPasswordFor(u) }}
            className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-slate-700 hover:bg-slate-100"
          >
            <KeyRound size={13} aria-hidden="true" className="text-slate-500" />
            生成临时密码
          </button>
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
          {rowMenu.user.user_id !== operator?.userId && (
            <button
              type="button"
              role="menuitem"
              onClick={() => { const u = rowMenu.user; setRowMenu(null); void toggleStatusFor(u) }}
              className={`flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left ${rowMenu.user.disabled ? 'text-emerald-700 hover:bg-emerald-50' : 'text-red-700 hover:bg-red-50'}`}
            >
              {rowMenu.user.disabled ? <UserCheck size={13} aria-hidden="true" /> : <UserX size={13} aria-hidden="true" />}
              {rowMenu.user.disabled ? '重新启用账号' : '停用账号'}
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
        <form id="create-user-form" onSubmit={(event) => void handleCreate(event)} className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
          <Field label="中文名" field="chinese_name" form={createForm} setForm={setCreateForm} placeholder="例如：张明" />
          <Field label="英文名" field="full_name" form={createForm} setForm={setCreateForm} placeholder="例如：Ming Zhang" />
          <Field label="邮箱 *" field="email" form={createForm} setForm={setCreateForm} required type="email" placeholder="name@colliers.com" />
          <Field label="手机号 *" field="phone" form={createForm} setForm={setCreateForm} required type="tel" />
          <RoleField form={createForm} setForm={setCreateForm} />
          <GenderField form={createForm} setForm={setCreateForm} />
          <Field label="职位" field="title" form={createForm} setForm={setCreateForm} placeholder="例如：Senior Associate" />
          <Field label="分机号" field="internal_number" form={createForm} setForm={setCreateForm} placeholder="例如：COS1029" />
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
