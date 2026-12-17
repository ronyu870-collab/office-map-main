import type { Cell, Worksheet } from '@/src/lib/excel';

export const FONT_FAMILY = 'Microsoft YaHei';

/**
 * Institutional research spreadsheet palette:
 * Soft paper neutrals, high-contrast charcoal ink, restrained single navy accent,
 * and muted semantic indicators (all >= 4.5:1 contrast).
 */
export const PALETTE = {
  // Ink hierarchy
  inkPrimary: 'FF111827',
  inkSecondary: 'FF334155',
  inkMuted: 'FF5A6577',
  inkHistorical: 'FF64748B',
  inkAccent: 'FF1B365D',
  inkPositive: 'FFB4232C',
  inkNegative: 'FF1B4D7E',

  // Status & diagnostic ink / tints
  statusDoneInk: 'FF166534',
  statusDoneFill: 'FFEFF8F3',
  statusPendingInk: 'FF8A5300',
  statusPendingFill: 'FFFEF7EC',
  alertInk: 'FF9F1D26',
  alertFill: 'FFFDF2F2',

  // Surfaces
  white: 'FFFFFFFF',
  zebra: 'FFFAFBFD',
  histOdd: 'FFF8F9FB',
  histEven: 'FFF3F5F8',
  kpiOdd: 'FFF3F7FC',
  kpiEven: 'FFECF3FA',
  headerBg: 'FFF8FAFC',
  sectionBg: 'FFF4F6F9',
  totalBg: 'FFEDF2F7',

  // Group header tints (unified cool-neutral family, differentiated by crisp top accent)
  groupBaseBg: 'FFF1F4F8',
  groupBaseTop: 'FF64748B',
  groupPrevBg: 'FFF4F5F7',
  groupPrevTop: 'FF94A3B8',
  groupCurrBg: 'FFEDF3FA',
  groupCurrTop: 'FF1B365D',
  groupDeltaBg: 'FFF6F5F1',
  groupDeltaTop: 'FF8C7A5B',
  groupMetaBg: 'FFF4F5F7',
  groupMetaTop: 'FF94A3B8',

  // Borders
  borderLight: 'FFE6EBF2',
  borderGroup: 'FFCBD5E1',
  borderHeader: 'FF94A3B8',
  borderAccent: 'FF1B365D',
} as const;

export const SIZES = {
  title: 14,
  section: 10.5,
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

export function styleTitleBlock(
  sheet: Worksheet,
  visibleCols: number,
  options: { hasMethodNote?: boolean } = {},
) {
  sheet.mergeCells(1, 1, 1, visibleCols);
  sheet.mergeCells(2, 1, 2, visibleCols);
  if (options.hasMethodNote) sheet.mergeCells(3, 1, 3, visibleCols);

  const titleRow = sheet.getRow(1);
  titleRow.height = 34;
  for (let c = 1; c <= visibleCols; c++) {
    const cell = titleRow.getCell(c);
    cell.fill = solidFill(PALETTE.white);
    cell.font = fontSpec({ size: SIZES.title, bold: true, color: PALETTE.inkPrimary });
    cell.alignment = { vertical: 'middle', horizontal: 'left', indent: 0 };
    cell.border = {
      bottom: { style: 'medium', color: { argb: PALETTE.borderAccent } },
    };
  }

  const subRow = sheet.getRow(2);
  subRow.height = 24;
  for (let c = 1; c <= visibleCols; c++) {
    const cell = subRow.getCell(c);
    cell.fill = solidFill(PALETTE.white);
    cell.font = fontSpec({ size: SIZES.note, color: PALETTE.inkMuted });
    cell.alignment = { vertical: 'top', horizontal: 'left' };
    cell.border = {};
  }

  if (options.hasMethodNote) {
    const noteRow = sheet.getRow(3);
    noteRow.height = 22;
    for (let c = 1; c <= visibleCols; c++) {
      const cell = noteRow.getCell(c);
      cell.fill = solidFill(PALETTE.white);
      cell.font = fontSpec({ size: SIZES.note, color: PALETTE.inkMuted });
      cell.alignment = { vertical: 'middle', horizontal: 'left', wrapText: true };
      cell.border = {};
    }
  }
}

export function styleGroupBand(
  sheet: Worksheet,
  rowNumber: number,
  startCol: number,
  endCol: number,
  label: string,
  tone: { bg: string; top: string; ink: string },
  options: { rightDivider?: boolean } = {},
) {
  sheet.mergeCells(rowNumber, startCol, rowNumber, endCol);
  sheet.getRow(rowNumber).height = 25;
  for (let c = startCol; c <= endCol; c++) {
    const cell = sheet.getCell(rowNumber, c);
    cell.fill = solidFill(tone.bg);
    cell.font = fontSpec({ size: SIZES.header, bold: true, color: tone.ink });
    cell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1, wrapText: true };
    cell.border = {
      top: { style: 'medium', color: { argb: tone.top } },
      bottom: { style: 'thin', color: { argb: PALETTE.borderGroup } },
      ...(c === endCol && options.rightDivider
        ? { right: { style: 'thin', color: { argb: PALETTE.borderGroup } } }
        : {}),
    };
  }
  sheet.getCell(rowNumber, startCol).value = label;
}

export function styleHeaderRow(
  sheet: Worksheet,
  rowNumber: number,
  visibleCols: number,
  options: {
    numericCols?: ReadonlySet<number>;
    centerCols?: ReadonlySet<number>;
    accentCols?: ReadonlySet<number>;
    historicalCols?: ReadonlySet<number>;
    groupEndCols?: ReadonlySet<number>;
    height?: number;
  } = {},
) {
  const row = sheet.getRow(rowNumber);
  row.height = options.height ?? 30;
  for (let c = 1; c <= visibleCols; c++) {
    const cell = row.getCell(c);
    const isAccent = options.accentCols?.has(c);
    const isHist = options.historicalCols?.has(c);
    const horizontal = options.centerCols?.has(c)
      ? 'center'
      : options.numericCols?.has(c)
        ? 'right'
        : 'left';
    cell.fill = solidFill(isAccent ? PALETTE.groupCurrBg : PALETTE.headerBg);
    cell.font = fontSpec({
      size: SIZES.header,
      bold: true,
      color: isAccent ? PALETTE.inkAccent : isHist ? PALETTE.inkHistorical : PALETTE.inkSecondary,
    });
    cell.alignment = { vertical: 'middle', horizontal, wrapText: true };
    cell.border = {
      top: { style: 'thin', color: { argb: PALETTE.borderGroup } },
      bottom: { style: 'medium', color: { argb: PALETTE.borderHeader } },
      ...(options.groupEndCols?.has(c)
        ? { right: { style: 'thin', color: { argb: PALETTE.borderGroup } } }
        : {}),
    };
  }
}

export function styleSectionHeader(sheet: Worksheet, rowNumber: number, visibleCols: number) {
  sheet.mergeCells(rowNumber, 1, rowNumber, visibleCols);
  const row = sheet.getRow(rowNumber);
  row.height = 26;
  for (let c = 1; c <= visibleCols; c++) {
    const cell = row.getCell(c);
    cell.fill = solidFill(PALETTE.sectionBg);
    cell.font = fontSpec({ size: SIZES.section, bold: true, color: PALETTE.inkAccent });
    cell.alignment = { vertical: 'middle', horizontal: 'left' };
    cell.border = {
      bottom: { style: 'thin', color: { argb: PALETTE.borderAccent } },
    };
  }
}

export function styleBodyCell(
  cell: Cell,
  options: {
    even: boolean;
    numeric?: boolean;
    center?: boolean;
    bold?: boolean;
    ink?: string;
    fill?: string;
    groupEnd?: boolean;
    wrap?: boolean;
  },
) {
  const defaultFill = options.even ? PALETTE.zebra : PALETTE.white;
  cell.fill = solidFill(options.fill ?? defaultFill);
  cell.font = fontSpec({
    size: SIZES.body,
    bold: options.bold ?? false,
    color: options.ink ?? PALETTE.inkPrimary,
  });
  cell.alignment = {
    vertical: 'middle',
    horizontal: options.center ? 'center' : options.numeric ? 'right' : 'left',
    wrapText: options.wrap ?? (!options.numeric && !options.center),
  };
  cell.border = {
    bottom: { style: 'thin', color: { argb: PALETTE.borderLight } },
    ...(options.groupEnd ? { right: { style: 'thin', color: { argb: PALETTE.borderGroup } } } : {}),
  };
}

export function styleTotalRow(
  sheet: Worksheet,
  rowNumber: number,
  visibleCols: number,
  options: {
    numericCols?: ReadonlySet<number>;
    deltaCols?: ReadonlySet<number>;
    historicalCols?: ReadonlySet<number>;
    groupEndCols?: ReadonlySet<number>;
    deltaValues?: Map<number, number | null>;
  } = {},
) {
  const row = sheet.getRow(rowNumber);
  row.height = 24;
  for (let c = 1; c <= visibleCols; c++) {
    const cell = row.getCell(c);
    let ink: string = PALETTE.inkPrimary;
    if (options.deltaCols?.has(c)) {
      ink = deltaInk(options.deltaValues?.get(c) ?? null);
    } else if (options.historicalCols?.has(c)) {
      ink = PALETTE.inkHistorical;
    } else if (c === 1) {
      ink = PALETTE.inkAccent;
    }
    cell.fill = solidFill(PALETTE.totalBg);
    cell.font = fontSpec({ size: SIZES.body, bold: true, color: ink });
    cell.alignment = {
      vertical: 'middle',
      horizontal: options.numericCols?.has(c) ? 'right' : 'left',
      wrapText: false,
    };
    cell.border = {
      top: { style: 'thin', color: { argb: PALETTE.borderHeader } },
      bottom: { style: 'double', color: { argb: PALETTE.borderAccent } },
      ...(options.groupEndCols?.has(c)
        ? { right: { style: 'thin', color: { argb: PALETTE.borderGroup } } }
        : {}),
    };
  }
}

export function deltaInk(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value) || Math.abs(value) < 1e-9) {
    return PALETTE.inkHistorical;
  }
  return value > 0 ? PALETTE.inkPositive : PALETTE.inkNegative;
}

export function configurePrintSheet(sheet: Worksheet) {
  sheet.pageSetup = {
    orientation: 'landscape',
    fitToPage: true,
    fitToWidth: 1,
    fitToHeight: 0,
    paperSize: 9, // A4
    margins: { left: 0.4, right: 0.4, top: 0.5, bottom: 0.5, header: 0.25, footer: 0.25 },
  };
}
