import type { PitchChart } from './types';

export type CommercialTable = { headers: string[]; rows: string[][] };
const key = (value: string) => value.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();
const unitKey = (unit: string) => key(unit).replace(/\s+/g, '').replace(/^无单位$|^unitless$/u, '');
export const budgetLabel = /^(?:客户)?(?:预算(?:上限)?|目标线|budget(?: cap| limit)?|target line)(?:[（(][^）)]+[)）])?$/i;
const noUnit = '无单位';

export function header(text: string) {
  const match = /^(.+?)\s*[（(]([^()（）]+)[)）]$/u.exec(text);
  return match ? { label: match[1], unit: match[2] } : { label: text, unit: '' };
}

export function measure(text: string, columnUnit = '') {
  const match = /^([¥$€£])?\s*([+−-]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?)\s*([^\d\s].*)?$/u.exec(key(text));
  if (!match || match[1] && match[3]) return;
  const raw = match[2].replace(/,/g, '').replace('−', '-');
  const value = Number(raw);
  const unit = unitKey(match[1] || match[3] || columnUnit);
  const digits = raw.replace(/[^0-9]/g, '').replace(/^0+|0+$/g, '');
  if (!Number.isFinite(value) || digits.length > 15 || columnUnit && unit !== unitKey(columnUnit)
    || /^(?:e[+-]?\d+|[–—-]|\.)/i.test(unit) || /[^\p{L}\p{N}¥$€£%‰㎡²³./·^-]/u.test(unit)) return;
  return { value, unit };
}

const totalLabel = /^(?:加权(?:综合)?总分|综合总分|weighted (?:total|score))$/i;
export const weightLabel = /^(?:权重|维度权重|(?:criterion )?weight)(?:\s*[(（%％][^)]*[)）]?)?$/i;

export function weightedMatrix(table: CommercialTable) {
  const weightColumn = table.headers.findIndex((name, index) => index > 0 && weightLabel.test(name));
  const columns = table.headers.slice(1).flatMap((name, index) => index + 1 === weightColumn ? [] : [{ name, index: index + 1 }]);
  const total = table.rows.find(row => totalLabel.test(row[0]));
  const rows = table.rows.filter(row => row !== total);
  if (columns.length < 2 || columns.length > 4 || rows.length < 2 || rows.length > 6) return;
  const dimensions = rows.flatMap(row => {
    const inline = /^(.+?)\s*\(\s*(\d+(?:\.\d+)?)\s*%\s*\)$/u.exec(row[0].normalize('NFKC'));
    const amount = measure(weightColumn > 0 ? row[weightColumn] : inline ? inline[2] + '%' : '');
    if (!amount || !['', '%'].includes(amount.unit)) return [];
    const weight = !amount.unit && amount.value <= 1 && !table.headers[weightColumn]?.includes('%') ? amount.value * 100 : amount.value;
    return [{ label: weightColumn > 0 ? row[0] : inline![1].trim(), weight }];
  });
  if (dimensions.length !== rows.length || dimensions.some(item => item.weight <= 0)
    || new Set(dimensions.map(item => key(item.label))).size !== rows.length
    || new Set(columns.map(item => key(item.name))).size !== columns.length
    || Math.abs(dimensions.reduce((sum, item) => sum + item.weight, 0) - 100) > 1e-9) return;
  const options = columns.map(({ name, index }) => ({
    name, scores: rows.map(row => {
      const value = measure(row[index]);
      return value && ['', '分', 'points'].includes(value.unit) ? value.value : NaN;
    }),
  }));
  if (options.some(option => option.scores.some(score => !Number.isFinite(score) || score < 0 || score > 100))) return;
  const totals = options.map(option => dimensions.reduce((sum, { weight }, index) => sum + weight * option.scores[index] / 100, 0));
  if (total && totals.some((value, index) => {
    const authored = measure(total[columns[index].index]);
    return !authored || !['', '分', 'points'].includes(authored.unit) || Math.abs(value - authored.value) > .050000001;
  })) return;
  return { dimensions, options, totals };
}

const opening = /基准|期初|起点|年初|上年同期|原(?:始|报价|牌价)|毛(?:成本|收入)|未折|opening|starting|baseline|gross/i;
const closing = /目标(?!线)|期末|终点|净(?:支出|成本|利润|收入|收益)|实际(?:成本|支出|利润)|closing|ending|net (?:cost|profit|spend|revenue)/i;
export const bridgeHeading = /桥接|瀑布|降本桥|成本桥|利润桥|盈利桥|(?:成本|盈利|利润|营收|毛利|净利|支出).{0,7}(?:拆解|变动|拆分|构成)|waterfall|(?:expense|profit|cost|revenue) bridge/i;
const chartName = (item: { name: string; unit: string; values: number[] }) => ({ name: item.name, values: item.values });

export function waterfallTable(table: CommercialTable, title: string) {
  if (table.rows.length < 3) return;
  const budgetRow = table.rows.find(row => budgetLabel.test(row[0]));
  const rows = table.rows.filter(row => !budgetLabel.test(row[0]));
  const first = rows[0]?.[0], last = rows.at(-1)?.[0];
  if (!first || !last || !opening.test(first) || !closing.test(last)
    || !bridgeHeading.test(title) && !rows.slice(1, -1).some(row => /折让|装补|免租|discount|rebate|[+−-]\s*\d/i.test(row.join(' ')))) return;
  if (rows.length < 3 || rows.length > 8 || rows.slice(1, -1).some(row => /小计|中间(?:合计|总计)|subtotal/i.test(row[0]))) return { end: last };
  const cols = numericColumns({ ...table, rows });
  const col = cols.find(item => /金额|变化|变动|amount|value|change/i.test(item.name)) ?? (cols.length === 1 ? cols[0] : undefined);
  if (!col) return { end: last };
  const balanced = (values: number[]) => Math.abs(values.slice(0, -1).reduce((sum, value) => sum + value, 0) - values.at(-1)!) <= .5;
  // A deduction shown as an unsigned amount may be subtracted only when the authored closing value reconciles.
  const values = balanced(col.values) ? col.values : col.values.map((value, index) =>
    index > 0 && index < rows.length - 1 && value > 0 && !/^\s*[+＋]/.test(rows[index][col.index])
      && /折让|免租|装补|补贴抵扣|减免|discount|deduction|rebate/i.test(rows[index][0]) ? -value : value);
  if (!balanced(values)) return { end: last };
  const budget = budgetRow && measure(budgetRow[col.index], col.unit === noUnit ? '' : col.unit);
  const chart: PitchChart = {
    type: 'waterfall', unit: col.unit, categories: rows.map(row => row[0]), series: [{ name: col.name, values }],
    ...(budget && { budget: budget.value, budgetLabel: budgetRow[0] }),
  };
  return { end: last, chart };
}

export function balancedTableRows<T>(rows: readonly T[], capacity = 6): T[][] {
  if (!rows.length) return [];
  const pages = Math.ceil(rows.length / capacity);
  const min = Math.floor(rows.length / pages);
  const larger = rows.length % pages;
  let offset = 0;
  return Array.from({ length: pages }, (_, index) => {
    const end = offset + min + Number(index < larger);
    const page = rows.slice(offset, end);
    offset = end;
    return page;
  });
}

function numericColumns(table: CommercialTable) {
  return table.headers.slice(1).flatMap((raw, i) => {
    const index = i + 1;
    const { label: name, unit: displayUnit } = header(raw);
    const samples = table.rows.map(row => measure(row[index] ?? '', displayUnit));
    const unit = samples[0]?.unit;
    if (!table.rows.length || samples.some(item => !item || item.unit !== unit)) return [];
    return [{ index, name, unit: displayUnit || unit || noUnit, values: samples.map(item => item!.value) }];
  });
}

const time = /^(?:FY\s*)?(?:\d{4}\s*(?:年(?:第?[一二三四1-4]季(?:度)?|\d{1,2}月)?|Q[1-4]|[-/]\d{1,2})?|Q[1-4]|第?[一二三四1-4]季(?:度)?|(?:阶段|Phase)\s*[一二三四五1-9])(?:\s*(?:E|F|P|预计|预测))?(?:\s*[（(][^）)]+[)）])?$/i;
const composition = /供应|构成|组成|分区域|分产品|分业务|分渠道|结构|composition|breakdown|supply|mix/i;
const growth = /同比|环比|变动|增速|yoy|qoq|change|growth/i;
const totalColumn = /^(?:总计|合计|总量|全部|汇总|total)$/i;
const axesHeading = /定位|散点|气泡|坐标|positioning|scatter|bubble/i;
const radarHeading = /雷达|多维(?:能力|评估|对比)|能力评估|radar|capability assessment/i;

export function commercialTableCharts(table: CommercialTable, title: string): PitchChart[] {
  if (!table.rows.length || table.rows.length > 8) return [];
  const categories = table.rows.map(row => row[0]);
  if (new Set(categories.map(key)).size !== categories.length) return [];
  const numeric = numericColumns(table);
  const unit = header(title).unit;
  if (/^(?:[%％]|人|组|件|[万亿]?元|万?平方米|万?㎡|元[／/]㎡[／/]月|USD|CNY|sqm)$/iu.test(unit)
    && numeric.every(col => col.unit === noUnit)) {
    for (const column of numeric) column.unit = unit.normalize('NFKC') === '%' ? '%' : unit;
  }
  const cols = numeric.filter(col => !totalColumn.test(col.name));
  if (!cols.length) return [];
  const base = { categories };
  const labels = cols.map(col => col.name).join(' ');
  const spatial = /租金|rent/i.test(labels) && /空置|vacancy/i.test(labels) && /存量|stock/i.test(labels);
  const portfolio = /规模|收入|revenue|size/i.test(labels) && /增速|增长|growth/i.test(labels) && /利润|profit/i.test(labels);
  if (categories.length >= 2 && !categories.every(name => time.test(name)) && cols.length >= 2 && (axesHeading.test(title) || spatial || portfolio)) {
    const x = cols.find(item => /空置率|增速|增长率|vacancy|growth/i.test(item.name)) ?? cols[0];
    const other = cols.filter(col => col !== x);
    const y = other.find(item => /租金|规模|rent|revenue/i.test(item.name)) ?? other[0];
    const third = other.find(item => item !== y);
    const size = third && third.values.every(value => value >= 0) && third.values.some(value => value > 0) ? third : undefined;
    return [{ ...base, type: size ? 'bubble' : 'scatter', unit: y.unit, series: [chartName(y)], xAxis: x, size }];
  }
  if (categories.length >= 3 && cols.length <= 3 && new Set(cols.map(item => item.unit)).size === 1
    && cols.every(item => item.values.every(value => value >= 0)) && (radarHeading.test(title) || /能力维度|评估维度|评估指标|capabilit/i.test(table.headers[0]))) {
    return [{ ...base, type: 'radar', unit: cols[0].unit, series: cols.map(chartName) }];
  }
  if (categories.length >= 2 && categories.every(name => time.test(name))) {
    if (composition.test(title)) {
      const missingColumn = table.headers.slice(1).some((raw, index) =>
        !numeric.some(col => col.index === index + 1) && !/备注|说明|解读|comment|note/i.test(raw));
      if (missingColumn) return [];
      for (const total of numeric.filter(col => totalColumn.test(col.name))) {
        if (cols.some(col => col.unit !== total.unit) || total.values.some((value, row) =>
          Math.abs(value - cols.reduce((sum, col) => sum + col.values[row], 0)) > 1e-8)) return [];
      }
    }
    const byUnit = Map.groupBy(cols, col => col.unit);
    const groups = [...byUnit.values()];
    const rate = byUnit.get('%');
    const absolute = groups.find(group => group[0].unit !== '%');
    const result: PitchChart[] = [];
    const included = new Set<number>();
    const secondary = rate ?? (groups.length === 2 ? groups[1] : undefined);
    const primary = rate ? absolute : groups[0];
    if (secondary?.length && primary?.length && groups.length >= 2) {
      const bars = primary.slice(0, 3);
      const [line] = secondary;
      result.push({ ...base, type: 'combo', unit: bars[0].unit, secondaryUnit: line.unit, series: [...bars, line].map(chartName) });
      [...bars, line].forEach(col => included.add(col.index));
    }
    for (const group of groups) {
      const rest = group.filter(col => !included.has(col.index));
      for (let index = 0; index < rest.length; index += 4) {
        const items = rest.slice(index, index + 4);
        const stack = items.length === cols.length && items.length > 1 && composition.test(title) && items.every(col => col.values.every(value => value >= 0));
        result.push({ ...base, type: stack ? 'stacked-bar' : /累计|cumulative|area/i.test(title) ? 'area' : 'line',
          unit: items[0].unit, series: items.map(chartName) });
      }
    }
    return result;
  }
  const ranking = cols.find(col => /占比|份额|贡献|share|mix|contribution/i.test(col.name) && !growth.test(col.name))
    ?? (/贡献|占比|排名|份额|ranking|share|contribution/i.test(title) ? cols.find(col => !growth.test(col.name)) : undefined);
  if (ranking && categories.length >= 2 && ranking.values.some(Boolean)) {
    const change = cols.find(col => col !== ranking && growth.test(col.name));
    const order = categories.map((_, i) => i).sort((a, b) => ranking.values[b] - ranking.values[a]);
    return [{ type: /环形|圆环|donut/i.test(title) && !change && ranking.values.every(value => value >= 0) ? 'donut' : 'horizontal-bar',
      unit: ranking.unit, categories: order.map(i => categories[i]), focusIndex: 0,
      series: [{ name: ranking.name, values: order.map(i => ranking.values[i]) }],
      ...(change && { changes: { ...change, values: order.map(i => change.values[i]) } }) }];
  }
  if (cols.length > 1 && cols.length <= 4 && cols.length === table.headers.length - 1
    && categories.length >= 2 && cols.every(col => col.unit === cols[0].unit)
    && /趋势|排名|对标|增长|分布|benchmark|ranking|distribution/i.test(title)) {
    return [{ ...base, type: 'bar', unit: cols[0].unit, series: cols.map(chartName) }];
  }
  return [];
}

export function kpiTable(table: CommercialTable) {
  const label = table.headers[0];
  const value = table.headers.findIndex((name, i) => i > 0 && /^(?:指标)?(?:值|数值|实际(?:值)?|本期(?:值)?|当前(?:值)?|value|actual|current)(?:[（(].+[)）])?$/i.test(name));
  const deltas = table.headers.flatMap((name, i) => growth.test(name) ? [i] : []);
  const detail = table.headers.findIndex(name => /解读|点评|洞察|趋势说明|interpretation|insight|commentary/i.test(name));
  if (!/指标|口径|metric|indicator|kpi/i.test(label) || value < 1 || (!deltas.length && detail < 1)
    || table.rows.length < 2 || table.rows.length > 4
    || table.rows.some(row => !measure(row[value], header(table.headers[value]).unit))) return;
  return table.rows.map(row => ({
    label: row[0], value: [row[value], measure(row[value])?.unit ? '' : header(table.headers[value]).unit].filter(Boolean).join(' '),
    delta: deltas.flatMap(i => /[\d]/.test(row[i] ?? '') ? [table.headers[i] + ' ' + row[i]] : []).join(' · ') || undefined,
    detail: detail > 0 && /[^\s—-]/.test(row[detail] ?? '') ? row[detail] : undefined,
  }));
}
