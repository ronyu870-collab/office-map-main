// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { fixture, requestFor } from '@/src/features/colliers-ai/server/testFixture';
import { POST } from './route';

const { create } = vi.hoisted(() => ({ create: vi.fn() }));
vi.mock('server-only', () => ({}));
vi.mock('@supabase/supabase-js', () => ({ createClient: create }));
const url = '/api/intelligence/pitch/v2/generate-slide';
const page = { index: 2, pageId: 'page3', title: '租金', source: '报价需要核实' };
const copy = { title: '核实报价', points: [{ heading: '租金', body: '先确认报价日期' }] };
let db: ReturnType<typeof fixture>;
const provider = vi.fn<typeof fetch>();
beforeEach(() => {
  db = fixture();
  create.mockReset().mockReturnValue(db.client);
  vi.stubGlobal('fetch', provider.mockReset());
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://test.invalid');
  vi.stubEnv('SUPABASE_SECRET_KEY', 'fixture');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', 'fixture-public');
  vi.stubEnv('AI_QUERY_AUDIT_KEY_ID', 'test-audit');
  vi.stubEnv('AI_QUERY_AUDIT_ENCRYPTION_KEY', 'c'.repeat(64));
  vi.stubEnv('AI_QUERY_AUDIT_DIGEST_KEY', 'd'.repeat(64));
  vi.stubEnv('DEEPSEEK_API_KEY', 'fixture');
  vi.stubEnv('DEEPSEEK_CHAT_MODEL', undefined);
  vi.stubEnv('DEEPSEEK_CHAT_MODEL_DEEP', undefined);
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

it('单页使用 Pro 原生 JSON，按次预占和结算，结果绑定服务端请求页', async () => {
  provider.mockResolvedValue(Response.json({ id: 'mock', model: 'fixture', created: 1,
    choices: [{ index: 0, message: { role: 'assistant', content: JSON.stringify(copy) }, finish_reason: 'stop' }],
    usage: { prompt_tokens: 30, completion_tokens: 20, total_tokens: 50 } }));
  const response = await POST(requestFor(url, page));
  expect(await response.json()).toEqual({ index: 2, pageId: 'page3', copy });
  expect(JSON.parse(String(provider.mock.calls[0][1]?.body))).toMatchObject({
    model: 'deepseek-v4-pro', response_format: { type: 'json_object' },
  });
  expect(db.calls.filter(call => call.name === 'pitch_model_budget').map(call => call.args.p_action)).toEqual(['reserve', 'settle']);
});
it('拒绝未登录、越界请求及模型急停', async () => {
  expect((await POST(requestFor(url, page, { signed: false }))).status).toBe(401);
  expect((await POST(requestFor(url, { ...page, index: 120 }))).status).toBe(400);
  db.control.paused = true;
  expect((await POST(requestFor(url, page))).status).toBe(403);
  db.control.paused = false;
  db.settings.pitchExternalAi = false;
  expect((await POST(requestFor(url, page))).status).toBe(429);
  expect(provider).not.toHaveBeenCalled();
});

it('单页校验失败只纠偏一次，失败原因可供画布重试', async () => {
  provider.mockImplementation(async () => Response.json({ id: 'mock', model: 'fixture', created: 1,
    choices: [{ index: 0, message: { role: 'assistant', content: '{"points":[]}' }, finish_reason: 'stop' }],
    usage: { prompt_tokens: 30, completion_tokens: 20, total_tokens: 50 } }));
  const response = await POST(requestFor(url, page));
  expect(await response.json()).toMatchObject({ pageId: page.pageId, index: page.index, generationStatus: 'failed',
    failureMessage: expect.stringMatching(/核对|重试/) });
  expect(provider).toHaveBeenCalledTimes(2);
  expect(db.calls.find(call => call.name === 'record_ai_trace_v1')?.args.p_run).toMatchObject({
    request_kind: 'ppt_generate', selected_model: 'deepseek-v4-pro', provider: 'deepseek', status: 'failed',
    slide_count: 1, failed_slide_count: 1, retry_count: 1, estimated_usd: expect.any(Number),
    retry_reasons: ['retry', 'failed'].map(event => ({ event, page_number: 3, page_id: 'page3', reason: 'schema_invalid' })),
  });
  expect(provider.mock.calls[1][1]?.body).not.toEqual(provider.mock.calls[0][1]?.body);
});

it('整份大纲仅生成当前页并返回可落盘的成稿，保留前后页语境', async () => {
  const slides = Array.from({ length: 12 }, (_, index) => ({ id: 'p' + index, title: '第' + (index + 1) + '页培训',
    purpose: '统一入职培训安排', kind: 'key-points', variant: 'anchor-split' }));
  const plan = { scenario: 'general-business', title: '新人培训', themeId: 'warm-atelier', language: 'zh',
    clientSummary: '明确签到安排', prompt: '入职培训由行政组核对签到表。', authoring: 'guided', pageCount: 12,
    assumptions: { areaSqm: 1, termMonths: 1, depositMonths: 0, fitOutPerSqm: 0 },
    slides, candidates: [], dataNotes: [], engineMode: 'structured' };
  provider.mockImplementation(async () => Response.json({ id: 'mock', model: 'fixture', created: 1,
    choices: [{ index: 0, message: { role: 'assistant', content: JSON.stringify({ pages: [{
      pageId: 'p6', points: [{ heading: '培训签到', body: '行政组核对签到表。' }],
    }] }) }, finish_reason: 'stop' }], usage: { prompt_tokens: 30, completion_tokens: 20, total_tokens: 50 } }));
  const response = await POST(requestFor(url, { plan, index: 6, pageId: 'p6', used: [] }));
  const output = await response.json();
  expect(response.status, JSON.stringify(output).slice(0, 180)).toBe(200);
  expect(output.slides).toMatchObject([{ id: 'p6', kind: 'key-points', points: [{ body: '行政组核对签到表。' }] }]);
  expect(provider).toHaveBeenCalledOnce();
  const data = JSON.parse(JSON.parse(String(provider.mock.calls[0][1]?.body)).messages.at(-1).content);
  expect(data.pages).toMatchObject([{ pageId: 'p6' }]);
  expect(JSON.stringify(data.storyline)).toContain('第6页培训');
  expect(JSON.stringify(data.storyline)).toContain('第8页培训');
});
