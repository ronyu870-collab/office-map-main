import { createJiti } from 'jiti';
import { createHash, randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';
import { forbidden } from './copy-hygiene-scan.mjs';

const out = '/tmp/colliers-overhaul-state/phase4a-evidence';
mkdirSync(out, { recursive: true });
const save = (name, value) => writeFileSync(out + '/' + name, JSON.stringify(value, null, 2) + '\n');
const require = createRequire(import.meta.url);
// Reuse the route suite's isolated, permission-aware DB double outside a Vitest worker.
writeFileSync(out + '/spy.cjs', 'exports.vi = require(' + JSON.stringify(require.resolve('@vitest/spy')) + ');\n');
const load = createJiti(import.meta.url, { fsCache: false, alias: {
  '@': resolve('.'), 'server-only': resolve('node_modules/next/dist/compiled/server-only/empty.js'), vitest: out + '/spy.cjs',
} });
process.env.KNOWLEDGE_EMBEDDING_API_URL = '';
const ai = name => load(resolve('src/features/colliers-ai/' + name));
const { createBusinessTools } = ai('server/tools/index.ts');
const { splitAnswer } = ai('answerText.ts');
const { routeComplexity } = ai('server/complexityRouter.mjs');
const { buildColliersAiSystemPrompt } = ai('server/prompt.ts');
const { fixture, identity, requestFor, dataAuthority, buildingId: lize, cbdBuildingId: cbd, viewerId, revision } = ai('server/testFixture.ts');
const { permissionFixture } = load(resolve('src/lib/permissions/testing.ts'));
const { readIndexSource } = load(resolve('src/lib/intelligence/knowledge/research.ts'));
const { parseDocument } = load(resolve('src/lib/intelligence/knowledge/parser.ts'));
const { pack } = JSON.parse(readFileSync('private/quarterly-research/source/2026Q3/季度内容包/q3.json', 'utf8'));
const q3 = { year: 2026, quarter: 3 }, q2 = { year: 2026, quarter: 2 };
const db = fixture();
const buildings = [cbd, lize];
for (const b of db.catalogBuildings) {
  b.name = b.id === cbd ? 'CBD · 东区 A 座' : '丽泽 · 北区 B 座';
  b.submarket = b.id === cbd ? 'CBD' : '丽泽';
}
db.stackingUnits.splice(0, 1, { buildingId: cbd, unit: '1801', area: '2200' }, { buildingId: lize, unit: '1002', area: '2000' },
  { buildingId: cbd, unit: '0901', area: '1999' });
db.settings.formalRentPeriods = () => [q2, q3];
db.settings.marketValues = (id, period) => ({
  netEffectiveRent: String((id === cbd ? 228 : 176) + (period.quarter === 2 ? 8 : 0)),
  totalArea: '50000', vacantArea: id === cbd ? '8600' : '6400',
});
db.settings.expiryItems = [{ sourceKind: 'history', sourceId: viewerId, fingerprint: revision, tenant: '保密租户甲', building: '丽泽 · 北区 B 座',
  buildingId: lize, submarket: '丽泽', industry: '金融', area: '2500', expiryStart: '2026-12-30', expiryEnd: '2027-01-20',
  sourceDate: '2025-11-01', sourceFile: '历史台账', sourceSheet: '记录', sourceRow: 8 }];
db.supplyRecords.push({ id: 'lz-01', name: '丽泽计划供应', submarket: '丽泽', launchYear: '2027', launchQuarter: 'Q1', catalogArea: '35000' });
const groups = ['find_buildings_and_vacancies', 'building_profile_and_compare', 'calculate_lease_economics',
  'market_trends_and_supply', 'lease_deals_and_expiry', 'brochure_and_research_kb'];
const questions = [
  'CBD、丽泽找单套至少 2,000 ㎡ 的甲级房源，同季对比租金、空置率和面积，说清首推和备选各自的优劣。',
  '租 2,000 ㎡、36 个月。CBD 日租每平方米 7.2 元，免租 3 个月，另免装修期 1 个月，月物业费 25 元。丽泽月租每平方米 180 元，免租 2 个月，另免装修期 2 个月，月物业费 22 元。算差价、谈判空间，写一条客户微信。',
  'Compare the two Beijing offices for an international HQ using Q3 2026 net effective rents. Draft an English email to our CFO on the monthly gap for 2,000 sqm.',
  '丽泽的单元能否在签约后交付？免租期还没谈，请问业主要哪些信息？',
  '解释北京甲级写字楼 2026Q3 的租金和空置走势，区分新增供应和预测。另看 2026 上半年生效成交与近期到期，只给汇总。',
  '核对 CBD 和丽泽楼书的净高、加班空调费，结合北京 2026Q3 季报说说谈判重点，请标明出处。',
];
const report = { mode: 'local business readers + isolated DB + deterministic answer replay', liveModel: false,
  sources: { research: '高力北京 2026Q3 季度内容包', buildings: '隔离楼宇、房源、成交、预计到期和楼书样本', quotes: '题设报价' }, cases: [] };
const hash = s => createHash('sha256').update(s).digest('hex');
let scenario;
const begin = index => {
  const question = questions[index - 1];
  scenario = { index, question, route: routeComplexity(question), checks: [], tools: [], passed: false };
  report.cases.push(scenario);
};
const check = (label, actual, expected) => {
  scenario.checks.push({ label, actual, expected });
  assert.deepEqual(actual, expected, label);
};
async function run(group, args, role = 'admin') {
  const tool = groups[group];
  const receipts = [];
  db.settings.role = role;
  const tools = createBusinessTools({ context: { client: db.client, request: requestFor('/tools'), actor: identity() },
    authority: { ...dataAuthority, permissions: { ...permissionFixture(role, true), isImpersonating: false } },
    destination: { provider: 'deepseek', modelId: 'offline' }, onResult: receipt => receipts.push(receipt) });
  assert.ok(buildColliersAiSystemPrompt(scenario.question).includes(tool));
  const toolCallId = randomUUID();
  const input = tools[tool].inputSchema.parse(args);
  const output = await tools[tool].execute(input, { messages: [], context: {}, toolCallId });
  const model = (await tools[tool].toModelOutput({ input, output, toolCallId })).value;
  scenario.tools.push({ group: tool, role, status: output.status, reads: output.results.map(r => [r.toolName, r.output.status]) });
  check(tool, output.status, 'ok');
  const part = name => output.results.find(r => r.toolName === name)?.output;
  return { part, model, receipts };
}
function finish(answer, expected, required) {
  scenario.answer = answer;
  check('全部数值及先后顺序', answer.replaceAll(',', '').match(/\d+(?:\.\d+)?/g) ?? [], expected.map(String));
  for (const item of required) check('口径或措辞 · ' + item, answer.includes(item), true);
  check('禁词与免责', [...answer.matchAll(forbidden)].length + Number(/请看下表|仅供参考|不构成|请以实际|综上所述|免责声明|样本核查|保密租户|合成租户|�/.test(answer)), 0);
  scenario.passed = true;
}
const value = cell => cell?.kind === 'number' ? cell.value.numeric : cell?.value;
const rows = output => output.table.rows.map(({ cells }) => Object.fromEntries(Object.entries(cells).map(([k, v]) => [k, value(v)])));
const unit = (output, key) => output.table.columns.find(c => c.key === key)?.unit;
const preview = (name, result, tool, answer) => save(name + '.json', { question: scenario.question, answer, tool, result });
async function verify() {
  begin(1);
  const found = await run(0, { submarkets: ['CBD', '丽泽'], minUnitArea: 2000, grade: 'a' });
  const units = found.part('search_vacant_units');
  const compare = (await run(1, { buildingIds: buildings, assets: false, fields: ['submarket', 'height'] })).part('compare_buildings');
  const [a, b] = rows(compare);
  check('单套下限含 2,000，剔除 1,999', rows(units).map(r => r.unitArea).sort(), [2000, 2200]);
  check('租金、空置率单位', ['netEffectiveRent', 'vacancy'].map(k => unit(compare, k)), ['CNY/m2/month', 'ratio']);
  check('同季参数', [a.netEffectiveRent, b.netEffectiveRent, a.vacancy, b.vacancy], [228, 176, .172, .128]);
  check('对比期间', compare.evidence[0].period, q3);
  const first = '首推丽泽，月租每平方米低 ' + (a.netEffectiveRent - b.netEffectiveRent) + ' 元。CBD 备选，单套面积更宽裕，适合近期扩编。\n\n'
    + '2026Q3 净有效租金与空置率\n\n|楼宇|单套面积（㎡）|租金（元/㎡/月）|空置率|\n|---|---:|---:|---:|\n'
    + rows(compare).map(r => '|' + r.name + '|' + rows(units).find(u => u.building === r.name)?.unitArea + '|' + r.netEffectiveRent + '|' + (100 * r.vacancy).toFixed(1) + '%|').join('\n')
    + '\n\n## 下一步\n先核实丽泽交付日和扩租权，再约两处带看。';
  finish(first, [52,2026,3,2200,228,17.2,2000,176,12.8], ['首推','备选','2026Q3','元/㎡/月','17.2%','12.8%']);
  preview('comparison', compare, 'compare_buildings', first.split('\n')[0] + '\n\n## 下一步\n先核实丽泽交付日和扩租权，再约两处带看。');
  begin(2);
  const options = [{ label: 'CBD · 东区 A 座', dailyRentPerSqm: 7.2, managementFeePerSqmMonth: 25, rentFreeMonths: 3, fitoutMonths: 1 },
    { label: '丽泽 · 北区 B 座', monthlyRentPerSqm: 180, managementFeePerSqmMonth: 22, rentFreeMonths: 2, fitoutMonths: 2 }];
  const cost = await run(2, { areaSqm: 2000, termMonths: 36, options });
  const calc = cost.part(groups[2]);
  const [x, y] = rows(calc);
  const totals = [720 * 365 * 2000 * 32 / 1200 + 25 * 2000 * 36, 180 * 2000 * 32 + 22 * 2000 * 36];
  check('逐项独立复算', [x.faceMonthlyRent, x.paidRent, x.totalManagementFee, y.paidRent, y.totalManagementFee], [219,14016000,1800000,11520000,1584000]);
  check('免租与装修免租月数', [x.rentFreeMonths, x.fitoutMonths, y.rentFreeMonths, y.fitoutMonths], [3,1,2,2]);
  check('全租期与差价误差（元）', [x.totalTermCost - totals[0], y.totalTermCost - totals[1], y.deltaVsFirst - totals[1] + totals[0]], [0,0,0]);
  check('另争取一月免租', y.nextFreeMonthSaving, 360000);
  check('日租、月租与总额单位', ['faceDailyRent','faceMonthlyRent','totalTermCost'].map(k => unit(calc,k)), ['CNY/m2/day','CNY/m2/month','CNY']);
  const gap = -y.deltaVsFirst / 10000;
  const second = '**丽泽全期节省 ' + gap + ' 万元。** 36 个月内，CBD 共需 ' + x.totalTermCost / 10000 + ' 万元，丽泽共需 ' + y.totalTermCost / 10000
    + ' 万元。物业费全期计收，装修免租与普通免租分开计算。\n\n## 谈判建议\n优先争取丽泽再免一个月租金，可再省 ' + y.nextFreeMonthSaving / 10000
    + ' 万元。\n\n## 客户微信\n您好，两处都能满足面积需求。计入物业费后，丽泽三年比 CBD 少支出 ' + gap + ' 万元。建议先看丽泽，您周四下午方便吗？';
  finish(second, [271.2,36,1581.6,1310.4,36,271.2], ['36 个月','物业费全期','装修免租','客户微信','谈判建议','36 万元']);
  check('只复制微信', splitAnswer(second).client, second.split('## 客户微信\n')[1]);
  preview('economics', calc, groups[2], second);
  if (process.env.PHASE4A_FILES === '1') {
    const { briefPdf } = ai('server/briefPdf.ts');
    const { renderChartPng } = ai('server/chartExport.ts');
    const { buildXlsx } = load(resolve('src/lib/intelligence/query/exports.ts'));
    const result = cost.receipts[0].result;
    const pdf = await briefPdf(result, '丽泽与 CBD 全租期成本对比', second, calc.chart);
    assert.equal(pdf.subarray(0,5).toString(), '%PDF-');
    writeFileSync(out + '/brief.pdf', pdf);
    writeFileSync(out + '/costs.xlsx', await buildXlsx(result, { clientReady: true }));
    writeFileSync(out + '/grouped.png', (await renderChartPng(calc.charts[2])).bytes);
  }
  begin(3);
  const english = (await run(1, { buildingIds: buildings, period: q3, assets: false, fields: ['submarket'] })).part('compare_buildings');
  const [east, west] = rows(english);
  const third = 'Lize saves CNY ' + ((east.netEffectiveRent - west.netEffectiveRent) * 2000).toLocaleString('en-US') + ' per month on 2,000 sqm. The CBD option offers more expansion space.\n\n'
    + '## Email to the CFO\nSubject: Beijing HQ shortlist\n\nDear CFO,\n\nI recommend Lize. Q3 2026 net effective rents were CNY ' + west.netEffectiveRent
    + '/sqm/month in Lize and CNY ' + east.netEffectiveRent + '/sqm/month in the CBD. May I arrange both tours and request written handover dates?\n\nBest regards,\nLeasing Advisory';
  check('英文纯度', /[\p{Script=Han}�]/u.test(third), false);
  finish(third, [104000,2000,3,2026,176,228], ['Dear CFO','Subject:','Q3 2026','CNY 176/sqm/month','CNY 228/sqm/month','handover']);
  begin(4);
  const missing = (await run(0, { buildingIds: [lize], minUnitArea: 2000 })).part('search_vacant_units');
  check('未提供免租期和交付日', [rows(missing)[0].rentFreeMonths, rows(missing)[0].deliveryDate].every(v => v == null), true);
  finish('丽泽有 ' + rows(missing)[0].unitArea + ' ㎡ 的空置单元，交付日期与免租期均待与业主确认。请业主写明最早进场日、装修期是否另免租，以及免租期内物业费如何计收。', [2000], ['待与业主确认','最早进场日','物业费','2000 ㎡']);
  begin(5);
  const market = await run(3, { start: q2, end: q3, submarkets: ['丽泽','CBD'], source: 'catalog' });
  const trend = market.part('query_market_trend');
  save('chart-cases.json', { trend: trend.chart, scatter: market.part('query_rent_vacancy_relationship')?.chart });
  check('趋势起止季度', trend.chart.points.map(p => String(p.x).replace('-', '')), ['2026Q2', '2026Q3', '2026Q2', '2026Q3']);
  check('两组租金趋势', trend.chart.points.map(p => p.y), [184,176,236,228]);
  check('正式季度止期', market.part('query_market_metrics').evidence[0].period, q3);
  check('趋势图无跨期插值', trend.chart.connectNulls, false);
  check('未来供应独立统计', JSON.stringify(rows(market.part('query_future_supply'))).includes('35000'), true);
  const reportRead = (await run(5, { reportType: 'quarterly', edition: '2026Q3' })).part('search_research_reports');
  const city = pack.metrics.find(m => m.area === '全市');
  for (const token of ['199.66','19.8','56.9','15.1']) check('研报原值 ' + token, JSON.stringify(rows(reportRead)).includes(token), true);
  const deals = await run(4, { from: '2026-01-01', to: '2026-06-30', source: 'live', details: true }, 'editor');
  const leads = await run(4, { months: 1 });
  check('生效成交汇总', deals.receipts[0].result.parameters.scope.source, 'live');
  const deal = deals.model.sections[0].data.summary;
  const expiry = leads.model.sections[0].data;
  check('生效笔数和面积', [deal.count, deal.areaSqm], [12,11750]);
  check('到期窗口与面积', [expiry.total, expiry.areaSqm], [1,2500]);
  check('模型不接收名单与逐笔记录', /保密租户|合成租户|fingerprint|entityId|sourceId/.test(JSON.stringify([deals.model, leads.model])), false);
  check('研报净吸纳和供应', [pack.intro.includes('15.1万平方米'), pack.intro.includes('56.9万平方米')], [true, true]);
  check('成交起止日期', [deals.receipts[0].input.from, deals.receipts[0].input.to], ['2026-01-01','2026-06-30']);
  const fifth = '北京甲级写字楼 2026Q3 租金为 ' + city.rent + ' 元/㎡/月，环比下降 ' + city.rent_qoq_reported.slice(1) + '，空置率升至 ' + city.vacancy
    + '。新增供应约 56.9 万㎡，超过净吸纳量 15.1 万㎡，集中交付加大了去化压力。丽泽 2027Q1 预计新增 35000 ㎡，尚未计入当季存量。\n\n'
    + '2026 年上半年生效成交 ' + deal.count + ' 笔，合计 ' + deal.areaSqm + ' ㎡。截至 2027 年 1 月末，预计到期 ' + expiry.total + ' 笔，涉及 ' + expiry.areaSqm + ' ㎡。可优先联系业主核对续租安排。';
  finish(fifth, [2026,3,199.66,4.1,19.8,56.9,15.1,2027,1,35000,2026,12,11750,2027,1,1,2500], ['2026Q3','元/㎡/月','2027Q1','预计到期','生效成交','56.9 万㎡','15.1 万㎡']);
  begin(6);
  const [template] = db.knowledge.passages.splice(0);
  for (const [i, id] of buildings.entries()) {
    const title = i ? '丽泽北区楼书' : 'CBD 东区楼书';
    const markdownBody = '# ' + title + '\n## 机电与交付\n吊顶下净高 ' + (i ? '2.8' : '2.9') + ' 米。\n工作日加班空调按区计费 ' + (i ? '450' : '550') + ' 元/区/小时。';
    const doc = { id: randomUUID(), buildingId: id, title, version: revision, sha256: revision, mime: 'application/pdf', size: 512,
      date: null, updatedAt: '2026-11-20T00:00:00Z', online: true, indexed: false, storagePath: null, markdownBody };
    const source = await readIndexSource({ rpc: () => ({ abortSignal: async () => ({ data: { allowed: true, revision, documents: [doc] } }) }) },
      identity(), new AbortController().signal, doc);
    check(title + ' 优先读取 Markdown', source.mime, 'text/markdown');
    const chunks = await parseDocument(source.bytes, source.mime);
    for (const chunk of chunks.filter(c => c.text.includes('净高'))) {
      db.knowledge.passages.push({ ...template, buildingId: id, buildingName: db.catalogBuildings.find(b => b.id === id).name,
        documentId: doc.id, chunkId: randomUUID(), title, pageNumber: null, lineStart: 3, lineEnd: 4,
        sectionLabel: '机电与交付', locator: chunk.location, excerpt: chunk.text, chunkSha256: hash(chunk.text) });
    }
  }
  const kb = await run(5, { buildingIds: buildings, topics: ['height','hvac'] });
  const matrix = kb.part('compare_brochure_clauses').matrix;
  check('逐栋条款有出处', matrix.buildings.flatMap(row => row.clauses.map(c => c.sources.length > 0)), [true,true,true,true]);
  const research = await run(5, { reportType: 'quarterly', edition: '2026Q3', query: '新增供应' });
  const sourceRows = rows(research.part('search_research_reports'));
  const source = sourceRows.find(row => row.finding.includes('56.9'));
  assert.ok(source?.citation);
  const clauses = matrix.buildings.map(b => b.clauses.map(c => c.summary).join('，'));
  const sixth = '丽泽加班空调费较低，CBD 净高更有优势。\n\n' + clauses.map((clause,i) => clause + '〔' + matrix.buildings[i].clauses[0].sources[0].title + ' · 机电与交付〕').join('\n\n')
    + '\n\n北京 2026Q3 新增供应约 56.9 万㎡〔' + source.report + ' · ' + source.topic + '〕。建议请两家业主分别确认空调最低计费时长，再争取减免。';
  scenario.reportLocator = source.citation;
  finish(sixth, [2.9,550,2.8,450,2026,3,56.9,2026], ['元/区/小时','米','机电与交付','CBD 东区楼书','丽泽北区楼书','56.9 万㎡']);
}
try { await verify(); } finally {
  report.passed = report.cases.filter(item => item.passed).length;
  save('6scenarios-report.json', report);
  console.log(report.passed + '/6', out + '/6scenarios-report.json');
}
