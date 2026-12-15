import { GROUPS, type Field } from '../comparisonFields';
import {
  addSheet, createWorkbook, downloadWorkbook, formats, safeDifferenceFormula, styleCell, writeFormulaCell,
  type ExcelRow, type RowRole,
} from '../excel';

export type CompareColumn = {
  name: string;
  metricPeriod: string | null;
  // Numeric values match the comparison screen, with rates in percentage points.
  values: Record<string, unknown>;
};

function normalize(value: unknown, field: Field) {
  if (value == null || String(value).trim() === '') return null;
  if (field.kind === 'number' || field.kind === 'percent') {
    if (typeof value !== 'number' && typeof value !== 'string') return null;
    const n = Number(value);
    return Number.isFinite(n) ? (field.kind === 'percent' ? n / 100 : n) : null;
  }
  if (field.kind === 'boolean') return String(value) === 'true' ? '是' : String(value) === 'false' ? '否' : null;
  return String(value);
}

export function buildCompareWorkbook(columns: CompareColumn[]) {
  if (!columns.length) throw new Error('请选择对比楼宇');
  const book = createWorkbook();
  const alternatives = columns.slice(1);
  const header = ['对比指标', ...columns.map((c, i) => (i ? '' : '首推 · ') + c.name), '对比均值', '最高', '最低',
    ...alternatives.map(c => c.name + '\n较首推差值')];
  const rows: ExcelRow[] = [
    ['高力国际  |  楼宇对比'],
    ['各楼宇按所列季度统计。均值及极值包含首推楼宇，空值不参与计算。差值为各楼宇减首推，比例差用百分点表示。'],
    header, ['数据期', ...columns.map(c => c.metricPeriod)],
  ];
  const roles: Record<number, RowRole> = { 1: 'title', 2: 'note' };
  const numeric = new Map<number, { values: (number | null)[]; percent: boolean }>();
  for (const group of GROUPS) {
    const section = rows.length;
    rows.push([group.label]);
    for (const field of group.fields) {
      const values = columns.map(c => normalize(c.values[field.key], field));
      if (field.source !== 'metric' && values.every(v => v === null)) continue;
      rows.push([field.label + (field.unit ? '（' + field.unit + '）' : ''), ...values]);
      if (field.kind === 'number' || field.kind === 'percent') {
        numeric.set(rows.length, { values: values.map(v => typeof v === 'number' ? v : null), percent: field.kind === 'percent' });
      }
    }
    if (rows.length === section + 1) rows.pop();
    else roles[section + 1] = 'group';
  }
  const sheet = addSheet(book, '楼宇对比', rows, {
    headerRow: 3, freezeRows: 4, freezeColumns: 1, roles,
    widths: header.map((_, i) => i === 0 ? 32 : i > columns.length && i <= columns.length + 3 ? 16 : 24),
  });
  for (const key of Object.keys(roles)) sheet.mergeCells(+key, 1, +key, header.length);
  sheet.getRow(2).height = 42;
  for (const [index, { values, percent }] of numeric) {
    const row = sheet.getRow(index);
    const numbers = values.filter(v => v != null);
    const format = percent ? formats.precisePercent : formats.currency;
    const range = 'B' + index + ':' + row.getCell(columns.length + 1).address;
    values.forEach((_, i) => { row.getCell(i + 2).numFmt = format; });
    const results = [numbers.reduce((a, b) => a + b, 0) / numbers.length, Math.max(...numbers), Math.min(...numbers)];
    ['AVERAGE', 'MAX', 'MIN'].forEach((fn, i) => {
      const cell = row.getCell(columns.length + 2 + i);
      styleCell(cell, 'total', true);
      writeFormulaCell(cell, `IFERROR(IF(COUNT(${range})>0,${fn}(${range}),""),"")`, numbers.length ? results[i] : null, format);
    });
    alternatives.forEach((_, i) => {
      const cell = row.getCell(columns.length + 5 + i);
      styleCell(cell, 'body', true);
      const scale = percent ? 100 : 1;
      const current = values[i + 1], first = values[0];
      writeFormulaCell(cell, safeDifferenceFormula(row.getCell(i + 3).address, 'B' + index, scale),
        first == null || current == null ? null : (current - first) * scale, percent ? '0.00" 个百分点"' : format);
    });
  }
  return book;
}

export function exportCompareExcel(columns: CompareColumn[]) {
  return downloadWorkbook(buildCompareWorkbook(columns), '楼宇对比.xlsx');
}
