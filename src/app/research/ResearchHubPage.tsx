'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { CatalogImage, MediaLibraryImage } from '@/src/components/ui/MediaLibraryImage';
import { useMediaCatalog } from '@/src/lib/media-library/use-media-catalog';
import Link from 'next/link';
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
import { useAppSession } from '@/src/components/SessionProvider';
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
import type {
  ResearchHubPayload,
  ResearchPublicationItem,
} from '@/src/lib/research-studio/aiReportTypes';
import styles from './hub.module.css';

const HUB_SCENES = [
  { id: 'hub-spotlight', shortLabel: '本期焦点', fullLabel: '本期焦点刊物' },
  { id: 'hub-catalog', shortLabel: '研究目录', fullLabel: '全部研究报告目录' },
  { id: 'hub-submarkets', shortLabel: '片区研究', fullLabel: '北京子市场图鉴' },
] as const;

type CatalogTabKey = 'all' | 'publications' | 'featured' | 'mine';
type ViewMode = 'gallery' | 'list';

type CatalogEntry = {
  id: string;
  group: 'publications' | 'featured' | 'mine';
  categoryLabel: string;
  title: string;
  summary: string;
  href: string;
  periodLabel: string;
  coverImage: string;
  coverImageAlt: string;
  fallbackSrc?: string;
  secondaryLink?: { label: string; href: string };
  isSpotlight?: boolean;
  searchBlob: string;
};

const PAGE_SIZE = 9;

function matchesSearch(blob: string, normalizedQuery: string) {
  if (!normalizedQuery) return true;
  return blob.toLowerCase().includes(normalizedQuery);
}

export function ResearchHubPage() {
  const origin = useWorkspaceOrigin();
  const { session, status } = useAppSession();
  const { isImpersonating, targetUserId } = useImpersonation();

  const allowed =
    status === 'authenticated'
    && Boolean(session?.session.access_token)
    && !session?.user.app_metadata?.must_change_password;
  const token = allowed ? session?.session.access_token : undefined;
  const assets = useMediaCatalog(allowed);

  const [payload, setPayload] = useState<ResearchHubPayload | null>(null);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [selectedEditionId, setSelectedEditionId] = useState<string>('');
  const [archiveOpen, setArchiveOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<CatalogTabKey>('all');
  const [viewMode, setViewMode] = useState<ViewMode>('gallery');
  const [searchQuery, setSearchQuery] = useState('');
  const [isComposing, setIsComposing] = useState(false);
  const [expandedCount, setExpandedCount] = useState(PAGE_SIZE);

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
            throw new Error(res.status === 403 ? '当前账号无权访问研究报告中心。' : '研究报告中心暂时无法加载，请重试。');
          }
          const data = (await res.json()) as { payload?: ResearchHubPayload };
          if (!data.payload) throw new Error('研究报告中心暂时无法加载，请重试。');
          return data.payload;
        }, '读取研报列表超时，请重试。');
        if (stopped) return;
        setPayload(current);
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
  }, [allowed, token, targetUserId, attempt]);

  const normalizedQuery = isComposing ? '' : searchQuery.trim().toLowerCase();

  const canAccessQuarterly = Boolean(
    payload
    && payload.canAccessQuarterly
    && canReadQuarterlyResearch(session?.role, isImpersonating),
  );

  const publications: ResearchPublicationItem[] = useMemo(() => {
    if (!payload) return [];
    if (payload.publications && payload.publications.length > 0) {
      return canAccessQuarterly
        ? payload.publications
        : payload.publications.filter(item => item.category !== 'quarterly');
    }
    return buildResearchPublications({
      canAccessQuarterly,
      quarterlyEditions: canAccessQuarterly ? payload.quarterlyEditions : [],
    });
  }, [payload, canAccessQuarterly]);

  const spotlight = useMemo(
    () => publications.find(item => item.featured) ?? publications[0] ?? null,
    [publications],
  );

  const activeEdition = useMemo(() => {
    if (!spotlight?.editions?.length) return null;
    return spotlight.editions.find(ed => ed.id === selectedEditionId) ?? spotlight.editions[0];
  }, [spotlight, selectedEditionId]);

  const benchmarkPeriodLabel = payload?.latestDataPeriod
    ? `${payload.latestDataPeriod} 实时数据`
    : '实时市场数据';

  const spotlightPhoto = useMemo(
    () => (spotlight
      ? resolveResearchCoverPhoto({
          coverImage: spotlight.heroImage,
          coverImageAlt: spotlight.heroImageAlt,
          stockCover: spotlight.heroImage?.startsWith('/occupier-insights/'),
          period: activeEdition?.id ?? spotlight.periodLabel,
          title: spotlight.title,
          summary: spotlight.summary,
          tag: spotlight.categoryLabel,
          category: spotlight.category,
        }, undefined, assets)
      : null),
    [spotlight, activeEdition?.id, assets],
  );

  const allCatalogEntries: CatalogEntry[] = useMemo(() => {
    const usedSrcs = new Set<string>();
    if (spotlightPhoto?.src) usedSrcs.add(spotlightPhoto.src);
    // Reserve the submarket atlas strip photo so the gallery never duplicates it
    usedSrcs.add(pitchPhotos.closing.src);

    const entries: CatalogEntry[] = [];

    for (const pub of publications) {
      const isSpotlight = spotlight?.id === pub.id;
      const cover = isSpotlight && spotlightPhoto
        ? spotlightPhoto
        : resolveResearchCoverPhoto(
            {
              coverImage: pub.heroImage,
              coverImageAlt: pub.heroImageAlt,
              stockCover: pub.heroImage?.startsWith('/occupier-insights/'),
              period: pub.periodLabel,
              title: pub.title,
              summary: pub.summary,
              tag: pub.categoryLabel,
              category: pub.category,
            },
            usedSrcs, assets,
          );
      entries.push({
        id: `pub-${pub.id}`,
        group: 'publications',
        categoryLabel: pub.categoryLabel,
        title: pub.title,
        summary: pub.summary,
        href: pub.href,
        periodLabel: pub.periodLabel,
        coverImage: cover.src,
        coverImageAlt: cover.alt,
        fallbackSrc: cover.fallbackSrc,
        secondaryLink: pub.secondaryLink,
        isSpotlight,
        searchBlob: `${pub.title} ${pub.summary} ${pub.categoryLabel} ${pub.periodLabel}`,
      });
    }

    for (const item of payload?.aiReports ?? []) {
      const isMine = item.sourceKind === 'v2_conversation';
      const cover = resolveResearchCoverPhoto(
        {
          title: item.title,
          summary: item.question,
          tag: item.tag,
          composition: item.composition,
          isPersonal: isMine,
        },
        usedSrcs, assets,
      );
      entries.push({
        id: item.id,
        group: isMine ? 'mine' : 'featured',
        categoryLabel: item.tag,
        title: item.title,
        summary: item.question,
        href: `/research/ai/${encodeURIComponent(item.id)}`,
        periodLabel: isMine ? item.updatedAt.slice(0, 10) : benchmarkPeriodLabel,
        coverImage: cover.src,
        coverImageAlt: cover.alt,
        fallbackSrc: cover.fallbackSrc,
        searchBlob: `${item.title} ${item.question} ${item.tag} ${item.compositionLabel}`,
      });
    }

    return entries;
  }, [publications, payload?.aiReports, spotlight?.id, spotlightPhoto, benchmarkPeriodLabel, assets]);

  const searchedEntries = useMemo(
    () => allCatalogEntries.filter(entry => matchesSearch(entry.searchBlob, normalizedQuery)),
    [allCatalogEntries, normalizedQuery],
  );

  const counts = useMemo(() => {
    const allBrowse = normalizedQuery
      ? searchedEntries
      : searchedEntries.filter(entry => !entry.isSpotlight);
    return {
      all: allBrowse.length,
      publications: searchedEntries.filter(entry => entry.group === 'publications').length,
      featured: searchedEntries.filter(entry => entry.group === 'featured').length,
      mine: searchedEntries.filter(entry => entry.group === 'mine').length,
    };
  }, [searchedEntries, normalizedQuery]);

  const tabEntries = useMemo(() => {
    if (activeTab === 'all') {
      return normalizedQuery
        ? searchedEntries
        : searchedEntries.filter(entry => !entry.isSpotlight);
    }
    return searchedEntries.filter(entry => entry.group === activeTab);
  }, [activeTab, searchedEntries, normalizedQuery]);

  const visibleEntries = tabEntries.slice(0, expandedCount);
  const remainingCount = Math.max(0, tabEntries.length - visibleEntries.length);

  const filteredSubmarkets = useMemo(
    () => (payload?.quickSubmarkets ?? []).filter(sub => matchesSearch(sub, normalizedQuery)),
    [payload?.quickSubmarkets, normalizedQuery],
  );

  const originPath = origin.href.split(/[?#]/, 1)[0];

  const handleSelectTab = (tab: CatalogTabKey) => {
    setActiveTab(tab);
    setExpandedCount(PAGE_SIZE);
    trackReportInteraction(descriptor, true, 'hub-catalog', `tab_${tab}`, 'v2_research_hub');
  };

  const handleClearSearch = () => {
    setSearchQuery('');
    setExpandedCount(PAGE_SIZE);
    searchInputRef.current?.focus();
  };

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

  const spotlightHref = activeEdition?.href ?? spotlight?.href ?? '/occupier-insights/v2';
  const spotlightSummary = activeEdition?.summary ?? spotlight?.summary ?? '';
  const spotlightMetrics = activeEdition?.metrics ?? spotlight?.metrics ?? [];
  const spotlightCtaLabel = spotlight?.editions?.length
    ? (activeEdition?.id === spotlight.editions[0].id
      ? '阅读本期季报'
      : `阅读 ${activeEdition?.label ?? ''} 季报`)
    : '阅读洞察报告';
  const hasSpotlightArchive = Boolean(
    activeEdition?.compareHref || (spotlight?.archiveLinks && spotlight.archiveLinks.length > 0),
  );

  const tabs: Array<{ key: CatalogTabKey; label: string; count: number }> = [
    { key: 'all', label: '全部研报', count: counts.all },
    { key: 'publications', label: '正式刊物', count: counts.publications },
    { key: 'featured', label: '精选专题', count: counts.featured },
    { key: 'mine', label: '我的 AI 研报', count: counts.mine },
  ];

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
              onChange={event => {
                setSearchQuery(event.target.value);
                setExpandedCount(PAGE_SIZE);
              }}
              onCompositionStart={() => setIsComposing(true)}
              onCompositionEnd={event => {
                setIsComposing(false);
                setSearchQuery(event.currentTarget.value);
                setExpandedCount(PAGE_SIZE);
              }}
              onKeyDown={event => {
                if (event.key === 'Escape' && searchQuery) {
                  event.preventDefault();
                  setSearchQuery('');
                  setExpandedCount(PAGE_SIZE);
                }
              }}
              placeholder="搜索全部研报、专题或商圈…"
              aria-label="搜索研报或商圈"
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
            {originPath !== '/intelligence' && (
              <Link href="/intelligence" className={styles.navLink}>AI 选址</Link>
            )}
          </nav>
        </div>
      </header>

      <main className={styles.main}>
        {/* Band 1: Full-Bleed Dynamic Spotlight */}
        {spotlight && (
          <section id="hub-spotlight" className={styles.heroBand} aria-label="本期焦点刊物">
            <div className={styles.bandInner}>
              <article className={styles.leadSpread}>
                <div className={styles.leadBody}>
                  {spotlight.editions && spotlight.editions.length > 0 && (
                    <div className={styles.editionSwitch} role="group" aria-label="选择季报期数">
                      {spotlight.editions.map(ed => (
                        <button
                          key={ed.id}
                          type="button"
                          aria-pressed={activeEdition?.id === ed.id}
                          className={`${styles.editionBtn} ${activeEdition?.id === ed.id ? styles.editionBtnActive : ''}`}
                          onClick={() => {
                            setSelectedEditionId(ed.id);
                            trackReportInteraction(
                              descriptor,
                              true,
                              'hub-spotlight',
                              `select_edition_${ed.id}`,
                              'v2_research_hub',
                            );
                          }}
                        >
                          {ed.label}
                        </button>
                      ))}
                    </div>
                  )}

                  <h1 className={styles.leadTitle}>{spotlight.title}</h1>
                  <p className={styles.leadSummary}>{spotlightSummary}</p>

                  {spotlightMetrics.length > 0 && (
                    <dl className={styles.kpiRow}>
                      {spotlightMetrics.map(metric => (
                        <div key={metric.label} className={styles.kpiCell}>
                          <dd className={styles.kpiValue}>{metric.value}</dd>
                          <dt className={styles.kpiLabel}>{metric.label}</dt>
                        </div>
                      ))}
                    </dl>
                  )}

                  <div className={styles.leadActions}>
                    <Link href={spotlightHref} className={styles.primaryBtn}>
                      <span>{spotlightCtaLabel}</span>
                      <ArrowUpRight size={15} strokeWidth={1.75} aria-hidden="true" />
                    </Link>

                    {hasSpotlightArchive ? (
                      <button
                        type="button"
                        aria-expanded={archiveOpen}
                        aria-controls="spotlight-archive-panel"
                        className={styles.textTrigger}
                        onClick={() => setArchiveOpen(open => !open)}
                      >
                        <span>历史版本与对照</span>
                        <ChevronDown
                          size={14}
                          strokeWidth={1.75}
                          aria-hidden="true"
                          className={`${styles.chevron} ${archiveOpen ? styles.chevronOpen : ''}`}
                        />
                      </button>
                    ) : spotlight.secondaryLink ? (
                      <Link href={spotlight.secondaryLink.href} className={styles.quietLink}>
                        {spotlight.secondaryLink.label}
                      </Link>
                    ) : null}
                  </div>

                  {hasSpotlightArchive && archiveOpen && (
                    <div id="spotlight-archive-panel" className={styles.archiveLinks}>
                      {activeEdition?.compareHref && (
                        <Link href={activeEdition.compareHref} className={styles.archiveLink}>
                          {activeEdition.label} 新老版本对照
                        </Link>
                      )}
                      {spotlight.archiveLinks?.map(link => (
                        <Link key={link.href} href={link.href} className={styles.archiveLink}>
                          {link.label}
                        </Link>
                      ))}
                    </div>
                  )}
                </div>

                {spotlightPhoto && (
                  <div className={styles.leadPhotoWrap}>
                    <MediaLibraryImage
                      src={spotlightPhoto.src}
                      fallbackSrc={spotlightPhoto.fallbackSrc ?? spotlightPhoto.src}
                      alt={spotlightPhoto.alt}
                      loading="eager"
                      width={1200}
                      height={800}
                      unoptimized
                      className={styles.leadPhoto}
                    />
                  </div>
                )}
              </article>
            </div>
          </section>
        )}

        {/* Band 2: Full-Bleed Warm Ivory — Visual Frameless Cover Gallery + Optional List View */}
        <section id="hub-catalog" className={styles.ivoryBand} aria-labelledby="catalog-heading">
          <div className={styles.bandInner}>
            <div className={styles.sectionHeader}>
              <div className={styles.headerLeft}>
                <h2 id="catalog-heading" className={styles.sectionTitle}>研究目录</h2>
                <div className={styles.tabGroup} role="tablist" aria-label="按研报分类筛选">
                  {tabs.map(tab => (
                    <button
                      key={tab.key}
                      type="button"
                      role="tab"
                      aria-selected={activeTab === tab.key}
                      className={`${styles.tabBtn} ${activeTab === tab.key ? styles.tabBtnActive : ''}`}
                      onClick={() => handleSelectTab(tab.key)}
                    >
                      {tab.label}（{tab.count}）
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
                    onClick={() => setViewMode('gallery')}
                  >
                    <LayoutGrid size={15} strokeWidth={1.7} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    aria-pressed={viewMode === 'list'}
                    aria-label="列表视图"
                    className={`${styles.viewBtn} ${viewMode === 'list' ? styles.viewBtnActive : ''}`}
                    onClick={() => setViewMode('list')}
                  >
                    <List size={15} strokeWidth={1.7} aria-hidden="true" />
                  </button>
                </div>

                <Link href="/intelligence" className={styles.inlineAction}>
                  <span>用 AI 生成新研报</span>
                  <ArrowUpRight size={14} strokeWidth={1.75} aria-hidden="true" />
                </Link>
              </div>
            </div>

            {visibleEntries.length === 0 ? (
              <div className={styles.emptyPanel}>
                <div className={styles.emptyCopy}>
                  <strong>
                    {normalizedQuery
                      ? `当前分类下没有找到与“${searchQuery.trim()}”匹配的研报`
                      : '该分类暂时还没有研报'}
                  </strong>
                  <p>
                    {normalizedQuery && activeTab !== 'all' && searchedEntries.length > 0
                      ? `在全部研报中找到 ${searchedEntries.length} 篇匹配内容。`
                      : activeTab === 'mine'
                        ? '在 AI 选址完成一次市场问答并保存后，会自动沉淀在这里。'
                        : '可更换关键词，或直接让 AI 生成新的专题研究。'}
                  </p>
                </div>
                <div className={styles.emptyActions}>
                  {normalizedQuery && activeTab !== 'all' && searchedEntries.length > 0 && (
                    <button
                      type="button"
                      className={styles.inlineBtn}
                      onClick={() => handleSelectTab('all')}
                    >
                      查看全部匹配（{searchedEntries.length}）
                    </button>
                  )}
                  {normalizedQuery && (
                    <button
                      type="button"
                      className={styles.quietBtn}
                      onClick={handleClearSearch}
                    >
                      清空搜索
                    </button>
                  )}
                  <Link href="/intelligence" className={styles.inlineAction}>
                    <span>前往 AI 选址</span>
                    <ArrowUpRight size={14} strokeWidth={1.75} aria-hidden="true" />
                  </Link>
                </div>
              </div>
            ) : (
              <>
                {viewMode === 'gallery' ? (
                  <div className={styles.galleryGrid} role="tabpanel">
                    {visibleEntries.map(entry => (
                      <article key={entry.id} className={styles.galleryItem}>
                        <div className={styles.coverFrame}>
                          <MediaLibraryImage
                            src={entry.coverImage}
                            fallbackSrc={entry.fallbackSrc ?? entry.coverImage}
                            alt={entry.coverImageAlt}
                            width={640}
                            height={400}
                            unoptimized
                            className={styles.coverMedia}
                          />
                        </div>
                        <div className={styles.galleryMeta}>
                          <span className={styles.galleryCategory}>{entry.categoryLabel}</span>
                          <span className={styles.metaDot} aria-hidden="true">·</span>
                          <span className={styles.galleryPeriod}>{entry.periodLabel}</span>
                          {entry.secondaryLink && (
                            <Link href={entry.secondaryLink.href} className={styles.gallerySecondaryLink}>
                              {entry.secondaryLink.label}
                            </Link>
                          )}
                        </div>
                        <Link href={entry.href} className={styles.galleryTitleLink}>
                          <h3 className={styles.galleryTitle}>{entry.title}</h3>
                        </Link>
                        <p className={styles.gallerySummary}>{entry.summary}</p>
                      </article>
                    ))}
                  </div>
                ) : (
                  <div className={styles.indexList} role="tabpanel">
                    {visibleEntries.map(entry => (
                      <div key={entry.id} className={styles.indexRowWrap}>
                        <span className={styles.indexCategory}>{entry.categoryLabel}</span>
                        <div className={styles.indexMain}>
                          <div className={styles.indexTitleRow}>
                            <Link href={entry.href} className={styles.indexTitleLink}>
                              <h3 className={styles.indexTitle}>{entry.title}</h3>
                            </Link>
                            {entry.secondaryLink && (
                              <Link href={entry.secondaryLink.href} className={styles.rowSecondaryLink}>
                                {entry.secondaryLink.label}
                              </Link>
                            )}
                          </div>
                          <p className={styles.indexSummary}>{entry.summary}</p>
                        </div>
                        <Link href={entry.href} className={styles.indexTrail} tabIndex={-1} aria-hidden="true">
                          <span className={styles.indexMeta}>{entry.periodLabel}</span>
                          <ArrowUpRight
                            size={15}
                            strokeWidth={1.65}
                            aria-hidden="true"
                            className={styles.indexArrow}
                          />
                        </Link>
                      </div>
                    ))}
                  </div>
                )}

                {remainingCount > 0 && (
                  <div className={styles.loadMoreBar}>
                    <button
                      type="button"
                      className={styles.loadMoreBtn}
                      onClick={() => setExpandedCount(count => count + PAGE_SIZE)}
                    >
                      展开其余 {remainingCount} 篇研报
                    </button>
                  </div>
                )}
              </>
            )}
          </div>
        </section>

        {/* Band 3: Full-Bleed Warm Alabaster — Visual Beijing Submarket Atlas Strip */}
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
                  <div className={styles.submarketGrid} aria-label="热门商圈速达">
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
                    未找到包含“{searchQuery.trim()}”的常用商圈，可进入完整图鉴查看全部 16 个子市场。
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
