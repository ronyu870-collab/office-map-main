export type { Workbook, Worksheet, Cell, Image } from 'exceljs';

export type ExcelValue = string | number | boolean | Date | null | undefined;
export type ExcelRow = readonly ExcelValue[];
export type RowRole = 'title' | 'note' | 'group' | 'header' | 'total' | 'body';
export interface SheetOptions {
  /** One-based row and column numbers, as in ExcelJS. */
  headerRow?: number;
  freezeRows?: number;
  freezeColumns?: number;
  autoFilter?: boolean;
  widths?: readonly number[];
  formats?: Record<number, string>;
  roles?: Record<number, RowRole>;
}
