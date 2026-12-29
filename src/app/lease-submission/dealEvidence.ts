import { z } from 'zod';
import type { DealItem } from './dealExtraction';
import { monthlyRent } from './leaseEntryModel';

const digits = '零一二三四五六七八九';
export function parseSpokenNumber(raw: string): number {
  const s = raw.replace(/,/g, '').replace(/^([一二三四五六七八九两])[一二三四五六七八九](?=[百千万])/, '$1').replace(/[两俩]/g, '二').replace(/〇/g, '零');
  if (/^[\d.]+[万千kw]$/i.test(s)) return parseFloat(s) * (/[万w]$/i.test(s) ? 10000 : 1000);
  if (s.includes('万')) {
    const [a,b] = s.split('万');
    return parseSpokenNumber(a) * 10000 + (b ? parseSpokenNumber(b) * (b.length === 1 ? 1000 : 1) : 0);
  }
  if (s.includes('块')) {
    const [a, b] = s.split('块');
    return parseSpokenNumber(a) + (b ? parseSpokenNumber(b) / 10 ** b.length : 0);
  }
  if (s.includes('点')) {
    const [a, b] = s.split('点');
    return parseSpokenNumber(a) + parseSpokenNumber(b) / 10 ** b.length;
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
export const num = '(?:\\d+(?:\\.\\d+)?[万千kwKW]?|[一二三四五六七八九十百千万两俩零点]+)(?:块[零一二三四五六七八九\\d]{0,2})?';


export const dealScope = z.enum(['single_deal', 'multiple_deals', 'not_closed', 'insufficient']);
export function detectScope(text: string): z.infer<typeof dealScope> {
  const lines = text.trim().split(/\n/).filter(line => line.includes('\t'));
  if (lines.length > 2 || (lines.length === 2 && !/企业|公司|楼宇|面积|租金|tenant|building|area/i.test(lines[0]) &&
      lines.every(line => /\d/.test(line)))) return 'multiple_deals';
  const facts = /新租|续租|扩租|签约|成交|租了|[百千万\d]\s*(?:平|㎡|sqm)/i;
  const numbered = text.split(/(?:^|[\s，；;。])(?:第?[一二三四五六七八九\d]+[、)）笔]|[1-9]\.(?!\d)|[①②③④⑤⑥])/).slice(1);
  if (numbered.filter(line => facts.test(line) && !/^(?:原址|新址|改口|更正|不对|报价)/.test(line.trim())).length > 1)
    return 'multiple_deals';
  const clients = new Set<string>();
  const cleaned = cleanDates(text).replace(/(\d),(?=\d{3}(?!\d))/g, '$1');
  // Short tenant names may lack a legal suffix. Require a separate lease action and area per name.
  for (const clause of cleaned.split(/[，,；;。\n]/)) {
    if (/改口|改为|不对|作废|更正|说错|原址|搬到|不是|其实是/.test(clause)) continue;
    const name = clause.trim().match(/^([\p{Script=Han}a-zA-Z]{2,20}?)(?:新租|续租|扩租|签下|租了).{0,25}?[百千万\d]\s*(?:平|㎡|sqm)/u)?.[1];
    if (name && !/^(?:之前|现在|最后|实际|确认|这次|客户|企业|原来|本次)$/.test(name)) clients.add(name);
  }
  if (clients.size > 1 && !/(?:不对|作废|更正|说错|改口)[，,。；;\s]/.test(cleaned)) return 'multiple_deals';
  clients.clear();
  const records = cleaned.split(/(?=(?:客户|企业|承租方|租户)[:：])/);
  for (const record of records) {
    const name = record.match(/^(?:客户|企业|承租方|租户)[:：]\s*([^，,；;。\n\t ]+)/)?.[1];
    if (name && !/不对|说错|更正|作废|不是|改为/.test(record)) clients.add(name);
  }
  if (clients.size > 1 && facts.test(text) && !/不对|更正|改口|说错|作废/.test(text)) return 'multiple_deals';
  clients.clear();
  for (const clause of cleaned.split(/[；;。\n]|[，,](?=(?:另一个|另外|还有|客户|企业|[^，,]{1,12}(?:科技|公司|集团|银行|资本|商贸|实业|网络)))/)) {
    if (!facts.test(clause) || /不对|说错|更正|作废|不是|改为|原址|报价/.test(clause)) continue;
    const name = clause.trim().replace(/^(?:另一个|另外|还有)/,'').match(/^(?:客户|企业|租户|公司)[:：是 ]*([^，,在：:]{1,30}?)(?=签|租了|新租|续租|扩租|成交|面积|\d|[，,在 ])|^(.{1,24}?(?:公司|科技|银行|集团|资本|律所|商贸|实业|网络))|^([甲乙丙丁A-Z])(?=新租|续租|签约|成交|租了)/);
    if (name) clients.add(name[1] || name[2] || name[3]);
  }
  if (clients.size > 1) return 'multiple_deals';
  // Keep reversals within the lease, excluding changes to a separate fit-out agreement.
  const lease = text.split(/[，,。；;\n]|但是?|不过|可是|然而|(?=装修|装潢|租赁|租约|租房合同)/)
    .filter(part => !/^(?:装修|装潢)(?!期|时间|\d|[一二三四五六七八九两十半])/.test(part))
    .join('，');
  const status = [...lease.matchAll(/还在谈|还没签|没有签|没签|未签(?:约)?|未成交|意向(?:阶段|中|书|客户|租赁|签约|看房|单|(?=$|[，。；、,\s]))|刚带看|预计[^，。\n]{0,8}签|黄了|取消(?:签约|了|(?=$|[，,。；;\s]))|洽谈中|正式签约了?|已签完|已经签了|已经签约|已签了|已签约|已签|刚签完|落实了|最终签了|已成交/g)].at(-1)?.[0];
  return status && !/^(已|正式签约|刚签完|落实了|最终签了)/.test(status) ? 'not_closed' : 'single_deal';
}

export function cleanDates(text: string) {
  return text
    // Keep the label so local clauses remain aligned with their original evidence.
    .replace(/(合同编号|合同号|编号|单号|流水号|项目号|编码|(?<![a-z])ID)[：:为# \t]*(?=[a-z_./-]*\d)[a-z0-9_./-]+(?:年(?:\d{1,2}月(?:\d{1,2}日?)?|Q[1-4]))?/gi, '$1')
    .replace(/(?:^|\n)(?:[^\s，。；]{1,20}[ \t]+)?(?:(?:20\d\d[-/.]\d\d?[-/.]\d\d?|昨天|今天|前天)\s+)?\d{1,2}:\d\d(?::\d\d(?=\s|[：:]|$))?[：:]?/g, '\n')
    .replace(/20\d\d[-/.]\d\d?[-/.]\d\d?\s+\d\d?:\d\d/g, ' ')
    .replace(/(?:到期(?:月|日|时间)?[:： ]*20\d\d[-年/.]\d\d?月|20\d\d[-年/.]\d\d?月\s*(?:合同)?到期)/g, ' ')
    .replace(/(?:到期|看房|带看)(?:日期|时间|日)?[\s:：为]*20\d\d[-年/.]\d\d?[-月/.]\d\d?日?|20\d\d[-年/.]\d\d?[-月/.]\d\d?日?\s*(?:合同)?(?:到期|看房|带看)/g,' ');
}

export const totalRent = /(?<![零一二三四五六七八九十两半\d])年租(?!期)|(?:全年|月总|每月总|总|合计)租金|租金(?:总额|合计|每年)/;
export const approximate = /出头|左右|大概|大约|约为|约\s*[\d一二三四五六七八九两十百千万]|多|[一二三四五六七八九两]{2}[百千万]|[\d一二三四五六七八九两十百千万]\s*[-~～–—至到]\s*[\d一二三四五六七八九两十百千万]+(?![\d一二三四五六七八九两十百千万]|\s*(?:层|楼|F))/;
export const areaUnit = '平方英尺|英尺|尺|sqft|平方米|平米|㎡|m²|m2|sqm|平';
export function rentUnit(s: string) {
  if (/每天|每日|一天|日租|按天|[\/／](?:日|天)|day/i.test(s)) return 'daily';
  if (/每月|月租|按月|[\/／]月|month/i.test(s)) return 'monthly';
}
export function rentCaution(s: string, raw: string) {
  const extras = raw.match(/不?含(?:物业费?|税)/g)?.join('、');
  return [
    approximate.test(s) && '原文为约数或范围，请确认精确租金',
    !rentUnit(s) && '原文未标明日/月租单位，请确认',
    !/有效|折后|表面|面租|表租|合同租|face|effective/i.test(s) && '请核对表面或有效租金',
    extras && '请核对' + extras + '口径',
  ].filter(Boolean).join('；');
}

type Evidence = Omit<DealItem, 'display'>;
export function checkNumber(item: Evidence, raw: string) {
  const { field, value, unit } = item;
  if (typeof value !== 'number') return;
  const quote = item.sourceSnippet.replace(/\s/g, '');
  const text = raw.replace(/\s/g, '');
  const index = text.lastIndexOf(quote);
  const left = text.slice(0, index);
  const right = text.slice(index + quote.length);
  if ((/^\d/.test(quote) && /\d[.,]?$/.test(left)) ||
      (/\d$/.test(quote) && /^(?:\d|\.\d|,\d{3}(?!\d))/.test(right))) return false;
  if (field === 'transaction_year') {
    if (/(?:今年|去年|前年|明年)/.test(quote)) return '原文使用相对年份，请确认成交年';
    const year = [...quote.matchAll(/(?<!\d)20\d{2}(?!\d)/g)].find(m => Number(m[0]) === value);
    if (!year) return false;
    const start = index + year.index;
    const prefix = text.slice(0, start);
    const suffix = text.slice(start + 4);
    if (/(?:面积|合同号|编号)[:：为]?$/.test(prefix) || /^(?:平|㎡|元|尺|sqm)/i.test(suffix)) return false;
    if (/(?:成交年(?:份)?|签约年(?:份)?)[:：为]?$/.test(prefix) ||
        /^(?:年|Q[1-4](?!\d)|第?[一二三四1-4]季度|[-/.](?:0?[1-9]|1[0-2])(?!\d))/i.test(suffix)) return;
    return '原文缺少年份标记，请确认成交年';
  }
  const before = text.slice(0, index).split(/[，。；,]/).at(-1) ?? '';
  const after = text.slice(index + quote.length);
  const s = item.sourceSnippet.replace(/(\d),(?=\d{3}\b)/g,'$1').replace(/\s/g,'');
  if (field === 'area_sqm') {
    if (/(?:从|原址|原来在|原)[^，。；]{0,30}$/.test(before) && !/搬到|迁入|新址/.test(before) &&
        /搬到|迁入|缩租|新签|搬迁|新址/.test(text)) return false;
    if (/[一二三四五六七八九两十百千万\d][-~～–—至到]$/.test(before) || /^[-~～–—至到][\d一二三四五六七八九两十百千万]/.test(after)) return '原文为面积范围，请确认精确数字';
    const match = s.match(new RegExp('(' + num + ')(?:出头|左右|多)?(' + areaUnit + ')(?![/／])','i'))
      ?? s.match(new RegExp('^(?:面积[:：]?)?(?:大概|约)?(' + num + ')(?:左右|多|出头)?$'));
    if (!match || /块|元/.test(match[1]) || /元|租金/.test(s.slice(0,match.index))) return false;
    const feet = /尺|sqft/i.test(match[2]);
    const area = parseSpokenNumber(match[1]) / (feet ? 10.7639 : 1);
    if (!Number.isFinite(area) || Math.abs(area - value) > (feet ? 0.5 : 0.00001)) return false;
    if (approximate.test(s) || /(?:大概|大约|约|[一二三四五六七八九两])$/.test(raw.slice(0, raw.indexOf(item.sourceSnippet))) ||
        /^(?:左右|多|出头)/.test(raw.slice(raw.indexOf(item.sourceSnippet) + item.sourceSnippet.length))) return '原文为约数，请确认精确数字';
    if (feet) return parseSpokenNumber(match[1]) + ' 平方英尺已换算为平方米，请核对';
    if (!match[2]) return '未注明面积单位，请核对';
  } else if (unit) {
    if (totalRent.test(s) || /(?:物业费?(?:每月|按月)?|年租金|月总租金|还价|报价|挂牌价)[:： ]*$/.test(before) ||
        (/^\d/.test(s) && /^[万千\d]/.test(after)) ||
        /^(?:物业费?|还价)/.test(s)) return false;
    const price = s.split(/实签价?|成交价/).at(-1)!;
    if (/报价|挂牌|还价/.test(price) || /(?:报价|挂牌价)[:： ]*$/.test(raw.slice(0,raw.indexOf(item.sourceSnippet)))) return false;
    const effective = field === 'effective_rent';
    const labels = /净?有效租金?|净有效|有效|折后价|表面(?:租金)?|面租|合同租金?|表租|effectiverent|facerent/gi;
    const matches = [...price.matchAll(labels)];
    const i = matches.findIndex(m => /有效|折后|effective/i.test(m[0]) === effective);
    if (matches.length && i < 0) return false;
    const segment = i < 0 ? price : price.slice(matches[i].index, matches[i+1]?.index);
    const numeric = segment.replace(/一天|一平米?|每日|每天/g,'');
    const amount = numeric.match(new RegExp(num));
    if (!amount || /^(?:平|㎡|年|个月|层)/.test(numeric.slice((amount.index ?? 0) + amount[0].length)) || /(?:面积|租期|免租|装修)/.test(numeric.slice(0,amount.index))) return false;
    const stated = rentUnit(segment);
    const n = parseSpokenNumber(amount[0]);
    if (!Number.isFinite(n) || Math.abs(monthlyRent(n, stated ?? (n <= 35 ? 'daily' : 'monthly')) - monthlyRent(value,unit)) > 0.01) return false;
    const approximateContext = /(?:约|大概|约为|[-~～–—至到])$/.test(before) || /^(?:元)?(?:左右|出头|多|[-~～–—至到])/.test(after);
    return rentCaution(segment + (approximateContext ? '左右' : ''), raw);
  } else if (field.endsWith('_months')) {
    const parts = s.split(/(?=(?<!免)租期|免租|装修|租约|签了|最后签)/);
    const label = field === 'fit_out_months' ? /装修|fit/i : field === 'rent_free_months' ? /免租|rent.free/i : /租期|租约|签了|最后签|leaseterm/i;
    const segment = parts.filter(v => label.test(v)).at(-1) ?? s;
    if ((!label.test(segment) && /免租|装修|租期|租约/.test(s)) || (field === 'lease_term_months' && /免租|装修/.test(segment))) return false;
    if (/没有|无/.test(segment) && value === 0) return;
    const m = segment.match(new RegExp('(' + num + '|半)(年半|年|个月|月|天|years?|months?|days?)','i'));
    if (!m) return false;
    const n = m[1] === '半' ? .5 : parseSpokenNumber(m[1]);
    const days = /天|day/i.test(m[2]);
    const months = days ? n / 30 : /年|year/i.test(m[2]) ? n * 12 + (m[2] === '年半' ? 6 : 0) : n;
    if (!Number.isFinite(months) || value !== months) return false;
    if (days) return '按30天折算，请核对';
  }
}

export function reviewRelationships(items: Evidence[], scope?: z.infer<typeof dealScope>) {
  const dates = items.filter(i => i.field.startsWith('transaction_'));
  const date = dates.find(i => i.field === 'transaction_date')?.value;
  const conflict = typeof date === 'string' && dates.some(i =>
    i.uncertainReason?.includes('原文另有') ||
    (i.field === 'transaction_year' && i.value !== Number(date.slice(0,4))) ||
    (i.field === 'transaction_quarter' && i.value !== 'Q' + Math.ceil(Number(date.slice(5,7)) / 3)));
  const face = items.find(i => i.field === 'face_rent');
  const effective = items.find(i => i.field === 'effective_rent');
  const inverted = face?.unit && effective?.unit && monthlyRent(Number(face.value),face.unit) < monthlyRent(Number(effective.value),effective.unit);
  for (const row of items) {
    const reason = conflict && dates.includes(row) ? '成交日期与年份或季度矛盾，请核对'
      : inverted && row.unit ? '有效租金高于表面租金，请核对金额和单位'  : scope === 'not_closed' ? '请确认已经成交'
      : scope === 'insufficient' ? '成交信息不足，请核对原文' : '';
    if (!reason) continue;
    if (row.confidence === 'high') row.confidence = 'medium';
    if (!row.uncertainReason?.includes(reason)) row.uncertainReason = [reason,row.uncertainReason].filter(Boolean).join('；').slice(0,120);
  }
}

// Common office names, including zh/z, ch/c, sh/s and final nasal variants.
const sounds = new Map<string,string>();
for (const group of '国郭果过 锚茂贸冒毛貌猫 佳嘉家加甲贾假 程成城诚承乘呈晨辰陈宸沉层曾 中忠钟众重仲宗总 衷终 心新鑫信欣馨星兴型行幸 都度渡 大达搭 厦夏下霞沙莎 商尚上桑 世市事是士石时实式十司四斯思寺资 世仕 纪际记基机吉集极济技季计级 建剑健见简间 江疆将 金津今进晋锦京经景晶精静井境 劲近 华花化话 滨宾彬斌冰兵并炳 平苹萍品拼频聘 安岸案 广光逛 场厂常长昌畅藏仓舱 海孩嗨 东冬董动 西希溪熙喜席悉 北贝倍备被 南楠男 蓝兰澜篮烂 望旺王网 远园源元圆苑原缘院员愿 阳洋扬杨央样 融荣容绒蓉 恒衡横亨恒 丰峰风锋枫凤分芬 浦普铺谱 泰太台态 瑞锐睿 洲州周舟轴走邹 立丽力利里理李礼历莉 泽则责择 贸帽 叶业夜页野也 辉汇会惠慧回灰晖辉 绣秀修 智志置致至治支之知直指纸址质子自字紫滋 峰封 德得 卓桌着 浙哲者这 吉继 创闯 双霜 顺舜 信芯 方房芳坊放 路陆鹿录露 绿律旅率 易亿艺意益一壹依伊宜怡移 科柯可克客 快块 奇齐期企启旗七气起其 号浩豪好昊 二尔耳 三山杉善珊 五武伍务物无舞午 六流刘留 八巴吧 九久酒 办半伴班版板 通同童桐铜统 龙隆笼 东栋 新薪 天田添填 贸懋'.split(' ')) {
  const key = sounds.get(group[0]) ?? group[0];
  for (const c of group) sounds.set(c,key);
}
export function soundKey(name: string) {
  return Array.from(name, c => sounds.get(c) ?? c).join('');
}
