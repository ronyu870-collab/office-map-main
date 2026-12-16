// @vitest-environment node
import { expect, it, vi } from 'vitest';
import { generateDeckFromOutline } from '../generator';
import { planPitchOutline, type PitchWritingPort } from '../planner';
import { createPitchDataPort, type PitchDataPort } from '../server-data';
import { extractPitchReference, isPitchReferenceHints, pitchReferenceColumns, pitchReferenceHints } from '../team-slides';

vi.mock('server-only', () => ({}));

const historicSlide = {
  id: 'historical-project', kind: 'executive-summary', variant: 'decision-split',
  title: '青屿资本选择栖湖中心并控制租赁成本',
  verdict: '推进青屿资本洽谈',
  metrics: [{ label: '净租赁成本', value: '739.12 元/㎡' }, { label: '签约面积', value: '7401 ㎡' }],
  rationale: [{ heading: '区位', body: '栖湖中心' }, { heading: '租约', body: '按月核算' }],
  actions: [{ heading: '联系', body: 'historic-project@example.invalid 或 13800000000' }],
  speakerNotes: '独有复核记录和内部价',
};
const privateData = /青屿资本|栖湖中心|739\.12|7401|historical-project|historic-project|13800000000|内部价/;
const teamReference = extractPitchReference(historicSlide, 'general-business', 100)!;
const ports: PitchDataPort = {
  readTopic: async () => ({ available: false, title: '', caption: '', sections: [] }),
  readAiReference: async () => ({ title: '', caption: '', sections: [], buildingIds: [] }),
  searchBuildings: async () => [], getMarketTrends: async () => undefined, searchBrochureHighlights: async () => [],
};

it('仅保留布局、论证顺序与槽位，拒绝混入任意旧项目字段', () => {
  expect(teamReference).toEqual({
    scenario: 'general-business', slide_kind: 'executive-summary', layout_variant: 'decision-split',
    structure_summary: 'answer', reference_tags: ['decision', 'cost', 'evidence-band', 'action-tail'], reference_score: 100,
  });
  expect(JSON.stringify(teamReference)).not.toMatch(privateData);
  expect(extractPitchReference(historicSlide, 'general-business', 84)).toBeUndefined();
  expect(extractPitchReference({ ...historicSlide, restrictedSource: true }, 'general-business', 100)).toBeUndefined();
  expect(extractPitchReference({ ...historicSlide, id: 'handoff-restricted-project' }, 'general-business', 100)).toBeUndefined();
  const references = [{ ...teamReference, reference_score: 99, reference_tags: ['schedule'] as const },
    { ...teamReference, layout_variant: 'board-brief', reference_score: 89, reference_tags: ['cost'] as const }]
    .map(reference => ({ ...reference, reference_tags: [...reference.reference_tags] }));
  const hints = pitchReferenceHints(references, 'general-business', '比较租赁成本', 'executive-summary');
  expect(hints.map(hint => hint.variant)).toEqual(['board-brief', 'decision-split']);
  expect(pitchReferenceHints(references, 'quarterly-brief', '比较租赁成本')).toEqual([]);
  expect(isPitchReferenceHints(hints, 'general-business')).toBe(true);
  expect(isPitchReferenceHints([{ ...hints[0], summary: historicSlide.verdict }], 'general-business')).toBe(false);
});

it('查范例只使用用户会话的 RLS 客户端，只取结构字段并按请求缓存', async () => {
  const builder = {
    select: vi.fn(() => builder), eq: vi.fn(() => builder), gte: vi.fn(() => builder),
    order: vi.fn(() => builder), limit: vi.fn(() => builder),
    abortSignal: vi.fn(async () => ({ data: [teamReference, { ...teamReference, title: historicSlide.title }], error: null })),
  };
  const userClient = { from: vi.fn(() => builder) };
  const service = { from: vi.fn(), rpc: vi.fn() };
  const request = new Request('https://test.invalid');
  const port = createPitchDataPort({ client: service, userClient, request,
    actor: {}, authority: { grants: [] } } as unknown as Parameters<typeof createPitchDataPort>[0]);
  await expect(port.readReferences?.('general-business')).resolves.toEqual([teamReference]);
  await expect(port.readReferences?.('general-business')).resolves.toEqual([teamReference]);
  expect(userClient.from).toHaveBeenCalledExactlyOnceWith('pitch_v2_team_slides');
  expect(builder.select).toHaveBeenCalledExactlyOnceWith(pitchReferenceColumns);
  expect(builder.eq).toHaveBeenCalledWith('scenario', 'general-business');
  expect(service.from).not.toHaveBeenCalled();
  expect(service.rpc).not.toHaveBeenCalled();
});

it('大纲与单页从获权范例读取风格，事实账本和成稿仅保留本次项目', async () => {
  const write = vi.fn<PitchWritingPort>(async ({ stage }) => stage === 'pages' ? { pages: [] } : {});
  const readReferences = vi.fn(async () => [teamReference]);
  const service = { ...ports, readReferences };
  const request = { scenario: 'general-business' as const, pageCount: 4,
    prompt: '经营汇报：本季完成北港站点迁移。成果：归档验收记录。建议集中复核交接工作。' };
  const plan = await planPitchOutline(request, service, { write });
  const deck = await generateDeckFromOutline(plan, service, { write });
  const outline = write.mock.calls.find(([call]) => call.stage === 'outline')?.[0];
  expect(JSON.parse(outline!.brief).styleReferences).toMatchObject([{ kind: 'executive-summary', variant: 'decision-split',
    patterns: ['把指标或图表集中在同一区域，对齐结论', '将后续行动放在论证之后，与依据分开'] }]);
  const pages = write.mock.calls.filter(([call]) => call.stage === 'pages').map(([call]) => JSON.parse(call.brief));
  expect(pages.flatMap(payload => payload.pages)).toContainEqual(expect.objectContaining({
    kind: 'executive-summary', styleReferences: [expect.objectContaining({ kind: 'executive-summary' })],
  }));
  expect(pages.flatMap(payload => payload.factLedger)).not.toEqual([]);
  expect(JSON.stringify([write.mock.calls, plan, deck])).not.toMatch(privateData);
  expect(readReferences).toHaveBeenCalledWith('general-business', expect.anything());
});

it.each([{ privateBrief: true as const }, { modelWithheld: true as const }])(
  '已标记私密或禁用模型的需求不会读取团队范例', async privacy => {
    const readReferences = vi.fn(async () => [teamReference]);
    const service = { ...ports, readReferences };
    const write = vi.fn<PitchWritingPort>(async () => ({}));
    const plan = await planPitchOutline({ scenario: 'general-business', prompt: '经营汇报：已完成新站点迁移', ...privacy },
      service, { write });
    await generateDeckFromOutline(plan, service, { write });
    expect(readReferences).not.toHaveBeenCalled();
  });

it('逐一核对可收藏版式，旧记录和新记录都只留下可重复生成的模板', async () => {
  const { createSlide, variantSlide } = await import('@/src/components/pitch-v2/slide-templates');
  const { pitchVariants, slideKindSchema, pitchSlideSchema } = await import('../types');
  const { teamSlideSkeleton, readTeamSlide } = await import('../team-slides');
  const failures: string[] = [];
  for (const kind of slideKindSchema.options) {
    for (const variant of pitchVariants[kind]) {
      const page = variantSlide(createSlide(kind, 'historical-project', []), variant);
      const source = { ...page, title: historicSlide.title, speakerNotes: historicSlide.speakerNotes };
      const skeleton = teamSlideSkeleton(source);
      if (kind === 'stacking-plan') {
        expect(skeleton).toBeUndefined();
        continue;
      }
      if (!skeleton || !pitchSlideSchema.safeParse(skeleton).success) {
        failures.push(kind + '/' + variant);
        continue;
      }
      expect(skeleton).toMatchObject({ kind, variant, id: 'team-template' });
      expect(teamSlideSkeleton(skeleton)).toEqual(skeleton);
      // A random UUID can contain the private figure 7401 and invalidate the whole-record check.
      const id = '11111111-1111-4111-8111-111111111111';
      const legacy = readTeamSlide({ id, slide: source, canDelete: true });
      expect(legacy?.id).toBe(id);
      expect(legacy?.slide).toEqual(skeleton);
      expect(JSON.stringify(legacy)).not.toMatch(privateData);
    }
  }
  expect(failures).toEqual([]);
  expect(JSON.stringify(teamSlideSkeleton(historicSlide))).not.toMatch(privateData);
});

it('同版图表的所有项目数值和标签都替换成相同的演示数据', async () => {
  const { teamSlideSkeleton } = await import('../team-slides');
  const source = { id: 'historical-project', title: '青屿资本', kind: 'chart-insight', variant: 'wide-chart',
    chart: { type: 'waterfall', unit: '元', categories: ['栖湖中心', '装修费', '结算'],
      series: [{ name: '内部价', values: [7401, 100, 7501] }] }, insights: [{ heading: '联系人', body: '13800000000' }] };
  const result = teamSlideSkeleton(source);
  expect(result).toMatchObject({ chart: { type: 'waterfall', series: [{ values: [1, 2, 3] }] } });
  expect(JSON.stringify(result)).not.toMatch(privateData);
});

it('同场景的无关议题不因高分被推荐，有明确结构要求时优先匹配结构', () => {
  const high = { ...teamReference, reference_tags: ['schedule'], reference_score: 100 };
  const fit = { ...teamReference, layout_variant: 'board-brief', reference_tags: ['cost', 'evidence-band'], reference_score: 86 };
  expect(pitchReferenceHints([high] as typeof teamReference[], 'general-business', '市场空置率趋势')).toEqual([]);
  expect(pitchReferenceHints([high, fit] as typeof teamReference[], 'general-business', '财务数据与租赁成本')[0]?.variant).toBe('board-brief');
});
