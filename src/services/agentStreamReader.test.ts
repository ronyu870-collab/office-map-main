import { describe, expect, it, vi } from 'vitest';
import { queryFailureMessage } from './queryClientErrors';
import { readAgentEventStream } from './agentStreamReader';

const hash = 'a'.repeat(64);
const frames = (events: unknown[], close = true) => {
  const text = events.map(value => {
    const event = value as { type: string };
    return 'event: ' + event.type + '\ndata: ' + JSON.stringify(value) + '\n\n';
  }).join('');
  const bytes = new TextEncoder().encode(text);
  return new Response(new ReadableStream<Uint8Array>({
    start(controller) {
      for (let i = 0; i < bytes.length; i += 5) controller.enqueue(bytes.slice(i, i + 5));
      if (close) controller.close();
    },
  }), { headers: { 'Content-Type': 'text/event-stream' } });
};

describe('signed Agent SSE browser reader', () => {
  it('delivers verified stage and provisional text before the only terminal reply', async () => {
    const progress = vi.fn();
    const result = await readAgentEventStream(frames([
      { type: 'run_started', requestId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' },
      { type: 'phase_changed', phase: 'understanding' },
      { type: 'phase_changed', phase: 'tool_selection', tools: ['query_quarterly_metrics'] },
      { type: 'tool_started', name: 'query_quarterly_metrics' },
      { type: 'tool_completed', name: 'query_quarterly_metrics', status: 'ready' },
      { type: 'message_delta', delta: '北京' },
      { type: 'message_delta', delta: '市场' },
      { type: 'run_completed', reply: { status: 'assistant', message: '北京市场' },
        receipt: { deliveryToken: 'signed-not-used-as-a-real-token', bodySha256: hash } },
    ]), new AbortController().signal, progress);
    expect(progress.mock.calls.map(call => call[0].type)).toEqual([
      'run_started', 'phase_changed', 'phase_changed', 'tool_started', 'tool_completed', 'message_delta', 'message_delta',
    ]);
    expect(result.reply).toEqual({ status: 'assistant', message: '北京市场' });
    expect(result.receipt?.bodySha256).toBe(hash);
  });
  it('accepts comment and empty frames, heartbeats reset inactivity, then cancels the silent reader', async () => {
    vi.useFakeTimers();
    try {
      const encoder = new TextEncoder();
      const requestId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
      const cancel = vi.fn(() => new Promise<void>(() => {}));
      let writer!: ReadableStreamDefaultController<Uint8Array>;
      const response = new Response(new ReadableStream<Uint8Array>({
        start(controller) {
          writer = controller;
          controller.enqueue(encoder.encode('\n\n: stream-open\r\n\r\nevent: run_started\ndata: ' +
            JSON.stringify({ type: 'run_started', requestId }) + '\n\n'));
        },
        cancel,
      }), { headers: { 'Content-Type': 'text/event-stream' } });
      const progress = vi.fn();
      const result = readAgentEventStream(response, new AbortController().signal, progress, 100).catch((error: unknown) => error);
      await vi.advanceTimersByTimeAsync(90);
      writer.enqueue(encoder.encode(': keep-alive\n\n'));
      await vi.advanceTimersByTimeAsync(90);
      expect(progress).toHaveBeenCalledExactlyOnceWith({ type: 'run_started', requestId });
      expect(cancel).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(10);
      expect(await result).toMatchObject({ kind: 'network', failureCode: 'stream_interrupted', requestId });
      expect(cancel).toHaveBeenCalledOnce();
      expect(response.body?.locked).toBe(false);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('never interprets a partial text stream without completion as success', async () => {
    const error = await readAgentEventStream(frames([
      { type: 'run_started', requestId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' },
      { type: 'message_delta', delta: '没写完' },
    ]), new AbortController().signal, vi.fn()).catch((error: unknown) => error);
    expect(error).toMatchObject({ kind: 'network', failureCode: 'stream_interrupted', requestId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' });
    expect(queryFailureMessage(error)).toMatch(/回答连接中断/);
  });
  it.each([
    [409, 'tool_limit', /专业.*深度/],
    [429, 'rate_limited', /过于频繁/],
    [504, 'provider_timeout', /模型响应超时/],
    [504, 'run_timeout', /总时限/],
    [400, 'parameter_rejected', /不支持本次请求的参数/],
    [422, 'parameter_rejected', /不支持本次请求的参数/],
    [503, 'invalid_response', /无法解析/],
    [503, 'budget_exceeded', /模型调用预算/],
    [403, 'access_denied', /所需的权限/],
  ])('maps SSE HTTP %s (%s) to controlled guidance', async (status, failureCode, expected) => {
    const requestId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const error = await readAgentEventStream(frames([
      { type: 'run_failed', status, requestId, failureCode, message: 'untrusted supplier body' },
    ]), new AbortController().signal, vi.fn()).catch((error: unknown) => error);
    expect(error).toMatchObject({ kind: 'service', failureCode, requestId });
    expect(queryFailureMessage(error)).toMatch(expected);
    expect(String(error)).not.toContain('untrusted supplier body');
  });
  it('rejects forged progress and unsigned terminal records', async () => {
    await expect(readAgentEventStream(frames([
      { type: 'run_started', requestId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' },
      { type: 'run_completed', reply: { status: 'assistant' }, receipt: { deliveryToken: 'test' } },
    ]), new AbortController().signal, vi.fn())).rejects.toMatchObject({ kind: 'protocol' });
    await expect(readAgentEventStream(frames([
      { type: 'tool_started', name: 'bad', attacker: 'override' },
    ]), new AbortController().signal, vi.fn())).rejects.toMatchObject({ kind: 'protocol' });
  });
});
