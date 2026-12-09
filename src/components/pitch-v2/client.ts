import { useEffect, useRef } from 'react';
import { withRequestTimeout } from '@/src/lib/requestTimeout';
import { supabase } from '@/src/services/supabaseClient';
import { getImpersonationRequestHeaders } from '@/src/services/impersonationHeaders';

export async function pitchHeaders() {
  const impersonation = getImpersonationRequestHeaders();
  if (Object.keys(impersonation).length) throw new PitchRequestError('请退出模拟身份后再打开 PPT Studio。', 403, 'PITCH_IMPERSONATION');
  const { data, error } = await supabase.auth.getSession();
  if (error && (!error.status || error.status === 429 || error.status >= 500)) throw error;
  if (!data.session) throw new PitchRequestError('登录已失效，请重新登录。', 401);
  return { Authorization: 'Bearer ' + data.session.access_token };
}

export class PitchRequestError extends Error {
  constructor(message: string, public status: number, public code?: string) {
    super(message);
  }
}

export async function pitchResponseError(response: Response, fallback: string) {
  const payload = await response.json().catch(() => null);
  return new PitchRequestError(typeof payload?.error === 'string' ? payload.error : fallback, response.status,
    typeof payload?.code === 'string' ? payload.code : undefined);
}

export type PitchAccessIssue = 'denied' | 'impersonation' | 'session' | 'unavailable';
export function pitchAccessIssue(error: unknown): PitchAccessIssue {
  if (typeof error === 'object' && error !== null) {
    if ('code' in error && error.code === 'PITCH_IMPERSONATION') return 'impersonation';
    if ('status' in error && error.status === 401) return 'session';
    if ('status' in error && error.status === 403) return 'denied';
  }
  return 'unavailable';
}

const WRITE_TIMEOUT_MS = 120_000;
const READ_TIMEOUT_MS = 20_000;
const DOWNLOAD_TIMEOUT_MS = 60_000;

export function checkClassicPitchAccess(parent: AbortSignal) {
  return withRequestTimeout(READ_TIMEOUT_MS, parent, async signal => {
    const headers = await pitchHeaders();
    signal.throwIfAborted();
    const response = await fetch('/api/intelligence/pitch?action=catalog', { headers, signal, cache: 'no-store' });
    if (!response.ok) throw await pitchResponseError(response, '无法打开旧版工作台，请重试。');
    const catalog = await response.json();
    if (!Array.isArray(catalog?.scopes)) throw new Error('无法读取工作台配置。');
    if (!catalog.scopes.length) throw new PitchRequestError('当前账号没有使用旧版工作台的权限。', 403);
  });
}

function request<T>(path: string, body: unknown, parent: AbortSignal | undefined, read: (response: Response) => Promise<T>, fallback: string) {
  const timeout = body === undefined ? READ_TIMEOUT_MS : path === 'export' || path === 'download' ? DOWNLOAD_TIMEOUT_MS : WRITE_TIMEOUT_MS;
  return withRequestTimeout(timeout, parent, async signal => {
    const headers = await pitchHeaders();
    signal.throwIfAborted();
    const response = await fetch('/api/intelligence/pitch/v2/' + path, {
      method: body === undefined ? 'GET' : 'POST', cache: 'no-store', signal,
      headers: { ...headers, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (!response.ok) throw await pitchResponseError(response, fallback);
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
