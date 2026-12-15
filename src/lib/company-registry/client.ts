import { getSessionFast } from '@/src/services/Auth';
import { withImpersonationHeaders } from '@/src/services/impersonationHeaders';
import type { CompanyRegistrySearch } from './names';

async function request<T>(path: string, signal: AbortSignal, body?: unknown): Promise<T> {
  const session = await getSessionFast();
  signal.throwIfAborted();
  const token = session?.session?.access_token;
  if (!token) throw new Error('登录状态已失效，请重新登录。');
  const headers = new Headers(withImpersonationHeaders({ Authorization: 'Bearer ' + token }));
  if (body) headers.set('Content-Type', 'application/json');
  const response = await fetch('/api/company-registry' + path, {
    method: body ? 'POST' : 'GET', headers, signal, cache: 'no-store',
    body: body ? JSON.stringify(body) : undefined,
  });
  const result = await response.json().catch(() => null);
  if (!response.ok || !result) throw new Error(result?.message || '暂时无法查询，您仍可手动填写。');
  return result;
}

export function searchRegistry(query: string, signal: AbortSignal) {
  return request<CompanyRegistrySearch>('?q=' + encodeURIComponent(query), signal);
}

export function requestCompanyRegistry<T>(body: unknown, signal: AbortSignal) {
  return request<T>('', signal, body);
}
