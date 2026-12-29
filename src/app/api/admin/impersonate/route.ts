import { withCriticalAudit } from '@/src/lib/serverAudit';
import { withAuditOutcome } from '@/src/lib/audit/routeOutcome';
import { managementClient } from '@/src/app/api/admin/managementAccess';
import { NextRequest, NextResponse } from 'next/server';
import { createClient, type SupabaseClient, type User } from '@supabase/supabase-js';

export const dynamic = 'force-dynamic';

/** 验证调用方是 admin，返回 supabaseAdmin 和 caller 信息 */
async function verifyAdmin(req: NextRequest): Promise<{ error: NextResponse } | { supabaseAdmin: SupabaseClient; caller: User }> {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SECRET_KEY;

  if (!supabaseUrl || !serviceRoleKey) {
    return { error: NextResponse.json({ error: 'Server misconfiguration' }, { status: 500 }) };
  }

  const supabaseAdmin = createClient(supabaseUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  const authHeader = req.headers.get('authorization') ?? '';
  const accessToken = authHeader.replace(/^Bearer\s+/i, '').trim();

  if (!accessToken) {
    return { error: NextResponse.json({ error: '未提供认证 Token' }, { status: 401 }) };
  }

  const { data: { user: caller }, error: authError } = await supabaseAdmin.auth.getUser(accessToken);

  if (authError || !caller) {
    return { error: NextResponse.json({ error: '无效的认证 Token' }, { status: 401 }) };
  }

  const { data: roleRow, error: roleError } = await supabaseAdmin
    .from('user_roles')
    .select('role,session_id,is_offboarded')
    .eq('user_id', caller.id)
    .single();

  if (caller.app_metadata?.must_change_password || roleError || !roleRow || roleRow.role !== 'admin' || !roleRow.session_id || roleRow.is_offboarded
    || (caller.banned_until && Date.parse(caller.banned_until) > Date.now()) || !await managementClient(req)) {
    return { error: NextResponse.json({ error: '权限不足，仅管理员可执行此操作' }, { status: 403 }) };
  }

  return { supabaseAdmin, caller };
}

async function verifyTarget(client: SupabaseClient, targetId: unknown, callerId: string) {
  if (typeof targetId !== 'string' || !/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(targetId)) {
    return NextResponse.json({ error: '模拟操作参数无效' }, { status: 400 });
  }
  if (targetId.toLowerCase() === callerId.toLowerCase()) {
    return NextResponse.json({ error: '不能模拟自己' }, { status: 400 });
  }
  const { data, error } = await client.auth.admin.getUserById(targetId);
  if (error && error.status !== 404) {
    return NextResponse.json({ error: '模拟用户校验失败，请重试' }, { status: 500 });
  }
  if (!data?.user) return NextResponse.json({ error: '被模拟用户不存在' }, { status: 404 });
  if (data.user.banned_until && Date.parse(data.user.banned_until) > Date.now()) {
    return NextResponse.json({ error: '该账号已停用，无法模拟' }, { status: 403 });
  }
  return data.user;
}

/**
 * GET /api/admin/impersonate?user_id=xxx
 * 获取目标用户的 profile 信息
 */
export const GET = withAuditOutcome('admin/impersonate', async function (req: NextRequest) {
  try {
    const result = await verifyAdmin(req);
    if ('error' in result) return result.error;
    const { supabaseAdmin, caller } = result;

    const userId = req.nextUrl.searchParams.get('user_id');
    if (!userId) {
      return NextResponse.json({ error: '缺少 user_id 参数' }, { status: 400 });
    }

    const target = await verifyTarget(supabaseAdmin, userId, caller.id);
    if (target instanceof NextResponse) return target;

    const { data: profile, error: profileError } = await supabaseAdmin
      .from('user_roles')
      .select('user_id, email, role, full_name, chinese_name, is_offboarded')
      .eq('user_id', userId)
      .single();

    if (profileError || !profile || profile.is_offboarded) {
      return NextResponse.json({ error: '用户不存在' }, { status: 404 });
    }

    if (!await managementClient(req)) return NextResponse.json({ error: '管理权限已变更' }, { status: 403 });
    const displayName = profile.chinese_name || profile.full_name || (profile.email ? profile.email.split('@')[0] : '未知用户');

    return NextResponse.json({
      user_id: profile.user_id,
      email: profile.email,
      role: profile.role,
      displayName,
    });
  } catch (err) {
    console.error('[impersonate GET] Error:', err);
    return NextResponse.json({ error: '服务器内部错误' }, { status: 500 });
  }
});

/**
 * POST /api/admin/impersonate
 * 记录模拟操作的审计日志
 * Body: { action: 'impersonate_start' | 'impersonate_end', target_user_id, target_email }
 */
export const POST = withAuditOutcome('admin/impersonate', async function (req: NextRequest) {
  try {
    const result = await verifyAdmin(req);
    if ('error' in result) return result.error;
    const { supabaseAdmin, caller } = result;

    const body = await req.json();
    const { action, target_user_id, target_email } = body;

    if ((action !== 'impersonate_start' && action !== 'impersonate_end') || !target_user_id) {
      return NextResponse.json({ error: '模拟操作参数无效' }, { status: 400 });
    }

    let verifiedTargetEmail = target_email;
    if (action === 'impersonate_start') {
      const target = await verifyTarget(supabaseAdmin, target_user_id, caller.id);
      if (target instanceof NextResponse) return target;
      verifiedTargetEmail = target.email;
      const { data: targetProfile, error: targetError } = await supabaseAdmin
        .from('user_roles')
        .select('user_id,is_offboarded')
        .eq('user_id', target_user_id)
        .maybeSingle();
      if (targetError) {
        return NextResponse.json({ error: '模拟用户校验失败' }, { status: 500 });
      }
      if (!targetProfile?.user_id || targetProfile.is_offboarded) {
        return NextResponse.json({ error: '被模拟用户不存在' }, { status: 404 });
      }
    }

    if (!await managementClient(req)) return NextResponse.json({ error: '管理权限已变更' }, { status: 403 });
    // Confirm both the intent and completion without requiring SELECT access
    // to the main audit log. Existing readers identify the actor by email.
    return await withCriticalAudit(supabaseAdmin, {
      user_id: caller.email || caller.id,
      action_type: action,
      module: 'admin',
      target_table: 'user_roles',
      target_id: target_user_id,
      details: {
        admin_user_id: caller.id,
        admin_email: caller.email,
        target_user_id,
        target_email: verifiedTargetEmail,
        timestamp: new Date().toISOString(),
      },
    }, 'admin/impersonate', async () => NextResponse.json({ success: true }), true);
  } catch (err) {
    console.error('[impersonate POST] Error:', err);
    return NextResponse.json({ error: '服务器内部错误' }, { status: 500 });
  }
});
