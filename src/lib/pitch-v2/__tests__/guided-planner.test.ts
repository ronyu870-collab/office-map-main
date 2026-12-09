// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { planPitchOutline } from '../planner';
import { generateDeckFromOutline } from '../generator';
import { generateRequestSchema, planRequestSchema, type PitchScenario } from '../outline-types';
import type { PitchBuilding, PitchDataPort } from '../server-data';

const building: PitchBuilding = {
  id: 'real', name: '华宁中心', submarket: 'CBD', rentPerSqmDay: 8, managementFee: 28,
  effectiveRent: 190, vacantArea: 1300, vacancyRate: 0.18, totalArea: 62000, quarterLabel: '2026-Q2',
};

function ports() {
  return {
    searchBuildings: vi.fn<PitchDataPort['searchBuildings']>(async query =>
      query.submarkets?.some(name => name !== 'CBD') ? [] : [building]),
    getMarketTrends: vi.fn<PitchDataPort['getMarketTrends']>().mockResolvedValue(undefined),
    searchBrochureHighlights: vi.fn<PitchDataPort['searchBrochureHighlights']>().mockResolvedValue([]),
    readAiReference: vi.fn<PitchDataPort['readAiReference']>(),
    readTopic: vi.fn<PitchDataPort['readTopic']>(),
    readHandoff: vi.fn<NonNullable<PitchDataPort['readHandoff']>>(),
  } satisfies PitchDataPort;
}

describe('引导式开场与大纲', () => {
  const scenarios: [PitchScenario, string][] = [
    ['site-selection', '为总部做办公选址'],
    ['leasing-agency', '为业主做招商代理提案'],
    ['single-building', '单楼专场推介'],
    ['quarterly-brief', '写字楼市场季度简报'],
    ['executive-report', '做季度汇报'],
    ['project-review', '做项目复盘'],
  ];
  it.each(scenarios)('%s 能识别语境并接受开场场景', async (scenario, prompt) => {
    const input = planRequestSchema.parse({ prompt, themeId: 'colliers-official' });
    const service = ports();
    const plan = await planPitchOutline(input, service);
    expect(plan.scenario).toBe(scenario);
    expect(plan.slides.map(page => page.variant)).toEqual(expect.arrayContaining([
      'colliers-editorial', 'colliers-agenda', 'colliers-midnight', 'colliers-signature',
    ]));
    const explicit = await planPitchOutline({ ...input, scenario }, service);
    expect(explicit.scenario).toBe(scenario);
  });

  it('内部汇报与复盘忽略商办原件引用、假设和楼宇数据端口', async () => {
    const service = ports();
    const plan = await planPitchOutline({
      prompt: '内部商务汇报：国贸候选，4,200 ㎡，预算 500 万', scenario: 'executive-report', themeId: 'swiss-slate',
      pinnedBuildingIds: [building.id], projectId: '1ecd69bc-5350-452a-901a-b90a6c69aa7a',
      briefMaterial: { markets: ['CBD'], quotes: [{ name: building.name, dailyRent: 8 }] },
    }, service);
    Object.values(service).forEach(port => expect(port).not.toHaveBeenCalled());
    expect(plan).toMatchObject({ candidates: [], themeId: 'swiss-slate' });
    expect(plan).not.toHaveProperty('briefMaterial');
    expect(plan).not.toHaveProperty('projectId');
    expect(plan.slides.map(slide => [slide.kind, slide.variant])).toContainEqual(['cover', 'atelier-editorial']);
    expect(JSON.stringify(plan.slides)).not.toMatch(/国贸|租金|租期|写字楼|CBD/);
  });

  it('保留 4 页急件和 16 页长方案，并在长方案配齐章节与官方业务页', async () => {
    const service = ports();
    const quick = await planPitchOutline({ prompt: '4 slides for the board', scenario: 'executive-report', language: 'en' }, service);
    expect(quick.slides.map(slide => slide.kind)).toEqual(['cover', 'executive-summary', 'scenario-options', 'closing-contact']);
    expect(quick.slides.every(slide => !/\p{Script=Han}/u.test(slide.title))).toBe(true);
    const long = await planPitchOutline({ prompt: 'CBD 写字楼选址', scenario: 'site-selection', pageCount: 16, language: 'bilingual' }, service);
    expect(long.slides).toHaveLength(16);
    expect(long.slides.filter(slide => slide.kind === 'chapter-divider')).toHaveLength(2);
    expect(long.slides.map(slide => slide.kind)).toEqual(expect.arrayContaining([
      'agenda', 'market-overview', 'project-highlights', 'team-roster', 'value-proposition',
      'scenario-options', 'case-study', 'fee-structure', 'workstream-roadmap',
    ]));
    expect(long.slides.every(slide => slide.title.includes(' / '))).toBe(true);
  });

  it('冷门子市场未命中时不调用放宽查询', async () => {
    const service = ports();
    const plan = await planPitchOutline({ scenario: 'site-selection', prompt: '在栖鹤商圈选址，面积 900 ㎡' }, service);
    expect(service.searchBuildings).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ submarkets: ['栖鹤'] }));
    expect(plan.candidates).toHaveLength(0);
    expect(plan.dataNotes.join(' ')).toMatch(/没有匹配楼宇/);
    expect(plan.dataNotes.join(' ')).not.toMatch(/暂按|情景参考/);
  });

  it('指定的单楼没有精确命中时不把附件楼宇和 CBD 部分匹配当成该楼', async () => {
    const service = ports();
    service.searchBuildings.mockResolvedValue([building]);
    const plan = await planPitchOutline({ prompt: '单楼推介「幻影中心」，位于 CBD', scenario: 'single-building',
      pinnedBuildingIds: [building.id] }, service);
    expect(service.searchBuildings).toHaveBeenCalledExactlyOnceWith({ keyword: '幻影中心', limit: 4 });
    expect(service.getMarketTrends).not.toHaveBeenCalled();
    expect(plan.candidates).toEqual([]);
    expect(plan.dataNotes.join(' ')).toContain('指定项目待核实');
  });

  it('访谈手填的主楼优先于附件里可以匹配的对标楼', async () => {
    const service = ports();
    service.searchBuildings.mockResolvedValue([building]);
    const plan = await planPitchOutline({ prompt: '做单楼推介', scenario: 'single-building',
      intake: { answers: [{ id: 'property', value: '楼宇名称：未收录的滨海智谷' }],
        materials: [{ name: '对标资料', text: '楼宇名称：华宁中心' }] } }, service);
    expect(service.searchBuildings).toHaveBeenCalledExactlyOnceWith({ keyword: '未收录的滨海智谷', limit: 4 });
    expect(plan.candidates).toEqual([]);
    expect(plan.dataNotes.join(' ')).toContain('指定项目待核实');
  });

  it('单楼指令中的项目名没有楼宇后缀时，未命中仍不采用附件对标楼', async () => {
    const service = ports();
    const peer = { ...building, name: '华辰中心' };
    service.searchBuildings.mockImplementation(async query => query.keyword === peer.name || query.buildingIds?.includes(peer.id) ? [peer] : []);
    const plan = await planPitchOutline({
      prompt: '给未来科学城做一份单楼方案',
      intake: { answers: [], materials: [{ name: '对标资料', text: '楼宇名称：华辰中心\n定位：楼宇升级\n面积：2000 平方米\n亮点：交通配套' }] },
    }, service);
    expect(plan.scenario).toBe('single-building');
    expect(service.searchBuildings).toHaveBeenCalledExactlyOnceWith({ keyword: '未来科学城', limit: 4 });
    expect(plan.candidates).toEqual([]);
    expect(plan.dataNotes.join(' ')).toContain('指定项目待核实');
    const deck = await generateDeckFromOutline(plan, service);
    expect(JSON.stringify(deck.slides)).toContain('未来科学城');
    expect(JSON.stringify(deck.slides)).not.toMatch(/华辰中心|2000/);
  });

  it('四页大纲保留全部交接原件并指出额外页数', async () => {
    const service = ports();
    const pages = Array.from({ length: 5 }, (_, index) => ({
      id: `handoff-reference-${index + 1}`, kind: 'freeform' as const, variant: 'two-column-story' as const,
      title: `交接资料 ${index + 1}`, sections: [{ heading: '证据', body: `依据 ${index + 1}` }],
    }));
    service.readHandoff.mockResolvedValue({ buildingIds: [building.id], pages, fingerprint: 'a'.repeat(64) });
    const plan = await planPitchOutline({ prompt: 'CBD 选址', pageCount: 4, scenario: 'site-selection',
      projectId: '38f01e1a-5191-47b3-bc50-737635b5b496' }, service);
    expect(plan.slides.filter(page => page.handoffEvidence).map(page => page.id)).toEqual(pages.map(page => page.id));
    expect(plan.slides).toHaveLength(9);
    expect(plan.dataNotes.join(' ')).toContain('超出原大纲 5 页');
  });

  it('内部汇报采用用户主题，量化指标和应对安排优先进入正式页型', async () => {
    const plan = await planPitchOutline({
      prompt: '请做一份医保对账迁移复盘 PPT\n完成率：98.5%\n卡点：人工对账积压\n应对：增设周内验收节点',
      scenario: 'project-review', pageCount: 16,
    }, ports());
    expect(plan.title).toBe('医保对账迁移复盘');
    expect(plan.slides[0].title).toBe(plan.title);
    expect(plan.slides.slice(3, 6).map(slide => slide.kind)).toEqual(['executive-summary', 'kpi-showcase', 'key-points']);
  });

  it('无商办语境的商业方案默认进入通用场景', async () => {
    const service = ports();
    const plan = await planPitchOutline({ authoring: 'guided', prompt: '请做 SaaS 销售计划' }, service);
    expect(plan.scenario).toBe('project-review');
    Object.values(service).forEach(port => expect(port).not.toHaveBeenCalled());
  });

  it.each([1, 2])('%i 页的急件仍保留业务结论页', async pageCount => {
    const plan = await planPitchOutline({ prompt: '部门月报', pageCount }, ports());
    expect(plan.slides).toHaveLength(pageCount);
    expect(plan.slides.at(-1)?.kind).toBe('executive-summary');
  });

  it.each(['2025 年第一季度', '2025年Q1', 'Q1 2025'])('按 %s 读取全市数据，历史季度缺失时不代入最新季度', async period => {
    const service = ports();
    service.getMarketTrends.mockResolvedValue({
      quarterLabel: '2026-Q2', series: [], headlineMetrics: [], sourceNote: '正式季度统计',
    });
    const plan = await planPitchOutline({
      scenario: 'quarterly-brief', prompt: '北京写字楼市场简报',
      intake: { answers: [{ id: 'focus:market-scope', value: '全市概览' }, { id: 'reporting-period', value: period }], materials: [] },
    }, service);
    expect(service.getMarketTrends).toHaveBeenCalledExactlyOnceWith([], '2025-Q1');
    expect(service.searchBuildings).not.toHaveBeenCalled();
    expect(plan.marketRequest).toEqual({ submarkets: [], period: '2025-Q1' });
    expect(plan.marketSnapshot).toBeUndefined();
    expect(plan.quarterLabel).toBeUndefined();
  });

  it('按月度比较口述与附件预算，季度净有效租金独立于实际报价', async () => {
    const plan = await planPitchOutline({
      prompt: 'CBD 办公选址，面积 900 ㎡\n月度预算：30 万元\n租期：24 个月',
      scenario: 'site-selection',
      intake: { answers: [], materials: [{ name: '书面说明', text: '年度预算：300 万元\n租期：36 个月\n华宁中心 报价 9 元/㎡/天' }] },
    }, ports());
    expect(plan.assumptions).toMatchObject({ termMonths: 24, areaSqm: 900 });
    expect(plan.briefMaterial?.monthlyBudget).toBe(300000);
    expect(plan.dataNotes.join(' ')).toMatch(/换算为月度总额后有差异.*季度口径另列.*租期存在差异/);
  });

  it('长材料重复、空白与机密段落截除后仍可直接生成', async () => {
    const memo = '向管理层汇报：完成接口迁移，并由服务组验收。'.repeat(155);
    const brief = planRequestSchema.parse({
      prompt: memo, scenario: 'executive-report',
      intake: { answers: [{ id: 'decision', value: '审核后续排期' }], materials: [
        { name: '会议纪要', text: memo }, { name: '重复件', text: memo }, { name: '空表', text: '\u0000\ufffd' },
        { name: '项目条款', text: '【保密】\n客户实名：花楹组\n对外信息：已完成验收' },
      ] },
    });
    expect(generateRequestSchema.safeParse({ brief }).success).toBe(true);
    const plan = await planPitchOutline(brief, ports());
    expect(plan.privateBrief).toBe(true);
    expect(plan.intake?.materials).toHaveLength(2);
    expect(JSON.stringify(plan)).not.toContain('花楹组');
    expect(JSON.stringify(plan)).toContain('已完成验收');
  });
});
