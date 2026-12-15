// @vitest-environment node
import { expect, it, vi } from 'vitest';
import { createSlideGenerator, runPerSlide, runPitchDeckPages, type PlannedSlideRequest, type SlideRequest } from '../per-slide-runner';
import { createPitchPreset } from '../sample-deck';

const pages = Array.from({ length: 15 }, (_, index) => ({ index, pageId: 'p' + index, title: '选址', source: '租户需求', language: 'zh' as const }));
const result = ({ index, pageId }: SlideRequest) => ({ index, pageId, copy: { title: '选址', points: [{ heading: '租金', body: '比较报价' }] } });

it('15页独立请求，第7页单独重试，最多3页在途，云写入严格串行', async () => {
  let active = 0, peak = 0, writes = 0, failed = false;
  const saved = new Set<number>();
  const generate = vi.fn(async (page: SlideRequest) => {
    peak = Math.max(peak, ++active);
    await Promise.resolve();
    active--;
    if (page.index === 6 && !failed) { failed = true; throw Error('retry'); }
    return result(page);
  });
  await runPerSlide({ pages, generate, concurrency: 3, checkpoint: async page => {
    expect(++writes).toBe(1);
    await Promise.resolve();
    saved.add(page.index);
    writes--;
  } });
  expect(peak).toBe(3);
  expect(saved.size).toBe(15);
  expect(generate).toHaveBeenCalledTimes(16);
  expect(new Set(generate.mock.calls.map(([page]) => page.jobId)).size).toBe(1);
  expect(generate.mock.calls[0][0]).toMatchObject({ jobId: expect.stringMatching(/^[a-f0-9-]{36}$/), jobPageCount: 15 });
  expect(generate.mock.calls.filter(([p]) => p.index === 6)).toHaveLength(2);
});

it('第7页落盘后断线，刷新只请求第8–15页，15页各保存一次', async () => {
  const session = new AbortController();
  const saved: number[] = [];
  const checkpoint = async ({ index }: { index: number }) => {
    saved.push(index);
    if (saved.length === 7) session.abort();
  };
  await expect(runPerSlide({ pages, concurrency: 1, generate: async page => result(page), checkpoint,
    signal: session.signal })).rejects.toMatchObject({ name: 'AbortError' });
  const generate = vi.fn(async (page: SlideRequest) => result(page));
  expect(await runPerSlide({ pages, completed: saved, generate, checkpoint })).toEqual(pages.map(p => p.index));
  expect(generate.mock.calls.map(([p]) => p.index)).toEqual([7, 8, 9, 10, 11, 12, 13, 14]);
  expect(saved).toHaveLength(15);
  expect(new Set(saved).size).toBe(15);
});

it('拒绝越权请求，不重试权限错误或落盘冲突', async () => {
  const fetcher = vi.fn(async () => new Response(null, { status: 403 }));
  await expect(runPerSlide({ pages: pages.slice(0, 1), generate: createSlideGenerator(fetcher), checkpoint: vi.fn() })).rejects.toThrow('403');
  expect(fetcher).toHaveBeenCalledOnce();
  const checkpoint = vi.fn().mockRejectedValue(Error('conflict'));
  await expect(runPerSlide({ pages, generate: async page => result(page), checkpoint })).rejects.toThrow('conflict');
  expect(checkpoint).toHaveBeenCalledOnce();
});

const preset = createPitchPreset('law-firm');
const plan = { ...preset.plan, candidates: [], slides: preset.plan.slides.slice(0, 4) };
function plannedResult({ pageId }: PlannedSlideRequest) {
  return { ...preset.deck, slides: [{ id: pageId, kind: 'key-points', variant: 'anchor-split', title: '核对交付事项',
    points: [{ heading: '交付', body: '核对记录' }] }] };
}
const httpFailure = (status: number) => Object.assign(new Error('request failed'), { status });

it('逐页外层网络和 5xx 各重试一次，仍失败的页写入检查点并继续后续页', async () => {
  const generate = vi.fn(async (page: PlannedSlideRequest) => {
    if (page.index === 0 && !page.attempt) throw new TypeError('connection reset');
    if (page.index === 1) throw httpFailure(503);
    return plannedResult(page);
  });
  const checkpoint = vi.fn(async () => {});
  const progress = vi.fn();
  const deck = await runPitchDeckPages({ plan, signal: new AbortController().signal, generate, checkpoint, onProgress: progress });
  expect(generate.mock.calls.map(([page]) => [page.index, page.attempt])).toEqual([
    [0, undefined], [0, 2], [1, undefined], [1, 2], [2, undefined], [3, undefined],
  ]);
  expect(generate.mock.calls[2][0].jobId).toBe(generate.mock.calls[3][0].jobId);
  expect(checkpoint).toHaveBeenCalledTimes(4);
  expect(progress).toHaveBeenCalledWith({ type: 'slide_retrying', slideId: plan.slides[1].id });
  expect(deck.slides[1]).toMatchObject({ id: plan.slides[1].id, generationStatus: 'failed', failureMessage: expect.stringContaining('单独重试') });
  expect(deck.generation?.fallbackPageIds).toEqual([plan.slides[1].id]);
  expect(deck.slides.at(-1)?.id).toBe(plan.slides.at(-1)?.id);
});

it.each([400, 401, 403, 409, 429])('逐页收到 %i 后立即停止，已保存检查点保持不变', async status => {
  const signal = new AbortController().signal;
  const generate = vi.fn(async (page: PlannedSlideRequest) => {
    if (page.index === 1) throw httpFailure(status);
    return plannedResult(page);
  });
  const checkpoint = vi.fn(async () => {});
  await expect(runPitchDeckPages({ plan, generate, checkpoint, signal })).rejects.toMatchObject({ status });
  expect(generate).toHaveBeenCalledTimes(2);
  expect(checkpoint).toHaveBeenCalledTimes(1);
});

it('逐页请求主动取消后无重试、无失败页落盘', async () => {
  const controller = new AbortController();
  const generate = vi.fn(async () => {
    controller.abort();
    throw new TypeError('fetch aborted');
  });
  const checkpoint = vi.fn();
  await expect(runPitchDeckPages({ plan, generate, checkpoint, signal: controller.signal })).rejects.toMatchObject({ name: 'AbortError' });
  expect(generate).toHaveBeenCalledOnce();
  expect(checkpoint).not.toHaveBeenCalled();
});
