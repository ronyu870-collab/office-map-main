import type { commercialData, Edition } from './commercialExcel';
import { commercialCellText, commercialColumnLabel, commercialGroupLabel, commercialUnitLabel } from './commercialLocale';

type Projection = Pick<ReturnType<typeof commercialData>, 'columns' | 'rows'>;
type Row = Projection['rows'][number];
const number = (n: number, cents = false) => n.toLocaleString('en-US', {
  minimumFractionDigits: cents ? 2 : 0, maximumFractionDigits: 2,
});

export function briefCell(value: Row[number], column: Projection['columns'][number], english: boolean, index: number, edition: Edition = 'client') {
  if (value == null) return '—';
  if (english && typeof value === 'string' && (column.key === 'group' || column.key === 'industry')) {
    return commercialGroupLabel(value, column.key === 'industry') ?? (edition === 'internal' ? value : 'Group ' + (index + 1));
  }
  if (typeof value === 'string') return commercialCellText(value, column.key, english,
    column.key === 'name' ? 'Option ' + (index + 1) : '—', edition);
  if (column.unit === 'ratio') return number(value * 100) + '%';
  return number(value, column.unit === 'CNY');
}

// Only the approved projection enters these comparisons. Never infer missing prices or aggregate hidden groups.
export function briefInsights({ rows, columns }: Projection, tableId: string, english: boolean) {
  const t = (zh: string, en: string) => english ? en : zh;
  const index = (key: string) => columns.findIndex(c => c.key === key);
  const cell = (i: number, key: string) => rows[i]?.[index(key)];
  const display = (i: number, key: string) => index(key) < 0 ? '—' : briefCell(cell(i, key), columns[index(key)], english, i);
  const ranked = (key: string) => rows.flatMap((_, i) => {
    const value = cell(i, key);
    return typeof value === 'number' ? [{ i, value }] : [];
  }).sort((a, b) => a.value - b.value);
  const metric = (i: number, key: string) => {
    const unit = columns[index(key)].unit;
    return [display(i, key), unit === 'ratio' ? '' : commercialUnitLabel(unit, english)].filter(Boolean).join(' ');
  };
  const money = (amount: number) => english ? 'CNY ' + number(amount, true) : number(amount, true) + ' 元';
  const unavailable = t('现有资料缺少可核对的数值，暂不能判断方案优劣。', 'The available figures are insufficient to rank the options.');
  if (tableId === 'calculate_lease_economics') {
    const keys = ['name', 'faceMonthlyRent', 'netEffectiveRent', 'totalTermCost', 'deltaVsFirst'];
    const [best, next] = ranked('totalTermCost');
    const tail = t('请业主书面确认免租与装修期的起止日、租金递增和物业费计收方式，再按最终报价复算全期成本。',
      'Confirm the rent-free and fit-out dates, escalation schedule and service charges in writing, then rerun the comparison on the final offers.');
    if (!best || typeof cell(best.i, 'name') !== 'string') return { keys, lead: unavailable, tail };
    const name = display(best.i, 'name');
    const rent = cell(best.i, 'netEffectiveRent');
    // Subtract before formatting, as in Excel. The server delta preserves sub-cent precision.
    const delta = (i: number) => cell(i, 'deltaVsFirst');
    const from = delta(best.i), to = next && delta(next.i);
    const saving = next && (typeof from === 'number' && typeof to === 'number' ? to - from : next.value - best.value);
    const meaningful = saving && saving >= 0.01;
    const first = meaningful ? t('按全期成本，建议优先考虑' + name, 'We recommend ' + name + ' on cost grounds.') : name;
    const rentText = typeof rent === 'number'
      ? t('，净有效租金为 ' + number(rent, true) + ' 元/㎡/月', (meaningful ? ' Net effective rent is ' : ' has a net effective rent of ') + 'CNY ' + number(rent, true) + '/m²/mo.') : '';
    const total = t('，全期总成本为 ' + money(best.value), (rentText || meaningful ? ' Total occupancy cost is ' : ' has a total occupancy cost of ') + money(best.value));
    const difference = !next ? '' : saving && saving < 0.01
      ? t('，与' + display(next.i, 'name') + '相差不足一分', ', within CNY 0.01 of ' + display(next.i, 'name'))
      : saving ? t('，比' + display(next.i, 'name') + '节省 ' + money(saving), ', saving ' + money(saving) + ' versus ' + display(next.i, 'name'))
      : t('，与' + display(next.i, 'name') + '并列', ', tied with ' + display(next.i, 'name'));
    return { keys, lead: first + rentText + total + difference + t('。', '.'), tail, chartKey: 'totalTermCost' };
  }
  if (tableId === 'compare_brochure_clauses') {
    const keys = ['name', 'management', 'hvac', ...columns.map(c => c.key).filter(k => !['name', 'management', 'hvac'].includes(k))];
    const charges = rows.flatMap((_, i) => {
      const fee = display(i, 'management');
      return fee === '—' ? [] : [display(i, 'name') + ' ' + fee.replace(/[.。]$/, '')];
    });
    const hvac = rows.flatMap((_, i) => display(i, 'hvac') === '—' ? [] : [display(i, 'name') + ' ' + display(i, 'hvac').replace(/[.。]$/, '')]);
    const facts = charges.length ? charges : hvac;
    const lead = facts.length ? facts.slice(0, 2).join(t('。', '. ')) + t('。', '.')
      : t('未明确列入物业费的服务不能按免费处理，需逐项核实收费范围。', 'Do not assume that services omitted from the service charge are free.');
    if (index('management') < 0 && index('hvac') < 0) {
      return { keys, lead: t('签约前需逐项核实楼书约定的适用范围与交付条件。', 'Confirm the scope and handover conditions of the brochure terms before signing.'),
        tail: t('请业主对照最新楼书和租约附件，书面确认交付标准、例外条款与单独收费项目。',
          'Ask the landlord to confirm the handover specifications, exclusions and separate charges against the latest brochure and lease schedules.') };
    }
    return { keys, lead, tail: t('请物业书面核实标准空调时段、加时费按区还是按层收取，以及每次最低计费时长，再据此估算加班费用。',
      'Ask management to confirm standard HVAC hours, whether overtime is billed per zone or per floor, and the minimum chargeable hours per session.') };
  }
  if (tableId === 'lease-research' || columns.some(c => c.unit === 'transaction_count')) {
    const largest = ranked('count').at(-1);
    const group = largest && display(largest.i, 'group');
    const area = largest && typeof cell(largest.i, 'area') === 'number' ? metric(largest.i, 'area') : undefined;
    const lead = largest ? t((group && group !== '—' ? group : '已披露样本') + '录得 ' + number(largest.value) + ' 笔成交' + (area ? '，披露成交面积 ' + area : '') + '。',
      (group && group !== '—' ? group : 'The sample') + ' recorded ' + number(largest.value) + ' transactions' + (area ? ' covering ' + area : '') + '.') : unavailable;
    return { lead, tail: t('核对成交日期、面积披露率与大宗交易占比，再选取可比租约。成交面积不等于净吸纳量。',
      'Check transaction dates, area coverage and the share of large deals before selecting comparable leases. Take-up differs from net absorption.'), chartKey: 'count' };
  }
  const rentKey = ['netEffectiveRent', 'rent', 'ask'].find(key => ranked(key).length);
  if (rentKey && index('name') >= 0 && index('period') < 0) {
    const rents = ranked(rentKey);
    const best = rents[0].i;
    const label = commercialColumnLabel(columns[index(rentKey)], english);
    const vacant = typeof cell(best, 'vacantArea') === 'number' ? metric(best, 'vacantArea') : undefined;
    const lead = t(display(best, 'name') + '的' + label + '为 ' + metric(best, rentKey) + (rents.length > 1 ? '，在可比样本中最低' : '') + (vacant ? '，空置面积为 ' + vacant : '') + '。',
      display(best, 'name') + ' has ' + (rents.length > 1 ? 'the lowest reported ' : 'a reported ') + label.toLowerCase() + ' of ' + metric(best, rentKey) + (vacant ? ', with ' + vacant + ' vacant' : '') + '.');
    return { lead, keys: ['name', rentKey, 'vacantArea', 'vacancy', 'submarket', 'grade', 'totalArea'], chartKey: rentKey,
      tail: t('先核对同层连续可租面积和交付日，再按相同租期比较报价。全楼空置面积不能直接视为可用整层面积。',
        'Confirm contiguous space and handover dates, then compare offers over the same term. Building-wide vacancy does not establish floor availability.') };
  }
  const key = ['value', 'current', 'vacancy', 'rentChange', 'vacancyChange', 'totalArea', 'area', 'vacantArea', 'rent_value', 'vacancy_value',
    ...columns.map(c => c.key)].find(k => ranked(k).length);
  let lead = unavailable;
  if (key) {
    const label = commercialColumnLabel(columns[index(key)], english);
    const points = rows.flatMap((_, i) => typeof cell(i, key) === 'number' ? [i] : []);
    const first = points[0], last = points.at(-1)!;
    const subject = ['name', 'grade'].map(k => display(last, k)).filter(v => v !== '—').join(' ');
    const sameSeries = ['name', 'grade'].every(k => cell(first, k) === cell(last, k));
    const periods = index('period') >= 0 && sameSeries && first !== last && display(first, 'period') !== display(last, 'period');
    const before = periods ? display(first, 'period') + ' ' + metric(first, key) : key === 'current' && typeof cell(last, 'base') === 'number' ? metric(last, 'base') : '';
    lead = [subject, label, before && before + ' →', display(last, 'period') !== '—' ? display(last, 'period') : '', metric(last, key)]
      .filter(Boolean).join(' ') + t('。', '.');
  }
  return { lead, chartKey: key, tail: t('核对各期样本覆盖和统计范围，再用同一批楼宇复核变化幅度。缺失值不按零计算。',
    'Check coverage and scope for each period, then compare the same buildings over time. Exclude missing values from the calculation.') };
}
