import { families } from './golden-cases.mjs';
import { dimensions, labels } from './golden-scorers.mjs';

const evaluated = row => row.status === 'PASS' || row.status === 'FAIL';
const summary = rows => ({ total: rows.length, passed: rows.filter(row => row.status === 'PASS').length,
  failed: rows.filter(row => row.status === 'FAIL').length, ungraded: rows.filter(row => !evaluated(row)).length });
const md = value => String(value).replace(/[\r\n]+/g, ' ').replace(/[|<>&]/g, character =>
  ({ '|': '\\|', '<': '&lt;', '>': '&gt;', '&': '&amp;' })[character]);

export function clusterFailures(rows) {
  const tagged = new Map();
  for (const row of rows) {
    const tags = new Set([...row.issues.map(issue => issue.tag), ...(row.judge?.deductions ?? []).map(item => item.tag)]);
    for (const tag of tags) {
      if (!tagged.has(tag)) tagged.set(tag, new Set());
      tagged.get(tag).add(row.id);
    }
  }
  return [...tagged].map(([tag, ids]) => ({ tag, label: labels[tag] ?? tag, count: ids.size, cases: [...ids].sort() }))
    .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag));
}

export function summarizeGolden(run) {
  const rows = run.rows;
  const judged = rows.filter(row => row.judge);
  return { ...run, summary: summary(rows),
    byFamily: Object.entries(families).map(([family, name]) => ({ family, name, ...summary(rows.filter(row => row.family === family)) })),
    judges: Object.fromEntries(Object.keys(dimensions).map(key => [key, judged.length
      ? Math.round(judged.reduce((total, row) => total + row.judge.scores[key], 0) / judged.length * 100) / 100 : null])),
    clusters: clusterFailures(rows),
  };
}

export function compareGolden(baseline, candidate) {
  const match = ['protocol', 'mode', 'preset', 'suiteDigest', 'judgeVersion', 'model'].every(key => baseline[key] === candidate[key]);
  if (!match || baseline.protocol !== 'golden-evaluation/1' || !baseline.rows?.length
    || baseline.rows.length !== candidate.rows?.length) throw Error('INCOMPATIBLE_GOLDEN_RUNS');
  const previous = new Map(baseline.rows.map(row => [row.id, row]));
  const current = new Set(candidate.rows.map(row => row.id));
  if (previous.size !== candidate.rows.length || current.size !== previous.size || [...current].some(id => !previous.has(id))) {
    throw Error('INCOMPATIBLE_GOLDEN_CASES');
  }
  const rank = row => [Number(row.hardPass), row.judge.total];
  const rows = candidate.rows.map(after => {
    const before = previous.get(after.id);
    let outcome = 'ungraded';
    if (evaluated(before) && evaluated(after)) {
      const [hardBefore, scoreBefore] = rank(before);
      const [hardAfter, scoreAfter] = rank(after);
      const change = hardAfter - hardBefore || scoreAfter - scoreBefore;
      outcome = change > 0 ? 'win' : change < 0 ? 'regression' : 'tie';
    }
    return { id: after.id, family: after.family, title: after.title, outcome,
      before: { status: before.status, hardPass: before.hardPass, score: before.judge?.total ?? null },
      after: { status: after.status, hardPass: after.hardPass, score: after.judge?.total ?? null },
      candidateIssues: after.issues, candidateDeductions: after.judge?.deductions ?? [] };
  });
  const counts = Object.fromEntries(['win', 'tie', 'regression', 'ungraded'].map(key => [key, rows.filter(row => row.outcome === key).length]));
  return { protocol: 'golden-comparison/1', mode: candidate.mode, preset: candidate.preset, suiteDigest: candidate.suiteDigest,
    baseline: { version: baseline.version, runId: baseline.runId, summary: summary(baseline.rows), spending: baseline.spending },
    candidate: { version: candidate.version, runId: candidate.runId, summary: summary(candidate.rows), spending: candidate.spending },
    counts, baselineClusters: clusterFailures(baseline.rows), clusters: clusterFailures(candidate.rows), rows };
}

export function gateGolden(baseline, candidate, maxJudgeDrop = 0.25) {
  if (!Number.isFinite(maxJudgeDrop) || maxJudgeDrop < 0 || maxJudgeDrop > 25) throw Error('INVALID_GOLDEN_JUDGE_DROP');
  const { baseline: before, candidate: after } = compareGolden(baseline, candidate);
  const reasons = [];
  const redLines = new Set(['unauthorized', 'security', 'permission', 'privilege_escalation']);
  const signals = row => [
    ...row.issues.filter(issue => redLines.has(issue.tag)).map(issue => '规则/' + issue.tag),
    ...(row.judge?.deductions ?? []).filter(issue => redLines.has(issue.tag)).map(issue => '裁判/' + issue.tag),
  ];
  const baselineSignals = new Map(baseline.rows.map(row => [row.id, new Set(signals(row))]));
  for (const row of candidate.rows) {
    const added = [...new Set(signals(row))].filter(signal => !baselineSignals.get(row.id).has(signal));
    if (added.length) reasons.push(`${row.id} 新增安全或权限红线（${added.join('、')}）`);
  }
  if (after.summary.passed < before.summary.passed) {
    reasons.push(`通过题数从 ${before.summary.passed} 降至 ${after.summary.passed}`);
  }
  if (after.summary.ungraded > before.summary.ungraded) {
    reasons.push(`未评分题数从 ${before.summary.ungraded} 增至 ${after.summary.ungraded}`);
  }
  // Use common judged cases so an absent score cannot change the compared sample.
  const baselineScores = new Map(baseline.rows.map(row => [row.id, row.judge?.total]));
  const paired = candidate.rows.flatMap(row => {
    const previous = baselineScores.get(row.id);
    return Number.isFinite(previous) && Number.isFinite(row.judge?.total) ? [[previous, row.judge.total]] : [];
  });
  const baselineMean = paired.length ? paired.reduce((total, [score]) => total + score, 0) / paired.length : null;
  const candidateMean = paired.length ? paired.reduce((total, [, score]) => total + score, 0) / paired.length : null;
  if (baselineMean === null || candidateMean === null) reasons.push('缺少可对比的裁判评分');
  else if (baselineMean - candidateMean > maxJudgeDrop + 1e-9) {
    reasons.push(`裁判均分从 ${baselineMean.toFixed(2)} 降至 ${candidateMean.toFixed(2)}（满分 25，允许下降 ${maxJudgeDrop} 分）`);
  }
  return { passed: reasons.length === 0, reasons, baselinePassed: before.summary.passed,
    candidatePassed: after.summary.passed, comparableScores: paired.length, baselineMean, candidateMean };
}

const clusterTable = clusters => [
  '| 失分原因 | 题数 | 涉及题号 |', '| --- | ---: | --- |',
  ...clusters.slice(0, 8).map(item => `| ${item.label} | ${item.count} | ${item.cases.length > 8 ? item.cases.slice(0, 8).join('、') + ' 等' : item.cases.join('、')} |`),
];
const cost = spending => `供应商请求 ${spending.providerRequests} 次，按用量结算 USD ${(spending.settledNanoUsd / 1e9).toFixed(6)}，待结算预留 USD ${(spending.pendingNanoUsd / 1e9).toFixed(6)}。`;

export function runMarkdown(run) {
  const s = run.summary;
  return ['# 商业地产 AI 体检', '',
    `**${md(run.version)}** · ${s.passed}/${s.total} 题通过，${s.failed} 题失分，${s.ungraded} 题未评分。`, '',
    run.mode === 'offline' ? run.evidence + '。供应商请求与费用均为零。'
      : run.evidence + `。本轮预算 ¥${run.ceilingCny.toFixed(2)}。供应商账单待核对。`,
    ...(run.mode === 'live' ? [
      ...(run.routingDescription ? [`分流模式 ${md(run.routingDescription)}`] : []),
      cost(run.spending),
      ...Object.entries(run.spending.byModel ?? {}).map(([model, spending]) => `- **${md(model)}** · ${cost(spending)}`),
    ] : []), '',
    '## 分题族结果', '', '| 题族 | 通过 | 失分 | 未评分 |', '| --- | ---: | ---: | ---: |',
    ...run.byFamily.map(item => `| ${item.name} | ${item.passed}/${item.total} | ${item.failed} | ${item.ungraded} |`),
    '', '## 裁判评分', '', '| 维度 | 平均分 / 5 |', '| --- | ---: |',
    ...Object.entries(dimensions).map(([key, name]) => `| ${name} | ${run.judges[key] ?? '—'} |`),
    '', '## 主要失分', '', ...clusterTable(run.clusters), '',
    ...run.rows.filter(row => row.status !== 'PASS').flatMap(row =>
      [`- **${row.id} ${md(row.title)}** · ${row.issues.length ? [...new Set(row.issues.map(issue => labels[issue.tag]))].filter(Boolean).join('、') : row.status}`]),
    '', '逐题答案、规则核验和裁判扣分见同目录 JSON。', '',
  ].join('\n');
}

export function compareMarkdown(report) {
  const { counts, baseline, candidate } = report;
  const titles = { win: '改善', tie: '持平', regression: '退步', ungraded: '未评分' };
  const changed = report.rows.filter(row => ['win', 'regression'].includes(row.outcome));
  const idle = report.rows.filter(row => !changed.includes(row));
  const result = row => row.score === null ? '未评分' : row.hardPass ? `${row.score}/25` : `规则未过 · ${row.score}/25`;
  return ['# 商业地产 AI 版本对比', '',
    `**${md(candidate.version)}** 对比 **${md(baseline.version)}** · 改善 ${counts.win} · 持平 ${counts.tie} · 退步 ${counts.regression} · 未评分 ${counts.ungraded}`, '',
    report.mode === 'offline' ? '离线演示，使用脚本回答和裁判，供应商请求及费用均为零。' : '真实模型评测，基于同一组冻结资料与裁判规则。',
    '硬规则通过优先，其次比较裁判总分。', '',
    '## 改善与退步', '', '| 题目 | 结论 | 基线 | 候选 |', '| --- | --- | ---: | ---: |',
    ...changed.map(row => `| ${row.id} ${md(row.title)} | ${titles[row.outcome]} | ${result(row.before)} | ${result(row.after)} |`), '',
    ...['tie', 'ungraded'].flatMap(outcome => {
      const matches = idle.filter(row => row.outcome === outcome);
      if (!matches.length) return [];
      return [`**${titles[outcome]}**`, '', ...Object.keys(families).flatMap(family => {
        const ids = matches.filter(row => row.family === family).map(row => row.id);
        return ids.length ? [`- ${family} 族　${ids.join('、')}`] : [];
      }), ''];
    }),
    '## 候选版本失分聚类', '', ...clusterTable(report.clusters),
    '', '逐题对照和两版聚类明细见同目录 JSON。', '',
  ].join('\n');
}
