import { createWorkbook, addSheet, writeFormulaCell } from '@/src/lib/excel';
import { fields, fill, type Building, type Drafts, type Patch } from './model';

const headers = [
  '楼宇名称',
  '报价（元/㎡/月）',
  '物业费（元/㎡/月）',
  '表面租金（元/㎡/月）',
  '免租期（月）',
  '空置面积（㎡）',
  '季度',
  '子市场',
  '本季负责人',
  '总面积（㎡）',
  '净有效租金（元/㎡/月）',
  '空置率',
  '楼宇编号',
];
export function buildWorkbook(rows: Building[], period: string) {
  const book = createWorkbook();
  for (const area of new Set(rows.map((b) => b.area))) {
    const group = rows.filter((b) => b.area === area);
    const base = area.replace(/[\\/*?:[\]']/g, '_').slice(0, 26);
    let name = base,
      suffix = 1;
    while (book.getWorksheet(name)) name = base + '_' + ++suffix;
    const sheet = addSheet(
      book,
      name,
      [
        headers,
        ...group.map((b) => [
          b.name,
          ...fields.map((k) => b.values[k]),
          period,
          area,
          b.assignee,
          b.total,
          null,
          null,
          b.id,
        ]),
      ],
      { autoFilter: true, freezeColumns: 1, widths: [33, 21, 22, 24, 16, 19, 14, 20, 17, 18, 30, 14, 40] },
    );
    sheet.getColumn(13).hidden = true;
    group.forEach((b, i) => {
      const n = i + 2,
        r = sheet.getRow(n);
      fields.forEach((k, j) => {
        if (b.values[k] == null)
          r.getCell(j + 2).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFF1C9' } };
      });
      writeFormulaCell(
        r.getCell(11),
        'IF(COUNT(D' + n + ':E' + n + ')=2,ROUND(D' + n + '*(36-E' + n + ')/36,2),"")',
        b.values.qFace != null && b.values.qFree != null
          ? Number(((b.values.qFace * (36 - b.values.qFree)) / 36).toFixed(2))
          : null,
        '0.00',
      );
      writeFormulaCell(
        r.getCell(12),
        'IF(AND(ISNUMBER(F' + n + '),J' + n + '>0),F' + n + '/J' + n + ',"")',
        b.total && b.values.qVacArea != null ? b.values.qVacArea / b.total : null,
        '0.00%',
      );
    });
  }
  return book;
}

export async function importBook(bytes: ArrayBuffer, rows: Building[], period: string, drafts: Drafts) {
  const book = createWorkbook();
  await book.xlsx.load(bytes);
  const seen = new Set<string>(),
    list: { row: Building; values: Patch }[] = [];
  for (const sheet of book.worksheets) {
    if (!sheet.rowCount) continue;
    if (headers.some((h, i) => sheet.getRow(1).getCell(i + 1).text !== h))
      throw Error('请使用本页导出的缺失清单，保留原表头。');
    sheet.eachRow((r, n) => {
      if (n === 1) return;
      const b = rows.find((x) => x.id === r.getCell(13).text);
      if (
        !b ||
        b.name !== r.getCell(1).text ||
        b.area !== r.getCell(8).text ||
        r.getCell(7).text !== period ||
        seen.has(b.id)
      )
        throw Error(sheet.name + ' 第 ' + n + ' 行的楼宇、季度或分配不一致，或重复出现。');
      seen.add(b.id);
      const values: Patch = {};
      fields.forEach((k, i) => {
        const c = r.getCell(i + 2);
        if (c.formula) throw Error('填写列请粘贴数值，不要使用公式。');
        values[k] = c.text;
      });
      list.push({ row: b, values });
    });
  }
  return fill(drafts, list);
}
