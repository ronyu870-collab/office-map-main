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
  const money = (amount: number) => english
    ? 'CNY ' + number(amount, true)
    : Math.abs(amount) >= 100_000
      ? number(amount / 10_000, true) + ' 万元'
      : number(amount, true) + ' 元';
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
    const highest = rents[rents.length - 1];
    const label = commercialColumnLabel(columns[index(rentKey)], english);
    const unit = columns[index(rentKey)].unit;
    const isMonthly = unit === 'CNY/m2/month';
    const vacant = typeof cell(best, 'vacantArea') === 'number' ? metric(best, 'vacantArea') : undefined;
    let lead: string;
    if (rents.length >= 4) {
      const avg = rents.reduce((sum, item) => sum + item.value, 0) / rents.length;
      const dailySuffix = isMonthly
        ? t(`（约 ${number((avg * 12) / 365, true)} 元/㎡/天）`, ` (approx. CNY ${number((avg * 12) / 365, true)}/m²/day)`)
        : '';
      const gradeIdx = index('grade');
      const gradeABuildings = gradeIdx >= 0
        ? rents.filter(item => {
            const g = String(cell(item.i, 'grade') ?? '').trim().toUpperCase();
            return g === 'A' || g === '甲级' || g === 'GRADE A';
          })
        : [];
      const topGradeA = gradeABuildings.slice(0, 2).map(item => {
        const v = typeof cell(item.i, 'vacantArea') === 'number' ? metric(item.i, 'vacantArea') : undefined;
        return t(
          `${display(item.i, 'name')}（${metric(item.i, rentKey)}${v ? `，空置 ${v}` : ''}）`,
          `${display(item.i, 'name')} (${metric(item.i, rentKey)}${v ? `, ${v} vacant` : ''})`,
        );
      });
      const flagshipNote = topGradeA.length
        ? t(`其中甲级标的包括${topGradeA.join('、')}；`, `Grade A options include ${topGradeA.join(' and ')}; `)
        : '';
      lead = t(
        `本次共筛选 ${rents.length} 栋有效楼宇，${label}区间 ${number(rents[0].value)}–${number(highest.value)} ${commercialUnitLabel(unit, false)}，样本均值 ${number(avg, true)} ${commercialUnitLabel(unit, false)}${dailySuffix}。${flagshipNote}成本基准最低为${display(best, 'name')}（${metric(best, rentKey)}${vacant ? `，空置 ${vacant}` : ''}）。`,
        `${rents.length} buildings matched with ${label.toLowerCase()} ranging from ${number(rents[0].value)} to ${number(highest.value)} ${commercialUnitLabel(unit, true)} (mean ${number(avg, true)} ${commercialUnitLabel(unit, true)}${dailySuffix}). ${flagshipNote}${display(best, 'name')} has the lowest reported ${label.toLowerCase()} at ${metric(best, rentKey)}${vacant ? ` (${vacant} vacant)` : ''}.`,
      );
    } else {
      lead = t(display(best, 'name') + '的' + label + '为 ' + metric(best, rentKey) + (rents.length > 1 ? '，在可比样本中最低' : '') + (vacant ? '，空置面积为 ' + vacant : '') + '。',
        display(best, 'name') + ' has ' + (rents.length > 1 ? 'the lowest reported ' : 'a reported ') + label.toLowerCase() + ' of ' + metric(best, rentKey) + (vacant ? ', with ' + vacant + ' vacant' : '') + '.');
    }
    return { lead, keys: ['name', rentKey, 'vacantArea', 'vacancy', 'submarket', 'grade', 'totalArea'], chartKey: rentKey,
      tail: t('建议优先核对目标楼宇的同层连续可租面积、交付标准与免租/装补条款，再按统一租期口径比对总成本。全楼空置面积不直接等同于整层可得面积。',
        'Confirm contiguous space, handover specifications and rent-free or fit-out incentives, then compare total occupancy cost over the same term. Building-wide vacancy does not establish floor availability.') };
  }
  const key = ['value', 'current', 'vacancy', 'rentChange', 'vacancyChange', 'totalArea', 'area', 'vacantArea', 'rent_value', 'vacancy_value',
    ...columns.map(c => c.key)].find(k => ranked(k).length);
  let lead = unavailable;
  if (key) {
    const label = commercialColumnLabel(columns[index(key)], english);
    const points = rows.flatMap((_, i) => typeof cell(i, key) === 'number' ? [i] : []);
    const nameIdx = index('name');
    const periodIdx = index('period');
    if (nameIdx >= 0 && periodIdx >= 0) {
      const byGroup = new Map<string, number[]>();
      for (const i of points) {
        const g = display(i, 'name');
        if (g === '—') continue;
        byGroup.set(g, [...(byGroup.get(g) ?? []), i]);
      }
      if (byGroup.size >= 2) {
        const summaries = [...byGroup.entries()].slice(0, 4).map(([groupName, idxs]) => {
          const firstIdx = idxs[0];
          const lastIdx = idxs[idxs.length - 1];
          const firstPeriod = display(firstIdx, 'period');
          const lastPeriod = display(lastIdx, 'period');
          return firstIdx !== lastIdx && firstPeriod !== lastPeriod
            ? `${groupName}（${firstPeriod} ${metric(firstIdx, key)} → ${lastPeriod} ${metric(lastIdx, key)}）`
            : `${groupName}（${lastPeriod} ${metric(lastIdx, key)}）`;
        });
        lead = t(
          `本次对比 ${byGroup.size} 个片区的${label}走势：${summaries.join('、')}。`,
          `${label} trajectory across ${byGroup.size} submarkets: ${summaries.join('; ')}.`,
        );
      }
    }
    if (lead === unavailable) {
      const first = points[0], last = points.at(-1)!;
      const subject = ['name', 'grade'].map(k => display(last, k)).filter(v => v !== '—').join(' ');
      const sameSeries = ['name', 'grade'].every(k => cell(first, k) === cell(last, k));
      const periods = periodIdx >= 0 && sameSeries && first !== last && display(first, 'period') !== display(last, 'period');
      const before = periods ? display(first, 'period') + ' ' + metric(first, key) : key === 'current' && typeof cell(last, 'base') === 'number' ? metric(last, 'base') : '';
      lead = [subject, label, before && before + ' →', display(last, 'period') !== '—' ? display(last, 'period') : '', metric(last, key)]
        .filter(Boolean).join(' ') + t('。', '.');
    }
  }
  return { lead, chartKey: key, tail: t('核对各期样本覆盖和统计范围，再用同一批楼宇复核变化幅度。缺失值不按零计算。',
    'Check coverage and scope for each period, then compare the same buildings over time. Exclude missing values from the calculation.') };
}

export type BriefKpi = { label: string; value: string; sub?: string };

export function briefKpis({ rows, columns }: Projection, tableId: string, english: boolean): BriefKpi[] {
  const t = (zh: string, en: string) => (english ? en : zh);
  const idx = (key: string) => columns.findIndex(c => c.key === key);
  const numVals = (key: string) => {
    const i = idx(key);
    if (i < 0) return [];
    return rows.map(r => r[i]).filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
  };
  if (tableId === 'calculate_lease_economics') {
    const totals = numVals('totalTermCost');
    const netRents = numVals('netEffectiveRent');
    const deltas = numVals('deltaVsFirst');
    const cards: BriefKpi[] = [];
    if (rows.length) cards.push({ label: t('对比方案', 'Options'), value: t(`${rows.length} 套`, `${rows.length}`), sub: t('统一租期口径', 'Matched lease term') });
    if (totals.length) {
      const min = Math.min(...totals);
      cards.push({ label: t('最低全期总成本', 'Lowest Total Cost'), value: english ? `CNY ${number(min)}` : `${number(min / 10000, true)} 万元`, sub: t('含基本租金与物业', 'Incl. rent & service charge') });
    }
    if (netRents.length) {
      const minRent = Math.min(...netRents);
      cards.push({ label: t('最优净有效租金', 'Best Net Effective'), value: english ? `CNY ${number(minRent, true)}` : `${number(minRent, true)} 元/㎡/月`, sub: t(`约 ${number((minRent * 12) / 365, true)} 元/㎡/天`, `~CNY ${number((minRent * 12) / 365, true)}/m²/day`) });
    }
    if (deltas.length >= 2) {
      const spread = Math.max(...deltas) - Math.min(...deltas);
      if (spread >= 1) cards.push({ label: t('方案最大价差', 'Max Cost Spread'), value: english ? `CNY ${number(spread)}` : `${number(spread / 10000, true)} 万元`, sub: t('全租期可节省空间', 'Potential term saving') });
    }
    return cards.slice(0, 4);
  }
  const rentKey = ['netEffectiveRent', 'rent', 'ask'].find(key => numVals(key).length > 0);
  if (rentKey && idx('name') >= 0 && idx('period') < 0) {
    const rents = numVals(rentKey);
    const vacants = numVals('vacantArea');
    const unit = columns[idx(rentKey)].unit;
    const isMonthly = unit === 'CNY/m2/month';
    const avg = rents.reduce((a, b) => a + b, 0) / rents.length;
    const min = Math.min(...rents);
    const max = Math.max(...rents);
    const cards: BriefKpi[] = [
      { label: t('有效标的', 'Matched Buildings'), value: t(`${rows.length} 栋`, `${rows.length}`), sub: t('正式季度数据', 'Formal quarterly data') },
      { label: t('样本均价', 'Mean Rent'), value: english ? `CNY ${number(avg, true)}` : `${number(avg, true)} 元/㎡/${isMonthly ? '月' : '天'}`,
        sub: isMonthly ? t(`折合 ${number((avg * 12) / 365, true)} 元/㎡/天`, `~CNY ${number((avg * 12) / 365, true)}/m²/day`) : undefined },
      { label: t('租金区间', 'Rent Range'), value: `${number(min)}–${number(max)}`, sub: commercialUnitLabel(unit, english) || undefined },
    ];
    if (vacants.length) {
      const totalVacant = vacants.reduce((a, b) => a + b, 0);
      const maxVacant = Math.max(...vacants);
      cards.push({
        label: t('合计空置体量', 'Total Vacancy'),
        value: totalVacant >= 10000 && !english ? `${number(totalVacant / 10000, true)} 万㎡` : `${number(totalVacant)} m²`,
        sub: t(`单楼最高 ${number(maxVacant)} ㎡`, `Max ${number(maxVacant)} m²`),
      });
    }
    return cards.slice(0, 4);
  }
  // Multi-period or multi-submarket market trend / metrics KPIs
  const metricKey = ['value', 'netEffectiveRent', 'rent_value', 'vacancy', 'vacancy_value'].find(k => numVals(k).length > 0);
  if (metricKey && (idx('period') >= 0 || idx('name') >= 0)) {
    const mIdx = idx(metricKey);
    const nIdx = idx('name');
    const pIdx = idx('period');
    const unit = columns[mIdx].unit;
    const isRatio = unit === 'ratio';
    const isMonthly = unit === 'CNY/m2/month';
    const validRows = rows.filter(r => typeof r[mIdx] === 'number' && Number.isFinite(r[mIdx] as number));
    if (!validRows.length) return [];
    const groups = nIdx >= 0 ? [...new Set(validRows.map(r => String(r[nIdx] ?? '')).filter(Boolean))] : [];
    const periods = pIdx >= 0 ? [...new Set(validRows.map(r => String(r[pIdx] ?? '')).filter(Boolean))] : [];
    const fmtVal = (v: number) => isRatio
      ? `${number(v * 100, false)}%`
      : english ? `CNY ${number(v, true)}` : `${number(v, true)} ${commercialUnitLabel(unit, false) || ''}`.trim();
    // Pick latest observation per group for clean comparison
    const latestByGroup = groups.map(g => {
      const gRows = validRows.filter(r => String(r[nIdx] ?? '') === g);
      const last = gRows[gRows.length - 1];
      return { name: g, value: last[mIdx] as number, period: pIdx >= 0 ? String(last[pIdx] ?? '') : '' };
    });
    const sorted = [...(latestByGroup.length ? latestByGroup : validRows.map(r => ({
      name: nIdx >= 0 ? String(r[nIdx] ?? '') : '',
      value: r[mIdx] as number,
      period: pIdx >= 0 ? String(r[pIdx] ?? '') : '',
    })))].sort((a, b) => a.value - b.value);
    const low = sorted[0];
    const high = sorted[sorted.length - 1];
    const avg = sorted.reduce((s, item) => s + item.value, 0) / sorted.length;
    const cards: BriefKpi[] = [];
    if (groups.length >= 2) {
      cards.push({
        label: t('对比片区', 'Submarkets'),
        value: t(`${groups.length} 个`, `${groups.length}`),
        sub: periods.length >= 2 ? `${periods[0]}–${periods[periods.length - 1]}` : periods[0] || undefined,
      });
    } else if (periods.length >= 2) {
      cards.push({
        label: t('监测周期', 'Periods'),
        value: t(`${periods.length} 季`, `${periods.length} Qtrs`),
        sub: `${periods[0]}–${periods[periods.length - 1]}`,
      });
    }
    cards.push({
      label: isRatio ? t('最高空置水平', 'Highest Vacancy') : t('最高租金标杆', 'Top Benchmark'),
      value: fmtVal(high.value),
      sub: [high.name, high.period].filter(Boolean).join(' · ') || undefined,
    });
    if (sorted.length >= 2) {
      cards.push({
        label: isRatio ? t('最低空置水平', 'Lowest Vacancy') : t('最低租金基准', 'Lowest Baseline'),
        value: fmtVal(low.value),
        sub: [low.name, low.period].filter(Boolean).join(' · ') || undefined,
      });
      cards.push({
        label: isRatio ? t('样本均值', 'Average Rate') : t('样本均价', 'Mean Level'),
        value: fmtVal(avg),
        sub: isMonthly
          ? t(`折合 ${number((avg * 12) / 365, true)} 元/㎡/天`, `~CNY ${number((avg * 12) / 365, true)}/m²/day`)
          : t(`区间差 ${isRatio ? `${number((high.value - low.value) * 100, false)} pct` : number(high.value - low.value, true)}`, `Spread ${isRatio ? `${number((high.value - low.value) * 100, false)} pp` : number(high.value - low.value, true)}`),
      });
    }
    return cards.slice(0, 4);
  }
  return [];
}
