import { useEffect, useRef } from 'react';
import { withRequestTimeout } from '@/src/lib/requestTimeout';
import { supabase } from '@/src/services/supabaseClient';
import { getImpersonationRequestHeaders } from '@/src/services/impersonationHeaders';

export async function pitchHeaders() {
  const { data } = await supabase.auth.getSession();
  if (!data.session) throw new Error('请先登录工作台。');
  return { Authorization: 'Bearer ' + data.session.access_token, ...getImpersonationRequestHeaders() };
}

const WRITE_TIMEOUT_MS = 60_000;
const READ_TIMEOUT_MS = 20_000;

function request<T>(path: string, body: unknown, parent: AbortSignal | undefined, read: (response: Response) => Promise<T>, fallback: string) {
  return withRequestTimeout(body === undefined ? READ_TIMEOUT_MS : WRITE_TIMEOUT_MS, parent, async signal => {
    const headers = await pitchHeaders();
    signal.throwIfAborted();
    const response = await fetch('/api/intelligence/pitch/v2/' + path, {
      method: body === undefined ? 'GET' : 'POST', cache: 'no-store', signal,
      headers: { ...headers, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (!response.ok) {
      const payload = await response.json().catch(() => null);
      throw new Error(typeof payload?.error === 'string' ? payload.error : fallback);
    }
    return await read(response);
  });
}

export function pitchRequest<T>(path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  return request(path, body, signal, response => response.json(), '暂时未能读取资料，请重试。');
}

export function pitchDownload(path: 'export' | 'download', body: object, signal: AbortSignal) {
  return request(path, body, signal, async response => ({
    blob: await response.blob(), disposition: response.headers.get('content-disposition'),
  }), '下载失败，请重试。');
}

export function usePitchRequestLifetime() {
  const lifetime = useRef(new AbortController());
  useEffect(() => {
    if (lifetime.current.signal.aborted) lifetime.current = new AbortController();
    const current = lifetime.current;
    return () => current.abort();
  }, []);
  return lifetime;
}
