type Source = 'brochure' | 'metric' | 'building';
type Kind = 'text' | 'number' | 'percent' | 'boolean' | 'date';
export type Field = { key: string; label: string; source: Source; unit?: string; kind: Kind };
type Group = { label: string; fields: Field[] };
const f = (key: string, label: string, source: Source, unit?: string, kind: Kind = 'text'): Field => ({ key, label, source, unit, kind });

export const GROUPS: Group[] = [
  { label: '项目定位', fields: [
    f('name_cn', '项目名称', 'brochure'), f('name_en', '英文名称', 'brochure'), f('developer', '开发商', 'brochure'),
    f('district', '行政区', 'building'), f('submarket', '子市场', 'building'), f('address', '地址', 'brochure'),
    f('grade', '项目等级', 'building'), f('completion_date', '竣工日期', 'brochure', undefined, 'date'),
  ] },
  { label: '市场经营数据', fields: [
    f('net_effective_rent', '净有效租金', 'metric', '元/㎡/月', 'number'), f('asking_rent', '报价租金', 'metric', '元/㎡/月', 'number'),
    f('face_rent', '表面租金', 'metric', '元/㎡/月', 'number'), f('management_fee', '物业费', 'metric', '元/㎡/月', 'number'),
    f('rent_free_period', '免租期', 'metric', '月', 'number'), f('vacancy_rate', '空置率', 'metric', '%', 'percent'),
    f('vacant_area', '空置面积', 'metric', '㎡', 'number'), f('total_area', '总面积', 'metric', '㎡', 'number'),
  ] },
  { label: '面积与规模', fields: [
    f('gfa_total', '总建筑面积', 'brochure', '㎡', 'number'), f('gfa_office', '办公面积', 'brochure', '㎡', 'number'),
    f('gfa_retail', '商业面积', 'brochure', '㎡', 'number'), f('standard_floor_area', '标准层面积', 'brochure', '㎡', 'number'),
  ] },
  { label: '建筑参数', fields: [
    f('building_height', '建筑高度', 'brochure', 'm', 'number'), f('building_floors', '总楼层', 'brochure', undefined, 'number'),
    f('floors_above', '地上层数', 'brochure', undefined, 'number'), f('floors_below', '地下层数', 'brochure', undefined, 'number'),
    f('floor_height', '层高', 'brochure', 'm', 'number'), f('clear_height', '净高', 'brochure', 'm', 'number'),
    f('raised_floor_cm', '架空地板', 'brochure', 'cm', 'number'), f('efficiency_rate', '得房率', 'brochure', '%', 'percent'),
    f('column_free', '无柱设计', 'brochure', undefined, 'boolean'), f('depth', '进深', 'brochure', 'm', 'number'),
    f('column_spacing', '柱距', 'brochure', 'm', 'number'),
  ] },
  { label: '结构与交付', fields: [
    f('floor_load_office', '办公区荷载', 'brochure', 'kg/㎡', 'number'), f('floor_load_equipment', '设备区荷载', 'brochure', 'kg/㎡', 'number'),
    f('facade_type', '幕墙类型', 'brochure'), f('delivery_standard', '交付标准', 'brochure'), f('removable_floor', '可拆卸楼板', 'brochure', undefined, 'boolean'),
  ] },
  { label: '绿色与认证', fields: [
    f('leed_certification', 'LEED 认证', 'brochure'), f('well_certification', 'WELL 认证', 'brochure'),
    f('green_building_standard', '绿色建筑标准', 'brochure'), f('green_power', '绿色电力', 'brochure', undefined, 'boolean'),
  ] },
  { label: '交通与物业', fields: [
    f('metro_access', '地铁通达', 'brochure'), f('property_management', '物业公司', 'brochure'),
    f('restrooms_per_floor', '每层卫生间', 'brochure', undefined, 'number'),
  ] },
  { label: '电梯与停车', fields: [
    f('elevator_passenger', '客梯', 'brochure', '台', 'number'), f('elevator_zones', '电梯分区', 'brochure'),
    f('elevator_vip', 'VIP 梯', 'brochure', '台', 'number'), f('elevator_freight', '货梯', 'brochure', '台', 'number'),
    f('parking_total', '总车位', 'brochure', '个', 'number'), f('parking_above', '地上车位', 'brochure', '个', 'number'),
    f('parking_underground_floor', '地下停车层', 'brochure', '层', 'number'), f('parking_underground', '地下车位', 'brochure', '个', 'number'),
    f('parking_charging', '充电桩', 'brochure', '个', 'number'),
  ] },
  { label: '机电与空调', fields: [
    f('power_system', '供电系统', 'brochure'), f('power_source', '供电来源', 'brochure'), f('power_backup_generator', '备用发电机', 'brochure'),
    f('telecom_provider', '电信运营商', 'brochure'), f('hvac_system', '空调系统', 'brochure'),
    f('hvac_fresh_air_capacity', '新风量', 'brochure', 'm³/h/人', 'number'), f('hvac_pm25_purification', 'PM2.5 净化', 'brochure', undefined, 'boolean'),
    f('hvac_hours', '空调供应时间', 'brochure'), f('hvac_cooling_water_24h', '24 小时冷却水', 'brochure', undefined, 'boolean'),
  ] },
];

const FIELDS = GROUPS.flatMap((group) => group.fields);
export const FIELD_MAP = new Map(FIELDS.map((item) => [item.key, item]));
