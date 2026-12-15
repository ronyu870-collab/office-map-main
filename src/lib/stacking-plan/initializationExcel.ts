import { addSheet, createWorkbook } from '@/src/lib/excel';
import { IMPORT_HEADERS, IMPORT_ROW_LIMIT, IMPORT_SHEET, parseImportRow } from './initialization';

export function buildStackingImportTemplate() {
  const workbook = createWorkbook();
  const sheet = addSheet(workbook, IMPORT_SHEET, [IMPORT_HEADERS], {
    widths: [18, 12, 22, 18, 22, 18, 25, 40],
  });
  sheet.getColumn(2).numFmt = '@';
  sheet.getColumn(4).numFmt = '@';
  for (let row = 2; row <= IMPORT_ROW_LIMIT + 1; row++) {
    sheet.getCell('F' + row).dataValidation = {
      type: 'list', allowBlank: true, formulae: ['"已租,空置,其他用途,待确认"'],
    };
  }
  addSheet(workbook, '填写说明', [
    ['字段', '填写方式'],
    ['楼座', '可填写新楼座名称或现有楼座名称／编号，最多 20 字。'],
    ['楼层', '填写 1、2 等数字。地下楼层可填写 B1、B2。'],
    ['楼层面积（㎡）', '同一楼层保持一致。已有楼层请与现有面积一致，或留空。'],
    ['单元', '填写单元编号，如 01。整层可填写“整层”。'],
    ['单元面积（㎡）', '填写正数，最多两位小数。缺失时留空。'],
    ['租赁状态', '已租、空置、其他用途、待确认。留空按待确认处理。'],
    ['导入范围', '每次最多 500 行。只新增单元，现有资料不会被覆盖。'],
  ], { widths: [22, 68] });
  return workbook;
}

export async function readStackingImport(bytes: ArrayBuffer) {
  const workbook = createWorkbook();
  await workbook.xlsx.load(bytes);
  const sheet = workbook.getWorksheet(IMPORT_SHEET);
  if (!sheet || IMPORT_HEADERS.some((header, index) => sheet.getRow(1).getCell(index + 1).value !== header)) {
    throw new Error('表头不匹配，请下载模板重新填写。');
  }
  if (sheet.rowCount > IMPORT_ROW_LIMIT + 1) throw new Error('每次最多导入 500 行，请拆分文件后重试。');
  const rows = [];
  for (let number = 2; number <= sheet.rowCount; number++) {
    const row = sheet.getRow(number);
    const values = IMPORT_HEADERS.map((_, index) => row.getCell(index + 1).value);
    if (values.every(value => value == null || typeof value === 'string' && value.trim() === '')) continue;
    rows.push(parseImportRow(number, values));
  }
  if (!rows.length) throw new Error('模板没有填写楼层和单元。');
  return rows;
}
