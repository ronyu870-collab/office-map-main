'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { useWorkspaceOrigin } from '@/src/components/WorkspaceTrail';
import { useAppSession } from '@/src/components/SessionProvider';
import { canReadQuarterlyResearch, researchEditions } from '@/src/config/quarterlyResearch';
import { useImpersonation } from '@/src/contexts/ImpersonationContext';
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
  }, [allowed, token, targetUserId]);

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
        <Link href={origin.href} className={styles.statusLink}>
          {origin.label}
        </Link>
      </main>
    );
  }

  const canAccessQuarterly = payload.canAccessQuarterly && canReadQuarterlyResearch(session?.role, isImpersonating);
  const filteredAiReports = payload.aiReports.filter(item => {
    if (aiFilter === 'all') return true;
    if (aiFilter === 'v2_conversation') return item.sourceKind === 'v2_conversation';
    return item.composition === aiFilter;
  });

  const conversationCount = payload.aiReports.filter(item => item.sourceKind === 'v2_conversation').length;
  const originPath = origin.href.split(/[?#]/, 1)[0];

  return (
    <div className={styles.page}>
      <ReportTopBar
        title="高力研究报告中心"
        homeHref={origin.href}
        homeLabel={origin.label}
        scenes={HUB_SCENES}
        activeScene={activeScene}
        onJumpScene={jumpToScene}
        drawerOpen={drawerOpen}
        onOpenDrawer={() => setDrawerOpen(true)}
        actions={
          <>
            <Link href="/intelligence" className={`${styles.quietLink} ${styles.desktopOnly}`}>
              AI 选址
            </Link>
            <Link href={origin.mapHref} className={`${styles.quietLink} ${styles.desktopOnly}`}>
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
            <Link href={origin.href} className={styles.quietLink} style={{ padding: 0 }}>
              {origin.label}
            </Link>
            {originPath !== '/intelligence' && <Link href="/intelligence" className={styles.quietLink} style={{ padding: 0 }}>
              进入 AI 选址
            </Link>}
            {originPath !== '/map' && <Link href={origin.mapHref} className={styles.quietLink} style={{ padding: 0 }}>
              打开北京楼宇地图
            </Link>}
            {originPath !== '/oss' && <Link href="/oss" className={styles.quietLink} style={{ padding: 0 }}>
              打开研究资料库
            </Link>}
          </>
        }
      />

      <main className={styles.main}>
        {/* Editorial Publications Cover & Companions */}
        <section id="hub-flagships" className={styles.section}>
          <article className={styles.leadCover}>
            <div className={styles.leadBody}>
              <p className={styles.leadMeta}>
                {canAccessQuarterly ? '2026 年第三季度' : '2026 年企业需求专题'}
              </p>
              <h1 className={styles.leadTitle} aria-label={canAccessQuarterly ? '北京写字楼市场季度研究' : '中国企业办公需求洞察'}>
                <span>{canAccessQuarterly ? '北京写字楼' : '中国企业'}</span>
                <span>{canAccessQuarterly ? '市场季度研究' : '办公需求洞察'}</span>
              </h1>
              <p className={styles.leadSummary}>
                {canAccessQuarterly
                  ? '新增供应 56.9 万㎡，净吸纳量 15.1 万㎡。集中交付推动全市甲级写字楼空置率升至 19.8%。'
                  : '中国大陆受访企业中，45.7% 处于优化阶段，25.9% 处于整合阶段。三类行业的选址清单帮助团队把调查结果用于北京看房。'}
              </p>
              <div className={styles.leadActions}>
                <Link
                  href={canAccessQuarterly ? '/quarterly-research/v2' : '/occupier-insights/v2'}
                  className={styles.primaryBtn}
                >
                  {canAccessQuarterly ? '阅读本期季报 →' : '阅读企业洞察 →'}
                </Link>
                {canAccessQuarterly ? (
                  <Link href={`/quarterly-research/compare?edition=${researchEditions[0]}`} className={styles.compareBtn}>新老对照</Link>
                ) : (
                  <Link href="/occupier-insights" className={styles.quietLink}>对照旧版</Link>
                )}
              </div>
              {canAccessQuarterly && (
                <div className={styles.legacyEditions}>
                  <span>老版本演示稿</span>
                  <div className={styles.legacyLinks}>
                    {researchEditions.map(edition => (
                      <Link key={edition} href={`/quarterly-research?edition=${edition}`}>
                        {edition.replace('Q', ' Q')} 老版本
                      </Link>
                    ))}
                  </div>
                </div>
              )}
            </div>
            <div className={styles.leadPhotoWrap}>
              <Image
                src={canAccessQuarterly ? '/occupier-insights/office-district.webp' : '/occupier-insights/office-workplace-panorama.webp'}
                alt=""
                loading="eager"
                width={1200}
                height={800}
                unoptimized
                className={styles.leadPhoto}
              />
            </div>
          </article>

          {/* Balanced 2-Column Editorial Companions */}
          <div className={styles.companionGrid}>
            {canAccessQuarterly && (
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
                      71.6% 的中国大陆受访企业处于优化或整合阶段。按行业查看北京选址时优先核验的条件。
                    </p>
                  </div>
                  <div className={styles.companionFooter}>
                    <Link href="/occupier-insights/v2" className={styles.inlineAction}>
                      阅读企业洞察 →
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
                  <h3 className={styles.companionTitle}>北京 16 个子市场图鉴</h3>
                  <p className={styles.companionDesc}>
                    查看各商务区和产业园的租金、空置率、存量与楼宇档案。
                  </p>
                </div>
                <div className={styles.companionFooter}>
                  <Link href="/research/submarkets" className={styles.inlineAction}>
                    查看子市场图鉴 →
                  </Link>
                  <Link href={origin.mapHref} className={styles.quietLink}>
                    打开楼宇地图
                  </Link>
                </div>
              </div>
            </article>

            {!canAccessQuarterly && (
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
                比较商圈表现，查看未来供应，或寻找符合条件的楼宇。
              </p>
            </div>
            <Link href="/intelligence" className={styles.primaryBtn}>
              进入 AI 选址 →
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
                  在首页提问后，可以在这里重读保存的研究会话。
                </p>
              </div>
              <Link href="/" className={styles.inlineAction}>
                返回首页提问 →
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
