import 'server-only';
import { emergencyPaused } from '@/src/lib/permissions/server';
import { redactSubmittedCredentials } from '../operations/query-audit/auditCrypto';
import {
  EMBEDDING_DIMENSION, embeddingInputSchema, embeddingModelSchema, embeddingResponseSchema, embeddingVectorSchema,
  type EmbeddingInput, type EmbeddingProvider,
} from './types';

function normalizeVector(values: readonly number[]): number[] {
  const norm = Math.hypot(...values);
  if (!Number.isFinite(norm) || norm === 0) throw new Error('KNOWLEDGE_INVALID_EMBEDDING');
  return validateEmbeddingVector(values.map(value => value / norm));
}

export function validateEmbeddingVector(values: unknown): number[] {
  const parsed = embeddingVectorSchema.safeParse(values);
  if (!parsed.success) throw new Error('KNOWLEDGE_INVALID_EMBEDDING');
  return parsed.data;
}

export function assertKnowledgeTextSafe(text: string) {
  if (redactSubmittedCredentials(text).redacted
    || /(?:-----BEGIN [A-Z ]*PRIVATE KEY|\b(?:sk-|sb_secret_|eyJ)[A-Za-z0-9_-]{12,}|(?:access[_ -]?token|service[_ -]?role[_ -]?key)\s*[:=]\s*\S+)/i.test(text)) {
    throw new Error('KNOWLEDGE_SENSITIVE_CONTENT');
  }
}

type BgeM3Options = Readonly<{
  baseUrl: string;
  modelId?: string;
  apiKey?: string;
  timeoutMs?: number;
  // Configured BGE may process ordinary business text, never confidential material.
  endpointTrust?: 'external' | 'configured' | 'compliant-internal';
  fetcher?: typeof fetch;
}>;

export function permitsRemoteEmbedding({ classification, externalModel }: Pick<EmbeddingInput, 'classification' | 'externalModel'>) {
  return externalModel !== 'prohibited' && (classification === 'public' || classification === 'internal');
}

export function createBgeM3EmbeddingProvider(options: BgeM3Options): EmbeddingProvider {
  const { endpointTrust = 'external', timeoutMs = 10_000, apiKey, fetcher = fetch } = options;
  const modelId = embeddingModelSchema.parse(options.modelId ?? 'BAAI/bge-m3');
  const endpoint = new URL(options.baseUrl);
  if (endpoint.protocol !== 'https:' || endpoint.username || endpoint.password || endpoint.search || endpoint.hash
    || !Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 60_000) {
    throw new Error('KNOWLEDGE_EMBEDDING_CONFIGURATION');
  }
  endpoint.pathname = endpoint.pathname.replace(/\/+$/, '') + '/embeddings';

  return {
    execution: 'remote',
    modelId,
    async embed({ signal, ...request }: EmbeddingInput) {
      const { texts, ...policy } = embeddingInputSchema.parse(request);
      signal?.throwIfAborted();
      if (!permitsRemoteEmbedding(policy) || (policy.classification === 'internal' && endpointTrust === 'external')) {
        throw new Error('KNOWLEDGE_EMBEDDING_DISCLOSURE_DENIED');
      }
      for (const text of texts) assertKnowledgeTextSafe(text);
      const timeout = AbortSignal.timeout(timeoutMs);
      const admission = signal ? AbortSignal.any([signal, timeout]) : timeout;
      if (emergencyPaused()) throw new Error('KNOWLEDGE_EMBEDDING_DISCLOSURE_DENIED');
      try {
        const response = await fetcher(endpoint, {
          method: 'POST', redirect: 'error', cache: 'no-store', signal: admission,
          headers: { 'Content-Type': 'application/json', ...(apiKey ? { Authorization: 'Bearer ' + apiKey } : {}) },
          body: JSON.stringify({ model: modelId, input: texts, encoding_format: 'float' }),
        });
        if (!response.ok) throw new Error('KNOWLEDGE_EMBEDDING_UNAVAILABLE');
        const raw: unknown = await response.json();
        admission.throwIfAborted();
        const parsed = embeddingResponseSchema.safeParse(raw);
        if (!parsed.success || parsed.data.data.length !== texts.length) throw new Error('KNOWLEDGE_INVALID_EMBEDDING');
        const ordered = [...parsed.data.data].sort((a, b) => a.index - b.index);
        return ordered.map(({ index, embedding }, position) => {
          if (index !== position) throw new Error('KNOWLEDGE_INVALID_EMBEDDING');
          return normalizeVector(embedding);
        });
      } catch (error) {
        signal?.throwIfAborted();
        if (timeout.aborted) throw new Error('KNOWLEDGE_EMBEDDING_TIMEOUT');
        if (error instanceof Error && error.message === 'KNOWLEDGE_INVALID_EMBEDDING') throw error;
        throw new Error('KNOWLEDGE_EMBEDDING_UNAVAILABLE');
      }
    },
  };
}

const synonyms = [
  ['airport express', '大兴机场线', '大兴机场快轨', '机场快线', '机场专线', '机场轨道快线'],
  ['net absorption', '净吸纳量', '净去化', '净吸纳', '净新增租用面积'],
  ['new supply', '新增供应', '新增入市', '新入市面积', '新增交付'],
  ['headquarters', '总部经济', '总部集聚', '跨国总部', '总部选址'],
  ['net effective rent', '净有效租金', '净租金', 'ner'],
  ['property management fee', '物业管理费', '物业费', '管理费', '物业收费', '物业管理服务费', '物业服务费'],
  ['air conditioning included', '物业费含空调', '物业费包含空调', '物业管理费包含空调', '是否含空调', '含不含空调', '包不包空调', '是否包含空调', '含空调费'],
  ['energy charge', '能耗费', '能耗', '公共能耗', '能耗分摊', '水电分摊', '能源费'],
  ['cleaning service', '保洁', '清洁服务', '公共区域清洁', '公区清洁'],
  ['deposit', '租赁押金', '押金', '保证金', 'security deposit'],
  ['payment terms', '付款方式', '支付方式', '租金支付', 'payment method'],
  ['rent-free period', '免租期', 'rent free period', '免租', '免租天数', '租金优惠期', '免付租金', '不交房租', '租金减免'],
  ['fit-out period', '装修期', '装修免租期', '装修工期', '施工期', '装修期限', '装修给多久', 'fit out period'],
  ['fit-out deposit', '装修押金', '施工押金', '装修保证金', '施工保证金'],
  ['fit-out management fee', '施工管理费', '装修管理费', '装修服务费'],
  ['waste removal fee', '清运费', '垃圾清运', '装修垃圾费', '垃圾清运费'],
  ['asking rent', '租金报价', '报价', '叫价', 'quoted rent'],
  ['ceiling height', '吊顶净高', '净高', '吊顶高度', '室内净高', '吊顶下净高', '吊顶下高度', '天花下净高', '到吊顶多高', 'clear ceiling height'],
  ['floor-to-floor height', '层高', '结构层高', 'floor to floor height'],
  ['raised floor', '架空地板', '网络地板', '架高地台', '架空地台', '高架地板', 'access floor'],
  ['floor loading', '楼板承重', '承重', '楼面承重', '承载力', 'floor load capacity'],
  ['air conditioning', '中央空调', 'central air', 'hvac', '空调', '冷气', 'air-conditioning'],
  ['variable refrigerant volume', 'VRV空调', 'vrv', 'vrf', '多联机', '变制冷剂流量'],
  ['fan coil', '风机盘管', '风盘', 'fcu', 'fan coil unit'],
  ['variable air volume', 'VAV空调', 'vav', '变风量空调'],
  ['cooling water', '冷却水', '冷却水系统', 'condenser water'],
  ['overtime air conditioning', '空调加班费', '加班空调', '空调加时费', '空调延时费', '延时空调', '夜间空调', '周末加班空调', '周末空调', '加开空调', '空调延长服务', '非工作时段空调', 'after-hours air conditioning', 'overtime hvac'],
  ['minimum hvac hours', '起计小时', '最低起订', '最低计费时长', '最短开机', '几小时起', '小时起计', '最低起开'],
  ['hvac billing zone', '按区计费', '按层计费', '按区按层', '按区域收费', '按整层', '分区计费', '每层每小时', '每区每小时'],
  ['fresh air', '新风系统', '新风', 'fresh air supply', 'outdoor air'],
  ['pm2.5', 'PM2.5过滤', 'pm 2.5', '细颗粒物过滤'],
  ['elevator', '电梯', 'lift', '垂直交通'],
  ['passenger elevator', '客梯', '乘客电梯', '载客电梯', '乘客梯', 'passenger lift'],
  ['freight elevator', '货梯', '货运电梯', 'freight lift', 'service lift'],
  ['fire elevator', '消防梯', '消防电梯', 'fireman lift'],
  ['elevator speed', '电梯速度', '梯速', 'lift speed'],
  ['elevator zoning', '电梯分区', '高低区', '高低区电梯', '高区梯', '低区梯', '分区电梯'],
  ['access control', '门禁', '人脸门禁', '刷脸进楼', '人脸识别', '闸机', '访客登记'],
  ['building security', '安防', '安保', '保安', '监控系统', '视频监控', 'cctv'],
  ['elevator ratio', '电梯配比', '客梯配比', 'lift ratio'],
  ['power supply', '供电系统', '供电', '电力供应'],
  ['power distribution', '配电系统', '配电', '配电设施'],
  ['dual power supply', '双回路供电', '双回路', '双路供电', 'dual feed'],
  ['backup power', '备用电源', '应急电源', 'emergency power'],
  ['generator', '备用发电机', '发电机', '柴油发电机'],
  ['power capacity', '电力容量', '用电容量', '供电容量', '配电容量', '电力负荷', 'electrical capacity'],
  ['power capacity upgrade', '电力增容', '增容', '用电扩容', '配电增容', '加电容量'],
  ['uninterruptible power supply', '不间断电源', 'ups', 'UPS电源'],
  ['telecommunications', '通信设施', '通信', '通讯', '电信配套', 'telecom'],
  ['fiber optic', '光纤接入', '光纤', 'fibre optic'],
  ['dining', '餐饮配套', '餐饮', '午餐', '吃饭'],
  ['canteen', '员工食堂', '食堂', '员工餐厅', 'cafeteria'],
  ['coffee', '咖啡店', '咖啡', '咖啡馆', 'cafe'],
  ['amenities', '商业配套', '生活配套', '配套商业'],
  ['gym', '健身房', '健身中心', 'fitness centre', 'fitness center'],
  ['meeting room', '会议室', '会议空间', 'conference room'],
  ['metro', '轨道交通', '地铁', '地铁站', 'subway'],
  ['shuttle', '接驳班车', '班车', '接驳车', 'shuttle bus'],
  ['commute', '通勤条件', '通勤', '上下班', 'commuting'],
  ['parking spaces', '停车位', 'car parking', 'parking', '泊车位', '车位'],
  ['parking fee', '停车费', '车位费', '停车收费', 'parking charge'],
  ['monthly parking', '月租车位', '车位月租', '包月停车', '车位包月', '停车月租', 'monthly parking space'],
  ['parking ratio', '车位配比', '停车配比', '车位比例', '多少平配一个车位'],
  ['hourly parking', '临停', '时租', '临时停车', '临停收费', '临停价格', '按小时停车'],
  ['reserved parking', '固定车位', '专属车位', '专用车位', '预留车位'],
  ['certification', '楼宇认证', '认证', '建筑认证'],
  ['leed', 'LEED认证', 'leed certification'],
  ['well', 'WELL认证', 'well certification'],
  ['green building', '绿色建筑', '绿建', '绿建认证', '绿色建筑认证'],
  ['delivery standard', '交付标准', '交房标准', '交付条件', '交付状态', 'handover standard'],
  ['existing fit-out', '遗留装修', '原有装修', '利旧装修', 'existing fit out'],
  ['as-is delivery', '现状交付', '原状交付', '按现状交付', '原样交房', '按现状接收', 'as-is handover'],
  ['fit-out', '带装修', 'fitted', '精装修', '精装', 'fit out'],
  ['bare shell', '毛坯交付', '毛坯', 'shell and core'],
  ['ceiling and white walls', '吊顶白墙', '白墙吊顶', '白墙加吊顶'],
  ['ceiling and lighting', '吊顶照明', '吊顶及照明', '吊顶灯具', '带灯带吊顶', '吊顶和灯具'],
  ['floor plate', '标准层面积', 'floorplate', '标准层', '单层面积'],
  ['vacancy rate', '空置率', '空置比例', '空置水平', '空置占比'],
  ['office leasing', '写字楼租赁', '办公租赁'],
] as const;
const aliases = new Map(synonyms.flatMap(([concept, label, ...forms]) =>
  [concept, label, ...forms].map(form => [form.toLowerCase(), { concept, label }] as const)));
const aliasPattern = new RegExp([...aliases.keys()].sort((a, b) => b.length - a.length).map(form => {
  const escaped = form.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return (/^[a-z0-9]/.test(form) ? '\\b' : '') + escaped + (/[a-z0-9]$/.test(form) ? '\\b' : '');
}).join('|'), 'gu');

const relatedConcepts = [
  ['air conditioning', 'overtime air conditioning', 'variable refrigerant volume', 'fan coil', 'minimum hvac hours', 'hvac billing zone'],
  ['ceiling height', 'floor-to-floor height', 'raised floor'],
  ['property management fee', 'air conditioning included', 'energy charge', 'cleaning service'],
  ['delivery standard', 'existing fit-out', 'as-is delivery', 'fit-out', 'bare shell', 'ceiling and white walls', 'ceiling and lighting', 'raised floor'],
  ['parking spaces', 'parking fee', 'monthly parking', 'parking ratio', 'hourly parking', 'reserved parking'],
  ['power supply', 'power distribution', 'dual power supply', 'power capacity', 'power capacity upgrade', 'backup power', 'generator', 'uninterruptible power supply'],
  ['fit-out period', 'rent-free period', 'fit-out deposit', 'deposit', 'fit-out management fee', 'waste removal fee'],
  ['elevator', 'elevator speed', 'elevator zoning'],
  ['building security', 'access control'],
];

function queryText(text: string) {
  const normalized = text.normalize('NFKC').toLowerCase();
  return /空调|冷气|暖气/.test(normalized) && /周[六日末]|节假日|下班|晚上|非工作/.test(normalized)
    ? normalized + ' 空调加班费' : normalized;
}

/** Canonical search terms for the concepts present in the query. */
export function expandKnowledgeConcepts(query: string): readonly string[] {
  const labels = Array.from(queryText(query).matchAll(aliasPattern), ([form]) => aliases.get(form)!.label);
  return Object.freeze([...new Set(labels)]);
}

function localVector(text: string): number[] {
  const vector = Array<number>(EMBEDDING_DIMENSION).fill(0);
  const add = (feature: string, weight: number) => {
    let hash = 2166136261;
    for (const character of feature) hash = Math.imul(hash ^ character.codePointAt(0)!, 16777619);
    vector[(hash >>> 0) % EMBEDDING_DIMENSION] += weight * (hash & 0x10000 ? -1 : 1);
  };
  const concepts = new Set<string>();
  const canonical = queryText(text).replace(aliasPattern, form => {
    const { concept } = aliases.get(form)!;
    concepts.add(concept);
    return ' ';
  });
  for (const concept of concepts) add('concept:' + concept, 6);
  for (const line of text.split('\n')) {
    if (!line.includes('|')) continue;
    const field = line.replace(/^\s*\|/, '').split('|')[0];
    for (const [form] of queryText(field).matchAll(aliasPattern)) add('concept:' + aliases.get(form)!.concept, 2);
  }
  for (const group of relatedConcepts) {
    if (group.some(concept => concepts.has(concept))) add('topic:' + group[0], 2.5);
  }
  const words = canonical.match(/[\p{L}\p{N}]+/gu) ?? [];
  for (const word of words) {
    const chars = Array.from(word);
    if (chars.length === 1 || !/\p{Script=Han}/u.test(word)) add('word:' + word, 1);
    for (const size of [2, 3, 4]) {
      for (let i = 0; i + size <= chars.length; i++) add(chars.slice(i, i + size).join(''), size === 4 ? 0.5 : 1);
    }
  }
  if (!words.length) add('literal:' + canonical, 1);
  return normalizeVector(vector);
}

/** Local retrieval when BGE-M3 is unavailable by configuration. */
export function createDeterministicLocalEmbeddingProvider(): EmbeddingProvider {
  return {
    execution: 'local',
    // The model ID keeps different generations of local feature vectors in separate indexes.
    modelId: 'local-deterministic-1024-v4',
    async embed({ signal, ...request }) {
      const { texts } = embeddingInputSchema.parse(request);
      signal?.throwIfAborted();
      return texts.map(localVector);
    },
  };
}

export function configuredKnowledgeEmbeddingProvider() {
  const baseUrl = process.env.KNOWLEDGE_EMBEDDING_API_URL?.trim();
  return baseUrl ? createBgeM3EmbeddingProvider({ baseUrl, apiKey: process.env.KNOWLEDGE_EMBEDDING_API_KEY, endpointTrust: 'configured' })
    : createDeterministicLocalEmbeddingProvider();
}
