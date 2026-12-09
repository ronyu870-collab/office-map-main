import { z } from 'zod';
import { privatePitchPattern, splitPitchBrief } from './brief-material';

export const MAX_PITCH_BRIEF_LENGTH = 16_000;
export const pitchIntakeSchema = z.strictObject({
  answers: z.array(z.strictObject({
    id: z.string().trim().min(1).max(64),
    value: z.string().trim().max(1000),
  })).max(16).default([]),
  materials: z.array(z.strictObject({
    name: z.string().trim().min(1).max(160),
    text: z.string().max(MAX_PITCH_BRIEF_LENGTH),
  })).max(6).default([]),
});
export type PitchIntake = z.infer<typeof pitchIntakeSchema>;

const personalNameLabel = '(?:(?:客户)?联系人(?:姓名)?|客户(?:真实姓名|实名|全名|姓名)|(?:员工|候选人|应聘者|面试者|入职人员)姓名|员工实名)';
const contactLabel = `(?:${personalNameLabel}|客户(?:手机(?:号)?|电话|邮箱|电邮)|(?:项目|客户|业务|部门)?负责人(?:手机(?:号码?)?|电话|邮箱)|联系(?:电话|方式|手机|邮箱)|电子邮件|电子邮箱|邮件地址|邮箱地址|邮箱|手机号(?:码)?|身份证(?:号|号码)?|个人(?:邮箱|电话)|微信号|(?:candidate|employee|applicant)[ \\t]+name|(?:client|customer|personal|private|contact|primary) (?:legal name|full name|name|contact|phone(?: number)?|mobile|e-?mail(?: address)?)|contact(?: person)?|point of contact|phone(?: number)?|mobile(?: number)?|e-?mail(?: address)?)`;
const identifierLabel = '(?:(?:个人|企业)?微信(?:账号|帐号|账户|号码|号|ID)?|(?<![a-z])(?:(?:(?:personal|corporate|enterprise)[ -]+)?wechat(?:[ -]+(?:account(?:[ -]+(?:id|number))?|number|handle|id))?|wx(?:id)?)(?![a-z])|银行卡(?:号|号码)?|银行账号|(?:bank|credit|debit) card(?: number)?|bank account(?: number)?|身份证(?:号码|号)?|(?:national |personal )?id (?:number|no\\.?))';
const sensitiveLabel = `(?:${contactLabel}|${identifierLabel})`;
const contactRole = '(?:(?:员工|个人|候选人|讲师|面试官)[ \\t]*|(?:employee|candidate|instructor|interviewer|(?:information|policy|data) owner) +)?';
const contactHeader = new RegExp(`^(?:${contactRole}${sensitiveLabel}|候选人)(?:\\s*[(:][^)]*\\)?)?$`, 'i');
// Interpret Markdown decoration around contact labels without rewriting public Markdown.
const fieldMark = '[*_~`|【】\\[\\]]';
const fieldOpening = `(?:${fieldMark}{1,3}[ \\t]*)?`;
const fieldDecoration = `(?:[ \\t]|${fieldMark})*`;
const fieldOperator = '(?:[:=]|是|为|改为|改成|填写为|设为|\\bis\\b)';
const fieldHeading = `${fieldDecoration}(?:[:=]${fieldDecoration})?`;
const fieldSeparator = `${fieldDecoration}(?:${fieldOperator}${fieldDecoration})?(?:\\n${fieldDecoration})*`;
const contactField = new RegExp(`${fieldOpening}(?:${contactRole}${contactLabel}${fieldDecoration}${fieldOperator}|候选人${fieldDecoration}[:=])${fieldDecoration}[^\\r\\n\\t,;，；。！？|·]*`, 'gi');
const contactHeading = new RegExp(`^([#•-]*[ \\t]*)${fieldDecoration}${sensitiveLabel}${fieldHeading}$`, 'gim');
const nameDecoration = `(?:[ \\t]|[*_~\`【】\\[\\]])*`;
const contactName = new RegExp(
  `${fieldOpening}(?:${personalNameLabel}${nameDecoration}(?:${fieldOperator})?|候选人${nameDecoration}[:=])${nameDecoration}(\\p{Script=Han}{2,4}(?:·\\p{Script=Han}{1,8})?)${nameDecoration}(?=[,，;；。！？.!?"”|(（\\n]|$)`,
  'gu',
);
const emailAddress = /(?<![\p{L}\p{N}.!#$%&'*+/=?^_`{|}~-])[\p{L}\p{N}.!#$%&'*+/=?^_`{|}~-]{1,128}[ \t]{0,8}@[ \t]{0,8}(?:[\p{L}\p{N}][\p{L}\p{N}-]{0,62}\.){1,8}[\p{L}]{2,63}/gu;
const currency = '(?:[$¥€£]|(?<![a-z])(?:CNY|RMB|USD|HKD|GBP|EUR|JPY|CAD|AUD|SGD|CHF)(?![a-z])|人民币|美元|美金|港币|港元|英镑|欧元|日元)';
const businessUnit = '(?:[万亿]?(?:元|㎡|m[²2]|sqm|平(?:方米|米))|万|亿|CNY|RMB|USD|HKD|GBP|EUR|JPY|[%‰])';
const phoneSeparator = '[ \\t.-]*(?:\\n[ \\t]*){0,2}';
const labeledPhoneSeparator = `(?:[ \\t.\\n-]|${fieldMark})*`;
const areaUnit = '(?:m2|sqm|平方米|平米)(?![a-z\\d])';
const phoneArea = `(?:\\.\\d+)?[ \\t]*${areaUnit}`;
const phoneSuffix = `(?:${phoneArea}|(?![\\p{N}]|[.,]\\d))`;
const mobileDigits = (separator: string) => `(?:\\+?86${separator})?1${separator}[3-9](?:${separator}\\d){9}`;
const labeledPhone = new RegExp(`(?<![\\p{N}.])${fieldOpening}${contactRole}${contactLabel}${fieldSeparator}${mobileDigits(labeledPhoneSeparator)}${phoneSuffix}[*_~\`]{0,3}`, 'giu');
const phoneForms = [
  `${currency}[ \\t]*${mobileDigits(phoneSeparator)}${phoneArea}`,
  `${mobileDigits(phoneSeparator)}${phoneSuffix}`,
];
const phoneNumber = new RegExp(`(?<![\\p{N}.])(?:${phoneForms.join('|')})`, 'giu');
const internationalPhone = new RegExp(`(?<![\\p{N}.])(?:\\+[1-9]\\d{7,14}|\\+[1-9]\\d{0,2}(?:[ -]?\\(\\d{2,4}\\)|[ -]\\d{1,4})(?:[ .-]\\d{2,5}){1,4})(?![ ,-]\\d)${phoneSuffix}`, 'giu');
const labeledIdentifier = new RegExp(`${fieldOpening}${identifierLabel}${fieldSeparator}(?:\\+?\\d(?:[ .-]*\\d){5,}[xX]?(?![a-z0-9_.-])|[a-z0-9][a-z0-9_.-]{2,})`, 'gi');
const longIdentifier = new RegExp(`(?<![\\p{N}.,]|\\d[ -])\\d(?:[ \\t-]*\\d){12,18}(?:[ \\t-]*[xX])?(?![\\p{N}]|[.,]\\d|[ \\t-]+\\d|[ \\t]*${businessUnit})`, 'giu');
const markdownLink = /!?\[((?:\\.|[^\[\]\\\n])*)\]\(((?:\\.|[^()\\\n]|\([^()\n]*\))*)\)/g;
const amount = '[+−-]?(?:\\d{1,3}(?:,\\d{3})+|\\d{1,3}(?:[ \\t]\\d{3})+|\\d+)(?:\\.\\d+)?';
const numberEnd = '(?!\\d|[.,]\\d)';
const businessDate = /(?<![\p{N}.,])(?<!\d{6}[ \t-])(?:19|20)\d{2}([ /-])(?:0[1-9]|1[0-2])\1(?:0[1-9]|[12]\d|3[01])(?![\p{N}]|[.,]\d)/u;
const businessNumbers = new RegExp(
  `${businessDate.source}|${currency}[ \\t\\n]*${amount}${numberEnd}(?![ \\t]*${areaUnit})|(?<![\\p{N}.,])${amount}${numberEnd}[ \\t]*(?:${currency}|[万亿]?元)`, 'giu',
);

function isBankCard(value: string) {
  const digits = [...value].map(Number).reverse();
  return digits.reduce((sum, digit, index) => sum + (index % 2 ? digit * 2 - (digit >= 5 ? 9 : 0) : digit), 0) % 10 === 0;
}

function redactNumbers(value: string) {
  return value.replace(longIdentifier, match => {
    const digits = match.replace(/[^0-9x]/gi, '');
    if (/^\d{17}x$/i.test(digits)) return '';
    if (/^\d{15,19}$/.test(digits) || /^\d{13,14}$/.test(digits) && isBankCard(digits)) return '';
    return match;
  })
    .replace(phoneNumber, '')
    .replace(internationalPhone, match => match.replace(/\D/g, '').length >= 8 ? '' : match);
}

function redactIdentifiers(value: string) {
  const text = value.replace(labeledIdentifier, '').replace(labeledPhone, '').replace(emailAddress, '');
  let current = 0;
  let safe = '';
  for (const match of text.matchAll(businessNumbers)) {
    safe += redactNumbers(text.slice(current, match.index)) + match[0];
    current = match.index + match[0].length;
  }
  return safe + redactNumbers(text.slice(current));
}

function normalizePitchText(text: string) {
  return text.normalize('NFKC').replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f\p{Cf}\ufffd]/gu, '');
}

export function isPitchContactHeader(value: string) {
  const label = normalizePitchText(value)
    .replace(/\[((?:\\.|[^[\]\\\n])*)\](?:\((?:\\.|[^()\\\n]|\([^()\\\n]*\))*\)|\[(?:\\.|[^[\]\\\n])*\])?/g, '$1')
    .replace(/<\/?(?:a|b|code|del|em|i|s|span|strong|u)(?:\s+[^<>]*)?>/gi, '')
    .replace(/[*_`~]+/g, '').replace(/\s+/g, ' ').trim();
  return contactHeader.test(label);
}

function markdownCells(raw: string) {
  const line = raw.trim();
  const cells: string[] = [];
  let start = 0;
  for (const match of line.matchAll(/\\.|(\|)/g)) {
    if (!match[1]) continue;
    cells.push(line.slice(start, match.index).trim());
    start = match.index + 1;
  }
  if (cells.length === 0) return;
  if (line.startsWith('|')) cells.shift();
  if (start < line.length) cells.push(line.slice(start).trim());
  return cells;
}

function markdownDivider(cells: string[] | undefined, width: number) {
  return cells?.length === width && cells.every(cell => /^:?-+:?$/.test(cell));
}

const markdownBlockStart = /^(?:#{1,6}(?:\s|$)|>|[`~]{3,}|(?:[-+*]|\d{1,9}[.)])\s|(?:(?:-\s*){3,}|(?:\*\s*){3,}|(?:_\s*){3,})$)/;
const markdownListMarker = /^[ \t]*(?:[-+*]|\d{1,9}[.)])[ \t]+/;

function stripMarkdownContactColumns(input: string) {
  if (!input.includes('|')) return input;
  const lines = input.split('\n').map(raw => {
    const quote = /^(?:[ \t]{0,3}>[ \t]?)+/.exec(raw)?.[0] ?? '';
    return { raw, quote, depth: quote.replace(/[ \t]/g, ''), text: raw.slice(quote.length) };
  });
  const safe: string[] = [];
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index];
    const list = markdownListMarker.exec(line.text)?.[0] ?? '';
    const nested = (i: number) => {
      const row = lines[i];
      return row?.depth === line.depth && (!list || row.text.length - row.text.trimStart().length >= list.length) ? row.text : undefined;
    };
    const heading = markdownCells(line.text.slice(list.length));
    const next = markdownCells(nested(index + 1) ?? '');
    const kept = heading?.flatMap((cell, i) => isPitchContactHeader(cell) ? [] : [i]);
    if (!heading || !next || !kept || kept.length === heading.length) {
      safe.push(line.raw);
      continue;
    }
    const retain = (cells: string[]) => kept.map(i => cells[i] ?? '');
    const write = (cells: string[], indent = ' '.repeat(list.length)) => {
      if (kept.length) safe.push(`${line.quote}${indent}| ${retain(cells).join(' | ')} |`);
    };
    const hasDivider = markdownDivider(next, heading.length);
    write(heading, list);
    if (hasDivider) {
      write(next);
      index++;
    }
    while (index + 1 < lines.length) {
      const row = nested(index + 1)?.trim();
      if (!row || markdownBlockStart.test(row)) break;
      const cells = markdownCells(row);
      if (!cells && !hasDivider) break;
      if (cells && markdownDivider(markdownCells(nested(index + 2) ?? ''), cells.length)) break;
      const values = cells ?? [row];
      if (retain(values).some(Boolean)) write(values);
      index++;
    }
  }
  return safe.join('\n');
}

export function cleanPitchText(input: string, relatedText = '') {
  const normalized = normalizePitchText(input);
  const withoutContactColumns = stripMarkdownContactColumns(normalized);
  const names = new Set([...normalized.matchAll(contactName), ...normalizePitchText(relatedText).matchAll(contactName)].map(match => match[1]));
  const withoutContactLinks = withoutContactColumns.replace(markdownLink, (link, label: string, target: string) => {
    let decoded = target;
    try { decoded = decodeURIComponent(target); } catch { /* Keep the raw target available for scanning. */ }
    return redactIdentifiers(decoded) !== decoded || /^\s*(?:mailto|tel|weixin|wechat):/i.test(decoded)
      ? (redactIdentifiers(label) === label ? label : '') : link;
  });
  // An inline email field must not turn into a standalone private-section heading after redaction.
  const withoutContactFields = withoutContactLinks.replace(contactName, '')
    .replace(contactField, field => field.search(emailAddress) < 0 ? field : '');
  let safe = redactIdentifiers(withoutContactFields).replace(contactHeading, '$1内部备注').replace(contactField, '');
  for (const name of names) safe = safe.replaceAll(name, '相关人员');
  return {
    text: splitPitchBrief(safe).text,
    privateMaterial: privatePitchPattern.test(withoutContactColumns) || privatePitchPattern.test(safe),
    redactedContact: safe !== normalized,
  };
}

export function cleanPitchIntake(intake?: PitchIntake) {
  let privateMaterial = false;
  let redactedContact = false;
  const related = pitchIntakeText(intake);
  const clean = (text: string) => {
    const result = cleanPitchText(text, related);
    privateMaterial ||= result.privateMaterial;
    redactedContact ||= result.redactedContact;
    return result;
  };
  if (!intake) return { intake, privateMaterial, redactedContact, removedMaterial: false };
  const answers = new Map<string, PitchIntake['answers'][number]>();
  for (const { id, value } of intake.answers) {
    const key = clean(id);
    const usable = clean(value).text;
    if (usable && key.text && !key.redactedContact && !key.privateMaterial) answers.set(id, { id, value: usable });
  }
  const materials = new Map<string, PitchIntake['materials'][number]>();
  for (const material of intake.materials) {
    const label = clean(material.name);
    const usable = clean(material.text).text;
    if (label.privateMaterial) continue;
    if (usable && !materials.has(usable)) materials.set(usable, { ...material, name: label.text || '—', text: usable });
  }
  return {
    intake: { answers: [...answers.values()], materials: [...materials.values()] },
    privateMaterial, redactedContact, removedMaterial: materials.size < intake.materials.length,
  };
}

export function pitchIntakeText(intake?: PitchIntake) {
  return [...(intake?.answers ?? []).map(({ value }) => value), ...(intake?.materials ?? []).map(({ text }) => text)].join('\n');
}
