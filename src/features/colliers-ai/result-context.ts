const metrics: Readonly<Record<string, string>> = {
  rent: '净有效租金', netEffectiveRent: '净有效租金', vacancy: '空置率', totalArea: '季度总面积',
  vacantArea: '空置面积', height: '楼高', floors: '楼层数', parking: '停车位',
};
const grades: Readonly<Record<string, string>> = { a: '甲级（含超甲级）', b: '乙级', park: '产业园' };
const categories: Readonly<Record<string, string>> = { office: '写字楼', business_park: '产业园' };

export function resultContext(input: unknown) {
  const fields = input && typeof input === 'object' ? input as Record<string, unknown> : {};
  const names = (value: unknown) => Array.isArray(value) ? value.filter((name): name is string => typeof name === 'string').join('、') : '';
  const selected = fields.buildingIds ?? fields.building_ids ?? fields.ids;
  const buildings = Array.isArray(selected) && selected.length ? `所选 ${selected.length} 栋楼宇`
    : typeof fields.building_id === 'string' ? '所选楼宇' : '';
  const metric = fields.metric ?? fields.field;
  const selectedMetrics = Array.isArray(fields.metrics) ? [...new Set(fields.metrics.flatMap(value =>
    typeof value === 'string' && Object.hasOwn(metrics, value) ? [metrics[value]] : []))].join('、') : '';
  const minUnit = typeof fields.minUnitArea === 'number' ? fields.minUnitArea : undefined;
  const maxUnit = typeof fields.maxUnitArea === 'number' ? fields.maxUnitArea : undefined;
  const unitArea = minUnit !== undefined && maxUnit !== undefined ? `单元 ${minUnit}–${maxUnit} ㎡`
    : minUnit !== undefined ? `单元 ≥ ${minUnit} ㎡` : maxUnit !== undefined ? `单元 ≤ ${maxUnit} ㎡` : '';
  const scope = [names(fields.submarkets), names(fields.districts),
    typeof fields.grade === 'string' && grades[fields.grade],
    typeof fields.category === 'string' && categories[fields.category],
    names(fields.industries), buildings,
    typeof fields.from === 'string' && typeof fields.to === 'string' && `${fields.from} 至 ${fields.to}`,
    unitArea, typeof fields.minFloorVacantArea === 'number' && `同层空置 ≥ ${fields.minFloorVacantArea} ㎡`,
  ].filter(Boolean).join(' · ');
  return { metric: selectedMetrics || (typeof metric === 'string' ? metrics[metric] : undefined), scope: scope || '当前获权范围' };
}
