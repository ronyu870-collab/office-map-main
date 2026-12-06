import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { cases, sources } from './golden-cases.mjs';
import { loadAdapter } from './golden-cli.mjs';
import { ledgerConfig, model, openGoldenMeter, planGolden, runGolden, selectCases } from './golden-runner.mjs';
import { checkCaseMetrics, dimensions, expectedClaims, normalizeFilters, scoreTurn, toolRead, validateJudge } from './golden-scorers.mjs';
import { compareGolden, compareMarkdown, summarizeGolden } from './golden-report.mjs';
import { BudgetLedger, usageCost } from './budget.mjs';

async function withLedger(t) {
  const dir = await mkdtemp(path.join(tmpdir(), 'golden-ledger-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return path.join(dir, 'golden.sqlite');
}

const fixture = cases.find(row => row.id === 'A08').turns[0];
const allowedCall = spec => ({
  name: spec.tool.name, filters: normalizeFilters(spec.tool.name, spec.tool.filters),
  sources: toolRead(spec.tool.name, spec.tool.filters).map(source => source.id),
});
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
  const fetchMock = t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url, 'https://api.deepseek.com/chat/completions');
    assert.equal(JSON.parse(options.body).model, 'deepseek-flash');
    return Response.json({
      model: returnedModel,
      choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: '{"ok":true}' } }],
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
    returnedModel = 'deepseek-v4-pro';
    await assert.rejects(meter.request(transcript, 'judge'), /UNPRICED_RETURNED_MODEL/);
    assert.equal(meter.spending().halted, 'invalid_usage');
    assert.ok(meter.spending().pendingNanoUsd > 0);
    assert.equal(fetchMock.mock.callCount(), 5);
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

test('metrics and model judge responses are validated', () => {
  assert.deepEqual(checkCaseMetrics({ durationMs: 200_000, calls: 3, costNanoUsd: 41_000_000 }, 1).map(issue => issue.tag),
    ['latency', 'tool_limit', 'cost']);
  assert.throws(() => validateJudge({ scores: { ...scores, tone: '3' }, deductions: [] }), /INVALID_GOLDEN_JUDGE/);
  assert.throws(() => validateJudge({ scores: { ...scores, tone: 3 }, deductions: [] }), /INVALID_GOLDEN_JUDGE/);
  const deduction = { dimension: 'tone', tag: 'jargon', detail: '词'.repeat(100) };
  assert.equal(validateJudge({ scores: { ...scores, tone: 4 }, deductions: [deduction] }).total, 24);
  for (const item of [{ ...deduction, detail: deduction.detail + '词' }, { ...deduction, tag: 'unknown_tag' }]) {
    assert.throws(() => validateJudge({ scores: { ...scores, tone: 4 }, deductions: [item] }), /INVALID_GOLDEN_JUDGE/);
  }
  assert.throws(() => validateJudge({ scores, deductions: [deduction] }), /INVALID_GOLDEN_JUDGE/);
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

async function runFakeQuick(t, { judgeResponse, candidateResponse } = {}) {
  const file = await withLedger(t);
  const modelTurns = selectCases('quick').flatMap(row => row.turns);
  const meter = openGoldenMeter(file, ledgerConfig('quick', 'test-quick-run', new Date().toISOString()), async messages => {
    const last = messages.at(-1);
    if (messages[1].content.startsWith('{')) {
      const review = JSON.parse(messages[1].content);
      assert.ok(review.turns.every(turn => turn.answer));
      assert.ok(review.sources.every(source => !source.restricted));
      return judgeResponse?.(review, messages) ?? output({ scores, deductions: [] });
    }
    const spec = [...messages].reverse().flatMap(message => modelTurns.filter(turn => turn.question === message.content))[0];
    assert.ok(spec);
    const custom = candidateResponse?.(spec, messages);
    if (custom !== undefined) return custom;
    if (last.content === spec.question) return output({ action: 'tool', ...spec.tool });
    return output(sample(spec));
  });
  try {
    return summarizeGolden(await runGolden({ preset: 'quick', version: 'fake', runId: 'fake', meter }));
  } finally { meter.close(); }
}

test('quick metered execution routes tools and judges all five cases with an offline fake provider', async t => {
  const result = await runFakeQuick(t);
  assert.deepEqual(result.summary, { total: 5, passed: 5, failed: 0, ungraded: 0 });
  assert.equal(result.spending.providerRequests, 17);
  assert.equal(result.spending.pendingNanoUsd, 0);
});

test('a settled malformed judge response is repaired once and both calls are charged to the case', async t => {
  let attempts = 0;
  const result = await runFakeQuick(t, { judgeResponse(review, messages) {
    if (review.turns.length !== 2) return;
    attempts++;
    if (attempts === 1) return { ...usage, message: { content: '{' } };
    assert.match(messages.at(-1).content, /评分格式有误/);
    assert.match(messages.at(-1).content, /5 分维度不得出现在 deductions/);
    assert.match(messages.at(-1).content, /不超过 100 字/);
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
  const result = await runFakeQuick(t, { judgeResponse(review) {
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
  const result = await runFakeQuick(t, { candidateResponse(spec, messages) {
    if (spec === first && messages.at(-1).content !== first.question) {
      return output({ ...sample(first), unchecked: 'discard response fields outside the protocol' });
    }
    if (spec === followUp && messages.at(-1).content === followUp.question) {
      const previous = JSON.parse(messages.at(-2).content);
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
