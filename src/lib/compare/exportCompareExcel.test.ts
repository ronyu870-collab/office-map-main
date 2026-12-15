import { describe, expect, it } from 'vitest';
import { buildCompareWorkbook } from './exportCompareExcel';
import { workbookBytes } from '../excel';

describe('楼宇对比导出', () => {
  it('保留首推顺序、有效零及空值，百分比差以百分点计算', async () => {
    const book = buildCompareWorkbook([
      { name: '乙', metricPeriod: '2026 Q3', values: { vacancy_rate: 20, asking_rent: 200, elevator_passenger: '8' } },
      { name: '甲', metricPeriod: '2026 Q2', values: { vacancy_rate: 0, asking_rent: 100, metro_access: '地铁站' } },
      { name: '丙', metricPeriod: null, values: { asking_rent: ' ', elevator_passenger: NaN } },
    ]);
    const sheet = book.worksheets[0];
    const row = (key: string) => sheet.getRows(1, sheet.rowCount)!.find(r => r.getCell(1).text.startsWith(key))!;
    expect(sheet.getCell('B3').value).toBe('首推 · 乙');
    expect(sheet.views[0]).toMatchObject({ xSplit: 1, ySplit: 4 });
    expect(row('报价租金').getCell(4).value).toBeNull();
    expect(row('报价租金').getCell(5).result).toBe(150);
    expect(row('报价租金').getCell(6).result).toBe(200);
    expect(row('报价租金').getCell(7).result).toBe(100);
    expect(row('空置率').getCell(8).result).toBe(-20);
    expect(row('空置率').getCell(9).result).toBe('');
    expect(row('空置率').getCell(3).value).toBe(0);
    expect(row('物业费').getCell(5).result).toBe('');
    expect(row('地铁通达').getCell(3).value).toBe('地铁站');
    expect(row('客梯').getCell(2).value).toBe(8);
    expect((await workbookBytes(book)).length).toBeGreaterThan(1000);
  });
  it('拒绝空选择', () => expect(() => buildCompareWorkbook([])).toThrow());
});
