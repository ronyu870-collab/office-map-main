import type { UIMessage } from 'ai';

export function questionText(message: UIMessage) {
  return message.parts.flatMap(part => part.type === 'text' ? [part.text] : []).join('\n');
}

/** Use only user instructions up to the selected turn. A receipt may be exported much later. */
export function isEnglishRequest(text: string, previous: readonly string[] = []) {
  for (const raw of [text, ...previous.slice().reverse()]) {
    const query = raw.normalize('NFKC').trim();
    if (/(?:中文|汉语)(?:版|回答|回复|输出|撰写|写|简报|邮件|报告|导出)|(?:用|改成|改为|译成|翻成|切换到)中文|\b(?:in|into|use) (?:simplified |traditional )?chinese\b|chinese only/i.test(query)) return false;
    if (/(?:不要|不用|无需|别用)英(?:文|语)|\b(?:no|not in) english\b/i.test(query)) return false;
    if (/英文|英语|\b(?:in|into|use) english\b|english[- ]only/i.test(query)) return true;
    if (/^(?:继续|再来|同上|导出|下载|发我|给我|生成|好的?|可以|就这个|再生成)(?:一下|这份|报告|简报|文件|客户版|表格|\s|pdf|excel|xlsx|png|[?!.。])*$/i.test(query)) continue;
    if (/^(?:please\s+)?(?:compare|draft|summari[sz]e|show|what|which|how|when|where|can you|could you|calculate|find|write|give me)\b/i.test(query)) return true;
    const han = query.match(/\p{Script=Han}/gu)?.length ?? 0;
    const words = query.match(/[a-z]{2,}/gi)?.length ?? 0;
    if (han || words) return !han || (words >= 4 && words * 2 > han);
  }
  return false;
}

export function englishForTurn(turns: readonly { user: UIMessage }[], index: number) {
  return isEnglishRequest(questionText(turns[index].user), turns.slice(0, index).map(turn => questionText(turn.user)));
}

// Strip explicit exclusions, not the rest of the sentence. A second requested
// time band must survive even when another one was expressly excluded.
const otherPeriod = /(?:工作日|平日|周中|周[一二三四五]|星期[一二三四五]|(?:法定)?节假日|节日|假日|假期|(?:全部|所有|各个?|不同|其他)(?:时段|费率|时段费率)|\b(?:weekdays?|(?:business|working) days?|(?:public |bank |statutory )?holidays?|monday|tuesday|wednesday|thursday|friday|all (?:days|periods|time bands|rates|charges))\b)/i;
const otherPeriods = otherPeriod.source + '(?:\\s*(?:、|和|与|及|或|and|or|&)\\s*' + otherPeriod.source + ')*';
const excludeBefore = new RegExp(
  /(?:(?:不需要|无需|不要|(?<![分特识区类个])别|不再|不|(?<!不)(?:排除|忽略|剔除))(?:把|列出|列|混入|混进|考虑|算上|展示|包括|包含|含|看|要|计入)?\s*|\b(?:exclud(?:e|ing)|except(?: for)?|without|ignore|omit|not|do not include)\s+(?:the\s+)?)/.source + otherPeriods, 'gi',
);
const excludeAfter = new RegExp(otherPeriods + /\s*(?:(?:费用|价格|费率)?(?:除外|不计入|不用列|不要列|不需要)|(?:rates? |charges? )?(?:excluded|omitted)\b)/.source, 'gi');

export function weekendHvacOnly(text: string) {
  const question = text.normalize('NFKC');
  if (/(?:不(?:要|能|用)?|别)(?:仅|只|限于)|(?:不要|别|不)(?:排除|忽略|剔除)|\b(?:not|never|don['’]t)\s+(?:only|just|exclude|omit|ignore|limit)\b/i.test(question)) return false;
  const requested = question.replace(excludeBefore, ' ').replace(excludeAfter, ' ');
  if (otherPeriod.test(requested) || /(?:不要|不看|排除|不含|不考虑)周末|\b(?:except|not|exclud(?:e|ing)) weekends?\b/i.test(requested)) return false;
  return /周末(?:的|期间|非标准时段|加时|加班|加开|延时|中央|使用|\s)*(?:空调|冷气)|(?:空调|冷气)(?:加时|加班|加开|费|收费|价格|在|的|于|\s)*周末/u.test(requested)
    || /\bweekends?\b[^,;.?!\n]{0,32}\b(?:HVAC|air[- ]conditioning)\b|\b(?:HVAC|air[- ]conditioning)\b[^,;.?!\n]{0,32}\bweekends?\b/i.test(requested);
}
