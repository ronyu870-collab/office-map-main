import type { Cell, RowRole, ExcelValue } from './types';

export const formats = {
  integer: '#,##0', decimal: '#,##0.0', currency: '#,##0.00',
  percent: '0.0%', precisePercent: '0.00%',
} as const;

const edge = { style: 'thin', color: { argb: 'FFDDE6EF' } } as const;
const colors = { title: 'FFE2EEF9', header: 'FFE7F0F8', group: 'FFEDF4FA', total: 'FFF0F5F9' };

export function styleCell(cell: Cell, role: RowRole, numeric = false) {
  const emphasized = role !== 'body' && role !== 'note';
  cell.font = {
    name: numeric ? 'Calibri' : 'Microsoft YaHei', size: role === 'title' ? 15 : 11, bold: emphasized,
    color: { argb: emphasized ? 'FF173F63' : 'FF273C4F' },
  };
  cell.border = { bottom: edge, right: edge };
  if (role !== 'note' && role !== 'body') {
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: colors[role] } };
  }
  cell.alignment = { vertical: 'middle', horizontal: numeric ? 'right' : 'left', wrapText: !numeric };
}

export function displayWidth(value: ExcelValue): number {
  if (value instanceof Date) return 20;
  if (typeof value === 'number') return Math.max(12, String(Math.trunc(value)).length + 7);
  let width = 0;
  for (const character of String(value ?? '')) width += character.charCodeAt(0) > 255 ? 2 : 1;
  return width;
}
