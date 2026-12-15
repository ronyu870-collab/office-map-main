import type { Workbook } from '../../../excel/index';

/** Archived AI deliveries are verified by SHA-256 on rebuild. Normalize ZIP
 * timestamps only. ExcelJS owns all worksheet content, styles and XML. */
export async function presentWorkbook(book: Workbook): Promise<Uint8Array> {
  const [{ workbookBytes }, { default: JSZip }] = await Promise.all([import('../../../excel/index'), import('jszip')]);
  const date = new Date('2000-01-01T00:00:00Z');
  book.created = book.modified = date;
  const archive = await JSZip.loadAsync(await workbookBytes(book));
  for (const entry of Object.values(archive.files)) entry.date = date;
  return archive.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}
