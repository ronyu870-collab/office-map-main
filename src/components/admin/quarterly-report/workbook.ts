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
  configurePrintSheet,
  deltaInk,
  PALETTE,
  solidFill,
  styleColumnHeaderCell,
  styleGreenTotalRow,
  styleGridCell,
  styleGroupBanner,
  styleKpiCard,
  styleSectionBar,
  styleSubmarketRowCell,
  styleTitleBlock,
} from './workbookStyles';

const CHANGE = '+0.0%;-0.0%;0.0%';
const PP = '+0.0" pp";-0.0" pp";0.0" pp"';
const SIGNED_INT = '+#,##0;-#,##0;0';

export const WORKBOOK_TEMPLATE_ID = 'colliers-quarterly-unified-v2';

export const SHEET_NAMES = {
  stock: '全部楼宇最新汇总',
  summary: '市场汇总',
  future: '未来供应',
  raw: '原始提交记录',
  baseline: '基准期参考',
} as const;

export const STOCK_EDITABLE_COLUMNS = {
  owner: 8, // H
  property_management: 9, // I
  asking_rent: 18, // R
  management_fee: 19, // S
  face_rent: 20, // T
  rent_free_period: 21, // U
  vacant_area: 23, // W
  notes: 30, // AD
  buildingId: 44, // AR
  expectedId: 45, // AS
  rowType: 54, // BB
} as const;

export const FUTURE_EDITABLE_COLUMNS = {
  owner: 9, // I
  property_management: 10, // J
  asking_rent: 12, // L
  management_fee: 13, // M
  face_rent: 14, // N
  rent_free_period: 15, // O
  vacant_area: 17, // Q
  notes: 19, // S
  futureSupplyId: 28, // AB
  expectedId: 29, // AC
} as const;

export interface FutureSupplyReport {
  period: Period;
  capturedAt: string;
  rows: SupplyRow[];
  submissions?: SupplySubmission[];
}

function submittedAt(iso: string) {
  const fraction = iso.match(/:\d{2}\.(\d+)/)?.[1];
  return snapshotLabel(iso) + (fraction ? '.' + fraction : '');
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

function buildStockSummarySheet(
  workbook: ReturnType<typeof createWorkbook>,
  report: Report,
  currentLabel: string,
  previousLabel: string,
  subtitle: string,
) {
  const summaryRows = report.stockSummary;
  const blocks = groupStockBySubmarket(summaryRows);

  const visibleHeaders = [
    // 基础信息 (1..10)
    '编号', '项目名称', '等级', '子市场', '行政区', '入市\n时间', '可租赁面积\n(㎡)', '业主', '物业公司', '归属负责人',
    // 上季度 (11..17)
    '报价租金\n(元/㎡/月)', '物业费\n(元/㎡/月)', '表面租金\n(元/㎡/月)', '免租期\n(月)', '净有效租金\n(元/㎡/月)', '空置面积\n(㎡)', '空置率',
    // 本季度 (18..24)
    '报价租金\n(元/㎡/月)', '物业费\n(元/㎡/月)', '表面租金\n(元/㎡/月)', '免租期\n(月)', '净有效租金\n(元/㎡/月)', '空置面积\n(㎡)', '空置率',
    // 环比与核查 (25..28)
    '租金\n变化率', '空置面积\n变化(㎡)', '空置率\n变化(pp)', '数据检查',
    // 填报与留痕 (29..34)
    '提交\n状态', '备注', '实际填写/\n修改人', '提交\n来源', '提交时间\n(北京时间)', '本表\n修改',
  ];
  // Hidden cols (35..54, AI..BB)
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
    | { kind: 'submarket'; block: StockBlock; startRow: number; endRow: number }
    | { kind: 'building'; item: StockSummaryRow; seq: number };

  const entries: SheetEntry[] = [];
  const dataRows: ExcelRow[] = [];

  for (const block of blocks) {
    const summaryRowNum = 6 + dataRows.length;
    const startRow = summaryRowNum + 1;
    const endRow = summaryRowNum + block.items.length;
    entries.push({ kind: 'submarket', block, startRow, endRow });

    const blockLabel = `${block.submarket}（${gradeShortLabel(block.grade)}）`;
    dataRows.push([
      null, blockLabel, null, null, null, null, null, null, null, null,
      null, null, null, null, null, null, null,
      null, null, null, null, null, null, null,
      null, null, null, null,
      null, null, null, null, null, null,
      // Hidden cols 35..54: all null except __row_type = 'S'
      null, null, null, null, null, null, null, null, null,
      null, null,
      null, null, null, null, null, null, null, null,
      'S',
    ]);

    block.items.forEach((item, idx) => {
      entries.push({ kind: 'building', item, seq: idx + 1 });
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
        finite(p?.asking_rent),
        finite(p?.management_fee),
        finite(p?.face_rent),
        finite(p?.rent_free_period),
        prevRent,
        prevVac,
        prevRate,
        cAsk,
        cMgmt,
        cFace,
        cFree,
        currRent,
        currVac,
        currRate,
        rentChg,
        vacAreaChg,
        vacRateChg === null ? null : vacRateChg * 100,
        item.submitted ? (item.latest?.checks.join('；') || null) : '本季未提交',
        item.submitted ? '已提交' : '未提交',
        notesVal,
        item.latest?.operator || null,
        item.latest ? (c?.submission_source === 'admin_override' ? '管理员修改' : '本人填报') : null,
        c ? submittedAt(c.created_at) : null,
        null, // AH: 本表修改 (formula)
        // Hidden cols 35..54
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

  const widths = [
    7, 26, 9, 13, 10, 10, 14, 24, 24, 22,
    12, 11, 12, 9, 13, 12, 10,
    12, 11, 12, 9, 13, 12, 10,
    11, 13, 12, 32,
    12, 28, 22, 11, 22, 10,
    // Hidden cols 35..54
    10, 14, 16, 14, 14, 14, 16, 14, 14,
    24, 24,
    16, 16, 12, 12, 12, 10, 12, 20,
    6,
  ];
  const sheetFormats: Record<number, string> = {
    1: formats.integer,
    6: '0',
    7: formats.integer,
    11: formats.integer,
    12: formats.integer,
    13: formats.decimal,
    14: formats.decimal,
    15: formats.decimal,
    16: formats.integer,
    17: formats.percent,
    18: formats.integer,
    19: formats.integer,
    20: formats.decimal,
    21: formats.decimal,
    22: formats.decimal,
    23: formats.integer,
    24: formats.percent,
    25: CHANGE,
    26: SIGNED_INT,
    27: PP,
    36: formats.integer,
    37: formats.decimal,
    38: formats.integer,
    39: formats.integer,
    40: formats.integer,
    41: formats.decimal,
    42: formats.integer,
    43: formats.integer,
  };

  const sheet = addSheet(
    workbook,
    SHEET_NAMES.stock,
    [
      [`${currentLabel} 北京办公楼存量最新汇总`],
      [`${subtitle}   ·   在跟存量 ${summaryRows.length} 栋（已提交 ${report.latest.length} 栋）   ·   修改可编辑格会自动标红，可在最右侧「本表修改」列筛选核对`],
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

  const visibleCols = visibleHeaders.length; // 34 (A..AH)
  const groupEndCols = new Set([10, 17, 24, 28]);
  const numericCols = new Set([7, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27]);
  const centerCols = new Set([1, 3, 6, 29, 32, 33, 34]);
  const currInputCols = new Set([18, 19, 20, 21, 23]);
  const currCalcCols = new Set([22, 24]);

  // 1. Clean title block + subtle breathing gap
  styleTitleBlock(sheet, visibleCols, { accentColor: PALETTE.titleAccent });
  sheet.getRow(3).height = 8;

  // 2. Row 4: Soft, harmonious group banners
  styleGroupBanner(sheet, 4, 1, 10, '基础信息', PALETTE.baseBanner, { ink: PALETTE.inkPrimary, rightDivider: true });
  styleGroupBanner(sheet, 4, 11, 17, `上季度对照（${previousLabel}）`, PALETTE.prevBanner, { ink: PALETTE.inkGreen, rightDivider: true });
  styleGroupBanner(sheet, 4, 18, 24, `本季度数据（${currentLabel}）`, PALETTE.currBanner, { ink: PALETTE.inkAmber, rightDivider: true });
  styleGroupBanner(sheet, 4, 25, 28, '环比变化与核查', PALETTE.deltaBanner, { ink: PALETTE.inkNavy, rightDivider: true });
  styleGroupBanner(sheet, 4, 29, 34, '填报与留痕', PALETTE.metaBanner, { ink: PALETTE.inkSand });

  // 3. Row 5: Unified, crisp single-tone column headers
  const headerRow = sheet.getRow(5);
  headerRow.height = 34;
  for (let col = 1; col <= visibleCols; col++) {
    const align = centerCols.has(col) ? 'center' : numericCols.has(col) ? 'right' : 'left';
    styleColumnHeaderCell(headerRow.getCell(col), {
      bg: PALETTE.headerSurface,
      ink: PALETTE.inkPrimary,
      align,
      groupEnd: groupEndCols.has(col),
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

  // 4. Populate formulas & calm styling for both building rows and submarket summary rows
  const stockEditPairs: [string, string][] = [
    ['H', 'AT'],
    ['I', 'AU'],
    ['R', 'AV'],
    ['S', 'AW'],
    ['T', 'AX'],
    ['U', 'AY'],
    ['W', 'AZ'],
    ['AD', 'BA'],
  ];

  // Track exact computed values per building row so submarket summary row caches match formulas 100%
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

  // Pass A: populate all building rows first
  entries.forEach((entry, idx) => {
    if (entry.kind !== 'building') return;
    const r = idx + 6;
    const item = entry.item;
    const lastRow = idx === entries.length - 1;
    const row = sheet.getRow(r);
    const checkLen = (item.submitted ? item.latest?.checks.join('；') ?? '' : '本季未提交').length;
    row.height = checkLen > 26 ? 34 : 25;

    const p = item.previous;
    const c = item.latest?.source;

    const pFace = finite(p?.face_rent);
    const pFree = finite(p?.rent_free_period);
    const pStoredNet = finite(p?.net_effective_rent);
    let prevNetEffective: number | null = pStoredNet;
    if (pFace !== null && pFace >= 0 && pFree !== null && pFree >= 0 && pFree <= 36) {
      const calc = (pFace * (36 - pFree)) / 36;
      if (pStoredNet === null || Math.abs(calc - pStoredNet) <= 0.05) {
        writeFormulaCell(sheet.getCell(`O${r}`), netRentFormula(`M${r}`, `N${r}`), calc, formats.decimal);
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
      writeFormulaCell(sheet.getCell(`Q${r}`), vacancyFormula(`G${r}`, `P${r}`), calc, formats.percent);
      prevVacRate = calc;
    }

    const cFace = finite(c?.face_rent);
    const cFree = finite(c?.rent_free_period);
    const cStoredNet = finite(c?.net_effective_rent);
    let currNetEffective: number | null = cStoredNet;
    if (!item.submitted) {
      writeFormulaCell(sheet.getCell(`V${r}`), netRentFormula(`T${r}`, `U${r}`), null, formats.decimal);
      currNetEffective = null;
    } else if (cFace !== null && cFace >= 0 && cFree !== null && cFree >= 0 && cFree <= 36) {
      const calc = (cFace * (36 - cFree)) / 36;
      if (cStoredNet === null || Math.abs(calc - cStoredNet) <= 0.05) {
        writeFormulaCell(sheet.getCell(`V${r}`), netRentFormula(`T${r}`, `U${r}`), calc, formats.decimal);
        currNetEffective = calc;
      }
    }

    const cVac = finite(c?.vacant_area);
    const currVacRate =
      item.totalArea !== null && item.totalArea > 0 && cVac !== null && cVac >= 0 && cVac <= item.totalArea
        ? cVac / item.totalArea
        : null;
    writeFormulaCell(sheet.getCell(`X${r}`), vacancyFormula(`G${r}`, `W${r}`), currVacRate, formats.percent);

    const rentChg = rateChange(currNetEffective, prevNetEffective);
    writeFormulaCell(
      sheet.getCell(`Y${r}`),
      guard(`AND(ISNUMBER(V${r}),ISNUMBER(O${r}),O${r}>0)`, `(V${r}-O${r})/O${r}`),
      rentChg,
      CHANGE,
    );

    const vacAreaChg = difference(cVac, pVac);
    writeFormulaCell(sheet.getCell(`Z${r}`), safeDifferenceFormula(`W${r}`, `P${r}`), vacAreaChg, SIGNED_INT);

    const vacRateChg = difference(currVacRate, prevVacRate);
    const vacRateChgPp = vacRateChg === null ? null : vacRateChg * 100;
    writeFormulaCell(
      sheet.getCell(`AA${r}`),
      safeDifferenceFormula(`X${r}`, `Q${r}`, 100),
      vacRateChgPp,
      PP,
    );

    // AH: 本表修改 indicator formula (compares all 8 editable cells vs hidden snapshots)
    const modChecks = stockEditPairs.map(([cur, orig]) => diffExpr(`${cur}${r}`, `${orig}${r}`));
    writeFormulaCell(
      sheet.getCell(`AH${r}`),
      `IFERROR(IF(OR(${modChecks.join(',')}),"已修改",""),"")`,
      '',
    );

    // Hidden helper columns AJ..AQ for live submarket summary rows + Sheet 2 SUMIFS
    const validArea = item.totalArea !== null && item.totalArea > 0 ? item.totalArea : null;
    const currRentWeight = validArea !== null && currNetEffective !== null && currNetEffective > 0 ? validArea : null;
    const currRentNum = currRentWeight !== null && currNetEffective !== null ? currRentWeight * currNetEffective : null;
    const currVacWeight = validArea !== null && cVac !== null && cVac >= 0 && cVac <= validArea ? validArea : null;
    const currEffVac = currVacWeight !== null ? cVac : null;

    const prevRentWeight = validArea !== null && prevNetEffective !== null && prevNetEffective > 0 ? validArea : null;
    const prevRentNum = prevRentWeight !== null && prevNetEffective !== null ? prevRentWeight * prevNetEffective : null;
    const prevVacWeight = validArea !== null && pVac !== null && pVac >= 0 && pVac <= validArea ? validArea : null;
    const prevEffVac = prevVacWeight !== null ? pVac : null;

    writeFormulaCell(sheet.getCell(`AJ${r}`), guard(`AND(${positive('G' + r)},${positive('V' + r)})`, `G${r}`), currRentWeight, formats.integer);
    writeFormulaCell(sheet.getCell(`AK${r}`), guard(`ISNUMBER(AJ${r})`, `V${r}*AJ${r}`), currRentNum, formats.decimal);
    writeFormulaCell(sheet.getCell(`AL${r}`), guard(`AND(${positive('G' + r)},ISNUMBER(W${r}),W${r}>=0,W${r}<=G${r})`, `G${r}`), currVacWeight, formats.integer);
    writeFormulaCell(sheet.getCell(`AM${r}`), guard(`ISNUMBER(AL${r})`, `W${r}`), currEffVac, formats.integer);

    writeFormulaCell(sheet.getCell(`AN${r}`), guard(`AND(${positive('G' + r)},${positive('O' + r)})`, `G${r}`), prevRentWeight, formats.integer);
    writeFormulaCell(sheet.getCell(`AO${r}`), guard(`ISNUMBER(AN${r})`, `O${r}*AN${r}`), prevRentNum, formats.decimal);
    writeFormulaCell(sheet.getCell(`AP${r}`), guard(`AND(${positive('G' + r)},ISNUMBER(P${r}),P${r}>=0,P${r}<=G${r})`, `G${r}`), prevVacWeight, formats.integer);
    writeFormulaCell(sheet.getCell(`AQ${r}`), guard(`ISNUMBER(AP${r})`, `P${r}`), prevEffVac, formats.integer);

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
      let fill: string = PALETTE.white;
      let ink: string = PALETTE.inkPrimary;
      let bold = false;
      let indent = 0;

      if (col === 2) {
        bold = true;
        indent = 1;
      } else if (col === 3) {
        ink = isSuperGrade ? PALETTE.inkNavy : PALETTE.inkSecondary;
        bold = isSuperGrade;
      } else if (col === 4 || col === 8 || col === 9 || col === 10) {
        indent = 1;
        ink = col === 10 && item.responsible.startsWith('已离职人员') ? PALETTE.inkMuted : PALETTE.inkPrimary;
      } else if (col === 1 || col === 5 || col === 6) {
        ink = PALETTE.inkMuted;
        if (col === 5) indent = 1;
      } else if (col >= 11 && col <= 17) {
        const isPrevCalc = col === 15 || col === 17;
        fill = isPrevCalc ? PALETTE.prevCalcTint : PALETTE.prevTint;
        ink = PALETTE.inkPrimary;
        bold = isPrevCalc;
      } else if (currInputCols.has(col)) {
        fill = PALETTE.currInputTint;
        ink = PALETTE.inkPrimary;
      } else if (currCalcCols.has(col)) {
        fill = PALETTE.currFormulaTint;
        ink = PALETTE.inkNavy;
        bold = true;
      } else if (col === 25) {
        ink = deltaInk(rentChg);
        bold = rentChg !== null && Math.abs(rentChg) > 1e-9;
      } else if (col === 26) {
        ink = deltaInk(vacAreaChg);
      } else if (col === 27) {
        ink = deltaInk(vacRateChgPp);
        bold = vacRateChgPp !== null && Math.abs(vacRateChgPp) > 1e-9;
      } else if (col === 28) {
        indent = 1;
        if (hasHardOrWarnCheck) {
          fill = PALETTE.alertFill;
          ink = PALETTE.alertInk;
          bold = true;
        } else if (!item.submitted) {
          ink = PALETTE.statusPendingInk;
        } else {
          ink = PALETTE.inkMuted;
        }
      } else if (col === 29) {
        bold = true;
        fill = item.submitted ? PALETTE.statusDoneFill : PALETTE.statusPendingFill;
        ink = item.submitted ? PALETTE.statusDoneInk : PALETTE.statusPendingInk;
      } else if (col >= 30) {
        fill = PALETTE.white;
        ink = col === 30 ? PALETTE.inkPrimary : PALETTE.inkMuted;
        if (col === 30 || col === 31) indent = 1;
      }

      const align = centerCols.has(col) ? 'center' : numericCols.has(col) ? 'right' : 'left';
      styleGridCell(row.getCell(col), {
        fill,
        ink,
        bold,
        align,
        indent,
        groupEnd: groupEndCols.has(col),
        lastRow,
        wrap: col === 28 || col === 30,
      });
    }
  });

  // Pass B: populate submarket summary header rows with live SUM formulas
  entries.forEach((entry, idx) => {
    if (entry.kind !== 'submarket') return;
    const r = idx + 6;
    const { startRow: s, endRow: e } = entry;
    const row = sheet.getRow(r);
    row.height = 26;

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
    writeFormulaCell(sheet.getCell(`O${r}`), safeDivideFormula(`SUM(AO${s}:AO${e})`, `SUM(AN${s}:AN${e})`), pRent, formats.decimal);
    writeFormulaCell(sheet.getCell(`P${r}`), guard(`SUM(AP${s}:AP${e})>0`, `SUM(AQ${s}:AQ${e})`), pVac, formats.integer);
    writeFormulaCell(sheet.getCell(`Q${r}`), safeDivideFormula(`SUM(AQ${s}:AQ${e})`, `SUM(AP${s}:AP${e})`), pRate, formats.percent);

    writeFormulaCell(sheet.getCell(`V${r}`), safeDivideFormula(`SUM(AK${s}:AK${e})`, `SUM(AJ${s}:AJ${e})`), cRent, formats.decimal);
    writeFormulaCell(sheet.getCell(`W${r}`), guard(`SUM(AL${s}:AL${e})>0`, `SUM(AM${s}:AM${e})`), cVac, formats.integer);
    writeFormulaCell(sheet.getCell(`X${r}`), safeDivideFormula(`SUM(AM${s}:AM${e})`, `SUM(AL${s}:AL${e})`), cRate, formats.percent);

    writeFormulaCell(sheet.getCell(`Y${r}`), safePercentChangeFormula(`V${r}`, `O${r}`), rChg, CHANGE);
    writeFormulaCell(sheet.getCell(`Z${r}`), safeDifferenceFormula(`W${r}`, `P${r}`), vAreaChg, SIGNED_INT);
    writeFormulaCell(sheet.getCell(`AA${r}`), safeDifferenceFormula(`X${r}`, `Q${r}`, 100), vRateChgPp, PP);
    writeFormulaCell(
      sheet.getCell(`AC${r}`),
      `IFERROR("已交 "&COUNTIF(AC${s}:AC${e},"已提交")&"/"&COUNTA(B${s}:B${e}),"")`,
      `已交 ${submittedCnt}/${totalCnt}`,
    );
    writeFormulaCell(
      sheet.getCell(`AH${r}`),
      `IFERROR(IF(COUNTIF(AH${s}:AH${e},"已修改")>0,"改 "&COUNTIF(AH${s}:AH${e},"已修改")&" 栋",""),"")`,
      '',
    );

    for (let col = 1; col <= visibleCols; col++) {
      let ink: string = PALETTE.inkPrimary;
      if (col === 2) ink = PALETTE.inkNavy;
      else if (col === 25) ink = deltaInk(rChg);
      else if (col === 26) ink = deltaInk(vAreaChg);
      else if (col === 27) ink = deltaInk(vRateChgPp);
      else if (col === 29) ink = PALETTE.inkSecondary;

      const align = centerCols.has(col) ? 'center' : numericCols.has(col) ? 'right' : 'left';
      styleSubmarketRowCell(row.getCell(col), {
        ink,
        align,
        indent: col === 2 ? 1 : 0,
        groupEnd: groupEndCols.has(col),
      });
    }
  });

  // 5. Native Excel/WPS conditional formatting: auto blush-red highlight when any editable cell changes
  if (dataRows.length > 0) {
    const firstRow = 6;
    const lastRow = 5 + dataRows.length;
    for (const [cur, orig] of stockEditPairs) {
      addModifiedCellRule(
        sheet,
        `${cur}${firstRow}:${cur}${lastRow}`,
        `AND($BB${firstRow}="B",${diffExpr(`${cur}${firstRow}`, `${orig}${firstRow}`)})`,
      );
    }
    addModifiedCellRule(
      sheet,
      `AH${firstRow}:AH${lastRow}`,
      `AH${firstRow}<>""`,
    );
  }

  configurePrintSheet(sheet);
  return { sheet, bodyRowCount: dataRows.length };
}

function buildMarketSummarySheet(
  workbook: ReturnType<typeof createWorkbook>,
  report: Report,
  currentLabel: string,
  previousLabel: string,
  yoyLabel: string,
  subtitle: string,
  stockBodyRowCount: number,
  baselineRowCount: number,
) {
  const headers = [
    '商圈',
    '本季已交\n栋数',
    '在跟\n总栋数',
    '当前存量面积\n(㎡)',
    '净吸纳量\n(㎡)',
    `${currentLabel}\n空置率`,
    '空置率环比\n(pp)',
    '空置率同比\n(pp)',
    `${currentLabel}\n净有效租金`,
    '租金\n环比',
    '租金\n同比',
    `${previousLabel}\n空置率`,
    `${yoyLabel}\n空置率`,
    `${previousLabel}\n租金`,
    `${yoyLabel}\n租金`,
  ];
  const rows: ExcelRow[] = [
    [`${currentLabel} 北京办公楼市场汇总`],
    [`净有效租金：元/㎡/月   ·   面积：㎡   ·   ${subtitle}`],
    [METHOD_NOTE],
    [],
    Array(headers.length).fill(null),
    Array(headers.length).fill(null),
    [],
  ];
  const roles: Record<number, RowRole> = { 1: 'title', 2: 'note', 3: 'note' };
  const sectionHeaderRows: number[] = [];
  const tableHeaderRows: number[] = [];
  const bindings: {
    rowNum: number;
    isLastInSection: boolean;
    gradeKey: string | null;
    submarket: string | null;
    marketRow: Report['city'];
  }[] = [];

  const sections = [
    { key: null as string | null, label: '北京整体', rows: [report.city] },
    ...report.markets.map(g => ({
      key: g.key as string | null,
      label: g.key === 'A' ? gradeLabels.A : g.label,
      rows: g.rows,
    })),
  ];

  for (const section of sections) {
    const secRow = rows.length + 1;
    roles[secRow] = 'group';
    sectionHeaderRows.push(secRow);
    rows.push([section.label]);

    const hdrRow = rows.length + 1;
    roles[hdrRow] = 'header';
    tableHeaderRows.push(hdrRow);
    rows.push(headers);

    section.rows.forEach((row, rowIdxInSection) => {
      const n = rows.length + 1;
      if (row.total) roles[n] = 'total';
      bindings.push({
        rowNum: n,
        isLastInSection: rowIdxInSection === section.rows.length - 1,
        gradeKey: section.key,
        submarket: row.total ? null : row.name,
        marketRow: row,
      });
      rows.push([
        row.name,
        row.current.count,
        row.trackedCount,
        row.stockArea,
        row.netAbsorption,
        row.current.vacancy,
        row.vacancyChange === null ? null : row.vacancyChange * 100,
        row.vacancyYoyChange === null ? null : row.vacancyYoyChange * 100,
        row.current.rent,
        row.rentChange,
        row.rentYoyChange,
        row.previous.vacancy,
        row.yoy.vacancy,
        row.previous.rent,
        row.yoy.rent,
      ]);
    });
    rows.push([]);
  }

  const sheetFormats: Record<number, string> = {
    2: formats.integer,
    3: formats.integer,
    4: formats.integer,
    5: SIGNED_INT,
    6: formats.percent,
    7: PP,
    8: PP,
    9: formats.decimal,
    10: CHANGE,
    11: CHANGE,
    12: formats.percent,
    13: formats.percent,
    14: formats.decimal,
    15: formats.decimal,
  };

  const sheet = addSheet(workbook, SHEET_NAMES.summary, rows, {
    roles,
    freezeRows: 3,
    freezeColumns: 1,
    widths: [18, 11, 10, 16, 14, 12, 12, 12, 14, 11, 11, 12, 12, 12, 12],
    formats: sheetFormats,
  });

  const visibleCols = headers.length;
  const numericCols = new Set([2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15]);
  const deltaCols = new Set([7, 8, 10, 11]);
  const refCols = new Set([12, 13, 14, 15]);
  const groupEndCols = new Set([5, 11]);

  styleTitleBlock(sheet, visibleCols, { hasMethodNote: true, accentColor: PALETTE.sumSectionAccent });
  sheet.getRow(4).height = 10;
  sheet.getRow(7).height = 12;

  // Executive KPI Strip (Rows 5..6) linked directly to Row 10 (北京整体)
  const cityRowNum = bindings[0].rowNum;
  styleKpiCard(sheet, 5, 6, 1, 3, `${currentLabel} 北京净有效租金（元/㎡/月）`, PALETTE.sumCoreHeader);
  writeFormulaCell(sheet.getCell('A6'), `IFERROR(IF(ISNUMBER(I${cityRowNum}),I${cityRowNum},""),"")`, report.city.current.rent, formats.decimal);

  styleKpiCard(sheet, 5, 6, 5, 7, `${currentLabel} 北京整体空置率`, PALETTE.sumTotalBg);
  writeFormulaCell(sheet.getCell('E6'), `IFERROR(IF(ISNUMBER(F${cityRowNum}),F${cityRowNum},""),"")`, report.city.current.vacancy, formats.percent);

  styleKpiCard(sheet, 5, 6, 9, 11, '本季净吸纳量（㎡）', PALETTE.inkAmber);
  writeFormulaCell(sheet.getCell('I6'), `IFERROR(IF(ISNUMBER(E${cityRowNum}),E${cityRowNum},""),"")`, report.city.netAbsorption, SIGNED_INT);

  styleKpiCard(sheet, 5, 6, 13, 15, '北京当前存量面积（㎡）', PALETTE.sumSectionAccent);
  writeFormulaCell(sheet.getCell('M6'), `IFERROR(IF(ISNUMBER(D${cityRowNum}),D${cityRowNum},""),"")`, report.city.stockArea, formats.integer);

  for (const spacerCol of [4, 8, 12]) {
    for (const r of [5, 6]) {
      const c = sheet.getCell(r, spacerCol);
      c.fill = solidFill(PALETTE.white);
      c.border = {};
    }
  }

  for (const r of sectionHeaderRows) styleSectionBar(sheet, r, visibleCols, PALETTE.sumSectionAccent, PALETTE.sumSectionSoftBg);

  for (const r of tableHeaderRows) {
    const hdr = sheet.getRow(r);
    hdr.height = 34;
    for (let col = 1; col <= visibleCols; col++) {
      let bg: string = PALETTE.sumCoreHeader;
      let ink: string = PALETTE.inkWhite;
      if (deltaCols.has(col)) {
        bg = PALETTE.sumDeltaHeader;
        ink = PALETTE.inkPrimary;
      } else if (refCols.has(col)) {
        bg = PALETTE.sumRefHeader;
        ink = PALETTE.inkNavy;
      }
      styleColumnHeaderCell(hdr.getCell(col), {
        bg,
        ink,
        align: col === 1 ? 'left' : 'right',
        groupEnd: groupEndCols.has(col),
      });
    }
  }

  const s1Name = SHEET_NAMES.stock;
  const refName = SHEET_NAMES.baseline;
  const s1Start = 6;
  const s1End = 5 + stockBodyRowCount;
  const refEnd = 1 + baselineRowCount;

  for (const { rowNum: r, isLastInSection, gradeKey, submarket, marketRow } of bindings) {
    // Always filter by __row_type = "B" so submarket summary rows on Sheet 1 are never double-counted
    const s1Criteria: [string, string][] = [['BB', '"B"']];
    if (gradeKey) s1Criteria.push(['AI', quoteLiteral(gradeKey)]);
    if (submarket) s1Criteria.push(['D', quoteLiteral(submarket)]);

    if (stockBodyRowCount > 0) {
      const stockSum = sumifsExpr(s1Name, 'G', s1Start, s1End, s1Criteria);
      writeFormulaCell(sheet.getCell(`D${r}`), guard(`${stockSum}>0`, stockSum), marketRow.stockArea, formats.integer);

      const chgCount = countNumericExpr(s1Name, 'Z', s1Start, s1End, s1Criteria);
      const chgSum = sumifsExpr(s1Name, 'Z', s1Start, s1End, s1Criteria);
      writeFormulaCell(sheet.getCell(`E${r}`), guard(`${chgCount}>0`, `-(${chgSum})`), marketRow.netAbsorption, SIGNED_INT);

      const effVacSum = sumifsExpr(s1Name, 'AM', s1Start, s1End, s1Criteria);
      const vacWeightSum = sumifsExpr(s1Name, 'AL', s1Start, s1End, s1Criteria);
      writeFormulaCell(sheet.getCell(`F${r}`), safeDivideFormula(effVacSum, vacWeightSum), marketRow.current.vacancy, formats.percent);

      const rentNumSum = sumifsExpr(s1Name, 'AK', s1Start, s1End, s1Criteria);
      const rentWeightSum = sumifsExpr(s1Name, 'AJ', s1Start, s1End, s1Criteria);
      writeFormulaCell(sheet.getCell(`I${r}`), safeDivideFormula(rentNumSum, rentWeightSum), marketRow.current.rent, formats.decimal);
    }

    if (baselineRowCount > 0) {
      const refCriteria = (tag: 'PREV' | 'YOY'): [string, string][] => {
        const list: [string, string][] = [['A', quoteLiteral(tag)]];
        if (gradeKey) list.push(['C', quoteLiteral(gradeKey)]);
        if (submarket) list.push(['D', quoteLiteral(submarket)]);
        return list;
      };
      writeFormulaCell(
        sheet.getCell(`L${r}`),
        safeDivideFormula(sumifsExpr(refName, 'M', 2, refEnd, refCriteria('PREV')), sumifsExpr(refName, 'L', 2, refEnd, refCriteria('PREV'))),
        marketRow.previous.vacancy,
        formats.percent,
      );
      writeFormulaCell(
        sheet.getCell(`M${r}`),
        safeDivideFormula(sumifsExpr(refName, 'M', 2, refEnd, refCriteria('YOY')), sumifsExpr(refName, 'L', 2, refEnd, refCriteria('YOY'))),
        marketRow.yoy.vacancy,
        formats.percent,
      );
      writeFormulaCell(
        sheet.getCell(`N${r}`),
        safeDivideFormula(sumifsExpr(refName, 'K', 2, refEnd, refCriteria('PREV')), sumifsExpr(refName, 'J', 2, refEnd, refCriteria('PREV'))),
        marketRow.previous.rent,
        formats.decimal,
      );
      writeFormulaCell(
        sheet.getCell(`O${r}`),
        safeDivideFormula(sumifsExpr(refName, 'K', 2, refEnd, refCriteria('YOY')), sumifsExpr(refName, 'J', 2, refEnd, refCriteria('YOY'))),
        marketRow.yoy.rent,
        formats.decimal,
      );
    }

    const vacQoqPp = marketRow.vacancyChange === null ? null : marketRow.vacancyChange * 100;
    const vacYoyPp = marketRow.vacancyYoyChange === null ? null : marketRow.vacancyYoyChange * 100;
    writeFormulaCell(sheet.getCell(`G${r}`), safeDifferenceFormula(`F${r}`, `L${r}`, 100), vacQoqPp, PP);
    writeFormulaCell(sheet.getCell(`H${r}`), safeDifferenceFormula(`F${r}`, `M${r}`, 100), vacYoyPp, PP);
    writeFormulaCell(sheet.getCell(`J${r}`), safePercentChangeFormula(`I${r}`, `N${r}`), marketRow.rentChange, CHANGE);
    writeFormulaCell(sheet.getCell(`K${r}`), safePercentChangeFormula(`I${r}`, `O${r}`), marketRow.rentYoyChange, CHANGE);

    const deltaMap = new Map<number, number | null>([
      [7, vacQoqPp],
      [8, vacYoyPp],
      [10, marketRow.rentChange],
      [11, marketRow.rentYoyChange],
    ]);

    if (marketRow.total) {
      styleGreenTotalRow(sheet, r, visibleCols, { numericCols, refCols, groupEndCols });
    } else {
      const row = sheet.getRow(r);
      row.height = 25;
      for (let col = 1; col <= visibleCols; col++) {
        let fill: string = PALETTE.white;
        let ink: string = PALETTE.inkPrimary;
        let bold = false;
        if (col === 1) {
          bold = true;
        } else if (col === 6 || col === 9) {
          fill = PALETTE.currFormulaTint;
          ink = PALETTE.inkNavy;
          bold = true;
        } else if (deltaCols.has(col)) {
          fill = PALETTE.sumDeltaTint;
          const val = deltaMap.get(col) ?? null;
          ink = deltaInk(val);
          bold = val !== null && Math.abs(val) > 1e-9;
        } else if (refCols.has(col)) {
          fill = PALETTE.sumRefTint;
          ink = PALETTE.inkSecondary;
        }
        styleGridCell(row.getCell(col), {
          fill,
          ink,
          bold,
          align: numericCols.has(col) ? 'right' : 'left',
          indent: col === 1 ? 1 : 0,
          groupEnd: groupEndCols.has(col),
          lastRow: isLastInSection,
        });
      }
    }
  }

  configurePrintSheet(sheet);
  return sheet;
}

function buildFutureSupplySheet(
  workbook: ReturnType<typeof createWorkbook>,
  futureSupply: FutureSupplyReport | undefined,
  period: Period,
  subtitle: string,
) {
  const currentLabel = periodLabel(period);
  const supplyRows = futureSupply?.rows ?? [];
  const summaryGroups = [null, ...gradeGroups] as const;

  const visibleHeaders = [
    // 基础规划信息 (1..11)
    '序号', '项目名称', '等级', '子市场', '行政区', '预计入市\n年份', '预计入市\n时间', '体量\n(㎡)', '业主', '物业公司', '归属负责人',
    // 本季填报与留痕 (12..22)
    '报价租金\n(元/㎡/月)', '物业费\n(元/㎡/月)', '表面租金\n(元/㎡/月)', '免租期\n(月)', '净有效租金\n(元/㎡/月)', '空置面积\n(㎡)',
    '提交\n状态', '备注', '实际\n修改人', '提交时间\n(北京时间)', '本表\n修改',
  ];
  // Hidden cols (23..37, W..AK)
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
      i + 1, // Continuous numbering 1, 2, 3...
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
      cAsk,
      cMgmt,
      cFace,
      cFree,
      cNet,
      cVac,
      s ? '已提交' : '未提交',
      notesVal,
      s ? (s.actual_operator_name || s.user_name || null) : null,
      s ? submittedAt(s.created_at) : null,
      null, // V: 本表修改 (formula)
      // Hidden cols 23..37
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
    [`面积：㎡   ·   租金：元/㎡/月   ·   ${subtitle}   ·   修改可编辑格会自动标红，可在最右侧「本表修改」列筛选核对`],
    [],
    ['未来供应按等级汇总'],
    ['类型', null, '项目数', '合计体量\n(㎡)', '加权报价\n(元/㎡/月)', '加权净有效\n(元/㎡/月)', '已提交数'],
    ...summaryRows,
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
    6: 'total',
    11: 'group',
    12: 'header',
  };

  const sheet = addSheet(workbook, SHEET_NAMES.future, sheetRows, {
    roles,
    headerRow: 12,
    freezeRows: 12,
    freezeColumns: 2,
    widths: [
      7, 26, 10, 14, 12, 12, 13, 14, 24, 24, 22,
      12, 11, 12, 9, 13, 12, 11, 28, 22, 22, 10,
      // Hidden cols 23..37
      10, 14, 16, 14, 16,
      24, 24,
      16, 16, 12, 12, 12, 10, 12, 20,
    ],
    formats: {
      1: formats.integer,
      6: '0',
      8: formats.integer,
      12: formats.integer,
      13: formats.integer,
      14: formats.decimal,
      15: formats.decimal,
      16: formats.decimal,
      17: formats.integer,
      24: formats.integer,
      25: formats.decimal,
      26: formats.integer,
      27: formats.decimal,
    },
  });

  const visibleCols = visibleHeaders.length; // 22 (A..V)
  styleTitleBlock(sheet, visibleCols, { accentColor: PALETTE.futureAccent });
  sheet.getRow(3).height = 8;
  sheet.getRow(10).height = 14;

  // Top summary block (A:B merged for label, C..G for metrics)
  styleSectionBar(sheet, 4, 7, PALETTE.futureAccent, PALETTE.futureSectionSoftBg);
  sheet.mergeCells(5, 1, 5, 2);
  const sumHdr = sheet.getRow(5);
  sumHdr.height = 34;
  for (let col = 1; col <= 7; col++) {
    styleColumnHeaderCell(sumHdr.getCell(col), {
      bg: PALETTE.headerSurface,
      ink: PALETTE.inkPrimary,
      align: col <= 2 ? 'left' : 'right',
    });
  }

  // Detail dual-row header
  const detailNumeric = new Set([8, 12, 13, 14, 15, 16, 17]);
  const detailCenter = new Set([1, 3, 6, 7, 18, 21, 22]);
  const detailInput = new Set([12, 13, 14, 15, 17]);
  const detailGroupEnd = new Set([11, 17]);

  styleGroupBanner(sheet, 11, 1, 11, '基础规划信息', PALETTE.futureBanner, { ink: PALETTE.inkTeal, rightDivider: true });
  styleGroupBanner(sheet, 11, 12, 17, `本季预租指标（${currentLabel}）`, PALETTE.currBanner, { ink: PALETTE.inkAmber, rightDivider: true });
  styleGroupBanner(sheet, 11, 18, 22, '状态与留痕', PALETTE.metaBanner, { ink: PALETTE.inkSand });

  const detHdr = sheet.getRow(12);
  detHdr.height = 34;
  for (let col = 1; col <= visibleCols; col++) {
    const align = detailCenter.has(col) ? 'center' : detailNumeric.has(col) ? 'right' : 'left';
    styleColumnHeaderCell(detHdr.getCell(col), {
      bg: PALETTE.headerSurface,
      ink: PALETTE.inkPrimary,
      align,
      groupEnd: detailGroupEnd.has(col),
    });
  }

  for (let col = visibleCols + 1; col <= detailHeaders.length; col++) {
    sheet.getColumn(col).hidden = true;
  }
  if (supplyRows.length > 0) {
    sheet.autoFilter = {
      from: { row: 12, column: 1 },
      to: { row: 12 + supplyRows.length, column: visibleCols },
    };
  }

  const futureEditPairs: [string, string][] = [
    ['I', 'AD'],
    ['J', 'AE'],
    ['L', 'AF'],
    ['M', 'AG'],
    ['N', 'AH'],
    ['O', 'AI'],
    ['Q', 'AJ'],
    ['S', 'AK'],
  ];

  // Detail row formulas & calm styling (rows 13..)
  supplyRows.forEach((p, idx) => {
    const r = idx + 13;
    const lastRow = idx === supplyRows.length - 1;
    const row = sheet.getRow(r);
    row.height = 25;

    const s = p.submission;
    const area = finite(s?.total_area) ?? finite(p.total_area);
    const validArea = area !== null && area > 0 ? area : null;
    const ask = finite(s?.asking_rent);
    const face = finite(s?.face_rent);
    const free = finite(s?.rent_free_period);
    const storedNet = finite(s?.net_effective_rent);

    let netVal = storedNet;
    if (!s) {
      writeFormulaCell(sheet.getCell(`P${r}`), netRentFormula(`N${r}`, `O${r}`), null, formats.decimal);
      netVal = null;
    } else if (face !== null && face >= 0 && free !== null && free >= 0 && free <= 36) {
      const calc = (face * (36 - free)) / 36;
      if (storedNet === null || Math.abs(calc - storedNet) <= 0.05) {
        writeFormulaCell(sheet.getCell(`P${r}`), netRentFormula(`N${r}`, `O${r}`), calc, formats.decimal);
        netVal = calc;
      }
    }

    // V: 本表修改 indicator
    const modChecks = futureEditPairs.map(([cur, orig]) => diffExpr(`${cur}${r}`, `${orig}${r}`));
    writeFormulaCell(
      sheet.getCell(`V${r}`),
      `IFERROR(IF(OR(${modChecks.join(',')}),"已修改",""),"")`,
      '',
    );

    const askArea = validArea !== null && ask !== null && ask > 0 ? validArea : null;
    const askNum = askArea !== null && ask !== null ? askArea * ask : null;
    const netArea = validArea !== null && netVal !== null && netVal > 0 ? validArea : null;
    const netNum = netArea !== null && netVal !== null ? netArea * netVal : null;

    writeFormulaCell(sheet.getCell(`X${r}`), guard(`AND(${positive('H' + r)},${positive('L' + r)})`, `H${r}`), askArea, formats.integer);
    writeFormulaCell(sheet.getCell(`Y${r}`), guard(`ISNUMBER(X${r})`, `L${r}*X${r}`), askNum, formats.decimal);
    writeFormulaCell(sheet.getCell(`Z${r}`), guard(`AND(${positive('H' + r)},${positive('P' + r)})`, `H${r}`), netArea, formats.integer);
    writeFormulaCell(sheet.getCell(`AA${r}`), guard(`ISNUMBER(Z${r})`, `P${r}*Z${r}`), netNum, formats.decimal);

    const gradeText = rawGradeLabel(p.grade);
    const isSuperGrade = gradeText.includes('超甲');

    for (let col = 1; col <= visibleCols; col++) {
      let fill: string = PALETTE.white;
      let ink: string = PALETTE.inkPrimary;
      let bold = false;
      let indent = 0;

      if (col === 2) {
        bold = true;
        indent = 1;
      } else if (col === 3) {
        ink = isSuperGrade ? PALETTE.inkNavy : PALETTE.inkSecondary;
        bold = isSuperGrade;
      } else if (col === 4 || col === 5 || col === 9 || col === 10 || col === 11) {
        indent = 1;
        ink = col === 5 || (col === 11 && p.responsible.startsWith('已离职人员')) ? PALETTE.inkMuted : PALETTE.inkPrimary;
      } else if (col === 1 || col === 6 || col === 7) {
        ink = PALETTE.inkMuted;
      } else if (detailInput.has(col)) {
        fill = PALETTE.currInputTint;
      } else if (col === 16) {
        fill = PALETTE.currFormulaTint;
        ink = PALETTE.inkNavy;
        bold = true;
      } else if (col === 18) {
        bold = true;
        fill = s ? PALETTE.statusDoneFill : PALETTE.statusPendingFill;
        ink = s ? PALETTE.statusDoneInk : PALETTE.statusPendingInk;
      } else if (col >= 19) {
        fill = PALETTE.white;
        ink = col === 19 ? PALETTE.inkPrimary : PALETTE.inkMuted;
        if (col === 19 || col === 20) indent = 1;
      }

      const align = detailCenter.has(col) ? 'center' : detailNumeric.has(col) ? 'right' : 'left';
      styleGridCell(row.getCell(col), {
        fill,
        ink,
        bold,
        align,
        indent,
        groupEnd: detailGroupEnd.has(col),
        lastRow,
        wrap: col === 19,
      });
    }
  });

  // Conditional formatting for Sheet 3 editable cells + V (本表修改)
  if (supplyRows.length > 0) {
    const firstRow = 13;
    const lastRow = 12 + supplyRows.length;
    for (const [cur, orig] of futureEditPairs) {
      addModifiedCellRule(
        sheet,
        `${cur}${firstRow}:${cur}${lastRow}`,
        `AND($AB${firstRow}<>"",${diffExpr(`${cur}${firstRow}`, `${orig}${firstRow}`)})`,
      );
    }
    addModifiedCellRule(
      sheet,
      `V${firstRow}:V${lastRow}`,
      `V${firstRow}<>""`,
    );
  }

  // Top summary block formulas & styling (rows 6..9, A:B merged for label, C..G for metrics)
  const detailEnd = 12 + supplyRows.length;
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
      const crit: [string, string][] = g ? [['W', quoteLiteral(g)]] : [];
      const nameRng = `'${SHEET_NAMES.future}'!$B$13:$B$${detailEnd}`;
      const gradeRng = `'${SHEET_NAMES.future}'!$W$13:$W$${detailEnd}`;
      const statusRng = `'${SHEET_NAMES.future}'!$R$13:$R$${detailEnd}`;
      const countExpr = g ? `COUNTIF(${gradeRng},${quoteLiteral(g)})` : `COUNTA(${nameRng})`;
      const submittedExpr = g
        ? `COUNTIFS(${gradeRng},${quoteLiteral(g)},${statusRng},"已提交")`
        : `COUNTIF(${statusRng},"已提交")`;
      writeFormulaCell(sheet.getCell(`C${r}`), `IFERROR(${countExpr},0)`, finite(cached[2]) ?? 0, formats.integer);
      writeFormulaCell(sheet.getCell(`G${r}`), `IFERROR(${submittedExpr},0)`, finite(cached[6]) ?? 0, formats.integer);
      const areaSumExpr = sumifsExpr(SHEET_NAMES.future, 'H', 13, detailEnd, crit);
      writeFormulaCell(sheet.getCell(`D${r}`), guard(`${areaSumExpr}>0`, areaSumExpr), finite(cached[3]), formats.integer);
      writeFormulaCell(
        sheet.getCell(`E${r}`),
        safeDivideFormula(sumifsExpr(SHEET_NAMES.future, 'Y', 13, detailEnd, crit), sumifsExpr(SHEET_NAMES.future, 'X', 13, detailEnd, crit)),
        finite(cached[4]),
        formats.decimal,
      );
      writeFormulaCell(
        sheet.getCell(`F${r}`),
        safeDivideFormula(sumifsExpr(SHEET_NAMES.future, 'AA', 13, detailEnd, crit), sumifsExpr(SHEET_NAMES.future, 'Z', 13, detailEnd, crit)),
        finite(cached[5]),
        formats.decimal,
      );
    }

    if (idx === 0) {
      styleGreenTotalRow(sheet, r, 7, { numericCols: new Set([3, 4, 5, 6, 7]) });
    } else {
      const lastSummary = idx === summaryGroups.length - 1;
      sheet.getRow(r).height = 25;
      for (let col = 1; col <= 7; col++) {
        styleGridCell(sheet.getCell(r, col), {
          fill: col === 6 ? PALETTE.currFormulaTint : PALETTE.white,
          ink: col === 6 ? PALETTE.inkNavy : PALETTE.inkPrimary,
          bold: col <= 2 || col === 6,
          align: col >= 3 ? 'right' : 'left',
          indent: col === 1 ? 1 : 0,
          lastRow: lastSummary,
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
) {
  const headers = [
    '项目\n类型', '项目名称', '等级', '子市场',
    '总面积\n(㎡)', '报价租金\n(元/㎡/月)', '物业费\n(元/㎡/月)', '表面租金\n(元/㎡/月)', '免租期\n(月)', '净有效租金\n(元/㎡/月)', '空置面积\n(㎡)', '空置率',
    '归属负责人', '实际修改人', '提交\n来源', '提交时间\n(北京时间)', '业主', '物业公司', '备注',
  ];
  const stockRawRows: ExcelRow[] = report.raw.map(d => {
    const s = d.source;
    const rate = finite(s.vacancy_rate);
    return [
      '存量楼宇',
      d.name,
      d.gradeRaw,
      d.submarket,
      finite(s.total_area),
      finite(s.asking_rent),
      finite(s.management_fee),
      finite(s.face_rent),
      finite(s.rent_free_period),
      finite(s.net_effective_rent),
      finite(s.vacant_area),
      rate === null ? null : rate / 100,
      d.submitter,
      d.operator,
      s.submission_source === 'admin_override' ? '管理员修改' : '本人填报',
      submittedAt(s.created_at),
      s.owner || null,
      s.property_management || null,
      s.notes || null,
    ];
  });

  const futureById = new Map((futureSupply?.rows ?? []).map(p => [p.id, p]));
  const futureOrder = new Map((futureSupply?.rows ?? []).map((p, i) => [p.id, i]));
  const sortedFutureSubs = [...(futureSupply?.submissions ?? [])].sort(
    (a, b) => (futureOrder.get(a.future_supply_id) ?? Infinity) - (futureOrder.get(b.future_supply_id) ?? Infinity)
      || b.created_at.localeCompare(a.created_at),
  );
  const futureRawRows: ExcelRow[] = sortedFutureSubs.map(s => {
    const p = futureById.get(s.future_supply_id);
    const rate = finite(s.vacancy_rate);
    return [
      '未来供应',
      p?.name || s.future_supply_id,
      rawGradeLabel(p?.grade),
      p?.submarket?.trim() || '未分类',
      finite(s.total_area),
      finite(s.asking_rent),
      finite(s.management_fee),
      finite(s.face_rent),
      finite(s.rent_free_period),
      finite(s.net_effective_rent),
      finite(s.vacant_area),
      rate === null ? null : rate / 100,
      s.owner_user_name || (s.submission_source === 'admin_override' ? '未分配' : s.user_name || ''),
      s.actual_operator_name || s.user_name || '',
      s.submission_source === 'admin_override' ? '管理员修改' : '本人填报',
      submittedAt(s.created_at),
      s.owner || null,
      s.property_management || null,
      s.notes || null,
    ];
  });

  const allRows = [...stockRawRows, ...futureRawRows];
  const sheet = addSheet(
    workbook,
    SHEET_NAMES.raw,
    [
      [`${currentLabel} 全部原始提交记录（存量 + 未来供应）`],
      [`${subtitle}   ·   共 ${allRows.length} 条历史提交版本（用于审计与溯源留痕）`],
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
      widths: [11, 26, 9, 13, 13, 12, 11, 12, 9, 13, 12, 10, 22, 22, 11, 22, 24, 24, 28],
      formats: {
        5: formats.integer,
        6: formats.integer,
        7: formats.integer,
        8: formats.decimal,
        9: formats.decimal,
        10: formats.decimal,
        11: formats.integer,
        12: formats.percent,
      },
    },
  );

  const visibleCols = headers.length;
  const numericCols = new Set([5, 6, 7, 8, 9, 10, 11, 12]);
  const centerCols = new Set([1, 3, 15, 16]);
  const groupEndCols = new Set([4, 12]);

  styleTitleBlock(sheet, visibleCols, { accentColor: PALETTE.titleAccent });
  sheet.getRow(3).height = 8;

  styleGroupBanner(sheet, 4, 1, 4, '项目基础', PALETTE.baseBanner, { ink: PALETTE.inkPrimary, rightDivider: true });
  styleGroupBanner(sheet, 4, 5, 12, `填报指标（${currentLabel}）`, PALETTE.currBanner, { ink: PALETTE.inkAmber, rightDivider: true });
  styleGroupBanner(sheet, 4, 13, 19, '填报留痕与业主物业', PALETTE.metaBanner, { ink: PALETTE.inkSand });

  const hdr = sheet.getRow(5);
  hdr.height = 34;
  for (let col = 1; col <= visibleCols; col++) {
    const align = centerCols.has(col) ? 'center' : numericCols.has(col) ? 'right' : 'left';
    styleColumnHeaderCell(hdr.getCell(col), {
      bg: PALETTE.headerSurface,
      ink: PALETTE.inkPrimary,
      align,
      groupEnd: groupEndCols.has(col),
    });
  }

  allRows.forEach((rawRow, idx) => {
    const r = idx + 6;
    const lastRow = idx === allRows.length - 1;
    const row = sheet.getRow(r);
    row.height = 25;
    const isFuture = rawRow[0] === '未来供应';
    const isSuperGrade = String(rawRow[2] ?? '').includes('超甲');

    for (let col = 1; col <= visibleCols; col++) {
      let fill: string = PALETTE.white;
      let ink: string = PALETTE.inkPrimary;
      let bold = false;
      let indent = 0;

      if (col === 1) {
        bold = true;
        fill = isFuture ? PALETTE.futureSectionSoftBg : PALETTE.headerSurface;
        ink = isFuture ? PALETTE.inkTeal : PALETTE.inkPrimary;
      } else if (col === 2) {
        bold = true;
        indent = 1;
      } else if (col === 3) {
        ink = isSuperGrade ? PALETTE.inkNavy : PALETTE.inkSecondary;
        bold = isSuperGrade;
      } else if (col === 4) {
        indent = 1;
      } else if (col === 10 || col === 12) {
        fill = PALETTE.currFormulaTint;
        ink = PALETTE.inkNavy;
        bold = true;
      } else if (col >= 13) {
        ink = col === 15 || col === 16 ? PALETTE.inkMuted : PALETTE.inkPrimary;
        if (col !== 15 && col !== 16) indent = 1;
      }

      const align = centerCols.has(col) ? 'center' : numericCols.has(col) ? 'right' : 'left';
      styleGridCell(row.getCell(col), {
        fill,
        ink,
        bold,
        align,
        indent,
        groupEnd: groupEndCols.has(col),
        lastRow,
        wrap: col === 19,
      });
    }
  });

  configurePrintSheet(sheet);
  return sheet;
}

export function buildUnifiedWorkbook(report: Report, futureSupply?: FutureSupplyReport) {
  const workbook = createWorkbook();
  const currentLabel = periodLabel(report.period);
  const previousLabel = periodLabel(report.previous);
  const yoyLabel = periodLabel(report.yoyPeriod);
  const subtitle = '截至 ' + snapshotLabel(report.capturedAt) + '（北京时间）';

  const stockSheet = buildStockSummarySheet(workbook, report, currentLabel, previousLabel, subtitle);
  const baseline = { rowCount: report.prior.length + report.yoy.length };
  buildMarketSummarySheet(
    workbook,
    report,
    currentLabel,
    previousLabel,
    yoyLabel,
    subtitle,
    stockSheet.bodyRowCount,
    baseline.rowCount,
  );
  buildFutureSupplySheet(workbook, futureSupply, report.period, subtitle);
  buildRawAuditSheet(workbook, report, futureSupply, currentLabel, subtitle);
  buildBaselineSheet(workbook, report, previousLabel, yoyLabel);

  workbook.title = `${currentLabel} 季度总表`;
  workbook.created = new Date(report.capturedAt);
  workbook.views = [{ x: 0, y: 0, width: 24000, height: 14000, firstSheet: 0, activeTab: 0, visibility: 'visible' }];
  return { workbook };
}

export function buildWorkbook(report: Report, futureSupply?: FutureSupplyReport) {
  return buildUnifiedWorkbook(report, futureSupply);
}

export async function unifiedWorkbookBytes(report: Report, futureSupply?: FutureSupplyReport): Promise<Uint8Array> {
  return workbookBytes(buildUnifiedWorkbook(report, futureSupply).workbook);
}

export async function reportBytes(report: Report, futureSupply?: FutureSupplyReport): Promise<Uint8Array> {
  return unifiedWorkbookBytes(report, futureSupply);
}
