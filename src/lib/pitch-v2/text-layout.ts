import { pitchTextRuns, slicePitchRuns } from './emphasis';

const closing = /^[，。！？；：、）】》〉」』％…,.!?;:%)\]}]/u;
const opening = /[（【《〈「『(\[{]$/u;
const wordOrGlyph = /[\p{Script=Latin}\d]+(?:[.\-/'’][\p{Script=Latin}\d]+)*|[^\S\n]+|./gu;

export function wrapPitchParagraph(text: string, available: number, measure: (text: string) => number): string[] {
  const words = (text.match(wordOrGlyph) ?? []).flatMap(word => measure(word) > available ? Array.from(word) : [word]);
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
const titleWords = new Intl.Segmenter('zh', { granularity: 'word' });

export function wrapPitchTitle(text: string, available: number, measure: (text: string) => number): string[] {
  const lines = wrapPitchParagraph(text, available, measure);
  if (lines.length < 2) return lines;
  const last = lines.at(-1)!;
  const previous = lines.at(-2)!;
  const position = text.lastIndexOf(last);
  const start = text.lastIndexOf(previous, position - previous.length);
  const pair = text.slice(start, position + last.length);
  const breaks = [...titleWords.segment(pair)].map(({ index }) => index);
  const candidates = (positions: number[]) => positions.flatMap(index => {
    const left = pair.slice(0, index).trimEnd();
    const right = pair.slice(index).trimStart();
    if (!left || !right || opening.test(left) || closing.test(right)
      || /^\p{Script=Han}[，。！？；：、）】》]*$/u.test(right)) return [];
    const l = measure(left), r = measure(right);
    return l <= available && r <= available ? [{ left, right, difference: Math.abs(l - r) }] : [];
  });
  let options = candidates(breaks);
  if (!options.length && /^\p{Script=Han}[，。！？；：、）】》]*$/u.test(last)) {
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
    const fits = (1.21 + (lines.length - 1) * pitchTextLeading) * size <= height + 1e-6;
    if (fits || size <= minimum) return { size, lines, fits };
    size = Math.max(minimum, size - .5);
  }
}
