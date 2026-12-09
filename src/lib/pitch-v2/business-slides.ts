import { matchingPitchText } from './intake';
import { colliersDefaultMedia, type ColliersAssetRole } from '@/src/lib/presentation/colliers-brand';
import { compactDocumentText, markdownBlockText, type MarkdownBlock, type MarkdownPage, type parseMarkdownDeck } from './markdown-deck';
import {
  distinctPitchSections, pitchDatePrefix as datePrefix, pitchDocumentPair as detailPair, pitchNoteCopy,
  pitchRosterHeading, pitchSectionKey, pitchSectionTitle, pitchTimelineHeading, visiblePitchCopy,
} from './document-copy';
import { pitchCopy, type PitchLanguage } from './locale';
import { isNonOfficePitchScenario, resolvePitchScenario } from './scenarios';
import type { PitchDeck, PitchSlide, PitchThemeId, SlideKind } from './types';

const shellArtwork = {
  cover: 'brand-3d-blue', agenda: 'agenda', 'chapter-divider': 'brand-rings', 'closing-contact': 'closing-signature',
} as const satisfies Partial<Record<SlideKind, ColliersAssetRole>>;

export function businessShellMedia(kind: keyof typeof shellArtwork, language?: PitchLanguage) {
  return colliersDefaultMedia(shellArtwork[kind], language);
}

export const pitchTeamLeadRole = /(?:^|[ /·])(?:团队负责人|本?项目负责人|总负责人|项目总监|团队主管|team lead|project lead|project director|engagement lead)(?=$|[ /·])/i;

export function isBusinessPitchDeck(deck: Pick<PitchDeck, 'scenario' | 'title'>) {
  return deck.scenario ? isNonOfficePitchScenario(deck.scenario)
    : /^商务汇报(?:\s|$)/.test(deck.title) || isNonOfficePitchScenario(resolvePitchScenario(deck.title));
}

const businessTitles = {
  cover: ['封面', 'Cover'], agenda: ['目录', 'Agenda'], 'chapter-divider': ['章节', 'Section divider'],
  'executive-summary': ['执行摘要', 'Executive summary'], 'key-points': ['要点', 'Key points'],
  'kpi-showcase': ['关键指标', 'Key metrics'], 'decision-matrix': ['决策与取舍', 'Decision and trade-offs'],
  'scenario-options': ['备选方案', 'Options'], timeline: ['时间安排', 'Timeline'],
  'workstream-roadmap': ['工作安排', 'Workstream plan'], 'team-roster': ['团队分工', 'Roles and responsibilities'],
  'case-study': ['复盘案例', 'Case study'], 'closing-contact': ['封底', 'Closing slide'], freeform: ['自由内容页', 'Blank content slide'],
} as const satisfies Partial<Record<SlideKind, readonly [string, string]>>;

type BusinessKind = keyof typeof businessTitles;
export function isBusinessSlideKind(kind: SlideKind): kind is BusinessKind {
  return Object.hasOwn(businessTitles, kind);
}

export function createBusinessSlide(kind: BusinessKind, id: string, theme: PitchThemeId, language?: PitchLanguage, title?: string): PitchSlide {
  const tr = (zh: string, en: string) => pitchCopy(language, zh, en);
  const [zhTitle, enTitle] = businessTitles[kind];
  const base = { id, title: title || tr(zhTitle, enTitle) };
  const missing = '—';
  const pending = { heading: tr('待补充', 'To add'), body: missing };
  const official = theme === 'colliers-official';
  const metric = (zh: string, en: string) => ({ label: tr(zh, en), value: missing });
  switch (kind) {
    case 'cover': return { ...base, kind, variant: official ? 'colliers-editorial' : 'atelier-editorial', image: businessShellMedia(kind, language), recommendation: missing };
    case 'agenda': return { ...base, kind, variant: official ? 'colliers-agenda' : 'clean-index', image: businessShellMedia(kind, language),
      items: [{ title: tr('主要结论', 'Findings') }, { title: tr('后续安排', 'Next steps') }] };
    case 'chapter-divider': return { ...base, kind, variant: official ? 'colliers-midnight' : 'dark-split', image: businessShellMedia(kind, language),
      chapter: 1, verdict: missing, agenda: [missing] };
    case 'closing-contact': return { ...base, kind, variant: official ? 'colliers-signature' : 'contact', image: businessShellMedia(kind, language), contacts: [] };
    case 'executive-summary': return { ...base, kind, variant: 'board-brief', verdict: missing,
      metrics: [metric('指标', 'Metric'), metric('结果', 'Result')],
      rationale: [{ ...pending, heading: tr('主要依据', 'Evidence') }, { ...pending, heading: tr('当前风险', 'Risk') }], actions: [pending] };
    case 'key-points': return { ...base, kind, variant: 'structured-grid', points: [pending] };
    case 'kpi-showcase': return { ...base, kind, variant: 'featured-metric', metrics: [metric('指标', 'Metric')], conclusion: missing };
    case 'decision-matrix': return { ...base, kind, variant: 'three-pillar-verdict', conclusion: missing,
      pillars: [{ ...pending, heading: tr('依据', 'Evidence') }, { ...pending, heading: tr('风险', 'Risk') }, { ...pending, heading: tr('行动', 'Action') }] };
    case 'scenario-options': return { ...base, kind, variant: 'decision-table', scenarios: [tr('方案甲', 'Option A'), tr('方案乙', 'Option B')]
      .map(name => ({ name, headline: missing, metric: missing, benefits: [missing], considerations: [missing] })) };
    case 'timeline': return { ...base, kind, variant: 'milestone-track', milestones: [{ ...pending, period: missing }] };
    case 'workstream-roadmap': return { ...base, kind, variant: 'swimlane-gantt',
      periods: [tr('准备', 'Preparation'), tr('实施', 'Delivery'), tr('复盘', 'Review')],
      streams: [tr('工作安排', 'Work plan'), tr('验收安排', 'Acceptance')].map(name => ({ name, tasks: [{ label: missing, start: 0, span: 1 }] })) };
    case 'team-roster': return { ...base, kind, variant: 'advisory-grid', members: Array.from({ length: 3 }, () => ({
      name: missing, title: missing, roleTag: missing, experience: missing, credentials: [missing],
    })) };
    case 'case-study': return { ...base, kind, variant: 'editorial-case', image: businessShellMedia('chapter-divider', language),
      client: missing, challenge: missing, strategy: missing, outcome: missing, facts: [metric('范围', 'Scope'), metric('结果', 'Result')] };
    case 'freeform': return { ...base, kind, variant: 'two-column-story', sections: [pending] };
  }
}

const documentVariants = {
  'key-points': ['numbered-cards', 'structured-grid', 'anchor-split'],
  freeform: ['two-column-story', 'dark-quote-split'],
  comparison: ['matrix-table'],
  timeline: ['horizontal-milestones', 'milestone-track'],
  'workstream-roadmap': ['swimlane-gantt', 'phased-workstreams'],
  'kpi-showcase': ['hero-four-up', 'featured-metric'],
  'team-roster': ['advisory-grid', 'governance-split'],
  'scenario-options': ['three-columns', 'decision-table'],
  'project-highlights': ['hero-pillars', 'spec-cards'],
} as const;

const currency = '(?:[￥¥$€£]|人民币|美元|美金|港元|港币|欧元|英镑|日元|(?:CNY|RMB|USD|HKD|EUR|GBP|JPY|AUD|CAD|SGD|CHF)\\b)';
const metricNumber = '[+−-]?(?:[0-9０-９]{1,3}(?:[,， ][0-9０-９]{3})+|[0-9０-９]+)(?:[.．][0-9０-９]+)?';
const metricUnit = '(?:[万亿](?:元|美元|人民币)?|元|[%％‰]|人|个|名|席|场|份|条|项|m2|平方米|FTEs?\\b|hires?\\b|positions?\\b|people\\b|employees?\\b|roles?\\b|million\\b|billion\\b)';
const metricValue = new RegExp(`^((?:${currency}\\s*)?${metricNumber}(?:\\s*${metricUnit})?(?:\\s*${currency})?)(?=$|[\\s，,。；;（(—])([\\s\\S]*)$`, 'iu');

function metricDetail(text: string) {
  const value = text.trim().replace(/^[，,。；;—]\s*/u, '');
  const copy = matchingPitchText(value);
  const parentheses = /\((?:[^()]|\([^()]*\))*\)/gu;
  if (copy.normalized.replace(parentheses, '').trim()) return value;
  return [...copy.normalized.matchAll(parentheses)].map(match => copy.source(match.index + 1, match.index + match[0].length - 1).trim())
    .filter(Boolean).join(' · ') || undefined;
}

function documentItems(blocks: MarkdownBlock[]) {
  const items: { name: string; body: string; order?: string; pipe?: boolean }[] = [];
  let active: (typeof items)[number] | undefined;
  for (const block of blocks) {
    if (block.kind === 'table' || block.kind === 'quote') continue;
    const pair = detailPair.exec(block.text);
    if (block.kind === 'heading') {
      active = { name: block.text, body: '' };
      items.push(active);
    } else if (active) {
      active.body = [active.body, block.text].filter(Boolean).join('\n');
    } else {
      items.push({ name: pair?.[1].trim() ?? '', body: pair?.[3] ?? block.text, order: block.order, pipe: /[|｜]/.test(pair?.[2] ?? '') });
    }
  }
  return items;
}

function documentNote(item: ReturnType<typeof documentItems>[number]) {
  return item.name ? { heading: item.name, body: item.body || '—' } : pitchNoteCopy(item.body);
}

function chapterHeading(title: string, page: MarkdownPage) {
  return page.blocks.filter(block => block.kind === 'heading').slice(0, 3).map(markdownBlockText).filter(value => value !== title);
}

function documentTable(page: MarkdownPage, table: Extract<MarkdownBlock, { kind: 'table' }>, base: DocumentSlideBase, language?: PitchLanguage): PitchSlide {
  const header = (text: string) => text || '—';
  const columns = table.headers.slice(1).map((label, index) => ({
    key: `column-${index}`, label: header(label),
    numeric: table.rows.every(row => /^[+$¥€£-]?\d[\d,.]*(?:%|‰)?$/.test(row[index + 1] ?? '')),
  }));
  const description = documentItems(page.blocks).find(item => item.body)?.body;
  return {
    ...base, kind: 'comparison', variant: 'matrix-table', rowHeading: header(table.headers[0]),
    columns: columns.length ? columns : [{ key: 'column-0', label: pitchCopy(language, '内容', 'Details') }],
    options: table.rows.map(([name, ...values]) => ({
      name: header(name),
      values: Object.fromEntries(columns.flatMap(({ key }, index) => values[index] ? [[key, values[index]]] : [])),
    })),
    subtitle: description && compactDocumentText(description, 115),
  };
}

type DocumentSlideBase = { id: string; title: string; speakerNotes?: string };
export function createDocumentPage(page: MarkdownPage, language?: PitchLanguage): PitchSlide {
  const { id, title, blocks } = page;
  const shortTitle = compactDocumentText(title, 125);
  const base: DocumentSlideBase = { id, title: shortTitle,
    speakerNotes: [...(title === shortTitle ? [] : [title]), ...blocks.map(markdownBlockText)].join('\n\n') || undefined };
  const items = documentItems(blocks);
  const notes = items.map(item => documentNote(item));
  const named = items.filter(item => item.name && item.body);
  const is = (pattern: RegExp) => pattern.test(title);
  const table = blocks.find(block => block.kind === 'table');
  if (table) return documentTable(page, table, base, language);
  const quote = blocks.find(block => block.kind === 'quote');
  if (quote?.kind === 'quote') return {
    ...base, kind: 'freeform', variant: 'dark-quote-split',
    sections: [{ heading: '—', body: compactDocumentText(quote.text, 200) }, ...notes.slice(0, 3)],
  };
  const milestones = items.map(({ name, body, order }) => {
    const date = datePrefix.exec(name ? `${name}: ${body}` : body);
    if (date) {
      const [, when, detail] = date;
      const label = detailPair.exec(detail);
      return { period: compactDocumentText(when, 34), ...documentNote({ name: label?.[1] ?? '', body: label?.[3] ?? detail }) };
    }
    if (order || name && is(pitchTimelineHeading)) {
      return { period: order ?? name, ...(order ? documentNote({ name, body }) : pitchNoteCopy(body)) };
    }
  });
  const streams = named.map(({ name, body }) => {
    const lines = body.split('\n');
    const tasks = lines.flatMap(line => {
      const date = datePrefix.exec(line);
      return date ? [{ period: date[1], label: date[2] }] : [];
    });
    return { name, tasks, complete: tasks.length === lines.length };
  });
  const periods = [...new Set(streams.flatMap(stream => stream.tasks.map(task => task.period)))];
  if (streams.length >= 2 && streams.length === items.length && streams.length <= 4
    && streams.every(({ complete, tasks }) => complete && tasks.length <= 3) && periods.length >= 3 && periods.length <= 6) return {
    ...base, kind: 'workstream-roadmap', variant: 'swimlane-gantt', periods,
    streams: streams.map(({ name, tasks }) => ({
      name: compactDocumentText(name, 42), tasks: tasks.map(({ period, label }) => ({
        label: compactDocumentText(label, 58), start: periods.indexOf(period), span: 1,
      })),
    })),
  };
  const recognized = milestones.filter(item => item !== undefined);
  if ((is(pitchTimelineHeading) && (recognized.length || blocks.some(block => block.kind === 'bullet')))
    || (recognized.length >= 2 && recognized.every(item => /\D/.test(item.period)))) {
    const allMilestones = milestones.map((milestone, index) => {
      if (milestone) return milestone;
      const stage = (page.itemOffset ?? 0) + index + 1;
      return { period: pitchCopy(language, `阶段 ${stage}`, `Stage ${stage}`), ...documentNote(items[index]) };
    });
    return { ...base, kind: 'timeline', variant: allMilestones.length <= 4 ? 'horizontal-milestones' : 'milestone-track',
      milestones: allMilestones };
  }
  const roster = () => ({
    ...base, kind: 'team-roster' as const, variant: 'advisory-grid' as const,
    sourceNote: pitchCopy(language, '职责分工', 'Roles and responsibilities'),
    speakerNotes: named.map(({ name, body }) => `${name}：${body}`).join('\n\n'),
    members: named.slice(0, 4).map(({ name, body }) => ({ name, title: '—', roleTag: '—', experience: body, credentials: ['—'] })),
  });
  const metricHeading = is(/编制|指标|数据|比例|headcount|metrics|targets|figures|KPI/i);
  if (named.length && is(pitchRosterHeading)
    && (is(/分工|职责|responsibilit/i) || !metricHeading && named.some(item => item.pipe))) return roster();
  const metrics = named.flatMap(({ name, body }) => {
    const copy = matchingPitchText(body);
    if (/^(?:\d{4}[-/.]\d{1,2}[-/.]\d{1,2}|\d{1,2}[-/]\d{1,2})(?=$|[\s:(])/u.test(copy.normalized)) return [];
    const parsed = metricValue.exec(copy.normalized);
    if (!parsed) return [];
    const beforeDetail = parsed[1].length;
    return [{ label: name, value: copy.source(0, beforeDetail).trim(), detail: metricDetail(copy.source(beforeDetail, parsed[0].length)) }];
  });
  if (metrics.length >= 2 || metrics.length && metricHeading) {
    return { ...base, kind: 'kpi-showcase', variant: metrics.length >= 3 ? 'hero-four-up' : 'featured-metric', metrics: metrics.slice(0, 4), conclusion: '—' };
  }
  if (named.length && (is(pitchRosterHeading) || named.every(item => item.pipe))) return roster();
  if (named.length >= 2 && is(/方案|对比|优劣|备选|option|alternative|comparison|trade.off/i)
    && (named.every(item => /^(?:方案|option|alternative)/i.test(item.name)) || !is(/校招方案|招聘方案|training plan/i))) return {
    ...base, kind: 'scenario-options', variant: 'three-columns',
    scenarios: named.slice(0, 3).map(({ name, body }) => ({
      name: compactDocumentText(name, 56), headline: compactDocumentText(body.split('\n')[0], 110), metric: '—',
      benefits: body.split('\n').filter(line => /^(?:优势|优点|benefits?|pros?)[：:]/i.test(line)).map(line => compactDocumentText(line.replace(detailPair, '$3'), 110)).slice(0, 3),
      considerations: body.split('\n').filter(line => /^(?:限制|劣势|缺点|取舍|cons?|risks?|considerations?)[：:]/i.test(line)).map(line => compactDocumentText(line.replace(detailPair, '$3'), 110)).slice(0, 3),
    })).map(item => ({ ...item, benefits: item.benefits.length ? item.benefits : ['—'], considerations: item.considerations.length ? item.considerations : ['—'] })),
  };
  if (named.length >= 3 && named.length <= 4 && is(/亮点|支柱|原则|pillars|principles|highlights/i)) return {
    ...base, kind: 'project-highlights', variant: 'hero-pillars', projectName: base.title, positioning: '—',
    specs: named.map(item => ({ label: compactDocumentText(item.name, 36), value: '—' })),
    highlights: named.map(item => documentNote(item)),
    sourceNote: pitchCopy(language, '核心要点', 'Key points'),
  };
  if (notes.length <= 2) return {
    ...base, kind: 'freeform', variant: 'two-column-story',
    sections: notes.length ? notes.map((note, index) => ({ heading: items[index]?.name ? note.heading : '—', body: items[index].body || '—' }))
      : [{ heading: base.title, body: '—' }],
  };
  return { ...base, kind: 'key-points', variant: notes.length <= 4 ? 'numbered-cards' : 'structured-grid', points: notes.slice(0, 6) };
}

export function varyDocumentLayout(slide: PitchSlide, earlier: PitchSlide[]): PitchSlide {
  const prev = earlier.slice(-2);
  if (prev.length !== 2 || !prev.every(item => item.kind === slide.kind && item.variant === slide.variant)) return slide;
  const variants = documentVariants[slide.kind as keyof typeof documentVariants];
  if (slide.kind === 'team-roster') return slide;
  if (slide.kind === 'freeform') {
    return slide.variant === 'two-column-story'
      ? { ...slide, kind: 'key-points', variant: 'anchor-split', points: slide.sections }
      : { ...slide, variant: 'two-column-story' };
  }
  const variant = variants?.find(value => value !== slide.variant);
  return variant ? { ...slide, variant } as PitchSlide : slide;
}

export function createDocumentShell(deck: ReturnType<typeof parseMarkdownDeck>, body: PitchSlide[], theme: PitchThemeId, language: PitchLanguage): PitchSlide[] {
  const cover = createBusinessSlide('cover', 'document-cover', theme, language, compactDocumentText(deck.title, 105)) as Extract<PitchSlide, { kind: 'cover' }>;
  const introduction = deck.intro.map(markdownBlockText).filter(visiblePitchCopy).join('\n');
  const content = body.filter(slide => slide.kind !== 'chapter-divider');
  const sections = distinctPitchSections(deck.pages.map(page => page.sectionTitle ?? page.title));
  const topics = sections.length >= 2 ? sections : distinctPitchSections(content.map(slide => slide.title));
  const slides: PitchSlide[] = [{ ...cover, subtitle: introduction ? compactDocumentText(introduction, 130) : undefined,
    speakerNotes: introduction || undefined }];
  if (content.length >= 4 && topics.length >= 2) {
    // Keep agenda numbering continuous even when the list needs a second page.
    const agendaPages = Math.ceil(topics.length / 6);
    for (let i = 0; i < agendaPages; i++) {
      const start = Math.floor(i * topics.length / agendaPages);
      const end = Math.floor((i + 1) * topics.length / agendaPages);
      slides.push({
      id: start ? `document-agenda-${start + 1}` : 'document-agenda', kind: 'agenda',
      title: pitchCopy(language, '目录', 'Agenda'), startAt: start + 1,
      variant: theme === 'colliers-official' ? 'colliers-agenda' : 'clean-index',
      image: businessShellMedia('agenda', language), items: topics.slice(start, end).map(title => ({ title: compactDocumentText(title, 72) })),
      });
    }
  }
  const positions = new Map(topics.map((title, index) => [pitchSectionKey(title), index + 1]));
  deck.pages.forEach((page, index) => {
    if (!page.divider) { slides.push(body[index]); return; }
    const title = compactDocumentText(pitchSectionTitle(page.title), 120);
    const next = deck.pages.slice(index + 1);
    const end = next.findIndex(item => item.divider);
    const agenda = [...new Set(next.slice(0, end < 0 ? undefined : end).map(item => item.title))]
      .filter(item => pitchSectionKey(item) !== pitchSectionKey(page.title)).slice(0, 3).map(item => compactDocumentText(item, 63));
    const headings = agenda.length ? agenda : chapterHeading(page.title, page).map(item => compactDocumentText(item, 63));
    slides.push({
      id: page.id, kind: 'chapter-divider', variant: theme === 'colliers-official' ? 'colliers-midnight' : 'dark-split',
      title, chapter: positions.get(pitchSectionKey(page.sectionTitle ?? page.title)) ?? 1, verdict: '—', agenda: headings.length ? headings : [title], image: businessShellMedia('chapter-divider', language),
    });
  });
  slides.push(createBusinessSlide('closing-contact', 'document-close', theme, language, pitchCopy(language, '谢谢', 'Thank you')));
  return slides;
}

export function orderDocumentNavigation(slides: PitchSlide[], sectionTitles: ReadonlyMap<string, string>): PitchSlide[] {
  const chapters = slides.filter(slide => slide.kind === 'chapter-divider');
  const chapterSections = new Set(chapters.map(slide => pitchSectionKey(sectionTitles.get(slide.id) ?? slide.title)));
  const groupSections = distinctPitchSections([...sectionTitles.values()]).length >= 2;
  const seen = new Set<string>();
  const positions = new Map<string, number>();
  const items: { title: string }[] = [];
  for (const slide of slides) {
    if (slide.kind === 'cover' || slide.kind === 'agenda' || slide.kind === 'closing-contact') continue;
    const section = sectionTitles.get(slide.id) ?? slide.title;
    const key = pitchSectionKey(groupSections ? section : slide.title);
    if (slide.kind === 'chapter-divider') {
      positions.set(slide.id, items.length + 1);
      items.push({ title: slide.title });
    } else if (!chapterSections.has(key) && !seen.has(key)) {
      items.push({ title: compactDocumentText(pitchSectionTitle(groupSections ? section : slide.title), 72) });
    }
    seen.add(key);
  }

  const agendaPages = slides.filter(slide => slide.kind === 'agenda');
  const count = items.length >= 2 ? Math.ceil(items.length / 6) : 0;
  const ids = new Set(slides.map(slide => slide.id));
  let agendaIndex = 0;
  return slides.flatMap((slide): PitchSlide[] => {
    if (slide.kind === 'chapter-divider') return [{ ...slide, chapter: positions.get(slide.id) ?? slide.chapter }];
    if (slide.kind !== 'agenda') return [slide];
    const index = agendaIndex++;
    if (index >= count) return [];
    const end = index === agendaPages.length - 1 ? count : index + 1;
    return Array.from({ length: end - index }, (_, offset) => {
      const start = Math.floor((index + offset) * items.length / count);
      const finish = Math.floor((index + offset + 1) * items.length / count);
      let id = slide.id;
      if (offset) {
        id = `${id}-${start + 1}`;
        while (ids.has(id)) id += '-2';
        ids.add(id);
      }
      const pageItems = items.slice(start, finish);
      return { ...slide, id, items: pageItems, startAt: start + 1,
        activeIndex: slide.activeIndex !== undefined && slide.activeIndex < pageItems.length ? slide.activeIndex : undefined };
    });
  });
}
