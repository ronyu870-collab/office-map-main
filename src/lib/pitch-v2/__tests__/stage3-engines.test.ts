// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { syncDeckWithCandidates } from '../deck-sync';
import { localizePitchDeck } from '../localized-copy';
import { refinePitchDeck, type PitchRefineWritingPort } from '../refine';
import { createPitchPreset, createSampleSiteSelectionDeck } from '../sample-deck';
import type { PitchBuilding } from '../server-data';
import { pitchDeckSchema, type PitchDeck } from '../types';
import { auditPitchDeck, autoFixPitchDeck } from '../visual-audit';

const b1: PitchBuilding = {
  id: '11111111-1111-4111-8111-111111111111', name: '国贸大厦A座(三期)', submarket: 'CBD', grade: 'P',
  effectiveRent: 351.33, rentPerSqmDay: 19.73, managementFee: 49, totalArea: 98_000, vacantArea: 9_800, vacancyRate: 0.1, quarterLabel: '2026-Q2',
};
const b2: PitchBuilding = {
  id: '22222222-2222-4222-8222-222222222222', name: '宝钢大厦', submarket: 'CBD', grade: 'A',
  effectiveRent: 157.5, rentPerSqmDay: 10.85, managementFee: 34, totalArea: 47_000, vacantArea: 1_800, vacancyRate: 0.0383, quarterLabel: '2026-Q2',
};
const b3: PitchBuilding = {
  id: '33333333-3333-4333-8333-333333333333', name: '望京SOHO T1', submarket: '望京-酒仙桥', grade: 'A',
  effectiveRent: 142.0, rentPerSqmDay: 6.5, managementFee: 32, totalArea: 62_000, vacantArea: 7_200, vacancyRate: 0.116, quarterLabel: '2026-Q2',
};

describe('Stage 3 自动视觉体检与一键优化', () => {
  it('检测并自动修复无图空框、拥挤卡片对比、长小数与过密要点页', () => {
    const denseDeck: PitchDeck = {
      title: '测试视觉体检方案',
      themeId: 'warm-editorial',
      slides: [
        {
          id: 's-spot', kind: 'spotlight', variant: 'photo-left', title: '单楼精讲',
          buildingName: '宝钢大厦',
          facts: [{ label: '净有效租金', value: '133.333333 元/㎡/月' }],
          highlights: [{ heading: '区位', body: '步行可达地铁站。' }],
        },
        {
          id: 's-cmp', kind: 'comparison', variant: 'cards-2-3', title: '四楼对比',
          columns: [
            { key: 'market', label: '商圈' }, { key: 'rent', label: '租金' },
            { key: 'vacancy', label: '空置率' }, { key: 'area', label: '面积' }, { key: 'note', label: '看房备注' },
          ],
          options: [
            { name: '楼一', values: { market: 'CBD' } }, { name: '楼二', values: { market: 'CBD' } },
            { name: '楼三', values: { market: '望京' } }, { name: '楼四', values: { market: '金融街' } },
          ],
        },
        {
          id: 's-dense', kind: 'key-points', variant: 'structured-grid', title: '核心需求拆解',
          points: Array.from({ length: 6 }, (_, i) => ({
            heading: `要点 ${i + 1}`,
            body: '这是一段很长的客户选址要求描述，包含大堂品质、电梯分流、独立接待区、会议室声学隔音、加班空调计费、停车配比、新风过滤标准、机房承重预留以及夜间安保动线等多项具体现场核验标准，还需要逐栋对比免租期、提前进场、恢复原状与续租优先权条款。',
          })),
        },
      ],
    };

    const issues = auditPitchDeck(denseDeck);
    expect(issues.map(i => i.kind)).toEqual(expect.arrayContaining(['missing-photo', 'long-decimal', 'crowded-comparison', 'text-overflow']));

    const fixed = autoFixPitchDeck(denseDeck);
    expect(pitchDeckSchema.parse(fixed.deck)).toEqual(fixed.deck);
    expect(fixed.fixes.length).toBeGreaterThanOrEqual(4);
    const spot = fixed.deck.slides.find(s => s.id === 's-spot');
    expect(spot?.kind === 'spotlight' && spot.variant).toBe('data-only');
    expect(spot?.kind === 'spotlight' && spot.facts[0].value).toBe('133.33 元/㎡/月');
    const cmp = fixed.deck.slides.find(s => s.id === 's-cmp');
    expect(cmp?.kind === 'comparison' && cmp.variant).toBe('matrix-table');
    expect(fixed.deck.slides.filter(s => s.kind === 'key-points')).toHaveLength(2);
  });
});

describe('Stage 3 顶部换楼全文联动', () => {
  it('律所双语画册换楼刷新楼名、地区、条款和推荐图片，摘要清理旧楼名与成本', async () => {
    const { deck } = createPitchPreset('law-firm', 'bilingual');
    const retained = { ...b2, name: '财富金融中心' };
    const replacement = { ...b1, name: '新科中心', submarket: '金融街', photoSrc: '/pitch-studio/submarket-lize-atrium.webp' };
    const { deck: synced, summary } = await syncDeckWithCandidates(deck, [replacement, retained, b3]);
    const original = deck.slides.find(slide => slide.kind === 'dual-showcase')!;
    const showcase = synced.slides.find(slide => slide.kind === 'dual-showcase')!;
    expect(showcase.properties.map(item => item.name)).toEqual(['新科中心', 'FFC', b3.name]);
    expect(showcase.properties[0]).toMatchObject({
      submarket: 'Financial Street', headlineMetric: '19.73 元/㎡/天', recommended: true,
      image: { src: replacement.photoSrc, alt: replacement.name },
    });
    expect(showcase.properties[0].facts).toEqual(expect.arrayContaining([
      { label: '空置 / Vacant area', value: '9,800 ㎡' },
      { label: '日租金 / Daily rent', value: '19.73 元/㎡/天' },
      { label: '免租期 / Rent-free', value: '待核实 / Pending' },
    ]));
    expect(showcase.properties[1].image).toEqual(original.properties[1].image);
    expect(showcase.properties[1].facts.find(fact => fact.label.includes('免租'))?.value).toBe(original.properties[1].facts[3].value);
    expect(showcase.properties[2].image?.src).toBe('/pitch-studio/submarket-wangjing-tech.webp');
    const executive = synced.slides.find(slide => slide.kind === 'executive-summary')!;
    expect(executive.title).toContain(replacement.name);
    expect(executive.bars?.map(bar => bar.name)).toEqual(['FFC']);
    expect(JSON.stringify([showcase, executive])).not.toMatch(/正大中心|CP Center|望京浦项中心|POSCO/);
    expect(summary).toContain('楼宇对标画册');
    expect(summary).toContain('执行摘要');

    const reduced = (await syncDeckWithCandidates(synced, [replacement])).deck.slides.find(slide => slide.kind === 'dual-showcase')!;
    expect(reduced.properties.map(item => item.name)).toEqual([replacement.name]);
  });

  it('替换候选楼宇后同步对比表、画廊、精讲、成本与封面，同时保留自定义列、手写备注与条款', async () => {
    const deck: PitchDeck = {
      title: '北京办公选址方案',
      themeId: 'warm-editorial',
      slides: [
        { id: 'cover', kind: 'cover', variant: 'full-bleed-hero', title: '北京办公选址方案', recommendation: '本轮核验 宝钢大厦、旧楼宇。\n保留顾问补充总结。' },
        {
          id: 'cmp', kind: 'comparison', variant: 'matrix-table', title: '候选楼宇对比',
          columns: [
            { key: 'market', label: '商圈' },
            { key: 'rent', label: '净有效租金（元/㎡/月）', numeric: true },
            { key: 'custom_feel', label: '现场看房体感' },
          ],
          options: [
            { name: '宝钢大厦', values: { market: 'CBD', rent: 150, custom_feel: '大堂通透，梯厅安静' } },
            { name: '旧楼宇', values: { market: 'CBD', rent: 120, custom_feel: '老旧' } },
          ],
        },
        {
          id: 'spot', kind: 'spotlight', variant: 'photo-left', title: '宝钢大厦｜重点核验', buildingName: '宝钢大厦',
          image: { src: '/occupier-insights/office-cover.webp', alt: '自定义实拍图' },
          facts: [{ label: '商圈', value: 'CBD' }],
          highlights: [{ heading: '顾问判断', body: '优先争取 6 个月免租期。' }],
        },
        {
          id: 'cost', kind: 'cost-model', variant: 'executive-ledger', title: '租赁成本测算',
          assumptions: { areaSqm: 1800, termMonths: 48, fitOutPerSqm: 1200, depositMonths: 3 },
          candidates: [
            { buildingName: '宝钢大厦', submarket: 'CBD', quoteRentPerSqmDay: 10.5, managementFeePerSqmMonth: 34, rentFreeMonths: 5, annualEscalationPct: 3 },
          ],
        },
      ],
    };

    const { deck: synced, summary } = await syncDeckWithCandidates(deck, [b1, b2, b3]);
    expect(summary).toContain('对比表');
    expect(summary).toContain('成本测算');

    const cover = synced.slides[0];
    expect(cover.kind === 'cover' && cover.recommendation).toContain('国贸大厦A座(三期)、宝钢大厦、望京SOHO T1');
    expect(cover.kind === 'cover' && cover.recommendation).toContain('保留顾问补充总结。');

    const cmp = synced.slides[1];
    expect(cmp.kind === 'comparison' && cmp.options.map(o => o.name)).toEqual(['国贸大厦A座(三期)', '宝钢大厦', '望京SOHO T1']);
    const baosteelRow = cmp.kind === 'comparison' ? cmp.options.find(o => o.name === '宝钢大厦') : undefined;
    expect(baosteelRow?.values.rent).toBe(157.5);
    expect(baosteelRow?.values.custom_feel).toBe('大堂通透，梯厅安静');

    const spot = synced.slides[2];
    expect(spot.kind === 'spotlight' && spot.image?.alt).toBe('自定义实拍图');
    expect(spot.kind === 'spotlight' && spot.highlights[0].body).toBe('优先争取 6 个月免租期。');

    const cost = synced.slides[3];
    expect(cost.kind === 'cost-model' && cost.assumptions).toEqual({ areaSqm: 1800, termMonths: 48, fitOutPerSqm: 1200, depositMonths: 3 });
    const baosteelCost = cost.kind === 'cost-model' ? cost.candidates.find(c => c.buildingName === '宝钢大厦') : undefined;
    expect(baosteelCost?.rentFreeMonths).toBe(5);
    expect(baosteelCost?.annualEscalationPct).toBe(3);
  });

  it('保留同步后仍在测算范围内的首选，移除首选楼宇时清除引用', async () => {
    const sample = createSampleSiteSelectionDeck();
    const cost = sample.slides.find(slide => slide.kind === 'cost-model')!;
    const cp = { ...b1, name: '正大中心' };
    const deck = localizePitchDeck({ ...sample, slides: [{ ...cost, recommendedBuilding: cp.name }] }, 'bilingual');
    expect(pitchDeckSchema.parse(deck).slides[0]).toMatchObject({ recommendedBuilding: 'CP Center' });

    const { deck: retained } = await syncDeckWithCandidates(deck, [b2, cp]);
    expect(pitchDeckSchema.parse(retained).slides[0]).toMatchObject({ recommendedBuilding: cp.name,
      candidates: expect.arrayContaining([expect.objectContaining({ buildingName: cp.name, rentFreeMonths: cost.candidates[0].rentFreeMonths })]),
    });
    const { deck: removed } = await syncDeckWithCandidates(retained, [b2, b3]);
    const synced = pitchDeckSchema.parse(removed).slides[0];
    expect(synced).toMatchObject({ kind: 'cost-model', candidates: [expect.objectContaining({ buildingName: b2.name }),
      expect.objectContaining({ buildingName: b3.name })] });
    expect(synced).not.toHaveProperty('recommendedBuilding', expect.any(String));
  });
});

describe('Stage 3 一句话 AI 改稿引擎', () => {
  it('无依据时拒绝新增专题页，模型润色不能捏造新数字', async () => {
    const sample = createSampleSiteSelectionDeck();
    const added = await refinePitchDeck({
      deck: sample, activeSlideId: sample.slides[0].id, scope: 'slide', instruction: '加一页讲地铁与周边商业配套',
    });
    expect(added.rejected).toBe(true);
    expect(added.deck).toEqual(sample);

    const refined = await refinePitchDeck({
      deck: sample, activeSlideId: sample.slides[2].id, scope: 'slide', instruction: '语气更克制专业',
    }, {
      write: async () => ({
        title: '围绕核心办公诉求界定选楼边界',
        'properties.2.strength': '兼顾总部形象、日常通勤效率与长期财务稳健性。',
      }),
    });
    expect(refined.mode).toBe('ai');
    const slide = refined.deck.slides[2];
    expect(slide.title).toBe('围绕核心办公诉求界定选楼边界');
    expect(slide).toMatchObject({ kind: 'dual-showcase', properties: [
      { strength: expect.not.stringContaining('999') },
      { name: '财富金融中心' },
      { strength: '兼顾总部形象、日常通勤效率与长期财务稳健性。' },
    ] });
  });

  it('单页策略改写保留带面积的原句，拒绝捏造数字', async () => {
    const sample = createSampleSiteSelectionDeck();
    const page = { id: 'brief', title: '需求', kind: 'key-points' as const, variant: 'structured-grid' as const, points: [
      { heading: '机房', body: '请复核机房条件。' },
      { heading: '面积', body: '按 900 ㎡比较，预留团队扩容和保密会谈室。' },
    ] };
    const result = await refinePitchDeck({ deck: { ...sample, slides: [page] }, activeSlideId: page.id, scope: 'slide', instruction: '改为顾问口吻' }, {
      write: async () => ({ 'points.1.body': page.points[1].body + '同步复核通勤效率。' }),
    });
    expect(result.mode).toBe('ai');
    expect(result.deck.slides[0]).toMatchObject({ points: [page.points[0],
      { ...page.points[1], body: page.points[1].body + '同步复核通勤效率。' }] });
    await expect(refinePitchDeck({ deck: { ...sample, slides: [page] }, activeSlideId: page.id, scope: 'slide', instruction: '改为顾问口吻' }, {
      write: async () => ({ 'points.0.body': '捏造了 999 元每平米的虚假数据。',
        'points.1.body': page.points[1].body + '同步复核通勤效率。' }),
    })).resolves.toMatchObject({ affectedSlideIds: ['brief'], deck: { slides: [{ points: [
      page.points[0], { ...page.points[1], body: page.points[1].body + '同步复核通勤效率。' },
    ] }] } });
  });

  it('整稿改写客户策略和正文，覆盖后续页面并锁定事实句与结构数据', async () => {
    const sample = createSampleSiteSelectionDeck();
    const cost = sample.slides.find(slide => slide.kind === 'cost-model')!;
    const slides: PitchDeck['slides'] = [
      { id: 'overview', kind: 'cover', variant: 'full-bleed-hero', title: '客户办公方案',
        recommendation: '净有效租金为 230 元/㎡/月。先核对楼宇条件。' },
      { id: 'checks', kind: 'key-points', variant: 'structured-grid', title: '带看安排',
        points: [
          { heading: '机房', body: '请工程师现场确认空间。' },
          { heading: '报价', body: '以 230 元/㎡/月询价。' },
          { heading: '交付', body: '要求 2027 年第一季度进驻。' },
        ] },
      cost,
      ...Array.from({ length: 11 }, (_, i) => ({
        id: `action-${i}`, kind: 'decision-matrix' as const, variant: 'three-pillar-verdict' as const,
        title: '谈判要点', conclusion: '复核报价与交付。',
        pillars: [{ heading: '物业', body: '请提供书面说明。' }, { heading: '成本', body: '核比较口径。' }, { heading: '行动', body: '确认带看。' }],
      })),
    ];
    const deck = { ...sample, slides };
    const paths = new Set<string>();
    const write: PitchRefineWritingPort = async ({ scope, slots }) => {
      expect(scope).toBe('deck');
      slots.forEach(slot => paths.add(slot.path));
      const updates: Record<string, string> = {
        's0.title': '研发团队选址与谈判',
        's0.recommendation': '净有效租金为 230 元/㎡/月。将工程复核作为入围前提。',
        's1.title': '机房条件决定入围',
        's1.points.0.body': '请工程复测配电负荷与承重，再确认机房交付责任。',
        's13.conclusion': '保留替代楼报价，把加时空调封顶写入租赁条款。',
      };
      return Object.fromEntries(slots.filter(({ path }) => Object.hasOwn(updates, path)).map(({ path }) => [path, updates[path]]));
    };
    const input = { deck, activeSlideId: 'overview', scope: 'deck' as const, instruction: '面向研发团队重塑提案，增加空调封顶的谈判立场' };
    const result = await refinePitchDeck(input, { write });
    expect(result.mode).toBe('ai');
    expect(paths.has('s13.conclusion')).toBe(true);
    expect(result.deck.slides).toHaveLength(deck.slides.length);
    expect(result.deck.slides[0]).toMatchObject({ title: '研发团队选址与谈判',
      recommendation: '净有效租金为 230 元/㎡/月。将工程复核作为入围前提。' });
    const checks = result.deck.slides[1];
    expect(checks.kind === 'key-points' && checks.points.map(point => point.body)).toEqual([
      '请工程复测配电负荷与承重，再确认机房交付责任。', '以 230 元/㎡/月询价。', '要求 2027 年第一季度进驻。',
    ]);
    expect(result.deck.slides[2]).toEqual(cost);
    expect(result.deck.slides[13]).toMatchObject({ conclusion: '保留替代楼报价，把加时空调封顶写入租赁条款。' });
    await expect(refinePitchDeck(input, { write: async () => ({
      's0.recommendation': '净有效租金为 -230 元/㎡/月。',
      's1.points.0.body': '建议四成装修补贴。',
      's13.conclusion': '楼宇已获得绿色建筑认证。',
    }) })).resolves.toMatchObject({ deck, mode: 'structured' });
  });
});
