import { withRequestTimeout } from '@/src/lib/requestTimeout';
import { pitchHeaders, pitchResponseError } from './client';

export async function approvedProjectRequest<T>(input: Record<string, string | number | unknown[]>, write = false,
  path: '' | 'business' = '', parent?: AbortSignal): Promise<T> {
  return withRequestTimeout(write ? 60_000 : 20_000, parent, async signal => {
    const headers = await pitchHeaders();
    signal.throwIfAborted();
    const endpoint = '/api/intelligence/pitch' + (path ? `/${path}` : '');
    const query = new URLSearchParams(Object.entries(input).map(([key, value]) => [key, String(value)]));
    const response = await fetch(write ? endpoint : `${endpoint}?${query}`, {
      method: write ? 'POST' : 'GET', cache: 'no-store', signal,
      headers: { ...headers, ...(write && { 'Content-Type': 'application/json' }) },
      body: write ? JSON.stringify(input) : undefined,
    });
    if (!response.ok) throw await pitchResponseError(response, '暂时无法读取对客项目，请重试。');
    return response.json() as Promise<T>;
  });
}
