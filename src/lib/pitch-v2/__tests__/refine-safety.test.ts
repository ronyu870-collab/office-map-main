import { describe, expect, it, vi } from 'vitest';
import { refinePitchDeck, type PitchRefineTurn, type PitchRefineWritingPort, type RefinePitchRequest } from '../refine';
import type { PitchDeck, PitchSlide } from '../types';
import { auditPitchDeck, hasPitchVisualRegression } from '../visual-audit';

const page = (id: string): Extract<PitchSlide, { kind: 'key-points' }> => ({
  id, title: '交付与风险', kind: 'key-points', variant: 'structured-grid',
  points: [{ heading: '交付', body: '请复核交付记录。' }, { heading: '风险', body: '请同步阻塞和负责人。' }],
});

const draft = (...ids: string[]): PitchDeck => ({
  title: '经营复盘', themeId: 'colliers-official', scenario: 'project-review',
  slides: ids.map(page),
});

const refine = (deck: PitchDeck, activeSlideId: string, instruction: string, options: Partial<RefinePitchRequest> = {}) =>
  ({ deck, activeSlideId, instruction, scope: 'slide' as const, ...options });

describe('精修历史与场景隔离', () => {
  const confirmed = '已完成 247 个交付节点。';
  const history: PitchRefineTurn[] = [
    { instruction: '面向管理层改口吻', summary: '确认规模与阶段', scope: 'deck', slideId: 'a' },
    { instruction: '重写这页。补充材料：' + confirmed, summary: '确认交付实绩 ' + confirmed, scope: 'slide', slideId: 'a' },
  ];

  it('另一页跟进可继承受众，但历史补充记录不能送模或作为该页的事实', async () => {
    const deck = draft('a', 'b');
    const write = vi.fn<PitchRefineWritingPort>().mockResolvedValue({ 'points.0.body': confirmed });
    const result = await refinePitchDeck(refine(deck, 'b', '照上次重写', { history }), { write });
    expect(write).toHaveBeenCalledWith(expect.objectContaining({ audience: 'management',
      history: [{ instruction: '面向管理层改口吻', summary: '', scope: 'deck' }] }));
    expect(result).toMatchObject({ deck, rejected: true });
  });

  it('同页跟进仍可确切引用此前补充的事实', async () => {
    const deck = draft('a', 'b');
    const write = vi.fn<PitchRefineWritingPort>().mockResolvedValue({ 'points.0.body': confirmed });
    const result = await refinePitchDeck(refine(deck, 'a', '照上次重写', { history }), { write });
    expect(write.mock.calls[0][0].history?.at(-1)).toMatchObject({ instruction: expect.stringContaining(confirmed) });
    expect(result.deck.slides[0]).toMatchObject({ points: [{ body: confirmed }, { body: '请同步阻塞和负责人。' }] });
    expect(result.deck.slides[1]).toEqual(deck.slides[1]);
  });

  it('按双语字段名隔离已成稿的联系人姓名，仍可改项目负责人描述', async () => {
    const slide: PitchSlide = { id: 'a', title: '交付分工', kind: 'freeform', variant: 'two-column-story', sections: [
      { heading: '联系人 / Point of contact', body: '张三' },
      { heading: '项目负责人 / Project lead', body: '李四负责交付。' },
    ] };
    const deck = { ...draft('a'), slides: [slide] };
    const write = vi.fn<PitchRefineWritingPort>().mockResolvedValue({
      'sections.1.body': '李四协调项目交付。',
    });
    const result = await refinePitchDeck(refine(deck, 'a', '重写分工描述'), { write });
    const [sent] = write.mock.calls[0];
    expect(sent.slots).toContainEqual(expect.objectContaining({ path: 'sections.1.body', text: '李四负责交付。' }));
    expect(JSON.stringify(sent)).not.toMatch(/张三|sections\.0\./);
    expect(result.deck.slides[0]).toMatchObject({ sections: [slide.sections[0], { body: '李四协调项目交付。' }] });
    write.mockResolvedValueOnce({ 'sections.0.body': '赵五', 'sections.1.body': '李四协调项目交付。' });
    await expect(refinePitchDeck(refine(deck, 'a', '重写分工描述'), { write }))
      .resolves.toMatchObject({ deck, rejected: true, affectedSlideIds: [] });
  });

  it.each([
    '加一页北京甲级办公空间空置率26%',
    'Add a slide on Grade A office space vacancy rates in Beijing',
    '根据甲级办公空间空置情况重写本页',
  ])('非商办不插入办公市场指令或发送给模型：%s', async instruction => {
    const deck = draft('a');
    const write = vi.fn<PitchRefineWritingPort>();
    const result = await refinePitchDeck(refine(deck, 'a', instruction), { write });
    expect(write).not.toHaveBeenCalled();
    expect(result).toMatchObject({ deck, rejected: true });
  });

  it.each(['北京甲级办公空间的空置率继续上升', 'Grade A office space vacancy rates in Beijing kept rising'])(
    '非商办不接收模型擅自添加的市场趋势：%s', async body => {
      const deck = draft('a');
      const write = vi.fn<PitchRefineWritingPort>().mockResolvedValue({ 'points.0.body': body });
      const result = await refinePitchDeck(refine(deck, 'a', '继续改写'), { write });
      expect(write).toHaveBeenCalledOnce();
      expect(result).toMatchObject({ deck, rejected: true });
    },
  );
});

describe('精修失败按整次回滚', () => {
  it.each([
    ['超时', () => Promise.reject(new Error('MODEL_TIMEOUT'))],
    ['异常结构', () => Promise.resolve({ 's4.title': { text: '新的标题' } })],
    ['无有效字段', () => Promise.resolve({ unknown: '无可回填正文' })],
    ['只返回办公市场污染', () => Promise.resolve({ 's4.points.0.body': 'Grade A office vacancy rates in Beijing kept rising' })],

  ] as const)('五页请求第二批%s时保留首批页面的原稿', async (_case, secondBatch) => {
    const deck = draft('a', 'b', 'c', 'd', 'e');
    const write = vi.fn<PitchRefineWritingPort>().mockResolvedValueOnce({ 's0.title': '核对工作安排' })
      .mockImplementationOnce(secondBatch);
    const result = await refinePitchDeck(refine(deck, 'a', '整套重写'), { write });
    expect(write).toHaveBeenCalledTimes(2);
    expect(result).toMatchObject({ deck, rejected: true, affectedSlideIds: [], summary: expect.stringContaining('保留原稿') });
  });

  it('后续批次有数字冲突时保留已验证的其他页', async () => {
    const deck = draft('a', 'b', 'c', 'd', 'e');
    const write = vi.fn<PitchRefineWritingPort>().mockResolvedValueOnce({ 's0.title': '核对工作安排' })
      .mockResolvedValueOnce({ 's4.points.0.body': '预计完成 999 个试点。' });
    const result = await refinePitchDeck(refine(deck, 'a', '整套重写'), { write });
    expect(result.affectedSlideIds).toEqual(['a']);
    expect(result.deck.slides[4]).toEqual(deck.slides[4]);
  });

  it('后续批次正常返回空对象时可应用先前改稿', async () => {
    const deck = draft('a', 'b', 'c', 'd', 'e');
    const write = vi.fn<PitchRefineWritingPort>().mockResolvedValueOnce({ 's0.title': '核对工作安排' }).mockResolvedValueOnce({});
    const result = await refinePitchDeck(refine(deck, 'a', '整套重写'), { write });
    expect(result).toMatchObject({ mode: 'ai', affectedSlideIds: ['a'] });
  });

  it('单页模型不可用时保留原有的本地精简', async () => {
    const original = '先复核交付记录和验收清单。随后对照项目计划向相关团队确认验收范围与复核安排，并记录责任边界。';
    const slide = { ...page('a'), points: [{ heading: '交付', body: original }] };
    const deck = { ...draft('a'), slides: [slide] };
    const write = vi.fn<PitchRefineWritingPort>().mockResolvedValue(undefined);
    const result = await refinePitchDeck(refine(deck, 'a', '再简短一点'), { write });
    expect(result).toMatchObject({ mode: 'structured', affectedSlideIds: ['a'],
      deck: { slides: [{ points: [{ body: '先复核交付记录和验收清单。' }] }] } });
  });

  it('溢出移到同页另一文本框时，即使页级问题相同也退回原稿', async () => {
    const body = '对照交付结果确认实施范围和责任人'.repeat(7);
    const short = '请复核交付记录。';
    const slide: PitchSlide = {
      ...page('a'), variant: 'numbered-cards',
      points: Array.from({ length: 6 }, (_, index) => ({ heading: '交付', body: index === 0 ? body : short })),
    };
    const deck = { ...draft('a'), slides: [slide] };
    const swapped = { ...deck, slides: [{ ...slide,
      points: slide.points.map((point, index) => ({ ...point, body: index === 1 ? body : short })),
    }] };
    const baseIssues = auditPitchDeck(deck);
    expect(body.length).toBeLessThanOrEqual(132);
    expect(baseIssues).toContainEqual(expect.objectContaining({ kind: 'text-overflow' }));
    expect(auditPitchDeck(swapped)).toEqual(baseIssues);
    expect(hasPitchVisualRegression(deck, swapped)).toBe(true);

    const write = vi.fn<PitchRefineWritingPort>().mockResolvedValue({ 'points.0.body': short, 'points.1.body': body });
    await expect(refinePitchDeck(refine(deck, 'a', '润色正文'), { write }))
      .resolves.toMatchObject({ deck, rejected: true, affectedSlideIds: [] });
  });
});
