'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import Image from 'next/image';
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
  { id: 'hub-flagships', shortLabel: '研究刊物', fullLabel: '核心研究刊物' },
  { id: 'hub-ai', shortLabel: '专题研报', fullLabel: '专题智能研报' },
  { id: 'hub-submarkets', shortLabel: '重点商圈', fullLabel: '重点商圈速达' },
] as const;

type AiFilterKey = 'all' | AiReportComposition | 'v2_conversation';

const AI_FILTER_OPTIONS: Array<{ key: AiFilterKey; label: string }> = [
  { key: 'all', label: '全部' },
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
        <p>{status === 'loading' ? '正在确认登录状态…' : '请先登录平台账号查看研究报告中心。'}</p>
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
        <p role="status">{error || '正在载入最新研究刊物与专题研报…'}</p>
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
            <Link href="/intelligence" className={`${styles.quietLink} ${styles.desktopOnly}`}>
              AI 提问
            </Link>
            <Link href="/map" className={`${styles.quietLink} ${styles.desktopOnly}`}>
              楼宇地图
            </Link>
          </>
        }
      />

      <ReportTocDrawer
        open={drawerOpen}
        title="研究报告中心"
        scenes={HUB_SCENES}
        onJumpScene={jumpToScene}
        onClose={() => setDrawerOpen(false)}
        footerLinks={
          <>
            <Link href="/intelligence" className={styles.quietLink} style={{ padding: 0 }}>
              发起新的 AI 研究提问
            </Link>
            <Link href="/map" className={styles.quietLink} style={{ padding: 0 }}>
              打开北京楼宇地图
            </Link>
            <Link href="/" className={styles.quietLink} style={{ padding: 0 }}>
              返回系统首页
            </Link>
          </>
        }
      />

      <main className={styles.main}>
        {/* Editorial Publications Cover & Companions */}
        <section id="hub-flagships" className={styles.section}>
          <div className={styles.masthead}>
            <div>
              <h1 className={styles.heroTitle}>北京商业地产研究出版与智能研报</h1>
              <p className={styles.heroLead}>
                汇聚高力北京写字楼季度研究、企业需求专题洞察、16 区深层市场图鉴与实时专题研报，支持一键下钻至单栋楼宇档案与 Pitch 提案。
              </p>
            </div>
          </div>

          {/* Magazine Cover Lead Story */}
          {payload.canAccessQuarterly ? (
            <article className={styles.leadCover}>
              <div className={styles.leadPhotoWrap}>
                <Image
                  src="/occupier-insights/office-district.webp"
                  alt="北京核心商务区甲级写字楼建筑群"
                  width={1200}
                  height={800}
                  unoptimized
                  className={styles.leadPhoto}
                />
              </div>
              <div className={styles.leadBody}>
                <div>
                  <span className={styles.leadMeta}>2026 Q3 封面季报 · 北京甲级写字楼</span>
                  <h2 className={styles.leadTitle}>北京写字楼市场季度研究</h2>
                  <p className={styles.leadSummary}>
                    需求持续释放，集中供应推高空置压力。完整呈现 2026 Q2 与 Q3 正式披露对比、8 大核心片区空间分化、未来三年新增供应及重点片区项目档案。
                  </p>
                </div>

                <div className={styles.leadMetrics}>
                  <div>
                    <span className={styles.leadMetricValue}>199.66 元</span>
                    <span className={styles.leadMetricLabel}>净有效租金 / ㎡ / 月</span>
                  </div>
                  <div>
                    <span className={styles.leadMetricValue}>19.8%</span>
                    <span className={styles.leadMetricLabel}>全市甲级空置率</span>
                  </div>
                  <div>
                    <span className={styles.leadMetricValue}>15.1 万㎡</span>
                    <span className={styles.leadMetricLabel}>本季净吸纳量</span>
                  </div>
                </div>

                <div className={styles.leadActions}>
                  <Link href="/quarterly-research/v2" className={styles.primaryBtn}>
                    阅读本期季报 →
                  </Link>
                  <Link href="/quarterly-research" className={styles.quietLink}>
                    对照旧版报告
                  </Link>
                </div>
              </div>
            </article>
          ) : (
            <article className={styles.leadCover}>
              <div className={styles.leadPhotoWrap}>
                <Image
                  src="/occupier-insights/office-workplace-panorama.webp"
                  alt="现代企业协作型办公空间实景"
                  width={1200}
                  height={800}
                  unoptimized
                  className={styles.leadPhoto}
                />
              </div>
              <div className={styles.leadBody}>
                <div>
                  <span className={styles.leadMeta}>2026 专题洞察 · 全员可阅</span>
                  <h2 className={styles.leadTitle}>中国企业办公需求洞察报告</h2>
                  <p className={styles.leadSummary}>
                    基于 205 家受访企业实证调研：71.6% 仍将办公场所视为核心战略支点。按三大行业切换北京看房优先级，并附交互式选址核验清单。
                  </p>
                </div>

                <div className={styles.leadMetrics}>
                  <div>
                    <span className={styles.leadMetricValue}>71.6%</span>
                    <span className={styles.leadMetricLabel}>处于优化与整合阶段</span>
                  </div>
                  <div>
                    <span className={styles.leadMetricValue}>205 家</span>
                    <span className={styles.leadMetricLabel}>有效企业样本</span>
                  </div>
                  <div>
                    <span className={styles.leadMetricValue}>3 大行业</span>
                    <span className={styles.leadMetricLabel}>北京看房优先级</span>
                  </div>
                </div>

                <div className={styles.leadActions}>
                  <Link href="/occupier-insights/v2" className={styles.primaryBtn}>
                    阅读新版数字杂志 →
                  </Link>
                  <Link href="/occupier-insights" className={styles.quietLink}>
                    对照旧版
                  </Link>
                </div>
              </div>
            </article>
          )}

          {/* Balanced 2-Column Editorial Companions */}
          <div className={styles.companionGrid}>
            {payload.canAccessQuarterly && (
              <article className={styles.companionCard}>
                <div className={styles.companionPhotoWrap}>
                  <Image
                    src="/occupier-insights/office-workplace-panorama.webp"
                    alt="企业办公空间场景"
                    width={600}
                    height={400}
                    unoptimized
                    className={styles.companionPhoto}
                  />
                </div>
                <div className={styles.companionBody}>
                  <div>
                    <h3 className={styles.companionTitle}>中国企业办公需求洞察报告</h3>
                    <p className={styles.companionDesc}>
                      205 家受访企业实证发现：71.6% 仍将办公场所视为核心战略支点，附三大行业北京看房优先级与可复制决策清单。
                    </p>
                  </div>
                  <div className={styles.companionFooter}>
                    <Link href="/occupier-insights/v2" className={styles.inlineAction}>
                      阅读新版数字杂志 →
                    </Link>
                    <Link href="/occupier-insights" className={styles.quietLink}>
                      旧版对照
                    </Link>
                  </div>
                </div>
              </article>
            )}

            <article className={styles.companionCard}>
              <div className={styles.companionPhotoWrap}>
                <Image
                  src="/occupier-insights/office-cover.webp"
                  alt="北京核心商务区建筑外立面"
                  width={600}
                  height={400}
                  unoptimized
                  className={styles.companionPhoto}
                />
              </div>
              <div className={styles.companionBody}>
                <div>
                  <h3 className={styles.companionTitle}>北京 16 区办公市场深层图鉴</h3>
                  <p className={styles.companionDesc}>
                    横向对比北京 16 个核心商务区与产业园的租金、空置率与存量基准，一键下钻单栋楼宇的资产研究档案与未来供应。
                  </p>
                </div>
                <div className={styles.companionFooter}>
                  <Link href="/research/submarkets" className={styles.inlineAction}>
                    进入 16 区市场图鉴 →
                  </Link>
                  <Link href="/map" className={styles.quietLink}>
                    打开楼宇地图
                  </Link>
                </div>
              </div>
            </article>

            {!payload.canAccessQuarterly && (
              <article className={styles.companionCard}>
                <div className={styles.companionPhotoWrap}>
                  <Image
                    src="/occupier-insights/office-district.webp"
                    alt="北京商务区写字楼建筑群"
                    width={600}
                    height={400}
                    unoptimized
                    className={styles.companionPhoto}
                  />
                </div>
                <div className={styles.companionBody}>
                  <div>
                    <h3 className={styles.companionTitle}>北京写字楼市场季度研究</h3>
                    <p className={styles.companionDesc}>
                      涵盖甲级、乙级与产业园季度核心口径与 8 大片区走势。该刊物当前仅限管理员访问，如需开通请联系管理员授权。
                    </p>
                  </div>
                  <div className={styles.companionFooter}>
                    <span className={styles.quietLink} style={{ padding: 0 }}>
                      仅限管理员访问
                    </span>
                  </div>
                </div>
              </article>
            )}
          </div>
        </section>

        {/* AI Special Research Reports — Clean Editorial Index */}
        <section id="hub-ai" className={styles.section}>
          <div className={styles.sectionHeader}>
            <div>
              <h2 className={styles.sectionTitle}>专题智能研报</h2>
              <p className={styles.sectionSub}>
                基于在管数据库实时生成，按研究议题自动匹配图表与楼宇清单
              </p>
            </div>
            <Link href="/intelligence" className={styles.primaryBtn}>
              发起新的 AI 研究提问 →
            </Link>
          </div>

          <div className={styles.controlsBar}>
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
          </div>

          {filteredAiReports.length === 0 ? (
            <div className={styles.emptyPanel}>
              <div>
                <strong>该分类下暂无个人研究会话</strong>
                <p className={styles.sectionSub}>
                  前往 AI 业务智能提出区域对比、选址或供应问题后，即可一键转为完整网页研报。
                </p>
              </div>
              <Link href="/intelligence" className={styles.inlineAction}>
                前往 AI 业务智能 →
              </Link>
            </div>
          ) : (
            <div className={styles.indexSheet}>
              {filteredAiReports.map(item => (
                <Link
                  key={item.id}
                  href={`/research/ai/${encodeURIComponent(item.id)}`}
                  className={styles.indexRow}
                >
                  <span className={styles.indexCategory}>
                    {item.sourceKind === 'v2_conversation' ? '我的会话' : item.tag}
                  </span>
                  <div className={styles.indexMain}>
                    <h3 className={styles.indexTitle}>{item.title}</h3>
                    <p className={styles.indexSummary}>{item.question}</p>
                  </div>
                  <div className={styles.indexTrail}>
                    <span className={styles.indexDate}>{item.updatedAt.slice(0, 10)}</span>
                    <span className={styles.indexArrow}>阅读研报 →</span>
                  </div>
                </Link>
              ))}
            </div>
          )}
        </section>

        {/* Submarket Quick Directory */}
        <section id="hub-submarkets" className={styles.section}>
          <div className={styles.submarketBand}>
            <div>
              <h2 className={styles.sectionTitle}>重点商圈市场图鉴直达</h2>
              <p className={styles.sectionSub}>按北京核心办公商圈快速进入对应片区深研与在管楼宇名录</p>
            </div>
            <div className={styles.submarketStrip}>
              {payload.quickSubmarkets.map(sub => (
                <Link
                  key={sub}
                  href={`/research/submarkets?submarket=${encodeURIComponent(sub)}`}
                  className={styles.submarketPill}
                >
                  {sub} →
                </Link>
              ))}
            </div>
          </div>

          <footer className={styles.footer}>
            <span>高力国际北京研究部 · 商业地产研究出版</span>
            <span>数据口径与原始出处随每篇研报附录同步保留</span>
          </footer>
        </section>
      </main>
    </div>
  );
}
