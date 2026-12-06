// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { isStepCount, streamText, tool } from 'ai';
import { z } from 'zod';
import { errorDetails } from './errors';
import { controlledSdkModel, estimateRequestTokens, readModelControl } from './modelControl';
import { fixture, identity, sessionId } from './testFixture';

vi.mock('server-only', () => ({}));

const requestId = sessionId;
const signal = new AbortController().signal;
beforeEach(() => {
  vi.stubEnv('DEEPSEEK_API_KEY', 'test-provider-token');
  vi.stubEnv('V2_MODEL_ROLE_CHAT_AGENT', 'deepseek');
  vi.stubEnv('AI_AGENT_MAX_TOKENS', '60000');
  vi.stubEnv('AI_AGENT_MAX_OUTPUT_TOKENS', undefined);
  vi.stubEnv('AI_AGENT_PROVIDER_TIMEOUT_MS', undefined);
  vi.stubEnv('AI_OPENAI_ENABLED', '');
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

const usage = { prompt_tokens: 20, completion_tokens: 2, total_tokens: 22 };

function modelResponse(deltas?: { delta: Record<string, unknown>; finish_reason: string | null }[]) {
  const chunk = { id: 'model-turn', object: 'chat.completion.chunk', created: 1, model: 'fixture' };
  const choices = deltas ?? [
    { delta: { role: 'assistant', content: '结果' }, finish_reason: null },
    { delta: {}, finish_reason: 'stop' },
  ];
  const data = choices.map((value, index) => 'data: ' + JSON.stringify({ ...chunk, choices: [{ index: 0, ...value }],
    ...(index === choices.length - 1 && { usage }) }) + '\n\n').join('');
  return new Response(data + 'data: [DONE]\n\n', { headers: { 'Content-Type': 'text/event-stream' } });
}

it('reserves before the official compatible SDK sends its fetch and settles reported usage', async () => {
  const db = fixture();
  const actor = identity();
  const control = await readModelControl(db.client, actor, signal);
  const fetchProvider = vi.fn(async (_url, init) => {
    const reservation = db.calls.find(call => call.name === 'ai_model_budget' && call.args.p_action === 'reserve');
    expect(reservation?.args).toMatchObject({ p_actor: actor.actorId, p_request_id: requestId,
      p_input: { attempt: 1, provider: 'deepseek', reserveUsd: expect.any(Number) } });
    expect(JSON.parse(init.body).thinking).toEqual({ type: 'disabled' });
    return modelResponse();
  });
  vi.stubGlobal('fetch', fetchProvider);
  const checkAuthority = vi.fn().mockResolvedValue(undefined);
  const runtime = controlledSdkModel({ client: db.client, identity: actor, requestId, classification: 'internal', control, signal, checkAuthority });
  expect(runtime.timeout).toBe(18_000);
  const result = streamText({ model: runtime.model, prompt: '合成查询', maxRetries: 0, maxOutputTokens: runtime.maxOutputTokens });
  expect(await result.text).toBe('结果');
  await runtime.settle({ inputTokens: 20, outputTokens: 2 });
  expect(checkAuthority).toHaveBeenCalledOnce();
  expect(fetchProvider).toHaveBeenCalledOnce();
  expect(db.calls.find(call => call.args.p_action === 'settle')?.args).toMatchObject({
    p_input: { attempt: 1, usageStatus: 'provider_reported' },
  });
});

it.each(['low', 'high'] as const)('enables %s DeepSeek thinking inside the admitted SDK tool loop', async reasoningEffort => {
  const db = fixture();
  const actor = identity();
  const control = await readModelControl(db.client, actor, signal);
  const bodies: Array<{ thinking: unknown; reasoning_effort: string; max_tokens: number; messages: { tool_calls?: unknown[]; reasoning_content?: string }[] }> = [];
  vi.stubGlobal('fetch', vi.fn(async (_url, init: RequestInit) => {
    bodies.push(JSON.parse(String(init.body)));
    const index = bodies.length;
    if (index === 3) return modelResponse();
    return modelResponse([
      { delta: { role: 'assistant', reasoning_content: 'provider-private-' + index }, finish_reason: null },
      { delta: { tool_calls: [{ index: 0, id: 'call-' + index, type: 'function',
        function: { name: 'lookup', arguments: index === 1 ? '{"scope":3}' : '{"scope":"CBD"}' } }] }, finish_reason: null },
      { delta: {}, finish_reason: 'tool_calls' },
    ]);
  }));
  const runtime = controlledSdkModel({ client: db.client, identity: actor, requestId, classification: 'internal', control, signal,
    complexity: { mode: 'slow', reasoningEffort }, checkAuthority: async () => undefined });
  const execute = vi.fn(async () => '结果');
  const response = streamText({
    model: runtime.model, providerOptions: runtime.providerOptions, maxOutputTokens: runtime.maxOutputTokens, maxRetries: 0,
    tools: { lookup: tool({ inputSchema: z.strictObject({ scope: z.string() }), execute }) },
    prompt: '对比两个片区', stopWhen: isStepCount(3),
    onStepEnd: async ({ usage }) => {
      await runtime.settle({ inputTokens: usage.inputTokens!, outputTokens: usage.outputTokens! });
    },
  });
  expect(await response.text).toBe('结果');
  expect(execute).toHaveBeenCalledOnce();
  expect(bodies).toHaveLength(3);
  expect(bodies.map(body => [body.thinking, body.reasoning_effort])).toEqual(Array(3).fill([{ type: 'enabled' }, reasoningEffort]));
  expect(bodies.map(body => body.max_tokens)).toEqual([8192, 8192, 8192]);
  expect(bodies[2].messages.filter(message => message.tool_calls).map(message => message.reasoning_content))
    .toEqual(['provider-private-1', 'provider-private-2']);
  expect(runtime.maxOutputTokens).toBe(8192);
  expect(runtime.timeout).toBe(35_000);
  expect(db.calls.filter(call => call.name === 'ai_model_budget' && call.args.p_action === 'reserve')).toHaveLength(3);
});

it('keeps smaller deployment caps and rejects slow mode before fetch when its reservation cannot fit', async () => {
  const { client } = fixture(), actor = identity();
  const control = await readModelControl(client, actor, signal);
  const args = { client, identity: actor, requestId, control, signal, classification: 'internal' as const,
    complexity: { mode: 'slow', reasoningEffort: 'low' } as const, checkAuthority: async () => undefined };
  const fetchProvider = vi.fn();
  vi.stubGlobal('fetch', fetchProvider);
  vi.stubEnv('AI_AGENT_MAX_OUTPUT_TOKENS', '3000');
  vi.stubEnv('AI_AGENT_PROVIDER_TIMEOUT_MS', '21000');
  expect(controlledSdkModel(args)).toMatchObject({ maxOutputTokens: 3000, timeout: 21000 });
  vi.stubEnv('AI_AGENT_MAX_ESTIMATED_USD', '0.001');
  expect(() => controlledSdkModel(args)).toThrow(expect.objectContaining({ code: 'BUDGET_EXCEEDED' }));
  expect(fetchProvider).not.toHaveBeenCalled();
});

it('does not construct a model for restricted data or non-whitelisted OpenAI actors', async () => {
  const { client } = fixture();
  const actor = identity();
  const control = await readModelControl(client, actor, signal);
  const args = { client, identity: actor, requestId, control, signal, checkAuthority: async () => undefined };
  expect(() => controlledSdkModel({ ...args, classification: 'restricted' })).toThrow(expect.objectContaining({ code: 'POLICY_DENIED' }));
  vi.stubEnv('V2_MODEL_ROLE_CHAT_AGENT', 'openai');
  vi.stubEnv('AI_OPENAI_ENABLED', 'true');
  vi.stubEnv('AI_OPENAI_ACTOR_IDS', '');
  expect(() => controlledSdkModel({ ...args, classification: 'internal' })).toThrow(expect.objectContaining({ code: 'POLICY_DENIED' }));
});

it('admits ten sequential model steps and rejects the eleventh with the default attempt limit', async () => {
  const db = fixture();
  const actor = identity();
  const control = await readModelControl(db.client, actor, signal);
  const fetchProvider = vi.fn(() => modelResponse());
  vi.stubGlobal('fetch', fetchProvider);
  const runtime = controlledSdkModel({ client: db.client, identity: actor, requestId, classification: 'internal', control, signal,
    checkAuthority: async () => undefined });
  expect(runtime.maxTools).toBe(24);
  const step = () => streamText({ model: runtime.model, prompt: '继续查询', maxRetries: 0, maxOutputTokens: 256 });
  for (let attempt = 0; attempt < 10; attempt++) {
    expect(await step().text).toBe('结果');
    await runtime.settle({ inputTokens: 20, outputTokens: 2 });
  }
  const parts = await Array.fromAsync(step().fullStream);
  const failure = parts.find(part => part.type === 'error');
  expect(failure?.type === 'error' && errorDetails(failure.error).error.code).toBe('BUDGET_EXCEEDED');
  expect(fetchProvider).toHaveBeenCalledTimes(10);
  expect(db.calls.filter(call => call.args.p_action === 'reserve').at(-1)?.args.p_input).toMatchObject({ attempt: 10 });
});

it('counts CJK code points and rounds the remaining UTF-8 bytes once', () => {
  const cjk = '北京𠀀かなカナ한글ㄅ';
  const other = '{"query":"，🙂ABC"}';
  expect(estimateRequestTokens(cjk + other)).toBe(10 + Math.ceil(Buffer.byteLength(other, 'utf8') / 3) + 256);
});

it('admits four cumulative steps with a large Chinese prompt and a JSON tool schema', async () => {
  const db = fixture();
  const actor = identity();
  const control = await readModelControl(db.client, actor, signal);
  const bodies: string[] = [];
  vi.stubGlobal('fetch', vi.fn(async (_url, init: RequestInit) => {
    bodies.push(String(init.body));
    return modelResponse();
  }));
  const runtime = controlledSdkModel({ client: db.client, identity: actor, requestId, classification: 'internal', control, signal,
    checkAuthority: async () => undefined });
  const tools = { research: tool({ inputSchema: z.object({ query: z.string().describe('Beijing market research '.repeat(100)) }) }) };
  const prompt = '北京市写字楼选址调研分析'.repeat(1000);
  const settledTokens = 14_000;
  for (let step = 0; step < 4; step++) {
    const result = streamText({ model: runtime.model, prompt, tools, maxRetries: 0, maxOutputTokens: runtime.maxOutputTokens });
    expect(await result.text).toBe('结果');
    await runtime.settle({ inputTokens: settledTokens - 2, outputTokens: 2 });
  }
  expect(bodies).toHaveLength(4);
  expect(JSON.parse(bodies[2]).tools).toHaveLength(1);
  expect(Buffer.byteLength(bodies[2]) + 256 + runtime.maxOutputTokens + 2 * settledTokens).toBeGreaterThan(60_000);
  expect(db.calls.filter(call => call.args.p_action === 'settle')).toHaveLength(4);
});

it('allows complex multi-step synthesis beyond a single-request 60k token cap while enforcing per-request and task ceilings', async () => {
  const db = fixture();
  const actor = identity();
  const control = await readModelControl(db.client, actor, signal);
  const fetchProvider = vi.fn(() => modelResponse());
  vi.stubGlobal('fetch', fetchProvider);
  const runtime = controlledSdkModel({ client: db.client, identity: actor, requestId, classification: 'internal', control, signal,
    checkAuthority: async () => undefined });
  for (let step = 0; step < 6; step++) {
    const result = streamText({ model: runtime.model, prompt: '望京选址综合分析'.repeat(200), maxRetries: 0, maxOutputTokens: runtime.maxOutputTokens });
    expect(await result.text).toBe('结果');
    await runtime.settle({ inputTokens: 15_000, outputTokens: 500 });
  }
  expect(fetchProvider).toHaveBeenCalledTimes(6);
  // Cumulative 93,000 > single-request 60,000 succeeded; now exceed the 240,000 task cap on step 7.
  await runtime.settle();
  const large = streamText({ model: runtime.model, prompt: '继续分析', maxRetries: 0, maxOutputTokens: runtime.maxOutputTokens });
  expect(await large.text).toBe('结果');
  await runtime.settle({ inputTokens: 150_000, outputTokens: 0 });
  const blocked = await Array.fromAsync(streamText({ model: runtime.model, prompt: '超限步骤', maxRetries: 0, maxOutputTokens: runtime.maxOutputTokens }).fullStream);
  const failure = blocked.find(part => part.type === 'error');
  expect(failure?.type === 'error' && errorDetails(failure.error).error.code).toBe('BUDGET_EXCEEDED');
});

it('blocks the paid SDK fetch when the actual request exceeds the cumulative budget', async () => {
  const db = fixture();
  vi.stubEnv('AI_AGENT_MAX_TOKENS', '1000');
  vi.stubEnv('AI_AGENT_MAX_OUTPUT_TOKENS', '256');
  const actor = identity();
  const control = await readModelControl(db.client, actor, signal);
  const fetchProvider = vi.fn();
  vi.stubGlobal('fetch', fetchProvider);
  const runtime = controlledSdkModel({ client: db.client, identity: actor, classification: 'internal', requestId, control, signal,
    checkAuthority: async () => undefined });
  const result = streamText({ model: runtime.model, prompt: '测'.repeat(1500), maxRetries: 0, maxOutputTokens: runtime.maxOutputTokens });
  const parts = [];
  for await (const part of result.fullStream) parts.push(part);
  const failure = parts.find(part => part.type === 'error');
  expect(failure?.type === 'error' && errorDetails(failure.error).error.code).toBe('BUDGET_EXCEEDED');
  expect(fetchProvider).not.toHaveBeenCalled();
  expect(db.calls.some(call => call.name === 'ai_model_budget')).toBe(false);
});
