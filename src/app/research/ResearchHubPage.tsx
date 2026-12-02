'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useAppSession } from '@/src/components/SessionProvider';
import { ReportTocDrawer, ReportTopBar } from '@/src/components/research-studio/ReportChrome';
import { withImpersonationHeaders } from '@/src/services/impersonationHeaders';
import {
  trackReportDisplayed,
  trackReportInteraction,
  type ReportDocumentDescriptor,
} from '@/src/lib/research-studio/contract';
import { useActiveReportScene } from '@/src/lib/research-studio/useActiveReportScene';
import type { AiReportComposition, ResearchHubPayload } from '@/src/lib/research-studio/aiReportTypes';
import styles from './hub.module.css';

const HUB_SCENES = [
  { id: 'hub-flagships', shortLabel: '01 核心研究', fullLabel: '01 核心研究出版物矩阵' },
  { id: 'hub-ai', shortLabel: '02 AI 研报', fullLabel: '02 AI 动态网页研究报告' },
  { id: 'hub-submarkets', shortLabel: '03 子市场直达', fullLabel: '03 北京重点子市场速达' },
] as const;

type AiFilterKey = 'all' | AiReportComposition | 'v2_conversation';

const AI_FILTER_OPTIONS: Array<{ key: AiFilterKey; label: string }> = [
  { key: 'all', label: '全部研报' },
  { key: 'submarket_comparison', label: '区域对比' },
  { key: 'supply_outlook', label: '供应预测' },
  { key: 'site_selection', label: '选址研究' },
  { key: 'asset_comparison', label: '资产比较' },
  { key: 'v2_conversation', label: '我的会话' },
];

export function ResearchHubPage() {
  const { session, status } = useAppSession();

  const allowed =
    status === 'authenticated'
    && Boolean(session?.session.access_token)
    && !session?.user.app_metadata?.must_change_password;
  const token = allowed ? session?.session.access_token : undefined;

  const [payload, setPayload] = useState<ResearchHubPayload | null>(null);
  const [error, setError] = useState('');
  const [aiFilter, setAiFilter] = useState<AiFilterKey>('all');
  const [activeScene, setActiveScene] = useState<string>('hub-flagships');
  const [drawerOpen, setDrawerOpen] = useState(false);

  const sceneIds = useMemo(() => HUB_SCENES.map(s => s.id), []);
  useActiveReportScene(sceneIds, setActiveScene, Boolean(payload));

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
        scopeStatement: '统一接入季度研究、专题洞察、16 区图鉴与 AI 动态网页研报',
        sourceLabel: 'Colliers Research Studio',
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
        const res = await fetch('/api/research/ai', {
          headers: withImpersonationHeaders({ Authorization: `Bearer ${token}` }),
          signal: controller.signal,
          cache: 'no-store',
        });
        if (!res.ok) {
          throw new Error(res.status === 403 ? '当前账号无权访问研究报告中心。' : '研究报告中心暂时无法加载，请重试。');
        }
        const data = (await res.json()) as { payload?: ResearchHubPayload };
        if (stopped || !data.payload) return;
        setPayload(data.payload);
        setError('');
        if (!loggedRef.current) {
          loggedRef.current = true;
          trackReportDisplayed(
            { ...descriptor, edition: data.payload.generatedAt.slice(0, 10) },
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
  }, [allowed, token]);

  const jumpToScene = (id: string) => {
    setActiveScene(id);
    setDrawerOpen(false);
    trackReportInteraction(descriptor, allowed && Boolean(payload), id, 'anchor_jump', 'v2_research_hub');
    const el = document.getElementById(id);
    if (el && typeof el.scrollIntoView === 'function') {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  if (!allowed) {
    return (
      <main className={styles.statusPage}>
        <h1>高力研究报告中心</h1>
        <p>{status === 'loading' ? '正在确认登录状态…' : '请先登录平台账号查看统一研究报告中心。'}</p>
        <Link href={status === 'unauthenticated' ? '/login' : '/'} className={styles.statusLink}>
          {status === 'unauthenticated' ? '前往登录' : '返回首页'}
        </Link>
      </main>
    );
  }

  if (!payload) {
    return (
      <main className={styles.statusPage}>
        <h1>高力研究报告中心</h1>
        <p role="status">{error || '正在汇聚最新研究出版物与 AI 动态研报…'}</p>
        <Link href="/" className={styles.statusLink}>
          返回首页
        </Link>
      </main>
    );
  }

  const filteredAiReports = payload.aiReports.filter(item => {
    if (aiFilter === 'all') return true;
    if (aiFilter === 'v2_conversation') return item.sourceKind === 'v2_conversation';
    return item.composition === aiFilter;
  });

  const conversationCount = payload.aiReports.filter(item => item.sourceKind === 'v2_conversation').length;

  return (
    <div className={styles.page}>
      <ReportTopBar
        title="高力研究报告中心"
        homeHref="/"
        scenes={HUB_SCENES}
        activeScene={activeScene}
        onJumpScene={jumpToScene}
        drawerOpen={drawerOpen}
        onOpenDrawer={() => setDrawerOpen(true)}
        actions={
          <>
            <Link href="/intelligence" className={`${styles.subtleLink} ${styles.desktopOnly}`}>
              AI 提问
            </Link>
            <Link href="/map" className={`${styles.subtleLink} ${styles.desktopOnly}`}>
              楼宇地图
            </Link>
          </>
        }
      />

      <ReportTocDrawer
        open={drawerOpen}
        title="研究报告中心 · 目录"
        scenes={HUB_SCENES}
        onJumpScene={jumpToScene}
        onClose={() => setDrawerOpen(false)}
        footerLinks={
          <>
            <Link href="/intelligence" className={styles.subtleLink} style={{ padding: 0 }}>
              前往 AI 业务智能发起新研究
            </Link>
            <Link href="/map" className={styles.subtleLink} style={{ padding: 0 }}>
              打开北京楼宇地图
            </Link>
            <Link href="/" className={styles.subtleLink} style={{ padding: 0 }}>
              返回系统首页
            </Link>
          </>
        }
      />

      <main className={styles.main}>
        {/* 01 Core Research Publications */}
        <section id="hub-flagships" className={styles.section}>
          <div>
            <span className={styles.kicker}>Colliers Research Studio · 统一研究报告底座</span>
            <h1 className={styles.heroTitle}>北京商业地产研究出版与智能研报</h1>
            <p className={styles.heroLead}>
              覆盖季度研究、企业需求专题洞察、北京 16 区市场深层图鉴与 AI 动态网页研报；共享同一套正式数据口径、V2 证据包验真与 Pitch 移交链路。
            </p>
          </div>

          <div className={styles.flagshipGrid}>
            {/* Card 1: Quarterly Research */}
            <article
              className={`${styles.flagshipCard} ${!payload.canAccessQuarterly ? styles.flagshipCardMuted : ''}`}
            >
              <div>
                <div className={styles.badgeRow}>
                  <span className={styles.tagBadge}>季度研究</span>
                  {payload.canAccessQuarterly ? (
                    <span className={styles.scopeBadge}>2026 Q3 / Q2 · 已授权</span>
                  ) : (
                    <span className={styles.lockedBadge}>仅限管理员访问</span>
                  )}
                </div>
                <h2 className={styles.cardTitle}>北京写字楼市场季度研究</h2>
                <p className={styles.cardDesc}>
                  全市甲级、乙级与产业园核心口径，8 大子市场交互分布与 Q2/Q3 轨迹对比，支持重点新增项目下钻至楼宇档案并移交 Pitch。
                </p>
              </div>
              <div className={styles.cardFooter}>
                {payload.canAccessQuarterly ? (
                  <>
                    <Link href="/quarterly-research/v2" className={styles.primaryLink}>
                      进入 V2 旗舰研报 →
                    </Link>
                    <Link href="/quarterly-research" className={styles.subtleLink} style={{ padding: 0 }}>
                      旧版对照
                    </Link>
                  </>
                ) : (
                  <span className={styles.kicker}>当前账号角色暂不开放，请联系管理员开通季度研究权限。</span>
                )}
              </div>
            </article>

            {/* Card 2: Occupier Insights */}
            <article className={styles.flagshipCard}>
              <div>
                <div className={styles.badgeRow}>
                  <span className={styles.tagBadge}>专题洞察</span>
                  <span className={styles.scopeBadge}>2026 企业需求调研 · 全员可阅</span>
                </div>
                <h2 className={styles.cardTitle}>中国企业办公需求洞察报告</h2>
                <p className={styles.cardDesc}>
                  205 家受访企业实证发现：71.6% 仍将办公场所视为核心战略支点，按 3 大行业切换北京看房优先级，并附交互式决策清单。
                </p>
              </div>
              <div className={styles.cardFooter}>
                <Link href="/occupier-insights/v2" className={styles.primaryLink}>
                  阅读新版数字杂志 →
                </Link>
                <Link href="/occupier-insights" className={styles.subtleLink} style={{ padding: 0 }}>
                  旧版对照
                </Link>
              </div>
            </article>

            {/* Card 3: 16-Submarket Market Atlas */}
            <article className={styles.flagshipCard}>
              <div>
                <div className={styles.badgeRow}>
                  <span className={styles.tagBadge}>区域资产图鉴</span>
                  <span className={styles.scopeBadge}>16 个子市场 · 实时在管数据</span>
                </div>
                <h2 className={styles.cardTitle}>北京 16 区办公市场深层图鉴</h2>
                <p className={styles.cardDesc}>
                  横向比较北京 16 个核心商务区与产业园的租金、空置率与存量基准，一键下钻至单栋楼宇的资产研究档案与未来供应压力分析。
                </p>
              </div>
              <div className={styles.cardFooter}>
                <Link href="/research/submarkets" className={styles.primaryLink}>
                  进入 16 区市场图鉴 →
                </Link>
                <Link href="/map" className={styles.subtleLink} style={{ padding: 0 }}>
                  楼宇地图
                </Link>
              </div>
            </article>
          </div>
        </section>

        {/* 02 AI Dynamic Web Reports */}
        <section id="hub-ai" className={`${styles.section} ${styles.sectionDivider}`}>
          <div className={styles.sectionHeader}>
            <div>
              <span className={styles.kicker}>02 · 按研究问题自适应构图</span>
              <h2 className={styles.sectionTitle}>AI 动态网页研究报告</h2>
            </div>
            <Link href="/intelligence" className={styles.ctaBtn}>
              发起新的 AI 研究提问 →
            </Link>
          </div>

          <div className={styles.filterRow} role="group" aria-label="按研报类型筛选">
            {AI_FILTER_OPTIONS.map(opt => {
              const label =
                opt.key === 'v2_conversation' ? `${opt.label}（${conversationCount}）` : opt.label;
              return (
                <button
                  key={opt.key}
                  type="button"
                  aria-pressed={aiFilter === opt.key}
                  className={`${styles.filterBtn} ${aiFilter === opt.key ? styles.filterBtnActive : ''}`}
                  onClick={() => {
                    setAiFilter(opt.key);
                    trackReportInteraction(descriptor, true, 'hub-ai', `filter_${opt.key}`, 'v2_research_hub');
                  }}
                >
                  {label}
                </button>
              );
            })}
          </div>

          {filteredAiReports.length === 0 ? (
            <div className={styles.emptyPanel}>
              <div>
                <strong>暂无该分类下的 AI 研报记录</strong>
                <div className={styles.kicker}>在 AI 业务智能发起办公市场分析后，系统会自动按问题结构生成可追溯的网页研报。</div>
              </div>
              <Link href="/intelligence" className={styles.primaryLink}>
                前往 AI 业务智能 →
              </Link>
            </div>
          ) : (
            <div className={styles.aiGrid}>
              {filteredAiReports.map(item => (
                <Link key={item.id} href={`/research/ai/${encodeURIComponent(item.id)}`} className={styles.aiCard}>
                  <div>
                    <div className={styles.badgeRow}>
                      <span className={styles.tagBadge}>{item.compositionLabel}</span>
                      <span className={styles.sourceChip}>
                        {item.sourceKind === 'v2_conversation' ? '我的 V2 会话' : '实时数据基准研报'}
                      </span>
                    </div>
                    <h3 className={styles.cardTitle}>{item.title}</h3>
                    <p className={styles.aiQuestion}>{item.question}</p>
                  </div>
                  <div className={styles.cardFooter}>
                    <span className={styles.kicker}>
                      {item.tag} · 更新于 {item.updatedAt.slice(0, 10)}
                    </span>
                    <span className={styles.primaryLink}>阅读动态网页研报 →</span>
                  </div>
                </Link>
              ))}
            </div>
          )}
        </section>

        {/* 03 Quick Submarket Links */}
        <section id="hub-submarkets" className={`${styles.section} ${styles.sectionDivider}`}>
          <div>
            <span className={styles.kicker}>03 · 重点子市场速达</span>
            <h2 className={styles.sectionTitle}>按核心商圈直达深层市场图鉴</h2>
          </div>

          <div className={styles.submarketStrip}>
            {payload.quickSubmarkets.map(sub => (
              <Link
                key={sub}
                href={`/research/submarkets?submarket=${encodeURIComponent(sub)}`}
                className={styles.submarketPill}
              >
                {sub}
                <span className={styles.kicker}>→</span>
              </Link>
            ))}
          </div>

          <footer className={styles.footer}>
            <span>
              <strong>Colliers Research Studio</strong> · 统一研究报告中心（角色：{payload.userRole}）
            </span>
            <span>所有研报共享 V2 证据包校验、楼宇档案下钻与 Pitch 移交协议</span>
          </footer>
        </section>
      </main>
    </div>
  );
}
