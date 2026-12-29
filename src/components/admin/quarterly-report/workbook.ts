import JSZip from 'jszip';
import {
  addSheet,
  createWorkbook,
  formats,
  safeDifferenceFormula,
  safeDivideFormula,
  safePercentChangeFormula,
  workbookBytes,
  writeFormulaCell,
  type ExcelRow,
  type RowRole,
} from '@/src/lib/excel';
import { baselineGrade, gradeGroups, gradeLabels } from '@/src/lib/buildings/baselineSort';
import {
  difference,
  finite,
  futureSummaryRows,
  METHOD_NOTE,
  periodLabel,
  rateChange,
  rawGradeLabel,
  snapshotLabel,
  type Detail,
  type Grade,
  type Period,
  type Report,
  type StockSummaryRow,
  type SupplyRow,
  type SupplySubmission,
} from './model';
import {
  addModifiedCellRule,
  clearSpacerCell,
  configurePrintSheet,
  deltaInk,
  PALETTE,
  styleColumnHeaderCell,
  styleGridCell,
  styleGroupBanner,
  styleSectionHeading,
  styleSubmarketRowCell,
  styleSummaryTotalRow,
  styleTitleBlock,
} from './workbookStyles';

const CHANGE = '+0.0%;-0.0%;0.0%';
const PP = '+0.0" pp";-0.0" pp";0.0" pp"';
const SIGNED_INT = '+#,##0;-#,##0;0';

export const WORKBOOK_TEMPLATE_ID = 'colliers-quarterly-unified-v3';

export type QuarterlyExportScope = 'all' | 'grade_a';

export const SHEET_NAMES = {
  stock: '全部楼宇最新汇总',
  stockGradeA: '甲级楼宇最新汇总',
  summary: '市场汇总',
  future: '未来供应',
  raw: '原始提交记录',
  baseline: '基准期参考',
} as const;

// Sheet 1 column indices (1-based) with narrow blank spacer columns at K(11), S(19), AA(27), AF(32)
export const STOCK_EDITABLE_COLUMNS = {
  owner: 8, // H
  property_management: 9, // I
  asking_rent: 20, // T
  management_fee: 21, // U
  face_rent: 22, // V
  rent_free_period: 23, // W
  vacant_area: 25, // Y
  notes: 34, // AH
  buildingId: 48, // AV
  expectedId: 49, // AW
  originalOwner: 50, originalManager: 51, // AX, AY
  rowType: 58, // BF
} as const;

// Sheet 3 column indices (1-based) with narrow blank spacer columns at L(12), S(19)
export const FUTURE_EDITABLE_COLUMNS = {
  owner: 9, // I
  property_management: 10, // J
  asking_rent: 13, // M
  management_fee: 14, // N
  face_rent: 15, // O
  rent_free_period: 16, // P
  vacant_area: 18, // R
  notes: 21, // U
  futureSupplyId: 30, // AD
  expectedId: 31, // AE
  originalOwner: 32, originalManager: 33, // AF, AG
} as const;

// 0-based colId indices inside autoFilter whose dropdown buttons should be hidden (spacer columns)
const STOCK_SPACER_COLS = new Set([11, 19, 27, 32]); // K, S, AA, AF
const FUTURE_SPACER_COLS = new Set([12, 19]); // L, S
const RAW_SPACER_COLS = new Set([5, 14]); // E, N

export interface FutureSupplyReport {
  period: Period;
  capturedAt: string;
  rows: SupplyRow[];
  summaryRows?: SupplyRow[];
  submissions?: SupplySubmission[];
}

function submittedAtFull(iso: string) {
  const fraction = iso.match(/:\d{2}\.(\d+)/)?.[1];
  return snapshotLabel(iso) + (fraction ? '.' + fraction : '');
}

function submittedAtDisplay(iso: string) {
  return new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(new Date(iso));
}

function parseCompletionYear(value?: string | null): number | string | null {
  const trimmed = value?.trim() ?? '';
  if (!trimmed) return null;
  if (/^\d{4}$/.test(trimmed)) return Number(trimmed);
  return trimmed;
}

function gradeShortLabel(grade: Grade | null): string {
  if (grade === 'A') return '甲级';
  if (grade === 'B') return '乙级';
  if (grade === 'BP') return '产业园';
  return '未分类';
}

const guard = (test: string, expression: string) => 'IFERROR(IF(' + test + ',' + expression + ',""),"")';
const positive = (ref: string) => 'AND(ISNUMBER(' + ref + '),' + ref + '>0)';

function diffExpr(currRef: string, origRef: string) {
  return `IF(AND(${currRef}="",${origRef}=""),FALSE,${currRef}<>${origRef})`;
}

function netRentFormula(faceRef: string, freeRef: string) {
  return guard(
    `AND(ISNUMBER(${faceRef}),${faceRef}>=0,ISNUMBER(${freeRef}),${freeRef}>=0,${freeRef}<=36)`,
    `${faceRef}*(36-${freeRef})/36`,
  );
}

function vacancyFormula(areaRef: string, vacantRef: string) {
  return guard(
    `AND(${positive(areaRef)},ISNUMBER(${vacantRef}),${vacantRef}>=0,${vacantRef}<=${areaRef})`,
    `${vacantRef}/${areaRef}`,
  );
}

function sumifsExpr(sheetName: string, sumCol: string, startRow: number, endRow: number, criteria: [string, string][]) {
  const rng = (col: string) => `'${sheetName}'!$${col}$${startRow}:$${col}$${endRow}`;
  const pairs = criteria.map(([col, val]) => `${rng(col)},${val}`).join(',');
  return pairs ? `SUMIFS(${rng(sumCol)},${pairs})` : `SUM(${rng(sumCol)})`;
}

function countNumericExpr(sheetName: string, col: string, startRow: number, endRow: number, criteria: [string, string][]) {
  const rng = (c: string) => `'${sheetName}'!$${c}$${startRow}:$${c}$${endRow}`;
  const all = [[col, '">-999999999999"'], [col, '"<999999999999"'], ...criteria]
    .map(([c, val]) => `${rng(c)},${val}`)
    .join(',');
  return `COUNTIFS(${all})`;
}

function quoteLiteral(text: string) {
  return `"${text.replace(/"/g, '""')}"`;
}

function launchQuarterText(raw?: string | null): string {
  if (!raw) return '';
  const cleaned = raw.trim().toUpperCase();
  if (/^[1-4]$/.test(cleaned)) return `Q${cleaned}`;
  return cleaned;
}

function buildBaselineSheet(
  workbook: ReturnType<typeof createWorkbook>,
  report: Report,
  previousLabel: string,
  yoyLabel: string,
  scope: QuarterlyExportScope = 'all',
) {
  const headers = [
    '基准标识', '基准季度', '大类代码', '子市场', '楼宇名称',
    '总面积', '净有效租金', '空置面积', '空置率',
    '租金计入面积', '租金加权分子', '空置计入面积', '有效空置面积',
    null, '__meta_key', '__meta_value',
  ];
  const items: { tag: 'PREV' | 'YOY'; period: string; detail: Detail }[] = [
    ...report.prior.map(detail => ({ tag: 'PREV' as const, period: previousLabel, detail })),
    ...report.yoy.map(detail => ({ tag: 'YOY' as const, period: yoyLabel, detail })),
  ];
  const metaPairs: [string, string | number][] = [
    ['template', WORKBOOK_TEMPLATE_ID],
    ['year', report.period.year],
    ['quarter', report.period.quarter],
    ['captured_at', report.capturedAt],
    ['scope', scope],
  ];
  const totalRows = Math.max(items.length, metaPairs.length);
  const rows: ExcelRow[] = Array.from({ length: totalRows }, (_, i) => {
    const entry = items[i];
    const meta = metaPairs[i];
    return [
      entry ? entry.tag : null,
      entry ? entry.period : null,
      entry ? (entry.detail.grade ?? '') : null,
      entry ? entry.detail.submarket : null,
      entry ? entry.detail.name : null,
      entry ? entry.detail.values.area : null,
      entry ? entry.detail.values.rent : null,
      entry ? entry.detail.values.vacant : null,
      entry ? entry.detail.values.vacancy : null,
      null,
      null,
      null,
      null,
      null,
      meta ? meta[0] : null,
      meta ? meta[1] : null,
    ];
  });
  const sheet = addSheet(workbook, SHEET_NAMES.baseline, [headers, ...rows], {
    headerRow: 1,
    widths: [10, 12, 10, 18, 26, 15, 18, 15, 12, 15, 18, 15, 15, 4, 16, 32],
    formats: {
      6: formats.integer,
      7: formats.decimal,
      8: formats.integer,
      9: formats.percent,
      10: formats.integer,
      11: formats.decimal,
      12: formats.integer,
      13: formats.integer,
    },
  });
  items.forEach(({ detail }, i) => {
    const r = i + 2;
    const v = detail.values;
    const rentArea = v.area !== null && v.rent !== null ? v.area : null;
    const rentNum = rentArea !== null && v.rent !== null ? rentArea * v.rent : null;
    const vacArea = v.area !== null && v.vacant !== null ? v.area : null;
    const effVac = vacArea !== null ? v.vacant : null;
    writeFormulaCell(sheet.getCell(`J${r}`), guard(`AND(${positive('F' + r)},${positive('G' + r)})`, `F${r}`), rentArea, formats.integer);
    writeFormulaCell(sheet.getCell(`K${r}`), guard(`ISNUMBER(J${r})`, `G${r}*J${r}`), rentNum, formats.decimal);
    writeFormulaCell(sheet.getCell(`L${r}`), guard(`AND(${positive('F' + r)},ISNUMBER(H${r}),H${r}>=0,H${r}<=F${r})`, `F${r}`), vacArea, formats.integer);
    writeFormulaCell(sheet.getCell(`M${r}`), guard(`ISNUMBER(L${r})`, `H${r}`), effVac, formats.integer);
  });
  sheet.state = 'hidden';
  return { sheet, rowCount: items.length };
}

type StockBlock = {
  grade: Grade | null;
  submarket: string;
  items: StockSummaryRow[];
};

function groupStockBySubmarket(items: StockSummaryRow[]): StockBlock[] {
  const blocks: StockBlock[] = [];
  for (const item of items) {
    const sub = item.submarket?.trim() || '未分类';
    const last = blocks[blocks.length - 1];
    if (!last || last.grade !== item.grade || last.submarket !== sub) {
      blocks.push({ grade: item.grade, submarket: sub, items: [item] });
    } else {
      last.items.push(item);
    }
  }
  return blocks;
}

function filterReportForScope(report: Report, scope: QuarterlyExportScope): Report {
  if (scope === 'all') return report;
  const gradeAMarkets = report.markets.filter(m => m.key === 'A');
  const gradeATotal = gradeAMarkets[0]?.rows.find(r => r.total) ?? report.city;
  return {
    ...report,
    stockSummary: report.stockSummary.filter(r => r.grade === 'A'),
    latest: report.latest.filter(d => d.grade === 'A'),
    raw: report.raw.filter(d => d.grade === 'A'),
    prior: report.prior.filter(d => d.grade === 'A'),
    yoy: report.yoy.filter(d => d.grade === 'A'),
    markets: gradeAMarkets,
    city: gradeATotal,
  };
}

function buildStockSummarySheet(
  workbook: ReturnType<typeof createWorkbook>,
  report: Report,
  currentLabel: string,
  previousLabel: string,
  subtitle: string,
  scope: QuarterlyExportScope = 'all',
) {
  const summaryRows = report.stockSummary;
  const blocks = groupStockBySubmarket(summaryRows);
  const sheetName = scope === 'grade_a' ? SHEET_NAMES.stockGradeA : SHEET_NAMES.stock;
  const sheetTitle = scope === 'grade_a'
    ? `${currentLabel} 北京甲级（含超甲）楼宇最新汇总`
    : `${currentLabel} 北京办公楼存量最新汇总`;

  // Clean single-line headers — units stated once cleanly in Row 2 subtitle
  const visibleHeaders: (string | null)[] = [
    // 基础信息 (1..10, A..J)
    '编号', '项目名称', '等级', '子市场', '行政区', '入市时间', '可租赁面积', '业主', '物业公司', '归属负责人',
    // Spacer (11, K)
    null,
    // 上季度 (12..18, L..R)
    '报价租金', '物业费', '表面租金', '免租期', '净有效租金', '空置面积', '空置率',
    // Spacer (19, S)
    null,
    // 本季度 (20..26, T..Z)
    '报价租金', '物业费', '表面租金', '免租期', '净有效租金', '空置面积', '空置率',
    // Spacer (27, AA)
    null,
    // 环比与核查 (28..31, AB..AE)
    '租金环比', '空置面积变化', '空置率变化', '数据检查',
    // Spacer (32, AF)
    null,
    // 填报与留痕 (33..38, AG..AL)
    '提交状态', '备注', '实际修改人', '提交来源', '提交时间', '本表修改',
  ];
  // Hidden cols (39..58, AM..BF)
  const hiddenHeaders = [
    '大类代码',
    '本季租金计入面积', '本季租金加权分子', '本季空置计入面积', '本季有效空置面积',
    '上季租金计入面积', '上季租金加权分子', '上季空置计入面积', '上季有效空置面积',
    '__building_id', '__expected_id',
    '__orig_owner', '__orig_prop', '__orig_asking', '__orig_mgmt', '__orig_face', '__orig_free', '__orig_vacant', '__orig_notes',
    '__row_type',
  ];
  const allHeaders = [...visibleHeaders, ...hiddenHeaders];

  type SheetEntry =
    | { kind: 'spacer' }
    | { kind: 'submarket'; block: StockBlock; startRow: number; endRow: number }
    | { kind: 'building'; item: StockSummaryRow; seq: number; isLastInBlock: boolean };

  const entries: SheetEntry[] = [];
  const dataRows: ExcelRow[] = [];

  let prevBlockGrade: Grade | null | undefined;
  for (const block of blocks) {
    // 1 blank row between submarkets within the same grade; 3 blank rows across major grades (甲级 / 乙级 / 产业园)
    const spacerCount = prevBlockGrade !== undefined && prevBlockGrade !== block.grade ? 3 : 1;
    for (let s = 0; s < spacerCount; s++) {
      entries.push({ kind: 'spacer' });
      const blankRow: (string | number | null)[] = Array(allHeaders.length).fill(null);
      blankRow[57] = 'E';
      dataRows.push(blankRow);
    }
    prevBlockGrade = block.grade;

    const summaryRowNum = 6 + dataRows.length;
    const startRow = summaryRowNum + 1;
    const endRow = summaryRowNum + block.items.length;
    entries.push({ kind: 'submarket', block, startRow, endRow });

    const blockLabel = `${block.submarket}（${gradeShortLabel(block.grade)}）`;
    const subRow: (string | number | null)[] = Array(allHeaders.length).fill(null);
    subRow[1] = blockLabel;
    subRow[57] = 'S';
    dataRows.push(subRow);

    block.items.forEach((item, idx) => {
      entries.push({ kind: 'building', item, seq: idx + 1, isLastInBlock: idx === block.items.length - 1 });
      const p = item.previous;
      const c = item.latest?.source;
      const prevRate = item.previousValues.vacancy;
      const currRate = item.latest?.values.vacancy ?? null;
      const prevRent = finite(p?.net_effective_rent);
      const currRent = finite(c?.net_effective_rent);
      const prevVac = finite(p?.vacant_area);
      const currVac = finite(c?.vacant_area);
      const rentChg = rateChange(currRent, prevRent);
      const vacAreaChg = difference(currVac, prevVac);
      const vacRateChg = difference(currRate, prevRate);

      const ownerVal = item.owner || null;
      const propVal = item.propertyManagement || null;
      const cAsk = finite(c?.asking_rent);
      const cMgmt = finite(c?.management_fee);
      const cFace = finite(c?.face_rent);
      const cFree = finite(c?.rent_free_period);
      const notesVal = c?.notes || null;

      dataRows.push([
        // A..J (1..10)
        idx + 1,
        item.name,
        item.gradeRaw,
        item.submarket,
        item.district || null,
        parseCompletionYear(item.completionYear),
        item.totalArea,
        ownerVal,
        propVal,
        item.responsible,
        // K (11) spacer
        null,
        // L..R (12..18) prior
        finite(p?.asking_rent),
        finite(p?.management_fee),
        finite(p?.face_rent),
        finite(p?.rent_free_period),
        prevRent,
        prevVac,
        prevRate,
        // S (19) spacer
        null,
        // T..Z (20..26) current
        cAsk,
        cMgmt,
        cFace,
        cFree,
        currRent,
        currVac,
        currRate,
        // AA (27) spacer
        null,
        // AB..AE (28..31) deltas & check
        rentChg,
        vacAreaChg,
        vacRateChg === null ? null : vacRateChg * 100,
        item.submitted ? (item.latest?.checks.join('；') || null) : '本季未提交',
        // AF (32) spacer
        null,
        // AG..AL (33..38) meta & modified flag
        item.submitted ? '已提交' : '未提交',
        notesVal,
        item.latest?.operator || null,
        item.latest ? (c?.submission_source === 'admin_override' ? '管理员修改' : '本人填报') : null,
        c ? submittedAtDisplay(c.created_at) : null,
        null, // AL: 本表修改 (formula)
        // AM..BF (39..58) hidden
        item.grade ?? '',
        null, null, null, null,
        null, null, null, null,
        item.buildingId,
        c ? String(c.id) : null,
        ownerVal,
        propVal,
        cAsk,
        cMgmt,
        cFace,
        cFree,
        currVac,
        notesVal,
        'B',
      ]);
    });
  }

  // Compact base info widths + comfortable 11pt readability on metric columns
  const widths = [
    // A..J (1..10)
    6, 18, 7.5, 10.5, 8.5, 9.5, 12.5, 12, 12, 12,
    // K (11) spacer
    1.3,
    // L..R (12..18) prior
    11.5, 10, 11.5, 9.5, 13, 11.5, 10,
    // S (19) spacer
    1.3,
    // T..Z (20..26) current
    11.5, 10, 11.5, 9.5, 13, 11.5, 10,
    // AA (27) spacer
    1.3,
    // AB..AE (28..31) delta & check
    11.5, 14, 12.5, 22,
    // AF (32) spacer
    1.3,
    // AG..AL (33..38) meta
    11, 18, 12.5, 11, 19, 11,
    // AM..BF (39..58) hidden
    10, 14, 16, 14, 14, 14, 16, 14, 14,
    24, 24,
    14, 14, 12, 12, 12, 10, 12, 18,
    6,
  ];
  const sheetFormats: Record<number, string> = {
    1: formats.integer,
    6: '0',
    7: formats.integer,
    12: formats.integer,
    13: formats.integer,
    14: formats.decimal,
    15: formats.decimal,
    16: formats.decimal,
    17: formats.integer,
    18: formats.percent,
    20: formats.integer,
    21: formats.integer,
    22: formats.decimal,
    23: formats.decimal,
    24: formats.decimal,
    25: formats.integer,
    26: formats.percent,
    28: CHANGE,
    29: SIGNED_INT,
    30: PP,
    40: formats.integer,
    41: formats.decimal,
    42: formats.integer,
    43: formats.integer,
    44: formats.integer,
    45: formats.decimal,
    46: formats.integer,
    47: formats.integer,
  };

  const sheet = addSheet(
    workbook,
    sheetName,
    [
      [sheetTitle],
      [`单位：租金与物业费 元/㎡/月 · 面积 ㎡ · 免租期 月 · 空置率变化 百分点(pp)   ｜   ${subtitle}   ｜   在跟 ${summaryRows.length} 栋（已交 ${report.latest.length} 栋）   ｜   改格自动标红`],
      [],
      Array(allHeaders.length).fill(null),
      allHeaders,
      ...dataRows,
    ],
    {
      roles: { 1: 'title', 2: 'note', 4: 'group', 5: 'header' },
      headerRow: 5,
      freezeRows: 5,
      freezeColumns: 2,
      autoFilter: false,
      widths,
      formats: sheetFormats,
    },
  );

  const visibleCols = visibleHeaders.length; // 38 (A..AL)
  const blockStartCols = new Set([1, 12, 20, 28, 33]);
  const blockEndCols = new Set([10, 18, 26, 31, 38]);
  const numericCols = new Set([7, 12, 13, 14, 15, 16, 17, 18, 20, 21, 22, 23, 24, 25, 26, 28, 29, 30]);
  const centerCols = new Set([1, 3, 6, 33, 36, 37, 38]);
  const currInputCols = new Set([20, 21, 22, 23, 25]);
  const currCalcCols = new Set([24, 26]);

  // 1. Clean title block + subtle gap
  styleTitleBlock(sheet, visibleCols, { accentColor: PALETTE.titleAccent });
  sheet.getRow(3).height = 8;

  // 2. Row 4: Calm group banners floating cleanly with white spacer columns between them
  styleGroupBanner(sheet, 4, 1, 10, '基础信息', PALETTE.neutralBanner, { ink: PALETTE.inkPrimary });
  styleGroupBanner(sheet, 4, 12, 18, `上季度对照（${previousLabel}）`, PALETTE.prevBanner, { ink: PALETTE.inkSage });
  styleGroupBanner(sheet, 4, 20, 26, `本季度数据（${currentLabel}）`, PALETTE.currBanner, { ink: PALETTE.inkAmber });
  styleGroupBanner(sheet, 4, 28, 31, '环比变化与核查', PALETTE.neutralBanner, { ink: PALETTE.inkPrimary });
  styleGroupBanner(sheet, 4, 33, 38, '填报与留痕', PALETTE.neutralBanner, { ink: PALETTE.inkPrimary });
  for (const sc of STOCK_SPACER_COLS) clearSpacerCell(sheet.getCell(4, sc));

  // 3. Row 5: Clean single-line headers, comfortable height, left-aligned away from AutoFilter arrows
  const headerRow = sheet.getRow(5);
  headerRow.height = 32;
  for (let col = 1; col <= visibleCols; col++) {
    if (STOCK_SPACER_COLS.has(col)) {
      clearSpacerCell(headerRow.getCell(col));
      continue;
    }
    styleColumnHeaderCell(headerRow.getCell(col), {
      bg: PALETTE.headerSurface,
      ink: PALETTE.inkPrimary,
      align: 'left',
      blockStart: blockStartCols.has(col),
      blockEnd: blockEndCols.has(col),
    });
  }

  if (dataRows.length > 0) {
    sheet.autoFilter = {
      from: { row: 5, column: 1 },
      to: { row: 5 + dataRows.length, column: visibleCols },
    };
  }
  for (let col = visibleCols + 1; col <= allHeaders.length; col++) {
    sheet.getColumn(col).hidden = true;
  }

  // 4. Populate formulas & calm styling
  const stockEditPairs: [string, string][] = [
    ['H', 'AX'],
    ['I', 'AY'],
    ['T', 'AZ'],
    ['U', 'BA'],
    ['V', 'BB'],
    ['W', 'BC'],
    ['Y', 'BD'],
    ['AH', 'BE'],
  ];

  const buildingCalcCache = new Map<number, {
    area: number | null;
    prevRentWeight: number | null;
    prevRentNum: number | null;
    prevVacWeight: number | null;
    prevEffVac: number | null;
    currRentWeight: number | null;
    currRentNum: number | null;
    currVacWeight: number | null;
    currEffVac: number | null;
    submitted: boolean;
  }>();

  // Pass A: blank spacer rows + building rows
  entries.forEach((entry, idx) => {
    const r = idx + 6;
    const row = sheet.getRow(r);

    if (entry.kind === 'spacer') {
      row.height = idx === 0 ? 12 : 16;
      for (let col = 1; col <= visibleCols; col++) clearSpacerCell(row.getCell(col));
      return;
    }
    if (entry.kind !== 'building') return;

    const item = entry.item;
    const checkLen = (item.submitted ? item.latest?.checks.join('；') ?? '' : '本季未提交').length;
    row.height = checkLen > 18 ? 48 : 27;

    const p = item.previous;
    const c = item.latest?.source;

    const pFace = finite(p?.face_rent);
    const pFree = finite(p?.rent_free_period);
    const pStoredNet = finite(p?.net_effective_rent);
    let prevNetEffective: number | null = pStoredNet;
    if (pFace !== null && pFace >= 0 && pFree !== null && pFree >= 0 && pFree <= 36) {
      const calc = (pFace * (36 - pFree)) / 36;
      if (pStoredNet === null || Math.abs(calc - pStoredNet) <= 0.05) {
        writeFormulaCell(sheet.getCell(`P${r}`), netRentFormula(`N${r}`, `O${r}`), calc, formats.decimal);
        prevNetEffective = calc;
      }
    }

    const pArea = finite(p?.total_area);
    const pVac = finite(p?.vacant_area);
    let prevVacRate = item.previousValues.vacancy;
    if (
      item.totalArea !== null &&
      item.totalArea > 0 &&
      pVac !== null &&
      pVac >= 0 &&
      pVac <= item.totalArea &&
      (pArea === null || Math.abs(pArea - item.totalArea) <= 0.5)
    ) {
      const calc = pVac / item.totalArea;
      writeFormulaCell(sheet.getCell(`R${r}`), vacancyFormula(`G${r}`, `Q${r}`), calc, formats.percent);
      prevVacRate = calc;
    }

    const cFace = finite(c?.face_rent);
    const cFree = finite(c?.rent_free_period);
    const cStoredNet = finite(c?.net_effective_rent);
    let currNetEffective: number | null = cStoredNet;
    if (!item.submitted) {
      writeFormulaCell(sheet.getCell(`X${r}`), netRentFormula(`V${r}`, `W${r}`), null, formats.decimal);
      currNetEffective = null;
    } else if (cFace !== null && cFace >= 0 && cFree !== null && cFree >= 0 && cFree <= 36) {
      const calc = (cFace * (36 - cFree)) / 36;
      if (cStoredNet === null || Math.abs(calc - cStoredNet) <= 0.05) {
        writeFormulaCell(sheet.getCell(`X${r}`), netRentFormula(`V${r}`, `W${r}`), calc, formats.decimal);
        currNetEffective = calc;
      }
    }

    const cVac = finite(c?.vacant_area);
    const currVacRate =
      item.totalArea !== null && item.totalArea > 0 && cVac !== null && cVac >= 0 && cVac <= item.totalArea
        ? cVac / item.totalArea
        : null;
    writeFormulaCell(sheet.getCell(`Z${r}`), vacancyFormula(`G${r}`, `Y${r}`), currVacRate, formats.percent);

    const rentChg = rateChange(currNetEffective, prevNetEffective);
    writeFormulaCell(
      sheet.getCell(`AB${r}`),
      guard(`AND(ISNUMBER(X${r}),ISNUMBER(P${r}),P${r}>0)`, `(X${r}-P${r})/P${r}`),
      rentChg,
      CHANGE,
    );

    const vacAreaChg = difference(cVac, pVac);
    writeFormulaCell(sheet.getCell(`AC${r}`), safeDifferenceFormula(`Y${r}`, `Q${r}`), vacAreaChg, SIGNED_INT);

    const vacRateChg = difference(currVacRate, prevVacRate);
    const vacRateChgPp = vacRateChg === null ? null : vacRateChg * 100;
    writeFormulaCell(
      sheet.getCell(`AD${r}`),
      safeDifferenceFormula(`Z${r}`, `R${r}`, 100),
      vacRateChgPp,
      PP,
    );

    // AL: 本表修改 indicator
    const modChecks = stockEditPairs.map(([cur, orig]) => diffExpr(`${cur}${r}`, `${orig}${r}`));
    writeFormulaCell(
      sheet.getCell(`AL${r}`),
      `IFERROR(IF(OR(${modChecks.join(',')}),"已修改",""),"")`,
      '',
    );

    // Hidden helper columns AN..AU for submarket summaries & Sheet 2 SUMIFS
    const validArea = item.totalArea !== null && item.totalArea > 0 ? item.totalArea : null;
    const currRentWeight = validArea !== null && currNetEffective !== null && currNetEffective > 0 ? validArea : null;
    const currRentNum = currRentWeight !== null && currNetEffective !== null ? currRentWeight * currNetEffective : null;
    const currVacWeight = validArea !== null && cVac !== null && cVac >= 0 && cVac <= validArea ? validArea : null;
    const currEffVac = currVacWeight !== null ? cVac : null;

    const prevRentWeight = validArea !== null && prevNetEffective !== null && prevNetEffective > 0 ? validArea : null;
    const prevRentNum = prevRentWeight !== null && prevNetEffective !== null ? prevRentWeight * prevNetEffective : null;
    const prevVacWeight = validArea !== null && pVac !== null && pVac >= 0 && pVac <= validArea ? validArea : null;
    const prevEffVac = prevVacWeight !== null ? pVac : null;

    writeFormulaCell(sheet.getCell(`AN${r}`), guard(`AND(${positive('G' + r)},${positive('X' + r)})`, `G${r}`), currRentWeight, formats.integer);
    writeFormulaCell(sheet.getCell(`AO${r}`), guard(`ISNUMBER(AN${r})`, `X${r}*AN${r}`), currRentNum, formats.decimal);
    writeFormulaCell(sheet.getCell(`AP${r}`), guard(`AND(${positive('G' + r)},ISNUMBER(Y${r}),Y${r}>=0,Y${r}<=G${r})`, `G${r}`), currVacWeight, formats.integer);
    writeFormulaCell(sheet.getCell(`AQ${r}`), guard(`ISNUMBER(AP${r})`, `Y${r}`), currEffVac, formats.integer);

    writeFormulaCell(sheet.getCell(`AR${r}`), guard(`AND(${positive('G' + r)},${positive('P' + r)})`, `G${r}`), prevRentWeight, formats.integer);
    writeFormulaCell(sheet.getCell(`AS${r}`), guard(`ISNUMBER(AR${r})`, `P${r}*AR${r}`), prevRentNum, formats.decimal);
    writeFormulaCell(sheet.getCell(`AT${r}`), guard(`AND(${positive('G' + r)},ISNUMBER(Q${r}),Q${r}>=0,Q${r}<=G${r})`, `G${r}`), prevVacWeight, formats.integer);
    writeFormulaCell(sheet.getCell(`AU${r}`), guard(`ISNUMBER(AT${r})`, `Q${r}`), prevEffVac, formats.integer);

    buildingCalcCache.set(r, {
      area: validArea,
      prevRentWeight,
      prevRentNum,
      prevVacWeight,
      prevEffVac,
      currRentWeight,
      currRentNum,
      currVacWeight,
      currEffVac,
      submitted: item.submitted,
    });

    const hasHardOrWarnCheck = item.submitted && (item.latest?.checks.length ?? 0) > 0;
    const isSuperGrade = item.gradeRaw.includes('超甲');

    for (let col = 1; col <= visibleCols; col++) {
      if (STOCK_SPACER_COLS.has(col)) {
        clearSpacerCell(row.getCell(col));
        continue;
      }
      let fill: string = PALETTE.white;
      let ink: string = PALETTE.inkPrimary;
      let bold = false;

      if (col === 2) {
        bold = true;
      } else if (col === 3) {
        ink = isSuperGrade ? PALETTE.inkNavy : PALETTE.inkSecondary;
        bold = isSuperGrade;
      } else if (col === 1 || col === 5 || col === 6) {
        ink = PALETTE.inkMuted;
      } else if (col === 10 && item.responsible.startsWith('已离职人员')) {
        ink = PALETTE.inkMuted;
      } else if (col >= 12 && col <= 18) {
        // Uniform single-tone soft sage across entire prior block (no internal checkerboard!)
        fill = PALETTE.prevTint;
        ink = PALETTE.inkPrimary;
        bold = col === 16 || col === 18;
      } else if (currInputCols.has(col)) {
        fill = PALETTE.currInputTint;
        ink = PALETTE.inkPrimary;
      } else if (currCalcCols.has(col)) {
        // Clean crisp white for calculated values (no blue/yellow striping!)
        fill = PALETTE.white;
        ink = PALETTE.inkNavy;
        bold = true;
      } else if (col === 28) {
        ink = deltaInk(rentChg);
        bold = rentChg !== null && Math.abs(rentChg) > 1e-9;
      } else if (col === 29) {
        ink = deltaInk(vacAreaChg);
      } else if (col === 30) {
        ink = deltaInk(vacRateChgPp);
        bold = vacRateChgPp !== null && Math.abs(vacRateChgPp) > 1e-9;
      } else if (col === 31) {
        if (hasHardOrWarnCheck) {
          ink = PALETTE.inkAlert;
          bold = true;
        } else if (!item.submitted) {
          ink = PALETTE.statusPendingInk;
        } else {
          ink = PALETTE.inkMuted;
        }
      } else if (col === 33) {
        bold = true;
        ink = item.submitted ? PALETTE.statusDoneInk : PALETTE.statusPendingInk;
      } else if (col >= 34) {
        ink = col === 34 ? PALETTE.inkPrimary : PALETTE.inkMuted;
      }

      const align = centerCols.has(col) ? 'center' : numericCols.has(col) ? 'right' : 'left';
      styleGridCell(row.getCell(col), {
        fill,
        ink,
        bold,
        align,
        blockStart: blockStartCols.has(col),
        blockEnd: blockEndCols.has(col),
        lastRow: entry.isLastInBlock,
        wrap: col === 31 || col === 34,
      });
    }
  });

  // Pass B: submarket summary rows
  entries.forEach((entry, idx) => {
    if (entry.kind !== 'submarket') return;
    const r = idx + 6;
    const { startRow: s, endRow: e } = entry;
    const row = sheet.getRow(r);
    row.height = 29;

    let areaSum = 0, hasArea = false;
    let pRentW = 0, pRentN = 0, pVacW = 0, pVacN = 0;
    let cRentW = 0, cRentN = 0, cVacW = 0, cVacN = 0;
    let submittedCnt = 0;
    const totalCnt = e - s + 1;
    for (let br = s; br <= e; br++) {
      const m = buildingCalcCache.get(br);
      if (!m) continue;
      if (m.area !== null) { areaSum += m.area; hasArea = true; }
      if (m.prevRentWeight !== null && m.prevRentNum !== null) { pRentW += m.prevRentWeight; pRentN += m.prevRentNum; }
      if (m.prevVacWeight !== null && m.prevEffVac !== null) { pVacW += m.prevVacWeight; pVacN += m.prevEffVac; }
      if (m.currRentWeight !== null && m.currRentNum !== null) { cRentW += m.currRentWeight; cRentN += m.currRentNum; }
      if (m.currVacWeight !== null && m.currEffVac !== null) { cVacW += m.currVacWeight; cVacN += m.currEffVac; }
      if (m.submitted) submittedCnt++;
    }

    const pRent = pRentW > 0 ? pRentN / pRentW : null;
    const pVac = pVacW > 0 ? pVacN : null;
    const pRate = pVacW > 0 ? pVacN / pVacW : null;
    const cRent = cRentW > 0 ? cRentN / cRentW : null;
    const cVac = cVacW > 0 ? cVacN : null;
    const cRate = cVacW > 0 ? cVacN / cVacW : null;
    const rChg = rateChange(cRent, pRent);
    const vAreaChg = difference(cVac, pVac);
    const vRateChg = difference(cRate, pRate);
    const vRateChgPp = vRateChg === null ? null : vRateChg * 100;

    writeFormulaCell(sheet.getCell(`G${r}`), guard(`SUM(G${s}:G${e})>0`, `SUM(G${s}:G${e})`), hasArea ? areaSum : null, formats.integer);
    writeFormulaCell(sheet.getCell(`P${r}`), safeDivideFormula(`SUM(AS${s}:AS${e})`, `SUM(AR${s}:AR${e})`), pRent, formats.decimal);
    writeFormulaCell(sheet.getCell(`Q${r}`), guard(`SUM(AT${s}:AT${e})>0`, `SUM(AU${s}:AU${e})`), pVac, formats.integer);
    writeFormulaCell(sheet.getCell(`R${r}`), safeDivideFormula(`SUM(AU${s}:AU${e})`, `SUM(AT${s}:AT${e})`), pRate, formats.percent);

    writeFormulaCell(sheet.getCell(`X${r}`), safeDivideFormula(`SUM(AO${s}:AO${e})`, `SUM(AN${s}:AN${e})`), cRent, formats.decimal);
    writeFormulaCell(sheet.getCell(`Y${r}`), guard(`SUM(AP${s}:AP${e})>0`, `SUM(AQ${s}:AQ${e})`), cVac, formats.integer);
    writeFormulaCell(sheet.getCell(`Z${r}`), safeDivideFormula(`SUM(AQ${s}:AQ${e})`, `SUM(AP${s}:AP${e})`), cRate, formats.percent);

    writeFormulaCell(sheet.getCell(`AB${r}`), safePercentChangeFormula(`X${r}`, `P${r}`), rChg, CHANGE);
    writeFormulaCell(sheet.getCell(`AC${r}`), safeDifferenceFormula(`Y${r}`, `Q${r}`), vAreaChg, SIGNED_INT);
    writeFormulaCell(sheet.getCell(`AD${r}`), safeDifferenceFormula(`Z${r}`, `R${r}`, 100), vRateChgPp, PP);
    writeFormulaCell(
      sheet.getCell(`AG${r}`),
      `IFERROR("已交 "&COUNTIF(AG${s}:AG${e},"已提交")&"/"&COUNTA(B${s}:B${e}),"")`,
      `已交 ${submittedCnt}/${totalCnt}`,
    );
    writeFormulaCell(
      sheet.getCell(`AL${r}`),
      `IFERROR(IF(COUNTIF(AL${s}:AL${e},"已修改")>0,"改 "&COUNTIF(AL${s}:AL${e},"已修改")&" 栋",""),"")`,
      '',
    );

    for (let col = 1; col <= visibleCols; col++) {
      if (STOCK_SPACER_COLS.has(col)) {
        clearSpacerCell(row.getCell(col));
        continue;
      }
      let ink: string = PALETTE.inkPrimary;
      if (col === 2) ink = PALETTE.inkNavy;
      else if (col === 28) ink = deltaInk(rChg);
      else if (col === 29) ink = deltaInk(vAreaChg);
      else if (col === 30) ink = deltaInk(vRateChgPp);
      else if (col === 33) ink = PALETTE.inkSecondary;

      const align = centerCols.has(col) ? 'center' : numericCols.has(col) ? 'right' : 'left';
      styleSubmarketRowCell(row.getCell(col), {
        ink,
        align,
        blockStart: blockStartCols.has(col),
        blockEnd: blockEndCols.has(col),
      });
    }
  });

  // 5. Conditional formatting for all 8 editable columns + AL (本表修改)
  if (dataRows.length > 0) {
    const firstRow = 6;
    const lastRow = 5 + dataRows.length;
    for (const [cur, orig] of stockEditPairs) {
      addModifiedCellRule(
        sheet,
        `${cur}${firstRow}:${cur}${lastRow}`,
        `AND($BF${firstRow}="B",${diffExpr(`${cur}${firstRow}`, `${orig}${firstRow}`)})`,
      );
    }
    addModifiedCellRule(
      sheet,
      `AL${firstRow}:AL${lastRow}`,
      `AL${firstRow}<>""`,
    );
  }

  configurePrintSheet(sheet);
  return { sheet, sheetName, bodyRowCount: dataRows.length };
}

function buildMarketSummarySheet(
  workbook: ReturnType<typeof createWorkbook>,
  report: Report,
  currentLabel: string,
  previousLabel: string,
  yoyLabel: string,
  subtitle: string,
  stockSheetName: string,
  stockBodyRowCount: number,
  baselineRowCount: number,
  scope: QuarterlyExportScope = 'all',
) {
  // 18 cols (A..R) with 3 narrow pure-white blank spacer columns at F(6), J(10), N(14)
  // Order: Grade A FIRST -> Grade B -> Business Park -> Beijing Overall at bottom
  // Inside each grade: submarkets first, total row at the BOTTOM (like classic Sum_A)
  const headers: (string | null)[] = [
    // Block 1: 规模与吸纳 (1..5, A..E)
    '商圈',
    '已交栋数',
    '在跟总数',
    '当前存量面积',
    '净吸纳量',
    // Spacer (6, F)
    null,
    // Block 2: 空置率表现 (7..9, G..I)
    `${currentLabel}\n空置率`,
    '空置环比',
    '空置同比',
    // Spacer (10, J)
    null,
    // Block 3: 净有效租金表现 (11..13, K..M)
    `${currentLabel}\n租金`,
    '租金环比',
    '租金同比',
    // Spacer (14, N)
    null,
    // Block 4: 历史基准对照 (15..18, O..R)
    `${previousLabel}\n空置率`,
    `${yoyLabel}\n空置率`,
    `${previousLabel}\n租金`,
    `${yoyLabel}\n租金`,
  ];

  const rows: ExcelRow[] = [
    [scope === 'grade_a' ? `${currentLabel} 北京甲级（含超甲）市场汇总` : `${currentLabel} 北京办公楼市场汇总`],
    [`单位：净有效租金 元/㎡/月 · 面积与净吸纳量 ㎡ · 空置率变化 百分点(pp)   ｜   ${subtitle}`],
    [METHOD_NOTE],
    [],
  ];
  const roles: Record<number, RowRole> = { 1: 'title', 2: 'note', 3: 'note' };
  const sectionHeaderRows: number[] = [];
  const tableHeaderRows: number[] = [];
  const blankRows: number[] = [4];
  const bindings: {
    rowNum: number;
    isLastDataBeforeTotal: boolean;
    gradeKey: string | null;
    submarket: string | null;
    marketRow: Report['city'];
    displayName: string;
  }[] = [];

  const totalLabelByKey: Record<string, string> = {
    A: '甲级合计',
    B: '乙级合计',
    BP: '产业园合计',
  };

  // Grade A first, then Grade B, then Business Park, then Beijing Overall at bottom (or Grade A only when scope === 'grade_a')
  const marketSections = report.markets.map(g => {
    const subRows = g.rows.filter(r => !r.total);
    const totalRow = g.rows.find(r => r.total);
    return {
      key: g.key as string | null,
      label: g.key === 'A' ? gradeLabels.A : g.label,
      rows: totalRow ? [...subRows, totalRow] : subRows,
    };
  });
  const sections = scope === 'grade_a'
    ? marketSections
    : [
        ...marketSections,
        { key: null as string | null, label: '北京全城整体', rows: [report.city] },
      ];

  sections.forEach((section, secIdx) => {
    const secRow = rows.length + 1;
    roles[secRow] = 'group';
    sectionHeaderRows.push(secRow);
    rows.push([section.label]);

    const hdrRow = rows.length + 1;
    roles[hdrRow] = 'header';
    tableHeaderRows.push(hdrRow);
    rows.push(headers);

    section.rows.forEach((row, idxInSec) => {
      const n = rows.length + 1;
      if (row.total) roles[n] = 'total';
      const displayName = row.total
        ? (section.key ? totalLabelByKey[section.key] ?? '合计' : '北京整体')
        : row.name;
      bindings.push({
        rowNum: n,
        isLastDataBeforeTotal: !row.total && idxInSec === section.rows.length - 2,
        gradeKey: section.key,
        submarket: row.total ? null : row.name,
        marketRow: row,
        displayName,
      });
      rows.push([
        displayName,
        row.current.count,
        row.trackedCount,
        row.stockArea,
        row.netAbsorption,
        null, // F spacer
        row.current.vacancy,
        row.vacancyChange === null ? null : row.vacancyChange * 100,
        row.vacancyYoyChange === null ? null : row.vacancyYoyChange * 100,
        null, // J spacer
        row.current.rent,
        row.rentChange,
        row.rentYoyChange,
        null, // N spacer
        row.previous.vacancy,
        row.yoy.vacancy,
        row.previous.rent,
        row.yoy.rent,
      ]);
    });

    if (secIdx < sections.length - 1) {
      // 3 generous blank breathing rows between major market sections
      for (let b = 0; b < 3; b++) {
        blankRows.push(rows.length + 1);
        rows.push([]);
      }
    }
  });

  const sheetFormats: Record<number, string> = {
    2: formats.integer,
    3: formats.integer,
    4: formats.integer,
    5: SIGNED_INT,
    7: formats.percent,
    8: PP,
    9: PP,
    11: formats.decimal,
    12: CHANGE,
    13: CHANGE,
    15: formats.percent,
    16: formats.percent,
    17: formats.decimal,
    18: formats.decimal,
  };

  const sheet = addSheet(workbook, SHEET_NAMES.summary, rows, {
    roles,
    freezeRows: 3,
    freezeColumns: 1,
    widths: [
      15, 11, 11, 15, 13,
      1.3, // F spacer
      14.5, 11.5, 11.5,
      1.3, // J spacer
      14, 11, 11,
      1.3, // N spacer
      14.5, 14.5, 13.5, 13.5,
    ],
    formats: sheetFormats,
  });

  const visibleCols = headers.length; // 18 (A..R)
  const spacerCols = new Set([6, 10, 14]);
  const blockStartCols = new Set([1, 7, 11, 15]);
  const blockEndCols = new Set([5, 9, 13, 18]);
  const numericCols = new Set([2, 3, 4, 5, 7, 8, 9, 11, 12, 13, 15, 16, 17, 18]);
  const deltaCols = new Set([8, 9, 12, 13]);
  const refCols = new Set([15, 16, 17, 18]);

  styleTitleBlock(sheet, visibleCols, { hasMethodNote: true, accentColor: PALETTE.titleAccent });
  for (const br of blankRows) {
    sheet.getRow(br).height = 14;
    for (let col = 1; col <= visibleCols; col++) clearSpacerCell(sheet.getCell(br, col));
  }

  for (const r of sectionHeaderRows) {
    styleSectionHeading(sheet, r, visibleCols, PALETTE.titleAccent);
  }

  for (const r of tableHeaderRows) {
    const hdr = sheet.getRow(r);
    hdr.height = 40;
    for (let col = 1; col <= visibleCols; col++) {
      if (spacerCols.has(col)) {
        clearSpacerCell(hdr.getCell(col));
        continue;
      }
      let bg: string = PALETTE.sumCoreHeader;
      let ink: string = PALETTE.inkNavy;
      if (deltaCols.has(col)) {
        bg = PALETTE.sumDeltaHeader;
        ink = PALETTE.inkAmber;
      } else if (refCols.has(col)) {
        bg = PALETTE.sumRefHeader;
        ink = PALETTE.inkSecondary;
      }
      styleColumnHeaderCell(hdr.getCell(col), {
        bg,
        ink,
        align: col === 1 ? 'left' : 'right',
        wrap: true,
        blockStart: blockStartCols.has(col),
        blockEnd: blockEndCols.has(col),
      });
    }
  }

  const s1Name = stockSheetName;
  const refName = SHEET_NAMES.baseline;
  const s1Start = 6;
  const s1End = 5 + stockBodyRowCount;
  const refEnd = 1 + baselineRowCount;

  for (const { rowNum: r, isLastDataBeforeTotal, gradeKey, submarket, marketRow } of bindings) {
    // Filter by BF="B" so blank spacer rows ('E') and submarket summary rows ('S') are skipped cleanly
    const s1Criteria: [string, string][] = [['BF', '"B"']];
    if (gradeKey) s1Criteria.push(['AM', quoteLiteral(gradeKey)]);
    if (submarket) s1Criteria.push(['D', quoteLiteral(submarket)]);

    if (stockBodyRowCount > 0) {
      const stockSum = sumifsExpr(s1Name, 'G', s1Start, s1End, s1Criteria);
      writeFormulaCell(sheet.getCell(`D${r}`), guard(`${stockSum}>0`, stockSum), marketRow.stockArea, formats.integer);

      const chgCount = countNumericExpr(s1Name, 'AC', s1Start, s1End, s1Criteria);
      const chgSum = sumifsExpr(s1Name, 'AC', s1Start, s1End, s1Criteria);
      writeFormulaCell(sheet.getCell(`E${r}`), guard(`${chgCount}>0`, `-(${chgSum})`), marketRow.netAbsorption, SIGNED_INT);

      const effVacSum = sumifsExpr(s1Name, 'AQ', s1Start, s1End, s1Criteria);
      const vacWeightSum = sumifsExpr(s1Name, 'AP', s1Start, s1End, s1Criteria);
      writeFormulaCell(sheet.getCell(`G${r}`), safeDivideFormula(effVacSum, vacWeightSum), marketRow.current.vacancy, formats.percent);

      const rentNumSum = sumifsExpr(s1Name, 'AO', s1Start, s1End, s1Criteria);
      const rentWeightSum = sumifsExpr(s1Name, 'AN', s1Start, s1End, s1Criteria);
      writeFormulaCell(sheet.getCell(`K${r}`), safeDivideFormula(rentNumSum, rentWeightSum), marketRow.current.rent, formats.decimal);
    }

    if (baselineRowCount > 0) {
      const refCriteria = (tag: 'PREV' | 'YOY'): [string, string][] => {
        const list: [string, string][] = [['A', quoteLiteral(tag)]];
        if (gradeKey) list.push(['C', quoteLiteral(gradeKey)]);
        if (submarket) list.push(['D', quoteLiteral(submarket)]);
        return list;
      };
      writeFormulaCell(
        sheet.getCell(`O${r}`),
        safeDivideFormula(sumifsExpr(refName, 'M', 2, refEnd, refCriteria('PREV')), sumifsExpr(refName, 'L', 2, refEnd, refCriteria('PREV'))),
        marketRow.previous.vacancy,
        formats.percent,
      );
      writeFormulaCell(
        sheet.getCell(`P${r}`),
        safeDivideFormula(sumifsExpr(refName, 'M', 2, refEnd, refCriteria('YOY')), sumifsExpr(refName, 'L', 2, refEnd, refCriteria('YOY'))),
        marketRow.yoy.vacancy,
        formats.percent,
      );
      writeFormulaCell(
        sheet.getCell(`Q${r}`),
        safeDivideFormula(sumifsExpr(refName, 'K', 2, refEnd, refCriteria('PREV')), sumifsExpr(refName, 'J', 2, refEnd, refCriteria('PREV'))),
        marketRow.previous.rent,
        formats.decimal,
      );
      writeFormulaCell(
        sheet.getCell(`R${r}`),
        safeDivideFormula(sumifsExpr(refName, 'K', 2, refEnd, refCriteria('YOY')), sumifsExpr(refName, 'J', 2, refEnd, refCriteria('YOY'))),
        marketRow.yoy.rent,
        formats.decimal,
      );
    }

    const vacQoqPp = marketRow.vacancyChange === null ? null : marketRow.vacancyChange * 100;
    const vacYoyPp = marketRow.vacancyYoyChange === null ? null : marketRow.vacancyYoyChange * 100;
    writeFormulaCell(sheet.getCell(`H${r}`), safeDifferenceFormula(`G${r}`, `O${r}`, 100), vacQoqPp, PP);
    writeFormulaCell(sheet.getCell(`I${r}`), safeDifferenceFormula(`G${r}`, `P${r}`, 100), vacYoyPp, PP);
    writeFormulaCell(sheet.getCell(`L${r}`), safePercentChangeFormula(`K${r}`, `Q${r}`), marketRow.rentChange, CHANGE);
    writeFormulaCell(sheet.getCell(`M${r}`), safePercentChangeFormula(`K${r}`, `R${r}`), marketRow.rentYoyChange, CHANGE);

    const deltaMap = new Map<number, number | null>([
      [8, vacQoqPp],
      [9, vacYoyPp],
      [12, marketRow.rentChange],
      [13, marketRow.rentYoyChange],
    ]);

    if (marketRow.total) {
      const deltaInks = new Map<number, string>();
      for (const [col, val] of deltaMap) {
        if (val !== null && Math.abs(val) > 1e-9) deltaInks.set(col, deltaInk(val));
      }
      styleSummaryTotalRow(sheet, r, visibleCols, {
        numericCols,
        spacerCols,
        blockStartCols,
        blockEndCols,
        deltaInks,
      });
    } else {
      const row = sheet.getRow(r);
      row.height = 27;
      for (let col = 1; col <= visibleCols; col++) {
        if (spacerCols.has(col)) {
          clearSpacerCell(row.getCell(col));
          continue;
        }
        let ink: string = PALETTE.inkPrimary;
        let bold = false;
        if (col === 1) {
          bold = true;
        } else if (col === 7 || col === 11) {
          ink = PALETTE.inkNavy;
          bold = true;
        } else if (deltaCols.has(col)) {
          const val = deltaMap.get(col) ?? null;
          ink = deltaInk(val);
          bold = val !== null && Math.abs(val) > 1e-9;
        } else if (refCols.has(col)) {
          ink = PALETTE.inkSecondary;
        }
        styleGridCell(row.getCell(col), {
          fill: PALETTE.white,
          ink,
          bold,
          align: numericCols.has(col) ? 'right' : 'left',
          blockStart: blockStartCols.has(col),
          blockEnd: blockEndCols.has(col),
          lastRow: isLastDataBeforeTotal,
        });
      }
    }
  }

  configurePrintSheet(sheet);
  return sheet;
}

function buildFutureSupplySheet(
  workbook: ReturnType<typeof createWorkbook>,
  supplyRows: SupplyRow[],
  period: Period,
  subtitle: string,
) {
  const currentLabel = periodLabel(period);
  // Grade A -> Grade B -> Business Park -> Total at BOTTOM (matching Sheet 2)
  const summaryGroups = [...gradeGroups, null] as const;

  // Visible cols 1..24 (A..X) with narrow blank spacer cols at L(12), S(19)
  const visibleHeaders: (string | null)[] = [
    // 基础规划信息 (1..11, A..K)
    '序号', '项目名称', '等级', '子市场', '行政区', '预计年份', '预计时间', '体量', '业主', '物业公司', '归属负责人',
    // Spacer (12, L)
    null,
    // 本季预租指标 (13..18, M..R)
    '报价租金', '物业费', '表面租金', '免租期', '净有效租金', '空置面积',
    // Spacer (19, S)
    null,
    // 状态与留痕 (20..24, T..X)
    '提交状态', '备注', '实际修改人', '提交时间', '本表修改',
  ];
  // Hidden cols (25..39, Y..AM)
  const hiddenHeaders = [
    '大类代码', '报价计入面积', '报价加权分子', '租金计入面积', '租金加权分子',
    '__future_supply_id', '__expected_id',
    '__orig_owner', '__orig_prop', '__orig_asking', '__orig_mgmt', '__orig_face', '__orig_free', '__orig_vacant', '__orig_notes',
  ];
  const detailHeaders = [...visibleHeaders, ...hiddenHeaders];

  const detailData: ExcelRow[] = supplyRows.map((p, i) => {
    const s = p.submission;
    const grade = baselineGrade(p.grade);
    const lq = launchQuarterText(p.launch_quarter);
    const launchYearNum = finite(p.launch_year);
    const launchText = [p.launch_year, lq].filter(Boolean).join(' ');
    const area = finite(s?.total_area) ?? finite(p.total_area);
    const ownerVal = s?.owner || p.owner || null;
    const propVal = s?.property_management || p.property_management || null;
    const cAsk = finite(s?.asking_rent);
    const cMgmt = finite(s?.management_fee);
    const cFace = finite(s?.face_rent);
    const cFree = finite(s?.rent_free_period);
    const cNet = finite(s?.net_effective_rent);
    const cVac = finite(s?.vacant_area);
    const notesVal = s?.notes || p.notes || null;

    return [
      // A..K (1..11)
      i + 1,
      p.name,
      rawGradeLabel(p.grade),
      p.submarket?.trim() || '未分类',
      p.district?.trim() || null,
      launchYearNum ?? parseCompletionYear(p.launch_year ? String(p.launch_year) : null),
      launchText || null,
      area,
      ownerVal,
      propVal,
      p.responsible,
      // L (12) spacer
      null,
      // M..R (13..18)
      cAsk,
      cMgmt,
      cFace,
      cFree,
      cNet,
      cVac,
      // S (19) spacer
      null,
      // T..X (20..24)
      s ? '已提交' : '未提交',
      notesVal,
      s ? (s.actual_operator_name || s.user_name || null) : null,
      s ? submittedAtDisplay(s.created_at) : null,
      null, // X: 本表修改
      // Y..AM (25..39) hidden
      grade ?? '',
      null,
      null,
      null,
      null,
      p.id,
      s ? String(s.id) : null,
      ownerVal,
      propVal,
      cAsk,
      cMgmt,
      cFace,
      cFree,
      cVac,
      notesVal,
    ];
  });

  const summaryRows: ExcelRow[] = summaryGroups.map(g => {
    const matching = supplyRows.filter(p => !g || baselineGrade(p.grade) === g);
    let areaSum = 0;
    let hasArea = false;
    let askNum = 0, askDen = 0, netNum = 0, netDen = 0;
    let submitted = 0;
    for (const p of matching) {
      const s = p.submission;
      if (s) submitted++;
      const a = finite(s?.total_area) ?? finite(p.total_area);
      if (a !== null && a > 0) {
        areaSum += a;
        hasArea = true;
        const ask = finite(s?.asking_rent);
        if (ask !== null && ask > 0) { askNum += ask * a; askDen += a; }
        const net = finite(s?.net_effective_rent);
        if (net !== null && net > 0) { netNum += net * a; netDen += a; }
      }
    }
    return [
      g ? gradeLabels[g] : '北京合计',
      null,
      matching.length,
      hasArea ? areaSum : null,
      askDen > 0 ? askNum / askDen : null,
      netDen > 0 ? netNum / netDen : null,
      submitted,
    ];
  });

  const sheetRows: ExcelRow[] = [
    [`${currentLabel} 北京办公楼未来供应汇总与明细`],
    [`单位：体量与空置面积 ㎡ · 租金与物业费 元/㎡/月 · 免租期 月   ｜   ${subtitle}   ｜   改格自动标红`],
    [],
    ['未来供应按等级汇总'],
    ['类型', null, '项目数', '合计体量', '加权报价', '净有效租金', '已提交数'],
    ...summaryRows,
    [],
    [],
    Array(detailHeaders.length).fill(null),
    detailHeaders,
    ...detailData,
  ];

  const roles: Record<number, RowRole> = {
    1: 'title',
    2: 'note',
    4: 'group',
    5: 'header',
    9: 'total',
    12: 'group',
    13: 'header',
  };

  const sheet = addSheet(workbook, SHEET_NAMES.future, sheetRows, {
    roles,
    headerRow: 13,
    freezeRows: 13,
    freezeColumns: 2,
    widths: [
      // A..K (1..11) compact base info
      6, 18, 8.5, 11.5, 10.5, 12.5, 11, 12, 12, 12, 12,
      // L (12) spacer
      1.3,
      // M..R (13..18)
      11.5, 10, 11.5, 9.5, 13, 11.5,
      // S (19) spacer
      1.3,
      // T..X (20..24)
      11, 18, 12.5, 19, 11,
      // Y..AM (25..39) hidden
      10, 14, 16, 14, 16,
      24, 24,
      14, 14, 12, 12, 12, 10, 12, 18,
    ],
    formats: {
      1: formats.integer,
      6: '0',
      8: formats.integer,
      13: formats.integer,
      14: formats.integer,
      15: formats.decimal,
      16: formats.decimal,
      17: formats.decimal,
      18: formats.integer,
      26: formats.integer,
      27: formats.decimal,
      28: formats.integer,
      29: formats.decimal,
    },
  });

  const visibleCols = visibleHeaders.length; // 24 (A..X)
  styleTitleBlock(sheet, visibleCols, { accentColor: PALETTE.titleAccent });
  for (const br of [3, 10, 11]) {
    sheet.getRow(br).height = br === 3 ? 10 : 12;
    for (let col = 1; col <= visibleCols; col++) clearSpacerCell(sheet.getCell(br, col));
  }

  // Top summary block (Rows 4..9, total at Row 9)
  styleSectionHeading(sheet, 4, 7, PALETTE.titleAccent);
  sheet.mergeCells(5, 1, 5, 2);
  const sumHdr = sheet.getRow(5);
  sumHdr.height = 32;
  for (let col = 1; col <= 7; col++) {
    styleColumnHeaderCell(sumHdr.getCell(col), {
      bg: PALETTE.sumCoreHeader,
      ink: PALETTE.inkNavy,
      align: col <= 2 ? 'left' : 'right',
      blockStart: col === 1,
      blockEnd: col === 7,
    });
  }

  // Detail dual-row header (Rows 12..13)
  const detailNumeric = new Set([8, 13, 14, 15, 16, 17, 18]);
  const detailCenter = new Set([1, 3, 6, 7, 20, 23, 24]);
  const detailInput = new Set([13, 14, 15, 16, 18]);
  const detailBlockStart = new Set([1, 13, 20]);
  const detailBlockEnd = new Set([11, 18, 24]);

  styleGroupBanner(sheet, 12, 1, 11, '基础规划信息', PALETTE.neutralBanner, { ink: PALETTE.inkPrimary });
  styleGroupBanner(sheet, 12, 13, 18, `本季预租指标（${currentLabel}）`, PALETTE.currBanner, { ink: PALETTE.inkAmber });
  styleGroupBanner(sheet, 12, 20, 24, '状态与留痕', PALETTE.neutralBanner, { ink: PALETTE.inkPrimary });
  for (const sc of FUTURE_SPACER_COLS) clearSpacerCell(sheet.getCell(12, sc));

  const detHdr = sheet.getRow(13);
  detHdr.height = 32;
  for (let col = 1; col <= visibleCols; col++) {
    if (FUTURE_SPACER_COLS.has(col)) {
      clearSpacerCell(detHdr.getCell(col));
      continue;
    }
    styleColumnHeaderCell(detHdr.getCell(col), {
      bg: PALETTE.headerSurface,
      ink: PALETTE.inkPrimary,
      align: 'left',
      blockStart: detailBlockStart.has(col),
      blockEnd: detailBlockEnd.has(col),
    });
  }

  for (let col = visibleCols + 1; col <= detailHeaders.length; col++) {
    sheet.getColumn(col).hidden = true;
  }
  if (supplyRows.length > 0) {
    sheet.autoFilter = {
      from: { row: 13, column: 1 },
      to: { row: 13 + supplyRows.length, column: visibleCols },
    };
  }

  const futureEditPairs: [string, string][] = [
    ['I', 'AF'],
    ['J', 'AG'],
    ['M', 'AH'],
    ['N', 'AI'],
    ['O', 'AJ'],
    ['P', 'AK'],
    ['R', 'AL'],
    ['U', 'AM'],
  ];

  // Detail row formulas & calm styling (rows 14..)
  supplyRows.forEach((p, idx) => {
    const r = idx + 14;
    const lastRow = idx === supplyRows.length - 1;
    const row = sheet.getRow(r);
    row.height = 27;

    const s = p.submission;
    const area = finite(s?.total_area) ?? finite(p.total_area);
    const validArea = area !== null && area > 0 ? area : null;
    const ask = finite(s?.asking_rent);
    const face = finite(s?.face_rent);
    const free = finite(s?.rent_free_period);
    const storedNet = finite(s?.net_effective_rent);

    let netVal = storedNet;
    if (!s) {
      writeFormulaCell(sheet.getCell(`Q${r}`), netRentFormula(`O${r}`, `P${r}`), null, formats.decimal);
      netVal = null;
    } else if (face !== null && face >= 0 && free !== null && free >= 0 && free <= 36) {
      const calc = (face * (36 - free)) / 36;
      if (storedNet === null || Math.abs(calc - storedNet) <= 0.05) {
        writeFormulaCell(sheet.getCell(`Q${r}`), netRentFormula(`O${r}`, `P${r}`), calc, formats.decimal);
        netVal = calc;
      }
    }

    // X: 本表修改 indicator
    const modChecks = futureEditPairs.map(([cur, orig]) => diffExpr(`${cur}${r}`, `${orig}${r}`));
    writeFormulaCell(
      sheet.getCell(`X${r}`),
      `IFERROR(IF(OR(${modChecks.join(',')}),"已修改",""),"")`,
      '',
    );

    const askArea = validArea !== null && ask !== null && ask > 0 ? validArea : null;
    const askNum = askArea !== null && ask !== null ? askArea * ask : null;
    const netArea = validArea !== null && netVal !== null && netVal > 0 ? validArea : null;
    const netNum = netArea !== null && netVal !== null ? netArea * netVal : null;

    writeFormulaCell(sheet.getCell(`Z${r}`), guard(`AND(${positive('H' + r)},${positive('M' + r)})`, `H${r}`), askArea, formats.integer);
    writeFormulaCell(sheet.getCell(`AA${r}`), guard(`ISNUMBER(Z${r})`, `M${r}*Z${r}`), askNum, formats.decimal);
    writeFormulaCell(sheet.getCell(`AB${r}`), guard(`AND(${positive('H' + r)},${positive('Q' + r)})`, `H${r}`), netArea, formats.integer);
    writeFormulaCell(sheet.getCell(`AC${r}`), guard(`ISNUMBER(AB${r})`, `Q${r}*AB${r}`), netNum, formats.decimal);

    const gradeText = rawGradeLabel(p.grade);
    const isSuperGrade = gradeText.includes('超甲');

    for (let col = 1; col <= visibleCols; col++) {
      if (FUTURE_SPACER_COLS.has(col)) {
        clearSpacerCell(row.getCell(col));
        continue;
      }
      let fill: string = PALETTE.white;
      let ink: string = PALETTE.inkPrimary;
      let bold = false;

      if (col === 2) {
        bold = true;
      } else if (col === 3) {
        ink = isSuperGrade ? PALETTE.inkNavy : PALETTE.inkSecondary;
        bold = isSuperGrade;
      } else if (col === 1 || col === 5 || col === 6 || col === 7) {
        ink = PALETTE.inkMuted;
      } else if (col === 11 && p.responsible.startsWith('已离职人员')) {
        ink = PALETTE.inkMuted;
      } else if (detailInput.has(col)) {
        fill = PALETTE.currInputTint;
      } else if (col === 17) {
        fill = PALETTE.white;
        ink = PALETTE.inkNavy;
        bold = true;
      } else if (col === 20) {
        bold = true;
        ink = s ? PALETTE.statusDoneInk : PALETTE.statusPendingInk;
      } else if (col >= 21) {
        ink = col === 21 ? PALETTE.inkPrimary : PALETTE.inkMuted;
      }

      const align = detailCenter.has(col) ? 'center' : detailNumeric.has(col) ? 'right' : 'left';
      styleGridCell(row.getCell(col), {
        fill,
        ink,
        bold,
        align,
        blockStart: detailBlockStart.has(col),
        blockEnd: detailBlockEnd.has(col),
        lastRow,
        wrap: col === 21,
      });
    }
  });

  // Conditional formatting for Sheet 3 editable cells + X (本表修改)
  if (supplyRows.length > 0) {
    const firstRow = 14;
    const lastRow = 13 + supplyRows.length;
    for (const [cur, orig] of futureEditPairs) {
      addModifiedCellRule(
        sheet,
        `${cur}${firstRow}:${cur}${lastRow}`,
        `AND($AD${firstRow}<>"",${diffExpr(`${cur}${firstRow}`, `${orig}${firstRow}`)})`,
      );
    }
    addModifiedCellRule(
      sheet,
      `X${firstRow}:X${lastRow}`,
      `X${firstRow}<>""`,
    );
  }

  // Top summary block formulas & styling (rows 6..9, total on row 9)
  const detailEnd = 13 + supplyRows.length;
  summaryGroups.forEach((g, idx) => {
    const r = idx + 6;
    const cached = summaryRows[idx];
    sheet.mergeCells(r, 1, r, 2);
    sheet.getCell(`C${r}`).numFmt = formats.integer;
    sheet.getCell(`D${r}`).numFmt = formats.integer;
    sheet.getCell(`E${r}`).numFmt = formats.decimal;
    sheet.getCell(`F${r}`).numFmt = formats.decimal;
    sheet.getCell(`G${r}`).numFmt = formats.integer;

    if (supplyRows.length > 0) {
      const crit: [string, string][] = g ? [['Y', quoteLiteral(g)]] : [];
      const nameRng = `'${SHEET_NAMES.future}'!$B$14:$B$${detailEnd}`;
      const gradeRng = `'${SHEET_NAMES.future}'!$Y$14:$Y$${detailEnd}`;
      const statusRng = `'${SHEET_NAMES.future}'!$T$14:$T$${detailEnd}`;
      const countExpr = g ? `COUNTIF(${gradeRng},${quoteLiteral(g)})` : `COUNTA(${nameRng})`;
      const submittedExpr = g
        ? `COUNTIFS(${gradeRng},${quoteLiteral(g)},${statusRng},"已提交")`
        : `COUNTIF(${statusRng},"已提交")`;
      writeFormulaCell(sheet.getCell(`C${r}`), `IFERROR(${countExpr},0)`, finite(cached[2]) ?? 0, formats.integer);
      writeFormulaCell(sheet.getCell(`G${r}`), `IFERROR(${submittedExpr},0)`, finite(cached[6]) ?? 0, formats.integer);
      const areaSumExpr = sumifsExpr(SHEET_NAMES.future, 'H', 14, detailEnd, crit);
      writeFormulaCell(sheet.getCell(`D${r}`), guard(`${areaSumExpr}>0`, areaSumExpr), finite(cached[3]), formats.integer);
      writeFormulaCell(
        sheet.getCell(`E${r}`),
        safeDivideFormula(sumifsExpr(SHEET_NAMES.future, 'AA', 14, detailEnd, crit), sumifsExpr(SHEET_NAMES.future, 'Z', 14, detailEnd, crit)),
        finite(cached[4]),
        formats.decimal,
      );
      writeFormulaCell(
        sheet.getCell(`F${r}`),
        safeDivideFormula(sumifsExpr(SHEET_NAMES.future, 'AC', 14, detailEnd, crit), sumifsExpr(SHEET_NAMES.future, 'AB', 14, detailEnd, crit)),
        finite(cached[5]),
        formats.decimal,
      );
    }

    if (g === null) {
      styleSummaryTotalRow(sheet, r, 7, {
        numericCols: new Set([3, 4, 5, 6, 7]),
        blockStartCols: new Set([1]),
        blockEndCols: new Set([7]),
      });
    } else {
      sheet.getRow(r).height = 27;
      for (let col = 1; col <= 7; col++) {
        styleGridCell(sheet.getCell(r, col), {
          fill: PALETTE.white,
          ink: col === 6 ? PALETTE.inkNavy : PALETTE.inkPrimary,
          bold: col <= 2 || col === 6,
          align: col >= 3 ? 'right' : 'left',
          blockStart: col === 1,
          blockEnd: col === 7,
        });
      }
    }
  });

  configurePrintSheet(sheet);
  return sheet;
}

function buildRawAuditSheet(
  workbook: ReturnType<typeof createWorkbook>,
  report: Report,
  futureSupply: FutureSupplyReport | undefined,
  currentLabel: string,
  subtitle: string,
  scope: QuarterlyExportScope = 'all',
) {
  // 21 cols (A..U) with 2 narrow blank spacer cols at E(5) and N(14)
  const headers: (string | null)[] = [
    '项目类型', '项目名称', '等级', '子市场',
    null, // E spacer
    '总面积', '报价租金', '物业费', '表面租金', '免租期', '净有效租金', '空置面积', '空置率',
    null, // N spacer
    '归属负责人', '实际修改人', '提交来源', '提交时间', '业主', '物业公司', '备注',
  ];
  const stockRawRows: ExcelRow[] = report.raw.map(d => {
    const s = d.source;
    const rate = finite(s.vacancy_rate);
    return [
      '存量楼宇', d.name, d.gradeRaw, d.submarket,
      null,
      finite(s.total_area), finite(s.asking_rent), finite(s.management_fee), finite(s.face_rent),
      finite(s.rent_free_period), finite(s.net_effective_rent), finite(s.vacant_area),
      rate === null ? null : rate / 100,
      null,
      d.submitter, d.operator,
      s.submission_source === 'admin_override' ? '管理员修改' : '本人填报',
      submittedAtFull(s.created_at), s.owner || null, s.property_management || null, s.notes || null,
    ];
  });

  // Keep transferred projects in the lookup for every original submission version.
  const futureById = new Map((scope === 'all' ? futureSupply?.rows ?? [] : []).map(p => [p.id, p]));
  const futureOrder = new Map((scope === 'all' ? futureSupply?.rows ?? [] : []).map((p, i) => [p.id, i]));
  const sortedFutureSubs = scope === 'all'
    ? [...(futureSupply?.submissions ?? [])].sort(
        (a, b) => (futureOrder.get(a.future_supply_id) ?? Infinity) - (futureOrder.get(b.future_supply_id) ?? Infinity)
          || b.created_at.localeCompare(a.created_at),
      )
    : [];
  const futureRawRows: ExcelRow[] = sortedFutureSubs.map(s => {
    const p = futureById.get(s.future_supply_id);
    const rate = finite(s.vacancy_rate);
    return [
      '未来供应', p?.name || s.future_supply_id, rawGradeLabel(p?.grade), p?.submarket?.trim() || '未分类',
      null,
      finite(s.total_area), finite(s.asking_rent), finite(s.management_fee), finite(s.face_rent),
      finite(s.rent_free_period), finite(s.net_effective_rent), finite(s.vacant_area),
      rate === null ? null : rate / 100,
      null,
      s.owner_user_name || (s.submission_source === 'admin_override' ? '未分配' : s.user_name || ''),
      s.actual_operator_name || s.user_name || '',
      s.submission_source === 'admin_override' ? '管理员修改' : '本人填报',
      submittedAtFull(s.created_at), s.owner || null, s.property_management || null, s.notes || null,
    ];
  });

  const rawTitle = scope === 'grade_a'
    ? `${currentLabel} 甲级（含超甲）原始提交记录`
    : `${currentLabel} 全部原始提交记录（存量 + 未来供应）`;
  const allRows = [...stockRawRows, ...futureRawRows];
  const sheet = addSheet(
    workbook,
    SHEET_NAMES.raw,
    [
      [rawTitle],
      [`单位：面积 ㎡ · 租金与物业费 元/㎡/月 · 免租期 月   ｜   ${subtitle}   ｜   共 ${allRows.length} 条历史提交版本（用于审计与溯源）`],
      [],
      Array(headers.length).fill(null),
      headers,
      ...allRows,
    ],
    {
      roles: { 1: 'title', 2: 'note', 4: 'group', 5: 'header' },
      headerRow: 5,
      freezeRows: 5,
      freezeColumns: 2,
      autoFilter: true,
      widths: [
        11, 18, 7.5, 10.5,
        1.3, // E spacer
        11.5, 11.5, 10, 11.5, 9.5, 13, 11.5, 10,
        1.3, // N spacer
        12.5, 12.5, 11, 22, 13, 13, 20,
      ],
      formats: {
        6: formats.integer,
        7: formats.integer,
        8: formats.integer,
        9: formats.decimal,
        10: formats.decimal,
        11: formats.decimal,
        12: formats.integer,
        13: formats.percent,
      },
    },
  );

  const visibleCols = headers.length; // 21 (A..U)
  const numericCols = new Set([6, 7, 8, 9, 10, 11, 12, 13]);
  const centerCols = new Set([1, 3, 17, 18]);
  const blockStartCols = new Set([1, 6, 15]);
  const blockEndCols = new Set([4, 13, 21]);

  styleTitleBlock(sheet, visibleCols, { accentColor: PALETTE.titleAccent });
  sheet.getRow(3).height = 8;

  styleGroupBanner(sheet, 4, 1, 4, '项目基础', PALETTE.neutralBanner, { ink: PALETTE.inkPrimary });
  styleGroupBanner(sheet, 4, 6, 13, `填报指标（${currentLabel}）`, PALETTE.currBanner, { ink: PALETTE.inkAmber });
  styleGroupBanner(sheet, 4, 15, 21, '填报留痕与业主物业', PALETTE.neutralBanner, { ink: PALETTE.inkPrimary });
  for (const sc of RAW_SPACER_COLS) clearSpacerCell(sheet.getCell(4, sc));

  const hdr = sheet.getRow(5);
  hdr.height = 32;
  for (let col = 1; col <= visibleCols; col++) {
    if (RAW_SPACER_COLS.has(col)) {
      clearSpacerCell(hdr.getCell(col));
      continue;
    }
    styleColumnHeaderCell(hdr.getCell(col), {
      bg: PALETTE.headerSurface,
      ink: PALETTE.inkPrimary,
      align: 'left',
      blockStart: blockStartCols.has(col),
      blockEnd: blockEndCols.has(col),
    });
  }

  allRows.forEach((rawRow, idx) => {
    const r = idx + 6;
    const lastRow = idx === allRows.length - 1;
    const row = sheet.getRow(r);
    row.height = 27;
    const isFuture = rawRow[0] === '未来供应';
    const isSuperGrade = String(rawRow[2] ?? '').includes('超甲');

    for (let col = 1; col <= visibleCols; col++) {
      if (RAW_SPACER_COLS.has(col)) {
        clearSpacerCell(row.getCell(col));
        continue;
      }
      let ink: string = PALETTE.inkPrimary;
      let bold = false;

      if (col === 1) {
        bold = true;
        ink = isFuture ? PALETTE.inkNavy : PALETTE.inkSecondary;
      } else if (col === 2) {
        bold = true;
      } else if (col === 3) {
        ink = isSuperGrade ? PALETTE.inkNavy : PALETTE.inkSecondary;
        bold = isSuperGrade;
      } else if (col === 11 || col === 13) {
        ink = PALETTE.inkNavy;
        bold = true;
      } else if (col >= 15) {
        ink = col === 17 || col === 18 ? PALETTE.inkMuted : PALETTE.inkPrimary;
      }

      const align = centerCols.has(col) ? 'center' : numericCols.has(col) ? 'right' : 'left';
      styleGridCell(row.getCell(col), {
        fill: PALETTE.white,
        ink,
        bold,
        align,
        blockStart: blockStartCols.has(col),
        blockEnd: blockEndCols.has(col),
        lastRow,
        wrap: col === 21,
      });
    }
  });

  configurePrintSheet(sheet);
  return sheet;
}

/**
 * Post-processes the generated XLSX XML to hide AutoFilter dropdown arrows on narrow blank spacer columns
 * using standard ECMA-376 <filterColumn colId="..." hiddenButton="1"/>.
 */
async function hideSpacerAutoFilterButtons(
  bytes: Uint8Array,
  scope: QuarterlyExportScope = 'all',
): Promise<Uint8Array> {
  const zip = await JSZip.loadAsync(bytes);
  const sheetSpacers: Record<string, ReadonlySet<number>> = scope === 'grade_a'
    ? {
        'xl/worksheets/sheet1.xml': STOCK_SPACER_COLS,
        'xl/worksheets/sheet3.xml': RAW_SPACER_COLS,
      }
    : {
        'xl/worksheets/sheet1.xml': STOCK_SPACER_COLS,
        'xl/worksheets/sheet3.xml': FUTURE_SPACER_COLS,
        'xl/worksheets/sheet4.xml': RAW_SPACER_COLS,
      };
  for (const [entryPath, spacers] of Object.entries(sheetSpacers)) {
    const file = zip.file(entryPath);
    if (!file) continue;
    const xmlText = await file.async('string');
    const filterCols = [...spacers]
      .sort((a, b) => a - b)
      .map(col1Based => `<filterColumn colId="${col1Based - 1}" hiddenButton="1"/>`)
      .join('');
    const patched = xmlText.replace(
      /<autoFilter ref="([^"]+)"\/>/,
      `<autoFilter ref="$1">${filterCols}</autoFilter>`,
    );
    if (patched !== xmlText) {
      zip.file(entryPath, patched);
    }
  }
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

export function buildUnifiedWorkbook(
  report: Report,
  futureSupply?: FutureSupplyReport,
  scope: QuarterlyExportScope = 'all',
) {
  const scopedReport = filterReportForScope(report, scope);
  const workbook = createWorkbook();
  const currentLabel = periodLabel(scopedReport.period);
  const previousLabel = periodLabel(scopedReport.previous);
  const yoyLabel = periodLabel(scopedReport.yoyPeriod);
  const subtitle = '截至 ' + snapshotLabel(scopedReport.capturedAt) + '（北京时间）';

  const stockSheet = buildStockSummarySheet(workbook, scopedReport, currentLabel, previousLabel, subtitle, scope);
  const baseline = { rowCount: scopedReport.prior.length + scopedReport.yoy.length };
  buildMarketSummarySheet(
    workbook,
    scopedReport,
    currentLabel,
    previousLabel,
    yoyLabel,
    subtitle,
    stockSheet.sheetName,
    stockSheet.bodyRowCount,
    baseline.rowCount,
    scope,
  );
  if (scope === 'all') {
    const rows = futureSupply?.summaryRows ?? futureSummaryRows(scopedReport, futureSupply?.rows ?? []);
    buildFutureSupplySheet(workbook, rows, scopedReport.period, subtitle);
  }
  buildRawAuditSheet(workbook, scopedReport, scope === 'all' ? futureSupply : undefined, currentLabel, subtitle, scope);
  buildBaselineSheet(workbook, scopedReport, previousLabel, yoyLabel, scope);

  workbook.title = scope === 'grade_a' ? `${currentLabel} 甲级季度总表` : `${currentLabel} 季度总表`;
  workbook.created = new Date(scopedReport.capturedAt);
  workbook.views = [{ x: 0, y: 0, width: 24000, height: 14000, firstSheet: 0, activeTab: 0, visibility: 'visible' }];
  return { workbook };
}

export function buildWorkbook(
  report: Report,
  futureSupply?: FutureSupplyReport,
  scope: QuarterlyExportScope = 'all',
) {
  return buildUnifiedWorkbook(report, futureSupply, scope);
}

export async function unifiedWorkbookBytes(
  report: Report,
  futureSupply?: FutureSupplyReport,
  scope: QuarterlyExportScope = 'all',
): Promise<Uint8Array> {
  const raw = await workbookBytes(buildUnifiedWorkbook(report, futureSupply, scope).workbook);
  return hideSpacerAutoFilterButtons(raw, scope);
}

export async function reportBytes(
  report: Report,
  futureSupply?: FutureSupplyReport,
  scope: QuarterlyExportScope = 'all',
): Promise<Uint8Array> {
  return unifiedWorkbookBytes(report, futureSupply, scope);
}
