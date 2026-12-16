// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  checkImportRows, floorCode, parseImportRow, readFloorLevel, readRequestedFloors, requestSchema,
} from '../initialization';
import { buildStackingImportTemplate, readStackingImport } from '../initializationExcel';
import { workbookBytes } from '@/src/lib/excel';

describe('Stacking Plan initialization', () => {
  it('generates basement and office labels with no level zero, respecting skips', () => {
    const floors = readRequestedFloors(readFloorLevel('B2'), readFloorLevel('6F'), [4]);
    expect(floors.map(floorCode)).toEqual(['B2', 'B1', '1', '2', '3', '5', '6']);
    expect(readRequestedFloors(2, 1, [])).toEqual([]);
    expect(readRequestedFloors(1, 2, [4])).toEqual([]);
    expect(requestSchema.safeParse({
      action: 'create_tower', tower: 'C 座', start: 0, end: 2, skip: [], floorArea: 1200,
    }).success).toBe(false);
  });

  it('round-trips the Chinese template and preserves usable rows around malformed cells', async () => {
    const workbook = buildStackingImportTemplate();
    const sheet = workbook.getWorksheet('楼层与单元')!;
    sheet.getRow(2).values = ['A 座', 'B2', null, '01', 123.5, '空置'];
    sheet.getRow(3).values = ['B 座', '层数写错', 300, '01', 0, '其他用途'];
    sheet.getRow(4).values = ['B 座', 2, 300, '02', null, '', ''];
    sheet.getCell('H4').value = { formula: 'IFERROR(1,0)', result: 1 };
    sheet.getRow(5).values = ['B 座', 3, 300, '03', null, '', ''];
    const bytes = await workbookBytes(workbook);
    const rows = await readStackingImport(bytes.buffer as ArrayBuffer);
    expect(rows.map(row => row.row)).toEqual([2, 3, 4, 5]);
    expect(rows[0].data).toMatchObject({ level: -2, unit: '01', area: 123.5, floorArea: null, status: 'vacant' });
    expect(rows[1].error).toMatch(/楼层编号.*单元面积/);
    expect(rows[2].error).toMatch(/公式/);
    expect(rows[3].data).toMatchObject({ level: 3, unit: '03', area: null, status: 'unknown' });
  });

  it('marks duplicate and conflicting rows without discarding unaffected rows', () => {
    const features = {
      towers: [{ id: 'a', code: 'A', display_name: '东座' }],
      floors: [{ id: 'f', tower_id: 'a', floor_code: '2', floor_area_sqm: 300 }],
      spaces: [{ floor_id: 'f', unit_code: '2A' }],
    };
    const rows = checkImportRows([
      parseImportRow(2, ['东座', 2, 300, '2a', 155, '空置']),
      parseImportRow(3, ['东座', 2, 350, '2B']),
      parseImportRow(4, ['A', 2, null, '2B']),
      parseImportRow(5, ['东座', 2, null, '2B']),
      parseImportRow(6, ['西座', 5, 600, '01']),
      parseImportRow(7, ['西座', 5, 800, '02']),
      parseImportRow(8, ['西座', 5, 600, '03']),
    ], features);
    expect(rows.filter(row => !row.error).map(row => row.row)).toEqual([4, 6, 8]);
    expect(rows.filter(row => row.error).map(row => row.error)).toEqual([
      '该单元已存在', '楼层面积与现有记录不一致', '表内单元重复', '同一楼层填写了不同面积',
    ]);
  });
});
