'use client';

import { useWorkspaceOrigin } from '@/src/components/WorkspaceTrail';
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import Image from 'next/image';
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
  sourceNotes, surveyCaption,
  strategyPaths,
  surveyPlots,
  visits,
} from '../reportContent';
import styles from './editorial.module.css';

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
    sampleBoundary: '原始比例来自 11 组独立中国内地企业租户调研资料，仅反映受访企业样本分布，不代表北京全部企业，且不含个体层面的行业交叉统计。',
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
  const [copiedNotice, setCopiedNotice] = useState(false);
  const [appendixOpen, setAppendixOpen] = useState(false);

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
  const otherStages = Number((100 - coreTwoStages).toFixed(1));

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
    const selected = CHECKLIST_ITEMS.filter(item => item.id === id ? !checkedIds.has(id) : checkedIds.has(item.id));
    setSelection('check', selected.map(item => item.id).join(','));
    track('oi-playbook', `check_${id}`);
  };

  const copyChecklist = async () => {
    const lines = [
      `# 北京企业选址与看楼核验清单（策略路径：${activeStrategy.name}）`,
      `- 适用情景：${activeStrategy.suitable}`,
      `- 重点核查条款：${activeStrategy.check}`,
      '',
      ...CHECKLIST_ITEMS.map(
        item => `- [${checkedIds.has(item.id) ? 'x' : ' '}] **${item.title}**（${item.group}）：${item.desc}`,
      ),
      '',
      `> 口径说明：${OCCUPIER_DESCRIPTOR.provenance.sampleBoundary}`,
    ];
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(lines.join('\n'));
      }
      setCopiedNotice(true);
      track('oi-playbook', 'copy_checklist');
      window.setTimeout(() => setCopiedNotice(false), 2400);
    } catch {
      setCopiedNotice(false);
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
        actions={
          <Link href="/occupier-insights" className={`${styles.subtleLink} ${styles.desktopOnly}`}>
            返回旧版
          </Link>
        }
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
            <Link href="/occupier-insights" className={styles.subtleLink} style={{ padding: 0 }}>
              返回旧版企业选址洞察
            </Link>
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
              <div className={styles.metaRow}>
                <span className={styles.kickerBrand}>企业办公需求洞察 · 编辑研究版</span>
                <span>2026-11</span>
                <span>受访企业样本与北京选址实务</span>
              </div>

              <h1 className={styles.heroTitle}>优化与整合，比单纯扩张更常见。</h1>
              <p className={styles.leadCopy}>
                企业房地产策略正从“按人头买面积”转向同时衡量总占用成本、租约弹性、团队协作效率与产业生态连接。
              </p>

              {/* Bespoke 71.6% Editorial Breakdown */}
              <div className={styles.heroStatBlock} aria-label="受访企业发展阶段核心构成">
                <div className={styles.heroStatTop}>
                  <span className={styles.heroStatFigure}>{coreTwoStages}%</span>
                  <span>受访企业处于“优化”或“整合”阶段（远高于单纯扩张的 11.1%）</span>
                </div>

                <div className={styles.stackedTrack} aria-hidden="true">
                  <div className={styles.segPrimary} style={{ width: `${optimizeStage}%` }} />
                  <div className={styles.segMid} style={{ width: `${consolidateStage}%` }} />
                  <div className={styles.segNeutral} style={{ width: `${otherStages}%` }} />
                </div>

                <div className={styles.legendInline}>
                  <span>
                    <strong style={{ color: 'var(--rs-brand)' }}>优化阶段 {optimizeStage}%</strong>
                  </span>
                  <span>
                    <strong style={{ color: 'var(--rs-brand-mid)' }}>整合阶段 {consolidateStage}%</strong>
                  </span>
                  <span>初期增长 13.6% · 扩张 11.1% · 转型/重组 3.7%</span>
                </div>

                <div className={styles.sampleNotice}>
                  样本口径：受访企业发展阶段的独立中国内地调研样本结果，<strong>不代表北京全部企业</strong>。
                </div>
              </div>
            </div>

            <figure className={styles.photoFrame}>
              <Image
                src="/occupier-insights/office-workplace.webp"
                alt="现代协作型企业办公空间实景"
                width={1200}
                height={800}
                unoptimized
                className={styles.photoImg}
              />
              <figcaption className={styles.photoCaption}>
                工作场所正从固定工位容器转为支持协作、专注与成本效率的经营载体。
              </figcaption>
            </figure>
          </div>
        </section>

        {/* 02 Research Question 1: Demand Priorities & Respondent Structure */}
        <section id="oi-demand" className={`${styles.section} ${styles.sectionDivider}`}>
          <div>
            <span className={styles.kicker}>02 · 企业需求重心演变</span>
            <h2 className={styles.sectionTitle}>效率提升与成本控制排在最前，单纯扩编已退居次位。</h2>
          </div>

          <div className={styles.twoCol}>
            {/* Business Priorities */}
            <div className={styles.panel}>
              <h3 className={styles.panelTitle}>企业当前核心经营优先事项（受访占比）</h3>
              <small className={styles.chartSource}>{surveyCaption('priorities')}</small>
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
              <p className={styles.sampleNotice}>
                前两项“提升生产力与效率（35.8%）”和“控制成本与资本支出（28.4%）”合计超过六成，而“快速扩大员工规模”仅占 7.4%。
              </p>
            </div>

            {/* Respondent Sectors (Collapsible so reader isn't drowned in 11 rows by default) */}
            <div className={styles.panel}>
              <div className={styles.checklistHeader}>
                <h3 className={styles.panelTitle}>受访企业行业分布（共 11 类）</h3>
              <small className={styles.chartSource}>{surveyCaption('sectors')}</small>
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

              <p className={styles.sampleNotice}>
                金融（21.0%）、科技与媒体（18.5%）、专业服务（17.3%）合计占受访样本 56.8%；调研未公开个体级交叉数据，以下行业建议不冒充行业交叉百分比。
              </p>
            </div>
          </div>
        </section>

        {/* 03 Research Question 2: Location Drivers, Ecosystem & Network */}
        <section id="oi-location" className={`${styles.section} ${styles.sectionDivider}`}>
          <div>
            <span className={styles.kicker}>03 · 选址因子、产业生态与空间布局</span>
            <h2 className={styles.sectionTitle}>成本是底线，但客户可达性、人才获取与产业生态共同决定落点。</h2>
          </div>

          <div className={styles.asymmetricCol}>
            {/* Bespoke Lollipop Importance Tiers */}
            <div className={styles.panel}>
              <h3 className={styles.panelTitle}>影响办公选址的因素重要程度分层（多选受访占比）</h3>
              <small className={styles.chartSource}>{surveyCaption('location')}</small>
              <span className={styles.kickerBrand}>第一梯队 · 超过半数受访企业视为关键硬条件</span>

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

              <div className={styles.tierDivider}>第二梯队 · 历史惯性与次要考量</div>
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
                <h3 className={styles.panelTitle}>北京看楼实务视角（按行业诉求切换）</h3>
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
                <strong>北京实测核验动作：</strong>
                {activeIndustry.validate}
              </div>

              <span className={styles.sampleNotice}>
                说明：本栏为基于调研要点的北京现场看楼方法，非个体级行业交叉统计。
              </span>
            </div>
          </div>

          {/* Ecosystem + Portfolio Network Pair */}
          <div className={styles.twoCol}>
            <div className={styles.panel}>
              <h3 className={styles.panelTitle}>
                产业集群匹配度：<span style={{ color: 'var(--rs-brand)' }}>{clusterPositive}%</span> 产生优势或较高匹配
              </h3>
              <small className={styles.chartSource}>{surveyCaption('clusters')}</small>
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
              <small className={styles.chartSource}>{surveyCaption('portfolio')}</small>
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
            <Image
              src="/occupier-insights/office-ecosystem-panorama.webp"
              alt="北京商务区与产业生态建筑群景"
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
            <span className={styles.kicker}>04 · 成本、灵活性与工作场所价值</span>
            <h2 className={styles.sectionTitle}>企业最忌讳“付高价且被长租约锁死”，成本评估必须看全租期。</h2>
          </div>

          <div className={styles.twoCol}>
            {/* Top Lease Risks */}
            <div className={styles.panel}>
              <h3 className={styles.panelTitle}>租赁决策中最突出的风险担忧（多选受访占比）</h3>
              <small className={styles.chartSource}>{surveyCaption('lease')}</small>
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
              <p className={styles.sampleNotice}>
                超七成受访企业同时担忧溢价（90.1%）、过早锁死长约（74.1%）及业务变化时缺乏弹性（72.8%）。
              </p>
            </div>

            {/* Total Occupancy Cost 4-Dimension Framework */}
            <div className={styles.panel}>
              <h3 className={styles.panelTitle}>全租期总占用成本（TCO）四维核算框架</h3>
              <p className={styles.leadCopy}>
                面价只是起点；真正影响现金流与灵活性的，是持续支出、一次性资本开支、合同退出弹性与搬迁摩擦的综合结果。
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
              <small className={styles.chartSource}>{surveyCaption('workplace')}</small>
              <div className={styles.barList}>
                {surveyPlots.workplace.slice(0, 3).map(([label, pct]) => (
                  <div key={label} className={styles.barRowTop}>
                    <span>{label}</span>
                    <strong>{pct.toFixed(1)}%</strong>
                  </div>
                ))}
              </div>
              <span className={styles.sampleNotice}>另有不了解 4.9%、存在劣势增加招聘留人难度 2.5%。</span>
            </div>

            <div className={styles.panel}>
              <span className={styles.kickerBrand}>可持续发展 · 55.6% 指向降本增效</span>
              <h3 className={styles.panelTitle}>绿色建筑首先是经营效率账</h3>
              <small className={styles.chartSource}>{surveyCaption('sustainability')}</small>
              <div className={styles.barList}>
                {surveyPlots.sustainability.slice(0, 3).map(([label, pct]) => (
                  <div key={label} className={styles.barRowTop}>
                    <span>{label}</span>
                    <strong>{pct.toFixed(1)}%</strong>
                  </div>
                ))}
              </div>
              <span className={styles.sampleNotice}>投资者与伙伴期望 11.1%、非优先事项 4.9%。</span>
            </div>

            <div className={styles.panel}>
              <span className={styles.kickerBrand}>战略准备度 {readinessPositive}% · 顾问核心价值</span>
              <h3 className={styles.panelTitle}>决策层最看重情报、风控与谈判</h3>
              <small className={styles.chartSource}>{surveyCaption('advisors')}</small>
              <div className={styles.barList}>
                {surveyPlots.advisors.slice(0, 3).map(([label, pct]) => (
                  <div key={label} className={styles.barRowTop}>
                    <span>{label}</span>
                    <strong>{pct.toFixed(1)}%</strong>
                  </div>
                ))}
              </div>
              <span className={styles.sampleNotice}>合规支持 34.6%；仅 11.1% 倾向减少外部顾问支持。</span>
            </div>
          </div>
        </section>

        {/* 05 Research Question 4: Strategy Paths & Actionable Beijing Checklist */}
        <section id="oi-playbook" className={`${styles.section} ${styles.sectionDivider}`}>
          <div>
            <span className={styles.kicker}>05 · 选址策略路径与可执行核验清单</span>
            <h2 className={styles.sectionTitle}>先定策略路径，再按书面证据逐项核验。</h2>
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
                    track('oi-playbook', `strategy_${idx}`);
                  }}
                >
                  <span className={styles.kickerBrand}>路径 0{idx + 1}</span>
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
                  {copiedNotice ? '已复制 Markdown 清单 ✓' : '复制核验清单'}
                </button>
                {completedCount > 0 && (
                  <button
                    type="button"
                    className={styles.toggleBtn}
                    onClick={() => setSelection('check', '')}
                  >
                    清空勾选
                  </button>
                )}
              </div>
            </div>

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
                <div className={styles.kicker}>仅对已登录平台用户开放地图与楼宇对比入口</div>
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
            title="调研样本口径与 11 项原始议题全量数据"
            subtitle="明确数据边界 · 保留全部 62 项调查观察值"
            open={appendixOpen}
            openLabel="展开样本口径与全量 62 项数据"
            closeLabel="收起样本口径与全量数据"
            onToggle={() => {
              setAppendixOpen(prev => !prev);
              track('scene-appendix', 'toggle_provenance_appendix');
            }}
          >
            <div className={styles.calloutBox}>
              <strong>样本边界声明：</strong>
              {OCCUPIER_DESCRIPTOR.provenance.sampleBoundary}
            </div>

            <div className={styles.appendixGrid}>
              {ALL_PLOT_LABELS.map((item, idx) => (
                <div key={item.key} className={styles.appendixTopicCard}>
                  <strong>{item.title}</strong>
                  <small className={styles.chartSource}>{surveyCaption(item.key)}</small>
                  <span style={{ color: 'var(--rs-ink-muted)' }}>{sourceNotes[idx]?.[1]}</span>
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

          <footer className={styles.footer}>
            <div>
              <strong>企业办公需求洞察</strong> · {OCCUPIER_DESCRIPTOR.provenance.sourceLabel}
            </div>
            <div>{OCCUPIER_DESCRIPTOR.provenance.sampleBoundary}</div>
          </footer>
        </section>
      </main>
    </div>
  );
}
