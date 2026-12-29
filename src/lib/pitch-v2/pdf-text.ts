import { decodePDFRawStream, PDFDict, type PDFDocument, PDFName, PDFRawStream } from 'pdf-lib';

// Some macOS fonts share an outline between an ideograph and a radical.
// Chromium writes the first code point for that outline to the PDF text map.
// These observed CJK Radicals Supplement pairs have no NFKC decomposition.
const supplement = new Map(
  ('⺃乚 ⺎兀 ⺏尣 ⺐尢 ⺒巳 ⺓幺 ⺔彑 ⺕彐 ⺙攵 ⺛旡 ⺞歺 ⺠民 ⺢氺 ⺤爫 ⺦丬 ⺨犭 ⺫罒 ⺯糹 ⺱罓 ⺹耂 ⺺肀 ⺾艹 ⻁虎 ⻃覀 ⻄西 ' +
    '⻅见 ⻆角 ⻉贝 ⻋车 ⻌辶 ⻑長 ⻒镸 ⻓长 ⻔门 ⻖阝 ⻘青 ⻙韦 ⻚页 ⻛风 ⻜飞 ⻝食 ⻟飠 ⻢马 ⻣骨 ⻤鬼 ⻥鱼 ⻦鸟 ⻧卤 ⻨麦 ⻩黄 ⻪黾 ⻫斉 ' +
    '⻬齐 ⻭歯 ⻮齿 ⻰龙 ⻱龜 ⻲亀').split(' ').map(pair => [pair[0], pair[1]] as const),
);

function unicode(code: number) {
  return '<' + code.toString(16).toUpperCase().padStart(4, '0') + '>';
}

// Only change the destination of a Chromium bfchar or bfrange entry when
// the actual printed input contains the ideograph and no literal radical.
function repairMap(map: string, source: Set<string>) {
  const entries = (block: string) => block.replace(/^(<[0-9a-f]{2,4}>)(?:[ \t]+(<[0-9a-f]{2,4}>))?[ \t]+<([0-9a-f]{4})>(?=\r?$)/gim,
    (line, first: string, last: string | undefined, dest: string) => {
      const start = parseInt(dest, 16);
      const span = last ? parseInt(last.slice(1), 16) - parseInt(first.slice(1), 16) : 0;
      if (start > 0x2fd5 || start + span < 0x2e80 || span < 0 || span > 255) return line;
      let changed = false;
      const codes = Array.from({ length: span + 1 }, (_, offset) => {
        const code = start + offset;
        const glyph = String.fromCharCode(code);
        const text = supplement.get(glyph) ?? glyph.normalize('NFKC');
        if (code >= 0x2e80 && code <= 0x2fd5 && source.has(text) && !source.has(glyph)) {
          changed = true;
          return unicode(text.charCodeAt(0));
        }
        return unicode(code);
      });
      if (!changed) return line;
      // A range of radicals need not map to consecutive ideographs.
      return last ? first + ' ' + last + ' [' + codes.join(' ') + ']' : first + ' ' + codes[0];
    });
  return map.replace(/\bbegin(bfchar|bfrange)\b[\s\S]*?\bend\1\b/g, entries);
}

/** Called only on freshly printed Pitch batches. Keep glyphs, fonts and layout intact. */
export function preservePrintedChinese(batch: PDFDocument, html: string) {
  const source = new Set(html.replace(/<[^>]*>/g, '').match(/[\u2e80-\u2fd5\u3400-\u9fff]/gu));
  if (!source.size) return;
  const key = PDFName.of('ToUnicode');
  for (const [, font] of batch.context.enumerateIndirectObjects()) {
    if (!(font instanceof PDFDict) || !font.has(key)) continue;
    const stream = font.lookup(key);
    if (!(stream instanceof PDFRawStream)) continue;
    const map = Buffer.from(decodePDFRawStream(stream).decode()).toString('latin1');
    const result = repairMap(map, source);
    if (result !== map) font.set(key, batch.context.register(batch.context.flateStream(result)));
  }
}
