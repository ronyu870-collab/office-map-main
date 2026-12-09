import { plainPitchText } from './emphasis';

export function visiblePitchCopy(value?: string) {
  const text = plainPitchText(value ?? '').trim();
  return text && !/^[-‐‑‒–—―－]+$/u.test(text) ? value : undefined;
}

const ordinal = /^(?:第[一二三四五六七八九十百零〇两\d０-９]+[章节部分](?:[\s、.．:：)）-]+|(?=\p{Script=Han}))|[（(][一二三四五六七八九十百零〇两\d０-９]+[)）]\s*|(?:[一二三四五六七八九十百零〇两]+|[\d０-９]+)[、.．:：)）](?![\d０-９])\s*|[0０][\d０-９]\s+|(?:Part|Chapter)\s+[\d０-９]+\s*[:：.．–—-]\s*)/iu;

export function pitchSectionTitle(title: string) {
  let stripped = title.trim();
  while (ordinal.test(stripped)) stripped = stripped.replace(ordinal, '').trim();
  return stripped || title;
}

export function distinctPitchSections(titles: readonly string[]) {
  const sections = new Map<string, string>();
  for (const raw of titles) {
    const title = pitchSectionTitle(raw);
    const key = pitchSectionKey(title);
    if (key && !sections.has(key)) sections.set(key, title);
  }
  return [...sections.values()];
}

export const pitchSectionKey = (title: string) => pitchSectionTitle(title).normalize('NFKC').replace(/\s+/g, ' ').trim().toLowerCase();

export const pitchTimelineHeading = /排期|时间|流程|步骤|阶段|里程碑|timeline|schedule|process|steps|phases|milestones/i;
export const pitchRosterHeading = /讲师|团队|负责人|分工|职责|面试官|导师|speaker|instructor|team|interviewer|responsibilit|facilitator/i;
export const pitchDocumentPair = /^([^:：|｜。！？；;\n]{1,60}?)\s*([:：|｜])\s*(\S[\s\S]*)$/u;
export const pitchDatePrefix = /^((?:\d{4}[-/.])?\d{1,2}[-/.]\d{1,2}(?:\s*[-–至]\s*\d{1,2}[-/.]\d{1,2})?|(?:\d{4}年)?\d{1,2}月(?:\d{1,2}日)?|(?:Q|第)\s*[1-4一二三四](?:季度|阶段)?|(?:Week|Phase|Step|Stage)\s+\d+|第[\d一二三四五六七八九十]+(?:步|周|天|阶段))\s*(?:[:：–—-]\s*|\s+)(\S[\s\S]*)$/i;

export function pitchNoteCopy(text: string, fallback = '—') {
  const source = text.trim();
  const lead = /^([^，,。！？；;：:\n]{2,54})[，,。！？；;：:]+\s*(\S[\s\S]*)$/u.exec(source);
  if (lead && (lead[1].match(/\p{Script=Han}/gu)?.length ?? 0) <= 23) {
    return { heading: lead[1].trimEnd(), body: lead[2] };
  }
  return { heading: fallback, body: source || '—' };
}

export function usesVerticalPitchTimeline(milestones: readonly { heading: string; body: string }[]) {
  return milestones.length >= 5 || milestones.length >= 3 && milestones.some(({ body }) => body.length > 76);
}

export function pitchDocumentColumns(copy: readonly string[]) {
  return copy.length <= 2 || copy.length === 3 && copy.every(value => value.length <= 85) ? copy.length : 2;
}

export function hasOnlyPitchRoleDuties(members: readonly { title: string; roleTag: string; credentials: readonly string[] }[]) {
  return members.every(member => !visiblePitchCopy(member.title) && !visiblePitchCopy(member.roleTag) && !member.credentials.some(visiblePitchCopy));
}
