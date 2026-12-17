import 'server-only';
import { tool } from 'ai';
import { z } from 'zod';
import { quarterSchema, type EvidenceValue } from '@/src/lib/business-core';
import { evaluatePermission } from '@/src/lib/permissions';
import { businessSchemas, toolSchemas, type BusinessName, type ToolInput, type ToolName } from './schemas';
import type { createBusinessReaders } from './index';
import { businessSourceName } from '../memory';

type Config = Parameters<typeof createBusinessReaders>[0];
type Reader = NonNullable<ReturnType<typeof createBusinessReaders>[ToolName]>;
type Output = Exclude<Awaited<ReturnType<NonNullable<Reader['execute']>>>, AsyncIterable<unknown>>;
type Part = { toolName: ToolName; toolCallId: string; input: ToolInput; output: Output };
type GroupResult = { status: 'ok' | 'error' | 'no_data' | 'clarification'; results: Part[]; message?: string };

const descriptions: Record<BusinessName, string> = {
  find_buildings_and_vacancies: '按商圈、大类、地铁、认证、正式季度租金及空置面积找楼，附销控单元、楼层和交付。选区自动绑定。',
  building_profile_and_compare: '楼宇名称或 ID 查全档、硬件、图册、最新正式季度和多楼横向对比。field 指定排名指标。',
  calculate_lease_economics: '按 365/12 精算日月租换算、首段免租和免租装修、逐年递增、物业费、装补、全期成本差价和谈判空间。',
  market_trends_and_supply: '北京全市、各大类或商圈的锁定季度行情、趋势及环比同比、分布、租空关系、画像、未来供应及 ECharts。',
  lease_deals_and_expiry: 'from/to 限定成交期间，返回成交笔数、总面积、行业及商圈结构、面积段和租金区间。months 指定未来到期月数。',
  brochure_and_research_kb: '查楼书原文、阅读已知片段、按 topics 比较多楼条款。用 reportType 或 edition 查研报。保留原文、章节和文档名。',
};

function select(reader: ToolName, args: ToolInput) {
  if (reader === 'query_map_selection') return {};
  const shape = toolSchemas[reader].shape;
  return Object.fromEntries(Object.entries(args).filter(([key, value]) => value !== undefined && Object.hasOwn(shape, key)));
}

export function groupedBusinessTools(config: Config, createReaders: typeof createBusinessReaders) {
  let calls = 0;
  const disabled = new Set(config.disabledTools);
  const supplementary = new Set<string>();
  const readers = createReaders({ ...config, maxCalls: 256, supplementary });
  const map = config.mapSelection;
  const permissions = config.authority.permissions;
  const canReadStacking = permissions && evaluatePermission(permissions, 'manage');
  function make(name: BusinessName) {
    const schema: z.ZodType<ToolInput> = businessSchemas[name];
    return tool({
      description: descriptions[name], inputSchema: schema,
      execute: async (raw, options): Promise<GroupResult> => {
        if (disabled.has(name) || ++calls > Math.min(config.maxCalls ?? 24, 32)) {
          return { status: 'error', results: [], message: '本次查询不可用，请依据已有信息作答。' };
        }
        const results: Part[] = [];
        const args = { ...schema.parse(raw) };
        if (name === 'find_buildings_and_vacancies' && args.focus === 'units' && !canReadStacking) {
          return { status: 'error', results, message: '当前账号无权查看空置单元明细。' };
        }
        if (name === 'lease_deals_and_expiry') {
          const reject = (message: string): GroupResult => ({ status: 'clarification', results: [], message });
          if (args.district && args.districts) return reject('请只指定一组行政区。');
          if (args.district) args.districts = [args.district];
          if (typeof args.minArea === 'number' && typeof args.maxArea === 'number' && args.minArea > args.maxArea)
            return reject('面积下限不能高于上限。');
          if (args.buildingNames && args.buildingIds || map && (args.buildingNames || args.buildingIds))
            return reject('请只指定一个楼宇范围，地图选区不能与其他楼宇条件混用。');
          const deals = !!(args.from || args.to || args.inherit);
          if (!args.inherit && !!args.from !== !!args.to) return reject('请同时指定成交起止日期。');
          if (!deals || args.months) {
            if (args.districts) return reject('到期线索暂不支持行政区筛选，请指定商圈或楼宇。');
            if (args.source || args.category || args.inherit || args.reset)
              return reject('到期线索不支持成交来源、楼宇类别或沿用成交条件，请分别查询。');
            if (typeof args.limit === 'number' && args.limit > 50) return reject('到期线索最多可查询 50 条。');
            if (!deals && (args.sort || args.groupBy || args.direction || args.details !== undefined))
              return reject('到期线索不支持指定成交排序、分组或明细模式，请提供成交起止日期。');
          } else if (args.includeAlternatives) return reject('查询备选楼宇时请指定到期月数。');
          if (args.details && (config.authority.permissions?.role !== 'admin' || args.groupBy || args.sort === 'count'))
            return reject('当前权限或分组、排序条件不支持查询单笔成交。');
        }
        let sequence = 0;
        async function run(toolName: ToolName, values: ToolInput = args, secondary = false) {
          const reader = readers[toolName];
          if (!reader) throw new Error('QUERY_DENIED');
          const input = select(toolName, values);
          const index = sequence++;
          const toolCallId = index ? options.toolCallId + '-' + index : options.toolCallId;
          if (secondary) supplementary.add(toolCallId);
          const output = await reader.execute!(input, { ...options, toolCallId });
          if (Symbol.asyncIterator in output) throw new Error('INVALID_EVIDENCE');
          results[index] = { toolName, toolCallId, input, output };
          return output;
        }
        function finish(message?: string): GroupResult {
          const primary = results.find(r => !supplementary.has(r.toolCallId)) ?? results[0];
          const status = primary?.output.status ?? 'no_data';
          const hasPassages = results.some(r => r.toolName === 'search_knowledge_base' && r.output.status === 'ok');
          return { results, status: message ? 'clarification' : status === 'no_data' && hasPassages ? 'ok' : status, ...(message && { message }) };
        }
        if (map && config.mapAction && name === 'find_buildings_and_vacancies') {
          await run('query_map_selection');
          return finish();
        }
        if (map) args.buildingIds = map.ids;
        else if (Array.isArray(args.buildingNames)) {
          const submarket = Array.isArray(args.submarkets) && args.submarkets.length === 1 ? args.submarkets[0] : undefined;
          const resolved = await Promise.all(args.buildingNames.map(buildingName =>
            run('resolve_entities', { name: buildingName, kind: 'building', submarket }, true)));
          const ids = new Set<string>();
          for (const result of resolved) {
            if (result.status !== 'ok' || result.table?.rows.length !== 1 || result.limitations?.length) {
              return finish('请先确认楼宇名称或商圈。');
            }
            ids.add(result.table.rows[0].entityId);
          }
          args.buildingIds = [...ids];
        }
        const ids = Array.isArray(args.buildingIds) ? args.buildingIds as string[] : [];
        switch (name) {
          case 'calculate_lease_economics':
            await run(name);
            break;
          case 'find_buildings_and_vacancies': {
            const buildingFilters = ['metro', 'certification', 'period', 'minArea', 'maxArea', 'minRent', 'minVacantArea', 'maxVacantArea',
              'minVacancyPct', 'maxVacancyPct', 'minHeight', 'maxHeight', 'minFloors', 'minParking', 'floors'];
            if (args.focus === 'units' && !buildingFilters.some(key => args[key] !== undefined)) {
              await run('search_vacant_units');
              break;
            }
            const list = await run('search_buildings', { ...args, includeQuarter: true, limit: Math.min(Number(args.limit ?? 20), 20) });
            if (list.status !== 'ok' || !list.buildings?.length) break;
            const buildingIds = list.buildings.map(b => b.buildingId);
            const wantsUnits = args.focus === 'units' || args.focus === 'all' || args.floors === true
              || args.minUnitArea !== undefined || args.maxUnitArea !== undefined || args.minFloorVacantArea !== undefined;
            if (canReadStacking && wantsUnits) await run('search_vacant_units', { ...args, buildingIds, inherit: false, maxRent: undefined }, true);
            await run('building_delivery', { buildingIds: buildingIds.slice(0, 10) }, true);
            if (canReadStacking && args.floors) for (const building_id of buildingIds) await run('query_floor_info', { building_id }, true);
            break;
          }
          case 'building_profile_and_compare': {
            if (args.field || args.rank || !ids.length) { await run('rank_buildings'); break; }
            if (ids.length > 10) return finish('请将对比范围缩小至十栋以内。');
            await run('compare_buildings', { ...args, building_ids: ids, fullProfile: ids.length === 1 });
            if (args.assets === true || (ids.length === 1 && args.assets !== false)) {
              for (const building_id of ids) await run('get_building_assets', { building_id }, true);
            }
            break;
          }
          case 'market_trends_and_supply': {
            const explicitAll = args.focus === 'all';
            const inferredFocus = args.focus ?? (args.start || args.end ? 'trend' : 'metrics');
            const metrics = Array.isArray(args.metrics) ? [...new Set(args.metrics)] : args.metric ? [args.metric] : ['rent', 'vacancy'];
            const single = inferredFocus === 'metrics';
            if (single || explicitAll || inferredFocus === 'trend') {
              const current = await run('query_market_metrics', { ...args, period: args.end ?? args.period,
                metrics: single || args.metric || args.inherit ? args.metrics : metrics });
              const period = quarterSchema.safeParse(current.status === 'ok' && current.evidence[0]?.period);
              if (!single && period.success) {
                const end = period.data;
                const start = args.start ?? { ...end, year: end.year - 1 };
                const scopes = args.byGrade && !args.grade ? [undefined, 'a', 'b', 'park'] : [args.grade];
                for (const grade of scopes) {
                  await Promise.all(metrics.map(metric => run('query_market_trend', { ...args, grade, metric, start, end }, true)));
                }
                if (explicitAll) await Promise.all([
                  run('query_rent_vacancy_relationship', { ...args, period: end }, true),
                  ...metrics.filter(metric => metric !== 'totalArea').map(metric =>
                    run('query_building_distribution', { ...args, metric, period: end }, true)),
                ]);
              }
            }
            if (explicitAll || inferredFocus === 'profile') await run('query_submarket_profile', args, explicitAll);
            if (explicitAll || inferredFocus === 'supply') await run('query_future_supply', {
              ...args, period: args.source === 'submitted_quarter' ? args.period ?? args.end : undefined,
            }, explicitAll);
            break;
          }
          case 'lease_deals_and_expiry': {
            const transactions = !!(args.from || args.to || args.inherit);
            if (transactions) {
              const details = config.authority.permissions?.role === 'admin' && args.details !== false && !args.groupBy && args.sort !== 'count';
              await run(details ? 'query_transaction_records' : 'query_transaction_summary', args);
            }
            if (!transactions || args.months) await run('query_lease_expiry_leads', args, transactions);
            break;
          }
          case 'brochure_and_research_kb':
            if (args.documentId || args.chunkId) await run('read_knowledge_passage');
            else if (args.reportType || args.edition) {
              await run('search_research_reports');
              if (args.query) await run('search_knowledge_base', { ...args, query: [args.edition, args.query].filter(Boolean).join(' ').slice(0, 200) }, true);
            }
            else if (args.topics || !args.query && ids.length >= 2) await run('compare_brochure_clauses');
            else if (args.query) await run('search_knowledge_base');
            else return finish('请提供楼书条款、原文片段或研报主题。');
            break;
        }
        return finish();
      },
      toModelOutput: async ({ output }) => {
        const sections = [];
        for (const part of output.results) {
          const result = await readers[part.toolName]!.toModelOutput!({ ...part });
          sections.push({ source: businessSourceName(part.toolName, config.english), grade: part.input.grade, metric: part.input.metric,
            data: 'value' in result ? result.value : undefined });
        }
        return { type: 'json', value: JSON.parse(JSON.stringify({ status: output.status, message: output.message, sections })) as EvidenceValue };
      },
    });
  }
  return {
    find_buildings_and_vacancies: make('find_buildings_and_vacancies'),
    building_profile_and_compare: make('building_profile_and_compare'),
    calculate_lease_economics: make('calculate_lease_economics'),
    market_trends_and_supply: make('market_trends_and_supply'),
    lease_deals_and_expiry: make('lease_deals_and_expiry'),
    brochure_and_research_kb: make('brochure_and_research_kb'),
  };
}

// Keep one SDK call per capability, but bind every displayed table to its original
// receipt for historical ACL checks, workbook downloads and citation restoration.
export function expandBusinessResults<T extends { type: string }>(stream: ReadableStream<T>): ReadableStream<T> {
  return stream.pipeThrough(new TransformStream<T, T>({
    transform(chunk, controller) {
      if (['tool-input-start', 'tool-input-delta', 'tool-input-end'].includes(chunk.type)) return;
      // Start progress before I/O completes. The first receipt replaces this part by call ID.
      if (chunk.type === 'tool-call' && !('invalid' in chunk && chunk.invalid)) {
        controller.enqueue({ ...chunk, input: {} });
        return;
      }
      if (chunk.type === 'tool-error') controller.enqueue({ ...chunk, type: 'tool-call' });
      if (chunk.type === 'tool-result' && 'output' in chunk) {
        const group = chunk.output as GroupResult;
        if (group.results?.length) {
          for (const part of group.results) {
            const { toolName, toolCallId, input, output } = part;
            controller.enqueue({ type: 'tool-call', toolName, toolCallId, input } as unknown as T);
            controller.enqueue({ ...chunk, toolName, toolCallId, input, output });
          }
          return;
        }
        controller.enqueue({ ...chunk, type: 'tool-call' });
      }
      controller.enqueue(chunk);
    },
  }));
}
