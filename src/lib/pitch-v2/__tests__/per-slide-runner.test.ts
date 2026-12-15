// @vitest-environment node
import { expect, it, vi } from 'vitest';
import { createSlideGenerator, runPerSlide, type SlideRequest } from '../per-slide-runner';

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
