import { createWorkbook, workbookBytes } from '@/src/lib/excel';
import { expect, it } from 'vitest';
import { createHistoryWorkbook } from './exportWorkbook';

it('round-trips the Excel file with exact numeric values, zero, text, range, and widths', async () => {
  const book = await createHistoryWorkbook([
    { company: '=示范企业', record_source: 'live', lease_start_month: '2027-01-01', area_sqm: 123.45, face_rent: 0, effective_rent: 123.456789 },
    { company: '归档示范', record_source: 'history', effective_rent: null },
  ], '同名企业 · 2024–2026 · 共 2 笔');
  const parsed = createWorkbook();
  await parsed.xlsx.load((await workbookBytes(book)).buffer);
  const sheet = parsed.getWorksheet('筛选成交')!;
  expect(sheet.getCell('A2').value).toBe('=示范企业');
  expect(sheet.getCell('A2').formula).toBeUndefined();
  expect(sheet.getCell('M1').value).toBe('起租时间');
  expect(sheet.getCell('M2').value).toBe('2027年1月');
  expect(sheet.getCell('M3').value).toBe('—');
  expect(sheet.getCell('N2').value).toBe(123.45);
  expect(sheet.getCell('O2').value).toBe(0);
  expect(sheet.getCell('P2').value).toBe(123.456789);
  expect(sheet.getCell('P3').value).toBeNull();
  expect(sheet.autoFilter).toBe('A1:T3');
  expect(sheet.getColumn(1).width).toBeGreaterThan(30);
  expect(parsed.getWorksheet('导出范围')!.getCell('B1').value).toBe('同名企业 · 2024–2026 · 共 2 笔');
  expect(parsed.getWorksheet('导出范围')!.getCell('B2').value).toBe(2);
});
