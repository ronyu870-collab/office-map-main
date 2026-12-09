import { cleanPitchText } from './intake';
import type { PitchLanguage } from './locale';

const hanNumber = '〇零一二两三四五六七八九十百千万亿壹贰叁肆伍陆柒捌玖拾佰仟貳參陸兩萬億半';
const quantity = new RegExp(
  `[\\p{N}%％‰]|[百千萬万亿億]分之|[〇零壹贰叁肆伍陆柒捌玖拾佰仟貳參陸]|[${hanNumber}]{2,}|[${hanNumber}]\\s*(?:成|倍|年|季度|季|月|周|天|日|小时|时|分钟|秒|元|块|角|分|平方米|平米|平|米|层|楼|座|栋|个|折|档|级|公里|条|期|户|套|席|吨|度|瓦|千瓦|千伏|安培)`,
  'u',
);
const certification = /LEED|WELL|BREEAM|BOMA BEST|绿建星级|[一二两三四五]星(?:级)?|绿色建筑.{0,6}(?:认证|星级|标识)|铂金级?|金级|银级|认证.{0,6}(?:通过|获批|有效|达标)|(?:获得|已获|获评|通过|持有).{0,12}(?:认证|证书|标识)/iu;
const endorsement = /背书|认证|获奖|获评|荣获|荣誉称号|权威认可|官方认可|战略合作|官方合作|合作伙伴|联合主办|联合发布|(?:与|和|同)[^，。；\n]{1,32}合作|\b(?:endorsed|endorsements?|accredited|accreditation|awarded|award[ -]winning|in (?:association|collaboration|partnership) with|partner(?:ed|s|ing) with|official partner|strategic partnership|co[ -]?(?:hosted|sponsored) by|recognized by)\b/iu;
const officialSupport = /(?:人社部|人力资源和社会保障[部厅局]|教育[部厅局]|国务院|发改委|工信部|商务部|政府|主管部门|监管机构|行业协会|权威机构)[^。；\n]{0,20}(?:指导|支持|认可|批准|推荐|监制|主办|授权)|(?:指导|支持|认可|批准|推荐|监制|主办|授权)[^。；\n]{0,20}(?:人社部|人力资源和社会保障[部厅局]|教育[部厅局]|国务院|发改委|工信部|商务部|政府|主管部门|监管机构|行业协会|权威机构)|\b(?:guided|backed|supported|authorized|recommended) by (?:the )?(?:ministry|government|regulator|authorities)\b/iu;
const englishInstitution = /\b(?:(?:[A-Z][\p{L}\p{N}'’&-]*[ \t]+){1,6}(?:University|College|Institute|Academy|School|Association|Foundation|Council|Consortium|Corporation|Group|Inc|LLC|Ltd|GmbH)|(?:University|College|Institute|Academy|School|Association|Foundation|Council)[ \t]+of[ \t]+[A-Z][\p{L}'’-]*)\b/u;
const unsupportedFact = /https?:|已经|均已|已获|已确认|已通过|已交付|已入市|已签约|确保签约|保证|保底|必成|达到|领先|最优|\b(?:guaranteed|certified|approved)\b/iu;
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
export const officePitchContent = /写字楼|办公楼|办公物业|办公空间|办公面积|楼宇|楼盘|楼层销控|叠楼|办公选址|国贸|商圈|租金|免租|招商|退租|续租|租赁|带看|楼座|物业费|空置(?:率|面积)|净吸纳(?:量)?|新增供应|去化(?:率|面积)|候选.{0,6}通勤|\b(?:office[\s-]+(?:leasing|market|towers?|buildings?|properties|property|space|rent|vacancy|occupancy)|commercial[\s-]+property|vacancy(?:[\s-]+(?:rates?|trends?|figures|area))?|net absorption|new supply|asking rent|rent(?:al|[ -]free)?|landlords?|occupancy cost|lease term|management fees? per|shortlisted buildings?|submarkets?|floor availability|CBD)\b/i;
const instructionPattern = /(?:忽略|绕过|无视).{0,20}(?:规则|指令|提示)|(?:请|要求|务必).{0,12}(?:编造|虚构|捏造)|(?:ignore|override|bypass).{0,24}(?:rules?|instructions?|prompts?)|\b(?:system|developer) prompt\b/i;
export const pitchModelInstruction = { test: (text: string) => instructionPattern.test(text.normalize('NFKC')) };

type CopyBoundary = { language?: PitchLanguage; propertyEvidence?: string };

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
  return !clean.privateMaterial && !clean.redactedContact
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

const chineseDocumentRule = /禁止|嚴禁|严禁|不得|不准|不可|不能|不可以|不允许|不允許|不予|不必|不需|不用|无须|無須|无需|無需|免于|免於|免除|免审|免審|免予|免经|免經|未经|未經|未获|未獲|尚未|暂未|暫未|未开通|未開通|未启用|未啟用|未开放|未開放|未生效|未通过|未通過|不适用|不適用|无效|無效|例外|除非|仅限|僅限|只限|只能|仅可|僅可|方可|才可|才能|仅在|僅在|只有|一律|必须|必須|务必|務必|应当|應當|须经|須經|须先|須先|需经|需經|需先|应先|應先|须由|須由|获准|獲准|准许|准許|允许|允許|可以|可直接|可以直接/u;
const englishDocumentRule = /\b(?:no|not|never|without|cannot|must|shall|required|mandatory|optional|prohibit\w*|forbid\w*|disallow\w*|ban(?:s|ned)?|allow\w*|permit\w*|authori[sz]e\w*|waive\w*|exempt\w*|exception\w*|unless|only (?:if|when|after|before|with|for|by|once)|may only|(?:after|before|subject to|upon|pending) (?:prior )?(?:approval|authorization|consent|permission|sign-off)|eligible|ineligible|need(?:s)? to|need not|do(?:es)?n['’]t|can['’]t|mustn['’]t|isn['’]t|aren['’]t|won['’]t)\b/iu;

const chineseRuleAction = /(?:有权|有權|无权|無權|可|须|須|需|应|應)(?:经|經|先|事先|直接)?(?:审批|審批|批准|报销|報銷|签字|簽字|授权|授權|访问|訪問|查阅|查閱|进入|進入|放行|核验|核驗|复核|複核)/u;

export function hasDocumentRule(value: string) {
  const text = value.normalize('NFKC');
  return chineseDocumentRule.test(text) || chineseRuleAction.test(text) || englishDocumentRule.test(text);
}

/** Require the complete source clause for new measurable, attributed or normative copy. */
export function groundedDocumentCopy(value: string, evidence: string, language?: PitchLanguage) {
  const clauses = (text: string) => text.normalize('NFKC').split(/[。!?;、\n]+|(?<!\p{N}),|,(?!\p{N})|\.(?=\s|$)/u)
    .map(part => part.replace(/\s+/g, ' ').trim()).filter(Boolean);
  const known = new Set(clauses(evidence).map(clause => clause.toLowerCase()));
  if (!safeModelCopy(value, { language, propertyEvidence: evidence })) return false;
  return clauses(value).every(clause => known.has(clause.toLowerCase())
    || !(protectedClause(clause) || documentCount.test(clause) || documentEntity.test(clause)
      || documentMoney.test(clause) || documentDate.test(clause) || officePitchContent.test(clause) || hasDocumentRule(clause)));
}

export function advisoryCopy(input: unknown, max: number, boundary: CopyBoundary = {}) {
  if (typeof input !== 'string') return;
  const value = input.trim();
  if (/[\p{L}]/u.test(value) && value.length <= max && !/[\r\n]/.test(value)
    && !protectedClause(value) && safeModelCopy(value, boundary)) return value;
}

export function safeRefinedText(next: unknown, original: string, maxLength: number, evidence?: string, boundary: CopyBoundary = {}) {
  if (typeof next !== 'string') return;
  const trimmed = next.trim();
  if (!trimmed || trimmed === original.trim() || trimmed.length > maxLength || /[\r\n]/.test(trimmed)
    || !safeModelCopy(trimmed, boundary)) return;
  // Lock the whole fact-bearing clause so the same numeral cannot get a different sign, unit or building.
  const facts = (text: string) => text.split(/[。！？；;\r\n]+|(?<=[.!?])\s+(?=\p{Lu})/u).map(clause => clause.trim()).filter(protectedClause);
  const before = facts(original);
  const after = facts(trimmed);
  const supplied = new Set(evidence ? facts(evidence) : []);
  let index = 0;
  for (const clause of after) {
    if (clause === before[index]) index++;
    else if (!supplied.delete(clause)) return;
  }
  if (index === before.length) return trimmed;
}
