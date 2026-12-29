import { NextResponse } from 'next/server';
import type { SupabaseClient, User } from '@supabase/supabase-js';
import { hasImpersonationHeaders, IMPERSONATION_SESSION_HEADER } from '@/src/services/impersonationHeaders';
import { parseUserRole } from '@/src/types/auth';
import { projectionDenial } from './impersonationGuard';
import { canReadBusiness } from '../permissions/businessRead';

export const IMPERSONATION_REQUEST_HEADER = 'x-colliers-impersonate-user';

export type EffectiveRequestIdentity = {
  caller: User;
  callerRole: string;
  effectiveUserId: string;
  effectiveRole: string;
  isImpersonating: boolean;
  impersonationSessionId?: string;
  targetEmail: string | null;
  targetDisplayName: string | null;
};

type IdentityResult =
  | { identity: EffectiveRequestIdentity }
  | { response: NextResponse };

function normalizedRole(value: unknown): string {
  return typeof value === 'string' ? value.trim().toLowerCase() : '';
}

export async function resolveEffectiveRequestIdentity(
  request: Request,
  client: SupabaseClient,
  purpose: 'identity' | 'business-read' | 'complete-password-change' = 'identity',
): Promise<IdentityResult> {
  const accessToken = request.headers.get('authorization')?.match(/^Bearer\s+(\S+)$/i)?.[1];
  if (!accessToken) {
    return { response: NextResponse.json({ error: '未提供认证 Token' }, { status: 401 }) };
  }

  const { data: { user: caller }, error: authError } = await client.auth.getUser(accessToken);
  // Supabase reports a failed Auth fetch with status 0. A missing status
  // alone does not distinguish a network failure from invalid credentials.
  const authStatus = authError?.status;
  if (authStatus === 0 || authStatus === 429 || (authStatus ?? 0) >= 500) {
    return { response: NextResponse.json({ error: '认证服务暂不可用' }, { status: 503 }) };
  }
  if (authError || !caller) {
    return { response: NextResponse.json({ error: '登录状态已失效，请重新登录' }, { status: 401 }) };
  }

  const isPasswordChange = purpose === 'complete-password-change';
  if (isPasswordChange && hasImpersonationHeaders(request.headers)) {
    return {
      response: NextResponse.json(
        { error: '用户模拟状态无效，请退出模拟后重试' },
        { status: 403 },
      ),
    };
  }
  if (caller.app_metadata?.must_change_password && !isPasswordChange) {
    return { response: NextResponse.json({ error: '请先修改登录密码' }, { status: 403 }) };
  }

  const { data: callerProfile, error: callerRoleError } = await client
    .from('user_roles')
    .select('role,session_id,is_offboarded')
    .eq('user_id', caller.id)
    .maybeSingle();
  if (callerRoleError) {
    return { response: NextResponse.json({ error: '权限校验失败' }, { status: 500 }) };
  }

  if (!callerProfile || callerProfile.is_offboarded === true || !callerProfile.session_id
    || (caller.banned_until && Date.parse(caller.banned_until) > Date.now())) {
    return { response: NextResponse.json({ error: '账号已停用或登录状态失效' }, { status: 403 }) };
  }
  const authorized = async (identity: EffectiveRequestIdentity): Promise<IdentityResult> => {
    if (purpose === 'business-read' && !await canReadBusiness(request, identity, client)) {
      return { response: NextResponse.json({ error: '当前账号无权读取业务数据' }, {
        status: 403, headers: { 'Cache-Control': 'private, no-store' },
      }) };
    }
    return { identity };
  };
  const callerRole = normalizedRole(callerProfile?.role);
  const targetUserId = request.headers.get(IMPERSONATION_REQUEST_HEADER)?.trim() || null;

  if (!parseUserRole(callerRole)) {
    return { response: NextResponse.json({ error: '账号角色无效' }, { status: 403 }) };
  }
  if (!hasImpersonationHeaders(request.headers)) {
    return authorized({
      caller,
      callerRole,
      effectiveUserId: caller.id,
      effectiveRole: callerRole,
      isImpersonating: false,
      targetEmail: null,
      targetDisplayName: null,
    });
  }

  // Only a real admin session may project another user's authorization context.
  // If a stale or forged header appears on any non-admin session, fail closed.
  const sid = request.headers.get(IMPERSONATION_SESSION_HEADER);
  if (callerRole !== 'admin' || !sid || !targetUserId || !/^[A-Za-z0-9_-]{1,100}$/.test(targetUserId)
    || targetUserId.toLowerCase() === caller.id.toLowerCase()) {
    return {
      response: NextResponse.json(
        { error: '用户模拟状态无效，请退出模拟后重试' },
        { status: 403 },
      ),
    };
  }

  const denial = await projectionDenial(request);
  if (denial) return { response: denial };

  const { data: targetProfile, error: targetError } = await client
    .from('user_roles')
    .select('user_id,role,email,chinese_name,full_name,is_offboarded')
    .eq('user_id', targetUserId)
    .maybeSingle();

  if (targetError) {
    return { response: NextResponse.json({ error: '模拟用户权限校验失败' }, { status: 500 }) };
  }
  if (targetProfile?.user_id !== targetUserId || targetProfile.is_offboarded || !parseUserRole(targetProfile.role)) {
    return {
      response: NextResponse.json(
        { error: '被模拟用户不存在或已被删除，请结束模拟' },
        { status: 403 },
      ),
    };
  }

  const effectiveRole = normalizedRole(targetProfile.role);
  const displayName =
    (typeof targetProfile.chinese_name === 'string' && targetProfile.chinese_name.trim())
    || (typeof targetProfile.full_name === 'string' && targetProfile.full_name.trim())
    || (typeof targetProfile.email === 'string' && targetProfile.email.trim())
    || targetProfile.user_id;

  return authorized({
    caller,
    callerRole,
    effectiveUserId: targetProfile.user_id,
    effectiveRole,
    isImpersonating: true,
    impersonationSessionId: sid,
    targetEmail: typeof targetProfile.email === 'string' ? targetProfile.email : null,
    targetDisplayName: displayName,
  });
}

export function denyImpersonatedMutation(identity: EffectiveRequestIdentity): NextResponse | null {
  if (identity.isImpersonating === false && identity.impersonationSessionId === undefined && identity.caller?.id && identity.caller.id === identity.effectiveUserId
    && parseUserRole(identity.callerRole) && identity.callerRole === identity.effectiveRole) return null;
  return NextResponse.json(
    { error: '用户模拟为只读模式，不能执行写入、删除或管理操作' },
    { status: 403 },
  );
}
