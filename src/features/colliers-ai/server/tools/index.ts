import 'server-only';
import { groupedBusinessTools } from './groups';
import { createHash } from 'node:crypto';
import { tool, type ModelMessage } from 'ai';
import { z } from 'zod';
import { evaluatePermission } from '@/src/lib/permissions';
import {
  accessPolicy, createEvidence, mayReadBusinessEvidence, type BusinessQueryContext, type DataAuthority,
  type Evidence, type EvidenceValue, type QueryResult,
} from '@/src/lib/business-core';
import { mayDiscloseToModel, type DataClassification, type ModelProvider } from '@/src/lib/shared-intelligence/models';
import { echartsOption, expiryProjection, safeExpirySummary, trendChanges } from './projection';
import { errorDetails } from '../errors';
import { conversationDisclosureMode, mayDiscloseEvidenceToModel, type DisclosureMode } from '../disclosurePolicy';
import { clientEvidenceAllowed, needsStackingManagement } from '../deliveryPolicy';
import { resultContext } from '../../result-context';
import { INTERNAL_ONLY_EXPORT_TOOLS } from '../../tool-labels';
import { businessSourceName, citationLabel, inheritBusinessState, type BusinessState } from '../memory';
import { commercialBrochureReference, commercialCellText } from '../commercialLocale';
import { englishChartLabels } from '../chartExport';
import { knowledgeDisclosure, modelKnowledgeCitations, restoreKnowledgeCitations } from './knowledge';
import { buildBrochureMatrix, canExportBrochureMatrix, modelBrochureCitations, resolveBrochureBuildingNames } from './brochureClauses';
import { readBusinessTool } from './read';
import { comparisonOptions, isKnowledgeTool, mapContextTools, mapGroupTools, mapSingleTools, toolSchemas, type ToolInput, type ToolName } from './schemas';

import type { BuildingSelection } from '@/src/lib/business-core/entities/buildingNavigation';
import type { LeaseExpirySummary } from '../../client/types';
import type { ResultChart } from '@/src/lib/shared-intelligence/delivery/query-results/charts';

const descriptions: Record<ToolName, string> = {
  building_delivery: '候选楼宇交付与配套',
  query_map_selection: '读取用户在地图选择的楼宇和分析动作。范围由服务端绑定。',
  search_knowledge_base: '按 query 检索已获权的原件片段。多个条款用 extraQueries 补充，多个楼宇用 buildingIds 均衡比对，也可按子市场和 MIME 类型限定。',
  read_knowledge_passage: '按引用的 documentId 和 chunkId 回查片段与定位。已知源哈希时传入 expectedSourceSha256。',
  compare_brochure_clauses: '逐栋核对 2 至 10 栋楼宇已获权原件的条款，标出未披露和版本冲突，保留摘录、原件名称与页段定位。',
  resolve_entities: '按楼宇或子市场的中英文名称、正式别名和简称消歧。输入实体名称而非整句问题。返回多个候选时请确认。',
  search_buildings: '按区域、楼宇等级、正式季度总面积或净有效租金上下限筛选楼宇。租金单位为元/平方米/月。',
  get_building_profile: '按 building_id 查获权楼宇档案、楼书参数及缺值。省略 fields 返回当前全部获权参数。',
  compare_buildings: '对比 2 至 10 栋楼宇。单季用 period，缺省查最新正式期。跨季用 2 至 8 个 periods 或含首末季的 start/end，返回逐季租金、空置率及首末季变化。building_ids 为 UUID，地图选区由服务端填写。',
  query_submarket_profile: '查北京子市场的商圈专刊和画像，包括定位、产业、交通配套、研究判断和代表楼宇。省略 submarkets 返回所有获权商圈的摘要。',
  query_future_supply: '查全北京或指定商圈的未来办公供应。默认读取供应目录预测；查季度填报时用 submitted_quarter 并给 period，或用 latest_submitted 查各项目最新所属季度。',
  search_research_reports: '检索北京写字楼季度研究报告和企业租户洞察，可按主题关键词、报告类型和期次筛选。省略 query 返回核心结论。',
  rank_buildings: '按获权正式指标排序，支持租金、季度面积、楼高、楼层数、停车位及 Top N。',
  query_market_metrics: '查询正式季度的净有效租金、空置率或总面积。一次比较多项时传 metrics 数组，返回同一季度的一张表。省略季度自动查所选指标共同覆盖的最新正式期。',
  query_market_trend: '查询起止季度内单个正式指标的趋势。多指标分别传 metric 调用。默认使用跨期配对，期初无样本导致配对全空时改按各期有效样本统计，缺值保留。',
  query_building_distribution: '查询同一正式季度、片区及等级内楼宇租金或空置率的 P25/P50/P75/P90、IQR 离群楼宇和样本数。building_id 指定要定位的楼宇，保留原基准样本。',
  query_rent_vacancy_relationship: '用同栋同季两项均有效的楼宇计算净有效租金和空置率的 Pearson 相关系数。返回联合覆盖及租金、空置率同时高于或低于各自中位数的楼宇。',
  query_lease_expiry_leads: '按子市场、行业、原成交面积和未来 1 至 12 个月查询估计租约到期线索，默认 6 个月。includeAlternatives 可筛同子市场有足够总空置面积的获权存量楼宇。受限资料在界面交付。',
  check_period_coverage: '核查指定季度的正式样本和目录覆盖，区分提交参考、正式样本及未核验的可比性。',
  query_transaction_summary: '按起止日期、行政区、子市场、楼宇类别及行业汇总获权租赁成交，可按季度、子市场、楼宇、行业或面积区间分组。',
  query_transaction_records: '查单笔租赁成交明细。起止日期均含当天；可筛选写字楼/产业园、区域及行业，按面积或成交期间排序并限定 Top N。面积不是租户累计。',
  query_inventory: '按 building_id 查询已核验、源记录标注为空置的销控单元；以来源快照为准。',
  search_vacant_units: '在最多 20 栋获权楼宇的销控快照中直接找空置单元。用 minUnitArea/maxUnitArea 筛单套面积，用 minFloorVacantArea 筛同层空置合计，maxRent 按楼宇最新正式季度租金初筛。受限明细通过界面查看。',
  query_floor_info: '按 building_id 查询楼栋、楼层及获权单元面积和状态。重复出现的楼层面积不得逐行相加。',
  get_building_assets: '按 building_id 查真实且获权的项目资料与图片目录元数据。通过正式资料入口读取原件。',
  calculate_lease_economics: '基于给定承租面积、租期及各候选楼宇的日/月租金、物业费、免租期、递增和装补参数，由服务端精确计算表观月租金、折算净有效租金、免租节省与全租期净总成本（TCO）并生成对比图。',
};

export type ToolReceipt = { name: ToolName; input: ToolInput; evidence: Evidence[]; result?: QueryResult; toolCallId?: string; knowledgeRevision?: string; unindexedAuthorizedCount?: number };
export type ModelDestination = { provider: ModelProvider; modelId: string };
export const summarizeEvidence = ({ evidenceId, digest, sourceVersion, period, quality }: Evidence) => ({ evidenceId, digest, sourceVersion, period, quality });

const controlledReply = { type: 'text', value: '该项缺少可引用的公开信息。依据本轮其他数据作答，不推断明细。' } as const;

const buildingUuid = z.uuid();
function resultBuildings(name: ToolName, effective: ToolInput, result: QueryResult) {
  if (name !== 'search_buildings' && name !== 'rank_buildings' && name !== 'compare_buildings' && name !== 'get_building_profile'
    && name !== 'query_building_distribution' && name !== 'query_rent_vacancy_relationship'
    && name !== 'query_map_selection' && !(name === 'resolve_entities' && effective.kind === 'building')) return;
  const buildings = new Map<string, string | null>();
  for (const { entityId, cells } of result.table.rows) {
    if (!buildingUuid.safeParse(entityId).success) continue;
    const id = entityId.toLowerCase();
    buildings.set(id, buildings.get(id) ?? (cells.name?.kind === 'text' ? cells.name.value : null));
  }
  // Period rows identify quarters. The map trend reader separately verifies its single selected building.
  if (name === 'query_map_selection' && result.operation === 'trend' && Array.isArray(effective.ids)) {
    for (const id of effective.ids) {
      const parsed = buildingUuid.safeParse(id);
      if (parsed.success) buildings.set(parsed.data.toLowerCase(), null);
    }
  }
  return Array.from(buildings, ([buildingId, name]) => ({ buildingId, name }));
}

export function createBusinessReaders(input: {
  context: BusinessQueryContext & { actor: NonNullable<BusinessQueryContext['actor']> };
  authority: DataAuthority;
  destination: ModelDestination;
  english?: boolean;
  previous?: BusinessState;
  mapSelection?: BuildingSelection;
  mapAction?: boolean;
  classification?: DataClassification;
  beforeResult?: (receipt: ToolReceipt) => Promise<void>;
  onResult: (receipt: ToolReceipt, state: BusinessState | undefined) => void;
  onKnowledgeDisclosed?: (item: Evidence) => void;
  onModelEvidence?: (input: { sources?: string[]; permissionDenied?: boolean; conflicting?: boolean }) => void;
  disclosureMode?: DisclosureMode;
  maxCalls?: number;
  supplementary?: Set<string>;
  disabledTools?: Iterable<string>;
}) {
  const { context, authority, destination, english = false } = input;
  const mode = input.disclosureMode ?? conversationDisclosureMode();
  const disclosure = knowledgeDisclosure(destination);
  const disabled = new Set(input.disabledTools ?? []);
  let state = input.previous;
  let calls = 0;
  let stateCall = 0;
  const stepStates = new WeakMap<ModelMessage[], BusinessState | undefined>();
  const maxCalls = input.supplementary ? 256 : Math.min(input.maxCalls ?? 24, 32);
  const knowledgeReceipts = new Map<string, ToolReceipt>();
  const documentNames = new Map<string, string>();
  const claimedNames = new Set<string>();
  function documentSourceName(citation: { documentId: string; title: string; buildingName?: string | null }): string {
    if (!english) return citationLabel(citation.title);
    const prior = documentNames.get(citation.documentId);
    if (prior) return prior;
    const building = citation.buildingName ? commercialCellText(citation.buildingName, 'name', true, '') : '';
    const kind = /楼书|brochure/i.test(citation.title) ? 'Building Brochure' : /研报|报告|report/i.test(citation.title) ? 'Research Report' : 'Source Document';
    const translated = kind === 'Building Brochure' && citation.title.includes(' · ')
      ? commercialBrochureReference(citation.title, undefined, true)
      : commercialCellText(citation.title, 'source', true, '');
    const label = citationLabel(translated || (building ? `${building} · ${kind}` : kind));
    let name = label;
    for (let number = 2; claimedNames.has(name); number++) name = `${label} (${number})`;
    documentNames.set(citation.documentId, name);
    claimedNames.add(name);
    return name;
  }
  function make(name: ToolName) {
    const single = mapSingleTools.some(tool => tool === name);
    const schema: z.ZodType<ToolInput> = input.mapSelection && single
      ? (name === 'get_building_profile' ? toolSchemas.get_building_profile.omit({ building_id: true }) : z.strictObject({}))
      : input.mapSelection && name === 'compare_buildings' ? comparisonOptions
        : input.mapSelection && name === 'compare_brochure_clauses' ? toolSchemas.compare_brochure_clauses.omit({ buildingIds: true })
          : name === 'query_map_selection' ? z.strictObject({}) : toolSchemas[name];
    return tool({
      description: descriptions[name],
      inputSchema: schema,
      execute: async (args, options) => {
        const signal = options.abortSignal ?? context.request.signal;
        const request = new Request(context.request.url, { headers: context.request.headers, signal });
        try {
          if (disabled.has(name)) throw new Error('AGENT_TOOL_DISABLED');
          const call = ++calls;
          if (call > maxCalls) throw new Error('BUSINESS_SCOPE_TOO_LARGE');
          if (name === 'query_map_selection' && !input.mapSelection) throw new Error('QUERY_DENIED');
          // Calls in a step inherit the same starting point, even when queued behind other calls.
          if (!stepStates.has(options.messages)) stepStates.set(options.messages, state);
          let effective = inheritBusinessState(name, args, stepStates.get(options.messages));
          if (input.mapSelection) {
            const { ids } = input.mapSelection;
            if (name === 'query_map_selection') effective = { ...input.mapSelection };
            else if (single && ids.length === 1) effective = { ...effective, building_id: ids[0] };
            else if (single && ids.includes(String(effective.building_id))) { /* individually bound asset/floor read */ }
            else if (name === 'compare_buildings') effective = { ...effective, building_ids: ids };
            else if (name === 'search_knowledge_base') effective = { ...effective, buildingIds: ids };
            else if (mapGroupTools.some(tool => tool === name)) {
              const subset = Array.isArray(effective.buildingIds) && effective.buildingIds.every(id => ids.includes(id));
              effective = { ...effective, buildingIds: subset ? effective.buildingIds : ids };
            }
            else if (mapContextTools.some(tool => tool === name)) { /* context/research/economics tools keep validated params */ }
            else throw new Error('QUERY_DENIED');
          }
          if (name === 'query_market_trend' && !effective.metric && Array.isArray(effective.metrics) && effective.metrics.length > 1) {
            const { metric } = resultContext(effective);
            return { status: 'clarification' as const, reason: 'multiple_trend_metrics', detail: effective.metrics,
              message: `上一轮涉及${metric}。请分别为每个指标调用 query_market_trend，显式填写 metric，并沿用相同范围和起止季度。` };
          }
          const toolContext = { ...context, request, catalogBatch: input.supplementary ? options.messages : undefined };
          const data = await readBusinessTool(toolContext, name, effective, disclosure, input.classification);
          if (!('evidence' in data)) return { status: 'clarification' as const, reason: data.reason, detail: data.explicitFilter };
          if (input.mapSelection && name === 'read_knowledge_passage') {
            const allowedIds = new Set(input.mapSelection.ids.map(id => id.toLowerCase()));
            const passageBuildings = data.evidence.evidence.flatMap(item => item.entityIds);
            if (!passageBuildings.length || passageBuildings.some(id => !allowedIds.has(id.toLowerCase()))) {
              throw new Error('QUERY_DENIED');
            }
          }
          const evidence = [...data.evidence.evidence, ...('additionalEvidence' in data ? data.additionalEvidence : [])];
          const currentAuthority = await mayReadBusinessEvidence(toolContext, authority.permissionRevision);
          if (needsStackingManagement(name)
            && (!currentAuthority.permissions || !evaluatePermission(currentAuthority.permissions, 'manage'))) throw new Error('QUERY_DENIED');
          const result = 'result' in data ? data.result : undefined;
          const coverage = 'assessment' in data ? data.assessment : 'coverage' in data ? data.coverage : undefined;
          const next: BusinessState = { tool: name, input: { ...effective } };
          if (input.mapSelection) {
            next.mapBound = true;
            // Receipts keep the executed scope. New requests bind the map IDs independently.
            delete next.input.buildingIds;
            delete next.input.building_id;
            delete next.input.building_ids;
            delete next.input.ids;
          }
          if (name === 'query_market_metrics' || name === 'check_period_coverage' || name === 'rank_buildings' || name === 'search_buildings') {
            const quarter = evidence[0].period;
            if (quarter && !Array.isArray(quarter) && typeof quarter === 'object' && 'quarter' in quarter) next.input.period = quarter;
          }
          if (name === 'rank_buildings') {
            next.input.field ??= 'netEffectiveRent';
            next.input.direction ??= 'desc';
            next.input.limit ??= 10;
          }
          if (name === 'query_market_metrics' || name === 'check_period_coverage' || name === 'query_market_trend') {
            if (Array.isArray(next.input.metrics)) {
              next.input.metrics = [...new Set(next.input.metrics)];
              delete next.input.metric;
            } else next.input.metric ??= 'rent';
          }
          if (name === 'resolve_entities' && result) {
            const row = result.table.rows[0];
            const resolution = result.parameters.resolution;
            if (row && (resolution === 'exact' || resolution === 'short_name') && effective.kind === 'building') {
              next.input = { ...effective, buildingIds: [row.entityId] };
            }
          }
          const knowledge = 'knowledgeRevision' in data ? data : undefined;
          const brochureWrapper = knowledge && name === 'compare_brochure_clauses'
            ? (() => {
                const parsed = toolSchemas.compare_brochure_clauses.parse(effective);
                const buildingIds = parsed.buildingIds.map(id => id.toLowerCase());
                const restricted = evidence.some(item => item.accessPolicy.classification === 'restricted');
                return createEvidence({
                  sourceType: 'compare_brochure_clauses',
                  sourceVersion: createHash('sha256').update(JSON.stringify([effective, evidence.map(item => item.digest)])).digest('hex'),
                  observedAt: null,
                  period: null,
                  entityIds: buildingIds,
                  metric: 'brochure_clause_matrix',
                  unit: null,
                  scope: { toolCallId: options.toolCallId, buildingIds, topics: parsed.topics },
                  value: { topics: parsed.topics, buildingIds },
                  quality: { evidenceCount: evidence.length },
                  accessPolicy: accessPolicy(context.actor, {
                    ...authority,
                    classification: restricted ? 'restricted' : 'internal',
                    exportAllowedAtRead: authority.grants.includes('export:internal') && !restricted && evidence.length > 0,
                  }),
                });
              })()
            : undefined;
          const storedEvidence = brochureWrapper ? [brochureWrapper, ...evidence] : evidence;
          const receipt = { name, input: effective, evidence: storedEvidence, result, toolCallId: options.toolCallId, ...(knowledge && {
            knowledgeRevision: knowledge.knowledgeRevision, unindexedAuthorizedCount: knowledge.unindexedAuthorizedCount,
          }) };
          await input.beforeResult?.(receipt);
          const restored = knowledge && await restoreKnowledgeCitations(toolContext, storedEvidence, knowledge.knowledgeRevision, { mode, disclosure });
          // Entity resolution and deterministic cost calculators do not replace the active data query scope.
          if (!input.supplementary?.has(options.toolCallId) && !knowledge && call > stateCall && (name !== 'resolve_entities' || !state) && name !== 'calculate_lease_economics') {
            stateCall = call;
            state = next;
          }
          input.onResult(receipt, state);
          const citations = restored && restored.citations;
          if (knowledge && citations && restored) {
            knowledgeReceipts.set(options.toolCallId, receipt);
            const brochureNames = name === 'compare_brochure_clauses'
              ? await resolveBrochureBuildingNames(toolContext, effective, citations) : undefined;
            const matrix = name === 'compare_brochure_clauses'
              ? buildBrochureMatrix(effective, citations, brochureNames) : undefined;
            const exportableRows = matrix && canExportBrochureMatrix(restored.liveEvidence, citations, authority.grants.includes('export:internal'), restored.unavailable)
              ? matrix.buildings.map(building => building.buildingId) : undefined;
            const buildings = matrix?.buildings.map(({ buildingId, buildingName }) => ({ buildingId, name: buildingName }));
            return { status: citations.length ? 'ok' as const : 'no_data' as const,
              citations, unindexedAuthorizedCount: knowledge.unindexedAuthorizedCount, evidence: storedEvidence.map(summarizeEvidence),
              ...(matrix && { matrix, buildings }),
              ...(exportableRows && { exportableRows, clientExportable: clientEvidenceAllowed(name, [...storedEvidence, ...restored.liveEvidence]) }),
              modelAllowed: citations.length > 0 && citations.every(citation => citation.passages.every(passage => passage.modelAllowed)) };
          }
          const summary = 'summaryTable' in data ? data.summaryTable as QueryResult['table'] | undefined : undefined;
          const table = summary ?? result?.table;
          const buildings = ('buildings' in data ? data.buildings as ReturnType<typeof resultBuildings> : undefined)
            ?? (result && table && resultBuildings(name, effective, { ...result, table }));
          const expiry = 'leaseExpirySummary' in data && data.leaseExpirySummary
            ? safeExpirySummary(data.leaseExpirySummary as LeaseExpirySummary) : undefined;
          const suppress = name === 'query_lease_expiry_leads' && (!expiry || expiry.total < 3);
          const rawCharts = suppress ? [] : 'charts' in data ? data.charts as ResultChart[] | undefined : undefined;
          const rawChart = !suppress && 'chart' in data ? data.chart as ResultChart | undefined : undefined;
          const charts = english ? rawCharts?.map(englishChartLabels) : rawCharts;
          const chart = english && rawChart ? englishChartLabels(rawChart) : rawChart;
          const exportable = name !== 'query_lease_expiry_leads' && evidence.every(item => item.accessPolicy.exportAllowedAtRead);
          const clientExportable = exportable
            && !INTERNAL_ONLY_EXPORT_TOOLS.has(name)
            && clientEvidenceAllowed(name, evidence, result);
          return {
            status: table?.rows.length === 0 ? 'no_data' as const : 'ok' as const,
            evidence: evidence.map(summarizeEvidence), coverage, table: suppress ? undefined : table, buildings: suppress ? undefined : buildings,
            context: resultContext({ ...effective, metric: next.input.metric, field: next.input.field }),
            chart, charts, chartLanguage: english && (chart || charts?.length) ? 'en' as const : undefined,
            echarts: (charts ?? (chart ? [chart] : [])).map(echartsOption),
            changes: name === 'query_market_trend' && table ? trendChanges(table, String(next.input.metric)) : undefined,
            transactionSummary: result?.parameters.transactionSummary,
            leaseExpirySummary: expiry,
            chartUnavailable: 'chartUnavailable' in data ? data.chartUnavailable : undefined,
            exportableRows: exportable ? table?.rows.map(row => row.entityId) : undefined,
            clientExportable,
            limitations: result?.limitations,
            modelAllowed: name !== 'query_lease_expiry_leads' && name !== 'search_vacant_units' && name !== 'query_floor_info' && name !== 'query_inventory'
              && name !== 'query_transaction_records' && name !== 'query_transaction_summary'
              && (mode === 'open' || !input.mapSelection || name === 'calculate_lease_economics')
              && evidence.every(({ accessPolicy: policy }) => mayDiscloseEvidenceToModel(policy) && mayDiscloseToModel({
                ...destination, role: 'chat.agent', actor: { id: context.actor.actorId }, now: Date.now(),
                dataClassification: policy.classification,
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
          return { status: 'error' as const, ...feedback, evidence: [summarizeEvidence(evidence)] };
        }
      },
      toModelOutput: async ({ output, toolCallId }) => {
        if (output.status === 'error') {
          if (output.code === 'FORBIDDEN' || output.code === 'TOOL_DISABLED') input.onModelEvidence?.({ permissionDenied: true });
          return { type: 'text', value: output.message };
        }
        if (output.status === 'clarification') return { type: 'text', value: output.message ?? '请明确行业范围。' };
        if (isKnowledgeTool(name)) {
          const receipt = knowledgeReceipts.get(toolCallId);
          if (receipt?.name === name) {
            try {
              if (name === 'compare_brochure_clauses') {
                const restored = await restoreKnowledgeCitations(context, receipt.evidence, receipt.knowledgeRevision, { disclosure });
                const citations = modelBrochureCitations(restored.citations);
                if (citations.length || !restored.citations.length) {
                  const buildingNames = await resolveBrochureBuildingNames(context, receipt.input, citations);
                  const matrix = buildBrochureMatrix(receipt.input, citations, buildingNames);
                  const usedChunks = new Set(matrix.buildings.flatMap(row => row.clauses.flatMap(cell => cell.sources.map(source => source.chunkId))));
                  for (const item of restored.liveEvidence) {
                    const scope = item.scope;
                    if (scope && typeof scope === 'object' && 'chunkId' in scope && typeof scope.chunkId === 'string'
                      && usedChunks.has(scope.chunkId)) input.onKnowledgeDisclosed?.(item);
                  }
                  const sourceNames = new Map(citations.map(citation => [citation.documentId, documentSourceName(citation)]));
                  const modelMatrix = english ? { ...matrix, buildings: matrix.buildings.map(building => ({
                    ...building, clauses: building.clauses.map(cell => ({
                      ...cell, sources: cell.sources.map(source => ({ ...source, sourceName: sourceNames.get(source.documentId) })),
                    })),
                  })) } : matrix;
                  input.onModelEvidence?.({ sources: [...sourceNames.values()],
                    conflicting: matrix.buildings.some(row => row.clauses.some(cell => cell.status === 'conflict')) });
                  return { type: 'json', value: { matrix: modelMatrix, unindexedAuthorizedCount: receipt.unindexedAuthorizedCount ?? 0 } };
                }
                input.onModelEvidence?.({ permissionDenied: true });
                return { type: 'json', value: { citations: [] } };
              }
              const citations = await modelKnowledgeCitations(context, receipt.evidence, mode, disclosure, input.onKnowledgeDisclosed);
              if (!receipt.evidence.length && receipt.unindexedAuthorizedCount) return { type: 'text', value: '部分获权资料尚未完成知识库索引同步。' };
              if (citations.length || !receipt.evidence.length) {
                const sources = citations.map(documentSourceName);
                input.onModelEvidence?.({ sources });
                return { type: 'json', value: { citations: english ? citations.map((citation, index) => ({
                  ...citation, sourceName: sources[index],
                })) : citations, ...(receipt.unindexedAuthorizedCount && {
                  unindexedAuthorizedCount: receipt.unindexedAuthorizedCount,
                }) } };
              }
              input.onModelEvidence?.({ permissionDenied: true });
              return { type: 'json', value: { citations: [] } };
            } catch {
              context.request.signal.throwIfAborted();
            }
          }
          if (mode === 'open') return { type: 'text', value: '资料片段当前不可用。' };
          input.onModelEvidence?.({ permissionDenied: true });
          return controlledReply;
        }
        if (name === 'query_transaction_records' || name === 'query_transaction_summary') {
          const sourceName = businessSourceName(name, english);
          input.onModelEvidence?.({ sources: sourceName ? [sourceName] : [] });
          return { type: 'json', value: JSON.parse(JSON.stringify({ period: output.evidence[0]?.period,
            summary: output.transactionSummary, ...(english && { sourceName }) })) as EvidenceValue };
        }
        if (name === 'query_lease_expiry_leads') return output.status === 'no_data' || !output.leaseExpirySummary
          ? { type: 'text', value: '所选期间没有匹配的到期线索。' }
          : { type: 'json', value: JSON.parse(JSON.stringify(expiryProjection(output.leaseExpirySummary, output.charts))) as EvidenceValue };
        if (name === 'query_floor_info') {
          const floors = new Set<string>();
          for (const { cells } of output.table?.rows ?? []) {
            if (cells.floor?.kind === 'text') floors.add(JSON.stringify([cells.tower?.kind === 'text' && cells.tower.value, cells.floor.value]));
          }
          return { type: 'json', value: { status: output.status, floorCount: floors.size, registeredUnits: output.table?.rows.length ?? 0 } };
        }
        if (name === 'query_inventory' || name === 'get_building_assets') return controlledReply;
        if (name === 'search_vacant_units') return { type: 'json', value: {
          matchingBuildings: output.buildings?.length ?? 0,
          ...(mode === 'open' && { names: output.buildings?.map(building => building.name) ?? [] }),
          displayedUnits: output.table?.rows.length ?? 0,
          basis: '来源快照，具体单元与连续可租待与业主确认' } };
        if (!output.modelAllowed) {
          input.onModelEvidence?.({ permissionDenied: true });
          return controlledReply;
        }
        const textLimit = name === 'query_submarket_profile' && (output.table?.rows.length ?? 0) > 4 ? 160 : 400;
        const hideEngineeringColumns = name !== 'check_period_coverage';
        const isEngineeringColumn = (key: string) =>
          key === 'linkedBuilding'
          || key === 'coverage' || key.endsWith('_coverage')
          || key === 'denominator' || key.endsWith('_denominator')
          || key === 'usedCount' || key.endsWith('_usedCount')
          || (name === 'query_future_supply' && key === 'status');
        const visibleColumns = output.table
          ? (hideEngineeringColumns ? output.table.columns.filter(column => !isEngineeringColumn(column.key)) : output.table.columns)
          : [];
        const isEmptyMarketRow = (row: NonNullable<typeof output.table>['rows'][number]) => {
          if (name !== 'query_market_metrics' && name !== 'query_market_trend') return false;
          const used = row.cells.usedCount ?? Object.entries(row.cells).find(([k]) => k.endsWith('_usedCount'))?.[1];
          const zeroUsed = used?.kind === 'number' && used.value.numeric === 0;
          const metricKeys = visibleColumns.filter(c => c.unit && c.unit !== 'building_count').map(c => c.key);
          return zeroUsed && metricKeys.length > 0 && metricKeys.every(k => row.cells[k]?.kind === 'unknown');
        };
        const rawRows = output.table?.rows ?? [];
        const activeRows = rawRows.filter(row => !isEmptyMarketRow(row));
        const projectedRows = (activeRows.length > 0 ? activeRows : rawRows).slice(0, 50);
        const table = output.table && {
          columns: visibleColumns,
          rows: projectedRows.map(row => ({ entityId: row.entityId, cells: Object.fromEntries(
            Object.entries(row.cells)
              .filter(([key]) => !hideEngineeringColumns || !isEngineeringColumn(key))
              .map(([key, cell]) => [key, cell.kind === 'unknown' ? { state: cell.state, reason: cell.reason }
                : cell.kind === 'text' ? cell.value.slice(0, textLimit) : cell.value]),
          ) })),
          total: activeRows.length > 0 ? activeRows.length : rawRows.length,
        };
        const sourceName = businessSourceName(name, english);
        const conflicting = table?.rows.some(row => Object.values(row.cells).some(cell =>
          !!cell && typeof cell === 'object' && 'state' in cell && cell.state === 'conflict'));
        input.onModelEvidence?.({ sources: sourceName ? [sourceName] : [], conflicting });
        return { type: 'json', value: JSON.parse(JSON.stringify({ status: output.status, sourceName, table, changes: output.changes, period: output.evidence[0]?.period,
          ...(name === 'check_period_coverage' ? { coverage: output.coverage } : {}),
          limitations: output.limitations, chartUnavailable: output.chartUnavailable })) as EvidenceValue };
      },
    });
  }
  return {
    ...(input.mapAction && input.mapSelection ? { query_map_selection: make('query_map_selection') } : {}),
    building_delivery: make('building_delivery'),
    search_knowledge_base: make('search_knowledge_base'), read_knowledge_passage: make('read_knowledge_passage'),
    compare_brochure_clauses: make('compare_brochure_clauses'),
    resolve_entities: make('resolve_entities'), search_buildings: make('search_buildings'), get_building_profile: make('get_building_profile'),
    compare_buildings: make('compare_buildings'), query_submarket_profile: make('query_submarket_profile'),
    query_future_supply: make('query_future_supply'), search_research_reports: make('search_research_reports'),
    rank_buildings: make('rank_buildings'), query_market_metrics: make('query_market_metrics'), query_market_trend: make('query_market_trend'),
    query_building_distribution: make('query_building_distribution'), query_rent_vacancy_relationship: make('query_rent_vacancy_relationship'),
    query_lease_expiry_leads: make('query_lease_expiry_leads'),
    check_period_coverage: make('check_period_coverage'), query_transaction_summary: make('query_transaction_summary'),
    query_transaction_records: make('query_transaction_records'), query_inventory: make('query_inventory'),
    search_vacant_units: make('search_vacant_units'),
    query_floor_info: make('query_floor_info'), get_building_assets: make('get_building_assets'),
    calculate_lease_economics: make('calculate_lease_economics'),
  };
}

export { expandBusinessResults } from './groups';

export function createBusinessTools(config: Parameters<typeof createBusinessReaders>[0]) {
  return groupedBusinessTools(config, createBusinessReaders);
}
