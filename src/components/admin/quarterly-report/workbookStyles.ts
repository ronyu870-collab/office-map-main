import type { Cell, Worksheet } from '@/src/lib/excel';

export const FONT_FAMILY = 'Microsoft YaHei';

/**
 * Refined multi-color functional design system evolved from the team's working template:
 * - Richer, cleaner jewel/editorial chroma (vivid yet comfortable for long Excel sessions)
 * - Row-locked alternating zebra bands INSIDE every functional color zone so eyes never drift across 33 columns
 * - Tasteful grade pills, executive KPI cards on Market Summary, two-line unit headers, generous row heights & text indents
 */
export const PALETTE = {
  // Typography ink
  inkPrimary: 'FF142132',
  inkSecondary: 'FF334155',
  inkMuted: 'FF5A677A',
  inkWhite: 'FFFFFFFF',
  inkNavy: 'FF0F3560',
  inkGreen: 'FF115431',
  inkAmber: 'FF6B4100',
  inkTerracotta: 'FF6B2B0E',
  inkTeal: 'FF0B4E69',
  inkPurple: 'FF4B3278',

  // Semantic deltas & statuses
  inkPositive: 'FFC0232C',
  inkNegative: 'FF145DA0',
  statusDoneInk: 'FF116036',
  statusDoneFill: 'FFD4F1DF',
  statusPendingInk: 'FF8C4F00',
  statusPendingFill: 'FFFDE5B4',
  alertInk: 'FFA81822',
  alertFill: 'FFFCE4E6',

  // Grade pill tints
  gradePFill: 'FFDDE7FA',
  gradePInk: 'FF163A70',
  gradeAFill: 'FFE7F2FE',
  gradeAInk: 'FF175599',
  gradeBFill: 'FFE1F4EC',
  gradeBInk: 'FF136146',
  gradeBPFill: 'FFECE6FA',
  gradeBPInk: 'FF4B3278',

  // Title & surfaces
  white: 'FFFFFFFF',
  titleBg: 'FFF3F6FA',
  subBg: 'FFF8FAFC',
  zebra: 'FFF4F7FB',

  // Sheet 1: Functional Zones (2-step zebra inside each zone)
  baseBanner: 'FF1E3A5F',
  baseHeader: 'FFDCE7F3',

  prevBanner: 'FF1E824C', // Rich crisp emerald-jade (evolved from #92D050)
  prevHeader: 'FFC8E9D5',
  prevOdd: 'FFECF8F0',
  prevEven: 'FFE0F3E7',
  prevCalcOdd: 'FFDDF2E5',
  prevCalcEven: 'FFD0ECDC',

  currBanner: 'FFD98A00', // Rich golden honey amber (evolved from #FFFF00)
  currHeader: 'FFFDE18E',
  currInputOdd: 'FFFFF7D4',
  currInputEven: 'FFFEF0BC',
  currFormulaHeader: 'FFCBE0FA',
  currFormulaOdd: 'FFE6F0FD',
  currFormulaEven: 'FFD9E8FB',

  deltaBanner: 'FF1D5B9B', // Clean royal sapphire
  deltaHeader: 'FFD0E3F7',

  metaBanner: 'FFC25B28', // Clean warm coral-terracotta (evolved from #B25E25)
  metaHeader: 'FFF7D6C3',
  metaOdd: 'FFFEF5EE',
  metaEven: 'FFFBEBE0',

  // Sheet 2: Market Summary (evolved from Sum_A)
  sumSectionBg: 'FF16365C',
  sumSectionSoftBg: 'FFEAF1FA',
  sumCoreHeader: 'FF235FA4', // Rich Colliers steel blue (evolved from #4472C4)
  sumDeltaHeader: 'FFF9D36B', // Crisp warm gold (evolved from #FFE699)
  sumDeltaOdd: 'FFFFFCF0',
  sumDeltaEven: 'FFFEF6DC',
  sumRefHeader: 'FFCFE2FA', // Fresh sky ice (evolved from #DAE3F3)
  sumRefOdd: 'FFEDF4FD',
  sumRefEven: 'FFE2EEFB',
  sumTotalBg: 'FF1E7A48', // Rich emerald green total (evolved from #548235)
  sumTotalBorder: 'FF359460',

  // KPI Card surfaces (Sheet 2 executive strip)
  kpiCardBg: 'FFF5F8FC',
  kpiCardBorder: 'FFBCCCE0',

  // Sheet 3: Future Supply (evolved from future supply #00B0F0)
  futureBanner: 'FF0E7AA3',
  futureSectionSoftBg: 'FFE3F4FA',
  futureHeader: 'FFC8E8F4',
  futureOdd: 'FFF3FAFD',
  futureEven: 'FFE7F5FA',

  // Borders
  borderCell: 'FFD2DCE8',
  borderGroup: 'FF8EA2BA',
  borderDark: 'FF1E3A5F',
} as const;

export const SIZES = {
  title: 15,
  kpiValue: 16,
  banner: 11,
  header: 10,
  body: 10,
  note: 9,
} as const;

export function solidFill(argb: string) {
  return { type: 'pattern' as const, pattern: 'solid' as const, fgColor: { argb } };
}

export function fontSpec(options: { size?: number; bold?: boolean; color?: string } = {}) {
  return {
    name: FONT_FAMILY,
    size: options.size ?? SIZES.body,
    bold: options.bold ?? false,
    color: { argb: options.color ?? PALETTE.inkPrimary },
  };
}

export function enableGridLines(sheet: Worksheet) {
  if (sheet.views && sheet.views.length > 0) {
    sheet.views = sheet.views.map(v => ({ ...v, showGridLines: true }));
  }
}

export function gradePillStyle(gradeLabel: string): { fill: string; ink: string; bold: boolean } {
  if (gradeLabel.includes('超甲')) return { fill: PALETTE.gradePFill, ink: PALETTE.gradePInk, bold: true };
  if (gradeLabel.includes('甲')) return { fill: PALETTE.gradeAFill, ink: PALETTE.gradeAInk, bold: true };
  if (gradeLabel.includes('乙')) return { fill: PALETTE.gradeBFill, ink: PALETTE.gradeBInk, bold: false };
  if (gradeLabel.includes('产业园')) return { fill: PALETTE.gradeBPFill, ink: PALETTE.gradeBPInk, bold: false };
  return { fill: PALETTE.white, ink: PALETTE.inkMuted, bold: false };
}

export function styleTitleBlock(
  sheet: Worksheet,
  visibleCols: number,
  options: { hasMethodNote?: boolean; accentColor?: string } = {},
) {
  sheet.mergeCells(1, 1, 1, visibleCols);
  sheet.mergeCells(2, 1, 2, visibleCols);
  if (options.hasMethodNote) sheet.mergeCells(3, 1, 3, visibleCols);
  const accent = options.accentColor ?? PALETTE.sumSectionBg;

  const titleRow = sheet.getRow(1);
  titleRow.height = 38;
  for (let c = 1; c <= visibleCols; c++) {
    const cell = titleRow.getCell(c);
    cell.fill = solidFill(PALETTE.titleBg);
    cell.font = fontSpec({ size: SIZES.title, bold: true, color: accent });
    cell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
    cell.border = {
      top: { style: 'medium', color: { argb: accent } },
      bottom: { style: 'medium', color: { argb: accent } },
    };
  }

  const subRow = sheet.getRow(2);
  subRow.height = 24;
  for (let c = 1; c <= visibleCols; c++) {
    const cell = subRow.getCell(c);
    cell.fill = solidFill(PALETTE.subBg);
    cell.font = fontSpec({ size: SIZES.note, color: PALETTE.inkMuted });
    cell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
    cell.border = {
      bottom: { style: 'thin', color: { argb: PALETTE.borderCell } },
    };
  }

  if (options.hasMethodNote) {
    const noteRow = sheet.getRow(3);
    noteRow.height = 26;
    for (let c = 1; c <= visibleCols; c++) {
      const cell = noteRow.getCell(c);
      cell.fill = solidFill(PALETTE.white);
      cell.font = fontSpec({ size: SIZES.note, color: PALETTE.inkMuted });
      cell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1, wrapText: true };
      cell.border = {};
    }
  }
}

export function styleGroupBanner(
  sheet: Worksheet,
  rowNumber: number,
  startCol: number,
  endCol: number,
  label: string,
  bgArgb: string,
  options: { ink?: string; rightDivider?: boolean } = {},
) {
  sheet.mergeCells(rowNumber, startCol, rowNumber, endCol);
  sheet.getRow(rowNumber).height = 28;
  for (let c = startCol; c <= endCol; c++) {
    const cell = sheet.getCell(rowNumber, c);
    cell.fill = solidFill(bgArgb);
    cell.font = fontSpec({ size: SIZES.banner, bold: true, color: options.ink ?? PALETTE.inkWhite });
    cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    cell.border = {
      top: { style: 'thin', color: { argb: bgArgb } },
      bottom: { style: 'thin', color: { argb: PALETTE.white } },
      ...(c === endCol && options.rightDivider
        ? { right: { style: 'medium', color: { argb: PALETTE.white } } }
        : {}),
    };
  }
  sheet.getCell(rowNumber, startCol).value = label;
}

export function styleColumnHeaderCell(
  cell: Cell,
  options: {
    bg: string;
    ink: string;
    align?: 'left' | 'center' | 'right';
    groupEnd?: boolean;
  },
) {
  cell.fill = solidFill(options.bg);
  cell.font = fontSpec({ size: SIZES.header, bold: true, color: options.ink });
  cell.alignment = {
    vertical: 'middle',
    horizontal: options.align ?? 'center',
    wrapText: true,
    ...(options.align === 'left' ? { indent: 1 } : {}),
  };
  cell.border = {
    top: { style: 'thin', color: { argb: PALETTE.borderCell } },
    bottom: { style: 'medium', color: { argb: PALETTE.borderDark } },
    left: { style: 'thin', color: { argb: PALETTE.borderCell } },
    right: {
      style: options.groupEnd ? 'medium' : 'thin',
      color: { argb: options.groupEnd ? PALETTE.borderGroup : PALETTE.borderCell },
    },
  };
}

export function styleSectionBar(
  sheet: Worksheet,
  rowNumber: number,
  visibleCols: number,
  accentArgb: string = PALETTE.sumSectionBg,
  softBgArgb: string = PALETTE.sumSectionSoftBg,
) {
  sheet.mergeCells(rowNumber, 1, rowNumber, visibleCols);
  const row = sheet.getRow(rowNumber);
  row.height = 28;
  for (let c = 1; c <= visibleCols; c++) {
    const cell = row.getCell(c);
    cell.fill = solidFill(softBgArgb);
    cell.font = fontSpec({ size: SIZES.banner, bold: true, color: accentArgb });
    cell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
    cell.border = {
      top: { style: 'thin', color: { argb: PALETTE.borderCell } },
      bottom: { style: 'medium', color: { argb: accentArgb } },
      ...(c === 1 ? { left: { style: 'thick', color: { argb: accentArgb } } } : {}),
      ...(c === visibleCols ? { right: { style: 'thin', color: { argb: PALETTE.borderCell } } } : {}),
    };
  }
}

export function styleGridCell(
  cell: Cell,
  options: {
    fill: string;
    ink?: string;
    bold?: boolean;
    align?: 'left' | 'center' | 'right';
    indent?: number;
    groupEnd?: boolean;
    lastRow?: boolean;
    wrap?: boolean;
  },
) {
  cell.fill = solidFill(options.fill);
  cell.font = fontSpec({
    size: SIZES.body,
    bold: options.bold ?? false,
    color: options.ink ?? PALETTE.inkPrimary,
  });
  cell.alignment = {
    vertical: 'middle',
    horizontal: options.align ?? 'left',
    wrapText: options.wrap ?? false,
    ...(options.indent ? { indent: options.indent } : {}),
  };
  cell.border = {
    bottom: {
      style: options.lastRow ? 'medium' : 'thin',
      color: { argb: options.lastRow ? PALETTE.borderDark : PALETTE.borderCell },
    },
    left: { style: 'thin', color: { argb: PALETTE.borderCell } },
    right: {
      style: options.groupEnd ? 'medium' : 'thin',
      color: { argb: options.groupEnd ? PALETTE.borderGroup : PALETTE.borderCell },
    },
  };
}

export function styleGreenTotalRow(
  sheet: Worksheet,
  rowNumber: number,
  visibleCols: number,
  options: {
    numericCols?: ReadonlySet<number>;
    refCols?: ReadonlySet<number>;
    groupEndCols?: ReadonlySet<number>;
  } = {},
) {
  const row = sheet.getRow(rowNumber);
  row.height = 27;
  for (let c = 1; c <= visibleCols; c++) {
    const cell = row.getCell(c);
    const isRef = options.refCols?.has(c);
    cell.fill = solidFill(isRef ? PALETTE.sumRefHeader : PALETTE.sumTotalBg);
    cell.font = fontSpec({
      size: SIZES.banner,
      bold: true,
      color: isRef ? PALETTE.inkNavy : PALETTE.inkWhite,
    });
    cell.alignment = {
      vertical: 'middle',
      horizontal: options.numericCols?.has(c) ? 'right' : 'left',
      ...(c === 1 ? { indent: 1 } : {}),
      wrapText: false,
    };
    cell.border = {
      top: { style: 'thin', color: { argb: PALETTE.sumTotalBg } },
      bottom: { style: 'medium', color: { argb: PALETTE.borderDark } },
      left: { style: 'thin', color: { argb: isRef ? PALETTE.borderCell : PALETTE.sumTotalBorder } },
      right: {
        style: options.groupEndCols?.has(c) ? 'medium' : 'thin',
        color: { argb: options.groupEndCols?.has(c) ? PALETTE.borderGroup : (isRef ? PALETTE.borderCell : PALETTE.sumTotalBorder) },
      },
    };
  }
}

export function styleKpiCard(
  sheet: Worksheet,
  labelRow: number,
  valueRow: number,
  startCol: number,
  endCol: number,
  label: string,
  accentArgb: string,
) {
  sheet.mergeCells(labelRow, startCol, labelRow, endCol);
  sheet.mergeCells(valueRow, startCol, valueRow, endCol);
  sheet.getRow(labelRow).height = 22;
  sheet.getRow(valueRow).height = 34;

  for (let c = startCol; c <= endCol; c++) {
    const topCell = sheet.getCell(labelRow, c);
    topCell.fill = solidFill(PALETTE.kpiCardBg);
    topCell.font = fontSpec({ size: SIZES.note, bold: true, color: PALETTE.inkMuted });
    topCell.alignment = { vertical: 'bottom', horizontal: 'left', indent: 1 };
    topCell.border = {
      top: { style: 'medium', color: { argb: accentArgb } },
      ...(c === startCol ? { left: { style: 'thin', color: { argb: PALETTE.kpiCardBorder } } } : {}),
      ...(c === endCol ? { right: { style: 'thin', color: { argb: PALETTE.kpiCardBorder } } } : {}),
    };

    const valCell = sheet.getCell(valueRow, c);
    valCell.fill = solidFill(PALETTE.kpiCardBg);
    valCell.font = fontSpec({ size: SIZES.kpiValue, bold: true, color: accentArgb });
    valCell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
    valCell.border = {
      bottom: { style: 'thin', color: { argb: PALETTE.kpiCardBorder } },
      ...(c === startCol ? { left: { style: 'thin', color: { argb: PALETTE.kpiCardBorder } } } : {}),
      ...(c === endCol ? { right: { style: 'thin', color: { argb: PALETTE.kpiCardBorder } } } : {}),
    };
  }
  sheet.getCell(labelRow, startCol).value = label;
}

export function deltaInk(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value) || Math.abs(value) < 1e-9) {
    return PALETTE.inkMuted;
  }
  return value > 0 ? PALETTE.inkPositive : PALETTE.inkNegative;
}

export function configurePrintSheet(sheet: Worksheet) {
  enableGridLines(sheet);
  sheet.pageSetup = {
    orientation: 'landscape',
    fitToPage: true,
    fitToWidth: 1,
    fitToHeight: 0,
    paperSize: 9,
    margins: { left: 0.4, right: 0.4, top: 0.5, bottom: 0.5, header: 0.25, footer: 0.25 },
  };
}
