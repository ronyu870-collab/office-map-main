// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { POST } from './route';
import type { PitchGenerationEvent } from '@/src/lib/pitch-v2/generation-stream';
import type { PitchOutlinePlan } from '@/src/lib/pitch-v2/outline-types';
import type { PitchWritingPort } from '@/src/lib/pitch-v2/planner';
import type { PitchRefineWritingPort } from '@/src/lib/pitch-v2/refine';
import type { PitchDataPort } from '@/src/lib/pitch-v2/server-data';
import { readPitchSourceReceipt } from '@/src/lib/pitch-v2/server-source-receipt';
import { pitchDeckSchema } from '@/src/lib/pitch-v2/types';

const { write, rewrite, checkAuthority, actorId, building } = vi.hoisted(() => ({
  write: vi.fn<PitchWritingPort>(),
  rewrite: vi.fn<PitchRefineWritingPort>(),
  checkAuthority: vi.fn().mockResolvedValue(undefined),
  actorId: 'test-pitch-actor',
  building: { id: 'east', name: '启明中心', submarket: 'CBD', quarterLabel: '2026-Q2', effectiveRent: 260 },
}));
const readBuildingPhotos = vi.fn<NonNullable<PitchDataPort['readBuildingPhotos']>>().mockResolvedValue([]);
const traceRpc = vi.fn(() => ({ abortSignal: async () => ({ error: null }) }));
vi.mock('server-only', () => ({}));
vi.mock('@/src/lib/pitch-v2/server-data', () => ({ checkPitchAuthority: checkAuthority }));
vi.mock('@/src/lib/pitch-v2/http', async original => ({
  ...await original<typeof import('@/src/lib/pitch-v2/http')>(),
  withPitchRequest: (handler: (context: unknown) => Promise<Response>) => (request: Request) => handler({
    request, client: { rpc: traceRpc }, actor: { actorId }, ports: (): PitchDataPort => ({
      readBuildingPhotos, searchBuildings: async () => [building], getMarketTrends: async () => undefined,
      readTopic: async () => ({ title: '', caption: '', sections: [], available: false }),
      readAiReference: async () => ({ title: '', caption: '', sections: [], buildingIds: [] }),
      searchBrochureHighlights: async () => [],
    }),
  }),
  pitchWriting: () => write,
  pitchRefineWriting: () => rewrite,
}));

const plan: PitchOutlinePlan = {
  scenario: 'site-selection', authoring: 'guided', language: 'zh', engineMode: 'structured', themeId: 'warm-editorial',
  title: '办公选址与交付安排', prompt: '办公选址。成果：完成交付并归档验收记录。',
  clientSummary: '对照验收记录核对交付进度',
  assumptions: { areaSqm: 1000, termMonths: 36, depositMonths: 0, fitOutPerSqm: 0 },
  candidates: [{ ...building, matchStatus: 'pinned', matchReason: '已确认' }], dataNotes: [],
  slides: ['first', 'second', 'third', 'fourth', 'fifth'].map(id => ({
    id, kind: 'key-points', variant: 'structured-grid', title: '先核对交付安排', purpose: '安排交付复核',
  })),
};
const contents = (id: string) => ({ pageId: id, title: id === 'second' ? '先复核交付条件' : '核对书面交付条件',
  points: [{ heading: '交付安排', body: '对照验收记录核对交付进度' }] });
const requestedPages = (brief: string) => (JSON.parse(brief).pages as { pageId: string }[]).map(({ pageId }) => pageId);

function send(body: unknown, stream = true, signal?: AbortSignal) {
  return POST(new Request('https://example.test/generate', { method: 'POST', signal,
    headers: stream ? { Accept: 'application/json, text/event-stream' } : undefined, body: JSON.stringify(body) }));
}
function readEvents(response: Response) {
  const reader = response.body!.getReader();
  return {
    cancel: () => reader.cancel(),
    async next() {
      const result = await reader.read();
      if (result.done) return;
      return JSON.parse(new TextDecoder().decode(result.value).split('\n').find(line => line.startsWith('data: '))!.slice(6)) as PitchGenerationEvent;
    },
  };
}
async function collect(response: Response) {
  const reader = readEvents(response);
  const events: PitchGenerationEvent[] = [];
  for (let event = await reader.next(); event; event = await reader.next()) events.push(event);
  return events;
}

beforeEach(() => {
  vi.stubEnv('SUPABASE_SECRET_KEY', 'local-test-signing-key');
  checkAuthority.mockReset().mockResolvedValue(undefined);
  write.mockReset().mockImplementation(async ({ stage, brief }) => stage === 'pages'
    ? { pages: requestedPages(brief).map(contents) } : { insights: {} });
  rewrite.mockReset();
});
afterEach(() => vi.unstubAllEnvs());

it('15 页分批并发，只重试超时页，锁页保持原文并逐页推送其余成稿', async () => {
  const ids = Array.from({ length: 15 }, (_, i) => `page-${i + 1}`);
  const input = { ...plan, slides: ids.map((id, i) => ({ ...plan.slides[0], id,
    ...(i === 8 && { locked: true as const, title: '已确认的原始交付安排' }),
  })) };
  const gate = Promise.withResolvers<void>();
  const calls: string[][] = [];
  const log = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  let active = 0, peak = 0, fastPages = 0;
  write.mockImplementation(async ({ stage, brief, batch }) => {
    if (stage !== 'pages') return { insights: {} };
    const pages = requestedPages(brief);
    calls.push(pages);
    expect(pages.length).toBeLessThanOrEqual(3);
    expect(JSON.parse(brief).storyline).toMatchObject({ sequence: expect.arrayContaining([{ id: 'page-9', title: '已确认的原始交付安排' }]) });
    peak = Math.max(peak, ++active);
    try {
      if (pages.includes('page-6')) {
        await gate.promise;
        if (batch?.retry) expect(pages).toEqual(['page-6']);
        throw new DOMException('provider timed out', 'TimeoutError');
      }
      await new Promise(resolve => setTimeout(resolve, 6));
      return { pages: pages.map(contents) };
    } finally { active--; }
  });
  const jobId = 'ec76cf76-ddc2-497f-97c0-cc26e071f109';
  const reader = readEvents(await send({ plan: input, jobId }));
  try {
    for (const type of ['stage', 'evidence_ready', 'outline_ready']) expect((await reader.next())?.type).toBe(type);
    const events: PitchGenerationEvent[] = [];
    for (let event = await reader.next(); event; event = await reader.next()) {
      events.push(event);
      if (event.type === 'slide_ready' && event.source === 'ai' && ++fastPages === 3) gate.resolve();
    }
    const ready = events.flatMap(event => event.type === 'slide_ready' ? [event] : []);
    expect(ready).toHaveLength(15);
    expect(ready.filter(event => event.source === 'ai')).toHaveLength(13);
    expect(ready.find(event => event.slideId === 'page-9')).toMatchObject({ source: 'structured', fallback: false,
      slide: { locked: true, title: '已确认的原始交付安排' } });
    expect(ready.filter(event => event.fallback).map(event => event.slideId)).toEqual(['page-6']);
    expect(events.filter(event => event.type === 'slide_retrying').map(event => event.slideId)).toEqual(['page-4', 'page-5', 'page-6']);
    expect(calls.filter(batch => batch.includes('page-6'))).toEqual([['page-4', 'page-5', 'page-6'], ['page-6']]);
    expect(calls.flat()).not.toContain('page-9');
    expect(peak).toBe(3);
    expect(traceRpc).toHaveBeenCalledTimes(1);
    expect(traceRpc).toHaveBeenCalledWith('record_ai_trace_v1', { p_run: expect.objectContaining({
      request_kind: 'ppt_generate', job_id: jobId, expected_slide_count: 15,
      status: 'partial', slide_count: 15, failed_slide_count: 1, retry_count: 3,
      page_results: expect.arrayContaining([{ page_number: 6, status: 'failed', retried: true, page_token: expect.any(String) }]),
      retry_reasons: [4,5,6,6].map((page_number, index) => ({ page_number, page_id: 'page' + page_number,
        reason: 'timeout', event: index < 3 ? 'retry' : 'failed' })),
    }) });
    const done = events.at(-1);
    if (done?.type !== 'done') throw new Error('Expected a final deck');
    expect(done.deck.slides.map(({ id }) => id)).toEqual(ids);
    expect(done.deck.generation).toMatchObject({ fallback: true, fallbackPageIds: ['page-6'] });
    expect(readPitchSourceReceipt(done.deck, actorId)?.buildingIds).toEqual([building.id]);
    expect(log).toHaveBeenCalledWith(JSON.stringify({ event: 'pitch_page_fallback', jobId, pageNumber: 6, reason: 'timeout' }));
  } finally { gate.resolve(); await reader.cancel(); log.mockRestore(); }
});

it('正文全部通过时明确返回 fallback false', async () => {
  const events = await collect(await send({ plan }));
  expect(events.at(-1)).toMatchObject({ type: 'done', deck: { generation: { fallback: false, fallbackPageIds: [] } } });
});

it('保留原 JSON 形状，重试只写目标页且重签来源回执', async () => {
  const response = await send({ plan }, false);
  expect(response.headers.get('content-type')).toContain('application/json');
  const deck = pitchDeckSchema.parse(await response.json());
  const manual = { ...deck, slides: deck.slides.map(page => page.id === 'first' ? { ...page, title: '手改页面保留' } : page) };
  write.mockClear().mockImplementation(async ({ brief }) => ({
    pages: requestedPages(brief).map(id => ({ ...contents(id), title: '更新交付核对顺序' })),
  }));
  const events = await collect(await send({ plan, deck: manual, retrySlideId: 'second' }));
  expect(events.map(({ type }) => type)).toEqual(['stage', 'evidence_ready', 'outline_ready', 'slide_ready', 'done']);
  expect(events[3]).toMatchObject({ slideId: 'second', index: 1, total: 5 });
  const done = events.at(-1);
  if (done?.type !== 'done') throw new Error('Expected a final deck');
  expect(write).toHaveBeenCalledOnce();
  expect(requestedPages(write.mock.calls[0][0].brief)).toEqual(['second']);
  expect(done.deck.slides.filter(page => page.id !== 'second')).toEqual(manual.slides.filter(page => page.id !== 'second'));
  expect(done.deck.slides[1].title).toBe('更新交付核对顺序');
  expect(done.deck.sourceReceipt).not.toBe(manual.sourceReceipt);
  expect(readPitchSourceReceipt(done.deck, actorId)?.buildingIds).toEqual([building.id]);
  expect(pitchDeckSchema.safeParse(await (await send({ plan, deck: manual, retrySlideId: 'second' }, false)).json()).success).toBe(true);
});

it('整稿重生成保留锁页的具体位置、内容与签名，普通页也能重做', async () => {
  const deck = pitchDeckSchema.parse(await (await send({ plan }, false)).json());
  const locked = { ...deck.slides[2], locked: true, title: '顾问确认过的原始结论', speakerNotes: '已经确认的现场安排' };
  const submitted = { ...deck, slides: deck.slides.map(page => page.id === locked.id ? locked : page) };
  write.mockClear().mockImplementation(async ({ stage, brief }) => stage === 'pages' ? {
    pages: requestedPages(brief).map(id => ({ ...contents(id), title: '按验收条件确定后续安排' })),
  } : { insights: {} });
  const events = await collect(await send({ plan, deck: submitted, regenerateLocked: true }));
  const done = events.at(-1);
  expect(done?.type).toBe('done');
  if (done?.type !== 'done') throw new Error('Expected regenerated deck');
  expect(events.filter(event => event.type === 'slide_ready').map(event => event.slideId)).toEqual(deck.slides.map(page => page.id));
  expect(done.deck.slides[2]).toEqual(locked);
  expect(done.deck.slides[0]?.title).toBe('按验收条件确定后续安排');
  expect(done.deck.sourceReceipt).toBe(submitted.sourceReceipt);
  expect(readPitchSourceReceipt(done.deck, actorId)).toEqual(readPitchSourceReceipt(submitted, actorId));
  expect(write.mock.calls.filter(([call]) => call.stage === 'pages').flatMap(([call]) => requestedPages(call.brief))).not.toContain(locked.id);
  const redone = pitchDeckSchema.parse(await (await send({ plan, deck: submitted, retrySlideId: 'second' }, false)).json());
  expect(redone.slides[1].title).toBe('按验收条件确定后续安排');
  expect(redone.slides[2]).toEqual(locked);
  expect(redone.sourceReceipt).toBe(submitted.sourceReceipt);
});

it('从改过的大纲生成时使用新增、删减和重排，同时保留锁页原位与签章', async () => {
  const deck = pitchDeckSchema.parse(await (await send({ plan }, false)).json());
  const locked = { ...deck.slides[2], locked: true, title: '预先核定的验收结果', speakerNotes: '已确认的交付依据' };
  const draft = { ...deck, slides: deck.slides.map(page => page.id === locked.id ? locked : page) };
  const edited = { ...plan, title: '更新后的交付大纲', slides: [
    { ...plan.slides[4], id: 'added' }, plan.slides[1], plan.slides[0], plan.slides[3],
  ] };
  const event = (await collect(await send({ plan: edited, deck: draft, regenerateLocked: true, applyEditedOutline: true }))).at(-1);
  if (event?.type !== 'done') throw new Error('Expected the edited outline to generate');
  expect(event.deck.title).toBe(edited.title);
  expect(event.deck.slides.map(({ id }) => id)).toEqual(['added', 'second', locked.id, 'first', 'fourth']);
  expect(event.deck.slides[2]).toEqual(locked);
  expect(event.deck.sourceReceipt).toBe(deck.sourceReceipt);
  expect(readPitchSourceReceipt(event.deck, actorId)).toEqual(readPitchSourceReceipt(deck, actorId));
  await expect(send({ plan: { ...edited, slides: [edited.slides[0]] }, deck: draft, regenerateLocked: true, applyEditedOutline: true }, false))
    .rejects.toThrow('PITCH_LOCKED_PAGE_POSITION');
});

it('单页重做拒绝锁页，禁止整稿重新调用被禁用的模型', async () => {
  const deck = pitchDeckSchema.parse(await (await send({ plan }, false)).json());
  const locked = { ...deck.slides[1], locked: true };
  const submitted = { ...deck, slides: deck.slides.map(page => page.id === locked.id ? locked : page) };
  write.mockClear();
  await expect(send({ plan, deck: submitted, retrySlideId: locked.id }, false)).rejects.toThrow('PITCH_RETRY_UNAVAILABLE');
  const withheld = { ...submitted, modelWithheld: true };
  const result = await send({ plan, deck: withheld, regenerateLocked: true }, false);
  expect(await result.json()).toEqual(JSON.parse(JSON.stringify(withheld)));
  expect(write).not.toHaveBeenCalled();
});

it('后加的普通页即使没有大纲条目也可以在原位置重新生成', async () => {
  const deck = pitchDeckSchema.parse(await (await send({ plan }, false)).json());
  const added = { ...deck.slides[1], id: 'added', title: '补充复核安排' };
  const submitted = { ...deck, slides: [...deck.slides, added] };
  write.mockClear();
  rewrite.mockResolvedValue({ title: '先完成交付条件复核' });
  const result = pitchDeckSchema.parse(await (await send({ plan, deck: submitted, retrySlideId: added.id }, false)).json());
  expect(result.slides.slice(0, -1)).toEqual(deck.slides);
  expect(result.slides.at(-1)).toMatchObject({ id: added.id, title: '先完成交付条件复核', sourceRecordId: added.sourceRecordId });
  expect(result.sourceReceipt).toBe(deck.sourceReceipt);
  expect(write).not.toHaveBeenCalled();
  expect(rewrite).toHaveBeenCalledOnce();
});

it.each(['request', 'reader'])('客户端中止 %s 时取消在途写作且不再领取页面', async method => {
  const controller = new AbortController();
  const signals: AbortSignal[] = [];
  write.mockImplementation(async ({ stage, signal }) => {
    if (stage !== 'pages') return { insights: {} };
    signals.push(signal!);
    return new Promise(resolve => signal!.addEventListener('abort', () => resolve(undefined), { once: true }));
  });
  const reader = readEvents(await send({ plan: { ...plan, slides: [...plan.slides, ...plan.slides.map(page => ({ ...page, id: page.id + '-next' }))] } }, true, controller.signal));
  for (const type of ['stage', 'evidence_ready', 'outline_ready']) expect((await reader.next())?.type).toBe(type);
  // A backpressured SSE stream only starts a batch after the client reads its progress.
  for (let i = 0; i < 9; i++) expect((await reader.next())?.type).toBe('slide_writing');
  await vi.waitFor(() => expect(signals).toHaveLength(3));
  if (method === 'request') controller.abort();
  else await reader.cancel();
  await vi.waitFor(() => expect(signals.every(signal => signal.aborted)).toBe(true));
  if (method === 'request') await expect(reader.next()).rejects.toMatchObject({ name: 'AbortError' });
  else expect(await reader.next()).toBeUndefined();
  expect(signals).toHaveLength(3);
});

it('权限收回后发送可识别的错误，成稿与正文均不下发', async () => {
  checkAuthority.mockRejectedValue(new Error('QUERY_DENIED'));
  const events = await collect(await send({ plan }));
  expect(events.map(({ type }) => type)).toEqual(['stage', 'evidence_ready', 'error']);
  expect(events.at(-1)).toMatchObject({ status: 403, recoverable: false });
});

it('直接从 brief 生成时，默认 JSON 与 SSE 保留 plan 和 deck', async () => {
  const input = { brief: { prompt: '复盘项目交付记录并核对验收范围', scenario: 'project-review', pageCount: 3 } };
  const response = await send(input, false);
  expect(response.status).toBe(200);
  const original = await response.json();
  expect(original).toMatchObject({ plan: { scenario: 'general-business' }, deck: { scenario: 'general-business' } });
  const events = await collect(await send(input));
  expect(events.slice(0, 3).map(event => event.type)).toEqual(['stage', 'evidence_ready', 'outline_ready']);
  expect(events.at(-1)).toMatchObject({ type: 'done', plan: { scenario: 'general-business' }, deck: { scenario: 'general-business' } });
});

it('重试时仅保留有明确记录的其他失败页入口，再次回退时保留手改页和回执', async () => {
  const original = pitchDeckSchema.parse(await (await send({ plan }, false)).json());
  const deck = { ...original, slides: original.slides.map(page => page.id === 'second' ? { ...page, title: '手改交接标题' } : page),
    generation: { engineMode: 'ai', fallback: true, fallbackPageIds: ['second', 'third'], pageSources: { first: 'ai', second: 'structured', third: 'structured', fourth: 'ai', fifth: 'ai' } } };
  const success = pitchDeckSchema.parse(await (await send({ plan, deck, retrySlideId: 'second' }, false)).json());
  expect(success.generation).toMatchObject({ fallback: true, fallbackPageIds: ['third'] });
  expect(success.slides[2]).toEqual(deck.slides[2]);
  write.mockResolvedValue(undefined);
  const events = await collect(await send({ plan, deck, retrySlideId: 'second' }));
  expect(events[3]).toMatchObject({ type: 'slide_ready', fallback: true, slide: { title: '手改交接标题' } });
  expect(events.at(-1)).toMatchObject({ type: 'done', deck: {
    slides: deck.slides, sourceReceipt: deck.sourceReceipt, generation: { fallbackPageIds: ['third', 'second'] },
  } });
});

it('办公洞察慢响应不阻塞后续逐页写作，依赖洞察的页仍可使用其结论', async () => {
  const input = { ...plan, slides: [
    { ...plan.slides[0], id: 'opening', kind: 'cover' as const, variant: 'minimal-center' },
    ...['requirements', 'compare', 'cost'].map(id => ({ ...plan.slides[0], id })),
    ...plan.slides,
  ] };
  const insights = Promise.withResolvers<unknown>();
  const writing = vi.fn();
  write.mockImplementation(async ({ stage, brief }) => {
    if (stage === 'insights') return insights.promise;
    const ids = requestedPages(brief);
    ids.forEach(id => writing(id));
    return { pages: ids.filter(id => !['requirements', 'compare', 'cost'].includes(id)).map(contents) };
  });
  const jobId = 'ec76cf76-ddc2-497f-97c0-cc26e071f109';
  const reader = readEvents(await send({ plan: input, jobId }));
  try {
    for (const type of ['stage', 'evidence_ready', 'outline_ready']) expect((await reader.next())?.type).toBe(type);
    // Even pages already waiting to be delivered cannot hold a model-writing slot.
    let next = await reader.next();
    while (next?.type === 'slide_retrying' || next?.type === 'slide_writing') next = await reader.next();
    await vi.waitFor(() => expect(writing).toHaveBeenCalledWith('fifth'));
    expect(next).toMatchObject({ type: 'slide_ready', slideId: expect.not.stringMatching(/^opening$/) });
    insights.resolve({ insights: { 'opening.summary': '先按交付条件筛选候选楼宇' } });
    const delivered = [];
    for (let event = await reader.next(); event; event = await reader.next()) delivered.push(event);
    expect(delivered).toContainEqual(expect.objectContaining({
      type: 'slide_ready', slideId: 'opening', slide: expect.objectContaining({ recommendation: '先按交付条件筛选候选楼宇' }),
    }));
  } finally {
    insights.resolve(undefined);
    await reader.cancel();
  }
});

it.each(['project-review', 'site-selection'] as const)('%s 的回退沿用整套证据分配', async scenario => {
  const achievements = ['验收手册通过区域复核', '区域培训资料完成归档'];
  const input = { ...plan, scenario, candidates: scenario === 'site-selection' ? plan.candidates : [],
    prompt: achievements.map(text => `成果：${text}`).join('\n'), clientSummary: '复核项目交付',
    slides: ['outcomes', 'impact', 'summary'].map(id => ({ ...plan.slides[0], id, title: '交付成果与依据', purpose: '交付成果与依据' })) };
  write.mockResolvedValue(undefined);
  const original = pitchDeckSchema.parse(await (await send({ plan: input }, false)).json());
  const events = await collect(await send({ plan: input }));
  const done = events.at(-1);
  expect(done?.type).toBe('done');
  if (done?.type !== 'done') throw new Error('Expected deck');
  expect(done.deck.slides.map(page => ({ ...page, sourceRecordId: undefined })))
    .toEqual(original.slides.map(page => ({ ...page, sourceRecordId: undefined })));
  for (const text of achievements) {
    expect(original.slides.filter(slide => JSON.stringify(slide).includes(text)).map(({ id }) => id)).toEqual(['outcomes']);
  }
});

it('重生成从签名回执复核实景授权，原稿内嵌的过期图片不会留在画布', async () => {
  const propertyPlan = { ...plan, slides: [{ ...plan.slides[0], kind: 'spotlight', variant: 'photo-top',
    buildingId: building.id, title: building.name, visualIntent: 'photo' }] };
  const deck = pitchDeckSchema.parse(await (await send({ plan: propertyPlan }, false)).json());
  expect(deck.slides[0].kind).toBe('spotlight');
  const submitted = { ...deck, slides: [{ ...deck.slides[0], variant: 'photo-top',
    image: { src: 'data:image/jpeg;base64,YWJj', alt: '已撤销的实景', buildingId: building.id } }] };
  readBuildingPhotos.mockClear();
  const result = await send({ plan: propertyPlan, deck: submitted, regenerateLocked: true }, false);
  expect(readBuildingPhotos).toHaveBeenCalledWith([building.id]);
  const current = pitchDeckSchema.parse(await result.json());
  expect(current.slides[0]).toMatchObject({ kind: 'spotlight', variant: 'data-only' });
  // A short base64 fragment can occur by chance inside an unrelated signed
  // receipt. Check the actual data URI everywhere and the raw bytes on canvas.
  expect(JSON.stringify(current)).not.toContain(submitted.slides[0].image.src);
  expect(JSON.stringify(current.slides)).not.toContain('YWJj');
  expect(JSON.stringify(current)).not.toContain('已撤销的实景');
});
