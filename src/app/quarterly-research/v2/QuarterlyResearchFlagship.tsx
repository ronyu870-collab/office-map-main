'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { useAppSession } from '@/src/components/SessionProvider';
import { PitchHandoffLink, usePitchHandoffEnabled } from '@/src/components/pitch/PitchHandoffLink';
import { ReportTocDrawer, ReportTopBar } from '@/src/components/research-studio/ReportChrome';
import { useImpersonation } from '@/src/contexts/ImpersonationContext';
import { withImpersonationHeaders } from '@/src/services/impersonationHeaders';
import { canReadQuarterlyResearch, researchEditions, type ResearchEdition } from '@/src/config/quarterlyResearch';
import { formatVacancyChange } from '@/src/lib/quarterly-research/formatVacancyChange';
import type { QuarterlyFlagshipPayload } from '@/src/lib/quarterly-research/flagshipTypes';
import {
  trackReportDisplayed,
  trackReportInteraction,
  type ReportDocumentDescriptor,
} from '@/src/lib/research-studio/contract';
import { useActiveReportScene } from '@/src/lib/research-studio/useActiveReportScene';
import { HistoryDualChart } from './components/HistoryDualChart';
import { SpatialSubmarketWorkspace, type SpatialMetricKey } from './components/SpatialSubmarketWorkspace';
import { RentVacancyMatrix } from './components/RentVacancyMatrix';
import { DemandSupplyProjectsSection } from './components/DemandSupplyProjectsSection';
import styles from './flagship.module.css';

const SCENE_ANCHORS = [
  { id: 'scene-overview', shortLabel: '核心概览', fullLabel: '01 核心概览与本季结论' },
  { id: 'scene-history', shortLabel: '供需变化', fullLabel: '02 市场历史变化' },
  { id: 'scene-spatial', shortLabel: '分区格局', fullLabel: '03 8 大甲级子市场格局与底表' },
  { id: 'scene-matrix', shortLabel: '二维矩阵', fullLabel: '04 租金与空置率矩阵及双区对比' },
  { id: 'scene-outlook', shortLabel: '需求供应', fullLabel: '05 需求结构、未来供应与重点项目' },
] as const;

const ACCESS_CHANGED = '访问状态已变化，请重新登录或重试。';
const TEMP_UNAVAILABLE = '报告暂时无法加载，请重试。';

function buildDescriptor(payload: QuarterlyFlagshipPayload): ReportDocumentDescriptor {
  return {
    id: payload.edition,
    edition: payload.edition,
    kind: 'quarterly-market',
    moduleName: 'quarterly-research',
    readingEntry: 'quarterly_research',
    title: payload.title,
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
  const { session, status } = useAppSession();
  const { isImpersonating } = useImpersonation();
  const pitchEnabled = usePitchHandoffEnabled();

  const allowed =
    status === 'authenticated' &&
    canReadQuarterlyResearch(session?.role, isImpersonating) &&
    !session?.user.app_metadata?.must_change_password &&
    Boolean(session?.session.access_token);

  const token = allowed ? session?.session.access_token : undefined;
  const owner = allowed ? session?.user.id : undefined;

  const [edition, setEdition] = useState<ResearchEdition>(researchEditions[0]);
  const [attempt, setAttempt] = useState(0);
  const [loaded, setLoaded] = useState<{ owner: string; payload: QuarterlyFlagshipPayload } | null>(null);
  const [failure, setFailure] = useState<{ key: string; message: string } | null>(null);
  const [loadingEdition, setLoadingEdition] = useState(false);

  const [selectedArea, setSelectedArea] = useState<string>('CBD');
  const [compareArea, setCompareArea] = useState<string>('全市');
  const [spatialMetric, setSpatialMetric] = useState<SpatialMetricKey>('vacancy');
  const [compareQ2, setCompareQ2] = useState(false);
  const [activeScene, setActiveScene] = useState<string>('scene-overview');
  const [drawerOpen, setDrawerOpen] = useState(false);

  const requestKey = `${owner ?? ''}:${edition}:${attempt}`;
  const payload = allowed && loaded && loaded.owner === owner ? loaded.payload : null;
  const error = failure?.key === requestKey ? failure.message : '';

  const sceneIds = useMemo(() => SCENE_ANCHORS.map(item => item.id), []);
  useActiveReportScene(sceneIds, setActiveScene, Boolean(payload));

  const loggedEditionRef = useRef<string | null>(null);

  useEffect(() => {
    if (!allowed || !token || !owner) {
      return;
    }

    let stopped = false;
    const controller = new AbortController();
    const endpoint = `/api/quarterly-research/v2?edition=${edition}`;

    const clearProtected = () => {
      controller.abort();
      setLoaded(null);
      setLoadingEdition(false);
    };

    async function load() {
      setLoadingEdition(true);
      try {
        const res = await fetch(endpoint, {
          headers: withImpersonationHeaders({ Authorization: `Bearer ${token}` }),
          signal: controller.signal,
          cache: 'no-store',
        });
        if (stopped) return;
        if (res.status === 401 || res.status === 403) {
          clearProtected();
          setFailure({ key: requestKey, message: ACCESS_CHANGED });
          return;
        }
        if (!res.ok) throw new Error(TEMP_UNAVAILABLE);
        const data = (await res.json()) as { payload?: QuarterlyFlagshipPayload };
        if (stopped || !data.payload) return;
        setLoaded({ owner: owner!, payload: data.payload });
        setFailure(null);
        setLoadingEdition(false);

        const logKey = `${owner}:${data.payload.edition}`;
        if (loggedEditionRef.current !== logKey) {
          loggedEditionRef.current = logKey;
          trackReportDisplayed(buildDescriptor(data.payload), true, 'v2_flagship');
        }
      } catch {
        if (!stopped) {
          setLoadingEdition(false);
          setFailure({ key: requestKey, message: TEMP_UNAVAILABLE });
        }
      }
    }

    async function revalidate() {
      if (stopped || document.visibilityState === 'hidden') return;
      try {
        const res = await fetch(endpoint, {
          method: 'HEAD',
          headers: withImpersonationHeaders({ Authorization: `Bearer ${token}` }),
          signal: controller.signal,
          cache: 'no-store',
        });
        if (!stopped && (res.status === 401 || res.status === 403)) {
          clearProtected();
          setFailure({ key: requestKey, message: ACCESS_CHANGED });
        }
      } catch {
        // Ignore transient network drops during background revalidation.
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
    window.addEventListener('pagehide', onPageHide);
    window.addEventListener('pageshow', onPageShow);

    return () => {
      stopped = true;
      controller.abort();
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('pagehide', onPageHide);
      window.removeEventListener('pageshow', onPageShow);
    };
  }, [allowed, token, owner, edition, attempt, requestKey]);

  const descriptor = useMemo(() => (payload ? buildDescriptor(payload) : null), [payload]);

  const trackControl = useCallback(
    (section: string, control: string) => {
      if (!allowed || !descriptor) return;
      trackReportInteraction(descriptor, true, section, control, 'v2_flagship');
    },
    [allowed, descriptor],
  );

  const jumpToScene = (id: string) => {
    setActiveScene(id);
    setDrawerOpen(false);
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

  if (!allowed) {
    return (
      <main className={styles.statusPage}>
        <h1>北京写字楼市场季度研究</h1>
        <p>{status === 'loading' ? '正在确认登录状态…' : '此报告仅限管理员访问。'}</p>
        <div className={styles.statusActions}>
          <Link href={status === 'unauthenticated' ? '/login' : '/'} className={styles.statusLink}>
            {status === 'unauthenticated' ? '前往登录' : '返回首页'}
          </Link>
        </div>
      </main>
    );
  }

  if (!payload) {
    return (
      <main className={styles.statusPage}>
        <h1>北京写字楼市场季度研究</h1>
        <p role="status">{error || '正在载入季度研究数据…'}</p>
        <div className={styles.statusActions}>
          {error && (
            <button type="button" className={styles.statusButton} onClick={() => setAttempt(v => v + 1)}>
              重新加载
            </button>
          )}
          <Link href="/quarterly-research" className={styles.statusLink}>
            返回旧版报告
          </Link>
          <Link href="/" className={styles.statusLink}>
            返回首页
          </Link>
        </div>
      </main>
    );
  }

  return (
    <div className={styles.page}>
      <ReportTopBar
        title="北京写字楼研究"
        homeHref="/research"
        homeLabel="← 报告中心"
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
                  source={{ kind: 'quarterly-research', edition: payload.edition }}
                  className={styles.subtleLink}
                  label="加入 Pitch"
                />
              </span>
            )}

            <Link href="/research/submarkets" className={`${styles.subtleLink} ${styles.desktopOnly}`}>
              16区图鉴
            </Link>
            <Link href="/quarterly-research" className={`${styles.subtleLink} ${styles.desktopOnly}`}>
              旧版对照
            </Link>
          </>
        }
      />

      <ReportTocDrawer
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
                source={{ kind: 'quarterly-research', edition: payload.edition }}
                className={styles.subtleLink}
                label="将本期正式样本加入 Pitch"
              />
            )}
            <Link href="/research" className={styles.subtleLink}>
              返回研究报告中心
            </Link>
            <Link href="/quarterly-research" className={styles.subtleLink}>
              返回旧版研究报告
            </Link>
            <Link href="/" className={styles.subtleLink}>
              返回系统首页
            </Link>
          </>
        }
      />

      <main className={styles.main}>
        {/* Editorial Magazine Cover + Key Figures Shelf */}
        <section id="scene-overview" className={styles.section}>
          <div className={styles.heroCover}>
            <div className={styles.heroCopyCol}>
              <div>
                <div className={styles.heroMetaRow}>
                  <span className={styles.heroEditionTag}>{payload.shortTitle} · 季度研究</span>
                  <span>{payload.scope}</span>
                </div>
                <h1 className={styles.heroTitle} aria-label={payload.headline}>
                  {payload.headline.split(/(?<=，)/).map((clause, index) => <span key={index}>{clause}</span>)}
                </h1>
                <p className={styles.heroSubtitle}>{payload.intro}</p>
              </div>

              <div className={styles.heroControls}>
                {payload.priorDisclosed.length > 0 && (
                  <button
                    type="button"
                    aria-pressed={compareQ2}
                    className={`${styles.toggleButton} ${compareQ2 ? styles.toggleButtonActive : ''}`}
                    onClick={() => {
                      setCompareQ2(prev => !prev);
                      trackControl('scene-overview', 'toggle_compare_prior');
                    }}
                  >
                    {compareQ2 ? `已叠加 ${payload.previousShortTitle} 对照` : `对比 ${payload.previousShortTitle}`}
                  </button>
                )}
                {pitchEnabled && (
                  <span className={styles.mobileOnly}>
                    <PitchHandoffLink
                      source={{ kind: 'quarterly-research', edition: payload.edition }}
                      className={styles.toggleButton}
                      label="加入 Pitch"
                    />
                  </span>
                )}
              </div>
            </div>

            <div className={styles.heroPhotoCol}>
              <Image
                src="/occupier-insights/office-cover.webp"
                loading="eager"
                alt="北京核心商务区写字楼实景"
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
              {compareQ2 && payload.citySummary.priorRentDisplay && (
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
              {compareQ2 && payload.citySummary.priorVacancyDisplay && (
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
          payload={payload}
          selectedArea={selectedArea}
          activeMetric={spatialMetric}
          compareQ2={compareQ2}
          onSelectArea={handleSelectArea}
          onMetricChange={setSpatialMetric}
          onReset={() => {
            setSelectedArea('CBD');
            setSpatialMetric('vacancy');
            setCompareQ2(false);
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
      </main>
    </div>
  );
}
