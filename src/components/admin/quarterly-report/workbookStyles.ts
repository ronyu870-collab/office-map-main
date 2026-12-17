import type { Cell, Worksheet } from '@/src/lib/excel';

export const FONT_FAMILY = 'Microsoft YaHei';

/**
 * Senior-friendly, high-legibility editorial design system for commercial real estate Excel workbooks:
 * - Comfortable 11pt body / 11pt header / 10pt notes (zero tiny 9pt squinting)
 * - Generous 27pt body row height & 29pt summary row height for effortless visual tracking
 * - Crisp high-contrast charcoal ink (#111827) with clear horizontal gridlines (#CFD9E5)
 * - Clean single-line headers (units stated once in the subtitle instead of repeating per column)
 * - Generous blank spacer rows & narrow blank spacer columns; zero color-block clutter
 */
export const PALETTE = {
  // High-contrast, easy-on-the-eyes typography ink
  inkPrimary: 'FF111827',
  inkSecondary: 'FF374151',
  inkMuted: 'FF4B5563',
  inkNavy: 'FF16324F',
  inkSage: 'FF164A32',
  inkAmber: 'FF664607',
  inkAlert: 'FFB42318',

  // Semantic deltas & statuses (sharp & readable on clean white)
  inkPositive: 'FFBE2626',
  inkNegative: 'FF1A569C',
  statusDoneInk: 'FF16613A',
  statusPendingInk: 'FF92530E',

  // Conditional formatting highlight for user-modified cells
  modifiedFill: 'FFFEE2E2',
  modifiedInk: 'FFB91C1C',

  // Surfaces
  white: 'FFFFFFFF',
  titleAccent: 'FF16324F',
  headerSurface: 'FFF4F7FA',
  submarketRowBg: 'FFE9EFF6',

  // Soft functional group banners & gentle body tints
  neutralBanner: 'FFE7EDF4',
  prevBanner: 'FFDDECE3',
  prevTint: 'FFF2F8F4',
  currBanner: 'FFF7E9BF',
  currInputTint: 'FFFFFBE8',

  // Sheet 2: Market Summary (composed, comfortable institutional tints)
  sumCoreHeader: 'FFE3ECF6',
  sumDeltaHeader: 'FFF7EBCF',
  sumRefHeader: 'FFEDF2F7',
  sumTotalBg: 'FFE4EFE9',
  sumTotalInk: 'FF14422B',

  // Clear, effortless tracking borders
  borderCell: 'FFD0DAE6',
  borderSubmarket: 'FF9FB0C4',
  borderGroup: 'FFB0BFCE',
  borderHeaderBottom: 'FF475569',
  borderTotalTop: 'FF7B8FA6',
} as const;

export const SIZES = {
  title: 16,
  sectionTitle: 12,
  banner: 11,
  header: 11,
  body: 11,
  note: 10,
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
  titleRow.height = 38;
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
  subRow.height = 25;
  for (let c = 1; c <= visibleCols; c++) {
    const cell = subRow.getCell(c);
    cell.fill = solidFill(PALETTE.white);
    cell.font = fontSpec({ size: SIZES.note, color: PALETTE.inkSecondary });
    cell.alignment = { vertical: 'middle', horizontal: 'left' };
    cell.border = {
      bottom: { style: 'thin', color: { argb: PALETTE.borderCell } },
    };
  }

  if (options.hasMethodNote) {
    const noteRow = sheet.getRow(3);
    noteRow.height = 32;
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
  sheet.getRow(rowNumber).height = 28;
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
    wrap?: boolean;
  } = {},
) {
  cell.fill = solidFill(options.bg ?? PALETTE.headerSurface);
  cell.font = fontSpec({ size: SIZES.header, bold: true, color: options.ink ?? PALETTE.inkPrimary });
  cell.alignment = {
    vertical: 'middle',
    horizontal: options.align ?? 'left',
    wrapText: options.wrap ?? false,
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
  row.height = 30;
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
      style: 'thin',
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
  row.height = 29;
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
