import { expect, it } from 'vitest';
import { version, type Building } from './model';
import { buildWorkbook, importBook } from './workbook';

const period = '2026 Q4';
const building = (id: string, area: string): Building => ({
  id, area, name: '示例楼' + id, category: 'GradeA', assignee: null, owner: null, management: null,
  total: 1000, submission: null, reference: null,
  values: { qQuote: null, qProp: 0, qFace: 360, qFree: null, qVacArea: null },
});
const rows = [building('甲', '中关村'), building('乙', '望京/酒仙桥'), building('丙', '望京/酒仙桥')];

it.each([
  ['B3', 201.5, '报价请填整数'],
  ['E3', 37, '免租期不能超过36个月'],
  ['F3', 1001, '空置面积高于已知项目总面积'],
  ['E3', { formula: '1+1', result: 2 }, '公式'],
] as const)('补录错误精确到导出后的工作表和 %s，保留原草稿且支持改正后重试', async (address, value, reason) => {
  const book = buildWorkbook(rows, period);
  const sheet = book.worksheets[1];
  book.worksheets[0].getCell('F2').value = 0;
  sheet.getCell(address).value = value;
  const drafts = { 甲: { version: version(rows[0]), patch: { qQuote: '380' } } };
  const before = structuredClone(drafts);
  await expect(importBook(await book.xlsx.writeBuffer(), rows, period, drafts))
    .rejects.toThrow(new RegExp(sheet.name + '.*' + address + '.*示例楼丙.*' + reason));
  expect(drafts).toEqual(before);
  sheet.getCell(address).value = 0;
  const result = await importBook(await book.xlsx.writeBuffer(), rows, period, drafts);
  expect(result.count).toBe(2);
  expect(result.drafts.甲.patch).toEqual({ qQuote: '380', qVacArea: '0' });
  expect(result.drafts.丙.patch).toEqual({ [address === 'B3' ? 'qQuote' : address === 'E3' ? 'qFree' : 'qVacArea']: '0' });
});

it('表头变化时注明错误位置和需要保留的字段名', async () => {
  const book = buildWorkbook(rows, period);
  book.worksheets[1].getCell('E1').value = '月份';
  await expect(importBook(await book.xlsx.writeBuffer(), rows, period, {}))
    .rejects.toThrow(/望京_酒仙桥.*E1.*免租期/);
});

it('已有草稿的错误不误指向 Excel 中被跳过的单元格', async () => {
  const book = buildWorkbook(rows, period);
  book.worksheets[0].getCell('B2').value = 320;
  book.worksheets[0].getCell('F2').value = 250;
  const drafts = { 甲: { version: version(rows[0]), patch: { qQuote: '1.5' } } };
  await expect(importBook(await book.xlsx.writeBuffer(), rows, period, drafts))
    .rejects.toThrow(/^示例楼甲.*报价请填整数/);
});

it.each([['A3', '楼宇名称'], ['G3', '季度'], ['H3', '子市场']])('逐项指出与原清单不一致的 %s', async (address, label) => {
  const book = buildWorkbook(rows, period);
  book.worksheets[1].getCell(address).value = '已替换';
  await expect(importBook(await book.xlsx.writeBuffer(), rows, period, {}))
    .rejects.toThrow(new RegExp('望京_酒仙桥.*' + address + '.*' + label));
});

it.each([null, '非当前项目'])('隐藏编号缺失或无匹配时定位编号列，不误指楼名列（%s）', async value => {
  const book = buildWorkbook(rows, period);
  book.worksheets[1].getCell('M3').value = value;
  await expect(importBook(await book.xlsx.writeBuffer(), rows, period, {}))
    .rejects.toThrow(/望京_酒仙桥.*M3.*隐藏.*楼宇编号.*重新导出/);
});

it('重复楼宇同时指出两个位置', async () => {
  const book = buildWorkbook(rows, period);
  const sheet = book.worksheets[1];
  sheet.getRow(3).values = sheet.getRow(2).values;
  await expect(importBook(await book.xlsx.writeBuffer(), rows, period, {}))
    .rejects.toThrow(/望京_酒仙桥.*A3.*A2.*重复/);
});
