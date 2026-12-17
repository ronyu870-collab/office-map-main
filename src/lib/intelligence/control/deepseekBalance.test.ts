import { describe, expect, it, vi } from 'vitest';
import { fetchDeepSeekLiveBalance, resolveDeepSeekBalanceUrl } from './deepseekBalance';

describe('DeepSeek live balance client', () => {
  it('resolves valid official DeepSeek origins to /user/balance and rejects foreign hosts', () => {
    expect(resolveDeepSeekBalanceUrl({})).toBe('https://api.deepseek.com/user/balance');
    expect(resolveDeepSeekBalanceUrl({ DEEPSEEK_API_BASE_URL: 'https://api.deepseek.com/v1' })).toBe('https://api.deepseek.com/user/balance');
    expect(resolveDeepSeekBalanceUrl({ DEEPSEEK_API_BASE_URL: 'https://evil.example.com' })).toBeNull();
    expect(resolveDeepSeekBalanceUrl({ DEEPSEEK_API_BASE_URL: 'http://api.deepseek.com' })).toBeNull();
  });

  it('returns not_configured when DEEPSEEK_API_KEY is absent without calling fetch', async () => {
    const fetcher = vi.fn();
    const res = await fetchDeepSeekLiveBalance(new AbortController().signal, {}, fetcher);
    expect(res.status).toBe('not_configured');
    expect(res.errorCode).toBe('missing_key');
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('parses official CNY and USD balances from api.deepseek.com/user/balance', async () => {
    const fetcher = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      expect(url).toBe('https://api.deepseek.com/user/balance');
      expect((init?.headers as Record<string, string>).Authorization).toBe('Bearer sk-test-key');
      return new Response(JSON.stringify({
        is_available: true,
        balance_infos: [
          { currency: 'CNY', total_balance: '128.45', topped_up_balance: '100.00', granted_balance: '28.45' },
          { currency: 'USD', total_balance: '12.50', topped_up_balance: '12.50', granted_balance: '0.00' },
        ],
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    });

    const res = await fetchDeepSeekLiveBalance(
      new AbortController().signal,
      { DEEPSEEK_API_KEY: 'sk-test-key', DEEPSEEK_API_BASE_URL: 'https://api.deepseek.com/v1' },
      fetcher as unknown as typeof fetch,
    );

    expect(res.status).toBe('connected');
    expect(res.isAvailable).toBe(true);
    expect(res.latencyMs).toBeGreaterThanOrEqual(0);
    expect(res.balances).toEqual([
      { currency: 'CNY', totalBalance: 128.45, toppedUpBalance: 100, grantedBalance: 28.45 },
      { currency: 'USD', totalBalance: 12.5, toppedUpBalance: 12.5, grantedBalance: 0 },
    ]);
  });

  it('maps 401/403 to unauthorized without leaking secrets', async () => {
    const fetcher = vi.fn(async () => new Response('invalid api key sk-secret-123', { status: 401 }));
    const res = await fetchDeepSeekLiveBalance(
      new AbortController().signal,
      { DEEPSEEK_API_KEY: 'sk-secret-123' },
      fetcher as unknown as typeof fetch,
    );
    expect(res.status).toBe('unauthorized');
    expect(res.errorCode).toBe('unauthorized');
    expect(JSON.stringify(res)).not.toContain('sk-secret-123');
  });

  it('handles malformed upstream responses safely', async () => {
    const fetcher = vi.fn(async () => new Response('{"unexpected":true}', { status: 200 }));
    const res = await fetchDeepSeekLiveBalance(
      new AbortController().signal,
      { DEEPSEEK_API_KEY: 'sk-test-key' },
      fetcher as unknown as typeof fetch,
    );
    expect(res.status).toBe('unavailable');
    expect(res.errorCode).toBe('invalid_response');
  });
});
