import { z } from 'zod';

export const pitchRedactionLocationSchema = z.object({
  kind: z.enum(['confidential', 'contact', 'credential']),
  line: z.number().int().positive(),
  chapter: z.number().int().positive().optional(),
  sheet: z.number().int().positive().optional(),
});
export type PitchRedactionLocation = z.infer<typeof pitchRedactionLocationSchema>;
export const pitchRedactionSummarySchema = z.object({
  count: z.number().int().nonnegative(),
  locations: z.array(pitchRedactionLocationSchema).max(100),
});
export type PitchRedactionSummary = z.infer<typeof pitchRedactionSummarySchema>;

export const redactedPitchFragment = '〔已遮蔽〕';

const confidentialAttribute = /严禁对外披露|不得对外(?:披露|公开|提供|转发)|禁止对外(?:披露|公开|转发)|不(?:得)?外传|不对外(?:披露|公开|提供|分享)?|不对客(?:披露|公开|提供)?|仅供\s*(?:(?:CFO|CEO|高管|管理层|财务负责人|谈判团队)(?:\s*[/、与及]\s*(?:CFO|CEO|高管|管理层))?\s*)?内部(?:参考|使用|查阅)?|仅限内部(?:参考|使用|查阅)|底价\s*保密|暗补(?:返现)?|私下\s*(?:口头\s*)?(?:底价|报价|返现|补贴)|(?:\b(?:strictly confidential|internal only|do not disclose|not for (?:external|client) (?:use|distribution))\b)/iu;
const confidentialSuffix = /[（(【]\s*(?:保密|绝密|机密|不外传|不对客)\s*[）)】]/u;
const confidentialLabel = /^(?:绝密|机密|内部机密|(?:内部)?保密底价|保密(?:条款|内容)?|内部(?:备注|信息|条款|使用|价格?|底价|底线)|(?:个人)?薪酬明细\s*\(?保密\)?|底价\s*\(?保密\)?|confidential(?: terms?)?|internal notes?)\s*(?:[:=]|$)/iu;
const classifiedTitle = /^(?:绝密|机密|内部机密)(?:原件|资料|文件|材料|数据)?$/u;
const wholeDisclosure = /(?:全文|全篇|整份(?:文档|文件|资料)|本(?:件|文件|文档|原件))\s*(?:为|系|属|均为|:)\s*(?:绝密|机密|仅供内部)/u;
const privateBlock = /^(?:内部备注(?:及客户名称)?|内部信息|内部条款|内部底线|(?:内部)?保密底价|底价|仅内部使用|仅供内部(?:参考)?|保密|绝密|机密|内部机密(?:数据|文件|资料|材料)?|confidential|internal notes?)\s*[:：]?$/iu;
const publicBlock = /^(?:可对客|公开|对外)(?:信息|资料|内容|策略|口径|报价|方案|备选|信息与下一步)?\s*(?:[:：]|$)/u;
const sensitiveAmount = /(?:\d|[零〇一二两三四五六七八九十百千万亿]+\s*(?:元|万|亿)|[:=]\s*\S)/u;
const classifiedPrice = /^(?:商办|(?:内部)?保密)?底价\s*[:=]|^(?:客户)?私密底线\s*(?=\d)|^(?:内部|客户)底线\s*(?=[：:=]?\s*(?:人民币|[¥￥])?\s*\d)|^内部机密(?:只对|仅供|[:=])|^(?:内部备注|内部信息|内部条款)\s+(?=\d)/u;

const credentialLabel = String.raw`(?:(?:API|service[ _-]*role)[ _-]*(?:key|secret|token)|access[ _-]*(?:key(?:[ _-]*id)?|token)|refresh[ _-]*token|auth(?:orization)?[ _-]*token|client[ _-]*secret|private[ _-]*key|secret[ _-]*(?:key|token)|(?:数据库|服务|管理|登录)密码|密码|(?:API|接口|访问|应用|服务)?密钥|访问令牌|(?:access[ _-]*)?token|password|passwd|credentials?|凭据)`;
const credentialField = new RegExp(
  String.raw`(?<label>(?:^|(?<=[\s{[(,，;；|/]))[`+"\x22\x27"+String.raw`*_]*${credentialLabel}[`+"\x22\x27"+String.raw`*_]*\s*(?:[:：=]|为|是)\s*)(?<value>(?:Bearer|Basic)[ \t]+[\w.~+/-]{8,}=*|"[^"\n]+"|'[^'\n]+'|\x60[^\x60\n]+\x60|[^\s,，;；。！？|\])}]+)`, 'giu');
const credentialToken = /\b(?:Bearer[ \t]+[\w.~+/-]{8,}=*|Basic[ \t]+[\w+/]{8,}={0,2}|(?:sk-(?:proj-)?|gh[pousr]_|github_pat_|sb_secret_|xox[baprs]-)[\w-]{12,}|eyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]{8,})\b/giu;
const pem = /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----[\s\S]*?(?:-----END (?:[A-Z0-9]+ )*PRIVATE KEY-----|$)/gu;
const protectedValue = /^(?:〔已遮蔽〕|\{\{REDACTED_(?:CONTACT|PRIVATE|BUDGET)_\d+\}\}|[✱*•]{3,})$/u;
const headingPattern = /^ {0,3}(#{1,6})[ \t]+/u;
const numberedChapter = /^(?:第[一二三四五六七八九十\d]+章|(?:[一二三四五六七八九十]+|\d+)[、.．:：]\s*)/u;
const clauseBody = /[^。！？!?；;，,|｜\t]+(?:(?<=\d)[,，](?=\d)[^。！？!?；;，,|｜\t]+)*/gu;

export function pitchRedactionLocations(lines: readonly string[]) {
  let chapter = 0;
  let titleSeen = false;
  return lines.map((line, index) => {
    const depth = headingPattern.exec(line)?.[1].length;
    if (depth === 1 && !titleSeen) titleSeen = true;
    else if (depth === 1 || depth === 2 || !depth && numberedChapter.test(line.trim())) chapter++;
    return { line: index + 1, ...(chapter > 0 && { chapter }) };
  });
}

export function pitchRedactionSummary(locations: readonly PitchRedactionLocation[]): PitchRedactionSummary {
  return { count: locations.length, locations: locations.slice(0, 100) };
}

const exactCredential = new RegExp(`^${credentialLabel}$`, 'iu');

export function pitchSensitiveFieldKind(label: string): PitchRedactionLocation['kind'] | undefined {
  const plain = label.normalize('NFKC').replace(/["'\x60*]/g, '').trim();
  if (exactCredential.test(plain)) return 'credential';
  if (/^(?:底价|客户底线|(?:内部)?保密底价|底价保密|内部(?:备注|信息|条款|价格?|底价|底线)|暗补(?:返现)?|(?:个人|单人)?薪酬明细\s*\(?保密\)?|绝密|机密|内部机密|confidential price|reservation price|internal notes?)$/iu.test(plain)) return 'confidential';
}

export function isSensitivePitchField(label: string) {
  return Boolean(pitchSensitiveFieldKind(label));
}

export function redactConfidentialPitchText(input: string, replace = () => redactedPitchFragment) {
  const original = input.replace(/\r\n?/g, '\n');
  const positions = pitchRedactionLocations(original.split('\n'));
  const locations: PitchRedactionLocation[] = [];
  const mark = (index: number, kind: PitchRedactionLocation['kind']) => {
    locations.push({ kind, ...(positions[index] ?? { line: index + 1 }) });
    return replace();
  };
  const withoutPem = original.replace(pem, (value, offset: number) => {
    const index = original.slice(0, offset).split('\n').length - 1;
    return mark(index, 'credential') + '\n'.repeat(value.split('\n').length - 1);
  });
  const source = withoutPem.split('\n');
  let hiddenColumns = new Map<number, PitchRedactionLocation['kind']>();
  let tableSeparator = '';
  const isTable = (line: string) => /^\s*[|｜].+[|｜]\s*$/u.test(line) || line.includes('\t');
  let confidentialDepth: number | undefined;
  let plainBlock = false;
  let taggedNext: PitchRedactionLocation['kind'] | undefined;
  let fence = '';
  let comment = false;
  const result = source.map((line, index) => {
    const marker = /^ {0,3}(\x60{3,}|~{3,})/.exec(line)?.[1];
    const hidden = Boolean(fence || marker || comment || /^\s*<!--/.test(line));
    if (fence) {
      if (marker?.startsWith(fence)) fence = '';
    } else if (!comment && marker) fence = marker;
    if (!fence) comment = (comment || line.includes('<!--')) && !line.includes('-->');
    const depth = hidden ? undefined : headingPattern.exec(line)?.[1].length;
    const plain = line.normalize('NFKC').replace(/^[\s#>*\-]+|[*\x60_]/g, '').trim()
      .replace(/^(?:\[([^\]]+)\]|【([^】]+)】)\s*:?$/u, '$1$2');
    const subheading = depth && plain.replace(numberedChapter, '');
    if (depth && confidentialDepth !== undefined && depth <= confidentialDepth) confidentialDepth = undefined;
    if (depth || !hidden && publicBlock.test(plain)) {
      plainBlock = false;
      taggedNext = undefined;
    }
    if (confidentialDepth !== undefined && hidden) return '';
    if (!plain) return line;
    if (wholeDisclosure.test(plain) || (classifiedTitle.test(plain.replace(/\.(?:docx?|xlsx?|pdf|md|txt|csv)$/iu, '')) || /^(?:仅(?:供)?内部|绝密|机密)[-_－—].+\.(?:docx?|xlsx?|pdf|md|txt|csv)$/iu.test(plain))) {
      confidentialDepth = depth ?? 0;
      return mark(index, 'confidential');
    }
    if (subheading && privateBlock.test(subheading)) {
      confidentialDepth = depth;
      mark(index, 'confidential');
      return '';
    }
    if (confidentialDepth !== undefined) {
      if (hidden || !publicBlock.test(plain)) return '';
      confidentialDepth = undefined;
    }
    if (!hidden && publicBlock.test(plain)) confidentialDepth = undefined;
    if (!hidden && !depth && (plainBlock || taggedNext) && !publicBlock.test(plain)) {
      const kind = taggedNext;
      taggedNext = undefined;
      if (plainBlock || !kind) return '';
      const end = line.search(/[；;。！？]|(?<!\p{N})[,，]|[,，](?!\p{N})/u);
      return mark(index, kind) + (end === -1 ? '' : line.slice(end));
    }
    if (!hidden && !depth) {
      const blockLabel = /^(?:内部备注|内部信息|内部条款|内部底线|(?:内部)?保密底价|底价)\s*[:=]\s*(?:\((?:仅|只)[^)]{1,20}\))?$/u;
      if (privateBlock.test(plain) || blockLabel.test(plain)) {
        plainBlock = true;
        return mark(index, 'confidential');
      }
    }
    const standalone = confidentialAttribute.exec(plain);
    if (!hidden && !depth && standalone && plain.replace(standalone[0], '').trim() === ':') {
      taggedNext = 'confidential';
      return line;
    }
    if (!depth && /[:=]$/u.test(plain) && exactCredential.test(plain.slice(0, -1).trim())) {
      taggedNext = 'credential';
      return line;
    }
    const separator = line.includes('\t') ? '\t' : line.includes('|') ? '|' : '｜';
    if (!isTable(line) || separator !== tableSeparator) hiddenColumns = new Map();
    tableSeparator = separator;
    const protectedRow = isTable(line) ? line.split(separator).map((cell, column) => {
      const known = pitchSensitiveFieldKind(cell);
      if (known) {
        hiddenColumns.set(column, known);
        return cell;
      }
      const kind = hiddenColumns.get(column);
      if (!kind || !cell.trim() || /^:?-{2,}:?$/.test(cell.trim()) || protectedValue.test(cell.trim())) return cell;
      return cell.replace(/\S(?:.*\S)?/u, () => mark(index, kind));
    }).join(separator) : line;
    let privateLabel = false;
    const safe = protectedRow.replace(clauseBody, fragment => {
      const text = fragment.normalize('NFKC').replace(/^[\s#>*\-]+|[\x60_*]/g, '').trim();
      const labeled = confidentialLabel.test(text) || classifiedPrice.test(text);
      const explicit = confidentialAttribute.exec(text);
      const tagged = Boolean(explicit || confidentialSuffix.test(text));
      const markedContent = confidentialSuffix.test(text) || explicit && (!/^(?:严禁|不得|禁止)对外/u.test(text)
        && text.replace(explicit[0], '').replace(/[\s:：=()（）【】]/g, '').length > 0);
      const linkedAmount = privateLabel && sensitiveAmount.test(text) && /底价|返现|暗补|内部价|薪酬/.test(text);
      privateLabel = tagged && !sensitiveAmount.test(text);
      if (isTable(line) && pitchSensitiveFieldKind(text)) return fragment;
      if (protectedValue.test(text) || !linkedAmount && !labeled && !(tagged && (sensitiveAmount.test(text) || markedContent))) return fragment;
      if (depth && !sensitiveAmount.test(text)) return fragment;
      const indent = fragment.match(/^\s*(?:#{1,6}\s+|[-+*]\s+|\d+[.)]\s+)?/)?.[0] ?? '';
      return indent + mark(index, 'confidential');
    });
    return safe.replace(credentialField, (match, label: string, value: string) =>
      protectedValue.test(value) ? match : label + mark(index, 'credential'))
      .replace(credentialToken, () => mark(index, 'credential'));
  }).join('\n');
  return { text: result, locations, review: locations.length > 0 };
}
