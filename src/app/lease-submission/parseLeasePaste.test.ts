import { expect, it } from 'vitest';
import { parseLeasePaste } from './parseLeasePaste';

const buildings = [{ id: 'a', name: '京华中心', former_names: ['京华大厦'] }, { id: 'b', name: '国贸广场' }];
const now = new Date(2026, 11, 3);
it('reads a spreadsheet header with explicit units and a single row, preserving a low monthly rent', () => {
  const result = parseLeasePaste('企业名称\t楼宇\t面积（㎡）\t表面租金（元/㎡/月）\t成交季度\n青岸科技\t京华大厦\t2,200\t15\t2026Q4', buildings, now);
  expect(result.notes).toEqual([]);
  expect(Object.fromEntries(result.values.map(v => [v.field, v.value]))).toEqual({ company: '青岸科技', new_building: '京华中心', area_sqm: 2200, face_rent: 15, period: '2026Q4' });
  expect(result.values.find(v => v.field === 'face_rent')?.unit).toBe('monthly');
});
it('recognizes self-describing cells of a single row without guessing a bare amount', () => {
  const result = parseLeasePaste('青岸有限公司\t京华中心\t1200㎡\t35\t续租', buildings, now);
  expect(result.values.map(v => v.field).sort()).toEqual(['area_sqm','company','demand_type','new_building']);
});
it('holds back ambiguous buildings, month/day, competing areas, forbidden quarters and multiple records', () => {
  const result = parseLeasePaste('京华中心、国贸广场；面积：1000㎡；面积：2000㎡；表面租金：8；2020Q1', buildings, now);
  expect(result.values).toEqual([]);
  expect(result.notes).toHaveLength(4);
  expect(parseLeasePaste('企业\t面积\n甲\t100\n乙\t200', buildings).values).toEqual([]);
  expect(parseLeasePaste('面积：800至1000㎡', buildings).values).toEqual([]);
});

it('flags labeled quantities lacking units beside other confident fields', () => {
  const result = parseLeasePaste('企业：青岸科技；面积：1000；租期：3', buildings, now);
  expect(result.values.map(v=>v.field)).toEqual(['company']);
  expect(result.notes).toHaveLength(2);
});

it('uses enabled demand aliases while omitting inactive terms from pasted records', () => {
  const types = [
    { name: '新租' as const, aliases: ['首次入驻'], enabled: true },
    { name: '续租' as const, aliases: ['续约'], enabled: false },
  ];
  const value = (term: string) => parseLeasePaste('需求类型：' + term, buildings, now, types).values.find(v => v.field === 'demand_type');
  expect(value('首次入驻')?.value).toBe('新租');
  expect(value('续租')).toBeUndefined();
  expect(value('续约')).toBeUndefined();
});
