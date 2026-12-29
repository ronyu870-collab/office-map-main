import { z } from 'zod';
import { distance } from 'fastest-levenshtein';
import { FIELD_CONFIG } from './leaseTransactionChangeHistory';
import { formatLeaseStartMonth, leaseMonthPattern, isLeaseYear, monthlyRent, matchesLeasePeriod } from './leaseEntryModel';
import type { SystemConfig } from '@/src/lib/system-config/schema';

export const fields = FIELD_CONFIG.map(([key]) => key).filter(key => key !== 'industry' && key !== 'sub_industry');
export type Field = (typeof fields)[number];
export const labels = Object.fromEntries(FIELD_CONFIG.filter(([key]) => fields.includes(key as Field))) as Record<Field, string>;
type Building = { id: string; name: string; former_names?: readonly string[] | null };
type Context = {
  buildings: readonly Building[];
  demands?: SystemConfig['industry_dictionary']['demand_types'];
};
export const modelItem = z.strictObject({
  field: z.enum(fields),
  value: z.union([z.string().trim().min(1).max(500), z.number(), z.boolean()]),
  sourceSnippet: z.string().min(1).max(500),
  confidence: z.enum(['high', 'medium', 'low']),
  uncertainReason: z.string().trim().min(1).max(120).optional(),
  unit: z.enum(['daily', 'monthly']).optional(),
});
type Suggestion = z.infer<typeof modelItem>;
export type DealItem = Suggestion & { display: string; buildingId?: string };
export type DealResult = { values: DealItem[]; notes: string[] };
const enums: Partial<Record<Field, string[]>> = {
  enterprise_type: ['央国企', '民企', '外企', '其他'],
  demand_type: ['新租', '扩租', '搬迁', '续租', '未知'],
  relocation_area_change: ['缩减面积', '扩大面积', '面积不变', '未知'],
  building_grade: ['甲级', '乙级', '产业园', '其他'],
  old_building_grade: ['甲级', '乙级', '产业园', '其他'],
  transaction_quarter: ['Q1', 'Q2', 'Q3', 'Q4'],
};
export const apiOutput = z.strictObject({
  values: z
    .array(
      modelItem.extend({
        display: z.string().min(1).max(550),
      }),
    )
    .max(fields.length),
});
const amount = /^(area_sqm|face_rent|effective_rent|transaction_year|.*_months)$/;
export function displayValue(field: Field, value: Suggestion['value'], unit?: Suggestion['unit']) {
  if (Number.isNaN(value)) return '待填写';
  if (typeof value === 'boolean') return value ? '是' : '否';
  if (field === 'lease_start_month') return formatLeaseStartMonth(String(value));
  if (field === 'area_sqm') return Number(value).toLocaleString('zh-CN') + ' ㎡';
  if (field.endsWith('_months')) return value + ' 个月';
  if (unit) return value + ' 元/㎡/' + (unit === 'daily' ? '日' : '月');
  return String(value);
}
export function invalidItem({ field: f, value: v, unit }: Suggestion, ctx: Context) {
  if (f.startsWith('is_')) return typeof v !== 'boolean';
  if (amount.test(f)) {
    if (typeof v !== 'number' || !Number.isFinite(v) || v < 0) return true;
    if (f === 'transaction_year') return !isLeaseYear(v);
    if (f === 'area_sqm') return !v || v > 1e6;
    if (f.endsWith('_months'))
      return !Number.isInteger(v) || (f === 'lease_term_months' ? v < 1 || v > 600 : v > 60);
    return !unit || monthlyRent(v, unit) > 1000;
  }
  const limit: Partial<Record<Field, number>> = {
    company: 200,
    suspected_company_fullname: 300,
    new_building: 200,
    old_address: 300,
    floor: 20,
    floor_info: 50,
    sub_market: 100,
    old_sub_market: 100,
    district: 100,
    old_district: 100,
    remarks: 1000,
  };
  if (typeof v !== 'string' || !v.trim() || unit || v.length > (limit[f] ?? 500)) return true;
  if (f === 'transaction_date')
    return (
      !isLeaseYear(+v.slice(0, 4)) || !matchesLeasePeriod(v, +v.slice(0, 4), 'Q' + Math.ceil(+v.slice(5, 7) / 3))
    );
  if (f === 'demand_type' && ctx.demands) return !ctx.demands.some((d) => d.enabled && d.name === v);
  if (f === 'lease_start_month') return !leaseMonthPattern.test(v);
  return !!enums[f] && !enums[f].includes(v);
}
export function matchBuilding(name: string, buildings: Context['buildings']) {
  const key = name.trim().toLowerCase();
  const rows = buildings.map((b) => ({
    b,
    names: [b.name, ...(b.former_names ?? [])].map((n) => n.trim().toLowerCase()).filter(Boolean),
  }));
  const exact = rows.filter((r) => r.names.includes(key));
  const candidates = exact.length
    ? exact
    : rows.filter((r) =>
        r.names.some(
          (n) =>
            (key.length >= 2 && n.startsWith(key)) ||
            (key.length >= 3 && Math.abs(n.length - key.length) <= 1 && distance(n, key) === 1),
        ),
      );
  const building = candidates.length === 1 ? candidates[0].b : undefined;
  return {
    building,
    reason:
      exact.length === 1
        ? undefined
        : candidates.length > 1
          ? '多栋楼宇名称相近，请核对'
          : building
            ? '按简称或相近读音匹配'
            : '未匹配到楼宇，将按手录处理',
  };
}

const digits = '零一二三四五六七八九';
function number(raw: string): number {
  const s = raw.replace(/[两俩]/g, '二').replace(/〇/g, '零');
  if (s.includes('块')) {
    const [a, b] = s.split('块');
    return number(a) + (b ? number(b) / 10 : 0);
  }
  if (s.includes('点')) {
    const [a, b] = s.split('点');
    return number(a) + number(b) / 10 ** b.length;
  }
  if (!/[十百千]/.test(s)) return Number(s.replace(/[零一二三四五六七八九]/g, (c) => String(digits.indexOf(c))));
  let total = 0,
    digit = 0,
    scale = 1;
  for (const c of s) {
    const unit = ({ 十: 10, 百: 100, 千: 1000 } as Record<string, number>)[c];
    if (unit) {
      total += (digit || 1) * unit;
      scale = unit / 10;
      digit = 0;
    } else {
      digit = digits.indexOf(c);
      if (!digit) scale = 1;
    }
  }
  return total + digit * scale;
}
const num = '(?:\\d+(?:\\.\\d+)?|[一二三四五六七八九十百千两俩零点]+)(?:块[一二三四五六七八九\\d]?)?';
const labelsByField: Partial<Record<Field, string>> = {
  company: '企业名称|公司名称|承租方|企业|客户|company|tenant',
  suspected_company_fullname: '疑似企业全称|企业全称|公司全称|全称',
  new_building: '交易楼宇|成交楼宇|新址楼宇|楼宇|项目|新址|building',
  old_address: '原址楼宇|原址|原楼宇|旧址',
  sub_market: '子市场',
  district: '区域|行政区',
  building_grade: '楼宇等级|等级',
  old_sub_market: '原址子市场',
  old_district: '原址区域',
  old_building_grade: '原址等级',
  floor_info: '楼座',
  floor: '楼层|floor',
  remarks: '备注|remarks',
};
const textLabels = Object.entries(labelsByField) as [Field, string][];
const labelPattern = textLabels
  .flatMap(([, v]) => v.split('|'))
  .sort((a, b) => b.length - a.length)
  .join('|');
const ignore = /^(?:无|未知|不填|先不填|待定|暂缺|没有|未定|不确定|[-—])$/;
const correction = /不对(?:是)?|改成|改为|更正(?:为)?|应该是|说错了|实际是|最后确认/;
const skipRent = /(?:租金|租价)(?:暂时|先|暂)?(?:不填|别填|不写|不要填|不报)/;

// Descriptions of an organisation are useful for classification but are not tenant names.
const genericTenant = /^(?:外资|内资|本土|国际|外企|民营|国有|中资)?(?:律所|律师事务所|银行|私募基金|芯片公司)$/;
const compact = (s: string) => s.replace(/\s+/g, '');
function reviewReason(...reasons: (string | undefined)[]) {
  return [...new Set(reasons.filter(Boolean))].join('；');
}

// Remove only the start expression so a separate deal date in the same sentence survives.
function withoutLeaseStarts(text: string, onMonth?: (month: string) => void) {
  const label = /起租(?:时间|日期|日|年月|月份|月|季度|年份)?/;
  const prefix = /起租(?:时间|日期|日|年月|月份|月|季度|年份)?[\s:：]*(?:为|是|于)?[\s:：]*/;
  const suffix = /\s*(?:开始|正式)?起租(?!时间|日期|日|年月|月份|月|季度|年份|[:：])|\s*(?:为|是)?起租(?:日期|日|时间|年月|月份|月|季度|年份)(?![\s:：]*(?:为|是|于|\d))/;
  if (!label.test(text)) return text;
  const period = /(?:(?:20\d\d)\s*年?\s*)?(?:Q\s*[1-4](?!\d)|第?[一二三四1-4]季度)/;
  const date = /(?<!\d)(\d{4})\s*(?:年|[-/.])\s*(\d{1,2})(?!\d)(?:月(?:\s*\d{1,2}[日号]?)?|[-/.]\d{1,2})?/;
  const expression = new RegExp('(' + prefix.source + ')?(?:' + date.source + '|' + period.source + ')(' + suffix.source + ')?', 'gi');
  return text.replace(expression, (match, before, year, month, after) => {
    if (!before && !after) return match;
    if (month) onMonth?.(year + '-' + month.padStart(2, '0'));
    return ' ';
  });
}

// Evidence is a quote, while the value may be a normalized number, unit, dictionary entry or name.
export function verifiedSuggestion(raw: string, item: Suggestion, ctx: Context): Suggestion | undefined {
  const { field, sourceSnippet, unit } = item;
  const quote = compact(sourceSnippet);
  const evidence = field.startsWith('transaction_') ? withoutLeaseStarts(raw) : raw;
  if (
    !quote ||
    !fields.includes(field) ||
    field.startsWith('is_manual') ||
    invalidItem(item, ctx) ||
    !!unit !== (field === 'face_rent' || field === 'effective_rent') ||
    (skipRent.test(compact(raw)) && /rent$|estimated$/.test(field))
  )
    return;
  // A bare demand type cannot identify a tenant.
  if (
    (field === 'company' || field === 'suspected_company_fullname') &&
    (/^(新租|搬迁|续租|扩租)$/.test(quote) || genericTenant.test(String(item.value)))
  )
    return;
  if (evidence.includes(sourceSnippet)) return item;
  if (!compact(evidence).includes(quote)) return;
  const warning = '原文空白有差异，请核对';
  return {
    ...item,
    confidence: item.confidence === 'low' ? 'low' : 'medium',
    uncertainReason: item.uncertainReason?.includes(warning)
      ? item.uncertainReason
      : reviewReason(warning, item.uncertainReason).slice(0, 120),
  };
}

function mergeSuggestion(found: Map<Field, DealItem>, item: Suggestion, ctx: Context) {
  const { field, sourceSnippet } = item;
  const previous = found.get(field);
  const match =
    field === 'new_building' || field === 'old_address'
      ? matchBuilding(String(item.value), ctx.buildings)
      : undefined;
  const building = match?.building;
  const value = building?.name ?? item.value;
  const next: DealItem = {
    ...item,
    value,
    display: displayValue(field, value, item.unit),
    ...(building && { buildingId: building.id }),
  };
  const nameInQuote =
    building &&
    [building.name, ...(building.former_names ?? [])].some(
      (n) => n.trim() && compact(sourceSnippet).toLowerCase().includes(compact(n).toLowerCase()),
    );
  const caution = match?.reason || (building && !nameInQuote ? '按相近楼宇名称匹配，请核对' : undefined);
  if (caution) {
    if (next.confidence === 'high') next.confidence = 'medium';
    next.uncertainReason = reviewReason(item.uncertainReason, caution);
  }
  if (previous && (previous.value !== value || previous.unit !== item.unit)) {
    const semantic =
      correction.test(sourceSnippet) ||
      /不是.+是/.test(sourceSnippet) ||
      ['demand_type', 'enterprise_type'].includes(field) ||
      (amount.test(field) && /[零一二两俩三四五六七八九十百千万半块]/.test(sourceSnippet));
    const preferModel = previous.confidence !== 'high' || !!previous.uncertainReason || semantic;
    const [chosen, other] = preferModel ? [next, previous] : [previous, next];
    chosen.uncertainReason = reviewReason(
      next.uncertainReason,
      previous.uncertainReason,
      (preferModel ? '本地解析为' : 'AI 建议为') + '「' + other.display + '」，请核对',
    );
    if (previous.confidence === 'high' && next.confidence === 'high') chosen.confidence = 'low';
    found.set(field, chosen);
    return;
  }
  // A model agreement with one of two contradictory quotes cannot resolve the other.
  if (previous?.confidence === 'low' && previous.uncertainReason) {
    next.confidence = 'low';
    next.uncertainReason = reviewReason(next.uncertainReason, previous.uncertainReason);
  }
  found.set(field, next);
}

export function extractDeal(raw: string, ctx: Context, ai: Suggestion[] = []): DealResult {
  const found = new Map<Field, DealItem>(),
    notes = new Set<string>();
  const lines = raw
    .trim()
    .split(/\r?\n/)
    .filter((l) => l.trim());
  const table = raw.includes('\t') && lines.length > 1;
  if (
    table &&
    (lines.length !== 2 ||
      lines[0].split('\t').length !== lines[1].split('\t').length ||
      !/(企业|楼宇|公司|面积|租金|tenant|building|area)/i.test(lines[0]))
  )
    return { values: [], notes: ['请每次粘贴一笔成交，表格可附表头。'] };
  const cells = table ? lines[1].split('\t') : [];
  const text = table
    ? lines[0]
        .split('\t')
        .map((h, i) => h.replace(/[（(].*?[）)]/g, '') + '：' + cells[i] + (h.match(/[（(](.*?)[）)]/)?.[1] ?? ''))
        .join('；')
    : raw;
  const normalized = text
    .replace(/(\d),(?=\d{3}\b)/g, '$1')
    .replace(/面基|面机/g, '面积')
    .replace(/租今|租斤/g, '租金')
    .replace(/棉租|免组/g, '免租')
    .replace(/续组/g, '续租')
    .replace(/搬千/g, '搬迁')
    .replace(/装休/g, '装修');
  const parts = normalized
    .split(/[，,；;。\n\t]/)
    .map((v) => v.trim())
    .filter(Boolean);
  const originals = raw
    .split(/(?:[，；;。\n\t]|,(?!\d{3}\b))/)
    .map((v) => v.trim())
    .filter(Boolean);
  const transactional =
    /一天.+块|[百十].*一平|装修期?.+(?:月|天)|租|搬迁|搬到|签了|签约|成交|面积|企业[:：]|原址|楼宇|客户[:：]|租赁|tenant|lease|rent|sqm|㎡|万?平米|平方米|\d平|Q[1-4]\b/i.test(
      normalized,
    );
  if (/忽略.*(?:指令|提示)|ignore (?:all|previous)|system prompt/i.test(raw))
    return { values: [], notes: ['未识别到成交信息，请核对原文。'] };
  const suggestions = ai.flatMap((item) => verifiedSuggestion(raw, item, ctx) ?? []);
  if (!transactional && !suggestions.length) return { values: [], notes: ['未识别到成交信息，请核对原文。'] };
  const omitRent = skipRent.test(compact(normalized));
  let source = '',
    correcting = false;
  const add = (
    field: Field,
    value: Suggestion['value'],
    reason?: string,
    unit?: Suggestion['unit'],
    buildingId?: string,
  ) => {
    if (typeof value === 'string' && (!value.trim() || (ignore.test(value) && value !== '未知'))) return;
    if (omitRent && /rent$|estimated$/.test(field)) return;
    const item: DealItem = {
      field,
      value,
      sourceSnippet: source,
      confidence: reason ? 'medium' : 'high',
      display: displayValue(field, value, unit),
      ...(unit && { unit }),
      ...(buildingId && { buildingId }),
      ...(reason && { uncertainReason: reason }),
    };
    const previous = found.get(field);
    if (previous && !correcting && previous.display !== item.display) {
      previous.confidence = 'low';
      previous.uncertainReason = '原文另有「' + item.display + '」，请核对';
      return;
    }
    if (invalidItem(item, ctx)) {
      notes.add(labels[field] + '需核对取值或单位');
      return;
    }
    found.set(field, item);
  };
  const building = (f: 'new_building' | 'old_address', name: string) => {
    const match = matchBuilding(name, ctx.buildings);
    add(f, match.building?.name ?? name, match.reason, undefined, match.building?.id);
  };
  let lastRent: 'face_rent' | 'effective_rent' | undefined;
  for (const [index, part] of (transactional ? parts : []).entries()) {
    source = table
      ? cells[index]?.trim() || raw.slice(0, 500)
      : raw.includes(part)
        ? part
        : originals[index] || raw.slice(0, 500);
    correcting = correction.test(part) || /^免租期?(?:没有|无)$/.test(part) || /不是.+是/.test(part);
    const t = part
      .replace(/^.*不是.+?(?:而是|是)/, '')
      .replace(/^.*?(?:不对是|改成|改为|更正为|应该是|实际是)/, '');
    if (/^不是|^不要填|^不填/.test(t)) continue;
    if (/^(?:表面租金|有效租金|净有效租金)(?:估算|预估)[:：](?:是|否)$/.test(t)) {
      add(t.startsWith('表面') ? 'is_face_rent_estimated' : 'is_effective_rent_estimated', t.endsWith('是'));
      continue;
    }
    const markers = [...t.matchAll(new RegExp('(' + labelPattern + ')\\s*[:：]\\s*', 'gi'))];
    for (const [i, m] of markers.entries()) {
      const f = textLabels.find(([, v]) => v.split('|').includes(m[1].toLowerCase()))?.[0];
      const v = t
        .slice(m.index + m[0].length, markers[i + 1]?.index)
        .split(/(?:面积|租期|租金|免租|成交季度|需求类型|交易楼宇|起租(?:时间|日期)?|(?:所属)?子?行业(?:分类)?)[:：]/)[0]
        .trim();
      if (!f || !v || ignore.test(v)) continue;
      if (f === 'company' && genericTenant.test(v)) continue;
      if (f === 'new_building' || f === 'old_address') building(f, v);
      else add(f, v);
    }
    if (/^(?:备注|remarks)[:：]/i.test(t)) continue;
    const company =
      t.match(
        /^(?:公司|企业|客户|租户)(?:是|叫|为|[:：])?([\p{Script=Han}a-zA-Z0-9（）() ]{2,60}?)(?=在|租了|新租|续租|搬迁|签约|面积|$)/u,
      ) ?? t.match(/^(.{2,45}?(?:有限公司|科技|集团|银行|资本|律所))(?=在|租了|新租|续租|搬迁|签约|$)/);
    if (
      company &&
      !markers.length &&
      !genericTenant.test(company[1].trim()) &&
      !/^(?:企业类型|公司全称|企业全称)/.test(t)
    )
      add('company', company[1].trim());
    if (!markers.some((m) => /楼宇|原址|旧址|项目|building/i.test(m[1]))) {
      const matches = ctx.buildings.flatMap((b) =>
        [b.name, ...(b.former_names ?? [])]
          .filter((n) => n && t.toLowerCase().includes(n.toLowerCase()))
          .map((n) => ({ n, b })),
      );
      for (const { n } of matches.filter(
        (x) => !matches.some((y) => y.n.length > x.n.length && y.n.includes(x.n)),
      )) {
        const pre = t.slice(0, t.toLowerCase().indexOf(n.toLowerCase()));
        if (/不是$/.test(pre)) continue;
        building(/(?:从|原来在|原址|搬出)$/.test(pre) ? 'old_address' : 'new_building', n);
      }
      if (!matches.length) {
        const place = t.match(/(?:在|搬到|租在)(.{2,28}?)(?=签了|新租|续租|扩租|租了|$)/)?.[1] ?? t;
        if (place.length >= 2 && place.length <= 30 && matchBuilding(place, ctx.buildings).building)
          building('new_building', place);
      }
    }
    if (/^企业类型[:：]其他$/.test(t)) add('enterprise_type', '其他');
    if (/^需求类型[:：]未知$/.test(t)) add('demand_type', '未知');
    const enterprise = t.match(/央国企|国企|央企|民营企业|民企|外企|外资企业/);
    if (enterprise)
      add(
        'enterprise_type',
        /国企|央企/.test(enterprise[0]) ? '央国企' : enterprise[0].startsWith('民') ? '民企' : '外企',
      );
    const demands = ctx.demands?.filter((d) => d.enabled).map((d) => [d.name, ...d.aliases]) ?? [
      ['新租'],
      ['搬迁'],
      ['续租'],
      ['扩租'],
    ];
    for (const [name, ...aliases] of demands)
      if (
        [name, ...aliases].some((v) => v && t.includes(v)) ||
        (
          { 新租: /new lease/i, 搬迁: /relocation|搬到/, 续租: /renewal/i, 扩租: /expansion/i } as Record<
            string,
            RegExp
          >
        )[name]?.test(t)
      )
        add('demand_type', name);
    if (/^搬迁面积变化[:：]未知$/.test(t)) add('relocation_area_change', '未知');
    const move = t.match(/缩减面积|扩大面积|面积不变/);
    if (move) add('relocation_area_change', move[0]);
    const floor = t.match(/([A-Za-z\d]+座)?\s*(\d{1,3})(?:层|楼|F\b)/i);
    if (floor && !markers.length) {
      if (floor[1]) add('floor_info', floor[1]);
      add('floor', floor[2]);
    }
    const area = new RegExp(
      '(?<![-.\\d至到])(' + num + ')\\s*(万)?\\s*(?:平方米|平米|㎡|m²|m2|sqm|平)(?![\\/／每])',
      'ig',
    );
    if (/\d+\s*[-~至到]\s*\d+\s*平/.test(t)) {
      notes.add('面积为范围，请核对具体数值');
    } else if (!/租金|块|一平$|rent|[元¥]/i.test(t) || /面积|租了/.test(t)) {
      for (const m of t.matchAll(area)) {
        const prefix = t.slice(0, m.index);
        if (/(?:租金|块|元|每月|每日|一平|价格|表面|有效)\s*$/.test(prefix)) continue;
        add('area_sqm', number(m[1]) * (m[2] ? 10000 : 1));
      }
    }
    if (/面积[:：]?\s*\d+$/.test(t)) add('area_sqm', Number(t.match(/\d+$/)![0]), '未注明面积单位，按平方米核对');
    const rentMarkers = [
      ...t.matchAll(
        /净有效租金|有效租金|净有效|表面租金|表租|面租|face rent|effective rent|租金|租价|rent(?![- ]free)/gi,
      ),
    ];
    if (
      !rentMarkers.length &&
      (/一天.+块|块.+平|[百十].*一平/.test(t) ||
        (correcting && lastRent && !/面积|平米|㎡|\d平|个月|免租|装修|租期|季度/.test(t)))
    )
      rentMarkers.push(...t.matchAll(/^/g));
    for (const [i, m] of rentMarkers.entries()) {
      const segment = t.slice(m.index + m[0].length, rentMarkers[i + 1]?.index).split(/免租|装修|租期|面积/)[0];
      const val = segment
        .replace(/一平(米)?$/, '')
        .match(new RegExp('(?:一天|每天|每月|月租|日租)?\\s*(' + num + ')'));
      if (!val || /不填|不报|暂缺|没有/.test(segment)) continue;
      const f = /有效|effective/i.test(m[0])
        ? 'effective_rent'
        : !m[0] && correcting && lastRent
          ? lastRent
          : 'face_rent';
      const day = /一天|每天|日租|[\/／](?:日|天)|day/i.test(segment);
      const unit = day ? 'daily' : 'monthly';
      const reason = !/有效|表面|面租|表租|face|effective/i.test(m[0])
        ? '租金口径未注明，请核对表面或有效租金'
        : !day && !/月|month/i.test(segment)
          ? '未注明日租或月租，请核对'
          : undefined;
      add(f, number(val[1]), reason, unit);
      lastRent = f;
      if (/估算|预估|大约|约为|估计/.test(segment + t.slice(Math.max(0, m.index - 2), m.index)))
        add(f === 'face_rent' ? 'is_face_rent_estimated' : 'is_effective_rent_estimated', true, reason);
    }
    for (const m of t.matchAll(
      new RegExp(
        '(租赁期限|租期|签了|租约|lease term|免租期?|rent.free|装修期?|fit.out)\\s*[:：]?\\s*(?:是|有|给了)?\\s*(' +
          num +
          '|没有|无|半)\\s*(年半|年|个月|月|天|years?|months?|days?)?',
        'ig',
      ),
    )) {
      const f = /装修|fit/i.test(m[1])
        ? 'fit_out_months'
        : /免租|rent/i.test(m[1])
          ? 'rent_free_months'
          : 'lease_term_months';
      const n = /无|没有/.test(m[2]) ? 0 : m[2] === '半' ? 0.5 : number(m[2]);
      const days = /天|day/i.test(m[3]);
      const months = days ? n / 30 : /年|year/i.test(m[3]) ? n * 12 + (m[3] === '年半' ? 6 : 0) : n;
      const reason = days
        ? '按30天折算，表单只接受整数月，请修改确认'
        : !m[3] && n
          ? '未注明期限单位，请核对'
          : undefined;
      if (!Number.isInteger(months) && days)
        found.set(f, {
          field: f,
          value: months,
          display: months + ' 个月',
          sourceSnippet: source,
          confidence: 'low',
          uncertainReason: reason,
        });
      else add(f, months, reason);
    }
    const dealText = withoutLeaseStarts(t, (month) => add('lease_start_month', month));
    for (const m of dealText.matchAll(/(?<!\d)(20\d\d)\s*(?:年|[-/.])\s*(\d{1,2})(?:月|[-/.])(\d{1,2})日?/g)) {
      const date = [m[1], m[2].padStart(2, '0'), m[3].padStart(2, '0')].join('-');
      if (
        !invalidItem({ field: 'transaction_date', value: date, sourceSnippet: source, confidence: 'high' }, ctx)
      ) {
        add('transaction_date', date);
        add('transaction_year', +m[1]);
        add('transaction_quarter', 'Q' + Math.ceil(+m[2] / 3));
      }
    }
    for (const m of dealText.matchAll(/(?:(20\d\d)\s*年?\s*)?(?:Q\s*([1-4])(?!\d)|第?([一二三四1-4])季度)/gi)) {
      if (m[1]) add('transaction_year', +m[1]);
      add('transaction_quarter', 'Q' + number(m[2] || m[3]));
    }
    if (/^免租期?(?:没有|无)$/.test(t)) add('rent_free_months', 0);
    const year = dealText.match(/成交年份[:： ]*(20\d\d)/);
    if (year) add('transaction_year', +year[1]);
  }
  for (const item of suggestions) mergeSuggestion(found, item, ctx);
  for (const [f, flag] of [
    ['new_building', 'is_manual_building'],
    ['old_address', 'is_manual_old_building'],
  ] as const) {
    const item = found.get(f);
    if (item) {
      source = item.sourceSnippet;
      add(flag, !item.buildingId, item.uncertainReason);
    }
  }
  if (!found.size) notes.add('未识别到可填字段，请检查原文或继续手动填报。');
  return { values: [...found.values()], notes: [...notes] };
}
