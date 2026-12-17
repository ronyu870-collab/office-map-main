import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { withCriticalAudit } from '@/src/lib/serverAudit';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const DEDUPE_WINDOW_MS = 15 * 60 * 1000;

const NEUTRAL_SUCCESS_MESSAGE =
  '重置申请已发送给系统管理员。管理员重置后会将临时密码发给你，使用临时密码登录后修改即可。';

const requestSchema = z.object({
  email: z.string().trim().email('请输入有效的企业邮箱').max(200),
  phone: z.string().trim().regex(/^\d{11}$/, '请输入有效的 11 位手机号码'),
});

function neutralOk() {
  return NextResponse.json(
    { ok: true, message: NEUTRAL_SUCCESS_MESSAGE },
    { headers: { 'Cache-Control': 'private, no-store' } },
  );
}

type RoleCandidate = {
  user_id: string;
  chinese_name: string | null;
  full_name: string | null;
  role: string | null;
  is_offboarded: boolean;
};

export async function POST(req: NextRequest) {
  try {
    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const serviceRoleKey = process.env.SUPABASE_SECRET_KEY;
    if (!supabaseUrl || !serviceRoleKey) {
      return NextResponse.json({ error: '服务暂时不可用，请直接联系管理员处理。' }, { status: 500 });
    }

    const rawBody = await req.json().catch(() => null);
    const parsed = requestSchema.safeParse(rawBody);
    if (!parsed.success) {
      const firstIssue = parsed.error.issues[0]?.message || '请填写有效的企业邮箱和 11 位手机号';
      return NextResponse.json({ error: firstIssue }, { status: 400 });
    }

    const normalizedEmail = parsed.data.email.toLowerCase();
    const normalizedPhone = parsed.data.phone;

    const supabaseAdmin = createClient(supabaseUrl, serviceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
    });

    const { data: candidates, error: candidateError } = await supabaseAdmin
      .from('user_roles')
      .select('user_id, chinese_name, full_name, role, is_offboarded')
      .eq('phone', normalizedPhone)
      .eq('is_offboarded', false)
      .limit(5);

    if (candidateError) {
      console.error('[request-password-reset] 查询账号失败:', candidateError.message);
      return NextResponse.json({ error: '提交失败，请稍后重试或直接联系管理员。' }, { status: 503 });
    }

    if (!candidates?.length) {
      return neutralOk();
    }

    const now = Date.now();
    let matched: { userId: string; email: string; displayName: string } | null = null;
    for (const row of candidates as RoleCandidate[]) {
      const { data: userData, error: userError } = await supabaseAdmin.auth.admin.getUserById(row.user_id);
      if (userError || !userData?.user) continue;
      const authUser = userData.user;
      const authEmail = (authUser.email ?? '').trim().toLowerCase();
      if (!authEmail || authEmail !== normalizedEmail) continue;
      if (authUser.banned_until && Date.parse(authUser.banned_until) > now) continue;
      const displayName =
        (row.chinese_name && row.chinese_name.trim()) ||
        (row.full_name && row.full_name.trim()) ||
        authEmail.split('@')[0];
      matched = { userId: row.user_id, email: authEmail, displayName };
      break;
    }

    if (!matched) {
      return neutralOk();
    }

    const { data: admins, error: adminError } = await supabaseAdmin
      .from('user_roles')
      .select('user_id')
      .eq('role', 'admin')
      .eq('is_offboarded', false);

    if (adminError) {
      console.error('[request-password-reset] 查询管理员失败:', adminError.message);
      return NextResponse.json({ error: '通知管理员失败，请直接联系管理员处理。' }, { status: 503 });
    }

    const recipientIds = (admins ?? [])
      .map(row => row.user_id)
      .filter((id): id is string => Boolean(id) && id !== matched.userId);

    if (!recipientIds.length) {
      return NextResponse.json(
        { error: '当前没有可接收提醒的其他管理员，请直接联系 Vivi、Becky 或 Ron（微信：18801376617）。' },
        { status: 503 },
      );
    }

    const bucket = Math.floor(now / DEDUPE_WINDOW_MS);
    const dedupeKey = `password-reset:${matched.userId}:${bucket}`;
    const targetHref = `/admin?section=users&userId=${matched.userId}`;
    const summary = `${matched.displayName}（${matched.email}）申请重置密码，点此前往用户管理生成临时密码。`;

    return await withCriticalAudit(
      supabaseAdmin,
      {
        user_id: matched.userId,
        action_type: 'PASSWORD_RESET_REQUEST',
        module: 'auth',
        target_table: 'user_notifications',
        target_id: matched.userId,
        details: { operation: 'notify_admins', recipient_count: recipientIds.length },
      },
      'auth/request-password-reset',
      async (recordResult) => {
        const results = await Promise.all(
          recipientIds.map((adminUserId) =>
            supabaseAdmin.rpc('enqueue_user_notification_v1', {
              p_user_id: adminUserId,
              p_category: 'admin_feedback',
              p_title: '收到密码重置申请',
              p_summary: summary,
              p_target_href: targetHref,
              p_dedupe_key: dedupeKey,
            }),
          ),
        );

        const failedCount = results.filter(result => result.error).length;
        const notifiedCount = results.length - failedCount;
        recordResult({ recipient_count: recipientIds.length, notified_count: notifiedCount, failed_count: failedCount });

        if (notifiedCount === 0) {
          return NextResponse.json(
            { error: '通知管理员失败，请稍后重试或直接联系管理员。' },
            { status: 503 },
          );
        }

        return neutralOk();
      },
    );
  } catch (err) {
    console.error('[request-password-reset] 异常:', err);
    return NextResponse.json({ error: '暂时无法提交申请，请稍后重试或直接联系管理员。' }, { status: 500 });
  }
}
