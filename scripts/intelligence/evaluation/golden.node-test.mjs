import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { cases, sources } from './golden-cases.mjs';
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

test('quick metered execution routes tools and judges all five cases with an offline fake provider', async t => {
  const file = await withLedger(t);
  const modelTurns = selectCases('quick').flatMap(row => row.turns);
  const meter = openGoldenMeter(file, ledgerConfig('quick', 'test-quick-run', new Date().toISOString()), async messages => {
    const last = messages.at(-1);
    if (messages.length === 2 && last.content.startsWith('{')) {
      const review = JSON.parse(last.content);
      assert.ok(review.turns.every(turn => turn.answer));
      assert.ok(review.sources.every(source => !source.restricted));
      return output({ scores, deductions: [] });
    }
    const spec = [...messages].reverse().flatMap(message => modelTurns.filter(turn => turn.question === message.content))[0];
    assert.ok(spec);
    if (last.content === spec.question) return output({ action: 'tool', ...spec.tool });
    return output(sample(spec));
  });
  try {
    const result = summarizeGolden(await runGolden({ preset: 'quick', version: 'fake', runId: 'fake', meter }));
    assert.deepEqual(result.summary, { total: 5, passed: 5, failed: 0, ungraded: 0 });
    assert.equal(result.spending.providerRequests, 17);
    assert.equal(result.spending.pendingNanoUsd, 0);
  } finally { meter.close(); }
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
