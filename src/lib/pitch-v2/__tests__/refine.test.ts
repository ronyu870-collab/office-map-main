import { describe, expect, it, vi } from 'vitest';
import { collectPitchGaps } from '../refine-gaps';
import { refinePitchDeck, type PitchRefineWritingPort, type RefinePitchRequest } from '../refine';
import type { PitchDeck, PitchSlide } from '../types';
import { auditPitchDeck } from '../visual-audit';

const brief: PitchSlide = {
  id: 'operations', title: '交付进展', kind: 'freeform', variant: 'two-column-story',
  sourceNote: '资料 · 经营纪要',
  sections: [
    { heading: '当前工作', body: '完成 12 个试点。先总结经验。' },
    { heading: '关键风险', body: '逐一确认未关闭问题。' },
  ],
};
const makeDeck = (slides: PitchSlide[] = [brief]): PitchDeck => ({
  title: '经营汇报', themeId: 'colliers-official', scenario: 'executive-report', slides,
});

const call = (instruction: string, options: Partial<RefinePitchRequest> = {}): RefinePitchRequest => ({
  deck: makeDeck(), activeSlideId: brief.id, scope: 'slide', instruction, ...options,
});

const property: PitchSlide = {
  id: 'property', kind: 'spotlight', variant: 'data-only', title: '国贸三期的租金与空置率', buildingName: '国贸三期',
  facts: [{ label: '净有效租金', value: '265 元/㎡/月' }, { label: '空置率', value: '8%' }],
  highlights: [{ heading: '交付核对', body: '连续楼层和交付时间需向业主确认。' }],
  sourceNote: '2026-Q2 · 模拟数据',
};
const propertyDeck = { title: '办公选址', themeId: 'colliers-official', scenario: 'site-selection', slides: [property, brief] } satisfies PitchDeck;
const editPropertyTitle = (instruction: string) => call(instruction, { deck: propertyDeck, activeSlideId: property.id });

describe('画布连续精修', () => {
  it.each([
    ['只改当前这页标题，把楼名与核查重点说清楚，正文和原有数字、图片及来源全部保留。', '国贸三期：看房先核对同层面积与交付'],
    ['润色当前这页标题，保留国贸三期、租金与空置率，正文和数字不变。', '国贸三期｜租金与空置率'],
  ])('只生成标题字段，合法楼宇专名与摘要首次通过', async (instruction, title) => {
    const write = vi.fn<PitchRefineWritingPort>().mockResolvedValue({ title });
    const result = await refinePitchDeck(editPropertyTitle(instruction), { write });
    expect(write).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ slots: [
      expect.objectContaining({ path: 'title', text: property.title }),
    ] }));
    expect(result.rejected).toBeUndefined();
    expect(result.deck.slides).toEqual([{ ...property, title }, brief]);
  });

  it.each([
    '国贸三期净有效租金 285 元/㎡/月',
    '国贸三期净有效租金 265 元/㎡/天',
    '国贸三期折算净有效租金 265 元/㎡/月',
    '国贸四期的租金与空置率',
    '华辰中心的租金与空置率',
    '国贸三期已经交付',
    '国贸三期高力国际正式季度数据',
    '国贸三期：腾讯入驻',
    '国贸三期：业主破产',
    '国贸三期：已租罄',
    '国贸三期：核对腾讯入驻情况',
  ])('保持原稿并拒绝标题引入新的数字、口径或楼宇 %s', async title => {
    const result = await refinePitchDeck(editPropertyTitle('只改当前这页标题'), { write: vi.fn().mockResolvedValue({ title }) });
    expect(result).toMatchObject({ rejected: true, deck: propertyDeck });
  });

  it('阻止标题请求修改正文槽位', async () => {
    const write = vi.fn<PitchRefineWritingPort>().mockResolvedValue({
      title: '国贸三期｜租金与空置率', 'highlights.0.body': '请先确认无障碍设施。',
    });
    const result = await refinePitchDeck(editPropertyTitle('只改当前这页标题'), { write });
    expect(result).toMatchObject({ rejected: true, deck: propertyDeck });
  });

  it('私密稿改标题时，正文只用于本地核对', async () => {
    const write = vi.fn<PitchRefineWritingPort>().mockResolvedValue({ title: '国贸三期｜租金与空置率' });
    const request = editPropertyTitle('只改当前这页标题');
    const result = await refinePitchDeck({ ...request, deck: { ...request.deck, privateBrief: true } }, { write });
    expect(result.rejected).toBeUndefined();
    expect(JSON.stringify(write.mock.calls[0][0])).not.toMatch(/连续楼层|265|blockEvidence/);
  });

  it.each([
    ['整套换成给 CFO 看的口吻', 'cfo'],
    ['面向管理层改口吻', 'management'],
    ['改成给业主看的语气', 'owner'],
  ] as const)('按受众换口吻，保护事实原句及来源：%s', async (instruction, audience) => {
    const write = vi.fn<PitchRefineWritingPort>().mockResolvedValue({
      's0.sections.0.body': '完成 12 个试点。请确认本期验收范围。',
    });
    const result = await refinePitchDeck(call(instruction, { scope: 'deck' }), { write });
    expect(write).toHaveBeenCalledWith(expect.objectContaining({ scope: 'deck', scenario: 'executive-report', audience }));
    expect(result).toMatchObject({ mode: 'ai', affectedSlideIds: [brief.id], deck: { slides: [
      { sourceNote: brief.sourceNote, sections: [
        { body: '完成 12 个试点。请确认本期验收范围。' },
        { body: '逐一确认未关闭问题。' },
      ] },
    ] } });
  });

  it('跟进最近六轮，带上 scenario、受众和当前页范围', async () => {
    const history = Array.from({ length: 7 }, (_, i) => ({ instruction: '短一些', summary: '上轮结果 ' + i }));
    history[6].instruction = '面向管理层';
    const write = vi.fn<PitchRefineWritingPort>()
      .mockResolvedValue({ title: '确认试点验收范围' });
    const other: PitchSlide = { ...brief, id: 'elsewhere' };
    const result = await refinePitchDeck(call('按刚才说的改这页', { deck: makeDeck([other, brief]),
      scope: 'deck', history, scenario: 'site-selection' }), { write });
    expect(write).toHaveBeenCalledWith(expect.objectContaining({ scenario: 'executive-report', audience: 'management',
      scope: 'slide', history: history.slice(-6).map(({ instruction }) => ({ instruction, summary: '' })) }));
    expect(result.deck.slides[0]).toEqual(other);
    expect(result.deck.slides[1].title).toBe('确认试点验收范围');
  });

  it('历史和模型输出过滤联络信息、讲稿与写字楼污染', async () => {
    const write = vi.fn<PitchRefineWritingPort>().mockResolvedValue({
      title: '优先核对候选办公楼的通勤动线',
      'sections.0.heading': 'Verify the shortlist of office buildings',
      'sections.1.body': '发送到 private@example.com',
    });
    const deck = makeDeck([{ ...brief, speakerNotes: '本页不公开的口播话术' }]);
    const result = await refinePitchDeck(call('继续用之前的语气重写', { deck,
      history: [
        { instruction: '上轮联系 private@example.com', summary: '空' },
        { instruction: '继续用本页不公开的口播话术', summary: '空' },
        { instruction: '新的写字楼租金分析', summary: '空' },
        { instruction: '面向管理层', summary: '涉及 13912345678' },
      ] }), { write });
    expect(write).toHaveBeenCalledWith(expect.objectContaining({ history: [{ instruction: '面向管理层', summary: '' }] }));
    expect(result).toMatchObject({ deck, rejected: true });
  });

  it('场景未落盘的老商办成稿可以使用请求传入的明确场景', async () => {
    const deck = { ...makeDeck(), title: '汇报材料', scenario: undefined };
    const write = vi.fn<PitchRefineWritingPort>().mockResolvedValue({ title: '楼宇筛选' });
    const result = await refinePitchDeck(call('重写顾问判断', { deck, scenario: 'site-selection' }), { write });
    expect(write).toHaveBeenCalledWith(expect.objectContaining({ scenario: 'site-selection' }));
    expect(result.deck.slides[0].title).toBe('楼宇筛选');
  });

  it('根据经营纪要深写单页并切换版式，只引用文字中确切给出的新数字', async () => {
    const page: PitchSlide = {
      id: 'brief', kind: 'key-points', variant: 'structured-grid', title: '交付',
      sourceNote: '资料 · 经营纪要', points: [{ heading: '验收', body: '完成 12 个试点。先总结。' }],
    };
    const write = vi.fn<PitchRefineWritingPort>().mockResolvedValue({
      'points.0.body': '完成 12 个试点。下期确认 8 个复核名额。',
    });
    const result = await refinePitchDeck(call('换成编号简报版式并重写这页。补充材料：下期确认 8 个复核名额。', {
      deck: makeDeck([page, brief]), activeSlideId: page.id,
    }), { write });
    expect(result.affectedSlideIds).toEqual([page.id]);
    expect(result.deck.slides[0]).toMatchObject({
      variant: 'numbered-brief', sourceNote: page.sourceNote,
      points: [{ heading: '验收', body: '完成 12 个试点。下期确认 8 个复核名额。' }],
    });
    expect(result.deck.slides[1]).toEqual(brief);
  });

  it('控页保护封面、封底、降级摘要、关键判断和交接来源', async () => {
    const pages: PitchSlide[] = [
      { id: 'cover', kind: 'cover', variant: 'minimal-center', title: '经营进展', recommendation: '按期推进' },
      { ...brief, id: 'summary', title: '交付安排' },
      { ...brief, id: 'decision-critical', title: '需要批准资源' },
      { ...brief, id: 'handoff-reference-1', title: '审批原件' },
      { ...brief, id: 'ai-reference', title: '跨模块原件' },
      ...Array.from({ length: 6 }, (_, i) => ({ ...brief, id: 'detail-' + i })),
      { id: 'close', kind: 'closing-contact', variant: 'contact', title: '沟通', contacts: [] },
    ];
    const deck = { ...makeDeck(pages), handoffFingerprint: 'a'.repeat(64) };
    const result = await refinePitchDeck(call('整体压到八页', { deck, activeSlideId: 'detail-3' }));
    expect(result.appliedScope).toBe('deck');
    expect(result.deck.slides).toHaveLength(8);
    expect(result.deck.handoffFingerprint).toBe(deck.handoffFingerprint);
    const protectedPages = pages.filter(page => !page.id.startsWith('detail'));
    expect(result.deck.slides.filter(page => !page.id.startsWith('detail'))).toEqual(protectedPages);
    const active = { deck, activeSlideId: 'detail-3' };
    await expect(refinePitchDeck(call('整体压到 5 页', active))).resolves.toMatchObject({ deck, rejected: true });
    await expect(refinePitchDeck(call('把这页压到 1 页', active))).resolves.toMatchObject({ deck, rejected: true });
    await expect(refinePitchDeck(call('压到 8 页', active))).resolves.toMatchObject({ deck, rejected: true });
    await expect(refinePitchDeck(call('压到 8 页', { ...active, scope: 'deck' }))).resolves.toMatchObject({ appliedScope: 'deck' });
  });

  it('增加页数时拆分真实内容，页数超出可拆内容则保留原稿', async () => {
    const deck = makeDeck();
    const result = await refinePitchDeck(call('整体扩到 2 页', { deck }));
    expect(result.deck.slides).toHaveLength(2);
    expect(result.deck.slides.flatMap(slide => slide.kind === 'freeform' ? slide.sections : [])).toEqual(brief.sections);
    await expect(refinePitchDeck(call('整体扩到 3 页', { deck }))).resolves.toMatchObject({ deck, rejected: true });
  });

  it('超长字段保留原文，其他页面合法编辑继续生效', async () => {
    const deck = makeDeck([brief, { ...brief, id: 'additional' }]);
    const write = vi.fn<PitchRefineWritingPort>().mockResolvedValue({
      's0.title': '可正常应用的新标题',
      's1.sections.1.body': '这段文字很长'.repeat(50),
    });
    const result = await refinePitchDeck(call('整套深写', { deck, scope: 'deck' }), { write });
    expect(result.affectedSlideIds).toEqual([brief.id]);
    expect(result.deck.slides[0].title).toBe('可正常应用的新标题');
    expect(result.deck.slides[1]).toEqual(deck.slides[1]);
  });

  it('只修复冲突的数字句，保留同段的其他改写', async () => {
    const result = await refinePitchDeck(call('精修本页'), { write: async () => ({
      'sections.0.body': '完成 999 个试点。先确认验收范围。',
    }) });
    expect(result.deck.slides[0]).toMatchObject({ sections: [{ body: '完成 12 个试点。先确认验收范围。' }, brief.sections[1]] });
  });

  it('检查实际版式容量，拒绝长度合规但会加重原有溢出的改写', async () => {
    const page: PitchSlide = { id: 'dense', kind: 'key-points', variant: 'numbered-cards', title: '要点',
      points: Array.from({ length: 6 }, () => ({ heading: '风险', body: '跨团队同步风险和阶段安排'.repeat(6) })) };
    const deck = makeDeck([page]);
    const body = '请同步跟进交付风险、影响范围、整改进度与后续事项。'.repeat(5);
    expect(body.length).toBeLessThanOrEqual(132);
    expect(auditPitchDeck(deck)).toContainEqual(expect.objectContaining({ kind: 'text-overflow' }));
    const write = vi.fn<PitchRefineWritingPort>().mockResolvedValue({ 'points.0.body': body });
    await expect(refinePitchDeck(call('润色主要风险', { deck, activeSlideId: page.id }), { write }))
      .resolves.toMatchObject({ deck, rejected: true, summary: expect.stringContaining('排版异常') });
  });

  it('取消会中止正在写作的请求，而且不处理后续批次', async () => {
    const controller = new AbortController();
    const deck = makeDeck(Array.from({ length: 20 }, (_, i) => ({ ...brief, id: 'page-' + i })));
    let start: () => void = () => {};
    const writing = new Promise<void>(resolve => { start = resolve; });
    const signals: AbortSignal[] = [];
    const write = vi.fn<PitchRefineWritingPort>(async ({ signal }) => {
      signals.push(signal!);
      if (signals.length === 3) start();
      return new Promise(() => {});
    });
    const result = refinePitchDeck(call('按管理层口吻重写整套', { deck, scope: 'deck', activeSlideId: 'page-0' }), { write, signal: controller.signal });
    await writing;
    const aborted = expect(result).rejects.toMatchObject({ name: 'AbortError' });
    controller.abort();
    await aborted;
    expect(signals.every(signal => signal.aborted)).toBe(true);
    expect(write).toHaveBeenCalledTimes(3);
  });
});

describe('一句话回填', () => {
  it('改团队负责人三个字段，保留其他人员和资历并脱敏', async () => {
    const members = [
      { name: '待补充', title: '待核实', roleTag: '交付负责人', experience: '待补充', credentials: ['专业资历'], lead: true },
      { name: '李四', title: '经理', roleTag: '运营', experience: '8 年', credentials: ['现场管理'] },
      { name: '王五', title: '顾问', roleTag: '支持', experience: '5 年', credentials: ['审核'] },
    ];
    const team: PitchSlide = { id: 'team', kind: 'team-roster', variant: 'advisory-grid', title: '责任分工', members };
    const deck = makeDeck([team]);
    const write = vi.fn<PitchRefineWritingPort>();
    const result = await refinePitchDeck(call('把团队负责人改成张三、执行董事、15 年经验，手机号 13912345678，邮箱 private@example.com', {
      deck, activeSlideId: team.id,
    }), { write });
    expect(write).not.toHaveBeenCalled();
    expect(result.deck.slides[0]).toEqual({ ...team, members: [{ ...members[0], name: '张三', title: '执行董事', experience: '15 年经验' }, ...members.slice(1)] });
    expect(JSON.stringify(result)).not.toMatch(/13912345678|private@example.com/);
  });

  it('自由版的团队负责人准确回填对应正文，不影响同页其它说明', async () => {
    const page = { ...brief, sections: [{ heading: '团队负责人', body: '待补充' }, brief.sections[1]] };
    const result = await refinePitchDeck(call('把团队负责人改成张三、执行董事、15 年经验', { deck: makeDeck([page]) }));
    expect(result.deck.slides[0]).toEqual({ ...page,
      sections: [{ heading: '团队负责人', body: '张三、执行董事、15 年经验' }, brief.sections[1]] });
  });

  it.each([
    ['zh', '主要结论待补充', '建议先验收试点'],
    ['en', 'Findings pending confirmation', 'Review the pilot before rollout'],
  ] as const)('按 %s 缺口引导完整替换生成器的封面占位', async (language, recommendation, value) => {
    const slide: PitchSlide = {
      id: 'first', kind: 'cover', variant: 'minimal-center', title: 'Project update', recommendation,
    };
    const deck = { ...makeDeck([slide]), language };
    const gap = collectPitchGaps(deck).find(item => item.path === 'recommendation')!;
    expect(gap).toBeDefined();
    const result = await refinePitchDeck(call(gap.instruction + value, { deck, activeSlideId: slide.id, gapPath: gap.path }));
    expect(result.deck.slides[0]).toMatchObject({ recommendation: value });
    expect(collectPitchGaps(result.deck)).toHaveLength(0);
  });

  it('只用确认后的数字替换单独待核实的旧值', async () => {
    const page = { ...brief, sections: [{ heading: '总支出', body: '125 万元（待核实）' }, brief.sections[1]] };
    const deck = makeDeck([page]);
    const result = await refinePitchDeck(call('总支出确定为 130 万元', { deck }));
    expect(result.deck.slides[0]).toEqual({ ...page, sections: [{ heading: '总支出', body: '130 万元' }, brief.sections[1]] });
  });

  it('回填定位拒绝旧路径或联系方式字段', async () => {
    const page = { ...brief, sections: [{ heading: '联系电话', body: '待补充' }, brief.sections[1]] };
    const deck = makeDeck([page]);
    const activeSlideId = page.id;
    for (const gapPath of ['sections.0.body', 'sections.1.body', 'constructor.prototype.value']) {
      await expect(refinePitchDeck(call('13912345678', { deck, activeSlideId, gapPath })))
        .resolves.toMatchObject({ deck, rejected: true });
    }
  });
});


describe('structural refinements', () => {
  it('moves pages and previews the resulting order without altering existing copy', async () => {
    const next: PitchSlide = { ...brief, id: 'next', title: '团队交接' };
    const deck = makeDeck([brief, next]);
    const result = await refinePitchDeck(call('把第 2 页移到第 1 页前', { deck, scope: 'deck' }));
    expect(result.deck.slides).toEqual([next, brief]);
    expect(result.affectedSlideIds).toEqual(['next', 'operations']);
    expect(deck.slides).toEqual([brief, next]);
  });

  it('fills missing detail from the current speaker notes while keeping the requested page count', async () => {
    const first = { ...brief, speakerNotes: '行政应在报到前更新访客入口，并复核门禁权限和培训场地。' };
    const next: PitchSlide = { ...brief, id: 'next', title: '团队交接' };
    const deck = makeDeck([first, next]);
    const result = await refinePitchDeck(call('这一页再详细些，保持页数', { deck }));
    expect(result.appliedScope).toBe('slide');
    expect(result.deck.slides).toHaveLength(2);
    expect(result.deck.slides[1]).toEqual(next);
    expect(JSON.stringify(result.deck.slides[0])).toContain('复核门禁权限和培训场地');
    expect(result.affectedSlideIds).toEqual([brief.id]);
  });
});
