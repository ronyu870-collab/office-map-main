// @vitest-environment node
import { paginateCandidatePages } from '../candidate-pages';
import { runPitchDeckPages } from '../per-slide-runner';
import { withPitchUploadedPhotos } from '../uploaded-photos';
import { preserveEditedPages, revalidatePropertyMedia } from '../regenerate';
import { adminPermissions } from '@/src/lib/permissions/testing';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GET as buildingsRoute } from '@/src/app/api/intelligence/pitch/v2/buildings/route';
import { POST as generateRoute } from '@/src/app/api/intelligence/pitch/v2/generate/route';
import { POST as planRoute } from '@/src/app/api/intelligence/pitch/v2/plan/route';
import { computeLeaseCostModel } from '../cost-model';
import { generateDeckFromOutline, generatePitchSlide } from '../generator';
import { planPitchOutline } from '../planner';
import { distinctGeneratedOfficePages } from '../classic-generation';
import type { PitchBuilding, PitchDataPort } from '../server-data';
import { pitchDeckSchema } from '../types';
import { pitchOutlinePlanSchema, type PitchMarketSnapshot, type PitchOutlinePlan } from '../outline-types';

const mocks = vi.hoisted(() => ({ createClient: vi.fn(() => ({})), verify: vi.fn(), authority: vi.fn(), port: vi.fn() }));
vi.mock('server-only', () => ({}));
vi.mock('@supabase/supabase-js', () => ({ createClient: mocks.createClient }));
vi.mock('@/src/lib/business-core', async original => ({
  ...await original<typeof import('@/src/lib/business-core')>(),
  verifyQueryIdentity: mocks.verify, loadDataAuthority: mocks.authority,
}));
vi.mock('../server-data', async original => ({
  ...await original<typeof import('../server-data')>(), createPitchDataPort: mocks.port,
}));

const quarterLabel = '2026-Q2';
const catalog: PitchBuilding[] = [
  { id: 'first', name: '金融中心', submarket: 'CBD', grade: 'A', effectiveRent: 237.612,
    rentPerSqmDay: 8.2, managementFee: 35, totalArea: 79_865.25, vacantArea: 8_000, vacancyRate: 0.1, quarterLabel,
    photoSrc: '/fixture-finance.webp' },
  { id: 'second', name: '商务中心', submarket: 'CBD', grade: 'P', effectiveRent: 263.4,
    rentPerSqmDay: 9.21, managementFee: 37, totalArea: 69_852.1, vacantArea: 4_000, vacancyRate: 0.17, quarterLabel },
  { id: 'third', name: '望京大厦', submarket: '望京-酒仙桥', grade: 'B', effectiveRent: 150.3,
    rentPerSqmDay: 5.2, managementFee: null, totalArea: 52_525.33, vacantArea: 3_500, vacancyRate: 0.25, quarterLabel },
  { id: 'missing', name: '东城办公楼', submarket: '东城商务区', grade: 'B', effectiveRent: null,
    totalArea: null, vacantArea: null, vacancyRate: null, rentPerSqmDay: null, managementFee: null },
];
const quarters = ['2025-Q4', '2026-Q1', quarterLabel];
const trend: PitchMarketSnapshot = {
  quarterLabel,
  series: [
    { name: 'CBD', categories: quarters, values: [254.162, 243.687, 237.612], metric: 'rent' },
    { name: '望京-酒仙桥', categories: quarters, values: [153.26, 152.05, 150.3], metric: 'rent' },
    { name: 'CBD', categories: quarters, values: [0.12, 0.13, 0.14], metric: 'vacancy' },
  ],
  headlineMetrics: [
    { label: 'CBD净有效租金', value: '237.612 元/㎡/月', detail: quarterLabel },
    { label: 'CBD空置率', value: '14%', detail: quarterLabel },
  ],
  sourceNote: '测试底表',
  provenance: 'official_locked',
};
const source = { buildingId: 'third', buildingName: '望京大厦', title: '交通动线', excerpt: '地铁换乘站设有独立访客入口。',
  source: '租赁楼书 · 第 4 页' };
const prompt = '为北京律所做选址方案，优先 CBD 和望京，850–1000 ㎡，租金不超过 280 元/㎡/月，2027年第一季度搬迁。关注地铁通勤、ESG 认证与谈判风险。';

function fixture(): PitchDataPort {
  return {
    readTopic: vi.fn(async () => ({ available: true, title: '同楼成交', caption: '测试季度', sections: [{ heading: '已核实', body: '已授权汇总' }] })),
    readAiReference: vi.fn(async () => ({ buildingIds: ['third'], title: '对话中的市场依据', caption: '2026-Q2', sections: [{ heading: '参考', body: '已复核' }] })),
    searchBuildings: vi.fn(async query => catalog.filter(row =>
      (!query.buildingIds || query.buildingIds.includes(row.id)) &&
      (!query.keyword || row.name.includes(query.keyword)) &&
      (!query.submarkets?.length || query.submarkets.includes(row.submarket)) &&
      (query.minAreaSqm === undefined || row.vacantArea != null && row.vacantArea >= query.minAreaSqm) &&
      (query.maxRentPerMonth === undefined || row.effectiveRent != null && row.effectiveRent <= query.maxRentPerMonth))
      .slice(0, query.limit ?? catalog.length)),
    getMarketTrends: vi.fn(async () => trend),
    searchBrochureHighlights: vi.fn(async (_names, _prompt, ids) => ids?.includes(source.buildingId) ? [source] : []),
  };
}

describe('Pitch Studio 策划和成稿', () => {
  it('按意图策划完整选址案，并保留正式楼宇及季度数据', async () => {
    const ports = fixture();
    const plan = await planPitchOutline({ prompt }, ports);
    expect(plan.engineMode).toBe('structured');
    expect(plan.assumptions.areaSqm).toBe(925);
    expect(plan.clientSummary).toContain('2027年第一季度');
    expect(plan.quarterLabel).toBe(quarterLabel);
    expect(plan.slides.length).toBeGreaterThanOrEqual(8);
    expect(plan.slides.length).toBeLessThanOrEqual(11);
    expect(plan.slides.map(s => s.kind)).toEqual(expect.arrayContaining(['cover', 'freeform', 'chart-insight', 'comparison', 'cost-model', 'timeline']));
    expect(plan.slides.flatMap(s => s.customTopic ?? [])).toEqual(expect.arrayContaining(['地铁通勤与周边生态', 'ESG 与楼宇认证', '交付与谈判风险']));
    expect(ports.searchBuildings).toHaveBeenCalledWith(expect.objectContaining({ minAreaSqm: 850, maxRentPerMonth: 280, submarkets: ['CBD', '望京-酒仙桥'] }));
    expect(plan.knowledgeHighlights).toEqual([source]);

    const deck = await generateDeckFromOutline(plan, ports);
    expect(pitchDeckSchema.parse(deck)).toEqual(deck);
    const comparison = deck.slides.find(s => s.kind === 'comparison');
    catalog.slice(0, 3).forEach((row, i) => {
      expect(comparison?.options[i]).toMatchObject({
        name: row.name, values: { rent: row.effectiveRent, area: row.totalArea, quarter: row.quarterLabel },
      });
    });
    const chart = deck.slides.find(s => s.kind === 'chart-insight');
    expect(chart?.chart).toMatchObject({
      categories: quarters, series: trend.series.slice(0, 2).map(({ name, values }) => ({ name, values })),
    });
    expect(chart).toMatchObject({ provenance: 'official_locked', sourcePeriods: quarters,
      sourceNote: '高力国际正式季度数据 · 2025-Q4–2026-Q2 · 测试底表' });
    expect(chart?.metrics).toEqual(trend.headlineMetrics);
    const cost = deck.slides.find(s => s.kind === 'cost-model');
    expect(cost).toBeUndefined();
    expect(deck.slides.find(page => page.failureMessage?.includes('物业费'))?.generationStatus).toBe('failed');
  });

  it('按老板急件要求精确生成四页，保留风险专题', async () => {
    const plan = await planPitchOutline({ prompt: '只要 4 页给老板快速对比 3 栋楼优缺点和风险' }, fixture());
    expect(plan.slides.map(s => s.kind)).toEqual(['cover', 'comparison', 'freeform', 'cost-model']);
    expect(plan.slides[2].customTopic).toBe('交付与谈判风险');
    expect(plan.candidates).toHaveLength(3);
  });

  it('整稿保留已确认的同正文页和锁页，只合并自动新增的重复时间线', async () => {
    const ports = fixture();
    const plan = await planPitchOutline({ prompt }, ports);
    const timeline = plan.slides.find(slide => slide.kind === 'timeline')!;
    const deck = await generateDeckFromOutline({ ...plan, slides: [
      timeline, { ...timeline, id: 'same-milestones', title: '工作安排与核验节点' },
      { ...timeline, id: 'locked-milestones', title: '已确认的迁入安排', locked: true },
    ] }, ports);
    expect(deck.slides.map(({ id }) => id)).toEqual([timeline.id, 'same-milestones', 'locked-milestones']);
    const [generatedTimeline] = deck.slides;
    expect(generatedTimeline.kind).toBe('timeline');
    const confirmed = new Set(deck.slides.map(({ id }) => id));
    const duplicate = { ...generatedTimeline, id: 'automatic-timeline', title: '重复安排' };
    const failed = { ...duplicate, id: 'failed-timeline', generationStatus: 'failed' as const };
    expect(distinctGeneratedOfficePages([...deck.slides, duplicate, failed], confirmed)).toEqual([...deck.slides, failed]);
  });

  it('可从大纲生成执行摘要与双楼画册，并保留获权楼宇数据', async () => {
    const ports = fixture();
    const plan = await planPitchOutline({ prompt }, ports);
    const deck = await generateDeckFromOutline({ ...plan, slides: [
      { id: 'executive', kind: 'executive-summary', variant: 'decision-split', title: '执行摘要', purpose: '明确行动顺序。' },
      { id: 'showcase', kind: 'dual-showcase', variant: 'editorial-feature', title: '双楼画册', purpose: '核对两栋楼的租金与面积。' },
    ] }, ports);
    expect(deck.slides[0]).toMatchObject({ kind: 'executive-summary', variant: 'decision-split', metrics: expect.arrayContaining([
      { label: '测算面积', value: '925 ㎡' },
    ]) });
    expect(deck.slides[1]).toMatchObject({ kind: 'dual-showcase', variant: 'editorial-feature', properties: [
      { name: catalog[0].name, facts: expect.arrayContaining([{ label: '净有效租金', value: '237.61 元/㎡/月' }]) },
      { name: catalog[1].name },
      { name: catalog[2].name },
    ] });
  });

  it('明确指定单楼时集中展示该楼的指标、精讲和推进安排', async () => {
    const ports = fixture();
    const plan = await planPitchOutline({ prompt: '为金融中心做一份招商推介，补充地铁通勤' }, ports);
    expect(plan.candidates.map(row => row.id)).toEqual(['first']);
    expect(plan.slides.map(s => s.kind)).toEqual(['cover', 'executive-summary', 'spotlight', 'freeform', 'cost-model', 'timeline']);
    const deck = await generateDeckFromOutline(plan, ports);
    expect(deck.slides.find(s => s.kind === 'spotlight')).toMatchObject({
      buildingName: '金融中心', variant: 'data-only',
    });
  });

  it('保留带入顺序，即使它超出商圈或租金要求', async () => {
    const plan = await planPitchOutline({
      prompt: '只看 CBD，80 元/㎡/月以内，900 平米', pinnedBuildingIds: ['third', 'second', 'withdrawn'],
    }, fixture());
    expect(plan.candidates.slice(0, 2).map(row => [row.id, row.matchStatus])).toEqual([['third', 'pinned'], ['second', 'pinned']]);
    expect(plan.dataNotes).toContain('部分带入楼宇当前不可读取，已保留其余获权候选。');
    expect(plan.candidates.find(row => row.id === 'first')?.matchReason).toContain('高于筛选上限');
  });

  it('按最终页面、楼宇顺序、主题与假设成稿，重新读取正式字段和楼书', async () => {
    const ports = fixture();
    const initial = await planPitchOutline({ prompt: 'CBD 办公选址' }, ports);
    const plan: PitchOutlinePlan = {
      ...initial, themeId: 'executive-navy', title: '办公选址核对稿',
      assumptions: { areaSqm: 1130, termMonths: 42, fitOutPerSqm: 2000, depositMonths: 4 },
      candidates: [catalog[2], catalog[3], catalog[1]].map(row => ({
        ...row, effectiveRent: 99_999, totalArea: 99_999, photoSrc: '/fake.webp', matchStatus: 'pinned', matchReason: '用户确认',
      })),
      knowledgeHighlights: [{ ...source, excerpt: '篡改的楼书文字' }],
      marketSnapshot: { ...trend, series: [{ ...trend.series[0], values: [1, 2, 3] }] },
      slides: [
        { id: 'cost', kind: 'cost-model', variant: 'assumption-ledger', title: '调整后的成本', purpose: '基于确认假设测算' },
        { id: 'transit', kind: 'freeform', variant: 'two-column-story', title: '地铁通勤与周边生态', purpose: '核对地铁与配套', customTopic: '地铁通勤与周边生态' },
        { id: 'compare', kind: 'comparison', variant: 'matrix-table', title: '候选对比', purpose: '按确认顺序比较' },
        { id: 'market', kind: 'chart-insight', variant: 'wide-chart', title: '季度行情', purpose: '查看租金变化' },
        { id: 'spot', kind: 'spotlight', variant: 'photo-top', title: '楼宇精讲', purpose: '突出交付条件', buildingId: 'missing' },
      ],
    };
    const deck = await generateDeckFromOutline(plan, ports);
    expect(deck.themeId).toBe(plan.themeId);
    expect(deck.title).toBe(plan.title);
    expect(deck.slides.map(({ id, title }) => [id, title])).toEqual(plan.slides.map(s => [s.id, s.title]));
    expect(deck.slides.slice(1).map(page => page.subtitle)).toEqual(plan.slides.slice(1).map(page => page.purpose));
    expect(ports.searchBuildings).toHaveBeenLastCalledWith({ buildingIds: ['third', 'missing', 'second'], limit: 3 });
    const [cost, topic, comparison, chart, spotlight] = deck.slides;
    if (topic.kind !== 'freeform' || comparison.kind !== 'comparison'
      || chart.kind !== 'chart-insight' || spotlight.kind !== 'spotlight') throw new Error('修改后的页型不一致');
    expect(cost).toMatchObject({ generationStatus: 'failed', failureMessage: expect.stringContaining('物业费') });
    const priced = await generateDeckFromOutline({ ...plan, candidates: plan.candidates.slice(-1), slides: [plan.slides[0]] }, ports);
    const confirmed = priced.slides[0];
    if (confirmed.kind !== 'cost-model') throw new Error('报价齐全时应计算成本');
    expect(confirmed.assumptions).toEqual(plan.assumptions);
    expect(computeLeaseCostModel(confirmed.assumptions, confirmed.candidates).rows[0].fitOutCost).toBe(2_260_000);
    expect(comparison.options[0].values).toMatchObject({ rent: 150.3, area: 52_525.33, quarter: quarterLabel });
    expect(comparison.options[1].values).toMatchObject({ rent: '—', area: '—', vacancy: '—', quarter: '—' });
    expect(spotlight.variant).toBe('data-only');
    expect(spotlight.image).toBeUndefined();
    expect(spotlight.buildingName).toBe('东城办公楼');
    expect(topic.sections[0].body).toBe(source.excerpt);
    expect(topic.sourceNote).toContain(source.source);
    expect(chart.chart.series[0].values).toEqual(trend.series[0].values);
  });

  it('模型失败时继续策划，且模型无法修改楼宇、市场数据和页序', async () => {
    const ports = fixture();
    const fallback = await planPitchOutline({ prompt }, ports, { write: async () => { throw new Error('offline'); } });
    const ai = await planPitchOutline({ prompt }, ports, { write: async () => ({
      title: '办公选址行动方案', summary: '按同一口径询价。', titles: ['不同标题', '999 元'],
      candidates: [{ id: 'unverified', effectiveRent: 10 }], marketSnapshot: { quarterLabel: '1900-Q1' },
    }) });
    expect(fallback.engineMode).toBe('structured');
    expect(ai.engineMode).toBe('ai');
    expect(ai.title).toBe('办公选址行动方案');
    expect(ai.candidates).toEqual(fallback.candidates);
    expect(ai.marketSnapshot).toEqual(fallback.marketSnapshot);
    expect(ai.slides.map(s => [s.id, s.kind])).toEqual(fallback.slides.map(s => [s.id, s.kind]));
  });

  it('无法重新确认楼宇访问权时拦截成稿', async () => {
    const ports = fixture();
    const plan = await planPitchOutline({ prompt }, ports);
    await expect(generateDeckFromOutline({
      ...plan, candidates: [{ ...plan.candidates[0], id: 'withdrawn' }],
    }, ports)).rejects.toThrow('PITCH_BUILDING_UNAVAILABLE');
  });

  it('对话带入的楼宇优先，引用在成稿前再次复核，并吸收对话摘要意图', async () => {
    const ports = fixture();
    vi.mocked(ports.readAiReference).mockResolvedValue({
      buildingIds: ['third'],
      title: '对话依据 · 多楼行情对比',
      caption: '2026-Q2',
      sections: [{ heading: '参考', body: '已复核' }],
      brief: '提问：比较 CBD 3000 平米甲级办公楼租金和空置率；核心结论：优先关注核心甲级楼宇。',
    });
    const ref = { kind: 'ai-evidence' as const, conversationId: 'ac809d86-09ed-46e0-ad47-5ad8df35542e',
      evidenceId: 'ev1-' + 'b'.repeat(64), digest: 'c'.repeat(64) };
    const plan = await planPitchOutline({ prompt: '做四页简报', aiEvidence: ref }, ports);
    expect(plan.slides).toHaveLength(4);
    expect(plan.candidates[0].id).toBe('third');
    expect(ports.getMarketTrends).toHaveBeenCalledWith(expect.arrayContaining(['CBD']));
    const deck = await generateDeckFromOutline(plan, ports);
    expect(deck.slides[1]).toMatchObject({ kind: 'freeform', sections: [{ body: '已复核' }] });
    expect(ports.readAiReference).toHaveBeenCalledTimes(2);
    vi.mocked(ports.readAiReference).mockRejectedValueOnce(new Error('QUERY_DENIED'));
    await expect(generateDeckFromOutline(plan, ports)).rejects.toThrow('QUERY_DENIED');
  });

  it('按最终楼单查询成交和楼层，删除专题后跳过相应查询', async () => {
    const ports = fixture();
    const plan = await planPitchOutline({ prompt: '完整办公方案，请加成交与楼层销控。' }, ports);
    const candidates = plan.candidates.slice(0, 2);
    await generateDeckFromOutline({ ...plan, candidates }, ports);
    const ids = candidates.map(row => row.id);
    expect(ports.readTopic).toHaveBeenCalledWith('floors', ids);
    expect(ports.readTopic).toHaveBeenCalledWith('transactions', ids);
    vi.mocked(ports.readTopic).mockClear();
    await generateDeckFromOutline({ ...plan, candidates, slides: plan.slides.filter(s => !s.customTopic) }, ports);
    expect(ports.readTopic).not.toHaveBeenCalled();
  });

  it('新版 Pitch 目录没有导入任何旧 AI 运行入口', () => {
    for (const root of ['src/lib/pitch-v2', 'src/app/api/intelligence/pitch/v2']) {
      for (const dirent of readdirSync(root, { recursive: true, withFileTypes: true })) {
        if (!dirent.isFile() || !/\.tsx?$/.test(dirent.name) || /\.test\./.test(dirent.name)) continue;
        const file = join(dirent.parentPath, dirent.name);
        expect(readFileSync(file, 'utf8'), file).not.toMatch(/(?:modelRuntime|modelProvider|semanticPlanner|pitch\/ai)\b/);
      }
    }
  });
});

describe('Pitch Studio API 鉴权和载荷', () => {
  const entries = [
    ['plan', planRoute, 'POST', '{'],
    ['generate', generateRoute, 'POST', JSON.stringify({ plan: [] })],
    ['buildings', buildingsRoute, 'GET', '?q=' + 'a'.repeat(101)],
  ] as const;
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv('PITCH_STUDIO_ENABLED', 'true');
  vi.stubEnv('PITCH_STUDIO_V2_ENABLED', 'true');
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://example.test');
    vi.stubEnv('SUPABASE_SECRET_KEY', 'fixture-secret');
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', 'fixture-publishable');
    vi.stubEnv('AI_QUERY_AUDIT_KEY_ID', '');
    mocks.verify.mockResolvedValue({ actorId: 'actor', effectiveUserId: 'actor', sessionId: 'session', expiresAt: Date.now() + 60_000 });
    mocks.authority.mockResolvedValue({ permissions: adminPermissions, grants: ['query:catalog', 'export:internal'], permissionRevision: 'same' });
    mocks.port.mockImplementation(fixture);
  });
  afterEach(() => vi.unstubAllEnvs());

  it.each(entries)('%s 拦截未登录、目录无权及非法载荷', async (name, handler, method, bad) => {
    const request = (bearer = false) => new Request(
      `https://example.test/api/intelligence/pitch/v2/${name}${method === 'GET' ? bad : ''}`,
      { method, ...(method === 'POST' && { body: bad }), ...(bearer && { headers: { Authorization: 'Bearer fixture-token' } }) },
    );
    const unauthenticated = await handler(request());
    expect(unauthenticated.status).toBe(401);
    expect(mocks.verify).not.toHaveBeenCalled();

    mocks.authority.mockResolvedValueOnce({ grants: [] });
    const forbidden = await handler(request(true));
    expect(forbidden.status).toBe(403);
    const invalid = await handler(request(true));
    expect(invalid.status).toBe(400);
    expect((await invalid.json()).error).toMatch(/[\p{Script=Han}]/u);
    expect(mocks.port).not.toHaveBeenCalled();
    for (const response of [unauthenticated, forbidden, invalid]) expect(response.headers.get('Cache-Control')).toBe('private, no-store');
  });

  it('灰度开关关闭或缺少导出权限时不读取业务数据', async () => {
    const req = () => new Request('https://example.test/api/intelligence/pitch/v2/buildings', {
      headers: { Authorization: 'Bearer fixture-token' },
    });
    mocks.authority.mockRejectedValueOnce(new Error('QUERY_DENIED'));
    expect((await buildingsRoute(req())).status).toBe(403);
    vi.stubEnv('PITCH_STUDIO_V2_ENABLED', 'true');
    mocks.authority.mockResolvedValueOnce({ permissions: adminPermissions, grants: ['query:catalog'], permissionRevision: 'same' });
    expect((await buildingsRoute(req())).status).toBe(403);
    expect(mocks.port).not.toHaveBeenCalled();
  });

  it('返回搜索结果前重新复核权限', async () => {
    const request = () => new Request('https://example.test/api/intelligence/pitch/v2/buildings?q=望京', {
      headers: { Authorization: 'Bearer fixture-token' },
    });
    const result = await buildingsRoute(request());
    expect(result.status).toBe(200);
    expect((await result.json()).buildings).toMatchObject([{ id: 'third', matchStatus: 'pinned' }]);
    expect(result.headers.get('Cache-Control')).toBe('private, no-store');
    mocks.authority.mockResolvedValueOnce({ permissions: adminPermissions, grants: ['query:catalog', 'export:internal'], permissionRevision: 'same' })
      .mockResolvedValueOnce({ permissions: adminPermissions, grants: ['query:catalog', 'export:internal'], permissionRevision: 'revoked' });
    expect((await buildingsRoute(request())).status).toBe(403);
  });

  it('已认证请求可依次策划与生成合法提案', async () => {
    const post = (name: string, body: unknown) => new Request(`https://example.test/api/intelligence/pitch/v2/${name}`, {
      method: 'POST', headers: { Authorization: 'Bearer fixture-token' }, body: JSON.stringify(body),
    });
    const planned = await planRoute(post('plan', { prompt: '4 页给老板快速对比 3 栋楼' }));
    expect(planned.status).toBe(200);
    expect(planned.headers.get('Cache-Control')).toBe('private, no-store');
    const generated = await generateRoute(post('generate', { plan: await planned.json() }));
    expect(generated.status).toBe(200);
    expect(generated.headers.get('Cache-Control')).toBe('private, no-store');
    expect(pitchDeckSchema.parse(await generated.json()).slides).toHaveLength(4);
  });

  it('跳过全部提问可一步生成内部汇报，且不访问商办数据', async () => {
    const service = fixture();
    mocks.port.mockReturnValueOnce(service);
    const request = new Request('https://example.test/api/intelligence/pitch/v2/generate', {
      method: 'POST', headers: { Authorization: 'Bearer fixture-token' },
      body: JSON.stringify({ brief: { prompt: '做季度汇报', pageCount: 4, themeId: 'colliers-official' } }),
    });
    const generated = await generateRoute(request);
    expect(generated.status).toBe(200);
    const result = await generated.json();
    const deck = pitchDeckSchema.parse(result.deck);
    expect(pitchOutlinePlanSchema.parse(result.plan).scenario).toBe('general-business');
    expect(deck.slides).toHaveLength(4);
    const contents = JSON.stringify(deck.slides);
    expect(contents).toContain('failureMessage');
    expect(contents).not.toMatch(/国贸|租赁|写字楼|测算|CBD/);
    Object.values(service).forEach(port => expect(port).not.toHaveBeenCalled());
  });

  it('在线模型返回对象包裹的专题建议数组时仍可采用合规文案', async () => {
    const ports = fixture();
    const plan = await planPitchOutline({ prompt: '做一份四页的 CBD 写字楼简报，专题：会客动线与前台形象' }, ports);
    const deck = await generateDeckFromOutline(plan, ports, {
      write: async () => ({ actions: ['现场复核大堂落客区、独立梯厅与前台私密动线。'] }),
    });
    const topic = deck.slides.find(slide => slide.kind === 'freeform' && slide.title.includes('会客动线'));
    expect(topic && topic.kind === 'freeform' && topic.sections.some(s => s.body.includes('大堂落客区'))).toBe(true);
  });
});

it('7 栋获权候选在大纲、整套生成及逐页生成中均按 4+3 对比、6+1 成本完整呈现', async () => {
  const rows = Array.from({ length: 7 }, (_, i) => ({ ...catalog[0], id: 'b' + i, name: '商务楼' + (i + 1) }));
  const ports = fixture();
  ports.searchBuildings = async query => rows.filter(row => !query.buildingIds || query.buildingIds.includes(row.id));
  const plan = await planPitchOutline({ prompt: '北京办公选址，面积 2000 平方米，租期 36 个月，比较楼宇与租金成本',
    pinnedBuildingIds: rows.map(row => row.id), scenario: 'site-selection', commercialSources: true, authoring: 'guided', pageCount: 10 }, ports);
  expect(plan.candidates).toHaveLength(7);
  const slides = plan.slides.filter(page => page.kind === 'comparison' || page.kind === 'cost-model');
  expect(slides.map(page => page.kind)).toEqual(['comparison', 'comparison', 'cost-model', 'cost-model']);
  const old = { ...plan, slides: slides.filter(page => !page.continuationOf) };
  const extra = Array.from({ length: 28 }, (_, i) => ({ ...plan.slides[0], kind: 'key-points' as const,
    variant: 'structured-grid' as const, id: 'extra-' + i }));
  const atLimit = paginateCandidatePages({ ...old, slides: [...extra, ...old.slides] });
  expect(atLimit.slides).toHaveLength(32);
  expect(pitchOutlinePlanSchema.safeParse({ ...atLimit, slides: [...atLimit.slides,
    { ...slides[1], id: 'forged-extra' }] }).success).toBe(false);
  const full = await generateDeckFromOutline(old, ports);
  const serial = await runPitchDeckPages({ plan: { ...plan, slides }, signal: new AbortController().signal,
    generate: request => generatePitchSlide(request.plan, request.pageId, ports), checkpoint: async () => {} });
  for (const deck of [full, serial]) {
    expect(deck.slides.map(page => page.id)).toEqual(slides.map(page => page.id));
    const comparison = deck.slides.flatMap(page => page.kind === 'comparison' ? [page.options.map(row => row.name)] : []);
    const cost = deck.slides.flatMap(page => page.kind === 'cost-model' ? [page.candidates.map(row => row.buildingName)] : []);
    expect(comparison.map(row => row.length)).toEqual([4, 3]);
    expect(cost.map(row => row.length)).toEqual([6, 1]);
    expect(comparison.flat()).toEqual(rows.map(row => row.name));
    expect(cost.flat()).toEqual(rows.map(row => row.name));
  }
});

it('通用附件与同名文件都不能覆盖具名楼宇，重生成失权图片切换纯数据且保留精修标题', async () => {
  const ports = fixture();
  const source = await planPitchOutline({ prompt, pinnedBuildingIds: ['first'] }, ports);
  const plan = pitchOutlinePlanSchema.parse({ ...source, slides: [
    { id: 'spot', kind: 'spotlight', variant: 'photo-top', buildingId: 'first', visualIntent: 'photo', title: '金融中心', purpose: '核对租金' },
  ] });
  const generated = await generateDeckFromOutline(plan, ports);
  const page = generated.slides[0];
  if (page.kind !== 'spotlight') throw Error('missing property');
  const prior = { ...generated, slides: [{ ...page, title: '已精修', variant: 'photo-top' as const,
    image: { src: 'data:image/jpeg;base64,YWJj', alt: '旧实景' } }] };
  for (const deck of [generated, prior]) {
    for (const name of ['公司聚餐.jpg', '金融中心.jpg']) {
      expect(withPitchUploadedPhotos(deck, plan, [{ name, photo: 'data:image/jpeg;base64,Zm9v' }])).toEqual(deck);
    }
  }
  const photo = { id: 'current', buildingName: '金融中心', buildingId: 'first', dataUrl: prior.slides[0].image.src, caption: '实景' };
  expect(revalidatePropertyMedia(prior, plan, [photo])).toBe(prior);
  expect(revalidatePropertyMedia(prior, undefined, [photo]).slides[0]).toMatchObject({ variant: 'data-only' });
  const bound = { ...prior, slides: [{ ...prior.slides[0], image: { ...prior.slides[0].image, buildingId: 'second' } }] };
  expect(revalidatePropertyMedia(bound, plan, [photo]).slides[0]).toMatchObject({ variant: 'data-only' });
  expect(revalidatePropertyMedia(prior, plan, [{ ...photo, buildingId: 'second' }]).slides[0]).toMatchObject({ variant: 'data-only' });
  expect(() => revalidatePropertyMedia({ ...prior, slides: [{ ...prior.slides[0], locked: true }] }, plan, [])).toThrow('PITCH_SOURCE_CHANGED');
  const refreshed = preserveEditedPages(prior, generated, plan, plan);
  expect(refreshed.slides[0]).toMatchObject({ variant: 'data-only', title: '已精修' });
  expect(JSON.stringify(refreshed)).not.toContain('YWJj');
});
