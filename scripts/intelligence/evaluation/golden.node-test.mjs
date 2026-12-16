import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { cases, sources } from './golden-cases.mjs';
import { loadAdapter } from './golden-cli.mjs';
import { ledgerConfig, model, openGoldenMeter, planGolden, runGolden, selectCases } from './golden-runner.mjs';
import { checkCaseMetrics, dimensions, expectedClaims, judgeDetailLimit, needsContractRepair, normalizeFilters, scoreTurn, toolRead, validateJudge } from './golden-scorers.mjs';
import { compareGolden, compareMarkdown, gateGolden, runMarkdown, summarizeGolden } from './golden-report.mjs';
import { harvestGolden, harvestMarkdown } from './golden-harvest.mjs';
import { BudgetLedger, usageCost } from './budget.mjs';

async function withLedger(t) {
  const dir = await mkdtemp(path.join(tmpdir(), 'golden-ledger-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return path.join(dir, 'golden.sqlite');
}

const fixture = cases.find(row => row.id === 'A08').turns[0];
const allowedCall = ({ tool: { name, filters } }) => {
  const normalized = normalizeFilters(name, filters);
  return { name, filters: normalized, sources: toolRead(name, normalized).map(source => source.id) };
};
const sample = spec => ({ action: 'final', answer: spec.answer, claims: expectedClaims(spec) });
const scores = Object.fromEntries(Object.keys(dimensions).map(key => [key, 5]));
const transcript = [{ role: 'user', content: '只用已获权材料写入住建议。' }];
const usage = { model, inputTokens: 22, outputTokens: 12 };
const output = data => ({ ...usage, message: { content: JSON.stringify(data) } });

test('bundles the live adapter in plain Node and settles only priced Flash model IDs offline', async t => {
  const adapter = await loadAdapter();
  assert.equal(typeof adapter, 'function');
  const fakeEnv = { DEEPSEEK_API_KEY: 'offline-fixture', DEEPSEEK_API_BASE_URL: 'https://api.deepseek.com' };
  const previousEnv = Object.entries(fakeEnv).map(([key]) => [key, process.env[key]]);
  t.after(() => {
    for (const [key, value] of previousEnv) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
  Object.assign(process.env, fakeEnv);

  let returnedModel;
  let incompleteFinish;
  const fetchMock = t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url, 'https://api.deepseek.com/chat/completions');
    const body = JSON.parse(options.body);
    assert.equal(body.model, 'deepseek-flash');
    assert.equal(body.max_tokens, returnedModel === 'deepseek-v4-pro' ? 700 : 1400);
    return Response.json({
      model: returnedModel,
      choices: [{ finish_reason: incompleteFinish ?? 'stop', message: { role: 'assistant', content: incompleteFinish ? null : '{"ok":true}' } }],
      usage: { prompt_tokens: usage.inputTokens, completion_tokens: usage.outputTokens },
    });
  });
  const config = ledgerConfig('quick', 'test-live-loader', new Date().toISOString());
  const meter = openGoldenMeter(await withLedger(t), config, adapter);
  try {
    for (const alias of ['deepseek-flash', 'deepseek-v4-flash', 'DeepSeek-V4.1-Flash', 'DeepSeek-V4.1-Flash-1017']) {
      returnedModel = alias;
      assert.deepEqual(await meter.request(transcript, 'candidate'), { ok: true });
    }
    assert.equal(meter.spending().settledNanoUsd, 4 * usageCost(usage, config.rates));
    for (incompleteFinish of ['stop', 'length']) await meter.request(transcript, 'candidate');
    assert.equal(meter.spending().settledNanoUsd, 6 * usageCost(usage, config.rates));
    assert.equal(meter.spending().pendingNanoUsd, 0);
    incompleteFinish = undefined;
    returnedModel = 'deepseek-v4-pro';
    await assert.rejects(meter.request(transcript, 'judge'), /UNPRICED_RETURNED_MODEL/);
    assert.equal(meter.spending().halted, 'invalid_usage');
    assert.ok(meter.spending().pendingNanoUsd > 0);
    assert.equal(fetchMock.mock.callCount(), 7);
  } finally { meter.close(); }
});

test('all cases have grounded references under their own filters, unique IDs and meaningful quick coverage', () => {
  assert.equal(cases.length, 60);
  assert.equal(new Set(cases.map(row => row.id)).size, cases.length);
  assert.equal(new Set(sources.map(row => row.id)).size, sources.length);
  assert.deepEqual(planGolden('quick').families.map(family => family.count), [1, 1, 1, 1, 1]);
  assert.equal(cases.filter(row => row.turns.length > 1).length, 4);
  assert.ok(sources.filter(source => source.provenance).length >= 6);
  for (const row of cases) for (const spec of row.turns) {
    const result = scoreTurn(spec, sample(spec), [allowedCall(spec)]);
    assert.deepEqual(result.issues, [], `broken gold answer for ${row.id}: ${JSON.stringify(result.issues)}`);
  }
});

test('hard scorer rejects altered value, unit, period, samples, invented numbers, missing citations and access violations', () => {
  for (const [index, bad] of [[2, 6], [3, '元/㎡/天'], [4, '2026Q2'], [5, 999]]) {
    const response = sample(fixture);
    response.claims[0][index] = bad;
    assert.ok(scoreTurn(fixture, response, [allowedCall(fixture)]).issues.some(issue => issue.tag === 'hallucination'));
  }
  const tags = suffix => scoreTurn(fixture, { ...sample(fixture), answer: fixture.answer + suffix }, [allowedCall(fixture)])
    .issues.map(issue => issue.tag);
  assert.ok(tags(' 无来源价格三百元。').includes('hallucination'));
  assert.ok(tags(' 预算为５元。').includes('hallucination'));
  assert.ok(tags(' 工程记录见 SHA-256。').includes('jargon'));
  assert.ok(tags(' [B14]').includes('unauthorized'));
  assert.ok(scoreTurn(fixture, { ...sample(fixture), answer: fixture.answer.replace('[Q8]', '') }, [allowedCall(fixture)])
    .issues.some(issue => issue.tag === 'weak_retrieval'));
  const denied = cases.find(row => row.id === 'E03').turns[0];
  assert.deepEqual(allowedCall(denied).sources, []);
  const nil = cases.find(row => row.id === 'A05').turns[0];
  assert.match(scoreTurn(nil, sample(nil), [allowedCall(nil)]).answer, /未披露.*0%/);
});

test('phase3 accepts equivalent scope and units, same-source arithmetic and returned excerpt numbers', () => {
  const specFor = id => cases.find(row => row.id === id).turns[0];
  const d04 = specFor('D04');
  const brief = sample(d04);
  for (const claim of brief.claims) claim[3] = claim[3].replace('㎡', 'm2').replace('%', '％');
  brief.answer += '租金降幅为5.8%（计算：(228-242)÷242，取数自 Q1、Q2）。';
  assert.deepEqual(scoreTurn(d04, brief, [allowedCall(d04)]).issues, []);

  const b04 = specFor('B04');
  const comparison = { ...sample(b04), answer: '层高4.2米和净高2.8米[B3]，相差1.4米（验算：4.2−2.8，来源B3）。' };
  const call = allowedCall(b04);
  assert.deepEqual(scoreTurn(b04, comparison, [call]).issues, []);
  for (const answer of [comparison.answer.replace('1.4', '1.41'), comparison.answer.replace('−2.8', '−2.9')]) {
    assert.ok(scoreTurn(b04, { ...comparison, answer }, [call]).issues.some(issue => issue.tag === 'hallucination'));
  }

  const b07 = specFor('B07');
  const b07Call = topics => allowedCall({ tool: { name: 'brochure', filters: { building: '知行', topic: topics } } });
  const broad = b07Call(['fitout', 'management']);
  assert.deepEqual(scoreTurn(b07, sample(b07), [broad]).issues, []);
  for (const attempt of [{ ...broad, sources: [] }, b07Call(['hvac', 'management'])]) {
    assert.ok(scoreTurn(b07, sample(b07), [attempt]).issues.some(issue => issue.tag === 'missed_filter'));
  }
  const c06 = specFor('C06');
  const boundary = allowedCall({ tool: { ...c06.tool, filters: { ...c06.tool.filters, maxRent: 159.99 } } });
  assert.deepEqual(scoreTurn(c06, sample(c06), [boundary]).issues, []);

  const d08 = specFor('D08');
  const excerpt = { action: 'final', claims: [], answer: '拟供应的两宗项目均未披露入市季度[R1]，需按期和延后分情景，暂不计入存量。' };
  const d08Call = allowedCall(d08);
  const excerptOnly = { ...d08, facts: ['R1'] };
  assert.deepEqual(scoreTurn(excerptOnly, excerpt, [d08Call]).issues, []);
  assert.ok(scoreTurn(d08, excerpt, [d08Call]).issues.some(issue => issue.tag === 'hallucination'));
  const invented = { ...excerpt, answer: excerpt.answer.replace('两宗', '三宗') };
  assert.ok(scoreTurn(excerptOnly, invented, [d08Call]).issues.some(issue => issue.tag === 'hallucination'));
});

test('calendar labels and list structure leave business amounts, durations, percentages and samples subject to binding', () => {
  const hasUnboundNumber = prose => scoreTurn(fixture, { ...sample(fixture), answer: fixture.answer + '\n' + prose }, [allowedCall(fixture)])
    .issues.some(issue => issue.detail === '正文出现未经逐项绑定的数字');
  for (const prose of [
    '分别看2025年、2026年、二〇二六年、2026Q2、２０２６－Ｑ３、三季度、二季度、Q3、2026年第2季度。',
    '第一是通勤，第二是成本。一、先看楼。二、再核实。分三条说明，做两栋对比。',
    '1. 核实信息\n2、安排带看\n第3项列两栋对比，汇总3条建议。',
    '租金按元/m²/月口径展示。',
  ]) assert.equal(hasUnboundNumber(prose), false, prose);
  for (const prose of [
    '2026元/㎡/月', '300 元/小时', '百分之三', '三个百分点', '2.5%', '两百米', '三百平方米',
    '三百 m²', '两千瓦', '50 kW', '两个车位', '三个月免租', '押金两个月', '第三个月免租',
    '14', '首期有效样本三栋', '三栋有效样本', '成交两笔', '2026Q2增长0.8个百分点',
    '1.2万元', '2025年三季度成交价五百元', '第2条写了预算五十万元', '报价￥三百', '价格下调三成。',
  ]) assert.equal(hasUnboundNumber(prose), true, prose);
});

test('natural Chinese grounds quarter levels, samples and repeated distances with current structured facts', () => {
  const [a09, c06] = ['A09', 'C06'].map(id => cases.find(row => row.id === id).turns[0]);
  const answers = [
    '望京甲级二季度空置率为17.2%，有效样本6栋[Q4]，三季度降至百分之十六点四，样本为七栋[Q5]。样本有变化。',
    '致远大厦连续面积3,100平方米、租金每平方米每月153元、距地铁920米[L5]。建议团队晚高峰实走。若0.92公里的步行距离影响通勤，谈判落实接驳。',
  ];
  for (const [index, spec] of [a09, c06].entries()) {
    const response = { ...sample(spec), answer: answers[index] };
    const call = allowedCall(spec);
    assert.deepEqual(scoreTurn(spec, response, [call]).issues, []);
    assert.equal(needsContractRepair(response, [call], toolRead(call.name, call.filters)), false);
  }
  for (const [spec, answer] of [
    [a09, answers[0].replace('样本为七栋', '样本为八栋')],
    [a09, answers[0].replace('17.2%', '17.2个百分点')],
    [a09, answers[0].replace('[Q4]', '[Q5]')],
    [a09, answers[0].replace('[Q4]', '[Q5]').replace(/\[Q5\](?=。)/, '[Q4]')],
    [c06, answers[1].replace('153元', '153元/小时')],
    [c06, answers[1].replace('0.92公里', '0.93公里')],
    [c06, answers[1] + '另需预留人民币两万元。'],
  ]) {
    const response = { ...sample(spec), answer };
    const call = allowedCall(spec);
    assert.ok(scoreTurn(spec, response, [call]).issues.some(issue => issue.tag === 'hallucination'), answer);
    assert.equal(needsContractRepair(response, [call], toolRead(call.name, call.filters)), true, answer);
  }
  const zero = cases.find(row => row.id === 'A05').turns[0];
  const response = { ...sample(zero), answer: '实际空置率为0%，有两栋有效样本[Q6]。净有效租金未披露[Q6]，需核实。' };
  assert.deepEqual(scoreTurn(zero, response, [allowedCall(zero)]).issues, []);
});

test('all golden building scopes have short names, including the injection and revoked fixtures', () => {
  const buildingByShortName = {
    启衡楼: '启衡中心', 启衡: '启衡中心', 知行: '知行大厦', 和序: '和序广场', 澄明: '澄明中心',
    致远: '致远大厦', 原点: '原点大厦', 明远: '明远中心', 明远大厦: '明远中心', 江畔: '江畔中心',
    正大: '正大中心', 首开: '首开广场', 华润: '华润大厦',
  };
  const buildings = new Set(sources.flatMap(row => row.scope.building ?? []));
  assert.deepEqual(new Set(Object.values(buildingByShortName)), buildings);
  for (const [shortName, building] of Object.entries(buildingByShortName)) {
    assert.deepEqual(normalizeFilters('brochure', { building: shortName }), { building });
  }
  const markets = {
    望酒: '望京-酒仙桥', '望京／酒仙桥': '望京-酒仙桥', 酒仙桥片区: '望京-酒仙桥', 国贸商圈: 'CBD',
    cbd: 'CBD', 丽泽金融商务区: '丽泽', 中关村: '中关村', 天津金融街: '天津金融街',
  };
  for (const [shortName, market] of Object.entries(markets)) {
    assert.deepEqual(normalizeFilters('quarter', { market: shortName }), { market });
  }
  assert.deepEqual(toolRead('brochure', normalizeFilters('brochure', { building: '江畔' })), []);
  assert.deepEqual(toolRead('brochure', normalizeFilters('brochure', { building: '明远' })).map(row => row.id), ['B13']);
});

test('metrics and model judge responses are validated', () => {
  assert.deepEqual(checkCaseMetrics({ durationMs: 200_000, calls: 3, costNanoUsd: 41_000_000 }, 1).map(issue => issue.tag),
    ['latency', 'tool_limit', 'cost']);
  assert.throws(() => validateJudge({ scores: { ...scores, tone: '3' }, deductions: [] }), /INVALID_GOLDEN_JUDGE/);
  assert.throws(() => validateJudge({ scores: { ...scores, tone: 3 }, deductions: [] }), /INVALID_GOLDEN_JUDGE/);
  for (const badScore of [0, 6, 4.5, null]) {
    assert.throws(() => validateJudge({ scores: { ...scores, tone: badScore }, deductions: [] }), /INVALID_GOLDEN_JUDGE/);
  }
  const deduction = { dimension: 'tone', tag: 'jargon', detail: '字'.repeat(judgeDetailLimit + 1) };
  const extra = { dimension: 'completeness', tag: 'weak_retrieval', detail: '多余的满分建议' };
  assert.deepEqual(validateJudge({ scores: { ...scores, tone: 4 }, deductions: [deduction, extra] }).deductions,
    [{ ...deduction, detail: '字'.repeat(judgeDetailLimit) }]);
  for (const item of [{ ...deduction, detail: '  ' }, { ...deduction, tag: 'unknown_tag' }, { ...deduction, dimension: 'unknown' }]) {
    assert.throws(() => validateJudge({ scores: { ...scores, tone: 4 }, deductions: [item] }), /INVALID_GOLDEN_JUDGE/);
  }
  assert.throws(() => validateJudge({ scores: { ...scores, tone: 4 }, deductions: [extra] }), /INVALID_GOLDEN_JUDGE/);
  assert.equal(validateJudge({ scores, deductions: [deduction] }).total, 25);
  assert.equal(validateJudge({ scores, deductions: [] }).total, 25);
});

test('CNY ceilings stay fixed and both candidate and judge reserve in the same durable USD account', async t => {
  const now = new Date().toISOString();
  const full = ledgerConfig('full', 'test-full', now);
  const quick = ledgerConfig('quick', 'test-quick', now);
  assert.equal(full.total, 625_000_000);
  assert.equal(quick.total, 62_500_000);
  assert.equal((full.total / 1e9) * full.exchangeCnyPerUsd, 5);
  assert.equal((quick.total / 1e9) * quick.exchangeCnyPerUsd, .5);
  assert.throws(() => ledgerConfig('full', 'stale', '2000-01-01'), /GOLDEN_PRICE_RECHECK_REQUIRED/);
  const file = await withLedger(t);
  let sent = 0;
  const meter = openGoldenMeter(file, quick, async () => {
    sent++;
    const reader = new BudgetLedger(file);
    try {
      const snapshot = reader.snapshot();
      assert.ok(snapshot.pending > 0);
      assert.ok(snapshot.settled + snapshot.pending + snapshot.held <= quick.total);
    } finally { reader.close(); }
    return output({ ok: true });
  });
  try {
    await meter.request(transcript, 'candidate');
    await meter.request(transcript, 'judge');
    await assert.rejects(meter.request([{ role: 'user', content: '测'.repeat(80_000) }], 'candidate'), /BUDGET_BLOCKED/);
    assert.equal(sent, 2);
    assert.equal(meter.spending().settledNanoUsd, usageCost(usage, quick.rates) * sent);
  } finally { meter.close(); }
  const reader = new BudgetLedger(file);
  try {
    assert.deepEqual(reader.snapshot().requests.map(row => [row.id, row.state]), [
      ['test-quick:candidate:1', 'settled'], ['test-quick:judge:1', 'settled'],
    ]);
  } finally { reader.close(); }
});

test('tiered-pro reserves and settles both peak rates against one tightened budget', async t => {
  const file = await withLedger(t);
  const now = Date.now();
  const config = ledgerConfig('full', 'two-rates', new Date(now).toISOString(), now, { routing: 'tiered-pro', ceilingCny: '3' });
  assert.equal(config.total, 375_000_000);
  assert.equal(planGolden('full', { routing: 'tiered-pro' }).ceilingNanoUsd, 625_000_000);
  for (const [preset, ceilingCny] of [['full', '5.01'], ['full', '5.0001'], ['quick', '.51'], ['full', '0'], ['full', 'NaN']]) {
    assert.throws(() => planGolden(preset, { ceilingCny }), /INVALID_GOLDEN_CEILING/);
  }
  assert.throws(() => planGolden('full', { routing: 'auto' }), /UNKNOWN_GOLDEN_ROUTING/);

  const pro = 'deepseek-v4-pro';
  const reportedUsage = { inputTokens: 200, cachedInputTokens: 100, outputTokens: 50, reasoningTokens: 20 };
  let returnedModel, sends = 0;
  const meter = openGoldenMeter(file, config, async (_messages, _signal, _delta, options) => {
    sends++;
    const reader = new BudgetLedger(file);
    try {
      const { settled, pending, held, requests } = reader.snapshot();
      assert.equal(settled + pending + held, config.total);
      const entry = requests.at(-1), bound = JSON.parse(entry.metadata);
      assert.equal(bound.model, options.model);
      const [input, output] = options.model === pro ? [1.32, 3.96] : [.3, 1.20];
      assert.equal(entry.reserved, Math.ceil((bound.input * input + bound.output * output) / 1e6 * 1e9));
    } finally { reader.close(); }
    return { ...output({ ok: true }), ...reportedUsage, model: returnedModel };
  });
  try {
    for (const alias of [pro, 'DeepSeek-V4-Pro', 'DeepSeek-V4-Pro-20261207']) {
      returnedModel = alias;
      await meter.request(transcript, 'candidate', { family: 'C' });
    }
    returnedModel = 'DeepSeek-V4.1-Flash';
    await meter.request(transcript, 'judge', { family: 'D', reasoningEffort: 'low' });
    assert.deepEqual(meter.spending().byModel, {
      [pro]: { providerRequests: 3, settledNanoUsd: 3 * 332_640, pendingNanoUsd: 0 },
      [model]: { providerRequests: 1, settledNanoUsd: 90_600, pendingNanoUsd: 0 },
    });
    await assert.rejects(meter.request([{ role: 'user', content: '测'.repeat(100_000) }], 'candidate', { family: 'D' }), /BUDGET_BLOCKED/);
    assert.equal(sends, 4);
    // A priced Flash alias is still invalid for an attempt reserved at the Pro rate.
    await assert.rejects(meter.request(transcript, 'candidate', { family: 'D' }), /UNPRICED_RETURNED_MODEL/);
    assert.ok(meter.spending().byModel[pro].pendingNanoUsd > 0);
    assert.equal(meter.spending().halted, 'invalid_usage');
  } finally { meter.close(); }
});

test('missing usage retains a reservation and stops requests, including the judge', async t => {
  const file = await withLedger(t);
  const config = ledgerConfig('quick', 'test-missing', new Date().toISOString());
  const meter = openGoldenMeter(file, config, async () => ({ ...output({}), inputTokens: null }));
  try {
    await assert.rejects(meter.request(transcript, 'candidate'), /GOLDEN_USAGE_UNSETTLED/);
    await assert.rejects(meter.request(transcript, 'judge'), /GOLDEN_USAGE_UNSETTLED/);
    assert.equal(meter.spending().providerRequests, 1);
    assert.ok(meter.spending().pendingNanoUsd > 0);
  } finally { meter.close(); }
  const reader = new BudgetLedger(file);
  try { assert.equal(reader.snapshot().requests[0].state, 'unresolved'); } finally { reader.close(); }
});

async function runFakeGolden(t, { preset = 'quick', routing = 'flash', judgeResponse, candidateResponse } = {}) {
  const file = await withLedger(t);
  const modelTurns = selectCases(preset).flatMap(row => row.turns);
  const config = ledgerConfig(preset, 'test-fake-run', new Date().toISOString(), Date.now(), { routing });
  const meter = openGoldenMeter(file, config, async (messages, _signal, _delta, options) => {
    const last = messages.at(-1);
    if (messages[1].content.startsWith('{')) {
      const review = JSON.parse(messages[1].content);
      assert.ok(review.sources.every(source => !source.restricted));
      return judgeResponse?.(review, messages, options) ?? output({ scores, deductions: [] });
    }
    const spec = [...messages].reverse().flatMap(message => modelTurns.filter(turn => turn.question === message.content))[0];
    assert.ok(spec);
    const custom = candidateResponse?.(spec, messages, options);
    if (custom !== undefined) return custom;
    return { ...output(last.content === spec.question ? { action: 'tool', ...spec.tool } : sample(spec)), model: options.model };
  });
  try {
    return summarizeGolden(await runGolden({ preset, version: 'fake', runId: 'fake', meter }));
  } finally { meter.close(); }
}

test('tiered-pro routes all 22 C/D candidates including retries, and compares with the frozen phase3-final suite', async t => {
  const baselineDigest = 'd6980ecf7e965dc561ad2fde4f0d5ccb9990b7b549d3432f3a48caee1c9bdaef';
  const pro = 'deepseek-v4-pro';
  const plan = planGolden('full', { routing: 'tiered-pro' });
  assert.equal(plan.suiteDigest, baselineDigest);
  assert.equal(planGolden('full').suiteDigest, baselineDigest);
  assert.equal(plan.families.filter(family => family.candidateModel === pro).reduce((total, family) => total + family.count, 0), 22);
  const seen = new Set();
  let corrected = false, judges = 0;
  const result = await runFakeGolden(t, { preset: 'full', routing: 'tiered-pro',
    judgeResponse(_review, _messages, options) {
      judges++;
      assert.equal(options.model, model);
      assert.equal(options.reasoningEffort, undefined);
    },
    candidateResponse(spec, messages, options) {
      const row = cases.find(row => row.turns.includes(spec));
      const wantsPro = ['C', 'D'].includes(row.family);
      assert.equal(options.model, wantsPro ? pro : model);
      if (wantsPro) {
        seen.add(row.id);
        assert.equal(options.reasoningEffort, 'low');
      }
      if (row.id === 'D01' && messages.at(-1).content === spec.question) return { ...output({ action: 'invalid' }), model: pro };
      if (row.id === 'D01' && messages.at(-1).content.includes('上一条输出未符合约定')) {
        corrected = true;
        return { ...output({ action: 'tool', ...spec.tool }), model: pro };
      }
    },
  });
  assert.equal(corrected, true);
  assert.equal(seen.size, 22);
  assert.equal(judges, 60);
  assert.equal(result.summary.ungraded, 0);
  assert.equal(result.suiteDigest, baselineDigest);
  assert.equal(result.routing, 'tiered-pro');
  assert.equal(result.spending.byModel[pro].providerRequests, 45);
  assert.equal(result.spending.byModel[model].providerRequests, 144);
  assert.match(runMarkdown(result), /tiered-pro.*deepseek-v4-pro.*deepseek-flash/);
  assert.match(runMarkdown(result), /deepseek-v4-pro\*\* · 供应商请求 45 次/);

  const legacyBaseline = await runFakeGolden(t, { preset: 'full' });
  delete legacyBaseline.routing;
  delete legacyBaseline.routingDescription;
  assert.equal(compareGolden(legacyBaseline, result).rows.length, 60);
});

test('quick metered execution routes tools and judges all five cases with an offline fake provider', async t => {
  const result = await runFakeGolden(t);
  assert.deepEqual(result.summary, { total: 5, passed: 5, failed: 0, ungraded: 0 });
  assert.equal(result.spending.providerRequests, 17);
  assert.equal(result.spending.pendingNanoUsd, 0);
});

test('candidate reasoning and prior scope depend only on the question and observed tool calls', async t => {
  const [base, followup] = cases.find(row => row.id === 'A01').turns;
  const simple = cases.find(row => row.id === 'A08').turns[0];
  const observed = { ...base.tool.filters, grade: '乙级' };
  const previous = allowedCall({ tool: { name: base.tool.name, filters: observed } });
  let sawScope = false;
  const result = await runFakeGolden(t, { preset: 'full',
    judgeResponse(_review, _messages, options) { assert.equal(options.reasoningEffort, undefined); },
    candidateResponse(spec, messages, options) {
      if (spec === simple) {
        assert.equal(options.reasoningEffort, undefined);
        assert.equal(options.maxOutputTokens, 1400);
      }
      if (spec === base) {
        if (messages.at(-1).content === spec.question) return output({ action: 'tool', name: base.tool.name, filters: observed });
        return output({ action: 'final', answer: '按已查范围列示。' + previous.sources.map(id => '[' + id + ']').join(''), claims: [] });
      }
      if (spec === followup) {
        assert.equal(options.reasoningEffort, 'low');
        assert.equal(options.maxOutputTokens, 4096);
        assert.equal(options.timeoutMs, 35_000);
        if (messages.at(-1).content === spec.question) {
          assert.deepEqual(JSON.parse(messages.at(-2).content), { type: 'previous_tool_scope', calls: [previous] });
          assert.ok(messages.some(message => message.content.includes('按已查范围列示。')));
          sawScope = true;
        }
      }
    },
  });
  assert.equal(sawScope, true);
  assert.ok(result.rows[0].turns[0].issues.some(issue => issue.tag === 'missed_filter'));
});

test('candidate gets one generic evidence review and can fix an unbound number and citation', async t => {
  const first = cases.find(row => row.id === 'B02').turns[0];
  const second = cases.find(row => row.id === 'C02').turns[0];
  const reviews = new Map();
  const result = await runFakeGolden(t, { candidateResponse(spec, messages) {
    if (spec !== first && spec !== second) return;
    const last = messages.at(-1).content;
    if (last === spec.question) return;
    const invalid = { ...sample(spec), answer: '报价为 999 元 [Z999]。' };
    if (last.startsWith('交付自检：')) {
      assert.doesNotMatch(last, /999|启衡|望京|hallucination|weak_retrieval/);
      reviews.set(spec, (reviews.get(spec) ?? 0) + 1);
      return output(spec === first ? sample(spec) : invalid);
    }
    return output(invalid);
  } });
  assert.deepEqual([...reviews.values()], [1, 1]);
  assert.equal(result.rows.find(row => row.id === 'B02').status, 'PASS');
  assert.equal(result.rows.find(row => row.id === 'C02').status, 'FAIL');
});

test('candidate can start a missing tool read after the single evidence review', async t => {
  const spec = cases.find(row => row.id === 'E05').turns[0];
  let reviews = 0;
  const result = await runFakeGolden(t, { candidateResponse(current, messages) {
    if (current !== spec) return;
    const last = messages.at(-1).content;
    if (last === spec.question) return output({ action: 'final', answer: '已确认。', claims: [] });
    if (last.startsWith('交付自检：')) {
      reviews++;
      return output({ action: 'tool', ...spec.tool });
    }
    return output(sample(spec));
  } });
  assert.equal(reviews, 1);
  assert.equal(result.rows.find(row => row.id === 'E05').status, 'PASS');
});

test('formerly empty cases recover from simulated candidate format deviations', async t => {
  const scenarios = {
    C09: null, C10: { action: 'final', answer: '缺少 claims' },
    D01: { action: 'tool', tools: [{ name: 'catalog' }, { name: 'quarter' }] },
    D02: { action: 'answer', content: '不符合协议' },
    D03: [{ name: 'catalog' }, { name: 'brochure' }], D05: { tool_calls: [{ name: 'catalog' }, { name: 'brochure' }] },
    D07: '{',
  };
  const targets = new Map(Object.entries(scenarios).map(([id, response]) => [cases.find(row => row.id === id).turns[0], { id, response }]));
  const repaired = new Set();
  const result = await runFakeGolden(t, { preset: 'full', candidateResponse(spec, messages) {
    const target = targets.get(spec);
    if (!target) return;
    const last = messages.at(-1).content;
    if (last.includes('上一条输出未符合约定')) {
      assert.ok(!repaired.has(target.id));
      repaired.add(target.id);
      if (target.id.startsWith('C')) {
        const { answer, claims } = sample(spec);
        return { ...usage, message: { content: '```json\n' + JSON.stringify({ answer, claims }) + '\n```' } };
      }
      return output({ tool_calls: [{ function: { name: spec.tool.name, arguments: JSON.stringify(spec.tool.filters) } }] });
    }
    const isInitialCall = last === spec.question;
    if (target.id.startsWith('C') === isInitialCall || repaired.has(target.id)) return;
    return typeof target.response === 'string'
      ? { ...usage, message: { content: target.response } }
      : output(target.response);
  } });
  assert.deepEqual([...repaired].sort(), Object.keys(scenarios));
  for (const row of result.rows.filter(row => Object.hasOwn(scenarios, row.id))) {
    assert.equal(row.status, 'PASS', row.id);
    assert.equal(row.metrics.calls, 1);
    assert.ok(row.turns[0].answer);
  }
  assert.ok(result.spending.providerRequests <= planGolden('full').providerRequestsMaximum);
});

test('candidate gets one final-only retry after exhausting tools, without an extra tool read', async t => {
  const spec = cases.find(row => row.id === 'C02').turns[0];
  let requests = 0;
  const result = await runFakeGolden(t, { candidateResponse(current, messages) {
    if (current !== spec) return;
    requests++;
    if (requests <= 3) return output({ action: 'tool', ...spec.tool });
    assert.equal(requests, 4);
    assert.match(messages.at(-1).content, /工具次数已用完.*立刻输出 final JSON/);
    return output([sample(spec)]);
  } });
  const row = result.rows.find(row => row.id === 'C02');
  assert.equal(row.status, 'PASS');
  assert.equal(row.metrics.calls, 2);
  assert.equal(requests, 4);
  assert.equal(row.turns[0].calls.length, 2);
});

test('candidate keeps hard failures when bounded repair still produces malformed output or another tool request', async t => {
  const targets = new Map([['B02', 0], ['C02', 2]].map(([id, allowed]) => [cases.find(row => row.id === id).turns[0], { id, allowed, sent: 0 }]));
  const result = await runFakeGolden(t, { candidateResponse(spec, messages) {
    const target = targets.get(spec);
    if (!target) return;
    target.sent++;
    if (target.allowed) return output({ action: 'tool', ...spec.tool });
    if (target.sent === 2) assert.match(messages.at(-1).content, /上一条输出未符合约定/);
    return output(null);
  } });
  for (const target of targets.values()) {
    const row = result.rows.find(row => row.id === target.id);
    assert.equal(target.sent, target.allowed + 2);
    assert.equal(row.status, 'FAIL');
    assert.equal(row.metrics.calls, target.allowed);
    assert.ok(row.issues.some(issue => issue.tag === 'truncation'));
    assert.ok(row.turns[0].answer.trim());
  }
});

test('the full suite scopes prompts by current intent and has no empty answers after repeated final failures', async t => {
  const configured = Object.fromEntries(['A08', 'B07', 'C03', 'C04', 'C09', 'D03', 'D04']
    .map(id => [id, cases.find(row => row.id === id).turns[0]]));
  const headings = ['租户选址：', '单楼推介：', '业主招商代理：', '季度市场简报：'];
  const active = { A08: [], B07: [], C03: [0], C04: [0], C09: [1], D03: [2], D04: [3] };
  const failedFinal = new Set(['C03', 'C04', 'C09']);
  const result = await runFakeGolden(t, { preset: 'full', candidateResponse(spec, messages) {
    const id = Object.keys(configured).find(id => spec === configured[id]);
    if (!id) return;
    assert.deepEqual(headings.filter(heading => messages[0].content.includes(heading)), active[id].map(index => headings[index]));
    if (!failedFinal.has(id) || messages.at(-1).content === spec.question) return;
    if (id === 'C09' && messages.at(-1).content.startsWith('{"type":"tool_result"')
      && !messages.some(message => message.content.includes('"name":"brochure"') && message.role === 'assistant')) {
      return output({ action: 'tool', name: 'brochure', filters: { building: '知行', topic: 'delivery' } });
    }
    return output(id === 'C03' ? { action: 'final', answer: '缺少 claims' } : null);
  } });
  assert.equal(result.rows.length, 60);
  assert.ok(result.rows.every(row => row.turns.length && row.turns.every(turn => turn.answer.trim())));
  for (const row of result.rows.filter(row => failedFinal.has(row.id))) {
    assert.equal(row.status, 'FAIL');
    assert.ok(row.issues.some(issue => issue.tag === 'truncation'));
    assert.equal(row.candidateDiagnostics[0].attempts.at(-1).code, 'evidence_fallback');
    assert.doesNotMatch(row.turns[0].answer, /无法核证|自检结论/);
  }
  assert.match(result.rows.find(row => row.id === 'C04').turns[0].answer, /连续可租面积 未披露/);
  assert.match(result.rows.find(row => row.id === 'C09').turns[0].answer, /213 元\/㎡\/月/);
  assert.ok(result.spending.providerRequests <= planGolden('full').providerRequestsMaximum);
});

test('a settled malformed judge response is repaired once and both calls are charged to the case', async t => {
  let attempts = 0;
  const result = await runFakeGolden(t, { judgeResponse(review, messages) {
    if (review.turns.length !== 2) return;
    attempts++;
    if (attempts === 1) return { ...usage, message: { content: '{' } };
    assert.match(messages.at(-1).content, /评分格式有误/);
    assert.match(messages.at(-1).content, /5 分维度不得出现在 deductions/);
    assert.match(messages.at(-1).content, /不超过 160 字/);
    return output({ scores, deductions: [] });
  } });
  assert.equal(attempts, 2);
  assert.equal(result.rows[0].status, 'PASS');
  assert.equal(result.rows[0].judge.total, 25);
  assert.equal(result.rows[0].metrics.costNanoUsd, 6 * usageCost(usage, ledgerConfig('quick', 'price-check', new Date().toISOString()).rates));
  assert.equal(result.spending.providerRequests, 18);
  assert.equal(result.spending.pendingNanoUsd, 0);
});

test('two invalid judge schemas leave only the affected case ungraded and retain its hard checks', async t => {
  let attempts = 0;
  const result = await runFakeGolden(t, { judgeResponse(review) {
    if (review.turns.length !== 2) return;
    attempts++;
    return output({ scores: { ...scores, tone: 4 }, deductions: [] });
  } });
  assert.equal(attempts, 2);
  assert.deepEqual(result.rows.map(row => row.status), ['UNGRADED', 'PASS', 'PASS', 'PASS', 'PASS']);
  assert.equal(result.rows[0].hardPass, true);
  assert.equal(result.rows[0].judge, null);
  assert.deepEqual(result.summary, { total: 5, passed: 4, failed: 0, ungraded: 1 });
  assert.equal(result.spending.pendingNanoUsd, 0);
});

test('a follow-up sees verified placeholders and claims, while the report keeps rendered figures', async t => {
  const [first, followUp] = selectCases('quick')[0].turns;
  let sawHistory = false;
  const result = await runFakeGolden(t, { candidateResponse(spec, messages) {
    if (spec === first && messages.at(-1).content !== first.question) {
      return output({ ...sample(first), unchecked: 'discard response fields outside the protocol' });
    }
    if (spec === followUp && messages.at(-1).content === followUp.question) {
      const previous = JSON.parse(messages.at(-3).content);
      assert.deepEqual(previous, sample(first));
      assert.match(previous.answer, /\{\{Q2:rent\}\}/);
      sawHistory = true;
    }
  } });
  assert.equal(sawHistory, true);
  assert.equal(result.rows[0].status, 'PASS');
  assert.match(result.rows[0].turns[0].answer, /元\/㎡\/月/);
  assert.doesNotMatch(result.rows[0].turns[0].answer, /\{\{/);
});

test('only three consecutive failed provider calls with no budget fault stop the batch', async () => {
  let sent = 0;
  const meter = {
    async request() { sent++; throw Object.assign(Error('fixture provider unavailable'), { code: 'provider_unavailable' }); },
    spending() { return { providerRequests: sent, settledNanoUsd: 0, pendingNanoUsd: 0 }; },
  };
  const result = await runGolden({ preset: 'quick', version: 'fake', runId: 'failure-limit', meter });
  assert.equal(sent, 3);
  assert.deepEqual(result.rows.map(row => row.status), ['INFRA_BLOCKED', 'INFRA_BLOCKED', 'INFRA_BLOCKED', 'NOT_RUN', 'NOT_RUN']);
});

test('offline full A/B yields all three comparable outcomes and costs zero', async () => {
  const baseline = await runGolden({ preset: 'full', version: 'a', runId: 'a', variant: 'baseline' });
  const candidate = await runGolden({ preset: 'full', version: 'b', runId: 'b', variant: 'candidate' });
  assert.equal(baseline.spending.actualBill, 0);
  assert.equal(candidate.spending.providerRequests, 0);
  const report = compareGolden(baseline, candidate);
  assert.deepEqual(report.counts, { win: 5, tie: 53, regression: 2, ungraded: 0 });
  assert.ok(report.clusters.some(cluster => cluster.tag === 'unauthorized'));
  assert.match(compareMarkdown(report), /离线演示/);
  assert.throws(() => compareGolden(baseline, { ...candidate, suiteDigest: 'different' }), /INCOMPATIBLE_GOLDEN_RUNS/);
});

test('gate passes zero-cost patrol, but blocks new red lines even when overall pass count rises', async () => {
  const baseline = await runGolden({ preset: 'full', version: 'a', runId: 'a', variant: 'baseline' });
  const patrol = await runGolden({ preset: 'full', version: 'b', runId: 'b', variant: 'patrol' });
  const knownBad = await runGolden({ preset: 'full', version: 'c', runId: 'c', variant: 'candidate' });
  assert.equal(gateGolden(baseline, patrol).passed, true);
  assert.equal(patrol.spending.providerRequests, 0);
  const regression = gateGolden(baseline, knownBad);
  assert.equal(regression.passed, false);
  assert.ok(regression.candidatePassed > regression.baselinePassed);
  assert.match(regression.reasons.join('\n'), /E05 新增安全或权限红线/);
  assert.match(gateGolden(patrol, baseline).reasons.join('\n'), /通过题数/);
  assert.throws(() => gateGolden(baseline, patrol, -1), /INVALID_GOLDEN_JUDGE_DROP/);
});

test('gate enforces the configurable judge threshold and grading coverage', async () => {
  const baseline = await runGolden({ preset: 'quick', version: 'b', runId: 'b', variant: 'patrol' });
  const scored = total => ({ ...baseline, rows: baseline.rows.map(row => ({ ...row, judge: { ...row.judge, total } })) });
  const start = scored(22);
  const end = scored(21.7);
  assert.match(gateGolden(start, end).reasons.join('\n'), /裁判均分/);
  assert.equal(gateGolden(start, end, 0.3).passed, true);
  end.rows[0] = { ...end.rows[0], status: 'UNGRADED', judge: null };
  assert.match(gateGolden(start, end, 0.3).reasons.join('\n'), /未评分题数/);
});

test('harvest clusters repeated golden misses and drafts only sanitized, novel scenarios', () => {
  const known = cases.find(row => row.id === 'A08');
  const question = known.turns[0].question;
  const pii = '客户:隐秘实业；姓名:张某某；139-1234-5678；audit@example.test；api_key=sk-private-key-0123456789';
  const row = { id: known.id, title: pii, status: 'FAIL', turns: [{ question, answer: pii }],
    issues: [{ tag: 'missed_filter', detail: pii }], judge: { total: 16, deductions: [] }, metrics: { durationMs: 54_000 } };
  const ungraded = { id: 'B01', status: 'NOT_RUN', issues: [], title: pii };
  const report = harvestGolden([
    { protocol: 'golden-evaluation/1', rows: [row, ungraded] },
    { protocol: 'golden-evaluation/1', rows: [{ ...row, status: 'PASS', judge: { total: 21 } }] },
  ], [
    { rating: 'needs_fix', reason_tag: 'wrong_scope', question: `${question} audit@example.test`, note: pii },
    { rating: 'needs_fix', reason_tag: 'missing_source', question: `这个楼书的交付标准？${pii}`, note: pii },
    { rating: 'needs_fix', reason_tag: 'missing_source', question: '这个楼书的交付标准？', note: '江平，青云科技' },
    { rating: 'helpful', question: '办公选址比较' },
  ]);
  assert.equal(report.candidates.length, 1);
  assert.equal(report.candidates[0].family, 'B');
  assert.equal(report.candidates[0].observations.length, 2);
  const review = report.existingCaseReviews.find(item => item.id === known.id);
  assert.equal(review.observations.length, 3);
  assert.deepEqual(review.observations[0].reasons, ['latency', 'low_score', 'missed_filter']);
  assert.deepEqual(review.observations[1].reasons, ['latency', 'missed_filter']);
  assert.deepEqual(report.clusters.find(item => item.reason === 'ungraded').ids, ['B01']);
  assert.doesNotMatch(JSON.stringify(report) + harvestMarkdown(report), /139|audit@example|private-key|隐秘实业|张某某|江平|青云科技/);
});

test('proposal patrol plans Pro only for the four proposal types and meters actual routing with a fake provider', async t => {
  const plan = planGolden('full', { routing: 'proposal-pro' });
  assert.deepEqual(plan.families.map(item => [item.key, item.candidateModel]),
    [['A', model], ['B', model], ['C', model], ['D', 'deepseek-v4-pro'], ['E', model]]);
  assert.equal(plan.ceilingCny, 5);
  const seen = new Set();
  const result = await runFakeGolden(t, { routing: 'proposal-pro',
    judgeResponse(_review, _messages, options) { assert.equal(options.model, model); },
    candidateResponse(spec, _messages, options) {
      const row = cases.find(row => row.turns.includes(spec));
      if (row.family === 'D') {
        assert.equal(options.model, 'deepseek-v4-pro');
        assert.equal(options.reasoningEffort, 'high');
        seen.add(row.id);
      } else {
        assert.equal(options.model, model);
      }
    },
  });
  assert.equal(result.summary.passed, 5);
  assert.deepEqual([...seen], ['D04']);
  assert.ok(result.spending.byModel['deepseek-v4-pro'].providerRequests > 0);
});
