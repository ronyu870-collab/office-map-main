'use client';

import { useWorkspaceOrigin } from '@/src/components/WorkspaceTrail';
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { CatalogImage } from '@/src/components/ui/MediaLibraryImage';
import Link from 'next/link';
import { useAppSession } from '@/src/components/SessionProvider';
import {
  ReportProvenanceAppendix,
  ReportTocDrawer,
  ReportTopBar,
} from '@/src/components/research-studio/ReportChrome';
import {
  trackReportDisplayed,
  trackReportInteraction,
  type ReportDocumentDescriptor,
} from '@/src/lib/research-studio/contract';
import { useActiveReportScene } from '@/src/lib/research-studio/useActiveReportScene';
import {
  costItems,
  futureCriteria,
  industryDrivers,
  surveySource,
  strategyPaths,
  surveyPlots,
  visits,
} from '../reportContent';
import styles from './editorial.module.css';

const bookmarkSections = new Map([
  ['report-top', 'oi-opening'], ['factors', 'oi-demand'], ['sample', 'oi-demand'],
  ['stages', 'oi-demand'], ['priorities', 'oi-demand'], ['industry', 'oi-location'],
  ['location', 'oi-location'], ['ecosystem', 'oi-location'], ['portfolio', 'oi-location'],
  ['checklist', 'oi-risk'], ['workplace', 'oi-risk'], ['sustainability', 'oi-risk'],
  ['readiness', 'oi-playbook'], ['advisors', 'oi-playbook'], ['evolution', 'oi-playbook'],
  ['options', 'oi-playbook'], ['cost', 'oi-risk'], ['visits', 'oi-playbook'],
  ['sources', 'scene-appendix'],
]);

const OCCUPIER_SCENES = [
  { id: 'oi-opening', shortLabel: '01 核心发现', fullLabel: '01 开篇判断：优化与整合成为主流' },
  { id: 'oi-demand', shortLabel: '02 需求重心', fullLabel: '02 为什么企业重心转向效率与整合？' },
  { id: 'oi-location', shortLabel: '03 选址因子', fullLabel: '03 真正决定选址的因素与生态布局' },
  { id: 'oi-risk', shortLabel: '04 成本与弹性', fullLabel: '04 租金、租约弹性与员工体验的平衡' },
  { id: 'oi-playbook', shortLabel: '05 决策清单', fullLabel: '05 北京看楼路径与可执行核验清单' },
] as const;

export const OCCUPIER_DESCRIPTOR: ReportDocumentDescriptor = {
  id: 'occupier-insights-2026-11',
  edition: '2026-11',
  kind: 'occupier-editorial',
  moduleName: 'occupier-insights',
  readingEntry: 'occupier_insights',
  title: '企业办公需求洞察',
  shortTitle: '企业选址洞察',
  accessScope: 'public-gated-links',
  scenes: OCCUPIER_SCENES,
  provenance: {
    status: 'survey_sample',
    scopeStatement: '受访企业租户调研样本与北京看楼实务应用',
    sampleBoundary: '原始比例来自一份中国内地企业租户调查的 11 项议题，仅反映受访企业样本分布，不代表北京全部企业，且不含个体层面的行业交叉统计。',
    sourceLabel: '独立中国内地企业租户调研（11 项议题 · 62 项统计观察）',
    limitations: [
      '全部调查比例保留原件转录精度，不与高力国际自有成交数据库混算。',
      '三大行业北京看楼核验建议属于基于调研结论的实务应用，不构成精确行业交叉占比。',
    ],
  },
};

const ALL_PLOT_LABELS: ReadonlyArray<{ key: keyof typeof surveyPlots; title: string }> = [
  { key: 'sectors', title: '01 受访企业行业分布' },
  { key: 'stages', title: '02 企业发展阶段' },
  { key: 'priorities', title: '03 核心增长优先事项' },
  { key: 'location', title: '04 影响办公选址的主要因素' },
  { key: 'clusters', title: '05 产业集群匹配程度' },
  { key: 'portfolio', title: '06 办公网络布局策略' },
  { key: 'lease', title: '07 主要租赁风险担忧' },
  { key: 'workplace', title: '08 工作场所对人才的影响' },
  { key: 'sustainability', title: '09 可持续发展核心驱动' },
  { key: 'readiness', title: '10 现有办公策略战略准备度' },
  { key: 'advisors', title: '11 商业地产顾问核心价值' },
];

const CHECKLIST_ITEMS = [
  ...visits.map(([title, desc], idx) => ({
    id: `visit-${idx}`,
    group: '现场看楼核验',
    title,
    desc,
  })),
  ...futureCriteria.map(([title, desc], idx) => ({
    id: `criteria-${idx}`,
    group: '选址评价标准',
    title,
    desc,
  })),
] as const;

function subscribeSelections(notify: () => void) {
  window.addEventListener('popstate', notify);
  window.addEventListener('occupier-selection', notify);
  return () => {
    window.removeEventListener('popstate', notify);
    window.removeEventListener('occupier-selection', notify);
  };
}

function setSelection(key: 'industry' | 'strategy' | 'check', value: string) {
  const url = new URL(window.location.href);
  if (value) url.searchParams.set(key, value);
  else url.searchParams.delete(key);
  window.history.replaceState(window.history.state, '', url);
  window.dispatchEvent(new Event('occupier-selection'));
}

function selectionIndex(value: string | null, count: number) {
  const index = Number(value);
  return Number.isInteger(index) && index >= 0 && index < count ? index : 0;
}

export function OccupierInsightsEditorial() {
  const origin = useWorkspaceOrigin();
  const { status, session } = useAppSession();
  const isAuthenticated = status === 'authenticated' && Boolean(session?.user?.id);

  const [activeScene, setActiveScene] = useState<string>('oi-opening');
  const sceneIds = useMemo(() => OCCUPIER_SCENES.map(s => s.id), []);
  useActiveReportScene(sceneIds, setActiveScene, true);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [showAllSectors, setShowAllSectors] = useState(false);
  const search = useSyncExternalStore(subscribeSelections, () => window.location.search, () => '');
  const query = new URLSearchParams(search);
  const selectedIndustryIdx = selectionIndex(query.get('industry'), industryDrivers.length);
  const selectedStrategyIdx = selectionIndex(query.get('strategy'), strategyPaths.length);
  const checkedIds = new Set(query.get('check')?.split(','));
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'manual'>('idle');
  const [appendixOpen, setAppendixOpen] = useState(false);
  const manualCopyRef = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (copyState === 'manual') manualCopyRef.current?.focus();
  }, [copyState]);

  useEffect(() => {
    function followBookmark() {
      const id = bookmarkSections.get(window.location.hash.slice(1));
      if (id) document.getElementById(id)?.scrollIntoView?.({ block: 'start' });
    }
    followBookmark();
    window.addEventListener('hashchange', followBookmark);
    return () => window.removeEventListener('hashchange', followBookmark);
  }, []);

  const loggedAuthRef = useRef<string | null>(null);
  useEffect(() => {
    if (!isAuthenticated || !session?.user?.id) return;
    if (loggedAuthRef.current === session.user.id) return;
    loggedAuthRef.current = session.user.id;
    trackReportDisplayed(OCCUPIER_DESCRIPTOR, true, 'v2_editorial');
  }, [isAuthenticated, session?.user?.id]);

  const track = (section: string, control: string) => {
    trackReportInteraction(OCCUPIER_DESCRIPTOR, isAuthenticated, section, control, 'v2_editorial');
  };

  const jumpToScene = (id: string) => {
    setActiveScene(id);
    setDrawerOpen(false);
    track(id, 'anchor_jump');
    const el = document.getElementById(id);
    if (el && typeof el.scrollIntoView === 'function') {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  const optimizeStage = surveyPlots.stages.find(([label]) => label === '优化阶段')?.[1] ?? 45.7;
  const consolidateStage = surveyPlots.stages.find(([label]) => label === '整合阶段')?.[1] ?? 25.9;
  const coreTwoStages = Number((optimizeStage + consolidateStage).toFixed(1));

  const clusterPositive = Number((surveyPlots.clusters[0][1] + surveyPlots.clusters[1][1]).toFixed(1));
  const distributedPortfolio = Number((surveyPlots.portfolio[0][1] + surveyPlots.portfolio[1][1]).toFixed(1));
  const workplacePositive = Number((surveyPlots.workplace[0][1] + surveyPlots.workplace[1][1]).toFixed(1));
  const readinessPositive = Number((surveyPlots.readiness[0][1] + surveyPlots.readiness[1][1]).toFixed(1));

  const visibleSectors = showAllSectors ? surveyPlots.sectors : surveyPlots.sectors.slice(0, 4);
  const activeIndustry = industryDrivers[selectedIndustryIdx] ?? industryDrivers[0];
  const activeStrategy = strategyPaths[selectedStrategyIdx] ?? strategyPaths[0];

  const primaryLocationFactors = surveyPlots.location.filter(([, pct]) => pct >= 50);
  const secondaryLocationFactors = surveyPlots.location.filter(([, pct]) => pct < 50);

  const completedCount = CHECKLIST_ITEMS.filter(item => checkedIds.has(item.id)).length;

  const toggleCheck = (id: string) => {
    setCopyState('idle');
    const selected = CHECKLIST_ITEMS.filter(item => item.id === id ? !checkedIds.has(id) : checkedIds.has(item.id));
    setSelection('check', selected.map(item => item.id).join(','));
    track('oi-playbook', `check_${id}`);
  };

  const checklistText = [
    `# 北京企业选址与看楼核验清单（策略路径：${activeStrategy.name}）`,
    `- 适用情景：${activeStrategy.suitable}`,
    `- 重点核查条款：${activeStrategy.check}`,
    '',
    ...CHECKLIST_ITEMS.map(
      item => `- [${checkedIds.has(item.id) ? 'x' : ' '}] **${item.title}**（${item.group}）：${item.desc}`,
    ),
    '',
    `> 口径说明：${OCCUPIER_DESCRIPTOR.provenance.sampleBoundary}`,
  ].join('\n');

  const copyChecklist = async () => {
    if (!navigator.clipboard?.writeText) {
      setCopyState('manual');
      return;
    }
    try {
      await navigator.clipboard.writeText(checklistText);
      setCopyState('copied');
      track('oi-playbook', 'copy_checklist');
    } catch {
      setCopyState('manual');
    }
  };

  return (
    <div className={styles.page}>
      <ReportTopBar
        title="企业办公需求洞察"
        homeHref={isAuthenticated ? origin.href : undefined}
        homeLabel={origin.label}
        scenes={OCCUPIER_SCENES}
        activeScene={activeScene}
        onJumpScene={jumpToScene}
        drawerOpen={drawerOpen}
        onOpenDrawer={() => setDrawerOpen(true)}
      />

      <ReportTocDrawer
        open={drawerOpen}
        title="企业办公需求洞察 · 目录"
        scenes={OCCUPIER_SCENES}
        extraItems={[{ id: 'scene-appendix', label: '附录：调研样本口径与 62 项全量数据' }]}
        onJumpScene={jumpToScene}
        onClose={() => setDrawerOpen(false)}
        footerLinks={
          <>
            {isAuthenticated && (
              <>
                <Link href="/research" className={styles.subtleLink} style={{ padding: 0 }}>
                  前往研究报告中心
                </Link>
                <Link href={origin.mapHref} className={styles.subtleLink} style={{ padding: 0 }}>
                  打开北京办公楼市场地图
                </Link>
                <Link href={origin.href} className={styles.subtleLink} style={{ padding: 0 }}>
                  {origin.label}
                </Link>
              </>
            )}
          </>
        }
      />

      <main className={styles.main}>
        {/* 01 Magazine Opening */}
        <section id="oi-opening" className={styles.section}>
          <div className={styles.masthead}>
            <div className={styles.mastheadCopy}>
              <p className={styles.coverDate}>企业租户调查 · 2026 年 11 月</p>
              <h1 className={styles.heroTitle} aria-label="优化与整合，比单纯扩张更常见。">
                <span>优化与整合，</span><span>比单纯扩张更常见。</span>
              </h1>
              <div className={styles.coverFinding}>
                <strong>{coreTwoStages}%</strong>
                <p>受访企业处于优化或整合阶段。<br />其中优化占 {optimizeStage}%，整合占 {consolidateStage}%。</p>
              </div>
              <a className={styles.coverLink} href="#oi-playbook">查看北京看楼清单 <span aria-hidden="true">↓</span></a>
            </div>
            <figure className={styles.photoFrame}>
              <CatalogImage fallbackSrc="/occupier-insights/office-workplace.webp" alt=""
                query={{ module: 'occupier-insights', category: 'workplace-interior', keywords: '未来办公 临窗 协作', aspect: '4:3' }}
                width={1200} height={800} loading="eager" unoptimized className={styles.photoImg} />
            </figure>
          </div>
        </section>

        {/* 02 Research Question 1: Demand Priorities & Respondent Structure */}
        <section id="oi-demand" className={`${styles.section} ${styles.sectionDivider}`}>
          <div>
            <span className={styles.kicker}>经营重心</span>
            <h2 className={styles.sectionTitle}>效率与成本，是企业最常提到的经营重点。</h2>
          </div>

          <div className={styles.twoCol}>
            {/* Business Priorities */}
            <div className={styles.panel}>
              <h3 className={styles.panelTitle}>企业的首要经营目标（受访占比）</h3>
              <div className={styles.barList}>
                {surveyPlots.priorities.map(([label, pct], idx) => (
                  <div key={label} className={styles.barRow}>
                    <div className={styles.barRowTop}>
                      <span style={{ fontWeight: idx < 2 ? 600 : 400 }}>{label}</span>
                      <strong>{pct.toFixed(1)}%</strong>
                    </div>
                    <div className={styles.barTrack}>
                      <div
                        className={idx < 2 ? styles.barFillBrand : styles.barFillMuted}
                        style={{ width: `${(pct / 40) * 100}%` }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Respondent Sectors (Collapsible so reader isn't drowned in 11 rows by default) */}
            <div className={styles.panel}>
              <div className={styles.checklistHeader}>
                <h3 className={styles.panelTitle}>受访企业行业分布（共 11 类）</h3>
                <button
                  type="button"
                  className={styles.toggleBtn}
                  style={{ minHeight: 32, padding: '0 10px' }}
                  aria-expanded={showAllSectors}
                  onClick={() => {
                    setShowAllSectors(prev => !prev);
                    track('oi-demand', 'toggle_all_sectors');
                  }}
                >
                  {showAllSectors ? '收起至前 4 项' : '展开全部 11 个行业'}
                </button>
              </div>

              <div className={styles.barList}>
                {visibleSectors.map(([label, pct], idx) => (
                  <div key={label} className={styles.barRow}>
                    <div className={styles.barRowTop}>
                      <span style={{ fontWeight: idx < 3 ? 600 : 400 }}>{label}</span>
                      <strong>{pct.toFixed(1)}%</strong>
                    </div>
                    <div className={styles.barTrack}>
                      <div
                        className={idx < 3 ? styles.barFillBrand : styles.barFillMuted}
                        style={{ width: `${(pct / 24) * 100}%` }}
                      />
                    </div>
                  </div>
                ))}
              </div>

            </div>
          </div>
        </section>

        {/* 03 Research Question 2: Location Drivers, Ecosystem & Network */}
        <section id="oi-location" className={`${styles.section} ${styles.sectionDivider}`}>
          <div>
            <span className={styles.kicker}>北京选址</span>
            <h2 className={styles.sectionTitle}>租金之外，企业也看重离客户和人才有多近。</h2>
          </div>

          <div className={styles.asymmetricCol}>
            {/* Bespoke Lollipop Importance Tiers */}
            <div className={styles.panel}>
              <h3 className={styles.panelTitle}>哪些因素影响办公选址？（多选）</h3>
              <span className={styles.kickerBrand}>超过半数受访企业选择的因素</span>

              <div className={styles.barList}>
                {primaryLocationFactors.map(([label, pct], idx) => (
                  <div key={label} className={styles.lollipopRow}>
                    <span style={{ fontWeight: idx === 0 ? 600 : 400 }}>{label}</span>
                    <div className={styles.lollipopTrack} aria-hidden="true">
                      <div className={styles.lollipopRail} />
                      <div
                        className={styles.lollipopStem}
                        style={{
                          width: `${pct}%`,
                          background: idx === 0 ? 'var(--rs-brand)' : 'var(--rs-brand-mid)',
                        }}
                      />
                      <div
                        className={styles.lollipopDot}
                        style={{
                          left: `${pct}%`,
                          background: idx === 0 ? 'var(--rs-brand)' : 'var(--rs-brand-mid)',
                        }}
                      />
                    </div>
                    <strong style={{ textAlign: 'right' }}>{pct.toFixed(1)}%</strong>
                  </div>
                ))}
              </div>

              <div className={styles.tierDivider}>其他选址因素</div>
              <div className={styles.barList}>
                {secondaryLocationFactors.map(([label, pct]) => (
                  <div key={label} className={styles.lollipopRow}>
                    <span style={{ color: 'var(--rs-ink-muted)' }}>{label}</span>
                    <div className={styles.lollipopTrack} aria-hidden="true">
                      <div className={styles.lollipopRail} />
                      <div className={styles.lollipopStem} style={{ width: `${pct}%`, background: '#9ea5ab' }} />
                      <div className={styles.lollipopDot} style={{ left: `${pct}%`, background: '#9ea5ab' }} />
                    </div>
                    <span style={{ textAlign: 'right', color: 'var(--rs-ink-muted)' }}>{pct.toFixed(1)}%</span>
                  </div>
                ))}
              </div>
            </div>

            {/* Interactive 3-Industry Beijing Verification Lens */}
            <div className={styles.panel}>
              <div className={styles.checklistHeader}>
                <h3 className={styles.panelTitle}>不同行业看楼时关注什么？</h3>
              </div>

              <div className={styles.segmented} role="tablist" aria-label="行业选址视角">
                {industryDrivers.map((item, idx) => (
                  <button
                    key={item.name}
                    type="button"
                    role="tab"
                    aria-selected={selectedIndustryIdx === idx}
                    className={`${styles.segmentBtn} ${selectedIndustryIdx === idx ? styles.segmentBtnActive : ''}`}
                    onClick={() => {
                      setSelection('industry', idx ? String(idx) : '');
                      track('oi-location', `industry_${idx}`);
                    }}
                  >
                    {item.name}
                  </button>
                ))}
              </div>

              <p className={styles.leadCopy}>{activeIndustry.intro}</p>

              <div className={styles.driverTags}>
                {activeIndustry.points.map(pt => (
                  <span key={pt} className={styles.driverTag}>
                    {pt}
                  </span>
                ))}
              </div>

              <div className={styles.calloutBox}>
                <strong>到现场可核对：</strong>
                {activeIndustry.validate}
              </div>
            </div>
          </div>

          {/* Ecosystem + Portfolio Network Pair */}
          <div className={styles.twoCol}>
            <div className={styles.panel}>
              <h3 className={styles.panelTitle}>
                产业集群匹配度：<span style={{ color: 'var(--rs-brand)' }}>{clusterPositive}%</span> 产生优势或较高匹配
              </h3>
              <div className={styles.barList}>
                {surveyPlots.clusters.map(([label, pct], idx) => (
                  <div key={label} className={styles.barRow}>
                    <div className={styles.barRowTop}>
                      <span>{label}</span>
                      <strong>{pct.toFixed(1)}%</strong>
                    </div>
                    <div className={styles.barTrack}>
                      <div
                        className={idx < 2 ? styles.barFillSage : styles.barFillMuted}
                        style={{ width: `${(pct / 45) * 100}%` }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className={styles.panel}>
              <h3 className={styles.panelTitle}>
                办公网络分散化：<span style={{ color: 'var(--rs-brand)' }}>{distributedPortfolio}%</span> 采用多中心或总部+卫星点
              </h3>
              <div className={styles.barList}>
                {surveyPlots.portfolio.map(([label, pct], idx) => (
                  <div key={label} className={styles.barRow}>
                    <div className={styles.barRowTop}>
                      <span>{label}</span>
                      <strong>{pct.toFixed(1)}%</strong>
                    </div>
                    <div className={styles.barTrack}>
                      <div
                        className={idx < 2 ? styles.barFillBrand : styles.barFillMuted}
                        style={{ width: `${(pct / 40) * 100}%` }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>

          <figure className={styles.panoramaFrame}>
            <CatalogImage
              fallbackSrc="/occupier-insights/office-ecosystem-panorama.webp"
              alt=""
              query={{ module: 'occupier-insights', category: 'urban-transit-macro', keywords: '商务区 产业园', aspect: '21:9' }}
              width={1600}
              height={420}
              unoptimized
              className={styles.panoramaImg}
            />
          </figure>
        </section>

        {/* 04 Research Question 3: Cost, Lease Flexibility, Workplace & Sustainability */}
        <section id="oi-risk" className={`${styles.section} ${styles.sectionDivider}`}>
          <div>
            <span className={styles.kicker}>租赁风险</span>
            <h2 className={styles.sectionTitle}>九成受访企业担心租金高于市场水平。</h2>
          </div>

          <div className={styles.twoCol}>
            {/* Top Lease Risks */}
            <div className={styles.panel}>
              <h3 className={styles.panelTitle}>企业担心哪些租赁风险？（多选）</h3>
              <div className={styles.barList}>
                {surveyPlots.lease.map(([label, pct], idx) => (
                  <div key={label} className={styles.barRow}>
                    <div className={styles.barRowTop}>
                      <span style={{ fontWeight: idx < 3 ? 600 : 400 }}>{label}</span>
                      <strong style={{ color: idx < 3 ? 'var(--rs-warm)' : 'var(--rs-ink)' }}>
                        {pct.toFixed(1)}%
                      </strong>
                    </div>
                    <div className={styles.barTrack}>
                      <div
                        className={idx < 3 ? styles.barFillWarm : styles.barFillMuted}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Total Occupancy Cost 4-Dimension Framework */}
            <div className={styles.panel}>
              <h3 className={styles.panelTitle}>整个租期，要算清哪些成本？</h3>
              <p className={styles.leadCopy}>
                比较报价时，把持续支出、一次性投入、退出条款和搬迁成本放到同一个租期内。
              </p>
              <div className={styles.costGrid}>
                {costItems.map(([title, desc]) => (
                  <div key={title} className={styles.costCell}>
                    <strong>{title}</strong>
                    <span style={{ fontSize: 13, color: 'var(--rs-ink-muted)' }}>{desc}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* Workplace + Sustainability + Readiness/Advisors 3-column summary */}
          <div className={styles.threeCol}>
            <div className={styles.panel}>
              <span className={styles.kickerBrand}>工作场所与人才 · {workplacePositive}% 认为正向助力</span>
              <h3 className={styles.panelTitle}>好空间已从加分项变成留才底线</h3>
              <div className={styles.barList}>
                {surveyPlots.workplace.slice(0, 3).map(([label, pct]) => (
                  <div key={label} className={styles.barRowTop}>
                    <span>{label}</span>
                    <strong>{pct.toFixed(1)}%</strong>
                  </div>
                ))}
              </div>
            </div>

            <div className={styles.panel}>
              <span className={styles.kickerBrand}>可持续发展 · 55.6% 指向降本增效</span>
              <h3 className={styles.panelTitle}>绿色建筑首先是经营效率账</h3>
              <div className={styles.barList}>
                {surveyPlots.sustainability.slice(0, 3).map(([label, pct]) => (
                  <div key={label} className={styles.barRowTop}>
                    <span>{label}</span>
                    <strong>{pct.toFixed(1)}%</strong>
                  </div>
                ))}
              </div>
            </div>

            <div className={styles.panel}>
              <span className={styles.kickerBrand}>战略准备度 {readinessPositive}% · 顾问核心价值</span>
              <h3 className={styles.panelTitle}>决策层最看重情报、风控与谈判（多选）</h3>
              <div className={styles.barList}>
                {surveyPlots.advisors.slice(0, 3).map(([label, pct]) => (
                  <div key={label} className={styles.barRowTop}>
                    <span>{label}</span>
                    <strong>{pct.toFixed(1)}%</strong>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </section>

        {/* 05 Research Question 4: Strategy Paths & Actionable Beijing Checklist */}
        <section id="oi-playbook" className={`${styles.section} ${styles.sectionDivider}`}>
          <div>
            <span className={styles.kicker}>看楼清单</span>
            <h2 className={styles.sectionTitle}>下一次看楼，需要核对哪些事？</h2>
          </div>

          {/* 3 Strategy Path Selector */}
          <div className={styles.strategyGrid} role="tablist" aria-label="企业办公策略路径">
            {strategyPaths.map((path, idx) => {
              const active = selectedStrategyIdx === idx;
              return (
                <button
                  key={path.name}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  className={`${styles.strategyCard} ${active ? styles.strategyCardActive : ''}`}
                  onClick={() => {
                    setSelection('strategy', idx ? String(idx) : '');
                    setCopyState('idle');
                    track('oi-playbook', `strategy_${idx}`);
                  }}
                >
                  <strong>{path.name}</strong>
                  <span style={{ fontSize: 13, color: 'var(--rs-ink-muted)' }}>{path.lead}</span>
                </button>
              );
            })}
          </div>

          <div className={styles.panel}>
            <div className={styles.calloutBox}>
              <div>
                <strong>当前路径：{activeStrategy.name}</strong> — 适用情景：{activeStrategy.suitable}
              </div>
              <div style={{ marginTop: 4 }}>
                <strong>必须重点核查：</strong>
                {activeStrategy.check}
              </div>
            </div>

            <div className={styles.checklistHeader}>
              <div>
                <strong>北京看楼与选址决策核验清单</strong>
                <span className={styles.kicker} style={{ marginLeft: 10 }}>
                  已勾选 {completedCount} / {CHECKLIST_ITEMS.length} 项
                </span>
              </div>
              <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                <button type="button" className={styles.toggleBtn} onClick={copyChecklist}>
                  {copyState === 'copied' ? '已复制清单' : '复制核验清单'}
                </button>
                {completedCount > 0 && (
                  <button
                    type="button"
                    className={styles.toggleBtn}
                    onClick={() => { setSelection('check', ''); setCopyState('idle'); }}
                  >
                    清空勾选
                  </button>
                )}
              </div>
            </div>

            {copyState === 'manual' && (
              <label className={styles.manualCopy}>
                <span role="status">浏览器未允许自动复制。选中下面的清单即可手动复制。</span>
                <textarea ref={manualCopyRef} aria-label="可手动复制的核验清单" readOnly value={checklistText}
                  onFocus={event => event.currentTarget.select()} rows={5} />
              </label>
            )}
            <div className={styles.checklistGrid}>
              {CHECKLIST_ITEMS.map(item => {
                const checked = Boolean(checkedIds.has(item.id));
                return (
                  <label
                    key={item.id}
                    className={`${styles.checkItem} ${checked ? styles.checkItemDone : ''}`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleCheck(item.id)}
                    />
                    <div>
                      <div style={{ fontWeight: 600, color: 'var(--rs-ink)' }}>{item.title}</div>
                      <div style={{ color: 'var(--rs-ink-muted)', marginTop: 2 }}>{item.desc}</div>
                    </div>
                  </label>
                );
              })}
            </div>
          </div>

          {/* Authenticated-only internal action strip */}
          {isAuthenticated && (
            <div className={styles.ctaStrip}>
              <div>
                <strong>把核验清单带到北京真实楼宇库对照</strong>
              </div>
              <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
                <Link href={origin.mapHref} className={styles.primaryBtn}>
                  打开北京办公楼市场地图 →
                </Link>
                <Link href={origin.href} className={styles.toggleBtn}>
                  {origin.label}
                </Link>
              </div>
            </div>
          )}

          {/* Shared Provenance & Full 62-Value Appendix */}
          <ReportProvenanceAppendix
            title="调研样本与统计口径"
            subtitle="11 项议题 · 62 项数据"
            open={appendixOpen}
            openLabel="展开样本口径与全量 62 项数据"
            closeLabel="收起样本口径与全量数据"
            onToggle={() => {
              setAppendixOpen(prev => !prev);
              track('scene-appendix', 'toggle_provenance_appendix');
            }}
          >
            <div className={styles.calloutBox}>
              <p>{surveySource}</p>
              <p>{OCCUPIER_DESCRIPTOR.provenance.sampleBoundary}</p>
              <p>比例四舍五入至一位小数。选址因素、租赁风险及顾问价值为多选题，每项为受访者选择占比。租赁风险比例反映受访者的担忧。</p>
              {OCCUPIER_DESCRIPTOR.provenance.limitations.map(limitation => <p key={limitation}>{limitation}</p>)}
            </div>

            <div className={styles.appendixGrid}>
              {ALL_PLOT_LABELS.map(item => (
                <div key={item.key} className={styles.appendixTopicCard}>
                  <strong>{item.title}</strong>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 2, marginTop: 4 }}>
                    {surveyPlots[item.key].map(([label, pct]) => (
                      <div key={label} style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                        <span>{label}</span>
                        <strong>{pct.toFixed(1)}%</strong>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </ReportProvenanceAppendix>
        </section>
      </main>
    </div>
  );
}
