const hanNumber = '〇零一二两三四五六七八九十百千万亿壹贰叁肆伍陆柒捌玖拾佰仟貳參陸兩萬億半';
const quantity = new RegExp(
  `[\\p{N}%％‰]|[百千萬万亿億]分之|[〇零壹贰叁肆伍陆柒捌玖拾佰仟貳參陸]|[${hanNumber}]{2,}|[${hanNumber}]\\s*(?:成|倍|年|季度|季|月|周|天|日|小时|时|分钟|秒|元|块|角|分|平方米|平米|平|米|层|楼|座|栋|个|折|档|级|公里|条|期|户|套|席|吨|度|瓦|千瓦|千伏|安培)`,
  'u',
);
const certification = /LEED|WELL|BREEAM|BOMA BEST|绿建星级|[一二两三四五]星(?:级)?|绿色建筑.{0,6}(?:认证|星级|标识)|铂金级?|金级|银级|认证.{0,6}(?:通过|获批|有效|达标)|(?:获得|已获|获评|通过|持有).{0,12}(?:认证|证书|标识)/iu;
const unsupportedFact = /https?:|已经|均已|已获|已确认|已通过|已交付|已入市|已签约|确保签约|保证|保底|必成|达到|领先|最优|\b(?:guaranteed|certified|approved)\b/iu;

function protectedClause(text: string) {
  const normalized = text.normalize('NFKC');
  return /\p{N}/u.test(text) || quantity.test(normalized) || certification.test(normalized) || unsupportedFact.test(normalized);
}

export function advisoryCopy(input: unknown, max: number) {
  if (typeof input !== 'string') return;
  const value = input.trim();
  if (value && value.length <= max && !/[\r\n]/.test(value) && !protectedClause(value)) return value;
}

export function safeRefinedText(next: unknown, original: string, maxLength: number, evidence?: string) {
  if (typeof next !== 'string') return;
  const trimmed = next.trim();
  if (!trimmed || trimmed === original.trim() || trimmed.length > maxLength || /[\r\n]/.test(trimmed)) return;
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
