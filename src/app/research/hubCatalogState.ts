import { isResearchEdition, isResearchEditionId } from '@/src/config/quarterlyResearch';
import type {
  AiReportListItem, PublicationLink, PublicationMetric, ResearchHubPayload, ResearchPublicationEdition,
  ResearchPublicationItem, ResearchPublicationVersion,
} from '@/src/lib/research-studio/aiReportTypes';

export const PAGE_SIZE = 9;
export const QUERY_LIMIT = 160;
export const HUB_TABS = ['all', 'publications', 'featured', 'mine'] as const;
export const HUB_ANCHORS = ['hub-spotlight', 'hub-catalog', 'hub-submarkets'] as const;
export type CatalogTabKey = typeof HUB_TABS[number];
export type HubState = {
  q: string;
  tab: CatalogTabKey;
  view: 'gallery' | 'list';
  series: string;
  edition: string;
  archive: boolean;
  expanded: number;
  anchor: typeof HUB_ANCHORS[number] | '';
};

export type HubSelection = Pick<HubState, 'series' | 'edition' | 'archive'> & { readerId: string };

export function hubReaderId(userId?: string, role?: string | null, impersonating = false, target?: string | null) {
  return userId ? JSON.stringify([userId, role, impersonating, target ?? null]) : '';
}

// 工作区只转交同一读者的选期。目录就绪后和清空检索前，再按最新授权校验一次。
export function readHubSelection(
  saved: HubSelection | undefined, readerId: string, publications?: readonly ResearchPublicationItem[],
): HubSelection | undefined {
  if (!readerId || saved?.readerId !== readerId) return;
  const { series, edition, archive } = saved;
  const params = new URLSearchParams();
  if (series) params.set('series', series);
  if (edition) params.set('edition', edition);
  if (archive) params.set('archive', '1');
  const valid = parseHubState(params, '', publications);
  if (series !== valid.series || edition !== valid.edition || archive !== valid.archive) return;
  return { readerId, series, edition, archive };
}

export type CatalogEntry = {
  id: string;
  group: Exclude<CatalogTabKey, 'all'>;
  categoryLabel: string;
  title: string;
  summary: string;
  href: string;
  periodLabel: string;
  coverImage?: string;
  coverImageAlt?: string;
  secondaryLink?: PublicationLink;
  composition?: AiReportListItem['composition'];
  metrics: PublicationMetric[];
  publication?: ResearchPublicationItem;
  edition?: ResearchPublicationEdition;
  matchingEditions: ResearchPublicationEdition[];
  readingLinks: PublicationLink[];
  isSpotlight: boolean;
};

function quarterLabel(value: string) {
  const match = /^([1-9]\d{3})Q([1-4])$/.exec(value);
  return match ? `${match[1]} 年第${'一二三四'[Number(match[2]) - 1]}季度` : '';
}

export function cleanHubQuery(value: string) {
  return value.replace(/\p{Cc}/gu, '').trim().slice(0, QUERY_LIMIT);
}

function searchKey(value: string) {
  return value.normalize('NFKC').toLowerCase().replace(/[\s·-]+/g, '');
}

function matches(query: string, fields: (string | undefined)[]) {
  if (!query.trim()) return true;
  const key = searchKey(query);
  return !!key && fields.some(field => field && searchKey(field).includes(key));
}

export function searchSubmarkets(payload: Pick<ResearchHubPayload, 'quickSubmarkets' | 'submarkets'>, query: string) {
  if (!query.trim()) return payload.quickSubmarkets;
  return (payload.submarkets ?? payload.quickSubmarkets).filter(name => matches(query, [name]));
}

/** 只消费响应中已有的期次。旧接口或切换身份时也不能按静态配置补出未授权季报。 */
export function visiblePublications(
  publications: readonly ResearchPublicationItem[], canAccessQuarterly: boolean, canAccessStaticQuarterly: boolean,
): ResearchPublicationItem[] {
  const visible = new Map<string, ResearchPublicationItem>();
  for (const item of publications) {
    if (visible.has(item.id)) continue;
    if (item.category !== 'quarterly' && item.id !== 'beijing-office-quarterly') {
      visible.set(item.id, item);
      continue;
    }
    if (!canAccessQuarterly) continue;
    const editions = item.editions?.filter(ed => isResearchEditionId(ed.id) && ed.id.includes('Q')
      && (!isResearchEdition(ed.id) || canAccessStaticQuarterly));
    if (!editions?.length) continue;
    const latest = editions.find(ed => ed.id === item.defaultEditionId) ?? editions[0];
    visible.set(item.id, {
      ...item, editions, defaultEditionId: latest.id,
      title: latest.title ?? item.title, summary: latest.summary, metrics: latest.metrics,
      href: latest.href, periodLabel: latest.periodLabel,
      heroImage: latest.coverImageUrl || '/occupier-insights/office-district.webp',
      heroImageAlt: latest.coverImageUrl ? latest.title : '北京商务区写字楼建筑群',
      archiveLinks: canAccessStaticQuarterly ? item.archiveLinks : [],
    });
  }
  return [...visible.values()];
}

export function resolvePublicationEdition(
  publication: ResearchPublicationItem, selectedId = '', choices = publication.editions ?? [],
): ResearchPublicationEdition | undefined {
  return choices.find(ed => ed.id === selectedId)
    ?? choices.find(ed => ed.id === publication.defaultEditionId)
    ?? choices[0];
}

export function resolvePublicationVersion(
  edition: ResearchPublicationEdition, requestedId?: string,
): ResearchPublicationVersion | undefined {
  if (!edition.versions) return { id: 'current', label: '现有网页版', href: edition.href };
  const available = edition.versions.filter(version => !version.reviewOnly);
  return available.find(version => version.id === requestedId)
    ?? available.find(version => version.id === edition.defaultVersionId)
    ?? available.find(version => version.id === 'current')
    ?? available[0];
}

function readingLinks(publication: ResearchPublicationItem, edition?: ResearchPublicationEdition): PublicationLink[] {
  if (!edition) return publication.archiveLinks ?? [];
  const version = resolvePublicationVersion(edition);
  const comparisons = edition.compareOptions ?? (edition.compareHref
    ? [{ label: edition.label + ' 新老版本对照', href: edition.compareHref }] : []);
  const alternatives = edition.versions
    ? edition.versions.filter(option => !option.reviewOnly && option.id !== version?.id)
      .map(option => ({ href: option.href, label: edition.label + ' ' + option.label }))
    : publication.archiveLinks?.filter(link => link.label.includes(edition.label)) ?? [];
  return version?.id === 'reading' ? [...alternatives, ...comparisons] : [...comparisons, ...alternatives];
}

// Keep the original search text in the URL. A quarter token
// narrows editions; the remaining words must match that very edition.
function publicationQuery(publication: ResearchPublicationItem, query: string) {
  if (publication.category !== 'quarterly') return { period: '', keyword: query };
  const text = query.normalize('NFKC').trim();
  const term = /(^|[^a-z0-9])(?:([1-9]\d{3})\s*[年·-]?\s*)?(?:q\s*([1-4])|第?\s*([1-4一二三四])\s*季度)(?![a-z0-9])/i.exec(text);
  if (!term) return { period: '', keyword: query };
  const [, prefix, year, digit, chinese] = term;
  const number = digit || chinese;
  const quarter = Number(number) || '一二三四'.indexOf(number) + 1;
  return { period: (year ?? '') + 'Q' + quarter, keyword: searchKey(text.replace(term[0], prefix)) };
}

export function searchPublicationEditions(publication: ResearchPublicationItem, query: string) {
  // 系列标题、摘要和封面可能是最新期的快照，不能据此误命中其他期次。
  const { period, keyword } = publicationQuery(publication, query);
  return (publication.editions ?? []).filter(ed => ed.id.endsWith(period) && resolvePublicationVersion(ed) && matches(keyword, [
    ed.title ?? publication.title, ed.headline, ed.summary, ed.label, ed.periodLabel, ed.id, quarterLabel(ed.id),
    publication.categoryLabel, ...(publication.keywords ?? []), ...(ed.keywords ?? []),
    ...ed.metrics.map(metric => metric.label + metric.value),
  ])).sort((a, b) => b.id.localeCompare(a.id));
}

// 搜索卡片和深链的对照开关必须按同一命中期次判断。
function matchPublication(publication: ResearchPublicationItem, q: string, selectedId: string) {
  const matchingEditions = searchPublicationEditions(publication, q);
  const edition = resolvePublicationEdition(publication, selectedId, matchingEditions);
  if (publication.editions?.length ? !edition : !matches(q, [
    publication.title, publication.summary, publication.categoryLabel, publication.periodLabel, ...(publication.keywords ?? []),
  ])) return null;
  return { matchingEditions, edition, readingLinks: readingLinks(publication, edition) };
}

function selectedSeries(publications: readonly ResearchPublicationItem[], series: string) {
  return publications.find(item => item.id === series) ?? publications.find(item => item.featured) ?? publications[0];
}

function cardMetrics(metrics: PublicationMetric[], query: string) {
  if (!query || metrics.length <= 3) return metrics.slice(0, 3);
  const hits = metrics.filter(metric => matches(query, [metric.label + metric.value]));
  return [...hits, ...metrics.filter(metric => !hits.includes(metric))].slice(0, 3);
}

export function buildCatalogEntries(
  payload: Pick<ResearchHubPayload, 'aiReports' | 'latestOfficialQuarter' | 'latestDataPeriod'>,
  publications: readonly ResearchPublicationItem[],
  state: Pick<HubState, 'q' | 'series' | 'edition'>,
): CatalogEntry[] {
  const entries: CatalogEntry[] = [];
  const focus = selectedSeries(publications, state.series);
  for (const publication of publications) {
    const isSpotlight = publication.id === focus?.id;
    const match = matchPublication(publication, state.q, isSpotlight ? state.edition : '');
    if (!match) continue;
    const { edition } = match;
    const version = edition && resolvePublicationVersion(edition);
    const title = edition?.title ?? publication.title;
    const quarterly = publication.category === 'quarterly';
    entries.push({
      id: 'pub-' + publication.id, group: 'publications', isSpotlight, publication, ...match,
      categoryLabel: publication.categoryLabel, title,
      summary: edition?.summary ?? publication.summary,
      href: version?.href ?? publication.href,
      periodLabel: edition?.periodLabel ?? publication.periodLabel,
      metrics: cardMetrics(edition?.metrics ?? publication.metrics ?? [], publicationQuery(publication, state.q).keyword),
      coverImage: edition?.coverImageUrl || (quarterly ? '/occupier-insights/office-district.webp' : publication.heroImage),
      coverImageAlt: edition?.coverImageUrl && quarterly ? title : quarterly ? '北京商务区写字楼建筑群' : publication.heroImageAlt,
      secondaryLink: publication.secondaryLink,
    });
  }

  // 只对使用楼宇正式指标的专题标注锁定季度。旧字段仅在旧响应中使用。
  const official = payload.latestOfficialQuarter === undefined
    ? payload.latestDataPeriod?.replace(' Q', 'Q') : payload.latestOfficialQuarter;
  const period = quarterLabel(official ?? '');
  for (const report of payload.aiReports) {
    if (!matches(state.q, [report.title, report.question, report.tag, report.compositionLabel])) continue;
    const mine = report.sourceKind === 'v2_conversation';
    entries.push({
      id: report.id, group: mine ? 'mine' : 'featured', categoryLabel: report.tag,
      title: report.title, summary: report.question, composition: report.composition,
      href: '/research/ai/' + encodeURIComponent(report.id),
      periodLabel: mine ? report.updatedAt.slice(0, 10)
        : period && report.composition !== 'supply_outlook' ? '最新正式季度 · ' + period : '',
      metrics: [], matchingEditions: [], readingLinks: [], isSpotlight: false,
    });
  }
  return entries;
}

export function deriveCatalogCounts(entries: readonly CatalogEntry[]) {
  const counts = { all: 0, publications: 0, featured: 0, mine: 0 };
  for (const entry of entries) counts[entry.group]++;
  counts.all = counts.publications + counts.featured + counts.mine;
  return counts;
}

export function catalogPage<T extends CatalogEntry>(entries: readonly T[], state: Pick<HubState, 'tab' | 'q' | 'expanded'>) {
  const spotlight = state.tab === 'all' && !state.q ? entries.find(entry => entry.isSpotlight) : undefined;
  const directory = entries.filter(entry => entry !== spotlight && (state.tab === 'all' || entry.group === state.tab));
  const visible = directory.slice(0, state.expanded);
  const next = Math.min(PAGE_SIZE, directory.length - visible.length);
  return { spotlight, visible, moreLabel: next > 0 ? `再显示 ${next} 项` : '' };
}

/** 先清洗语法，再按当前响应核对系列和期次归属。工作区记忆只做第一步。 */
export function parseHubState(
  params: URLSearchParams, hash = '', publications?: readonly ResearchPublicationItem[],
): HubState {
  const one = (key: string) => {
    const values = params.getAll(key);
    return values.length === 1 ? values[0] : '';
  };
  const q = cleanHubQuery(one('q'));
  const tab = HUB_TABS.find(value => value === one('tab')) ?? 'all';
  const view = one('view') === 'list' ? 'list' : 'gallery';
  const rawSeries = one('series');
  let series = /^[a-z0-9][a-z0-9-]{0,63}$/.test(rawSeries) ? rawSeries : '';
  const rawEdition = one('edition');
  let edition = /^(?!0000)\d{4}(?:Q[1-4]|-(?:0[1-9]|1[0-2]))$/.test(rawEdition) ? rawEdition : '';
  if (params.has('series') && !series) edition = '';
  let archive = one('archive') === '1' && (!params.has('edition') || !!edition) && (!params.has('series') || !!series);
  if (publications) {
    const requested = publications.find(item => item.id === series);
    if (rawSeries && !requested) {
      series = edition = '';
      archive = false;
    } else {
      const target = requested || (edition && publications.find(item => item.editions?.some(ed => ed.id === edition)))
        || selectedSeries(publications, series);
      if (edition && !target?.editions?.some(ed => ed.id === edition)) {
        edition = '';
        archive = false;
      }
      if (target && edition) series = target.id;
      if (archive) archive = !!target && !!matchPublication(target, q, edition)?.readingLinks.length;
    }
  }
  const count = /^[1-9]\d{0,3}$/.test(one('expanded')) ? Number(one('expanded')) : 0;
  const expanded = count && count % PAGE_SIZE === 0 ? count : PAGE_SIZE;
  const anchor = HUB_ANCHORS.find(id => '#' + id === hash) ?? '';
  return {
    q, tab, view, series, edition, archive, expanded,
    anchor: anchor === 'hub-spotlight' && (tab !== 'all' || q) ? 'hub-catalog' : anchor,
  };
}

export function hubHref(state: HubState) {
  const params = new URLSearchParams();
  if (state.q) params.set('q', state.q);
  if (state.tab !== 'all') params.set('tab', state.tab);
  if (state.view !== 'gallery') params.set('view', state.view);
  if (state.series) params.set('series', state.series);
  if (state.edition) params.set('edition', state.edition);
  if (state.archive) params.set('archive', '1');
  if (state.expanded > PAGE_SIZE) params.set('expanded', String(state.expanded));
  return '/research' + (params.size ? '?' + params : '') + (state.anchor ? '#' + state.anchor : '');
}
