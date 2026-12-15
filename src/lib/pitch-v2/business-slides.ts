import { colliersDefaultMedia, isColliersShellVariant, type ColliersAssetRole } from '@/src/lib/presentation/colliers-brand';
import type { MarkdownPage, parseMarkdownDeck } from './markdown-deck';
import { compactDocumentText, documentSectionTopics, markdownBlockText, pitchSectionKey, pitchSectionTitle, pitchTimelineKey, visiblePitchCopy } from './document-copy';
import { pitchCopy, type PitchLanguage } from './locale';
import { isNonOfficePitchScenario, resolvePitchScenario } from './scenarios';
import { MAX_PITCH_AGENDA_ITEMS, pitchVariants, type PitchDeck, type PitchSlide, type PitchThemeId, type SlideKind } from './types';

import { pitchCoverStyles, themeCoverPhoto } from './theme-covers';

const shellArtwork = {
  cover: 'brand-3d-blue', agenda: 'agenda', 'chapter-divider': 'brand-rings', 'closing-contact': 'closing-signature',
} as const satisfies Partial<Record<SlideKind, ColliersAssetRole>>;

export function businessShellMedia(kind: keyof typeof shellArtwork, language?: PitchLanguage) {
  return colliersDefaultMedia(shellArtwork[kind], language);
}

const blueShellImages = new Set((['brand-3d-blue', 'brand-rings', 'closing-signature'] as const).map(role => colliersDefaultMedia(role).src));

export function themedPitchShellImage(slide: PitchSlide, theme: PitchThemeId, language?: PitchLanguage) {
  const { kind } = slide;
  if (kind !== 'cover' && kind !== 'agenda' && kind !== 'chapter-divider' && kind !== 'closing-contact') return;
  const { image } = slide;
  if (kind === 'cover' && !slide.locked && (!image && isColliersShellVariant(slide.variant) || image && blueShellImages.has(image.src))) return themeCoverPhoto(theme, language);
  if (theme === 'colliers-official' || image && !blueShellImages.has(image.src)
    || !image && !isColliersShellVariant(slide.variant)) return image;
  const warm = ['warm-atelier', 'warm-editorial', 'obsidian-bronze', 'architectural-stone'].includes(theme);
  const role: ColliersAssetRole = kind === 'cover' ? warm ? 'case-landmark' : 'cover-editorial'
    : kind === 'chapter-divider' ? 'divider-light'
      : kind === 'closing-contact' ? warm ? 'arch-wood-metal' : 'closing-advisory'
        : 'agenda';
  return colliersDefaultMedia(role, language);
}

export const pitchTeamLeadRole = /(?:^|[ /·])(?:团队负责人|本?项目负责人|总负责人|项目总监|团队主管|team lead|project lead|project director|engagement lead)(?=$|[ /·])/i;

export function isBusinessPitchDeck(deck: Pick<PitchDeck, 'scenario' | 'title'>) {
  return deck.scenario ? isNonOfficePitchScenario(deck.scenario)
    : /^商务汇报(?:\s|$)/.test(deck.title) || /季度汇报|复盘|培训|经营|招聘|business update|project review/i.test(deck.title) && isNonOfficePitchScenario(resolvePitchScenario(deck.title));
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
    case 'cover': return { ...base, kind, variant: pitchCoverStyles[theme].variant, image: themeCoverPhoto(theme, language), recommendation: missing };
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
  'key-points': ['structured-grid', 'numbered-cards', 'anchor-split'],
  freeform: ['two-column-story', 'open-story'],
  timeline: ['milestone-track', 'phased-roadmap'],
  'workstream-roadmap': ['swimlane-gantt', 'phased-workstreams'],
  'kpi-showcase': ['hero-four-up', 'featured-metric'],
  'team-roster': ['advisory-grid', 'governance-split'],
  'scenario-options': ['three-columns', 'decision-table'],
  'project-highlights': ['hero-pillars', 'spec-cards'],
} as const;

function chapterHeading(title: string, page: MarkdownPage) {
  return page.blocks.filter(block => block.kind === 'heading').slice(0, 3).map(markdownBlockText).filter(value => value !== title);
}

export function balancePitchRhythm<T extends { kind: SlideKind; variant: string }>(slides: T[]): T[] {
  const result: T[] = [];
  for (const slide of slides) result.push(varyPitchLayout(slide, result));
  return result;
}

export function distinctDocumentTimelines(slides: PitchSlide[]) {
  const seen = new Set<string>();
  return slides.filter(slide => {
    if (slide.kind !== 'timeline' || !/^markdown-\d+$/.test(slide.id)) return true;
    const key = pitchTimelineKey(slide.title, slide.milestones);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function varyPitchLayout<T extends { kind: SlideKind; variant: string }>(slide: T, earlier: T[]): T {
  if ('locked' in slide && slide.locked) return slide;
  // Keep the row and column axes of data tables stable across successive pages.
  if (slide.kind === 'comparison' && slide.variant === 'matrix-table'
    || slide.kind === 'decision-matrix') return slide;
  const prev = earlier.slice(-2);
  if (prev.length !== 2 || !prev.every(item => item.kind === slide.kind)) return slide;
  const sameLayout = prev.every(item => item.variant === slide.variant);
  if (slide.kind === 'chart-insight' && 'chart' in slide) {
    const current = slide.chart as Extract<PitchSlide, { kind: 'chart-insight' }>['chart'];
    const repeated = prev.every(item => 'chart' in item && (item.chart as typeof current).type === current.type);
    if (!sameLayout && !repeated) return slide;
    const alternative = { line: 'area', area: 'line', bar: 'horizontal-bar', 'horizontal-bar': 'bar' } as const;
    const type = alternative[current.type as keyof typeof alternative];
    if (repeated && type && !current.changes && !current.stacked) return { ...slide, chart: { ...current, type, labelStyle: 'direct' },
      variant: slide.variant === 'wide-chart' ? 'dual-split' : 'wide-chart' };
    if (repeated && 'title' in slide) {
      const data = [...current.series.map((item, index) => ({ ...item,
        unit: current.type === 'combo' && index === current.series.length - 1 ? current.secondaryUnit! : current.unit })),
        ...[current.xAxis, current.size, current.changes].filter(item => item !== undefined)];
      const categories = [...current.categories, ...(current.budget !== undefined ? [current.budgetLabel ?? '预算上限'] : [])];
      if (categories.length > 6) return { ...slide, kind: 'comparison', variant: 'matrix-transposed', rowHeading: current.unit,
        columns: categories.map((label, i) => ({ key: String(i), label })),
        options: data.map(item => ({ name: `${item.name}（${item.unit}）`, values: Object.fromEntries(categories.map((_, i) => [String(i), item.values[i] ?? current.budget])) })),
      };
      return { ...slide, kind: 'comparison', variant: 'matrix-table', rowHeading: current.unit,
        columns: data.map((item, i) => ({ key: String(i), label: `${item.name}（${item.unit}）`, numeric: true })),
        options: categories.map((name, i) => ({ name, values: Object.fromEntries(data.map((item, j) => [String(j), item.values[i] ?? current.budget])) })),
      };
    }
    return { ...slide, variant: slide.variant === 'wide-chart' ? 'dual-split' : 'wide-chart' };
  }
  if (!sameLayout) return slide;
  const variants = slide.kind === 'freeform' && (slide.variant === 'dark-quote-split' || slide.variant === 'dark-quote-wide')
    ? ['dark-quote-split', 'dark-quote-wide']
    : documentVariants[slide.kind as keyof typeof documentVariants] ?? pitchVariants[slide.kind];
  const variant = variants?.find(value => value !== slide.variant);
  return variant ? { ...slide, variant } : slide;
}

export function createDocumentShell(deck: ReturnType<typeof parseMarkdownDeck>, body: PitchSlide[], theme: PitchThemeId, language: PitchLanguage): PitchSlide[] {
  const cover = createBusinessSlide('cover', 'document-cover', theme, language, deck.title) as Extract<PitchSlide, { kind: 'cover' }>;
  const introduction = deck.intro.map(markdownBlockText).filter(visiblePitchCopy).join('\n');
  const content = body.filter(slide => slide.kind !== 'chapter-divider');
  const topics = documentSectionTopics(deck.title, deck.pages.map(page => page.sectionTitle ?? page.title));
  const slides: PitchSlide[] = [{ ...cover, subtitle: introduction ? compactDocumentText(introduction, 130) : undefined,
    speakerNotes: introduction || undefined }];
  if (content.length >= 4 && topics.length >= 2) {
    // Keep agenda numbering continuous even when the list needs a second page.
    const agendaPages = Math.ceil(topics.length / MAX_PITCH_AGENDA_ITEMS);
    for (let i = 0; i < agendaPages; i++) {
      const start = Math.floor(i * topics.length / agendaPages);
      const end = Math.floor((i + 1) * topics.length / agendaPages);
      slides.push({
      id: start ? `document-agenda-${start + 1}` : 'document-agenda', kind: 'agenda',
      title: pitchCopy(language, '目录', 'Agenda'), startAt: start + 1,
      variant: theme === 'colliers-official' ? 'colliers-agenda' : 'clean-index',
      image: businessShellMedia('agenda', language), items: topics.slice(start, end).map(title => ({ title })),
      });
    }
  }
  const positions = new Map(topics.map((title, index) => [pitchSectionKey(title), index + 1]));
  deck.pages.forEach((page, index) => {
    if (!page.divider) { slides.push(body[index]); return; }
    const title = pitchSectionTitle(page.title);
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
  const groupSections = sectionTitles.size > 0;
  const sections = new Set<string>();
  const items: { title: string }[] = [];
  for (const slide of slides) {
    if (slide.kind === 'cover' || slide.kind === 'agenda' || slide.kind === 'closing-contact') continue;
    const section = sectionTitles.get(slide.id) ?? slide.title;
    const key = pitchSectionKey(groupSections ? section : slide.title);
    const chapter = slide.kind === 'chapter-divider';
    if (!sections.has(key) && (chapter || !chapterSections.has(key))) {
      items.push({ title: chapter ? slide.title : pitchSectionTitle(groupSections ? section : slide.title) });
      sections.add(key);
    }
  }

  const agendaPages = slides.filter(slide => slide.kind === 'agenda');
  const coverTitle = slides.find(slide => slide.kind === 'cover')?.title;
  const topics = coverTitle ? documentSectionTopics(coverTitle, items.map(item => item.title)) : items.map(item => item.title);
  const count = topics.length >= 2 ? Math.ceil(topics.length / MAX_PITCH_AGENDA_ITEMS) : 0;
  const positions = new Map(topics.map((topic, index) => [pitchSectionKey(topic), index + 1]));
  const ids = new Set(slides.map(slide => slide.id));
  let agendaIndex = 0;
  return slides.flatMap((slide): PitchSlide[] => {
    if (slide.kind === 'chapter-divider') return [{ ...slide, chapter: positions.get(pitchSectionKey(sectionTitles.get(slide.id) ?? slide.title)) ?? slide.chapter }];
    if (slide.kind !== 'agenda') return [slide];
    const index = agendaIndex++;
    if (index >= count) return [];
    const end = index === agendaPages.length - 1 ? count : index + 1;
    return Array.from({ length: end - index }, (_, offset) => {
      const start = Math.floor((index + offset) * topics.length / count);
      const finish = Math.floor((index + offset + 1) * topics.length / count);
      let id = slide.id;
      if (offset) {
        id = `${id}-${start + 1}`;
        while (ids.has(id)) id += '-2';
        ids.add(id);
      }
      const pageItems = topics.slice(start, finish).map(title => agendaPages.flatMap(page => page.items)
        .find(item => item.summary && pitchSectionKey(item.title) === pitchSectionKey(title)) ?? { title });
      return { ...slide, id, items: pageItems, startAt: start + 1,
        activeIndex: slide.activeIndex !== undefined && slide.activeIndex < pageItems.length ? slide.activeIndex : undefined };
    });
  });
}

export function consultingNavigation(slides: PitchSlide[], deckTitle: string, sectionTitles: ReadonlyMap<string, string>) {
  const agendas = slides.filter(page => page.kind === 'agenda');
  const dividers = slides.filter(page => page.kind === 'chapter-divider');
  const protectedAgenda = agendas.some(page => page.locked);
  const isCover = (title: string) => pitchSectionKey(title) === pitchSectionKey(deckTitle)
    || slides.some(page => page.kind === 'cover' && pitchSectionKey(page.title) === pitchSectionKey(title));
  const topics = documentSectionTopics(deckTitle, agendas.length ? agendas.flatMap(page => page.items.map(item => item.title))
    : dividers.map(page => page.title)).filter(title => !isCover(title));
  if (!topics.length) return slides;
  const descriptions = new Map<string, string>();
  for (const page of slides) {
    if (page.kind === 'agenda' || page.kind === 'cover' || page.kind === 'closing-contact') continue;
    const key = pitchSectionKey(sectionTitles.get(page.id) ?? page.title);
    const detail = [page.title, page.subtitle, 'verdict' in page ? page.verdict : undefined,
      page.kind === 'key-points' ? page.points[0]?.body : page.kind === 'freeform' ? page.sections[0]?.body :
      'diagram' in page ? page.diagram.nodes[0]?.body : page.kind === 'chart-insight' ? page.insights[0]?.body :
      page.kind === 'case-study' ? page.outcome : page.kind === 'workstream-roadmap' ? page.streams.map(stream => stream.name).join(' · ') :
      page.kind === 'comparison' ? page.options.slice(0, 2).map(option => option.name).join(' · ') :
      page.kind === 'team-roster' ? page.members[0]?.roleTag : page.kind === 'timeline' ? page.milestones[0]?.heading :
      page.kind === 'kpi-showcase' ? page.conclusion : undefined];
    const summary = detail.flatMap(text => text ? text.split(/[。！？；;，、\n]|,\s+/u) : [])
      .find(text => visiblePitchCopy(text) && pitchSectionKey(text) !== key && text.length <= (topics.length > 6 ? 27 : 43));
    if (summary && !descriptions.has(key)) descriptions.set(key, summary);
  }
  const count = Math.min(topics.length, MAX_PITCH_AGENDA_ITEMS);
  const groups = Array.from({ length: count }, (_, index) =>
    topics.slice(Math.ceil(index * topics.length / count), Math.ceil((index + 1) * topics.length / count)));
  const existing = agendas.flatMap(page => page.items);
  const items = groups.map(([title, ...rest]) => ({
    title, summary: rest.length ? rest.join(' · ') : existing.find(item => pitchSectionKey(item.title) === pitchSectionKey(title))?.summary
      || descriptions.get(pitchSectionKey(title)),
  }));
  return slides.flatMap((slide): PitchSlide[] => {
    if (slide.locked) return [slide];
    if (slide.kind === 'agenda' && !protectedAgenda && count >= 2) return slide === agendas[0]
      ? [{ ...slide, items, startAt: 1, activeIndex: undefined }] : [];
    if (slide.kind !== 'chapter-divider') return [slide];
    const key = pitchSectionKey(sectionTitles.get(slide.id) ?? slide.title);
    const fromTitle = groups.findIndex(group => group.some(title => pitchSectionKey(title) === key));
    const fromIndex = groups.findIndex(group => group.includes(topics[slide.chapter - 1]));
    const index = fromTitle >= 0 ? fromTitle : fromIndex;
    if (index < 0) return [slide];
    return [{ ...slide, chapter: index + 1, progress: items.map(item => item.title) }];
  });
}
