// @vitest-environment node
import { expect, it, vi } from 'vitest';
import { studioLayoutKinds, themeIds } from '../../shared-intelligence/design/spec';
import { pitchChartDataset, pitchOfficeSeries } from '../chart-safety';
import { cleanChatBrief } from '../brief-spec';
import { repairPitchSentences, groundedDocumentCopy } from '../copy-guard';
import { generateDeckFromOutline, generatePitchSlide } from '../generator';
import { materialExcerpt } from '../material-excerpt';
import { runPitchDeckPages, type PlannedSlideRequest } from '../per-slide-runner';
import { planPitchOutline } from '../planner';
import { pitchScenarioSchema } from '../scenarios';
import type { PitchDataPort } from '../server-data';
import type { PitchDeck } from '../types';

const ports: PitchDataPort = { searchBuildings: async () => [], searchBrochureHighlights: async () => [],
  getMarketTrends: async () => undefined, readTopic: vi.fn(), readAiReference: vi.fn() };

it('四个新入口兼容五种旧标识，英文一句话直接给出可改大纲', async () => {
  expect(pitchScenarioSchema.options).toEqual(['site-selection', 'landlord-leasing', 'quarterly-brief', 'general-business']);
  for (const key of ['single-building', 'leasing-agency']) expect(pitchScenarioSchema.parse(key)).toBe('landlord-leasing');
  for (const key of ['executive-report', 'general-document', 'project-review']) expect(pitchScenarioSchema.parse(key)).toBe('general-business');
  const plan = await planPitchOutline({ prompt: 'Prepare a presentation on induction training.' }, ports);
  expect(plan).toMatchObject({ scenario: 'general-business', language: 'en', optionalHints: expect.any(Array) });
  expect(themeIds).toContain(plan.themeId);
  expect(plan.slides.every(slide => (studioLayoutKinds as readonly string[]).includes(slide.kind) && !/\p{Script=Han}/u.test(slide.title))).toBe(true);
});

it('只恢复冲突金额，保留同段商业判断和比较词', () => {
  const source = '预算100万元。';
  const valid = (text: string) => groundedDocumentCopy(text, source, 'zh');
  expect(repairPitchSentences('预算900万元。比较不同租金方案。', source, valid)).toBe('预算100万元。比较不同租金方案。');
});

it('删除聊天昵称与时间且保留正文日期，超长材料抽取首尾和整行', () => {
  expect(cleanChatBrief('小江 2026-12-14 17:30\n请做年度复盘\n[17:31] 王经理：预算：100万元，2027年3月交付。\n[图片]'))
    .toBe('请做年度复盘\n预算：100万元，2027年3月交付。');
  const source = Array.from({ length: 30 }, (_, i) => '第' + (i + 1) + '章\n' + '报价记录100万元。'.repeat(600)).join('\n');
  const excerpt = materialExcerpt(source);
  expect(excerpt.length).toBeLessThanOrEqual(120000);
  expect(excerpt).toContain('第30章');
  expect(materialExcerpt('业务需求'.repeat(50000)).length).toBeGreaterThan(100);
});

it('长稿逐页请求，云检查点确认后才发下一页，中断后续写且不重做前五页', async () => {
  const plan = await planPitchOutline({ prompt: '团队入职培训', pageCount: 12, scenario: 'general-business' }, ports);
  const controller = new AbortController();
  const saved: PitchDeck[] = [];
  const generate = vi.fn(async ({ plan, index, pageId }: PlannedSlideRequest) => {
    expect(plan.slides).toHaveLength(12);
    expect(saved).toHaveLength(index);
    return { title: plan.title, themeId: plan.themeId, slides: [{ id: pageId, title: plan.slides[index].title,
      kind: 'key-points', variant: 'anchor-split', points: [{ heading: '入职培训', body: '各部门确认参加人员。' }] }] };
  });
  async function checkpoint(deck: PitchDeck) {
    saved.push(structuredClone(deck));
    if (saved.length === 5) controller.abort();
  }
  await expect(runPitchDeckPages({ plan, generate, checkpoint, signal: controller.signal })).rejects.toMatchObject({ name: 'AbortError' });
  const deck = await runPitchDeckPages({ plan, generate, checkpoint, resume: saved.at(-1), signal: new AbortController().signal });
  expect(generate.mock.calls.map(([page]) => page.index)).toEqual(Array.from({ length: 12 }, (_, index) => index));
  expect(saved.map(page => page.slides.length)).toEqual(Array.from({ length: 12 }, (_, index) => index + 1));
  expect(deck.slides.map(page => page.id)).toEqual(plan.slides.map(page => page.id));
});

it('空响应两次后返回本页失败状态，不输出官话占位', async () => {
  const plan = await planPitchOutline({ prompt: '请准备入职培训材料', pageCount: 4, scenario: 'general-business' }, ports);
  const id = plan.slides[1].id;
  const write = vi.fn(async () => ({ pages: [] }));
  const deck = await generateDeckFromOutline(plan, ports, { onlySlideId: id, write });
  expect(write).toHaveBeenCalledTimes(2);
  expect(deck.slides).toMatchObject([{ id, generationStatus: 'failed', failureMessage: expect.stringMatching(/重试/) }]);
  expect(JSON.stringify(deck)).not.toMatch(/数据待核验|带看核验|形成取舍/);
});

it('原生图表与 ECharts dataset 读同一组底表坐标，零值不丢失', () => {
  const chart = { type: 'bar' as const, unit: '万元', categories: ['华北', '华东'],
    series: [{ name: '收入', values: [0, 12.3] }, { name: '成本', values: [5, 6] }] };
  expect(pitchChartDataset(chart).source).toEqual([['华北', 0, 5], ['华东', 12.3, 6]]);
  expect(pitchOfficeSeries(chart)).toEqual(chart.series.map(series => ({ ...series, labels: chart.categories })));
});

it('请求超时只标记当页，用户主动中断原样传递', async () => {
  const plan = await planPitchOutline({ prompt: '团队培训', pageCount: 4, scenario: 'general-business' }, ports);
  const id = plan.slides[1].id;
  const page = await generatePitchSlide(plan, id, ports, { signal: AbortSignal.abort(new DOMException('timeout', 'TimeoutError')) });
  expect(page.slides).toMatchObject([{ id, generationStatus: 'failed', failureMessage: expect.stringMatching(/超时/) }]);
  await expect(generatePitchSlide(plan, id, ports, { signal: AbortSignal.abort() })).rejects.toMatchObject({ name: 'AbortError' });
});
