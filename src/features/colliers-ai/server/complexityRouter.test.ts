import { expect, it } from 'vitest';
import { routeComplexity } from './complexityRouter.mjs';

it.each(['你好', '金融街三季度甲级空置率是多少？', '查金融街中心楼宇档案', '该楼标准层净高是多少？'])(
  '直接查询走快脑 %s', query => expect(routeComplexity(query)).toEqual({ mode: 'fast' }));

it.each(['跨季比较空置率和净有效租金', '办公选址，连续两千平，预算两百元', '比较甲楼和乙楼的楼书条款',
  '缺失的是不是零？', '两个楼书的实时底价口径有冲突', '查一下已有的招商代理提案'])(
  '常规分析走低档慢脑 %s', query => expect(routeComplexity(query)).toEqual({ mode: 'slow', reasoningEffort: 'low' }));

it.each(['企业选址综合权衡预算、通勤和交付风险', '给租户写选址提案', '单楼推介写卖点和客户异议',
  '写招商代理提案', '写季度市场简报', '重写提案里的谈判策略', '标准楼书与补充文件冲突，综合研判以哪个为准？'])(
  '综合决策走深度档 %s', query => expect(routeComplexity(query)).toEqual({ mode: 'deep', reasoningEffort: 'high' }));

it('uses observed scope to route a follow-up and escalates source conflicts', () => {
  expect(routeComplexity('换片区，其余不动', { hasPriorScope: true })).toEqual({ mode: 'slow', reasoningEffort: 'low' });
  expect(routeComplexity('核对两份报价的冲突')).toEqual({ mode: 'deep', reasoningEffort: 'high' });
  expect(routeComplexity('这些楼的档案', { selectedBuildings: 2 }).mode).toBe('slow');
});
