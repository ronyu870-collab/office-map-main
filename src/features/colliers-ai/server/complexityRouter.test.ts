import { expect, it } from 'vitest';
import { routeComplexity } from './complexityRouter.mjs';

it.each(['你好', '金融街三季度甲级空置率是多少？', '查金融街中心楼宇档案', '该楼标准层净高是多少？'])(
  '直接查询走快脑 %s', query => expect(routeComplexity(query)).toEqual({ mode: 'fast' }));

it.each(['跨季比较空置率和净有效租金', '办公选址，连续两千平，预算两百元', '写招商代理提案', '单楼推介写卖点和客户异议',
  '写季度市场简报', '两个楼书的实时底价口径有冲突'])(
  '需要判断和核验时走慢脑 %s', query => expect(routeComplexity(query).mode).toBe('slow'));

it('uses observed scope to route a follow-up and escalates source conflicts', () => {
  expect(routeComplexity('换片区，其余不动', { hasPriorScope: true })).toEqual({ mode: 'slow', reasoningEffort: 'low' });
  expect(routeComplexity('核对两份报价的冲突')).toEqual({ mode: 'slow', reasoningEffort: 'high' });
  expect(routeComplexity('这些楼的档案', { selectedBuildings: 2 }).mode).toBe('slow');
});
