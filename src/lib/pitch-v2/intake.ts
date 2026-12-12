import { redactConfidentialPitchText, redactedPitchFragment, pitchRedactionLocations, pitchRedactionSummary, pitchRedactionSummarySchema, type PitchRedactionLocation } from './redaction';
import { z } from 'zod';

export const MAX_PITCH_BRIEF_LENGTH = 16_000;
export const MAX_PITCH_MATERIAL_LENGTH = 120_000;
export const pitchIntakeSchema = z.strictObject({
  uploadedPhotoCount: z.number().int().min(1).max(6).optional(),
  answers: z.array(z.strictObject({
    id: z.string().trim().min(1).max(64),
    value: z.string().trim().max(1000),
  })).max(16).default([]),
  materials: z.array(z.strictObject({
    name: z.string().trim().min(1).max(160),
    text: z.string().max(MAX_PITCH_MATERIAL_LENGTH),
    redaction: pitchRedactionSummarySchema.optional(),
    updatedAt: z.number().int().nonnegative().max(8_640_000_000_000_000).optional(),
  })).max(6).default([]),
});
export type PitchIntake = z.infer<typeof pitchIntakeSchema>;

const personalNameLabel = '(?:(?:客户)?联系人(?:姓名)?|客户(?:真实姓名|实名|全名|姓名)|(?:员工|候选人|应聘者|面试者|入职人员)姓名|员工实名)';
const contactLabel = `(?:${personalNameLabel}|客户(?:手机(?:号)?|电话|邮箱|电邮)|(?:项目|客户|业务|部门)?负责人(?:手机(?:号码?)?|电话|邮箱)|联系(?:电话|方式|手机|邮箱)|电子邮件|电子邮箱|邮件地址|邮箱地址|邮箱|手机(?:号码?)?|身份证(?:号|号码)?|个人(?:邮箱|电话)|微信号|(?:candidate|employee|applicant)[ \\t]+name|(?:client|customer|personal|private|contact|primary) (?:legal name|full name|name|contact|phone(?: number)?|mobile|e-?mail(?: address)?)|contact(?: person)?|point of contact|phone(?: number)?|mobile(?: number)?|e-?mail(?: address)?)`;
const identifierLabel = '(?:(?:个人|企业)?微信(?:账号|帐号|账户|号码|号|ID)?|(?<![a-z])(?:(?:(?:personal|corporate|enterprise)[ -]+)?wechat(?:[ -]+(?:account(?:[ -]+(?:id|number))?|number|handle|id))?|wx(?:id)?)(?![a-z])|银行卡(?:号|号码)?|银行账号|(?:bank|credit|debit) card(?: number)?|bank account(?: number)?|身份证(?:号码|号)?|(?:national |personal )?id (?:number|no\\.?))';
const sensitiveLabel = `(?:${contactLabel}|${identifierLabel})`;
const contactRole = '(?:(?:员工|个人|候选人|讲师|面试官)[ \\t]*|(?:employee|candidate|instructor|interviewer|(?:information|policy|data) owner) +)?';
const contactHeader = new RegExp(`^(?:${contactRole}${sensitiveLabel}|候选人)(?:\\s*[(:][^)]*\\)?)?$`, 'i');
// Interpret Markdown decoration around contact labels without rewriting public Markdown.
const fieldMark = '[*_~`|【】\\[\\]]';
const fieldOpening = `(?:${fieldMark}{1,3}[ \\t]*)?`;
const fieldDecoration = `(?:[ \\t]|${fieldMark})*`;
const fieldOperator = '(?:[:=]|是|为|改为|改成|填写为|设为|\\bis\\b)';
const fieldSeparator = `${fieldDecoration}(?:${fieldOperator}${fieldDecoration})?(?:\\n${fieldDecoration})*`;
const contactField = new RegExp(`${fieldOpening}(?:${contactRole}${contactLabel}${fieldDecoration}${fieldOperator}|候选人${fieldDecoration}[:=])${fieldDecoration}[^\\r\\n\\t,;，；。！？!?|·]*`, 'gi');
const nameDecoration = `(?:[ \\t]|[*_~\`【】\\[\\]])*`;
const nameAfterOperator = `${nameDecoration}(?:\\n${nameDecoration}){0,2}`;
const personInCharge = `(?:项目|客户)负责人(?:姓名)?${nameDecoration}${fieldOperator}${nameAfterOperator}`
  + '(?!\\p{Script=Han}{0,3}(?:团队|部门|中心|组|部)(?!\\p{Script=Han}))';
const contactName = new RegExp(
  `${fieldOpening}(?:${personalNameLabel}${nameDecoration}(?:${fieldOperator}${nameAfterOperator})?|候选人${nameDecoration}[:=]${nameAfterOperator}|${personInCharge})(\\p{Script=Han}{2,4}(?:·\\p{Script=Han}{1,8})?)${nameDecoration}(?=[,;:、。！？.!?"”|(/\\n]|$)`,
  'gu',
);
const personalRole = '(?:候选人|应聘者|面试者|员工|入职人员)';
const surname = '(?:欧阳|司马|上官|诸葛|司徒|慕容|[赵钱孙李周吴郑王冯陈卫蒋沈韩杨朱秦许何吕施张孔曹严华金魏陶姜谢邹苏潘葛范彭鲁韦马苗方俞任袁柳唐罗薛伍余顾孟黄萧姚邵汪毛成戴宋杜阮贺雷倪汤滕殷毕郝安常傅齐康元卜平夏洪崔龚程邢裴陆白牛曾田叶邓梁郭林钟徐谭胡卢丁肖黎廖邱赖石熊贾万莫蓝包关柯游龙温文闫阎易冷祝付梅穆甘应])';
// Use a surname and a name boundary so ordinary role labels remain intact.
const inlineContactName = new RegExp(
  `${personalRole}[ \\t]*(?!关系|关怀|安全|安排|周报|文档|文化|工作)(${surname}\\p{Script=Han}{1,2}?)(?=(?:已|未)?(?:通过|参加|进入|完成|提交|确认|负责|出席|入职|离职|获选|被录用|获聘|将|于)|[\\s\\p{P}]|$)`,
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
const maskedContact = new RegExp(
  `${fieldOpening}(?:${contactRole}${sensitiveLabel})${fieldDecoration}${fieldOperator}${fieldDecoration}`
  + '[*_~`\\[【]*(?:已(?:脱敏|隐藏|删去)|redacted|masked|\\d{0,6}[*×✱]{3,}\\d{0,4})[*_~`\\]】]*(?=[ \\t]*(?:$|[,;，；。！？!?|]))', 'gim');
const shortHandle = new RegExp(`${fieldOpening}${identifierLabel}${fieldDecoration}[:=]${fieldDecoration}[a-z0-9]{1,2}(?![a-z0-9_.-])`, 'gi');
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

// A compatibility fold can expand a glyph (e.g. ㎡). Keep each resulting UTF-16
// offset tied to its original glyph so edits never rewrite surrounding copy.
const pitchGraphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

export function matchingPitchText(text: string) {
  const normalized = text.normalize('NFKC');
  let boundaries: { starts: number[]; ends: number[] } | undefined;
  function offsets() {
    if (boundaries) return boundaries;
    const starts: number[] = [];
    const ends: number[] = [];
    for (const { segment, index } of pitchGraphemes.segment(text)) {
      for (let offset = 0, length = segment.normalize('NFKC').length; offset < length; offset++) {
        starts.push(index);
        ends.push(index + segment.length);
      }
    }
    return boundaries = { starts, ends };
  }
  const from = (index: number) => normalized === text ? index : offsets().starts[index] ?? text.length;
  const through = (index: number) => normalized === text ? index : offsets().ends[index - 1] ?? 0;
  const source = (start: number, end: number) => end <= start ? ''
    : start === 0 && end === normalized.length ? text : text.slice(from(start), through(end));

  function replace(pattern: RegExp, replacement = '', remove: (match: string) => boolean = () => true) {
    let safe = '';
    let cursor = 0;
    for (const match of normalized.matchAll(pattern)) {
      if (!remove(match[0])) continue;
      const start = from(match.index);
      if (start < cursor) continue;
      safe += text.slice(cursor, start) + replacement;
      cursor = through(match.index + match[0].length);
    }
    return safe + text.slice(cursor);
  }
  return { normalized, source, replace };
}

function redactNumbers(value: string) {
  const withoutIds = matchingPitchText(value).replace(longIdentifier, '', match => {
    const digits = match.replace(/[^0-9x]/gi, '');
    return /^\d{17}x$/i.test(digits) || /^\d{15,19}$/.test(digits)
      || /^\d{13,14}$/.test(digits) && isBankCard(digits);
  });
  const withoutPhones = matchingPitchText(withoutIds).replace(phoneNumber);
  return matchingPitchText(withoutPhones).replace(internationalPhone, '', match => match.replace(/\D/g, '').length >= 8);
}

function redactIdentifiers(value: string) {
  const withoutLabels = matchingPitchText(matchingPitchText(value).replace(labeledIdentifier)).replace(shortHandle);
  const withoutPhones = matchingPitchText(withoutLabels).replace(labeledPhone);
  const text = matchingPitchText(matchingPitchText(withoutPhones).replace(emailAddress));
  let current = 0;
  let safe = '';
  for (const match of text.normalized.matchAll(businessNumbers)) {
    safe += redactNumbers(text.source(current, match.index)) + text.source(match.index, match.index + match[0].length);
    current = match.index + match[0].length;
  }
  return safe + redactNumbers(text.source(current, text.normalized.length));
}

function cleanControls(text: string) {
  return text.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f\p{Cf}\ufffd]/gu, '');
}

const residueLabel = new RegExp(`^(?:(?:${contactRole}${sensitiveLabel}|相关人员|联系资料|联系方式|手机|电话|姓名|联络方式)(?=$|[\\s:：,，、;；。.!?！？|｜()（）\\[\\]【】])|(?:HR|人事|人力资源(?:部|团队)?)(?=$|[\\s:：,，、;；。.!?！？|｜()（）]))`, 'i');
const residueEdge = /^[\s#>*_~`+.,，、;；:：!?！？。|｜·/()（）\[\]【】—–-]+/u;
const fieldTail = new RegExp(`(?:^|[\\s,，、;；:：|｜])(?:请\\s*)?(?:${contactRole}${sensitiveLabel}|手机|电话|姓名)[\\s#>*_~\`.,，、;；:：!?！？。|｜·/()（）\\[\\]【】—–-]*$`, 'i');

export function isPitchContactResidue(value: string, changed = false) {
  let text = value.normalize('NFKC').replace(/^\s*(?:\d+[.)、]|[一二三四五六七八九十]+、)\s*/, '');
  if (!changed && /^(?:HR|人事|人力资源(?:部|团队)?|姓名)$/i.test(text.replace(residueEdge, '').trim())) return false;
  if (!residueLabel.test(text.replace(residueEdge, ''))) return false;
  while (text) {
    const next = text.replace(residueEdge, '').replace(residueLabel, '');
    if (next === text) return false;
    text = next;
  }
  return true;
}

function cleanContactResidues(text: string, originals: ReadonlySet<string>) {
  return text.split('\n').flatMap(line => {
    if (isPitchContactResidue(line, !originals.has(line))) return [];
    // Only trim orphan separators on lines changed by redaction. Keep Markdown
    // column boundaries and punctuation that still belongs to authored copy.
    if (originals.has(line)) return [line];
    const punctuation = line.replace(/[,，、;；:：]+[ \t]*(?=[。！？.!?])|([,，、;；:：])(?:[ \t]*[,，、;；:：])+/gu, '$1');
    if (/(?:^\s*[|｜>]|\t)/.test(line)) return [punctuation];
    const clean = punctuation.replace(fieldTail, '').replace(/[\s,，、;；:：|｜·]+$/, '').trimEnd();
    if (isPitchContactResidue(clean, true)) return [];
    return clean.replace(/^\s*(?:[-+*]|\d+[.)])?\s*[\p{P}\p{S}\s]*$/u, '') ? [clean] : [];
  }).join('\n');
}

export function isPitchContactHeader(value: string) {
  const label = cleanControls(value).normalize('NFKC')
    .replace(/\[((?:\\.|[^[\]\\\n])*)\](?:\((?:\\.|[^()\\\n]|\([^()\\\n]*\))*\)|\[(?:\\.|[^[\]\\\n])*\])?/g, '$1')
    .replace(/<\/?(?:a|b|code|del|em|i|s|span|strong|u)(?:\s+[^<>]*)?>/gi, '')
    .replace(/[*_`~]+/g, '').replace(/\s+/g, ' ').trim();
  return contactHeader.test(label);
}

const markdownDelimiters = ['|', '｜', 'mixed'] as const;

function markdownCells(raw: string, delimiter: typeof markdownDelimiters[number]) {
  const line = raw.trim();
  const cells: string[] = [];
  let start = 0;
  for (const match of line.matchAll(/\\.|([|｜])/g)) {
    if (!match[1] || delimiter !== 'mixed' && match[1] !== delimiter) continue;
    cells.push(line.slice(start, match.index).trim());
    start = match.index + 1;
  }
  if (cells.length === 0) return;
  if (delimiter === 'mixed' ? /^[|｜]/.test(line) : line.startsWith(delimiter)) cells.shift();
  if (start < line.length) cells.push(line.slice(start).trim());
  return cells;
}

function markdownDivider(cells: string[] | undefined, width: number) {
  return cells?.length === width && cells.every(cell => /^:?-+:?$/.test(cell));
}

const markdownBlockStart = /^(?:#{1,6}(?:\s|$)|>|[`~]{3,}|(?:[-+*]|\d{1,9}[.)])\s|(?:(?:-\s*){3,}|(?:\*\s*){3,}|(?:_\s*){3,})$)/;
const markdownListMarker = /^[ \t]*(?:[-+*]|\d{1,9}[.)])[ \t]+/;

function stripMarkdownContactColumns(input: string) {
  if (!/[|｜]/.test(input)) return input;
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
    const header = line.text.slice(list.length);
    const following = nested(index + 1) ?? '';
    const candidates = markdownDelimiters.flatMap(delimiter => {
      const heading = markdownCells(header, delimiter);
      const next = markdownCells(following, delimiter);
      return heading && next ? [{ delimiter, heading, next }] : [];
    });
    const table = candidates.find(({ heading, next }) => markdownDivider(next, heading.length))
      ?? candidates.find(({ heading }) => heading.some(isPitchContactHeader));
    if (!table) {
      safe.push(line.raw);
      continue;
    }
    const { heading, next, delimiter } = table;
    const kept = heading.flatMap((cell, i) => isPitchContactHeader(cell) ? [] : [i]);
    if (kept.length === heading.length) {
      safe.push(line.raw);
      continue;
    }
    const rowCells = (row: string) => markdownCells(row, delimiter) ?? markdownCells(row, 'mixed');
    const retain = (cells: string[]) => kept.map(i => cells[i] ?? '');
    const write = (cells: string[], indent = ' '.repeat(list.length)) => {
      if (kept.length) safe.push(`${line.quote}${indent}| ${retain(cells).map(cell => cell.replace(/(?<!\\)\|/g, '\\|')).join(' | ')} |`);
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
      const cells = rowCells(row);
      if (!cells && !hasDivider) break;
      if (cells && markdownDivider(rowCells(nested(index + 2) ?? ''), cells.length)) break;
      const values = cells ?? [row];
      if (retain(values).some(Boolean)) write(values);
      index++;
    }
  }
  return safe.join('\n');
}

function contactLocations(source: string, positions: ReturnType<typeof pitchRedactionLocations>): PitchRedactionLocation[] {
  const lines = source.split('\n');
  const result: PitchRedactionLocation[] = [];
  let privateColumns: number[] = [];
  for (const [index, line] of lines.entries()) {
    const text = line.normalize('NFKC');
    const spans: [number, number][] = [];
    const business = [...text.matchAll(businessNumbers)].map(match => [match.index, match.index + match[0].length]);
    for (const pattern of [labeledPhone, labeledIdentifier, emailAddress, internationalPhone, phoneNumber, longIdentifier, contactName, inlineContactName]) {
      for (const match of text.matchAll(pattern)) {
        const start = match.index;
        const end = start + match[0].length;
        if (spans.some(([from, to]) => start < to && end > from)) continue;
        if ([phoneNumber, longIdentifier].includes(pattern) && business.some(([from, to]) => start < to && end > from)) continue;
        if (pattern === longIdentifier && redactNumbers(match[0]) === match[0]) continue;
        spans.push([start, end]);
      }
    }
    const cells = markdownCells(text, 'mixed');
    let fields = 0;
    if (!cells) privateColumns = [];
    else if (cells.some(isPitchContactHeader)) privateColumns = cells.flatMap((cell, i) => isPitchContactHeader(cell) ? [i] : []);
    else if (!markdownDivider(cells, cells.length)) fields = privateColumns.filter(i => Boolean(cells[i])).length;
    for (let hit = 0; hit < Math.max(fields, spans.length); hit++) result.push({ ...positions[index], kind: 'contact' });
  }
  return result;
}

export function cleanPitchText(input: string, relatedText = '', placeholders?: { contact: () => string; private: () => string }) {
  const controlled = cleanControls(input);
  const confidential = redactConfidentialPitchText(controlled, placeholders?.private);
  const original = matchingPitchText(confidential.text).replace(maskedContact);
  const maskedContactRemoved = original !== confidential.text;
  const originalMatch = matchingPitchText(original);
  const withoutContactColumns = stripMarkdownContactColumns(original);
  const nameText = cleanControls(relatedText).normalize('NFKC');
  const names = new Set([contactName, inlineContactName].flatMap(pattern =>
    [...originalMatch.normalized.matchAll(pattern), ...nameText.matchAll(pattern)].map(match => match[1])));
  const links = matchingPitchText(withoutContactColumns);
  let withoutContactLinks = '';
  let cursor = 0;
  for (const match of links.normalized.matchAll(markdownLink)) {
    const [link, label, target] = match;
    let decoded = target;
    try { decoded = decodeURIComponent(target); } catch { /* Scan the raw target. */ }
    if (redactIdentifiers(decoded) === decoded && !/^\s*(?:mailto|tel|weixin|wechat):/i.test(decoded)) continue;
    const labelStart = match.index + (link.startsWith('!') ? 2 : 1);
    withoutContactLinks += links.source(cursor, match.index)
      + (redactIdentifiers(label) === label ? links.source(labelStart, labelStart + label.length) : '');
    cursor = match.index + link.length;
  }
  withoutContactLinks += links.source(cursor, links.normalized.length);
  // Remove inline email fields before scanning standalone numbers.
  const withoutNames = matchingPitchText(withoutContactLinks).replace(contactName);
  const withoutContactFields = matchingPitchText(withoutNames).replace(contactField, '', field => field.search(emailAddress) >= 0);
  let safe = matchingPitchText(redactIdentifiers(withoutContactFields)).replace(contactField);
  for (const name of names) {
    const literal = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    safe = matchingPitchText(safe).replace(new RegExp(`(?<=${personalRole})[ \\t]*${literal}`, 'gu'));
    safe = matchingPitchText(safe).replace(new RegExp(literal, 'gu'), '相关人员');
  }
  const originals = new Set(withoutContactColumns.split('\n'));
  safe = cleanContactResidues(safe, originals);
  const redactedContact = safe !== original;
  const contacts = redactedContact ? contactLocations(confidential.text, pitchRedactionLocations(controlled.split('\n'))) : [];
  if (redactedContact && !contacts.length) contacts.push({ kind: 'contact', line: Math.max(1,
    original.split('\n').findIndex(line => redactIdentifiers(line) !== line || isPitchContactResidue(line)) + 1) });
  return {
    text: placeholders && (redactedContact || maskedContactRemoved) ? [safe.trim(), placeholders.contact()].filter(Boolean).join('\n')
      : !placeholders && confidential.review && !/[\p{L}\p{N}]/u.test(safe.replaceAll(redactedPitchFragment, '')) ? '' : safe.trim(),
    privateMaterial: confidential.review,
    redactedContact,
    redaction: pitchRedactionSummary([...confidential.locations, ...contacts].sort((a, b) => a.line - b.line)),
  };
}

export function cleanPitchIntake(intake?: PitchIntake, relatedText = '') {
  let privateMaterial = false;
  let redactedContact = false;
  const related = [pitchIntakeText(intake), relatedText].join('\n');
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
    const body = clean(material.text);
    const usable = body.text;
    const key = usable.normalize('NFKC');
    if (label.privateMaterial) continue;
    const prior = materials.get(key);
    const spreadsheet = /\.(?:xlsx?|csv)$/i;
    const preferred = spreadsheet.test(material.name) && (!prior || !spreadsheet.test(prior.name)
      || (material.updatedAt ?? 0) > (prior.updatedAt ?? 0));
    if (usable && (!prior || preferred)) materials.set(key, {
      ...material, name: label.text || '—', text: usable,
      ...(body.redaction.count && { redaction: body.redaction }),
    });
  }
  return {
    intake: { answers: [...answers.values()], materials: [...materials.values()],
      ...(intake.uploadedPhotoCount && { uploadedPhotoCount: intake.uploadedPhotoCount }) },
    privateMaterial, redactedContact, removedMaterial: materials.size < intake.materials.length,
  };
}

export function pitchIntakeText(intake?: PitchIntake) {
  return [...(intake?.answers ?? []).map(({ value }) => value), ...(intake?.materials ?? []).map(({ text }) => text)].join('\n');
}
