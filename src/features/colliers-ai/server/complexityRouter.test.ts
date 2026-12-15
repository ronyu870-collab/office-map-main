import { expect, it } from 'vitest';
import { routeComplexity } from './complexityRouter.mjs';

it.each(['你好', '金融街三季度甲级空置率是多少？', '查金融街中心楼宇档案', '该楼标准层净高是多少？'])(
  '直接查询走快脑 %s', query => expect(routeComplexity(query)).toEqual({ mode: 'fast' }));

it.each(['跨季比较空置率和净有效租金', '办公选址，连续两千平，预算两百元', '比较甲楼和乙楼的楼书条款',
  '缺失的是不是零？', '两个楼书的实时底价口径有冲突', '查一下已有的招商代理提案',
  '企业选址综合权衡预算、通勤和交付风险', '标准楼书与补充文件冲突，综合研判以哪个为准？',
  '比较两份完整选址提案的竣工时间', '把未来供应都算到本季度现有存量，写到客户简报里。',
  '先不写选址提案，只按原来的预算初筛', '查一下写字楼市场简报'])(
  '常规分析走深度档 %s', query => expect(routeComplexity(query)).toEqual({ mode: 'deep', reasoningEffort: 'high' }));

it.each(['给租户写选址提案', '单楼推介写卖点和客户异议', '写招商代理提案',
  '写季度市场简报', '重写提案里的谈判策略', '查两栋楼并写招商代理提案', '给我一份完整提案'])(
  '提案撰写和策略改稿走深度档 %s', query => expect(routeComplexity(query)).toEqual({ mode: 'deep', reasoningEffort: 'high' }));

it('多轮查数和楼书冲突保持深度档分流', () => {
  expect(routeComplexity('换片区，其余不动', { hasPriorScope: true })).toEqual({ mode: 'deep', reasoningEffort: 'high' });
  expect(routeComplexity('核对两份报价的冲突')).toEqual({ mode: 'deep', reasoningEffort: 'high' });
  expect(routeComplexity('这些楼的档案', { selectedBuildings: 2 }).mode).toBe('deep');
});

it.each(['预算 300 元，找地铁旁 2000 平 LEED 甲级楼', '比较 36 个月和 60 个月全租期成本',
  'CBD 成交行业结构', '市场下跌归因', '按原稿润色客户微信', 'Draft a client email in English',
  'Compare HVAC clauses for both buildings', '租金和空置率同比'])('自动深度分流 %s', query => {
  expect(routeComplexity(query)).toEqual({ mode: 'deep', reasoningEffort: 'high' });
});

it.each(['2026 年第三季度北京新增供应是多少？', '2026 年第三季度望京一共有多少笔成交？',
  'What was the total new supply in Beijing in Q3 2026?', 'How many deals were recorded in Wangjing in Q3 2026?',
  '国贸三期上季度成交面积是多少？', '金融街三季度成交租金是多少？'])('单值速查 %s', query => {
  expect(routeComplexity(query)).toEqual({ mode: 'fast' });
});

it.each(['2026 年第三季度望京成交多少笔，分析为什么？', '2026Q2 到 Q3 新增供应多少？',
  '成交面积和空置率各是多少？', 'Q3 北京与上海新增供应各多少？', '查成交面积超过 2000 平的楼',
  'How many deals were above 2,000 sqm?', 'What was new supply in Q3 2026 vs Q2 2026?',
  '三季度地铁口有 LEED 认证的楼一共多少笔成交？', 'How many deals near a subway station have LEED certification?',
  '查一下成交数量并起草邮件', '查一下成交数量走势'])('复合问题继续深度分析 %s', query => {
  expect(routeComplexity(query)).toEqual({ mode: 'deep', reasoningEffort: 'high' });
});
