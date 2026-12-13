type Direction = 'min' | 'max' | 'above' | 'below' | 'unbounded';
type Bound = { direction: Direction; subject: string; value?: string };

const modalities = [
  ['prohibit', /(?:严格禁止|严禁|禁止|不得|不应|不可|不能|不允许|\b(?:must not|shall not|cannot|may not|not allowed to)\b)/iu],
  ['exempt', /(?:无须|无需|不必|不需要|\b(?:need not|does not need to|not required to)\b)/iu],
  ['require', /(?:必须|务必|需要|须先|\b(?:must|shall|required to)\b)/iu],
  ['permit', /(?:可以|允许|获准|\b(?:can|may|allowed to|permitted to)\b)/iu],
] as const;

function modalClaim(clause: string) {
  const found = modalities.flatMap(([direction, pattern]) => {
    const match = pattern.exec(clause);
    return match ? [{ direction, match }] : [];
  }).sort((a, b) => a.match.index - b.match.index || b.match[0].length - a.match[0].length)[0];
  if (!found) return;
  const { direction, match } = found;
  const phrase = clause.slice(match.index + match[0].length)
    .replace(/^[\s:：]*(?:再|直接|先行|先|继续|额外|另行|对其|在本周|immediately|directly|still)\s*/iu, '')
    .replace(/[^\p{L}]/gu, '').toLowerCase();
  if (phrase.length >= 3) return { direction, phrase };
}

function opposedModalClauses(candidate: string, original: string) {
  const next = modalClaim(candidate);
  const prior = modalClaim(original);
  if (!next || !prior || next.direction === prior.direction) return false;
  if (next.direction !== 'prohibit' && prior.direction !== 'prohibit'
    && !([next.direction, prior.direction].includes('require') && [next.direction, prior.direction].includes('exempt'))) return false;
  return next.phrase.startsWith(prior.phrase) || prior.phrase.startsWith(next.phrase);
}

const labels = [
  ['budget', /预算|总包|总成本|总支出|\bbudget\b|\btotal cost\b/iu],
  ['rent-free', /免租|\brent[ -]free\b/iu],
  ['rent', /租金|\brent\b/iu],
  ['fee', /物业费|\bmanagement fee\b/iu],
  ['area', /面积|\b(?:area|floor space)\b/iu],
  ['salary', /薪酬|薪资|\b(?:salary|pay)\b/iu],
  ['headcount', /编制|招聘名额|人数|\b(?:headcount|hiring target)\b/iu],
] as const;

const amount = String.raw`(?:(人民币|CNY|RMB|¥|USD|美元|\$)\s*)?(\d+(?:,\d{3})*(?:\.\d+)?)\s*(万(?:元)?|亿(?:元)?|元|个?月|年|天|日|%|人|m2|平方米|平米|months?\b|cny\b|yuan\b|million\b)?`;
const cap = /不(?:再)?设(?:置|定)?(?:任何)?(?:预算|成本|金额|人数|面积)?上限|(?:预算|成本|支出|人数|面积).{0,8}(?:无|没有|取消|不受).{0,3}(?:上限|限制)|(?:无|取消|不受).{0,4}(?:预算|成本|金额|人数|面积).{0,4}(?:上限|限制)|\b(?:no|without) (?:a |any )?(?:budget |cost |rent |spending )?(?:cap|ceiling|limit)\b/iu;
const operators = [
  ['min', '不得低于|不得少于|不应低于|不低于|不少于|至少|最低(?:为|是)?|下限(?:为|是)?|≥|>=|no less than|not less than|not below|at least|minimum(?: of)?'],
  ['max', '不得超过|不得高于|不得多于|不应超过|不超过|不高于|不多于|至多|最多|上限(?:为|是)?|封顶(?:为|是)?|控制在|≤|<=|no more than|not exceed|not above|at most|maximum(?: of)?|(?:budget )?cap(?: of)?'],
  ['above', '高于|超过|大于|(?<![<])>(?!=)|greater than|more than'],
  ['below', '低于|少于|小于|(?<![>])<(?!=)|less than|below'],
] as const;
const relativeLabel = new RegExp(operators.map(([direction, pattern]) => `(?<${direction}>${pattern})`).join('|'), 'giu');
const afterAmount = /^(?:起步|起算|起(?![动草点伏])|以上|及以上|以内|以下|及以下|封顶|为上限|为下限)/u;
const affirmative = /获准|(?:可)?直接|可(?:提前|独立)|可以|允许|有权|批准|授权|立即|即可|按需(?:发放|领用)|先(?:发放|领用)|已(?:开放|上线|生效)|(?:已经|现已)发布|销毁|\b(?:may|can|allowed to|permitted to|authorized to)\b/iu;
const negative = /明确禁止|禁止|严禁|不得|不允许|不能|不可|无权|未获(?:批|许可|授权)|(?:尚未|暂未|未)(?:开放|上线|生效|开通)|has not opened|is not open|not yet open|\b(?:must not|shall not|may not|cannot|prohibited|forbidden|not allowed|not authorized)\b/iu;
const condition = /未经(?:[^，。；;]{0,18})审批|未经批准|未经授权|需(?:要|经)?审批|审批后|批准后|(?:核对|复核|确认|同意)后|陪同(?:下|进入)|无(?:需|须|必须)?审批|仅可在[^。；;]{0,24}下|陪同条件|无须陪同|未(?:经|获|取得)[^，。；;]{0,20}(?:批准|审批|授权|同意|许可|确认)|(?:仅在|只有)[^，。；;]{0,24}(?:才|方|可)|\b(?:without|unless|before) (?:prior |written )?(?:approval|authorization|permission|consent)\b|\b(?:sign[ -]?in|sign in|before entering|without signing in)\b/iu;
const actionWords = [
  ['reimburse', /报销|\breimburs\w*\b/iu],
  ['contract', /签约|签订|签署|\bsign(?:ing)? (?:the |a )?(?:lease|contract|agreement)\b/iu],
  ['payment', /付款|支付|付押金|交押金|\bpay(?:ing)?\b/iu],
  ['access', /访问|查阅|进入|入场|进场|陪同|\b(?:enter(?:ing)?|access|sign[ -]?in|signing in)\b/iu],
  ['disclose', /披露|外传|外发|公开发布|对外发布|\bdisclos\w*\b/iu],
  ['release', /上线|放行|\bdeploy\w*\b|\brelease\b|\b(?:portal|rollout|requests? (?:are )?processed)\b/iu],
  ['retain', /留存|留档|销毁|\b(?:retain|destroy)\b/iu],
  ['issue', /申领|领用|发放|借出|工牌|\b(?:issue|assign)\b/iu],
] as const;

function splitPitchClaims(input: string) {
  return input.normalize('NFKC').split(/[。；;！？!?\r\n]|(?<!\d)[,，]|[,，](?!\d)|\.(?=\s|$)/u).map(clause => clause.trim()).filter(Boolean);
}

function unitAmount(number: string, unit = '', currency = '') {
  const value = Number(number.replaceAll(',', ''));
  const normalized = unit.toLowerCase().replace(/^个月$|^months?$/, '月').replace(/平方米|平米/g, 'm2');
  const usd = /^(?:usd|美元|\$)$/i.test(currency);
  const money = usd ? 'USD' : 'CNY';
  if (/^万/.test(normalized)) return `${value * 10_000}:${money}`;
  if (/^亿/.test(normalized)) return `${value * 100_000_000}:${money}`;
  if (normalized === 'million' && currency) return `${value * 1_000_000}:${money}`;
  if (/^(?:元|cny|yuan)$/.test(normalized) || currency && !normalized) return `${value}:${money}`;
  return `${value}:${normalized}`;
}

function subjectOf(clause: string, unit?: string) {
  if (unit && /个?月|months?|年|日|天/iu.test(unit) && labels[1][1].test(clause)) return 'rent-free';
  return labels.find(([, pattern]) => pattern.test(clause))?.[0] ?? '';
}

function bounds(clause: string): Bound[] {
  const subject = subjectOf(clause);
  if (cap.test(clause)) return [{ direction: 'unbounded', subject: subject || 'budget' }];
  const matches = [...clause.matchAll(relativeLabel)];
  const claims: Bound[] = [];
  for (const match of matches) {
    const direction = operators.find(([key]) => match.groups?.[key])?.[0];
    const tail = clause.slice(match.index + match[0].length);
    const supplied = new RegExp(`^\\s*(?:为|是|控制在|设为|of|[:=])?\\s*${amount}`, 'iu').exec(tail);
    if (direction && supplied) claims.push({ direction, subject: subjectOf(clause, supplied[3]), value: unitAmount(supplied[2], supplied[3], supplied[1]) });
  }
  if (claims.length) return claims;
  for (const match of clause.matchAll(new RegExp(amount, 'giu'))) {
    const suffix = afterAmount.exec(clause.slice(match.index + match[0].length).trim())?.[0];
    if (suffix) claims.push({ direction: /以内|以下|封顶|上限/.test(suffix) ? 'max' : 'min', subject: subjectOf(clause, match[3]), value: unitAmount(match[2], match[3], match[1]) });
  }
  return claims;
}

function actionOf(clause: string) {
  const action = actionWords.find(([, pattern]) => pattern.test(clause))?.[0];
  if (!action) return;
  const blocked = negative.test(clause);
  const bypass = /免审批|(?:无|无须|无需|未经)[^，。；;]{0,6}(?:审批|批准|陪同)|条件取消|不必登记|\b(?:directly|optional|without signing)\b/iu.test(clause)
    || /登记即可领用|先发放[^，。；;]*再登记/u.test(clause);
  const changedStatus = /\b(?:is (?:now )?open|are processed immediately|rollout is complete)\b/iu.test(clause);
  const allowed = (affirmative.test(clause) || bypass || changedStatus) && !blocked;
  const requiresApproval = condition.test(clause) && (!bypass || blocked);
  if (blocked || allowed || requiresApproval) return { action, blocked, allowed, requiresApproval };
}

function matchingBound(a: Bound, b: Bound) {
  return a.direction === b.direction && a.value === b.value
    && (a.subject === b.subject || !a.subject && !b.subject);
}

export function hasExplicitPitchConstraint(value: string) {
  return splitPitchClaims(value).some(clause => bounds(clause).length > 0 || actionOf(clause)?.blocked || condition.test(clause));
}

export function pitchPolarityMatches(value: string, evidence: string) {
  const original = splitPitchClaims(evidence);
  const originals = original.flatMap(bounds);
  const sentences = (input: string) => input.normalize('NFKC').split(/[。；;！？!?\r\n]|\.(?=\s|$)/u);
  const actions = sentences(evidence).flatMap(clause => actionOf(clause) ?? []);
  return splitPitchClaims(value).every(clause => {
    const proposed = bounds(clause);
    if (original.some(source => opposedModalClauses(clause, source))) return false;
    if (proposed.some(bound => !originals.some(original => matchingBound(bound, original)))) return false;
    const subject = subjectOf(clause);
    const spokenNumbers = [...clause.matchAll(new RegExp(amount, 'giu'))].map(match => unitAmount(match[2], match[3], match[1]));
    if (!proposed.length && subject && originals.some(bound => bound.subject === subject && bound.value && spokenNumbers.includes(bound.value))) return false;
    return true;
  }) && sentences(value).every(clause => {
    const action = actionOf(clause);
    if (!action) return true;
    const before = actions.filter(source => source.action === action.action);
    if (action.action === 'retain' && /(?:必须|务必|直接|must)\s*(?:销毁|destroy)/iu.test(clause)
      && !sentences(evidence).some(source => /销毁|destroy/iu.test(source))) return false;
    if ((action.blocked || action.requiresApproval) && !before.some(source => source.blocked === action.blocked
      && source.requiresApproval === action.requiresApproval)) return false;
    if (!action.allowed) return true;
    if (!before.length && /可直接|直接|允许|可以(?:.*(?:外发|报销|支付|签订))|\b(?:allowed|permitted|directly)\b/iu.test(clause)) return false;
    return !before.some(source => (source.blocked || source.requiresApproval) && !action.requiresApproval)
      || before.some(source => source.allowed && source.requiresApproval === action.requiresApproval);
  });
}

export function pitchExplicitBoundMatches(clause: string, evidence: string) {
  const proposed = bounds(clause);
  if (!proposed.length || proposed.some(bound => !bound.subject || !bound.value)) return false;
  const values = new Set(proposed.map(bound => bound.value));
  const onlyBoundAmounts = [...clause.normalize('NFKC').matchAll(new RegExp(amount, 'giu'))]
    .every(match => values.has(unitAmount(match[2], match[3], match[1])));
  const originals = splitPitchClaims(evidence).flatMap(bounds);
  return onlyBoundAmounts && proposed.every(bound => originals.some(source => matchingBound(bound, source)));
}
