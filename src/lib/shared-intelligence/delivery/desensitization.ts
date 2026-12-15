// JSON delivery only. Drop sensitive rows as units so their values cannot survive a removed label.
const privateKey = /internal|confidential|restrictedtenant|tenant(?:details?|list|names?|roster)|privateprice|reservationprice|landlordbottom|negotiationfloor|private(?:note|remark)|(?:floor|bottom|reserve|minimum|min|base)(?:rent|price|rate)|(?:rent|price)floor|(?:保密|机密|受限)(?:资料|原文|内容|名单|明细|租户|报价|价格)|底价|底租|内部|保密|租户(?:明细|名单|名称)|受限租户|谈判底线|佣金/i;
const privateCopy = /最低(?:可接受|可承受|能接受|可谈|允许|承诺)(?:的)?(?:租金|报价|价格|租价)|(?:租金|报价|价格|租价)(?:的)?(?:底线|红线|下限)|(?:底线|保底|最低接受|最低可谈)(?:租金|租价|报价|价格|价)|租户(?:清单|名录|名单|名称|信息)|受限.{0,4}租户|租户.{0,4}(?:受限|保密)|restrict(?:ed|ion)\s*(?:tenant|occupier)|tenant\s*(?:list|names?|details?|roster)|(?:minimum(?:[ -]acceptable)?|lowest(?:[ -]acceptable)?|reserve|reservation|bottom|floor)\s*(?:rent|price|rate)|(?:rent|price|rate)\s*(?:floor|bottom)|底价|底租|内部(?:判断|分析|评价|口径|评估|备注|测算|参考|专用|资料|使用)|仅供内部|受限租户|租户明细|谈判底线|保密条款|internal\s*(?:only|assessment|notes?|use|pricing)|(?:floor|bottom|reserve)\s*price|已脱敏|已遮蔽|\{\{\s*redacted|受控不披露|\*{3,}|\[redacted\]/i;
const rentOrPrice = '(?:每?(?:平方米|平米))?(?:每?[年月日天])?(?:租金单价|租金|租价|租赁价格|租赁报价|月租|年租|日租|报价|价格)';
const acceptance = '(?:(?:所|能|能够|可|可以|愿意|肯|只能)?(?:接受|承受|同意|允许|承诺)|可谈)';
const minimum = '(?:最低|最少|至少)';
const landlord = '(?:业主|房东|出租方)(?:的|要求|表示|回复|说|称|坚持|明确){0,3}[\\s,:]*';
const rentFloorClause = new RegExp([
  minimum + acceptance + '的?' + rentOrPrice,
  acceptance + '的?' + minimum + '的?' + rentOrPrice,
  rentOrPrice + '[\\s,:]*' + '(?:不能|不可|不得|不可以|不许|不接受|不会接受)(?:再)?(?:低于|低过|少于|降到|降至)',
  landlord + minimum + '的?' + rentOrPrice,
  landlord + rentOrPrice + '[\\s,:]*(?:不低于|不少于|' + minimum + '(?:是|为|也?要|也?得))',
].join('|'), 'u');
const internalLabels = /(?:数据|规则|来源|源)版本|仅(?:限)?管理员(?:可见|查看)|证据(?:编号|标识|摘要)|\b(?:data version|admin(?:istrator)?[ -]only|evidence (?:id|number))\b/i;
const normalize = (key: string) => key.normalize('NFKC').replace(/[\s_.-]/g, '');
const classifiedScope = /^(?:visibility|visibilityScope|audience|access|classification|edition|scope|sourceScope|permission|sensitivity|disclosure)$/i;

export function hasRestrictedClientCopy(text: string) {
  const hanSpacing = /(?<=\p{Script=Han})\s+(?=\p{Script=Han})/gu;
  const normalized = text.normalize('NFKC').replace(hanSpacing, '');
  const plain = normalized.replace(/[\p{Cf}*_~\x60\u0000-\u0008\u000b-\u000c\u000e-\u001f\u007f]/gu, '').replace(hanSpacing, '');
  return privateCopy.test(normalized) || privateCopy.test(plain) || rentFloorClause.test(plain) || internalLabels.test(plain);
}

// Keep sentence endings with the text they delimit. Never split decimal amounts.
export function stripRestrictedSentences(text: string, isRestricted = hasRestrictedClientCopy): string {
  if (!isRestricted(text)) return text;
  const sentences = text.match(/[^。；;！？!?\r\n]+[。；;！？!?\r\n]*/g) ?? [];
  let expectAmount = false;
  const visible = sentences.filter(sentence => {
    const continuation = expectAmount && /^(?:人民币\s*|[¥￥]\s*)?\d[\d.,]*(?:\s*(?:[万亿]?元|CNY|RMB))?[。.!！]?$/i.test(sentence.trim());
    const restricted = isRestricted(sentence);
    expectAmount = restricted && !/\d/.test(sentence);
    return !restricted && !continuation;
  }).join('').trim();
  // A soft line break may have split a restricted phrase across two fragments.
  return isRestricted(visible) ? '' : visible;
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
    const safe = clean(filtered);
    return safe === undefined ? [] : [[key, safe]];
  }));
  return Object.keys(result).length ? result : undefined;
}

export function sanitizeForClientEdition(payload: unknown): unknown {
  return clean(payload) ?? null;
}
