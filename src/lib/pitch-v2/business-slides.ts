import { colliersDefaultMedia, type ColliersAssetRole } from '@/src/lib/presentation/colliers-brand';
import { compactDocumentText, markdownBlockText, type MarkdownBlock, type MarkdownPage, type parseMarkdownDeck } from './markdown-deck';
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

const detailPair = /^([^:：]{1,60})\s*[:：]\s*(.+)$/;
const datePrefix = /^((?:\d{4}[-/.])?\d{1,2}[-/.]\d{1,2}(?:\s*[-–至]\s*\d{1,2}[-/.]\d{1,2})?|(?:\d{4}年)?\d{1,2}月(?:\d{1,2}日)?|(?:Q|第)\s*[1-4一二三四](?:季度|阶段)?|(?:Week|Phase|Step|Stage)\s+\d+|第[\d一二三四五六七八九十]+(?:步|周|天|阶段))\s*(?:[:：–—-]\s*|\s+)(.+)$/i;
const metricValue = /^([$€¥£]?\s*[+-]?\d[\d,]*(?:\.\d+)?\s*(?:%|‰|万元|亿元|元|人|个|名|席|场|份|条|项|FTEs?\b|hires?\b|positions?\b|people\b|employees?\b|roles?\b|USD\b|CNY\b)?)(?:\s+|[，,。；;（(—-]|$)(.*)$/i;

function documentItems(blocks: MarkdownBlock[]) {
  const items: { name: string; body: string; order?: string }[] = [];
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
      items.push({ name: pair?.[1].trim() ?? '', body: pair?.[2] ?? block.text, order: block.order });
    }
  }
  return items;
}

function documentNote(item: ReturnType<typeof documentItems>[number], limit = 185) {
  if (item.name) return { heading: compactDocumentText(item.name, 68), body: compactDocumentText(item.body || '—', limit) };
  const lead = /^([\s\S]*?)[。！？；;]([\s\S]+)$/.exec(item.body);
  return lead && compactDocumentText(lead[1], 68) === lead[1]
    ? { heading: lead[1], body: compactDocumentText(lead[2].trim(), limit) }
    : { heading: compactDocumentText(item.body, 68), body: item.body.length > 68 ? compactDocumentText(item.body, limit) : '—' };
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
  const milestones = items.flatMap(({ name, body, order }) => {
    const date = datePrefix.exec(name ? `${name}: ${body}` : body);
    const when = date?.[1] ?? (name && datePrefix.test(`${name}: x`) ? name : '');
    if (when) {
      const label = detailPair.exec(date?.[2] ?? body);
      return [{ period: compactDocumentText(when, 34), ...documentNote({ name: label?.[1] ?? '', body: label?.[2] ?? date?.[2] ?? body }, 125) }];
    }
    if (order || name && is(/排期|时间|流程|步骤|阶段|timeline|schedule|process|steps|phases/i))
      return [{ period: order ?? compactDocumentText(name, 34), heading: compactDocumentText(order ? name || body.split(/[，,。]/)[0] : '', 52) || '—',
        body: compactDocumentText(body, 125) || '—' }];
    return [];
  });
  const streams = named.map(item => ({ name: item.name, tasks: item.body.split('\n').flatMap(line => {
    const date = datePrefix.exec(line);
    return date ? [{ period: date[1], label: date[2] }] : [];
  }) })).filter(stream => stream.tasks.length);
  const periods = [...new Set(streams.flatMap(stream => stream.tasks.map(task => task.period)))];
  if (streams.length >= 2 && periods.length >= 3 && periods.length <= 6) return {
    ...base, kind: 'workstream-roadmap', variant: 'swimlane-gantt', periods,
    streams: streams.slice(0, 4).map(({ name, tasks }) => ({
      name: compactDocumentText(name, 42), tasks: tasks.slice(0, 3).map(({ period, label }) => ({
        label: compactDocumentText(label, 58), start: periods.indexOf(period), span: 1,
      })),
    })),
  };
  if (milestones.length >= 2 && (is(/排期|时间|流程|步骤|阶段|里程碑|timeline|schedule|process|steps|phases|milestones/i)
    || milestones.every(item => /\D/.test(item.period)))) return {
    ...base, kind: 'timeline', variant: milestones.length <= 4 ? 'horizontal-milestones' : 'milestone-track',
    milestones: milestones.slice(0, 6),
  };
  const metrics = named.flatMap(({ name, body }) => {
    if (/^\d{1,4}[./-]\d/.test(body)) return [];
    const parsed = metricValue.exec(body);
    return parsed ? [{ label: compactDocumentText(name, 52), value: parsed[1].trim(), detail: compactDocumentText(parsed[2].trim(), 130) || undefined }] : [];
  });
  if (metrics.length >= 2 || metrics.length && is(/编制|指标|数据|比例|headcount|metrics|targets|figures|KPI/i)) {
    return { ...base, kind: 'kpi-showcase', variant: metrics.length >= 3 ? 'hero-four-up' : 'featured-metric', metrics: metrics.slice(0, 4), conclusion: '—' };
  }
  if (named.length >= 2 && is(/讲师|团队|负责人|分工|面试官|导师|speaker|instructor|team|interviewer|responsibilit|facilitator/i)) return {
    ...base, kind: 'team-roster', variant: 'advisory-grid',
    sourceNote: pitchCopy(language, '职责分工', 'Roles and responsibilities'),
    members: named.slice(0, 4).map(({ name, body }) => ({
      name: compactDocumentText(name, 33), title: '—', roleTag: '—',
      experience: compactDocumentText(body, 140), credentials: ['—'],
    })),
  };
  if (named.length >= 2 && is(/方案|对比|优劣|备选|option|alternative|comparison|trade.off/i)
    && (named.every(item => /^(?:方案|option|alternative)/i.test(item.name)) || !is(/校招方案|招聘方案|training plan/i))) return {
    ...base, kind: 'scenario-options', variant: 'three-columns',
    scenarios: named.slice(0, 3).map(({ name, body }) => ({
      name: compactDocumentText(name, 56), headline: compactDocumentText(body.split('\n')[0], 110), metric: '—',
      benefits: body.split('\n').filter(line => /^(?:优势|优点|benefits?|pros?)[：:]/i.test(line)).map(line => compactDocumentText(line.replace(detailPair, '$2'), 110)).slice(0, 3),
      considerations: body.split('\n').filter(line => /^(?:限制|劣势|缺点|取舍|cons?|risks?|considerations?)[：:]/i.test(line)).map(line => compactDocumentText(line.replace(detailPair, '$2'), 110)).slice(0, 3),
    })).map(item => ({ ...item, benefits: item.benefits.length ? item.benefits : ['—'], considerations: item.considerations.length ? item.considerations : ['—'] })),
  };
  if (named.length >= 3 && named.length <= 4 && is(/亮点|支柱|原则|pillars|principles|highlights/i)) return {
    ...base, kind: 'project-highlights', variant: 'hero-pillars', projectName: base.title, positioning: '—',
    specs: named.map(item => ({ label: compactDocumentText(item.name, 36), value: '—' })),
    highlights: named.map(item => documentNote(item, 125)),
    sourceNote: pitchCopy(language, '核心要点', 'Key points'),
  };
  if (notes.length <= 2) return {
    ...base, kind: 'freeform', variant: 'two-column-story',
    sections: notes.length ? notes.map((note, index) => ({ heading: items[index]?.name ? note.heading : '—', body: compactDocumentText(items[index].body || '—', 240) }))
      : [{ heading: base.title, body: '—' }],
  };
  return { ...base, kind: 'key-points', variant: notes.length <= 4 ? 'numbered-cards' : 'structured-grid', points: notes.slice(0, 6) };
}

export function varyDocumentLayout(slide: PitchSlide, earlier: PitchSlide[]): PitchSlide {
  const prev = earlier.slice(-2);
  if (prev.length !== 2 || !prev.every(item => item.kind === slide.kind && item.variant === slide.variant)) return slide;
  const variants = documentVariants[slide.kind as keyof typeof documentVariants];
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
  const introduction = deck.intro.map(markdownBlockText).join('\n');
  const content = body.filter(slide => slide.kind !== 'chapter-divider');
  const sections = [...new Set(deck.pages.map(page => page.sectionTitle ?? page.title))];
  const topics = sections.length >= 2 ? sections : [...new Set(content.map(slide => slide.title))];
  const slides: PitchSlide[] = [{ ...cover, subtitle: introduction ? compactDocumentText(introduction, 130) : undefined,
    speakerNotes: introduction || undefined }];
  if (content.length >= 4 && topics.length >= 2) slides.push({
    id: 'document-agenda', kind: 'agenda', title: pitchCopy(language, '目录', 'Agenda'),
    variant: theme === 'colliers-official' ? 'colliers-agenda' : 'clean-index',
    image: businessShellMedia('agenda', language), items: topics.slice(0, 6).map(title => ({ title: compactDocumentText(title, 72) })),
  });
  let chapter = 0;
  deck.pages.forEach((page, index) => {
    if (!page.divider) { slides.push(body[index]); return; }
    const title = compactDocumentText(page.title, 120);
    const next = deck.pages.slice(index + 1);
    const end = next.findIndex(item => item.divider);
    const agenda = [...new Set(next.slice(0, end < 0 ? undefined : end).map(item => item.title))]
      .filter(item => item !== page.title).slice(0, 3).map(item => compactDocumentText(item, 63));
    const headings = agenda.length ? agenda : chapterHeading(page.title, page).map(item => compactDocumentText(item, 63));
    slides.push({
      id: page.id, kind: 'chapter-divider', variant: theme === 'colliers-official' ? 'colliers-midnight' : 'dark-split',
      title, chapter: ++chapter, verdict: '—', agenda: headings.length ? headings : [title], image: businessShellMedia('chapter-divider', language),
    });
  });
  slides.push(createBusinessSlide('closing-contact', 'document-close', theme, language, pitchCopy(language, '谢谢', 'Thank you')));
  return slides;
}
