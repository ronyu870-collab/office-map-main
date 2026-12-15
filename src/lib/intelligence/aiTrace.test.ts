// @vitest-environment node
import type { SupabaseClient } from '@supabase/supabase-js';
import { afterEach, expect, it, vi } from 'vitest';
import { flushAiTraces, startAiTrace } from './aiTrace';

const after = vi.hoisted(() => vi.fn<(callback: () => Promise<void>) => void>());
vi.mock('next/server', () => ({ after }));
vi.mock('server-only', () => ({}));
const actor = { actorId: '43af0b77-94d7-42d5-91e1-a6fab4d0c184' };
const jobId = 'ec76cf76-ddc2-497f-97c0-cc26e071f109';

function traceClient() {
  const write = vi.fn<(signal: AbortSignal) => Promise<unknown>>();
  const rpc = vi.fn((_: string, payload: { p_run: Record<string, unknown> }) => ({ abortSignal: write, payload }));
  return { write, rpc, client: { rpc } as unknown as SupabaseClient };
}

afterEach(async () => {
  await flushAiTraces();
  after.mockClear();
  vi.restoreAllMocks();
});

it('主请求完成后保活写入，瞬时错误退避重试，同一追踪编号且剥离原始页标识和异常文本', async () => {
  const { write, rpc, client } = traceClient();
  const committed = Promise.withResolvers<void>();
  write.mockRejectedValueOnce(new Error('private provider response'))
    .mockResolvedValueOnce({ status: 503, error: { code: 'timeout' } })
    .mockImplementationOnce(async () => { await committed.promise; return { error: null }; });
  const trace = startAiTrace({ client, actor }, 'ppt_generate', { jobId, expectedPages: 2 });
  const privatePageId = 'private page details';
  trace.target([{ id: privatePageId }]);
  trace.retry(privatePageId, 'private error details');
  expect(trace.finish('ok')).toBeUndefined();
  expect(after).toHaveBeenCalledOnce();
  trace.finish('failed');
  const keepAlive = after.mock.calls[0][0]();
  try {
    await vi.waitFor(() => expect(write).toHaveBeenCalledTimes(3), { timeout: 4000 });
  } finally {
    committed.resolve();
  }
  await Promise.all([keepAlive, flushAiTraces()]);
  const [first] = rpc.mock.calls;
  expect(rpc.mock.calls).toEqual([first, first, first]);
  expect(first[1].p_run).toMatchObject({
    job_id: jobId, actor_id: actor.actorId, expected_slide_count: 2,
    page_results: [{ page_number: 1, retried: true, status: 'ok' }],
    retry_reasons: [{ event: 'retry', page_id: 'page1', reason: 'request_failed' }],
  });
  expect(JSON.stringify(first[1])).not.toContain('private');
  expect(new Set(write.mock.calls.map(([signal]) => signal)).size).toBe(3);
});

it('最多退避三次，最终只记一次不含服务端错误详情的提示', async () => {
  const { client, write } = traceClient();
  write.mockResolvedValue({ status: 503, error: { message: 'credential placeholder' } });
  const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});
  startAiTrace({ client, actor }, 'qa').finish('ok');
  await flushAiTraces();
  expect(write).toHaveBeenCalledTimes(4);
  expect(warning.mock.calls).toEqual([['AI_TRACE_WRITE_UNAVAILABLE']]);
});

it('权限错误立即结束写入并留下固定告警', async () => {
  const { client, write } = traceClient();
  write.mockResolvedValue({ status: 403, error: { code: '42501' } });
  const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});
  startAiTrace({ client, actor }, 'qa').finish('ok');
  await flushAiTraces();
  expect(write).toHaveBeenCalledOnce();
  expect(warning.mock.calls).toEqual([['AI_TRACE_WRITE_UNAVAILABLE']]);
});

it('成本估算失败时仍写入请求结果', async () => {
  const { client, write, rpc } = traceClient();
  write.mockResolvedValue({ error: null });
  const trace = startAiTrace({ client, actor }, 'qa');
  trace.model({ destination: { modelId: 'model-v1', provider: 'provider' },
    estimatedUsd: () => { throw Error('missing usage'); } }, 'fast');
  trace.finish('ok');
  await flushAiTraces();
  expect(rpc.mock.calls[0][1].p_run).toMatchObject({ status: 'ok', estimated_usd: null, selected_model: 'model-v1' });
});
