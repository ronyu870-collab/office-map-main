import { createHash, randomUUID } from 'node:crypto';
import { queryMarket, type BusinessQueryContext, type Evidence, type QueryResult } from '@/src/lib/business-core';
import type { SourceRef } from '@/src/lib/intelligence/query/contracts';
import type { ResultCell } from '@/src/lib/intelligence/query/result';
import type { KnowledgeCitation, KnowledgeExcerpt } from './knowledge';
import { toolSchemas, type BrochureTopic, type ToolInput } from './schemas';

export const brochureTopics = {
  hvac: { label: '空调与加时费', query: '空调加班费 加时 延时 中央空调 多联机 VRV 风机盘管 起计 小时 按区 按层',
    fields: { overtime: /加[班时开]|延[时长]|起计|起订|周[六日末]|节假日|overtime|after.hours/i, system: /空调|冷气|vr[vf]|多联机|风机盘管|hvac/i } },
  height: { label: '净高与层高', query: '吊顶净高 吊顶下净高 层高 架空地板 ceiling height',
    fields: { clear: /净高|吊顶.{0,3}高度|ceiling height/i, storey: /层高|floor.to.floor/i, floor: /架空地板|网络地板|raised floor/i } },
  management: { label: '物业费与服务', query: '物业管理费 物业费 管理费 含空调 能耗 保洁 公区清洁',
    fields: { inclusion: /(?:含|包|包括|另计|另收).{0,8}(?:空调|冷气)|(?:空调|冷气).{0,8}(?:另计|另收)|included/i,
      energy: /能耗|能源费|水电分摊/, cleaning: /保洁|清洁/, fee: /物业[管理服务收费]*费|(?<![施工装修])管理费|management fee/i } },
  delivery: { label: '交付标准', query: '交付标准 现状交付 遗留装修 毛坯 精装 吊顶照明 架空地板',
    fields: { finish: /交付|交房|毛坯|(?:精|带)装|遗留装修|原有装修|裸顶|handover|bare shell|existing fit.out/i,
      ceiling: /吊顶|照明|灯具/, floor: /架空地板|网络地板|raised floor/i } },
  parking: { label: '车位与收费', query: '停车位 车位配比 车位月租 固定车位 临停 时租',
    fields: { ratio: /配比|车位比例|parking ratio/i, monthly: /月租|包月|monthly/i, hourly: /临停|时租|临时停车|hourly/i,
      reserved: /固定车位|专属车位|reserved parking/i, count: /停车|车位|parking/i } },
  power: { label: '供电与备用电源', query: '供电 双回路 配电容量 增容 备用电源 柴油发电机 UPS',
    fields: { feed: /供电|双回路|单回路|双路|单路|dual feed/i, capacity: /容量|增容|扩容|负荷|capacity/i,
      generator: /发电机|generator/i, ups: /不间断电源|\bups\b/i } },
  fitout: { label: '装修期与费用', query: '装修期 免租期 施工期 装修押金 施工管理费 清运费',
    fields: { period: /装修期|装修工期|施工期|fit.out period/i, rentFree: /免租|rent.free/i,
      deposit: /押金|保证金|deposit/i, fee: /施工管理费|装修管理费/, waste: /清运|垃圾费/ } },
  security: { label: '安防与门禁', query: '安防 门禁 人脸识别 闸机 访客登记 监控',
    fields: { access: /门禁|闸机|人脸|刷脸|访客|access control/i, guard: /安[防保]|保安|监控|cctv/i } },
  elevator: { label: '电梯配置', query: '客梯 货梯 电梯梯速 电梯配比 高低区 电梯分区',
    fields: { speed: /梯速|(?:电梯|客梯|货梯).{0,5}速度|lift speed/i, zoning: /分区|高低区|高区梯|低区梯/,
      count: /客梯|货梯|电梯|lift/i } },
} satisfies Record<BrochureTopic, { label: string; query: string; fields: Record<string, RegExp> }>;

export type BrochureClauseSource = Pick<KnowledgeCitation, 'documentId' | 'title'> &
  Pick<KnowledgeExcerpt, 'chunkId' | 'locator' | 'pageNumber' | 'sectionLabel' | 'lineStart' | 'lineEnd'> & { excerpt: string };

export type BrochureClauseCell =
  | { topic: BrochureTopic; status: 'conflict'; summary: string; sources: BrochureClauseSource[] }
  | { topic: BrochureTopic; status: 'disclosed'; summary: string; sources: BrochureClauseSource[] }
  | { topic: BrochureTopic; status: 'undisclosed'; summary: null; sources: BrochureClauseSource[] };

export type BrochureMatrix = {
  topics: { id: BrochureTopic; label: string }[];
  buildings: {
    buildingId: string;
    buildingName: string | null;
    clauses: BrochureClauseCell[];
  }[];
};

type ClauseMatch = { source: BrochureClauseSource; values: Map<string, Map<string, string>> };
const measure = /(\d+(?:\.\d+)?)\s*(万元|元|厘米|毫米|米\/秒|m\/s|米|kw|kva|w\/m2|小时|分钟|天|个月|月|台|个车位|辆|%)/gi;
const units: Record<string, readonly [string, number]> = {
  万元: ['元', 10000], 厘米: ['米', .01], 毫米: ['米', .001], 'm/s': ['米/秒', 1], 个月: ['月', 1], 小时: ['分钟', 60],
};
const missing = /未[披提列]|尚[未无]|暂无|待[定确核]|面议|详询/i;
const clauseLanguage = /采用|提供|配[备置比]|设[有置]|收费|计费|含|保留|交付|毛坯|精装|遗留装修|架空地板|多联机|风机盘管|双回路|单回路|不间断电源|人脸(?:识别|门禁)|高低区|分区运行|included|provided|handover|bare shell|existing fit.out/i;

function clauseMatches(topic: BrochureTopic, citations: readonly KnowledgeCitation[]): ClauseMatch[] {
  const fields = Object.entries(brochureTopics[topic].fields);
  return citations.flatMap(({ documentId, title, passages }) => passages.flatMap(passage => {
    const sectionField = fields.find(([, pattern]) => pattern.test(passage.sectionLabel ?? ''))?.[0];
    const values: ClauseMatch['values'] = new Map();
    const excerpts: string[] = [];
    for (const sentence of passage.excerpt.split(/[。；;，、！？\n]+|(?:,(?!\d{3}\b))/u)) {
      const text = sentence.normalize('NFKC').trim();
      const localField = fields.find(([, pattern]) => pattern.test(text))?.[0];
      const scopedField = localField ?? sectionField;
      if (!scopedField || !text || missing.test(text)) continue;
      const qualifiers = [
        text.match(/工作日|周末|周六|周日|节假日/)?.[0],
        text.match(/(?:按|每)(?:区|区域|层|整层|户)/)?.[0].replace(/^(?:按|每)/, ''),
        text.match(/(?:高区|低区|客梯|货梯|地上|地下|[A-Z]座|(?:标准|首|顶)层|\d+层)/iu)?.[0],
      ].filter(Boolean).join('/');
      const key = scopedField + ':' + qualifiers;
      const add = (basis: string, value: string) => {
        const field = key + ':' + basis;
        if (!values.has(field)) values.set(field, new Map());
        values.get(field)!.set(value, sentence.trim().slice(0, 180));
      };
      const normalizedText = text.replace(/(\d),(?=\d{3}\b)/g, '$1');
      const measurements = [...normalizedText.matchAll(measure)];
      let ratio: number | undefined;
      if (topic === 'parking' && scopedField === 'ratio') {
        const colon = normalizedText.match(/(\d+(?:\.\d+)?)\s*[:∶]\s*(\d+(?:\.\d+)?)/);
        const perSpace = normalizedText.match(/每\s*(\d+(?:\.\d+)?)\s*(?:m2|平方米|平米)\s*(?:配|提供)\s*(\d+|一)\s*(?:个)?车位/i);
        const [spaces, area] = colon ? [Number(colon[1]), Number(colon[2])]
          : perSpace ? [perSpace[2] === '一' ? 1 : Number(perSpace[2]), Number(perSpace[1])] : [0, 0];
        if (spaces > 0 && area > 0) {
          ratio = area / spaces;
          add('面积/车位', String(Number(ratio.toFixed(6))));
        }
      }
      for (const match of measurements) {
        const [, amount, unit] = match;
        const basis = normalizedText.slice(match.index + match[0].length).match(/^(?:\s*\/\s*(?:m2|平方米?|平米|小时|h\b|月|天|年|车位|区|层))+/i)?.[0] ?? '';
        const cadence = basis.replace(/\s+/g, '').replace(/平方米?|平米/g, 'm2').replace(/\/h\b/gi, '/小时');
        const [label, scale] = units[unit.toLowerCase()] ?? [unit.toLowerCase().replace(/\s+/g, ''), 1];
        add(label + cadence, String(Number((Number(amount) * scale).toFixed(6))));
      }
      if (topic === 'delivery' && scopedField === 'finish') {
        const finish = /不含装修|无装修|毛坯|bare shell/i.test(text) ? '毛坯' : /精装|带装修|保留.{0,4}装修|遗留装修|existing fit.out/i.test(text) ? '带装修' : undefined;
        if (finish && !/可选|或|部分/.test(text)) add('装修', finish);
      }
      if (topic === 'management' && scopedField === 'inclusion') {
        if (/(?:不|未)(?:含|包)|另计|另收/.test(text)) add('空调', '另计');
        else if (/(?:含|包)/.test(text)) add('空调', '包含');
      }
      if (topic === 'power' && scopedField === 'feed') {
        if (/双(?:路|回路)|dual feed/i.test(text)) add('回路', '双路');
        else if (/单(?:路|回路)/.test(text)) add('回路', '单路');
      }
      if (measurements.length || ratio || localField && clauseLanguage.test(text) && !/[:：]$/.test(text)) excerpts.push(sentence.trim());
    }
    if (!excerpts.length) return [];
    const { chunkId, locator, pageNumber, sectionLabel, lineStart, lineEnd } = passage;
    const excerpt = excerpts.join('；').slice(0, 180);
    return [{ source: { documentId, title, chunkId, locator, pageNumber, sectionLabel, lineStart, lineEnd, excerpt }, values }];
  }));
}

export function brochureCell(topic: BrochureTopic, citations: readonly KnowledgeCitation[]) {
  const matches = clauseMatches(topic, citations);
  for (const [i, left] of matches.entries()) {
    for (const right of matches.slice(i + 1)) {
      if (left.source.documentId === right.source.documentId) continue;
      const different = [...left.values].find(([key, values]) => {
        const other = right.values.get(key);
        return other && [...values.keys()].every(value => !other.has(value));
      });
      if (different) {
        const [key] = different;
        const sources = [left, right].map(match => ({
          ...match.source, excerpt: [...new Set(match.values.get(key)!.values())].join('；').slice(0, 180),
        }));
        return { status: 'conflict' as const, summary: sources.map(source => source.excerpt).join(' / '), sources };
      }
    }
  }
  const primary = matches[0];
  if (!primary) return { status: 'undisclosed' as const, summary: null, sources: [] };
  const additional = matches.slice(1).find(match => [...match.values.keys()].some(key => !primary.values.has(key)));
  const sources = additional ? [primary.source, additional.source] : [primary.source];
  return { status: 'disclosed' as const, summary: sources.map(source => source.excerpt).join('；'), sources };
}

export function buildBrochureMatrix(
  input: ToolInput,
  citations: readonly KnowledgeCitation[],
  buildingNames?: ReadonlyMap<string, string>,
): BrochureMatrix {
  const { buildingIds, topics } = toolSchemas.compare_brochure_clauses.parse(input);
  return {
    topics: topics.map(id => ({ id, label: brochureTopics[id].label })),
    buildings: buildingIds.map(id => {
      const buildingId = id.toLowerCase();
      const scoped = citations.filter(citation => citation.buildingId === buildingId);
      return { buildingId, buildingName: scoped[0]?.buildingName ?? buildingNames?.get(buildingId) ?? null,
        clauses: topics.map(topic => ({ topic, ...brochureCell(topic, scoped) })) };
    }),
  };
}

export function modelBrochureCitations(citations: readonly KnowledgeCitation[]): KnowledgeCitation[] {
  return citations.flatMap(citation => {
    const passages = citation.passages.filter(passage => passage.modelAllowed);
    return passages.length ? [{ ...citation, passages }] : [];
  });
}

export async function resolveBrochureBuildingNames(
  context: BusinessQueryContext,
  input: ToolInput,
  citations: readonly KnowledgeCitation[],
): Promise<ReadonlyMap<string, string>> {
  const { buildingIds } = toolSchemas.compare_brochure_clauses.parse(input);
  const missingIds = buildingIds.map(id => id.toLowerCase())
    .filter(id => !citations.some(citation => citation.buildingId === id && citation.buildingName));
  if (!missingIds.length) return new Map();
  try {
    const { result } = await queryMarket(context, {
      operation: 'list',
      period: null,
      fields: [],
      scope: { inventory: 'tracked', buildingIds: missingIds },
    }, missingIds.length);
    const names = new Map<string, string>();
    for (const row of result.table.rows) {
      if (row.cells.name?.kind === 'text' && row.cells.name.value.trim()) {
        names.set(row.entityId.toLowerCase(), row.cells.name.value.trim());
      }
    }
    return names;
  } catch {
    context.request.signal.throwIfAborted();
    return new Map();
  }
}

export function formatBrochureSourceLocator(source: Pick<BrochureClauseSource, 'locator' | 'pageNumber' | 'sectionLabel' | 'lineStart' | 'lineEnd'>) {
  const position = [
    source.pageNumber && `第 ${source.pageNumber} 页`,
    source.sectionLabel,
    source.lineStart && (source.lineEnd && source.lineEnd !== source.lineStart
      ? `第 ${source.lineStart}–${source.lineEnd} 行` : `第 ${source.lineStart} 行`),
  ].filter((value): value is string => typeof value === 'string' && value.length > 0 && !source.locator?.includes(value));
  return [...new Set([source.locator, ...position].filter((value): value is string => Boolean(value)))].join(' · ');
}

export function canExportBrochureMatrix(
  liveEvidence: readonly Evidence[],
  citations: readonly KnowledgeCitation[],
  hasExportGrant: boolean,
  unavailableCount = 0,
) {
  const chunks = liveEvidence.filter(item => item.sourceType !== 'compare_brochure_clauses');
  return hasExportGrant && citations.length > 0 && unavailableCount === 0 && chunks.length > 0
    && chunks.every(item => item.accessPolicy.classification !== 'restricted');
}

export function brochureMatrixToQueryResult(
  input: ToolInput,
  matrix: BrochureMatrix,
  citations: readonly KnowledgeCitation[],
  evidence: readonly Evidence[],
): QueryResult {
  const citationByDoc = new Map(citations.map(citation => [citation.documentId, citation]));
  const sources: SourceRef[] = [];
  const seenSource = new Set<string>();
  const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');

  const columns = [
    { key: 'name', label: '楼宇', unit: null },
    ...matrix.topics.map(({ id, label }) => ({ key: id, label, unit: null })),
  ];

  const rows = matrix.buildings.map(building => {
    const buildingSourceIds: string[] = [];
    const cells: Record<string, ResultCell> = {};
    for (const clause of building.clauses) {
      if (clause.status === 'undisclosed' || !clause.summary) {
        cells[clause.topic] = { kind: 'unknown', state: 'missing', reason: 'brochure_clause_undisclosed', sourceIds: [] };
        continue;
      }
      const clauseSourceIds: string[] = [];
      const sourceLabels: string[] = [];
      for (const source of clause.sources) {
        const citation = citationByDoc.get(source.documentId);
        const version = citation?.sourceSha256 ?? 'unknown';
        const location = formatBrochureSourceLocator(source);
        const sourceId = digest(['brochure_matrix', building.buildingId, clause.topic, source.documentId, source.chunkId, version]);
        clauseSourceIds.push(sourceId);
        buildingSourceIds.push(sourceId);
        sourceLabels.push([source.title, location].filter(Boolean).join(' · '));
        if (!seenSource.has(sourceId)) {
          seenSource.add(sourceId);
          sources.push({
            id: sourceId,
            table: 'building_sales_materials',
            recordId: source.documentId,
            field: clause.topic,
            entityId: building.buildingId,
            recordVersion: version,
            rawValue: source.excerpt,
            unit: 'text',
            period: null,
            recordedAt: null,
            businessAsOf: null,
            original: {
              documentId: source.title,
              version,
              ...(location && { location }),
              ...(source.pageNumber && { page: source.pageNumber }),
            },
            verification: 'unreviewed',
          });
        }
      }
      const prefix = clause.status === 'conflict' ? '【版本冲突·待核】' : '';
      const attribution = sourceLabels.length ? `（${[...new Set(sourceLabels)].join('；')}）` : '';
      cells[clause.topic] = { kind: 'text', value: `${prefix}${clause.summary}${attribution}`, sourceIds: clauseSourceIds };
    }
    cells.name = {
      kind: 'text',
      value: building.buildingName || building.buildingId,
      sourceIds: [...new Set(buildingSourceIds)],
    };
    return { entityId: building.buildingId, cells };
  });

  const hasConflict = matrix.buildings.some(building => building.clauses.some(clause => clause.status === 'conflict'));
  const hasUndisclosed = matrix.buildings.some(building => building.clauses.some(clause => clause.status === 'undisclosed'));
  const permissionRevision = evidence[0]?.accessPolicy.permissionRevision ?? '';
  const dataVersion = digest([matrix, evidence.map(item => item.digest)]);

  return {
    resultId: randomUUID(),
    snapshotId: randomUUID(),
    createdAt: new Date().toISOString(),
    dataVersion,
    scopeFingerprint: digest(['compare_brochure_clauses', permissionRevision, input]),
    registryVersion: 'colliers-ai-brochure-matrix/1',
    operation: 'list',
    analysis: null,
    parameters: {
      businessTool: 'compare_brochure_clauses',
      buildingIds: matrix.buildings.map(building => building.buildingId),
      topics: matrix.topics.map(topic => topic.id),
    },
    table: { id: 'compare_brochure_clauses', columns, rows },
    sources,
    limitations: [
      '条款对比基于当前已获权且已完成检索索引的楼书与项目原件自动提取，签前请以最新原件及业主书面确认为准。',
      ...(hasConflict ? ['标注“版本冲突·待核”的条目在不同原件中存在差异表述，请核对版本日期并向业主确认。'] : []),
      ...(hasUndisclosed ? ['留空或标示未记录的条目表示当前获权资料中未查到明确披露，不代表项目无该项配置或免费。'] : []),
    ],
  };
}
