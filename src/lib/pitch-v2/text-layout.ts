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

export function wrapPitchTextRuns(value: string, available: number, measure: (text: string) => number) {
  const runs = pitchTextRuns(value.replace(/\r\n?/g, '\n'));
  const plain = runs.map(run => run.text).join('');
  let paragraphStart = 0;
  return plain.split('\n').flatMap(paragraph => {
    let offset = 0;
    const lines = wrapPitchParagraph(paragraph, available, measure).map(line => {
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
