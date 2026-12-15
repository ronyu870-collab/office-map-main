import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createPitchDraftStore } from '@/src/lib/pitch-v2/draft-store';
import type { PitchGenerationEvent } from '@/src/lib/pitch-v2/generation-stream';
import type { PitchOutlinePlan } from '@/src/lib/pitch-v2/outline-types';
import { refinePitchDeck, type RefinePitchRequest } from '@/src/lib/pitch-v2/refine';
import type { PitchRefineEvent } from '@/src/lib/pitch-v2/refine-stream';
import type { PitchDeck, PitchSlide } from '@/src/lib/pitch-v2/types';
import { PitchGenerationPreview, PitchStudioV2Preview } from '../PitchStudioV2Preview';
import { PitchWorkbench } from '../PitchWorkbench';
import { pitchStream } from '../client';

vi.mock('@/src/lib/pitch-v2/draft-cloud', async original => ({
  ...await original<typeof import('@/src/lib/pitch-v2/draft-cloud')>(),
  createPitchDraftCloud: () => undefined,
}));

vi.mock('@/src/services/supabaseClient', () => ({ supabase: { auth: { getSession: async () => ({
  data: { session: { access_token: 'fixture' } }, error: null,
}) } } }));

const account = 'phase3-stream-test';
const first: PitchSlide = { id: 'first', kind: 'key-points', variant: 'structured-grid',
  title: '先确认验收条件', points: [{ heading: '验收', body: '核对交付记录' }] };
const second: PitchSlide = { ...first, id: 'second', title: '整理项目交接' };
const third: PitchSlide = { ...first, id: 'third', title: '整理重复资料' };
const plan: PitchOutlinePlan = {
  title: '项目交付复盘', themeId: 'colliers-official', language: 'zh', scenario: 'project-review', engineMode: 'structured',
  prompt: '复盘项目交付记录', clientSummary: '先确认验收条件', dataNotes: [], candidates: [],
  assumptions: { areaSqm: 1000, termMonths: 36, fitOutPerSqm: 0, depositMonths: 0 },
  slides: [first, second, third].map(({ id, kind, variant, title }) => ({ id, kind, variant, title, purpose: title })),
};
const deck: PitchDeck = {
  title: plan.title, themeId: plan.themeId, scenario: plan.scenario, slides: [first, second, third],
  generation: { engineMode: 'ai', fallback: true, fallbackPageIds: ['second'], pageSources: { first: 'ai', second: 'structured', third: 'ai' } },
};
const retried: PitchDeck = { ...deck, slides: [first, { ...second, title: '先核对交接责任' }, third],
  generation: { engineMode: 'ai', fallbackPageIds: [], pageSources: { first: 'ai', second: 'ai', third: 'ai' } } };

function liveResponse() {
  let stream!: ReadableStreamDefaultController<Uint8Array>;
  const onCancel = vi.fn();
  const response = new Response(new ReadableStream<Uint8Array>({ start: controller => { stream = controller; }, cancel: onCancel }),
    { headers: { 'Content-Type': 'text/event-stream; charset=utf-8' } });
  return {
    response, onCancel,
    emit(event: PitchGenerationEvent | PitchRefineEvent) {
      const data = new TextEncoder().encode(`event: ${event.type}\r\ndata: ${JSON.stringify(event)}\r\n\r\n`);
      stream.enqueue(data.slice(0, data.length - 3));
      stream.enqueue(data.slice(data.length - 3));
    },
    close() { stream.close(); },
  };
}
function singlePage(id:string) {
  const slide=deck.slides.find(s=>s.id===id)!;
  return {...deck,slides:[id==='second'?{...slide,generationStatus:'failed',failureMessage:'本页生成失败'}:slide]};
}
const outline: PitchGenerationEvent = { type: 'outline_ready', outline: {
  title: plan.title, themeId: plan.themeId, scenario: plan.scenario, slides: plan.slides.map(({ id, title }) => ({ id, title })),
} };
const ready = (slide: PitchSlide, index: number, fallback = false): PitchGenerationEvent => ({
  type: 'slide_ready', slide, slideId: slide.id, index, total: 3, source: fallback ? 'structured' : 'ai', fallback,
});

beforeEach(() => {
  localStorage.clear(); sessionStorage.clear();
  window.history.replaceState(null, '', '/intelligence/pitch?draft=stream');
  vi.stubGlobal('indexedDB', undefined);
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

it.each([390, 1440])('%ipx 可取消生成、重试回退页并预览和撤销原子改稿', async width => {
  vi.stubGlobal('innerWidth', width);
  const store = createPitchDraftStore(account);
  await store.saveDraft({ id: 'stream', title: plan.title, step: 'outline', prompt: plan.prompt, plan, scenario: 'project-review' });
  const requests: RequestInit[] = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
    if (url.endsWith('/refine')) {
      const input: RefinePitchRequest = JSON.parse(String(init.body));
      return Response.json(await refinePitchDeck(input, { write: async () => ({
        patches: [{ op: 'delete_slides', slideIds: ['third'] },
          { op: 'transform_slide_kind', slideId: 'second', kind: 'key-points', variant: 'anchor-split' },
          { op: 'update_slide_fields', slideId: 'second', fields: { title: '明确交付工作分工' } }],
      }) }));
    }
    requests.push(init);
    const request=JSON.parse(String(init.body));
    if(request.retrySlideId) return Response.json(retried);
    if (requests.length===2) return new Promise<Response>((_,reject)=>{
      init.signal?.addEventListener('abort',()=>reject(init.signal?.reason),{once:true});
    });
    return Response.json(singlePage(request.pageId));
  }));
  render(<PitchWorkbench userId={account} />);
  fireEvent.click(await screen.findByRole('button', { name: '生成 PPT' }));
  await waitFor(() => expect(requests).toHaveLength(2));
  const directory=await screen.findByRole('navigation',{name:'生成进度'});
  expect(within(directory).getByRole('button',{name:/整理项目交接.*生成中/})).toBeVisible();
  expect(within(directory).getByRole('button',{name:/整理重复资料.*待生成/})).toBeVisible();
  expect(await screen.findByText('已生成 1/3 页')).toBeVisible();
  expect(screen.getByRole('region',{name:'页面预览'})).toHaveTextContent(first.title);
  fireEvent.click(screen.getByRole('button',{name:'取消生成'}));
  await waitFor(()=>expect(requests[1].signal?.aborted).toBe(true));
  expect((await store.loadDraft('stream'))?.deck?.slides).toEqual([first]);
  const { jobId } = JSON.parse(String(requests[0].body));
  expect(jobId).toMatch(/^[a-f0-9-]{36}$/);
  expect((await store.loadDraft('stream'))?.generationJobId).toBe(jobId);
  fireEvent.click(await screen.findByRole('button',{name:'生成 PPT'}));
  const retry=await screen.findByRole('button',{name:'重试第 2 页'});
  expect(requests.map(x=>JSON.parse(String(x.body)).pageId)).toEqual(['first','second','second','third']);
  fireEvent.click(screen.getByRole('button',{name:/^第 2 页 /}));
  fireEvent.click(retry);
  await screen.findByText('此页已重新生成。');
  expect(JSON.parse(String(requests[4].body))).toMatchObject({retrySlideId:'second',jobId});
  expect(requests.map(item => JSON.parse(String(item.body)).jobId)).toEqual(Array(5).fill(jobId));
  expect(screen.queryByRole('button',{name:'重试第 2 页'})).toBeNull();
  fireEvent.click(screen.getByRole('button',{name:'撤销上一步'}));
  expect(screen.getByRole('button',{name:'重试第 2 页'})).toBeEnabled();
  fireEvent.keyDown(screen.getByRole('main'),{key:'z',ctrlKey:true,shiftKey:true});
  fireEvent.click(screen.getByRole('button', { name: '改整套' }));
  fireEvent.change(screen.getByRole('textbox', { name: '一句话改稿要求' }), { target: { value: '删掉第 3 页，同时调整第 2 页版式和标题' } });
  fireEvent.click(screen.getByRole('button', { name: '调整' }));
  const preview = await screen.findByRole('region', { name: '改稿预览' });
  expect(preview).toHaveTextContent('删除页');
  fireEvent.click(within(preview).getByText('预览第 2 页'));
  expect(preview).toHaveTextContent('明确交付工作分工');
  expect(screen.getByRole('region', { name: '第 2 页' })).toHaveTextContent('先核对交接责任');
  fireEvent.click(within(preview).getByRole('button', { name: '应用改动' }));
  expect(screen.getByRole('region', { name: '第 2 页' })).toHaveTextContent('明确交付工作分工');
  fireEvent.click(screen.getByRole('button', { name: '撤销上一步' }));
  expect(screen.getByRole('region', { name: '第 2 页' })).toHaveTextContent('先核对交接责任');
  await waitFor(async () => expect((await store.loadDraft('stream'))?.deck?.slides).toEqual(retried.slides), { timeout: 1800 });
});

it('普通 JSON 自动降级，流中断时报告可恢复错误', async () => {
  const fallthrough = vi.fn();
  vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(Response.json(deck))
    .mockResolvedValueOnce(new Response('event: stage\ndata: {"type":"stage","stage":"evidence"}\n\n',
      { headers: { 'Content-Type': 'text/event-stream' } })));
  await expect(pitchStream('generate', { plan }, fallthrough)).resolves.toEqual(deck);
  expect(fallthrough).not.toHaveBeenCalled();
  await expect(pitchStream('generate', { plan }, fallthrough)).rejects.toThrow('生成未完成');
  expect(fallthrough).toHaveBeenCalledWith({ type: 'stage', stage: 'evidence' });
});

it('大纲调序后所有逐页请求都使用新顺序', async () => {
  const store = createPitchDraftStore(account);
  await store.saveDraft({ id: 'stream', title: plan.title, step: 'outline', prompt: plan.prompt, plan, scenario: 'project-review' });
  const fetcher = vi.fn(async (_url:string, init:RequestInit)=>Response.json(singlePage(JSON.parse(String(init.body)).pageId)));
  vi.stubGlobal('fetch',fetcher);
  render(<PitchWorkbench userId={account}/>);
  const generate = await screen.findByRole('button',{name:'生成 PPT'});
  fireEvent.click(screen.getByRole('button',{name:'上移第 2 页'}));
  expect(screen.getByLabelText('第 1 页标题')).toHaveValue(second.title);
  fireEvent.click(generate);
  await screen.findByRole('navigation',{name:'切换页面'});
  expect(fetcher.mock.calls.map(([,init])=>JSON.parse(String(init.body)).pageId)).toEqual(['second','first','third']);
  for(const [,init] of fetcher.mock.calls) expect(JSON.parse(String(init.body)).plan.slides.map((s:PitchSlide)=>s.id)).toEqual(['second','first','third']);
});

it('从成稿返回大纲后锁页先核验，4xx 停止逐页重排并保留旧稿', async () => {
  const store = createPitchDraftStore(account);
  const locked = { ...second, locked: true, speakerNotes: '已确认的交接方式' };
  const original = { ...deck, slides: [first, locked, third] };
  const editedTitle = '新增交付安排后的复盘';
  await store.saveDraft({ id: 'stream', title: original.title, step: 'deck', prompt: plan.prompt,
    plan, generatedFrom: plan, deck: original, scenario: 'project-review', matchesPlan: true });
  vi.spyOn(window, 'confirm').mockReturnValue(true);
  const fetcher = vi.fn<(url: string, input: RequestInit) => Promise<Response>>(async (_url, input) => {
    const body = JSON.parse(String(input.body));
    return body.operation === 'prepare-regeneration' ? Response.json({ prepared: true })
      : Response.json({ error: '没有权限更新此页，当前成稿已保留。' }, { status: 403 });
  });
  vi.stubGlobal('fetch', fetcher);
  render(<PitchWorkbench userId={account} />);
  fireEvent.click(await screen.findByRole('button', { name: '大纲' }));
  fireEvent.change(screen.getByRole('textbox', { name: '方案标题' }), { target: { value: editedTitle } });
  fireEvent.click(screen.getByRole('button', { name: '生成 PPT' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('当前成稿已保留');
  expect(fetcher).toHaveBeenCalledTimes(2);
  expect(fetcher.mock.calls.every(([url]) => url.endsWith('/generate-slide'))).toBe(true);
  expect(JSON.parse(String(fetcher.mock.calls[0][1].body))).toMatchObject({ plan: { title: editedTitle },
    retainedDeck: { slides: [locked] }, operation: 'prepare-regeneration' });
  expect((await store.loadDraft('stream'))?.deck?.slides[1]).toEqual(locked);
});

it('从大纲重做后保留锁页和手改内容，保存新季度数据和回执供下载', async () => {
  const store = createPitchDraftStore(account);
  const sourceRecordId = '11111111-1111-4111-8111-111111111111';
  const official: PitchSlide = { id: first.id, kind: 'comparison', variant: 'matrix-table', title: '季度租金对比',
    columns: [{ key: 'rent', label: '净有效租金' }], options: [{ name: '甲楼', values: { rent: 210 } }],
    sourceKind: 'building', provenance: 'official_locked', sourcePeriods: ['2026-Q2'], sourceRecordId };
  const officialPlan = { ...plan, scenario: 'site-selection',
    slides: [{ id: official.id, kind: official.kind, variant: official.variant, title: official.title, purpose: '核对租金' }, ...plan.slides.slice(1)] } satisfies PitchOutlinePlan;
  const locked = { ...second, locked: true, speakerNotes: '保留交接方式', sourceRecordId };
  const manual = { ...third, title: '手改的交接清单', provenance: 'unverified' as const, sourceRecordId };
  const original: PitchDeck = { ...deck, scenario: officialPlan.scenario, slides: [official, locked, manual],
    sourceReceipt: 'previous-fixture', sourceRecordId };
  const updated = { ...official, options: [{ name: '甲楼', values: { rent: 230 } }] };
  const result: PitchDeck = { ...original, sourceReceipt: 'reissued-fixture',
    slides: [updated, locked, { ...third, sourceRecordId }] };
  await store.saveDraft({ id: 'stream', title: original.title, step: 'deck', prompt: officialPlan.prompt,
    plan: officialPlan, generatedFrom: officialPlan, deck: original, scenario: officialPlan.scenario, matchesPlan: true });
  vi.spyOn(window, 'confirm').mockReturnValue(true);
  const fetcher = vi.fn<(url: string, input: RequestInit) => Promise<Response>>(async (url, init) => {
    if (!url.endsWith('/generate-slide')) return new Response('PPTX');
    const body = JSON.parse(String(init.body));
    if (body.operation === 'prepare-regeneration') return Response.json({ prepared: true });
    return Response.json({ ...result, slides: result.slides.filter(slide => slide.id === body.pageId) });
  });
  vi.stubGlobal('fetch', fetcher);
  vi.stubGlobal('URL', Object.assign(class extends URL {}, { createObjectURL: vi.fn(() => 'blob:fixture'), revokeObjectURL: vi.fn() }));
  const saveFile = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
  render(<PitchWorkbench userId={account} />);
  fireEvent.click(await screen.findByRole('button', { name: '大纲' }));
  fireEvent.change(screen.getByRole('textbox', { name: '方案标题' }), { target: { value: '季度租金复核' } });
  fireEvent.click(screen.getByRole('button', { name: '生成 PPT' }));
  await screen.findByRole('navigation', { name: '切换页面' });
  await waitFor(async () => expect((await store.loadDraft('stream'))?.deck).toMatchObject({
    sourceReceipt: result.sourceReceipt, sourceRecordId, slides: [updated, locked, manual],
  }));
  const requests = fetcher.mock.calls.map(([, init]) => JSON.parse(String(init.body)));
  expect(requests.slice(1).map(item => item.pageId)).toEqual([first.id, third.id]);
  expect(requests[1].prior).toMatchObject({ sourceReceipt: original.sourceReceipt, preserveScope: true, slideIds: [locked.id] });
  expect(requests[2].prior).toMatchObject({ sourceReceipt: result.sourceReceipt, sourceRecordId });
  fireEvent.click(screen.getByText('一键导出', { selector: 'summary' }));
  fireEvent.click(screen.getByRole('button', { name: 'PPTX' }));
  await waitFor(() => expect(saveFile).toHaveBeenCalledOnce());
  const download = fetcher.mock.calls.find(([url]) => url.endsWith('/download'));
  expect(download && JSON.parse(String(download[1].body)).deck).toMatchObject({
    sourceReceipt: result.sourceReceipt, slides: [updated, locked, manual],
  });
});

it('已有锁页稿两次 5xx 后继续生成其余页，刷新只重试未完成页，最后替换整稿', async () => {
  const store = createPitchDraftStore(account);
  const locked = { ...second, locked: true, speakerNotes: '保留审阅笔记' };
  const original = { ...deck, slides: [first, locked, third] };
  const newPage = { ...third, id: 'new', title: '移交后的复核' };
  const changed = { ...plan, title: '新版项目交接', slides: [plan.slides[2], plan.slides[0], { id: newPage.id, title: newPage.title,
    kind: newPage.kind, variant: newPage.variant, purpose: '交接结束后核对凭证' }] };
  await store.saveDraft({ id: 'stream', title: original.title, step: 'outline', prompt: plan.prompt,
    plan: changed, generatedFrom: plan, deck: original, scenario: 'project-review', matchesPlan: false });
  vi.spyOn(window, 'confirm').mockReturnValue(true);
  let available = false;
  const attempts: { id: string; jobId: string; index: number; attempt?: number }[] = [];
  const fetcher = vi.fn<(url: string, input: RequestInit) => Promise<Response>>(async (url, init) => {
    expect(url).toMatch(/\/generate-slide$/);
    const body = JSON.parse(String(init.body));
    if (body.operation === 'prepare-regeneration') return Response.json({ prepared: true });
    attempts.push({ id: body.pageId, jobId: body.jobId, index: body.index, attempt: body.attempt });
    if (!available && body.pageId === first.id) return new Response(null, { status: 503 });
    const page = body.pageId === newPage.id ? newPage : original.slides.find(slide => slide.id === body.pageId);
    return Response.json({ ...original, title: changed.title, slides: [page] });
  });
  vi.stubGlobal('fetch', fetcher);
  const view = render(<PitchWorkbench userId={account} />);
  fireEvent.click(await screen.findByRole('button', { name: '生成 PPT' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('1 页未能生成，当前成稿已保留');
  const checkpoint = await store.loadDraft('stream');
  expect(checkpoint?.deck).toMatchObject(original);
  expect(checkpoint?.regenerationCheckpoint?.deck.slides).toMatchObject([
    third, locked, { id: first.id, generationStatus: 'failed' }, newPage,
  ]);
  expect(attempts.map(({ id, index, attempt }) => [id, index, attempt])).toEqual([
    [third.id, 0, undefined], [first.id, 2, undefined], [first.id, 2, 2], [newPage.id, 3, undefined],
  ]);
  view.unmount();
  available = true;
  render(<PitchWorkbench userId={account} />);
  fireEvent.click(await screen.findByRole('button', { name: '生成 PPT' }));
  await screen.findByRole('navigation', { name: '切换页面' });
  await waitFor(async () => {
    const saved = await store.loadDraft('stream');
    expect(saved?.regenerationCheckpoint).toBeUndefined();
    expect(saved?.deck).toMatchObject({ title: changed.title, slides: [third, locked, first, newPage] });
  });
  expect(attempts.at(-1)).toMatchObject({ id: first.id, index: 2, jobId: checkpoint?.regenerationCheckpoint?.jobId });
  expect(attempts).toHaveLength(5);
});

it('重排画布保留旧证据的位置和讲稿，使用预检回放的正式口径与重签回执', async () => {
  const store = createPitchDraftStore(account);
  const sourceRecordId = '55555555-5555-4555-8555-555555555555';
  const oldReceipt = 'original.' + 'a'.repeat(43);
  const preparedReceipt = 'prepared.' + 'b'.repeat(43);
  const finalReceipt = 'final.' + 'c'.repeat(43);
  const evidence: PitchSlide = { id: 'pitch-evidence-legacy', kind: 'freeform', variant: 'open-story', title: '季度行情',
    locked: true, sourceRecordId, speakerNotes: '向客户解释样本范围', sourceNote: '未经核实的旧备注',
    sections: [{ heading: '净有效租金', body: '2026-Q2 · 210 元/㎡/月' }],
  };
  const refreshed = { ...evidence, provenance: 'official_locked' as const, sourceKind: 'market' as const, sourcePeriods: ['2026-Q2'],
    sourceNote: '高力国际正式季度数据 · 2026-Q2' };
  const old = { ...deck, sourceRecordId, sourceReceipt: oldReceipt, slides: [first, evidence, third] };
  const outline = { ...plan, slides: [plan.slides[0], { id: evidence.id, kind: evidence.kind, variant: evidence.variant,
    title: evidence.title, purpose: '保留原始依据' }, plan.slides[2]] };
  const edited = { ...outline, title: '季度行情与交接安排' };
  await store.saveDraft({ id: 'stream', title: old.title, step: 'outline', prompt: edited.prompt, plan: edited,
    generatedFrom: outline, deck: old, scenario: 'project-review', matchesPlan: false });
  vi.spyOn(window, 'confirm').mockReturnValue(true);
  const fetcher = vi.fn<(url: string, input: RequestInit) => Promise<Response>>(async (url, init) => {
    expect(url).toMatch(/\/generate-slide$/);
    const body = JSON.parse(String(init.body));
    if (body.operation === 'prepare-regeneration') return Response.json({ prepared: true, sourceReceipt: preparedReceipt, refreshed: [refreshed] });
    expect(body.prior.sourceReceipt).toBe(body.index === 0 ? preparedReceipt : finalReceipt);
    const updated = body.pageId === first.id ? first : third;
    return Response.json({ ...old, title: edited.title, sourceReceipt: finalReceipt, slides: [{ ...updated, sourceRecordId }] });
  });
  vi.stubGlobal('fetch', fetcher);
  render(<PitchWorkbench userId={account} />);
  fireEvent.click(await screen.findByRole('button', { name: '生成 PPT' }));
  await screen.findByRole('navigation', { name: '切换页面' });
  await waitFor(async () => expect((await store.loadDraft('stream'))?.deck).toMatchObject({
    title: edited.title, sourceReceipt: finalReceipt, slides: [first, refreshed, third],
  }));
  expect(fetcher).toHaveBeenCalledTimes(3);
});

it('整套改稿展示流式进度，取消或中断都保留原稿，完成后等待预览确认', async () => {
  const store = createPitchDraftStore(account);
  await store.saveDraft({ id: 'stream', title: deck.title, step: 'deck', prompt: plan.prompt, plan,
    generatedFrom: plan, activeSlideId: 'first', deck, scenario: 'project-review' });
  const streams: ReturnType<typeof liveResponse>[] = [];
  const fetcher = vi.fn(async (_url: string, init: RequestInit) => {
    expect(new Headers(init.headers).get('accept')).toContain('text/event-stream');
    const live = liveResponse(); streams.push(live);
    return live.response;
  });
  vi.stubGlobal('fetch', fetcher);
  render(<PitchWorkbench userId={account} />);
  fireEvent.click(await screen.findByRole('button', { name: '改整套' }));
  fireEvent.change(screen.getByRole('textbox', { name: '一句话改稿要求' }), { target: { value: '统一全稿表达' } });
  fireEvent.click(screen.getByRole('button', { name: '调整' }));
  await waitFor(() => expect(streams).toHaveLength(1));
  await act(async () => streams[0].emit({ type: 'stage', stage: 'coordinator' }));
  expect(await screen.findByText('正在梳理整套提案…')).toBeInTheDocument();
  await act(async () => streams[0].emit({ type: 'progress', completed: 2, total: 3 }));
  expect(await screen.findByText('已处理 2 / 3 页')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: '取消改稿' }));
  await waitFor(() => expect(streams[0].onCancel).toHaveBeenCalled());
  expect(screen.getByRole('textbox', { name: '页面标题' })).toHaveValue(first.title);
  fireEvent.click(screen.getByRole('button', { name: '调整' }));
  await waitFor(() => expect(streams).toHaveLength(2));
  await act(async () => streams[1].close());
  expect(await screen.findByText(/改稿未完成/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: '重试' }));
  await waitFor(() => expect(streams).toHaveLength(3));
  const title = '先明确交付验收条件';
  await act(async () => {
    streams[2].emit({ type: 'stage', stage: 'validation' });
    streams[2].emit({ type: 'done', result: { deck: { ...deck, slides: [{ ...first, title }, second, third] },
      summary: '已统一表述', mode: 'ai', changes: ['修改标题'] } });
    streams[2].close();
  });
  const preview = await screen.findByRole('region', { name: '改稿预览' });
  expect(screen.getByRole('textbox', { name: '页面标题' })).toHaveValue(first.title);
  fireEvent.click(within(preview).getByRole('button', { name: '应用改动' }));
  expect(screen.getByRole('textbox', { name: '页面标题' })).toHaveValue(title);
});

it('单页重试再次降级时，保留手改页、重试入口和撤销记录', async () => {
  const store = createPitchDraftStore(account);
  await store.saveDraft({ id: 'stream', title: deck.title, step: 'deck', prompt: plan.prompt, plan,
    generatedFrom: plan, activeSlideId: 'second', deck, scenario: 'project-review' });
  const fetcher = vi.fn().mockResolvedValue(Response.json(deck));
  vi.stubGlobal('fetch', fetcher);
  render(<PitchWorkbench userId={account} />);
  const field = await screen.findByRole('textbox', { name: '页面标题' });
  fireEvent.change(field, { target: { value: '手改后先核对交接凭证' } });
  fireEvent.click(screen.getByRole('button', { name: '重试第 2 页' }));
  expect(await screen.findByText('本页仍未生成，当前编辑已保留。')).toBeInTheDocument();
  expect(field).toHaveValue('手改后先核对交接凭证');
  expect(screen.getByRole('button', { name: '重试第 2 页' })).toBeEnabled();
  fireEvent.click(screen.getByRole('button', { name: '撤销上一步' }));
  expect(field).toHaveValue(second.title);
  fireEvent.keyDown(screen.getByRole('main'),{key:'z',ctrlKey:true,shiftKey:true});
  expect(field).toHaveValue('手改后先核对交接凭证');
});

it('忠实排版的失败占位可在画布按原大纲直接重试', async () => {
  const faithful = { ...plan, scenario: 'general-business', documentMode: 'faithful' } satisfies PitchOutlinePlan;
  const failed = { ...second, generationStatus: 'failed', failureMessage: '本页排版超时，请单独重试。' } satisfies PitchSlide;
  const original = { ...deck, scenario: faithful.scenario, slides: [first, failed, third] };
  const fetcher = vi.fn<(url: string, input: RequestInit) => Promise<Response>>(async () =>
    Response.json({ ...original, slides: [second], generation: { engineMode: 'structured' } }));
  vi.stubGlobal('fetch', fetcher);
  render(<PitchStudioV2Preview initialDeck={original} initialActiveSlideId={second.id} downloadPlan={faithful} />);
  const notice = screen.getByText('第 2 页未完成，可单独重试。').parentElement!;
  fireEvent.click(within(notice).getByRole('button', { name: '重试本页' }));
  await screen.findByText('此页已重新生成。');
  expect(fetcher).toHaveBeenCalledOnce();
  expect(fetcher.mock.calls[0][0]).toMatch(/\/generate-slide$/);
  expect(JSON.parse(String(fetcher.mock.calls[0][1].body))).toMatchObject({ index: 1, pageId: second.id, plan: { documentMode: 'faithful' } });
  expect(screen.queryByText(failed.failureMessage)).toBeNull();
});

it.each([390, 1440])('%ipx 应用之前可逐页切换两张改写页和一张新增页', async width => {
  vi.stubGlobal('innerWidth', width);
  const store = createPitchDraftStore(account);
  await store.saveDraft({ id: 'stream', title: deck.title, step: 'deck', prompt: plan.prompt, plan,
    generatedFrom: plan, activeSlideId: 'first', deck, scenario: 'project-review' });
  const additions = { ...third, id: 'new', title: '上线后的复核安排' };
  const changed = [first.title + '与核验口径', second.title + '与交付责任'];
  const proposed = { ...deck, slides: [{ ...first, title: changed[0] }, { ...second, title: changed[1] }, third, additions] };
  vi.stubGlobal('fetch', vi.fn().mockImplementation(() => Promise.resolve(Response.json({
    deck: proposed, patches: [{ op: 'update_slide_fields' }, { op: 'add_slide' }], changes: changed,
    affectedSlideIds: ['first', 'second', 'new'], focusSlideId: 'second', summary: '更新交付说明并新增复核安排',
  }))));
  render(<PitchWorkbench userId={account} />);
  fireEvent.click(await screen.findByRole('button', { name: '改整套' }));
  fireEvent.change(screen.getByRole('textbox', { name: '一句话改稿要求' }), { target: { value: '润色前两页，再加一页复核安排' } });
  fireEvent.click(screen.getByRole('button', { name: '调整' }));
  const preview = await screen.findByRole('region', { name: '改稿预览' });
  fireEvent.click(within(preview).getByText('预览 3 张改动页'));
  const controls = within(preview).getByRole('group', { name: '切换改动页' });
  expect(within(controls).getByRole('button', { name: /第 2 页/ })).toHaveAttribute('aria-pressed', 'true');
  for (const [label, title] of [['第 1 页', changed[0]], ['第 4 页', additions.title], ['第 2 页', changed[1]]]) {
    fireEvent.click(within(controls).getByRole('button', { name: new RegExp(label) }));
    expect(within(preview).getByRole('article', { name: title })).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: '页面标题' })).toHaveValue(first.title);
  }
  fireEvent.click(within(preview).getByRole('button', { name: '应用改动' }));
  expect(screen.getByRole('textbox', { name: '页面标题' })).toHaveValue(changed[1]);
  fireEvent.click(screen.getByRole('button', { name: '撤销上一步' }));
  expect(screen.getByRole('textbox', { name: '页面标题' })).toHaveValue(second.title);
});

it('流式画布使用事件中的实际页码渲染官方章节页', async () => {
  const event = ready({ title: third.title, id: third.id, kind: 'chapter-divider', variant: 'colliers-light',
    chapter: 9, verdict: '复核交付过程', agenda: ['复核'] }, 2);
  if (event.type !== 'slide_ready' || outline.type !== 'outline_ready') throw Error('invalid fixture');
  render(<PitchGenerationPreview outline={outline.outline} pages={new Map([[third.id,event]])}
    onCancel={vi.fn()} writing={new Set()} retrying={new Set()} navigation={null}/>);
  const canvas = await screen.findByRole('region', { name: '页面预览' });
  expect(within(canvas).getByText('03')).toBeInTheDocument();
  expect(within(canvas).queryByText('01')).not.toBeInTheDocument();
});

it('流式预览跟随最近成稿，并只重试用户点选的失败页', async () => {
  await createPitchDraftStore(account).saveDraft({ id: 'stream', title: plan.title, step: 'outline',
    prompt: plan.prompt, plan, scenario: 'project-review' });
  let finish!: (r:Response)=>void;
  const fetch = vi.fn(async (_url: string, init: RequestInit) => {
    const request = JSON.parse(String(init.body));
    if (request.retrySlideId) {
      expect(request.retrySlideId).toBe(second.id);
      expect(request.deck.slides).toHaveLength(3);
      return Response.json(retried);
    }
    return request.pageId==='third' ? new Promise<Response>(resolve=>{finish=resolve;}) : Response.json(singlePage(request.pageId));
  });
  vi.stubGlobal('fetch', fetch);
  render(<PitchWorkbench userId={account} />);
  fireEvent.click(await screen.findByRole('button', { name: '生成 PPT' }));
  await waitFor(() => expect(fetch).toHaveBeenCalledTimes(3));
  expect(screen.getByRole('region', { name: '页面预览' })).toHaveTextContent(second.title);
  fireEvent.click(screen.getByRole('button', { name: '重试第 2 页' }));
  expect(screen.getByRole('button', { name: '已安排重试' })).toBeDisabled();
  await act(async () => finish(Response.json(singlePage('third'))));
  const directory = await screen.findByRole('navigation', { name: '切换页面' });
  expect(within(directory).getByRole('button',{name:new RegExp(retried.slides[1].title)})).toBeVisible();
  expect(within(directory).getByRole('button',{name:new RegExp(first.title)})).toBeVisible();
  expect(within(directory).getByRole('button',{name:new RegExp(third.title)})).toBeVisible();
  expect(fetch).toHaveBeenCalledTimes(4);
});

const buildingA: PitchSlide = { id: 'first', kind: 'spotlight', variant: 'photo-top', title: '甲楼交付条件',
  buildingName: '甲楼', facts: [{ label: '商圈', value: '国贸' }], highlights: [{ heading: '交付', body: '核对交付条件' }],
  image: { buildingId: 'building-a', alt: '甲楼实景', src: 'data:image/jpeg;base64,YWJj' } };
const cleanedA = { ...buildingA, variant: 'data-only' as const, image: undefined };

it.each(['成功', '再次失败', '内容不变'])('撤销 A 页楼图授权后重试 B 页，%s也要清除 A 旧图且撤销不能恢复', async outcome => {
  const initial = { ...deck, slides: [buildingA, second, third] };
  const changes = vi.fn<(value: PitchDeck) => void>();
  const response = outcome === '再次失败' ? deck : retried;
  const fetcher = vi.fn(async (_url: string, init: RequestInit) => {
    const request = JSON.parse(String(init.body));
    expect(request.retrySlideId).toBe(second.id);
    expect(request.deck.slides[0].image).toEqual(buildingA.image);
    return Response.json({ ...response, slides: [cleanedA, outcome === '成功' ? retried.slides[1] : second, third] });
  });
  vi.stubGlobal('fetch', fetcher);
  render(<PitchStudioV2Preview navigation={<nav />} initialDeck={initial} initialActiveSlideId={second.id} downloadPlan={plan} onDeckChange={changes} />);
  fireEvent.click(await screen.findByRole('button', { name: '重试第 2 页' }));
  await screen.findByText(outcome === '成功' ? '此页已重新生成。' : outcome === '再次失败'
    ? '本页仍未生成，当前编辑已保留。' : '此页没有需要应用的新改动。');
  const latest = () => changes.mock.calls.at(-1)![0];
  await waitFor(() => expect(latest().slides).toEqual([cleanedA, outcome === '成功' ? retried.slides[1] : second, third]));
  if (outcome === '成功') {
    fireEvent.click(screen.getByRole('button', { name: '撤销上一步' }));
    await waitFor(() => expect(latest().slides).toEqual([cleanedA, second, third]));
  }
});

it('生成中安排重试 B 页，已撤权的 A 页楼图从最终保存的整稿移除', async () => {
  const store = createPitchDraftStore(account);
  await store.saveDraft({ id: 'stream', title: plan.title, step: 'outline', prompt: plan.prompt, plan, scenario: 'project-review' });
  const gate = Promise.withResolvers<Response>();
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => {
    const request = JSON.parse(String(init.body));
    if (request.retrySlideId) {
      expect(request.retrySlideId).toBe(second.id);
      expect(request.deck.slides[0].image).toEqual(buildingA.image);
      return Response.json({ ...retried, slides: [cleanedA, retried.slides[1], third] });
    }
    if (request.pageId === first.id) return Response.json({ ...deck, slides: [buildingA] });
    return request.pageId === third.id ? gate.promise : Response.json(singlePage(request.pageId));
  }));
  render(<PitchWorkbench userId={account} />);
  fireEvent.click(await screen.findByRole('button', { name: '生成 PPT' }));
  fireEvent.click(await screen.findByRole('button', { name: '重试第 2 页' }));
  await act(async () => gate.resolve(Response.json(singlePage(third.id))));
  await screen.findByRole('navigation', { name: '切换页面' });
  await waitFor(async () => expect((await store.loadDraft('stream'))?.deck?.slides)
    .toEqual([cleanedA, retried.slides[1], third]), { timeout: 2000 });
});
