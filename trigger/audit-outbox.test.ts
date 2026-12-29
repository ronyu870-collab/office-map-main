// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { drainAuditOutbox } from './audit-outbox';

const rpc = vi.hoisted(() => vi.fn());
vi.mock('@trigger.dev/sdk', () => ({ schedules: { task: (task: unknown) => task } }));
vi.mock('@supabase/supabase-js', () => ({ createClient: () => ({ rpc }) }));
const run = () => (drainAuditOutbox as unknown as { run(): Promise<unknown> }).run();
const limits = () => rpc.mock.calls.map(([, args]) => args.p_limit);
const result = (data: number, error?: unknown) => ({ abortSignal: async () => ({ data, error }) });
beforeEach(() => {
  vi.useFakeTimers();
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'http://localhost');
  vi.stubEnv('SUPABASE_SECRET_KEY', 'fixture');
  rpc.mockReset().mockReturnValue(result(0));
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); });

it('八秒无响应和数据库取消逐级缩到一条，成功后逐级恢复', async () => {
  const abortSignal = vi.fn<(signal: AbortSignal) => Promise<never>>(() => new Promise<never>(() => {}));
  rpc.mockReturnValueOnce({ abortSignal })
    .mockReturnValueOnce(result(0, { code: '57014' }))
    .mockReturnValueOnce(result(0, { message: 'TimeoutError: timeout' }))
    .mockReturnValueOnce({ abortSignal: async () => { throw { code: '57014' }; } });
  for (const size of [-1, 1, 5, 25, 100]) rpc.mockReturnValueOnce(result(size));
  const pending = run();
  await vi.advanceTimersByTimeAsync(7999);
  expect(limits()).toEqual([500]);
  await vi.advanceTimersByTimeAsync(1);
  await expect(pending).resolves.toEqual({ delivered: 131, deferred: 1 });
  expect(abortSignal.mock.calls[0][0].aborted).toBe(true);
  expect(limits()).toEqual([500, 100, 25, 5, 1, 1, 5, 25, 100, 500]);
  expect(vi.getTimerCount()).toBe(0);
});
it('单条仍被取消时停止，不无限重试', async () => {
  rpc.mockReturnValue(result(0, { code: '57014' }));
  await expect(run()).rejects.toThrow('AUDIT_OUTBOX_DRAIN_FAILED');
  expect(limits()).toEqual([500, 100, 25, 5, 1]);
});
it('非超时错误直接报告失败', async () => {
  rpc.mockReturnValue(result(0, { code: '42501' }));
  await expect(run()).rejects.toThrow('AUDIT_OUTBOX_DRAIN_FAILED');
  expect(limits()).toEqual([500]);
});
