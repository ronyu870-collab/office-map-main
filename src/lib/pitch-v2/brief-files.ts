import JSZip from 'jszip';
import { extractBriefMaterial, extractBriefRows, hasBriefMaterial, mergeBriefMaterials, type BriefMaterial } from './brief-material';

export const briefFileAccept = '.xlsx,.xls,.csv,.pdf,.txt,.md,.png,.jpg,.jpeg,.webp,.gif,.bmp,.heic,.heif';
const maxFileBytes = 8 * 1024 * 1024;
const imageExtensions = /^(png|jpe?g|webp|gif|bmp|heic|heif)$/;
const zipLimit = 24 * 1024 * 1024;

// Inspect ZIP directory sizes before the workbook reader decompresses sheets.
function checkWorkbookArchive(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = bytes.length - 22;
  while (end >= 0 && end >= bytes.length - 65557 && view.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0 || end < bytes.length - 65557 || view.getUint32(end, true) !== 0x06054b50) throw new Error('Excel 文件无效');
  const entries = view.getUint16(end + 10, true);
  let cursor = view.getUint32(end + 16, true);
  let size = 0;
  if (entries > 1000) throw new Error('Excel 内容过大');
  for (let i = 0; i < entries; i++) {
    if (cursor + 46 > end || view.getUint32(cursor, true) !== 0x02014b50) throw new Error('Excel 文件无效');
    size += view.getUint32(cursor + 24, true);
    if (size > zipLimit) throw new Error('Excel 内容过大');
    cursor += 46 + view.getUint16(cursor + 28, true) + view.getUint16(cursor + 30, true) + view.getUint16(cursor + 32, true);
  }
}

function decode(bytes: Uint8Array) {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes);
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
  catch { return new TextDecoder('gb18030').decode(bytes); }
}

async function pdfText(bytes: Uint8Array) {
  if (decode(bytes.subarray(0, 5)) !== '%PDF-') throw new Error('PDF 文件无效');
  const pdf = typeof window === 'undefined' ? await import('pdfjs-dist/legacy/build/pdf.mjs') : await import('pdfjs-dist');
  const assets = `/vendor/pdfjs/${pdf.version}/`;
  if (typeof window !== 'undefined') pdf.GlobalWorkerOptions.workerSrc = `${assets}pdf.worker.min.mjs`;
  const task = pdf.getDocument({ data: bytes, enableXfa: false, ...(typeof window !== 'undefined' && {
    cMapUrl: `${assets}cmaps/`, cMapPacked: true, standardFontDataUrl: `${assets}standard_fonts/` }),
  });
  try {
    const document = await task.promise;
    if (document.numPages > 40) throw new Error('PDF 最多 40 页');
    const pages: string[] = [];
    for (let n = 1; n <= document.numPages; n++) {
      const content = await (await document.getPage(n)).getTextContent();
      pages.push(content.items.flatMap(item => 'str' in item ? [item.str + (item.hasEOL ? '\n' : ' ')] : []).join(''));
      if (pages.join('').length > 160000) throw new Error('PDF 文本过多');
    }
    const text = pages.join('\n');
    if (!text.trim()) throw new Error('扫描件请粘贴关键文字');
    return text;
  } finally { await task.destroy(); }
}

export async function readPitchBriefFile(file: File): Promise<BriefMaterial> {
  const ext = file.name.split('.').at(-1)?.toLowerCase() ?? '';
  if (!briefFileAccept.split(',').includes('.' + ext)) throw new Error('不支持此文件类型');
  if (!file.size) throw new Error('文件为空');
  if (file.size > maxFileBytes) throw new Error('单文件限 8 MB');
  const bytes = new Uint8Array(await file.arrayBuffer());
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
  if (ext === 'xlsx' || ext === 'xls' || ext === 'csv') {
    if (ext === 'xlsx') {
      checkWorkbookArchive(bytes);
      const zip = await JSZip.loadAsync(bytes);
      if (!zip.file('xl/workbook.xml') && !zip.file('xl/workbook.bin')) throw new Error('Excel 文件无效');
    }
    if (ext === 'xls' && ![0xd0, 0x09].includes(bytes[0])) throw new Error('Excel 文件无效');
    const xlsx = await import('xlsx');
    const book = ext === 'csv' ? xlsx.read(decode(bytes), { type: 'string', raw: true, sheetRows: 2001 })
      : xlsx.read(bytes, { type: 'array', sheetRows: 2001, cellHTML: false, cellFormula: false });
    if (book.SheetNames.length > 12) throw new Error('Excel 最多 12 张表');
    material = mergeBriefMaterials(book.SheetNames.filter((_, index) => !book.Workbook?.Sheets?.[index]?.Hidden).map(name =>
      extractBriefRows(xlsx.utils.sheet_to_json<unknown[]>(book.Sheets[name], { header: 1, raw: false, blankrows: false }))));
  } else {
    const text = ext === 'pdf' ? await pdfText(bytes) : decode(bytes);
    if (text.includes('\u0000') || text.length > 160000) throw new Error('文本无效或过长');
    material = extractBriefMaterial(text);
  }
  if (!hasBriefMaterial(material)) throw new Error('未识别到选址条件');
  return material;
}
