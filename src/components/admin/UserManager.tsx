'use client'

import * as React from 'react'
import { KeyRound, LogOut, Plus, RefreshCw, ScanEye, Search, ShieldAlert, ShieldCheck, Users, X } from 'lucide-react'

import { useAdminEditProtection } from './AdminEditProtection'
import { UserProfileHeader } from './UserProfileHeader'
import { ProfileSection, UserActivityOverview } from './UserActivityOverview'
import { UserAssignmentsSection } from './UserAssignmentsSection'
import { useAdminOperator } from '@/src/app/admin/adminOperatorEmail'
import { Badge, Button, Dialog, EmptyState, ErrorState, Input, LoadingState } from '@/src/components/ui'
import { authFetch } from './adminRequest'
import { RolePermissionPanel } from './RolePermissionPanel'
import { useStartUserSimulation } from './useStartUserSimulation'
import { usePermissionContext } from '@/src/lib/system-config/client'
import { evaluatePermission } from '@/src/lib/permissions'
import { getUserRoleLabel } from '@/src/types/auth'

type UserRole = 'admin' | 'editor' | 'viewer'
type DirectoryTab = 'directory' | 'permissions'
type StatusFilter = 'all' | 'active' | 'disabled' | 'offboarded' | 'dormant' | 'pending_password'
type RoleFilter = 'all' | UserRole
type SortKey = 'default' | 'last_login_desc' | 'last_login_asc' | 'buildings_desc' | 'name_asc'

type UserRow = {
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

type AssignmentCounts = {
  user_id: string
  stock_assignment_count: number
  future_assignment_count: number
}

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

function displayName(row: UserRow) {
  return row.chinese_name || row.full_name || row.email || '未命名用户'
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
  if (days < 30) return `${days} 天前`
  if (days < 365) return `${Math.floor(days / 30)} 个月前`
  return `${Math.floor(days / 365)} 年前`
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
    <label className="block text-sm font-medium text-slate-700">
      {label}
      <Input
        required={required}
        type={type}
        placeholder={placeholder}
        inputMode={isPhone ? 'numeric' : undefined}
        pattern={isPhone ? '\\d{11}' : undefined}
        maxLength={isPhone ? 11 : undefined}
        value={form[field]}
        onChange={(event) => setForm((current) => ({ ...current, [field]: event.target.value }))}
        className="mt-1.5 bg-white"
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
    <label className="block text-sm font-medium text-slate-700">
      角色
      <select
        value={form.role}
        onChange={(event) => setForm((current) => ({ ...current, role: event.target.value as UserRole }))}
        className="mt-1.5 h-10 w-full rounded-[var(--cd-radius-md)] border border-[var(--cd-color-border)] bg-white px-3 text-sm text-slate-900 outline-none transition focus:border-[var(--cd-color-brand)] focus:ring-2 focus:ring-[var(--cd-color-focus)]"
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
      <legend className="text-sm font-medium text-slate-700">性别</legend>
      <div className="mt-1.5 grid h-10 grid-cols-3 rounded-[var(--cd-radius-md)] border border-[var(--cd-color-border)] bg-slate-50 p-0.5">
        {GENDER_OPTIONS.map(option => {
          const active = current === option.value
          return (
            <button
              key={option.label}
              type="button"
              aria-pressed={active}
              onClick={() => setForm(state => ({ ...state, gender: option.value }))}
              className={`rounded-[calc(var(--cd-radius-md)-2px)] text-sm font-medium transition focus-visible:outline-2 focus-visible:outline-[var(--cd-color-brand)] ${
                active
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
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

export function UserManager({ initialDormant = false }: { initialDormant?: boolean } = {}) {
  const [activeTab, setActiveTab] = React.useState<DirectoryTab>('directory')
  const [statusFilter, setStatusFilter] = React.useState<StatusFilter>(initialDormant ? 'dormant' : 'all')
  const [roleFilter, setRoleFilter] = React.useState<RoleFilter>('all')
  const [sortBy, setSortBy] = React.useState<SortKey>('default')
  const [rows, setRows] = React.useState<UserRow[]>([])
  const [loading, setLoading] = React.useState(true)
  const [error, setError] = React.useState('')
  const [assignmentState, setAssignmentState] = React.useState<AssignmentState>({ status: 'loading' })
  const directoryRequest = React.useRef<AbortController | null>(null)
  const assignmentRequest = React.useRef<AbortController | null>(null)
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

  React.useEffect(() => {
    let cancelled = false
    queueMicrotask(() => { if (!cancelled) void fetchUsers() })
    return () => {
      cancelled = true
      directoryRequest.current?.abort()
      assignmentRequest.current?.abort()
    }
  }, [fetchUsers])

  const summary = React.useMemo(() => {
    let active = 0
    let disabled = 0
    let offboarded = 0
    let dormant = 0
    let pendingPassword = 0
    for (const row of rows) {
      if (row.is_offboarded) offboarded++
      else if (row.disabled) disabled++
      else active++
      if (row.isDormant) dormant++
      if (row.must_change_password && !row.disabled && !row.is_offboarded) pendingPassword++
    }
    return { total: rows.length, active, disabled, offboarded, dormant, pendingPassword }
  }, [rows])

  const visibleRows = React.useMemo(() => {
    const keyword = search.trim().toLowerCase()
    const filtered = rows.filter(row => {
      if (statusFilter === 'active' && (row.disabled || row.is_offboarded)) return false
      if (statusFilter === 'disabled' && (!row.disabled || row.is_offboarded)) return false
      if (statusFilter === 'offboarded' && !row.is_offboarded) return false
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

    if (sortBy === 'default') return filtered
    const list = [...filtered]
    const countsByUser = assignmentState.status === 'ready' ? assignmentState.byUser : null
    list.sort((a, b) => {
      if (sortBy === 'last_login_desc') {
        const at = a.last_sign_in_at ? Date.parse(a.last_sign_in_at) : -1
        const bt = b.last_sign_in_at ? Date.parse(b.last_sign_in_at) : -1
        return bt - at
      }
      if (sortBy === 'last_login_asc') {
        const at = a.last_sign_in_at ? Date.parse(a.last_sign_in_at) : Number.MAX_SAFE_INTEGER
        const bt = b.last_sign_in_at ? Date.parse(b.last_sign_in_at) : Number.MAX_SAFE_INTEGER
        return at - bt
      }
      if (sortBy === 'buildings_desc') {
        const ac = (countsByUser?.get(a.user_id)?.stock_assignment_count ?? 0) + (countsByUser?.get(a.user_id)?.future_assignment_count ?? 0)
        const bc = (countsByUser?.get(b.user_id)?.stock_assignment_count ?? 0) + (countsByUser?.get(b.user_id)?.future_assignment_count ?? 0)
        return bc - ac || displayName(a).localeCompare(displayName(b), 'zh-CN')
      }
      return displayName(a).localeCompare(displayName(b), 'zh-CN')
    })
    return list
  }, [rows, search, statusFilter, roleFilter, sortBy, assignmentState])

  const hasActiveFilters = statusFilter !== 'all' || roleFilter !== 'all' || sortBy !== 'default' || search.trim().length > 0

  React.useEffect(() => {
    if (!selectedId || !profile.current) return
    profile.current.scrollTop = 0
    profile.current.focus({ preventScroll: true })
  }, [selectedId])

  const openManager = (row: UserRow) => {
    if (row.user_id === selectedId || busy) return
    if (profileDirty && !window.confirm('用户资料尚未保存，放弃修改并切换用户？')) return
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
      if (!window.confirm(`确认将「${displayName(selected)}」的角色从「${currentRoleLabel}」改为「${requestedRoleLabel}」？`)) return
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

  const toggleStatus = async () => {
    if (!selected) return
    const nextDisabled = !selected.disabled
    const actionText = nextDisabled ? '停用' : '启用'
    if (!window.confirm(
      nextDisabled
        ? `确认停用「${displayName(selected)}」？\n\n该用户将无法再次登录，历史填报和任务记录不会删除。`
        : `确认重新启用「${displayName(selected)}」？`,
    )) return
    setBusy('status')
    try {
      const result = await authFetch('/api/admin/users', {
        method: 'PATCH',
        body: JSON.stringify({ action: 'set_status', userId: selected.user_id, disabled: nextDisabled }),
      })
      showNotice(result.message, true)
      setAuditRevision(value => value + 1)
      const refreshedUsers = await fetchUsers()
      const savedUser = refreshedUsers.find(row => row.user_id === selected.user_id)
      setSelected(savedUser ?? { ...selected, disabled: nextDisabled })
    } catch (statusError) {
      showNotice(statusError instanceof Error ? statusError.message : `${actionText}失败`, false)
    } finally {
      setBusy('')
    }
  }

  const handleForceLogout = async () => {
    if (!selected || selected.user_id === operator?.userId || selected.is_offboarded) return
    if (!window.confirm(`确认强制「${displayName(selected)}」下线？\n\n当前登录会话将立即失效，对方下次操作需重新输入凭据登录。`)) return
    setBusy('logout')
    try {
      const result = await authFetch('/api/admin/users', {
        method: 'PATCH',
        body: JSON.stringify({ action: 'force_logout', userId: selected.user_id }),
      })
      showNotice(result.message || '已强制下线', true)
      setAuditRevision(value => value + 1)
      const refreshedUsers = await fetchUsers()
      const savedUser = refreshedUsers.find(row => row.user_id === selected.user_id)
      setSelected(savedUser ?? { ...selected, has_active_session: false })
    } catch (logoutError) {
      showNotice(logoutError instanceof Error ? logoutError.message : '强制下线失败', false)
    } finally {
      setBusy('')
    }
  }

  const handleResetPassword = async () => {
    if (!selected) return
    if (!window.confirm(`确认重置「${displayName(selected)}」的密码吗？\n\n系统将生成临时密码，对方首次登录后必须修改。`)) return
    setBusy('password')
    try {
      const { temporaryPassword } = await resetUserPassword(selected.user_id)
      setCopyStatus('')
      setAuditRevision(value => value + 1)
      setOneTimeCredential({
        email: selected.email ?? '',
        phone: selected.phone ?? '',
        password: temporaryPassword,
      })
      const refreshedUsers = await fetchUsers()
      const savedUser = refreshedUsers.find(row => row.user_id === selected.user_id)
      if (savedUser) setSelected(savedUser)
    } catch (resetError) {
      showNotice(resetError instanceof Error ? resetError.message : '重置失败', false)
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
      if (!window.confirm(`确认将「${displayName(selected)}」标记为已离职？\n将立即停用登录，释放存量楼宇 ${counts?.stock_assignment_count ?? 0} 栋、当季及未来供应 ${counts?.future_assignment_count ?? 0} 项。全部历史记录保留。`)) return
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
    setSortBy('default')
    changeSearch('')
  }

  const aiSummaryLabel = permissions.config.module_flags.ai_entry === 'off'
    ? 'AI 已关闭'
    : permissions.config.module_flags.ai_entry === 'role_based' && permissions.config.role_ai_policy.editor.ai_chat
      ? 'AI 已向编辑开放'
      : 'AI 仅管理员可用'

  const statusTabs: Array<{ id: StatusFilter; label: string; count: number; show?: boolean }> = [
    { id: 'all', label: '全部', count: summary.total },
    { id: 'active', label: '正常在职', count: summary.active },
    { id: 'disabled', label: '已停用', count: summary.disabled },
    { id: 'offboarded', label: '已离职', count: summary.offboarded },
    { id: 'dormant', label: statusFilter === 'dormant' ? '超180天未登录 · 取消筛选' : '超180天未登录', count: summary.dormant },
    { id: 'pending_password', label: '待首次改密', count: summary.pendingPassword, show: summary.pendingPassword > 0 || statusFilter === 'pending_password' },
  ]

  return (
    <div className="flex h-full min-h-0 w-full flex-col gap-3.5 p-4 sm:p-5">
      {!selected && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="inline-flex rounded-xl border border-[var(--cd-color-border)] bg-slate-100/80 p-1" role="tablist" aria-label="用户与权限视图">
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'directory'}
              onClick={() => setActiveTab('directory')}
              className={`inline-flex min-h-9 items-center gap-2 rounded-lg px-3.5 text-sm font-medium transition ${
                activeTab === 'directory'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Users size={15} aria-hidden="true" />
              人员目录
              {!loading && !error && (
                <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700 tabular-nums">
                  {rows.length}
                </span>
              )}
            </button>
            {canManage && (
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'permissions'}
                onClick={() => setActiveTab('permissions')}
                className={`inline-flex min-h-9 items-center gap-2 rounded-lg px-3.5 text-sm font-medium transition ${
                  activeTab === 'permissions'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <ShieldCheck size={15} aria-hidden="true" />
                角色权限规则
                <span className="hidden rounded-full bg-[#003e7e]/8 px-2 py-0.5 text-xs font-normal text-[#003e7e] sm:inline">
                  {aiSummaryLabel}
                </span>
              </button>
            )}
          </div>

          {activeTab === 'directory' && (
            <div className="flex flex-wrap items-center gap-2">
              <Button type="button" variant="secondary" onClick={() => void fetchUsers()} disabled={loading || Boolean(busy)}>
                <RefreshCw size={14} aria-hidden="true" className={loading ? 'animate-spin' : undefined} />
                {loading ? '加载中…' : '刷新'}
              </Button>
              <Button type="button" disabled={Boolean(busy)} onClick={openCreate}>
                <Plus size={15} aria-hidden="true" />
                新增用户
              </Button>
            </div>
          )}
        </div>
      )}

      {notice && (
        <div
          role="status"
          className={`flex items-center justify-between gap-3 rounded-xl border px-4 py-2.5 text-sm ${
            notice.success
              ? 'border-emerald-200 bg-emerald-50/90 text-emerald-800'
              : 'border-red-200 bg-red-50/90 text-red-800'
          }`}
        >
          <span>{notice.text}</span>
          <button
            type="button"
            aria-label="关闭提示"
            onClick={() => setNotice(null)}
            className="rounded p-1 opacity-70 transition hover:opacity-100"
          >
            <X size={14} aria-hidden="true" />
          </button>
        </div>
      )}

      {!selected && activeTab === 'permissions' ? (
        <div className="min-h-0 flex-1 overflow-y-auto pb-4">
          <RolePermissionPanel />
        </div>
      ) : (
        <>
          {!selected && (
            <div className="flex flex-col gap-2.5 rounded-xl border border-[var(--cd-color-border)] bg-[var(--cd-color-surface)] p-3.5">
              <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="按账号状态筛选">
                {statusTabs.filter(item => item.show !== false).map(item => {
                  const active = statusFilter === item.id
                  return (
                    <button
                      key={item.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setStatusFilter(current => item.id === 'dormant' && current === 'dormant' ? 'all' : item.id)}
                      className={`inline-flex min-h-9 items-center gap-1.5 rounded-lg border px-3 py-1 text-sm font-medium transition focus-visible:outline-2 focus-visible:outline-[var(--cd-color-brand)] ${
                        active
                          ? 'border-[#003e7e] bg-[#003e7e] text-white'
                          : 'border-slate-200 bg-slate-50/80 text-slate-700 hover:border-slate-300 hover:bg-slate-100/70'
                      }`}
                    >
                      <span>{item.label}</span>
                      {!loading && !error && (
                        <span className={`tabular-nums text-xs ${active ? 'text-white/85' : 'text-slate-500'}`}>
                          {item.count}
                        </span>
                      )}
                    </button>
                  )
                })}
              </div>

              <div className="flex flex-col gap-2.5 border-t border-slate-100 pt-2.5 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
                <div className="flex min-w-0 flex-1 flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center sm:gap-2.5">
                  <label ref={directorySearch} className="relative w-full min-w-0 sm:w-auto sm:min-w-[240px] sm:max-w-sm sm:flex-1">
                    <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
                    <Input
                      value={search}
                      onChange={(event) => changeSearch(event.target.value)}
                      placeholder="搜索姓名、邮箱、电话、职位或角色"
                      className="bg-slate-50/70 pl-9 focus:bg-white"
                    />
                  </label>

                  <div className="grid grid-cols-2 gap-2 sm:flex sm:items-center sm:gap-2.5">
                    <select
                      aria-label="按角色筛选"
                      value={roleFilter}
                      onChange={event => setRoleFilter(event.target.value as RoleFilter)}
                      className="h-9 rounded-[var(--cd-radius-md)] border border-[var(--cd-color-border)] bg-white pl-3 pr-7 text-sm text-slate-700 outline-none focus:border-[var(--cd-color-brand)] focus:ring-2 focus:ring-[var(--cd-color-focus)]"
                    >
                      <option value="all">全部角色</option>
                      <option value="admin">管理员</option>
                      <option value="editor">编辑用户</option>
                      <option value="viewer">查看用户</option>
                    </select>

                    <select
                      aria-label="排序方式"
                      value={sortBy}
                      onChange={event => setSortBy(event.target.value as SortKey)}
                      className="h-9 rounded-[var(--cd-radius-md)] border border-[var(--cd-color-border)] bg-white pl-3 pr-7 text-sm text-slate-700 outline-none focus:border-[var(--cd-color-brand)] focus:ring-2 focus:ring-[var(--cd-color-focus)]"
                    >
                      <option value="default">默认排序</option>
                      <option value="last_login_desc">最近登录（新到旧）</option>
                      <option value="last_login_asc">最近登录（旧到新）</option>
                      <option value="buildings_desc">负责楼宇（多到少）</option>
                      <option value="name_asc">按姓名排序</option>
                    </select>
                  </div>
                </div>

                <div className="flex items-center gap-2.5 text-xs text-slate-600">
                  {!loading && !error && (
                    <span className="tabular-nums">
                      显示 <strong className="font-semibold text-slate-900">{visibleRows.length}</strong> / {rows.length} 名用户
                    </span>
                  )}
                  {hasActiveFilters && (
                    <button
                      type="button"
                      onClick={resetAllFilters}
                      className="rounded-md px-2 py-1 text-xs font-medium text-[var(--cd-color-brand)] hover:bg-[var(--cd-color-brand-soft)]"
                    >
                      重置筛选
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}

          {!loading && !error && assignmentState.status === 'failed' && (
            <div className="flex items-center gap-3 rounded-lg border border-amber-200 bg-amber-50/80 px-3.5 py-2 text-sm text-amber-900" role="status">
              <span>负责楼宇统计暂时加载失败</span>
              <Button type="button" variant="secondary" size="sm" onClick={() => void fetchAssignmentCounts()}>重试统计</Button>
            </div>
          )}

          <div className="flex min-h-0 min-w-0 flex-1 gap-4">
            <div
              className={`min-h-0 overflow-hidden rounded-xl border border-[var(--cd-color-border)] bg-[var(--cd-color-surface)] ${
                selected ? 'flex w-64 shrink-0 flex-col max-md:hidden lg:w-72' : 'flex w-full flex-col'
              }`}
            >
              {selected && (
                <div className="shrink-0 border-b border-slate-100 p-3">
                  <label className="relative block">
                    <Search aria-hidden="true" className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
                    <Input
                      value={search}
                      onChange={event => changeSearch(event.target.value)}
                      placeholder="快速切换用户…"
                      aria-label="快速切换用户"
                      className="bg-slate-50/80 pl-8 text-sm focus:bg-white"
                    />
                  </label>
                  <p className="mt-2 text-xs tabular-nums text-slate-500">共 {visibleRows.length} 名用户</p>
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
                ) : selected ? (
                  <ul aria-label="切换用户" className="divide-y divide-slate-100">
                    {visibleRows.map(row => {
                      const active = row.user_id === selectedId
                      const muted = row.disabled || row.is_offboarded
                      return (
                        <li key={row.user_id}>
                          <button
                            type="button"
                            aria-current={active || undefined}
                            disabled={Boolean(busy)}
                            onClick={() => openManager(row)}
                            className={`flex min-h-14 w-full items-center justify-between gap-2 px-3.5 py-2.5 text-left text-sm transition focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--cd-color-brand)] ${
                              active
                                ? 'bg-[#003e7e]/[0.08] text-[#003e7e]'
                                : muted
                                  ? 'bg-slate-50/50 text-slate-500 hover:bg-slate-100/70'
                                  : 'text-slate-900 hover:bg-slate-50'
                            }`}
                          >
                            <span className="min-w-0 flex-1">
                              <span className={`block truncate font-semibold ${active ? 'text-[#003e7e]' : muted ? 'text-slate-600' : 'text-slate-900'}`}>
                                {displayName(row)}
                              </span>
                              <span className="mt-0.5 block truncate text-xs text-slate-600">
                                {getUserRoleLabel(row.role)}
                                {row.is_offboarded ? ' · 已离职' : row.disabled ? ' · 已停用' : ''}
                              </span>
                            </span>
                            <span
                              aria-hidden="true"
                              className={`h-2 w-2 shrink-0 rounded-full ${
                                row.is_offboarded ? 'bg-rose-400' : row.disabled ? 'bg-slate-300' : 'bg-emerald-500'
                              }`}
                            />
                          </button>
                        </li>
                      )
                    })}
                  </ul>
                ) : (
                  <table className="block w-full border-collapse text-left text-sm md:table md:min-w-[980px]">
                    <thead className="sticky top-0 z-10 hidden bg-slate-50/95 text-xs font-semibold text-slate-600 backdrop-blur-xs md:table-header-group">
                      <tr>
                        <th className="border-b border-slate-200 px-5 py-3">姓名与职位</th>
                        <th className="border-b border-slate-200 px-4 py-3">状态</th>
                        <th className="border-b border-slate-200 px-4 py-3">角色</th>
                        <th className="border-b border-slate-200 px-4 py-3">联系方式</th>
                        <th className="border-b border-slate-200 px-4 py-3">负责楼宇</th>
                        <th className="border-b border-slate-200 px-4 py-3">最近登录</th>
                        <th className="border-b border-slate-200 px-5 py-3 text-right">操作</th>
                      </tr>
                    </thead>
                    <tbody className="block divide-y divide-slate-100 md:table-row-group">
                      {visibleRows.map((row) => {
                        const counts = assignmentState.status === 'ready' ? assignmentState.byUser.get(row.user_id) : undefined
                        const stockCount = counts?.stock_assignment_count ?? 0
                        const futureCount = counts?.future_assignment_count ?? 0
                        const muted = row.disabled || row.is_offboarded
                        const relativeLogin = formatRelativeDays(row.last_sign_in_at)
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
                            className={`grid grid-cols-[auto_1fr_auto] items-center gap-x-2 px-3 py-2.5 transition md:table-row ${
                              muted ? 'bg-slate-50/55 hover:bg-slate-100/60' : 'bg-white hover:bg-slate-50/80'
                            }`}
                          >
                            <td className="col-span-2 min-w-0 break-words md:px-5 md:py-3.5">
                              <div className={`font-medium ${muted ? 'text-slate-600' : 'text-slate-900'}`}>
                                {displayName(row)}
                              </div>
                              {(row.full_name && row.chinese_name) || row.title ? (
                                <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-600">
                                  {row.full_name && row.chinese_name && (
                                    <span data-user-english-name>{row.full_name}</span>
                                  )}
                                  {row.title && (
                                    <span className="text-slate-500">{row.full_name && row.chinese_name ? `· ${row.title}` : row.title}</span>
                                  )}
                                </div>
                              ) : null}
                              <details className="mt-1 text-sm text-slate-600 md:hidden">
                                <summary className="min-h-11 cursor-pointer rounded-md py-3 font-medium text-[#003e7e] focus-visible:outline-2">详情</summary>
                                <div className="space-y-1 pb-2 text-xs text-slate-600">
                                  <p>{row.email || '—'}{row.phone ? ` · ${row.phone}` : ''}</p>
                                  <p>负责楼宇 · {assignmentState.status === 'ready' ? `${stockCount} 栋存量 · ${futureCount} 项未来` : assignmentState.status === 'loading' ? '统计加载中…' : '—'}</p>
                                  <p>最近登录 · {formatDateTime(row.last_sign_in_at)}</p>
                                </div>
                              </details>
                            </td>
                            <td className="row-start-2 md:px-4 md:py-3.5">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <Badge tone={row.is_offboarded ? 'danger' : row.disabled ? 'neutral' : 'success'}>
                                  {row.is_offboarded ? '已离职' : row.disabled ? '已停用' : '正常'}
                                </Badge>
                                {row.must_change_password && !muted && (
                                  <span className="inline-block rounded-md bg-sky-50 px-2 py-0.5 text-xs font-medium text-sky-800">
                                    待改密
                                  </span>
                                )}
                                {row.isDormant && (
                                  <span className="inline-block rounded-md bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-950">
                                    超180天未登录
                                  </span>
                                )}
                              </div>
                            </td>
                            <td className="row-start-2 md:px-4 md:py-3.5">
                              <Badge tone={row.role === 'admin' ? 'brand' : 'neutral'}>
                                {getUserRoleLabel(row.role)}
                              </Badge>
                            </td>
                            <td className="hidden px-4 py-3.5 md:table-cell">
                              <div className="text-sm text-slate-700">{row.email || '—'}</div>
                              {row.phone && <div className="mt-0.5 text-xs tabular-nums text-slate-500">{row.phone}</div>}
                            </td>
                            <td className="hidden px-4 py-3.5 tabular-nums md:table-cell">
                              {assignmentState.status === 'loading' ? (
                                <span className="text-xs text-slate-500">统计加载中…</span>
                              ) : assignmentState.status === 'failed' ? (
                                <span className="text-slate-400">—</span>
                              ) : stockCount === 0 && futureCount === 0 ? (
                                <span className="text-xs text-slate-500">未分配</span>
                              ) : (
                                <div className="text-sm text-slate-700">
                                  <span>{stockCount} 栋存量</span>
                                  {futureCount > 0 && <span className="ml-1.5 text-xs text-slate-500">· {futureCount} 项未来</span>}
                                </div>
                              )}
                            </td>
                            <td className="hidden px-4 py-3.5 tabular-nums md:table-cell">
                              <div className="text-sm text-slate-700">{formatDateTime(row.last_sign_in_at)}</div>
                              {relativeLogin && <div className="mt-0.5 text-xs text-slate-500">{relativeLogin}</div>}
                            </td>
                            <td className="col-start-3 row-start-1 row-span-2 text-right md:px-5 md:py-3.5">
                              <div className="inline-flex items-center justify-end gap-1.5">
                                {canQuickSimulate && (
                                  <button
                                    type="button"
                                    title={`模拟 ${displayName(row)} 的视角`}
                                    aria-label={`模拟 ${displayName(row)}`}
                                    disabled={Boolean(busy) || Boolean(simulatingId)}
                                    onClick={() => void simulate({ id: row.user_id, name: displayName(row), disabled: row.disabled })}
                                    className="hidden h-8 w-8 items-center justify-center rounded-lg border border-transparent text-slate-500 transition hover:border-slate-200 hover:bg-slate-100 hover:text-[var(--cd-color-brand)] focus-visible:outline-2 focus-visible:outline-[var(--cd-color-brand)] disabled:opacity-50 md:inline-flex"
                                  >
                                    <ScanEye size={15} aria-hidden="true" />
                                  </button>
                                )}
                                <Button type="button" variant="secondary" size="sm" className="min-h-11 md:min-h-8" onClick={() => openManager(row)}>
                                  管理
                                </Button>
                              </div>
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                )}
              </div>
            </div>

            {selected && (
              <article
                ref={profile}
                tabIndex={-1}
                aria-labelledby="selected-user-name"
                onKeyDown={event => { if (event.key === 'Escape' && !event.defaultPrevented) closeManager() }}
                className="min-w-0 flex-1 overflow-y-auto outline-none"
              >
                <div className="mx-auto max-w-[78rem] space-y-4 pb-6" key={selected.user_id}>
                  <UserProfileHeader
                    id={selected.user_id}
                    name={displayName(selected)}
                    englishName={selected.full_name}
                    title={selected.title}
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
                    onClose={closeManager}
                  />

                  {!selected.is_offboarded && (
                    <ProfileSection
                      title="基本资料与角色"
                      badge={profileDirty ? '有未保存修改' : undefined}
                      initialOpen={expandProfileOnOpen}
                    >
                      <form onSubmit={(event) => void saveProfile(event)}>
                        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
                          <Field label="中文名" field="chinese_name" form={editForm} setForm={setEditForm} />
                          <Field label="英文名" field="full_name" form={editForm} setForm={setEditForm} />
                          <Field label="邮箱 *" field="email" form={editForm} setForm={setEditForm} required type="email" />
                          <Field label="手机号 *" field="phone" form={editForm} setForm={setEditForm} required type="tel" />
                          <GenderField form={editForm} setForm={setEditForm} />
                          <Field label="职位" field="title" form={editForm} setForm={setEditForm} />
                          <Field label="分机号" field="internal_number" form={editForm} setForm={setEditForm} />
                          <RoleField form={editForm} setForm={setEditForm} />
                        </div>

                        <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-4">
                          <p className="text-xs text-slate-600">
                            {selected.role !== editForm.role
                              ? `角色将从「${getUserRoleLabel(selected.role)}」变更为「${getUserRoleLabel(editForm.role)}」，下方权限一览已实时预览。`
                              : '手机号作为登录校验凭据之一，请与本人常用号码保持一致。'}
                          </p>
                          <Button type="submit" disabled={Boolean(busy)}>
                            {busy === 'profile'
                              ? '保存中…'
                              : selected.role !== editForm.role
                                ? `保存并设为${getUserRoleLabel(editForm.role)}`
                                : '保存资料'}
                          </Button>
                        </div>
                      </form>
                    </ProfileSection>
                  )}

                  <UserAssignmentsSection userId={selected.user_id} revision={auditRevision} />

                  {operator && (
                    <UserActivityOverview
                      userId={selected.user_id}
                      role={selected.role}
                      previewRole={!selected.is_offboarded ? editForm.role : selected.role}
                      email={selected.email}
                      operatorId={operator.userId}
                      sessionId={operator.sessionId}
                      revision={auditRevision}
                    />
                  )}

                  {!selected.is_offboarded && (
                    <ProfileSection title="账号安全" initialOpen>
                      <div className="space-y-4">
                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                          <div className="rounded-lg border border-slate-200/80 bg-slate-50/70 px-3.5 py-2.5">
                            <div className="text-xs text-slate-500">密码状态</div>
                            <div className="mt-1 text-sm font-medium text-slate-900">
                              {selected.must_change_password ? '待首次改密（临时密码）' : '已设置正式密码'}
                            </div>
                          </div>
                          <div className="rounded-lg border border-slate-200/80 bg-slate-50/70 px-3.5 py-2.5">
                            <div className="text-xs text-slate-500">单设备会话</div>
                            <div className="mt-1 text-sm font-medium text-slate-900">
                              {selected.has_active_session ? '当前已登录' : '未登录或已下线'}
                            </div>
                          </div>
                          <div className="rounded-lg border border-slate-200/80 bg-slate-50/70 px-3.5 py-2.5">
                            <div className="text-xs text-slate-500">账号状态</div>
                            <div className="mt-1 text-sm font-medium text-slate-900">
                              {selected.disabled ? '已停用（可重新启用）' : '正常使用中'}
                            </div>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-2.5">
                          <Button type="button" variant="secondary" onClick={() => void handleResetPassword()} disabled={Boolean(busy)}>
                            <KeyRound size={15} aria-hidden="true" />
                            {busy === 'password' ? '生成中…' : '生成临时密码'}
                          </Button>
                          {selected.user_id !== operator?.userId && !selected.disabled && (
                            <Button type="button" variant="secondary" onClick={() => void handleForceLogout()} disabled={Boolean(busy)}>
                              <LogOut size={15} aria-hidden="true" />
                              {busy === 'logout' ? '处理中…' : '强制下线'}
                            </Button>
                          )}
                        </div>

                        {selected.user_id !== operator?.userId && (
                          <div className="rounded-xl border border-red-200/70 bg-red-50/40 p-4">
                            <div className="mb-3 flex items-center gap-1.5 text-xs font-semibold text-red-900">
                              <ShieldAlert size={14} aria-hidden="true" />
                              账号停用与离职处理
                            </div>
                            <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
                              <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200/80 bg-white px-3.5 py-3">
                                <div className="min-w-0 flex-1">
                                  <div className="text-sm font-medium text-slate-900">
                                    {selected.disabled ? '重新启用账号' : '暂时停用账号'}
                                  </div>
                                  <p className="mt-0.5 text-xs text-slate-600">
                                    {selected.disabled
                                      ? '恢复该账号的登录与业务访问权限。'
                                      : '禁止登录，保留历史填报与名下楼宇分配，可随时恢复。'}
                                  </p>
                                </div>
                                <Button
                                  type="button"
                                  size="sm"
                                  onClick={() => void toggleStatus()}
                                  disabled={Boolean(busy)}
                                  variant={selected.disabled ? 'secondary' : 'danger'}
                                >
                                  {busy === 'status' ? '处理中…' : selected.disabled ? '重新启用账号' : '停用账号'}
                                </Button>
                              </div>

                              <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-red-200/80 bg-white px-3.5 py-3">
                                <div className="min-w-0 flex-1">
                                  <div className="text-sm font-medium text-red-900">标记已离职</div>
                                  <p className="mt-0.5 text-xs text-slate-600">
                                    不可恢复。立即停用登录并释放全部名下存量楼宇与未来供应分配。
                                  </p>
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
                            </div>
                          </div>
                        )}
                      </div>
                    </ProfileSection>
                  )}
                </div>
              </article>
            )}
          </div>
        </>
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
        <form id="create-user-form" onSubmit={(event) => void handleCreate(event)} className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label="中文名" field="chinese_name" form={createForm} setForm={setCreateForm} placeholder="例如：张明" />
          <Field label="英文名" field="full_name" form={createForm} setForm={setCreateForm} placeholder="例如：Ming Zhang" />
          <Field label="邮箱 *" field="email" form={createForm} setForm={setCreateForm} required type="email" placeholder="name@colliers.com" />
          <Field label="手机号 *" field="phone" form={createForm} setForm={setCreateForm} required type="tel" placeholder="11 位数字手机号" />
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
          <div className="space-y-3 rounded-xl border border-[var(--cd-color-border)] bg-slate-50 p-4">
            <div>
              <div className="text-xs text-slate-500">邮箱</div>
              <div className="mt-1 break-all text-sm font-medium text-slate-900">{oneTimeCredential.email || '—'}</div>
            </div>
            <div>
              <div className="text-xs text-slate-500">手机号</div>
              <div className="mt-1 text-sm font-medium tabular-nums text-slate-900">{oneTimeCredential.phone || '—'}</div>
            </div>
            <div>
              <div className="text-xs text-slate-500">临时密码</div>
              <div className="mt-1 break-all font-mono text-base font-semibold text-slate-900">{oneTimeCredential.password}</div>
            </div>
          </div>
        </Dialog>
      )}
    </div>
  )
}
