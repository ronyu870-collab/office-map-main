import { describe, expect, it, vi } from 'vitest';
import { refinePitchDeck, type PitchRefineWritingPort } from '../refine';
import type { DeckPatch } from '../refine-patches';
import type { PitchRefineCoordinator } from '../refine-coordinator';
import { layoutPitchPage } from '../themes';
import type { PitchDeck, PitchSlide } from '../types';

const page = (id: string): Extract<PitchSlide, { kind: 'key-points' }> => ({ id, kind: 'key-points', variant: 'structured-grid',
  title: '核对项目进度', points: [{ heading: '验收', body: '先复核交付记录。' }] });
const deck = (...slides: PitchSlide[]): PitchDeck => ({ title: '租赁方案', themeId: 'colliers-official', scenario: 'site-selection', slides });
const instruction = (slides: PitchSlide[], text: string, scope: 'slide' | 'deck' = 'slide') => ({
  deck: deck(...slides), activeSlideId: slides[0].id, instruction: text, scope,
});
const patch = (...patches: DeckPatch[]) => vi.fn<PitchRefineWritingPort>().mockResolvedValue({ patches });

describe('精修核心数据页', () => {
  const chart: Extract<PitchSlide, { kind: 'chart-insight' }> = { id: 'chart', title: '比较年度交付情况',
    sourceNote: '已确认数据', kind: 'chart-insight', variant: 'wide-chart',
    chart: { type: 'bar', categories: ['一季度', '二季度'], series: [{ name: '交付量', values: [130, 170] }], unit: '件' },
    insights: [{ heading: '复核', body: '先核实季末验收记录' }],
  };

  it('同页改图、推荐和结论，保留原数据和来源', async () => {
    const write = patch({ op: 'set_data_presentation', slideId: chart.id, presentation: { chartType: 'horizontal-bar', recommendedIndex: 1 } },
      { op: 'update_slide_fields', slideId: chart.id, fields: { subtitle: '优先核实期末验收记录' } });
    const result = await refinePitchDeck(instruction([chart], '改成横向条形图并高亮二季度，补充结论'), { write });
    expect(result.deck.slides[0]).toMatchObject({ subtitle: '优先核实期末验收记录', sourceNote: '已确认数据',
      chart: { ...chart.chart, type: 'horizontal-bar', focusIndex: 1 } });
  });

  it('拒绝模型篡改底表字段和误选高亮', async () => {
    const original = instruction([chart], '改成横向条形图并高亮二季度');
    await expect(refinePitchDeck(original, { write: patch({ op: 'set_data_presentation', slideId: chart.id,
      presentation: { chartType: 'horizontal-bar', recommendedIndex: 0 } }) })).resolves.toMatchObject({ deck: original.deck, rejected: true });
    await expect(refinePitchDeck(original, { write: patch({ op: 'update_slide_fields', slideId: chart.id,
      fields: { 'chart.series.0.values.0': '200' } }) })).resolves.toMatchObject({ deck: original.deck, rejected: true });
  });

  it('拒绝折线图分类高亮，允许只改为折线图', async () => {
    const original = instruction([chart], '改成折线图并高亮二季度');
    await expect(refinePitchDeck(original, { write: patch({ op: 'set_data_presentation', slideId: chart.id,
      presentation: { chartType: 'line', recommendedIndex: 1 } }) })).resolves.toMatchObject({ deck: original.deck, rejected: true });
    await expect(refinePitchDeck(instruction([chart], '改成折线图'), { write: patch({ op: 'set_data_presentation', slideId: chart.id,
      presentation: { chartType: 'line' } }) })).resolves.toMatchObject({ deck: { slides: [{ chart: { type: 'line' } }] } });
  });

  it('单列顾问备注和楼宇画册首选保持原楼宇资料', async () => {
    const comparison: PitchSlide = { id: 'compare', title: '两案比选', kind: 'comparison', variant: 'matrix-table',
      columns: [{ key: 'count', label: '已验收', numeric: true }], options: ['东区', '西区'].map((name, index) => ({
        name, values: { count: 12 + index },
      })) };
    const notes = await refinePitchDeck(instruction([comparison], '请添加对比备注列'), { write: patch({ op: 'set_data_presentation',
      slideId: 'compare', presentation: { remarkColumn: { label: '顾问备注', values: ['确认交付清单', '核对验收安排'] } } }) });
    expect(notes.deck.slides[0]).toMatchObject({ kind: 'comparison', variant: 'matrix-table', columns: [
      comparison.columns[0], { label: '顾问备注', commentary: true },
    ], options: [{ values: { count: 12, 'advisor-comment': '确认交付清单' } }, { values: { count: 13 } }] });
    expect(layoutPitchPage(notes.deck, notes.deck.slides[0], 0).marks).toContainEqual(expect.objectContaining({ kind: 'table',
      columns: expect.arrayContaining([expect.objectContaining({ label: '顾问备注' })]), rows: [['东区', '12', '确认交付清单'], ['西区', '13', '核对验收安排']],
    }));
    const gallery: PitchSlide = { id: 'gallery', title: '楼宇画像', kind: 'property-gallery', variant: 'three-up-cards',
      properties: ['东区', '西区'].map((name, index) => ({ name, facts: [
        { label: '核验面积', value: `${500 + index * 100} ㎡` }, { label: '交付方式', value: '现状交付' },
      ] })) };
    const recommended = await refinePitchDeck(instruction([gallery], '将西区标记为首选'), { write: patch({ op: 'set_data_presentation',
      slideId: gallery.id, presentation: { recommendedIndex: 1 } }) });
    expect(recommended.deck.slides[0]).toMatchObject({ properties: [{ ...gallery.properties[0], recommended: false },
      { ...gallery.properties[1], recommended: true }] });
  });

  it('推荐从甲楼换为乙楼时只接受目标楼，取消甲楼推荐时只清除该推荐', async () => {
    const gallery: PitchSlide = {
      id: 'gallery', title: '楼宇画像', kind: 'property-gallery', variant: 'three-up-cards',
      properties: ['甲楼', '乙楼'].map((name, index) => ({
        name, recommended: index === 0, facts: [{ label: '核验面积', value: '500 ㎡' }, { label: '交付方式', value: '现状交付' }],
      })),
    };
    const change = (text: string, recommendedIndex: number | null) => refinePitchDeck(instruction([gallery], text), {
      write: patch({ op: 'set_data_presentation', slideId: 'gallery', presentation: { recommendedIndex } }),
    });
    await expect(change('把推荐从甲楼换为乙楼', 0)).resolves.toMatchObject({ deck: deck(gallery), rejected: true });
    await expect(change('把推荐从甲楼换为乙楼', 1)).resolves.toMatchObject({
      deck: { slides: [{ properties: [{ recommended: false }, { recommended: true }] }] },
    });
    await expect(change('取消甲楼推荐', 0)).resolves.toMatchObject({ deck: deck(gallery), rejected: true });
    await expect(change('取消乙楼推荐', null)).resolves.toMatchObject({ deck: deck(gallery), rejected: true });
    await expect(change('取消甲楼推荐', null)).resolves.toMatchObject({
      deck: { slides: [{ properties: [{ recommended: false }, { recommended: false }] }] },
    });
  });

  it('情景假设独立于官方基准，并校验用户指定的面积和租期', async () => {
    const cost: PitchSlide = { kind: 'cost-model', id: 'cost', title: '租期支出测算', variant: 'executive-ledger',
      assumptions: { areaSqm: 1000, termMonths: 36, fitOutPerSqm: 250, depositMonths: 2 }, candidates: [{
        buildingName: '东区', submarket: '国贸', quoteRentPerSqmDay: 6, managementFeePerSqmMonth: 25,
        rentFreeMonths: 2, annualEscalationPct: 1,
      }], sourceNote: '正式报价汇总' };
    const request = instruction([cost], '按 1200 平方米、租期 5 年做情景测算');
    const withTerm = (termMonths: number) => patch({ op: 'set_data_presentation', slideId: 'cost',
      presentation: { scenarioAssumptions: { areaSqm: 1200, termMonths } } });
    await expect(refinePitchDeck(request, { write: withTerm(60) })).resolves.toMatchObject({ deck: { slides: [{
      ...cost, scenarioAssumptions: { areaSqm: 1200, termMonths: 60 },
    }] } });
    await expect(refinePitchDeck(request, { write: withTerm(72) })).resolves.toMatchObject({ deck: request.deck, rejected: true });
    const reset = instruction([{ ...cost, scenarioAssumptions: { areaSqm: 1200, termMonths: 60 } }], '恢复基准');
    const resetPatch = patch({ op: 'set_data_presentation', slideId: 'cost', presentation: { scenarioAssumptions: null } });
    const restored = await refinePitchDeck(reset, { write: resetPatch });
    expect(restored).toMatchObject({ deck: deck(cost) });
    expect(restored.deck.slides[0]).not.toHaveProperty('scenarioAssumptions', { areaSqm: 1200, termMonths: 60 });
  });
});

describe('整套精修与讲稿', () => {
  it.each([['30 秒', 110], ['三分钟', 660]])('只改讲稿并按时长 %s 控制，对来源页和未核实数字保持保护', async (duration, maxLength) => {
    const first = { ...page('first'), speakerNotes: '先复核交付记录。请负责人同步进展。' };
    const pinned = { ...page('handoff-reference-1'), speakerNotes: '先读审批附件。' };
    const input = instruction([first, pinned], `整套口播讲稿控制在 ${duration}`, 'deck');
    const write = vi.fn<PitchRefineWritingPort>().mockResolvedValueOnce({ 's0.speakerNotes': '先复核交付记录。\n请负责人同步进展。' });
    const result = await refinePitchDeck(input, { write });
    expect(write).toHaveBeenCalledWith(expect.objectContaining({ notesOnly: true, slots: [{ path: 's0.speakerNotes',
      text: first.speakerNotes, kind: first.kind, maxLength }] }));
    expect(result.deck.slides).toEqual([{ ...first, speakerNotes: '先复核交付记录。\n请负责人同步进展。' }, pinned]);
    write.mockResolvedValueOnce({ 's0.speakerNotes': '这季度交付了 998 件。' });
    await expect(refinePitchDeck(input, { write })).resolves.toMatchObject({ deck: input.deck, rejected: true });
  });

  it('协调器漏页回退。完整指南分发给同时运行的工人', async () => {
    const slides = Array.from({ length: 8 }, (_, index) => page(`p${index}`));
    const input = instruction(slides, '整套按管理层口吻重写', 'deck');
    const pages = slides.map((_, index) => ({ index, role: `整理本页交付进度`, avoid: '付款流程交由其他章节' }));
    const guide = { audienceFocus: '管理层审批', terminology: ['阶段验收'], pages };
    const coordinate = vi.fn<PitchRefineCoordinator>().mockResolvedValueOnce({ ...guide, pages: pages.slice(1) }).mockResolvedValueOnce(guide);
    const write = vi.fn<PitchRefineWritingPort>();
    await expect(refinePitchDeck(input, { coordinate, write })).resolves.toMatchObject({ rejected: true, deck: input.deck });
    expect(write).not.toHaveBeenCalled();
    let release!: () => void;
    const waitForBoth = new Promise<void>(resolve => { release = resolve; });
    write.mockImplementation(async ({ slots }) => {
      if (write.mock.calls.length === 2) release();
      await waitForBoth;
      return { [slots[0].path]: '先明确阶段验收安排' };
    });
    const result = await refinePitchDeck(input, { coordinate, write });
    expect(result.affectedSlideIds).toEqual(['p0', 'p4']);
    expect(write.mock.calls[0][0].editGuide).toEqual({ ...guide, pages: pages.slice(0, 4) });
    expect(write.mock.calls[1][0].editGuide).toEqual({ ...guide, pages: pages.slice(4) });
  });
});
