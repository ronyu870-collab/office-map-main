import { randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import { fixture, nameSource, source } from '../query/__tests__/fixtures';
import { resolveNumericFact } from '../query/facts';
import { buildRankResult } from '../query/result';
import { parseQueryPlan } from '../query/plan';
import { bindRankingIntent } from './rankingIntent';
import { routeTask } from './taskRouting';

it('keeps rank positions independent of the currently filtered and sorted pair', () => {
  const ids = [randomUUID(), randomUUID(), randomUUID()];
  const snapshot = { ...fixture(), period: null, expectedCount: ids.length, rows: ids.map((id, index) => {
    const name = `${index}座`;
    return { id, name, nameSource: nameSource(id, name),
      facts: { height: resolveNumericFact('height', id, [source(id, 'height', 100 - index * 10, null)], null) } };
  }) };
  const rank = buildRankResult(snapshot, 'height', 3, 'desc');
  const plan = parseQueryPlan({ operation: 'rank', field: 'height', direction: 'desc', limit: 3, period: null, scope: { inventory: 'tracked' } });
  const displayed = { ...rank, parameters: { ...rank.parameters, executedPlan: plan, agentTableView: { version: 'result-table-view/1',
    filters: [{ key: 'height', operator: 'lte', value: '90' }], sort: { key: 'height', direction: 'asc' } } } };
  for (const question of ['排名前两栋对比一下', '对比排名前两栋']) {
    const intent = routeTask(question, plan, false, true, displayed).ranking;
    expect(intent).toEqual({ kind: 'compare_top_two' });
    expect(bindRankingIntent(displayed, intent!).result?.table.rows.map(row => row.entityId)).toEqual(ids.slice(0, 2));
  }
  expect(routeTask('这两栋对比一下', plan, false, true, displayed).plan?.scope.buildingIds).toEqual([ids[2], ids[1]]);
});

it('binds the result export chip to the primary result even when other result tables exist', () => {
  expect(routeTask('把本次查询结果导出Excel', undefined, false, true, undefined, false, 3)).toMatchObject({
    taskType: 'artifact', reusePrevious: true, exportFormat: 'xlsx',
  });
});

it('uses the period lookup for a plain market comparison and keeps chart requests on the tool path', () => {
  expect(routeTask('CBD 与金融街空置率对比').route).toBe('single_interpretation');
  for (const format of ['PNG', 'SVG'])
    expect(routeTask(`CBD 与金融街空置率对比导出 ${format}。`).route).toBe('bounded_agent');
  const previous = parseQueryPlan({ operation: 'rank', scope: { inventory: 'all_authorized', submarkets: ['CBD'] },
    period: { year: 2026, quarter: 2 }, field: 'netEffectiveRent', limit: 10, direction: 'desc' });
  expect(routeTask('净有效租金为横轴，空置率为纵轴。', previous, false, true).route).toBe('bounded_agent');
});

it('keeps the effective metrics and quarter through conversational market comparison and grade edits', () => {
  const period = { year: 2026, quarter: 2 };
  const plan = parseQueryPlan({ operation: 'aggregate', metric: 'rent', metrics: ['rent', 'vacancy'],
    scope: { inventory: 'tracked', submarkets: ['CBD'] }, period });
  for (const question of ['把金融街和 CBD 放在一起比一下', '金融街和CBD比一下', '对比金融街和CBD']) {
    const compared = routeTask(question, plan).plan;
    expect(compared).toMatchObject({ operation: 'group_aggregate', scope: { submarkets: ['金融街', 'CBD'] }, metrics: ['rent', 'vacancy'], period });
    for (const ending of ['呢？', '吗', '吧。', '啊！'])
      expect(routeTask('只看甲级' + ending, compared).plan).toMatchObject({
        ...compared, filter: { field: 'grade', operator: 'eq', value: 'A' },
      });
  }
  expect(routeTask('最近四个季度，画张折线图', plan)).toMatchObject({
    chartType: 'line', resolvePeriods: { context: { lastPlan: plan } },
  });
});
