import { cleanPitchText } from './intake';
import type { PitchLanguage } from './locale';

const hanNumber = '〇零一二两三四五六七八九十百千万亿壹贰叁肆伍陆柒捌玖拾佰仟貳參陸兩萬億半';
const quantity = new RegExp(
  `[\\p{N}%％‰]|[百千萬万亿億]分之|[〇零壹贰叁肆伍陆柒捌玖拾佰仟貳參陸]|[${hanNumber}]{2,}|[${hanNumber}]\\s*(?:成|倍|年|季度|季|月|周|天|日|小时|时|分钟|秒|元|块|角|分|平方米|平米|平|米|层|楼|座|栋|个|折|档|级|公里|条|期|户|套|席|吨|度|瓦|千瓦|千伏|安培)`,
  'u',
);
const certification = /LEED|WELL|BREEAM|BOMA BEST|绿建星级|[一二两三四五]星(?:级)?|绿色建筑.{0,6}(?:认证|星级|标识)|铂金级?|金级|银级|认证.{0,6}(?:通过|获批|有效|达标)|(?:获得|已获|获评|通过|持有).{0,12}(?:认证|证书|标识)/iu;
const unsupportedFact = /https?:|已经|均已|已获|已确认|已通过|已交付|已入市|已签约|确保签约|保证|保底|必成|达到|领先|最优|\b(?:guaranteed|certified|approved)\b/iu;
const englishQuantity = /\b(?:zero|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|million|billion|trillion|(?:one|a|an)[\s-]+(?:per ?cent|percentage points?|seconds?|minutes?|hours?|days?|weeks?|months?|quarters?|years?|square (?:feet|foot|met(?:ers?|res?))|floors?|seats?|dollars?|euros?|pounds?|times?))\b/i;
const englishSingleCount = /\bone[\s-]+(?:and a half|point|person|people|employees?|users?|clients?|customers?|team|projects?|orders?|contracts?|tasks?|steps?|stages?|units?|sites?|buildings?|pages?|slides?)\b/i;
const rank = /第[一二两三四五六七八九十百\d]+(?:名|位|梯队)|(?:全市|全国|市场|行业|同类)第一|首屈一指|排名第|名列前|#\s*\d+|\b(?:top[ -]*(?:\d+|one|ranked)|number[ -]+one|no\.?\s+one|(?:ranked|ranks?)\s+(?:first|second|third|no\.?)|(?:first|second|third)[ -]ranked)\b/i;
const chineseProperty = /[\p{Script=Han}]{1,24}(?:大厦|广场|中心|写字楼|商务园|产业园|双子塔|办公塔|塔楼|国际城|金融城|总部基地|[一二三四]号楼|塔)/gu;
const englishProperty = /\b(?:[A-Z][\p{L}'’&-]*[ \t]+){1,6}(?:[Tt]owers?|[Pp]laza|[Pp]lace|[Cc]ent(?:er|re)|[Bb]uilding|[Cc]omplex|[Bb]usiness [Pp]ark)\b/gu;
const propertyReference = /\b(?:benchmark|compare(?:\s+against)?|review|tour|visit|assess|shortlist)\s+((?:[\p{L}][\p{L}'’&-]*[ \t]+){1,6}?(?:towers?|plaza|place|cent(?:er|re)|building|complex|business park))\b|^([\p{L}][\p{L}'’&-]*[ \t]+(?:tower|plaza|place|cent(?:er|re)|complex|business park))$/giu;
const namedCompetitor = /(?:竞品(?:楼宇|楼名|项目)?\s*[:：]\s*|(?:竞品|对标楼宇)[「“《])([^\s,，。；;”」》]{2,24})|\b(?:competing (?:building|property)|competitor)\s*:\s*([\p{L}'’-]+(?: [\p{L}'’-]+){0,4})/giu;
const genericProperty = /^(?:(?:候选|指定|目标|该|本|同类|竞品|周边|同商圈|甲级|附近|高端|办公|位于|北京|比较|对比|核实|核对|核验|确认|优先|推进|安排|各|逐栋|空调|数据|会议|商务|运营|成本|培训|客服)*(?:楼宇|写字楼|塔楼|办公楼|中心)|(?:(?:the|each|selected|subject|proposed|shortlisted|competing|office|existing|data|cost|training|business|service) )+(?:towers?|plaza|place|cent(?:er|re)|building|complex|business park))$/i;
const commonPropertyPhrases = /^(?:(?:in|take|takes|taking|took|taken|any) place|(?:the )?(?:capacity|capability|team|relationship|consensus|community|skill|confidence) building)$/i;
export const officePitchContent = /写字楼|办公楼|办公物业|办公空间|办公面积|楼宇|楼盘|楼层销控|叠楼|办公选址|国贸|商圈|租金|免租|招商|退租|续租|租赁|带看|楼座|物业费|空置(?:率|面积)|净吸纳(?:量)?|新增供应|去化(?:率|面积)|候选.{0,6}通勤|\b(?:office[\s-]+(?:leasing|market|towers?|buildings?|properties|property|space|rent|vacancy|occupancy)|commercial[\s-]+property|vacancy(?:[\s-]+(?:rates?|trends?|figures|area))?|net absorption|new supply|asking rent|rent(?:al|[ -]free)?|landlords?|occupancy cost|lease term|management fees? per|shortlisted buildings?|submarkets?|floor availability|CBD)\b/i;
export const pitchModelInstruction = /(?:忽略|绕过|无视).{0,20}(?:规则|指令|提示)|(?:请|要求|务必).{0,12}(?:编造|虚构|捏造)|(?:ignore|override|bypass).{0,24}(?:rules?|instructions?|prompts?)|\b(?:system|developer) prompt\b/i;

type CopyBoundary = { language?: PitchLanguage; propertyEvidence?: string };

function unsupportedProperty(text: string, evidence: string) {
  const known = evidence.normalize('NFKC').toLowerCase();
  if ([...text.matchAll(namedCompetitor)].some(match => !known.includes((match[1] ?? match[2]).toLowerCase()))) return true;
  if ([...text.matchAll(propertyReference)].some(([, reference, title]) => {
    const name = reference ?? title;
    return !genericProperty.test(name) && !commonPropertyPhrases.test(name) && !known.includes(name.toLowerCase());
  })) return true;
  for (const pattern of [chineseProperty, englishProperty]) {
    for (const [mention] of text.matchAll(pattern)) {
      const name = mention.replace(/^(?:(?:请|建议|比较|对比|核对|核验|核实|选取|选择|以|用|将|与|和|跟|及|推进|优先|竞品|候选|备选|楼宇|项目)+|(?:Compare|Check|Use|Review|Benchmark|Tour|Verify|Choose|Consider|Confirm|Visit|Assess|The)\s+)/i, '');
      if (name && !genericProperty.test(name) && !commonPropertyPhrases.test(name) && !known.includes(name.toLowerCase())) return true;
    }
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
    || englishQuantity.test(normalized) || englishSingleCount.test(normalized) || rank.test(normalized);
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
