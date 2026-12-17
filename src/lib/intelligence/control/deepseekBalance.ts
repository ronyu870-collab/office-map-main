import 'server-only';
import { z } from 'zod';
import type { DeepSeekLiveBalance } from './deepseekUsageView';

const upstreamBalanceSchema = z.object({
  is_available: z.boolean(),
  balance_infos: z.array(z.object({
    currency: z.string().trim().min(1).max(16),
    total_balance: z.union([z.string(), z.number()]),
    topped_up_balance: z.union([z.string(), z.number()]),
    granted_balance: z.union([z.string(), z.number()]),
  })).max(10).default([]),
});

function parseMoney(value: string | number): number {
  const num = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(num) && num >= 0 ? num : 0;
}

export function resolveDeepSeekBalanceUrl(env: Record<string, string | undefined> = process.env): string | null {
  const raw = env.DEEPSEEK_API_BASE_URL?.trim() || 'https://api.deepseek.com';
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (
    url.protocol !== 'https:'
    || url.hostname !== 'api.deepseek.com'
    || url.username
    || url.password
    || url.search
    || url.hash
    || !['/', '/v1', '/v1/'].includes(url.pathname)
  ) {
    return null;
  }
  return `${url.origin}/user/balance`;
}

async function readBoundedJson(response: Response, maxBytes = 64_000): Promise<unknown> {
  if (!response.body) {
    const text = await response.text();
    if (Buffer.byteLength(text, 'utf8') > maxBytes) throw new Error('RESPONSE_TOO_LARGE');
    return JSON.parse(text);
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  try {
    while (true) {
      const next = await reader.read();
      if (next.done) break;
      bytes += next.value.byteLength;
      if (bytes > maxBytes) throw new Error('RESPONSE_TOO_LARGE');
      chunks.push(next.value);
    }
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)));
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

/**
 * Fetches live account availability and balance directly from DeepSeek's
 * official GET /user/balance endpoint using the server-side API key.
 * Never returns raw upstream errors or exposes credentials.
 */
export async function fetchDeepSeekLiveBalance(
  signal: AbortSignal,
  env: Record<string, string | undefined> = process.env,
  fetcher: typeof fetch = fetch,
): Promise<DeepSeekLiveBalance> {
  const fetchedAt = new Date().toISOString();
  const apiKey = env.DEEPSEEK_API_KEY?.trim();
  if (!apiKey) {
    return {
      status: 'not_configured',
      isAvailable: null,
      balances: [],
      fetchedAt,
      latencyMs: null,
      errorCode: 'missing_key',
    };
  }

  const endpoint = resolveDeepSeekBalanceUrl(env);
  if (!endpoint) {
    return {
      status: 'unavailable',
      isAvailable: null,
      balances: [],
      fetchedAt,
      latencyMs: null,
      errorCode: 'invalid_config',
    };
  }

  const startedAt = performance.now();
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(6000)]);
  let response: Response;
  try {
    response = await fetcher(endpoint, {
      method: 'GET',
      cache: 'no-store',
      redirect: 'error',
      signal: deadline,
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
    });
  } catch (error) {
    if (signal.aborted) throw error;
    return {
      status: 'unavailable',
      isAvailable: null,
      balances: [],
      fetchedAt: new Date().toISOString(),
      latencyMs: Math.max(0, Math.round(performance.now() - startedAt)),
      errorCode: deadline.aborted ? 'timeout' : 'provider_unavailable',
    };
  }

  const latencyMs = Math.max(0, Math.round(performance.now() - startedAt));
  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    const isAuth = response.status === 401 || response.status === 403;
    return {
      status: isAuth ? 'unauthorized' : 'unavailable',
      isAvailable: null,
      balances: [],
      fetchedAt: new Date().toISOString(),
      latencyMs,
      errorCode: isAuth
        ? 'unauthorized'
        : response.status === 429
          ? 'rate_limited'
          : 'provider_unavailable',
    };
  }

  let body: unknown;
  try {
    body = await readBoundedJson(response);
  } catch (error) {
    if (signal.aborted) throw error;
    return {
      status: 'unavailable',
      isAvailable: null,
      balances: [],
      fetchedAt: new Date().toISOString(),
      latencyMs,
      errorCode: 'invalid_response',
    };
  }

  const parsed = upstreamBalanceSchema.safeParse(body);
  if (!parsed.success) {
    return {
      status: 'unavailable',
      isAvailable: null,
      balances: [],
      fetchedAt: new Date().toISOString(),
      latencyMs,
      errorCode: 'invalid_response',
    };
  }

  return {
    status: 'connected',
    isAvailable: parsed.data.is_available,
    balances: parsed.data.balance_infos.map(info => ({
      currency: info.currency.toUpperCase(),
      totalBalance: parseMoney(info.total_balance),
      toppedUpBalance: parseMoney(info.topped_up_balance),
      grantedBalance: parseMoney(info.granted_balance),
    })),
    fetchedAt: new Date().toISOString(),
    latencyMs,
  };
}
