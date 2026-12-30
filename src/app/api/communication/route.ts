import { withAuditOutcome } from '@/src/lib/audit/routeOutcome';
import { NextRequest, NextResponse } from 'next/server';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { denyImpersonatedMutation, resolveEffectiveRequestIdentity } from '@/src/lib/server/impersonationAuth';
import { getSessionIdFromAccessToken } from '@/src/utils/authSession';
import { configClient } from '@/src/lib/system-config/service';
import { IMPERSONATION_REQUEST_HEADER, IMPERSONATION_SESSION_HEADER } from '@/src/services/impersonationHeaders';
import { normalizeMarketSegments, segmentText } from '@/src/lib/communication/segments';
import { isMentionableAuthUser, matchEnglishFirstName, normalizeMentionLookupTerm } from '@/src/lib/communication/mentionLookup';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const response = (body: object, status = 200) => NextResponse.json(body, {
  status, headers: { 'Cache-Control': 'private, no-store' },
});

function adminClient(): SupabaseClient {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY;
  if (!url || !key) throw new Error('Server misconfiguration');
  return createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false } });
}

async function validContext(request: NextRequest, purpose: 'identity' | 'business-read') {
  const client = adminClient();
  const context = await resolveEffectiveRequestIdentity(request, client, purpose);
  if ('response' in context) return context;
  if (!['viewer', 'editor', 'admin'].includes(context.identity.effectiveRole)) {
    return { response: response({ error: '账号没有市场交流权限' }, 403) };
  }
  return { client, identity: context.identity };
}

// Callers supply only IDs already returned by the reader's RLS query.
async function authorNames(client: SupabaseClient, visible: { id: number; user_email: string }[]) {
  const emails = [...new Set(visible.map(row => row.user_email).filter(Boolean))];
  if (!emails.length) return {};
  const { data, error } = await client.from('user_roles').select('email,full_name').in('email', emails);
  if (error) return {};
  const names = new Map<string, string>();
  for (const row of data ?? []) {
    const name = row.full_name?.trim().replace(/\s+/g, ' ');
    if (name && /^\p{Script=Latin}[\p{Script=Latin}\p{M} .’'-]*$/u.test(name)) names.set(row.email, name);
  }
  return Object.fromEntries(visible.flatMap(row => {
    const name = names.get(row.user_email);
    return name ? [[row.id, name]] : [];
  }));
}

export async function GET(request: NextRequest) {
  try {
    const context = await validContext(request, 'business-read');
    if ('response' in context) return context.response;

    if (request.nextUrl.searchParams.get('view') === 'authors') {
      const token = request.headers.get('authorization')?.match(/^Bearer\s+(\S+)$/i)?.[1];
      if (!token || context.identity.isImpersonating) return response({ names: {} }, 403);
      const ids = (request.nextUrl.searchParams.get('ids') ?? '').split(',').map(Number);
      if (ids.length > 102 || ids.some(id => !Number.isSafeInteger(id) || id < 1)) {
        return response({ names: {} }, 400);
      }
      const { data, error } = await configClient(token).from('messages').select('id,user_email').in('id', ids);
      if (error || !data) return response({ names: {} }, 503);
      return response({ names: await authorNames(context.client, data) });
    }

    if (request.nextUrl.searchParams.get('view') === 'board') {
      const token = request.headers.get('authorization')?.match(/^Bearer\s+(\S+)$/i)?.[1];
      const { isImpersonating, impersonationSessionId, effectiveUserId } = context.identity;
      if (!token || !isImpersonating || !impersonationSessionId) {
        return response({ error: '请先确认模拟身份' }, 403);
      }
      const raw = request.nextUrl.searchParams.get('message');
      const id = Number(raw);
      if (raw !== null && (!Number.isSafeInteger(id) || id < 1)) {
        return response({ error: '消息编号无效' }, 400);
      }
      const { data, error } = await configClient(token).rpc('impersonation_market_board_v1',
        raw === null ? {} : { p_message_id: id }, { get: true })
        .setHeader(IMPERSONATION_REQUEST_HEADER, effectiveUserId)
        .setHeader(IMPERSONATION_SESSION_HEADER, impersonationSessionId);
      if (error?.code === '42501') return response({ error: '无法查看这位员工的市场交流' }, 403);
      if (error || !data) return response({ error: '市场交流暂时无法加载' }, 503);
      return response(data);
    }

    // A missing, partial or malformed name must never return the directory.
    // This endpoint resolves only an explicitly supplied complete first name.
    const term = normalizeMentionLookupTerm(request.nextUrl.searchParams.get('name'));
    if (!term) return response({ members: [] });
    if (term === '所有人') {
      return response({ members: context.identity.effectiveRole === 'admin'
        ? [{ id: '__everyone__', name: '所有人' }] : [] });
    }

    const [{ data, error }, authResult] = await Promise.all([
      context.client.from('user_roles')
        .select('user_id,full_name')
        .in('role', ['viewer', 'editor', 'admin'])
        .ilike('full_name', `${term}%`)
        .order('full_name')
        .limit(100),
      context.client.auth.admin.listUsers({ page: 1, perPage: 1000 }),
    ]);
    if (error || authResult.error) {
      console.error('[communication] mention lookup unavailable', error?.code || authResult.error?.status);
      return response({ error: '暂时无法匹配提及成员' }, 503);
    }

    // Keep the @ lookup in sync with the admin account-status control.
    // Accounts under an active Auth ban (or soft-deleted) are never returned.
    const now = Date.now();
    const live = new Set(authResult.data.users
      .filter(user => isMentionableAuthUser(user, now))
      .map(user => user.id));

    const members = (data ?? [])
      .flatMap(row => {
        const name = matchEnglishFirstName(row.full_name, term);
        return name && live.has(row.user_id) ? [{ id: row.user_id, name }] : [];
      })
      .slice(0, 8);

    // Return only exact matches, not roles, emails, Chinese names or a member count.
    return response({ members });
  } catch (error) {
    console.error('[communication] read failed', error);
    return response({ error: request.nextUrl.searchParams.get('view') === 'board'
      ? '市场交流暂时无法加载' : '暂时无法匹配提及成员' }, 503);
  }
}

export const POST = withAuditOutcome('communication', async function (request: NextRequest) {
  try {
    const context = await validContext(request, 'identity');
    if ('response' in context) return context.response;
    const denied = denyImpersonatedMutation(context.identity);
    if (denied) return denied;
    // validContext has verified this exact bearer. The database serializes
    // the final send with any simulation transition on the same login.
    const login = getSessionIdFromAccessToken(request.headers.get('authorization')?.match(/^Bearer\s+(\S+)$/i)?.[1]);
    if (!login) return response({ error: '无法确认登录会话，请重新登录' }, 403);
    const contentLength = Number(request.headers.get('content-length') || '0');
    if (contentLength > 16 * 1024) return response({ error: '消息内容过长' }, 413);
    const text = await request.text();
    if (text.length > 16 * 1024) return response({ error: '消息内容过长' }, 413);
    let body: { segments?: unknown; replyToId?: unknown };
    try { body = JSON.parse(text) as typeof body; } catch { return response({ error: '消息格式无效' }, 400); }
    if (!body || typeof body !== 'object' || Array.isArray(body)) return response({ error: '消息格式无效' }, 400);
    const segments = normalizeMarketSegments(body.segments);
    if (!segments?.length || !segmentText(segments).trim()) return response({ error: '请输入有效的消息内容（不超过2000字）' }, 400);
    const replyToId = body.replyToId === null || body.replyToId === undefined ? null : body.replyToId;
    if (replyToId !== null && (typeof replyToId !== 'number' || !Number.isSafeInteger(replyToId) || replyToId < 1)) {
      return response({ error: '回复对象无效' }, 400);
    }
    if (segments.some(part => part.everyone) && context.identity.effectiveRole !== 'admin') {
      return response({ error: '仅管理员可以@所有人' }, 403);
    }
    // This awaited RPC commits public.audit_logs together with the message and
    // recipients; a separate best-effort log would weaken the atomic contract.
    const { data, error } = await context.client.rpc('post_market_message', {
      p_actor_user_id: context.identity.caller.id,
      p_login_id: login,
      p_segments: segments,
      p_reply_to_id: replyToId,
    });
    if (error) {
      if (error.message === 'LOGIN_REVOKED') return response({ error: '请重新登录后再发消息。' }, 403);
      const inputError = error.code === '22023';
      const forbidden = error.code === '42501';
      console.warn('[communication] send rejected', error.code);
      return response({ error: forbidden ? '账号无权发送该消息' : inputError ? error.message : '发送失败，请重试' },
        forbidden ? 403 : inputError ? 400 : 503);
    }
    // The message is already committed. A failed readback must not invite a duplicate send.
    const id = Number(data);
    try {
      const { data: message, error: readError } = await context.client.from('messages')
        .select('id,user_email,user_name,content,created_at,rich_segments,reply_to_id,mention_everyone')
        .eq('id', id).eq('is_hidden', false).maybeSingle();
      if (!readError && message?.id === id) return response({ id, message }, 201);
    } catch {
      // Clients can echo their just-confirmed message by id until the realtime copy arrives.
    }
    return response({ id }, 201);
  } catch (error) {
    console.error('[communication] send failed', error);
    return response({ error: '发送失败，请重试' }, 503);
  }
});
