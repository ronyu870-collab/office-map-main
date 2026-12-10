import { stripPitchOfficeBudgets } from './brief-material';
import { pitchModelInstruction } from './copy-guard';
import { cleanPitchText, isPitchContactHeader, matchingPitchText } from './intake';
import { readMarkdown } from './markdown-structure';

type PlaceholderKind = 'BUDGET' | 'PRIVATE' | 'CONTACT';
export type PitchPlaceholderMap = Map<string, { kind: PlaceholderKind; publicBudget?: string }>;

const placeholder = /\{\{REDACTED_(?:BUDGET|PRIVATE|CONTACT)_[1-9]\d{0,8}\}\}/g;
const reservedMarker = /\{\{\s*REDACTED_[\w-]+\s*\}\}/gi;

export function isPitchPlaceholder(value: string, kind?: PlaceholderKind) {
  return value.match(placeholder)?.[0] === value && (!kind || value.startsWith(`{{REDACTED_${kind}_`));
}

export function withoutPitchPlaceholders(value: string) {
  return matchingPitchText(value.replace(/\p{Cf}/gu, '')).replace(reservedMarker);
}

export function hasInvalidPitchPlaceholder(value: string) {
  const clean = value.replace(/\p{Cf}/gu, '');
  const { normalized, source } = matchingPitchText(clean);
  return [...normalized.matchAll(reservedMarker)].some(match => clean !== value
    || !isPitchPlaceholder(source(match.index, match.index + match[0].length)));
}

export function pitchWritingSafetyText(value: string) {
  const withoutContactFields = value.replace(
    /(^|[\n;；,，。!?！？])([ \t]*[\p{L}][\p{L} -]{0,63})[:：][ \t]*\{\{REDACTED_CONTACT_[1-9]\d{0,8}\}\}(?=[ \t]*(?:$|[\n;；,，。!?！？]))/gu,
    (field, boundary, label) => isPitchContactHeader(label) ? boundary : field,
  );
  return withoutPitchPlaceholders(withoutContactFields);
}

function explicitPersonLabels(text: string) {
  return text.replace(/\p{Cf}/gu, '').replace(/(^|[\n|;；,，。\t])([ \t#>*_~`-]*)(?:成员)?姓名(?=[ \t*_~`]*[:：=|,，\t\n]|$)/g, '$1$2员工姓名');
}

export function cleanPitchModelContacts(input: string, relatedText = '') {
  return cleanPitchText(explicitPersonLabels(input), explicitPersonLabels(relatedText));
}

function visibleModelText(clean: string) {
  const { lines, metadataTitle } = readMarkdown(clean);
  const visible = [...(metadataTitle ? [`# ${metadataTitle}`] : []), ...lines];
  return visible.map(line => line.split(/(?<=[。；;！？!?])/u)
    .filter(part => !pitchModelInstruction.test(part)).join('')).join('\n');
}

export function publicPitchModelText(input: string, office = false, relatedText = '') {
  const clean = cleanPitchModelContacts(withoutPitchPlaceholders(input), relatedText).text;
  return stripPitchOfficeBudgets(visibleModelText(clean), office).text;
}

const publicBudgetLabel = /^(?:公开|对外|对客|可对客)(?:商办|写字楼|办公(?:选址|租赁)?|办公室(?:租赁)?|租户|租赁|租金|业务){0,3}(?:总|月度|年度|租期)?预算|^(?:public|client-facing) (?:(?:office|tenant|lease|rent|occupancy|annual|monthly|total) ){0,4}budget/i;
const budgetValue = /^(?:(?:每[年月日天]|[年月]度|全年|全期)\s*)?(?:(?:人民币|港币|美元|欧元|RMB|CNY|USD|HKD|EUR|[¥$€£])\s*)?(?:\d{1,3}(?:,\d{3}){1,3}|\d{1,10})(?:\.\d{1,4})?\s*(?:(?:[万亿千]?(?:元|块)|[万亿千]|人民币|港币|美元|欧元|RMB|CNY|USD|HKD|EUR|[kmb])\s*)?(?:[/每]\s*(?:年|月|日|天|平(?:方米|米)?|m2)(?:\s*[/每]\s*(?:月|日|天))?)?$/i;

function publicBudgetFromClause(original: string) {
  const plain = original.normalize('NFKC').trim().replace(/^[#>*_`~\s-]+|[*_`~]+$/g, '');
  const label = publicBudgetLabel.exec(plain);
  if (!label) return;
  const value = plain.slice(label[0].length).replace(/^\s*(?:[:=是为])\s*/, '').trim();
  const integralDigits = value.match(/\d+(?:,\d{3})*/)?.[0].replace(/,/g, '').length ?? 0;
  return integralDigits <= 10 && budgetValue.test(value) ? value : undefined;
}

export function redactPitchForModel(input: string, office = false, relatedText = '', placeholders: PitchPlaceholderMap = new Map()) {
  // Values supplied by a user cannot claim identifiers in this request's map.
  const original = matchingPitchText(input.replace(/\p{Cf}/gu, '')).replace(reservedMarker);
  const inserted: string[] = [];
  const issue = (kind: PlaceholderKind, publicBudget?: string) => {
    const id = `{{REDACTED_${kind}_${placeholders.size + 1}}}`;
    placeholders.set(id, { kind, publicBudget });
    inserted.push(id);
    return id;
  };
  const cleaned = cleanPitchText(explicitPersonLabels(original), explicitPersonLabels(relatedText), {
    contact: () => issue('CONTACT'), private: () => issue('PRIVATE'),
  }).text;
  const candidate = stripPitchOfficeBudgets(visibleModelText(cleaned), office,
    clause => issue('BUDGET', publicBudgetFromClause(clause))).text;
  const baseline = publicPitchModelText(original, office, relatedText);
  const comparable = (value: string) => value.replace(/\s+/g, ' ').trim();
  // Keep the same public projection if a marker changed Markdown or budget parsing.
  const result = comparable(withoutPitchPlaceholders(candidate)) === comparable(baseline)
    ? candidate : [baseline, ...inserted].filter(Boolean).join('\n');
  return { text: result, placeholders };
}

export function restorePitchPlaceholders(text: string, placeholders?: ReadonlyMap<string, { kind: PlaceholderKind; publicBudget?: string }>) {
  const clean = text.replace(/\p{Cf}/gu, '');
  const { normalized, source } = matchingPitchText(clean);
  let output = '';
  let cursor = 0;
  for (const { 0: token, index } of normalized.matchAll(reservedMarker)) {
    const end = index + token.length;
    const raw = source(index, end);
    const entry = clean === text && raw === token ? placeholders?.get(raw) : undefined;
    const before = normalized.slice(0, index);
    const after = normalized.slice(end);
    const joinedNumber = /(?:[\p{N}+−%‰\p{Sc}]|\d[.,])$/u.test(before) || /^(?:[\p{N}元万亿千块%‰\p{Sc}]|[.,]\d)/u.test(after);
    output += source(cursor, index);
    if (!joinedNumber && entry?.kind === 'BUDGET' && entry.publicBudget) output += entry.publicBudget;
    cursor = end;
  }
  return (output + source(cursor, normalized.length)).trim();
}
