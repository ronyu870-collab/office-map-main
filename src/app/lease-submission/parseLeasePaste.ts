import type { SystemConfig } from '@/src/lib/system-config/schema';
import { getAvailableLeasePeriods, monthlyRent } from './leaseEntryModel';

export type PasteField = 'company' | 'new_building' | 'area_sqm' | 'face_rent' | 'effective_rent' | 'lease_term_months' | 'demand_type' | 'period';
export type RentUnit = 'daily' | 'monthly';
export type PasteValue = { field: PasteField; value: string | number; display: string; unit?: RentUnit; buildingId?: string };
type Building = { id: string; name: string; former_names?: readonly string[] | null };

export const pasteLabels: Record<PasteField, string> = {
  company: '企业名称', new_building: '成交楼宇', area_sqm: '成交面积', face_rent: '表面租金',
  effective_rent: '净有效租金', lease_term_months: '租期', demand_type: '需求类型', period: '成交季度',
};

const labels = /(?:^|[\s，,;；、。])(?:企业名称|承租方|企业|客户|公司名称|成交楼宇|楼宇|项目|成交面积|面积|表面租金|净有效租金|有效租金|租金|租赁期限|租期|需求类型|成交季度|成交时间|季度)\s*[：:]/gu;
const amount = '(\\d+(?:,\\d{3})*(?:\\.\\d+)?)';
const numberOf = (value: string) => Number(value.replaceAll(',', ''));

export function parseLeasePaste(raw: string, buildings: readonly Building[], now = new Date(), demandTypes?: SystemConfig['industry_dictionary']['demand_types']) {
  const values = new Map<PasteField, PasteValue>();
  const blocked = new Set<PasteField>();
  const notes = new Set<string>();
  const add = (field: PasteField, value: string | number, display = String(value), extra: Partial<PasteValue> = {}) => {
    if (blocked.has(field)) return;
    const prev = values.get(field);
    if (prev && prev.display !== display) {
      values.delete(field);
      blocked.add(field);
      notes.add(pasteLabels[field] + '有多个值，请在表单中核对。');
    } else values.set(field, { field, value, display, ...extra });
  };
  const lines = raw.trim().split(/\r?\n/).filter(line => line.trim());
  let text = raw.trim();
  if (lines.length === 1 && text.includes('\t')) {
    // A single row has no column names. Only identify self-describing cells.
    text = lines[0].split('\t').map(cell => cell.trim()).join('；');
  } else if (lines.some(line => line.includes('\t'))) {
    const headers = lines[0].split('\t');
    const cells = lines[1]?.split('\t');
    if (lines.length !== 2 || cells?.length !== headers.length) {
      return { values: [], notes: ['从表格粘贴时，请选择表头和一条成交记录。'] };
    }
    text = headers.map((header, i) => {
      const unit = header.match(/[（(]([^）)]+)[）)]/);
      return header.replace(/[（(][^）)]+[）)]/g, '').trim() + '：' + cells[i].trim() + (unit ? ' ' + unit[1] : '');
    }).join('\n');
  }
  text = text.replace(/(表面租金|净有效租金|有效租金|租金)\s*(?=\d)/g, '；$1：');
  const starts = [...text.matchAll(labels)];
  const labeled = new Map<string, string[]>();
  starts.forEach((match, index) => {
    const label = match[0].replace(/^[\s，,;；、。]+|[\s：:]+$/gu, '');
    const value = text.slice(match.index + match[0].length, starts[index + 1]?.index ?? text.length).split(/[\n；;，。]/)[0].trim();
    if (value) labeled.set(label, [...(labeled.get(label) ?? []), value]);
  });
  for (const [name, entries] of labeled) for (const entry of entries) {
    if (/企业|客户|承租方|公司名称/.test(name)) add('company', entry);
    if (/楼宇|项目/.test(name)) {
      const choices = buildings.filter(b => [b.name, ...(b.former_names ?? [])].includes(entry));
      if (choices.length === 1 && buildings.filter(b => b.name === choices[0].name).length === 1)
        add('new_building', choices[0].name, choices[0].name, { buildingId: choices[0].id });
      else notes.add('楼宇“' + entry + '”未能唯一匹配，请在表单中选择。');
    }
    if (/租金/.test(name)) {
      const rent = entry.match(new RegExp('^' + amount + '\\s*(?:元|人民币)?\\s*(?:[/／·每]\\s*)?(?:平方米|平米|㎡|m²|m2|平)\\s*[/／·每]?\\s*(日|天|月)(?:\\s|$)'));
      if (name === '租金' || !rent) notes.add('租金需注明表面或净有效口径，以及元/㎡/日或元/㎡/月，请手动核对。');
      else {
        const unit: RentUnit = rent[2] === '月' ? 'monthly' : 'daily';
        const value = numberOf(rent[1]);
        const display = value + ' 元/㎡/' + (unit === 'monthly' ? '月' : '日（约 ' + monthlyRent(value, unit).toLocaleString('zh-CN', { maximumFractionDigits: 2 }) + ' 元/㎡/月）');
        add(name === '表面租金' ? 'face_rent' : 'effective_rent', value, display, { unit });
      }
    }
  }
  if (!values.has('company') && !blocked.has('company')) {
    for (const m of text.matchAll(/(?:^|[\s，,；;])([\p{Script=Han}A-Za-z（）()]{2,40}?(?:有限责任公司|股份有限公司|有限公司))(?=[\s，,；;在于]|$)/gu)) add('company', m[1]);
  }
  if (![...labeled.keys()].some(name => /楼宇|项目/.test(name))) {
    const choices = buildings.filter(b => [b.name, ...(b.former_names ?? [])].some(name => name && text.includes(name)));
    if (choices.length === 1 && buildings.filter(b => b.name === choices[0].name).length === 1)
      add('new_building', choices[0].name, choices[0].name, { buildingId: choices[0].id });
    else if (choices.length > 1) notes.add('原文涉及多栋楼宇，请在表单中选择成交楼宇。');
  }
  for (const match of text.matchAll(new RegExp('(?<![-.\\d])' + amount + '\\s*(?:平方米|平米|㎡|m²|m2|平)(?![／/每])', 'gi'))) {
    if (/(?:[-–—~～至到]|负)\s*$/.test(text.slice(0, match.index))) {
      notes.add('面积为范围或负数，请核对准确面积。'); blocked.add('area_sqm'); values.delete('area_sqm'); continue;
    }
    const area = numberOf(match[1]);
    if (area > 0 && area <= 1000000) add('area_sqm', area, area.toLocaleString('zh-CN') + ' ㎡');
  }
  for (const m of text.matchAll(/(?:租赁期限|租期)\s*[：:]?\s*(\d+(?:\.\d+)?)\s*(个月|月|年)/g)) {
    const months = Number(m[1]) * (m[2] === '年' ? 12 : 1);
    if (Number.isInteger(months) && months > 0) add('lease_term_months', months, months + ' 个月');
  }
  if (demandTypes) {
    for (const option of demandTypes) {
      if (option.enabled && [option.name, ...option.aliases].some(term => text.includes(term))) add('demand_type', option.name);
    }
  } else for (const m of text.matchAll(/新租|搬迁|扩租|续租/g)) add('demand_type', m[0]);
  for (const m of text.matchAll(/(?<!\d)(\d{4})\s*年?\s*(?:Q\s*([1-4])(?!\d)|第?([一二三四1-4])季度)/gi)) {
    const quarter = 'Q' + (m[2] || (Number(m[3]) || '一二三四'.indexOf(m[3]) + 1));
    if (getAvailableLeasePeriods(now, Number(m[1])).quarters.includes(quarter)) add('period', m[1] + quarter);
    else notes.add(m[1] + quarter + ' 超出可填报年份（2000–2050），请核对。');
  }
  const supplied = [...labeled.keys()];
  if (!values.has('area_sqm') && !blocked.has('area_sqm') && supplied.some(name => name.includes('面积')))
    notes.add('面积需为带平方米单位的正数，请核对。');
  if (!values.has('lease_term_months') && !blocked.has('lease_term_months') && supplied.some(name => name === '租期' || name === '租赁期限'))
    notes.add('租期需注明年或月，请核对。');
  if (!values.size && !notes.size) notes.add('未识别到可填字段，请补充企业、楼宇或带单位的面积。');
  return { values: [...values.values()], notes: [...notes] };
}
