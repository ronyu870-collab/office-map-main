import type { Cell, Worksheet } from '@/src/lib/excel';

export const FONT_FAMILY = 'Microsoft YaHei';

/**
 * Calm, effortless editorial design system for long working Excel sessions:
 * - Unified dark charcoal ink across 95% of cells (no rainbow text competition)
 * - Clean unified column header row under soft, harmonious functional group banners
 * - Gentle, uniform tints ONLY where they help the eye scan (prior green, input cream, calculated mist)
 * - Zero noisy in-zone zebra stripes; clean white canvas for base info, deltas, and remarks
 * - Crisp blush-red conditional highlight pops immediately whenever an editable cell is modified
 */
export const PALETTE = {
  // Typography ink (unified & serene)
  inkPrimary: 'FF1F2937',
  inkSecondary: 'FF475569',
  inkMuted: 'FF64748B',
  inkWhite: 'FFFFFFFF',
  inkNavy: 'FF153459',
  inkGreen: 'FF174E31',
  inkAmber: 'FF5C3D00',
  inkTeal: 'FF154A61',
  inkSand: 'FF4A3728',

  // Semantic deltas & statuses
  inkPositive: 'FFB83232',
  inkNegative: 'FF235FA4',
  statusDoneInk: 'FF1D6640',
  statusDoneFill: 'FFEBF6EF',
  statusPendingInk: 'FF8A5410',
  statusPendingFill: 'FFFEF6E4',
  alertInk: 'FFB42318',
  alertFill: 'FFFEF2F2',

  // Conditional formatting highlight for user-modified cells
  modifiedFill: 'FFFEE2E2',
  modifiedInk: 'FFB91C1C',

  // Base surfaces
  white: 'FFFFFFFF',
  titleAccent: 'FF244B7A',
  headerSurface: 'FFF6F8FB',
  submarketRowBg: 'FFE9EFF6',

  // Sheet 1: Soft, harmonious functional group banners & gentle body tints
  baseBanner: 'FFE3EAF2',
  prevBanner: 'FFD2E7D8',
  prevTint: 'FFF1F8F3',
  prevCalcTint: 'FFE8F4EC',

  currBanner: 'FFF7E3A3',
  currInputTint: 'FFFFF9E2',
  currFormulaTint: 'FFF4F8FD',

  deltaBanner: 'FFD9E6F5',
  metaBanner: 'FFEFE6DC',

  // Sheet 2: Market Summary (composed institutional hierarchy)
  sumSectionAccent: 'FF244B7A',
  sumSectionSoftBg: 'FFEDF2F7',
  sumCoreHeader: 'FF2C5282',
  sumDeltaHeader: 'FFF4E3B2',
  sumDeltaTint: 'FFFFFDF6',
  sumRefHeader: 'FFDFEAF6',
  sumRefTint: 'FFF5F9FD',
  sumTotalBg: 'FF2B6A4B',
  sumTotalBorder: 'FF3D7D5D',

  // KPI Card surfaces (Sheet 2 executive strip)
  kpiCardBg: 'FFF9FBFD',
  kpiCardBorder: 'FFD0DCE8',

  // Sheet 3: Future Supply
  futureBanner: 'FFD3E8F0',
  futureAccent: 'FF1F6380',
  futureSectionSoftBg: 'FFECF6FA',

  // Borders
  borderCell: 'FFDDE4ED',
  borderSubmarket: 'FF9FB0C4',
  borderGroup: 'FFB0BFCE',
  borderHeaderBottom: 'FF64748B',
} as const;

export const SIZES = {
  title: 14,
  kpiValue: 15,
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
    cell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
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
    cell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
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
  sheet.getRow(rowNumber).height = 25;
  for (let c = startCol; c <= endCol; c++) {
    const cell = sheet.getCell(rowNumber, c);
    cell.fill = solidFill(bgArgb);
    cell.font = fontSpec({ size: SIZES.banner, bold: true, color: options.ink ?? PALETTE.inkPrimary });
    cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    cell.border = {
      top: { style: 'thin', color: { argb: PALETTE.borderGroup } },
      bottom: { style: 'thin', color: { argb: PALETTE.borderCell } },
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
    bg?: string;
    ink?: string;
    align?: 'left' | 'center' | 'right';
    groupEnd?: boolean;
  } = {},
) {
  cell.fill = solidFill(options.bg ?? PALETTE.headerSurface);
  cell.font = fontSpec({ size: SIZES.header, bold: true, color: options.ink ?? PALETTE.inkPrimary });
  cell.alignment = {
    vertical: 'middle',
    horizontal: options.align ?? 'center',
    wrapText: true,
    ...(options.align === 'left' ? { indent: 1 } : {}),
  };
  cell.border = {
    top: { style: 'thin', color: { argb: PALETTE.borderCell } },
    bottom: { style: 'medium', color: { argb: PALETTE.borderHeaderBottom } },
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
  accentArgb: string = PALETTE.sumSectionAccent,
  softBgArgb: string = PALETTE.sumSectionSoftBg,
) {
  sheet.mergeCells(rowNumber, 1, rowNumber, visibleCols);
  const row = sheet.getRow(rowNumber);
  row.height = 26;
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

export function styleSubmarketRowCell(
  cell: Cell,
  options: {
    ink?: string;
    align?: 'left' | 'center' | 'right';
    indent?: number;
    groupEnd?: boolean;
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
    ...(options.indent ? { indent: options.indent } : {}),
  };
  cell.border = {
    top: { style: 'thin', color: { argb: PALETTE.borderSubmarket } },
    bottom: { style: 'thin', color: { argb: PALETTE.borderSubmarket } },
    left: { style: 'thin', color: { argb: PALETTE.borderCell } },
    right: {
      style: options.groupEnd ? 'medium' : 'thin',
      color: { argb: options.groupEnd ? PALETTE.borderGroup : PALETTE.borderCell },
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
      color: { argb: options.lastRow ? PALETTE.borderHeaderBottom : PALETTE.borderCell },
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
  row.height = 26;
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
      bottom: { style: 'medium', color: { argb: PALETTE.borderHeaderBottom } },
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
  sheet.getRow(labelRow).height = 20;
  sheet.getRow(valueRow).height = 32;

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
    valCell.font = fontSpec({ size: SIZES.kpiValue, bold: true, color: PALETTE.inkPrimary });
    valCell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
    valCell.border = {
      bottom: { style: 'thin', color: { argb: PALETTE.kpiCardBorder } },
      ...(c === startCol ? { left: { style: 'thin', color: { argb: PALETTE.kpiCardBorder } } } : {}),
      ...(c === endCol ? { right: { style: 'thin', color: { argb: PALETTE.kpiCardBorder } } } : {}),
    };
  }
  sheet.getCell(labelRow, startCol).value = label;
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
