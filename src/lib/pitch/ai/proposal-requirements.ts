export type ProposalRange = {
  min: number | null;
  max: number | null;
  target: number | null;
  hardMin: boolean;
  hardMax: boolean;
  exclusiveMin?: boolean;
  exclusiveMax?: boolean;
  implicitCeiling?: boolean;
  hardLower?: { value: number; exclusive: boolean };
  hardUpper?: { value: number; exclusive: boolean };
  raw: string;
};

export type ProposalArea = ProposalRange & {
  basis: "gross" | "usable" | "office" | "leasable" | null;
};

export type ProposalBudget = ProposalRange & {
  unit: "total" | "sqm";
  period: "day" | "month" | "year" | null;
  basis: "asking" | "net-effective" | "all-in" | "unknown";
  tax?: "included" | "excluded";
  managementFee?: "included" | "excluded";
};

export type ProposalRequirements = {
  area: ProposalArea | null;
  budget: ProposalBudget | null;
  ambiguities: string[];
};

export type ProposalRequirementText = { kind: "area" | "budget"; text: string };

const amount = String.raw`(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?`;
const areaUnit = String.raw`(?:平方米|平米|m2|sq\.?\s*m\.?|sqm|square\s+met(?:er|re)s?)`;
const moneyUnit = String.raw`(?:万元|万|元|RMB|CNY)`;
const currencyPrefix = String.raw`(?:人民币|RMB|CNY|¥)`;
const interval = String.raw`(?:至|到|[-–—~～]|\bto\b|\band\b)`;
const qualifier = String.raw`(?:不低于|不得低于|不得少于|至少|不少于|不高于|不超过|不得超过|不得高于|不得多于|不可超过|不能超过|最多|至多|上限(?:为)?|下限(?:为)?|低于|高于|超过|严格控制在|必须(?:在)?|只能在|可接受|约(?:为)?|大约|目标(?:为)?|at\s+least|at\s+most|up\s+to|between|around|about|approximately|under|over|<=|>=|≤|≥|<|>)`;
const suffix = String.raw`(?:左右|以内|以上|以下|之间)`;
const areaBasis = String.raw`(?:套内(?:使用)?|建筑|使用|办公|租用|计租|可租|租赁|gross|usable|office|leasable|rentable)`;
const areaPrefix = String.raw`(?:(?:需求|选址|拟租)(?:${areaBasis})?面积|面积(?:需求|要求)?|(?:${areaBasis})面积|(?:拟租|租用|计租)|(?:(?:${areaBasis})\s+)?(?:floor\s+)?area)`;
const periodWord = String.raw`(?:月(?:度)?|天|日|年(?:度)?|month|day|year|mo|yr)`;
const periodPrefix = String.raw`(?:月租|房租|每月|月度|年度|年租|每年|每日|每天|per\s+(?:month|day|year)|monthly|daily|annual(?:ly)?)`;
const feeVerb = String.raw`(?:不得包含|不得包括|不得含|不包含|不包括|不含|未含|未|包含|包括|含)`;
const feeObject = String.raw`(?:税(?:费)?|物业(?:管理)?费(?:用)?)`;
const feeObjects = String.raw`${feeObject}(?:\s*(?:和|及|与|以及|、|,)\s*${feeObject})?`;
const feePhrase = String.raw`${feeVerb}\s*${feeObjects}`;
const feeLead = String.raw`(?:(?:必须|需要|要求|须|应|需)\s*)?${feePhrase}`;
const costBasis = String.raw`(?:净有效租金|报价租金|挂牌租金|报价|${feePhrase}|全包|总占用成本|租金|房租|租赁成本|net\s+effective(?:\s+rent)?|asking(?:\s+rent)?|all[-\s]in|base\s+rent)`;
const budgetPrefix = String.raw`(?:${periodPrefix}\s*)?(?:${costBasis}\s*){0,3}(?:预算|budget)(?:\s*${periodPrefix})?(?:\s*${costBasis}){0,3}`;
const moneySuffix = String.raw`(?:(?:\s*\/\s*|\s+per\s+|每)${areaUnit})?(?:(?:\s*[/·]\s*每?|\s+per\s+|每)${periodWord})?`;
const startNumber = String.raw`(?<![-−+\d.])(?<!\d[.,])`;
const numericalPhrase = String.raw`(?:负\s*)?[+\-−]?(?:\d[\d.,]*|[零一二两三四五六七八九十百千万亿点]+(?=\s*(?:${areaUnit}|${moneyUnit}|块)))`;

const areaExpression = new RegExp(
  String.raw`(?<![\d/])(?<prefix>${areaPrefix})?\s*[:：]?\s*(?<qualifier>${qualifier})?\s*(?:为\s*)?${startNumber}(?<first>${amount})(?:\s*${areaUnit})?(?:\s*(?<joiner>${interval})\s*(?<last>${amount}))?\s*${areaUnit}(?![a-z0-9])(?:\s*(?<suffix>${suffix}))?`,
  "giu",
);
const budgetExpression = new RegExp(
  String.raw`(?<![\d/])(?<prefix>${budgetPrefix}|(?:${periodPrefix}\s*)?${costBasis})?\s*[:：]?\s*(?<qualifier>${qualifier})?\s*(?:为\s*)?(?<currency>${currencyPrefix})?\s*${startNumber}(?<first>${amount})\s*(?<firstUnit>${moneyUnit})?(?:\s*(?<joiner>${interval})\s*(?:${currencyPrefix}\s*)?(?<last>${amount})\s*(?<lastUnit>${moneyUnit})?)?(?<unit>${moneySuffix})(?:\s*(?<suffix>${suffix}))?(?:\s*[（(](?<basis>(?:(?:${costBasis}|${feeLead})\s*[,，、]?\s*){1,3})[）)])?(?<fees>(?:\s*[,、]?\s*${feeLead}){1,3})?`,
  "giu",
);
const areaAnchor = new RegExp(String.raw`${areaPrefix}\s*[:：]?\s*(?:${qualifier})?\s*(?:为\s*)?${numericalPhrase}`, "giu");
const budgetAnchor = new RegExp(String.raw`${budgetPrefix}\s*[:：]?\s*(?:${qualifier})?\s*(?:为\s*)?(?:${currencyPrefix})?\s*${numericalPhrase}`, "giu");
const feeAnchor = new RegExp(String.raw`(?:${feeLead}|${feeObjects}\s*(?:不含在内|须另计|另计|计入预算))`, "giu");

// Keep the original expression, including full-width digits and units, alongside normalized values.
function normalizeWithOffsets(text: string) {
  let normalized = "";
  let position = 0;
  const starts: number[] = [];
  const ends: number[] = [];
  for (const char of text) {
    const value = char.normalize("NFKC");
    for (let index = 0; index < value.length; index++) {
      starts.push(position);
      ends.push(position + char.length);
    }
    normalized += value;
    position += char.length;
  }
  return { normalized, original: (index: number, length: number) => text.slice(starts[index], ends[index + length - 1]).trim() };
}

function range(match: RegExpMatchArray, raw: string, firstScale = 1, lastScale = 1, defaultCeiling = false): ProposalRange | null {
  const groups = match.groups!;
  const qualifier = groups.qualifier ?? "";
  const end = groups.suffix ?? "";
  const scaled = (value: string, scale: number) => Number(value.replaceAll(",", "") + (scale === 10_000 ? "e4" : ""));
  const first = scaled(groups.first, firstScale);
  const last = groups.last ? scaled(groups.last, lastScale) : null;
  if (!Number.isSafeInteger(Math.trunc(first)) || first <= 0 || (last !== null && (!Number.isSafeInteger(Math.trunc(last)) || last < first))) return null;
  const hardRange = /必须|只能|严格/.test(qualifier);
  const maximum = /^(?:不高于|不超过|不得超过|不得高于|不得多于|不可超过|不能超过|最多|至多|上限|低于|at\s+most|up\s+to|under|<|≤)/i.test(qualifier) || /^(?:以内|以下)$/.test(end);
  const minimum = /^(?:不低于|不得低于|不得少于|至少|不少于|下限|高于|超过|at\s+least|over|>|≥)/i.test(qualifier) || end === "以上";
  const approximate = /约|目标|around|about|approximately/i.test(qualifier) || end === "左右";
  if ((maximum && minimum) || (last !== null && (minimum || maximum)) || (/^and$/i.test(groups.joiner ?? "") && !/^between$/i.test(qualifier))) return null;
  if (last !== null) return { min: first, max: last, target: null, hardMin: hardRange, hardMax: hardRange, raw };
  if (minimum) return { min: first, max: null, target: null, hardMin: true, hardMax: false, exclusiveMin: /^(?:高于|超过|over|>)$/i.test(qualifier), raw };
  if (maximum || (defaultCeiling && !approximate)) return {
    min: null, max: first, target: null, hardMin: false, hardMax: true, exclusiveMax: /^(?:低于|under|<)$/i.test(qualifier),
    ...(!maximum ? { implicitCeiling: true } : {}), raw,
  };
  return { min: first, max: first, target: first, hardMin: hardRange, hardMax: hardRange, raw };
}

function requestedAreaBasis(prefix: string): ProposalArea["basis"] {
  if (/建筑|gross/i.test(prefix)) return "gross";
  if (/套内|使用|usable/i.test(prefix)) return "usable";
  if (/办公|office/i.test(prefix)) return "office";
  if (/拟租|租用|计租|可租|租赁|leasable|rentable/i.test(prefix)) return "leasable";
  return null;
}

function parseBudget(match: RegExpMatchArray, raw: string): ProposalBudget | null {
  const { prefix = "", basis = "", fees = "", currency, firstUnit, last, lastUnit, unit, qualifier: marker = "" } = match.groups!;
  if ((!prefix && !marker) || (!currency && !firstUnit && !lastUnit)) return null;
  const scale = (unit?: string) => unit?.startsWith("万") ? 10_000 : 1;
  const details = range(match, raw, scale(firstUnit || lastUnit), scale(lastUnit || firstUnit), true);
  if (!details || (last && !lastUnit && firstUnit !== undefined && !unit && !currency)) return null;
  const qualifiers = `${prefix} ${basis} ${fees}`;
  const periodOf = (text = "") => /月|month|^mo$/i.test(text) ? "month" : /年|annual|year|^yr$/i.test(text) ? "year"
    : /天|日|day|daily/i.test(text) ? "day" : null;
  const periodFromRate = periodOf(unit.match(new RegExp(`(${periodWord})$`, "i"))?.[1]);
  const statedPeriods = [...new Set([...qualifiers.matchAll(new RegExp(periodPrefix, "gi"))]
    .map(found => periodOf(found[0])).filter(period => period !== null))];
  if (statedPeriods.length > 1 || (periodFromRate && statedPeriods.length && periodFromRate !== statedPeriods[0])) return null;
  const period = periodFromRate ?? statedPeriods[0] ?? null;
  const allIn = /全包|总占用成本|all[-\s]in/i.test(qualifiers);
  const feeMatches = [...qualifiers.matchAll(new RegExp(String.raw`(?<verb>${feeVerb})\s*(?<objects>${feeObjects})`, "giu"))];
  const feeRules = (object: RegExp) => feeMatches.filter(match => object.test(match.groups!.objects))
    .map(match => /^[不未]/.test(match.groups!.verb) ? "excluded" : "included");
  const taxRules = feeRules(/税/);
  const managementRules = feeRules(/物业/);
  const taxExcluded = taxRules.includes("excluded");
  const taxIncluded = allIn || taxRules.includes("included");
  const managementExcluded = managementRules.includes("excluded");
  const managementIncluded = allIn || managementRules.includes("included");
  const netEffective = /净有效|net\s+effective/i.test(qualifiers);
  const asking = /报价|挂牌|asking|base\s+rent/i.test(qualifiers);
  if ((taxExcluded && taxIncluded) || (managementExcluded && managementIncluded) || (netEffective && (asking || allIn))) return null;
  const tax = taxExcluded ? "excluded" : taxIncluded ? "included" : undefined;
  const managementFee = managementExcluded ? "excluded" : managementIncluded ? "included" : undefined;
  const priceBasis = /净有效|net\s+effective/i.test(qualifiers) ? "net-effective"
    : allIn || managementFee === "included" ? "all-in"
    : /报价|挂牌|月租|房租|租金|asking|base\s+rent/i.test(qualifiers) ? "asking" : "unknown";
  return {
    ...details, unit: new RegExp(areaUnit, "i").test(unit) ? "sqm" : "total", period, basis: priceBasis,
    ...(tax ? { tax } : {}), ...(managementFee ? { managementFee } : {}),
  };
}

function mergeRanges(left: ProposalRange, right: ProposalRange): ProposalRange | null {
  if (left.implicitCeiling && right.max !== null && right.hardMax && !right.implicitCeiling) {
    left = { ...left, min: left.max, target: left.max, hardMax: false, implicitCeiling: false };
  }
  if (right.implicitCeiling && left.max !== null && left.hardMax && !left.implicitCeiling) {
    right = { ...right, min: right.max, target: right.max, hardMax: false, implicitCeiling: false };
  }
  const target = left.target ?? right.target;
  if (left.target !== null && right.target !== null && left.target !== right.target) return null;
  const limits = [left, right].filter(value => value.target === null || value.hardMin || value.hardMax);
  if (!limits.length) return left;
  const min = Math.max(...limits.map(value => value.min ?? -Infinity));
  const max = Math.min(...limits.map(value => value.max ?? Infinity));
  const exclusiveMin = limits.some(value => value.min === min && value.exclusiveMin);
  const exclusiveMax = limits.some(value => value.max === max && value.exclusiveMax);
  if (min > max || (min === max && (exclusiveMin || exclusiveMax)) || (target !== null && (target < min || target > max))) return null;
  const lower = limits.flatMap(value => value.hardLower ? [value.hardLower]
    : value.hardMin && value.min !== null ? [{ value: value.min, exclusive: !!value.exclusiveMin }] : []);
  const upper = limits.flatMap(value => value.hardUpper ? [value.hardUpper]
    : value.hardMax && value.max !== null ? [{ value: value.max, exclusive: !!value.exclusiveMax }] : []);
  const hardLower = lower.sort((a, b) => b.value - a.value || Number(b.exclusive) - Number(a.exclusive))[0];
  const hardUpper = upper.sort((a, b) => a.value - b.value || Number(b.exclusive) - Number(a.exclusive))[0];
  return {
    min: Number.isFinite(min) ? min : null, max: Number.isFinite(max) ? max : null, target,
    hardMin: limits.some(value => value.min === min && value.hardMin),
    hardMax: limits.some(value => value.max === max && value.hardMax),
    exclusiveMin, exclusiveMax, ...(hardLower ? { hardLower } : {}), ...(hardUpper ? { hardUpper } : {}),
    raw: `${left.raw} / ${right.raw}`,
  };
}

export function readProposalRequirements(question: string): ProposalRequirements & { original: ProposalRequirementText[] } {
  const { normalized, original } = normalizeWithOffsets(question);
  const result: ProposalRequirements = { area: null, budget: null, ambiguities: [] };
  const originals: ProposalRequirementText[] = [];
  const rejected = new Set<"area" | "budget">();
  const spans = { area: [] as [number, number][], budget: [] as [number, number][] };
  const append = (kind: "area" | "budget", text: string) => {
    if (!originals.some(value => value.kind === kind && value.text === text)) originals.push({ kind, text });
  };
  const reject = (kind: "area" | "budget") => {
    rejected.add(kind);
    result[kind] = null;
  };
  for (const match of normalized.matchAll(areaExpression)) {
    const before = normalized.slice(0, match.index).split(/[,，;；。!?\n]/u).at(-1) ?? "";
    if (/候选楼|已披露|现有|空置|标准层|总建|已租|成交/.test(before) && !match.groups!.qualifier
      && !/需求|拟租|选址/.test(match.groups!.prefix ?? "")) {
      spans.area.push([match.index!, match.index! + match[0].length]);
      continue;
    }
    spans.area.push([match.index!, match.index! + match[0].length]);
    const raw = original(match.index!, match[0].length);
    append("area", raw);
    if (rejected.has("area")) continue;
    const value = range(match, raw);
    const basis = requestedAreaBasis(match.groups!.prefix ?? "");
    const prior = result.area;
    const merged = value && prior ? mergeRanges(prior, value) : value;
    if (!merged || (prior?.basis && basis && prior.basis !== basis)) reject("area");
    else result.area = { ...merged, basis: basis ?? prior?.basis ?? null };
  }
  for (const match of normalized.matchAll(budgetExpression)) {
    const groups = match.groups!;
    if ((!groups.prefix && !groups.qualifier) || (!groups.currency && !groups.firstUnit && !groups.lastUnit)) continue;
    const end = match.index! + match[0].length;
    spans.budget.push([match.index!, end]);
    const raw = original(match.index!, match[0].length);
    append("budget", raw);
    if (rejected.has("budget")) continue;
    const value = parseBudget(match, raw);
    const prior = result.budget;
    const merged = value && prior ? mergeRanges(prior, value) : value;
    if (!value || !merged || /^\s*[/⁄]/.test(normalized.slice(end)) || (prior && (prior.unit !== value.unit || prior.period !== value.period || prior.basis !== value.basis
      || prior.tax !== value.tax || prior.managementFee !== value.managementFee))) reject("budget");
    else result.budget = { ...value, ...merged };
  }
  for (const [kind, anchor] of [["area", areaAnchor], ["budget", budgetAnchor]] as const) {
    for (const match of normalized.matchAll(anchor)) {
      const start = match.index!;
      const end = start + match[0].length;
      if (spans[kind].some(([left, right]) => left <= start && end <= right)) continue;
      append(kind, original(start, match[0].length));
      reject(kind);
    }
  }
  if (originals.some(value => value.kind === "budget")) {
    for (const match of normalized.matchAll(feeAnchor)) {
      const start = match.index!;
      if (spans.budget.some(([left, right]) => left <= start && start + match[0].length <= right)) continue;
      append("budget", original(start, match[0].length));
      reject("budget");
    }
  }
  if (rejected.has("area")) result.ambiguities.push("area-conflict");
  if (rejected.has("budget")) result.ambiguities.push("budget-conflict");
  if (result.budget && !result.budget.period) result.ambiguities.push("budget-period");
  if (result.budget?.basis === "unknown") result.ambiguities.push("budget-basis");
  return { ...result, original: originals.slice(0, 8) };
}
