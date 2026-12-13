import { describe, expect, it } from 'vitest';
import { extractBriefMaterial, extractBriefRows, mergeBriefMaterials, modelPitchBrief, splitPitchBrief } from '../brief-material';
import { DAYS_PER_RENT_MONTH } from '../cost-model';
import { syncDeckWithCandidates } from '../deck-sync';
import { checkPitchBeforeSend } from '../executive-critic';
import { pitchLocationFromCandidates, refreshPitchLocation, type Location } from '../location-catalog';
import { reusablePitchSlide } from '../team-slides';
import { layoutPitchPage } from '../themes';
import { pitchDeckSchema, type PitchDeck, type PitchSlide } from '../types';

const makeDeck = (...slides: PitchSlide[]): PitchDeck => ({
  title: '选址方案', themeId: 'warm-atelier', slides,
});

describe('附件口径与敏感段落', () => {
  it.each([
    ['月预算 25 万元', 250_000],
    ['预算 44 万元/月', 440_000],
    ['年度预算 300 万元', 250_000],
    ['预算 300 万元/年', 250_000],
    ['总预算 900 万元，租期 36 个月', 250_000],
    ['全期预算 900 万元，租期 3 年', 250_000],
    ['预算 900 万元', undefined],
    ['总预算 900 万元', undefined],
  ])('将 %s 按原期间处理', (text, monthlyBudget) => {
    const actual = extractBriefMaterial(text);
    expect(actual.monthlyBudget).toBe(monthlyBudget);
    expect(actual.review?.includes('budget-period') ?? false).toBe(monthlyBudget === undefined);
  });

  it('跨附件补入租期后再换算全期额度，表头里的年度单位也生效', () => {
    const material = mergeBriefMaterials([extractBriefMaterial('总预算 900 万元'), extractBriefMaterial('租期 36 个月')]);
    expect(material).toMatchObject({ monthlyBudget: 250_000, budgetInput: { amount: 9_000_000, period: 'term' } });
    expect(material.review).toBeUndefined();
    expect(extractBriefRows([['预算（万元/年）', '300']]).monthlyBudget).toBe(250_000);
  });

  it('按表头和单元格的日/月共同判断，不采用冲突或裸数值', () => {
    const days = extractBriefRows([
      ['楼宇名称', '物业费（元/㎡/天）', '免租期（天）'],
      ['云台中心', '1', '60'],
      ['华东中心', '30 元/㎡/月', '3 个月'],
      ['中安中心', '30 元/月', '60 个工作日'],
    ]);
    expect(days.quotes[0]).toMatchObject({ managementFee: DAYS_PER_RENT_MONTH, rentFreeMonths: 60 / DAYS_PER_RENT_MONTH });
    expect(days.quotes[1].managementFee).toBeUndefined();
    expect(days.quotes[1].rentFreeMonths).toBeUndefined();
    expect(days.quotes[2]).toMatchObject({ name: '中安中心', managementFee: undefined, rentFreeMonths: undefined });
    expect(days.review?.toSorted()).toEqual(['fee-unit', 'rent-free-unit']);
    const cells = extractBriefRows([['楼宇名称', '物业费', '免租期'], ['云台中心', '1 元/㎡/天', '60 天']]);
    expect(cells.quotes).toEqual(days.quotes.slice(0, 1));
    const raw = extractBriefMaterial('云台中心：物业费 1 元 / 平方米 / 天，报价 5 元/㎡/天，免租期 60 天');
    expect(raw.quotes[0]).toMatchObject({ dailyRent: 5, managementFee: DAYS_PER_RENT_MONTH, rentFreeMonths: 60 / DAYS_PER_RENT_MONTH });
    const unknown = extractBriefMaterial('云台中心：物业费 1，免租期 60');
    expect(unknown.review).toEqual(['rent-free-unit', 'fee-unit']);
  });

  it.each(['8元/平方米/天', `${8 * DAYS_PER_RENT_MONTH}元/平方米/月`])('将显式楼名同行的 %s、物业费及免租期归入同一楼宇', rent => {
    const text = `楼宇名称：华贸 1 号楼；租金 ${rent}；物业费 20元/平方米/月；免租期 2个月`;
    const material = extractBriefMaterial(text);
    expect(material.quotes).toEqual([{ name: '华贸 1 号楼', dailyRent: 8, managementFee: 20, rentFreeMonths: 2 }]);
    expect(material.termMonths).toBeUndefined();
    expect(extractBriefMaterial(text + '\n需求租赁期：3年').termMonths).toBe(36);
  });

  it.each(['内部备注：', '内部信息：', '底价：', '内部备注：（仅领导看）'])('只遮蔽普通转发里 %s 标出的片段，保留后续章节', heading => {
    const input = `候选：云台中心\n${heading}\n秘密中心 报价 5.5 元/㎡/天\n# 其他候选\n候选：次密楼宇\n预算 77 万元/月`;
    const review = splitPitchBrief(input);
    expect(review.review).toBe(true);
    expect(review.text).toContain('候选：云台中心');
    expect(review.text).toContain('候选：次密楼宇');
    expect(modelPitchBrief(input)).not.toMatch(/秘密中心|5\.5 元/);
    expect(modelPitchBrief(input)).toContain('77 万元/月');
    expect(extractBriefMaterial(input)).toMatchObject({ quotes: [{ name: '云台中心' }, { name: '次密楼宇' }], review: ['private-boundary'] });
    const reopened = extractBriefMaterial(input + '\n对外报价：华东中心 报价 6 元/㎡/天');
    expect(reopened.quotes).toEqual([expect.objectContaining({ name: '云台中心' }), expect.objectContaining({ name: '次密楼宇' }), expect.objectContaining({ name: '华东中心', dailyRent: 6 })]);
  });
});

describe('发前预算与标准季度来源', () => {
  const timeline: PitchSlide = { id: 'next', kind: 'timeline', variant: 'milestone-track', title: '安排',
    milestones: [{ period: '本周', heading: '带看', body: '定名单' }] };
  it('用实际成本模型识别全期预算超额，修补不改报价和预算', () => {
    const cost: PitchSlide = { id: 'cost', title: '比较成本', kind: 'cost-model', variant: 'executive-ledger', budget: 20_000,
      candidates: [{ buildingName: '云台中心', submarket: 'CBD', quoteRentPerSqmDay: 6, managementFeePerSqmMonth: 20, rentFreeMonths: 0, annualEscalationPct: 0 }],
      assumptions: { areaSqm: 100, termMonths: 2, fitOutPerSqm: 0, depositMonths: 0 }, sourceNote: '报价单' };
    const deck = makeDeck(cost, timeline);
    const [issue] = checkPitchBeforeSend(deck);
    expect(issue.id).toBe('budget');
    const patched = issue.apply(deck);
    expect(patched.slides[0]).toMatchObject({ budget: 20_000, candidates: cost.candidates, sourceNote: expect.stringContaining('报价单') });
    expect(checkPitchBeforeSend(patched)).toEqual([]);
    expect(checkPitchBeforeSend(makeDeck({ ...cost, budget: 100_000 }, timeline))).toEqual([]);
  });

  it('正式季度对比跳过租期检查，附有来源的业主报价保留原说明', () => {
    const market: PitchSlide = { id: 'comparison', title: '租金对比', kind: 'comparison', variant: 'matrix-table',
      columns: [{ key: 'rent', label: '净有效租金（元/㎡/月）' }, { key: 'quarter', label: '数据季度' }],
      options: [{ name: '云台中心', values: { rent: 125, quarter: '2026-Q3' } }, { name: '华东中心', values: { rent: 100, quarter: '2026-Q3' } }],
      sourceNote: '高力国际正式季度数据' };
    expect(checkPitchBeforeSend(makeDeck(market, timeline))).toEqual([]);
    const offer = { ...market, columns: [{ key: 'rent', label: '业主报价' }], options: market.options.map(row => ({ ...row, values: { rent: row.values.rent } })),
      sourceNote: '11 月 6 日业主书面报价' };
    const deck = makeDeck(offer, timeline);
    const [issue] = checkPitchBeforeSend(deck);
    expect(issue.id).toBe('cost');
    const next = issue.apply(deck);
    expect(next.slides[0].sourceNote).toMatch(/^11 月 6 日业主书面报价.*净有效口径待确认/);
    expect(checkPitchBeforeSend(next)).toEqual([]);
  });
});

describe('区位页同步、收藏与放映几何', () => {
  const manual = { name: '自定义楼宇', x: 24, y: 46, lat: 39.92, lng: 116.46 };
  const manualRoute = { name: '接驳线', points: [{ x: 20, y: 40 }, { x: 35, y: 60 }] };
  const before = [{ id: 'old', name: '旧楼', submarket: 'CBD', lat: 39.912916, lng: 116.466276 }];
  const after = [{ id: 'new', name: '新楼', submarket: '海淀', lat: 39.98314, lng: 116.31524 }];
  const resetLocation = (): Location => ({ id: 'map', title: '通勤核验', kind: 'location-schematic', variant: 'transit',
    properties: [manual], routes: [manualRoute], commutes: [{ label: '自测车程', value: '25 分钟' }],
    insights: [{ heading: '现场核对', body: '确认园区出入口' }] });

  it('同步只刷新自动点位和地铁，保留手录对象与来源，收藏后成为固定地图', async () => {
    const first = refreshPitchLocation(resetLocation(), await pitchLocationFromCandidates(before));
    const frozen = reusablePitchSlide({ ...first, sourceNote: '公开轨道交通图' });
    expect(frozen).toMatchObject({ sourceNote: '公开轨道交通图', properties: [manual, expect.objectContaining({ name: '旧楼' })] });
    expect(frozen).not.toHaveProperty('followCandidates');
    const deck = makeDeck({ ...first, sourceNote: '自定义图注' }, { ...frozen!, id: 'frozen-map' });
    const result = await syncDeckWithCandidates(deck, after);
    const updated = result.deck.slides[0];
    if (updated.kind !== 'location-schematic') throw new Error('区位车型未保留');
    expect(updated).toMatchObject({ properties: [manual, expect.objectContaining({ name: '新楼' })],
      commutes: first.commutes, insights: first.insights, sourceNote: '自定义图注' });
    expect(updated.routes[0]).toEqual(manualRoute);
    expect(updated.routes.slice(1).map(route => route.name)).not.toEqual(first.routes.slice(1).map(route => route.name));
    expect(result.deck.slides[1]).toEqual(deck.slides[1]);
  });

  it('双语满载三条洞察和四条通勤数据互不重叠且留在画布内', () => {
    const slide = { ...resetLocation(),
      insights: Array.from({ length: 3 }, (_, n) => ({ heading: `洞察 ${n} / Insight ${n}`, body: `要点 ${n} / Detail ${n}` })),
      commutes: Array.from({ length: 4 }, (_, n) => ({ label: `通勤 ${n} / Commute ${n}`, value: `${n + 10} 分钟 / min` })),
    };
    const deck = pitchDeckSchema.parse({ ...makeDeck(slide), language: 'bilingual' });
    const page = layoutPitchPage(deck, slide, 0);
    const texts = page.marks.filter(mark => mark.kind === 'text');
    const noteMarks = texts.filter(mark => /洞察|要点/.test(mark.text));
    const facts = texts.filter(mark => /Commute|分钟/.test(mark.text) && mark.box.x >= 630);
    expect(noteMarks).toHaveLength(6);
    expect(facts).toHaveLength(8);
    expect(Math.max(...noteMarks.map(mark => mark.box.y + mark.box.h))).toBeLessThan(Math.min(...facts.map(mark => mark.box.y)));
    expect(Math.max(...facts.map(mark => mark.box.y + mark.box.h))).toBeLessThan(490);
  });
});
