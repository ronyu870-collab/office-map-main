import { describe, expect, it } from 'vitest';
import { changedMasterAreas, resolveAdminArea, resolveStockArea } from './quarterlyArea';

const metric = (record_quarter: number, total_area: unknown, record_year = 2026) =>
  ({ record_year, record_quarter, total_area });
const q3 = metric(3, 120000);

describe('当季填报面积', () => {
  it.each([[100000, 120000], [31000, 29000]])('优先用主档 %i，保留上季 %i 供对比', (master, previous) => {
    expect(resolveStockArea(master, [metric(3, previous)], 2026, 3))
      .toEqual({ totalArea: master, differentPreviousArea: previous });
  });

  it('同值、无上季或仅有上季草稿均不提示差异', () => {
    for (const rows of [[q3], [], [metric(2, 110000)], [{ ...metric(3, 90000), is_draft: true }]]) {
      expect(resolveStockArea('120000', rows, 2026, 3)).toEqual({ totalArea: 120000, differentPreviousArea: null });
    }
  });

  it.each([null, '', -1, 0, 'bad', Infinity])('主档 %s 无效时按季度回退，排除草稿、本季和未来', master => {
    const unusable = [metric(4, 90000), metric(1, 75000, 2027), { ...q3, is_draft: true }];
    const history = [...unusable, metric(4, 80000, 2025), metric(2, '100000.5'), metric(1, 95000)];
    expect(resolveStockArea(master, [...history, q3], 2026, 3)).toEqual({ totalArea: 120000, differentPreviousArea: null });
    expect(resolveStockArea(master, [...history, metric(3, 0)], 2026, 3).totalArea).toBe(100000.5);
    expect(resolveStockArea(master, history, 2025, 4).totalArea).toBe(80000);
    expect(resolveStockArea(master, unusable, 2026, 3).totalArea).toBe(0);
  });

  it('管理端主档优先，缺失时先本季再上季', () => {
    const submitted = { total_area: '110000' };
    expect(resolveAdminArea(100000, submitted, q3, false)).toEqual({ totalArea: 100000, correctArea: true });
    expect(resolveAdminArea(110000, submitted, q3, false).correctArea).toBe(false);
    expect(resolveAdminArea(0, submitted, q3, false)).toEqual({ totalArea: 110000, correctArea: false });
    expect(resolveAdminArea(null, { total_area: -1 }, q3, false).totalArea).toBe(120000);
    expect(resolveAdminArea(0, undefined, { ...q3, is_draft: true }, false).totalArea).toBe(0);
    expect(resolveAdminArea(100000, undefined, q3, false).correctArea).toBe(false);
  });

  it('未来供应沿用已提交面积或自身面积，不套用存量主档或历史', () => {
    expect(resolveAdminArea(100000, { total_area: 75000 }, q3, true)).toEqual({ totalArea: 75000, correctArea: false });
    expect(resolveAdminArea(100000, undefined, q3, true).totalArea).toBe(100000);
    expect(resolveAdminArea(0, undefined, q3, true).totalArea).toBe(0);
  });

  it('复核按楼宇匹配，主档新增、失效均提示，缺楼阻止提交', () => {
    const rows = [{ id: 'a', total_area: 100 }, { id: 'b', total_area: null }, { id: 'c', total_area: 20 }];
    expect(changedMasterAreas(rows, [
      { id: 'c', total_area: '20' }, { id: 'a', total_area: 0 }, { id: 'b', total_area: 10 },
    ])).toEqual(rows.slice(0, 2));
    expect(() => changedMasterAreas(rows, rows.slice(1))).toThrow('无法核实');
  });
});
