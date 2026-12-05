import { supabase } from '@/src/services/supabaseClient';
import { getImpersonationRequestHeaders } from '@/src/services/impersonationHeaders';

export async function pitchHeaders() {
  const { data } = await supabase.auth.getSession();
  if (!data.session) throw new Error('请先登录工作台。');
  return { Authorization: 'Bearer ' + data.session.access_token, ...getImpersonationRequestHeaders() };
}

export async function pitchRequest<T>(path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  const response = await fetch('/api/intelligence/pitch/v2/' + path, {
    method: body === undefined ? 'GET' : 'POST', cache: 'no-store', signal,
    headers: { ...await pitchHeaders(),
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!response.ok) {
    const error = await response.json().catch(() => ({}));
    throw new Error(error.error || '暂时未能读取资料，请重试。');
  }
  return response.json();
}
