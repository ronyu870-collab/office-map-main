// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { isStepCount, streamText, tool } from 'ai';
import { z } from 'zod';
import type { RegisteredModel } from '@/src/lib/intelligence/control/config';
import { routeComplexity } from './complexityRouter.mjs';
import { errorDetails } from './errors';
import { briefImageModelAvailable, controlledSdkModel, estimateRequestTokens, readModelControl } from './modelControl';
import { permissionFixture } from '@/src/lib/permissions/testing';
import { fixture, identity, sessionId } from './testFixture';

vi.mock('server-only', () => ({}));

const requestId = sessionId;
const signal = new AbortController().signal;
beforeEach(() => {
  vi.stubEnv('DEEPSEEK_API_KEY', 'test-provider-token');
  vi.stubEnv('DEEPSEEK_API_BASE_URL', undefined);
  vi.stubEnv('DEEPSEEK_CHAT_MODEL', 'deepseek-flash');
  vi.stubEnv('DEEPSEEK_CHAT_MODEL_PROFESSIONAL', undefined);
  vi.stubEnv('DEEPSEEK_CHAT_MODEL_DEEP', undefined);
  vi.stubEnv('DEEPSEEK_VISION_ATTESTED', undefined);
  vi.stubEnv('V2_MODEL_ROLE_CHAT_AGENT', 'deepseek');
  vi.stubEnv('AI_AGENT_MAX_TOKENS', '60000');
  vi.stubEnv('AI_AGENT_MAX_OUTPUT_TOKENS', undefined);
  vi.stubEnv('AI_AGENT_PROVIDER_TIMEOUT_MS', undefined);
  vi.stubEnv('AI_OPENAI_ENABLED', '');
  vi.stubGlobal('fetch', vi.fn(() => { throw Error('UNMOCKED_PROVIDER_REQUEST'); }));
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

it.each([undefined, 'pitch-writing'] as const)('reserves before the SDK fetch and settles reported usage for %s', async workload => {
  const db = fixture();
  const actor = identity();
  const control = await readModelControl(db.client, actor, signal);
  const fetchProvider = vi.fn(async (_url, init) => {
    const reservation = db.calls.find(call => call.name === (workload ? 'pitch_model_budget' : 'ai_model_budget') && call.args.p_action === 'reserve');
    expect(reservation?.args).toMatchObject({ p_actor: actor.actorId, p_request_id: requestId,
      p_input: { attempt: 1, provider: 'deepseek', reserveUsd: expect.any(Number) } });
    if (workload) expect(reservation?.args.p_input).toMatchObject({ permissionRevision: 'pitch-permission' });
    expect(JSON.parse(init.body).thinking).toEqual({ type: 'disabled' });
    return modelResponse();
  });
  vi.stubGlobal('fetch', fetchProvider);
  const checkAuthority = vi.fn().mockResolvedValue(undefined);
  const runtime = controlledSdkModel({ client: db.client, identity: actor, requestId, classification: 'internal', control, signal, checkAuthority,
    workload, pitchPermissionRevision: workload && 'pitch-permission' });
  expect(runtime.timeout).toBe(90_000);
  const result = streamText({ model: runtime.model, prompt: '合成查询', maxRetries: 0, maxOutputTokens: runtime.maxOutputTokens });
  expect(await result.text).toBe('结果');
  await runtime.settle({ inputTokens: 20, outputTokens: 2 });
  expect(checkAuthority).toHaveBeenCalledOnce();
  expect(fetchProvider).toHaveBeenCalledOnce();
  expect(db.calls.find(call => call.args.p_action === 'settle')?.args).toMatchObject({
    p_input: { attempt: 1, usageStatus: 'provider_reported' },
  });
});

it.each([undefined, 'pitch-writing'] as const)('checks the environment again immediately before the SDK fetch for %s', async workload => {
  const db = fixture(), actor = identity();
  const control = await readModelControl(db.client, actor, signal);
  const fetchProvider = vi.fn();
  vi.stubGlobal('fetch', fetchProvider);
  const runtime = controlledSdkModel({ client: db.client, identity: actor, requestId, classification: 'internal', control, signal,
    workload, pitchPermissionRevision: workload && 'pitch-permission', checkAuthority: async () => {},
    checkKnowledgeDisclosure: async () => { vi.stubEnv('COLLIERS_AI_V2_PAUSED', '1'); } });
  const result = streamText({ model: runtime.model, prompt: '合成查询', maxRetries: 0, maxOutputTokens: runtime.maxOutputTokens });
  const parts = await Array.fromAsync(result.fullStream);
  expect(parts.some(part => part.type === 'error')).toBe(true);
  expect(fetchProvider).not.toHaveBeenCalled();
  await runtime.settle();
  expect(runtime.estimatedUsd()).toBe(0);
  expect(db.calls.find(call => call.args.p_action === 'settle')?.args.p_input)
    .toMatchObject({ usageStatus: 'not_sent', estimateUsd: 0 });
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
  expect(bodies.map(body => body.max_tokens)).toEqual([16384, 16384, 16384]);
  expect(bodies[2].messages.filter(message => message.tool_calls).map(message => message.reasoning_content))
    .toEqual(['provider-private-1', 'provider-private-2']);
  expect(runtime.maxOutputTokens).toBe(16384);
  expect(runtime.timeout).toBe(90_000);
  expect(db.calls.filter(call => call.name === 'ai_model_budget' && call.args.p_action === 'reserve')).toHaveLength(3);
});

function publishModels(db: ReturnType<typeof fixture>, proOverride: Partial<RegisteredModel> = {}) {
  const flash: RegisteredModel = { id: 'approved-flash', provider: 'deepseek', model: 'deepseek-flash', name: 'Flash',
    enabled: true, verification: 'verified', verifiedAt: '2026-12-07T00:00:00Z', vision: true, tools: true, structured: true, streaming: true,
    reasoning: true, continuation: true, contextLimit: null, outputLimit: 8192, inputRate: .3, cachedInputRate: null,
    outputRate: 1.2, currency: 'USD', priceSource: 'fixture', priceDate: null };
  const pro = { ...flash, id: 'approved-pro', model: 'deepseek-v4-pro', name: 'Pro', ...proOverride };
  const limits = { tokens: 20000, usd: .1, outputTokens: 4096, timeoutMs: 32_000, attempts: 4, tools: 4 };
  const normal = { model: flash.id, fallback: null, limits };
  Object.assign(db.control, { version: sessionId, models: [flash, pro], config: { protocol: 'ai-control-config/1',
    modes: { quick: normal, professional: normal, deep: { ...normal, model: pro.id, limits: { ...limits, usd: .20 } } },
    purposes: { semantic_intent: null, synthesis: null },
    budget: { kind: 'hard', dailyUsd: 1, monthlyUsd: 5, testDailyUsd: 0, warningPercent: [80] }, disabledTools: [] } });
}

it.each([
  ['环境启用', false, 'environment-deepseek-deepseek-v4-pro'],
  ['控制中心批准', true, 'approved-pro'],
] as const)('%s 时只给深度任务用 Pro，并用峰时费率预留结算', async (_scenario, published, registrationId) => {
  const db = fixture(), actor = identity();
  vi.stubEnv('DEEPSEEK_CHAT_MODEL_DEEP', 'deepseek-v4-pro');
  if (published) publishModels(db);
  const control = await readModelControl(db.client, actor, signal);
  const args = { client: db.client, identity: actor, requestId, control, signal, classification: 'internal' as const,
    checkAuthority: async () => undefined };
  const fetchProvider = vi.fn<typeof fetch>(async () => modelResponse());
  vi.stubGlobal('fetch', fetchProvider);
  const runtime = controlledSdkModel({ ...args, complexity: routeComplexity('写一份企业选址提案') });
  expect(runtime.destination).toMatchObject({ modelId: 'deepseek-v4-pro', registrationId,
    rates: { inputUsdPerMillion: 1.32, outputUsdPerMillion: 3.96 } });
  if (published) expect(runtime.destination.limits.maxTaskUsd).toBe(.2);
  const response = streamText({ model: runtime.model, providerOptions: runtime.providerOptions,
    prompt: '分析选址取舍', maxOutputTokens: runtime.maxOutputTokens, maxRetries: 0 });
  expect(await response.text).toBe('结果');
  const body = String(fetchProvider.mock.calls[0][1]?.body);
  expect(JSON.parse(body)).toMatchObject({ model: 'deepseek-v4-pro', thinking: { type: 'enabled' }, reasoning_effort: 'high' });
  expect(db.calls.find(call => call.args.p_action === 'reserve')?.args.p_input).toMatchObject({ modelId: registrationId,
    reserveUsd: (estimateRequestTokens(body) * 1.32 + runtime.maxOutputTokens * 3.96) / 1e6 });
  await runtime.settle({ inputTokens: 20, outputTokens: 2 });
  expect(db.calls.find(call => call.args.p_action === 'settle')?.args.p_input).toMatchObject({ estimateUsd: (20 * 1.32 + 2 * 3.96) / 1e6 });
  expect(controlledSdkModel({ ...args, complexity: routeComplexity('对比两楼的租金') }).destination.modelId).toBe('deepseek-v4-pro');
  for (const [query, options] of [['你好', undefined], ['金融街中心净高是多少', undefined]] as const) {
    const ordinary = controlledSdkModel({ ...args, complexity: routeComplexity(query) });
    expect(ordinary.destination.modelId).toBe('deepseek-flash');
    expect(ordinary.providerOptions).toEqual(options);
  }
});

it.each(['unconfigured', 'unverified', 'disabled'])('falls back to low-thinking Flash when Pro is %s', async availability => {
  const db = fixture(), actor = identity();
  if (availability === 'unconfigured') {
    vi.stubEnv('DEEPSEEK_CHAT_MODEL_DEEP', 'deepseek-flash');
  } else {
    vi.stubEnv('DEEPSEEK_CHAT_MODEL_DEEP', 'deepseek-v4-pro');
    publishModels(db, availability === 'unverified' ? { verification: 'unverified' } : {});
    if (availability === 'disabled') Object.assign(db.control, { disabledModels: ['approved-pro'] });
  }
  const control = await readModelControl(db.client, actor, signal);
  const runtime = controlledSdkModel({ client: db.client, identity: actor, requestId, control, signal, classification: 'internal',
    checkAuthority: async () => undefined, complexity: routeComplexity('重写提案里的招商策略') });
  expect(runtime.destination).toMatchObject({ modelId: 'deepseek-flash', rates: { inputUsdPerMillion: .3, outputUsdPerMillion: 1.2 } });
  const fetchProvider = vi.fn<typeof fetch>(async () => modelResponse());
  vi.stubGlobal('fetch', fetchProvider);
  expect(await streamText({ model: runtime.model, providerOptions: runtime.providerOptions, prompt: '重写策略',
    maxOutputTokens: runtime.maxOutputTokens, maxRetries: 0 }).text).toBe('结果');
  expect(JSON.parse(String(fetchProvider.mock.calls[0][1]?.body))).toMatchObject({ model: 'deepseek-flash',
    thinking: { type: 'enabled' }, reasoning_effort: 'low' });
  await runtime.settle({ inputTokens: 20, outputTokens: 2 });
});

it('uses the approved OpenAI professional model for deep pitch writing with no DeepSeek fallback', async () => {
  const db = fixture(), actor = identity();
  vi.stubEnv('AI_OPENAI_ENABLED', 'true');

  vi.stubEnv('OPENAI_API_KEY', 'test-openai-token');
  vi.stubEnv('DEEPSEEK_API_KEY', undefined);
  publishModels(db);
  const { config, models } = await readModelControl(db.client, actor, signal);
  const professional = { ...models![0], id: 'approved-openai', provider: 'openai', model: 'gpt-4.1', name: 'GPT-4.1' };
  const mode = { ...config!.modes.professional, model: professional.id };
  Object.assign(db.control, { models: [professional], config: { ...config,
    modes: { quick: mode, deep: mode, professional: mode } } });
  const control = await readModelControl(db.client, actor, signal);
  const fetchProvider = vi.fn<typeof fetch>(async () => modelResponse());
  vi.stubGlobal('fetch', fetchProvider);
  const runtime = controlledSdkModel({ client: db.client, identity: actor, requestId, control, signal, classification: 'internal',
    checkAuthority: async () => undefined, workload: 'pitch-writing', pitchPermissionRevision: 'pitch-permission',
    complexity: { mode: 'deep', reasoningEffort: 'high' } });
  expect(runtime.destination).toMatchObject({ provider: 'openai', modelId: professional.model, registrationId: professional.id });
  expect(await streamText({ model: runtime.model, prompt: '整理公开项目进度', maxRetries: 0,
    maxOutputTokens: runtime.maxOutputTokens }).text).toBe('结果');
  expect(fetchProvider).toHaveBeenCalledOnce();
  expect(JSON.parse(String(fetchProvider.mock.calls[0][1]?.body))).toMatchObject({ model: professional.model });
  expect(db.calls.find(call => call.name === 'pitch_model_budget' && call.args.p_action === 'reserve')?.args.p_input)
    .toMatchObject({ provider: 'openai', modelId: professional.id });
  await runtime.settle({ inputTokens: 20, outputTokens: 2 });
});

it('blocks a prepared Pro request when the control center disables it before admission', async () => {
  const db = fixture(), actor = identity();
  publishModels(db);
  const question = '请撰写一份企业搬迁选址提案，比较两栋候选楼宇的租赁总成本、交付条件和搬迁风险。';
  const control = await readModelControl(db.client, actor, signal);
  const runtime = controlledSdkModel({ client: db.client, identity: actor, requestId, control, signal, classification: 'internal',
    checkAuthority: async () => undefined, complexity: routeComplexity(question) });
  expect(runtime.destination.modelId).toBe('deepseek-v4-pro');
  Object.assign(db.control, { disabledModels: ['approved-pro'] });
  const parts = await Array.fromAsync(streamText({ model: runtime.model, providerOptions: runtime.providerOptions,
    prompt: question, maxOutputTokens: runtime.maxOutputTokens, maxRetries: 0 }).fullStream);
  const failure = parts.find(part => part.type === 'error');
  expect(failure?.type === 'error' && errorDetails(failure.error).error.code).toBe('POLICY_DENIED');
  expect(fetch).not.toHaveBeenCalled();
  expect(db.calls.some(call => call.name === 'ai_model_budget')).toBe(false);
});

it('honors explicit global Pro selection for all modes', async () => {
  vi.stubEnv('DEEPSEEK_CHAT_MODEL', 'deepseek-v4-pro');
  const db = fixture(), actor = identity();
  const control = await readModelControl(db.client, actor, signal);
  const args = { client: db.client, identity: actor, requestId, control, signal, classification: 'internal' as const,
    checkAuthority: async () => undefined };
  for (const query of ['你好', '两栋楼各自的租金', '写季度市场简报']) {
    expect(controlledSdkModel({ ...args, complexity: routeComplexity(query) }).destination.modelId).toBe('deepseek-v4-pro');
  }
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

it('does not construct a model for restricted data or a disabled OpenAI provider', async () => {
  const { client } = fixture();
  const actor = identity();
  const control = await readModelControl(client, actor, signal);
  const args = { client, identity: actor, requestId, control, signal, checkAuthority: async () => undefined };
  expect(() => controlledSdkModel({ ...args, classification: 'restricted' })).toThrow(expect.objectContaining({ code: 'POLICY_DENIED' }));
  vi.stubEnv('V2_MODEL_ROLE_CHAT_AGENT', 'openai');
  vi.stubEnv('AI_OPENAI_ENABLED', 'true');
  vi.stubEnv('AI_OPENAI_ENABLED', 'false');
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

it('charges a fixed budget for each image part while estimating text normally', () => {
  const makeBody = (url: string, text: string) => JSON.stringify({ messages: [{ role: 'user', content: [
    { type: 'text', text },
    { type: 'image_url', image_url: { url } },
    { type: 'image_url', image_url: { url } },
  ] }] });
  const image = 'data:image/png;base64,' + 'A'.repeat(4 * 1024 * 1024);
  expect(estimateRequestTokens(makeBody(image, '待核对'))).toBe(estimateRequestTokens(makeBody('', '待核对')) + 4000);
  expect(estimateRequestTokens(makeBody('', image))).toBeGreaterThan(1_000_000);
});

it('counts large padded images once without exempting malformed or non-image payloads', () => {
  const body = (url: string) => JSON.stringify({ messages: [{ content: [{ type: 'image_url', image_url: { url } }] }] });
  const bytes = 'A'.repeat(4 * 1024 * 1024 - 4);
  const image = 'data:image/webp;base64,' + bytes;
  const expected = estimateRequestTokens(body('')) + 2000;
  for (const tail of ['AA+/', 'AA+=', 'AA==']) expect(estimateRequestTokens(body(image + tail))).toBe(expected);
  for (const url of [image + 'A===', image + 'A=A=', image + 'AA$=', 'data:text/plain;base64,' + bytes]) {
    expect(estimateRequestTokens(body(url))).toBeGreaterThan(1_000_000);
  }
  expect(estimateRequestTokens(body('data:image/png;base64,=='))).toBeLessThan(2000);
});

it('pins vision to a live Flash registration with reasoning off and one attempt', async () => {
  const db = fixture(), actor = identity();
  publishModels(db);
  const control = await readModelControl(db.client, actor, signal);
  const args = { client: db.client, identity: actor, requestId, signal, classification: 'internal' as const,
    checkAuthority: async () => undefined, complexity: { mode: 'deep', reasoningEffort: 'high' } as const, visionOnly: true };
  const runtime = controlledSdkModel({ ...args, control });
  expect(runtime).toMatchObject({ destination: { role: 'vision.document', provider: 'deepseek', modelId: 'deepseek-flash',
    capabilities: { supportsVision: true } },
    maxOutputTokens: 1200, maxSteps: 1, providerOptions: undefined });

  const send = () => streamText({ model: runtime.model, prompt: '截图', maxOutputTokens: runtime.maxOutputTokens,
    providerOptions: runtime.providerOptions, maxRetries: 0 });
  const provider = vi.fn<typeof fetch>(async () => modelResponse());
  vi.stubGlobal('fetch', provider);
  expect(await send().text).toBe('结果');
  await runtime.settle({ inputTokens: 20, outputTokens: 2 });
  const parts = await Array.fromAsync(send().fullStream);
  const failure = parts.find(part => part.type === 'error');
  expect(failure?.type === 'error' && errorDetails(failure.error).error.code).toBe('BUDGET_EXCEEDED');
  expect(JSON.parse(String(provider.mock.calls[0][1]?.body))).toMatchObject({ model: 'deepseek-flash', thinking: { type: 'disabled' } });
  expect(provider).toHaveBeenCalledOnce();

  const v4 = { ...control.models![0], id: 'approved-v4-flash', model: 'deepseek-v4-flash' };
  expect(controlledSdkModel({ ...args, control: { ...control, models: [...control.models!, v4], disabledModels: ['approved-flash'] } })
    .destination.modelId).toBe('deepseek-v4-flash');
});

it('enables DeepSeek Pro for deep tasks and Flash vision by default even when global chat model is deepseek-flash', async () => {
  const db = fixture(), actor = identity();
  const control = await readModelControl(db.client, actor, signal);
  const args = { client: db.client, identity: actor, requestId, control, signal, classification: 'internal' as const,
    checkAuthority: async () => undefined };
  expect(controlledSdkModel({ ...args, complexity: routeComplexity('你好') }).destination.modelId).toBe('deepseek-flash');
  expect(controlledSdkModel({ ...args, complexity: routeComplexity('写一份企业选址提案') }).destination)
    .toMatchObject({ modelId: 'deepseek-v4-pro', rates: { inputUsdPerMillion: 1.32, outputUsdPerMillion: 3.96 } });
  expect(briefImageModelAvailable(control, actor.actorId)).toBe(true);
  expect(controlledSdkModel({ ...args, visionOnly: true }).destination)
    .toMatchObject({ role: 'vision.document', modelId: 'deepseek-flash', capabilities: { supportsVision: true } });
});

it('denies unconfigured, Pro-only, disabled and paused vision routes', async () => {
  const db = fixture(), actor = identity();
  const args = { client: db.client, identity: actor, requestId, signal, classification: 'internal' as const,
    checkAuthority: async () => undefined, visionOnly: true };
  vi.stubEnv('DEEPSEEK_VISION_ATTESTED', 'false');
  const legacy = await readModelControl(db.client, actor, signal);
  expect(() => controlledSdkModel({ ...args, control: legacy })).toThrow(expect.objectContaining({ code: 'SERVICE_UNAVAILABLE' }));
  vi.stubEnv('DEEPSEEK_VISION_ATTESTED', undefined);
  publishModels(db);
  const control = await readModelControl(db.client, actor, signal);
  const [flash, pro] = control.models!;
  expect(() => controlledSdkModel({ ...args, control: { ...control, models: [pro] } }))
    .toThrow(expect.objectContaining({ code: 'SERVICE_UNAVAILABLE' }));
  for (const change of [{ paused: true }, { disabledProviders: ['deepseek'] as const },
    { disabledModels: [flash.id] }, { disabledModels: [flash.model] }, { models: [{ ...flash, enabled: false }, pro] }]) {
    expect(() => controlledSdkModel({ ...args, control: { ...control, ...change,
      disabledProviders: change.disabledProviders ? [...change.disabledProviders] : [] } }))
      .toThrow(expect.objectContaining({ code: 'POLICY_DENIED' }));
  }
  expect(fetch).not.toHaveBeenCalled();
});

it('releases a Flash reservation acknowledged just as the request is cancelled', async () => {
  const db = fixture(), actor = identity();
  publishModels(db);
  const cancel = new AbortController();
  const control = await readModelControl(db.client, actor, cancel.signal);
  const rpc = vi.mocked(db.client.rpc);
  const original = rpc.getMockImplementation()!;
  rpc.mockImplementation((name, args, options) => {
    const response = original(name, args, options);
    if (name === 'ai_model_budget' && args?.p_action === 'reserve') cancel.abort();
    return response;
  });
  const runtime = controlledSdkModel({ client: db.client, identity: actor, requestId, control,
    signal: cancel.signal, classification: 'internal', checkAuthority: async () => undefined, visionOnly: true });
  await Array.fromAsync(streamText({ model: runtime.model, prompt: '截图', maxRetries: 0 }).fullStream);
  await runtime.settle();
  expect(db.calls.find(call => call.args.p_action === 'settle')?.args.p_input)
    .toEqual({ attempt: 1, usageStatus: 'not_sent', estimateUsd: 0 });
  expect(fetch).not.toHaveBeenCalled();
});

it('shares the published vision capability and registration gates between status and execution', async () => {
  const db = fixture(), actor = identity();
  publishModels(db);
  const control = await readModelControl(db.client, actor, signal);
  const [flash, pro] = control.models!;
  const args = { client: db.client, identity: actor, requestId, signal, classification: 'internal' as const,
    checkAuthority: async () => undefined, visionOnly: true };
  vi.stubEnv('DEEPSEEK_VISION_ATTESTED', 'true');
  for (const changes of [{ vision: undefined }, { vision: false }, { structured: false }, { verifiedAt: null },
    { verification: 'unverified' } as const]) {
    const blocked = { ...control, models: [{ ...flash, ...changes }, pro] };
    expect(briefImageModelAvailable(blocked, actor.actorId)).toBe(false);
    expect(() => controlledSdkModel({ ...args, control: blocked })).toThrow(expect.objectContaining({ code: 'SERVICE_UNAVAILABLE' }));
  }
  const noTools = { ...control, models: [{ ...flash, tools: false }, pro] };
  expect(briefImageModelAvailable(noTools, actor.actorId)).toBe(true);
  expect(controlledSdkModel({ ...args, control: noTools }).destination.capabilities).toMatchObject({ supportsVision: true, supportsTools: false });

  const openai = { ...flash, id: 'vision-other', provider: 'openai' as const, model: 'gpt-5-fixture' };
  const both = { ...noTools, models: [openai, ...noTools.models] };
  vi.stubEnv('OPENAI_API_KEY', 'fixture');
  vi.stubEnv('AI_OPENAI_ENABLED', 'true');

  expect(controlledSdkModel({ ...args, control: both }).destination.modelId).toBe(flash.model);
  expect(controlledSdkModel({ ...args, control: { ...both, disabledModels: [flash.id] } }).destination.modelId).toBe(openai.model);
  expect(fetch).not.toHaveBeenCalled();
});

it('enables environment Flash vision by default and honors explicit opt-out', async () => {
  const db = fixture(), actor = identity();
  const control = await readModelControl(db.client, actor, signal);
  const args = { client: db.client, identity: actor, requestId, signal, classification: 'internal' as const,
    checkAuthority: async () => undefined, visionOnly: true, control };
  vi.stubEnv('DEEPSEEK_CHAT_MODEL', 'deepseek-v4-flash');
  expect(briefImageModelAvailable(control, actor.actorId)).toBe(true);
  vi.stubEnv('DEEPSEEK_VISION_ATTESTED', 'false');
  expect(briefImageModelAvailable(control, actor.actorId)).toBe(false);
  expect(() => controlledSdkModel(args)).toThrow(expect.objectContaining({ code: 'SERVICE_UNAVAILABLE' }));
  vi.stubEnv('DEEPSEEK_VISION_ATTESTED', 'true');
  expect(briefImageModelAvailable(control, actor.actorId)).toBe(true);
  expect(controlledSdkModel(args)).toMatchObject({ destination: { role: 'vision.document', modelId: 'deepseek-v4-flash',
    capabilities: { supportsVision: true } }, maxSteps: 1, maxOutputTokens: 1200 });
  vi.stubEnv('DEEPSEEK_CHAT_MODEL', 'deepseek-v4-pro');
  expect(briefImageModelAvailable(control, actor.actorId)).toBe(false);
  vi.stubEnv('DEEPSEEK_CHAT_MODEL', 'deepseek-v4-flash');
  vi.stubEnv('DEEPSEEK_API_KEY', undefined);
  expect(briefImageModelAvailable(control, actor.actorId)).toBe(false);
});

it('uses the same minimum image and output budget in status and execution', async () => {
  const db = fixture(), actor = identity();
  publishModels(db);
  const control = await readModelControl(db.client, actor, signal);
  const config = control.config!;
  const professional = config.modes.professional;
  const withTokenLimit = (tokens: number) => ({ ...control, config: { ...config, modes: {
    ...config.modes, professional: { ...professional, limits: { ...professional.limits, tokens } },
  } } });
  const args = { client: db.client, identity: actor, requestId, signal, classification: 'internal' as const,
    checkAuthority: async () => undefined, visionOnly: true };
  for (const limit of [2000, 3711]) {
    const limited = withTokenLimit(limit);
    expect(briefImageModelAvailable(limited, actor.actorId)).toBe(false);
    expect(() => controlledSdkModel({ ...args, control: limited })).toThrow(expect.objectContaining({ code: 'BUDGET_EXCEEDED' }));
  }
  expect(briefImageModelAvailable(withTokenLimit(3712), actor.actorId)).toBe(true);
  expect(controlledSdkModel({ ...args, control: withTokenLimit(3712) }).maxOutputTokens).toBe(1200);
  vi.stubEnv('AI_AGENT_MAX_OUTPUT_TOKENS', '800');
  expect(briefImageModelAvailable(withTokenLimit(3312), actor.actorId)).toBe(true);
  expect(controlledSdkModel({ ...args, control: withTokenLimit(3312) }).maxOutputTokens).toBe(800);
  expect(fetch).not.toHaveBeenCalled();
});

it('checks the role, budget and emergency stop before creating an AI or PPT model', async () => {
  const { client } = fixture();
  const actor = identity();
  const control = await readModelControl(client, actor, signal);
  const args = { client, identity: actor, requestId, signal, classification: 'internal' as const, checkAuthority: async () => undefined };
  for (const workload of [undefined, 'pitch-writing'] as const) {
    for (const permission_context of [undefined, permissionFixture('viewer'), permissionFixture('editor'),
      { ...permissionFixture(), aiPaused: true }, { ...permissionFixture(), budgetExhausted: true }]) {
      expect(() => controlledSdkModel({ ...args, workload, control: { ...control, permission_context } })).toThrow();
    }
    expect(controlledSdkModel({ ...args, workload, control: { ...control, permission_context: permissionFixture('editor', true) } }).model).toBeDefined();
  }
});

it('grants deep chat the 110s deep deployment timeout and disables thinking cleanly when step overrides reasoningEffort to none', async () => {
  const db = fixture();
  const actor = identity();
  const control = await readModelControl(db.client, actor, signal);
  const bodies: Array<{ thinking: unknown; reasoning_effort?: string }> = [];
  vi.stubGlobal('fetch', vi.fn(async (_url, init: RequestInit) => {
    bodies.push(JSON.parse(String(init.body)));
    return modelResponse();
  }));
  const runtime = controlledSdkModel({
    client: db.client, identity: actor, requestId, classification: 'internal', control, signal,
    complexity: { mode: 'deep', reasoningEffort: 'high' }, checkAuthority: async () => undefined,
  });
  expect(runtime.timeout).toBe(110_000);
  const response = streamText({
    model: runtime.model,
    providerOptions: { deepseek: { reasoningEffort: 'none' } },
    maxOutputTokens: runtime.maxOutputTokens,
    maxRetries: 0,
    prompt: '快速分派工具',
  });
  expect(await response.text).toBe('结果');
  expect(bodies).toHaveLength(1);
  expect(bodies[0].thinking).toEqual({ type: 'disabled' });
  expect(bodies[0].reasoning_effort).toBeUndefined();
});

it('成交识别独立默认 Pro，禁用思考并发送原生 JSON，普通查询仍走快速档', async () => {
  const db = fixture(), actor = identity();
  vi.stubEnv('DEEPSEEK_CHAT_MODEL_PROFESSIONAL', undefined);
  const control = await readModelControl(db.client, actor, signal);
  const args = { client: db.client, identity: actor, requestId, control, signal, classification: 'internal' as const,
    checkAuthority: async () => undefined };
  const provider = vi.fn<typeof fetch>(async () => modelResponse());
  vi.stubGlobal('fetch', provider);
  const runtime = controlledSdkModel({ ...args, workload: 'lease-extraction', nativeJson: true });
  expect(runtime.timeout).toBeGreaterThanOrEqual(20000);
  expect(controlledSdkModel(args).destination.modelId).toBe('deepseek-flash');
  const response = streamText({ model: runtime.model, prompt: 'json', temperature: 0, maxRetries: 0 });
  await response.text;
  expect(JSON.parse(String(provider.mock.calls[0][1]?.body))).toMatchObject({
    model: 'deepseek-v4-pro', thinking: { type: 'disabled' }, response_format: { type: 'json_object' }, temperature: 0,
  });
  await runtime.settle({ inputTokens: 20, outputTokens: 2 });
});
