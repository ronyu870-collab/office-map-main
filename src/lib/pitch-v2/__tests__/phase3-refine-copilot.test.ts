import { describe, expect, it, vi } from 'vitest';
import { refinePitchDeck, type PitchRefineWritingPort } from '../refine';
import { pitchRefinePatchPlanSchema, type DeckPatch } from '../refine-patches';
import type { VerifiedFactLedger } from '../fact-ledger';
import type { PitchDeck, PitchSlide } from '../types';

const body = (id: string, title = '核对交付安排'): Extract<PitchSlide, { kind: 'key-points' }> => ({
  id, title, kind: 'key-points', variant: 'structured-grid',
  points: [{ heading: '交付', body: '核对验收记录' }, { heading: '后续', body: '同步处理节点' }],
});
const deck: PitchDeck = {
  title: '项目交付复盘', themeId: 'colliers-official', scenario: 'project-review',
  slides: [body('a'), body('b'), body('c', '初稿重复内容'), body('d', '季度交付量')],
};
const source = [
  '| 季度 | 交付量（件） |',
  '| --- | --- |',
  '| 第一季 | 28 |',
  '| 第二季 | 37 |',
  '| 第三季 | 49 |',
].join('\n');
const chart = { type: 'bar' as const, categories: ['第一季', '第二季', '第三季'], unit: '件',
  series: [{ name: '交付量', values: [28, 37, 49] }] };
const deletion = { op: 'delete_slides', slideIds: ['c'] } satisfies DeckPatch;
const transform = { op: 'transform_slide_kind', slideId: 'd', kind: 'chart-insight', variant: 'wide-chart',
  content: { chart, insights: [{ heading: '执行复核', body: '对照验收表复核交付量' }] } } satisfies DeckPatch;
const title = { op: 'update_slide_fields', slideId: 'd', fields: { title: '核对各季交付情况' } } satisfies DeckPatch;
const request = (input: PitchDeck = deck, instruction = '删掉第 3 页，把第 4 页改成柱状图对比，顺便把标题写得更锋利') => ({
  deck: input, instruction, activeSlideId: 'b', scope: 'deck' as const,
  documentSource: { prompt: source },
});
const withPatches = (...patches: DeckPatch[]) => vi.fn<PitchRefineWritingPort>().mockResolvedValue({ patches });

describe('原子改稿', () => {
  it('按调整前的页码删除、跨页型转换和改标题，可一并预览', async () => {
    const write = withPatches(deletion, transform, title);
    const result = await refinePitchDeck(request(), { write });
    expect(write).toHaveBeenCalledOnce();
    expect(write.mock.calls[0][0].patchContext).toMatchObject({ pages: [
      { id: 'a', index: 1 }, { id: 'b', index: 2 }, { id: 'c', index: 3 }, { id: 'd', index: 4 },
    ], factLedger: expect.arrayContaining([expect.objectContaining({ label: '交付量', value: '49 件' })]) });
    expect(result).toMatchObject({ mode: 'ai', focusSlideId: 'd', patches: [deletion, transform, title], affectedSlideIds: ['d', 'c'] });
    expect(result.deck.slides[2]).toMatchObject({ title: '核对各季交付情况', kind: 'chart-insight', chart });
    expect(result.summary).toMatch(/删除页.*切换页型.*调整文案/);
    expect(deck.slides.map(({ id, kind }) => [id, kind])).toEqual(['a', 'b', 'c', 'd'].map(id => [id, 'key-points']));
  });

  it('仅为超长字段精确缩写一次，其余合法改动保留', async () => {
    const long = '核对验收记录并同步交付安排'.repeat(12);
    const write = withPatches(deletion, transform, { ...title, fields: { ...title.fields, 'insights.0.body': long } });
    write.mockResolvedValueOnce({ patches: [deletion, transform, { ...title, fields: { ...title.fields, 'insights.0.body': long } }] })
      .mockResolvedValueOnce({ 'insights.0.body': '按验收表核对各季交付' });
    const result = await refinePitchDeck(request(), { write });
    expect(write).toHaveBeenCalledTimes(2);
    const [repair] = write.mock.calls[1];
    expect(repair).toMatchObject({ shortenField: true, slots: [{ path: 'insights.0.body', text: long, maxLength: 132 }] });
    expect(result.deck.slides[2]).toMatchObject({ title: '核对各季交付情况', insights: [{ body: '按验收表核对各季交付' }] });
    expect(result.patches?.at(-1)).toMatchObject({ fields: { 'insights.0.body': '按验收表核对各季交付' } });
  });

  it('缩写仍超长时保留该字段原文，并应用其余已通过的修改', async () => {
    const long = '核对验收记录并同步交付安排'.repeat(13);
    const write = withPatches(deletion, transform, { ...title, fields: { ...title.fields, 'insights.0.body': long } })
      .mockResolvedValueOnce({ patches: [deletion, transform, { ...title, fields: { ...title.fields, 'insights.0.body': long } }] })
      .mockResolvedValueOnce({ 'insights.0.body': long });
    const result = await refinePitchDeck(request(), { write });
    expect(result).toMatchObject({ focusSlideId: 'd', summary: expect.stringContaining('保留 1 处原文') });
    expect(result.deck.slides[2]).toMatchObject({ title: '核对各季交付情况', insights: transform.content.insights });
  });

  it('兼容旧槽位格式，成功缩写时保留四页的合法改动', async () => {
    const long = '准确核对交付验收安排'.repeat(15);
    const write = vi.fn<PitchRefineWritingPort>()
      .mockResolvedValueOnce({ 's0.title': '先定验收口径', 's2.points.0.body': long, 's3.title': '核对各季交付情况' })
      .mockResolvedValueOnce({ 's2.points.0.body': '核对交付记录并留档' });
    const result = await refinePitchDeck(request(deck, '整套重写'), { write });
    expect(write).toHaveBeenCalledTimes(2);
    expect(result.affectedSlideIds).toEqual(['a', 'c', 'd']);
    expect(result.deck.slides[2]).toMatchObject({ points: [{ body: '核对交付记录并留档' }, expect.anything()] });
  });

  it.each([
    ['编造或错配底表数字', { ...transform, content: { ...transform.content, chart: { ...chart, series: [{ name: '交付量', values: [37, 28, 49] }] } } }],
    ['劣化画布布局', { ...title, slideId: 'b', fields: { 'points.0.body': 'W'.repeat(130) } }],
    ['覆盖同类图表数据', { ...transform, slideId: 'd', variant: 'dual-split' }],
  ] satisfies [string, DeckPatch][])('%s时回滚复合事务', async (caseName, invalid) => {
    const original = caseName === '覆盖同类图表数据' ? { ...deck, slides: [...deck.slides.slice(0, 3), {
      id: 'd', kind: 'chart-insight' as const, variant: 'wide-chart' as const, title: '季度交付量',
      chart, insights: transform.content.insights,
    }] } : deck;
    await expect(refinePitchDeck(request(original), { write: withPatches(deletion, invalid) }))
      .resolves.toMatchObject({ deck: original, rejected: true, affectedSlideIds: [] });
  });

  it('支持增页、重排、拆合及切换同页型，并禁止删除原件或清空成稿', async () => {
    const add: DeckPatch = { op: 'add_slide', slideId: 'new', anchorSlideId: 'b', position: 'after',
      kind: 'key-points', variant: 'structured-grid', content: { title: '按验收记录复核', points: body('new').points } };
    const result = await refinePitchDeck(request(deck, '新增一页，再把最后一页移到前面，拆分第 3 页，再合并第 1 页和第 2 页，最后调整版式。'),
      { write: withPatches(add, { op: 'reorder_slides', slideId: 'd', anchorSlideId: 'a', position: 'before' },
        { op: 'split_slide', slideId: 'c' }, { op: 'merge_slides', slideIds: ['a', 'b'] },
        { op: 'transform_slide_kind', slideId: 'd', kind: 'key-points', variant: 'anchor-split' }) });
    expect(result.patches?.map(patch => patch.op)).toEqual(['add_slide', 'reorder_slides', 'split_slide', 'merge_slides', 'transform_slide_kind']);
    expect(result.deck.slides.map(page => page.id)).toEqual(['d', 'a', 'new', 'c', 'c-cont']);
    const sourceDeck = { ...deck, slides: [body('handoff-reference-original'), ...deck.slides] };
    for (const slideIds of [['handoff-reference-original'], deck.slides.map(({ id }) => id)]) {
      const current = slideIds.length === 1 ? sourceDeck : deck;
      const result = await refinePitchDeck(request(current), { write: withPatches({ op: 'delete_slides', slideIds }) });
      expect(result).toMatchObject({ deck: current, rejected: true });
    }
    expect(pitchRefinePatchPlanSchema.safeParse({ patches: [{ ...add, content: { ...add.content, sourceReceipt: 'forged' } }] }).success).toBe(false);
  });
});

describe('页面改动授权', () => {
  const add: DeckPatch = { op: 'add_slide', slideId: 'new', anchorSlideId: 'b', position: 'after',
    kind: 'key-points', variant: 'structured-grid', content: { title: '归档凭证清单', points: body('new').points } };

  it.each([
    { op: 'delete_slides', slideIds: ['b'] },
    { op: 'reorder_slides', slideId: 'b', anchorSlideId: 'a', position: 'before' },
    { op: 'split_slide', slideId: 'b' },
    add,
    { op: 'merge_slides', slideIds: ['a', 'b'] },
  ] satisfies DeckPatch[])('只要求换页型时拒绝模型擅自提出 $op', async patch => {
    const result = await refinePitchDeck(request(deck, '把第 2 页改成要点页'),
      { write: withPatches({ ...transform, slideId: 'b' }, patch) });
    expect(result).toMatchObject({ deck, rejected: true });
  });

  it.each(['删除第 2 页的重复标题', '删除第 2 页和第 3 页的重复标题'])('将「%s」作为文案改动处理', async instruction => {
    const result = await refinePitchDeck(request(deck, instruction), { write: withPatches({ ...deletion, slideIds: ['b'] }) });
    expect(result).toMatchObject({ deck, rejected: true });
    const copy = await refinePitchDeck(request(deck, instruction), { write: withPatches({ ...title, slideId: 'b' }) });
    expect(copy.deck.slides.map(page => page.id)).toEqual(deck.slides.map(page => page.id));
    expect(copy.deck.slides[1].title).toBe(title.fields.title);
  });

  it.each(['删除第 2 页和第 3 页，再把第 4 页改成柱状图对比', '删除第 2 页、第 3 页，再把第 4 页改成柱状图对比',
    'Delete slides 2 and 3, then turn slide 4 into a bar chart'])('仅在删除子句解析并列页码：%s', async instruction => {
    const result = await refinePitchDeck(request(deck, instruction), { write: withPatches({ ...deletion, slideIds: ['b', 'c'] }, transform) });
    expect(result.deck.slides.map(({ id, kind }) => [id, kind])).toEqual([['a', 'key-points'], ['d', 'chart-insight']]);
    for (const slideIds of [['b', 'd'], ['b'], ['b', 'c', 'd']]) {
      await expect(refinePitchDeck(request(deck, instruction), { write: withPatches({ ...deletion, slideIds }, transform) }))
        .resolves.toMatchObject({ deck, rejected: true });
    }
  });

  it.each([
    ['把第 2 页移到第 3 页前面，同时润色标题', { op: 'reorder_slides', slideId: 'b', anchorSlideId: 'a', position: 'before' }],
    ['拆分第 2 页，同时润色标题', { op: 'split_slide', slideId: 'c' }],
    ['合并第 2 页和第 3 页，同时润色标题', { op: 'merge_slides', slideIds: ['a', 'b'] }],
    ['新增一页，同时润色标题', { ...add, slideId: 'second-new' }],
  ] satisfies [string, DeckPatch][])('拒绝更改明确的结构目标或数量：%s', async (instruction, wrong) => {
    const patches = wrong.op === 'add_slide' ? [add, wrong] : [wrong];
    await expect(refinePitchDeck(request(deck, instruction), { write: withPatches(...patches, title) }))
      .resolves.toMatchObject({ deck, rejected: true });
  });
});

it('整张对比表只用同一期间，跨期时必须为各列明确标注已核实的季度', async () => {
  const officeDeck: PitchDeck = { ...deck, title: '办公选址分析', scenario: 'site-selection' };
  const facts: VerifiedFactLedger['facts'] = ['东区', '西区'].flatMap((subject, index) => [
    { id: 'rent-' + index, source: 'market', subject, period: '2026-Q1', label: '净有效租金', value: `${100 + index * 20} 元/㎡/月` },
    { id: 'vacancy-' + index, source: 'market', subject, period: '2026-Q2', label: '空置率', value: `${10 + index}%` },
  ]);
  const instruction = '把第 4 页改成对比页';
  const comparison = (columns: string[]): DeckPatch => ({
    op: 'transform_slide_kind', slideId: 'd', kind: 'comparison', variant: 'matrix-table',
    content: { title: '办公选址指标对比', comparison: { columns,
      rows: [{ name: '东区', values: [100, 10] }, { name: '西区', values: [120, 11] }] } },
  });
  const compare = (columns: string[], ledgerFacts = facts) => refinePitchDeck(request(officeDeck, instruction), {
    write: withPatches(comparison(columns)), loadFactLedger: async () => ({ office: true, facts: ledgerFacts, propertyNames: [] }),
  });
  await expect(compare(['净有效租金（元/㎡/月）', '空置率（%）'])).resolves.toMatchObject({ deck: officeDeck, rejected: true });
  await expect(compare(['净有效租金（元/㎡/月） · 2026-Q1', '空置率（%）'])).resolves.toMatchObject({ deck: officeDeck, rejected: true });
  await expect(compare(['净有效租金（元/㎡/月） · 2026-Q1', '空置率（%） · 2026-Q1']))
    .resolves.toMatchObject({ deck: officeDeck, rejected: true });
  const labeled = ['净有效租金（元/㎡/月） · 2026-Q1', '空置率（%） · 2026-Q2'];
  expect((await compare(labeled)).deck.slides[3]).toMatchObject({ kind: 'comparison', columns: labeled.map(label => ({ label })) });
  const same = await compare(['净有效租金（元/㎡/月）', '空置率（%）'], facts.map(fact => ({ ...fact, period: '2026-Q1' })));
  expect(same.deck.slides[3].kind).toBe('comparison');
});

it('原表若以独立列标注不同指标期间，成稿须保留这些列', async () => {
  const officeDeck: PitchDeck = { ...deck, title: '办公选址分析', scenario: 'site-selection' };
  const prompt = [
    '| 商圈 | 净有效租金（元/㎡/月） | 租金期间 | 空置率（%） | 空置期间 |',
    '| --- | --- | --- | --- | --- |',
    '| 东区 | 100 | 2026-Q1 | 10 | 2026-Q2 |',
    '| 西区 | 120 | 2026-Q1 | 11 | 2026-Q2 |',
  ].join('\n');
  const input = { ...request(officeDeck, '把第 4 页改成对比页'), documentSource: { prompt } };
  const comparison = (columns: string[], values: (number | string)[][]): DeckPatch => ({
    op: 'transform_slide_kind', slideId: 'd', kind: 'comparison', variant: 'matrix-table',
    content: { title: '办公选址指标对比', comparison: { columns, rows: [{ name: '东区', values: values[0] }, { name: '西区', values: values[1] }] } },
  });
  const rent = '净有效租金（元/㎡/月）', vacancy = '空置率（%）';
  await expect(refinePitchDeck(input, { write: withPatches(comparison([rent, vacancy], [[100, 10], [120, 11]])) }))
    .resolves.toMatchObject({ deck: officeDeck, rejected: true });
  const columns = [rent, '租金期间', vacancy, '空置期间'];
  const result = await refinePitchDeck(input, { write: withPatches(comparison(columns,
    [[100, '2026-Q1', 10, '2026-Q2'], [120, '2026-Q1', 11, '2026-Q2']])) });
  expect(result.deck.slides[3]).toMatchObject({ kind: 'comparison', columns: columns.map(label => ({ label })) });
});
