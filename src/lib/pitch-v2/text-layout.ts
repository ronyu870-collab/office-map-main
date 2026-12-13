import { pitchTextRuns, slicePitchRuns } from './emphasis';

const closing = /^[，。！？；：、）】》〉」』％…,.!?;:%)\]}]/u;
const opening = /[（【《〈「『(\[{]$/u;
const currency = '(?:[￥¥$€£]|人民币|美元|港元|欧元|RMB|CNY|USD|EUR|GBP|HKD)';
const amountNumber = '(?:[0-9]{1,3}(?:[,，\\u00a0 ][0-9]{3})+|[0-9]+)(?:[.．][0-9]+)?';
const amountUnits = '(?:万元人民币|亿元人民币|千元人民币|人民币|万元|亿元|千元|美元|欧元|港元|元)(?:\\s*[/／]\\s*(?:㎡|m²|平方米|月|天|年))*';
const amountPattern = `(?:${currency}[ \\t]*[+−-]?${amountNumber}(?:[ \\t]*${amountUnits}|[ \\t]+(?:million|billion|thousand)\\b)?|[+−-]?${amountNumber}[ \\t\\u00a0]*(?:${amountUnits}|\\b(?:RMB|CNY|USD|EUR|GBP|HKD)\\b))`;
const quantityUnits = '(?:万?平方米|万?㎡|个百分点|平方英尺|个月|季度|个月份|工作日|m²|m2|sq\\s*ft\\b|sq\\s*m\\b|%|％|‰|年|月|周|天|人|栋|项|分|倍)';
const quantityPattern = `[+−-]?${amountNumber}(?:[ \\t]*[–—~至][ \\t]*${amountNumber})?[ \\t\\u00a0]*${quantityUnits}`;
const gap = '[ \\t\\u00a0]+';
const rate = `[+−-]?${amountNumber}[ \\t\\u00a0]*[%％]`;
const termPattern = `\\b(?:Cap${gap}Rate${gap}${rate}|(?:YoY|QoQ)${gap}${rate}|Flight${gap}to${gap}Quality|Net${gap}Absorption|LEED${gap}(?:金级|铂金级|银级|Gold|Platinum|Silver))`;
const measurements = `${termPattern}|${amountPattern}|${quantityPattern}`;
const protectedToken = new RegExp(`^(?:${measurements})$`, 'iu');
const amounts = new RegExp(measurements, 'giu');
const wordOrGlyph = new RegExp(`${measurements}|[\\p{Script=Latin}\\d]+(?:[.\\-/'’][\\p{Script=Latin}\\d]+)*|[\\p{Script=Han}]+|[^\\S\\n]+|.`, 'giu');
const wordBoundaries = new Intl.Segmenter('zh', { granularity: 'word' });
const onlyHan = /^\p{Script=Han}+$/u;

export function pitchProtectedRanges(text: string) {
  return Array.from(text.matchAll(amounts), match => ({ start: match.index, end: match.index + match[0].length }));
}

export function bilingualPitchPair(text: string) {
  const match = /^([\s\S]*?\p{Script=Han}[\s\S]*?)( \/ |\n)([A-Za-z][^\p{Script=Han}\n]*)$/u.exec(text);
  return match ? { primary: match[1], separator: match[2], secondary: match[3] } : undefined;
}

// Break only complete translation pairs that would wrap anyway. Keep supplied
// line breaks, mixed-language terms and narrow columns in the regular text flow.
export function bilingualBodyLines(text: string, width: number, height: number, size: number) {
  if (text.includes('\n') || height < (1.21 + pitchTextLeading) * size || estimatePitchTextWidth(text, size) <= width) return;
  const pair = /^([A-Za-z][^\p{Script=Han}]*[.!?])[ \t]+(\p{Script=Han}.*[。！？])$/u.exec(text)
    ?? /^(\p{Script=Han}.*[。！？])[ \t]+([A-Za-z][^\p{Script=Han}]*[.!?])$/u.exec(text);
  if (pair && pair.slice(1).every(line => estimatePitchTextWidth(line, size) <= width)) return pair.slice(1).join('\n');
}

export function keepPitchAmountsTogether(text: string) {
  return text.replace(amounts, amount => amount.replace(/[ \t]/g, '\u00a0'));
}

export function wrapPitchParagraph(text: string, available: number, measure: (text: string) => number): string[] {
  const words = (text.match(wordOrGlyph) ?? []).flatMap(word => {
    if (protectedToken.test(word) || (/^[a-z]/i.test(word) && word.length < 24)) return [word];
    const segments = onlyHan.test(word) ? Array.from(wordBoundaries.segment(word), item => item.segment) : [word];
    return segments.flatMap(segment => measure(segment) > available ? Array.from(segment) : [segment]);
  });
  const lines: string[] = [];
  let start = 0;
  while (start < words.length) {
    let candidate = '';
    let end = start;
    let breakAt = start;
    for (; end < words.length; end++) {
      candidate += words[end];
      const trimmed = candidate.trim();
      if (measure(trimmed) > available) break;
      if (!opening.test(trimmed) && !closing.test(words[end + 1] ?? '')) breakAt = end + 1;
    }
    const next = end === words.length ? end : Math.max(breakAt > start ? breakAt : end, start + 1);
    lines.push(words.slice(start, next).join('').trim());
    start = next;
    while (start < words.length && !words[start].trim()) start++;
  }
  return lines.length ? lines : [''];
}

export function wrapPitchTextRuns(value: string, available: number, measure: (text: string) => number, title = false) {
  const runs = pitchTextRuns(value.replace(/\r\n?/g, '\n'));
  const plain = runs.map(run => run.text).join('');
  let paragraphStart = 0;
  return plain.split('\n').flatMap(paragraph => {
    let offset = 0;
    const lines = (title ? wrapPitchTitle : wrapPitchParagraph)(paragraph, available, measure).map(line => {
      const start = paragraph.indexOf(line, offset);
      offset = start + line.length;
      return slicePitchRuns(runs, paragraphStart + start, paragraphStart + offset);
    });
    paragraphStart += paragraph.length + 1;
    return lines;
  });
}

// Use a conservative width for shared layouts whose renderers use different fonts.
export function estimatePitchTextWidth(text: string, fontSize: number) {
  let width = 0;
  for (const glyph of text) {
    width += /[\u3000-\u9fff\uff00-\uffef]/u.test(glyph) ? 1.02
      : /[MW@%mw]/u.test(glyph) ? .96
      : /[ilI!.,:;'|\s]/u.test(glyph) ? .36
      : /[A-Z]/u.test(glyph) ? .76
      : .64;
  }
  return width * fontSize;
}

// Redistribute the last two lines without breaking punctuation or a CJK word.

export function wrapPitchTitle(text: string, available: number, measure: (text: string) => number): string[] {
  const lines = wrapPitchParagraph(text, available, measure);
  if (lines.length < 2) return lines;
  const last = lines.at(-1)!;
  const previous = lines.at(-2)!;
  const position = text.lastIndexOf(last);
  const start = text.lastIndexOf(previous, position - previous.length);
  const pair = text.slice(start, position + last.length);
  const breaks = [...wordBoundaries.segment(pair)].map(({ index }) => index);
  const amountSpans = [...pair.matchAll(amounts)].map(({ index, 0: amount }) => [index, index + amount.length]);
  const candidates = (positions: number[]) => positions.flatMap(index => {
    const left = pair.slice(0, index).trimEnd();
    const right = pair.slice(index).trimStart();
    if (!left || !right || opening.test(left) || closing.test(right)
      || amountSpans.some(([from, to]) => index > from && index < to)
      || /^\p{Script=Han}{1,2}[，。！？；：、）】》]*$/u.test(right)) return [];
    const l = measure(left), r = measure(right);
    return l <= available && r <= available ? [{ left, right, difference: Math.abs(l - r) }] : [];
  });
  let options = candidates(breaks);
  if (!options.length && /^\p{Script=Han}{1,2}[，。！？；：、）】》]*$/u.test(last)) {
    options = candidates([...pair.matchAll(/(?<=\p{Script=Han})(?=\p{Script=Han})/gu)].map(match => match.index));
  }
  const best = options.sort((a, b) => a.difference - b.difference)[0];
  return best ? [...lines.slice(0, -2), best.left, best.right] : lines;
}

export const pitchTextLeading = 1.31;

export function fitCompletePitchText(value: string, available: number, height: number, preferred: number,
  measure: (text: string, size: number) => number, title = false, minimum = 2) {
  const plain = pitchTextRuns(value).map(run => run.text).join('');
  const wrap = title ? wrapPitchTitle : wrapPitchParagraph;
  let size = preferred;
  while (true) {
    const lines = plain.split('\n').flatMap(paragraph => wrap(paragraph, available, text => measure(text, size)));
    const fits = lines.every(line => measure(line, size) <= available + 1e-6)
      && (1.21 + (lines.length - 1) * pitchTextLeading) * size <= height + 1e-6;
    if (fits || size <= minimum) return { size, lines, fits };
    size = Math.max(minimum, size - .5);
  }
}
