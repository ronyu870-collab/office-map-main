import { getToolName, isTextUIPart, isToolUIPart, type UIMessage } from 'ai';
import type { ToolOutputPayload } from './types';

export function followUps(message: UIMessage | undefined, revokedDocuments: ReadonlySet<string>, mapBuildingCount?: number): readonly string[] {
  if (message?.role !== 'assistant') return [];
  const results = message.parts.filter(isToolUIPart);
  let suggestions: string[] | undefined;
  for (const part of results.reverse()) {
    if (part.state !== 'output-available' || part.preliminary) return [];
    const output = part.output as ToolOutputPayload | undefined;
    if (output?.status === 'error' || output?.status === 'clarification') return [];
    if (output?.status !== 'ok' && output?.status !== 'no_data') continue;
    if (output.unavailableCitationCount || output.citations?.some(citation => revokedDocuments.has(citation.documentId))) return [];
    if (output.status === 'ok') suggestions ??= forTool(getToolName(part), output.buildings?.length ?? 0);
  }
  if (!suggestions && !message.parts.some(part => isTextUIPart(part) && part.text.trim())) return [];
  if (mapBuildingCount === 1) return ['查询选中楼宇的可租房源和楼层分布', '查看这栋楼近四个季度的净有效租金走势'];
  if (mapBuildingCount) return [
    mapBuildingCount <= 10 ? '对比选中楼宇的租金和楼书参数' : '按最新净有效租金给选中楼宇排序',
    '汇总选中楼宇近一年的租赁成交',
    '把选区分析整理成给客户的简报',
  ];
  return suggestions ?? ['把刚才的结论整理成客户简报', '补充做下一步判断最需要核实的信息'];
}

function forTool(tool: string, buildingCount: number) {
  switch (tool) {
    case 'search_buildings':
    case 'rank_buildings':
      if (!buildingCount) return;
      return [
        ...(buildingCount >= 2 ? [`对比前 ${Math.min(3, buildingCount)} 栋楼的租金和楼书参数`] : []),
        '查看这些楼宇所在商圈的未来供应',
        '把这份清单整理成发给客户的推荐语',
      ];
    case 'query_market_metrics':
      return ['画出这些商圈近四个季度的指标走势', '查看这些商圈的定位和代表项目', '补充对比这些商圈的未来新增供应'];
    case 'compare_buildings':
    case 'get_building_profile':
    case 'query_map_selection':
      if (!buildingCount) return;
      return ['查楼书里的空调加班费和交付标准', '查询这些楼宇的可租房源和楼层分布', '整理成给客户的选址建议'];
    case 'query_transaction_summary':
    case 'query_transaction_records':
      return ['按行业拆解这批大面积租赁需求', '对比相关商圈最新季度的租金和空置率'];
    case 'search_knowledge_base':
    case 'search_research_reports':
      return ['提炼 3 条要点，写成客户简报', '用最新正式季度行情核对这次的市场判断'];
  }
}
