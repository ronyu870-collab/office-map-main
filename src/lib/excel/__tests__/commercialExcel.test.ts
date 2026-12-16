import { describe, expect, it } from 'vitest';
import JSZip from 'jszip';
import {
  addRecords, addSheet, assertWpsCompatibleFormula, createWorkbook, embedImage, formats, safeDivideFormula,
  safePercentChangeFormula, safeSumFormula, safeWeightedAverageFormula, workbookBytes,
  writeFormulaCell, writeNumericCell,
} from '..';

describe('commercial Excel output', () => {
  it('preserves real numbers, protected formulas, empty caches, styles and embedded images', async () => {
    const book = createWorkbook();
    const sheet = addSheet(book, '租赁', [
      ['项目名称', '租金', '面积', '比率', '环比', '加权租金', '合计'],
      ['甲', 100, 2], ['乙', 0, 0], ['丙', 200, null], ['丁', null, 4], ['戊', 200, 2],
    ]);
    [null, undefined, NaN, Infinity].forEach((v, i) => writeNumericCell(sheet.getCell(i + 2, 8), v));
    [50, null, null, null, 100].forEach((value, i) => {
      const n = i + 2;
      writeFormulaCell(sheet.getCell(n, 4), safeDivideFormula('B' + n, 'C' + n), value, formats.currency);
    });
    writeFormulaCell(sheet.getCell('E2'), safePercentChangeFormula('B6', 'B2'), 1, formats.percent);
    writeFormulaCell(sheet.getCell('E3'), safePercentChangeFormula('B6', 'B3'), null, formats.precisePercent);
    writeFormulaCell(sheet.getCell('F2'), safeWeightedAverageFormula('B2:B6', 'C2:C6'), 150, formats.decimal);
    writeFormulaCell(sheet.getCell('F3'), safeWeightedAverageFormula('B3:B5', 'C3:C5'), null, formats.decimal);
    writeFormulaCell(sheet.getCell('G2'), safeSumFormula('C2:C6'), 8, formats.integer);
    writeFormulaCell(sheet.getCell('G3'), safeSumFormula('C3'), 0, formats.integer);
    const imageSheet = addSheet(book, '附图', [['图样']]);
    embedImage(imageSheet, { extension: 'png', base64: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=' }, 'A2:B4');
    const bytes = Buffer.from(await workbookBytes(book));
    const zip = await JSZip.loadAsync(bytes);
    const xml = await zip.file('xl/worksheets/sheet1.xml')!.async('string');
    const doc = new DOMParser().parseFromString(xml, 'application/xml');
    expect(doc.querySelector('parsererror')).toBeNull();
    expect(xml).not.toMatch(/#DIV\/0!|#VALUE!|#N\/A|_xlfn\./i);
    const expected: Record<string, string> = { D2: '50', D3: '', D4: '', D5: '', D6: '100', E2: '1', E3: '', F2: '150', F3: '', G2: '8', G3: '0' };
    expect(doc.querySelectorAll('f')).toHaveLength(Object.keys(expected).length);
    for (const [address, value] of Object.entries(expected)) {
      const cell = doc.querySelector(`c[r="${address}"]`)!;
      const formula = cell.querySelector('f')!.textContent!;
      expect(formula).toMatch(/^IFERROR\(IF\(/);
      assertWpsCompatibleFormula(formula);
      if (!address.startsWith('G')) {
        expect(formula).toContain('ISNUMBER(');
        expect(formula).toContain('<>0');
      }
      expect(cell.querySelector('v')?.textContent).toBe(value);
      if (!value) expect(cell.getAttribute('t')).toBe('str');
    }
    for (const address of ['B5', 'C4', 'H2', 'H3', 'H4', 'H5']) {
      const cell = doc.querySelector(`c[r="${address}"]`)!;
      expect(cell.querySelector('v,t,is,f')).toBeNull();
      expect(cell.hasAttribute('t')).toBe(false);
    }
    expect(await zip.file('xl/workbook.xml')!.async('string')).toContain('fullCalcOnLoad="1"');
    const loaded = createWorkbook();
    await loaded.xlsx.load(new Uint8Array(bytes).buffer);
    expect(loaded.worksheets).toHaveLength(2);
    expect(loaded.worksheets[1].getImages()).toHaveLength(1);
    const data = loaded.worksheets[0];
    expect(data.getCell('F2').result).toBe(150);
    expect(data.getCell('G3').result).toBe(0);
    expect(data.getCell('D3').result ?? '').toBe('');
    expect(data.getCell('H4').value).toBeNull();
    expect(data.getCell('A1').fill).toMatchObject({ pattern: 'solid', fgColor: { argb: 'FFE7F0F8' } });
    expect(data.getCell('A1').border.bottom?.style).toBe('thin');
    expect(data.getCell('A1').font.name).toBe('Microsoft YaHei');
    expect(data.getCell('D2').numFmt).toBe('#,##0.00');
    expect(data.getCell('E2').numFmt).toBe('0.0%');
    expect(data.getCell('F2').numFmt).toBe('#,##0.0');
    expect(data.views[0]).toMatchObject({ state: 'frozen', ySplit: 1 });
    expect(data.getColumn(1).width).toBeGreaterThan(10);
    expect(data.getRow(1).height).toBeGreaterThan(20);
  });

  it('rejects incompatible functions and formulas without caches, including bypasses', async () => {
    for (const name of ['_xlfn.SUM', 'XLOOKUP', 'Let', 'LAMBDA', 'IFS', 'FILTER', 'UNIQUE', 'MAXIFS', 'SORT', 'XMATCH']) {
      expect(() => assertWpsCompatibleFormula(`IFERROR(${name} (A1),"")`)).toThrow();
    }
    const book = createWorkbook();
    const sheet = addRecords(book, '原始记录', [{ 备注: { formula: '1+1', result: 2 }, 零值: 0 }]);
    expect(sheet.getCell('A2').formula).toBeUndefined();
    expect(sheet.getCell('B2').value).toBe(0);
    sheet.getCell('C2').value = { formula: 'SUM(B2)' };
    await expect(workbookBytes(book)).rejects.toThrow('cache');
    sheet.getCell('C2').value = { formula: '_xlfn.UNIQUE(A2)', result: 0 };
    await expect(workbookBytes(book)).rejects.toThrow('Excel/WPS');
  });
});
