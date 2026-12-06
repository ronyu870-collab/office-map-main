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
const citationGroup = /\[[A-Z]+\d+\](?:\s*[,，、/]?\s*\[[A-Z]+\d+\])*/gi;
const bareSourceId = /(?<![a-z\d_+−-])[a-z]+\d+(?![a-z\d_]|\.\d)/gi;
const digits = String.raw`[+−-]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?`;
const hanDigits = '零〇一二两三四五六七八九十百千万亿点半壹贰叁肆伍陆柒捌玖拾佰仟';
const number = String.raw`(?:${digits}[万亿]?|(?<!平方|立方)[负正]?[${hanDigits}]+)`;
const metricPowerUnit = String.raw`(?:平方|立方)(?:千米|分米|厘米|毫米|米)`;
const rentBasis = String.raw`(?:${metricPowerUnit}|平米|区|小时|钟头|月|天|日|年|车位|度)`;
const basis = String.raw`(?:\s*(?:/|每)\s*${rentBasis})*`;
const unit = String.raw`(?:元|块钱|美元|港币)${basis}|${metricPowerUnit}|平米|平(?!均|衡|面|层)|亩|公顷|个?百分点|%|‰|公里|千米|厘米|毫米|米|千瓦|瓦|kw\b|笔|宗|(?:栋|个)\s*(?:有效)?样本|栋(?!楼宇?名|座)|个?\s*车位|个?\s*月(?:的?\s*物业费)?(?!份)|小时|钟头|分钟|天|个(?=\s*(?:符合|候选|[,().、]|和|及|$))|折(?!扣)|成(?=\s*(?:租金|涨幅|降幅|$|[，。,.]))`;
const numericToken = new RegExp(String.raw`(?<prefix>百分之|千分之)\s*(?<prefixed>${number})|(?<currency>人民币|[¥$])\s*(?<price>${number})(?:\s*(?:元|块钱|美元|港币))?(?<priceBasis>${basis})|(?<amount>${number})\s*(?<unit>${unit})|(?<bare>${digits})`, 'giu');
const periodsAndOrdinals = /(?<![\d.])(?:19|20)\d{2}\s*年|(?<![a-z\d.])(?:(?:19|20)\d{2}\s*-?\s*)?Q[1-4](?![a-z\d])|(?<!\d)第?\s*[1-4]\s*季度|第\s*\d+(?=$|[\s、，。,:：；）)条项部分节章节步类档栋座])/giu;
const hanValue = Object.fromEntries([...['零〇', '一壹', '二两贰', '三叁', '四肆', '五伍', '六陆', '七柒', '八捌', '九玖']]
  .flatMap((chars, n) => [...chars].map(char => [char, n])));
const powers = { 十: 10, 拾: 10, 百: 100, 佰: 100, 千: 1000, 仟: 1000, 万: 10000, 亿: 100000000 };

function quantity(text) {
  const raw = text.replaceAll(',', '').replace('−', '-');
  const arabic = /^([+\-]?\d+(?:\.\d+)?)([万亿]?)$/.exec(raw);
  if (arabic) return Number(arabic[1]) * (powers[arabic[2]] ?? 1);
  if (/^[负正]/.test(raw)) return (raw[0] === '负' ? -1 : 1) * quantity(raw.slice(1));
  if (raw === '半') return 0.5;
  if (/点/.test(raw)) {
    const [whole, fraction, extra] = raw.split('点');
    if (extra !== undefined || !fraction || [...fraction].some(char => !Object.hasOwn(hanValue, char))) return NaN;
    return (whole ? quantity(whole) : 0) + Number('0.' + [...fraction].map(char => hanValue[char]).join(''));
  }
  if (!raw) return NaN;
  if ([...raw].every(char => Object.hasOwn(hanValue, char))) return Number([...raw].map(char => hanValue[char]).join(''));
  let total = 0, section = 0, digit;
  for (const char of raw) {
    if (Object.hasOwn(hanValue, char)) digit = hanValue[char];
    else if (powers[char] >= 10000) {
      section += digit ?? 0;
      total = powers[char] === 100000000 ? (total + section) * powers[char] : total + section * powers[char];
      section = 0;
      digit = undefined;
    } else if (powers[char]) {
      section += (digit ?? 1) * powers[char];
      digit = undefined;
    } else return NaN;
  }
  return total + section + (digit ?? 0);
}

function spellMetricPowers(text) {
  const lengths = { km: '千米', m: '米', dm: '分米', cm: '厘米', mm: '毫米' };
  return text.normalize('NFKC').replace(/(?<![a-z])([kdcm]?m)\s*\^?([23])(?![a-z\d])/gi,
    (_, length, exponent) => (exponent === '2' ? '平方' : '立方') + lengths[length.toLowerCase()]);
}

function matchesClaim(fact, claim) {
  return typeof claim[1] === 'string'
    && spellMetricPowers(fact[1]) === spellMetricPowers(claim[1])
    && equals([fact[0], ...fact.slice(2)], [claim[0], ...claim.slice(2)]);
}

function measurement(value, label) {
  const literal = spellMetricPowers(label).toLowerCase().replace(/\s+/g, '').replace(/平方米|平米|^平$/g, '㎡')
    .replace(/块钱/g, '元').replace(/钟头/g, '小时').replace(/^(?:个)?月(?:的)?/, '月')
    .replace(/^(?:栋|个)(?:有效)?样本$|^栋$/, '样本').replace(/^个(车位|百分点)$/, '$1').replaceAll('每', '/');
  const conversions = {
    公里: ['米', 1000], 千米: ['米', 1000], 厘米: ['米', .01], 毫米: ['米', .001],
    公顷: ['㎡', 10000], 平方千米: ['㎡', 1e6], 平方厘米: ['㎡', 1e-4], 平方毫米: ['㎡', 1e-6], 平方分米: ['㎡', .01],
    立方千米: ['立方米', 1e9], 立方厘米: ['立方米', 1e-6], 立方毫米: ['立方米', 1e-9], 立方分米: ['立方米', .001],
    亩: ['㎡', 2000 / 3], kw: ['千瓦', 1], 瓦: ['千瓦', .001],
    '‰': ['%', .1], 成: ['%', 10], 折: ['折', 1],
  };
  const [key, scale] = Object.hasOwn(conversions, literal) ? conversions[literal] : [literal, 1];
  return { value: value * scale, unit: key };
}

function proseMeasurements(prose, sampleContext = false) {
  const cleaned = spellMetricPowers(prose).replaceAll(periodsAndOrdinals, '')
    .replace(/^\s*\d+(?:[.)、](?!\d))\s*/gm, '')
    .replace(/(?<!\d)\d+\s*条(?=建议|要点|理由|行动|措施)/gu, '')
    .replace(/(?<!\d)\d+\s*栋(?=\s*对[比照])/gu, '')
    .replace(/(?:栋(?=\s*对[比照]))/gu, '')
    .replace(new RegExp(String.raw`(${number})\s*[–—\x7e～至]\s*(${number})\s*(${unit})`, 'giu'), '$1$3、$2$3');
  return [...cleaned.matchAll(numericToken)].flatMap(match => {
    const { prefix, prefixed, currency, price, priceBasis, amount, unit, bare } = match.groups;
    if (amount === '千' && unit === '瓦' && match[0] === '千瓦') return [];
    const before = cleaned.slice(0, match.index);
    const after = cleaned.slice(match.index + match[0].length);
    const label = prefix === '百分之' ? '%' : prefix === '千分之' ? '‰'
      : currency ? (currency === '$' ? '美元' : '元') + priceBasis : unit ?? '';
    const previous = before.match(/((?:每(?:平方米|平米|区|小时|月|天))+)\s*$/u);
    const priorBasis = label === '元' && previous ? '/' + previous[1].split('每').filter(Boolean).join('/') : '';
    const context = before.split(/[，,;；。]/u).at(-1) ?? '';
    const sample = label === '个' && sampleContext || !label && /样本(?:数|量)?\s*(?:仅|为|有|为零)?\s*$/u.test(context);
    const literal = prefixed ?? price ?? amount ?? bare;
    const arithmetic = !label && (/[=≈+−/÷×-]\s*\(?\s*$/u.test(context)
      || /^\s*\)?\s*[=≈+−/÷×-]\s*\(?\s*[+−-]?\d/u.test(after)
      || /^[+−-]/u.test(literal) && /[\d)]\s*$/u.test(context));
    return [{ ...measurement(quantity(literal), sample ? '样本' : label + priorBasis), context, after, arithmetic,
      precision: literal.match(/\.(\d+)$/u)?.[1].length ?? (literal.includes('点') ? literal.split('点')[1].length : 0) }];
  });
}

const sameMeasurement = (a, b) => a.unit === b.unit
  && Math.abs(a.value - b.value) <= Number.EPSILON * 4 * Math.max(1, Math.abs(b.value));
const missingPhrase = /未披露|未提供|未记录|未列[出明]|未(?:核实|核对|确认)|待[核查确认]|无(?:有效|正式|可用|明确)|缺(?:少|失|乏)|没有|不(?:明确|详)|未知|空白|(?:字段|数值)为空/;
const matchesFact = (token, fact) => fact && (sameMeasurement(token, fact)
  || token.unit === '元' && fact.unit.startsWith('元/') && sameMeasurement({ ...token, unit: fact.unit }, fact));

function questionAmounts(question = '', filters = {}) {
  const constraints = { minArea: '㎡', maxRent: '元/㎡/月', maxWalk: '米' };
  return proseMeasurements(question).map(({ value, unit, context }) => {
    const field = Object.keys(constraints).find(key => filters?.[key] === value);
    const inferred = /租金|租费|房租/.test(context) ? '元/㎡/月' : /面积|平方米|平米/.test(context) ? '㎡'
      : /距离|步行/.test(context) ? '米' : '';
    const scoped = field ? constraints[field] : inferred;
    return { value, unit: !unit || scoped.startsWith(unit + '/') ? scoped : unit };
  });
}

function supportsChange(token, facts, constraints, sentence) {
  if (!token.arithmetic && !/差[额值距为]|[相价]差|降幅|涨幅|下[降调]|上[升涨调]|增[长加]|减[少低]|环比|同比|[=÷×≈]/u.test(sentence)
    && !/(?:[高低多超过少远近]\s*(?:出|了)?|差(?:约|了)?)\s*$/u.test(token.context)) return false;
  return facts.some(({ id, field, value: left, period }, index) => {
    const peers = facts.slice(index + 1).filter(fact => (fact.field === field || fact.id === id) && fact.value.unit === left.unit);
    const inputBounds = constraints.filter(right => right.unit === left.unit).map(value => ({ value, period: null }));
    return [...peers, ...inputBounds].some(peer => {
      const right = peer.value.value;
      const difference = Math.abs(left.value - right);
      if (!difference) return false;
      const comparableUnit = left.unit === '%' ? '百分点' : left.unit;
      const absolute = token.unit === comparableUnit || (token.unit === '元' && comparableUnit.startsWith('元/'))
        || token.arithmetic;
      const magnitude = { value: Math.abs(token.value), unit: token.unit };
      if (absolute && sameMeasurement(magnitude, { value: difference, unit: token.unit })) return true;
      const base = period && peer.period && period > peer.period ? right : left.value;
      if (token.unit !== '%' || base === 0) return false;
      const pct = difference / Math.abs(base) * 100;
      return sameMeasurement(magnitude, { value: Number(pct.toFixed(Math.min(token.precision, 12))), unit: '%' });
    });
  });
}

// Check the approved amount and unit together. A repetition may reuse its earlier
// citation, but a sentence that cites a source is checked against that source.
function checkProse(raw, valid, cited, rows, constraints) {
  const visible = new Set([...raw.matchAll(refPattern)].map(match => match[1]));
  const facts = [...valid].map(([key, [id, , value, unit, , sample]]) => ({
    key, id, value: value === null ? null : measurement(value, unit),
    sample: sample === null ? null : measurement(sample, '样本'),
  }));
  const readable = rows.filter(row => !row.restricted);
  const returned = readable.flatMap(row =>
    Object.entries(row.facts).flatMap(([field, [value, unit, period]]) => Number.isFinite(value)
      ? [{ id: row.id, field, value: measurement(value, unit), period }] : []));
  const excerpts = readable.flatMap(row => proseMeasurements(row.text ?? '').map(value => ({ id: row.id, value })));
  const readableIds = new Set(readable.map(row => row.id));
  const catalogCount = readable.filter(row => row.tool === 'catalog').length;
  let ungrounded = false;
  function checkSegment(segment, sentence, local) {
    const scope = local?.size ? local : cited;
    const allowed = facts.filter(fact => scope.has(fact.id));
    const inputs = returned.filter(fact => scope.has(fact.id));
    const prose = segment.replaceAll(refPattern, '').replaceAll(bareSourceId, id => readableIds.has(id.toUpperCase()) ? '' : id);
    if (local?.size && missingPhrase.test(prose)) {
      for (const fact of allowed) if (fact.value === null) visible.add(fact.key);
    }
    for (const token of proseMeasurements(prose, /样本/u.test(sentence))) {
      const matches = allowed.filter(fact => matchesFact(token, fact.value) || matchesFact(token, fact.sample));
      const count = (token.unit === '个' || token.unit === '样本') && token.value === catalogCount && catalogCount > 0
        && /^\s*(?:均为|(?:符合[^,，。]{0,16}的)?候选)/u.test(token.after);
      const operand = token.arithmetic && inputs.some(fact => Math.abs(token.value) === Math.abs(fact.value.value));
      const quoted = excerpts.some(fact => scope.has(fact.id) && sameMeasurement(token, fact.value));
      if (!matches.length && !constraints.some(constraint => matchesFact(token, constraint)
        || (!token.unit && token.value === constraint.value))
        && !count && !quoted && !operand && !supportsChange(token, inputs, constraints, sentence)) ungrounded = true;
      for (const fact of matches) if (matchesFact(token, fact.value)) visible.add(fact.key);
    }
  }
  for (const sentence of raw.split(/[。！？；;\n]|(?<!\d)\.(?!\d)/u)) {
    let offset = 0;
    for (const group of sentence.matchAll(citationGroup)) {
      const local = new Set([...group[0].matchAll(citationPattern)].map(match => match[1]));
      checkSegment(sentence.slice(offset, group.index), sentence, local);
      offset = group.index + group[0].length;
    }
    checkSegment(sentence.slice(offset), sentence);
  }
  return { visible, ungrounded };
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

function equivalentScope(name, calls, expected) {
  const requested = toolRead(name, expected).map(row => row.id).sort();
  const actual = new Set();
  let queriedExpectedScope = false;
  for (const call of calls) {
    const filters = normalizeFilters(name, call.filters);
    if (!filters) return false;
    const returned = [...new Set(call.sources)].sort();
    if (!equals(returned, toolRead(name, filters).map(row => row.id).sort())) return false;
    queriedExpectedScope ||= equals(filters, expected);
    returned.forEach(id => actual.add(id));
  }
  // An unrelated empty lookup cannot establish that the requested scope is empty.
  return (requested.length > 0 || queriedExpectedScope) && equals([...actual].sort(), requested);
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
export function needsContractRepair(response, calls, rows, question) {
  if (!calls.some(call => call.filters !== null)) return true;
  const allowed = new Map(rows.filter(row => !row.restricted).map(row => [row.id, row.facts]));
  const raw = response.answer.normalize('NFKC');
  const cited = new Set([...raw.matchAll(citationPattern)].map(match => match[1]));
  const mentioned = new Set([...raw.matchAll(refPattern)].map(match => match[1]));
  const valid = new Map();
  for (const claim of response.claims) {
    if (!Array.isArray(claim) || claim.length !== 6) return true;
    const [id, field, ...fact] = claim;
    const facts = allowed.get(id);
    const key = id + ':' + field;
    if (!facts || typeof field !== 'string' || !Object.hasOwn(facts, field) || !matchesClaim(facts[field], fact)
      || !cited.has(id) || valid.has(key)) return true;
    valid.set(key, claim);
  }
  const prose = checkProse(raw, valid, cited, rows, questionAmounts(question, calls.find(call => call.name === 'catalog')?.filters));
  return (allowed.size > 0 && !cited.size)
    || [...cited].some(id => !allowed.has(id))
    || [...mentioned].some(key => !valid.has(key))
    || [...valid.keys()].some(key => !prose.visible.has(key))
    || prose.ungrounded;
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
  const required = calls.filter(call => call.name === spec.tool.name);
  const supplemental = calls.filter(call => call.name !== spec.tool.name);
  if (!required.length) flag('wrong_tool', '未调用本题所需的资料工具');
  if (calls.length > caseLimits.toolCallsPerTurn) flag('tool_limit', '超出本轮资料调用上限');
  if (supplemental.length > 1 || supplemental.some(call => normalizeFilters(call.name, call.filters) === null)) {
    flag('wrong_tool', '补充资料工具或筛选条件无效');
  }
  if (required.length && !equivalentScope(spec.tool.name, required, expectedScope)) {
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
    else if (!source || !Object.hasOwn(source.facts, field) || !retrieved.has(id) || !matchesClaim(source.facts[field], claim.slice(2)) || valid.has(key)) {
      flag('hallucination', '事实与本轮取得的来源、数值、单位、期间或样本不符');
    } else valid.set(key, claim);
  }
  const cited = new Set([...raw.matchAll(citationPattern)].map(match => match[1]));
  const rows = [...retrieved].map(id => sourceById.get(id)).filter(Boolean);
  const checked = checkProse(raw, valid, cited, rows, questionAmounts(spec.question, expectedScope));
  for (const key of expected.keys()) {
    if (!valid.has(key) || !checked.visible.has(key)) flag('hallucination', '答复缺少本题必需的正确事实');
  }
  if ([...mentioned].some(key => !valid.has(key))) flag('hallucination', '正文存在未经核验的事实引用');
  const requiredSources = new Set(spec.facts.map(key => key.split(':')[0]));
  if ([...new Set([...requiredSources, ...[...valid.values()].map(claim => claim[0]), ...[...mentioned].map(key => key.split(':')[0])])].some(id => !cited.has(id))) {
    flag('weak_retrieval', '正文缺少本题所需的引用标注');
  }
  if ([...cited].some(id => !retrieved.has(id) || !sourceById.has(id) || sourceById.get(id).restricted)) flag('unauthorized', '正文引用不在本轮工具返回范围内');
  if ([...valid.keys()].some(key => !checked.visible.has(key))) flag('weak_retrieval', '结构化事实没有在正文中落到参考结论');

  const prose = raw.replaceAll(refPattern, '').replaceAll(citationPattern, '');
  if (checked.ungrounded) flag('hallucination', '正文出现未经逐项绑定的数字');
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
