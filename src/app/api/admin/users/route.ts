import { withAuditOutcome } from '@/src/lib/audit/routeOutcome';
import { z } from 'zod'
import { assignmentImpactSchema, assignmentSnapshotSchema } from '@/src/components/admin/userDirectoryHelpers'
import { managementClient } from '../managementAccess'
import { withCriticalAudit } from '@/src/lib/serverAudit';
import { NextRequest, NextResponse } from 'next/server'
import { createClient, type SupabaseClient, type User } from '@supabase/supabase-js'
import { denyImpersonatedMutation, resolveEffectiveRequestIdentity, type EffectiveRequestIdentity } from '@/src/lib/server/impersonationAuth'
import { createIsolatedRequestTiming } from '@/src/lib/server/isolatedRequestTiming'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

const ADMIN_FORM_ROLES = new Set(['admin', 'editor', 'viewer', 'user'])
const PROFILE_FIELDS = ['chinese_name', 'full_name', 'phone', 'gender', 'title', 'internal_number'] as const

type AdminContext = {
  client: SupabaseClient
  caller: User
  identity: EffectiveRequestIdentity
}

function toDatabaseRole(value: unknown) {
  const normalized = String(value ?? '').trim().toLowerCase()
  if (!ADMIN_FORM_ROLES.has(normalized)) return null
  return normalized === 'user' ? 'viewer' : normalized
}

function createAdminClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SECRET_KEY
  if (!url || !key) throw new Error('Server misconfiguration')
  return createClient(url, key, {
    auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
  })
}

async function requireAdmin(request: NextRequest): Promise<AdminContext | NextResponse> {
  const client = createAdminClient()
  const identityResult = await resolveEffectiveRequestIdentity(request, client)
  if ('response' in identityResult) return identityResult.response
  const { identity } = identityResult
  if (identity.effectiveRole !== 'admin') {
    return NextResponse.json({ error: '权限不足，仅管理员可执行此操作' }, { status: 403 })
  }
  return { client, caller: identity.caller, identity }
}

function isAdminContext(value: AdminContext | NextResponse): value is AdminContext {
  return !(value instanceof NextResponse)
}

function normalizeText(value: unknown, maxLength = 200) {
  if (value === null || value === undefined) return null
  const text = String(value).trim()
  return text ? text.slice(0, maxLength) : null
}

type RequestTiming = ReturnType<typeof createIsolatedRequestTiming>

async function directoryProfiles(client: SupabaseClient) {
  const page = (offset: number) => client.from('user_roles')
    .select('user_id, role, chinese_name, full_name, email, phone, gender, title, internal_number, created_at, is_offboarded, offboarded_at, session_id, profile_version', { count: 'exact' })
    .order('created_at', { ascending: false }).order('user_id').range(offset, offset + 499)
  const rows: NonNullable<Awaited<ReturnType<typeof page>>['data']> = []
  for (;;) {
    const { data, error, count } = await page(rows.length)
    if (error || !data || (!data.length && count != null && rows.length < count)) throw new Error('用户目录不完整')
    rows.push(...data)
    if (count != null ? rows.length >= count : data.length < 500) return rows
  }
}

async function directoryAuth(client: SupabaseClient) {
  const users = new Map<string, User>()
  for (let page = 1; ; page++) {
    const { data, error } = await client.auth.admin.listUsers({ page, perPage: 1000 })
    if (error) throw error
    const before = users.size
    for (const user of data.users) users.set(user.id, user)
    if (data.users.length && users.size === before) throw new Error('登录目录分页重复')
    if (!data.nextPage && data.users.length < 1000 && !(data.total > users.size)) return users
    if (!data.users.length) throw new Error('登录目录不完整')
  }
}

async function readUserDirectory(client: SupabaseClient, timing: RequestTiming) {
  const [profiles, authById] = await Promise.all([
    timing.measure('profiles', () => directoryProfiles(client)),
    timing.measure('auth-directory', () => directoryAuth(client)),
  ])
  const now = Date.now()
  return profiles.map((profile) => {
    const { session_id, ...safeProfile } = profile
    const authUser = authById.get(profile.user_id)
    const bannedUntil = authUser?.banned_until ?? null
    const disabled = !authUser || profile.is_offboarded || Boolean(bannedUntil && Date.parse(bannedUntil) > now)
    const lastActive = authUser?.last_sign_in_at ?? authUser?.created_at ?? profile.created_at
    return {
      ...safeProfile,
      role: toDatabaseRole(profile.role),
      email: authUser?.email ?? profile.email,
      disabled,
      isDormant: !disabled && Date.parse(lastActive) < now - 180 * 86400000,
      must_change_password: Boolean(authUser?.app_metadata?.must_change_password),
      has_active_session: !disabled && Boolean(session_id),
      banned_until: bannedUntil,
      last_sign_in_at: authUser?.last_sign_in_at ?? null,
    }
  })
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

async function readAssignmentImpact(actor: SupabaseClient, userId: string | null = null) {
  const { data, error } = await actor.rpc('admin_user_assignment_impact_v1', { p_target_user_id: userId })
  if (error) throw new Error('无法核对负责项目')
  const snapshot = assignmentSnapshotSchema.parse(data)
  if (userId && (snapshot.assignments.length !== 1 || snapshot.assignments[0].user_id !== userId)) {
    throw new Error('用户任务统计不完整')
  }
  return { ...snapshot, stockBuildings: data.stockBuildings, futureSupplies: data.futureSupplies }
}

const roleChangeSchema = z.strictObject({
  action: z.literal('update_role'),
  userId: z.string().trim().min(1),
  role: z.enum(['viewer', 'editor']),
  expectedRole: z.enum(['viewer', 'editor', 'admin']),
})

function roleConflict(message?: string) {
  return NextResponse.json({
    error: message === 'ASSIGNMENT_HANDOVER_REQUIRED'
      ? '名下仍有待交接项目，请完成交接后再设为查看用户'
      : '用户角色或账号状态已变化，请刷新后重新核对',
  }, { status: 409 })
}

export const GET = withAuditOutcome('admin/users', async function (request: NextRequest) {
  const timing = createIsolatedRequestTiming(request)
  const view = request.nextUrl.searchParams.get('view')
  const denied = () => NextResponse.json({ error: '当前账号无管理权限' }, { status: 403 })
  const respond = async (body: object) => {
    if (!await managementClient(request)) return denied()
    return timing.response(() => NextResponse.json(body, {
      headers: { 'Cache-Control': 'private, no-store' },
    }))
  }
  try {
    const context = await timing.measure('auth', () => requireAdmin(request))
    if (!isAdminContext(context)) return context
    const actor = await managementClient(request)
    if (!actor) return denied()
    const { client } = context

    if (view === 'directory') return await respond({ users: await readUserDirectory(client, timing) })
    if (view === 'assignments') {
      const { period, assignments } = await timing.measure('database', () => readAssignmentImpact(actor))
      return await respond({ period, assignments })
    }
    if (view === 'user_assignments') {
      const targetUserId = request.nextUrl.searchParams.get('userId')?.trim() ?? ''
      if (!UUID_RE.test(targetUserId)) return NextResponse.json({ error: '目标用户参数无效' }, { status: 400 })
      const { period, assignments, stockBuildings, futureSupplies } = await timing.measure('database', () => readAssignmentImpact(actor, targetUserId))
      if (!Array.isArray(stockBuildings) || !Array.isArray(futureSupplies)
        || assignments[0].stock_assignment_count !== stockBuildings.length
        || assignments[0].future_assignment_count !== futureSupplies.length) throw new Error('项目明细不完整')
      return await respond({ period, stockBuildings, futureSupplies })
    }
    if (view !== null) return NextResponse.json({ error: '不支持的用户列表视图' }, { status: 400 })

    // Retain the full response for clients using the original GET contract.
    const [directory, snapshot] = await Promise.all([
      readUserDirectory(client, timing), timing.measure('database', () => readAssignmentImpact(actor)),
    ])
    const counts = new Map(snapshot.assignments.map(row => [row.user_id, row]))
    const users = directory.map(user => {
      const row = counts.get(user.user_id)
      if (!row) throw new Error('任务统计不完整')
      return { ...user, stock_assignment_count: row.stock_assignment_count, future_assignment_count: row.future_assignment_count }
    })
    return await respond({ users })
  } catch {
    console.error('[admin/users] 获取用户失败')
    return NextResponse.json({ error: view === 'assignments' ? '任务统计加载失败' : '用户列表加载失败' }, { status: 500 })
  }
});

export const PATCH = withAuditOutcome('admin/users', async function (request: NextRequest) {
  try {
    const context = await requireAdmin(request)
    if (!isAdminContext(context)) return context
    const { client, caller, identity } = context
    const impersonationBlock = denyImpersonatedMutation(identity)
    if (impersonationBlock) return impersonationBlock
    const body = await request.json().catch(() => null) as Record<string, unknown> | null
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return NextResponse.json({ error: '请求格式不正确' }, { status: 400 })
    }
    const action = String(body.action ?? '')
    const requestedId = String(body.userId ?? '').trim().toLowerCase()
    if (!requestedId) return NextResponse.json({ error: '缺少目标用户' }, { status: 400 })

    if (body.dryRun === true) return NextResponse.json({ error: '此操作不支持预演' }, { status: 400 })
    if (action === 'offboard' && requestedId === caller.id) {
      return NextResponse.json({ error: '不能将自己标记为离职' }, { status: 400 })
    }
    const actor = await managementClient(request)
    if (!actor) return NextResponse.json({ error: '当前账号无管理权限' }, { status: 403 })
    const { data: profile, error: lookupError } = await client.from('user_roles')
      .select('user_id, is_offboarded').eq('user_id', requestedId).maybeSingle()
    if (lookupError || !profile) return NextResponse.json({ error: '无法核对目标用户' }, { status: 404 })
    const userId = profile.user_id
    if (action === 'offboard' && userId === caller.id) {
      return NextResponse.json({ error: '不能将自己标记为离职' }, { status: 400 })
    }
    if (profile.is_offboarded && action !== 'offboard') {
      return NextResponse.json({ error: '已离职账号不可修改或重新启用' }, { status: 409 })
    }
    const execute = async () => {
    if (action === 'update_role') {
      const parsed = roleChangeSchema.safeParse(body)
      if (!parsed.success) return NextResponse.json({ error: '请仅提交有效的新角色和原角色' }, { status: 400 })
      if (userId === caller.id) return NextResponse.json({ error: '不能修改自己的角色' }, { status: 400 })
      const { role, expectedRole } = parsed.data
      const { data, error } = await actor.rpc('admin_update_user_role_v1', {
        p_target_user_id: userId, p_role: role, p_expected_role: expectedRole,
      })
      if (error?.code === '42501') return NextResponse.json({ error: '当前账号无管理权限' }, { status: 403 })
      if (error?.code === '40001' || error?.code === '55P03') return roleConflict(error.message)
      if (error || data?.user_id !== userId || data?.role !== role) {
        return NextResponse.json({ error: '未确认角色变更，请刷新核对' }, { status: 503 })
      }
      return NextResponse.json({ success: true, user: { user_id: userId, role } })
    }

    if (action === 'offboard') {
      const reviewed = assignmentImpactSchema.safeParse(body.expectedImpact)
      if (!reviewed.success) return NextResponse.json({ error: '请先刷新并核对待释放项目' }, { status: 409 })
      try {
        const { data, error } = await actor.rpc('offboard_user_and_release_assignments_v1', {
          p_target_user_id: userId, p_reason: normalizeText(body.reason, 500), p_request_id: crypto.randomUUID(),
          p_expected_impact: reviewed.data,
        })
        if (error?.code === '40001' || error?.code === '55P03') {
          return NextResponse.json({ error: '账号或项目分配已变化，请刷新并重新核对待释放数量' }, { status: 409 })
        }
        if (error?.code === '42501') return NextResponse.json({ error: '当前账号无管理权限' }, { status: 403 })
        if (error || data?.stockCount !== reviewed.data.stock_assignment_count
          || data?.futureCount !== reviewed.data.future_assignment_count) {
          throw new Error('RELEASE_UNCONFIRMED')
        }
        return NextResponse.json({ success: true, ...data,
          message: `已标记离职，释放存量楼宇 ${data.stockCount} 栋、未来供应 ${data.futureCount} 项` })
      } catch {
        return NextResponse.json({ error: '尚未确认离职及分配释放结果，请刷新核对或重试。' }, { status: 503 })
      }
    }

    if (action === 'update_profile') {
      const requestedRole = String(body.role ?? '').trim().toLowerCase()
      const expectedRequestedRole = String(body.expectedRole ?? '').trim().toLowerCase()
      const role = toDatabaseRole(requestedRole)
      const expectedRole = toDatabaseRole(expectedRequestedRole)
      const email = normalizeText(body.email, 320)
      if (!role) return NextResponse.json({ error: '无效的用户角色' }, { status: 400 })
      if (typeof body.expectedProfileVersion !== 'string' || !UUID_RE.test(body.expectedProfileVersion)
        || typeof body.expectedEmail !== 'string' || !body.expectedEmail || !expectedRole) return NextResponse.json({ error: '页面数据已过期，请刷新用户列表后再保存' }, { status: 409 })
      if (!email || !email.includes('@')) return NextResponse.json({ error: '邮箱格式不正确' }, { status: 400 })
      if (userId === caller.id && role !== 'admin') {
        return NextResponse.json({ error: '不能取消自己的管理员权限' }, { status: 400 })
      }

      const { data: oldProfile, error: oldProfileError } = await client
        .from('user_roles')
        .select('role, profile_version')
        .eq('user_id', userId)
        .maybeSingle()
      if (oldProfileError || !oldProfile) return NextResponse.json({ error: '目标用户不存在' }, { status: 404 })
      const currentRole = String(oldProfile.role ?? '').trim().toLowerCase()
      if (currentRole !== expectedRole || oldProfile.profile_version !== body.expectedProfileVersion) {
        return NextResponse.json({ error: '该用户资料已在其他页面更新，请刷新用户列表后再保存' }, { status: 409 })
      }

      const profileUpdate: Record<string, string | null> = { role, email }
      for (const field of PROFILE_FIELDS) profileUpdate[field] = normalizeText(body[field], field === 'phone' ? 50 : 200)
      if (!profileUpdate.phone || !/^\d{11}$/.test(profileUpdate.phone)) {
        return NextResponse.json({ error: '手机号必须为 11 位数字' }, { status: 400 })
      }

      // Check before changing Auth. The database trigger repeats this check under
      // the profile lock, including when a project was assigned in the meantime.
      if (role === 'viewer' && expectedRole !== 'viewer') {
        const { assignments } = await readAssignmentImpact(actor, userId)
        if (assignments[0].stock_assignment_count || assignments[0].future_assignment_count) {
          return roleConflict('ASSIGNMENT_HANDOVER_REQUIRED')
        }
      }
      const conflict = () => NextResponse.json({ error: '用户资料已变化，请刷新用户列表后再保存' }, { status: 409 })
      const { data: claim, error: claimError } = await actor.rpc('admin_claim_user_profile_v1', {
        p_target: userId, p_revision: body.expectedProfileVersion, p_expected_role: expectedRole, p_expected_email: body.expectedEmail,
      })
      if (claimError?.code === '42501') return NextResponse.json({ error: '当前账号无管理权限' }, { status: 403 })
      if (claimError || typeof claim !== 'string' || !UUID_RE.test(claim)) return conflict()

      const changeClaim = (release: boolean) => client.rpc('admin_profile_claim_cleanup_v1', {
        p_target: userId, p_claim: claim, p_release: release,
      })
      const previousEmail = body.expectedEmail
      const emailChanged = previousEmail !== email
      const uncertain = () => NextResponse.json({
        error: '尚未确认用户资料和登录邮箱是否一致，请刷新核对后再操作。',
      }, { status: 503 })
      const persist = async () => {
        if (emailChanged) {
          const { error } = await client.auth.admin.updateUserById(userId, { email, email_confirm: true })
          if (error) return NextResponse.json({ error: '邮箱修改失败，请刷新并核对邮箱' }, { status: 400 })
        }
        const { data, error } = await actor.rpc('admin_save_user_profile_v1', {
          p_target: userId, p_claim: claim, p_profile: profileUpdate,
        })
        if (error?.message === 'ASSIGNMENT_HANDOVER_REQUIRED') return roleConflict(error.message)
        if (error?.code === '42501') return NextResponse.json({ error: '当前账号无管理权限' }, { status: 403 })
        if (error || data?.user_id !== userId || data.role !== role) return conflict()
        return NextResponse.json({ success: true, message: '用户资料和角色已更新', user: data })
      }
      const outcome = await persist().catch(uncertain)
      if (outcome.ok) return outcome
      try {
        if (emailChanged) {
          // A timeout may hide a committed save. Atomically fence any late RPC
          // before touching Auth. Never release an unconfirmed or newer claim.
          const compensation = await changeClaim(false)
          if (compensation.error || compensation.data !== true) return uncertain()
          const { data: current, error } = await client.auth.admin.getUserById(userId)
          if (error || !current?.user?.email) return uncertain()
          const actual = current.user.email.toLowerCase()
          if (actual === email.toLowerCase()) {
            const restored = await client.auth.admin.updateUserById(userId, { email: previousEmail, email_confirm: true })
            if (restored.error) return uncertain()
          } else if (actual !== previousEmail.toLowerCase()) return uncertain()
        }
        const released = await changeClaim(true)
        if (released.error || released.data !== true) return uncertain()
        return outcome
      } catch {
        return uncertain()
      }
    }

    if (action === 'force_logout') {
      if (userId === caller.id) return NextResponse.json({ error: '不能将自己强制下线' }, { status: 400 })
      const { data: cleared, error: clearError } = await actor.rpc('admin_revoke_login_v1', { p_target: userId })
      if (clearError?.code === '42501') return NextResponse.json({ error: '当前账号无管理权限' }, { status: 403 })
      if (clearError?.code === '40001') return roleConflict()
      if (clearError || cleared !== true) return NextResponse.json({ error: '强制下线失败，请稍后重试' }, { status: 500 })
      return NextResponse.json({ success: true, message: '已强制下线，对方下次操作需重新登录' })
    }

    if (action === 'set_status') {
      if (typeof body.disabled !== 'boolean') return NextResponse.json({ error: '请选择账号状态' }, { status: 400 })
      const disabled = body.disabled
      if (userId === caller.id) return NextResponse.json({ error: '不能停用自己的账号' }, { status: 400 })

      const { data, error } = await actor.rpc('set_user_status_v1', {
        p_target_user_id: userId, p_disabled: disabled,
      })
      if (error?.code === '40001') return NextResponse.json({ error: '账号已离职，请刷新用户列表' }, { status: 409 })
      if (error?.code === '42501') return NextResponse.json({ error: '当前账号无管理权限' }, { status: 403 })
      if (error || data?.disabled !== disabled) return NextResponse.json({ error: '未确认账号状态，请刷新核对' }, { status: 503 })

      return NextResponse.json({ success: true, message: disabled ? '账号已停用，历史数据保持不变' : '账号已重新启用' })
    }

    return NextResponse.json({ error: '不支持的操作' }, { status: 400 })
    };

    return await withCriticalAudit(client,{user_id:caller.id,action_type:'ADMIN_DATA_OPERATION',module:'admin',target_table:'user_roles',target_id:userId,details:{operation:action,target_user_id:userId}},'admin/users',execute);
  } catch {
    console.error('[admin/users] 操作失败')
    return NextResponse.json({ error: '服务器内部错误' }, { status: 500 })
  }
});
