import type { Cell, Worksheet } from '@/src/lib/excel';

export const FONT_FAMILY = 'Microsoft YaHei';

/**
 * Evolved from the team's battle-tested quarterly working workbook:
 * Preserves the multi-color functional zoning (Sage Green = Prior Quarter,
 * Warm Amber/Butter = Current Quarter Inputs, Ice Blue = Formula/Benchmark,
 * Terracotta = Owner/Remark, Steel Blue + Honey Gold + Forest Green Total in Market Summary,
 * Ocean Blue in Future Supply), while replacing harsh neon defaults with
 * harmonious, high-contrast, eye-friendly tones.
 */
export const PALETTE = {
  // Typography ink
  inkPrimary: 'FF1F2937',
  inkSecondary: 'FF374151',
  inkMuted: 'FF5B6778',
  inkWhite: 'FFFFFFFF',
  inkNavy: 'FF163A5F',
  inkGreen: 'FF1D4A30',
  inkAmber: 'FF5E3C00',
  inkTerracotta: 'FF5C2E11',
  inkTeal: 'FF134E66',

  // Semantic deltas & statuses
  inkPositive: 'FFB4232C',
  inkNegative: 'FF155799',
  statusDoneInk: 'FF185C37',
  statusDoneFill: 'FFDFF3E4',
  statusPendingInk: 'FF8A4F00',
  statusPendingFill: 'FFFDECC8',
  alertInk: 'FF9F1D26',
  alertFill: 'FFFDECEC',

  // Base surfaces
  white: 'FFFFFFFF',
  zebra: 'FFF8FAFC',

  // Sheet 1: Stock Summary functional zones (evolved from GradeA+Prime A)
  baseBanner: 'FF33475B',
  baseHeader: 'FFE8EEF5',

  prevBanner: 'FF3B7A57', // Evolved from #92D050
  prevHeader: 'FFD8ECD8',
  prevBody: 'FFEEF7EE',
  prevBodyCalc: 'FFE2F0E2',

  currBanner: 'FFC4841D', // Evolved from #FFFF00
  currHeader: 'FFFDEBB8',
  currInput: 'FFFFF9E2', // Editable input columns stay unmistakably warm cream-yellow
  currFormulaHeader: 'FFDCEAF8',
  currFormulaBody: 'FFEBF3FB', // Calculated KPI columns contrast cleanly in soft ice blue

  deltaBanner: 'FF2B547E',
  deltaHeader: 'FFDCE8F6',
  deltaBody: 'FFFFFFFF',

  metaBanner: 'FFA65E32', // Evolved from #B25E25
  metaHeader: 'FFF6E2D3',
  metaBody: 'FFFDF7F2',

  // Sheet 2: Market Summary zones (evolved from Sum_A)
  sumSectionBg: 'FF1F3A5F',
  sumCoreHeader: 'FF2F5D8C', // Evolved from #4472C4
  sumDeltaHeader: 'FFF6DC92', // Evolved from #FFE699
  sumDeltaBody: 'FFFFFDF4',
  sumRefHeader: 'FFD9E6F5', // Evolved from #DAE3F3
  sumRefBody: 'FFEEF4FB',
  sumTotalBg: 'FF386E47', // Evolved from #548235

  // Sheet 3: Future Supply zones (evolved from future supply)
  futureBanner: 'FF1F7A9C', // Evolved from #00B0F0
  futureHeader: 'FFD7EEF5',
  futureBody: 'FFF4FAFC',

  // Borders
  borderCell: 'FFD8E0EA',
  borderGroup: 'FF94A3B8',
  borderDark: 'FF33475B',
} as const;

export const SIZES = {
  title: 14,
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
  titleRow.height = 32;
  for (let c = 1; c <= visibleCols; c++) {
    const cell = titleRow.getCell(c);
    cell.fill = solidFill(PALETTE.white);
    cell.font = fontSpec({ size: SIZES.title, bold: true, color: accent });
    cell.alignment = { vertical: 'middle', horizontal: 'left' };
    cell.border = { bottom: { style: 'medium', color: { argb: accent } } };
  }

  const subRow = sheet.getRow(2);
  subRow.height = 22;
  for (let c = 1; c <= visibleCols; c++) {
    const cell = subRow.getCell(c);
    cell.fill = solidFill(PALETTE.white);
    cell.font = fontSpec({ size: SIZES.note, color: PALETTE.inkMuted });
    cell.alignment = { vertical: 'middle', horizontal: 'left' };
    cell.border = {};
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
  options: { ink?: string; rightDivider?: boolean } = {},
) {
  sheet.mergeCells(rowNumber, startCol, rowNumber, endCol);
  sheet.getRow(rowNumber).height = 26;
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
  cell.alignment = { vertical: 'middle', horizontal: options.align ?? 'center', wrapText: true };
  cell.border = {
    top: { style: 'thin', color: { argb: PALETTE.borderCell } },
    bottom: { style: 'medium', color: { argb: PALETTE.borderGroup } },
    left: { style: 'thin', color: { argb: PALETTE.borderCell } },
    right: {
      style: options.groupEnd ? 'medium' : 'thin',
      color: { argb: options.groupEnd ? PALETTE.borderGroup : PALETTE.borderCell },
    },
  };
}

export function styleSectionBar(sheet: Worksheet, rowNumber: number, visibleCols: number, bgArgb: string = PALETTE.sumSectionBg) {
  sheet.mergeCells(rowNumber, 1, rowNumber, visibleCols);
  const row = sheet.getRow(rowNumber);
  row.height = 26;
  for (let c = 1; c <= visibleCols; c++) {
    const cell = row.getCell(c);
    cell.fill = solidFill(bgArgb);
    cell.font = fontSpec({ size: SIZES.banner, bold: true, color: PALETTE.inkWhite });
    cell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
    cell.border = {
      top: { style: 'thin', color: { argb: bgArgb } },
      bottom: { style: 'thin', color: { argb: bgArgb } },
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
    groupEnd?: boolean;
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
    bottom: { style: 'thin', color: { argb: PALETTE.borderCell } },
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
  row.height = 25;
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
      wrapText: false,
    };
    cell.border = {
      top: { style: 'thin', color: { argb: PALETTE.sumTotalBg } },
      bottom: { style: 'medium', color: { argb: PALETTE.borderDark } },
      left: { style: 'thin', color: { argb: isRef ? PALETTE.borderCell : 'FF4A835A' } },
      right: {
        style: options.groupEndCols?.has(c) ? 'medium' : 'thin',
        color: { argb: options.groupEndCols?.has(c) ? PALETTE.borderGroup : (isRef ? PALETTE.borderCell : 'FF4A835A') },
      },
    };
  }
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
