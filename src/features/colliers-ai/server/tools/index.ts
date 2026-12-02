import 'server-only';
import { tool } from 'ai';
import { z } from 'zod';
import {
  accessPolicy, createEvidence, mayReadBusinessEvidence, type BusinessQueryContext, type DataAuthority,
  type Evidence, type EvidenceValue, type QueryResult,
} from '@/src/lib/business-core';
import { mayDiscloseToModel, type ModelProvider } from '@/src/lib/shared-intelligence/models';
import { errorDetails } from '../errors';
import { inheritBusinessState, type BusinessState } from '../memory';
import { readBusinessTool } from './read';
import { toolSchemas, type ToolInput, type ToolName } from './schemas';

const descriptions: Record<ToolName, string> = {
  resolve_entities: '按楼宇或子市场的中英文名称、正式别名消歧。输入实体名称而非整句问题。',
  search_buildings: '按区域、楼宇等级、正式季度总面积或净有效租金上下限筛选楼宇。租金单位为元/平方米/月。',
  get_building_profile: '按 building_id 查获权楼宇档案、楼书参数及缺值。省略 fields 返回当前全部获权参数。',
  rank_buildings: '按获权正式指标排序，支持租金、季度面积、楼高、楼层数、停车位及 Top N。',
  query_market_metrics: '查询正式季度的净有效租金、空置率或总面积。多个子市场使用同一期间、指标资格与统计口径。省略季度自动查同范围最新正式期。',
  query_market_trend: '查询起止季度内的正式指标趋势并生成折线图。默认使用跨期配对样本，稀疏季度保留缺值。',
  check_period_coverage: '核查指定季度的正式样本和目录覆盖，区分提交参考、正式样本及未核验的可比性。',
  query_transaction_summary: '按起止日期、行政区、子市场、楼宇类别及行业汇总获权租赁成交，可按季度、子市场、楼宇、行业或面积区间分组。',
  query_transaction_records: '查单笔租赁成交明细。起止日期均含当天；可筛选写字楼/产业园、区域及行业，按面积或成交期间排序并限定 Top N。面积不是租户累计。',
  query_inventory: '按 building_id 查询已核验、源记录标注为空置的销控单元；以来源快照为准。',
  query_floor_info: '按 building_id 查询楼栋、楼层及获权单元面积和状态。重复出现的楼层面积不得逐行相加。',
  get_building_assets: '按 building_id 查真实且获权的项目资料与图片目录元数据。通过正式资料入口读取原件。',
};

export type ToolReceipt = { name: ToolName; input: ToolInput; evidence: Evidence[]; result?: QueryResult };
export type ModelDestination = { provider: ModelProvider; modelId: string };
const summarize = ({ evidenceId, digest, sourceVersion, period, quality }: Evidence) => ({ evidenceId, digest, sourceVersion, period, quality });

export function createBusinessTools(input: {
  context: BusinessQueryContext & { actor: NonNullable<BusinessQueryContext['actor']> };
  authority: DataAuthority;
  destination: ModelDestination;
  previous?: BusinessState;
  onResult: (receipt: ToolReceipt, state: BusinessState) => Promise<void>;
  maxCalls?: number;
}) {
  const { context, authority, destination } = input;
  let state = input.previous;
  let calls = 0;
  function make(name: ToolName) {
    const schema: z.ZodType<ToolInput> = toolSchemas[name];
    return tool({
      description: descriptions[name],
      inputSchema: schema,
      execute: async (args, options) => {
        const signal = options.abortSignal ?? context.request.signal;
        const request = new Request(context.request.url, { headers: context.request.headers, signal });
        try {
          if (++calls > (input.maxCalls ?? 12)) throw new Error('BUSINESS_SCOPE_TOO_LARGE');
          const effective = inheritBusinessState(name, args, state);
          const data = await readBusinessTool({ ...context, request }, name, effective);
          if (!('evidence' in data)) return { status: 'clarification' as const, reason: data.reason, detail: data.explicitFilter };
          const evidence = [...data.evidence.evidence, ...('additionalEvidence' in data ? data.additionalEvidence : [])];
          await mayReadBusinessEvidence({ ...context, request }, authority.permissionRevision);
          const result = 'result' in data ? data.result : undefined;
          const coverage = 'assessment' in data ? data.assessment : 'coverage' in data ? data.coverage : undefined;
          const next = { tool: name, input: { ...effective } };
          if (name === 'query_market_metrics' || name === 'check_period_coverage' || name === 'rank_buildings' || name === 'search_buildings') {
            const quarter = evidence[0].period;
            if (quarter && !Array.isArray(quarter) && typeof quarter === 'object' && 'quarter' in quarter) next.input.period = quarter;
          }
          if (name === 'rank_buildings') {
            next.input.field ??= 'netEffectiveRent';
            next.input.direction ??= 'desc';
            next.input.limit ??= 10;
          }
          if (name === 'query_market_metrics' || name === 'check_period_coverage' || name === 'query_market_trend') next.input.metric ??= 'rent';
          if (name === 'resolve_entities' && result) {
            const row = result.table.rows[0];
            if (row && result.parameters.resolution === 'exact' && effective.kind === 'building') next.input = { ...effective, buildingIds: [row.entityId] };
          }
          await input.onResult({ name, input: effective, evidence, result }, next);
          state = next;
          const table = result?.table;
          const buildings = (name === 'search_buildings' || name === 'rank_buildings' || (name === 'resolve_entities' && effective.kind === 'building'))
            ? table?.rows.map(row => ({ buildingId: row.entityId, name: row.cells.name?.kind === 'text' ? row.cells.name.value : null }))
            : undefined;
          return {
            status: table?.rows.length === 0 ? 'no_data' as const : 'ok' as const,
            evidence: evidence.map(summarize), coverage, table, buildings,
            chart: 'chart' in data ? data.chart : undefined,
            chartUnavailable: 'chartUnavailable' in data ? data.chartUnavailable : undefined,
            exportableRows: evidence.every(item => item.accessPolicy.exportAllowedAtRead)
              ? table?.rows.map(row => row.entityId) : undefined,
            limitations: result?.limitations,
            modelAllowed: evidence.every(({ accessPolicy: policy }) => mayDiscloseToModel({
              ...destination, role: 'chat.agent', actor: { id: context.actor.actorId }, now: Date.now(),
              dataClassification: policy.classification, externalModelForbidden: policy.externalModel === 'prohibited',
            }, process.env)),
          };
        } catch (error) {
          signal.throwIfAborted();
          const feedback = errorDetails(error).error;
          const evidence = createEvidence({
            sourceType: 'business-query-status', sourceVersion: authority.policyVersion, observedAt: null,
            entityIds: [], metric: name, period: null, unit: null, scope: null, value: null, quality: feedback,
            accessPolicy: accessPolicy(context.actor, { ...authority, classification: 'restricted', exportAllowedAtRead: false }),
          });
          return { status: 'error' as const, ...feedback, evidence: [summarize(evidence)] };
        }
      },
      toModelOutput: ({ output }) => {
        if (output.status === 'error') return { type: 'text', value: output.message };
        if (output.status === 'clarification') return { type: 'text', value: '请明确行业范围。' };
        if (!output.modelAllowed) return { type: 'text', value: '授权业务结果已通过界面直接交付。请提示用户查看结果；不要复述未向模型披露的字段、数字或记录数量。' };
        const table = output.table && {
          columns: output.table.columns,
          rows: output.table.rows.slice(0, 20).map(row => ({ entityId: row.entityId, cells: Object.fromEntries(
            Object.entries(row.cells).map(([key, cell]) => [key, cell.kind === 'unknown' ? { state: cell.state, reason: cell.reason }
              : cell.kind === 'text' ? cell.value.slice(0, 400) : cell.value]),
          ) })),
          total: output.table.rows.length,
        };
        return { type: 'json', value: JSON.parse(JSON.stringify({ status: output.status, table, coverage: output.coverage,
          limitations: output.limitations, chartUnavailable: output.chartUnavailable })) as EvidenceValue };
      },
    });
  }
  return {
    resolve_entities: make('resolve_entities'), search_buildings: make('search_buildings'), get_building_profile: make('get_building_profile'),
    rank_buildings: make('rank_buildings'), query_market_metrics: make('query_market_metrics'), query_market_trend: make('query_market_trend'),
    check_period_coverage: make('check_period_coverage'), query_transaction_summary: make('query_transaction_summary'),
    query_transaction_records: make('query_transaction_records'), query_inventory: make('query_inventory'),
    query_floor_info: make('query_floor_info'), get_building_assets: make('get_building_assets'),
  };
}
