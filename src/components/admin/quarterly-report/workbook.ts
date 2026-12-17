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
  type Period,
  type Report,
  type StockSummaryRow,
  type SupplyRow,
  type SupplySubmission,
} from './model';
import {
  configurePrintSheet,
  deltaInk,
  gradePillStyle,
  PALETTE,
  solidFill,
  styleColumnHeaderCell,
  styleGreenTotalRow,
  styleGridCell,
  styleGroupBanner,
  styleKpiCard,
  styleSectionBar,
  styleTitleBlock,
} from './workbookStyles';

const CHANGE = '+0.0%;-0.0%;0.0%';
const PP = '+0.0" pp";-0.0" pp";0.0" pp"';
const SIGNED_INT = '+#,##0;-#,##0;0';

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

function sequence(rows: { grade: string | null; submarket: string | null }[]) {
  let number = 0;
  return rows.map((r, i) => {
    const last = rows[i - 1];
    if (!last || baselineGrade(r.grade) !== baselineGrade(last.grade) || r.submarket?.trim() !== last.submarket?.trim()) {
      number = 0;
    }
    return ++number;
  });
}

const guard = (test: string, expression: string) => 'IFERROR(IF(' + test + ',' + expression + ',""),"")';
const positive = (ref: string) => 'AND(ISNUMBER(' + ref + '),' + ref + '>0)';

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

function launchQuarterText(raw: string | null | undefined) {
  const q = String(raw ?? '').trim().toUpperCase();
  if (!q) return '';
  return /^[1-4]$/.test(q) ? 'Q' + q : q;
}

function buildBaselineSheet(
  workbook: ReturnType<typeof createWorkbook>,
  report: Report,
  previousLabel: string,
  yoyLabel: string,
) {
  const items: { tag: 'PREV' | 'YOY'; periodName: string; detail: Detail }[] = [
    ...report.prior.map(detail => ({ tag: 'PREV' as const, periodName: previousLabel, detail })),
    ...report.yoy.map(detail => ({ tag: 'YOY' as const, periodName: yoyLabel, detail })),
  ];
  const headers = [
    '期别代码', '期别', '大类代码', '商圈', '项目名称',
    '总面积(㎡)', '净有效租金(元/㎡/月)', '空置面积(㎡)', '空置率',
    '租金计入面积', '租金加权分子', '空置计入面积', '有效空置面积',
  ];
  const rows: ExcelRow[] = items.map(({ tag, periodName, detail }) => [
    tag,
    periodName,
    detail.grade ?? '',
    detail.submarket,
    detail.name,
    detail.values.area,
    detail.values.rent,
    detail.values.vacant,
    detail.values.vacancy,
    null,
    null,
    null,
    null,
  ]);
  const sheet = addSheet(workbook, '基准期参考', [headers, ...rows], {
    headerRow: 1,
    widths: [10, 12, 10, 18, 26, 15, 18, 15, 12, 15, 18, 15, 15],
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

function buildStockSummarySheet(
  workbook: ReturnType<typeof createWorkbook>,
  report: Report,
  currentLabel: string,
  previousLabel: string,
  subtitle: string,
) {
  const summaryRows = report.stockSummary;
  const numbers = sequence(summaryRows);
  // Two-line crisp column headers with units neatly stacked on line 2
  const visibleHeaders = [
    // 基础信息 (1..10)
    '编号', '项目名称', '等级', '子市场', '行政区', '入市\n时间', '可租赁面积\n(㎡)', '业主', '物业公司', '归属负责人',
    // 上季度 (11..17)
    '报价租金\n(元/㎡/月)', '物业费\n(元/㎡/月)', '表面租金\n(元/㎡/月)', '免租期\n(月)', '净有效租金\n(元/㎡/月)', '空置面积\n(㎡)', '空置率',
    // 本季度 (18..24)
    '报价租金\n(元/㎡/月)', '物业费\n(元/㎡/月)', '表面租金\n(元/㎡/月)', '免租期\n(月)', '净有效租金\n(元/㎡/月)', '空置面积\n(㎡)', '空置率',
    // 环比与核查 (25..28)
    '租金\n变化率', '空置面积\n变化(㎡)', '空置率\n变化(pp)', '数据检查',
    // 填报与留痕 (29..33)
    '提交\n状态', '备注', '实际填写/\n修改人', '提交\n来源', '提交时间\n(北京时间)',
  ];
  const hiddenHeaders = ['大类代码', '本季租金计入面积', '本季租金加权分子', '本季空置计入面积', '本季有效空置面积'];
  const allHeaders = [...visibleHeaders, ...hiddenHeaders];

  const dataRows: ExcelRow[] = summaryRows.map((item: StockSummaryRow, idx) => {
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
    return [
      numbers[idx],
      item.name,
      item.gradeRaw,
      item.submarket,
      item.district || null,
      item.completionYear || null,
      item.totalArea,
      item.owner || null,
      item.propertyManagement || null,
      item.responsible,
      finite(p?.asking_rent),
      finite(p?.management_fee),
      finite(p?.face_rent),
      finite(p?.rent_free_period),
      prevRent,
      prevVac,
      prevRate,
      finite(c?.asking_rent),
      finite(c?.management_fee),
      finite(c?.face_rent),
      finite(c?.rent_free_period),
      currRent,
      currVac,
      currRate,
      rentChg,
      vacAreaChg,
      vacRateChg === null ? null : vacRateChg * 100,
      item.submitted ? (item.latest?.checks.join('；') || null) : '本季未提交',
      item.submitted ? '已提交' : '未提交',
      c?.notes || null,
      item.latest?.operator || null,
      item.latest ? (c?.submission_source === 'admin_override' ? '管理员修改' : '本人填报') : null,
      c ? submittedAt(c.created_at) : null,
      item.grade ?? '',
      null,
      null,
      null,
      null,
    ];
  });

  const widths = [
    7, 25, 9, 13, 10, 10, 14, 19, 19, 13,
    12, 11, 12, 9, 13, 12, 10,
    12, 11, 12, 9, 13, 12, 10,
    11, 13, 12, 34,
    10, 30, 13, 11, 24,
    10, 14, 16, 14, 14,
  ];
  const sheetFormats: Record<number, string> = {
    1: formats.integer,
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
    35: formats.integer,
    36: formats.decimal,
    37: formats.integer,
    38: formats.integer,
  };

  // Layout: Row 1 Title | Row 2 Subtitle | Row 3 Spacer | Row 4 Group Banners | Row 5 Column Headers | Row 6+ Data
  const sheet = addSheet(
    workbook,
    '全部楼宇最新汇总',
    [
      [`COLLIERS 高力国际  ｜  ${currentLabel} 北京办公楼存量最新汇总`],
      [`${subtitle}   ·   在跟存量 ${summaryRows.length} 栋（已提交 ${report.latest.length} 栋）   ·   绿色=上季对照，黄色=本季输入，浅蓝=公式算值`],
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

  const visibleCols = 33;
  const groupEndCols = new Set([10, 17, 24, 28]);
  const numericCols = new Set([7, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27]);
  const centerCols = new Set([1, 3, 6, 29, 32, 33]);
  const currInputCols = new Set([18, 19, 20, 21, 23]);
  const currCalcCols = new Set([22, 24]);

  // 1. Executive title block + clean breathing spacer
  styleTitleBlock(sheet, visibleCols, { accentColor: PALETTE.baseBanner });
  sheet.getRow(3).height = 10;

  // 2. Row 4: Vibrant, clean functional group banners
  styleGroupBanner(sheet, 4, 1, 10, '基础信息', PALETTE.baseBanner, { rightDivider: true });
  styleGroupBanner(sheet, 4, 11, 17, `上季度对照（${previousLabel}）`, PALETTE.prevBanner, { rightDivider: true });
  styleGroupBanner(sheet, 4, 18, 24, `本季度数据（${currentLabel}）`, PALETTE.currBanner, { rightDivider: true });
  styleGroupBanner(sheet, 4, 25, 28, '环比变化与核查', PALETTE.deltaBanner, { rightDivider: true });
  styleGroupBanner(sheet, 4, 29, 33, '填报与留痕', PALETTE.metaBanner);

  // 3. Row 5: Two-line column headers
  const headerRow = sheet.getRow(5);
  headerRow.height = 36;
  for (let col = 1; col <= visibleCols; col++) {
    let bg: string = PALETTE.baseHeader;
    let ink: string = PALETTE.inkPrimary;
    if (col >= 11 && col <= 17) {
      bg = PALETTE.prevHeader;
      ink = PALETTE.inkGreen;
    } else if (currInputCols.has(col)) {
      bg = PALETTE.currHeader;
      ink = PALETTE.inkAmber;
    } else if (currCalcCols.has(col)) {
      bg = PALETTE.currFormulaHeader;
      ink = PALETTE.inkNavy;
    } else if (col >= 25 && col <= 28) {
      bg = PALETTE.deltaHeader;
      ink = PALETTE.inkNavy;
    } else if (col >= 29) {
      bg = PALETTE.metaHeader;
      ink = PALETTE.inkTerracotta;
    }
    const align = centerCols.has(col) ? 'center' : numericCols.has(col) ? 'right' : 'left';
    styleColumnHeaderCell(headerRow.getCell(col), { bg, ink, align, groupEnd: groupEndCols.has(col) });
  }

  if (summaryRows.length > 0) {
    sheet.autoFilter = {
      from: { row: 5, column: 1 },
      to: { row: 5 + summaryRows.length, column: visibleCols },
    };
  }
  for (let col = 34; col <= 38; col++) sheet.getColumn(col).hidden = true;

  // 4. Populate formulas & row-locked zebra zone styling (rows 6..)
  summaryRows.forEach((item, idx) => {
    const r = idx + 6;
    const even = idx % 2 === 1;
    const lastRow = idx === summaryRows.length - 1;
    const row = sheet.getRow(r);
    const checkLen = (item.submitted ? item.latest?.checks.join('；') ?? '' : '本季未提交').length;
    row.height = checkLen > 24 ? 36 : 26;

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

    // Hidden helper columns AI..AL for Sheet 2 live SUMIFS
    const validArea = item.totalArea !== null && item.totalArea > 0 ? item.totalArea : null;
    const rentWeight = validArea !== null && currNetEffective !== null && currNetEffective > 0 ? validArea : null;
    const rentWeightedNum = rentWeight !== null && currNetEffective !== null ? rentWeight * currNetEffective : null;
    const vacWeight = validArea !== null && cVac !== null && cVac >= 0 && cVac <= validArea ? validArea : null;
    const effVac = vacWeight !== null ? cVac : null;

    writeFormulaCell(sheet.getCell(`AI${r}`), guard(`AND(${positive('G' + r)},${positive('V' + r)})`, `G${r}`), rentWeight, formats.integer);
    writeFormulaCell(sheet.getCell(`AJ${r}`), guard(`ISNUMBER(AI${r})`, `V${r}*AI${r}`), rentWeightedNum, formats.decimal);
    writeFormulaCell(sheet.getCell(`AK${r}`), guard(`AND(${positive('G' + r)},ISNUMBER(W${r}),W${r}>=0,W${r}<=G${r})`, `G${r}`), vacWeight, formats.integer);
    writeFormulaCell(sheet.getCell(`AL${r}`), guard(`ISNUMBER(AK${r})`, `W${r}`), effVac, formats.integer);

    // Apply zone-colored zebra styling + grade pills + crisp text indents
    const hasHardOrWarnCheck = item.submitted && (item.latest?.checks.length ?? 0) > 0;
    const pill = gradePillStyle(item.gradeRaw);

    for (let col = 1; col <= visibleCols; col++) {
      let fill: string = even ? PALETTE.zebra : PALETTE.white;
      let ink: string = PALETTE.inkPrimary;
      let bold = false;
      let indent = 0;

      if (col === 2) {
        bold = true;
        indent = 1;
      } else if (col === 3) {
        fill = pill.fill;
        ink = pill.ink;
        bold = pill.bold;
      } else if (col === 4 || col === 8 || col === 9 || col === 10) {
        indent = 1;
        ink = PALETTE.inkSecondary;
      } else if (col === 1 || col === 5 || col === 6) {
        ink = PALETTE.inkMuted;
        if (col === 5) indent = 1;
      } else if (col >= 11 && col <= 17) {
        const isPrevCalc = col === 15 || col === 17;
        fill = isPrevCalc
          ? (even ? PALETTE.prevCalcEven : PALETTE.prevCalcOdd)
          : (even ? PALETTE.prevEven : PALETTE.prevOdd);
        ink = PALETTE.inkGreen;
        bold = isPrevCalc;
      } else if (currInputCols.has(col)) {
        fill = even ? PALETTE.currInputEven : PALETTE.currInputOdd;
        ink = PALETTE.inkPrimary;
      } else if (currCalcCols.has(col)) {
        fill = even ? PALETTE.currFormulaEven : PALETTE.currFormulaOdd;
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
        fill = even ? PALETTE.metaEven : PALETTE.metaOdd;
        ink = col === 30 ? PALETTE.inkSecondary : PALETTE.inkMuted;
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

  configurePrintSheet(sheet);
  return sheet;
}

function buildMarketSummarySheet(
  workbook: ReturnType<typeof createWorkbook>,
  report: Report,
  currentLabel: string,
  previousLabel: string,
  yoyLabel: string,
  subtitle: string,
  summaryRowCount: number,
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
  // Rows 1..3: Title + Subtitle + Method Note
  // Row 4: Spacer
  // Rows 5..6: Executive KPI Strip (4 visual KPI cards for Beijing Overall!)
  // Row 7: Spacer
  // Row 8+: Sections
  const rows: ExcelRow[] = [
    [`COLLIERS 高力国际  ｜  ${currentLabel} 北京办公楼市场汇总`],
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
    rowIdxInSection: number;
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
        rowIdxInSection,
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

  const sheet = addSheet(workbook, '市场汇总', rows, {
    roles,
    freezeRows: 3,
    freezeColumns: 1,
    widths: [17, 11, 10, 16, 14, 12, 12, 12, 14, 11, 11, 12, 12, 12, 12],
    formats: sheetFormats,
  });

  const visibleCols = headers.length;
  const numericCols = new Set([2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15]);
  const deltaCols = new Set([7, 8, 10, 11]);
  const refCols = new Set([12, 13, 14, 15]);
  const groupEndCols = new Set([5, 11]);

  styleTitleBlock(sheet, visibleCols, { hasMethodNote: true, accentColor: PALETTE.sumSectionBg });
  sheet.getRow(4).height = 10;
  sheet.getRow(7).height = 12;

  // Executive KPI Strip (Rows 5..6) linked directly to Row 10 (北京整体)
  const cityRowNum = bindings[0].rowNum;
  styleKpiCard(sheet, 5, 6, 1, 3, `${currentLabel} 北京净有效租金（元/㎡/月）`, PALETTE.sumCoreHeader);
  writeFormulaCell(sheet.getCell('A6'), `IFERROR(IF(ISNUMBER(I${cityRowNum}),I${cityRowNum},""),"")`, report.city.current.rent, formats.decimal);

  styleKpiCard(sheet, 5, 6, 5, 7, `${currentLabel} 北京整体空置率`, PALETTE.sumTotalBg);
  writeFormulaCell(sheet.getCell('E6'), `IFERROR(IF(ISNUMBER(F${cityRowNum}),F${cityRowNum},""),"")`, report.city.current.vacancy, formats.percent);

  styleKpiCard(sheet, 5, 6, 9, 11, '本季净吸纳量（㎡）', PALETTE.currBanner);
  writeFormulaCell(sheet.getCell('I6'), `IFERROR(IF(ISNUMBER(E${cityRowNum}),E${cityRowNum},""),"")`, report.city.netAbsorption, SIGNED_INT);

  styleKpiCard(sheet, 5, 6, 13, 15, '北京当前存量面积（㎡）', PALETTE.baseBanner);
  writeFormulaCell(sheet.getCell('M6'), `IFERROR(IF(ISNUMBER(D${cityRowNum}),D${cityRowNum},""),"")`, report.city.stockArea, formats.integer);

  for (const spacerCol of [4, 8, 12]) {
    for (const r of [5, 6]) {
      const c = sheet.getCell(r, spacerCol);
      c.fill = solidFill(PALETTE.white);
      c.border = {};
    }
  }

  for (const r of sectionHeaderRows) styleSectionBar(sheet, r, visibleCols, PALETTE.sumSectionBg, PALETTE.sumSectionSoftBg);

  // Sum_A signature 3-color headers: Rich Steel Blue + Crisp Warm Gold + Fresh Sky Ice
  for (const r of tableHeaderRows) {
    const hdr = sheet.getRow(r);
    hdr.height = 34;
    for (let col = 1; col <= visibleCols; col++) {
      let bg: string = PALETTE.sumCoreHeader;
      let ink: string = PALETTE.inkWhite;
      if (deltaCols.has(col)) {
        bg = PALETTE.sumDeltaHeader;
        ink = PALETTE.inkAmber;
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

  const s1Name = '全部楼宇最新汇总';
  const refName = '基准期参考';
  const s1Start = 6;
  const s1End = 5 + summaryRowCount;
  const refEnd = 1 + baselineRowCount;

  for (const { rowNum: r, rowIdxInSection, isLastInSection, gradeKey, submarket, marketRow } of bindings) {
    const s1Criteria: [string, string][] = [];
    if (gradeKey) s1Criteria.push(['AH', quoteLiteral(gradeKey)]);
    if (submarket) s1Criteria.push(['D', quoteLiteral(submarket)]);

    if (summaryRowCount > 0) {
      const stockSum = sumifsExpr(s1Name, 'G', s1Start, s1End, s1Criteria);
      writeFormulaCell(sheet.getCell(`D${r}`), guard(`${stockSum}>0`, stockSum), marketRow.stockArea, formats.integer);

      const chgCount = countNumericExpr(s1Name, 'Z', s1Start, s1End, s1Criteria);
      const chgSum = sumifsExpr(s1Name, 'Z', s1Start, s1End, s1Criteria);
      writeFormulaCell(sheet.getCell(`E${r}`), guard(`${chgCount}>0`, `-(${chgSum})`), marketRow.netAbsorption, SIGNED_INT);

      const effVacSum = sumifsExpr(s1Name, 'AL', s1Start, s1End, s1Criteria);
      const vacWeightSum = sumifsExpr(s1Name, 'AK', s1Start, s1End, s1Criteria);
      writeFormulaCell(sheet.getCell(`F${r}`), safeDivideFormula(effVacSum, vacWeightSum), marketRow.current.vacancy, formats.percent);

      const rentNumSum = sumifsExpr(s1Name, 'AJ', s1Start, s1End, s1Criteria);
      const rentWeightSum = sumifsExpr(s1Name, 'AI', s1Start, s1End, s1Criteria);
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
      const even = rowIdxInSection % 2 === 0;
      const row = sheet.getRow(r);
      row.height = 25;
      for (let col = 1; col <= visibleCols; col++) {
        let fill: string = even ? PALETTE.zebra : PALETTE.white;
        let ink: string = PALETTE.inkPrimary;
        let bold = false;
        if (col === 1) {
          bold = true;
        } else if (col === 6 || col === 9) {
          fill = even ? PALETTE.currFormulaEven : PALETTE.currFormulaOdd;
          ink = PALETTE.inkNavy;
          bold = true;
        } else if (deltaCols.has(col)) {
          fill = even ? PALETTE.sumDeltaEven : PALETTE.sumDeltaOdd;
          const val = deltaMap.get(col) ?? null;
          ink = deltaInk(val);
          bold = val !== null && Math.abs(val) > 1e-9;
        } else if (refCols.has(col)) {
          fill = even ? PALETTE.sumRefEven : PALETTE.sumRefOdd;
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
  const numbers = sequence(supplyRows);
  const summaryGroups = [null, ...gradeGroups] as const;

  const detailHeaders = [
    // 基础规划信息 (1..11)
    '序号', '项目名称', '等级', '子市场', '行政区', '预计入市\n年份', '预计入市\n时间', '体量\n(㎡)', '业主', '物业公司', '归属负责人',
    // 本季填报 (12..21)
    '报价租金\n(元/㎡/月)', '物业费\n(元/㎡/月)', '表面租金\n(元/㎡/月)', '免租期\n(月)', '净有效租金\n(元/㎡/月)', '空置面积\n(㎡)', '提交\n状态', '备注', '实际\n修改人', '提交时间\n(北京时间)',
    // 隐藏辅助列 (22..26)
    '大类代码', '报价计入面积', '报价加权分子', '租金计入面积', '租金加权分子',
  ];

  const detailData: ExcelRow[] = supplyRows.map((p, i) => {
    const s = p.submission;
    const grade = baselineGrade(p.grade);
    const lq = launchQuarterText(p.launch_quarter);
    const launchYearNum = finite(p.launch_year);
    const launchText = [p.launch_year, lq].filter(Boolean).join(' ');
    const area = finite(s?.total_area) ?? finite(p.total_area);
    return [
      numbers[i],
      p.name,
      rawGradeLabel(p.grade),
      p.submarket?.trim() || '未分类',
      p.district?.trim() || null,
      launchYearNum ?? (p.launch_year ? String(p.launch_year) : null),
      launchText || null,
      area,
      s?.owner || p.owner || null,
      s?.property_management || p.property_management || null,
      p.responsible,
      finite(s?.asking_rent),
      finite(s?.management_fee),
      finite(s?.face_rent),
      finite(s?.rent_free_period),
      finite(s?.net_effective_rent),
      finite(s?.vacant_area),
      s ? '已提交' : '未提交',
      s?.notes || p.notes || null,
      s ? (s.actual_operator_name || s.user_name || null) : null,
      s ? submittedAt(s.created_at) : null,
      grade ?? '',
      null,
      null,
      null,
      null,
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
    [`COLLIERS 高力国际  ｜  ${currentLabel} 北京办公楼未来供应汇总与明细`],
    [`面积：㎡   ·   租金：元/㎡/月   ·   ${subtitle}`],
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

  const sheet = addSheet(workbook, '未来供应', sheetRows, {
    roles,
    headerRow: 12,
    freezeRows: 12,
    freezeColumns: 2,
    widths: [
      7, 25, 10, 14, 13, 13, 13, 14, 19, 19, 13,
      12, 11, 12, 9, 13, 12, 10, 28, 13, 24,
      10, 14, 16, 14, 16,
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
      23: formats.integer,
      24: formats.decimal,
      25: formats.integer,
      26: formats.decimal,
    },
  });

  const visibleCols = 21;
  styleTitleBlock(sheet, visibleCols, { accentColor: PALETTE.futureBanner });
  sheet.getRow(3).height = 10;
  sheet.getRow(10).height = 14;

  // Top summary block (A:B merged for label, C..G for metrics so nothing ever clips)
  styleSectionBar(sheet, 4, 7, PALETTE.futureBanner, PALETTE.futureSectionSoftBg);
  sheet.mergeCells(5, 1, 5, 2);
  const sumHdr = sheet.getRow(5);
  sumHdr.height = 34;
  for (let col = 1; col <= 7; col++) {
    styleColumnHeaderCell(sumHdr.getCell(col), {
      bg: col === 5 || col === 6 ? PALETTE.sumDeltaHeader : PALETTE.futureHeader,
      ink: col === 5 || col === 6 ? PALETTE.inkAmber : PALETTE.inkTeal,
      align: col <= 2 ? 'left' : 'right',
    });
  }

  // Detail dual-row header
  const detailNumeric = new Set([8, 12, 13, 14, 15, 16, 17]);
  const detailCenter = new Set([1, 3, 6, 7, 18, 21]);
  const detailInput = new Set([12, 13, 14, 15, 17]);
  const detailGroupEnd = new Set([11, 17]);

  styleGroupBanner(sheet, 11, 1, 11, '基础规划信息', PALETTE.futureBanner, { rightDivider: true });
  styleGroupBanner(sheet, 11, 12, 17, `本季预租指标（${currentLabel}）`, PALETTE.currBanner, { rightDivider: true });
  styleGroupBanner(sheet, 11, 18, 21, '状态与留痕', PALETTE.metaBanner);

  const detHdr = sheet.getRow(12);
  detHdr.height = 36;
  for (let col = 1; col <= visibleCols; col++) {
    let bg: string = PALETTE.futureHeader;
    let ink: string = PALETTE.inkTeal;
    if (detailInput.has(col)) {
      bg = PALETTE.currHeader;
      ink = PALETTE.inkAmber;
    } else if (col === 16) {
      bg = PALETTE.currFormulaHeader;
      ink = PALETTE.inkNavy;
    } else if (col >= 18) {
      bg = PALETTE.metaHeader;
      ink = PALETTE.inkTerracotta;
    }
    const align = detailCenter.has(col) ? 'center' : detailNumeric.has(col) ? 'right' : 'left';
    styleColumnHeaderCell(detHdr.getCell(col), { bg, ink, align, groupEnd: detailGroupEnd.has(col) });
  }

  for (let col = 22; col <= 26; col++) sheet.getColumn(col).hidden = true;
  if (supplyRows.length > 0) {
    sheet.autoFilter = {
      from: { row: 12, column: 1 },
      to: { row: 12 + supplyRows.length, column: visibleCols },
    };
  }

  // Detail row formulas & styling (rows 13..)
  supplyRows.forEach((p, idx) => {
    const r = idx + 13;
    const even = idx % 2 === 1;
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

    const askArea = validArea !== null && ask !== null && ask > 0 ? validArea : null;
    const askNum = askArea !== null && ask !== null ? askArea * ask : null;
    const netArea = validArea !== null && netVal !== null && netVal > 0 ? validArea : null;
    const netNum = netArea !== null && netVal !== null ? netArea * netVal : null;

    writeFormulaCell(sheet.getCell(`W${r}`), guard(`AND(${positive('H' + r)},${positive('L' + r)})`, `H${r}`), askArea, formats.integer);
    writeFormulaCell(sheet.getCell(`X${r}`), guard(`ISNUMBER(W${r})`, `L${r}*W${r}`), askNum, formats.decimal);
    writeFormulaCell(sheet.getCell(`Y${r}`), guard(`AND(${positive('H' + r)},${positive('P' + r)})`, `H${r}`), netArea, formats.integer);
    writeFormulaCell(sheet.getCell(`Z${r}`), guard(`ISNUMBER(Y${r})`, `P${r}*Y${r}`), netNum, formats.decimal);

    const pill = gradePillStyle(rawGradeLabel(p.grade));
    for (let col = 1; col <= visibleCols; col++) {
      let fill: string = even ? PALETTE.futureEven : PALETTE.futureOdd;
      let ink: string = PALETTE.inkPrimary;
      let bold = false;
      let indent = 0;

      if (col === 2) {
        bold = true;
        indent = 1;
      } else if (col === 3) {
        fill = pill.fill;
        ink = pill.ink;
        bold = pill.bold;
      } else if (col === 4 || col === 5 || col === 9 || col === 10 || col === 11) {
        indent = 1;
        ink = col === 5 ? PALETTE.inkMuted : PALETTE.inkSecondary;
      } else if (col === 1 || col === 6 || col === 7) {
        ink = PALETTE.inkMuted;
      } else if (detailInput.has(col)) {
        fill = even ? PALETTE.currInputEven : PALETTE.currInputOdd;
      } else if (col === 16) {
        fill = even ? PALETTE.currFormulaEven : PALETTE.currFormulaOdd;
        ink = PALETTE.inkNavy;
        bold = true;
      } else if (col === 18) {
        bold = true;
        fill = s ? PALETTE.statusDoneFill : PALETTE.statusPendingFill;
        ink = s ? PALETTE.statusDoneInk : PALETTE.statusPendingInk;
      } else if (col >= 19) {
        fill = even ? PALETTE.metaEven : PALETTE.metaOdd;
        ink = col === 19 ? PALETTE.inkSecondary : PALETTE.inkMuted;
        if (col !== 21) indent = 1;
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
      const crit: [string, string][] = g ? [['V', quoteLiteral(g)]] : [];
      const nameRng = `'未来供应'!$B$13:$B$${detailEnd}`;
      const gradeRng = `'未来供应'!$V$13:$V$${detailEnd}`;
      const statusRng = `'未来供应'!$R$13:$R$${detailEnd}`;
      const countExpr = g ? `COUNTIF(${gradeRng},${quoteLiteral(g)})` : `COUNTA(${nameRng})`;
      const submittedExpr = g
        ? `COUNTIFS(${gradeRng},${quoteLiteral(g)},${statusRng},"已提交")`
        : `COUNTIF(${statusRng},"已提交")`;
      writeFormulaCell(sheet.getCell(`C${r}`), `IFERROR(${countExpr},0)`, finite(cached[2]) ?? 0, formats.integer);
      writeFormulaCell(sheet.getCell(`G${r}`), `IFERROR(${submittedExpr},0)`, finite(cached[6]) ?? 0, formats.integer);
      const areaSumExpr = sumifsExpr('未来供应', 'H', 13, detailEnd, crit);
      writeFormulaCell(sheet.getCell(`D${r}`), guard(`${areaSumExpr}>0`, areaSumExpr), finite(cached[3]), formats.integer);
      writeFormulaCell(
        sheet.getCell(`E${r}`),
        safeDivideFormula(sumifsExpr('未来供应', 'X', 13, detailEnd, crit), sumifsExpr('未来供应', 'W', 13, detailEnd, crit)),
        finite(cached[4]),
        formats.decimal,
      );
      writeFormulaCell(
        sheet.getCell(`F${r}`),
        safeDivideFormula(sumifsExpr('未来供应', 'Z', 13, detailEnd, crit), sumifsExpr('未来供应', 'Y', 13, detailEnd, crit)),
        finite(cached[5]),
        formats.decimal,
      );
    }

    if (idx === 0) {
      styleGreenTotalRow(sheet, r, 7, { numericCols: new Set([3, 4, 5, 6, 7]) });
    } else {
      const even = idx % 2 === 0;
      const lastSummary = idx === summaryGroups.length - 1;
      sheet.getRow(r).height = 25;
      for (let col = 1; col <= 7; col++) {
        styleGridCell(sheet.getCell(r, col), {
          fill: col === 6 ? (even ? PALETTE.currFormulaEven : PALETTE.currFormulaOdd) : (even ? PALETTE.futureEven : PALETTE.futureOdd),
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
    '原始提交记录',
    [
      [`COLLIERS 高力国际  ｜  ${currentLabel} 全部原始提交记录（存量 + 未来供应）`],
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
      widths: [11, 25, 9, 13, 13, 12, 11, 12, 9, 13, 12, 10, 13, 13, 11, 24, 19, 19, 30],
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

  styleTitleBlock(sheet, visibleCols, { accentColor: PALETTE.baseBanner });
  sheet.getRow(3).height = 10;

  // Dual-row functional header matching Sheet 1 & Sheet 3
  styleGroupBanner(sheet, 4, 1, 4, '项目基础', PALETTE.baseBanner, { rightDivider: true });
  styleGroupBanner(sheet, 4, 5, 12, `填报指标（${currentLabel}）`, PALETTE.currBanner, { rightDivider: true });
  styleGroupBanner(sheet, 4, 13, 19, '填报留痕与业主物业', PALETTE.metaBanner);

  const hdr = sheet.getRow(5);
  hdr.height = 34;
  for (let col = 1; col <= visibleCols; col++) {
    let bg: string = PALETTE.baseHeader;
    let ink: string = PALETTE.inkPrimary;
    if (col >= 5 && col <= 12) {
      bg = col === 10 || col === 12 ? PALETTE.currFormulaHeader : PALETTE.currHeader;
      ink = col === 10 || col === 12 ? PALETTE.inkNavy : PALETTE.inkAmber;
    } else if (col >= 13) {
      bg = PALETTE.metaHeader;
      ink = PALETTE.inkTerracotta;
    }
    const align = centerCols.has(col) ? 'center' : numericCols.has(col) ? 'right' : 'left';
    styleColumnHeaderCell(hdr.getCell(col), { bg, ink, align, groupEnd: groupEndCols.has(col) });
  }

  allRows.forEach((rawRow, idx) => {
    const r = idx + 6;
    const even = idx % 2 === 1;
    const lastRow = idx === allRows.length - 1;
    const row = sheet.getRow(r);
    row.height = 25;
    const isFuture = rawRow[0] === '未来供应';
    const pill = gradePillStyle(String(rawRow[2] ?? ''));
    for (let col = 1; col <= visibleCols; col++) {
      let fill: string = even ? PALETTE.zebra : PALETTE.white;
      let ink: string = PALETTE.inkPrimary;
      let bold = false;
      let indent = 0;

      if (col === 1) {
        bold = true;
        fill = isFuture ? PALETTE.futureHeader : PALETTE.baseHeader;
        ink = isFuture ? PALETTE.inkTeal : PALETTE.inkPrimary;
      } else if (col === 2) {
        bold = true;
        indent = 1;
      } else if (col === 3) {
        fill = pill.fill;
        ink = pill.ink;
        bold = pill.bold;
      } else if (col === 4) {
        indent = 1;
        ink = PALETTE.inkSecondary;
      } else if (col >= 5 && col <= 12 && col !== 10 && col !== 12) {
        fill = even ? PALETTE.currInputEven : PALETTE.currInputOdd;
      } else if (col === 10 || col === 12) {
        fill = even ? PALETTE.currFormulaEven : PALETTE.currFormulaOdd;
        ink = PALETTE.inkNavy;
        bold = true;
      } else if (col >= 13) {
        fill = even ? PALETTE.metaEven : PALETTE.metaOdd;
        ink = col === 15 || col === 16 ? PALETTE.inkMuted : PALETTE.inkSecondary;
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

  buildStockSummarySheet(workbook, report, currentLabel, previousLabel, subtitle);
  const baseline = { rowCount: report.prior.length + report.yoy.length };
  buildMarketSummarySheet(workbook, report, currentLabel, previousLabel, yoyLabel, subtitle, report.stockSummary.length, baseline.rowCount);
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
