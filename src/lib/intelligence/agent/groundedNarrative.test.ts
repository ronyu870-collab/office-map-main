import { expect, it, vi } from 'vitest';
import { buildAggregateResult, buildRankResult } from '../query/result';
import { fixture } from '../query/__tests__/fixtures';
import { resultViewSchema } from '../query/presentation';
import { groundedNarrative } from './groundedNarrative';
import { routeTask } from './taskRouting';

it('leads a ranking with verified names, values, units and a computed gap', async () => {
  const result = resultViewSchema.parse(buildRankResult(fixture(), 'height', 2, 'desc'));
  const answer = await groundedNarrative(result, { question: '比较前两栋的建筑高度' });
  expect(answer?.text).toMatch(/A座.*210.*B座.*198.*相差 12/);
  expect(answer?.text).toContain('米');
  expect(answer?.refs).toContainEqual({ row: 0, field: 'height' });
});

it('answers 这意味着什么 using the same authorized result and discards invented content', async () => {
  const result = resultViewSchema.parse(buildAggregateResult(fixture(), 'rent'));
  expect(routeTask('这意味着什么？', undefined, false, true, result)).toMatchObject({
    route: 'deterministic_query', reusePrevious: true, explainPrevious: true,
  });
  const invoke = vi.fn(async () => JSON.stringify({ resultId: result.resultId, observation: 'sample', followUp: 'check_building_mix' }));
  const answer = await groundedNarrative(result, { question: '这意味着什么？', interpret: invoke });
  expect(answer?.text).toMatch(/2026Q3.*170/);
  expect(answer?.text).toContain('核对楼宇结构');
  expect(answer?.refs).toContainEqual({ row: 0, field: 'value' });
  expect(JSON.stringify(invoke.mock.calls)).toContain('170');

  const unverified = await groundedNarrative(result, { question: '为什么差这么多？',
    interpret: async () => JSON.stringify({ resultId: result.resultId, observation: 'level', followUp: 'check_building_mix', invented: '租金上涨999%' }) });
  expect(unverified?.text).toContain('170');
  expect(unverified?.text).toContain('核对同一批楼宇');
  expect(unverified?.text).not.toContain('999');
});

it('does not narrate a cell whose source reference is absent', async () => {
  const result = resultViewSchema.parse(buildRankResult(fixture(), 'height', 1, 'desc'));
  await expect(groundedNarrative({ ...result, sources: [] }, { question: '最高的楼' })).rejects.toThrow('Incomplete table source binding');
});
