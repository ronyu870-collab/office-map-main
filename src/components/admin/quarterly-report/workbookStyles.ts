import type { Cell, Worksheet } from '@/src/lib/excel';

export const FONT_FAMILY = 'Microsoft YaHei';

/**
 * Serene, airy editorial design system for long Excel working sessions:
 * - Generous blank spacer rows & narrow blank spacer columns separate functional groups cleanly
 * - Zero color-block clutter: calculated columns, deltas, status & remarks sit on crisp pure white
 * - Only gentle, low-fatigue tints where they genuinely guide the eye (prior sage, input ivory, soft headers)
 * - Soft sage total rows at the bottom of summary tables (no harsh dark navy / dark green blocks)
 * - Blush-red conditional highlight pops effortlessly whenever an editable cell is modified
 */
export const PALETTE = {
  // Typography ink
  inkPrimary: 'FF1F2937',
  inkSecondary: 'FF475569',
  inkMuted: 'FF64748B',
  inkNavy: 'FF1B3A5C',
  inkSage: 'FF1D4E36',
  inkAmber: 'FF6B4C0A',
  inkAlert: 'FFB42318',

  // Semantic deltas & status text (on clean white background)
  inkPositive: 'FFC02C2C',
  inkNegative: 'FF1D5FA7',
  statusDoneInk: 'FF1D6640',
  statusPendingInk: 'FF9A5B13',

  // Conditional formatting highlight for user-modified cells
  modifiedFill: 'FFFEE2E2',
  modifiedInk: 'FFB91C1C',

  // Base surfaces
  white: 'FFFFFFFF',
  titleAccent: 'FF1B3A5C',
  headerSurface: 'FFF8FAFC',
  submarketRowBg: 'FFEDF2F7',

  // Sheet 1 / Sheet 3 / Sheet 4 soft group banners
  neutralBanner: 'FFEBF0F5',
  prevBanner: 'FFE2EFE7',
  prevTint: 'FFF3F8F5',
  currBanner: 'FFF8ECC6',
  currInputTint: 'FFFFFBEB',

  // Sheet 2: Market Summary (airy, calm institutional tints — zero heavy dark blocks)
  sumCoreHeader: 'FFE6EEF7',
  sumDeltaHeader: 'FFF8EED3',
  sumRefHeader: 'FFF1F5F9',
  sumTotalBg: 'FFE7F1EC',
  sumTotalInk: 'FF17442D',

  // Borders
  borderCell: 'FFE2E8F0',
  borderSubmarket: 'FFB6C4D4',
  borderGroup: 'FFC5D1DE',
  borderHeaderBottom: 'FF64748B',
  borderTotalTop: 'FF94A3B8',
} as const;

export const SIZES = {
  title: 14,
  sectionTitle: 11.5,
  banner: 10.5,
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

export function clearSpacerCell(cell: Cell) {
  cell.value = null;
  cell.fill = solidFill(PALETTE.white);
  cell.border = {};
}

export function styleTitleBlock(
  sheet: Worksheet,
  visibleCols: number,
  options: { hasMethodNote?: boolean; accentColor?: string } = {},
) {
  sheet.mergeCells(1, 1, 1, visibleCols);
  sheet.mergeCells(2, 1, 2, visibleCols);
  if (options.hasMethodNote) sheet.mergeCells(3, 1, 3, visibleCols);
  const accent = options.accentColor ?? PALETTE.titleAccent;

  const titleRow = sheet.getRow(1);
  titleRow.height = 34;
  for (let c = 1; c <= visibleCols; c++) {
    const cell = titleRow.getCell(c);
    cell.fill = solidFill(PALETTE.white);
    cell.font = fontSpec({ size: SIZES.title, bold: true, color: accent });
    cell.alignment = { vertical: 'middle', horizontal: 'left' };
    cell.border = {
      top: { style: 'medium', color: { argb: accent } },
    };
  }

  const subRow = sheet.getRow(2);
  subRow.height = 22;
  for (let c = 1; c <= visibleCols; c++) {
    const cell = subRow.getCell(c);
    cell.fill = solidFill(PALETTE.white);
    cell.font = fontSpec({ size: SIZES.note, color: PALETTE.inkMuted });
    cell.alignment = { vertical: 'middle', horizontal: 'left' };
    cell.border = {
      bottom: { style: 'thin', color: { argb: PALETTE.borderCell } },
    };
  }

  if (options.hasMethodNote) {
    const noteRow = sheet.getRow(3);
    noteRow.height = 24;
    for (let c = 1; c <= visibleCols; c++) {
      const cell = noteRow.getCell(c);
      cell.fill = solidFill(PALETTE.white);
      cell.font = fontSpec({ size: SIZES.note, color: PALETTE.inkMuted });
      cell.alignment = { vertical: 'middle', horizontal: 'left', wrapText: true };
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
  options: { ink?: string } = {},
) {
  sheet.mergeCells(rowNumber, startCol, rowNumber, endCol);
  sheet.getRow(rowNumber).height = 25;
  for (let c = startCol; c <= endCol; c++) {
    const cell = sheet.getCell(rowNumber, c);
    cell.fill = solidFill(bgArgb);
    cell.font = fontSpec({ size: SIZES.banner, bold: true, color: options.ink ?? PALETTE.inkPrimary });
    cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    cell.border = {
      top: { style: 'thin', color: { argb: PALETTE.borderGroup } },
      bottom: { style: 'thin', color: { argb: PALETTE.borderCell } },
      ...(c === startCol ? { left: { style: 'thin', color: { argb: PALETTE.borderGroup } } } : {}),
      ...(c === endCol ? { right: { style: 'thin', color: { argb: PALETTE.borderGroup } } } : {}),
    };
  }
  sheet.getCell(rowNumber, startCol).value = label;
}

export function styleColumnHeaderCell(
  cell: Cell,
  options: {
    bg?: string;
    ink?: string;
    align?: 'left' | 'center' | 'right';
    blockStart?: boolean;
    blockEnd?: boolean;
  } = {},
) {
  cell.fill = solidFill(options.bg ?? PALETTE.headerSurface);
  cell.font = fontSpec({ size: SIZES.header, bold: true, color: options.ink ?? PALETTE.inkPrimary });
  cell.alignment = {
    vertical: 'middle',
    horizontal: options.align ?? 'left',
    wrapText: true,
  };
  cell.border = {
    top: { style: 'thin', color: { argb: PALETTE.borderCell } },
    bottom: { style: 'medium', color: { argb: PALETTE.borderHeaderBottom } },
    left: {
      style: 'thin',
      color: { argb: options.blockStart ? PALETTE.borderGroup : PALETTE.borderCell },
    },
    right: {
      style: 'thin',
      color: { argb: options.blockEnd ? PALETTE.borderGroup : PALETTE.borderCell },
    },
  };
}

export function styleSectionHeading(
  sheet: Worksheet,
  rowNumber: number,
  visibleCols: number,
  accentArgb: string = PALETTE.titleAccent,
) {
  sheet.mergeCells(rowNumber, 1, rowNumber, visibleCols);
  const row = sheet.getRow(rowNumber);
  row.height = 26;
  for (let c = 1; c <= visibleCols; c++) {
    const cell = row.getCell(c);
    cell.fill = solidFill(PALETTE.white);
    cell.font = fontSpec({ size: SIZES.sectionTitle, bold: true, color: accentArgb });
    cell.alignment = { vertical: 'bottom', horizontal: 'left' };
    cell.border = {
      bottom: { style: 'medium', color: { argb: accentArgb } },
    };
  }
}

export function styleSubmarketRowCell(
  cell: Cell,
  options: {
    ink?: string;
    align?: 'left' | 'center' | 'right';
    blockStart?: boolean;
    blockEnd?: boolean;
  } = {},
) {
  cell.fill = solidFill(PALETTE.submarketRowBg);
  cell.font = fontSpec({
    size: SIZES.banner,
    bold: true,
    color: options.ink ?? PALETTE.inkPrimary,
  });
  cell.alignment = {
    vertical: 'middle',
    horizontal: options.align ?? 'left',
    wrapText: false,
  };
  cell.border = {
    top: { style: 'thin', color: { argb: PALETTE.borderSubmarket } },
    bottom: { style: 'thin', color: { argb: PALETTE.borderSubmarket } },
    left: {
      style: 'thin',
      color: { argb: options.blockStart ? PALETTE.borderSubmarket : PALETTE.borderCell },
    },
    right: {
      style: 'thin',
      color: { argb: options.blockEnd ? PALETTE.borderSubmarket : PALETTE.borderCell },
    },
  };
}

export function styleGridCell(
  cell: Cell,
  options: {
    fill: string;
    ink?: string;
    bold?: boolean;
    align?: 'left' | 'center' | 'right';
    blockStart?: boolean;
    blockEnd?: boolean;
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
  };
  cell.border = {
    bottom: {
      style: options.lastRow ? 'thin' : 'thin',
      color: { argb: options.lastRow ? PALETTE.borderSubmarket : PALETTE.borderCell },
    },
    left: {
      style: 'thin',
      color: { argb: options.blockStart ? PALETTE.borderGroup : PALETTE.borderCell },
    },
    right: {
      style: 'thin',
      color: { argb: options.blockEnd ? PALETTE.borderGroup : PALETTE.borderCell },
    },
  };
}

export function styleSummaryTotalRow(
  sheet: Worksheet,
  rowNumber: number,
  visibleCols: number,
  options: {
    numericCols?: ReadonlySet<number>;
    spacerCols?: ReadonlySet<number>;
    blockStartCols?: ReadonlySet<number>;
    blockEndCols?: ReadonlySet<number>;
    deltaInks?: ReadonlyMap<number, string>;
  } = {},
) {
  const row = sheet.getRow(rowNumber);
  row.height = 26;
  for (let c = 1; c <= visibleCols; c++) {
    const cell = row.getCell(c);
    if (options.spacerCols?.has(c)) {
      clearSpacerCell(cell);
      continue;
    }
    cell.fill = solidFill(PALETTE.sumTotalBg);
    cell.font = fontSpec({
      size: SIZES.banner,
      bold: true,
      color: options.deltaInks?.get(c) ?? PALETTE.sumTotalInk,
    });
    cell.alignment = {
      vertical: 'middle',
      horizontal: options.numericCols?.has(c) ? 'right' : 'left',
      wrapText: false,
    };
    cell.border = {
      top: { style: 'thin', color: { argb: PALETTE.borderTotalTop } },
      bottom: { style: 'medium', color: { argb: PALETTE.borderHeaderBottom } },
      left: {
        style: 'thin',
        color: { argb: options.blockStartCols?.has(c) ? PALETTE.borderGroup : PALETTE.borderCell },
      },
      right: {
        style: 'thin',
        color: { argb: options.blockEndCols?.has(c) ? PALETTE.borderGroup : PALETTE.borderCell },
      },
    };
  }
}

export function addModifiedCellRule(
  sheet: Worksheet,
  ref: string,
  formula: string,
) {
  sheet.addConditionalFormatting({
    ref,
    rules: [
      {
        type: 'expression',
        priority: 1,
        formulae: [formula],
        style: {
          fill: {
            type: 'pattern',
            pattern: 'solid',
            fgColor: { argb: PALETTE.modifiedFill },
            bgColor: { argb: PALETTE.modifiedFill },
          },
          font: {
            bold: true,
            color: { argb: PALETTE.modifiedInk },
          },
        },
      },
    ],
  });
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
