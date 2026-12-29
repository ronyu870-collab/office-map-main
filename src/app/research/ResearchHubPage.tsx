'use client';

import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent } from 'react';
import { CatalogImage, MediaLibraryImage } from '@/src/components/ui/MediaLibraryImage';
import { useMediaCatalog } from '@/src/lib/media-library/use-media-catalog';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import {
  ArrowLeft,
  ArrowUpRight,
  ChevronDown,
  LayoutGrid,
  List,
  Search,
  X,
} from 'lucide-react';
import { withRequestTimeout } from '@/src/lib/requestTimeout';
import { useWorkspaceOrigin } from '@/src/components/WorkspaceTrail';
import { useAppSession, type AppSessionStatus } from '@/src/components/SessionProvider';
import { canReadQuarterlyResearch } from '@/src/config/quarterlyResearch';
import { useImpersonation } from '@/src/contexts/ImpersonationContext';
import { withImpersonationHeaders } from '@/src/services/impersonationHeaders';
import {
  trackReportDisplayed,
  trackReportInteraction,
  type ReportDocumentDescriptor,
} from '@/src/lib/research-studio/contract';
import { pitchPhotos } from '@/src/lib/pitch-v2/media-catalog';
import { buildResearchPublications } from '@/src/lib/research-studio/publicationCatalog';
import { resolveResearchCoverPhoto } from '@/src/lib/research-studio/coverPhoto';
import type { ResearchHubPayload, ResearchPublicationItem } from '@/src/lib/research-studio/aiReportTypes';
import {
  HUB_TABS, PAGE_SIZE, QUERY_LIMIT, buildCatalogEntries, catalogPage, cleanHubQuery, deriveCatalogCounts,
  hubHref, hubReaderId, parseHubState, readHubSelection, resolvePublicationVersion, searchSubmarkets, visiblePublications,
  type CatalogEntry, type CatalogTabKey, type HubSelection, type HubState,
} from './hubCatalogState';
import styles from './hub.module.css';

const HUB_SCENES = [
  { id: 'hub-spotlight', shortLabel: '本期焦点', fullLabel: '本期焦点刊物' },
  { id: 'hub-catalog', shortLabel: '研究目录', fullLabel: '全部研究报告目录' },
  { id: 'hub-submarkets', shortLabel: '片区研究', fullLabel: '北京子市场图鉴' },
] as const;

const tabNames: Record<CatalogTabKey, string> = {
  all: '全部研报', publications: '正式刊物', featured: '精选专题', mine: '我的 AI 研报',
};

const locationEvent = 'research-hub-change';
function subscribeLocation(update: () => void) {
  const events = ['popstate', 'hashchange', locationEvent];
  for (const event of events) window.addEventListener(event, update);
  return () => { for (const event of events) window.removeEventListener(event, update); };
}

// 只携带应用数据，路由自身的历史标记由 Next 补齐，否则地址变化不会同步到 useSearchParams。
function hubHistory(readerId: string, publications: ResearchPublicationItem[] | null): {
  colliersTrail?: string;
  colliersHubSelection?: HubSelection;
} {
  const { colliersTrail, colliersHubSelection } = window.history.state ?? {};
  const selection = readHubSelection(colliersHubSelection, readerId, publications ?? undefined);
  return selection ? { colliersTrail, colliersHubSelection: selection } : { colliersTrail };
}

const noPublications: ResearchPublicationItem[] = [];
function useHubLocation(publications: ResearchPublicationItem[] | null, readerId: string, denied: boolean) {
  // 加载中保留深链。拒绝访问时按空目录清洗，包括首次请求和浏览器后退。
  const catalog = denied ? noPublications : publications;
  const params = useSearchParams();
  const location = useSyncExternalStore(subscribeLocation,
    () => window.location.search + window.location.hash, () => '?' + (params?.toString() ?? ''));
  const state = useMemo(() => {
    const [query, ...fragments] = location.split('#');
    return parseHubState(new URLSearchParams(query), '#' + fragments.join('#'), catalog ?? undefined);
  }, [location, catalog]);
  const href = hubHref(state);
  const ready = catalog !== null;

  useLayoutEffect(() => {
    if (!readerId && !denied) return;
    function cleanHistory() {
      if (window.location.pathname !== '/research' || window.location.search + window.location.hash !== location) return;
      const current = window.history.state ?? {};
      const data = hubHistory(readerId, catalog);
      if (denied || !state.q) delete data.colliersHubSelection;
      const invalidMemory = Object.hasOwn(current, 'colliersHubSelection') && !data.colliersHubSelection;
      const staleKeys = denied && ['series', 'edition', 'archive'].some(key => Object.hasOwn(current, key));
      const changed = ready && href !== '/research' + location;
      if (!changed && !invalidMemory && !staleKeys) return;
      window.history.replaceState(data, '', changed ? href : window.location.href);
      if (changed) window.dispatchEvent(new Event(locationEvent));
    }
    cleanHistory();
    // 同址的两条历史记录也可能携带不同读者的选期，地址订阅本身无法检测。
    window.addEventListener('popstate', cleanHistory);
    return () => window.removeEventListener('popstate', cleanHistory);
  }, [catalog, denied, href, location, readerId, ready, state.q]);

  useEffect(() => {
    if (ready && state.anchor) document.getElementById(state.anchor)?.scrollIntoView?.({ block: 'start' });
  }, [ready, state.anchor]);

  function navigate(patch: Partial<HubState>, replace = false) {
    if (!publications || denied) return;
    const history = window.history;
    const data = hubHistory(readerId, publications);
    const next = { ...state, ...patch };
    // 搜索过程中主动切期也只影响本次检索。清空后回到开始检索前的位置。
    if (next.q && (!state.q || !data.colliersHubSelection)) {
      data.colliersHubSelection = { readerId, series: state.series, edition: state.edition, archive: state.archive };
    } else if (!next.q && state.q && data.colliersHubSelection) {
      const { series, edition, archive } = data.colliersHubSelection;
      Object.assign(next, { series, edition, archive });
      delete data.colliersHubSelection;
    }
    const target = hubHref(next);
    if (target === href) return;
    if (replace) history.replaceState(data, '', target);
    else history.pushState(data, '', target);
    window.dispatchEvent(new Event(locationEvent));
  }
  return { state, navigate };
}

function readingLabel(entry: CatalogEntry) {
  if (entry.edition) {
    const version = resolvePublicationVersion(entry.edition);
    if (version?.id === 'reading') {
      return entry.publication?.category === 'quarterly' ? entry.edition.label + ' ' + version.label : version.label;
    }
  }
  if (entry.publication?.category !== 'quarterly') return entry.publication?.category === 'insights' ? '阅读洞察报告' : '阅读报告';
  const latest = entry.publication.defaultEditionId ?? entry.publication.editions?.[0]?.id;
  return entry.edition && entry.edition.id !== latest ? `阅读 ${entry.edition.label} 季报` : '阅读本期季报';
}

function EditionSwitch({ entry, select }: {
  entry: CatalogEntry;
  select: (entry: CatalogEntry, id: string) => void;
}) {
  if (entry.matchingEditions.length < 2) return null;
  return (
    <div className={styles.editionSwitch} role="group" aria-label={entry.publication?.category === 'quarterly' ? '选择季报期数' : '选择刊物期次'}>
      {entry.matchingEditions.map(edition => (
        <button
          key={edition.id}
          type="button"
          aria-pressed={entry.edition?.id === edition.id}
          className={`${styles.editionBtn} ${entry.edition?.id === edition.id ? styles.editionBtnActive : ''}`}
          onClick={() => select(entry, edition.id)}
        >
          {edition.label}
        </button>
      ))}
    </div>
  );
}

function Metrics({ entry, compact = false }: { entry: CatalogEntry; compact?: boolean }) {
  if (!entry.metrics.length) return null;
  return (
    <dl className={compact ? styles.cardMetrics : styles.kpiRow}>
      {entry.metrics.map(metric => (
        <div key={metric.label} className={styles.kpiCell}>
          <dt className={styles.kpiLabel}>{metric.label}</dt>
          <dd className={styles.kpiValue}>{metric.value}</dd>
        </div>
      ))}
    </dl>
  );
}

function Archive({ entry, expanded, toggle }: {
  entry: CatalogEntry;
  expanded: boolean;
  toggle: (entry: CatalogEntry) => void;
}) {
  if (!entry.readingLinks.length) return null;
  const id = 'versions-' + entry.id;
  return (
    <>
      <button type="button" aria-expanded={expanded} aria-controls={id} className={styles.textTrigger}
        onClick={() => toggle(entry)}>
        <span>历史版本与对照</span>
        <ChevronDown size={14} strokeWidth={1.75} aria-hidden="true"
          className={`${styles.chevron} ${expanded ? styles.chevronOpen : ''}`} />
      </button>
      <div id={id} hidden={!expanded} className={styles.archiveLinks}>
        {expanded && entry.readingLinks.map(link => (
          <Link key={link.href} href={link.href} className={styles.archiveLink}>{link.label}</Link>
        ))}
      </div>
    </>
  );
}

export function ResearchHubPage() {
  const { session, status } = useAppSession();
  const { isImpersonating, targetUserId } = useImpersonation();

  const allowed =
    status === 'authenticated'
    && Boolean(session?.session.access_token)
    && !session?.user.app_metadata?.must_change_password;
  const readerId = allowed ? hubReaderId(session?.user.id, session?.role, isImpersonating, targetUserId) : '';
  // 账号、角色或代看对象变化时，旧请求、已读目录和搜索草稿一并失效。
  return <ResearchHubReader key={readerId} readerId={readerId} status={status} role={session?.role}
    token={allowed ? session?.session.access_token : undefined} isImpersonating={isImpersonating} />;
}

function ResearchHubReader({ readerId, status, role, token, isImpersonating }: {
  readerId: string; status: AppSessionStatus; role?: string | null; token?: string; isImpersonating: boolean;
}) {
  const origin = useWorkspaceOrigin();
  const allowed = !!readerId;
  const assets = useMediaCatalog(allowed);
  const [loaded, setLoaded] = useState<ResearchHubPayload | 'denied' | null>(null);
  const denied = loaded === 'denied' || (!allowed && status !== 'loading');
  const payload = loaded === 'denied' ? null : loaded;
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [draft, setDraft] = useState<{ value: string; committed: string }>();
  const composing = useRef(false);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const descriptor: ReportDocumentDescriptor = useMemo(
    () => ({
      id: 'research-hub',
      edition: payload?.generatedAt.slice(0, 10) || 'live',
      kind: 'ai-research',
      moduleName: 'intelligence',
      readingEntry: 'direct_link',
      title: '高力国际研究报告中心',
      shortTitle: '研究报告中心',
      accessScope: 'authenticated',
      scenes: HUB_SCENES,
      provenance: {
        status: 'reported',
        scopeStatement: '北京商业地产研究刊物与专题智能研报汇总入口',
        sourceLabel: '高力国际研究部',
        limitations: [],
      },
    }),
    [payload],
  );

  const loggedRef = useRef(false);
  useEffect(() => {
    if (!allowed || !token) return;
    const controller = new AbortController();
    let stopped = false;

    async function load() {
      try {
        const current = await withRequestTimeout(25_000, controller.signal, async signal => {
          const res = await fetch('/api/research/ai', {
            headers: withImpersonationHeaders({ Authorization: `Bearer ${token}` }),
            signal,
            cache: 'no-store',
          });
          if (!res.ok) {
            if (!stopped && (res.status === 401 || res.status === 403)) setLoaded('denied');
            throw new Error(res.status === 401 || res.status === 403 ? '当前账号无权访问研究报告中心。' : '研究报告中心暂时无法加载，请重试。');
          }
          const data = (await res.json()) as { payload?: ResearchHubPayload };
          if (!data.payload) throw new Error('研究报告中心暂时无法加载，请重试。');
          return data.payload;
        }, '读取研报列表超时，请重试。');
        if (stopped) return;
        setLoaded(current);
        setError('');
        if (!loggedRef.current) {
          loggedRef.current = true;
          trackReportDisplayed(
            { ...descriptor, edition: current.generatedAt.slice(0, 10) },
            true,
            'v2_research_hub',
          );
        }
      } catch (err) {
        if (!stopped) setError(err instanceof Error ? err.message : '加载失败，请重试。');
      }
    }

    void load();
    return () => {
      stopped = true;
      controller.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allowed, token, readerId, attempt]);

  const canAccessStaticQuarterly = canReadQuarterlyResearch(role, isImpersonating)
    && canReadQuarterlyResearch(payload?.userRole, isImpersonating);
  const publications = useMemo(() => {
    if (!payload) return null;
    const items = payload.publications ?? buildResearchPublications({
      canAccessQuarterly: payload.canAccessQuarterly,
      canAccessStaticQuarterly,
      quarterlyEditions: payload.quarterlyEditions,
    });
    return visiblePublications(items, payload.canAccessQuarterly, canAccessStaticQuarterly);
  }, [payload, canAccessStaticQuarterly]);
  const { state, navigate } = useHubLocation(publications, readerId, denied);
  const { q, series, edition, tab: activeTab, view: viewMode } = state;
  const searchQuery = draft?.committed === q ? draft.value : q;

  const entries = useMemo(() => {
    if (!payload || !publications) return [];
    const used = new Set([pitchPhotos.closing.src]);
    return buildCatalogEntries(payload, publications, { q, series, edition }).map(entry => {
      const photo = resolveResearchCoverPhoto({
        coverImage: entry.coverImage, coverImageAlt: entry.coverImageAlt,
        stockCover: entry.coverImage?.startsWith('/occupier-insights/'),
        period: entry.edition?.id ?? entry.periodLabel,
        title: entry.title, summary: entry.summary, tag: entry.categoryLabel,
        category: entry.publication?.category, composition: entry.composition, isPersonal: entry.group === 'mine',
      }, used, assets);
      return { ...entry, photo };
    });
  }, [payload, publications, q, series, edition, assets]);

  const counts = deriveCatalogCounts(entries);
  const { spotlight, visible, moreLabel } = catalogPage(entries, state);
  const filteredSubmarkets = payload ? searchSubmarkets(payload, q) : [];
  const originPath = origin.href.split(/[?#]/, 1)[0];

  function handleSelectTab(tab: CatalogTabKey) {
    if (tab === activeTab) return;
    navigate({ tab, expanded: PAGE_SIZE, anchor: 'hub-catalog' });
    trackReportInteraction(descriptor, true, 'hub-catalog', `tab_${tab}`, 'v2_research_hub');
  }

  function handleTabKey(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const last = HUB_TABS.length - 1;
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? last
      : event.key === 'ArrowLeft' ? (index + last) % HUB_TABS.length
        : event.key === 'ArrowRight' ? (index + 1) % HUB_TABS.length : -1;
    if (next === -1) return;
    event.preventDefault();
    const tab = HUB_TABS[next];
    document.getElementById('hub-tab-' + tab)?.focus();
    handleSelectTab(tab);
  }

  const moveFocus = useRef<'edition' | 'archive' | null>(null);
  useEffect(() => {
    if (!moveFocus.current) return;
    const selector = moveFocus.current === 'edition' ? 'button[aria-pressed="true"]' : 'button[aria-expanded]';
    document.getElementById('hub-spotlight')?.querySelector<HTMLButtonElement>(selector)?.focus();
    moveFocus.current = null;
  }, [series]);

  function selectEdition(entry: CatalogEntry, id: string) {
    if (spotlight && !entry.isSpotlight) moveFocus.current = 'edition';
    navigate({
      series: entry.publication!.id, edition: id, archive: entry.isSpotlight && state.archive,
      anchor: spotlight ? 'hub-spotlight' : 'hub-catalog',
    });
    trackReportInteraction(descriptor, true, spotlight ? 'hub-spotlight' : 'hub-catalog',
      `select_edition_${id}`, 'v2_research_hub');
  }

  function toggleArchive(entry: CatalogEntry) {
    if (spotlight && !entry.isSpotlight) moveFocus.current = 'archive';
    navigate({
      series: entry.publication!.id, edition: entry.edition?.id ?? '',
      anchor: spotlight ? 'hub-spotlight' : 'hub-catalog',
      archive: !(entry.isSpotlight && state.archive),
    });
  }

  function updateSearch(value: string) {
    const committed = composing.current ? q : cleanHubQuery(value);
    setDraft({ value, committed });
    if (committed !== q) navigate({ q: committed, expanded: PAGE_SIZE }, true);
  }

  function handleClearSearch() {
    composing.current = false;
    updateSearch('');
    searchInputRef.current?.focus();
  }

  if (!allowed) {
    return (
      <main className={styles.statusPage}>
        <h1>高力研究报告中心</h1>
        <p>{status === 'loading' ? '正在确认登录状态…' : '请先登录平台账号查看研究报告中心。'}</p>
        <Link href={status === 'unauthenticated' ? '/login' : origin.href} className={styles.statusLink}>
          {status === 'unauthenticated' ? '前往登录' : origin.label}
        </Link>
      </main>
    );
  }

  if (!payload) {
    return (
      <main className={styles.statusPage}>
        <h1>高力研究报告中心</h1>
        <p role="status">{error || '正在载入最新研究刊物与专题研报…'}</p>
        {error && (
          <button
            type="button"
            className={styles.retryBtn}
            onClick={() => {
              setError('');
              setAttempt(value => value + 1);
            }}
          >
            重新读取
          </button>
        )}
        <Link href={origin.href} className={styles.statusLink}>
          {origin.label}
        </Link>
      </main>
    );
  }

  return (
    <div className={styles.page}>
      <header className={styles.topBar}>
        <div className={styles.topBarInner}>
          <div className={styles.brandGroup}>
            <Link href={origin.href} className={styles.backLink}>
              <ArrowLeft size={15} strokeWidth={1.65} aria-hidden="true" />
              <span>{origin.label}</span>
            </Link>
            <span className={styles.topDivider} aria-hidden="true" />
            <span className={styles.topTitle}>研究报告中心</span>
          </div>

          <div className={styles.searchWrap}>
            <Search size={14} strokeWidth={1.7} className={styles.searchIcon} aria-hidden="true" />
            <input
              ref={searchInputRef}
              type="search"
              value={searchQuery}
              maxLength={QUERY_LIMIT}
              onChange={event => updateSearch(event.currentTarget.value)}
              onCompositionStart={() => { composing.current = true; }}
              onCompositionEnd={event => {
                composing.current = false;
                updateSearch(event.currentTarget.value);
              }}
              onKeyDown={event => {
                if (event.key === 'Escape' && !composing.current && !event.nativeEvent.isComposing && searchQuery) {
                  event.preventDefault();
                  handleClearSearch();
                }
              }}
              placeholder="搜索研报或子市场"
              aria-label="搜索研报或子市场"
              className={styles.searchInput}
            />
            {searchQuery && (
              <button
                type="button"
                aria-label="清空搜索"
                className={styles.clearBtn}
                onClick={handleClearSearch}
              >
                <X size={14} strokeWidth={1.7} aria-hidden="true" />
              </button>
            )}
          </div>

          <nav className={styles.portalNav} aria-label="快捷入口">
            {originPath !== '/oss' && (
              <Link href="/oss" className={styles.navLink}>研究资料库</Link>
            )}
            {originPath !== '/map' && (
              <Link href={origin.mapHref} className={styles.navLink}>楼宇地图</Link>
            )}
          </nav>
        </div>
      </header>

      <main className={styles.main}>
        {spotlight && (
          <section id="hub-spotlight" className={styles.heroBand} aria-label="本期焦点刊物">
            <div className={styles.bandInner}>
              <article className={styles.leadSpread}>
                <div className={styles.leadBody}>
                  <EditionSwitch entry={spotlight} select={selectEdition} />
                  <h1 className={styles.leadTitle}>{spotlight.title}</h1>
                  {(spotlight.matchingEditions.length < 2 || spotlight.periodLabel !== spotlight.edition?.label) && (
                    <span className={styles.leadPeriod}>{spotlight.periodLabel}</span>
                  )}
                  <p className={styles.leadSummary}>{spotlight.summary}</p>
                  <Metrics entry={spotlight} />
                  <div className={styles.leadActions}>
                    <Link href={spotlight.href} className={styles.primaryBtn}>
                      <span>{readingLabel(spotlight)}</span>
                      <ArrowUpRight size={15} strokeWidth={1.75} aria-hidden="true" />
                    </Link>
                    <Archive entry={spotlight} expanded={state.archive} toggle={toggleArchive} />
                    {spotlight.secondaryLink && (
                      <Link href={spotlight.secondaryLink.href} className={styles.quietLink}>
                        {spotlight.secondaryLink.label}
                      </Link>
                    )}
                  </div>
                </div>
                <div className={styles.leadPhotoWrap}>
                  <MediaLibraryImage
                    src={spotlight.photo.src}
                    fallbackSrc={spotlight.photo.fallbackSrc ?? spotlight.coverImage ?? '/occupier-insights/office-district.webp'}
                    alt={spotlight.photo.alt}
                    loading="eager"
                    width={1200}
                    height={800}
                    unoptimized
                    className={styles.leadPhoto}
                  />
                </div>
              </article>
            </div>
          </section>
        )}

        <section id="hub-catalog" className={styles.ivoryBand} aria-labelledby="catalog-heading">
          <div className={styles.bandInner}>
            <div className={styles.sectionHeader}>
              <div className={styles.headerLeft}>
                {spotlight
                  ? <h2 id="catalog-heading" className={styles.sectionTitle}>研究目录</h2>
                  : <h1 id="catalog-heading" className={styles.sectionTitle}>研究目录</h1>}
                <div className={styles.tabGroup} role="tablist" aria-label="按研报分类筛选">
                  {HUB_TABS.map((tab, index) => (
                    <button
                      key={tab}
                      type="button"
                      role="tab"
                      id={'hub-tab-' + tab}
                      aria-controls={'hub-panel-' + tab}
                      aria-selected={activeTab === tab}
                      tabIndex={activeTab === tab ? 0 : -1}
                      className={`${styles.tabBtn} ${activeTab === tab ? styles.tabBtnActive : ''}`}
                      onKeyDown={event => handleTabKey(event, index)}
                      onClick={() => handleSelectTab(tab)}
                    >
                      {tabNames[tab]}（{counts[tab]}）
                    </button>
                  ))}
                </div>
              </div>

              <div className={styles.headerRight}>
                <div className={styles.viewSwitch} role="group" aria-label="切换展示方式">
                  <button
                    type="button"
                    aria-pressed={viewMode === 'gallery'}
                    aria-label="画廊视图"
                    className={`${styles.viewBtn} ${viewMode === 'gallery' ? styles.viewBtnActive : ''}`}
                    onClick={() => navigate({ view: 'gallery' })}
                  >
                    <LayoutGrid size={15} strokeWidth={1.7} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    aria-pressed={viewMode === 'list'}
                    aria-label="列表视图"
                    className={`${styles.viewBtn} ${viewMode === 'list' ? styles.viewBtnActive : ''}`}
                    onClick={() => navigate({ view: 'list' })}
                  >
                    <List size={15} strokeWidth={1.7} aria-hidden="true" />
                  </button>
                </div>
              </div>
            </div>

            {HUB_TABS.filter(tab => tab !== activeTab).map(tab => (
              <div key={tab} hidden role="tabpanel" id={'hub-panel-' + tab} aria-labelledby={'hub-tab-' + tab} />
            ))}
            <div role="tabpanel" tabIndex={0} id={'hub-panel-' + activeTab} aria-labelledby={'hub-tab-' + activeTab}>
              {!visible.length && !spotlight ? (
                <div className={styles.emptyPanel}>
                  <div className={styles.emptyCopy}>
                    <strong>
                      {q
                        ? `当前分类下没有找到与“${q}”匹配的研报`
                        : '该分类暂时还没有研报'}
                    </strong>
                    {q && activeTab !== 'all' && counts.all > 0 && (
                      <p>在全部研报中找到 {counts.all} 项匹配内容。</p>
                    )}
                  </div>
                  {q && (
                    <div className={styles.emptyActions}>
                      {activeTab !== 'all' && counts.all > 0 && (
                        <button
                          type="button"
                          className={styles.inlineBtn}
                          onClick={() => handleSelectTab('all')}
                        >
                          查看全部匹配（{counts.all}）
                        </button>
                      )}
                      <button
                        type="button"
                        className={styles.quietBtn}
                        onClick={handleClearSearch}
                      >
                        清空搜索
                      </button>
                    </div>
                  )}
                </div>
              ) : (
                <div className={viewMode === 'gallery' ? styles.galleryGrid : styles.indexList}>
                  {visible.map(entry => (
                    <article key={entry.id} className={viewMode === 'gallery' ? styles.galleryItem : styles.indexRowWrap}>
                      {viewMode === 'gallery' ? (
                        <>
                          <div className={styles.coverFrame}>
                            <MediaLibraryImage src={entry.photo.src} fallbackSrc={entry.photo.fallbackSrc ?? entry.photo.src}
                              alt={entry.photo.alt} width={640} height={400} unoptimized className={styles.coverMedia} />
                          </div>
                          <div className={styles.galleryMeta}>
                            <span className={styles.galleryCategory}>{entry.categoryLabel}</span>
                            {entry.periodLabel && (
                              <>
                                <span className={styles.metaDot} aria-hidden="true">·</span>
                                <span>{entry.periodLabel}</span>
                              </>
                            )}
                          </div>
                        </>
                      ) : (
                        <div className={styles.indexCategory}>
                          {entry.publication && (
                            <MediaLibraryImage src={entry.photo.src} fallbackSrc={entry.photo.fallbackSrc ?? entry.photo.src}
                              alt={entry.photo.alt} width={96} height={60} unoptimized className={styles.indexThumb} />
                          )}
                          {entry.categoryLabel}
                        </div>
                      )}
                      <div className={styles.indexMain}>
                        <div className={styles.indexTitleRow}>
                          <Link href={entry.href} className={viewMode === 'gallery' ? styles.galleryTitleLink : styles.indexTitleLink}>
                            <h3 className={viewMode === 'gallery' ? styles.galleryTitle : styles.indexTitle}>{entry.title}</h3>
                          </Link>
                          {entry.secondaryLink && (
                            <Link href={entry.secondaryLink.href} className={styles.rowSecondaryLink}>
                              {entry.secondaryLink.label}
                            </Link>
                          )}
                        </div>
                        <p className={entry.publication ? styles.publicationSummary
                          : viewMode === 'gallery' ? styles.gallerySummary : styles.indexSummary}>{entry.summary}</p>
                        {entry.publication && (
                          <>
                            <Metrics entry={entry} compact />
                            <div className={styles.cardActions}>
                              <EditionSwitch entry={entry} select={selectEdition} />
                              {entry.edition && resolvePublicationVersion(entry.edition)?.id === 'reading' && (
                                <Link href={entry.href} className={styles.archiveLink}>{readingLabel(entry)}</Link>
                              )}
                              <Archive entry={entry} expanded={entry.isSpotlight && state.archive} toggle={toggleArchive} />
                            </div>
                          </>
                        )}
                      </div>
                      {viewMode === 'list' && (
                        <span className={styles.indexTrail}>
                          {entry.periodLabel && <span className={styles.indexMeta}>{entry.periodLabel}</span>}
                          <ArrowUpRight size={15} strokeWidth={1.65} aria-hidden="true" className={styles.indexArrow} />
                        </span>
                      )}
                    </article>
                  ))}
                </div>
              )}
              {moreLabel && (
                <div className={styles.loadMoreBar}>
                  <button type="button" className={styles.loadMoreBtn}
                    onClick={() => navigate({ expanded: state.expanded + PAGE_SIZE }, true)}>
                    {moreLabel}
                  </button>
                </div>
              )}
            </div>
          </div>
        </section>

        <section id="hub-submarkets" className={styles.stoneBand} aria-labelledby="submarkets-heading">
          <div className={styles.bandInner}>
            <div className={styles.atlasRow}>
              <div className={styles.atlasMediaWrap}>
                <CatalogImage
                  query={{ module: 'research', category: 'urban-transit-macro', slideUse: 'banner', keywords: '北京 商务区', aspect: '21:9' }}
                  fallbackSrc={pitchPhotos.closing.src}
                  alt="北京核心商务区城市天际线全景"
                  width={480}
                  height={300}
                  unoptimized
                  className={styles.atlasMedia}
                />
              </div>

              <div className={styles.atlasIntro}>
                <div className={styles.atlasHead}>
                  <h2 id="submarkets-heading" className={styles.sectionTitle}>北京 16 个子市场图鉴</h2>
                  <div className={styles.atlasActions}>
                    <Link href="/research/submarkets" className={styles.inlineAction}>
                      <span>进入完整图鉴</span>
                      <ArrowUpRight size={14} strokeWidth={1.75} aria-hidden="true" />
                    </Link>
                    <Link href={origin.mapHref} className={styles.quietLink}>
                      楼宇地图
                    </Link>
                  </div>
                </div>
                <p className={styles.atlasDesc}>
                  按片区查询核心商务区与重点产业园的租金、空置率、存量与代表楼宇档案。
                </p>
              </div>

              <div className={styles.submarketCol}>
                {filteredSubmarkets.length > 0 ? (
                  <div className={styles.submarketGrid} role="group" aria-label="常用子市场">
                    {filteredSubmarkets.map(sub => (
                      <Link
                        key={sub}
                        href={`/research/submarkets?submarket=${encodeURIComponent(sub)}`}
                        className={styles.submarketLink}
                      >
                        <span>{sub}</span>
                        <ArrowUpRight size={13} strokeWidth={1.6} aria-hidden="true" className={styles.submarketArrow} />
                      </Link>
                    ))}
                  </div>
                ) : (
                  <p className={styles.directoryEmpty}>
                    未找到匹配的子市场，可进入完整图鉴查看全部 16 个子市场。
                  </p>
                )}
              </div>
            </div>
          </div>
        </section>

        <footer className={styles.footerBand}>
          <div className={styles.bandInner}>
            <span className={styles.footerText}>高力国际北京研究部</span>
          </div>
        </footer>
      </main>
    </div>
  );
}
