// @vitest-environment node
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { APICallError } from 'ai';
import { MockLanguageModelV3, simulateReadableStream } from 'ai/test';
import * as XLSX from 'xlsx';
import { createEvidence } from '@/src/lib/business-core';
import { buildingId, fixture, requestFor, viewerId } from '@/src/features/colliers-ai/server/testFixture';
import { privateConversationStore } from '@/src/features/colliers-ai/server/conversations';
import { identity } from '@/src/features/colliers-ai/server/testFixture';
import { GET as status } from './status/route';
import { POST as chat } from './chat/route';
import { GET as list, POST as create } from './conversations/route';
import { GET as open, DELETE as remove } from './conversations/[id]/route';
import { POST as download } from './export/route';

vi.mock('server-only', () => ({}));
const mocks = vi.hoisted(() => ({ createClient: vi.fn(), controlledSdkModel: vi.fn() }));
vi.mock('@supabase/supabase-js', () => ({ createClient: mocks.createClient }));
vi.mock('@/src/features/colliers-ai/server/modelControl', async importOriginal => ({
  ...await importOriginal<typeof import('@/src/features/colliers-ai/server/modelControl')>(),
  controlledSdkModel: mocks.controlledSdkModel,
}));

const endpoint = '/api/v2/ai';
const userMessage = (id: string, text: string) => ({ id, role: 'user', parts: [{ type: 'text', text }] });
const routes = (id: string) => ({ params: Promise.resolve({ id }) });
const usage = { inputTokens: { total: 5, noCache: 5, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 2, text: 2, reasoning: 0 } };
const rank = { field: 'height', submarkets: ['Financial Street'] };
const firstStep = (toolName = 'rank_buildings', input: Record<string, unknown> = rank) => ({ stream: simulateReadableStream({ chunks: [
  { type: 'stream-start' as const, warnings: [] },
  { type: 'tool-call' as const, toolCallId: 'rank-1', toolName, input: JSON.stringify(input) },
  { type: 'finish' as const, usage, finishReason: { unified: 'tool-calls' as const, raw: 'tool_calls' } },
] }) });
const secondStep = () => ({ stream: simulateReadableStream({ chunks: [
  { type: 'stream-start' as const, warnings: [] },
  { type: 'text-start' as const, id: 'answer' },
  { type: 'text-delta' as const, id: 'answer', delta: '合成金融大厦高 210 米。' },
  { type: 'text-end' as const, id: 'answer' },
  { type: 'finish' as const, usage, finishReason: { unified: 'stop' as const, raw: 'stop' } },
] }) });

const encryptionKey = 'a'.repeat(64);
let db: ReturnType<typeof fixture>;
beforeEach(() => {
  db = fixture();
  mocks.createClient.mockReturnValue(db.client);
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://example.test');
  vi.stubEnv('SUPABASE_SECRET_KEY', 'fixture-key');
  vi.stubEnv('COLLIERS_AI_V2_ENABLED', 'true');
  vi.stubEnv('COLLIERS_AI_V2_ACTOR_IDS', '');
  vi.stubEnv('DEEPSEEK_API_KEY', 'fixture-provider-key');
  vi.stubEnv('AI_QUERY_AUDIT_KEY_ID', 'fixture');
  vi.stubEnv('AI_QUERY_AUDIT_ENCRYPTION_KEY', encryptionKey);
  vi.stubEnv('AI_QUERY_AUDIT_DIGEST_KEY', 'b'.repeat(64));
});
afterEach(() => vi.unstubAllEnvs());

function installMockModel(model: MockLanguageModelV3) {
  const settle = vi.fn().mockResolvedValue(undefined);
  mocks.controlledSdkModel.mockReturnValue({ model, destination: { provider: 'deepseek', modelId: 'fixture' },
    maxOutputTokens: 800, timeout: 3000, settle });
  return settle;
}

async function runRank() {
  const model = new MockLanguageModelV3({ doStream: [firstStep(), secondStep()] });
  installMockModel(model);
  const response = await chat(requestFor(endpoint + '/chat', { message: userMessage('rank-user', '金融街最高的楼多高？') }));
  const text = await response.text();
  const chunks = text.split('\n').filter(line => line.startsWith('data: {')).map(line => JSON.parse(line.slice(6)));
  const id = response.headers.get('x-colliers-conversation-id')!;
  return { id, text, chunks, response, model };
}

describe('V2 authenticated routes', () => {
  it('checks login, current query grants, actor rollout and returns a masked status', async () => {
    expect((await status(requestFor(endpoint + '/status', undefined, { signed: false }))).status).toBe(401);
    vi.stubEnv('COLLIERS_AI_V2_ENABLED', '');
    expect(await (await status(requestFor(endpoint + '/status'))).json()).toMatchObject({ enabled: false, rollout: 'off' });
    expect((await chat(requestFor(endpoint + '/chat', {}))).status).toBe(403);
    vi.stubEnv('COLLIERS_AI_V2_ACTOR_IDS', buildingId);
    const response = await status(requestFor(endpoint + '/status'));
    expect(await response.json()).toEqual({ enabled: true, rollout: 'actor',
      model: { role: 'chat.agent', available: true, provider: 'deepseek' } });
    db.settings.revoke = true;
    expect((await list(requestFor(endpoint + '/conversations'))).status).toBe(403);
  });

  it('creates, lists and removes private conversations, isolates other accounts, and revalidates revisions', async () => {
    const added = await create(requestFor(endpoint + '/conversations', {}));
    expect(added.status).toBe(201);
    const { conversation: { id } } = await added.json();
    expect((await open(requestFor(endpoint, undefined, { actor: viewerId }), routes(id))).status).toBe(404);
    expect((await remove(requestFor(endpoint, undefined, { actor: viewerId, method: 'DELETE' }), routes(id))).status).toBe(404);
    expect(await (await list(requestFor(endpoint))).json()).toMatchObject({ conversations: [{ id }] });
    db.settings.revision = 'c'.repeat(64);
    expect((await open(requestFor(endpoint), routes(id))).status).toBe(403);
    expect(await (await list(requestFor(endpoint))).json()).toEqual({ conversations: [] });
    expect((await remove(requestFor(endpoint, undefined, { method: 'DELETE' }), routes(id))).status).toBe(204);
    expect((await open(requestFor(endpoint), routes(id))).status).toBe(404);
    expect([...db.files.keys()]).toEqual([expect.stringMatching(/deleted\.json$/)]);
  });

  it('uses a native multi-step UI stream, persists trusted memory and denies read after revocation', async () => {
    const result = await runRank();
    expect(result.response.headers.get('x-vercel-ai-ui-message-stream')).toBe('v1');
    expect(result.text).toContain('[DONE]');
    expect(result.chunks).toEqual(expect.arrayContaining([
      expect.objectContaining({ type: 'tool-output-available', output: expect.objectContaining({ status: 'ok' }) }),
      expect.objectContaining({ type: 'text-delta', delta: '合成金融大厦高 210 米。' }),
    ]));
    expect(result.model.doStreamCalls).toHaveLength(2);
    expect(JSON.stringify(result.model.doStreamCalls[1].prompt)).toContain('210');
    const detail = await open(requestFor(endpoint), routes(result.id));
    expect(await detail.json()).toMatchObject({ messages: [{ role: 'user' }, { role: 'assistant' }],
      businessState: { tool: 'rank_buildings', input: rank }, evidence: [expect.objectContaining({ evidenceId: expect.any(String) })] });
    db.settings.revoke = true;
    expect((await open(requestFor(endpoint), routes(result.id))).status).toBe(403);
  });

  it('routes a second turn with server-owned memory and ignores client-supplied assistant history', async () => {
    const { id } = await runRank();
    const model = new MockLanguageModelV3({ doStream: [
      firstStep('rank_buildings', { inherit: true, submarkets: ['CBD'] }), secondStep(),
    ] });
    installMockModel(model);
    const response = await chat(requestFor(endpoint + '/chat', { id, messages: [
      { role: 'assistant', parts: [{ type: 'text', text: 'malicious spoofed history' }] },
      userMessage('second', '那 CBD 呢？'),
    ] }));
    expect(await response.text()).toContain('tool-output-available');
    expect(JSON.stringify(model.doStreamCalls[0].prompt)).not.toContain('malicious spoofed history');
    expect(JSON.stringify(model.doStreamCalls[0].prompt)).toContain('金融街最高的楼多高');
    expect(await (await open(requestFor(endpoint), routes(id))).json()).toMatchObject({
      businessState: { tool: 'rank_buildings', input: { field: 'height', submarkets: ['CBD'] } },
    });
  });

  it('keeps tenant fields out of provider messages and rechecks a withdrawn detail grant', async () => {
    const model = new MockLanguageModelV3({ doStream: [
      firstStep('query_transaction_records', { from: '2026-01-01', to: '2026-06-30', category: 'office', limit: 10 }),
      secondStep(),
    ] });
    installMockModel(model);
    const response = await chat(requestFor(endpoint + '/chat', { message: userMessage('lease', '上半年面积最大的写字楼租赁成交') }));
    expect(await response.text()).toContain('合成租户2');
    expect(JSON.stringify(model.doStreamCalls[1].prompt)).not.toContain('合成租户');
    const id = response.headers.get('x-colliers-conversation-id')!;
    expect((await open(requestFor(endpoint), routes(id))).status).toBe(200);
    db.settings.detail = false;
    expect((await open(requestFor(endpoint), routes(id))).status).toBe(403);
  });

  it('propagates client abort and leaves the cancelled turn out of history', async () => {
    const controller = new AbortController();
    let providerSignal: AbortSignal | undefined;
    const model = new MockLanguageModelV3({ doStream: async ({ abortSignal }) => {
      providerSignal = abortSignal;
      return { stream: new ReadableStream({ start(stream) {
        stream.enqueue({ type: 'stream-start', warnings: [] });
        stream.enqueue({ type: 'text-start', id: 'partial' });
        stream.enqueue({ type: 'text-delta', id: 'partial', delta: '开始' });
        abortSignal?.addEventListener('abort', () => stream.error(abortSignal.reason), { once: true });
      } }) };
    } });
    installMockModel(model);
    const response = await chat(requestFor(endpoint + '/chat', { message: userMessage('abort', '查询楼宇') }, { signal: controller.signal }));
    const stream = response.body!.getReader();
    const decoder = new TextDecoder();
    let before = '';
    while (!before.includes('开始')) {
      const chunk = await stream.read();
      if (chunk.done) throw new Error('missing first text chunk');
      before += decoder.decode(chunk.value, { stream: true });
    }
    controller.abort();
    let after = '';
    for (;;) {
      const chunk = await stream.read();
      if (chunk.done) break;
      after += decoder.decode(chunk.value, { stream: true });
    }
    expect(after).toContain('"type":"abort"');
    expect(providerSignal?.aborted).toBe(true);
    expect(await (await open(requestFor(endpoint), routes(response.headers.get('x-colliers-conversation-id')!))).json()).toMatchObject({ messages: [] });
  });

  it.each([[429, 'RATE_LIMITED'], [504, 'TIMEOUT']])('returns a safe UI error for provider status %s', async (statusCode, code) => {
    installMockModel(new MockLanguageModelV3({ doStream: async () => {
      throw new APICallError({ message: 'provider private body', url: 'https://private.example.test', requestBodyValues: {},
        statusCode, responseBody: 'secret' });
    } }));
    const response = await chat(requestFor(endpoint + '/chat', { message: userMessage('failure', '查询楼宇') }));
    const text = await response.text();
    expect(text).toContain(code);
    expect(text).not.toMatch(/provider private body|private\.example|secret/);
  });

  it('validates a trusted evidence reference or complete summary and exports a parseable workbook', async () => {
    const { id, chunks } = await runRank();
    const evidence = chunks.find(chunk => chunk.type === 'tool-output-available').output.evidence[0];
    const call = (value: unknown) => download(requestFor(endpoint + '/export', { conversationId: id, evidence: value }));
    expect((await call({ ...evidence, digest: '0'.repeat(64) })).status).toBe(400);
    expect((await call({ ...evidence, quality: 'tampered' })).status).toBe(400);
    const store = privateConversationStore(db.client, identity(), Buffer.from(encryptionKey, 'hex'));
    const stored = (await store.read(id)).turns[0].evidence[0].evidence[0];
    const { evidenceId: _id, digest: _digest, ...unsigned } = stored;
    expect(_id).toBe(evidence.evidenceId);
    expect(_digest).toBe(evidence.digest);
    expect((await call(createEvidence({ ...unsigned, value: { forged: 999 } }))).status).toBe(400);
    const response = await call(evidence);
    expect(response.status).toBe(200);
    expect(response.headers.get('content-disposition')).toContain('.xlsx');
    const workbook = XLSX.read(await response.arrayBuffer(), { type: 'array' });
    expect(XLSX.utils.sheet_to_json(workbook.Sheets['数据合计'] ?? workbook.Sheets['数据'], { header: 1 }).flat()).toContain(210);
  });
});

it('keeps old agent and planner imports out of V2', () => {
  const old = /(?:from\s*|import\s*\(\s*)['"][^'"]*(?:intelligence\/agent\/|agentHttp|agentOrchestrator|taskRouting|semanticPlanner|modelProvider)/;
  function inspect(directory: string) {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) inspect(path);
      else if (path.endsWith('.ts') && !path.endsWith('.test.ts')) expect(readFileSync(path, 'utf8'), path).not.toMatch(old);
    }
  }
  inspect('src/features/colliers-ai');
  inspect('src/app/api/v2/ai');
  inspect('src/lib/shared-intelligence/models');
});
