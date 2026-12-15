import { plainPitchText } from './emphasis';
import type { MarkdownBlock } from './markdown-deck';
import { estimatePitchTextWidth } from './text-layout';
import type { PitchSlide } from './types';

export function visiblePitchCopy(value?: string) {
  const text = plainPitchText(value ?? '').trim();
  return text && !/^[-‐‑‒–—―－]+$/u.test(text) ? value : undefined;
}

export function hasSparsePitchBody(items: readonly { body: string }[]) {
  if (!items.length || items.length > 2) return false;
  const bodies = items.map(({ body }) => plainPitchText(body));
  if (bodies.some(body => !visiblePitchCopy(body) || /^(?:待补充|待核实|资料待|待确认|Evidence pending|To be confirmed)/i.test(body))) return false;
  const width = bodies.reduce((total, body) => total + estimatePitchTextWidth(body, 1), 0);
  return width < (items.length === 1 ? 18.5 : 14);
}

export function usesCompactPitchStory(slide: Extract<PitchSlide, { kind: 'freeform' }>) {
  return slide.variant === 'open-story' && !slide.images?.length && !slide.sourcePageIds?.length
    && !slide.sourceNote && hasSparsePitchBody(slide.sections);
}

const ordinal = /^(?:第[一二三四五六七八九十百零〇两\d０-９]+[章节部分](?:[\s、.．:：)）-]+|(?=[\p{Script=Han}\d０-９]))|[（(][一二三四五六七八九十百零〇两\d０-９]+[)）]\s*|[一二三四五六七八九十百零〇两]+[、.．:：)）]\s*|[\d０-９]+(?:[、)）]|[.．:：](?![\d０-９]))\s*|[0０][\d０-９]\s+|(?:Part|Chapter)\s+[\d０-９]+\s*[:：.．–—-]\s*)/iu;

export function pitchSectionTitle(title: string) {
  let stripped = title.trim();
  while (ordinal.test(stripped)) stripped = stripped.replace(ordinal, '').trim();
  return stripped || title;
}

export function directorHeading(value: string) {
  return pitchSectionTitle(value)
    .replace(/[（(][^()（）]*(?:压力测试|待确认草稿|测试括注|占位测试|draft only|stress test)[^()（）]*[）)]/gi, '')
    .trim();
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

export function documentSectionTopics(title: string, sections: readonly string[]) {
  const topics = distinctPitchSections(sections);
  const body = topics.filter(topic => pitchSectionKey(topic) !== pitchSectionKey(title));
  return body.length >= 2 ? body : topics;
}

export const pitchSectionKey = (title: string) => pitchSectionTitle(title).normalize('NFKC').replace(/\s+/g, ' ').trim().toLowerCase();

export const pitchTimelineHeading = /排期|时间|流程|步骤|阶段|里程碑|timeline|schedule|process|steps|phases|milestones/i;
export const pitchRosterHeading = /讲师|团队|负责人|分工|职责|面试官|导师|speaker|instructor|team|interviewer|responsibilit|facilitator/i;
export const pitchMetricHeading = /编制|指标|数据|比例|预算|目标值|headcount|metrics|targets|figures|budget|KPI/i;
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

export function pitchTimelineCopy(text: string, period: string) {
  const note = pitchNoteCopy(text);
  if (note.heading !== '—') return note;
  const clause = text.split(/并(?=提交|发放|完成|开展|发布|安排|组织)|\s+and\s+/i, 1)[0].trim();
  if (clause.length <= 16) {
    const rest = text.slice(clause.length).replace(/^(?:并|\s+and\s+)/i, '').trim();
    return rest ? { heading: clause, body: rest } : { heading: '—', body: text };
  }
  if (!/\p{Script=Han}/u.test(clause)) {
    const heading = clause.split(/\s+/).slice(0, 4).join(' ');
    return heading.length <= 36 ? { heading, body: text } : { heading: '—', body: text };
  }
  const verb = /^(?:完成|组织|开展|启动|发布|提交|确认|安排|交付|推进)/u.exec(clause)?.[0] ?? '';
  const words = [...new Intl.Segmenter('zh', { granularity: 'word' }).segment(clause)]
    .filter(word => word.isWordLike).slice(-3).map(word => word.segment).join('');
  return { heading: words && words !== period && words.length <= 12 ? verb + words : '—', body: text };
}

export function pitchTimelineKey(section: string, milestones: readonly { period: string }[]) {
  // Dates and stage positions identify a schedule even when the descriptions change.
  const periods = milestones.map(({ period }) => period.normalize('NFKC').replace(/\s+/g, '').toLowerCase());
  return JSON.stringify([pitchSectionKey(section), periods]);
}

export function usesVerticalPitchTimeline(milestones: readonly { heading: string; body: string }[]) {
  return milestones.length >= 5 || milestones.length >= 3 && milestones.some(({ body }) => body.length > 76);
}

export function pitchPointLayout(count: number, variant: string) {
  if (count === 4) return variant === 'numbered-cards' ? 'grid-stack' : 'grid';
  if (count <= 3) return count > 1 && variant === 'anchor-split' ? 'anchor' : 'columns';
  return variant === 'numbered-cards' ? 'grid-dense' : 'grid';
}

export function pitchRosterColumns(duties: readonly string[]) {
  return duties.length > 2 && duties.some(duty => duty.length > 145) ? 2 : duties.length;
}

export function compactDocumentText(text: string, limit: number) {
  const weight = (character: string) => /[^\u0000-\u00ff]/.test(character) ? 2 : 1;
  let width = 0;
  let end = 0;
  for (const character of text) {
    width += weight(character);
    if (width > limit) {
      const prefix = text.slice(0, end).trimEnd();
      const boundary = prefix.lastIndexOf(' ');
      return (boundary > prefix.length * .75 ? prefix.slice(0, boundary) : prefix) + '…';
    }
    end += character.length;
  }
  return text;
}

export function markdownBlockText(block: MarkdownBlock) {
  return block.kind === 'table' ? [block.headers, ...block.rows].map(row => row.join(' | ')).join('\n')
    : block.order ? `${block.order}. ${block.text}` : block.text;
}
