'use client';

import { useWorkspaceOrigin } from '@/src/components/WorkspaceTrail';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useAppSession } from '@/src/components/SessionProvider';
import { PitchHandoffLink, usePitchHandoffEnabled } from '@/src/components/pitch/PitchHandoffLink';
import { ReportTocDrawer, ReportTopBar } from '@/src/components/research-studio/ReportChrome';
import { useImpersonation } from '@/src/contexts/ImpersonationContext';
import { withImpersonationHeaders } from '@/src/services/impersonationHeaders';
import {
  canReadQuarterlyResearch,
  researchEditions,
  type ResearchEdition,
} from '@/src/config/quarterlyResearch';
import {
  trackReportDisplayed,
  trackReportInteraction,
  type ReportDocumentDescriptor,
} from '@/src/lib/research-studio/contract';
import { useActiveReportScene } from '@/src/lib/research-studio/useActiveReportScene';
import type { QuarterlyFlagshipPayload } from '@/src/lib/quarterly-research/flagshipTypes';
import { describeResearchView, quadrantAreas, researchView, sectionNames } from '@/src/lib/quarterly-research/readingView';
import { useReadingParam, useReadingSearch } from '../useReadingParam';
import { HistoryDualChart } from './components/HistoryDualChart';
import { SpatialSubmarketWorkspace, type SpatialMetricKey } from './components/SpatialSubmarketWorkspace';
import { RentVacancyMatrix } from './components/RentVacancyMatrix';
import { DemandSupplyProjectsSection } from './components/DemandSupplyProjectsSection';
import styles from './flagship.module.css';

const flagshipSections = Object.keys(sectionNames).filter(id => id.startsWith('scene-'));
const acceptedCharts = ['supply','rent-vacancy','regional','industry','forecast','projects'];
const spatialMetrics = ['vacancy','rent','stock'];
const SCENE_ANCHORS = [
  { id: 'scene-overview', shortLabel: '01 概览', fullLabel: '01 开篇与核心摘要' },
  { id: 'scene-history', shortLabel: '02 历史走势', fullLabel: '02 市场历史变化（供需与租空）' },
  { id: 'scene-spatial', shortLabel: '03 分区与底表', fullLabel: '03 8 大甲级子市场与全量表' },
  { id: 'scene-matrix', shortLabel: '04 二维矩阵', fullLabel: '04 租金-空置率矩阵与双区对比' },
  { id: 'scene-outlook', shortLabel: '05 需求与供应', fullLabel: '05 需求、未来供应与重点项目' },
] as const;

function buildDescriptor(payload: QuarterlyFlagshipPayload): ReportDocumentDescriptor {
  return {
    id: payload.edition,
    edition: payload.edition,
    kind: 'quarterly-market',
    moduleName: 'quarterly-research',
    readingEntry: 'quarterly_research',
    title: '北京写字楼研究',
    shortTitle: payload.shortTitle,
    accessScope: 'admin-only',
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

export function QuarterlyResearchFlagship() {
  const origin = useWorkspaceOrigin();
  const { session, status } = useAppSession();
  const { isImpersonating } = useImpersonation();

  const allowed =
    status === 'authenticated'
    && canReadQuarterlyResearch(session?.role, isImpersonating)
    && !session?.user.app_metadata?.must_change_password;
  const token = allowed ? session?.session.access_token : undefined;
  const owner = (allowed && token ? session?.user.id : '') || '';
  if (!allowed || !token || !owner) {
    return (
      <main className={styles.statusPage}>
        <h1>北京写字楼季度研究</h1>
        <p>{status === 'loading' ? '正在确认登录状态…' : '此报告仅限管理员访问。'}</p>
        <div className={styles.statusActions}>
          <Link href={status === 'unauthenticated' ? '/login' : origin.href} className={styles.statusLink}>
            {status === 'unauthenticated' ? '前往登录' : origin.label}
          </Link>
        </div>
      </main>
    );
  }

  return <FlagshipReader key={owner} owner={owner} token={token} />;
}

function FlagshipReader({owner,token}:{owner:string;token:string}) {
  const origin=useWorkspaceOrigin();
  const pitchEnabled=usePitchHandoffEnabled();
  const tokenRef = useRef(token);
  useLayoutEffect(() => { tokenRef.current = token; }, [token]);

  const [edition, setEdition] = useReadingParam<ResearchEdition>('edition','2026Q3',researchEditions);
  const [attempt, setAttempt] = useState(0);
  const [loaded, setLoaded] = useState<{
    owner: string;
    edition: ResearchEdition;
    payload: QuarterlyFlagshipPayload;
  } | null>(null);
  const [loadingEdition, setLoadingEdition] = useState(false);
  const [failure, setFailure] = useState<{ key: string; message: string } | null>(null);

  // Shared single research selection state across all 5 scenes
  const [selectedArea, setSelectedArea] = useReadingParam<string>('area','CBD',quadrantAreas);
  const [compareArea, setCompareArea] = useReadingParam<string>('peer','全市',quadrantAreas);
  const [activeMetric, setActiveMetric] = useReadingParam<SpatialMetricKey>('metric','vacancy',spatialMetrics);
  const [compareQ2, setCompareQ2] = useReadingParam<boolean>('prior', false);
  const [activeScene, setActiveScene] = useReadingParam<string>('section','scene-overview',flagshipSections);
  const [drawerOpen, setDrawerOpen] = useState(false);

  const requestKey = `${owner}:${edition}:${attempt}`;
  const error = failure?.key === requestKey ? failure.message : '';
  const payload = loaded && loaded.owner === owner && loaded.edition === edition ? loaded.payload : null;
  const sceneIds = useMemo(() => SCENE_ANCHORS.map(s => s.id), []);
  const search = useReadingSearch();
  const [chart, setChart] = useReadingParam<string | null>('chart',null,acceptedCharts);
  function selectChart(target: EventTarget | null) {
    if (!(target instanceof Element)) return;
    const panel = target.closest<HTMLElement>('[data-report-chart]');
    const section = target.closest('section[id]');
    if (section) setActiveScene(section.id);
    setChart(panel?.dataset.reportChart ?? null);
  }
  const citation = researchView('flagship', search);
  useEffect(() => {
    const beforePrint = () => {
      const all = document.querySelectorAll<HTMLElement>('[data-report-chart]');
      all.forEach(node => {
        node.toggleAttribute('data-hide-print', Boolean(chart && node.closest('section')?.id === activeScene
          && document.getElementById(activeScene)?.querySelector('[data-report-chart="'+chart+'"]')
          && node.dataset.reportChart !== chart));
      });
    };
    window.addEventListener('beforeprint',beforePrint);
    return () => window.removeEventListener('beforeprint',beforePrint);
  }, [activeScene,chart]);
  const [offline, setOffline] = useState(false);
  useLayoutEffect(() => {
    if (!payload) return;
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
  }, [payload]);
  useActiveReportScene(sceneIds, setActiveScene, Boolean(payload));
  const lastLoggedRef = useRef<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    let stopped = false;
    const endpoint = `/api/quarterly-research/v2?edition=${edition}`;

    const clearProtected = () => {
      stopped = true;
      controller.abort();
      setLoaded(null);
      setLoadingEdition(false);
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
        if (!response.ok) {
          throw new Error(response.status === 403 ? '此报告仅限管理员访问。' : '报告暂时无法加载，请重试。');
        }
        const data = (await response.json()) as { payload?: QuarterlyFlagshipPayload };
        if (stopped) return;
        if (!data.payload || data.payload.edition !== edition) throw new Error('报告暂时无法加载，请重试。');
        const nextPayload = data.payload;
        setLoaded({ owner, edition, payload: nextPayload });
        setFailure(null);
        setOffline(false);
        setSelectedArea(prev => (nextPayload.coreAreas.includes(prev) ? prev : nextPayload.defaultRegions[0]));
        setCompareArea(prev =>
          prev === '全市' || nextPayload.coreAreas.includes(prev) ? prev : '全市',
        );

        const auditKey = `${owner}:${nextPayload.edition}`;
        if (lastLoggedRef.current !== auditKey) {
          lastLoggedRef.current = auditKey;
          trackReportDisplayed(buildDescriptor(nextPayload), true, 'v2_flagship');
        }
      } catch (cause) {
        if (!stopped) {
          setFailure({
            key: requestKey,
            message: cause instanceof Error ? cause.message : '加载失败，请重试。',
          });
        }
      } finally {
        if (!stopped) setLoadingEdition(false);
      }
    }

    async function revalidate() {
      if (stopped || document.visibilityState === 'hidden') return;
      try {
        const response = await request('HEAD');
        if (stopped) return;
        if ([401,403].includes(response.status)) {
          clearProtected();
          setFailure({ key: requestKey, message: '访问状态已变化，请重新登录或重试。' });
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
  }, [owner, edition, attempt, requestKey, setSelectedArea, setCompareArea]);

  const descriptor = useMemo(() => (payload ? buildDescriptor(payload) : null), [payload]);

  const trackControl = useCallback(
    (section: string, control: string) => {
      if (!descriptor) return;
      trackReportInteraction(descriptor, true, section, control, 'v2_flagship');
    },
    [descriptor],
  );

  const jumpToScene = (id: string) => {
    setChart(null);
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
      <main className={styles.statusPage}>
        <h1>北京写字楼季度研究</h1>
        <div className={styles.segmented} role="group" aria-label="季度版本切换">{researchEditions.map(value =>
          <button key={value} className={styles.segmentBtn} aria-pressed={value === edition} onClick={() => setEdition(value)}>{value.replace('Q',' Q')}</button>)}</div>
        <p role="status">{error || '正在载入季度报告…'}</p>
        <div className={styles.statusActions}>
          {error && (
            <button type="button" className={styles.statusButton} onClick={() => setAttempt(v => v + 1)}>
              重新加载
            </button>
          )}
          <Link href="/quarterly-research" className={styles.statusLink}>
            返回旧版报告
          </Link>
          <Link href={origin.href} className={styles.statusLink}>
            {origin.label}
          </Link>
        </div>
      </main>
    );
  }

  const supplyVal = payload.citySummary.supply ?? 0;
  const absorptionVal = Math.max(0, payload.citySummary.absorption ?? 0);
  const ratioTotal = supplyVal + absorptionVal || 1;
  const supplyPct = Math.round((supplyVal / ratioTotal) * 100);
  const absorptionPct = 100 - supplyPct;

  return (
    <div className={styles.page}>
      {offline && <p className={styles.connection} role="status">连接暂时中断，当前报告可继续阅读。</p>}
      <ReportTopBar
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
      />

      <ReportTocDrawer
        open={drawerOpen}
        title={`报告目录 · ${payload.shortTitle}`}
        scenes={SCENE_ANCHORS}
        extraItems={[{ id: 'scene-appendix', label: '附录：宏观经济、指标口径与证据核验' }]}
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
            <button type="button" className={styles.subtleLink} onClick={() => {setDrawerOpen(false); window.print();}}>打印当前视图</button>
            <Link href="/research/submarkets" className={styles.subtleLink}>16 区市场图鉴</Link>
            <Link href="/research" className={styles.subtleLink}>
              返回研究报告中心
            </Link>
            <Link href="/quarterly-research" className={styles.subtleLink}>
              返回旧版研究报告
            </Link>
            <Link href={origin.href} className={styles.subtleLink}>
              {origin.label}
            </Link>
          </>
        }
      />

      {/* Main natural document flow */}
      <main className={styles.main} data-print-section={activeScene} onPointerDownCapture={event=>selectChart(event.target)} onFocusCapture={event=>selectChart(event.target)}>
        <div className={styles.printHeading}>{payload.shortTitle} · {sectionNames[activeScene]}<br />来源：{payload.sourceLabel} · {payload.scope}<br />{describeResearchView(citation)}</div>
        {/* Scene 1: Minimalist Editorial Opening + Core KPI Strip */}
        <section id="scene-overview" className={styles.section}>
          <div className={styles.heroBlock}>
            <div className={styles.heroMetaRow}>
              <div className={styles.metaPills}>
                <span className={styles.editionTag}>{payload.shortTitle} · 正式披露</span>
                <span>{payload.scope}</span>
                <span>范围：全市 + 8 大甲级核心子市场</span>
                <span>来源：{payload.editorialSource || payload.sourceLabel}</span>
              </div>

              <div className={styles.toolbar}>
                <button
                  type="button"
                  className={`${styles.toggleButton} ${compareQ2 ? styles.toggleButtonActive : ''}`}
                  aria-pressed={compareQ2}
                  onClick={() => {
                    setCompareQ2(prev => !prev);
                    trackControl('overview', 'toggle_compare_prior');
                  }}
                >
                  {compareQ2 ? `已叠加 ${payload.previousShortTitle} 对照` : `对比 ${payload.previousShortTitle}`}
                </button>
                {pitchEnabled && (
                  <span className={styles.mobileOnly}>
                    <PitchHandoffLink
                      source={{ kind: 'quarterly-research', edition: payload.edition, view: citation }}
                      className={styles.subtleLink}
                      label="引用当前图表到 Pitch"
                    />
                  </span>
                )}
              </div>
            </div>

            <h1 className={styles.heroTitle}>{payload.headline}</h1>
            {payload.intro && <p className={styles.heroIntro}>{payload.intro}</p>}

            {/* 5 Core KPI Summary Strip */}
            <div className={styles.kpiStrip} aria-label="本季度核心指标摘要">
              <div className={styles.kpiCell}>
                <span className={styles.kpiLabel}>净有效租金</span>
                <div className={styles.kpiValueRow}>
                  <span className={styles.kpiValue}>{payload.citySummary.rentDisplay}</span>
                  <span className={styles.kpiUnit}>元/㎡/月</span>
                </div>
                <span className={styles.kpiDelta}>
                  环比 {payload.citySummary.rentQoqReported} · 同比 {payload.citySummary.rentYoyReported}
                </span>
                {compareQ2 && payload.citySummary.priorRentDisplay && (
                  <span className={styles.kpiPrior}>
                    {payload.previousShortTitle}：{payload.citySummary.priorRentDisplay} 元
                  </span>
                )}
              </div>

              <div className={styles.kpiCell}>
                <span className={styles.kpiLabel}>全市空置率</span>
                <div className={styles.kpiValueRow}>
                  <span className={styles.kpiValue}>{payload.citySummary.vacancyDisplay}</span>
                </div>
                <span
                  className={`${styles.kpiDelta} ${
                    payload.citySummary.vacancyQoqReported.startsWith('+')
                      ? styles.kpiDeltaWarm
                      : styles.kpiDeltaSage
                  }`}
                >
                  环比 {payload.citySummary.vacancyQoqReported} · 同比 {payload.citySummary.vacancyYoyReported}
                </span>
                {compareQ2 && payload.citySummary.priorVacancyDisplay && (
                  <span className={styles.kpiPrior}>
                    {payload.previousShortTitle}：{payload.citySummary.priorVacancyDisplay}
                  </span>
                )}
              </div>

              <div className={styles.kpiCell}>
                <span className={styles.kpiLabel}>本季新增供应</span>
                <div className={styles.kpiValueRow}>
                  <span className={styles.kpiValue}>{payload.citySummary.supply ?? '—'}</span>
                  <span className={styles.kpiUnit}>万㎡</span>
                </div>
                <span className={styles.kpiDelta}>集中放量推高空置压力</span>
              </div>

              <div className={styles.kpiCell}>
                <span className={styles.kpiLabel}>本季净吸纳量</span>
                <div className={styles.kpiValueRow}>
                  <span className={styles.kpiValue}>{payload.citySummary.absorption ?? '—'}</span>
                  <span className={styles.kpiUnit}>万㎡</span>
                </div>
                <span className={styles.kpiDelta}>
                  {payload.citySummary.absorptionYtd != null
                    ? `前三季度累计 ${payload.citySummary.absorptionYtd} 万㎡`
                    : `上季 ${payload.citySummary.absorptionPrevious ?? '—'} 万㎡`}
                </span>
              </div>

              <div className={styles.kpiCell}>
                <span className={styles.kpiLabel}>甲级写字楼总存量</span>
                <div className={styles.kpiValueRow}>
                  <span className={styles.kpiValue}>{payload.citySummary.stockDisplay}</span>
                  <span className={styles.kpiUnit}>万㎡</span>
                </div>
                <span className={styles.kpiDelta}>
                  {payload.stock.premium != null ? `含超甲级 ${payload.stock.premium} 万㎡` : '北京甲级核心样本'}
                </span>
                {compareQ2 && payload.citySummary.priorStock10kSqm !== null && (
                  <span className={styles.kpiPrior}>
                    {payload.previousShortTitle}：{payload.citySummary.priorStock10kSqm} 万㎡
                  </span>
                )}
              </div>
            </div>

            {/* Single-line Supply vs Absorption Proportion Bar */}
            <div className={styles.supplyRatioBar}>
              <div className={styles.supplyRatioHeader}>
                <span>
                  本季供需对照：新增供应 <strong>{payload.citySummary.supply ?? '—'} 万㎡</strong> vs 净吸纳量{' '}
                  <strong>{payload.citySummary.absorption ?? '—'} 万㎡</strong>
                </span>
                <span className={styles.sectionKicker}>
                  来源：{payload.citySummary.source || payload.sourceLabel} · 仅正式披露数据参与 Pitch 移交
                </span>
              </div>
              <div className={styles.supplyRatioTrack} aria-hidden="true">
                <div className={styles.supplyBarFill} style={{ width: `${supplyPct}%` }} />
                <div className={styles.absorptionBarFill} style={{ width: `${absorptionPct}%` }} />
              </div>
            </div>
          </div>
        </section>

        {/* Scene 2: Market History Dual Charts + 8 Submarket Small Multiples */}
        <HistoryDualChart
          payload={payload}
          selectedArea={selectedArea}
          onSelectArea={handleSelectArea}
          onTrackControl={control => trackControl('history', control)}
        />

        {/* Scene 3: 8-Submarket Spatial Distribution + Linked Ranking + Full Data Appendix */}
        <SpatialSubmarketWorkspace
          payload={payload}
          selectedArea={selectedArea}
          activeMetric={activeMetric}
          compareQ2={compareQ2}
          onSelectArea={handleSelectArea}
          onMetricChange={setActiveMetric}
          onReset={() => {
            setSelectedArea(payload.defaultRegions[0]);
            setCompareArea('全市');
            setActiveMetric('vacancy');
            trackControl('spatial', 'reset');
          }}
          onTrackControl={control => trackControl('spatial', control)}
        />

        {/* Scene 4: 2D Rent-Vacancy Scatter Matrix + Dual Submarket Comparison */}
        <RentVacancyMatrix
          payload={payload}
          selectedArea={selectedArea}
          compareArea={compareArea}
          onSelectArea={handleSelectArea}
          onCompareAreaChange={setCompareArea}
          onTrackControl={control => trackControl('matrix', control)}
        />

        {/* Scene 5: Demand Structure, Future Supply, Focus Projects, Conclusions & Macro Appendix */}
        <DemandSupplyProjectsSection
          payload={payload}
          onTrackControl={control => trackControl('outlook', control)}
        />
      </main>
    </div>
  );
}
