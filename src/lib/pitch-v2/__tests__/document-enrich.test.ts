// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { dataAuthority, fixture, identity } from '@/src/features/colliers-ai/server/testFixture';
import type { PitchDataPort } from '../server-data';
import { enrichPitchDocument } from '../document-enrich';
import { generateDeckFromOutline } from '../generator';
import { pitchWriting } from '../http';
import { cleanPitchText } from '../intake';
import { planPitchOutline, type PitchWritingPort } from '../planner';
import { layoutPitchPage } from '../themes';

vi.mock('server-only', () => ({}));

const hr = `# 2026 校园招聘与管培生培养方案
面向校招项目组的执行安排

## 一、核心目标与预算
- 全年校招预算：人民币 128 万元
- 招聘名额：42 人

## 二、各城市岗位编制
| 城市 | 岗位 | 编制 |
| --- | --- | --- |
| 北京 | 顾问助理 | 8 人 |
| 上海 | 投资分析员 | 7 人 |

## 三、2026 校招全周期排期
- 2026-03-10：启动网申通道，在就业网同步发布岗位
- 2026-03-28：完成北京、上海、广州、成都四城线下校园宣讲会
- 2026-04-18：完成全部笔试、商业案例测评与业务部门初面

## 四、面试评估体系与管培生培养机制
### 1. 商业案例与专业力评估
进行商业案例拆解。
### 2. 保密规则与面试纪律
统一评审材料的查阅规范。
### 一、导师培养计划
跟踪轮岗记录。
### （1）转正评估与留任保障
开展转正答辩。

## 五、项目组核心分工
- 招聘运营组：负责校招安排
- 业务评审团：组织面试
- 培训发展组：跟踪轮岗

## 六、我们坚持的招聘原则
> 用一致的尺度评估每位候选人。
`;
const admin = '# 行政制度\n## 工牌管理\n- 办理流程：提交申请\n- 领取登记：签收工牌\n- 离职归还：交回工牌';
const training = '# Product training\n## Practice workflow\n- Review: Read the product brief\n- Practice: Rehearse the demo\n- Feedback: Record the questions';
const ports = {
  searchBuildings: vi.fn(), searchBrochureHighlights: vi.fn(), getMarketTrends: vi.fn(),
  readAiReference: vi.fn(), readTopic: vi.fn(),
} satisfies PitchDataPort;

const planFor = (prompt = hr, documentMode: 'enrich' | 'faithful' = 'enrich') =>
  planPitchOutline({ prompt, scenario: 'general-document', documentMode }, ports);

function completion(text: string, finishReason = 'stop') {
  return Response.json({
    id: 'mock-completion', model: 'deepseek-v4-pro', created: 1, object: 'chat.completion',
    choices: [{ index: 0, message: { role: 'assistant', content: text }, finish_reason: finishReason }],
    usage: { prompt_tokens: 25, completion_tokens: 12, total_tokens: 37 },
  });
}

function provider(response: () => Response) {
  const db = fixture();
  const requests: { model: string; messages: { content: string }[]; reasoning_effort?: string; thinking?: { type: string } }[] = [];
  const fetchModel = vi.fn(async (_url, init: RequestInit) => {
    requests.push(JSON.parse(String(init.body)));
    return response();
  });
  vi.stubGlobal('fetch', fetchModel);
  const write = pitchWriting({ client: db.client, actor: identity(), authority: dataAuthority,
    request: new Request('https://example.test/pitch'), ports: vi.fn() });
  return { fetchModel, requests, write };
}

beforeEach(() => {
  vi.stubEnv('AI_QUERY_AUDIT_KEY_ID', 'test-document');
  vi.stubEnv('AI_QUERY_AUDIT_ENCRYPTION_KEY', '1'.repeat(64));
  vi.stubEnv('AI_QUERY_AUDIT_DIGEST_KEY', '2'.repeat(64));
  vi.stubEnv('DEEPSEEK_API_KEY', 'test-provider-token');
  vi.stubEnv('V2_MODEL_ROLE_CHAT_AGENT', 'deepseek');
  for (const name of ['AI_AGENT_MAX_TOKENS', 'AI_AGENT_MAX_ESTIMATED_USD', 'AI_AGENT_MAX_OUTPUT_TOKENS', 'AI_AGENT_PROVIDER_TIMEOUT_MS'])
    vi.stubEnv(name, undefined);
  vi.stubEnv('DEEPSEEK_CHAT_MODEL_DEEP', 'deepseek-v4-pro');
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe('Markdown authoring and export layout', () => {
  it('reconciles a stale timeline, follows the final outline order and strips duplicate numbering', async () => {
    const duplicate = hr.slice(hr.indexOf('## 三、'), hr.indexOf('## 四、')).replace('启动网申通道', '开启网申通道');
    const plan = await planFor(hr.replace('## 四、', duplicate + '## 四、'), 'faithful');
    const roles = plan.slides.findIndex(page => page.kind === 'team-roster');
    const assessment = plan.slides.findIndex(page => page.title.startsWith('四、'));
    const oldOutline = structuredClone(plan);
    [oldOutline.slides[assessment], oldOutline.slides[roles]] = [oldOutline.slides[roles], oldOutline.slides[assessment]];
    const timeline = oldOutline.slides.find(page => page.kind === 'timeline')!;
    oldOutline.slides.splice(assessment, 0, { ...timeline, id: 'markdown-99' });
    const write = vi.fn<PitchWritingPort>();
    const deck = await generateDeckFromOutline(oldOutline, ports, { write });
    expect(write).not.toHaveBeenCalled();
    expect(deck.generation).toEqual({ pageSources: expect.any(Object), engineMode: 'structured' });
    expect(deck.slides.filter(page => page.kind === 'timeline')).toHaveLength(1);
    expect(deck.slides.findIndex(page => page.kind === 'team-roster')).toBeLessThan(deck.slides.findIndex(page => page.title.startsWith('四、')));
    const agenda = deck.slides.find(page => page.kind === 'agenda');
    expect(agenda?.items.map(({ title }) => title)).toEqual([
      '核心目标与预算', '各城市岗位编制', '2026 校招全周期排期', '项目组核心分工', '面试评估体系与管培生培养机制', '我们坚持的招聘原则',
    ]);
    const marks = deck.slides.flatMap((page, index) => layoutPitchPage(deck, page, index).marks)
      .flatMap(mark => mark.kind === 'text' ? [mark.text] : []);
    expect(marks).toContain('商业案例与专业力评估');
    expect(marks.join(' ')).not.toMatch(/03 三、2026|(?:01 |02 )?[12]\. (?:商业案例|保密规则)|一、导师培养计划|（1）转正评估/);
    expect(deck.slides.find(page => page.kind === 'timeline')?.milestones.map(({ heading }) => heading))
      .toEqual([expect.stringMatching(/网申/), expect.stringMatching(/宣讲会/), expect.stringMatching(/初面/)]);
  });

  it.each([
    [hr, '面试判断与培养衔接', '先讲评审证据怎样流转，再讲入职培养如何接手。'],
    [admin, '工牌归口与交接', '先说明申请入口，再带听众核对签收和交回的登记。'],
    [training, 'Make the demo repeatable', 'Introduce the product brief before the rehearsal. Use the recorded questions to guide the debrief.'],
  ])('applies a page-local rewrite and speaker notes through the template for %s', async (prompt, title, speakerNotes) => {
    const plan = await planFor(prompt);
    const source = plan.slides.find(page => page.kind === 'key-points')!;
    const authored = await generateDeckFromOutline({ ...plan, documentMode: 'faithful' }, ports);
    const write = vi.fn<PitchWritingPort>().mockImplementation(async ({ brief }) => {
      const { pages } = JSON.parse(brief) as { pages: { pageId: string }[] };
      return { pages: pages.map(({ pageId }) => pageId !== source.id ? { pageId } : {
        pageId, title, speakerNotes, items: [{ sourceIndex: 0,
          heading: prompt === training ? 'Prepare the demonstration' : '确认交付依据',
          body: prompt === training ? 'Read the product brief and mark the workflow to demonstrate.' : '先确认适用范围与交付口径，再把材料交给下一环节的负责人。',
        }],
      }) };
    });
    const deck = await generateDeckFromOutline(plan, ports, { write });
    expect(write).toHaveBeenCalledWith(expect.objectContaining({ stage: 'document-enrich' }));
    expect(write.mock.calls.every(([request]) => JSON.parse(request.brief).pages.length <= 3)).toBe(true);
    expect(deck.generation).toMatchObject({ engineMode: 'ai', enriched: true, fallback: false, fallbackPageIds: [] });
    expect(deck.slides.map(({ id }) => id)).toEqual(authored.slides.map(({ id }) => id));
    expect(deck.slides.find(({ id }) => id === source.id)).toMatchObject({ title, speakerNotes: expect.stringContaining(speakerNotes),
      points: [expect.objectContaining({ heading: prompt === training ? 'Prepare the demonstration' : '确认交付依据' }), ...expectRest(authored, source.id)] });
    expect(deck.slides.filter(page => page.kind === 'comparison')).toEqual(authored.slides.filter(page => page.kind === 'comparison'));
    for (const port of Object.values(ports)) expect(port).not.toHaveBeenCalled();
  });

  it('流式区分模型保留原文、略过壳页与正文写作失败', async () => {
    const plan = await planFor();
    const faithful = await generateDeckFromOutline({ ...plan, documentMode: 'faithful' }, ports);
    const body = faithful.slides.find(slide => slide.kind === 'key-points')!;
    const kept = vi.fn<PitchWritingPort>().mockImplementation(async ({ brief }) => ({
      pages: (JSON.parse(brief).pages as { pageId: string }[]).map(({ pageId }) => ({ pageId })),
    }));
    const onProgress = vi.fn();
    const unchanged = await generateDeckFromOutline(plan, ports, { write: kept, onProgress });
    const structured = await generateDeckFromOutline(plan, ports);
    expect(unchanged.slides).toEqual(structured.slides);
    expect(unchanged.slides.filter(slide => slide.kind !== 'agenda' && slide.kind !== 'chapter-divider'))
      .toEqual(faithful.slides.filter(slide => slide.kind !== 'agenda' && slide.kind !== 'chapter-divider'));
    expect(unchanged.generation).toMatchObject({ engineMode: 'structured', fallbackPageIds: [] });
    expect(unchanged.generation?.fallback).toBe(false);
    expect(onProgress.mock.calls.filter(([event]) => event.type === 'slide_ready').every(([event]) => !event.fallback)).toBe(true);
    const failed = await generateDeckFromOutline(plan, ports, { write: async () => undefined, onProgress: () => undefined });
    expect(failed.generation?.fallbackPageIds).toContain(body.id);
    expect(failed.slides.filter(slide => ['cover', 'agenda', 'chapter-divider', 'closing-contact'].includes(slide.kind))
      .some(slide => failed.generation?.fallbackPageIds?.includes(slide.id))).toBe(false);
  });

  it('rejects unsupported copy locally while keeping unaffected notes and sourced values', async () => {
    const plan = await planFor();
    const pageId = plan.slides.find(page => page.kind === 'key-points')!.id;
    const write = vi.fn<PitchWritingPort>().mockResolvedValue({ pages: [{
      pageId, title: '国贸三期承办', insight: '哈佛背书',
      speakerNotes: '按同一口径介绍案例评审，再交代轮岗材料如何移交。',
      items: ['留存率 92%', '覆盖五十所高校', '联系 13800138000', '申请金额人民币 42 万元'].map((body, sourceIndex) => (
        { sourceIndex, heading: '结果', body }
      )),
    }] });
    const deck = await generateDeckFromOutline(plan, ports, { write });
    expect(deck.generation).toMatchObject({ engineMode: 'ai', enriched: true, fallback: true });
    expect(JSON.stringify(deck)).not.toMatch(/92%|五十所高校|哈佛|国贸三期|13800138000|人民币 42 万元/);
    const slide = deck.slides.find(page => page.id === pageId);
    expect(slide?.title).toContain('面试评估体系');
    expect(slide?.speakerNotes).toContain('轮岗材料如何移交');
    expect(JSON.stringify(deck)).toContain('人民币 128 万元');
  });

  it.each(['获得人社部指导', '教育部背书', '选在银泰汇举行', '在国贸举行', '增聘三员', '到场五名', '覆盖三所'])(
    'rejects unsupported speaker notes and visible copy: %s', async unsupported => {
      const plan = await planFor(admin);
      const pageId = plan.slides.find(page => page.kind === 'key-points' || page.kind === 'freeform')!.id;
      const write = vi.fn<PitchWritingPort>().mockResolvedValue({ pages: [{ pageId, speakerNotes: unsupported, insight: unsupported }] });
      const original = await generateDeckFromOutline({ ...plan, documentMode: 'faithful' }, ports);
      const deck = await generateDeckFromOutline(plan, ports, { write });
      expect(write.mock.calls.filter(([call]) => call.batch?.retry)).toHaveLength(1);
      expect(deck.generation).toMatchObject({ engineMode: 'structured', fallback: true, fallbackPageIds: [pageId] });
      expect(deck.slides).toMatchObject((await generateDeckFromOutline(plan, ports)).slides);
    expect(deck.slides.some(page => page.generationStatus === 'failed' && page.failureMessage)).toBe(true);
      expect(deck.slides.filter(slide => slide.kind !== 'agenda' && slide.kind !== 'chapter-divider'))
        .toMatchObject(original.slides.filter(slide => slide.kind !== 'agenda' && slide.kind !== 'chapter-divider'));
    },
  );

  it.each(['enrich', 'faithful'] as const)('translates Chinese Markdown to English in %s mode before using placeholders', async documentMode => {
    const plan = await planPitchOutline({
      prompt: '# 员工手册\n## 记录归档\n将评审记录归档。\n## 资料复核\n复核归档资料。', language: 'en',
      scenario: 'general-document', documentMode,
    }, ports);
    const write = vi.fn<PitchWritingPort>().mockResolvedValue({ pages: [
      { pageId: 'markdown-1', title: 'Archive records', body: 'Archive the review records.' },
      { pageId: 'markdown-2', title: 'Review files', body: 'Check the archived files.' },
    ] });
    const deck = await generateDeckFromOutline(plan, ports, { write });
    expect(write).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      stage: 'document-translation', language: 'en', brief: expect.stringContaining('将评审记录归档'),
    }));
    expect(JSON.stringify(deck)).not.toMatch(/\p{Script=Han}|To translate from Chinese source/u);
    expect(deck.slides[1]).toMatchObject({ title: 'Archive records', speakerNotes: expect.stringContaining('Archive the review records.') });
    write.mockResolvedValue({ pages: [
      { pageId: 'markdown-1', title: 'Archive records', body: 'Archive 99 records.' },
      { pageId: 'markdown-2', title: 'Review files', body: 'Check the 归档 files.' },
    ] });
    const fallback = await generateDeckFromOutline(plan, ports, { write });
    if (documentMode === 'faithful') {
      expect(fallback.generation?.fallbackPageIds ?? []).toEqual([]);
    } else expect(fallback.generation).toMatchObject({ engineMode: 'structured', fallback: true, fallbackPageIds: ['markdown-1', 'markdown-2'] });
    expect(fallback.slides[1].speakerNotes).toBe('To translate from Chinese source');
  });

  it('translates a Chinese cover and introduction without requiring body sections', async () => {
    const plan = await planPitchOutline({
      prompt: '# 入职提醒\n请携带工牌。', language: 'en', scenario: 'general-document', documentMode: 'faithful',
    }, ports);
    const write = vi.fn<PitchWritingPort>().mockResolvedValue({ pages: [
      { pageId: 'document-cover', title: 'Onboarding reminder', body: 'Bring your badge.' },
    ] });
    const deck = await generateDeckFromOutline(plan, ports, { write });
    expect(write).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ stage: 'document-translation' }));
    expect(deck).toMatchObject({ title: 'Onboarding reminder' });
    expect(deck.slides[0]).toMatchObject({ title: 'Onboarding reminder', subtitle: 'Bring your badge.' });
  });
});

function expectRest(deck: Awaited<ReturnType<typeof generateDeckFromOutline>>, pageId: string) {
  const slide = deck.slides.find(page => page.id === pageId);
  return slide?.kind === 'key-points' ? slide.points.slice(1) : [];
}

describe('admitted DeepSeek writing', () => {
  it('sends authored budgets across batches while shielding personnel data', async () => {
    const result = { pages: [{ pageId: 'document-cover', insight: '让招聘资源、面试评估与入职培养按流程衔接。' }] };
    const { requests, write } = provider(() => completion(JSON.stringify(result)));
    const plan = await planFor(hr.replace('## 一、核心目标与预算',
      '## 办公选址\n总预算：人民币 201 万元\n### 写字楼方案\n备选控制在人民币 145 万元\n\n## 一、核心目标与预算')
      + '\n候选人李明远通过面试，应聘者王小华\n员工陈晓负责复核。\n候选人体验与员工福利\n业务对接手机：13900139000');
    const deck = await generateDeckFromOutline(plan, ports, { write });
    expect(requests.length).toBeGreaterThan(1);
    expect(requests.every(request => JSON.parse(request.messages.at(-1)!.content).pages.length <= 3)).toBe(true);
    const prompt = requests.map(request => request.messages.at(-1)?.content).join('\n');
    expect(prompt).toContain('人民币 128 万元');
    expect(prompt).toContain('保密规则与面试纪律');
    expect(prompt).toContain('候选人体验与员工福利');
    expect(prompt).toContain('201 万元');
    expect(prompt).toContain('145 万元');
    expect(prompt).not.toMatch(/李明远|王小华|陈晓|13900139000/);
    expect(deck.generation).toMatchObject({ engineMode: 'ai', enriched: true, fallback: true });
  });

  it('redacts adjacent role and name mentions while keeping role and department labels', () => {
    const input = '候选人李明远通过面试，应聘者王小华。员工陈晓负责复核。候选人体验、员工福利、员工关系、人力资源部。';
    const { text, redactedContact } = cleanPitchText(input);
    expect(redactedContact).toBe(true);
    expect(text).toBe('候选人通过面试，应聘者。员工负责复核。候选人体验、员工福利、员工关系、人力资源部。');
  });

  it('keeps wholly private briefs local and sends the public portion of mixed material', async () => {
    const plan = { ...await planFor(admin), privateBrief: true as const, modelWithheld: true as const };
    const { fetchModel, write } = provider(() => completion('{}'));
    const writer = vi.fn(write);
    const deck = await generateDeckFromOutline(plan, ports, { write: writer });
    const original = await generateDeckFromOutline({ ...plan, documentMode: 'faithful' }, ports);
    expect(deck.slides).toMatchObject((await generateDeckFromOutline(plan, ports)).slides);
    expect(deck.slides.some(page => page.generationStatus === 'failed')).toBe(false);
    expect(deck.slides.filter(slide => slide.kind !== 'agenda' && slide.kind !== 'chapter-divider'))
      .toMatchObject(original.slides.filter(slide => slide.kind !== 'agenda' && slide.kind !== 'chapter-divider'));
    expect(deck.privateBrief).toBe(true);
    await enrichPitchDocument(deck.slides, { source: admin, slides: deck.slides }, plan, writer);
    expect(writer).not.toHaveBeenCalled();
    expect(fetchModel).not.toHaveBeenCalled();
    const marked = await planFor(admin + '\n## 内部备注\n只用于团队复核的文字');
    expect(marked.privateBrief).toBe(true);
    await generateDeckFromOutline(marked, ports, { write: writer });
    const retried = writer.mock.calls.filter(([call]) => call.batch?.retry).flatMap(([call]) =>
      (JSON.parse(call.brief).pages as { pageId: string }[]).map(page => page.pageId));
    expect(retried.length).toBeGreaterThan(0);
    expect(retried).not.toContain('document-cover');
    expect(new Set(retried).size).toBe(retried.length);
    expect(writer.mock.calls[0][0].brief).toContain('工牌管理');
    expect(writer.mock.calls[0][0].brief).not.toContain('只用于团队复核');
  });

  it.each(['429', '500', 'timeout', 'truncated'] as const)('falls back to the same deck as faithful for %s', async failure => {
    const { fetchModel, write } = provider(() => {
      if (failure === 'timeout') throw new DOMException('provider timeout', 'TimeoutError');
      if (failure === 'truncated') return completion('{"pages":[', 'length');
      return new Response('provider unavailable', { status: Number(failure) });
    });
    const plan = await planFor();
    const original = await generateDeckFromOutline({ ...plan, documentMode: 'faithful' }, ports, { write });
    expect(fetchModel).not.toHaveBeenCalled();
    const deck = await generateDeckFromOutline(plan, ports, { write });
    expect(fetchModel).toHaveBeenCalled();
    expect(deck.slides).toMatchObject((await generateDeckFromOutline(plan, ports)).slides);
    expect(deck.slides.some(page => page.generationStatus === 'failed' && page.failureMessage)).toBe(true);
    expect(deck.slides.filter(slide => slide.kind !== 'agenda' && slide.kind !== 'chapter-divider'))
      .toMatchObject(original.slides.filter(slide => slide.kind !== 'agenda' && slide.kind !== 'chapter-divider'));
    expect(deck.generation).toMatchObject({ engineMode: 'structured', fallback: true, fallbackPageIds: expect.arrayContaining(['markdown-1']) });
  });
});
