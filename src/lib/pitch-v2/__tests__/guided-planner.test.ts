// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { coreScenario } from '../scenarios';
import { studioLayoutKinds } from '../../shared-intelligence/design/spec';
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
    expect(plan.scenario).toBe(coreScenario(scenario));
    expect(plan.slides.map(page => page.variant)).toEqual(expect.arrayContaining([
      'colliers-editorial', 'colliers-agenda', 'colliers-signature',
    ]));
    const explicit = await planPitchOutline({ ...input, scenario }, service);
    expect(explicit.scenario).toBe(coreScenario(scenario));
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
    expect(plan.slides.map(slide => [slide.kind, slide.variant])).toContainEqual(['cover', 'editorial-split']);
    expect(JSON.stringify(plan.slides)).not.toMatch(/国贸|租金|租期|写字楼|CBD/);
  });

  it('保留 4 页急件和 16 页长方案，并在长方案配齐章节与官方业务页', async () => {
    const service = ports();
    const quick = await planPitchOutline({ prompt: '4 slides for the board', scenario: 'executive-report', language: 'en' }, service);
    expect(quick.slides.map(slide => slide.kind)).toEqual(['cover', 'executive-summary', 'freeform', 'closing-contact']);
    expect(quick.slides.every(slide => !/\p{Script=Han}/u.test(slide.title))).toBe(true);
    const long = await planPitchOutline({ prompt: 'CBD 写字楼选址', scenario: 'site-selection', pageCount: 16, language: 'bilingual' }, service);
    expect(long.slides).toHaveLength(16);
    expect(long.slides.every(slide => (studioLayoutKinds as readonly string[]).includes(slide.kind))).toBe(true);
    expect(long.slides.map(slide => slide.kind)).toEqual(expect.arrayContaining(['agenda', 'chapter-divider', 'scenario-options', 'workstream-roadmap']));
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
    expect(plan.scenario).toBe('landlord-leasing');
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
    expect(plan.scenario).toBe('general-business');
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
    expect(plan.dataNotes.join(' ')).toMatch(/换算为月度总额后有差异.*季度净有效租金另列.*租期存在差异/);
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

  it('长篇多点商办选址需求准确解析目标面积、预算区间与多商圈主辅均衡选楼，且逐页生成仍调用 AI 洞察', async () => {
    const round1Prompt = [
      '客户是一家外资科技咨询公司，目前在北京国贸周边租用约 2,000 ㎡ 办公空间，租约将在 8 个月后到期。',
      '请制作一份面向客户中国区总裁与 CFO 的正式选址比选提案，重点解决以下问题：',
      '1. 结合当前北京甲级写字楼最新季度市场行情，判断现在是不是租户谈判的窗口期；',
      '2. 围绕 **CBD 核心区为主、望京或燕莎作为高性价比备选**，筛选 3 栋真实可落地的代表楼宇做横向比选（目标面积 2,600–3,000 ㎡，月预算控制在 280–340 元/㎡/月以内）；',
      '3. 测算 3 年租期的全口径净有效成本；',
      '4. 给出明确的顾问推荐结论与推进时间轴。',
    ].join('\n');
    const pool: PitchBuilding[] = [
      { id: 'cbd-b', name: '安泰大厦', submarket: 'CBD', grade: 'B', effectiveRent: 240, vacantArea: 4000, vacancyRate: 0.2, totalArea: 30000, quarterLabel: '2026-Q3' },
      { id: 'cbd-a1', name: '国贸中心A座', submarket: 'CBD', grade: 'A', effectiveRent: 320, rentPerSqmDay: 11, managementFee: 36, vacantArea: 3800, vacancyRate: 0.14, totalArea: 95000, quarterLabel: '2026-Q3' },
      { id: 'cbd-a2', name: '财富金融中心', submarket: 'CBD', grade: 'P', effectiveRent: 330, rentPerSqmDay: 11.5, managementFee: 38, vacantArea: 3200, vacancyRate: 0.16, totalArea: 110000, quarterLabel: '2026-Q3' },
      { id: 'wj-a1', name: '望京浦项中心', submarket: '望京-酒仙桥', grade: 'A', effectiveRent: 210, rentPerSqmDay: 7.2, managementFee: 32, vacantArea: 5200, vacancyRate: 0.22, totalArea: 82000, quarterLabel: '2026-Q3' },
    ];
    const service = ports();
    service.searchBuildings.mockImplementation(async query => pool.filter(row =>
      (!query.buildingIds || query.buildingIds.includes(row.id))
      && (!query.submarkets?.length || query.submarkets.includes(row.submarket))
      && (query.maxRentPerMonth == null || (row.effectiveRent != null && row.effectiveRent <= query.maxRentPerMonth))
      && (query.minAreaSqm == null || (row.vacantArea != null && row.vacantArea >= query.minAreaSqm))));
    service.getMarketTrends.mockResolvedValue({
      quarterLabel: '2026-Q3',
      series: [
        { name: 'CBD', metric: 'rent', categories: ['2026-Q2', '2026-Q3'], values: [338, 325] },
        { name: 'CBD', metric: 'vacancy', categories: ['2026-Q2', '2026-Q3'], values: [0.15, 0.16] },
      ],
      headlineMetrics: [{ label: 'CBD净有效租金', value: '325 元/㎡/月', detail: '2026-Q3' }],
      sourceNote: '高力国际正式季度统计 · 2026-Q3',
    });

    const plan = await planPitchOutline({ prompt: round1Prompt, authoring: 'guided', commercialSources: true, pageCount: 12 }, service);
    expect(plan.scenario).toBe('site-selection');
    expect(plan.assumptions).toMatchObject({ areaSqm: 2800, termMonths: 36 });
    expect(plan.briefMaterial?.rentBudget).toBe(340);
    expect(plan.briefMaterial?.monthlyBudget).toBeUndefined();
    expect(service.searchBuildings).toHaveBeenCalledWith(expect.objectContaining({
      submarkets: ['CBD', '望京-酒仙桥', '燕莎'],
      maxRentPerMonth: 340,
      minAreaSqm: 2600,
    }));
    expect(plan.candidates.map(row => row.id)).toEqual(['cbd-a1', 'cbd-a2', 'wj-a1']);
    expect(plan.slides.some(slide => slide.kind === 'cost-model')).toBe(true);

    const chartSlide = plan.slides.find(slide => slide.kind === 'chart-insight')!;
    expect(chartSlide).toBeDefined();
    const write = vi.fn(async ({ stage, brief }: { stage: string; brief: string }) => {
      if (stage === 'insights') {
        const parsed = JSON.parse(brief) as { slots: Record<string, string> };
        const actionKey = `${chartSlide.id}.action`;
        expect(parsed.slots).toHaveProperty(actionKey);
        return { insights: { [actionKey]: 'CBD 净有效租金已回落，优先以同商圈可比条件争取免租与交付让利。' } };
      }
      return undefined;
    });
    const single = await generateDeckFromOutline(plan, service, { onlySlideId: chartSlide.id, write });
    expect(single.slides).toHaveLength(1);
    expect(single.slides[0].kind).toBe('chart-insight');
    if (single.slides[0].kind === 'chart-insight') {
      expect(single.slides[0].insights[0].body).toContain('优先以同商圈可比条件争取免租与交付让利');
    }
    expect(write).toHaveBeenCalled();
  });

  it('保留高级商办与咨询版式及深色封面变体，不降级为基础页型', async () => {
    const { classicOutline } = await import('../classic-generation');
    const service = ports();
    const base = await planPitchOutline({ prompt: 'CBD 写字楼选址', scenario: 'site-selection', pageCount: 8 }, service);
    const rich = classicOutline({
      ...base,
      themeId: 'obsidian-bronze',
      slides: [
        { id: 'c1', kind: 'cover', variant: 'colliers-midnight', title: 'CBD 选址策略', purpose: '封面' },
        { id: 'd1', kind: 'chapter-divider', variant: 'dark-split', title: '市场与定位', purpose: '章节扉页' },
        { id: 'p1', kind: 'positioning-matrix', variant: 'quadrants', title: '候选楼宇四象限定位', purpose: '租金空置定位' },
        { id: 's1', kind: 'dual-showcase', variant: 'building-compare', title: '重点楼宇双屏对标', purpose: '图文对标' },
        { id: 'l1', kind: 'location-schematic', variant: 'transit', title: '区位与地铁通勤', purpose: '区位交通' },
        { id: 'f1', kind: 'process-flow', variant: 'stage-sequence', title: '六个月搬迁推进流程', purpose: '阶段流程' },
        { id: 'm1', kind: 'matrix-2x2', variant: 'strategy-quadrants', title: '搬迁与续租战略矩阵', purpose: '战略四象限' },
      ],
    });
    expect(rich.themeId).toBe('obsidian-bronze');
    expect(rich.slides.map(slide => [slide.kind, slide.variant])).toEqual([
      ['cover', 'colliers-midnight'],
      ['chapter-divider', 'dark-split'],
      ['positioning-matrix', 'quadrants'],
      ['dual-showcase', 'building-compare'],
      ['location-schematic', 'transit'],
      ['process-flow', 'stage-sequence'],
      ['matrix-2x2', 'strategy-quadrants'],
    ]);
  });

  it('商办选址后半程页面输出饱满的多要点内容与 6 个月 5 阶段倒排时间轴', async () => {
    const service = ports();
    const pool: PitchBuilding[] = [
      { id: 'cbd-1', name: '正大中心', submarket: 'CBD', grade: 'P', effectiveRent: 233.33, rentPerSqmDay: 8.5, managementFee: 38, vacantArea: 22900, vacancyRate: 0.1231, totalArea: 186000, completionYear: 2019, lat: 39.91, lng: 116.46, quarterLabel: '2026-Q3' },
      { id: 'cbd-2', name: '环球金融中心', submarket: 'CBD', grade: 'P', effectiveRent: 186.67, rentPerSqmDay: 6.8, managementFee: 36, vacantArea: 39300, vacancyRate: 0.2214, totalArea: 177847, completionYear: 2009, lat: 39.915, lng: 116.458, quarterLabel: '2026-Q3' },
      { id: 'wj-1', name: '富泽人寿大厦', submarket: '望京-酒仙桥', grade: 'P', effectiveRent: 150, rentPerSqmDay: 5.2, managementFee: 32, vacantArea: 25600, vacancyRate: 0.3435, totalArea: 74722, completionYear: 2021, lat: 39.996, lng: 116.48, quarterLabel: '2026-Q3' },
    ];
    service.searchBuildings.mockResolvedValue(pool);
    service.getMarketTrends.mockResolvedValue({
      quarterLabel: '2026-Q3',
      series: [
        { name: 'CBD', metric: 'rent', categories: ['2026-Q1', '2026-Q2', '2026-Q3'], values: [211.6, 205.3, 217.5] },
        { name: '望京-酒仙桥', metric: 'rent', categories: ['2026-Q1', '2026-Q2', '2026-Q3'], values: [131.5, 126.8, 124.5] },
      ],
      headlineMetrics: [{ label: 'CBD净有效租金', value: '217.5 元/㎡/月', detail: '2026-Q3' }],
      sourceNote: '高力国际正式季度统计 · 2026-Q3',
    });
    const plan = await planPitchOutline({
      prompt: '围绕 CBD 核心区为主、望京作为高性价比备选，目标面积 2,600–3,000 ㎡，测算 3 年全口径成本，排好未来 6 个月看楼谈判与入驻时间轴。',
      authoring: 'guided', commercialSources: true, pageCount: 12,
    }, service);
    const deck = await generateDeckFromOutline(plan, service);
    const chart = deck.slides.find(s => s.kind === 'chart-insight');
    expect(chart?.kind === 'chart-insight' && chart.insights.length).toBeGreaterThanOrEqual(3);
    const matrix = deck.slides.find(s => s.kind === 'positioning-matrix');
    expect(matrix?.kind === 'positioning-matrix' && matrix.insights.length).toBeGreaterThanOrEqual(3);
    const spotlight = deck.slides.find(s => s.kind === 'spotlight');
    expect(spotlight?.kind === 'spotlight' && spotlight.highlights.length).toBeGreaterThanOrEqual(3);
    const terms = deck.slides.find(s => s.kind === 'key-points');
    expect(terms?.kind === 'key-points' && terms.points.length).toBeGreaterThanOrEqual(4);
    const timeline = deck.slides.find(s => s.kind === 'timeline');
    expect(timeline?.kind === 'timeline' && timeline.milestones).toHaveLength(5);
    const closing = deck.slides.find(s => s.kind === 'closing-contact');
    expect(closing?.kind === 'closing-contact' && closing.contacts.length).toBeGreaterThanOrEqual(2);
  });
});
