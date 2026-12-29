import { AuditBudget } from '@/src/lib/audit/protectedDelivery';
import { withAuditOutcome } from '@/src/lib/audit/routeOutcome';
import { NextRequest, NextResponse } from 'next/server';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { managementClient } from '@/src/app/api/admin/managementAccess';
import { configClient } from '@/src/lib/system-config/service';
import { isQuerySameOrigin } from '@/src/lib/intelligence/query/sameOrigin';
import { hasImpersonationHeaders, IMPERSONATION_REQUEST_HEADER, IMPERSONATION_SESSION_HEADER } from '@/src/services/impersonationHeaders';
import { isUuid } from '@/src/utils/authSession';
import { parseUserRole } from '@/src/types/auth';

export const dynamic = 'force-dynamic';
const reply = (body: unknown, status = 200) => NextResponse.json(body, {
  status, headers: { 'Cache-Control': 'private, no-store', Vary: 'Authorization' },
});
const failed = (error: string, status: number) => reply({ error }, status);
const unavailable = () => failed('暂时无法核验模拟会话，请稍后重试。', 503);

async function verifyLogin(req: NextRequest) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const secret = process.env.SUPABASE_SECRET_KEY;
  const token = req.headers.get('authorization')?.match(/^Bearer\s+(\S+)$/i)?.[1];
  if (!token) return { error: failed('请先登录。', 401) };
  if (!url || !secret) return { error: unavailable() };
  const supabaseAdmin = createClient(url, secret, { auth: { autoRefreshToken: false, persistSession: false } });
  const { data: { user: caller }, error } = await supabaseAdmin.auth.getUser(token);
  if (error?.status === 0 || error?.status === 429 || (error?.status ?? 0) >= 500) return { error: unavailable() };
  if (!caller || error) return { error: failed('登录状态已失效，请重新登录。', 401) };
  return { caller, supabaseAdmin, token };
}

async function verifyAdmin(req: NextRequest, login?: Awaited<ReturnType<typeof verifyLogin>>) {
  const verified = login ?? await verifyLogin(req);
  if (verified.error) return { error: verified.error };
  const { caller, supabaseAdmin, token } = verified;
  const { data: roleRow, error: roleError } = await supabaseAdmin.from('user_roles')
    .select('role,session_id,is_offboarded').eq('user_id', caller.id).single();
  if (roleError) return { error: unavailable() };
  if (!roleRow || roleRow.role !== 'admin' || !roleRow.session_id || roleRow.is_offboarded ||
      caller.app_metadata?.must_change_password || (caller.banned_until && Date.parse(caller.banned_until) > Date.now())) {
    return { error: failed('仅在职且已登录的管理员可以模拟用户。', 403) };
  }
  return { caller, supabaseAdmin, token };
}

async function verifyTarget(client: SupabaseClient, targetId: unknown, callerId: string) {
  if (!isUuid(targetId)) return failed('请选择有效员工。', 400);
  if (targetId.toLowerCase() === callerId.toLowerCase()) return failed('不能模拟自己。', 400);
  const { data, error } = await client.auth.admin.getUserById(targetId);
  if (error && error.status !== 404) return unavailable();
  if (data?.user?.app_metadata?.must_change_password) return failed('该账号需先完成首次改密，暂时无法模拟。', 403);
  if (!data?.user) return failed('被模拟用户不存在。', 404);
  if (data.user.banned_until && Date.parse(data.user.banned_until) > Date.now()) return failed('该账号已停用，无法模拟。', 403);
  return null;
}

async function control(token: string, action: 'binding' | 'current' | 'directory' | 'start' | 'switch' | 'end' | 'cancel',
  target: string | null, sessionId: string | null, operation?: { seq: number; id: string; actor: string }) {
  const request = configClient(token).rpc('impersonation_control_v1', {
    p_action: action, p_target: target, p_session: sessionId,
    ...(operation && { p_operation_seq: operation.seq, p_operation_id: operation.id }),
  });
  const { data, error } = await new AuditBudget().wait(async signal =>
    typeof request.abortSignal === 'function' ? request.abortSignal(signal) : request);
  if (error?.code === '40001' || error?.code === '23505') return failed('模拟会话已变化，请刷新后再试。', 409);
  if (error?.message === 'LOGIN_REVOKED') return failed('当前设备登录已失效，请重新登录后再模拟。', 403);
  if (error?.code === '42501') return failed('模拟权限已变化、账号不可用或会话已到期。', 403);
  if (error?.code === '22023') return failed('请选择其他可用员工。', 400);
  if (error || !data) return unavailable();
  // The binding and the audit rows are committed by the same transaction.
  // Never acknowledge a missing, unrelated or malformed transaction result.
  if (action === 'start' || action === 'switch') {
    if (!operation || data.active !== true || !isUuid(data.session_id) || data.session_id === sessionId
      || data.admin_user_id !== operation.actor || data.user_id !== target
      || data.operation_seq !== operation.seq) return unavailable();
  }
  if (action === 'end' && (data.ended !== true || data.session_id !== sessionId)) return unavailable();
  if (action === 'cancel' && (!operation || data.ended !== true || data.operation_id !== operation.id)) return unavailable();
  if (action === 'current' && target && (data.active !== true || data.session_id !== sessionId || data.user_id !== target)) {
    return failed('模拟会话已变化，请刷新后再试。', 409);
  }
  return reply(data);
}

export const GET = withAuditOutcome('admin/impersonate', async function (req: NextRequest) {
  try {
    const view = req.nextUrl.searchParams.get('view');
    // Recovery discloses only the two ids tied to this verified Auth login.
    // It must work after the administrator has lost access to employee data.
    if (view === 'binding') {
      const login = await verifyLogin(req);
      if (login.error) return login.error;
      return await control(login.token, 'binding', null, null);
    }
    const result = await verifyAdmin(req);
    if (result.error) return result.error;
    const { caller, supabaseAdmin, token } = result;
    if (view === 'current' || view === 'directory') {
      const target = req.headers.get(IMPERSONATION_REQUEST_HEADER);
      const sid = req.headers.get(IMPERSONATION_SESSION_HEADER);
      if ((view === 'directory' || hasImpersonationHeaders(req.headers)) && (!isUuid(target) || !isUuid(sid))) {
        return failed('模拟会话不完整，请重新核验。', 403);
      }
      return await control(token, view, target, sid);
    }
    if (!await managementClient(req)) return failed('管理权限已变更。', 403);
    const id = req.nextUrl.searchParams.get('user_id');
    const invalid = await verifyTarget(supabaseAdmin, id, caller.id);
    if (invalid) return invalid;
    const { data: profile, error } = await supabaseAdmin.from('user_roles')
      .select('user_id,email,role,full_name,chinese_name,is_offboarded').eq('user_id', id).single();
    if (error || !profile || profile.is_offboarded || !parseUserRole(profile.role)) return failed('用户不存在或已离职。', 404);
    if (!await managementClient(req)) return failed('管理权限已变更。', 403);
    return reply({ user_id: profile.user_id, email: profile.email, role: profile.role,
      displayName: profile.chinese_name || profile.full_name || profile.email?.split('@')[0] });
  } catch { return unavailable(); }
});

export const POST = withAuditOutcome('admin/impersonate', async function (req: NextRequest) {
  if (!isQuerySameOrigin(req)) return failed('请求来源无效。', 403);
  try {
    const login = await verifyLogin(req);
    if (login.error) return login.error;
    const { caller, supabaseAdmin, token } = login;
    const body = await req.json().catch(() => null);
    const action = body?.action === 'impersonate_start' ? 'start' : body?.action === 'impersonate_switch' ? 'switch'
      : body?.action === 'impersonate_end' ? 'end' : body?.action === 'impersonate_cancel' ? 'cancel' : null;
    const target = body?.target_user_id;
    const sid = body?.session_id ?? null;
    const operation = action === 'end' ? undefined : { seq: body?.operation_seq, id: body?.operation_id, actor: caller.id };
    if (operation && (!Number.isSafeInteger(operation.seq) || operation.seq <= 0 || !isUuid(operation.id))) {
      return failed('模拟操作已过期，请刷新后重试。', 409);
    }
    if (action === 'cancel') {
      if (sid !== null && !isUuid(sid)) return failed('无效的会话。', 400);
      return await control(token, action, null, sid, operation);
    }
    if (!action || !isUuid(target)) return failed('模拟操作参数无效。', 400);
    // Only the exact, previously authorized owner may close a session.
    // Every action that could expose data still needs a current administrator.
    if (action !== 'end') {
      const admin = await verifyAdmin(req, login);
      if (admin.error) return admin.error;
    }
    if (action === 'start') {
      if (sid !== null || hasImpersonationHeaders(req.headers)) return failed('请先结束当前模拟。', 403);
      if (!await managementClient(req)) {
        // Without a scheduler an expired binding can still fence this login.
        // Verify management access again before resolving any target.
        const { data, error } = await configClient(token).rpc('impersonation_control_v1', {
          p_action: 'expire', p_target: null, p_session: null,
        });
        if (error || data?.expired !== true || !await managementClient(req)) return failed('请先结束当前模拟。', 403);
      }
    } else if (!isUuid(sid) || req.headers.get(IMPERSONATION_SESSION_HEADER) !== sid ||
      !isUuid(req.headers.get(IMPERSONATION_REQUEST_HEADER)) ||
      (action === 'end' && req.headers.get(IMPERSONATION_REQUEST_HEADER) !== target)) {
      return failed('模拟会话不匹配，请重新核验。', 403);
    }
    if (action === 'switch') {
      const current = await control(token, 'current', req.headers.get(IMPERSONATION_REQUEST_HEADER), sid);
      if (!current.ok) return current;
    }
    if (action !== 'end') {
      const invalid = await verifyTarget(supabaseAdmin, target, caller.id);
      if (invalid) return invalid;
    }
    // The authenticated RPC checks the current login, changed roles, account
    // status and target again in the same transaction as both audit receipts.
    return await control(token, action, target, sid, operation);
  } catch { return unavailable(); }
});
