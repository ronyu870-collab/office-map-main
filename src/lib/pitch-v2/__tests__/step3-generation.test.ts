// @vitest-environment node
import { expect, it, vi } from 'vitest';
import { buildVerifiedFactLedger } from '../fact-ledger';
import { groundedDocumentCopy } from '../copy-guard';
import { enrichPitchDocument } from '../document-enrich';
import { parsePitchProviderJson } from '../provider-json';
import { pitchBoundedCopy } from '../structured-page';
import { PitchWriteError, pitchPageBatches, runPitchWritingBatches } from '../writing-batches';
import type { PitchSlide } from '../types';

const longSource = [
  '本次办公调整的预算上限为 4,200 万元。',
  '现行报价的全期净成本为 3,620 万元。',
  '现行方案提供 8 个月免租期。',
  '项目组先核对书面报价，整理不同方案的交付内容，并向决策团队说明取舍。',
  '团队已梳理原场地交付、设备运送和部署所需要的准备工作。'.repeat(7),
].join('');

it('解析围栏、前后解说、BOM、控制字符、尾逗号及辅助字段，同时拒绝重复键和截断结果', () => {
  const payload = parsePitchProviderJson('\ufeff结果如下\n```json\n{ "pages":[{ "pageId":"first", "extra":true, "items":[], },], "comment":"说明" }\n```\n编辑说明');
  expect(payload).toMatchObject({ pages: [{ pageId: 'first', items: [] }] });
  expect(parsePitchProviderJson('说明\u0000 {"pages": [],} 完毕')).toEqual({ pages: [] });
  expect(() => parsePitchProviderJson('{"pages":[],"pages":[{}]}')).toThrow(SyntaxError);
  expect(() => parsePitchProviderJson('{"pages":[{}]')).toThrow(SyntaxError);
  const text = '核对执行安排并确认交付内容。'.repeat(3) + '值得注意的是，安排交接。';
  expect(pitchBoundedCopy(49).parse(text)).toContain('安排交接');
});

it('提炼三条短要点、保留准确差额、逐个拒绝无据数字与认证，并由当前页重试恢复', async () => {
  const page: PitchSlide = { id: 'budget', kind: 'key-points', variant: 'anchor-split', title: '预算与交付',
    points: [{ heading: '原始段落', body: longSource }], speakerNotes: longSource };
  const source = { slides: [page], source: longSource };
  const factLedger = buildVerifiedFactLedger({ sourceText: longSource });
  for (const falseClaim of ['较预算结余 582 万元', '已获 LEED 铂金认证', '获得行业协会背书', '建议与星河科技对接', '预算不设上限']) {
    expect(groundedDocumentCopy(falseClaim, longSource, 'zh', { factLedger, allowOfficeTerms: true }), falseClaim).toBe(false);
  }
  const mixedPeriods = '月度预算为 4,200 万元。全年实际成本为 3,620 万元。';
  expect(groundedDocumentCopy('较预算结余 580 万元', mixedPeriods, 'zh',
    { factLedger: buildVerifiedFactLedger({ sourceText: mixedPeriods }) })).toBe(false);
  const write = vi.fn().mockResolvedValueOnce({ pages: [{ pageId: page.id, title: '已获 LEED 铂金认证' }] }).mockResolvedValueOnce({
    extra: 'helper', pages: [{ pageId: page.id, title: '较预算结余 580 万元，交付核验先行', analysis: '辅助内容',
      items: [
        { heading: '复核成本', body: '先按全期净成本 3,620 万元核对报价', auxiliary: true },
        { heading: '锁定条件', body: '将 8 个月免租期纳入书面条款' },
        { heading: '推进交接', body: '把场地和设备交接的分工落实到执行团队' },
      ], speakerNotes: '先说明资金空间，再转入书面条款和交接安排。' }],
  });
  const result = await enrichPitchDocument([page], source, { language: 'zh', documentMode: 'enrich' }, write);
  expect(result.slides[0]).toMatchObject({ title: expect.stringContaining('580 万元'), points: [
    expect.objectContaining({ heading: '复核成本' }), expect.objectContaining({ heading: '锁定条件' }), expect.objectContaining({ heading: '推进交接' }),
  ], speakerNotes: expect.stringContaining('先说明资金空间') });
  expect(write.mock.calls[1][0].batch.retry).toBe('fact_guard_rejected');
  expect(result.generation.fallback).toBe(false);
});

it('取消后让每个在途批次收到 AbortSignal，排队批次停止开始', async () => {
  const controller = new AbortController();
  const inFlight: AbortSignal[] = [];
  const complete = vi.fn();
  const result = runPitchWritingBatches(pitchPageBatches(Array.from({ length: 15 }, (_, i) => i)), {
    signal: controller.signal, deep: () => false,
    async attempt(_pages, signal) {
      inFlight.push(signal);
      return new Promise(() => undefined);
    },
    complete,
  });
  await vi.waitFor(() => expect(inFlight).toHaveLength(3));
  const rejected = expect(result).rejects.toMatchObject({ name: 'AbortError' });
  controller.abort();
  await rejected;
  expect(inFlight.every(signal => signal.aborted)).toBe(true);
  expect(complete).not.toHaveBeenCalled();
});

it('只重试失败页并保持三路并发，最终原因取最后一次失败', async () => {
  const complete = vi.fn();
  const attempt = vi.fn(async (pages: number[]) => {
    if (pages.length === 1 && pages[0] === 6) throw new PitchWriteError('timeout');
    return new Map(pages.includes(6) ? [[6, 'schema_invalid' as const]] : []);
  });
  await runPitchWritingBatches(pitchPageBatches(Array.from({ length: 15 }, (_, index) => index + 1)), {
    deep: () => false, attempt, complete,
  });
  expect(attempt.mock.calls.filter(([pages]) => pages.includes(6)).map(([pages]) => pages)).toEqual([[4, 5, 6], [6]]);
  expect(complete.mock.calls.filter(([, reason]) => reason)).toEqual([[6, 'timeout']]);
});

it.each([10, 15, 20, 25])('%i 页逐页完成，峰值三路并发，单页失败只补写一次', async count => {
  const pages = Array.from({ length: count }, (_, i) => i + 1);
  const finished = new Map<number, string>();
  const started: number[] = [];
  const retried: number[][] = [];
  let active = 0;
  let peak = 0;
  await runPitchWritingBatches(pitchPageBatches(pages), {
    deep: () => false,
    onStart(page) { started.push(page); },
    async attempt(batch, _signal, _deep, retry) {
      if (retry) retried.push(batch);
      peak = Math.max(peak, ++active);
      await Promise.resolve();
      active--;
      return new Map(!retry && batch.includes(7) ? [[7, 'timeout' as const]] : []);
    },
    complete(page, failure) {
      expect(finished.has(page)).toBe(false);
      finished.set(page, failure ?? 'ok');
    },
  });
  expect(peak).toBe(3);
  expect(started).toEqual(pages);
  expect(retried).toEqual([[7]]);
  expect(pages.map(page => finished.get(page))).toEqual(pages.map(() => 'ok'));
});
