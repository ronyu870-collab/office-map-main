import 'server-only';
import { createHash } from 'node:crypto';
import type { Evidence } from '@/src/lib/business-core';
import type { QueryResultView } from '@/src/lib/shared-intelligence/delivery/query-results/presentation';
import type { BrochureClauseSource, BrochureMatrix } from './tools/brochureClauses';
import type { KnowledgeCitation } from './tools/knowledge';
import { toolSchemas, type BrochureTopic, type ToolInput } from './tools/schemas';

// Frozen colliers-ai-brochure-matrix/1 rules from 2e57614f. The original parser,
// locator and matrix serialization participate in old Pitch handoff fingerprints.
const brochureTopics = {
  hvac: { label: '空调与加时费',
    fields: { overtime: /加[班时开]|延[时长]|起计|起订|周[六日末]|节假日|overtime|after.hours/i, system: /空调|冷气|vr[vf]|多联机|风机盘管|hvac/i } },
  height: { label: '净高与层高',
    fields: { clear: /净高|吊顶.{0,3}高度|ceiling height/i, storey: /层高|floor.to.floor/i, floor: /架空地板|网络地板|raised floor/i } },
  management: { label: '物业费与服务',
    fields: { inclusion: /(?:含|包|包括|另计|另收).{0,8}(?:空调|冷气)|(?:空调|冷气).{0,8}(?:另计|另收)|included/i,
      energy: /能耗|能源费|水电分摊/, cleaning: /保洁|清洁/, fee: /物业[管理服务收费]*费|(?<![施工装修])管理费|management fee/i } },
  delivery: { label: '交付标准',
    fields: { finish: /交付|交房|毛坯|(?:精|带)装|遗留装修|原有装修|裸顶|handover|bare shell|existing fit.out/i,
      ceiling: /吊顶|照明|灯具/, floor: /架空地板|网络地板|raised floor/i } },
  parking: { label: '车位与收费',
    fields: { ratio: /配比|车位比例|parking ratio/i, monthly: /月租|包月|monthly/i, hourly: /临停|时租|临时停车|hourly/i,
      reserved: /固定车位|专属车位|reserved parking/i, count: /停车|车位|parking/i } },
  power: { label: '供电与备用电源',
    fields: { feed: /供电|双回路|单回路|双路|单路|dual feed/i, capacity: /容量|增容|扩容|负荷|capacity/i,
      generator: /发电机|generator/i, ups: /不间断电源|\bups\b/i } },
  fitout: { label: '装修期与费用',
    fields: { period: /装修期|装修工期|施工期|fit.out period/i, rentFree: /免租|rent.free/i,
      deposit: /押金|保证金|deposit/i, fee: /施工管理费|装修管理费/, waste: /清运|垃圾费/ } },
  security: { label: '安防与门禁',
    fields: { access: /门禁|闸机|人脸|刷脸|访客|access control/i, guard: /安[防保]|保安|监控|cctv/i } },
  elevator: { label: '电梯配置',
    fields: { speed: /梯速|(?:电梯|客梯|货梯).{0,5}速度|lift speed/i, zoning: /分区|高低区|高区梯|低区梯/,
      count: /客梯|货梯|电梯|lift/i } },
} satisfies Record<BrochureTopic, { label: string; fields: Record<string, RegExp> }>;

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

function brochureCell(topic: BrochureTopic, citations: readonly KnowledgeCitation[]) {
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

function buildBrochureMatrix(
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

function formatBrochureSourceLocator(source: Pick<BrochureClauseSource, 'locator' | 'pageNumber' | 'sectionLabel' | 'lineStart' | 'lineEnd'>) {
  const position = [
    source.pageNumber && `第 ${source.pageNumber} 页`,
    source.sectionLabel,
    source.lineStart && (source.lineEnd && source.lineEnd !== source.lineStart
      ? `第 ${source.lineStart}–${source.lineEnd} 行` : `第 ${source.lineStart} 行`),
  ].filter((value): value is string => typeof value === 'string' && value.length > 0 && !source.locator?.includes(value));
  return [...new Set([source.locator, ...position].filter((value): value is string => Boolean(value)))].join(' · ');
}

/** Fingerprint input only, rebuilt from currently authorized citations and evidence. */
export function legacyBrochureHandoff(
  input: ToolInput,
  citations: readonly KnowledgeCitation[],
  evidence: readonly Evidence[],
  buildingNames: ReadonlyMap<string, string>,
): Pick<QueryResultView, 'table' | 'dataVersion'> {
  const matrix = buildBrochureMatrix(input, citations, buildingNames);
  const columns = [
    { key: 'name', label: '楼宇', unit: null },
    ...matrix.topics.map(({ id, label }) => ({ key: id, label, unit: null })),
  ];
  const rows = matrix.buildings.map(building => {
    const cells: QueryResultView['table']['rows'][number]['cells'] = {
      name: { kind: 'text', value: building.buildingName || building.buildingId, sourceIds: [] },
    };
    for (const clause of building.clauses) {
      if (clause.status === 'undisclosed') continue;
      const prefix = clause.status === 'conflict' ? '【版本冲突·待核】' : '';
      const labels = clause.sources.map(source =>
        [source.title, formatBrochureSourceLocator(source)].filter(Boolean).join(' · '));
      const attribution = labels.length ? `（${[...new Set(labels)].join('；')}）` : '';
      cells[clause.topic] = { kind: 'text', value: prefix + clause.summary + attribution, sourceIds: [] };
    }
    return { entityId: building.buildingId, cells };
  });
  return {
    table: { id: 'compare_brochure_clauses', columns, rows },
    dataVersion: createHash('sha256').update(JSON.stringify([matrix, evidence.map(item => item.digest)])).digest('hex'),
  };
}
