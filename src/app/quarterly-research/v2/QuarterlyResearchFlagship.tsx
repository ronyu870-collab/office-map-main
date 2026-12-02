'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useAppSession } from '@/src/components/SessionProvider';
import { PitchHandoffLink, usePitchHandoffEnabled } from '@/src/components/pitch/PitchHandoffLink';
import { useImpersonation } from '@/src/contexts/ImpersonationContext';
import { withImpersonationHeaders } from '@/src/services/impersonationHeaders';
import {
  canReadQuarterlyResearch,
  researchEditions,
  type ResearchEdition,
} from '@/src/config/quarterlyResearch';
import { observeBusinessReading } from '@/src/utils/businessReadingAudit';
import type { QuarterlyFlagshipPayload } from '@/src/lib/quarterly-research/flagshipTypes';
import { HistoryDualChart } from './components/HistoryDualChart';
import { SpatialSubmarketWorkspace, type SpatialMetricKey } from './components/SpatialSubmarketWorkspace';
import { RentVacancyMatrix } from './components/RentVacancyMatrix';
import { DemandSupplyProjectsSection } from './components/DemandSupplyProjectsSection';
import styles from './flagship.module.css';

const SCENE_ANCHORS = [
  { id: 'scene-overview', label: '01 概览', fullLabel: '01 开篇与核心摘要' },
  { id: 'scene-history', label: '02 历史走势', fullLabel: '02 市场历史变化（供需与租空）' },
  { id: 'scene-spatial', label: '03 分区与底表', fullLabel: '03 8 大甲级子市场与全量表' },
  { id: 'scene-matrix', label: '04 二维矩阵', fullLabel: '04 租金-空置率矩阵与双区对比' },
  { id: 'scene-outlook', label: '05 需求与供应', fullLabel: '05 需求、未来供应与重点项目' },
] as const;

export function QuarterlyResearchFlagship() {
  const { session, status } = useAppSession();
  const { isImpersonating } = useImpersonation();
  const pitchEnabled = usePitchHandoffEnabled();

  const allowed =
    status === 'authenticated'
    && canReadQuarterlyResearch(session?.role, isImpersonating)
    && !session?.user.app_metadata?.must_change_password;
  const token = allowed ? session?.session.access_token : undefined;
  const owner = `${session?.user.id || ''}:${token || ''}`;

  const [edition, setEdition] = useState<ResearchEdition>('2026Q3');
  const [attempt, setAttempt] = useState(0);
  const [loaded, setLoaded] = useState<{
    owner: string;
    edition: ResearchEdition;
    payload: QuarterlyFlagshipPayload;
  } | null>(null);
  const [loadingEdition, setLoadingEdition] = useState(false);
  const [failure, setFailure] = useState<{ key: string; message: string } | null>(null);

  // Shared single research selection state across all 5 scenes
  const [selectedArea, setSelectedArea] = useState<string>('CBD');
  const [compareArea, setCompareArea] = useState<string>('全市');
  const [activeMetric, setActiveMetric] = useState<SpatialMetricKey>('vacancy');
  const [compareQ2, setCompareQ2] = useState(false);
  const [activeScene, setActiveScene] = useState<string>('scene-overview');
  const [drawerOpen, setDrawerOpen] = useState(false);

  const requestKey = `${owner}:${edition}:${attempt}`;
  const error = failure?.key === requestKey ? failure.message : '';
  // Keep previous edition visible while smoothly transitioning to the newly requested edition
  const payload = allowed && loaded?.owner === owner ? loaded.payload : null;
  const lastLoggedRef = useRef<string | null>(null);

  useEffect(() => {
    if (!allowed || !token) return;

    const controller = new AbortController();
    let stopped = false;
    const headers = withImpersonationHeaders({ Authorization: `Bearer ${token}` });
    const endpoint = `/api/quarterly-research/v2?edition=${edition}`;

    const clearProtected = () => {
      stopped = true;
      controller.abort();
      setLoaded(null);
      setLoadingEdition(false);
    };

    async function load() {
      setLoadingEdition(true);
      try {
        const response = await fetch(endpoint, { headers, signal: controller.signal, cache: 'no-store' });
        if (!response.ok) {
          throw new Error(response.status === 403 ? '此报告仅限管理员访问。' : '报告暂时无法加载，请重试。');
        }
        const data = (await response.json()) as { payload?: QuarterlyFlagshipPayload };
        if (stopped || !data.payload) return;
        const nextPayload = data.payload;
        setLoaded({ owner, edition, payload: nextPayload });
        setFailure(null);
        setSelectedArea(prev => (nextPayload.coreAreas.includes(prev) ? prev : nextPayload.defaultRegions[0]));
        setCompareArea(prev =>
          prev === '全市' || nextPayload.coreAreas.includes(prev) ? prev : '全市',
        );

        const auditKey = `${owner}:${nextPayload.edition}`;
        if (lastLoggedRef.current !== auditKey) {
          lastLoggedRef.current = auditKey;
          observeBusinessReading(
            'VIEW_RESEARCH_REPORT',
            'quarterly-research',
            {
              target_table: 'research_reports',
              target_id: nextPayload.edition,
              edition: nextPayload.edition,
              variant: 'v2_flagship',
              observation: 'report_displayed',
            },
            'quarterly_research',
          );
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
        const response = await fetch(endpoint, {
          method: 'HEAD',
          headers,
          signal: controller.signal,
          cache: 'no-store',
        });
        if (!response.ok) {
          clearProtected();
          setFailure({ key: requestKey, message: '访问状态已变化，请重新登录或重试。' });
        }
      } catch {
        if (!stopped) {
          clearProtected();
          setFailure({ key: requestKey, message: '暂时无法验证访问权限，请重试。' });
        }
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

  const trackControl = useCallback(
    (section: string, control: string) => {
      if (!allowed || !payload) return;
      const safeSection = section.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64) || 'overview';
      const safeControl = control.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64) || 'action';
      observeBusinessReading(
        'VIEW_RESEARCH_SECTION',
        'quarterly-research',
        {
          target_table: 'research_reports',
          target_id: payload.edition,
          edition: payload.edition,
          section: safeSection,
          control: safeControl,
          variant: 'v2_flagship',
          observation: 'chapter_requested',
        },
        'quarterly_research',
      );
    },
    [allowed, payload],
  );

  const jumpToScene = (id: string) => {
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

  if (!allowed) {
    return (
      <main className={styles.statusPage}>
        <h1>季度研究（新版原型）</h1>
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
        <h1>季度研究（新版原型）</h1>
        <p role="status">{error || '正在载入结构化研究数据…'}</p>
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

  const supplyVal = payload.citySummary.supply ?? 0;
  const absorptionVal = Math.max(0, payload.citySummary.absorption ?? 0);
  const ratioTotal = supplyVal + absorptionVal || 1;
  const supplyPct = Math.round((supplyVal / ratioTotal) * 100);
  const absorptionPct = 100 - supplyPct;

  return (
    <div className={styles.page}>
      {/* Sticky unified light navigation bar */}
      <header className={styles.topBar}>
        <div className={styles.topBarInner}>
          <div className={styles.brandGroup}>
            <Link href="/" className={styles.homeLink}>
              ← 返回平台
            </Link>
            <span className={styles.topDivider} aria-hidden="true" />
            <span className={styles.topTitle}>北京写字楼研究</span>
            {loadingEdition && <span className={styles.updatingBadge}>切换中…</span>}
          </div>

          <nav className={styles.sceneNav} aria-label="章节快捷导航">
            {SCENE_ANCHORS.map(item => (
              <button
                key={item.id}
                type="button"
                className={`${styles.sceneAnchor} ${activeScene === item.id ? styles.sceneAnchorActive : ''}`}
                onClick={() => jumpToScene(item.id)}
              >
                {item.label}
              </button>
            ))}
          </nav>

          <div className={styles.topActions}>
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

            <Link href="/quarterly-research" className={`${styles.subtleLink} ${styles.desktopOnly}`}>
              返回旧版
            </Link>

            <button
              type="button"
              className={styles.drawerToggle}
              aria-expanded={drawerOpen}
              aria-label="打开报告目录"
              onClick={() => setDrawerOpen(true)}
            >
              目录
            </button>
          </div>
        </div>
      </header>

      {/* Auto-closing TOC drawer */}
      {drawerOpen && (
        <div
          className={styles.drawerBackdrop}
          role="dialog"
          aria-modal="true"
          aria-label="报告目录"
          onClick={e => {
            if (e.target === e.currentTarget) setDrawerOpen(false);
          }}
        >
          <div className={styles.drawerPanel}>
            <div className={styles.drawerHeader}>
              <h2 className={styles.drawerTitle}>报告目录 · {payload.shortTitle}</h2>
              <button
                type="button"
                className={styles.drawerClose}
                aria-label="关闭目录"
                onClick={() => setDrawerOpen(false)}
              >
                ✕
              </button>
            </div>

            <div className={styles.drawerList}>
              {SCENE_ANCHORS.map(item => (
                <button
                  key={item.id}
                  type="button"
                  className={styles.drawerItem}
                  onClick={() => jumpToScene(item.id)}
                >
                  {item.fullLabel}
                </button>
              ))}
              <button
                type="button"
                className={styles.drawerItem}
                onClick={() => jumpToScene('scene-appendix')}
              >
                附录：宏观经济、指标口径与证据核验
              </button>
            </div>

            <div className={styles.drawerMeta}>
              {pitchEnabled && (
                <PitchHandoffLink
                  source={{ kind: 'quarterly-research', edition: payload.edition }}
                  className={styles.subtleLink}
                  label="将本期正式样本加入 Pitch"
                />
              )}
              <Link href="/quarterly-research" className={styles.subtleLink}>
                返回旧版研究报告
              </Link>
              <Link href="/" className={styles.subtleLink}>
                返回系统首页
              </Link>
            </div>
          </div>
        </div>
      )}

      {/* Main natural document flow */}
      <main className={styles.main}>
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
                      source={{ kind: 'quarterly-research', edition: payload.edition }}
                      className={styles.subtleLink}
                      label="将本期正式样本加入 Pitch"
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
