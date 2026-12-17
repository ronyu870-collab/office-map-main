// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { dataAuthority, fixture, identity } from '@/src/features/colliers-ai/server/testFixture';
import { generateDeckFromOutline } from '../generator';
import { pitchRefineWriting, pitchWriting } from '../http';
import { pitchInterviewRequestSchema, runPitchInterview } from '../interview';
import { planPitchOutline, type PitchWritingPort } from '../planner';
import { refinePitchDeck } from '../refine';
import type { PitchDataPort } from '../server-data';

vi.mock('server-only', () => ({}));

const publicBudget = '全年校招预算：人民币 128 万元';
const instruction = '把预算放第一点，突出 128 万校招预算';
const sensitive = /13800138000|13900139000|wx_hidden_example|110101199001011234|赵私例|88888 元|仅作谈判准备/;
const mixed = `# 公开校招安排
## 办公选址
总预算：
人民币 201 万元
## 执行预算
总预算：
${publicBudget}
## 招聘范围
覆盖重点院校的毕业生。
## 流程安排
按报名、评估和录用推进。
手机：13800138000
## 内部备注
底价：88888 元
仅作谈判准备。
## 评估标准
统一各组的评分依据。
## 交付计划
项目组每周复核进度。`;
const zhDocument = { prompt: mixed, scenario: 'general-document' as const, language: 'zh' as const };
const officePrompt = '为律所做北京办公选址。把预算放第一点。租户总预算：\n人民币 216 万元。优先核验访客私密性和搬迁条件。';
const ordinaryPrompt = `${instruction}。\n${publicBudget}\n已完成六场宣讲活动。\n下一步：统一评分和审批口径。`;

type Stage = Parameters<PitchWritingPort>[0]['stage'];
const results = {
  interview: { order: ['decision'], covered: [] },
  outline: { title: '先明确取舍再推进', summary: '先对齐审批条件，再确定执行顺序。', titles: [] },
  pages: { pages: [] },
  'document-enrich': { pages: [{ pageId: 'document-cover', insight: '先统一招聘与项目交付安排。' }] },
  'document-translation': { pages: [{ pageId: 'document-cover', title: 'Campus hiring', body: 'Campus hiring' }] },
  insights: { insights: { 'opening.summary': '优先核验访客动线与进驻条件。' } },
};
type Body = { model: string; thinking: { type: string }; reasoning_effort: string; messages: { content: string }[] };

function setup(reply?: (prompt: Record<string, unknown>) => unknown) {
  const requests: { stage: Stage | 'refine'; body: Body; prompt: string }[] = [];
  const db = fixture();
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => {
    const body: Body = JSON.parse(String(init.body));
    const prompt = body.messages.at(-1)!.content;
    const data = JSON.parse(prompt);
    const stage = data.scope ? 'refine' : data.questions ? 'interview' : data.format ? 'outline' : data.slots ? 'insights'
      : data.markdown ? 'document-enrich' : data.facts ? 'pages' : 'document-translation';
    requests.push({ stage, body, prompt });
    const output = reply?.(data) ?? (stage === 'refine' ? {} : results[stage]);
    return Response.json({
      id: 'mock-completion', model: body.model, created: 1, object: 'chat.completion',
      choices: [{ index: 0, message: { role: 'assistant', content: JSON.stringify(output) }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 25, completion_tokens: 12, total_tokens: 37 },
    });
  }));
  const context = { client: db.client, actor: identity(), authority: dataAuthority,
    request: new Request('https://example.test/pitch'), ports: vi.fn() };
  const port: PitchDataPort = {
    searchBuildings: async () => [{ id: 'one', name: '示例中心', submarket: 'CBD', grade: 'A', effectiveRent: 240,
      vacantArea: 4000, vacancyRate: .14, quarterLabel: '2026-Q2' }],
    getMarketTrends: async () => undefined, searchBrochureHighlights: async () => [], readTopic: vi.fn(), readAiReference: vi.fn(),
  };
  return { write: pitchWriting(context), refine: pitchRefineWriting(context), port, requests };
}

beforeEach(() => {
  vi.stubEnv('AI_QUERY_AUDIT_KEY_ID', 'test-pitch-pro');
  vi.stubEnv('AI_QUERY_AUDIT_ENCRYPTION_KEY', '1'.repeat(64));
  vi.stubEnv('AI_QUERY_AUDIT_DIGEST_KEY', '2'.repeat(64));
  vi.stubEnv('DEEPSEEK_API_KEY', 'test-provider-token');
  vi.stubEnv('V2_MODEL_ROLE_CHAT_AGENT', 'deepseek');
  vi.stubEnv('DEEPSEEK_CHAT_MODEL', 'deepseek-flash');
  vi.stubEnv('DEEPSEEK_CHAT_MODEL_PROFESSIONAL', 'deepseek-v4-flash');
  vi.stubEnv('DEEPSEEK_CHAT_MODEL_DEEP', 'deepseek-v4-pro');
  for (const name of ['AI_AGENT_MAX_TOKENS', 'AI_AGENT_MAX_ESTIMATED_USD', 'AI_AGENT_MAX_OUTPUT_TOKENS', 'AI_AGENT_PROVIDER_TIMEOUT_MS']) {
    vi.stubEnv(name, undefined);
  }
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

function expectPro(request: ReturnType<typeof setup>['requests'][number] | undefined, effort: 'high' | 'low') {
  expect(request?.body).toMatchObject({ model: 'deepseek-v4-pro', thinking: { type: 'enabled' }, reasoning_effort: effort });
  expect(request!.prompt).not.toMatch(sensitive);
}

function expectFastBatch(request: ReturnType<typeof setup>['requests'][number] | undefined) {
  expect(request?.body).toMatchObject({ model: 'deepseek-v4-flash', thinking: { type: 'disabled' } });
  expect(request!.prompt).not.toMatch(sensitive);
}

describe('PPT Studio real model dispatch', () => {
  it('uses Pro for planning and advice, and Flash for routine page groups', async () => {
    const { write, requests, port } = setup();
    await runPitchInterview(pitchInterviewRequestSchema.parse({ prompt: ordinaryPrompt, scenario: 'executive-report' }), { write });
    const interview = requests.find(row => row.stage === 'interview');
    expectPro(interview, 'low');
    expect(interview?.prompt).toContain(publicBudget);
    const plan = await planPitchOutline({ prompt: officePrompt, authoring: 'guided', scenario: 'site-selection' }, port, { write });
    await generateDeckFromOutline(plan, port, { write });
    const outline = requests.find(row => row.stage === 'outline');
    const insights = requests.find(row => row.stage === 'insights');
    expectPro(outline, 'high');
    expectPro(insights, 'high');
    expectFastBatch(requests.find(row => row.stage === 'pages'));
    expect(outline?.prompt).toContain('私密性');
    expect(outline?.prompt).toContain('216 万元');
    expect(outline?.prompt).toContain('把预算放第一点');
    expect(outline?.body.messages.map(({ content }) => content).join('\n')).toContain('chart、table、diagram、photo、metrics、cards、timeline、text');
    expect(insights?.prompt).toContain('底价');
  });

  it('sends an enriched Markdown blueprint through the controlled director endpoint', async () => {
    const { write, requests, port } = setup(data => {
      const sections = data.documentSections as { id: string }[];
      return {
        title: '校招工作安排', summary: '先核对范围，再安排执行',
        slides: [
          { kind: 'cover', variant: 'colliers-editorial', title: '校招工作安排', purpose: '交代本次范围' },
          { kind: 'key-points', variant: 'structured-grid', title: '先核对招聘范围', purpose: '确定招聘需求', sectionIds: [sections[0].id] },
          { kind: 'freeform', variant: 'two-column-story', title: '确定交付安排', purpose: '落实执行顺序' },
        ],
      };
    });
    const plan = await planPitchOutline({ ...zhDocument, documentMode: 'enrich', pageCount: 3 }, port, { write });
    expect(requests).toHaveLength(1);
    expectPro(requests[0], 'high');
    expect(requests[0].stage).toBe('outline');
    expect(plan).toMatchObject({ engineMode: 'ai', documentMode: 'enrich' });
    expect(plan.slides).toHaveLength(3);
  });

  it('preserves public document sections and budgets in both document stages', async () => {
    const { write, requests, port } = setup();
    const plan = await planPitchOutline(zhDocument, port);
    await generateDeckFromOutline(plan, port, { write });
    const enrich = requests.filter(row => row.stage === 'document-enrich');
    expect(enrich.length).toBeGreaterThan(0);
    const publicText = enrich.map(row => row.prompt).join('\n');
    for (const title of ['执行预算', '招聘范围', '流程安排', '评估标准', '交付计划']) expect(publicText).toContain(title);
    expect(publicText).toContain(publicBudget);
    expect(publicText).toContain('201 万元');
    const pages = enrich.flatMap(row => JSON.parse(row.prompt).pages as { source: string }[]);
    expect(pages.some(page => page.source.includes(publicBudget))).toBe(true);

    const english = await planPitchOutline({ ...zhDocument, language: 'en' }, port);
    await generateDeckFromOutline(english, port, { write });
    const translations = requests.filter(row => row.stage === 'document-translation');
    expect(translations.length).toBeGreaterThan(0);
    for (const row of translations) expectPro(row, 'high');
    expect(translations.map(row => row.prompt).join()).toContain(publicBudget);
  });

  it('keeps emphasized private headings and their following lines out of all seven model stages', async () => {
    const { write, refine, requests, port } = setup();
    const privateSections = ['**', '__', '*', '_', '`'].map((mark, index) =>
      `${mark}内部备注：${mark}\n隐藏正文第${index}组\n对外信息：继续核验交付条件。`).join('\n');
    const material = `${privateSections}\n**底价：**\n88888 元\n对外信息：按周复核交付条件。`;
    const prompt = `${officePrompt}\n${material}`;
    await runPitchInterview(pitchInterviewRequestSchema.parse({ prompt, scenario: 'site-selection' }), { write });
    const plan = await planPitchOutline({ prompt, authoring: 'guided', scenario: 'site-selection' }, port, { write });
    await generateDeckFromOutline(plan, port, { write });
    for (const language of ['zh', 'en'] as const) {
      const document = await planPitchOutline({ ...zhDocument, prompt: `${mixed}\n${material}`, language }, port);
      await generateDeckFromOutline(document, port, { write });
    }
    const ordinary = await planPitchOutline({ prompt: ordinaryPrompt, scenario: 'executive-report' }, port);
    const deck = await generateDeckFromOutline(ordinary, port);
    await refinePitchDeck({ instruction: `${instruction}\n${material}`, scope: 'slide', deck,
      activeSlideId: deck.slides[0].id }, { write: refine });

    expect(new Set(requests.map(row => row.stage))).toEqual(new Set([
      'interview', 'outline', 'pages', 'insights', 'document-enrich', 'document-translation', 'refine',
    ]));
    for (const row of requests) {
      if (row.stage === 'pages' || row.stage === 'document-enrich') {
        if (row.body.model === 'deepseek-v4-pro') expectPro(row, 'high');
        else expectFastBatch(row);
      } else expectPro(row, row.stage === 'interview' || row.stage === 'refine' ? 'low' : 'high');
      expect(row.prompt).not.toMatch(/隐藏正文第\d组|88888/);
    }
    expect(requests.find(row => row.stage === 'outline')?.prompt).toContain('按周复核交付条件');
    expect(requests.find(row => row.stage === 'refine')?.prompt).toContain(instruction);
  });

  it.each([
    {
      field: 'explicitly internal price clauses',
      material: `底价保密：每年 216 万元
暗补返现：每月 214 万元
校招预算：
每年 128 万元
行政预算：
每月 15 万元`,
      hidden: /216 万元|214 万元/,
      retained: ['校招预算：', '每年 128 万元', '行政预算：', '每月 15 万元'],
    },
    {
      field: 'personal names in lead assignments',
      material: `项目负责人：张小例
客户负责人：李明
项目负责人：欧阳小例
项目负责人：产品团队
客户负责人：招聘运营组`,
      hidden: /张小例|李明|欧阳小例/,
      retained: ['项目负责人：产品团队', '客户负责人：招聘运营组'],
    },
  ])('strips $field from the guided model requests', async ({ material, hidden, retained }) => {
    const { write, requests, port } = setup();
    const prompt = `为律所做北京办公选址。\n${material}\n优先核验访客私密性和搬迁条件。`;
    await runPitchInterview(pitchInterviewRequestSchema.parse({ prompt, scenario: 'site-selection' }), { write });
    const plan = await planPitchOutline({ prompt, authoring: 'guided', scenario: 'site-selection' }, port, { write });
    await generateDeckFromOutline(plan, port, { write });
    for (const stage of ['interview', 'outline', 'pages', 'insights'] as const) {
      const row = requests.find(request => request.stage === stage);
      if (stage === 'pages') expectFastBatch(row);
      else expectPro(row, stage === 'interview' ? 'low' : 'high');
      expect(row?.prompt).not.toMatch(hidden);
    }
    for (const stage of ['interview', 'outline', 'insights'] as const) {
      const row = requests.find(request => request.stage === stage);
      for (const publicText of retained) {
        expect(row?.prompt).toContain(publicText);
      }
    }
  });

  it('sends public procurement and commercial terms in bounded page batches', async () => {
    const { write, requests, port } = setup();
    const prompt = `# 行政支持办公选址
公开采购预算：人民币 96 万元
手机：138****8000
## 公开交付
采购审批后由行政团队统一验收。
租户租金预算：
每年 216 万元
## 写字楼租赁
只核验专属租赁条款。
业主报价：319 万元
## 执行安排
按月核对采购进度。`;
    const plan = await planPitchOutline({ ...zhDocument, prompt }, port);
    await generateDeckFromOutline(plan, port, { write });
    const enrich = requests.filter(row => row.stage === 'document-enrich');
    expect(enrich.length).toBeGreaterThan(0);
    const publicText = enrich.map(row => row.prompt).join('\n');
    expect(publicText).toContain('行政支持办公选址');
    expect(publicText).toContain('公开采购预算：人民币 96 万元');
    expect(publicText).toContain('采购审批后由行政团队统一验收');
    expect(publicText).toContain('按月核对采购进度');
    for (const term of ['租户租金预算', '216 万元', '写字楼租赁', '专属租赁条款', '319 万元']) {
      expect(publicText).toContain(term);
    }
    expect(publicText).not.toMatch(/138\*{4}8000/);
  });

  it('runs non-office outline and page writing on sanitized content, then reports provider failure', async () => {
    const { write, requests, port } = setup();
    const plan = await planPitchOutline({ prompt: ordinaryPrompt + '\n手机：13900139000', authoring: 'guided',
      scenario: 'executive-report' }, port, { write });
    expectPro(requests.find(row => row.stage === 'outline'), 'high');
    expect(plan.engineMode).toBe('ai');
    await generateDeckFromOutline(plan, port, { write });
    const page = requests.find(row => row.stage === 'pages');
    expectFastBatch(page);
    expect(page?.prompt).toContain('128 万元');
    expectPro(requests.find(row => row.stage === 'insights'), 'high');

    vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 429 })));
    const fallback = await planPitchOutline({ prompt: ordinaryPrompt, scenario: 'executive-report' }, port, { write });
    const deck = await generateDeckFromOutline(fallback, port, { write });
    expect(deck.generation).toEqual({ engineMode: 'structured', fallback: true, fallbackPageIds: expect.any(Array),
      pageSources: Object.fromEntries(deck.slides.map(({ id }) => [id, 'structured'])) });
  });

  it.each([['slide', 'low'], ['deck', 'high']] as const)('refines %s after redacting the instruction', async (scope, effort) => {
    const { refine, requests, port } = setup();
    const plan = await planPitchOutline({ prompt: ordinaryPrompt, scenario: 'executive-report' }, port);
    const deck = await generateDeckFromOutline(plan, port);
    await refinePitchDeck({ instruction: instruction + '。手机号：13900139000', scope, deck, activeSlideId: deck.slides[0].id }, { write: refine });
    const sent = requests.filter(row => row.stage === 'refine');
    expect(sent.length).toBeGreaterThan(0);
    for (const row of sent) {
      expectPro(row, effort);
      expect(row.prompt).toContain(instruction);
    }
  });

  it('uses professional DeepSeek when Pro is unavailable', async () => {
    vi.stubEnv('DEEPSEEK_CHAT_MODEL_DEEP', 'deepseek-v4-flash');
    const { write, requests, port } = setup();
    const plan = await planPitchOutline({ prompt: ordinaryPrompt, scenario: 'executive-report' }, port, { write });
    expect(plan.engineMode).toBe('ai');
    expect(requests[0]?.body).toMatchObject({ model: 'deepseek-v4-flash', thinking: { type: 'enabled' } });
  });

  it.each([
    ['商办底价：88888 元', '88888 元'],
    ['# 内部机密\n仅作谈判准备', '仅作谈判准备'],
    ['手机：13800138000', '13800138000'],
    ['微信：wx_hidden_example', 'wx_hidden_example'],
    ['身份证：110101199001011234', '110101199001011234'],
    ['员工姓名：赵私例', '赵私例'],
    ['API Key: stage2_fixture_private_key', 'stage2_fixture_private_key'],
  ])('locally masks an unsanitized field beside public content: %s', async (raw, secret) => {
    const { write, refine, requests } = setup();
    await expect(write({ stage: 'interview', scenario: 'general-document', brief: JSON.stringify({
      passages: ['公开资料', raw], questions: [{ id: 'decision', prompt: '要做什么决定？' }],
    }) })).resolves.toEqual(results.interview);
    await refine({ scope: 'slide', scenario: 'general-document', instruction, slots: [
      { path: 'subtitle', text: raw, maxLength: 100 },
    ] });
    expect(requests).toHaveLength(2);
    expect(requests[0].prompt).toContain('公开资料');
    expect(requests[1].prompt).toContain(instruction);
    for (const request of requests) expect(request.prompt).not.toContain(secret);
  });

  it('admits masked contact text and does not combine adjacent JSON fields into a budget', async () => {
    const { write, requests } = setup();
    await expect(write({ stage: 'interview', scenario: 'site-selection', brief: JSON.stringify({
      passages: ['把预算放第一点', '行政预算为人民币 128 万元', '手机：138****8000', '手机：{{REDACTED_CONTACT_1}}',
        '{{REDACTED_BUDGET_2}}', '{{REDACTED_PRIVATE_3}}', '预算维度'],
      questions: [{ id: '4', prompt: '请确认交付日期' }],
    }) })).resolves.toEqual(results.interview);
    expectPro(requests[0], 'low');
    expect(requests[0].prompt).toContain('行政预算');
    expect(requests[0].prompt).toContain('{{REDACTED_CONTACT_1}}');
  });

  it('withholds a whole confidential original and reports the absence of usable content', async () => {
    const { write, requests, port } = setup();
    await expect(planPitchOutline({ ...zhDocument, prompt: '# 绝密原件\n仅供谈判团队使用的资料。' }, port, { write }))
      .rejects.toThrow('PITCH_DOCUMENT_CONTENT_REQUIRED');
    expect(requests).toHaveLength(0);
  });
});
