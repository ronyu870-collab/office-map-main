import { createWorkbook, addSheet, writeFormulaCell } from '@/src/lib/excel';
import { fields, fill, labels, type Building, type Drafts, type FillRow } from './model';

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
  const byId = new Map(rows.map(row => [row.id, row]));
  const seen = new Map<string, string>();
  const list: FillRow[] = [];
  for (const sheet of book.worksheets) {
    if (!sheet.rowCount) continue;
    const location = (address: string) => '「' + sheet.name + '」' + address;
    headers.forEach((header, i) => {
      const cell = sheet.getRow(1).getCell(i + 1);
      if (cell.text !== header) throw Error(location(cell.address) + ' 表头应为“' + header + '”，请保留导出清单的原表头。');
    });
    sheet.eachRow((r, n) => {
      if (n === 1) return;
      const identifier = r.getCell(13);
      const b = byId.get(identifier.text);
      if (!b) throw Error(location(identifier.address) + '（模板隐藏列）楼宇编号缺失或不在当前分配范围，请重新导出清单。');
      const project = location(r.getCell(1).address);
      if (b.name !== r.getCell(1).text) throw Error(project + ' 楼宇名称与编号不一致，请核对原清单。');
      if (b.area !== r.getCell(8).text) throw Error(location(r.getCell(8).address) + ' 子市场与当前分配不一致，请核对原清单。');
      if (r.getCell(7).text !== period) throw Error(location(r.getCell(7).address) + ' 季度不符，请使用 ' + period + ' 的清单。');
      const previous = seen.get(b.id);
      if (previous) throw Error(project + ' 与' + previous + ' 重复列出' + b.name + '，请只保留一行。');
      seen.set(b.id, project);
      const values: FillRow['values'] = {};
      const locations: NonNullable<FillRow['locations']> = {};
      fields.forEach((k, i) => {
        const cell = r.getCell(i + 2);
        const position = location(cell.address);
        if (cell.formula) throw Error(position + ' · ' + b.name + '　' + labels[k] + '请粘贴数值，不要使用公式。');
        values[k] = cell.text;
        locations[k] = position;
      });
      list.push({ row: b, values, locations });
    });
  }
  return fill(drafts, list);
}
