import { formatUnitLabel } from './client/types';

const englishUnits: Record<string, string> = {
  ratio: '%', percent: '%', percentage_point: 'pp', '百分点': 'pp',
  CNY: 'CNY', '元': 'CNY',
  m2: 'm²', '㎡': 'm²', '平方米': 'm²', '米': 'm',
  month: 'mo', months: 'mo', '月': 'mo', '个月': 'mo',
  floor: 'floors', '层': 'floors', space: 'spaces', '个': 'units',
  building_count: 'buildings', '栋': 'buildings', transaction_count: 'transactions', '笔': 'transactions',
  'CNY/m2/day': 'CNY/m²/day', '元/㎡/天': 'CNY/m²/day', '元/平方米/天': 'CNY/m²/day',
  'CNY/m2/month': 'CNY/m²/mo', 'CNY/m2/mo': 'CNY/m²/mo',
  '元/㎡/月': 'CNY/m²/mo', '元/平方米/月': 'CNY/m²/mo',
  'CNY/month': 'CNY/mo', '元/月': 'CNY/mo',
};

export function commercialUnitLabel(unit: string | null | undefined, english = false): string {
  if (!english) return formatUnitLabel(unit);
  if (!unit) return '';
  const key = unit.replaceAll('m²', 'm2').replace(/\s+/g, '');
  return englishUnits[key] ?? (/\p{Script=Han}/u.test(unit) ? '' : unit);
}
