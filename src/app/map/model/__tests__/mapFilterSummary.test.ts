import type { BuildingWithMetrics } from '@/src/types';
import { expect, it } from 'vitest';
import { buildActiveFilterChips, createDefaultFilterState, formatCompactFilterChipLabel } from '../mapDomain';
import { filterBuildings } from '@/src/utils/filterBuildings';

it('describes text matching as containment while keeping numeric comparison and individual removal scoped', () => {
  const state = {...createDefaultFilterState(),numericFilters:[
    {id:'owner',field:'owner' as const,operator:'=' as const,value:'资产管理'},
    {id:'rent',field:'net_effective_rent' as const,operator:'>=' as const,value:120},
  ]};
  const building: BuildingWithMetrics={id:'a',name:'甲楼',district:'朝阳区',submarket:'CBD',grade:'A',leed_certification:'Gold',owner:'北京资产管理有限公司',city:'北京',location_lng:116.46,location_lat:39.91,completion_year:'2020',metrics:[{id:'m',building_id:'a',total_area:1000,asking_rent:150,face_rent:150,management_fee:10,rent_free_period:0,vacancy_rate:.1,vacant_area:100,is_locked:true,is_draft:false,record_year:2026,record_quarter:3,net_effective_rent:146}]};
  expect(filterBuildings([building],state)).toHaveLength(1);
  const chips=buildActiveFilterChips(state);
  expect(chips.find(chip=>chip.id==='numeric-owner')?.label).toBe('项目业主 含 资产管理');
  expect(chips.find(chip=>chip.id==='numeric-rent')?.label).toBe('净有效租金 >= 120');
  expect(chips.find(chip=>chip.id==='numeric-owner')?.patch.numericFilters).toEqual([state.numericFilters[1]]);
});

it('names a single selected submarket and independently restores excluded future supply', () => {
  const defaults = createDefaultFilterState();
  const state = { ...defaults, submarkets: ['CBD'], showFutureSupply: false, futureSupplyGrades: [], futureSupplyYears: [] };
  const chips = buildActiveFilterChips(state);
  expect(chips.map(chip => chip.label)).toEqual(['子市场：CBD', '不含未来供应']);
  const restored = { ...state, ...chips.find(chip => chip.id === 'futureSupply')!.patch };
  expect(restored.futureSupplyGrades).toEqual(defaults.futureSupplyGrades);
  expect(restored.futureSupplyYears).toEqual(defaults.futureSupplyYears);
  expect(buildActiveFilterChips(restored).map(chip => chip.label)).toEqual(['子市场：CBD']);
});

it.each([
  ['submarkets', '子市场：金融街', '金融街'],
  ['submarkets', '子市场：CBD、金融街', 'CBD、金融街'],
  ['submarkets', '子市场：CBD、金融街 等 3 项', 'CBD等3个子市场'],
  ['submarkets', '子市场：其他', '子市场：其他'],
  ['submarkets', '子市场：未选择', '子市场：未选择'],
  ['districts', '行政区：朝阳区', '朝阳区'],
  ['districts', '行政区：未选择', '行政区：未选择'],
  ['projectTypes', '项目类型：甲级写字楼', '甲级写字楼'],
  ['projectTypes', '项目类型：未选择', '类型：未选择'],
  ['leeds', 'LEED：铂金', 'LEED 铂金'],
  ['subway', '地铁：地铁1号线 · 国贸 · 1km', '1号线 · 国贸 · 1km'],
  ['subway', '地铁：首都机场线', '首都机场线'],
  ['numeric-rent', '净有效租金 >= 200', '租金 >= 200'],
  ['numeric-owner', '项目业主 含 XX', '业主含 XX'],
  ['numeric-property', '物业公司 含 XX', '物业含 XX'],
  ['numeric-vacancy', '空置率 >= 10', '空置率 >= 10'],
  ['boundaries', '行政区边界', '行政区边界'],
  ['futureSupply', '不含未来供应', '不含未来供应'],
])('formats %s for the toolbar while keeping the source label %s', (id, label, expected) => {
  const chip = { id, label, patch: {} };
  expect(formatCompactFilterChipLabel(chip)).toBe(expected);
  expect(chip.label).toBe(label);
});
