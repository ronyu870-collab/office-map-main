import { useEffect, useRef } from 'react';
import type { PitchGenerationEvent } from '@/src/lib/pitch-v2/generation-stream';
import type { RefinePitchResult } from '@/src/lib/pitch-v2/refine';
import type { PitchRefineEvent, PitchRefineProgress } from '@/src/lib/pitch-v2/refine-stream';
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

export type PitchAccessIssue = 'denied' | 'impersonation' | 'session' | 'disabled' | 'unavailable';
export function pitchAccessIssue(error: unknown): PitchAccessIssue {
  if (typeof error === 'object' && error !== null) {
    if ('code' in error && error.code === 'PITCH_IMPERSONATION') return 'impersonation';
    if ('code' in error && error.code === 'PITCH_DISABLED') return 'disabled';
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

function request<T>(path: string, body: unknown, parent: AbortSignal | undefined, read: (response: Response, signal: AbortSignal) => Promise<T>, fallback: string, accept?: string) {
  const timeout = body === undefined ? READ_TIMEOUT_MS : path === 'export' || path === 'download' ? DOWNLOAD_TIMEOUT_MS : WRITE_TIMEOUT_MS;
  return withRequestTimeout(timeout, parent, async signal => {
    const headers = await pitchHeaders();
    signal.throwIfAborted();
    const response = await fetch('/api/intelligence/pitch/v2/' + path, {
      method: body === undefined ? 'GET' : 'POST', cache: 'no-store', signal,
      headers: { ...headers, ...(accept && { Accept: accept }), ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (!response.ok) throw await pitchResponseError(response, fallback);
    return await read(response, signal);
  });
}

export function pitchRequest<T>(path: string, body?: unknown, signal?: AbortSignal,
  onEvent?: (event: PitchGenerationEvent) => void): Promise<T> {
  if (onEvent) return pitchStream(path, body, onEvent, signal);
  return request(path, body, signal, response => response.json(), '暂时未能读取资料，请重试。');
}

export function pitchStream<T>(path: string, body: unknown, onEvent: (event: PitchGenerationEvent) => void, signal?: AbortSignal): Promise<T> {
  const fallback = '生成未完成，当前草稿已保留。请重试。';
  return readPitchStream<PitchGenerationEvent, T>(path, body, signal, fallback, event => {
    onEvent(event);
    if (event.type === 'done') return (event.plan ? { plan: event.plan, deck: event.deck } : event.deck) as T;
  });
}

export function pitchRefineStream(body: unknown, onProgress: (event: PitchRefineProgress) => void, signal: AbortSignal) {
  return readPitchStream<PitchRefineEvent, RefinePitchResult>('refine', body, signal,
    '改稿未完成，原稿已保留。请重试。', event => {
      if (event.type === 'done') return event.result;
      if (event.type === 'stage' || event.type === 'progress') onProgress(event);
    });
}

type StreamError = { type: 'error'; error: string; status: number; code?: string };

function readPitchStream<Event extends { type: string }, T>(path: string, body: unknown, signal: AbortSignal | undefined,
  fallback: string, receive: (event: Exclude<Event, { type: 'error' }>) => T | undefined): Promise<T> {
  return request(path, body, signal, async (response, streamSignal) => {
    if (response.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase() !== 'text/event-stream') {
      return response.json();
    }
    if (!response.body) throw new Error(fallback);
    const reader = response.body.getReader();
    const cancel = () => { void reader.cancel(streamSignal.reason).catch(() => undefined); };
    streamSignal.addEventListener('abort', cancel, { once: true });
    const decoder = new TextDecoder();
    let buffer = '';
    try {
      while (true) {
        const { done, value } = await reader.read();
        streamSignal.throwIfAborted();
        buffer += decoder.decode(value, { stream: !done });
        let boundary: RegExpExecArray | null;
        while ((boundary = /\r?\n\r?\n/.exec(buffer))) {
          const frame = buffer.slice(0, boundary.index);
          buffer = buffer.slice(boundary.index + boundary[0].length);
          const data = frame.split(/\r?\n/).filter(line => line.startsWith('data:')).map(line => line.slice(5).replace(/^ /, '')).join('\n');
          if (!data) continue;
          const event = JSON.parse(data) as Exclude<Event, { type: 'error' }> | StreamError;
          if (event.type === 'error') {
            const failure = event as StreamError;
            throw new PitchRequestError(failure.error, failure.status, failure.code);
          }
          const result = receive(event as Exclude<Event, { type: 'error' }>);
          if (result !== undefined) return result;
        }
        if (done) throw new Error(fallback);
      }
    } finally {
      streamSignal.removeEventListener('abort', cancel);
      cancel();
      reader.releaseLock();
    }
  }, fallback, 'text/event-stream, application/json');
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
