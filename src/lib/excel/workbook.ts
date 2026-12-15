import ExcelJS from 'exceljs';
import { assertWpsCompatibleFormula, writeNumericCell } from './formulas';
import { displayWidth, formats, styleCell } from './styles';
import type { ExcelRow, ExcelValue, Image, SheetOptions, Workbook, Worksheet } from './types';

export const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

export function createWorkbook() {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'Colliers';
  workbook.calcProperties.fullCalcOnLoad = true;
  return workbook;
}

export function appendRows(sheet: Worksheet, rows: readonly ExcelRow[], options: SheetOptions = {}) {
  const start = sheet.rowCount;
  const header = options.headerRow ?? start + 1;
  const count = rows.reduce((n, row) => Math.max(n, row.length), 0);
  if (start + rows.length > 1048576 || count > 16384) throw new Error('XLSX_DIMENSION_LIMIT');
  const widths = Array.from({ length: count }, (_, i) => Math.max(14, sheet.getColumn(i + 1).width || 0));
  for (const [i, values] of rows.entries()) {
    const row = sheet.getRow(start + i + 1);
    const role = options.roles?.[row.number] ?? (row.number === header ? 'header' : 'body');
    let lines = 1;
    values.forEach((value, j) => {
      if (typeof value === 'string' && value.length > 32767) throw new Error('XLSX_CELL_LIMIT');
      const cell = row.getCell(j + 1);
      const numeric = typeof value === 'number';
      const format = options.formats?.[j + 1];
      if (numeric || value == null) {
        const label = sheet.getCell(header, j + 1).text;
        writeNumericCell(cell, value, format ?? (/年份$|^年度$/.test(label) ? '0'
          : Number.isInteger(value) ? formats.integer : formats.currency));
      } else {
        // Never pass user-supplied objects to ExcelJS as formula or hyperlink models.
        cell.value = value === '' ? null : recordValue(value) ?? null;
      }
      styleCell(cell, role, numeric || (value == null && !!format));
      if (role === 'title' || role === 'note' || role === 'group') return;
      const width = displayWidth(value);
      widths[j] = options.widths?.[j] ?? Math.max(widths[j], Math.min(60, width + 4));
      if (typeof value === 'string') {
        lines = Math.max(lines, value.split('\n').length, Math.ceil(width / Math.max(1, widths[j] - 2)));
      }
    });
    row.height = Math.min(400, Math.max(role === 'title' ? 32 : role === 'header' || role === 'note' ? 30 : 22, lines * 18 + 5));
  }
  widths.forEach((width, j) => { sheet.getColumn(j + 1).width = width; });
  if (options.autoFilter && count && rows.length) {
    sheet.autoFilter = { from: { row: header, column: 1 }, to: { row: start + rows.length, column: count } };
  }
  return sheet;
}

export function addSheet(book: Workbook, name: string, rows: readonly ExcelRow[], options: SheetOptions = {}) {
  const sheet = book.addWorksheet(name, {
    views: [{ state: 'frozen', ySplit: options.freezeRows ?? options.headerRow ?? 1,
      xSplit: options.freezeColumns ?? 0, showGridLines: false }],
  });
  return appendRows(sheet, rows, options);
}

function recordValue(value: unknown): ExcelValue {
  if (value == null || typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean' || value instanceof Date) return value;
  return JSON.stringify(value);
}

export function addRecords(book: Workbook, name: string, records: readonly Record<string, unknown>[], headers?: string[]) {
  const columns = headers ?? [...new Set(records.flatMap(row => Object.keys(row)))];
  return addSheet(book, name, [columns, ...records.map(row => columns.map(key => recordValue(row[key])))], { autoFilter: true });
}

export function embedImage(sheet: Worksheet, image: Image, range: string) {
  sheet.addImage(sheet.workbook.addImage(image), range);
}

export async function workbookBytes(book: Workbook) {
  book.eachSheet(sheet => sheet.eachRow(row => row.eachCell(cell => {
    if (cell.formula) {
      assertWpsCompatibleFormula(cell.formula);
      if (cell.result == null || typeof cell.result === 'object' ||
          (typeof cell.result === 'number' && !Number.isFinite(cell.result)) ||
          (typeof cell.result === 'string' && /^#(DIV\/0!|VALUE!|N\/A|REF!)/.test(cell.result))) {
        throw new Error('Invalid formula cache at ' + cell.address);
      }
    }
  })));
  return new Uint8Array(await book.xlsx.writeBuffer());
}

export async function workbookBlob(book: Workbook) {
  return new Blob([await workbookBytes(book)], { type: XLSX_MIME });
}

export async function downloadWorkbook(book: Workbook, filename: string) {
  const { default: saveAs } = await import('file-saver');
  saveAs(await workbookBlob(book), filename);
}
