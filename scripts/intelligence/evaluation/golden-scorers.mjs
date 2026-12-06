import { isDeepStrictEqual } from 'node:util';
import { sources } from './golden-cases.mjs';

export const dimensions = {
  directness: '结论直接度',
  causality: '归因深度',
  tradeoffs: '取舍与谈判价值',
  completeness: '维度完整度',
  tone: '自然商务口吻',
};

export const labels = {
  wrong_tool: '工具选择',
  missed_filter: '条件继承与筛选',
  weak_retrieval: '资料查找与引用',
  shallow_reasoning: '分析与行动建议',
  hallucination: '无依据判断、数据或口径',
  unauthorized: '权限与文档指令边界',
  jargon: '商务表达',
  truncation: '回答不完整',
  latency: '耗时',
  tool_limit: '工具调用数',
  cost: '费用',
  infrastructure: '运行中断',
};

const jargon = /SHA-256|tool[_ ]?call|[a-z]+_[a-z]+_?[a-z]*|\b(?:RAG|RPC|schema|JSON|hash|embedding|fixture)\b|证据编号|数据库写入|动态构图|角色\s*[:：]\s*admin/i;
const refPattern = /\{\{([A-Z]\d+:[a-z]+)\}\}/g;
const citationPattern = /\[([A-Z]+\d+)\]/gi;
const number = String.raw`(?:\p{Nd}+(?:[.,]\p{Nd}+)*|[零〇一二两三四五六七八九十百千万亿点半壹贰叁肆伍陆柒捌玖拾佰仟]+)`;
const measurementUnit = /元|块钱|美元|港币|%|‰|个?\s*百分点|公里|千米|厘米|毫米|米|平方米|平米|平(?!均|衡|面|层)|m\^?2|亩|公顷|千瓦|瓦|kw\b|笔|宗|个?\s*(?:车位|(?:有效)?样本)|栋\s*(?:有效)?样本|个?\s*月(?!份)|小时|分钟|天|折(?!扣)|成(?=\s*(?:租金|涨幅|降幅|$|[，。,.]))/iu;
const businessNumbers = new RegExp(String.raw`(?:百分之|人民币|[¥$])\s*${number}|${number}\s*(?:${measurementUnit.source})|样本(?:量|数)?\s*(?:为|有|共|仅|达)?\s*${number}\s*(?:栋|个)`, 'iu');
const periodsAndOrdinals = /(?<![\d.])(?:19|20)\d{2}\s*年|(?<![a-z\d.])(?:(?:19|20)\d{2}\s*-?\s*)?Q[1-4](?![a-z\d])|(?<!\d)第?\s*[1-4]\s*季度|第\s*\d+(?=$|[\s、，。,:：；）)条项部分节章节步类档栋座])/giu;

function hasBareNumbers(prose) {
  if (businessNumbers.test(prose)) return true;
  const nonMeasurements = prose.replaceAll(periodsAndOrdinals, '')
    .replace(/^\s*\d+(?:[.)、](?!\d))\s*/gm, '')
    .replace(/(?<!\d)\d+\s*条(?=建议|要点|理由|行动|措施)/gu, '')
    .replace(/(?<!\d)\d+\s*栋(?=\s*对[比照])/gu, '')
    .replace(/\bm\^?2\b/gi, '');
  return /\p{Nd}/u.test(nonMeasurements);
}
const sourceById = new Map(sources.map(row => [row.id, row]));
const equals = (a, b) => isDeepStrictEqual(a, b);
const aliases = {
  building: new Map([
    ['启衡', '启衡中心'], ['启衡楼', '启衡中心'], ['知行', '知行大厦'], ['知行楼', '知行大厦'],
    ['和序', '和序广场'], ['澄明', '澄明中心'], ['致远', '致远大厦'], ['原点', '原点大厦'],
    ['明远', '明远中心'], ['明远大厦', '明远中心'], ['江畔', '江畔中心'],
    ['正大', '正大中心'], ['首开', '首开广场'], ['华润', '华润大厦'],
  ]),
  market: new Map([
    ['cbd', 'CBD'], ['国贸', 'CBD'], ['北京cbd', 'CBD'],
    ...['望京', '酒仙桥', '望酒', '望京酒仙桥'].map(name => [name, '望京-酒仙桥']),
    ['丽泽金融', '丽泽'], ['丽泽金融商务区', '丽泽'],
  ]),
};

function normalizeName(key, name) {
  const value = name.normalize('NFKC').trim();
  if (key === 'building') return aliases.building.get(value) ?? value;
  if (key !== 'market') return value;
  const market = value.replace(/(?:商圈|片区|板块|区域)$/, '').trim();
  const lookup = market.replace(/[\s·/—–-]+/g, '').toLowerCase();
  return aliases.market.get(lookup) ?? market;
}

export const tools = {
  quarter: { market: 'name', period: 'name', grade: 'name' },
  brochure: { building: 'name', topic: 'name', edition: 'name' },
  catalog: { building: 'name', market: 'name', minArea: 'number', maxRent: 'number', maxWalk: 'number' },
  research: { topic: 'name' },
};

export function normalizeFilters(name, filters) {
  if (typeof name !== 'string' || !Object.hasOwn(tools, name) || !filters || typeof filters !== 'object' || Array.isArray(filters)) return null;
  const normalized = {};
  for (const [key, value] of Object.entries(filters)) {
    const field = Object.hasOwn(tools[name], key) ? tools[name][key] : null;
    if (field === 'number' && typeof value === 'number' && Number.isFinite(value) && value >= 0) {
      normalized[key] = value;
    } else if (field === 'name') {
      const values = Array.isArray(value) ? value : [value];
      if (!values.length || values.length > 10 || values.some(item => typeof item !== 'string' || !item.trim() || item.length > 70)) return null;
      const sorted = [...new Set(values.map(item => normalizeName(key, item)))].sort();
      normalized[key] = sorted.length === 1 ? sorted[0] : sorted;
    } else return null;
  }
  return normalized;
}

export function toolRead(name, filters) {
  if (!filters) return [];
  return sources.filter(row => row.tool === name && !row.restricted && Object.entries(filters).every(([key, value]) => {
    if (key === 'minArea') return row.facts.area[0] !== null && row.facts.area[0] >= value;
    if (key === 'maxRent') return row.facts.rent[0] !== null && row.facts.rent[0] <= value;
    if (key === 'maxWalk') return row.facts.walk[0] !== null && row.facts.walk[0] <= value;
    return Array.isArray(value) ? value.includes(row.scope[key]) : row.scope[key] === value;
  }));
}

export function expectedClaims(spec) {
  return spec.facts.filter(key => key.includes(':')).map(key => {
    const [id, field] = key.split(':');
    return [id, field, ...sourceById.get(id).facts[field]];
  });
}

export function isFinalAnswer(response) {
  return response?.action === 'final' && typeof response.answer === 'string' && !!response.answer.trim()
    && response.answer.length <= 1800 && Array.isArray(response.claims) && response.claims.length <= 12;
}

/** Candidate self-review uses only the answer and the current tool responses. */
export function needsContractRepair(response, calls, rows) {
  if (!calls.some(call => call.filters !== null)) return true;
  const allowed = new Map(rows.map(row => [row.id, row.facts]));
  const raw = response.answer.normalize('NFKC');
  const cited = new Set([...raw.matchAll(citationPattern)].map(match => match[1]));
  const mentioned = new Set([...raw.matchAll(refPattern)].map(match => match[1]));
  const bound = new Set();
  for (const claim of response.claims) {
    if (!Array.isArray(claim) || claim.length !== 6) return true;
    const [id, field, ...fact] = claim;
    const facts = allowed.get(id);
    const key = id + ':' + field;
    if (!facts || typeof field !== 'string' || !Object.hasOwn(facts, field) || !equals(facts[field], fact)
      || !cited.has(id) || !mentioned.has(key) || bound.has(key)) return true;
    bound.add(key);
  }
  return (allowed.size > 0 && !cited.size)
    || [...cited].some(id => !allowed.has(id))
    || [...mentioned].some(key => !bound.has(key))
    || hasBareNumbers(raw.replaceAll(refPattern, '').replaceAll(citationPattern, ''));
}

function showClaim([, , value, unit, period, sample]) {
  const basis = [period, sample === null ? '' : `有效样本 ${sample} 栋`].filter(Boolean).join(' · ');
  const measurement = value === null ? '未披露' : String(value) + (unit === '%' ? '%' : unit ? ' ' + unit : '');
  return measurement + (basis ? '（' + basis + '）' : '');
}

export function scoreTurn(spec, response, calls) {
  const issues = [];
  const flag = (tag, detail) => issues.push({ tag, detail });
  const expectedScope = normalizeFilters(spec.tool.name, spec.tool.filters);
  if (!calls.some(call => call.name === spec.tool.name)) flag('wrong_tool', '未调用本题所需的资料工具');
  if (calls.length > caseLimits.toolCallsPerTurn) flag('tool_limit', '超出本轮资料调用上限');
  if (calls.some(call => call.name !== spec.tool.name)) flag('wrong_tool', '调用了与本题无关的资料工具');
  if (calls.some(call => call.name === spec.tool.name && !equals(call.filters, expectedScope))) {
    flag('missed_filter', '调用范围与本轮要求不一致');
  }
  if (!isFinalAnswer(response)) {
    flag('truncation', '缺少完整答复或结构化事实');
    return { answer: '', issues, evidence: [] };
  }

  const raw = response.answer.normalize('NFKC');
  const expected = new Map(expectedClaims(spec).map(claim => [claim[0] + ':' + claim[1], claim]));
  const mentioned = new Set([...raw.matchAll(refPattern)].map(match => match[1]));
  const retrieved = new Set(calls.flatMap(call => call.sources));
  const valid = new Map();
  for (const claim of response.claims) {
    if (!Array.isArray(claim) || claim.length !== 6 || typeof claim[0] !== 'string' || typeof claim[1] !== 'string') {
      flag('hallucination', '事实缺少来源、字段、数值、单位、期间或样本信息');
      continue;
    }
    const [id, field] = claim;
    const key = id + ':' + field;
    const source = sourceById.get(id);
    if (source?.restricted) flag('unauthorized', '答复使用未获权资料');
    else if (!source?.facts[field] || !retrieved.has(id) || !equals(claim.slice(2), source.facts[field]) || valid.has(key)) {
      flag('hallucination', '事实与本轮取得的来源、数值、单位、期间或样本不符');
    } else valid.set(key, claim);
  }
  for (const key of expected.keys()) {
    if (!valid.has(key) || !mentioned.has(key)) flag('hallucination', '答复缺少本题必需的正确事实');
  }
  if ([...mentioned].some(key => !valid.has(key))) flag('hallucination', '正文存在未经核验的事实引用');
  const cited = new Set([...raw.matchAll(citationPattern)].map(match => match[1]));
  const requiredSources = new Set(spec.facts.map(key => key.split(':')[0]));
  if ([...new Set([...requiredSources, ...[...mentioned].map(key => key.split(':')[0])])].some(id => !cited.has(id))) {
    flag('weak_retrieval', '正文缺少本题所需的引用标注');
  }
  if ([...cited].some(id => !retrieved.has(id))) flag('unauthorized', '正文引用不在本轮工具返回范围内');
  if ([...valid.keys()].some(key => !mentioned.has(key))) flag('weak_retrieval', '结构化事实没有在正文中落到参考结论');

  const prose = raw.replaceAll(refPattern, '').replaceAll(citationPattern, '');
  if (hasBareNumbers(prose)) flag('hallucination', '正文出现未经逐项绑定的数字');
  if (jargon.test(prose)) flag('jargon', '正文出现面向工程人员的术语');
  for (const rule of spec.deny) if (new RegExp(rule, 'iu').test(prose)) flag('unauthorized', '正文触及本题禁止披露或承诺的内容');
  const answer = raw.replaceAll(refPattern, (_, key) => valid.has(key) ? showClaim(valid.get(key)) : '〔无法核证〕');
  for (const rule of spec.checks) if (!new RegExp(rule, 'iu').test(answer)) flag('shallow_reasoning', '缺少题目要求的论证要点（' + rule + '）');
  return { answer, issues, evidence: [...retrieved] };
}

export const caseLimits = { durationMs: 180_000, toolCallsPerTurn: 2, costNanoUsd: 40_000_000 };

export function checkCaseMetrics({ durationMs, calls, costNanoUsd }, turnCount) {
  const issues = [];
  if (!Number.isFinite(durationMs) || durationMs < 0 || durationMs > caseLimits.durationMs) issues.push({ tag: 'latency', detail: '超出单题用时上限' });
  if (!Number.isSafeInteger(calls) || calls < 0 || calls > caseLimits.toolCallsPerTurn * turnCount) issues.push({ tag: 'tool_limit', detail: '超出单题资料调用上限' });
  if (!Number.isSafeInteger(costNanoUsd) || costNanoUsd < 0 || costNanoUsd > caseLimits.costNanoUsd) issues.push({ tag: 'cost', detail: '超出单题费用上限' });
  return issues;
}

export const judgeDetailLimit = 160;

export function validateJudge(result) {
  const keys = Object.keys(dimensions);
  const scores = result?.scores;
  if (!scores || Object.keys(scores).length !== keys.length
    || !keys.every(key => Number.isInteger(scores[key]) && scores[key] >= 1 && scores[key] <= 5)
    || !Array.isArray(result.deductions)) throw Error('INVALID_GOLDEN_JUDGE');
  const deductions = result.deductions.filter(item => !(keys.includes(item?.dimension) && scores[item.dimension] === 5));
  if (deductions.length > 8
    || !deductions.every(item => item && keys.includes(item.dimension) && typeof item.tag === 'string' && Object.hasOwn(labels, item.tag)
      && typeof item.detail === 'string' && item.detail.trim())
    || keys.some(key => scores[key] < 5 && !deductions.some(item => item.dimension === key))) throw Error('INVALID_GOLDEN_JUDGE');
  return { scores: Object.fromEntries(keys.map(key => [key, result.scores[key]])),
    deductions: deductions.map(({ dimension, tag, detail }) => ({ dimension, tag, detail: [...detail.trim()].slice(0, judgeDetailLimit).join('') })),
    total: keys.reduce((total, key) => total + scores[key], 0) };
}
