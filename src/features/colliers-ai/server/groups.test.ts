import { inheritBusinessState } from './memory';
// @vitest-environment node
import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { permissionFixture } from '@/src/lib/permissions/testing';
import { summarizeTransactions } from '@/src/lib/intelligence/lease/research';
import { leaseRowSchema } from '@/src/lib/intelligence/lease/protocol';
import { createBusinessTools, type ToolReceipt } from './tools';
import { businessSchemas, COLLIERS_AI_TOOL_NAMES, type BusinessName } from './tools/schemas';
import { buildingId, cbdBuildingId, dataAuthority, fixture, identity, requestFor, revision } from './testFixture';
import { routeComplexity } from './complexityRouter.mjs';
import { buildColliersAiSystemPrompt } from './prompt';
import { trendChanges } from './tools/projection';
import { z } from 'zod';

vi.mock('server-only', () => ({}));
beforeEach(() => vi.stubEnv('KNOWLEDGE_EMBEDDING_API_URL', ''));
afterEach(() => vi.unstubAllEnvs());

function setup(role: 'admin' | 'editor' = 'admin') {
  const db = fixture();
  db.settings.role = role;
  const receipts: ToolReceipt[] = [];
  const tools = createBusinessTools({
    context: { client: db.client, request: requestFor('/tools'), actor: identity() },
    authority: { ...dataAuthority, permissions: { ...permissionFixture(role, true), isImpersonating: false } },
    destination: { provider: 'deepseek', modelId: 'fixture' }, onResult: receipt => receipts.push(receipt),
  });
  async function run(name: BusinessName, input: Record<string, unknown>) {
    const reader = tools[name];
    const output = await reader.execute!(input, { messages: [], context: {}, toolCallId: 'example' });
    if (Symbol.asyncIterator in output) throw new Error('Unexpected streaming result');
    const model = await reader.toModelOutput!({ input, output, toolCallId: 'example' });
    return { output, model, text: JSON.stringify(model) };
  }
  return { ...db, run, tools, receipts };
}

const questions: [BusinessName, string, Record<string, unknown>, string[]][] = [
  ['find_buildings_and_vacancies', '金融街地铁旁 LEED 甲级楼，预算250元，找100平以上空置单元', {
    grade: 'a', submarkets: ['金融街'], maxRent: 250, minUnitArea: 100, metro: '2号线', certification: 'LEED', floors: true,
  }, ['search_buildings', 'search_vacant_units', 'building_delivery', 'query_floor_info']],
  ['building_profile_and_compare', '比较合成旧名和合成 CBD 楼宇的净高、租金和实景资料', {
    buildingNames: ['合成旧名', '合成 CBD 楼宇'], assets: true,
  }, ['compare_buildings', 'get_building_assets']],
  ['calculate_lease_economics', '日租8元，租1000平，比较36个月免租和装修期后的成本', {
    areaSqm: 1000, termMonths: 36, options: [{ label: '甲', dailyRentPerSqm: 8, fitoutMonths: 1, rentFreeMonths: 2 }],
  }, ['calculate_lease_economics']],
  ['market_trends_and_supply', '北京甲级租金空置率同比、环比、租空关系及供应如何？', {
    start: { year: 2025, quarter: 2 }, end: { year: 2026, quarter: 2 }, grade: 'a', focus: 'all',
  }, ['query_market_metrics', 'query_market_trend', 'query_building_distribution', 'query_rent_vacancy_relationship',
    'query_submarket_profile', 'query_future_supply']],
  ['lease_deals_and_expiry', '上半年写字楼租赁成交大单和未来六个月到期线索', {
    from: '2026-01-01', to: '2026-06-30', months: 6, limit: 2,
  }, ['query_transaction_records', 'query_lease_expiry_leads']],
  ['brochure_and_research_kb', '核对合成金融大厦楼书空调条款，整理英文客户邮件', {
    query: '技术条款', buildingIds: [buildingId],
  }, ['search_knowledge_base']],
];

it('只向模型注册六组严格参数，保留低层证据标识', () => {
  expect(Object.keys(setup().tools)).toEqual(questions.map(([name]) => name));
  expect(COLLIERS_AI_TOOL_NAMES).toHaveLength(6);
  for (const schema of Object.values(businessSchemas)) expect(z.toJSONSchema(schema).additionalProperties).toBe(false);
});

it('开启 AI 的编辑仍可查找楼宇，但不会调用叠楼图和空置单元明细', async () => {
  const { run, receipts, calls } = setup('editor');
  const browse = await run('find_buildings_and_vacancies', { buildingIds: [buildingId], floors: true });
  expect(browse.output.status).toBe('ok');
  expect(receipts.map(receipt => receipt.name)).toContain('search_buildings');
  expect(receipts.some(receipt => receipt.name === 'query_floor_info' || receipt.name === 'search_vacant_units')).toBe(false);
  const units = await run('find_buildings_and_vacancies', { buildingIds: [buildingId], focus: 'units' });
  expect(units.output).toMatchObject({ status: 'error', results: [] });
  expect(calls.some(call => (call.args.p_plan as { tool?: string } | undefined)?.tool === 'query_stacking_plan')).toBe(false);
});

it('管理员默认仅统计实时成交，明确选历史或合并后才纳入历史成交', async () => {
  const { run, receipts, settings, calls } = setup();
  settings.includeHistoricalDeals = true;
  const dates = { from: '2026-01-01', to: '2026-06-30', details: false };
  const requests = [
    [{}, 'live', 12, 11750],
    [{ source: 'history' }, 'history', 1, 1700],
    [{ source: 'combined' }, 'combined', 13, 13450],
  ] as const;
  for (const [filters, source, count, areaSqm] of requests) {
    const query = await run('lease_deals_and_expiry', { ...dates, ...filters });
    expect(query.output.results[0]?.output).toMatchObject({ transactionSummary: { count, areaSqm } });
    expect(receipts.at(-1)?.result?.parameters.scope).toMatchObject({ source });
    expect(calls.filter(call => call.name === 'ai_lease_research_snapshot').at(-1)?.args).toMatchObject({ p_source: source });
  }
});

it('历史超限时管理员仍能查默认实时成交明细及汇总', async () => {
  const { run, calls, settings } = setup();
  settings.historicalDealsOverLimit = true;
  const dates = { from: '2026-01-01', to: '2026-06-30' };
  for (const details of [true, false]) {
    const { output } = await run('lease_deals_and_expiry', { ...dates, details, category: 'office' });
    expect(output.status).toBe('ok');
    expect(output.results[0]?.output).toMatchObject({ transactionSummary: { count: 11, areaSqm: 10450 } });
  }
  const liveReads = calls.filter(call => call.name === 'ai_lease_research_snapshot');
  expect(liveReads.length).toBeGreaterThan(2);
  expect(liveReads.map(call => call.args.p_source)).toEqual(liveReads.map(() => 'live'));
  for (const source of ['history', 'combined']) {
    const { output } = await run('lease_deals_and_expiry', { ...dates, source, details: false });
    expect(output.status).toBe('error');
    expect(calls.filter(call => call.name === 'ai_lease_research_snapshot').at(-1)?.args).toMatchObject({ p_source: source });
  }
});

it.each(questions)('%s 从问题分流到模型安全投影和界面证据', async (name, question, args, expected) => {
  const { run, receipts } = setup();
  expect(routeComplexity(question).mode).toBe('deep');
  expect(buildColliersAiSystemPrompt(question)).toContain(name);
  const { output, text } = await run(name, args);
  expect(output.status, JSON.stringify(output.results.map(r => [r.toolName, r.output.status]))).toBe('ok');
  expect(receipts.map(r => r.name), JSON.stringify(output.results.filter(r => r.output.status === 'error'))).toEqual(expect.arrayContaining(expected));
  expect(text).not.toMatch(/合成租户|请看下表|1201号/);
  if (name === 'building_profile_and_compare') expect(receipts.find(r => r.name === 'compare_buildings')?.input.building_ids)
    .toEqual([buildingId, cbdBuildingId]);
  if (name === 'lease_deals_and_expiry') expect(text).toContain('"areaSqm":11750');
  if (name === 'brochure_and_research_kb') expect(text).toContain('"sectionLabel":"技术说明"');
  if (name === 'market_trends_and_supply') {
    expect(text).toContain('"yoy":0');
    expect(output.results.find(r => r.toolName === 'query_market_trend')?.output)
      .toMatchObject({ echarts: [{ series: [expect.objectContaining({ type: 'line', connectNulls: false })] }] });
  }
});

it('60 个月分数免租跨递增日，差价、日月租和谈判节省可精确复算', async () => {
  const { run, receipts } = setup();
  await run('calculate_lease_economics', { areaSqm: 120, termMonths: 60, options: [
    { label: '甲', dailyRentPerSqm: 6, managementFeePerSqmMonth: 20, rentFreeMonths: 1.1, fitoutMonths: 0.2,
      fitoutCostTotal: 50000, fitoutAllowanceTotal: 30000 },
    { label: '乙', monthlyRentPerSqm: 200, annualEscalationPct: 10, rentFreeMonths: 11.5 },
  ] });
  const [a, b] = receipts[0].result!.table.rows.map(row => row.cells);
  const total = 182.5 * 120 * 58.7 + 20 * 120 * 60 + 20000;
  expect(a.faceMonthlyRent).toMatchObject({ value: { numeric: 182.5 } });
  expect(a.totalTermCost).toMatchObject({ value: { exact: { numerator: String(total), denominator: '1' } } });
  expect(b.nextFreeMonthSaving).toMatchObject({ value: { numeric: 25200 } });
  const other = 200 * 120 * (0.5 + 12 * (1.1 + 1.21 + 1.331 + 1.4641));
  expect(b.deltaVsFirst.kind === 'number' && b.deltaVsFirst.value.numeric).toBeCloseTo(other - total, 8);
});

it('编辑只查 live 汇总，不读取租户或历史记录', async () => {
  const { run, receipts, client } = setup('editor');
  const dates = { from: '2026-01-01', to: '2026-06-30' };
  expect((await run('lease_deals_and_expiry', { ...dates, details: true })).output.status).toBe('clarification');
  expect(receipts).toHaveLength(0);
  const { output, text } = await run('lease_deals_and_expiry', dates);
  expect(output.status).toBe('ok');
  expect(receipts[0].result?.parameters.scope).toMatchObject({ source: 'live', mode: 'aggregate' });
  expect(text).toContain('"count":12');
  expect(text).not.toMatch(/合成租户|entityId|fingerprint/);
  expect(client.from).not.toHaveBeenCalledWith('lease_transactions_read_v1');
  expect((await run('lease_deals_and_expiry', { ...dates, source: 'history' })).output.status).toBe('error');
});

it('market_trends_and_supply 默认按需取数：无区间仅查单季指标，有区间仅查走势，不附带无关供应和四象限', async () => {
  const single = setup();
  const metricsOnly = await single.run('market_trends_and_supply', { submarkets: ['CBD'], grade: 'a' });
  expect(metricsOnly.output.status).toBe('ok');
  expect(single.receipts.map(r => r.name)).toEqual(['query_market_metrics']);

  const range = setup();
  const trendOnly = await range.run('market_trends_and_supply', {
    start: { year: 2025, quarter: 2 }, end: { year: 2026, quarter: 2 }, grade: 'a',
  });
  expect(trendOnly.output.status).toBe('ok');
  expect(new Set(range.receipts.map(r => r.name))).toEqual(new Set(['query_market_metrics', 'query_market_trend']));
  expect(range.receipts.some(r => r.name === 'query_future_supply' || r.name === 'query_submarket_profile')).toBe(false);
});

it('find_buildings_and_vacancies 默认不查逐套空置单元，多楼对比默认不拉取空图册', async () => {
  const search = setup();
  const found = await search.run('find_buildings_and_vacancies', { submarkets: ['CBD'], maxRent: 300 });
  expect(found.output.status).toBe('ok');
  expect(search.receipts.some(r => r.name === 'search_vacant_units')).toBe(false);

  const cmp = setup();
  const compared = await cmp.run('building_profile_and_compare', { buildingNames: ['合成旧名', '合成 CBD 楼宇'] });
  expect(compared.output.status).toBe('ok');
  expect(cmp.receipts.some(r => r.name === 'get_building_assets')).toBe(false);
});

it('租金范围不混合当期与历史，不暴露小组及原始标识', () => {
  const rows = [210, 230, 250].map(faceRent => leaseRowSchema.parse({ id: 'live:' + buildingId, source: 'live', fingerprint: revision,
    buildingId, building: '内部楼宇', alias: null, match: 'exact', submarket: 'CBD', industry: '金融', area: '2000',
    start: '2026-01-10', end: '2026-01-10', precision: 'date', quality: null, financials: { faceRent: String(faceRent) } }));
  const grants = { details: false, minGroupSize: 3, financials: true };
  expect(summarizeTransactions(rows.slice(1), grants)).toEqual({ insufficient: true });
  expect(summarizeTransactions(rows, grants)).toMatchObject({ rentRanges: [{ source: 'live', min: 210, max: 250 }], areaSqm: 6000 });
});

it('商圈同比按同名分组，缺季不跨期插值', () => {
  const rows = [['甲', '2025-Q1', 100], ['乙', '2025-Q1', 20], ['甲', '2026-Q1', 110], ['乙', '2026-Q1', 15]] as const;
  expect(trendChanges({ id: 'trend', columns: [], rows: rows.map(([name, period, n]) => ({ entityId: name + period,
    cells: { name: { kind: 'text', value: name, sourceIds: [] }, period: { kind: 'text', value: period, sourceIds: [] },
      value: { kind: 'number', value: { numeric: n, exact: { numerator: String(n), denominator: '1' } }, sourceIds: [] } } })) }, 'rent'))
    .toMatchObject([{ yoy: 10, qoq: null }, { yoy: -25, qoq: null }]);
});

it('同轮两栋楼复用获权目录与曾用名，跨季对比同时返回硬件', async () => {
  const { run, client, receipts } = setup();
  const { output } = await run('building_profile_and_compare', {
    buildingNames: ['合成旧名', '合成 CBD 楼宇'], assets: false,
    start: { year: 2026, quarter: 2 }, end: { year: 2026, quarter: 3 },
  });
  expect(output.status).toBe('ok');
  expect(vi.mocked(client.from).mock.calls.filter(([name]) => name === 'buildings')).toHaveLength(1);
  const cells = receipts.find(r => r.name === 'compare_buildings')?.result?.table.rows[0].cells;
  expect(cells).toMatchObject({ height: { value: { numeric: 210 } }, '2026-Q2/rent': { kind: 'number' } });
});

it('研报主题同时检索授权资料库原文并保留章节定位', async () => {
  const { run, receipts } = setup();
  const { text } = await run('brochure_and_research_kb', { reportType: 'occupier', query: '技术条款' });
  expect(receipts.map(r => r.name)).toEqual(['search_research_reports', 'search_knowledge_base']);
  expect(text).toContain('"sectionLabel":"技术说明"');
});

it.each(['editor', 'admin'] as const)('默认到期接口异常混入历史记录时 %s 不产生可读凭证', async role => {
  const { run, receipts, settings } = setup(role);
  settings.expiryItems = [{ sourceKind: 'history', sourceId: buildingId, fingerprint: revision, tenant: '受限租户',
    building: null, buildingId, submarket: '金融街', industry: '金融', area: '1000', expiryStart: '2026-12-30', expiryEnd: '2027-01-20',
    sourceDate: null, sourceFile: null, sourceSheet: null, sourceRow: null }];
  const { output, text } = await run('lease_deals_and_expiry', { months: 6 });
  expect(output.results[0].output).toMatchObject({ status: 'error', code: 'FORBIDDEN' });
  expect(text).not.toContain('受限租户');
  expect(receipts).toHaveLength(0);
});

it('成交面积闭区间和行政区同时生效，不会扩大到期查询范围', async () => {
  const { run, receipts } = setup();
  const dates = { from: '2026-01-01', to: '2026-06-30' };
  const { text } = await run('lease_deals_and_expiry', { ...dates, minArea: 900, maxArea: 1000, district: '西城区', details: false });
  expect(receipts[0].input).toMatchObject({ minArea: 900, maxArea: 1000, districts: ['西城区'] });
  expect(text).toContain('"areaSqm":2850');
  for (const input of [{ months: 3, district: '西城区' }, { ...dates, months: 3, districts: ['东城区'] },
    { ...dates, minArea: 1001, maxArea: 1000 }, { ...dates, category: 'office', months: 6 }]) {
    expect((await run('lease_deals_and_expiry', input)).output).toMatchObject({ status: 'clarification', results: [] });
  }
  expect(receipts).toHaveLength(1);
});

it('从成交明细追问汇总仍保留面积区间，显式重置只清除指定边界', () => {
  const prior = { tool: 'query_transaction_records' as const, input: { minArea: 900, maxArea: 1000 } };
  expect(inheritBusinessState('query_transaction_summary', { inherit: true }, prior)).toEqual(prior.input);
  expect(inheritBusinessState('query_transaction_summary', { inherit: true, reset: ['maxArea'] }, prior)).toEqual({ minArea: 900 });
});
