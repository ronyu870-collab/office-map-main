import { isSensitivePitchField, pitchRedactionSummary, pitchSensitiveFieldKind, type PitchRedactionLocation } from './redaction';
import { briefTableText } from './brief-table';
import JSZip from 'jszip';
import { extractBriefMaterial, extractBriefRows, hasBriefMaterial, mergeBriefMaterials, privatePitchPattern, type BriefMaterial } from './brief-material';
import { cleanPitchText, isPitchContactHeader } from './intake';

export const briefFileAccept = '.xlsx,.xls,.csv,.pdf,.txt,.md,.png,.jpg,.jpeg,.webp,.gif,.bmp,.heic,.heif';
const maxFileBytes = 8 * 1024 * 1024;
const imageExtensions = /^(png|jpe?g|webp|gif|bmp|heic|heif)$/;
const zipLimit = 24 * 1024 * 1024;

// Inspect ZIP directory sizes before opening an Office archive.
function checkOfficeArchive(bytes: Uint8Array, format: string) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = bytes.length - 22;
  while (end >= 0 && end >= bytes.length - 65557 && view.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0 || end < bytes.length - 65557 || view.getUint32(end, true) !== 0x06054b50) throw new Error(format + ' 文件无效');
  const entries = view.getUint16(end + 10, true);
  let cursor = view.getUint32(end + 16, true);
  let size = 0;
  if (entries > 1000) throw new Error(format + ' 内容过大');
  for (let i = 0; i < entries; i++) {
    if (cursor + 46 > end || view.getUint32(cursor, true) !== 0x02014b50) throw new Error(format + ' 文件无效');
    size += view.getUint32(cursor + 24, true);
    if (size > zipLimit) throw new Error(format + ' 内容过大');
    cursor += 46 + view.getUint16(cursor + 28, true) + view.getUint16(cursor + 30, true) + view.getUint16(cursor + 32, true);
  }
}

async function wordText(bytes: Uint8Array, signal?: AbortSignal) {
  checkOfficeArchive(bytes, 'Word');
  const zip = await JSZip.loadAsync(bytes);
  signal?.throwIfAborted();
  const entry = zip.file('word/document.xml') as (JSZip.JSZipObject & {
    internalStream(type: 'string'): JSZip.JSZipStreamHelper<string>;
  }) | null;
  if (!entry || Object.keys(zip.files).some(name => /vbaProject|activeX\//i.test(name))) {
    throw new Error('Word 文件无效或包含宏');
  }
  const xml = await new Promise<string>((resolve, reject) => {
    const stream = entry.internalStream('string');
    let value = '';
    const stop = (error: unknown) => {
      signal?.removeEventListener('abort', abort);
      stream.pause();
      reject(error);
    };
    const abort = () => stop(signal?.reason);
    signal?.addEventListener('abort', abort, { once: true });
    stream.on('data', chunk => {
      value += chunk;
      if (value.length > 2_000_000) stop(new Error('Word 正文过长，请拆分资料'));
    }).on('error', error => {
      signal?.removeEventListener('abort', abort);
      reject(error);
    }).on('end', () => {
      signal?.removeEventListener('abort', abort);
      resolve(value);
    }).resume();
  });
  if (/<!DOCTYPE|<!ENTITY/i.test(xml)) throw new Error('Word 文件无效');
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  if (doc.querySelector('parsererror')) throw new Error('Word 文件无效');
  const ns = doc.documentElement.namespaceURI;
  if (ns !== 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
    && ns !== 'http://purl.oclc.org/ooxml/wordprocessingml/main') throw new Error('Word 文件无效');
  const wordText = (element: Element) => Array.from(element.getElementsByTagNameNS(ns, 't'), text => text.textContent).join('');
  const document = doc.getElementsByTagNameNS(ns, 'body')[0];
  return Array.from(document?.children ?? []).map(block => block.localName === 'tbl'
    ? briefTableText(Array.from(block.children).filter(row => row.localName === 'tr')
      .map(row => Array.from(row.children).filter(cell => cell.localName === 'tc').map(wordText)))
    : wordText(block)).filter(Boolean).join('\n\n');
}

const corruptText = '文本包含乱码或二进制内容，请另存为文本后重试';
// Match UTF-8 byte sequences misread as Latin-1 or Windows-1252 before being saved again.
const continuationByte = '[\\u0080-\\u00bf€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ]';
const mojibake = new RegExp(`(?:[\\u00c2-\\u00df]${continuationByte}|[\\u00e0-\\u00ef]${continuationByte}{2}|[\\u00f0-\\u00f4]${continuationByte}{3})`, 'gu');
const distinctiveMojibake = /Ã[©¨ª«§±³¶¹º¼½]|â€[“”‘’—–•…]|æŸ|ï¿½/u;

function checkBriefText(text: string, allowEmpty = false) {
  const replacements = text.match(/\uFFFD/g)?.length ?? 0;
  if (/[^\P{Cc}\t\n\r\f]/u.test(text) || distinctiveMojibake.test(text) || replacements >= 8 || replacements / text.length > 0.02) {
    throw new Error(corruptText);
  }
  let garbled = 0;
  let sequences = 0;
  for (const [match] of text.matchAll(mojibake)) {
    garbled += match.length;
    sequences++;
    if (sequences >= 2 && garbled / text.length >= 0.12) throw new Error(corruptText);
  }
  if (!allowEmpty && !/[\p{L}\p{N}]/u.test(text)) throw new Error('文件没有可读正文');
  return text;
}

function decodeBriefText(bytes: Uint8Array) {
  const [first, second, third] = bytes;
  const encoding = first === 0xff && second === 0xfe ? 'utf-16le'
    : first === 0xfe && second === 0xff ? 'utf-16be' : 'utf-8';
  let text: string;
  try { text = new TextDecoder(encoding, { fatal: true }).decode(bytes); }
  catch {
    if (encoding !== 'utf-8' || (first === 0xef && second === 0xbb && third === 0xbf)) throw new Error(corruptText);
    try { text = new TextDecoder('gb18030', { fatal: true }).decode(bytes); }
    catch { throw new Error(corruptText); }
  }
  if (/^(?:%PDF-|GIF8[79]a|RIFF[\s\S]{4}WEBP)/.test(text)) throw new Error(corruptText);
  return checkBriefText(text);
}

async function pdfText(bytes: Uint8Array, signal?: AbortSignal) {
  if (new TextDecoder().decode(bytes.subarray(0, 5)) !== '%PDF-') throw new Error('PDF 文件无效');
  const pdf = typeof window === 'undefined' ? await import('pdfjs-dist/legacy/build/pdf.mjs') : await import('pdfjs-dist');
  signal?.throwIfAborted();
  const assets = `/vendor/pdfjs/${pdf.version}/`;
  if (typeof window !== 'undefined') pdf.GlobalWorkerOptions.workerSrc = `${assets}pdf.worker.min.mjs`;
  const task = pdf.getDocument({ data: bytes, enableXfa: false, ...(typeof window !== 'undefined' && {
    cMapUrl: `${assets}cmaps/`, cMapPacked: true, standardFontDataUrl: `${assets}standard_fonts/` }),
  });
  let destruction: Promise<void> | undefined;
  const abort = () => {
    destruction ??= task.destroy();
    void destruction.catch(() => undefined);
  };
  signal?.addEventListener('abort', abort, { once: true });
  try {
    const document = await task.promise;
    signal?.throwIfAborted();
    if (document.numPages > 60) throw new Error('PDF 最多 60 页');
    let totalLength = 0;
    const pages: string[] = [];
    const scanned: number[] = [];
    for (let n = 1; n <= document.numPages; n++) {
      signal?.throwIfAborted();
      const page = await document.getPage(n);
      signal?.throwIfAborted();
      const content = await page.getTextContent();
      const lines: { y: number; cells: { x: number; end: number; text: string }[] }[] = [];
      for (const item of content.items) {
        if (!('str' in item) || !item.str.trim()) continue;
        const [, , , , x, y] = item.transform;
        const current = lines.at(-1);
        if (!current || Math.abs(current.y - y) > 2) lines.push({ y, cells: [] });
        const cells = lines.at(-1)!.cells;
        const prior = cells.at(-1);
        if (prior && x >= prior.x && x - prior.end <= 12) {
          prior.text += ' ' + item.str;
          prior.end = x + item.width;
        } else cells.push({ x, end: x + item.width, text: item.str.trim() });
      }
      const text = lines.map(({ cells }) => cells.map(cell => cell.text).join(' ')).join('\n');
      const parsed: string[] = [];
      for (let index = 0; index < lines.length;) {
        const { cells } = lines[index];
        let end = index + 1;
        while (cells.length > 1 && lines[end]?.cells.length === cells.length
          && lines[end].cells.every((cell, column) => Math.abs(cell.x - cells[column].x) <= 7)) end++;
        const rows = lines.slice(index, end).map(line => line.cells.map(cell => cell.text));
        parsed.push(end - index >= 2 ? briefTableText(rows) : rows[0].join(' '));
        index = end;
      }
      if (!text.trim()) {
        const ops = await page.getOperatorList();
        if (ops.fnArray.some(op => op === pdf.OPS.paintImageXObject || op === pdf.OPS.paintInlineImageXObject
          || op === pdf.OPS.paintImageMaskXObject)) scanned.push(n);
      }
      const parsedPage = parsed.join('\n');
      pages.push(parsedPage);
      totalLength += parsedPage.length;
      if (totalLength > 160000) throw new Error('PDF 文本过多');
    }
    const text = pages.join('\n');
    if (!text.trim()) throw new Error('扫描件请粘贴关键文字');
    if (scanned.length) throw new Error(`PDF 第 ${scanned.join('、')} 页是扫描图像。请补上可搜索的文字后重新上传`);
    return text;
  } finally {
    signal?.removeEventListener('abort', abort);
    await (destruction ?? task.destroy());
  }
}

const normalizedSheetHeader = (cell: string) => cell.normalize('NFKC').replace(/\s+/g, ' ');
const privateTableHeader = (cell: string) => isPitchContactHeader(cell) || isSensitivePitchField(cell);

function publicSheetRows(rows: unknown[][], includeText: boolean) {
  const cells = rows.map(row => Array.from(row, cell => String(cell ?? '').trim()));
  const locations: PitchRedactionLocation[] = [];
  const privateColumns = new Map<number, PitchRedactionLocation['kind']>();
  for (const row of cells) row.forEach((value, index) => {
    const label = normalizedSheetHeader(value);
    const kind = isPitchContactHeader(label) ? 'contact' : pitchSensitiveFieldKind(label);
    if (row.length > 1 && kind) privateColumns.set(index, kind);
  });
  let privateNotes = false;
  const width = Math.max(0, ...cells.map(row => row.length));
  const safe = cells.flatMap((row, index) => {
    const filled = row.filter(Boolean);
    const line = index + 1;
    const headings = row.map(normalizedSheetHeader);
    if (filled.length === 1 && /^(?:内部备注|内部条款|绝密|机密|仅供内部参考)$/iu.test(filled[0])) {
      privateNotes = true;
      locations.push({ kind: 'confidential', line });
      return [];
    }
    if (filled.length > 1 || /^(?:公开|对外)/.test(filled[0] ?? '')) privateNotes = false;
    if (privateNotes) return [];
    if (headings.some(privateTableHeader)) {
      return [Array.from({ length: width }, (_, column) => row[column] ?? '').filter((_, column) => !privateColumns.has(column))];
    }
    return [Array.from({ length: width }, (_, column) => row[column] ?? '').flatMap((cell, column) => {
      const kind = privateColumns.get(column);
      if (kind) {
        if (cell) locations.push({ kind, line });
        return [];
      }
      const sanitized = cleanPitchText(cell);
      locations.push(...sanitized.redaction.locations.map(item => ({ ...item, line })));
      const value = sanitized.text.replace(/[\t\r\n]+/g, ' ');
      return [includeText ? value : value.slice(0, 150)];
    })];
  });
  return { rows: safe, locations, removed: locations.some(item => item.kind !== 'contact'),
    redactedContact: locations.some(item => item.kind === 'contact') };
}

async function readBriefDocument(file: File, includeText: boolean, signal?: AbortSignal) {
  const ext = file.name.split('.').at(-1)?.toLowerCase() ?? '';
  if (!briefFileAccept.split(',').includes('.' + ext) && !(includeText && ext === 'docx')) throw new Error('不支持此文件类型');
  if (!file.size) throw new Error('文件为空');
  if (file.size > maxFileBytes) throw new Error('单文件限 8 MB');
  const bytes = new Uint8Array(await file.arrayBuffer());
  signal?.throwIfAborted();
  if (imageExtensions.test(ext)) {
    if (!file.type.startsWith('image/') && file.type !== '') throw new Error('截图格式无效');
    const header = new TextDecoder('latin1').decode(bytes.subarray(0, 16));
    const valid = ext === 'png' ? bytes[0] === 0x89 && header.slice(1, 4) === 'PNG'
      : /^jpe?g$/.test(ext) ? bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff
      : ext === 'webp' ? header.startsWith('RIFF') && header.slice(8, 12) === 'WEBP'
      : ext === 'gif' ? /^GIF8[79]a/.test(header)
      : ext === 'bmp' ? header.startsWith('BM') : header.slice(4, 8) === 'ftyp';
    if (!valid) throw new Error('截图格式无效');
    throw new Error('截图请粘贴关键文字');
  }
  let material: BriefMaterial;
  let text = '';
  let redaction = pitchRedactionSummary([]);
  let redactedContact = false;
  if (ext === 'xlsx' || ext === 'xls' || ext === 'csv') {
    if (ext === 'xlsx') {
      checkOfficeArchive(bytes, 'Excel');
      const zip = await JSZip.loadAsync(bytes);
      signal?.throwIfAborted();
      if (!zip.file('xl/workbook.xml') && !zip.file('xl/workbook.bin')) throw new Error('Excel 文件无效');
    }
    if (ext === 'xls' && ![0xd0, 0x09].includes(bytes[0])) throw new Error('Excel 文件无效');
    const xlsx = await import('xlsx');
    signal?.throwIfAborted();
    const book = ext === 'csv' ? xlsx.read(decodeBriefText(bytes), { type: 'string', raw: true, sheetRows: 2001 })
      : xlsx.read(bytes, { type: 'array', sheetRows: 2001, cellHTML: false, cellFormula: false });
    if (book.SheetNames.length > 12) throw new Error('Excel 最多 12 张表');
    const sheets = book.SheetNames.filter((_, index) => !book.Workbook?.Sheets?.[index]?.Hidden).map(name => {
      const sheet = book.Sheets[name];
      const range = xlsx.utils.decode_range(sheet['!ref'] ?? 'A1');
      const fullRange = sheet['!fullref'] ? xlsx.utils.decode_range(sheet['!fullref']) : range;
      if (includeText && (fullRange.e.r - range.s.r >= 2000 || fullRange.e.c - range.s.c >= 40))
        throw new Error('Excel 的可见工作表超过 2,000 行或 40 列，请拆分后重新上传');
      range.e.r = Math.min(range.e.r, range.s.r + 1999);
      range.e.c = Math.min(range.e.c, range.s.c + 39);
      return xlsx.utils.sheet_to_json<unknown[]>(sheet, { range, header: 1, raw: false, blankrows: true });
    });
    let hasText = false;
    for (const rows of sheets) for (const row of rows) for (const value of row) {
      const cell = checkBriefText(String(value ?? ''), true);
      hasText ||= /[\p{L}\p{N}]/u.test(cell);
    }
    if (!hasText) throw new Error('文件没有可读正文');
    const publicSheets = sheets.map(rows => publicSheetRows(rows, includeText));
    if (includeText) {
      text = publicSheets.map(({ rows }) => rows.filter(row => row.some(Boolean)).map(row => row.join('\t')).join('\n'))
        .filter(Boolean).join('\n\n');
    }
    material = mergeBriefMaterials([
      ...publicSheets.map(({ rows }) => extractBriefRows(rows)),
      ...(publicSheets.some(sheet => sheet.removed) ? [{ markets: [], quotes: [], review: ['private-boundary' as const] }] : []),
    ]);
    redaction = pitchRedactionSummary(publicSheets.flatMap(({ locations }, index) => locations.map(location => ({ ...location, sheet: index + 1 }))));
    redactedContact = publicSheets.some(sheet => sheet.redactedContact);
  } else {
    const raw = ext === 'pdf' ? await pdfText(bytes, signal)
      : ext === 'docx' ? await wordText(bytes, signal) : decodeBriefText(bytes);
    signal?.throwIfAborted();
    if (raw.length > 160000) throw new Error('文本过长，请拆分资料');
    if (ext === 'pdf' || ext === 'docx') checkBriefText(raw);
    const sanitized = cleanPitchText(raw);
    text = sanitized.text;
    material = mergeBriefMaterials([extractBriefMaterial(text), {
      markets: [], quotes: [], review: sanitized.privateMaterial ? ['private-boundary'] : undefined,
    }]);
    redactedContact = sanitized.redactedContact;
    redaction = sanitized.redaction;
  }
  return { text, material, redactedContact, redaction };
}

export function readPitchBriefDocument(file: File, signal?: AbortSignal) {
  return readBriefDocument(file, true, signal);
}

export async function readPitchBriefFile(file: File, signal?: AbortSignal): Promise<BriefMaterial> {
  const { material } = await readBriefDocument(file, false, signal);
  if (!hasBriefMaterial(material)) throw new Error('未识别到选址条件');
  return material;
}
