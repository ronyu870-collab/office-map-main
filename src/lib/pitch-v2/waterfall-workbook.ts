import JSZip from 'jszip';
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
  const book = await JSZip.loadAsync(bytes);
  const worksheet = 'xl/worksheets/sheet1.xml';
  const sheet = await book.file(worksheet)?.async('string');
  if (!sheet) throw new Error('PITCH_WATERFALL_SHEET_MISSING');
  let rows = 0;
  const linked = sheet.replace(/<dimension ref="[^"]+"\/>/, `<dimension ref="A1:O${steps.length + 1}"/>`)
    .replace('<sheetData>', '<cols><col min="13" max="15" width="23" customWidth="1"/></cols><sheetData>')
    .replace(/<row r="(\d+)"[^>]*>[\s\S]*?<\/row>/g, (xml, index: string) => {
      const row = Number(index);
      const line = xml.replace(/spans="[^"]+"/, 'spans="1:15"');
      if (row === 1) return line.replace('</row>',
        '<c r="M1" t="inlineStr"><is><t>金额 / Amount</t></is></c><c r="N1" t="inlineStr"><is><t>累计 / Total</t></is></c>' +
        '<c r="O1" t="inlineStr"><is><t>标签 / Label</t></is></c></row>');
      const i = row - 2;
      const step = steps[i];
      const value = 'M' + row;
      const start = step.boundary ? '0' : 'N' + (row - 1);
      const end = 'N' + row;
      const low = `MIN(${start},${end})`;
      const high = `MAX(${start},${end})`;
      const formulas: Record<string, string> = { B: `MAX(0,${low})+MIN(0,${high})`, I: high, J: '$J$2' };
      for (const [j, col] of ['C', 'D', 'E', 'F', 'G', 'H'].entries()) {
        const size = j % 2 ? `MIN(0,${low})-MIN(0,${high})` : `MAX(0,${high})-MAX(0,${low})`;
        formulas[col] = step.boundary ? (j < 2 ? size : '0') : j < 2 ? '0'
          : `IF(${value}${j < 4 ? '&gt;=' : '&lt;'}0,${size},0)`;
      }
      const cells = line.replace(/<c r="([B-J])\d+"><v>([^<]*)<\/v><\/c>/g, (original: string, col: string, cached: string) =>
        col === 'J' && row === 2 ? original : `<c r="${col}${row}"><f>${formulas[col]}</f><v>${cached || '0'}</v></c>`);
      const closing = i === steps.length - 1 && Math.abs(steps[i - 1].end - step.amount) < 1e-8;
      const format = `IF(MOD(ABS(${value}),1)=0,"#,##0","#,##0.####")`;
      const sign = step.boundary ? '' : `IF(${value}&gt;0,"+","")&amp;`;
      rows++;
      return cells.replace('</row>', `<c r="${value}">${closing ? `<f>N${row - 1}</f>` : ''}<v>${step.amount}</v></c>` +
        `<c r="${end}"><f>${start}+${value}</f><v>${step.end}</v></c>` +
        `<c r="O${row}" t="str"><f>${sign}TEXT(${value},${format})</f><v>${labels[i]}</v></c></row>`);
    });
  if (rows !== steps.length) throw new Error('PITCH_WATERFALL_ROWS_INVALID');
  book.file(worksheet, linked);
  zip.file(name, await book.generateAsync({ type: 'uint8array', compression: 'DEFLATE' }));
}

export function waterfallRangeExtension(labels: string[]) {
  const points = labels.map((label, i) => `<c:pt idx="${i}"><c:v>${label}</c:v></c:pt>`).join('');
  return '<c:extLst><c:ext uri="{02D57815-91ED-43cb-92C2-25804820EDAC}">' +
    `<c15:datalabelsRange><c15:f>Sheet1!$O$2:$O$${labels.length + 1}</c15:f><c15:dlblRangeCache>` +
    `<c:ptCount val="${labels.length}"/>${points}</c15:dlblRangeCache></c15:datalabelsRange></c:ext></c:extLst>`;
}
