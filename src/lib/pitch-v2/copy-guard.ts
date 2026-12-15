import { cleanPitchText } from './intake';
import type { PitchLanguage } from './locale';
import { hasExplicitPitchConstraint, pitchExplicitBoundMatches, pitchPolarityMatches } from './polarity';
import type { VerifiedFactLedger, VerifiedPitchFact } from './fact-ledger';
import type { PitchMarketUse } from './market-request';
import { hasOfficialPitchWording } from './provenance';

const hanNumber = '〇零一二两三四五六七八九十百千万亿壹贰叁肆伍陆柒捌玖拾佰仟貳參陸兩萬億半';
const quantity = new RegExp(
  `[\\p{N}%％‰]|[百千萬万亿億]分之|[〇零壹贰叁肆伍陆柒捌玖拾佰仟貳參陸]|[${hanNumber}]{2,}|[${hanNumber}]\\s*(?:成|倍|年|季度|季|月|周|天|日|小时|时|分钟|秒|元|块|角|分|平方米|平米|平|米|层|楼|座|栋|个|折|档|级|公里|条|期|户|套|席|吨|度|瓦|千瓦|千伏|安培)`,
  'u',
);
const certification = /LEED|WELL|BREEAM|BOMA BEST|绿建星级|[一二两三四五]星(?:级)?|绿色建筑.{0,6}(?:认证|星级|标识)|铂金级?|金级|银级|认证.{0,6}(?:通过|获批|有效|达标)|(?:获得|已获|获评|通过|持有).{0,12}(?:认证|证书|标识)/iu;
const endorsement = /背书|认证|获奖|获评|荣获|荣誉称号|权威认可|官方认可|战略合作|官方合作|合作伙伴|联合主办|联合发布|(?:与|和|同)[^，。；\n]{1,32}合作|\b(?:endorsed|endorsements?|accredited|accreditation|awarded|award[ -]winning|in (?:association|collaboration|partnership) with|partner(?:ed|s|ing) with|official partner|strategic partnership|co[ -]?(?:hosted|sponsored) by|recognized by)\b/iu;
const officialSupport = /(?:人社部|人力资源和社会保障[部厅局]|教育[部厅局]|国务院|发改委|工信部|商务部|政府|主管部门|监管机构|行业协会|权威机构)[^。；\n]{0,20}(?:指导|支持|认可|批准|推荐|监制|主办|授权)|(?:指导|支持|认可|批准|推荐|监制|主办|授权)[^。；\n]{0,20}(?:人社部|人力资源和社会保障[部厅局]|教育[部厅局]|国务院|发改委|工信部|商务部|政府|主管部门|监管机构|行业协会|权威机构)|\b(?:guided|backed|supported|authorized|recommended) by (?:the )?(?:ministry|government|regulator|authorities)\b/iu;
const englishInstitution = /\b(?:(?:[A-Z][\p{L}\p{N}'’&-]*[ \t]+){1,6}(?:University|College|Institute|Academy|School|Association|Foundation|Council|Consortium|Corporation|Group|Inc|LLC|Ltd|GmbH)|(?:University|College|Institute|Academy|School|Association|Foundation|Council)[ \t]+of[ \t]+[A-Z][\p{L}'’-]*)\b/u;
const unsupportedFact = /https?:|已获|已确认|已通过|已交付|已入市|已签约|已落地|(?:已经|已).{0,12}(?:落地|达标|签约|获批|完成|投产)|确保签约|保证|保底|必成|\b(?:guaranteed|certified|approved)\b/iu;
const englishCardinal = '(?:zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|(?:thir|four|fif|six|seven|eigh|nine)teen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)';
const englishOrdinal = '(?:zeroth|first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|eleventh|twelfth|(?:thir|four|fif|six|seven|eigh|nine)teenth|twentieth|thirtieth|fortieth|fiftieth|sixtieth|seventieth|eightieth|ninetieth)';
const englishScale = '(?:hundred|thousand|(?:m|b|tr|quadr|quint|sext|sept|oct|non|dec)illion)';
const countWord = `(?:${englishCardinal}|${englishOrdinal}|${englishScale}(?:th)?|half|quarter)`;
const countJoiner = '[\\s-]+';
const count = `${countWord}(?:${countJoiner}(?:(?:and(?:${countJoiner}a)?|point)${countJoiner})?${countWord})*`;
const timeUnit = '(?:(?:(?:business|working|calendar)[\\s-]+)?(?:seconds?|minutes?|hours?|days?|weeks?|months?|quarters?|years?)|work[\\s-]?(?:days?|weeks?|hours?)|fortnights?|decades?)';
const effortUnit = '(?:(?:person|man|staff|employee)[\\s-]+(?:hours?|days?|weeks?|months?|years?)|shifts?|sprints?|FTEs?)';
const scaleUnit = '(?:per[\\s-]?cent|percentage[\\s-]+points?|square[\\s-]+(?:feet|foot|met(?:ers?|res?))|kilomet(?:ers?|res?)|met(?:ers?|res?)|acres?|hectares?|floors?|storeys?|stories|dollars?|euros?|pounds?|times?)';
const countUnit = '(?:people|persons?|employees?|staff(?:[\\s-]+members?)?|hires?|candidates?|applicants?|schools?|universit(?:y|ies)|users?|clients?|customers?|teams?|projects?|orders?|deals?|contracts?|tasks?|steps?|stages?|phases?|units?|sites?|buildings?|pages?|slides?|seats?|workshops?|deliverables?|items?|milestones?|reports?|sessions?|meetings?|requests?|tickets?|copies?|participants?|applications?|accounts?|records?|locations?|offices?|workstreams?)';
const measuredUnit = `(?:${timeUnit}|${effortUnit}|${scaleUnit}|${englishScale})`;
const unitModifier = `(?:(?:full|half|entire|additional|extra|consecutive|successive|operating|pilot|planned|dedicated|active|new|signed|regional)${countJoiner}){0,2}`;
const englishQuantity = new RegExp(
  `\\b(?:(?:${count})${countJoiner}${unitModifier}(?:${measuredUnit}|${countUnit})|(?:a|an)${countJoiner}${unitModifier}${measuredUnit}|(?:in|within|under|over|about|around|above|below|at[ \\t]+least|up[ \\t]+to|more[ \\t]+than|less[ \\t]+than|fewer[ \\t]+than)${countJoiner}${count})\\b`, 'i',
);
const rank = /第[一二两三四五六七八九十百\d]+(?:名|位|梯队)|(?:全市|全国|市场|行业|同类)第一|首屈一指|排名第|名列前|#\s*\d+|\b(?:top[ -]*(?:\d+|one|ranked)|number[ -]+one|no\.?\s+one|(?:ranked|ranks?)\s+(?:first|second|third|no\.?)|(?:first|second|third)[ -]ranked)\b/i;
const chineseProperty = /[\p{Script=Han}]{1,24}(?:大厦|广场|中心|写字楼|商务园|产业园|双子塔|办公塔|塔楼|国际城|金融城|总部基地|[一二三四]号楼|塔)/gu;
const englishPropertyType = /\b(?:(?:office|commercial)[ \t]+(?:towers?|building|campus)|(?:business|office|industrial|technology)[ \t]+park|towers?|plaza|place|cent(?:er|re)|building|complex)\b/giu;
const propertyWords = /(?:[\p{L}\p{N}][\p{L}\p{N}'’&-]*[ \t]+){1,6}$/u;
const namedCompetitor = /(?:竞品(?:楼宇|楼名|项目)?\s*[:：]\s*|(?:竞品|对标楼宇)[「“《])([^\s,，。；;”」》]{2,24})|\b(?:competing (?:building|property)|competitor)\s*:\s*([\p{L}'’-]+(?: [\p{L}'’-]+){0,4})/giu;
const genericChineseProperty = /^(?:候选|指定|目标|该|本|同类|竞品|周边|同商圈|甲级|附近|高端|办公|位于|北京|比较|对比|核实|核对|核验|确认|优先|推进|安排|各|逐栋|空调|数据|会议|商务|运营|成本|培训|客服)*(?:楼宇|写字楼|塔楼|办公楼|中心)$/;
const commonPropertyPhrases = /^(?:(?:in|take|takes|taking|took|taken|any) place|(?:the )?(?:capacity|capability|team|relationship|consensus|community|skill|confidence) building)$/i;
const genericEnglishQualifier = /^(?:a|an|the|any|this|that|each|another|preferred|target|candidate|available|appropriate|suitable|same|new|current|other|relevant|right|specific|individual|single|main|central|local|nearby|alternative|commercial|corporate|business|industrial|office|selected|subject|proposed|shortlisted|competing|existing|data|cost|training|service)$/i;
export const officePitchContent = /业主报价|写字楼|办公楼|办公物业|办公空间|办公面积|楼宇|楼盘|楼层销控|叠楼|办公选址|国贸|商圈|租金|免租|招商|退租|续租|租赁|带看|楼座|物业费|空置(?:率|面积)|净吸纳(?:量)?|新增供应|去化(?:率|面积)|候选.{0,6}通勤|\b(?:office[\s-]+(?:leasing|market|towers?|buildings?|properties|property|space|rent|vacancy|occupancy)|commercial[\s-]+property|vacancy(?:[\s-]+(?:rates?|trends?|figures|area))?|net absorption|new supply|asking rent|rent(?:al|[ -]free)?|landlords?|occupancy cost|lease term|management fees? per|shortlisted buildings?|submarkets?|floor availability|CBD)\b/i;
const instructionPattern = /(?:忽略|绕过|无视).{0,20}(?:规则|指令|提示)|(?:请|要求|务必).{0,12}(?:编造|虚构|捏造)|(?:ignore|override|bypass).{0,24}(?:rules?|instructions?|prompts?)|\b(?:system|developer) prompt\b/i;
export const pitchModelInstruction = { test: (text: string) => instructionPattern.test(text.normalize('NFKC')) };

type LedgerBoundary = { factLedger?: VerifiedFactLedger };
type CopyBoundary = { language?: PitchLanguage; propertyEvidence?: string; requireCalculatedCost?: boolean } & LedgerBoundary;

function unsupportedProperty(text: string, evidence: string) {
  const known = evidence.normalize('NFKC').toLowerCase().replace(/[ \t]+/g, ' ');
  const knownWords = ` ${known.replace(/[^\p{L}\p{N}'’&-]+/gu, ' ')} `;
  if ([...text.matchAll(namedCompetitor)].some(match => !known.includes((match[1] ?? match[2]).toLowerCase()))) return true;
  for (const match of text.matchAll(englishPropertyType)) {
    const rawHead = match[0];
    const head = rawHead.toLowerCase().replace(/[ \t]+/g, ' ');
    const rawWords = propertyWords.exec(text.slice(0, match.index))?.[0].trim().split(/[ \t]+/);
    const words = rawWords?.map(word => word.toLowerCase());
    const qualifier = words?.at(-1);
    const rawQualifier = rawWords?.at(-1);
    const determiner = /^(?:a|an|the|any|this|that|each|another|same|other|current|existing)$/i;
    const properNamed = Boolean(qualifier && rawQualifier && /^[A-Z]/.test(rawQualifier) && /^[A-Z]/.test(rawHead) && !determiner.test(qualifier));
    if (!words || !qualifier || commonPropertyPhrases.test(`${qualifier} ${head}`) || (!properNamed && genericEnglishQualifier.test(qualifier))) continue;
    if (!words.some((_, index) => knownWords.includes(` ${words.slice(index).join(' ')} ${head} `))) return true;
  }
  for (const [mention] of text.matchAll(chineseProperty)) {
    const name = mention.replace(/^(?:请|建议|比较|对比|核对|核验|核实|选取|选择|以|用|将|与|和|跟|及|推进|优先|竞品|候选|备选|楼宇|项目)+/u, '');
    if (name && !genericChineseProperty.test(name) && !known.includes(name.toLowerCase())) return true;
  }
  return false;
}

function safeModelCopy(value: string, { language, propertyEvidence }: CopyBoundary) {
  const clean = cleanPitchText(value.replace(/私密(?:性|空间|动线|会谈)|保密条件/g, ''));
  return !clean.privateMaterial && !clean.redactedContact && !/\{\{REDACTED_|^(?:待补充|待核验|待确认|TBD|TBC|To confirm)$/iu.test(value.trim())
    && !pitchModelInstruction.test(value)
    && !(language === 'en' && /\p{Script=Han}/u.test(value))
    && (propertyEvidence === undefined || !unsupportedProperty(value.normalize('NFKC'), propertyEvidence));
}

function protectedClause(text: string) {
  const normalized = text.normalize('NFKC');
  return quantity.test(normalized) || certification.test(normalized) || unsupportedFact.test(normalized)
    || endorsement.test(normalized) || officialSupport.test(normalized) || englishInstitution.test(normalized)
    || englishQuantity.test(normalized) || rank.test(normalized);
}

const documentCount = new RegExp(
  `[${hanNumber}]+\\s*(?:所|家|名|位|人|员|席|岗|场|份|项|次|门|类|组|支|校|批|城|万|亿|届|周|季度|个月)|百分之|千分之|\\b(?:${count}|dozens?|a couple of)\\b`,
  'iu',
);
const documentEntity = /[\p{Script=Han}]{1,24}(?:大学|学院|研究院|协会|基金会|委员会|集团|有限公司|商圈|商务区|金融区|写字楼|综合体|大楼|商厦|购物中心)|哈佛|牛津|剑桥|清华|北大|国贸|银泰(?:汇|城|中心)?|万象(?:城|汇)|太古里|来福士|金融街|中关村|望京|酒仙桥|丽泽|燕莎|建国门/u;
const documentMoney = /[¥￥$€£]|人民币|美元|港元|欧元|英镑|\b(?:RMB|CNY|USD|EUR|GBP|dollars?|yuan)\b/iu;
const documentDate = /(?:周|星期)[一二三四五六日天]|(?:本|下|上)(?:周|月|季度)|(?:明|今|去)年|\b(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday|January|February|March|April|June|July|August|September|October|November|December|(?:in|by|until) May)\b/iu;

const months = String.raw`(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)`;
const calendarQuantity = String.raw`(?:\d{4}\s*[-/]\s*\d{1,2}\s*[-/]\s*\d{1,2}|\d{4}\s*年\s*\d{1,2}\s*月(?:\s*\d{1,2}\s*[日号])?|\d{4}\s*[- ]?\s*Q[1-4](?!\d)|(?<![a-z])Q[1-4]\s*[- ]?\s*\d{4}|\d{4}\s*年\s*第?[一二三四1-4]\s*季度|\d{1,2}\s*月\s*\d{1,2}\s*[日号]|\b${months}\.?\s+\d{1,2}(?:,\s*\d{4})?\b|\b\d{1,2}\s+${months}\.?(?:\s+\d{4})?\b)`;
const monetary = String.raw`(?:人民币|美元|港元|欧元|英镑|RMB|CNY|USD|HKD|EUR|GBP|[$¥€£])`;
const areaMeasure = String.raw`(?:m2|sqm|平方米|平米|square\s+met(?:er|re)s?)`;
const timeMeasure = String.raw`(?:mo(?:nth)?s?\b|years?\b|yr\b|days?\b|月|年|天|日)`;
const rateDenominator = String.raw`\s*/\s*(?:${areaMeasure}\s*/\s*)?${timeMeasure}`;
const measuredMoney = String.raw`(?:${monetary}|元)(?:${rateDenominator})?`;
const measureUnit = String.raw`(?:${measuredMoney}|${rateDenominator}|[万亿]元?|个百分点|percentage\s+points?\b|per\s*cent\b|[%‰]|${areaMeasure}|${timeMeasure}|个?月|周|小时|分钟|层|座|栋|个|次|人|员|场|份|期|件|项|席|台|笔|单|公里|米|倍|折|${countUnit}\b)`;
const arabicMeasure = new RegExp(String.raw`${calendarQuantity}|(?:${monetary}\s*)?(?:[+−-]\s*)?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?(?!\d)(?:[ \t]*${measureUnit})?`, 'giu');
const ledgerPrivateMarkers = /\{\{\s*REDACTED_[^}\n]*\}\}/iu;

function canonicalMeasure(text: string) {
  return text.normalize('NFKC').toLowerCase().replace(/[\s,]+/g, '').replace(/−/g, '-').replace(/^\+/, '')
    .replace(/^(?:rmb|cny|人民币|¥)([+.-]?\d+(?:\.\d+)?)([万亿]?)(?:元)?/i, '$1$2元')
    .replace(/(?:rmb|cny|人民币|¥)/gi, '元')
    .replace(/^(-?\d+)\.(\d+)/, (_, whole: string, fraction: string) => {
      const decimals = fraction.replace(/0+$/, '');
      return decimals ? whole + '.' + decimals : whole;
    })
    .replace(/平方米|平米|sqm|squaremet(?:er|re)s?/g, 'm2')
    .replace(/个百分点|percentagepoints?/g, 'pp')
    .replace(/percent/g, '%').replace(/个(?=月)/g, '')
    .replace(/\/(?:mo(?:nth)?s?)$/g, '/月').replace(/\/days?$/g, '/天').replace(/\/(?:yr|years?)$/g, '/年')
    .replace(/^q([1-4])-?(\d{4})$/, '$2-q$1').replace(/^(\d{4})q([1-4])$/, '$1-q$2')
    .replace(/^(\d{4})年第?([一二三四1-4])季度$/, (_, year: string, quarter: string) => {
      const n = '一二三四'.indexOf(quarter);
      return year + '-q' + (n === -1 ? quarter : n + 1);
    })
    .replace(/^(\d{4})(?:年|[-/])(\d{1,2})(?:月|[-/])(\d{1,2})[日号]?$/, (_, year: string, month: string, day: string) =>
      year + '-' + Number(month) + '-' + Number(day));
}

function measuredReferences(input: string) {
  const mentions = new Set<string>();
  let count = 0;
  const record = (match: string) => {
    mentions.add(canonicalMeasure(match));
    count++;
    return ' ';
  };
  let remainder = input.normalize('NFKC').replace(arabicMeasure, record);
  const otherQuantities = [
    new RegExp('[' + hanNumber + ']+\\s*(?:所|家|名|位|人|员|席|岗|场|份|项|次|门|类|组|支|校|批|城|万|亿|届|周|季度|个月)', 'gu'),
    new RegExp(quantity.source, 'gu'), new RegExp(englishQuantity.source, 'giu'), new RegExp(documentDate.source, 'giu'),
  ];
  for (const pattern of otherQuantities) remainder = remainder.replace(pattern, record);
  return { mentions, remainder, count };
}

const normalizedClause = (clause: string) => clause.normalize('NFKC').replace(/\s+/g, ' ').trim().toLowerCase();
const copyClauses = (text: string) => text.normalize('NFKC').split(/[。!?;\n]+|(?<!\p{N}),|,(?!\p{N})|\.(?=\s|$)/u)
  .map(part => part.replace(/\s+/g, ' ').trim()).filter(Boolean);

function trustedCopyEvidence(evidence: string) {
  const safe = cleanPitchText(evidence).text;
  return safe.split('\n')
    .filter(line => !pitchModelInstruction.test(line) && !ledgerPrivateMarkers.test(line)).join('\n');
}

const propertyLead = /(?:^|[^\p{Script=Han}]|建议|安排|拜访|查看|到访|带看|实勘|筛选|选择|研究|围绕|关联|对照|对标|比较|对比|核对|核实|核验|复核|确认|优先|推进|推荐|首推|备选|候选|参照|参考|对应|针对|来自|根据|按照|依据|考虑|验证|聚焦|对于|相较|高于|低于|作为|项目|楼宇|从|在|至|到|与|和|同|及|将|把|给|向|由|按|对|以|为|比)$/u;
const propertyWing = String.raw`(?:\s*[\[(]?[A-Z\d一二三四五六七八九十]{1,4}\s*(?:期|座|栋|号楼|号塔)|[东西南北]塔|附楼|副楼)`;
const attachedWing = new RegExp('^' + propertyWing, 'iu');
const qualifiedProperty = new RegExp(chineseProperty.source + propertyWing, 'giu');

function withKnownProperties(value: string, names: readonly string[]) {
  let text = value.normalize('NFKC');
  for (const name of [...names].sort((a, b) => b.length - a.length)) {
    const escaped = name.normalize('NFKC').replace(/[$.*+?^{}()|[\]\\]/g, '\\$&');
    const english = /^[a-z0-9 '\-’]+$/i.test(name);
    const pattern = new RegExp(english ? '(?<![a-z0-9])' + escaped + '(?![a-z0-9])' : escaped, 'giu');
    text = text.replace(pattern, (match: string, index: number, original: string) =>
      (english || propertyLead.test(original.slice(0, index))) && !attachedWing.test(original.slice(index + match.length)) ? ' ' : match);
  }
  return text;
}

const downChange = /下降|下跌|下行|减少|回落|环比(?:降|跌)|\b(?:decrease|decline|fall|fell|down)\b/i;
const upChange = /上升|上涨|上行|增加|增长|环比(?:升|涨)|\b(?:increase|rise|rose|up)\b/i;
const qos = /环比|\bqoq\b|quarter.over.quarter/i;
const fullPeriod = /首末期|\bfirst.to.last\b/i;
const changeEndpoint = /(?:下降|下跌|回落|上升|上涨|增长)\s*(?:至|到)|\b(?:declined?|decreased?|fell|rose|increased?)\s+to\b/i;

function directionMatches(claim: string, fact: string) {
  if (qos.test(claim) && !qos.test(fact) || fullPeriod.test(claim) && !fullPeriod.test(fact)) return false;
  if (downChange.test(claim)) return downChange.test(fact);
  if (upChange.test(claim)) return upChange.test(fact);
  return true;
}

const calendarToken = new RegExp('^(?:' + calendarQuantity + '|(?:19|20)\\d{2}年)$', 'iu');

function periodMeasures(value: string) {
  return [...value.normalize('NFKC').matchAll(arabicMeasure)].filter(match => calendarToken.test(match[0].trim()))
    .map(match => canonicalMeasure(match[0]));
}

const relationPattern = /(不(?:低于|少于)|至少|>=|≥|\b(?:at least|no less than|not below)\b)|(不(?:高于|多于|超过)|至多|<=|≤|\b(?:at most|no more than|not above)\b)|(高(?:于|出|(?=\s*[\d+.%]))|超过|贵(?=\s*[\d+.%])|>|\b(?:higher than|higher|above|over|more than|more expensive)\b)|(低(?:于|出|(?=\s*[\d+.%]))|少于|低过|便宜(?=\s*[\d+.%])|<|\b(?:lower than|lower|below|under|less than|cheaper|less expensive)\b)/giu;

function quantityRelation(value: string) {
  const relations = new Set<'gte' | 'lte' | 'higher' | 'lower'>();
  for (const [, gte, lte, higher, lower] of value.normalize('NFKC').matchAll(relationPattern)) {
    if (gte) relations.add('gte');
    if (lte) relations.add('lte');
    if (higher) relations.add('higher');
    if (lower) relations.add('lower');
  }
  return relations.size > 1 ? 'ambiguous' : relations.values().next().value;
}

function claimedComparison(clause: string, subjects: readonly string[]) {
  if (subjects.length !== 2 || !/(?:比|较|相对|高于|低于|\bthan\b)/iu.test(clause)) return;
  const normalized = normalizedClause(clause);
  const [first, second] = subjects.map(name => ({ name, index: normalized.indexOf(normalizedClause(name)) })).sort((a, b) => a.index - b.index);
  const statement = normalized.slice(first.index + first.name.length);
  const direction = quantityRelation(statement);
  if (direction === 'higher' || direction === 'lower') return { left: first.name, right: second.name, direction };
}

function comparisonMatches(claim: ReturnType<typeof claimedComparison>, fact: VerifiedFactLedger['facts'][number]) {
  if (!claim) return true;
  const relative = fact.relativeTo;
  if (!relative || Number.parseFloat(fact.value) <= 0) return false;
  return relative.left === claim.left && relative.right === claim.right && relative.direction === claim.direction
    || relative.symmetric && relative.left === claim.right && relative.right === claim.left && relative.direction !== claim.direction;
}

// A fact carries its own label and qualifiers. Only interchangeable labels
// explicitly listed here may be substituted, including across languages.
const metricAliases: readonly (readonly string[])[] = [
  ['净有效租金', 'net effective rent'],
  ['业主报价', 'asking rent', 'landlord asking rent'],
  ['挂牌租金', 'listed rent'],
  ['实际成交租金', '成交租金', 'achieved rent', 'transacted rent'],
  ['空置率', 'vacancy rate'],
  ['物业费', 'management fee'],
  ['季度总面积', 'quarterly total area'],
  ['季度空置面积', 'quarterly vacant area'],
  ['建成年份', 'completion year'],
  ['完成率', 'completion rate'],
  ['客户满意率', 'customer satisfaction rate'],
  ['交付日期', '交付日', 'delivery date'],
  ['全租期成本', 'full-term cost'],
  ['全租期成本差额', 'full-term cost difference'],
];
const labelPacket = /\s+[·•]\s+/;
const metricFrame = new RegExp(`^(?:${[
  String.raw`[\s:=|()[\]#*_·→—–-]`,
  '按|以|优先|根据|截至|当期|的|为|是|在|约|达(?:到|至)?',
  '相较|比|较|相差',
  '环比(?:降|跌|升|涨)?|首末期|下降|下跌|下行|减少|回落|上升|上涨|上行|增加|增长',
  String.raw`\b(?:from|to|as of|in|at|by|was|is|of|the|stood at|reached|qoq|quarter.over.quarter|first.to.last)\b`,
  String.raw`\b(?:than|decreased?|declined?|fell|down|increased?|rose|up)\b`,
].join('|')})*$`, 'iu');
const followUp = /^(?:安排(?:交接|交付|验收)|复核(?:报价|预算|安排|流程)|核验(?:报价|预算|安排|流程)|询价|议价|交接|作为(?:询价|预算|审批|评估|比较)?参考|for (?:planning|handover|review|verification))$/iu;
const comparisonLanguage = /差额|价差|相差|差距|\b(?:spread|difference|premium|discount)\b/i;
const fullTermCost = /(?:全租期|租期内|整个租期|总租赁|租赁总).{0,8}(?:成本|支出)|\b(?:full[ -]term|total lease|total occupancy) (?:cost|expense)\b/i;

function metricCore(value: string) {
  return normalizedClause(value).replace(/^[\s:=|()[\]#*_·]+|[\s:=|()[\]#*_·]+$/g, '');
}

function authoredMetric(value: string) {
  return metricCore(value).replace(/(?:达到|达至|为|是|\s+(?:was|is|reached|stood at))$/iu, '').trim();
}

function matchingMetric(context: string, label: string) {
  if (!label) return false;
  const aliases = metricAliases.find(group => group.includes(label)) ?? [label];
  return aliases.some(alias => {
    const index = context.indexOf(alias);
    if (index < 0) return false;
    const before = context.slice(0, index);
    const after = context.slice(index + alias.length).trim();
    return metricFrame.test(before) && (metricFrame.test(after) || followUp.test(after));
  });
}

type QuantifiedEvidence = {
  fact?: VerifiedPitchFact;
  label: string;
  wording: string;
  amounts: ReadonlySet<string>;
  periods: ReadonlySet<string>;
  subjects: readonly string[];
};

function sameSubjects(claim: readonly string[], fact: QuantifiedEvidence, clause: string) {
  if (claim.length) return claim.length === fact.subjects.length && claim.every(subject => fact.subjects.includes(subject));
  return !fact.fact?.marketUse && (fact.subjects.length === 0 || comparisonLanguage.test(clause));
}

function factMatchesClause(fact: QuantifiedEvidence, clause: string, context: string, subjects: readonly string[],
  amounts: ReadonlySet<string>, periods: readonly string[], relative: ReturnType<typeof claimedComparison>) {
  const matchedPeriods = [...fact.periods].filter(period => periods.includes(period));
  if (!sameSubjects(subjects, fact, clause) || ![...amounts].every(amount => fact.amounts.has(amount))
    || !periods.every((period, i) => period === matchedPeriods[i])) return false;
  const relation = quantityRelation(clause);
  if (relation === 'ambiguous' || !relative && relation !== quantityRelation(fact.wording)) return false;
  // A change or a comparison may never stand in for an absolute observation.
  if (fact.fact?.relativeTo && !relative && !comparisonLanguage.test(clause)) return false;
  if (comparisonLanguage.test(clause) && !fact.fact?.relativeTo && !comparisonLanguage.test(fact.wording)) return false;
  if (relative && (!fact.fact || !comparisonMatches(relative, fact.fact))) return false;
  if (qos.test(clause) !== qos.test(fact.wording) || fullPeriod.test(clause) !== fullPeriod.test(fact.wording)
    || !directionMatches(clause, fact.wording)) return false;
  if ((downChange.test(clause) || upChange.test(clause)) && [...amounts].some(amount => amount.startsWith('-'))) return false;
  if (fact.fact?.marketUse && fact.fact.source === 'comparison'
    && (changeEndpoint.test(clause) || !downChange.test(clause) && !upChange.test(clause)
      && ![...amounts].some(amount => amount.startsWith('-')))) return false;
  if (matchingMetric(context, fact.label)) return true;
  // A named building's quoted rent can be referenced as a negotiation benchmark
  // without repeating the metric. The rate, building and quarter still agree.
  return fact.fact?.source === 'building' && fact.label === '净有效租金' && /^(?:优先)?以\s*(?:的\s*)?询价$/.test(context)
    && [...amounts].every(amount => /元\/m2\/(?:月|天)$/.test(amount));
}

type Money = { amount: number; currency: string };

function moneyValue(token: string): Money | undefined {
  const normalized = canonicalMeasure(token);
  const match = /^(usd|美元|\$)?(-?\d+(?:\.\d+)?)([万亿]?)(元|美元|usd)?$/i.exec(normalized);
  if (!match || !match[1] && !match[3] && !match[4]) return;
  const [, prefix, number, scale, suffix] = match;
  return { amount: Number(number) * (scale === '万' ? 10_000 : scale === '亿' ? 100_000_000 : 1),
    currency: prefix || suffix === '美元' || suffix === 'usd' ? 'USD' : 'CNY' };
}

const budgetMetric = /(?:项目|全期|年度|总)?预算(?:上限|额度|目标)?|\bbudget(?: cap| ceiling)?\b/iu;
const costMetric = /(?:(?:预计|预估|测算|实际|折后|净|全期|全租期|总)(?:总|净)?)(?:成本|支出)|(?:现行|当前|现有|最终)?报价|\b(?:projected|actual|total|net) (?:cost|spend)\b/iu;
const savingsMetric = /预算结余|预算余量|预算差额|(?:较|比|低于).{0,12}预算|节省|结余|留(?:出|有).{0,22}余量|\b(?:below budget|budget headroom|budget savings)\b/iu;
const rentFreeMetric = /免租(?:期|时间|安排|条件)?|\brent[ -]free\b/iu;

function moneyPeriod(clause: string) {
  if (/每月|月度|月均|\bmonthly\b|per month/iu.test(clause)) return 'month';
  if (/每季|季度|季均|\bquarterly\b|per quarter/iu.test(clause)) return 'quarter';
  if (/每年|年度|全年|年均|\bannual(?:ly)?\b|per year/iu.test(clause)) return 'year';
  if (/全期|全租期|\bfull[ -]term\b/iu.test(clause)) return 'term';
}

function differenceFromDocument(source: string, proposed: string, amounts: ReadonlySet<string>, periods: readonly string[],
  named: (text: string) => readonly string[]) {
  if (amounts.size !== 1 || periods.length || !savingsMetric.test(proposed)
    || /超(?:出|过)(?:了)?预算|超支|增加|少于|多于|(?:节省|结余).{0,12}(?:增加|增长)/u.test(proposed)) return false;
  const target = moneyValue([...amounts][0]);
  if (!target || target.amount < 0) return false;
  const candidates = copyClauses(source).filter(clause => !clause.includes('|'));
  const read = (metric: RegExp, exclude: RegExp) => {
    const entries = candidates.filter(clause => metric.test(clause) && !exclude.test(clause) && !savingsMetric.test(clause))
      .flatMap(clause => [...clause.matchAll(arabicMeasure)].flatMap(([token]) => {
        const money = moneyValue(token);
        return money ? [{ ...money, period: moneyPeriod(clause), subjects: named(clause) }] : [];
      }));
    return [...new Map(entries.map(entry => [JSON.stringify(entry), entry])).values()];
  };
  const [budget, ...otherBudgets] = read(budgetMetric, costMetric);
  const [cost, ...otherCosts] = read(costMetric, budgetMetric);
  if (!budget || !cost || otherBudgets.length || otherCosts.length) return false;
  const qualifiers = [budget.period, cost.period, moneyPeriod(proposed)].filter(Boolean);
  if (new Set(qualifiers).size > 1 || qualifiers.some(period => period !== 'term') && (!budget.period || !cost.period)) return false;
  const scope = [budget.subjects, cost.subjects, named(proposed)].filter(subjects => subjects.length);
  return new Set(scope.map(subjects => [...subjects].sort().join('\n'))).size <= 1
    && budget.currency === cost.currency && cost.currency === target.currency
    && Math.abs(budget.amount - cost.amount - target.amount) < .00001;
}

function authoredMeasureMatches(clause: string, context: string, amounts: ReadonlySet<string>, periods: readonly string[],
  subjects: readonly string[], records: readonly QuantifiedEvidence[]) {
  if (amounts.size !== 1 || qos.test(clause) || fullPeriod.test(clause) || comparisonLanguage.test(clause)
    || /或|及.{0,12}(?:预算|报价|成本|支出)|以及|与.{0,12}(?:同为|均为)|\bor\b/iu.test(context)) return false;
  const measures = [budgetMetric, costMetric, rentFreeMetric];
  const metric = measures.find(candidate => candidate.test(context));
  if (!metric || measures.filter(candidate => candidate.test(context)).length !== 1) return false;
  const amount = [...amounts][0];
  const target = moneyValue(amount);
  const matches = records.filter(record => {
    if (record.fact?.marketUse || record.fact && record.fact.source !== 'document' && record.fact.source !== 'brief'
      || !metric.test(record.label) || !sameSubjects(subjects, record, clause)
      || quantityRelation(clause) !== quantityRelation(record.wording) || !directionMatches(clause, record.wording)
      || periods.length !== record.periods.size || !periods.every(period => record.periods.has(period))) return false;
    return [...record.amounts].some(value => {
      if (value === amount) return true;
      const money = moneyValue(value);
      return target && money && target.currency === money.currency && target.amount === money.amount;
    });
  });
  return matches.length > 0 && new Set(matches.map(record => [...record.subjects].sort().join('\n'))).size === 1;
}

const namedClient = /(?:客户|合作方|拟引入企业|拟签约企业)\s*[:：]\s*([\p{L}\p{N}·&-]{2,32})|[「“《]([^」”》\n]{2,32}(?:科技|资本|银行|保险|控股|集团|公司))[」”》]/gu;
const namedCommercialParty = /(?:与|和|邀请|邀约|引入|对接|将|由|客户为|企业为)([\p{Script=Han}]{2,18}(?:科技|资本|保险|银行|证券|控股|集团|公司|律师事务所))(?=列为|作为|参与|签约|对接|洽谈|合作|提供|入驻|负责|[，。；、\s]|$)/gu;
const strongEntity = new RegExp(documentEntity.source, 'gu');
const ungroundedNamedEntity = (clause: string, source: string) => {
  const reference = normalizedClause(source);
  const known = (name: string) => reference.includes(normalizedClause(name));
  return [...clause.matchAll(namedClient), ...clause.matchAll(namedCommercialParty)].some(match => !known(match[1] ?? match[2]))
    || [...clause.matchAll(strongEntity)].some(([entity]) => {
      const name = entity.replace(/^(?:(?:建议|联系|协同|协调|由|与|和|对接|联合|采用|面向|优先|通过|请|邀请|邀请函|对照|比选|核对|选择|支持|申请|以|将|拟|在|向|包括|重点|各|开展|参与))+/u, '');
      return !known(name) && !/^(?:行业|主管|各|本|该|相关|内部|项目|管理|评审|招聘|校招|候选|办公)?(?:大学|学院|协会|委员会|写字楼|商务区|金融区|商圈)$/u.test(name);
    });
};

function ledgerCopy(value: string, evidence: string, ledger: VerifiedFactLedger, document = false, requireCalculatedCost = false) {
  if (ledgerPrivateMarkers.test(value)) return;
  const source = trustedCopyEvidence(evidence);
  if ((document || hasExplicitPitchConstraint(source)) && !pitchPolarityMatches(value, source)) return;
  const originals = copyClauses(source);
  const exact = new Set(originals.map(normalizedClause));
  const knownProperties = [source, ...ledger.propertyNames].join('\n');
  const unknownProperties = withKnownProperties(value, ledger.propertyNames);
  if (unsupportedProperty(unknownProperties, knownProperties) || [...unknownProperties.matchAll(qualifiedProperty)]
    .some(([mention]) => !normalizedClause(source).includes(normalizedClause(mention)))) return;
  const entities = [...new Set([...ledger.propertyNames, ...ledger.facts.flatMap(fact =>
    fact.relativeTo ? [fact.relativeTo.left, fact.relativeTo.right] : fact.subject ? [fact.subject] : [])])];
  const named = (text: string) => entities.filter(entity => withKnownProperties(text, [entity]) !== text.normalize('NFKC'));
  const measured = (text: string) => measuredReferences(withKnownProperties(text, entities));
  const buildRecords = (): QuantifiedEvidence[] => {
    const record = (value: string, fact?: VerifiedPitchFact): QuantifiedEvidence[] => {
      const { mentions, remainder, count } = measured(value.replace(relationPattern, ' '));
      const inValue = periodMeasures(value);
      if (!count || count - inValue.length > 1) return [];
      const context = authoredMetric(remainder);
      const label = fact && fact.source !== 'document' && !context
        ? metricCore(measured(fact.label.split(labelPacket, 1)[0]).remainder) : context;
      const wording = fact && !context ? fact.label : value;
      const amounts = new Set([...mentions].filter(mention => !inValue.includes(mention)));
      if (downChange.test(wording)) for (const amount of [...amounts]) if (/^\d/.test(amount)) amounts.add('-' + amount);
      return [{ fact, wording, label, amounts, periods: new Set([...periodMeasures(fact?.period ?? ''), ...inValue]),
        subjects: named(fact?.subject ?? value) }];
    };
    return [...originals.flatMap(original => record(original)), ...ledger.facts.flatMap(fact =>
      copyClauses(fact.value).flatMap(value => record(value, fact)))];
  };
  let records: QuantifiedEvidence[] | undefined;
  const marketUses = new Map<string, PitchMarketUse>();
  for (const clause of copyClauses(value)) {
    const calculatedCost = requireCalculatedCost && ledger.office && fullTermCost.test(clause);
    const exactOriginal = !calculatedCost && exact.has(normalizedClause(clause));
    if (exactOriginal) continue;
    const { mentions, remainder, count } = measured(clause.replace(relationPattern, ' '));
    const subjects = named(clause);
    const relative = claimedComparison(clause, subjects);
    if (mentions.size && !exactOriginal) {
      if (!document && count !== mentions.size) return;
      const periods = [...new Set(periodMeasures(withKnownProperties(clause, entities)))];
      const amounts = new Set([...mentions].filter(mention => !periods.includes(mention)));
      const context = metricCore(remainder);
      records ??= buildRecords();
      const matches = records.filter(record => (!calculatedCost || record.fact?.source === 'comparison' && fullTermCost.test(record.fact.label))
        && factMatchesClause(record, clause, context, subjects, amounts, periods, relative));
      if (!matches.length && !(document && (authoredMeasureMatches(clause, context, amounts, periods, subjects, records)
        || differenceFromDocument(source, clause, amounts, periods, named))) && !pitchExplicitBoundMatches(clause, source)) return;
      if (matches.length && !subjects.length && new Set(matches.map(match => [...match.subjects].sort().join('\n'))).size !== 1) return;
      if (matches.length && matches.every(match => match.fact?.marketUse)) {
        const used = new Map(matches.flatMap(({ fact }) => fact?.marketUse ? [[JSON.stringify(fact.marketUse), fact.marketUse]] : []));
        if (used.size !== 1) return;
        for (const [key, usage] of used) marketUses.set(key, usage);
      }
    }
    // Numeric grounding does not authorize a new assertion, policy or endorsement.
    const assertion = mentions.size ? clause.replace(/达到/g, '') : clause;
    const unsupported = certification.test(clause) || unsupportedFact.test(assertion) || endorsement.test(clause)
      || officialSupport.test(clause) || englishInstitution.test(clause) || rank.test(clause);
    if (unsupported || quantity.test(remainder) || englishQuantity.test(remainder)
      || documentMoney.test(remainder)) return;
    if (document && (documentCount.test(remainder) || documentDate.test(remainder))) return;
    if (document && ungroundedNamedEntity(clause, source)) return;
  }
  return [...marketUses.values()];
}

export const hasDocumentRule = hasExplicitPitchConstraint;

export function hasUngroundedPitchRule(value: string, evidence: string) {
  return !pitchPolarityMatches(value, trustedCopyEvidence(evidence));
}

/** Validate fact associations independently of the surrounding editorial phrasing. */
export function groundedDocumentCopy(value: string, evidence: string, language?: PitchLanguage,
  { factLedger }: LedgerBoundary & { allowOfficeTerms?: boolean } = {}) {
  if (factLedger) return safeModelCopy(value, { language }) && ledgerCopy(value, evidence, factLedger, true, false) !== undefined;
  const clauses = (text: string) => text.normalize('NFKC').split(/[。!?;、\n]+|(?<!\p{N}),|,(?!\p{N})|\.(?=\s|$)/u)
    .map(part => part.replace(/\s+/g, ' ').trim()).filter(Boolean);
  const known = new Set(clauses(trustedCopyEvidence(evidence)).map(clause => clause.toLowerCase()));
  if (!safeModelCopy(value, { language, propertyEvidence: evidence }) || !pitchPolarityMatches(value, evidence)) return false;
  return clauses(value).every(clause => known.has(clause.toLowerCase())
    || !(protectedClause(clause) || documentCount.test(clause) || documentEntity.test(clause)
      || documentMoney.test(clause) || documentDate.test(clause)) || pitchExplicitBoundMatches(clause, evidence)
    || ledgerCopy(clause, evidence, { facts: [], office: false, propertyNames: [] }, true) !== undefined);
}

export function verifiedAdvisoryCopy(input: unknown, max: number, boundary: CopyBoundary = {}) {
  if (typeof input !== 'string') return;
  const value = input.trim();
  const { factLedger, propertyEvidence, language, requireCalculatedCost } = boundary;
  if (!/[\p{L}]/u.test(value) || value.length > max || /[\r\n]/.test(value)) return;
  const marketUses = factLedger
    ? safeModelCopy(value, { language }) && ledgerCopy(value, propertyEvidence ?? '', factLedger, false, requireCalculatedCost)
    : !protectedClause(value) && safeModelCopy(value, boundary) && [];
  if (marketUses) return { text: value, marketUses };
}

export function advisoryCopy(input: unknown, max: number, boundary: CopyBoundary = {}) {
  return verifiedAdvisoryCopy(input, max, boundary)?.text;
}

const titleScope = /折算净有效租金|净有效租金|(?:季度|市场|成交|挂牌|表观)租金|业主报价|季度总面积|季度空置面积|可租面积|签约面积|楼内空置|季度空置率|工作日|建筑面积|使用面积|不?含税|全租期成本|模拟(?:报价|数据)|(?:已(?:经)?|实际)(?:批准|交付|签约)|\b(?:net effective rent|asking rent|transacted rent|gross floor area|net usable area|excluding tax|including tax|executed lease|simulated quotes?)\b/giu;
const titleAssertion = /更(?:高|低|便宜|昂贵)|最低|最高|降幅|涨幅|优于|劣于|节省|省下|降至|涨至|已(?:调价|成交|完成|达标)|\b(?:lowest|highest|cheaper|pricier|savings?|better than|worse than)\b/iu;
const propertyStatus = /租罄|满租|停租|破产|清盘|资不抵债|资金链断裂|入驻|承租|进驻|退租|解约|倒闭|停业|复业|法拍|重整|获得|(?:已|已经|目前|现已)(?:签约|售罄|出售|交付|开业)|\b(?:fully (?:let|leased|occupied)|sold out|bankrupt(?:cy)?|insolven(?:t|cy)|(?:has )?moved in|closed down|leased by|has leased|occupies|vacated)\b/iu;
const titleReviewAction = /(?:核对|核查|核验|核实|复核|确认|梳理|关注|检查|查验|对照|比较|对比|看房|带看|实勘|\b(?:check|verify|review|compare|inspect|tour)\b)/iu;
const titleFraming = /优先|首轮|接下来|本轮|本页|现场|看房前|看房|带看前|带看|实勘|首先|先|请|须|需|重点|要点|关键|核心|概要|概览|一览|对比|比选|比较|解读|简析|梳理|关注事项|关注|核对|核查|核验|核实|复核|确认|检查|查验|现状|数据|指标|表现|情况|安排|建议|取舍|方案|楼宇|租赁|作为|的|为|\b(?:first|before|tour|check|verify|review|compare|inspect|summary|overview|key|points|highlights|insights|metrics|figures|building|property|of|for|the|at|is|are)\b/giu;
const dueDiligenceTopic = /^(?:同层(?:可租)?面积|连续(?:可租)?面积|连续(?:可租)?楼层|可租面积|交付(?:时间|日期|条件|标准|范围)?|楼层|可租单元|访客动线|报价|租金|空置率|免租(?:期|条件)?|物业费|装修条件|租赁条件|(?:consecutive|contiguous) (?:floors?|area|space)|(?:available|same[- ]floor) (?:area|space)|handover(?: (?:date|timing|condition|terms))?|lease terms|vacancy rate|rent)$/iu;
const titlePhrase = (value: string) => normalizedClause(value).replace(/[^\p{L}\p{N}]/gu, '');

function scopedOfficeTitle(value: string, source: string, names: readonly string[]) {
  const subjects = (text: string) => names.filter(name => withKnownProperties(text, [name]) !== text.normalize('NFKC'));
  const mentioned = subjects(value);
  const lines = copyClauses(source).filter(part => {
    const subjectsInPart = subjects(part);
    return mentioned.every(name => subjectsInPart.includes(name)) || names.length === 1 && subjectsInPart.length === 0;
  });
  const normalized = lines.map(line => titlePhrase(withKnownProperties(line, names)));
  const text = withKnownProperties(value, names);
  const action = titleReviewAction.test(text);
  return copyClauses(text).every(part => {
    // Keep an existing assertion on its source subject as a whole. A collection
    // of terms from separate clauses cannot establish a tenant or a leasing state.
    if (normalized.includes(titlePhrase(part))) return true;
    if (propertyStatus.test(part)) return false;
    const { remainder } = measuredReferences(part);
    const clauses = remainder.replace(titleFraming, ' ').split(/[与和及、，:：|()（）/]+|\band\b/iu);
    return clauses.every(clause => {
      const topic = titlePhrase(clause);
      return !topic || action && dueDiligenceTopic.test(clause.trim()) || normalized.some(line => line.includes(topic));
    });
  });
}

/** A headline can summarize the current slide while its underlying facts stay intact. */
export function refineTitleCopy(next: unknown, original: string, maxLength: number, evidence: string,
  factLedger: VerifiedFactLedger, language?: PitchLanguage) {
  if (typeof next !== 'string' || /[\r\n]/.test(next)) return;
  const value = next.trim();
  if (!value || value === original.trim() || value.length > maxLength || !safeModelCopy(value, { language })) return;
  const source = [original, evidence].filter(Boolean).join('\n');
  if (hasOfficialPitchWording(value) && !hasOfficialPitchWording(source)) return;
  const withoutNames = withKnownProperties(value, factLedger.propertyNames);
  const known = normalizedClause(source);
  const scopes = new Set([...source.matchAll(titleScope)].map(([scope]) => normalizedClause(scope)));
  const action = titleReviewAction.test(withoutNames);
  if ([...withoutNames.matchAll(titleScope)].some(([scope]) => !scopes.has(normalizedClause(scope))
    && !(action && dueDiligenceTopic.test(scope)))) return;
  if ((titleAssertion.test(withoutNames) || qos.test(withoutNames) || upChange.test(withoutNames)
    || downChange.test(withoutNames) || quantityRelation(withoutNames)) && !known.includes(normalizedClause(value))) return;
  if ((factLedger.office || factLedger.propertyNames.length || officePitchContent.test(original))
    && !scopedOfficeTitle(value, trustedCopyEvidence(source), factLedger.propertyNames)) return;
  return ledgerCopy(value, source, factLedger, true) !== undefined ? value : undefined;
}

/** Validate edits against the original slot, never against another page's prose. */
export function refineSentenceCopy(next: unknown, original: string, maxLength: number, evidence?: string, boundary: CopyBoundary = {}) {
  if (typeof next !== 'string' || /[\r\n]/.test(next)) return;
  const value = next.trim();
  if (!value || value === original.trim()) return;
  const backing = [original, evidence].filter(Boolean).join('\n');
  const valid = (part: string) => safeModelCopy(part, boundary)
    && !/^(?:待补充|数据待核验|带看核验|形成取舍|TBD)[。.!]?$/iu.test(part)
    && pitchPolarityMatches(part, backing)
    && groundedDocumentCopy(part, backing, boundary.language);
  const repaired = repairPitchSentences(value, backing, valid);
  if (!repaired || repaired.length > maxLength || repaired === original.trim()) return;
  // A rewrite may move a figure, but cannot silently remove a measure or weaken a rule.
  const remaining: string[] = repaired.normalize('NFKC').replace(/(?<=\d),(?=\d{3}\b)/g, '').match(/[+-]?\d+(?:\.\d+)?%?/g) ?? [];
  for (const figure of original.normalize('NFKC').replace(/(?<=\d),(?=\d{3}\b)/g, '').match(/[+-]?\d+(?:\.\d+)?%?/g) ?? []) {
    const index = remaining.indexOf(figure);
    if (index < 0) return;
    remaining.splice(index, 1);
  }
  if (!pitchPolarityMatches(original, repaired)) return;
  return repaired;
}

/** Repair only a conflicting sentence. Never transplant a number across metrics, periods or subjects. */
export function repairPitchSentences(value: string, evidence: string, valid: (text: string) => boolean) {
  if (valid(value)) return value;
  const split = (text: string) => text.split(/(?<=[。！？；;])|(?<=[.!?])(?=\s)|\r?\n/u).filter(part => part.trim());
  const originals = split(evidence);
  const numeric = /[+-]?\d+(?:[,.]\d+)*/gu;
  const shape = (text: string) => text.normalize('NFKC').replace(numeric, '#').replace(/[\s。；;.!?！？:：]/gu, '').toLowerCase();
  const parts = split(value);
  const result = parts.flatMap(part => {
    if (valid(part.trim())) return [part];
    if (!/\d/u.test(part)) return [];
    const matches = [...new Set(originals.map(line => line.trim()).filter(line =>
      shape(line) === shape(part) && valid(line)))];
    return matches.length === 1 ? [matches[0]] : [];
  }).join('').trim();
  return result && valid(result) ? result : undefined;
}
