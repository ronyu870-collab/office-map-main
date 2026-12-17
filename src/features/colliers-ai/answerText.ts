import { hasRestrictedClientCopy, stripRestrictedSentences } from '@/src/lib/shared-intelligence/delivery/desensitization';

const heading = /^\s*(?:#{1,6}\s+|\*\*)(.+?)(?:\*\*)?[\s：:]*$/;
const advisory = /^(?:下一步|建议|落地建议|谈判|带看|客户|微信|给客户|英文邮件|邮件|行动建议|Next steps?|Recommendations?|Negotiation|Email|Message|WeChat|Client (?:message|email)|CFO email)/i;
const internal = /^(?:内部|免责声明|口径|统计口径|数据来源|来源说明|说明与限制|Internal\b|Disclaimer\b|Methodology\b|Sources?\b)/i;
const draft = /^(?:客户微信|微信(?:推荐语|文案|话术)?|给客户的微信|客户话术|英文邮件|客户邮件|邮件(?:正文)?|Email|Message|WeChat|Client (?:message|email)|CFO email)/i;
const trailingOffer = /^\s*[*_]*(?:如需[，,、]?\s*(?:我可以|可为您|进一步|我还可以|我们也可以)|如果您(?:需要|希望)[，,]?\s*(?:我可以|可为您|进一步)|如有需要[，,]?\s*(?:我可以|可为您|随时)|(?:If\s+you(?:'d)?\s+(?:like|need|want)|Let\s+me\s+know\s+if\s+you)[\s,]+(?:I\s+can|we\s+can|to\s+run))/i;

export function splitAnswer(raw: string) {
  const body: string[] = [], notes: string[] = [], tail: string[] = [], message: string[] = [];
  let inNotes = false, inTail = false, inDraft = false;
  for (const line of raw.split('\n')) {
    const title = line.match(heading)?.[1].trim();
    if (title) {
      inNotes = internal.test(title);
      inTail ||= advisory.test(title);
      inDraft = draft.test(title);
    }
    if (inNotes || /^(?:口径|数据来源|来源|免责声明|Sources?|Disclaimer)\s*[:：]/i.test(line.trim())) {
      notes.push(line);
      continue;
    }
    (inTail ? tail : body).push(line);
    if (inDraft && !title) message.push(line);
  }
  const allowed = (line: string) =>
    !/仅供参考|不构成.{0,8}建议|佣金|内部|免责|仅限|confidential|for reference only/i.test(line)
    && !hasRestrictedClientCopy(line);
  const clean = (lines: string[]) => {
    const safe: string[] = [];
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      // A removed table header must never leave unlabelled private amounts behind.
      if (line.includes('|') && /^\s*\|?\s*:?-{3,}:?\s*\|/.test(lines[i + 1] ?? '')) {
        const start = i;
        while (lines[i + 1]?.includes('|')) i++;
        const table = lines.slice(start, i + 1);
        if (table.every(allowed)) safe.push(...table);
      } else {
        const visible = stripRestrictedSentences(line, sentence => !allowed(sentence));
        if (visible || !line) safe.push(visible);
      }
    }
    while (safe.length && !safe[safe.length - 1].trim()) safe.pop();
    while (safe.length && trailingOffer.test(safe[safe.length - 1])) {
      safe.pop();
      while (safe.length && (!safe[safe.length - 1].trim() || /^\s*[-*_]{3,}\s*$/.test(safe[safe.length - 1]))) safe.pop();
    }
    return safe.join('\n').replace(/〔[^〔〕\n]+〕/g, '').trim();
  };
  const cleanedBody = clean(body);
  const cleanedFull = clean([...body, ...tail]);
  const cleanedMessage = clean(message);
  const hasSubstantiveBody = body.some(line => line.includes('|')) || cleanedBody.length >= 180;
  return {
    lead: body.join('\n').trim(),
    tail: tail.join('\n').trim(),
    notes: notes.join('\n').trim(),
    client: cleanedMessage && !hasSubstantiveBody ? cleanedMessage : cleanedFull,
    brief: cleanedFull,
  };
}
