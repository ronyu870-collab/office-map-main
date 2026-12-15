import { addSheet, createWorkbook, formats, safeSumFormula, safeWeightedAverageFormula, writeFormulaCell } from '../excel';
import { reviewStatusLabels, type ExpiryPage } from './contracts';
import { expiryNeedsReview } from './timeline';

const header = ['楼宇', '租户', '面积（㎡）', '表面租金（元/㎡/月）', '预计到期起', '预计到期止', '剩余月数', '核实状态', '跟进顾问', '备注'];
const dayMs = 86_400_000;

function localDate(value: string | null) {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(value + 'T00:00:00Z');
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value ? date : null;
}

function validNumber(value: number | null | undefined, minimum: number) {
  return typeof value === 'number' && Number.isFinite(value) && value >= minimum ? value : null;
}

export function buildLeaseExpiryWorkbook(page: ExpiryPage) {
  const book = createWorkbook();
  const asOf = localDate(page.as_of);
  const values = page.items.map(item => {
    const start = localDate(item.proxy_start);
    const end = localDate(item.proxy_end);
    const area = validNumber(item.details?.area_sqm, Number.MIN_VALUE);
    const rent = validNumber(item.details?.face_rent, 0);
    const months = start && asOf ? Math.round(Math.max(0, (start.getTime() - asOf.getTime()) / dayMs) / 30.4375 * 10) / 10 : null;
    const status = expiryNeedsReview(item) ? '待核对' : reviewStatusLabels[item.review?.status ?? 'pending'];
    return [item.source.building, item.source.company, area, rent, start, end, months, status,
      item.assigned_name ?? (item.review?.assigned_to ? '已指派' : null), item.review?.notes] as const;
  });
  const summary = 6 + values.length;
  const sheet = addSheet(book, '到期线索', [
    ['高力国际 · 租约到期线索', ...Array(9).fill(null)],
    [`观察窗口 ${page.as_of} 至 ${page.window_end}（不含末日）。剩余月数按预计到期起日折算，租金按已录入的表面租金加权。`, ...Array(9).fill(null)],
    header,
    ...values,
    [],
    ['汇总', '线索条数', '到期总面积（㎡）', '面积加权平均租金', ...Array(6).fill(null)],
    [null, null, null, null],
  ], {
    headerRow: 3, freezeColumns: 2,
    widths: [28, 34, 19, 26, 18, 18, 14, 18, 19, 42],
    formats: { 3: formats.currency, 4: formats.currency, 5: 'yyyy-mm-dd', 6: 'yyyy-mm-dd', 7: formats.decimal },
    roles: { 1: 'title', 2: 'note', [summary - 1]: 'header', [summary]: 'total' },
  });
  sheet.mergeCells('A1:J1');
  sheet.mergeCells('A2:J2');
  for (let index = 0; index < values.length; index += 1) {
    sheet.getCell(index + 4, 5).numFmt = 'yyyy-mm-dd';
    sheet.getCell(index + 4, 6).numFmt = 'yyyy-mm-dd';
  }

  // Empty exports point to the blank detail row so the totals never refer to themselves.
  const last = Math.max(4, 3 + values.length);
  const areaRange = `C4:C${last}`;
  const rentRange = `D4:D${last}`;
  const areas = values.flatMap(row => row[2] == null ? [] : [row[2]]);
  const weighted = values.reduce((totals, row) => {
    if (row[2] == null || row[3] == null) return totals;
    return { weight: totals.weight + row[2], amount: totals.amount + row[2] * row[3] };
  }, { weight: 0, amount: 0 });
  writeFormulaCell(sheet.getCell(summary, 2), `IFERROR(COUNTA(H4:H${last}),"")`, values.length, formats.integer);
  writeFormulaCell(sheet.getCell(summary, 3), safeSumFormula(areaRange), areas.length ? areas.reduce((sum, area) => sum + area, 0) : null, formats.currency);
  writeFormulaCell(sheet.getCell(summary, 4), safeWeightedAverageFormula(rentRange, areaRange), weighted.weight > 0 ? weighted.amount / weighted.weight : null, formats.currency);
  return book;
}
