import { z } from 'zod';
import { DAYS_PER_RENT_MONTH } from './cost-model';

const count = (max: number) => z.number().nonnegative().max(max);
const quoteSchema = z.object({
  name: z.string().trim().min(2).max(100),
  dailyRent: count(100000).optional(),
  managementFee: count(100000).optional(),
  rentFreeMonths: count(240).optional(),
});
export const briefMaterialSchema = z.object({
  areaSqm: count(1000000).positive().optional(),
  termMonths: count(240).int().positive().optional(),
  monthlyBudget: count(1000000000).positive().optional(),
  rentBudget: count(1000000).positive().optional(),
  budgetInput: z.object({
    amount: count(1000000000).positive(),
    period: z.enum(['month', 'year', 'term', 'unknown']),
  }).optional(),
  review: z.array(z.enum(['budget-period', 'fee-unit', 'rent-free-unit', 'private-boundary'])).max(4).optional(),
  markets: z.array(z.string().trim().min(1).max(40)).max(8),
  quotes: z.array(quoteSchema).max(12),
});
export type BriefMaterial = z.infer<typeof briefMaterialSchema>;
type Quote = z.infer<typeof quoteSchema>;

export const privatePitchPattern = /(?:私密|底线|不外传|不对外|不对客|仅(?:供)?内部|内部机密|内部价|心理价|底价|内部信息|内部条款|保密(?!会谈|会议|空间|要求|需求|隔音|设计|协议|措施|动线|规则|制度|培训|规范)|经理备注|内部备注|演讲备注|私下|confidential|walk.away|reservation price|bottom line|internal only|speaker notes|(?:客户(?:实名|真实姓名|联系人|电话)|client (?:legal name|contact)|customer full name)\s*[:：])/i;

const budgetPattern = /(?:预算|上限|不超过|最高可接受|budget|price cap|ceiling)[^。；;\n]{0,24}[0-9一二三四五六七八九十]/i;
export const pitchBudgetText = { test: (input: string) => budgetPattern.test(input.normalize('NFKC')) };

export function modelPitchBrief(input: string) {
  const separator = /([\n。；;]|(?<![0-9０-９])[,，]|[,，](?![0-9０-９]))/u;
  return publicPitchBrief(input).split(separator)
    .filter((_, index, parts) => !pitchBudgetText.test(parts[index - index % 2]))
    .join('').trim();
}

export function splitPitchBrief(input: string) {
  const lines = input.split(/\r\n?|\n/);
  let privateSection = false;
  let privateDepth: number | undefined;
  let sectionDepth: number | undefined;
  let fence = '';
  let comment = false;
  const publicLines: string[] = [];
  for (const line of lines) {
    const matchLine = line.normalize('NFKC');
    const trimmed = matchLine.trim();
    const marker = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(matchLine);
    const hiddenHeading = Boolean(fence || marker || comment);
    if (fence) {
      if (marker?.[1].startsWith(fence) && !marker[2].trim()) fence = '';
    } else if (!comment && marker && (marker[1][0] === '~' || !marker[2].includes('`'))) {
      fence = marker[1];
    } else {
      const commentText: string = comment ? '<!--' + matchLine : matchLine;
      comment = commentText.replace(/<!--.*?-->/g, '').includes('<!--');
    }
    const depth = hiddenHeading ? undefined : /^ {0,3}(#{1,6})[ \t]+/.exec(matchLine)?.[1].length;
    if (depth !== undefined) {
      sectionDepth = depth;
      if (privateDepth !== undefined && depth <= privateDepth) {
        privateSection = false;
        privateDepth = undefined;
      }
    }
    const heading = /^(?:#{1,6}\s|\[[^\]]+\]\s*:?$|【[^】]+】\s*:?$)/.test(trimmed);
    const label = trimmed.replace(/^(?:#{1,6}\s+|[-*•]\s*)/, '').replace(/^(?:\[([^\]]+)\]|【([^】]+)】)\s*:?$/, '$1$2');
    const privateHeading = /^(?:内部备注|内部信息|内部条款|内部机密(?:数据)?|演讲备注|仅(?:供)?内部|私密|底价|客户底线|客户实名|客户真实姓名|客户联系人|客户电话|保密|internal notes|confidential|client legal name|client contact|customer full name)\s*(?::.*)?$/i.test(label);
    const publicBoundary = /^(?:对外(?:信息|报价|备选|口径|资料)?|公开(?:信息|报价|资料)?|可对客(?:资料|内容)?)\s*(?::\s*(.*))?$/.exec(label);
    if (privateHeading || heading && privatePitchPattern.test(trimmed)) {
      if (!privateSection) privateDepth = sectionDepth;
      privateSection = true;
      continue;
    }
    if (!hiddenHeading && publicBoundary) {
      privateSection = false;
      privateDepth = undefined;
    }
    if (privateSection) continue;
    const start = !hiddenHeading && publicBoundary ? line.search(/[:：]/) + 1 : 0;
    const privateClause = [...line.slice(start).matchAll(/[^;；。！？!?]+[;；。！？!?]*/g)]
      .find(part => privatePitchPattern.test(part[0].normalize('NFKC')));
    const prefix = privateClause ? line.slice(0, start + privateClause.index).trimEnd() : line;
    if (prefix.trim()) publicLines.push(prefix);
    else if (!privateClause) publicLines.push(line);
  }
  return { text: publicLines.join('\n').trim(), review: privateSection };
}

export function publicPitchBrief(input: string) { return splitPitchBrief(input).text; }

const markets = [
  ['CBD', /CBD|国贸|建国门/i], ['金融街', /金融街/], ['望京-酒仙桥', /望京|酒仙桥/], ['中关村', /中关村/],
  ['丽泽', /丽泽/], ['燕莎', /燕莎/], ['东二环', /东二环/], ['奥运村', /奥运村|奥体/],
  ['亚奥', /亚奥/], ['上地', /上地/], ['亦庄', /亦庄/], ['通州', /通州/], ['丰台', /丰台/],
] as const;

const number = '([0-9]+(?:,[0-9]{3})*(?:\\.[0-9]+)?)';
const readNumber = (value?: string) => value === undefined ? undefined : Number(value.replaceAll(',', ''));
const cleanName = (value: string) => value.trim().replace(/^[-*•\d.、\s]*(?:候选楼宇|候选|楼宇名称|楼宇|楼名|项目名称)?[\s:：]*[「“《]?/, '')
  .replace(/[」”》\s]+$/, '').slice(0, 100);
export const briefNameKey = (name: string) => name.normalize('NFKC').toLowerCase().replace(/[\s·—–-]/g, '');

export function mergeBriefMaterials(materials: readonly BriefMaterial[]): BriefMaterial {
  const merged: BriefMaterial = { markets: [], quotes: [] };
  const quotes = new Map<string, Quote>();
  for (const material of materials) {
    merged.areaSqm ??= material.areaSqm;
    merged.termMonths ??= material.termMonths;
    merged.monthlyBudget ??= material.monthlyBudget;
    merged.budgetInput ??= material.budgetInput;
    merged.review = [...new Set([...(merged.review ?? []), ...(material.review ?? [])])];
    merged.rentBudget ??= material.rentBudget;
    merged.markets = [...new Set([...merged.markets, ...material.markets])].slice(0, 8);
    for (const quote of material.quotes) {
      const key = briefNameKey(quote.name);
      quotes.set(key, { ...quote, ...quotes.get(key) });
    }
  }
  merged.quotes = [...quotes.values()].slice(0, 12);
  if (merged.budgetInput) {
    const { amount, period } = merged.budgetInput;
    merged.monthlyBudget = period === 'month' ? amount : period === 'year' ? amount / 12
      : period === 'term' && merged.termMonths ? amount / merged.termMonths : undefined;
    merged.review = (merged.review ?? []).filter(item => item !== 'budget-period');
    if (merged.monthlyBudget === undefined) merged.review.push('budget-period');
  }
  if (!merged.review?.length) delete merged.review;
  return merged;
}

function statedPeriod(value: string, kind: 'fee' | 'free'): 'day' | 'month' | 'unsupported' | undefined {
  if (/工作日|周|年|business\s*days?|\b(?:weeks?|years?)\b/i.test(value)) return 'unsupported';
  const day = /[/每]\s*(?:天|日|day\b)|每(?:天|日)|(?:天|日|days?)\s*[)）]?\s*$/i.test(value.trim());
  const month = /[/每]\s*(?:月|month\b)|每月|(?:个?月|months?)\s*[)）]?\s*$/i.test(value.trim());
  if (day && month) return 'unsupported';
  if (kind === 'fee' && /万|美元|港币|\b(?:USD|HKD)\b/i.test(value)) return 'unsupported';
  if (kind === 'fee' && (day || month) && /元|\b(?:RMB|CNY)\b/i.test(value)
    && !/平方米|平米|m2|sqm|[/每]\s*平\b|[/每]\s*平\s*[/每]/i.test(value)) return 'unsupported';
  return day ? 'day' : month ? 'month' : undefined;
}

function importMonthly(value: string | undefined, label: string | undefined, kind: 'fee' | 'free', review: NonNullable<BriefMaterial['review']>) {
  if (!value) return;
  const numeric = /^([0-9]+(?:,[0-9]{3})*(?:\.[0-9]+)?)/.exec(value.trim());
  if (!numeric) return;
  const amount = Number(numeric[1].replaceAll(',', ''));
  const a = statedPeriod(value, kind);
  const b = statedPeriod(label ?? '', kind);
  const period = a && b && a !== b ? undefined : a ?? b;
  if (!period || period === 'unsupported' || kind === 'free' && !a && value.trim().slice(numeric[0].length).trim()) {
    review.push(kind === 'fee' ? 'fee-unit' : 'rent-free-unit');
    return;
  }
  if (period === 'month') return amount;
  return kind === 'fee' ? amount * DAYS_PER_RENT_MONTH : amount / DAYS_PER_RENT_MONTH;
}

const rentRate = `${number}\\s*元\\s*(?:[/每]\\s*)?(?:平米|平方米|m2|平)\\s*[/每]?\\s*(天|日|月)`;
const labeledRent = new RegExp(`(?:报价|日租(?:金)?|月租(?:金)?|租金|租赁单价)\\s*[:=：约]?\\s*${rentRate}`, 'i');
const leadingRent = new RegExp(`^[\\s:=：约]*${rentRate}`, 'i');
const managementFee = new RegExp(`物业(?:费)?\\s*[:=：约]?\\s*(${number}(?:\\s*元)?(?:\\s*[/每]\\s*(?:m2|平方米|平米|平))?(?:\\s*[/每]\\s*(?:天|日|月))?)`, 'i');
const quoteTermsBoundary = /[;；]\s*(?=报价|日租|月租|租金|租赁单价|物业|免租|递增|装补)/;

function extractQuoteTerms(name: string, terms: string, review: NonNullable<BriefMaterial['review']>): Quote {
  const rent = labeledRent.exec(terms) ?? leadingRent.exec(terms);
  const free = /免租(?:期)?\s*[:=：约]?\s*((?:[0-9]+(?:,[0-9]{3})*(?:\.[0-9]+)?)(?:\s*(?:个?月|天|日))?)/.exec(terms);
  const fee = managementFee.exec(terms);
  const rentValue = readNumber(rent?.[1]);
  return { name, ...(rentValue !== undefined && { dailyRent: rentValue / (rent?.[2] === '月' ? DAYS_PER_RENT_MONTH : 1) }),
    rentFreeMonths: importMonthly(free?.[1], undefined, 'free', review),
    managementFee: importMonthly(fee?.[1], undefined, 'fee', review) };
}

export function extractBriefMaterial(text: string): BriefMaterial {
  const segment = splitPitchBrief(text.slice(0, 160_000));
  const clean = segment.text.normalize('NFKC');
  const review: NonNullable<BriefMaterial['review']> = segment.review ? ['private-boundary'] : [];
  const area = new RegExp(`(?:面积|办公|需求|约)[^\\d\\n]{0,12}${number}\\s*(万)?\\s*(?:平方米|平米|m2|sqm|平)(?![/\\d])`, 'i').exec(clean)
    ?? new RegExp(`${number}\\s*(万)?\\s*(?:平方米|平米|m2|sqm|平)(?![/\\d])`, 'i').exec(clean);
  const term = /(?:(?<!免)租(?:赁)?期|\blease term)\s*[:=：为]?\s*([0-9]{1,3}|[一二两三四五六七八九十]{1,3})\s*(个?月|年|months?|years?)/i.exec(clean);
  const termDigit = '零一二三四五六七八九'.indexOf(term?.[1] === '两' ? '二' : term?.[1] ?? ' ');
  const months = term ? (termDigit > 0 ? termDigit : term[1] === '十' ? 10 : Number(term[1])) * (/年|year/i.test(term[2]) ? 12 : 1) : undefined;
  const budget = new RegExp(`(?:((?:每月|月度|月|每年|年度|年|全年|全期|合同期|租期内|总))?预算(?:上限)?|预算(每月|每年|全期))\\s*[:=：为约不超过]*\\s*${number}\\s*(万)?\\s*(?:元|人民币)?\\s*(?:[/每]\\s*)?(?:(平米|平方米|m2|平)\\s*[/每]?\\s*)?(月度|年度|月|天|日|年|全期|合同期)?`, 'i').exec(clean);
  const amount = readNumber(budget?.[3]);
  const periodText = budget?.[6] ?? budget?.[2] ?? budget?.[1];
  const period = /月/.test(periodText ?? '') ? 'month' : /年/.test(periodText ?? '') ? 'year'
    : /总|全期|合同期|租期内/.test(periodText ?? '') ? 'term' : 'unknown';
  const quotes: Quote[] = [];
  for (const line of segment.text.split(/\r?\n/)) {
    const explicit = /(?:候选楼宇|候选楼|备选楼|候选|楼宇名称|楼名|项目名称)\s*[:：=]\s*([^\n]+)/.exec(line)?.[1];
    if (explicit) {
      const boundary = quoteTermsBoundary.exec(explicit);
      const names = (boundary ? explicit.slice(0, boundary.index) : explicit).split(/[、,，/]+/).map(cleanName)
        .filter(name => /^[\p{L}\p{N}()（）·\-\s]{2,50}$/u.test(name));
      if (boundary && names.length === 1) {
        quotes.push(extractQuoteTerms(names[0], explicit.slice(boundary.index + boundary[0].length).normalize('NFKC'), review));
        continue;
      }
      for (const name of names) quotes.push({ name });
    }
    const building = /([\p{L}\p{N}·]{2,32}?(?:大厦|中心|广场|大楼|写字楼|SOHO)(?:\s*[A-Z0-9一二三四]+座)?)/iu.exec(line);
    if (!building) continue;
    const name = cleanName(building[1]);
    const terms = line.slice((building.index ?? 0) + building[0].length).normalize('NFKC');
    if (!explicit && !/报价|租金|免租|物业|元|候选|备选/.test(line)) continue;
    quotes.push(extractQuoteTerms(name, terms, review));
  }
  const areaSqm = readNumber(area?.[1]);
  const parsedBudget = amount === undefined ? undefined : amount * (budget?.[4] ? 10_000 : 1);
  const areaBudgetPeriod = budget?.[6];
  const unitBudget = parsedBudget && areaBudgetPeriod && /月|日|天/.test(areaBudgetPeriod)
    ? parsedBudget * (areaBudgetPeriod === '月' ? 1 : DAYS_PER_RENT_MONTH) : undefined;
  if (budget?.[5] && unitBudget === undefined) review.push('budget-period');
  return mergeBriefMaterials([{
    ...(areaSqm && areaSqm * (area?.[2] ? 10000 : 1) <= 1000000 && { areaSqm: areaSqm * (area?.[2] ? 10000 : 1) }),
    ...(months && months <= 240 && { termMonths: months }),
    ...(unitBudget !== undefined && unitBudget <= 1000000 && budget?.[5] && { rentBudget: unitBudget }),
    ...(parsedBudget && parsedBudget <= 1000000000 && !budget?.[5] && { budgetInput: { amount: parsedBudget, period } }),
    review: [...new Set(review)],
    markets: markets.filter(([, pattern]) => pattern.test(clean)).map(([name]) => name).slice(0, 8),
    quotes: quotes.slice(0, 120).flatMap(quote => { const parsed = quoteSchema.safeParse(quote); return parsed.success ? [parsed.data] : []; }),
  }]);
}

const buildingColumn = /^(?:(?:候选)?楼宇(?:名称)?|楼盘(?:名称)?|楼名|项目(?:名称)?|building(?: name)?)$/i;
export function extractBriefRows(rows: readonly (readonly unknown[])[]) {
  let columns: string[] = [];
  const quotes: Quote[] = [];
  const plain: string[] = [];
  const review: NonNullable<BriefMaterial['review']> = [];
  for (const row of rows.slice(0, 2000)) {
    const cells = row.slice(0, 40).map(cell => String(cell ?? '').trim().slice(0, 600));
    if (cells.some(value => buildingColumn.test(value.normalize('NFKC')))) { columns = cells; continue; }
    if (!columns.length) {
      const [label, value] = cells;
      if (label && value) {
        const header = /^(.*预算)(?:\s*[(（]([^()（）]+)[)）])$/.exec(label);
        if (header && /^\d+(?:,\d{3})*(?:\.\d+)?$/.test(value.normalize('NFKC'))) {
          const unit = header[2];
          const hasMoney = /元|万|人民币/.test(unit);
          plain.push(`${header[1]}: ${value}${hasMoney ? unit : '元/' + unit}`);
        } else plain.push(`${label}: ${value}`);
      }
      else plain.push(cells.join(' '));
      continue;
    }
    const valueAt = (pattern: RegExp) => {
      const index = columns.findIndex(column => pattern.test(column.normalize('NFKC')) && !privatePitchPattern.test(column.normalize('NFKC')));
      return { label: columns[index], value: cells[index] };
    };
    const name = cells[columns.findIndex(column => buildingColumn.test(column.normalize('NFKC')))];
    if (!name || privatePitchPattern.test(name)) continue;
    // Private columns are ignored even when they contain ordinary numbers.
    const rent = valueAt(/报价|租金|rent/i);
    const rentValue = readNumber(rent.value?.normalize('NFKC').match(/^([\d,.]+)/)?.[1]);
    const rateUnit = `${rent.label ?? ''} ${rent.value ?? ''}`;
    const free = valueAt(/免租|rent.free/i);
    const fee = valueAt(/物业|management fee/i);
    const quote = quoteSchema.safeParse({
      name: cleanName(name),
      ...(rentValue !== undefined && /月|month|天|日|day/i.test(rateUnit) && { dailyRent: rentValue / (/月|month/i.test(rateUnit) ? DAYS_PER_RENT_MONTH : 1) }),
      rentFreeMonths: importMonthly(free.value?.normalize('NFKC'), free.label?.normalize('NFKC'), 'free', review),
      managementFee: importMonthly(fee.value?.normalize('NFKC'), fee.label?.normalize('NFKC'), 'fee', review),
    });
    const market = valueAt(/商圈|区域|submarket/i).value;
    if (market) plain.push(market);
    if (quote.success) quotes.push(quote.data);
  }
  return mergeBriefMaterials([extractBriefMaterial(plain.join('\n')), { markets: [], quotes, review: [...new Set(review)] }]);
}

export const hasBriefMaterial = (material: BriefMaterial) =>
  Boolean(material.areaSqm || material.termMonths || material.monthlyBudget || material.rentBudget || material.budgetInput || material.review?.length || material.markets.length || material.quotes.length);
