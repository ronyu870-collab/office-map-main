'use client';

import { useWorkspaceOrigin } from '@/src/components/WorkspaceTrail';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { MediaLibraryImage } from '@/src/components/ui/MediaLibraryImage';
import { useMediaCatalog } from '@/src/lib/media-library/use-media-catalog';
import type { MediaAsset } from '@/src/lib/media-library/catalog';
import { resolveResearchCoverPhoto } from '@/src/lib/research-studio/coverPhoto';
import Link from 'next/link';
import { useAppSession } from '@/src/components/SessionProvider';
import { PitchHandoffLink, usePitchHandoffEnabled } from '@/src/components/pitch-shared/PitchHandoffLink';
import { ReportTocDrawer, ReportTopBar } from '@/src/components/research-studio/ReportChrome';
import { useImpersonation } from '@/src/contexts/ImpersonationContext';
import { withImpersonationHeaders } from '@/src/services/impersonationHeaders';
import { parseUserRole } from '@/src/types/auth';
import { PublishedQuarter } from './components/PublishedQuarter';
import { canReadQuarterlyResearch, isResearchEdition, isResearchEditionId, LATEST_RESEARCH_EDITION, researchEditions, type ResearchEdition, type ResearchEditionId } from '@/src/config/quarterlyResearch';
import { formatVacancyChange } from '@/src/lib/quarterly-research/formatVacancyChange';
import type { QuarterlyFlagshipPayload } from '@/src/lib/quarterly-research/flagshipTypes';
import {
  trackReportDisplayed,
  trackReportInteraction,
  type ReportDocumentDescriptor,
} from '@/src/lib/research-studio/contract';
import { useActiveReportScene } from '@/src/lib/research-studio/useActiveReportScene';
import { describeResearchView, historyModes, quadrantAreas, quarterlyReadingHref, researchView, sectionNames } from '@/src/lib/quarterly-research/readingView';
import { ResearchReadingScope, useReadingParam, useReadingSearch } from '../useReadingParam';
import { HistoryDualChart } from './components/HistoryDualChart';
import { SpatialSubmarketWorkspace, type SpatialMetricKey } from './components/SpatialSubmarketWorkspace';
import { RentVacancyMatrix } from './components/RentVacancyMatrix';
import { DemandSupplyProjectsSection } from './components/DemandSupplyProjectsSection';
import { useDocumentTitle } from '@/src/hooks/useDocumentTitle';
import { formatEditionLabel } from '@/src/lib/pageTitle';
import styles from './flagship.module.css';

const flagshipSections = Object.keys(sectionNames).filter(id => id.startsWith('scene-'));
const acceptedCharts = ['supply','rent-vacancy','regional','industry','forecast','projects'];
const spatialMetrics = ['vacancy','rent','stock'];
const SCENE_ANCHORS = [
  { id: 'scene-overview', shortLabel: '核心概览', fullLabel: '01 核心概览与本季结论' },
  { id: 'scene-history', shortLabel: '供需变化', fullLabel: '02 市场历史变化' },
  { id: 'scene-spatial', shortLabel: '分区格局', fullLabel: '03 8 大甲级子市场格局与底表' },
  { id: 'scene-matrix', shortLabel: '二维矩阵', fullLabel: '04 租金与空置率矩阵及双区对比' },
  { id: 'scene-outlook', shortLabel: '需求供应', fullLabel: '05 需求结构、未来供应与重点项目' },
] as const;

const ACCESS_CHANGED = '访问状态已变化，请重新登录或重试。';
const TEMP_UNAVAILABLE = '报告暂时无法加载，请重试。';

type Report = QuarterlyFlagshipPayload<ResearchEditionId>;

function isStaticReport(payload: Report): payload is QuarterlyFlagshipPayload {
  return isResearchEdition(payload.edition);
}

function buildDescriptor(payload: Report): ReportDocumentDescriptor {
  return {
    id: payload.edition,
    edition: payload.edition,
    kind: 'quarterly-market',
    moduleName: 'quarterly-research',
    readingEntry: 'quarterly_research',
    title: payload.title,
    shortTitle: payload.shortTitle,
    accessScope: isStaticReport(payload) ? 'admin-only' : 'authenticated',
    scenes: SCENE_ANCHORS,
    provenance: {
      status: 'reported',
      scopeStatement: payload.scope,
      sourceLabel: payload.sourceLabel,
      limitations: payload.limitations,
    },
    evidenceDigest: payload.evidence.digest,
  };
}

type FlagshipOptions = {
  embedded?: boolean;
  visible?: boolean;
  edition?: ResearchEdition;
  mediaAssets?: readonly MediaAsset[];
  scrollRoot?: RefObject<HTMLDivElement | null>;
  onReadingHrefChange?: (href: string) => void;
  onAccessRevoked?: () => void;
};

export function QuarterlyResearchFlagship(options: FlagshipOptions = {}) {
  const origin = useWorkspaceOrigin();
  const { session, status } = useAppSession();
  const { isImpersonating, targetUserId } = useImpersonation();
  const outerSearch = useReadingSearch();
  const embedded = options.embedded || new URLSearchParams(outerSearch).get('embed') === '1';

  const params = new URLSearchParams(outerSearch);
  const requested = params.get('edition') || '';
  const dynamicEdition = !options.edition && isResearchEditionId(requested)
    && !isResearchEdition(requested) && requested.includes('Q') ? requested : undefined;
  const preview = Boolean(dynamicEdition && params.get('preview') === '1');
  const allowed =
    status === 'authenticated'
    && (dynamicEdition && !preview ? Boolean(parseUserRole(session?.role)) : canReadQuarterlyResearch(session?.role, isImpersonating))
    && !session?.user.app_metadata?.must_change_password;
  const token = allowed ? session?.session.access_token : undefined;
  const owner = allowed ? session?.user.id : undefined;
  if (!allowed || !token || !owner) {
    const Content = options.scrollRoot ? 'div' : 'main';
    const Heading = options.scrollRoot ? 'h3' : 'h1';
    return (
      <Content className={styles.statusPage}>
        <Heading>北京写字楼季度研究</Heading>
        <p>{status === 'loading' ? '正在确认登录状态…' : '此报告仅限管理员访问。'}</p>
        {!embedded && <div className={styles.statusActions}>
          <Link href={status === 'unauthenticated' ? '/login' : origin.href} className={styles.statusLink}>
            {status === 'unauthenticated' ? '前往登录' : origin.label}
          </Link>
        </div>}
      </Content>
    );
  }

  const readerKey = JSON.stringify([owner, session?.role, targetUserId, isImpersonating, dynamicEdition, preview]);
  const reader = <FlagshipReader key={readerKey} {...options} dynamicEdition={dynamicEdition} preview={preview} owner={owner} token={token} embedded={embedded} />;
  return embedded ? (
    <ResearchReadingScope key={owner} initialSearch={options.embedded ? '' : outerSearch}>{reader}</ResearchReadingScope>
  ) : reader;
}

function FlagshipReader({
  owner, token, dynamicEdition, preview, embedded, visible = true, edition: controlledEdition, mediaAssets, scrollRoot, onReadingHrefChange, onAccessRevoked,
}: FlagshipOptions & { owner: string; token: string; dynamicEdition?: ResearchEditionId; preview: boolean }) {
  const Content = scrollRoot ? 'div' : 'main';
  const Heading = scrollRoot ? 'h3' : 'h1';
  const origin = useWorkspaceOrigin();
  const pitchEnabled = usePitchHandoffEnabled();
  const tokenRef = useRef(token);
  useLayoutEffect(() => { tokenRef.current = token; }, [token]);

  const [urlEdition, setEdition] = useReadingParam<ResearchEdition>('edition', LATEST_RESEARCH_EDITION, researchEditions);
  const edition = dynamicEdition ?? controlledEdition ?? urlEdition;
  const formattedEdition = formatEditionLabel(edition);
  useDocumentTitle(formattedEdition ? [`${formattedEdition} 季度研究`] : ['北京写字楼季度研究'], { enabled: !embedded });
  const legacyHref = `/quarterly-research?edition=${edition}`;
  const compareHref = `/quarterly-research/compare?edition=${edition}`;
  const [attempt, setAttempt] = useState(0);
  const [loaded, setLoaded] = useState<{
    owner: string;
    edition: ResearchEditionId;
    payload: Report;
  } | null>(null);
  const [loadingEdition, setLoadingEdition] = useState(false);
  const [failure, setFailure] = useState<{ key: string; message: string } | null>(null);

  // Shared single research selection state across all 5 scenes
  const [selectedArea, setSelectedArea] = useReadingParam<string>('area','CBD',quadrantAreas);
  const [compareArea, setCompareArea] = useReadingParam<string>('peer','全市',quadrantAreas);
  const [activeMetric, setActiveMetric] = useReadingParam<SpatialMetricKey>('metric','vacancy',spatialMetrics);
  const [comparePrevious, setComparePrevious] = useReadingParam<boolean>('prior', false);
  const [activeScene, setActiveScene] = useReadingParam<string>('section','scene-overview',flagshipSections);
  const [drawerOpen, setDrawerOpen] = useState(false);

  const requestKey = `${owner}:${edition}:${attempt}`;
  const error = failure?.key === requestKey ? failure.message : '';
  const payload = loaded && loaded.owner === owner && loaded.edition === edition ? loaded.payload : null;
  const catalog = useMediaCatalog(visible && !mediaAssets && !dynamicEdition);
  const assets = mediaAssets ?? catalog;
  const cover = resolveResearchCoverPhoto({
    coverImage: '/occupier-insights/office-cover.webp', coverImageAlt: '北京办公建筑',
    title: '北京写字楼市场', category: 'quarterly', period: edition, stockCover: true,
  }, undefined, assets);
  const [, setAppendixOpen] = useReadingParam<boolean>('appendix', false);
  const search = useReadingSearch();
  const [chart, setChart] = useReadingParam<string | null>('chart',null,acceptedCharts);
  const [, setHistoryMode] = useReadingParam<string>('mode', 'reported', historyModes);
  function selectChart(target: EventTarget | null) {
    if (!(target instanceof Element)) return;
    const panel = target.closest<HTMLElement>('[data-report-chart]');
    const section = target.closest('section[id]');
    if (!section) return;
    setActiveScene(target.closest('#scene-appendix, [data-report-appendix]') ? 'scene-appendix' : section.id);
    const mode = section.getAttribute('data-history-mode');
    if (mode && panel) setHistoryMode(mode);
    setChart(panel?.dataset.reportChart ?? null);
  }
  const citation = useMemo(() => researchView('flagship', search), [search]);
  const readingHref = quarterlyReadingHref(edition, citation);
  useLayoutEffect(() => { onReadingHrefChange?.(readingHref); }, [readingHref, onReadingHrefChange]);

  useEffect(() => {
    if (scrollRoot) return;
    const beforePrint = () => {
      const main = document.querySelector<HTMLElement>('main[data-print-section]');
      const section = document.getElementById(activeScene);
      const selected = chart && section?.querySelector(`[data-report-chart="${chart}"]`);
      main?.toggleAttribute('data-print-chart', Boolean(selected));
      main?.querySelectorAll<HTMLElement>('[data-report-chart]').forEach(node => {
        node.toggleAttribute('data-hide-print', Boolean(selected && node !== selected));
      });
    };
    window.addEventListener('beforeprint',beforePrint);
    return () => window.removeEventListener('beforeprint',beforePrint);
  }, [activeScene, chart, scrollRoot]);
  const [offline, setOffline] = useState(false);
  useLayoutEffect(() => {
    if (!payload || scrollRoot) return;
    const restore = () => {
      const id = new URLSearchParams(window.location.search).get('section');
      if (id && flagshipSections.includes(id)) {
        const section = document.getElementById(id);
        const selected = researchView('flagship',window.location.search).filters.chart;
        (selected && section?.querySelector('[data-report-chart="'+selected+'"]') || section)?.scrollIntoView?.({block:'start'});
      }
    };
    restore();
    window.addEventListener('popstate', restore);
    return () => window.removeEventListener('popstate', restore);
  }, [payload, scrollRoot]);
  useActiveReportScene(flagshipSections, setActiveScene, visible && Boolean(payload), scrollRoot);
  const shouldLoad = visible || Boolean(payload);

  useEffect(() => {
    if (!shouldLoad) return;
    const controller = new AbortController();
    let stopped = false;
    const endpoint = `/api/quarterly-research/v2?edition=${edition}${preview ? '&preview=1' : ''}`;

    const clearProtected = () => {
      stopped = true;
      controller.abort();
      setLoaded(null);
      setLoadingEdition(false);
    };

    const revokeAccess = () => {
      clearProtected();
      setFailure({ key: requestKey, message: dynamicEdition ? '本期季报已下架或无权访问。' : ACCESS_CHANGED });
      onAccessRevoked?.();
    };

    async function request(method?: 'HEAD') {
      const usedToken = tokenRef.current;
      const send = (accessToken?: string) => fetch(endpoint, { ...(method ? {method} : {}),
        headers: withImpersonationHeaders({Authorization: `Bearer ${accessToken}`}), signal: controller.signal, cache: 'no-store' });
      const response = await send(usedToken);
      if (!stopped && [401,403].includes(response.status) && tokenRef.current !== usedToken) return send(tokenRef.current);
      return response;
    }
    async function load() {
      setLoadingEdition(true);
      try {
        const response = await request();
        if (stopped) return;
        if ([401, 403, 404].includes(response.status)) {
          revokeAccess();
          return;
        }
        if (!response.ok) throw new Error(TEMP_UNAVAILABLE);
        const data = (await response.json()) as { payload?: Report };
        if (stopped) return;
        if (!data.payload || data.payload.edition !== edition || (dynamicEdition && !data.payload.publication)) throw new Error(TEMP_UNAVAILABLE);
        const nextPayload = data.payload;
        setLoaded({ owner, edition, payload: nextPayload });
        setFailure(null);
        setOffline(false);
        if (dynamicEdition) return;
        setSelectedArea(prev => (nextPayload.coreAreas.includes(prev) ? prev : nextPayload.defaultRegions[0]));
        setCompareArea(prev =>
          prev === '全市' || nextPayload.coreAreas.includes(prev) ? prev : '全市',
        );
      } catch {
        if (!stopped) setFailure({ key: requestKey, message: TEMP_UNAVAILABLE });
      } finally {
        if (!stopped) setLoadingEdition(false);
      }
    }

    async function revalidate() {
      if (stopped || document.visibilityState === 'hidden') return;
      try {
        const response = await request('HEAD');
        if (stopped) return;
        if ([401, 403, 404].includes(response.status)) {
          revokeAccess();
        } else setOffline(!response.ok);
      } catch {
        if (!stopped) setOffline(true);
      }
    }

    void load();
    const interval = window.setInterval(() => {
      void revalidate();
    }, 60_000);
    const onVisible = () => {
      if (document.visibilityState === 'visible') void revalidate();
    };
    const onPageHide = () => clearProtected();
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) setAttempt(v => v + 1);
    };

    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('online', onVisible);
    window.addEventListener('pagehide', onPageHide);
    window.addEventListener('pageshow', onPageShow);

    return () => {
      stopped = true;
      controller.abort();
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('online', onVisible);
      window.removeEventListener('pagehide', onPageHide);
      window.removeEventListener('pageshow', onPageShow);
    };
  }, [owner, edition, dynamicEdition, preview, attempt, requestKey, setSelectedArea, setCompareArea, shouldLoad, onAccessRevoked]);

  const descriptor = useMemo(() => (payload ? buildDescriptor(payload) : null), [payload]);
  const loggedEditions = useRef(new Set<string>());
  useEffect(() => {
    if (!visible || !descriptor || loggedEditions.current.has(descriptor.edition)) return;
    loggedEditions.current.add(descriptor.edition);
    trackReportDisplayed(descriptor, true, 'v2_flagship');
  }, [descriptor, visible]);

  const trackControl = useCallback(
    (section: string, control: string) => {
      if (!descriptor) return;
      trackReportInteraction(descriptor, true, section, control, 'v2_flagship');
    },
    [descriptor],
  );

  const jumpToScene = (id: string) => {
    setChart(null);
    if (id === 'scene-appendix') setAppendixOpen(true);
    setActiveScene(id);
    setDrawerOpen(false); // Always auto-close drawer immediately after navigation
    trackControl(id, 'anchor_jump');
    const el = document.getElementById(id);
    if (el && typeof el.scrollIntoView === 'function') {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  const handleSelectArea = (area: string) => {
    setSelectedArea(area);
    if (compareArea === area) {
      setCompareArea('全市');
    }
  };

  if (!payload) {
    return (
      <Content className={embedded ? `${styles.statusPage} ${styles.embedded}` : styles.statusPage}>
        <Heading>北京写字楼季度研究</Heading>
        {!embedded && !dynamicEdition && <div className={styles.segmented} role="group" aria-label="季度版本切换">{researchEditions.map(value =>
          <button key={value} className={styles.segmentBtn} aria-pressed={value === edition} onClick={() => setEdition(value)}>{value.replace('Q',' Q')}</button>)}</div>}
        <p role="status">{error || '正在载入季度报告…'}</p>
        <div className={styles.statusActions}>
          {error && (
            <button type="button" className={styles.statusButton} onClick={() => setAttempt(v => v + 1)}>
              重新加载
            </button>
          )}
          {!embedded && <>
            {dynamicEdition && <Link href="/research" className={styles.statusLink}>研究报告中心</Link>}
            {!dynamicEdition && error !== ACCESS_CHANGED && <Link href={legacyHref} className={styles.statusLink}>老版本</Link>}
            <Link href={origin.href} className={styles.statusLink}>{origin.label}</Link>
          </>}
        </div>
      </Content>
    );
  }

  if (!isStaticReport(payload)) {
    return <PublishedQuarter payload={payload} preview={preview} offline={offline} />;
  }

  return (
    <div className={embedded ? `${styles.page} ${styles.embedded}` : styles.page}>
      {offline && <p className={styles.connection} role="status">连接暂时中断，当前报告可继续阅读。</p>}
      {!embedded && <ReportTopBar
        title="北京写字楼研究"
        homeHref={origin.href}
        homeLabel={origin.label}
        statusBadge={loadingEdition ? <span className={styles.updatingBadge}>切换中…</span> : undefined}
        scenes={SCENE_ANCHORS}
        activeScene={activeScene}
        onJumpScene={jumpToScene}
        drawerOpen={drawerOpen}
        onOpenDrawer={() => setDrawerOpen(true)}
        actions={
          <>
            <div className={styles.segmented} role="group" aria-label="季度版本切换">
              {researchEditions.map(ed => (
                <button
                  key={ed}
                  type="button"
                  aria-pressed={edition === ed}
                  className={`${styles.segmentBtn} ${edition === ed ? styles.segmentBtnActive : ''}`}
                  onClick={() => {
                    if (edition !== ed) {
                      setEdition(ed);
                      trackControl('edition', `switch_${ed}`);
                    }
                  }}
                >
                  {ed.replace('Q', ' Q')}
                </button>
              ))}
            </div>

            <nav className={styles.versionActions} aria-label="报告版本">
              <Link href={legacyHref} className={styles.subtleLink}>老版本</Link>
              <Link href={compareHref} className={styles.subtleLink}>新老对照</Link>
            </nav>

            {pitchEnabled && (
              <span className={styles.desktopOnly}>
                <PitchHandoffLink
                  source={{ kind: 'quarterly-research', edition: payload.edition, view: citation }}
                  className={styles.subtleLink}
                  label="引用当前图表到 Pitch"
                />
              </span>
            )}

            <button type="button" className={`${styles.subtleLink} ${styles.desktopOnly}`} onClick={() => window.print()}>打印当前视图</button>
          </>
        }
      />}

      {!embedded && <ReportTocDrawer
        open={drawerOpen}
        title={`报告目录 · ${payload.shortTitle}`}
        scenes={SCENE_ANCHORS}
        extraItems={[{ id: 'scene-appendix', label: '附录：宏观经济与口径说明' }]}
        onJumpScene={jumpToScene}
        onClose={() => setDrawerOpen(false)}
        footerLinks={
          <>
            {pitchEnabled && (
              <PitchHandoffLink
                source={{ kind: 'quarterly-research', edition: payload.edition, view: citation }}
                className={styles.subtleLink}
                label="引用当前图表到 Pitch"
              />
            )}
            <button type="button" className={styles.subtleLink} onClick={() => { setDrawerOpen(false); window.print(); }}>打印当前视图</button>
            <Link href="/research/submarkets" className={styles.subtleLink}>16 区市场图鉴</Link>
            <Link href="/research" className={styles.subtleLink}>
              返回研究报告中心
            </Link>
            <Link href={legacyHref} className={styles.subtleLink}>
              查看 {edition.replace('Q', ' Q')} 老版本
            </Link>
            <Link href={compareHref} className={styles.subtleLink}>新老版本对照</Link>
            <Link href={origin.href} className={styles.subtleLink}>
              {origin.label}
            </Link>
          </>
        }
      />}

      <Content className={styles.main} data-print-section={activeScene} onPointerDownCapture={event=>selectChart(event.target)} onFocusCapture={event=>selectChart(event.target)}>
        <div className={styles.printHeading}>{payload.shortTitle} · {sectionNames[activeScene]}<br />来源：{payload.sourceLabel} · {payload.scope}<br />{describeResearchView(citation)}</div>
        {/* Editorial Magazine Cover + Key Figures Shelf */}
        <section id="scene-overview" className={styles.section}>
          <div className={styles.heroCover}>
            <div className={styles.heroCopyCol}>
              <div>
                <div className={styles.heroMetaRow}>
                  <span className={styles.heroEditionTag}>{payload.shortTitle} · 季度研究</span>
                  <span>{payload.scope}</span>
                </div>
                <Heading className={styles.heroTitle} aria-label={payload.headline}>
                  {payload.headline.split(/(?<=，)/).map((clause, index) => <span key={index}>{clause}</span>)}
                </Heading>
                <p className={styles.heroSubtitle}>{payload.intro}</p>
              </div>

              <div className={styles.heroControls}>
                {payload.priorDisclosed.length > 0 && (
                  <button
                    type="button"
                    aria-pressed={comparePrevious}
                    className={`${styles.toggleButton} ${comparePrevious ? styles.toggleButtonActive : ''}`}
                    onClick={() => {
                      setComparePrevious(prev => !prev);
                      trackControl('scene-overview', 'toggle_compare_prior');
                    }}
                  >
                    {comparePrevious ? `已叠加 ${payload.previousShortTitle} 对照` : `对比 ${payload.previousShortTitle}`}
                  </button>
                )}
                {pitchEnabled && (
                  <span className={embedded ? undefined : styles.mobileOnly}>
                    <PitchHandoffLink
                      source={{ kind: 'quarterly-research', edition: payload.edition, view: citation }}
                      className={styles.toggleButton}
                      label="引用当前图表到 Pitch"
                    />
                  </span>
                )}
              </div>
            </div>

            <div className={styles.heroPhotoCol}>
              <MediaLibraryImage
                src={cover.src}
                fallbackSrc={cover.fallbackSrc ?? cover.src}
                loading="eager"
                alt={cover.alt}
                width={1200}
                height={800}
                unoptimized
                className={styles.heroPhoto}
              />
            </div>
          </div>

          <div className={styles.kpiShelf} aria-label="全市甲级写字楼核心指标">
            <div className={styles.kpiCard}>
              <span className={styles.kpiLabel}>净有效租金</span>
              <div className={styles.kpiValueRow}>
                <span className={styles.kpiValue}>{payload.citySummary.rentDisplay}</span>
                <span className={styles.kpiUnit}>元/㎡/月</span>
              </div>
              <span className={styles.kpiDelta}>
                环比 {payload.citySummary.rentQoqReported} · 同比 {payload.citySummary.rentYoyReported}
              </span>
              {comparePrevious && payload.citySummary.priorRentDisplay && (
                <span className={styles.kpiPrior}>
                  {payload.previousShortTitle}：{payload.citySummary.priorRentDisplay} 元/㎡/月
                </span>
              )}
            </div>

            <div className={styles.kpiCard}>
              <span className={styles.kpiLabel}>全市空置率</span>
              <div className={styles.kpiValueRow}>
                <span className={styles.kpiValue}>{payload.citySummary.vacancyDisplay}</span>
              </div>
              <span
                className={`${styles.kpiDelta} ${
                  payload.citySummary.vacancyQoqReported.startsWith('+')
                    ? styles.kpiDeltaPressure
                    : styles.kpiDeltaPositive
                }`}
              >
                <span className={styles.changePart}>环比 {formatVacancyChange(payload.citySummary.vacancyQoqReported)}</span>
                {' · '}
                <span className={styles.changePart}>同比 {formatVacancyChange(payload.citySummary.vacancyYoyReported)}</span>
              </span>
              {comparePrevious && payload.citySummary.priorVacancyDisplay && (
                <span className={styles.kpiPrior}>
                  {payload.previousShortTitle}：{payload.citySummary.priorVacancyDisplay}
                </span>
              )}
            </div>

            <div className={styles.kpiCard}>
              <span className={styles.kpiLabel}>本季新增供应</span>
              <div className={styles.kpiValueRow}>
                <span className={styles.kpiValue}>{payload.citySummary.supply ?? '—'}</span>
                <span className={styles.kpiUnit}>万㎡</span>
              </div>
              <span className={styles.kpiDelta}>
                {payload.citySummary.supply && payload.citySummary.supply > 40 ? '集中放量推高空置压力' : '新增供应节奏平稳'}
              </span>
            </div>

            <div className={styles.kpiCard}>
              <span className={styles.kpiLabel}>本季净吸纳量</span>
              <div className={styles.kpiValueRow}>
                <span className={styles.kpiValue}>{payload.citySummary.absorption ?? '—'}</span>
                <span className={styles.kpiUnit}>万㎡</span>
              </div>
              <span className={styles.kpiDelta}>
                {payload.citySummary.absorptionYtd !== null
                  ? `前三季度累计 ${payload.citySummary.absorptionYtd} 万㎡`
                  : `上季 ${payload.citySummary.absorptionPrevious ?? '—'} 万㎡`}
              </span>
            </div>

            <div className={styles.kpiCard}>
              <span className={styles.kpiLabel}>甲级写字楼总存量</span>
              <div className={styles.kpiValueRow}>
                <span className={styles.kpiValue}>{payload.citySummary.stockDisplay}</span>
                <span className={styles.kpiUnit}>万㎡</span>
              </div>
              <span className={styles.kpiDelta}>
                含超甲级 {payload.stock.premium ?? '—'} 万㎡
              </span>
            </div>
          </div>
        </section>

        <HistoryDualChart
          payload={payload}
          selectedArea={selectedArea}
          onSelectArea={handleSelectArea}
          onTrackControl={control => trackControl('scene-history', control)}
        />

        <SpatialSubmarketWorkspace
          mediaAssets={assets}
          payload={payload}
          selectedArea={selectedArea}
          activeMetric={activeMetric}
          comparePrevious={comparePrevious}
          onSelectArea={handleSelectArea}
          onMetricChange={setActiveMetric}
          onReset={() => {
            setSelectedArea('CBD');
            setActiveMetric('vacancy');
            setComparePrevious(false);
          }}
          onTrackControl={control => trackControl('scene-spatial', control)}
        />

        <RentVacancyMatrix
          payload={payload}
          selectedArea={selectedArea}
          compareArea={compareArea}
          onSelectArea={handleSelectArea}
          onCompareAreaChange={setCompareArea}
          onTrackControl={control => trackControl('scene-matrix', control)}
        />

        <DemandSupplyProjectsSection
          payload={payload}
          onTrackControl={control => trackControl('scene-outlook', control)}
        />
      </Content>
    </div>
  );
}
