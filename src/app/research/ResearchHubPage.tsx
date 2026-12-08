'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import {
  ArrowLeft,
  ArrowUpRight,
  ChevronDown,
  Search,
  X,
} from 'lucide-react';
import { withRequestTimeout } from '@/src/lib/requestTimeout';
import { useWorkspaceOrigin } from '@/src/components/WorkspaceTrail';
import { useAppSession } from '@/src/components/SessionProvider';
import {
  canReadQuarterlyResearch,
  researchEditions,
  type ResearchEdition,
} from '@/src/config/quarterlyResearch';
import { useImpersonation } from '@/src/contexts/ImpersonationContext';
import { withImpersonationHeaders } from '@/src/services/impersonationHeaders';
import {
  trackReportDisplayed,
  trackReportInteraction,
  type ReportDocumentDescriptor,
} from '@/src/lib/research-studio/contract';
import type {
  AiReportListItem,
  QuarterlyEditionSummary,
  ResearchHubPayload,
} from '@/src/lib/research-studio/aiReportTypes';
import styles from './hub.module.css';

const HUB_SCENES = [
  { id: 'hub-flagships', shortLabel: '研究刊物', fullLabel: '核心研究刊物' },
  { id: 'hub-submarkets', shortLabel: '片区研究', fullLabel: '片区市场研究' },
  { id: 'hub-ai', shortLabel: '专题研报', fullLabel: '专题智能研报' },
] as const;

type AiTabKey = 'featured' | 'mine';

const OCCUPIER_METRICS = [
  { label: '空间优化', value: '45.7%' },
  { label: '办公整合', value: '25.9%' },
  { label: '行业看楼清单', value: '3 类行业' },
] as const;

function matchesSearch(text: string, normalizedQuery: string) {
  if (!normalizedQuery) return true;
  return text.toLowerCase().includes(normalizedQuery);
}

function formatEditionShort(edition: string) {
  return edition.replace('Q', ' Q');
}

function buildQuarterlyHref(edition: ResearchEdition) {
  return edition === researchEditions[0]
    ? '/quarterly-research/v2'
    : `/quarterly-research/v2?edition=${encodeURIComponent(edition)}`;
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

  const [payload, setPayload] = useState<ResearchHubPayload | null>(null);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [selectedEdition, setSelectedEdition] = useState<ResearchEdition>(researchEditions[0]);
  const [archiveOpen, setArchiveOpen] = useState(false);
  const [aiTab, setAiTab] = useState<AiTabKey>('featured');
  const [searchQuery, setSearchQuery] = useState('');
  const [isComposing, setIsComposing] = useState(false);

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

  const editionSummaries = useMemo(() => {
    const map = new Map<string, QuarterlyEditionSummary>();
    for (const item of payload?.quarterlyEditions ?? []) {
      map.set(item.edition, item);
    }
    return map;
  }, [payload?.quarterlyEditions]);

  const activeQuarterlySummary = editionSummaries.get(selectedEdition);
  const heroMetrics = activeQuarterlySummary?.metrics.slice(0, 3) ?? [];

  const featuredReports = useMemo(
    () => (payload?.aiReports ?? []).filter(item => item.sourceKind === 'live_benchmark'),
    [payload?.aiReports],
  );

  const myReports = useMemo(
    () => (payload?.aiReports ?? []).filter(item => item.sourceKind === 'v2_conversation'),
    [payload?.aiReports],
  );

  const filteredFeatured = useMemo(
    () => featuredReports.filter(item =>
      matchesSearch(`${item.title} ${item.question} ${item.tag} ${item.compositionLabel}`, normalizedQuery),
    ),
    [featuredReports, normalizedQuery],
  );

  const filteredMine = useMemo(
    () => myReports.filter(item =>
      matchesSearch(`${item.title} ${item.question} ${item.tag} ${item.compositionLabel}`, normalizedQuery),
    ),
    [myReports, normalizedQuery],
  );

  const filteredSubmarkets = useMemo(
    () => (payload?.quickSubmarkets ?? []).filter(sub => matchesSearch(sub, normalizedQuery)),
    [payload?.quickSubmarkets, normalizedQuery],
  );

  const visibleAiReports: AiReportListItem[] = aiTab === 'featured' ? filteredFeatured : filteredMine;
  const otherTabKey: AiTabKey = aiTab === 'featured' ? 'mine' : 'featured';
  const otherTabMatches = aiTab === 'featured' ? filteredMine.length : filteredFeatured.length;
  const benchmarkPeriodLabel = payload?.latestDataPeriod
    ? `${payload.latestDataPeriod} 实时数据`
    : '实时市场数据';
  const originPath = origin.href.split(/[?#]/, 1)[0];

  const handleClearSearch = () => {
    setSearchQuery('');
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

  const quarterlyReadHref = buildQuarterlyHref(selectedEdition);
  const quarterlyReadLabel =
    selectedEdition === researchEditions[0]
      ? '阅读本期季报'
      : `阅读 ${formatEditionShort(selectedEdition)} 季报`;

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
              onChange={event => setSearchQuery(event.target.value)}
              onCompositionStart={() => setIsComposing(true)}
              onCompositionEnd={event => {
                setIsComposing(false);
                setSearchQuery(event.currentTarget.value);
              }}
              onKeyDown={event => {
                if (event.key === 'Escape' && searchQuery) {
                  event.preventDefault();
                  setSearchQuery('');
                }
              }}
              placeholder="搜索研报或商圈…"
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
        {/* Band 1: Warm Alabaster Full-Bleed Hero Band */}
        <section id="hub-flagships" className={styles.heroBand} aria-label="核心研究刊物">
          <div className={styles.bandInner}>
            {canAccessQuarterly ? (
              <article className={styles.leadSpread}>
                <div className={styles.leadBody}>
                  <div className={styles.editionSwitch} role="group" aria-label="选择季报期数">
                    {researchEditions.map(edition => (
                      <button
                        key={edition}
                        type="button"
                        aria-pressed={selectedEdition === edition}
                        className={`${styles.editionBtn} ${selectedEdition === edition ? styles.editionBtnActive : ''}`}
                        onClick={() => {
                          setSelectedEdition(edition);
                          trackReportInteraction(
                            descriptor,
                            true,
                            'hub-flagships',
                            `select_edition_${edition}`,
                            'v2_research_hub',
                          );
                        }}
                      >
                        {formatEditionShort(edition)}
                      </button>
                    ))}
                  </div>

                  <h1 className={styles.leadTitle}>北京写字楼市场季度研究</h1>

                  <p className={styles.leadSummary}>
                    {activeQuarterlySummary
                      ? `${activeQuarterlySummary.headline}。${activeQuarterlySummary.summary}`
                      : '覆盖北京甲级、乙级、产业园及核心子市场的季度租金、空置率与供需表现。'}
                  </p>

                  {heroMetrics.length > 0 && (
                    <dl className={styles.kpiRow}>
                      {heroMetrics.map(metric => (
                        <div key={metric.label} className={styles.kpiCell}>
                          <dd className={styles.kpiValue}>{metric.value}</dd>
                          <dt className={styles.kpiLabel}>{metric.label}</dt>
                        </div>
                      ))}
                    </dl>
                  )}

                  <div className={styles.leadActions}>
                    <Link href={quarterlyReadHref} className={styles.primaryBtn}>
                      <span>{quarterlyReadLabel}</span>
                      <ArrowUpRight size={15} strokeWidth={1.75} aria-hidden="true" />
                    </Link>
                    <button
                      type="button"
                      aria-expanded={archiveOpen}
                      aria-controls="quarterly-archive-panel"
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
                  </div>

                  {archiveOpen && (
                    <div id="quarterly-archive-panel" className={styles.archiveLinks}>
                      <Link
                        href={`/quarterly-research/compare?edition=${selectedEdition}`}
                        className={styles.archiveLink}
                      >
                        {formatEditionShort(selectedEdition)} 新老版本对照
                      </Link>
                      {researchEditions.map(edition => (
                        <Link
                          key={edition}
                          href={`/quarterly-research?edition=${edition}`}
                          className={styles.archiveLink}
                        >
                          {formatEditionShort(edition)} 老版演示稿
                        </Link>
                      ))}
                    </div>
                  )}
                </div>

                <div className={styles.leadPhotoWrap}>
                  <Image
                    src="/occupier-insights/office-district.webp"
                    alt="北京商务区写字楼建筑群"
                    loading="eager"
                    width={1200}
                    height={800}
                    unoptimized
                    className={styles.leadPhoto}
                  />
                </div>
              </article>
            ) : (
              <article className={styles.leadSpread}>
                <div className={styles.leadBody}>
                  <h1 className={styles.leadTitle}>中国企业办公需求洞察报告</h1>
                  <p className={styles.leadSummary}>
                    71.6% 的中国大陆受访企业处于空间优化或办公整合阶段，结合三类行业特征提供北京选址看楼核验清单。
                  </p>
                  <dl className={styles.kpiRow}>
                    {OCCUPIER_METRICS.map(item => (
                      <div key={item.label} className={styles.kpiCell}>
                        <dd className={styles.kpiValue}>{item.value}</dd>
                        <dt className={styles.kpiLabel}>{item.label}</dt>
                      </div>
                    ))}
                  </dl>
                  <div className={styles.leadActions}>
                    <Link href="/occupier-insights/v2" className={styles.primaryBtn}>
                      <span>阅读洞察报告</span>
                      <ArrowUpRight size={15} strokeWidth={1.75} aria-hidden="true" />
                    </Link>
                    <Link href="/occupier-insights" className={styles.quietLink}>
                      旧版对照
                    </Link>
                  </div>
                </div>
                <div className={styles.leadPhotoWrap}>
                  <Image
                    src="/occupier-insights/office-workplace-panorama.webp"
                    alt="企业办公空间场景"
                    loading="eager"
                    width={1200}
                    height={800}
                    unoptimized
                    className={styles.leadPhoto}
                  />
                </div>
              </article>
            )}
          </div>
        </section>

        {/* Band 2: Warm Ivory Full-Bleed Band (Unmistakable Section Boundary, Zero Patches) */}
        <section id="hub-submarkets" className={styles.ivoryBand} aria-label="精选报告与片区研究">
          <div className={styles.bandInner}>
            <div className={`${styles.dualGrid} ${canAccessQuarterly ? '' : styles.dualGridSingle}`}>
              {canAccessQuarterly && (
                <article className={styles.editorialCol}>
                  <div className={styles.colTop}>
                    <div className={styles.colHeaderRow}>
                      <h2 className={styles.colTitle}>中国企业办公需求洞察报告</h2>
                      <div className={styles.colActions}>
                        <Link href="/occupier-insights/v2" className={styles.inlineAction}>
                          <span>阅读洞察报告</span>
                          <ArrowUpRight size={14} strokeWidth={1.75} aria-hidden="true" />
                        </Link>
                        <Link href="/occupier-insights" className={styles.quietLink}>
                          旧版对照
                        </Link>
                      </div>
                    </div>
                    <p className={styles.colDesc}>
                      71.6% 的中国大陆受访企业处于空间优化或办公整合阶段，按三类行业梳理北京选址看楼核验清单。
                    </p>
                  </div>

                  <dl className={styles.colFootnoteMetrics}>
                    {OCCUPIER_METRICS.map(item => (
                      <div key={item.label} className={styles.footnoteMetricItem}>
                        <dd className={styles.footnoteMetricVal}>{item.value}</dd>
                        <dt className={styles.footnoteMetricLbl}>{item.label}</dt>
                      </div>
                    ))}
                  </dl>
                </article>
              )}

              <article className={`${styles.editorialCol} ${canAccessQuarterly ? styles.editorialColSplit : ''}`}>
                <div className={styles.colTop}>
                  <div className={styles.colHeaderRow}>
                    <h2 className={styles.colTitle}>北京 16 个子市场图鉴</h2>
                    <div className={styles.colActions}>
                      <Link href="/research/submarkets" className={styles.inlineAction}>
                        <span>进入完整图鉴</span>
                        <ArrowUpRight size={14} strokeWidth={1.75} aria-hidden="true" />
                      </Link>
                      <Link href={origin.mapHref} className={styles.quietLink}>
                        楼宇地图
                      </Link>
                    </div>
                  </div>
                  <p className={styles.colDesc}>
                    对比核心商务区与重点产业园的租金、空置率、存量与代表楼宇档案。
                  </p>
                </div>

                {filteredSubmarkets.length > 0 ? (
                  <div className={styles.submarketList} aria-label="热门商圈速达">
                    {filteredSubmarkets.map(sub => (
                      <Link
                        key={sub}
                        href={`/research/submarkets?submarket=${encodeURIComponent(sub)}`}
                        className={styles.submarketLink}
                      >
                        {sub}
                      </Link>
                    ))}
                  </div>
                ) : (
                  <p className={styles.directoryEmpty}>
                    未找到包含“{searchQuery.trim()}”的常用商圈，可进入完整图鉴查看全部 16 个子市场。
                  </p>
                )}
              </article>
            </div>
          </div>
        </section>

        {/* Band 3: Alabaster Stone Full-Bleed Band — Editorial Index of AI Reports */}
        <section id="hub-ai" className={styles.stoneBand} aria-labelledby="ai-reports-heading">
          <div className={styles.bandInner}>
            <div className={styles.sectionHeader}>
              <div className={styles.headerLeft}>
                <h2 id="ai-reports-heading" className={styles.sectionTitle}>专题智能研报</h2>
                <div className={styles.tabGroup} role="tablist" aria-label="研报来源切换">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={aiTab === 'featured'}
                    className={`${styles.tabBtn} ${aiTab === 'featured' ? styles.tabBtnActive : ''}`}
                    onClick={() => {
                      setAiTab('featured');
                      trackReportInteraction(descriptor, true, 'hub-ai', 'tab_featured', 'v2_research_hub');
                    }}
                  >
                    精选专题（{normalizedQuery ? filteredFeatured.length : featuredReports.length}）
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={aiTab === 'mine'}
                    className={`${styles.tabBtn} ${aiTab === 'mine' ? styles.tabBtnActive : ''}`}
                    onClick={() => {
                      setAiTab('mine');
                      trackReportInteraction(descriptor, true, 'hub-ai', 'tab_mine', 'v2_research_hub');
                    }}
                  >
                    我的 AI 研报（{normalizedQuery ? filteredMine.length : myReports.length}）
                  </button>
                </div>
              </div>

              <Link href="/intelligence" className={styles.inlineAction}>
                <span>用 AI 生成新研报</span>
                <ArrowUpRight size={14} strokeWidth={1.75} aria-hidden="true" />
              </Link>
            </div>

            {visibleAiReports.length === 0 ? (
              <div className={styles.emptyPanel}>
                <div className={styles.emptyCopy}>
                  <strong>
                    {normalizedQuery
                      ? `没有找到与“${searchQuery.trim()}”匹配的${aiTab === 'featured' ? '精选专题' : '个人研报'}`
                      : '还没有已保存的 AI 研报'}
                  </strong>
                  <p>
                    {normalizedQuery
                      ? otherTabMatches > 0
                        ? `在「${otherTabKey === 'mine' ? '我的 AI 研报' : '精选专题'}」中找到 ${otherTabMatches} 篇相关内容。`
                        : '可调整关键词，或直接用 AI 生成新的专题研究。'
                      : '在 AI 选址完成一次市场问答并保存后，会自动沉淀在这里。'}
                  </p>
                </div>
                <div className={styles.emptyActions}>
                  {normalizedQuery && otherTabMatches > 0 && (
                    <button
                      type="button"
                      className={styles.inlineBtn}
                      onClick={() => setAiTab(otherTabKey)}
                    >
                      查看「{otherTabKey === 'mine' ? '我的 AI 研报' : '精选专题'}」（{otherTabMatches}）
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
              <div className={styles.indexList} role="tabpanel">
                {visibleAiReports.map(item => (
                  <Link
                    key={item.id}
                    href={`/research/ai/${encodeURIComponent(item.id)}`}
                    className={styles.indexRow}
                  >
                    <span className={styles.indexCategory}>{item.tag}</span>
                    <div className={styles.indexMain}>
                      <h3 className={styles.indexTitle}>{item.title}</h3>
                      <p className={styles.indexSummary}>{item.question}</p>
                    </div>
                    <div className={styles.indexTrail}>
                      <span className={styles.indexMeta}>
                        {item.sourceKind === 'v2_conversation'
                          ? item.updatedAt.slice(0, 10)
                          : benchmarkPeriodLabel}
                      </span>
                      <ArrowUpRight
                        size={15}
                        strokeWidth={1.65}
                        aria-hidden="true"
                        className={styles.indexArrow}
                      />
                    </div>
                  </Link>
                ))}
              </div>
            )}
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
