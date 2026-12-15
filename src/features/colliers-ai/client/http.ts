import { withRequestTimeout } from '@/src/lib/requestTimeout';
import { getSessionFast } from '@/src/services/Auth';
import { withImpersonationHeaders } from '@/src/services/impersonationHeaders';
import type { ColliersAiStatus } from './types';

export const API = '/api/v2/ai';
const REQUEST_TIMEOUT_MS = 20_000;

export const timeoutError = () => new ColliersAiClientError('查询超时，请稍后重试。', 504, 'TIMEOUT');

export class ColliersAiClientError extends Error {
  constructor(message: string, readonly status: number, readonly code?: string, readonly retryMessageId?: string) {
    super(message);
    this.name = 'ColliersAiClientError';
  }
}

export async function authenticatedFetch(input: RequestInfo | URL, init?: RequestInit) {
  const session = await getSessionFast();
  init?.signal?.throwIfAborted();
  if (!session?.session?.access_token) {
    throw new ColliersAiClientError('请先登录。', 401, 'UNAUTHENTICATED');
  }
  const headers = withImpersonationHeaders(init?.headers);
  headers.set('Authorization', `Bearer ${session.session.access_token}`);
  const response = await fetch(input, { ...init, headers, cache: 'no-store' });
  if (init?.signal?.aborted) {
    void response.body?.cancel().catch(() => undefined);
    init.signal.throwIfAborted();
  }
  return response;
}

export async function requireSuccess(response: Response) {
  if (!response.ok) {
    const payload = await response.json().catch(() => null) as { error?: { message: string; code: string; retryNewAttempt?: boolean; retryMessageId?: string } } | null;
    const info = payload?.error;
    const retryMessageId = info?.retryNewAttempt === true && typeof info.retryMessageId === 'string' && /^[a-f0-9]{64}$/.test(info.retryMessageId)
      ? info.retryMessageId : undefined;
    throw new ColliersAiClientError(info?.message ?? '查询服务暂不可用。', response.status, info?.code, retryMessageId);
  }
  return response;
}

export async function request<T>(path: string, init: RequestInit, read: (response: Response) => Promise<T>, timeoutMs = REQUEST_TIMEOUT_MS) {
  try {
    return await withRequestTimeout(timeoutMs, init.signal, async signal => {
      const response = await requireSuccess(await authenticatedFetch(API + path, { ...init, signal }));
      return await read(response);
    });
  } catch (error) {
    if (!init.signal?.aborted && error instanceof Error && error.name === 'TimeoutError') throw timeoutError();
    throw error;
  }
}

export async function fetchAiStatus(signal: AbortSignal): Promise<ColliersAiStatus> {
  return request('/status', { signal }, response => response.json());
}
