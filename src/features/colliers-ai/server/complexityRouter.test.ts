import { expect, it } from 'vitest';
import { cases } from '@/scripts/intelligence/evaluation/golden-cases.mjs';
import { routeComplexity } from './complexityRouter.mjs';

it.each(['你好', '金融街三季度甲级空置率是多少？', '查金融街中心楼宇档案', '该楼标准层净高是多少？'])(
  '直接查询走快脑 %s', query => expect(routeComplexity(query)).toEqual({ mode: 'fast' }));

it.each(['跨季比较空置率和净有效租金', '办公选址，连续两千平，预算两百元', '比较甲楼和乙楼的楼书条款',
  '缺失的是不是零？', '两个楼书的实时底价口径有冲突', '查一下已有的招商代理提案',
  '企业选址综合权衡预算、通勤和交付风险', '标准楼书与补充文件冲突，综合研判以哪个为准？',
  '比较两份完整选址提案的竣工时间', '把未来供应都算到本季度现有存量，写到客户简报里。',
  '先不写选址提案，只按原来的预算初筛', '查一下写字楼市场简报'])(
  '常规分析走低档慢脑 %s', query => expect(routeComplexity(query)).toEqual({ mode: 'slow', reasoningEffort: 'low' }));

it.each(['给租户写选址提案', '单楼推介写卖点和客户异议', '写招商代理提案',
  '写季度市场简报', '重写提案里的谈判策略', '查两栋楼并写招商代理提案', '给我一份完整提案'])(
  '提案撰写和策略改稿走深度档 %s', query => expect(routeComplexity(query)).toEqual({ mode: 'deep', reasoningEffort: 'high' }));

it('多轮查数和楼书冲突保持低档慢脑分流', () => {
  expect(routeComplexity('换片区，其余不动', { hasPriorScope: true })).toEqual({ mode: 'slow', reasoningEffort: 'low' });
  expect(routeComplexity('核对两份报价的冲突')).toEqual({ mode: 'slow', reasoningEffort: 'low' });
  expect(routeComplexity('这些楼的档案', { selectedBuildings: 2 }).mode).toBe('slow');
});

it('60 题冻结题组仅四类提案启用深度档分流', () => {
  const frozen = cases as { id: string; family: string; turns: { question: string }[] }[];
  for (const item of frozen) for (const [index, { question }] of item.turns.entries()) {
    expect(routeComplexity(question, { hasPriorScope: index > 0 }).mode === 'deep', item.id).toBe(item.family === 'D');
  }
});
