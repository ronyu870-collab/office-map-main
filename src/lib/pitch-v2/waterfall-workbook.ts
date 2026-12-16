import type JSZip from 'jszip';
import path from 'node:path';
import type { waterfallScale } from './commercial-graphics';

type Step = ReturnType<typeof waterfallScale>['steps'][number];

// Keep the input cells outside the chart's plotted Excel table. The last amount
// is calculated only for an already balanced bridge; never correct a source fact.
export async function linkWaterfallWorkbook(zip: JSZip, part: string, steps: Step[], labels: string[]) {
  const directory = path.posix.dirname(part);
  const rels = await zip.file(path.posix.join(directory, '_rels', path.posix.basename(part) + '.rels'))?.async('string');
  const target = rels?.match(/Type="[^"]+\/package" Target="(\.\.\/embeddings\/[^"]+\.xlsx)"/)?.[1];
  const name = target && path.posix.join(directory, target);
  const bytes = name && await zip.file(name)?.async('uint8array');
  if (!name || !bytes) throw new Error('PITCH_WATERFALL_WORKBOOK_MISSING');
  const { createWorkbook, formats, styleCell, workbookBytes, writeFormulaCell, writeNumericCell } = await import('@/src/lib/excel');
  const book = createWorkbook();
  await book.xlsx.load(new Uint8Array(bytes).buffer);
  const sheet = book.worksheets[0];
  if (!sheet) throw new Error('PITCH_WATERFALL_SHEET_MISSING');
  if (sheet.rowCount !== steps.length + 1 || labels.length !== steps.length) throw new Error('PITCH_WATERFALL_ROWS_INVALID');
  sheet.views = [{ state: 'frozen', ySplit: 1, showGridLines: false }];
  for (const [index, label] of ['金额 / Amount', '累计 / Total', '标签 / Label'].entries()) {
    sheet.getCell(1, index + 13).value = label;
    sheet.getColumn(index + 13).width = 23;
  }
  sheet.getRow(1).height = 30;
  sheet.getRow(1).eachCell(cell => styleCell(cell, 'header'));
  steps.forEach((step, i) => {
    const row = i + 2;
    const value = 'M' + row;
    const start = step.boundary ? '0' : 'N' + (row - 1);
    const end = 'N' + row;
    const low = `MIN(${start},${end})`;
    const high = `MAX(${start},${end})`;
    const formulas: Record<string, string> = { B: `MAX(0,${low})+MIN(0,${high})`, I: high, J: '$J$2' };
    for (const [j, col] of ['C', 'D', 'E', 'F', 'G', 'H'].entries()) {
      const size = j % 2 ? `MIN(0,${low})-MIN(0,${high})` : `MAX(0,${high})-MAX(0,${low})`;
      formulas[col] = step.boundary ? (j < 2 ? size : '0') : j < 2 ? '0'
        : `IF(${value}${j < 4 ? '>=' : '<'}0,${size},0)`;
    }
    for (const [col, formula] of Object.entries(formulas)) {
      const cell = sheet.getCell(col + row);
      if ((col === 'J' && row === 2) || typeof cell.value !== 'number') continue;
      writeFormulaCell(cell, formula, cell.value, formats.currency);
    }
    const closing = i > 0 && i === steps.length - 1 && Math.abs(steps[i - 1].end - step.amount) < 1e-8;
    if (closing) writeFormulaCell(sheet.getCell(value), 'N' + (row - 1), step.amount, formats.currency);
    else writeNumericCell(sheet.getCell(value), step.amount, formats.currency);
    writeFormulaCell(sheet.getCell(end), start + '+' + value, step.end, formats.currency);
    const format = `IF(MOD(ABS(${value}),1)=0,"#,##0","#,##0.####")`;
    const sign = step.boundary ? '' : `IF(${value}>0,"+","")&`;
    writeFormulaCell(sheet.getCell('O' + row), `${sign}TEXT(${value},${format})`, labels[i]);
    sheet.getRow(row).height = 23;
    sheet.getRow(row).eachCell(cell => styleCell(cell, 'body', typeof cell.value === 'number' || typeof cell.result === 'number'));
  });
  zip.file(name, await workbookBytes(book));
}

export function waterfallRangeExtension(labels: string[]) {
  const points = labels.map((label, i) => `<c:pt idx="${i}"><c:v>${label}</c:v></c:pt>`).join('');
  return '<c:extLst><c:ext uri="{02D57815-91ED-43cb-92C2-25804820EDAC}">' +
    `<c15:datalabelsRange><c15:f>Sheet1!$O$2:$O$${labels.length + 1}</c15:f><c15:dlblRangeCache>` +
    `<c:ptCount val="${labels.length}"/>${points}</c15:dlblRangeCache></c15:datalabelsRange></c:ext></c:extLst>`;
}
