import { describe, expect, it } from 'vitest';
import { decodePDFRawStream, PDFDocument, PDFName, PDFRawStream } from 'pdf-lib';
import { preservePrintedChinese } from '../pdf-text';

async function mapAfter(html: string, mapping: string) {
  const pdf = await PDFDocument.create();
  const original = pdf.context.register(pdf.context.flateStream(mapping));
  const font = pdf.context.obj({ Type: 'Font', ToUnicode: original });
  pdf.context.register(font);
  preservePrintedChinese(pdf, html);
  const key = PDFName.of('ToUnicode');
  const map = font.lookup(key);
  if (!(map instanceof PDFRawStream)) throw new Error('Missing test font map');
  return { text: Buffer.from(decodePDFRawStream(map).decode()).toString(), unchanged: font.get(key) === original };
}

describe('提案 PDF 保留中文原文', () => {
  it('只修正实际排版文字中的汉字，保留字形编号、非 BMP 文字与编码空间', async () => {
    const before = [
      '1 begincodespacerange', '<0000> <2FA6>', 'endcodespacerange',
      '3 beginbfchar', '<2FA6> <2FA6>', '<21> <2ED4>', '<22> <D83DDCC4>', 'endbfchar',
    ].join('\r\n');
    const after = await mapAfter('<article><span>金台夕照</span><img alt="门" /></article>', before);
    expect(after.text).toBe(before.replace('<2FA6> <2FA6>', '<2FA6> <91D1>'));
  });

  it('多个相邻部首对应不连续的汉字，按字形顺序逐一还原', async () => {
    const original = '1 beginbfrange\n<06> <07> <2ED3>\nendbfrange';
    const after = await mapAfter('<article>长安门</article>', original);
    expect(after.text).toBe('1 beginbfrange\n<06> <07> [<957F> <95E8>]\nendbfrange');
  });

  it.each(['⾦与金', '⾦', '英文页', 'English'])('保留有歧义或与本页无关的映射 %s', async title => {
    const original = '1 beginbfchar\n<001E> <2FA6>\nendbfchar';
    expect(await mapAfter(title, original)).toEqual({ text: original, unchanged: true });
  });
});
