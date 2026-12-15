import { startAiTrace } from '../../intelligence/aiTrace';
// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { dataAuthority, fixture, identity } from '@/src/features/colliers-ai/server/testFixture';
import { decryptAuditContent } from '@/src/lib/intelligence/query/auditCrypto';
import { pitchBriefWriting, pitchEvidenceDirection, pitchExecutiveCriticWriting, pitchRefineWriting, pitchWriting } from '../http';
import { reviewPitchBeforeSend } from '../executive-critic';
import { extractPitchReference, pitchReferenceHints } from '../team-slides';

vi.mock('server-only', () => ({}));

beforeEach(() => {
  vi.stubEnv('AI_QUERY_AUDIT_KEY_ID', 'test-pitch');
  vi.stubEnv('AI_QUERY_AUDIT_ENCRYPTION_KEY', '1'.repeat(64));
  vi.stubEnv('AI_QUERY_AUDIT_DIGEST_KEY', '2'.repeat(64));
  vi.stubEnv('DEEPSEEK_API_KEY', 'test-provider-token');
  vi.stubEnv('V2_MODEL_ROLE_CHAT_AGENT', 'deepseek');
  vi.stubEnv('AI_AGENT_MAX_TOKENS', undefined);
  vi.stubEnv('AI_AGENT_MAX_ESTIMATED_USD', undefined);
  vi.stubEnv('AI_AGENT_MAX_OUTPUT_TOKENS', undefined);
  vi.stubEnv('AI_AGENT_PROVIDER_TIMEOUT_MS', undefined);
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

function setup() {
  const db = fixture();
  const response = vi.fn<() => Response>();
  const bodies: { messages: { content: string }[]; max_tokens: number; reasoning_effort: string; thinking: { type: string } }[] = [];
  const fetchProvider = vi.fn(async (_url, init: RequestInit) => {
    bodies.push(JSON.parse(String(init.body)));
    return response();
  });
  vi.stubGlobal('fetch', fetchProvider);
  return {
    db, response, bodies, fetchProvider,
    context: { client: db.client, actor: identity(), authority: dataAuthority,
      request: new Request('https://example.test/pitch'), ports: vi.fn() },
  };
}

function completion(text: string) {
  return () => Response.json({
    id: 'mock-completion', model: 'fixture', created: 1, object: 'chat.completion',
    choices: [{ index: 0, message: { role: 'assistant', content: text }, finish_reason: 'stop' }],
    usage: { prompt_tokens: 25, completion_tokens: 12, total_tokens: 37 },
  });
}

it.each(['outline', 'pages'] as const)('仅允许固定结构范例进入 %s 模型请求', async stage => {
  const { response, bodies, context } = setup();
  const scenario = 'general-business' as const;
  const reference = extractPitchReference({ kind: 'cover', variant: 'minimal-center', id: 'historical-page',
    title: '青屿资本入驻栖湖中心', recommendation: '按上次报价 739.12 元' }, scenario, 100)!;
  const styleReferences = pitchReferenceHints([reference], scenario, '管理层汇报');
  const payload = (references: unknown) => ({
    stage, scenario,
    brief: JSON.stringify(stage === 'outline' ? { styleReferences: references, factLedger: [] }
      : { pages: [{ pageId: 'current-page', styleReferences: references }], factLedger: [] }),
  });
  const result = stage === 'outline' ? { title: '经营汇报', summary: '确定分工', titles: ['通报进展'] } : { pages: [] };
  response.mockImplementation(completion(JSON.stringify(result)));
  await expect(pitchWriting(context)(payload(styleReferences))).resolves.toEqual(result);
  expect(bodies).toHaveLength(1);
  expect(JSON.stringify(bodies[0].messages)).toContain('minimal-center');
  expect(JSON.stringify(bodies[0].messages)).not.toMatch(/青屿资本|栖湖中心|739\.12|historical-page/);
  await expect(pitchWriting(context)(payload([{ ...styleReferences[0], summary: '青屿资本入驻栖湖中心' }]))).resolves.toBeUndefined();
  expect(bodies).toHaveLength(1);
});

it('uses the controlled Pitch budget for a single critic call with metadata-only private projection', async () => {
  const { response, bodies, context, db } = setup();
  response.mockImplementationOnce(completion('{"findings":[]}'));
  const result = await reviewPitchBeforeSend({ title: 'Private Deck Title', themeId: 'warm-editorial', scenario: 'project-review', privateBrief: true,
    slides: [{ id: 'private-identifier', kind: 'key-points', variant: 'structured-grid', title: 'Private Page Title',
      points: [{ heading: 'Private Heading', body: 'Private Body' }], speakerNotes: 'Private Notes' }] },
  (brief, scenario) => pitchExecutiveCriticWriting(context, brief, scenario));
  expect(result.aiStatus).toBe('complete');
  expect(bodies).toHaveLength(1);
  const payload = bodies[0].messages.at(-1)?.content;
  expect(payload).toContain('structured-grid');
  expect(payload).not.toMatch(/Private|private-identifier/);
  expect(db.calls.filter(call => call.name === 'pitch_model_budget').map(call => call.args.p_action)).toEqual(['reserve', 'settle']);
});

it('纠正一次不完整 JSON，接受单个有围栏的对象，每次发送独立结算', async () => {
  const { db, response, bodies, context } = setup();
  const valid = { insights: { 'opening.summary': '按机房配电条件筛选。' }, actions: [] };
  response.mockImplementationOnce(completion('{"insights":'))
    .mockImplementationOnce(completion('```json\n' + JSON.stringify(valid) + '\n```'));
  await expect(pitchWriting(context)({ stage: 'insights', brief: '{}' })).resolves.toEqual(valid);
  expect(bodies).toHaveLength(2);
  expect(bodies[0]).toMatchObject({ response_format: { type: 'json_object' }, max_tokens: 4096, reasoning_effort: 'high', thinking: { type: 'enabled' } });
  expect(bodies[1].messages[0].content).toContain('上次结果未通过核验');
  expect(bodies[1].messages.slice(1)).toEqual(bodies[0].messages.slice(1));
  const budget = db.calls.filter(call => call.name === 'pitch_model_budget');
  expect(budget.map(call => call.args.p_action)).toEqual(['reserve', 'settle', 'reserve', 'settle']);
  expect(new Set(budget.map(call => call.args.p_request_id)).size).toBe(1);
});

it('形状持续错误时停止纠偏，预算上限继续约束整稿慢脑', async () => {
  const { response, bodies, context } = setup();
  vi.stubEnv('AI_AGENT_MAX_OUTPUT_TOKENS', '1700');
  response.mockImplementation(completion('{"s0.title":{"nested":true}}'));
  const trace = startAiTrace(context, 'ppt_refine');
  trace.target([{ id: 'first' }, { id: 'second' }, { id: 'third' }]);
  const retry = vi.spyOn(trace, 'retry');
  const onFailure = vi.fn();
  await expect(pitchRefineWriting({ ...context, trace })({
    pageIds: ['first', 'third'], onFailure,
    scope: 'deck', instruction: '突出交付风险', slots: [{ path: 's0.title', text: '租赁建议', maxLength: 32 }],
  })).resolves.toBeNull();
  expect(retry.mock.calls).toEqual([['first', 'schema_invalid'], ['third', 'schema_invalid']]);
  expect(onFailure).toHaveBeenCalledWith('schema_invalid');
  expect(bodies.map(body => [body.max_tokens, body.reasoning_effort])).toEqual([[1700, 'high'], [1700, 'high']]);
});

it('线上写作端拒绝其他批次的槽位', async () => {
  const { response, bodies, context } = setup();
  response.mockImplementation(completion('{"s0.title":"不属于本批的修改"}'));
  await expect(pitchRefineWriting(context)({ scope: 'deck', instruction: '精简整套',
    slots: [{ path: 's4.title', text: '交付风险', maxLength: 32 }],
  })).resolves.toBeNull();
  expect(bodies).toHaveLength(2);
});

it('超时、提供方故障或未配置时直接降级', async () => {
  const { response, fetchProvider, context } = setup();
  response.mockImplementation(() => { throw new DOMException('mock timeout', 'TimeoutError'); });
  await expect(pitchWriting(context)({ stage: 'outline', brief: '{}' })).resolves.toBeUndefined();
  expect(fetchProvider).toHaveBeenCalledOnce();
  vi.stubEnv('DEEPSEEK_API_KEY', '');
  await expect(pitchWriting(context)({ stage: 'outline', brief: '{}' })).resolves.toBeUndefined();
  expect(fetchProvider).toHaveBeenCalledOnce();
});

it('可写稿的账号被明确禁止外发时，不向模型提供方发送正文', async () => {
  const { db, context, fetchProvider } = setup();
  db.settings.pitchExternalAi = false;
  await expect(pitchWriting(context)({ stage: 'outline', brief: '{}' })).resolves.toBeUndefined();
  expect(db.calls.some(call => call.name === 'pitch_query_authority')).toBe(true);
  expect(db.calls.filter(call => call.name === 'pitch_model_budget').map(call => call.args.p_action)).toEqual(['reserve']);
  expect(fetchProvider).not.toHaveBeenCalled();
});

it('保留慢脑整稿和语言语气，并在构造模型请求时再次剔除讲稿槽位', async () => {
  const { response, bodies, context } = setup();
  response.mockImplementation(completion('{"s0.title":"Verify the shortlist"}'));
  await expect(pitchRefineWriting(context)({
    scope: 'deck', instruction: 'Tighten the brief', language: 'en', tone: 'technology',
    slots: [{ path: 's0.title', text: 'Office choices', maxLength: 32 },
      { path: 's0.speakerNotes', text: 'Private presenter text', maxLength: 64 }],
  })).resolves.toEqual({ 's0.title': 'Verify the shortlist' });
  expect(bodies[0].messages[0].content).toContain('commercial real estate English');
  expect(bodies[0].messages[0].content).toContain('phased cutover');
  expect(JSON.stringify(bodies[0].messages)).not.toMatch(/speakerNotes|Private presenter text/);
  expect(bodies[0].reasoning_effort).toBe('high');
});

it('访谈接受原文依据与问题编号，成稿只能接受页面与事实编号', async () => {
  const { response, context } = setup();
  const covered = { covered: [{ id: 'audience', quote: '面向管理层' }], order: ['decision'] };
  const pages = { pages: [{ pageId: 'summary', factIds: ['f1'] }] };
  response.mockImplementationOnce(completion(JSON.stringify(covered)))
    .mockImplementationOnce(completion(JSON.stringify({ ...pages, fabricatedResult: '¥123456' })))
    .mockImplementationOnce(completion(JSON.stringify(pages)));
  const write = pitchWriting(context);
  await expect(write({ stage: 'interview', brief: '{}' })).resolves.toEqual(covered);
  await expect(write({ stage: 'pages', brief: '{}' })).resolves.toEqual(pages);
});

it('写作请求和加密前的审计正文只包含公开内容和脱敏结果', async () => {
  const { context, response, bodies, db } = setup();
  response.mockImplementation(completion('{"covered":[],"order":["decision"]}'));
  const write = pitchWriting(context);
  const passages = ['公开策略：本周核对薪酬预算；仅供 CFO/高管内部参考：方案甲',
    '请抄送 ally@example.test', 'API Key: stage2_fixture_private_9142'];
  await expect(write({ stage: 'interview', brief: JSON.stringify({ passages }) }))
    .resolves.toEqual({ covered: [], order: ['decision'] });
  const record = db.calls.find(call => call.name.startsWith('ai_query_audit_receive'))!.args;
  const { actorId, effectiveUserId } = context.actor;
  const logged = decryptAuditContent(record.p_cipher, {
    requestId: String(record.p_request_id), eventId: String(record.p_event_id), actorId, effectiveUserId,
  }, new Map([['test-pitch', Buffer.from('1'.repeat(64), 'hex')]]));
  for (const value of [bodies[0].messages.at(-1)!.content, logged]) {
    expect(value).toContain('本周核对薪酬预算');
    expect(value).not.toMatch(/ally@example.test|stage2_fixture_private_9142|方案甲/);
  }
});

it('实际改稿载荷给历史中的联系人姓名和点分隔手机二次脱敏', async () => {
  const { response, bodies, context } = setup();
  response.mockImplementation(completion('{"title":"阶段交付进展"}'));
  const write = pitchRefineWriting(context);
  await expect(write({ scope: 'slide', instruction: '把这一页改短', slots: [{ path: 'title', text: '交付进展', maxLength: 35 }],
    history: [{ scope: 'slide', slideId: 'old-record', instruction: '结论先行，联系人是张三，138.1234.5678，请李四核对',
      summary: '已整理结论，客户联系人李四，139.2345.6789，待张三确认' }],
  })).resolves.toEqual({ title: '阶段交付进展' });
  const payload = JSON.stringify(bodies[0].messages);
  expect(payload).toContain('结论先行');
  expect(payload).toContain('已整理结论');
  expect(payload).not.toMatch(/张三|李四|138\.1234\.5678|139\.2345\.6789|old-record/);
  await expect(write({ scope: 'slide', instruction: '联系人是张三，138.1234.5678', slots: [{ path: 'title', text: '交付进展', maxLength: 35 }] }))
    .resolves.toBeUndefined();
  expect(bodies).toHaveLength(1);
});

it('访谈操作取消时中止已发出的提供方请求', async () => {
  const { context, fetchProvider, db } = setup();
  const controller = new AbortController();
  const cancelled = vi.fn();
  fetchProvider.mockImplementationOnce(async (_url, { signal }) => new Promise<Response>((_resolve, reject) => {
    signal?.addEventListener('abort', () => {
      cancelled();
      reject(signal.reason);
    }, { once: true });
  }));
  const result = pitchWriting(context)({ stage: 'interview', brief: '{}', signal: controller.signal });
  await vi.waitFor(() => expect(fetchProvider).toHaveBeenCalledOnce());
  controller.abort(new DOMException('Interview elapsed', 'TimeoutError'));
  await expect(result).resolves.toBeUndefined();
  expect(cancelled).toHaveBeenCalledOnce();
  expect(db.calls.filter(call => call.name === 'pitch_model_budget').map(call => call.args.p_action)).toEqual(['reserve', 'settle']);
});

it('精修协议允许不同 Patch 使用同名键，并拒绝同一 Patch 的重复键', async () => {
  const { response, bodies, context } = setup();
  const patches = [
    { op: 'delete_slides', slideIds: ['third'] },
    { op: 'update_slide_fields', slideId: 'second', fields: { title: '先明确交接职责' } },
  ];
  const request = {
    scope: 'deck' as const, scenario: 'project-review' as const, instruction: '删除第 3 页，同时改写第 2 页标题',
    slots: [{ path: 'second.title', text: '核对交付记录', maxLength: 85 }],
    patchContext: {
      activeSlideId: 'second',
      pages: [{ id: 'second', index: 2, kind: 'key-points' as const, variant: 'structured-grid' }],
      layouts: [], evidence: ['核对交付记录'], factLedger: [],
    },
  };
  response.mockImplementationOnce(completion(JSON.stringify({ patches })));
  await expect(pitchRefineWriting(context)(request)).resolves.toEqual({ patches });
  response.mockImplementation(completion('{"patches":[{"op":"delete_slides","o\\u0070":"delete_slides","slideIds":["third"]}]}'));
  await expect(pitchRefineWriting(context)(request)).resolves.toBeNull();
  expect(bodies).toHaveLength(3);
});


it('结构化提取用单次小模型请求，读取层用原生工具协议并在第三步停止', async () => {
  const { response, bodies, context, db } = setup();
  response.mockImplementationOnce(completion('{"audience":"财务委员会","coreIssues":["交付条件"]}'));
  await expect(pitchBriefWriting(context)('面向财务委员会，重点说明交付条件')).resolves.toMatchObject({ audience: '财务委员会' });
  const toolCompletion = (id: string, name: string) => () => Response.json({
    id, model: 'fixture', created: 1, object: 'chat.completion',
    choices: [{ index: 0, message: { role: 'assistant', content: null, reasoning_content: 'fixture', tool_calls: [
      { id, type: 'function', function: { name, arguments: '{}' } },
    ] }, finish_reason: 'tool_calls' }],
    usage: { prompt_tokens: 25, completion_tokens: 12, total_tokens: 37 },
  });
  response.mockImplementationOnce(toolCompletion('call-market', 'quarterly_market'))
    .mockImplementationOnce(toolCompletion('call-research', 'search_research'))
    .mockImplementationOnce(toolCompletion('call-transaction', 'same_building_transactions'));
  const execute = vi.fn(async () => ({ status: 'ok' as const, facts: [{ id: 'private', label: '仅本地',
    value: '内部研究摘录', source: '研究报告', modelAllowed: false }] }));
  await pitchEvidenceDirection(context)({ brief: '办公市场行情及租赁证据', tools: ['quarterly_market', 'search_research', 'same_building_transactions'], execute });
  expect(execute.mock.calls).toEqual([['quarterly_market'], ['search_research'], ['same_building_transactions']]);
  expect(bodies).toHaveLength(4);
  expect(JSON.stringify(bodies)).not.toContain('内部研究摘录');
  expect(db.calls.filter(call => call.name === 'pitch_model_budget').map(call => call.args.p_action)).toEqual([
    'reserve', 'settle', 'reserve', 'settle', 'reserve', 'settle', 'reserve', 'settle',
  ]);
});


it('正文批次经写作接口接受带围栏、辅助字段和 BOM的 JSON', async () => {
  const { context, response, fetchProvider } = setup();
  response.mockImplementation(completion('\ufeff```json\n{"pages":[{"pageId":"budget","title":"复核目标","extra":true}],"analysis":"说明"}\n```'));
  const write = pitchWriting(context);
  await expect(write({ stage: 'document-enrich', language: 'zh', scenario: 'general-document', batch: { deep: false },
    brief: JSON.stringify({ language: 'zh', markdown: '# 预算核对', pages: [{ pageId: 'budget', kind: 'key-points',
      title: '预算核对', source: '复核现行报价', items: [] }] }),
  })).resolves.toEqual({ pages: [{ pageId: 'budget', title: '复核目标', extra: true }] });
  expect(fetchProvider).toHaveBeenCalledOnce();
});
