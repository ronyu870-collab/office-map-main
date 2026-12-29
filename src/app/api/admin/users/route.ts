import { withAuditOutcome } from '@/src/lib/audit/routeOutcome';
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

function currentQuarter() {
  const day = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' }).format(new Date())
  const [year, month] = day.split('-').map(Number)
  return { year, quarter: Math.ceil(month / 3) }
}

async function assignmentRows(client: SupabaseClient, future: boolean) {
  const rows: { user_id: string; record_year?: number; record_quarter?: number }[] = []
  for (;;) {
    const request = future
      ? client.from('future_supply_assignments').select('user_id, record_year, record_quarter', { count: 'exact' })
      : client.from('building_assignments').select('user_id', { count: 'exact' })
    const { data, error, count } = await request
      .order('id').range(rows.length, rows.length + 499)
    if (error || !data) throw error ?? new Error('任务统计不完整')
    if (!data.length) return rows
    rows.push(...data)
    if (count != null ? rows.length >= count : data.length < 500) return rows
  }
}

type RequestTiming = ReturnType<typeof createIsolatedRequestTiming>

async function directoryProfiles(client: SupabaseClient) {
  const page = (offset: number) => client.from('user_roles')
    .select('user_id, role, chinese_name, full_name, email, phone, gender, title, internal_number, created_at, is_offboarded, offboarded_at, session_id', { count: 'exact' })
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

async function readUserAssignmentDetails(client: SupabaseClient, userId: string, timing: RequestTiming) {
  const period = currentQuarter()
  const [stockAssign, futureAssign] = await Promise.all([
    timing.measure('stock-assignments', async () => {
      const { data, error } = await client
        .from('building_assignments')
        .select('building_id, project_name, grade, submarket')
        .eq('user_id', userId)
        .order('submarket', { ascending: true, nullsFirst: false })
        .order('project_name', { ascending: true, nullsFirst: false })
        .limit(500)
      if (error) throw error
      return data ?? []
    }),
    timing.measure('future-assignments', async () => {
      const { data, error } = await client
        .from('future_supply_assignments')
        .select('future_supply_id, record_year, record_quarter')
        .eq('user_id', userId)
        .order('record_year', { ascending: true })
        .order('record_quarter', { ascending: true })
        .limit(500)
      if (error) throw error
      return (data ?? []).filter(row =>
        Number(row.record_year) > period.year
        || (Number(row.record_year) === period.year && Number(row.record_quarter) >= period.quarter),
      )
    }),
  ])

  const buildingIds = [...new Set(stockAssign.map(row => row.building_id).filter(Boolean))]
  const futureIds = [...new Set(futureAssign.map(row => row.future_supply_id).filter(Boolean))]

  const [buildingRows, futureRows] = await Promise.all([
    buildingIds.length ? timing.measure('database', async () => {
      const result: Array<{ id: string; name: string | null; grade: string | null; submarket: string | null; district: string | null }> = []
      for (let i = 0; i < buildingIds.length; i += 100) {
        const { data, error } = await client
          .from('buildings')
          .select('id, name, grade, submarket, district')
          .in('id', buildingIds.slice(i, i + 100))
        if (error) throw error
        if (data) result.push(...data)
      }
      return result
    }) : Promise.resolve([]),
    futureIds.length ? timing.measure('database', async () => {
      const result: Array<{ id: string; name: string | null; grade: string | null; submarket: string | null; district: string | null }> = []
      for (let i = 0; i < futureIds.length; i += 100) {
        const { data, error } = await client
          .from('future_supplies')
          .select('id, name, grade, submarket, district')
          .in('id', futureIds.slice(i, i + 100))
        if (error) throw error
        if (data) result.push(...data)
      }
      return result
    }) : Promise.resolve([]),
  ])

  const buildingById = new Map(buildingRows.map(row => [row.id, row]))
  const futureById = new Map(futureRows.map(row => [row.id, row]))

  const stockBuildings = stockAssign.map(row => {
    const live = buildingById.get(row.building_id)
    return {
      id: row.building_id,
      name: live?.name || row.project_name || '未命名楼宇',
      grade: live?.grade || row.grade || null,
      submarket: live?.submarket || row.submarket || null,
      district: live?.district || null,
    }
  }).sort((a, b) => (a.submarket ?? 'zzz').localeCompare(b.submarket ?? 'zzz', 'zh-CN') || a.name.localeCompare(b.name, 'zh-CN'))

  const futureSupplies = futureAssign.map(row => {
    const live = futureById.get(row.future_supply_id)
    return {
      id: row.future_supply_id,
      name: live?.name || '未命名项目',
      grade: live?.grade || null,
      submarket: live?.submarket || null,
      district: live?.district || null,
      record_year: Number(row.record_year),
      record_quarter: Number(row.record_quarter),
    }
  })

  return { stockBuildings, futureSupplies }
}

async function readAssignmentCounts(client: SupabaseClient, timing: RequestTiming) {
  const [stockResult, futureResult] = await Promise.all([
    timing.measure('stock-assignments', () => assignmentRows(client, false)),
    timing.measure('future-assignments', () => assignmentRows(client, true)),
  ])

  const counts = new Map<string, { stock_assignment_count: number; future_assignment_count: number }>()
  const period = currentQuarter()
  function count(userId: string, field: 'stock_assignment_count' | 'future_assignment_count') {
    const current = counts.get(userId) ?? { stock_assignment_count: 0, future_assignment_count: 0 }
    current[field]++
    counts.set(userId, current)
  }
  for (const row of stockResult) {
    if (row.user_id) count(row.user_id, 'stock_assignment_count')
  }
  for (const row of futureResult) {
    const isCurrentOrFuture = Number(row.record_year) > period.year
      || (Number(row.record_year) === period.year && Number(row.record_quarter) >= period.quarter)
    if (row.user_id && isCurrentOrFuture) count(row.user_id, 'future_assignment_count')
  }
  return counts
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
    if (!await managementClient(request)) return denied()
    const { client } = context

    if (view === 'directory') return await respond({ users: await readUserDirectory(client, timing) })
    if (view === 'assignments') {
      const counts = await readAssignmentCounts(client, timing)
      return await respond({ assignments: Array.from(counts, ([user_id, values]) => ({ user_id, ...values })) })
    }
    if (view === 'user_assignments') {
      const targetUserId = request.nextUrl.searchParams.get('userId')?.trim() ?? ''
      if (!UUID_RE.test(targetUserId)) return NextResponse.json({ error: '目标用户参数无效' }, { status: 400 })
      return await respond(await readUserAssignmentDetails(client, targetUserId, timing))
    }
    if (view !== null) return NextResponse.json({ error: '不支持的用户列表视图' }, { status: 400 })

    // Retain the full response for clients using the original GET contract.
    const [directory, counts] = await Promise.all([readUserDirectory(client, timing), readAssignmentCounts(client, timing)])
    const users = directory.map(user => ({
      ...user,
      ...(counts.get(user.user_id) ?? { stock_assignment_count: 0, future_assignment_count: 0 }),
    }))
    return await respond({ users })
  } catch (error) {
    console.error('[admin/users] 获取用户失败:', error)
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
    const body = await request.json() as Record<string, unknown>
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
    if (action === 'offboard') {
      try {
        const { data, error } = await actor.rpc('offboard_user_and_release_assignments_v1', {
          p_target_user_id: userId, p_reason: normalizeText(body.reason, 500), p_request_id: crypto.randomUUID(),
        })
        if (error?.code === '42501') return NextResponse.json({ error: '当前账号无管理权限' }, { status: 403 })
        if (error || !Number.isInteger(data?.stockCount) || !Number.isInteger(data?.futureCount)) {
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
      if (!expectedRole) return NextResponse.json({ error: '页面数据已过期，请刷新用户列表后再保存' }, { status: 409 })
      if (!email || !email.includes('@')) return NextResponse.json({ error: '邮箱格式不正确' }, { status: 400 })
      if (userId === caller.id && role !== 'admin') {
        return NextResponse.json({ error: '不能取消自己的管理员权限' }, { status: 400 })
      }

      const { data: oldProfile, error: oldProfileError } = await client
        .from('user_roles')
        .select('role, email, chinese_name, full_name, phone, gender, title, internal_number')
        .eq('user_id', userId)
        .maybeSingle()
      if (oldProfileError || !oldProfile) return NextResponse.json({ error: '目标用户不存在' }, { status: 404 })
      const currentRole = String(oldProfile.role ?? '').trim().toLowerCase()
      if (currentRole !== expectedRole) {
        return NextResponse.json({ error: '该用户资料已在其他页面更新，请刷新用户列表后再保存' }, { status: 409 })
      }

      const profileUpdate: Record<string, string | null> = { role, email }
      for (const field of PROFILE_FIELDS) profileUpdate[field] = normalizeText(body[field], field === 'phone' ? 50 : 200)
      if (!profileUpdate.phone || !/^\d{11}$/.test(profileUpdate.phone)) {
        return NextResponse.json({ error: '手机号必须为 11 位数字' }, { status: 400 })
      }

      const { data: authProfile, error: authProfileError } = await client.auth.admin.getUserById(userId)
      if (authProfileError || !authProfile.user) return NextResponse.json({ error: '找不到对应的登录账号' }, { status: 404 })
      const previousAuthEmail = authProfile.user.email ?? oldProfile.email
      const emailChanged = previousAuthEmail !== email
      if (emailChanged) {
        const { error: authUpdateError } = await client.auth.admin.updateUserById(userId, { email, email_confirm: true })
        if (authUpdateError) return NextResponse.json({ error: `邮箱修改失败：${authUpdateError.message}` }, { status: 400 })
      }

      const { data: savedProfile, error: profileError } = await client
        .from('user_roles')
        .update(profileUpdate)
        .eq('user_id', userId)
        .eq('role', expectedRole)
        .eq('is_offboarded', false)
        .select('user_id, role')
        .maybeSingle()
      if (profileError) {
        if (emailChanged && previousAuthEmail) {
          await client.auth.admin.updateUserById(userId, { email: previousAuthEmail, email_confirm: true })
        }
        return NextResponse.json({ error: `资料保存失败：${profileError.message}` }, { status: 500 })
      }
      if (!savedProfile) {
        if (emailChanged && previousAuthEmail) {
          await client.auth.admin.updateUserById(userId, { email: previousAuthEmail, email_confirm: true })
        }
        return NextResponse.json({ error: '该用户资料已在其他页面更新，请刷新用户列表后再保存' }, { status: 409 })
      }

      return NextResponse.json({
        success: true,
        message: '用户资料和角色已更新',
        user: { ...savedProfile, role: toDatabaseRole(savedProfile.role) },
      })
    }

    if (action === 'force_logout') {
      if (userId === caller.id) return NextResponse.json({ error: '不能将自己强制下线' }, { status: 400 })
      const { data: cleared, error: clearError } = await client
        .from('user_roles')
        .update({ session_id: null })
        .eq('user_id', userId)
        .eq('is_offboarded', false)
        .select('user_id')
        .maybeSingle()
      if (clearError) return NextResponse.json({ error: '强制下线失败，请稍后重试' }, { status: 500 })
      if (!cleared) return NextResponse.json({ error: '账号已离职或不存在' }, { status: 409 })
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
  } catch (error) {
    console.error('[admin/users] 操作失败:', error)
    return NextResponse.json({ error: '服务器内部错误' }, { status: 500 })
  }
});
