// JSON delivery only. Drop sensitive rows as units so their values cannot survive a removed label.
const privateKey = /internal|confidential|restrictedtenant|tenant(?:details?|list|names?|roster)|privateprice|reservationprice|landlordbottom|negotiationfloor|private(?:note|remark)|(?:raw)?brochure(?:excerpt|text|notes?|remarks?)|(?:floor|bottom|reserve|minimum|min|base)(?:rent|price|rate)|(?:rent|price|rate)s?(?:floor|bottom)|(?:保密|机密|受限)(?:资料|原文|内容|名单|明细|租户|报价|价格)|底价|底租|内部|保密|租户(?:明细|名单|名称)|受限租户|谈判底线|佣金/i;
const explicitFloor = /(?:租金|报价|价格|租价|成交价)(?:的)?(?:底线|红线|下限)|(?:底线|保底|最低接受|最低可谈)(?:租金|租价|报价|价格|价)|底价|底租|让步底线|谈判底线/i;
const privateCopy = /租户(?:清单|名录|名单|名称|信息)|受限.{0,4}租户|租户.{0,4}(?:受限|保密)|restrict(?:ed|ion)\s*(?:tenant|occupier)|tenant\s*(?:list|names?|details?|roster)|保密条款|内部(?:判断|分析|评价|口径|评估|备注|测算|参考|专用|资料|使用|租金|租价|[月日年]租|成交价|报价|价格|底线|价(?!值))|仅(?:供|限)内部|internal\s*(?:only|assessment|notes?|use|pricing)|\binternal[ -]+(?:rent|price|rate|quote)\b|已脱敏|已遮蔽|\{\{\s*redacted|受控不披露|\*{3,}|\[redacted\]/i;
const rawBrochureCopy = /(?:楼书|招商手册|项目原件)(?:原文|摘录|节选)|(?:未经审核|未审)(?:的)?(?:楼书|条款|备注)|(?:raw|unreviewed)\s+(?:brochure|leasing material|landlord notes?)|brochure\s+(?:excerpts?|verbatim)/iu;
const rentOrPrice = '(?:每?(?:平方米|平米))?(?:每?[年月日天])?(?:租金单价|租金|租价|租赁价格|租赁报价|月租|年租|日租|报价|价格)';
const acceptance = '(?:(?:所|能|能够|可|可以|愿意|肯|只能)?(?:接受|承受|同意|允许|承诺)|可谈)';
const minimum = '(?:最低|最少|至少)';
const landlord = '(?:业主|房东|出租方|房主)(?:的|方面|要求|表示|回复|说|称|坚持|明确){0,4}[\\s,:]*';
const chineseDeal = '(?:能|能够|可|可以|愿意|肯)?(?:谈(?:到|至)?|给(?:到|至)?|做到|做至|成(?:交|交到)|签(?:下|到|约)?|让到|降到|降至|接受)';
const money = '(?:(?:人民币|[¥￥])\\s*\\d|(?:每平(?:方米|米|方)?(?:每?[年月日天])?|每[年月日天]|' + rentOrPrice + ')\\s*(?:为|是|[:=])?\\s*\\d|\\d[\\d.,]*\\s*(?:[万亿]?元|CNY|RMB))';
const rentFloorClause = new RegExp([
  minimum + '\\s*' + acceptance + '\\s*的?\\s*' + rentOrPrice,
  acceptance + '\\s*的?\\s*' + minimum + '\\s*的?\\s*' + rentOrPrice,
  rentOrPrice + '[\\s,:]*' + '(?:不能|不可|不得|不可以|不许|不接受|不会接受)(?:再)?(?:低于|低过|少于|降到|降至)',
  landlord + minimum + '的?' + rentOrPrice,
  landlord + rentOrPrice + '[\\s,:]*(?:不低于|不少于|' + minimum + '(?:是|为|也?要|也?得))',
  chineseDeal + '的最低(?:水平|价位|档|金额|租金|价格)',
  acceptance + '(?:的)?(?:底线|红线)',
  minimum + chineseDeal + '(?:的)?(?:水平|价位|租金|价格|报价|底线)',
  '(?:成交|签约|议价|让价)(?:的)?底线|最低(?:可|能|可以)?成交(?!面积|租期|时长|量|套数)',
  minimum + chineseDeal + '[\\s,:]*(?:也?要|是|为|只能)?\\s*' + money,
  landlord + minimum + '[\\s,:]*(?:也?要|是|为)?\\s*' + money,
  landlord + '(?:再)?(?:低|少)于[^。；;！？!?]{0,32}(?:不签|不接受|不谈|不做)',
].join('|'), 'u');
const negotiationFloorVerb = /最低(?:能|可|可以)?(?:谈|给|让|降)到([^。；;！？!?]*)/gu;
const leaseMeasure = /^\s*[:：]?\s*(?:(?:起租|可租)面积|租期|起计时长|\d[\d.,]*\s*(?:平方米|平米|m2|个月|年|天|小时|分钟)(?:的|[。；;，,！!]|$))/i;
const englishFloor = /\b(?:(?:reserve|reservation|bottom|floor|walk[- ]away)[\s-]*(?:rents?|prices?|rates?)|(?:rents?|prices?|rates?)[\s-]*(?:floors?|bottoms?(?:[\s-]*lines?)?)|(?:minimum|lowest)[ -](?:acceptable|negotiable|signable|achievable|deal|agreed)[ -](?:(?:monthly|annual|daily)\s+)?(?:rents?|prices?|rates?|level|offer|figure)|(?:lowest|least)\s+(?:(?:rents?|prices?|rates?|amount|level|figure)\s+)?(?:the\s+(?:landlord|owner|lessor)|they|we|he|she)\s+(?:(?:can|could|will|would|might|can really)\s+)?(?:accept|take|give|offer|do|sign|settle\s+for|agree\s+to|go(?:\s+to)?)|(?:(?:landlord|owner|lessor)(?:'s|’s)?|(?:this|it|that)\s+(?:is|was)\s+(?:our|the|their|my))\s+(?:(?:absolute|final|negotiating|negotiation)\s+)?bottom\s+line)\b/i;
const englishMinimumPrice = /\b(?:minimum|lowest)[\s_-]*(?:(?:monthly|annual|daily|rental)\s+)*(?:rents?|prices?|rates?)\b(?![\s-]+(?:free|duration|period|area|size|term)\b)/gi;
const publicComparison = /(?:among|across|of|in)\s+(?:(?:a|the|this|our)\s+)?(?:(?:\d+|two|three|four)\s+)?(?:(?:public(?:ly)?|openly)\s+(?:advertised|listed|posted|quoted|asking|comparison|listings)|(?:advertised|listed|asking|published)\s+(?:prices?|rents?|rates?|quotes?|options?|buildings?|properties))\b/.source;
const publicPriceSource = new RegExp(String.raw`^\s+(?:(?:publicly\s+(?:advertised|listed|posted|quoted)|(?:advertised|listed|posted|quoted)\s+publicly)\b|${publicComparison})`, 'i');
const publicComparisonLead = new RegExp(String.raw`^${publicComparison}[^.!?;]*?,\s*(?:[^,]{1,80}\s+has\s+)?(?:the\s+)?$`, 'i');
const publicPriceQualifier = /\b(?:public|published|advertised|listed|asking)\s+$/i;

function hasEnglishMinimumPrice(text: string) {
  return deliverySentences(text).some(sentence => [...sentence.matchAll(englishMinimumPrice)].some(match => {
    const before = sentence.slice(0, match.index).trimStart();
    const after = sentence.slice(match.index + match[0].length);
    return !publicPriceSource.test(after) && !publicComparisonLead.test(before) && !publicPriceQualifier.test(before);
  }));
}
const englishMoney = String.raw`(?:[$¥£€]\s*\d|(?:CNY|RMB|USD|GBP|EUR)\s*\d|\d+(?:\.\d+)?\s*(?:yuan|dollars?|pounds?|euros?|CNY|RMB|USD|GBP|EUR|\/(?:m[²2]|sq\s*ft|month)))`;
const englishNegotiation = new RegExp([
  /\b(?:landlord|owner|lessor|rents?|prices?|rates?)\b[^.;!?]{0,80}\b(?:won['’]t|will\s+not|can['’]t|cannot|wouldn['’]t|would\s+not|refuses?\s+to)\s+(?:go\s+below|drop\s+below|take\s+less\s+than|accept\s+less\s+than|sign\s+(?:for\s+)?less\s+than)\s*/i.source + englishMoney,
  /\b(?:landlord|owner|lessor)\b[^.;!?]{0,65}\b(?:go|do|offer|sign(?:\s+at)?)\s+(?:as\s+low\s+as|no\s+lower\s+than)\s*/i.source + englishMoney,
  /\b(?:landlord|owner|lessor)\b[^.;!?]{0,65}\b(?:can|could|will|would)\s+(?:go|come|drop)\s+down\s+to\s*/i.source + englishMoney,
  /\b(?:landlord|owner|lessor)(?:['’]s)?\s+minimum\s+(?:is\s+)?/i.source + englishMoney,
  /\b(?:landlord|owner|lessor)['’]s\s+(?:lowest|minimum)\s+(?:rent|rate|price|offer)\s+(?:is|was)\s*/i.source + englishMoney,
].join('|'), 'i');
const internalLabels = /(?:数据|规则|来源|源)版本|仅(?:限)?管理员(?:可见|查看)|证据(?:编号|标识|摘要)|\b(?:data version|admin(?:istrator)?[ -]only|evidence (?:id|number))\b/i;
const privateBusinessUse = /内部(?:成本|优惠|保密|方案|试算|折扣|补贴)|\binternal[-\s]+(?:costs?|discounts?|offers?|scenarios?|estimates?|quotes?)\b/i;
const normalize = (key: string) => key.normalize('NFKC').replace(/[\s_.-]/g, '');
const classifiedScope = /^(?:visibility|visibilityScope|audience|access|classification|edition|scope|sourceScope|permission|sensitivity|disclosure)$/i;

// An access label governs the whole sentence, including any apparently public price.
const sentenceScope = /仅(?:供|限)?内部|内部(?:资料|使用|参考|专用|查阅|保密|备注|信息|条款|传阅|流转)|[机機]密|绝密|(?:保密(?:资料|报价|文件|信息|内容|条款|价格|底价)|(?<![\p{Script=Han}])保密(?=[\s,、。;:!?】)\]]|$))|(?:不得|禁止|严禁|不)外传|(?:不得|禁止|严禁|不)(?:对外|对客)(?:披露|公开|提供|分享|转发|传播|分发)|\b(?:confidential|secrets?|internal[\s-]*(?:only|use|notes?|circulation|distribution)|not\s+for\s+(?:(?:external|client)\s+(?:use|distribution)|distribution)|do\s+not\s+(?:disclose|distribute|share))\b/iu;
const hanSpacing = /(?<=\p{Script=Han})\s+(?=\p{Script=Han})/gu;
function plainClientCopy(normalized: string) {
  return normalized.replace(/[\p{Cf}*_~\x60\u0000-\u0008\u000b-\u000c\u000e-\u001f\u007f]/gu, '').replace(hanSpacing, '');
}

function hasSentenceScope(normalized: string, plain: string) {
  return sentenceScope.test(plain) || internalLabels.test(plain)
    || normalized.includes('_') && sentenceScope.test(normalized.replaceAll('_', ' '));
}

function hasNegotiationFloor(plain: string) {
  return explicitFloor.test(plain) || rentFloorClause.test(plain) || englishFloor.test(plain)
    || hasEnglishMinimumPrice(plain) || englishNegotiation.test(plain)
    || [...plain.matchAll(negotiationFloorVerb)].some(match => !leaseMeasure.test(match[1]));
}

export function hasRestrictedClientCopy(text: string) {
  const normalized = text.normalize('NFKC').replace(hanSpacing, '');
  const plain = plainClientCopy(normalized);
  return hasSentenceScope(normalized, plain) || privateCopy.test(normalized) || privateCopy.test(plain)
    || rawBrochureCopy.test(plain) || hasNegotiationFloor(plain) || privateBusinessUse.test(plain);
}

// Keep abbreviations with the following amount. A unit at the end of a
// sentence can also precede the next sentence ("per mo. Listed rent ...").
const abbreviation = /\b(?:approx|est|min|max|no|vs|sq|ltd|inc|corp|co|llc|llp|plc|mr|mrs|ms|dr|prof)[.．]$/iu;
const unitAbbreviation = /\b(?:ft|mo|yr|sqm|m)[.．]$/iu;
const nextSentence = /^\s+(?![Pp]er\b)(?:[A-Z][a-z]+\b|\p{Script=Han})/u;
export function deliverySentences(text: string) {
  const parts = text.split(/(?<=[。；;！？!?\n])|(?<=\r)(?!\n)|(?<=[.．])(?=\s|$)/u);
  if (parts.length < 2) return parts;
  const sentences: string[] = [];
  let pending = '';
  for (const [index, part] of parts.entries()) {
    pending += part;
    const next = parts[index + 1];
    if (next && (abbreviation.test(part) || (unitAbbreviation.test(part) && !nextSentence.test(next))
      || (/[.．]$/u.test(part) && /^\s+[a-z]/u.test(next)))) continue;
    sentences.push(pending);
    pending = '';
  }
  return sentences;
}

const quoteLabel = /(?:(?:最低)?(?:公开|对外|挂牌|公示|当前挂牌)(?:最低)?(?:租金|租价|报价|价格)|(?:表面|表观)租金|面价|市场(?:均价|参考价)|(?:lowest\s+)?(?:asking|listed|advertised|published|public|market average)\s+(?:rent|price|rate|quote))/.source;
const quoteNumber = /(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?/.source;
const quoteCurrency = /(?:CNY|RMB|USD|GBP|EUR)/.source;
const quoteSuffix = /(?:[万亿]?元|yuan|dollars?|pounds?|euros?)/.source;
const priceUnit = /(?:\s*(?:\/\s*|\bper\s+)(?:平方米|平米|平|月|年|天|日|sq\.?\s*(?:ft|m)\.?|m2|month|day|year|mo\.?|yr\.?))/.source;
const quoteUnit = priceUnit + '{0,2}';
const publicQuote = new RegExp('^' + quoteLabel + '\\s*(?:[:=]|为|是|is\\b|of\\b)?\\s*'
  + '(?:(?:[¥$£€]|人民币|' + quoteCurrency + ')\\s*' + quoteNumber
  + '|' + quoteNumber + '\\s*(?:' + quoteCurrency + '|' + quoteSuffix + '))' + quoteUnit + '$', 'iu');
const pricePrefix = '(?:[¥$£€]|人民币|' + quoteCurrency + ')';
const floorAmount = '(?:' + pricePrefix + '\\s*)?' + quoteNumber + '(?:\\s*(?:' + quoteCurrency + '|' + quoteSuffix + '))?' + quoteUnit;
// Treat even loosely formatted numbers as private continuations. Recovering
// a public quote above requires a strictly formatted, distinguishable amount.
const standaloneAmount = new RegExp('^(?:(?:每平方米|每平米|每平|每月|每天|每年)\\s*)*'
  + '(?:' + pricePrefix + '\\s*)?\\d[\\d,.]*(?:\\s*(?:' + quoteCurrency + '|' + quoteSuffix + '))?'
  + priceUnit + '*[。.!?;]?$', 'iu');
export function isStandaloneRestrictedAmount(text: string) {
  return standaloneAmount.test(text.normalize('NFKC').trim());
}

const explicitFloorAmounts = new RegExp(
  '^(?:(?:' + landlord + ')?(?:成交底价|底价|底租|底线价?|价格下限|租金下限|最低(?:可|能)?(?:做到|给到|谈到|接受的?租金))'
  + '|(?:(?:the|our)\\s+)?(?:(?:landlord|owner|lessor)[’\\x27]s\\s+)?'
  + '(?:(?:(?:minimum|lowest|reserve|reservation|bottom|floor)\\s+(?:(?:acceptable|monthly|annual|daily)\\s+)*)(?:rents?|prices?|rates?)'
  + '(?:\\s+(?:the (?:landlord|owner|lessor)|they|we)\\s+(?:can|will)\\s+(?:accept|do|sign|take|offer))?))'
  + '\\s*(?:[:=]|是|为|is\\b|are\\b|of\\b)?\\s*(?:每平(?:方米|米)?每?[年月日天]?)?\\s*'
  + floorAmount + '(?:\\s+and\\s+' + floorAmount + ')*$', 'iu');
const priceNumber = new RegExp('(' + quoteNumber + ')\\s*([万亿]?)', 'gu');
export function priceAmounts(text: string) {
  return [...plainClientCopy(text.normalize('NFKC')).replace(/m2\b/gi, '').matchAll(priceNumber)]
    .map(([, amount, scale]) => Number(amount.replaceAll(',', '') + (scale === '万' ? 'e4' : scale === '亿' ? 'e8' : '')));
}
const refersToEarlierQuote = /^\s*(?:(?:this|it|that)\s+(?:is|was)\b|这(?:就)?是|其为)|[前后]者|[前后]一个|第[一二][个项档]|(?:该|此|这(?:个|一)?|上述|前述)(?:价格|报价|价位|金额|租金)|\b(?:the (?:latter|former)|the (?:first|second)(?:\s+(?:amount|figure|price|quote|rate|rent|one))?|the lower\s+(?:amount|figure|price|quote|rate|rent)|(?:that|this)\s+(?:amount|figure|price|quote|rate|rent))\b/iu;
const potentialQuoteAntecedent = /\p{N}|[零一二三四五六七八九十百千万亿]{2,}|报价|租金|价格|底价|\b(?:rent|price|rate|quote|amount|CNY|RMB|USD|hundred|thousand|million)\b/iu;

// Keep line boundaries so the caller can still identify restricted Markdown headings.
export function removeReferencedQuoteAntecedents(text: string, isRestricted = hasRestrictedClientCopy) {
  const sentences = deliverySentences(text);
  let previous = -1;
  for (const [index, sentence] of sentences.entries()) {
    if (!sentence.trim()) continue;
    if (previous >= 0 && refersToEarlierQuote.test(plainClientCopy(sentence.normalize('NFKC'))) && isRestricted(sentence)) {
      const antecedent = sentences[previous].normalize('NFKC');
      // The earlier amount can be written as digits or described in a quote clause.
      // A singular reference can identify even the only published amount as a floor.
      if (potentialQuoteAntecedent.test(antecedent)) {
        sentences[previous] = sentences[previous].replace(/[^\r\n]/g, '');
      }
    }
    previous = index;
  }
  return sentences.join('');
}

function visibleClause(sentence: string, isRestricted: (text: string) => boolean) {
  if (!isRestricted(sentence)) return sentence;
  const normalized = sentence.normalize('NFKC');
  const plain = plainClientCopy(normalized);
  // A prior publication pass can replace the scope label with a redaction
  // marker. Its original extent is unknown, so never recover a quote from it.
  if (hasSentenceScope(normalized, plain) || privateCopy.test(normalized) || privateCopy.test(plain)
    || rawBrochureCopy.test(plain) || privateBusinessUse.test(plain) || !hasNegotiationFloor(plain)) return '';
  const parts = sentence.trim().replace(/[。；;！？!?．.]+$/, '').split(/[，、]|,(?!\d{3}(?:\D|$))/u).map(part => part.trim());
  // Recover only a pair of explicit prices. A bare floor label can refer back
  // to the listed price, even when other fragments mention numbers or fees.
  if (parts.length !== 2) return '';
  const [visible, restricted] = parts;
  const quote = visible.normalize('NFKC');
  const floor = plainClientCopy(restricted.normalize('NFKC'));
  if (!publicQuote.test(quote) || isRestricted(visible) || refersToEarlierQuote.test(floor)
    || !hasNegotiationFloor(floor) || !explicitFloorAmounts.test(floor)) return '';
  const [listed] = priceAmounts(quote);
  const floors = priceAmounts(floor);
  if (!Number.isFinite(listed) || !floors.length || floors.some(amount => !Number.isFinite(amount) || amount === listed)) return '';
  const ending = /[。；;！？!?．.\n\r]+$/.exec(sentence)?.[0] ?? '';
  return /^\s*/.exec(sentence)?.[0] + visible + (visible.endsWith(ending) ? '' : ending);
}

export function stripRestrictedSentences(text: string, isRestricted = hasRestrictedClientCopy): string {
  if (!isRestricted(text)) return text;
  const sentences = deliverySentences(removeReferencedQuoteAntecedents(text, isRestricted));
  let restrictedBefore = false;
  const visible: string[] = [];
  for (let index = 0; index < sentences.length; index++) {
    const sentence = sentences[index];
    const next = sentences[index + 1];
    if (/[\r\n]$/.test(sentence) && next && !isRestricted(sentence) && !isRestricted(next)
      && isRestricted(sentence + next)) {
      index++;
      restrictedBefore = true;
      continue;
    }
    if (!sentence.trim()) continue;
    const restricted = isRestricted(sentence);
    if (!restrictedBefore || !isStandaloneRestrictedAmount(sentence)) visible.push(visibleClause(sentence, isRestricted));
    restrictedBefore = restricted;
  }
  const clean = visible.join('').trim();
  return isRestricted(clean) ? '' : clean;
}

export function isRestrictedClientRecord(record: Record<string, unknown>) {
  return Object.entries(record).some(([key, val]) => {
    const name = normalize(key);
    if (/^(?:internalOnly|isInternal|(?:is)?restricted(?:Tenant|Source)?|(?:is)?confidential|(?:is)?sensitive)$/i.test(name))
      return val === true || val === 1 || (typeof val === 'string' && /^(?:true|1)$/i.test(val));
    return typeof val === 'string' && classifiedScope.test(name) &&
      /internal|private|restricted|confidential|admin[_ -]?history|内部|受限|保密/i.test(val);
  });
}

function clean(value: unknown): unknown {
  if (typeof value === 'string') return value === '' ? value : stripRestrictedSentences(value) || undefined;
  if (Array.isArray(value)) return value.map(clean).filter(item => item !== undefined);
  if (value === null || typeof value !== 'object') return value;
  const record = value as Record<string, unknown>;
  if (isRestrictedClientRecord(record)) return;
  // Strip labelled columns together with their positional cells or keyed values.
  const headers = Array.isArray(record.columns) ? record.columns : record.headers;
  const blockedKeys = new Set<string>();
  const blockedIndexes = new Set<number>();
  if (Array.isArray(headers)) {
    headers.forEach((header, index) => {
      if ((typeof header === 'string' && (privateKey.test(normalize(header)) || hasRestrictedClientCopy(header))) || clean(header) === undefined) {
        blockedIndexes.add(index);
        if (typeof header === 'string') blockedKeys.add(header);
        else if (header && typeof header.key === 'string') blockedKeys.add(header.key);
      }
    });
    if (headers.length && blockedIndexes.size === headers.length) return;
  }
  const entries = Object.entries(record);
  if (entries.some(([key, val]) => {
    const name = normalize(key);
    if (typeof val !== 'string') return false;
    return /^(?:label|title|key|field|name|kind|type|heading|metric)$/i.test(name)
      && (privateKey.test(normalize(val)) || hasRestrictedClientCopy(val));
  })) return undefined;
  const result = Object.fromEntries(entries.flatMap(([key, val]) => {
    if (privateKey.test(normalize(key)) || hasRestrictedClientCopy(key)) return [];
    let filtered = val;
    if (blockedIndexes.size && Array.isArray(val)) {
      if (val === headers) filtered = val.filter((_, i) => !blockedIndexes.has(i));
      else if (['rows', 'options', 'data'].includes(key)) {
        const removeKeys = (obj: Record<string, unknown>) =>
          Object.fromEntries(Object.entries(obj).filter(([k]) => !blockedKeys.has(k)));
        filtered = val.map(row => {
          if (Array.isArray(row)) return row.filter((_, i) => !blockedIndexes.has(i));
          if (!row || typeof row !== 'object') return row;
          const result = removeKeys(row);
          for (const group of ['values','cells']) {
            const cells = result[group];
            if (cells && typeof cells === 'object') result[group] = Array.isArray(cells)
              ? cells.filter((_, i) => !blockedIndexes.has(i)) : removeKeys(cells as Record<string, unknown>);
          }
          return result;
        });
      }
    }
    if (key === 'rows' && Array.isArray(headers) && Array.isArray(filtered)) {
      // Positional cells may empty out without shifting values under another column.
      filtered = filtered.map(row => Array.isArray(row) ? row.map(cell => clean(cell) ?? null) : row);
    }
    const safe = clean(filtered);
    return safe === undefined ? [] : [[key, safe]];
  }));
  return Object.keys(result).length ? result : undefined;
}

export function sanitizeForClientEdition(payload: unknown): unknown {
  return clean(payload) ?? null;
}
