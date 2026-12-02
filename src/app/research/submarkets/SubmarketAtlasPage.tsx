'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useAppSession } from '@/src/components/SessionProvider';
import { PitchHandoffLink, usePitchHandoffEnabled } from '@/src/components/pitch/PitchHandoffLink';
import {
  ReportProvenanceAppendix,
  ReportTocDrawer,
  ReportTopBar,
} from '@/src/components/research-studio/ReportChrome';
import { withImpersonationHeaders } from '@/src/services/impersonationHeaders';
import {
  trackReportDisplayed,
  trackReportInteraction,
  type ReportDocumentDescriptor,
} from '@/src/lib/research-studio/contract';
import { useActiveReportScene } from '@/src/lib/research-studio/useActiveReportScene';
import type {
  BeijingSubmarketAtlasPayload,
  SubmarketAtlasEntry,
} from '@/src/lib/research-studio/atlasTypes';
import styles from './atlas.module.css';

const ATLAS_SCENES = [
  { id: 'atlas-overview', shortLabel: '01 16区图鉴', fullLabel: '01 北京 16 区办公市场格局总览' },
  { id: 'atlas-focus', shortLabel: '02 分区深研', fullLabel: '02 当前选中子市场深层研报' },
  { id: 'atlas-buildings', shortLabel: '03 代表楼宇', fullLabel: '03 子市场代表楼宇与资产档案入口' },
  { id: 'atlas-compare', shortLabel: '04 全量对照', fullLabel: '04 16 区横向对照表与数据口径' },
] as const;

type ProductFilter = 'all' | 'office' | 'mixed' | 'park';
type AtlasMetric = 'rent' | 'vacancy' | 'stock';

function marketTypeLabel(type: SubmarketAtlasEntry['marketType']): string {
  if (type === 'park') return '产业园';
  if (type === 'mixed') return '商办混合';
  return '写字楼';
}

function formatWanSqm(sqm: number): string {
  if (!sqm) return '0';
  return `${(sqm / 10000).toFixed(1)} 万㎡`;
}

export function SubmarketAtlasPage() {
  const { session, status } = useAppSession();
  const pitchEnabled = usePitchHandoffEnabled();
  const searchParams = useSearchParams();
  const initialParam = searchParams.get('submarket');

  const allowed =
    status === 'authenticated'
    && Boolean(session?.session.access_token)
    && !session?.user.app_metadata?.must_change_password;
  const token = allowed ? session?.session.access_token : undefined;

  const [payload, setPayload] = useState<BeijingSubmarketAtlasPayload | null>(null);
  const [error, setError] = useState<string>('');
  const [productFilter, setProductFilter] = useState<ProductFilter>('all');
  const [metric, setMetric] = useState<AtlasMetric>('rent');
  const [selectedSubmarket, setSelectedSubmarket] = useState<string>(initialParam || 'CBD');
  const [buildingSort, setBuildingSort] = useState<'area' | 'rent' | 'vacancy'>('area');
  const [activeScene, setActiveScene] = useState<string>('atlas-overview');
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [appendixOpen, setAppendixOpen] = useState(false);

  const sceneIds = useMemo(() => ATLAS_SCENES.map(s => s.id), []);
  useActiveReportScene(sceneIds, setActiveScene, Boolean(payload));

  const descriptor: ReportDocumentDescriptor = useMemo(
    () => ({
      id: 'beijing-16-submarkets-atlas',
      edition: payload?.generatedAt.slice(0, 10) || 'live',
      kind: 'submarket-atlas',
      moduleName: 'map',
      readingEntry: 'submarket',
      title: '北京 16 区办公市场图鉴',
      shortTitle: '北京 16 区图鉴',
      accessScope: 'authenticated',
      scenes: ATLAS_SCENES,
      provenance: {
        status: 'reported',
        scopeStatement: '北京 16 个跟踪办公与产业园子市场',
        sourceLabel: '高力国际在管楼宇库与锁定季度正式指标',
        limitations: [
          '仅汇总已锁定且非草稿的正式季度指标；样本不足或无指标的子市场如实显示缺项。',
          '写字楼市场与产业园市场分别统计基准，不混口径对比。',
        ],
      },
      evidenceDigest: payload?.evidence.digest,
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
        const res = await fetch('/api/research/submarkets', {
          headers: withImpersonationHeaders({ Authorization: `Bearer ${token}` }),
          signal: controller.signal,
          cache: 'no-store',
        });
        if (!res.ok) throw new Error(res.status === 403 ? '当前账号无权查看市场图鉴。' : '市场图鉴暂时无法加载，请重试。');
        const data = (await res.json()) as { payload?: BeijingSubmarketAtlasPayload };
        if (stopped || !data.payload) return;
        setPayload(data.payload);
        setError('');
        if (initialParam && data.payload.submarkets.some(s => s.submarket === initialParam)) {
          setSelectedSubmarket(initialParam);
        }
        if (!loggedRef.current) {
          loggedRef.current = true;
          trackReportDisplayed(
            {
              ...descriptor,
              edition: data.payload.generatedAt.slice(0, 10),
              evidenceDigest: data.payload.evidence.digest,
            },
            true,
            'v2_atlas',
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
  }, [allowed, token, initialParam]);

  const jumpToScene = (id: string) => {
    setActiveScene(id);
    setDrawerOpen(false);
    trackReportInteraction(descriptor, allowed && Boolean(payload), id, 'anchor_jump', 'v2_atlas');
    const el = document.getElementById(id);
    if (el && typeof el.scrollIntoView === 'function') {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  if (!allowed) {
    return (
      <main className={styles.statusPage}>
        <h1>北京 16 区办公市场图鉴</h1>
        <p>{status === 'loading' ? '正在确认登录状态…' : '请先登录平台账号以查看北京 16 区深层研究图鉴。'}</p>
        <Link href={status === 'unauthenticated' ? '/login' : '/'} className={styles.statusLink}>
          {status === 'unauthenticated' ? '前往登录' : '返回首页'}
        </Link>
      </main>
    );
  }

  if (!payload) {
    return (
      <main className={styles.statusPage}>
        <h1>北京 16 区办公市场图鉴</h1>
        <p role="status">{error || '正在汇总 16 个子市场的最新正式指标…'}</p>
        <Link href="/map" className={styles.statusLink}>
          返回楼宇地图
        </Link>
      </main>
    );
  }

  const filteredSubmarkets = payload.submarkets.filter(item =>
    productFilter === 'all' ? true : item.marketType === productFilter,
  );
  const current =
    payload.submarkets.find(s => s.submarket === selectedSubmarket) ?? payload.submarkets[0];

  const maxMetricVal = Math.max(
    1,
    ...payload.submarkets.map(s =>
      metric === 'rent' ? s.avgRent ?? 0 : metric === 'vacancy' ? s.avgVacancyRate ?? 0 : s.totalStockSqm,
    ),
  );

  const sortedBuildings = [...current.buildings].sort((a, b) => {
    if (buildingSort === 'rent') return (b.rent ?? -Infinity) - (a.rent ?? -Infinity);
    if (buildingSort === 'vacancy') return (b.vacancyRate ?? -Infinity) - (a.vacancyRate ?? -Infinity);
    return (b.totalAreaSqm ?? 0) - (a.totalAreaSqm ?? 0);
  });

  const benchmark = current.marketType === 'park' ? payload.parkBenchmark : payload.officeBenchmark;
  const rentDiff =
    current.avgRent !== null && benchmark.avgRent !== null
      ? Number((current.avgRent - benchmark.avgRent).toFixed(1))
      : null;
  const vacDiff =
    current.avgVacancyRate !== null && benchmark.avgVacancyRate !== null
      ? Number((current.avgVacancyRate - benchmark.avgVacancyRate).toFixed(1))
      : null;

  return (
    <div className={styles.page}>
      <ReportTopBar
        title="北京 16 区市场图鉴"
        homeHref="/research"
        homeLabel="← 报告中心"
        scenes={ATLAS_SCENES}
        activeScene={activeScene}
        onJumpScene={jumpToScene}
        drawerOpen={drawerOpen}
        onOpenDrawer={() => setDrawerOpen(true)}
        actions={
          <>
            <Link href="/map" className={`${styles.subtleLink} ${styles.desktopOnly}`}>
              打开地图
            </Link>
            <Link href="/quarterly-research/v2" className={`${styles.subtleLink} ${styles.desktopOnly}`}>
              季度研究
            </Link>
          </>
        }
      />

      <ReportTocDrawer
        open={drawerOpen}
        title="北京 16 区办公市场图鉴 · 目录"
        scenes={ATLAS_SCENES}
        extraItems={[{ id: 'scene-appendix', label: '附录：数据口径与 V2 证据校验' }]}
        onJumpScene={jumpToScene}
        onClose={() => setDrawerOpen(false)}
        footerLinks={
          <>
            <Link href="/research" className={styles.subtleLink} style={{ padding: 0 }}>
              返回研究报告中心
            </Link>
            <Link href="/map" className={styles.subtleLink} style={{ padding: 0 }}>
              返回北京楼宇地图
            </Link>
            <Link href="/quarterly-research/v2" className={styles.subtleLink} style={{ padding: 0 }}>
              查看 2026Q3 季度研究报告
            </Link>
            <Link href="/" className={styles.subtleLink} style={{ padding: 0 }}>
              返回平台首页
            </Link>
          </>
        }
      />

      <main className={styles.main}>
        {/* 01 16-Submarket Atlas Overview */}
        <section id="atlas-overview" className={styles.section}>
          <div className={styles.sectionHeader}>
            <div className={styles.headingGroup}>
              <span className={styles.kickerBrand}>北京办公市场图鉴 · 全域 16 子市场</span>
              <h1 className={styles.heroTitle}>按写字楼与产业园属性，看清北京 16 区格局。</h1>
              <p className={styles.lead}>
                与季度报告的 8 大甲级核心区口径区分，本图鉴覆盖系统内全部 16 个写字楼及产业园子市场；点击任意片区即可展开深研与代表楼宇档案。
              </p>
            </div>

            <div className={styles.toolbar}>
              <div className={styles.segmented} role="group" aria-label="市场类型筛选">
                {(
                  [
                    ['all', `全部（${payload.submarkets.length}）`],
                    ['office', '写字楼'],
                    ['mixed', '商办混合'],
                    ['park', '产业园'],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    className={`${styles.segmentBtn} ${productFilter === key ? styles.segmentBtnActive : ''}`}
                    onClick={() => setProductFilter(key)}
                  >
                    {label}
                  </button>
                ))}
              </div>

              <div className={styles.segmented} role="group" aria-label="图鉴指标">
                {(
                  [
                    ['rent', '净有效租金'],
                    ['vacancy', '空置率'],
                    ['stock', '在管体量'],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    className={`${styles.segmentBtn} ${metric === key ? styles.segmentBtnActive : ''}`}
                    onClick={() => setMetric(key)}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className={styles.benchmarkStrip}>
            <span>
              在管跟踪总楼宇：<strong>{payload.totalBuildings}</strong> 栋
            </span>
            <span>
              全市写字楼基准：均租{' '}
              <strong>{payload.officeBenchmark.avgRent != null ? `${payload.officeBenchmark.avgRent} 元` : '—'}</strong>{' '}
              · 空置率{' '}
              <strong>
                {payload.officeBenchmark.avgVacancyRate != null ? `${payload.officeBenchmark.avgVacancyRate}%` : '—'}
              </strong>
            </span>
            <span>
              全市产业园基准：均租{' '}
              <strong>{payload.parkBenchmark.avgRent != null ? `${payload.parkBenchmark.avgRent} 元` : '—'}</strong>{' '}
              · 空置率{' '}
              <strong>
                {payload.parkBenchmark.avgVacancyRate != null ? `${payload.parkBenchmark.avgVacancyRate}%` : '—'}
              </strong>
            </span>
          </div>

          <div className={styles.atlasGrid} role="list" aria-label="北京16区图鉴网格">
            {filteredSubmarkets.map(entry => {
              const isSelected = entry.submarket === current.submarket;
              const rawVal =
                metric === 'rent'
                  ? entry.avgRent ?? 0
                  : metric === 'vacancy'
                    ? entry.avgVacancyRate ?? 0
                    : entry.totalStockSqm;
              const pct = Math.min(100, (rawVal / maxMetricVal) * 100);
              const badgeClass =
                entry.marketType === 'park'
                  ? styles.typeBadgePark
                  : entry.marketType === 'mixed'
                    ? styles.typeBadgeMixed
                    : styles.typeBadgeOffice;

              return (
                <button
                  key={entry.submarket}
                  type="button"
                  className={`${styles.atlasTile} ${isSelected ? styles.atlasTileSelected : ''}`}
                  aria-pressed={isSelected}
                  onClick={() => {
                    setSelectedSubmarket(entry.submarket);
                    trackReportInteraction(descriptor, true, 'atlas-focus', `select_${entry.submarket}`, 'v2_atlas');
                  }}
                >
                  <div className={styles.tileTop}>
                    <span className={styles.tileName}>{entry.submarket}</span>
                    <span className={`${styles.typeBadge} ${badgeClass}`}>
                      {marketTypeLabel(entry.marketType)}
                    </span>
                  </div>

                  <div className={styles.tileMetrics}>
                    <span>{entry.buildingCount} 栋跟踪</span>
                    <span>
                      {entry.avgRent != null ? `${entry.avgRent}元` : '租金缺'} ·{' '}
                      {entry.avgVacancyRate != null ? `${entry.avgVacancyRate}%` : '空置缺'}
                    </span>
                  </div>

                  <div className={styles.tileBarTrack} aria-hidden="true">
                    <div className={styles.tileBarFill} style={{ width: `${pct}%` }} />
                  </div>
                </button>
              );
            })}
          </div>
        </section>

        {/* 02 Focused Submarket Deep-Dive */}
        <section id="atlas-focus" className={`${styles.section} ${styles.sectionDivider}`}>
          <div className={styles.sectionHeader}>
            <div className={styles.headingGroup}>
              <span className={styles.kicker}>
                02 · 分区深层研报 · {marketTypeLabel(current.marketType)}市场
                {current.latestPeriod ? ` · 最新正式期间 ${current.latestPeriod}` : ''}
              </span>
              <h2 className={styles.sectionTitle}>
                {current.submarket}：{current.positioning}
              </h2>
            </div>

            <div className={styles.toolbar}>
              {pitchEnabled && (
                <PitchHandoffLink
                  source={{ kind: 'submarket', key: current.submarket }}
                  className={styles.subtleLink}
                  label={`将 ${current.submarket} 加入 Pitch`}
                />
              )}
              <Link href="/map" className={styles.subtleLink}>
                在地图中定位 →
              </Link>
            </div>
          </div>

          <div className={styles.kpiStrip}>
            <div className={styles.kpiCell}>
              <span className={styles.kicker}>在管楼宇与体量</span>
              <span className={styles.kpiValue}>{current.buildingCount} 栋</span>
              <span className={styles.kicker}>
                总面积 {formatWanSqm(current.totalStockSqm)}（写字楼 {current.officeCount} / 产业园 {current.parkCount}）
              </span>
            </div>

            <div className={styles.kpiCell}>
              <span className={styles.kicker}>加权净有效租金</span>
              <span className={styles.kpiValue}>
                {current.avgRent != null ? `${current.avgRent} 元/㎡/月` : '暂缺'}
              </span>
              <span className={styles.kicker}>
                有效样本 {current.rentSampleCount} 栋
                {rentDiff !== null ? ` · 较同类基准 ${rentDiff > 0 ? '+' : ''}${rentDiff} 元` : ''}
              </span>
            </div>

            <div className={styles.kpiCell}>
              <span className={styles.kicker}>加权空置率</span>
              <span className={styles.kpiValue}>
                {current.avgVacancyRate != null ? `${current.avgVacancyRate}%` : '暂缺'}
              </span>
              <span className={styles.kicker}>
                有效样本 {current.vacancySampleCount} 栋
                {vacDiff !== null ? ` · 较同类基准 ${vacDiff > 0 ? '+' : ''}${vacDiff}pct` : ''}
              </span>
            </div>

            <div className={styles.kpiCell}>
              <span className={styles.kicker}>待入市未来供应</span>
              <span className={styles.kpiValue}>{current.futureSupplyCount} 个项目</span>
              <span className={styles.kicker}>
                合计体量 {current.futureSupplySqm > 0 ? formatWanSqm(current.futureSupplySqm) : '暂无披露面积'}
              </span>
            </div>
          </div>

          <div className={styles.panel}>
            {current.profilePublished && (current.overview || current.industries || current.transport || current.policies.length > 0) ? (
              <div className={styles.editorialGrid}>
                {current.overview && (
                  <div className={styles.editorialCard}>
                    <strong>片区概况</strong>
                    <span>{current.overview}</span>
                  </div>
                )}
                {current.industries && (
                  <div className={styles.editorialCard}>
                    <strong>主导产业与租户结构</strong>
                    <span>{current.industries}</span>
                  </div>
                )}
                {current.transport && (
                  <div className={styles.editorialCard}>
                    <strong>轨道与通达条件</strong>
                    <span>{current.transport}</span>
                  </div>
                )}
                {current.policies.length > 0 && (
                  <div className={styles.editorialCard}>
                    <strong>片区政策要点（{current.policies.length}）</strong>
                    {current.policies.slice(0, 3).map(policy => (
                      <div key={policy.title}>
                        <strong>{policy.title}</strong>（{policy.issuer} · {policy.asOf}）：{policy.summary}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ) : (
              <div className={styles.noticeBox}>
                <strong>{current.submarket}</strong> 暂未发布人工编辑的深度片区简报；当前仅基于数据库已锁定正式季度指标呈现，绝不自动编造片区观点或政策说明。
              </div>
            )}
          </div>
        </section>

        {/* 03 Representative Buildings -> Asset Research Dossier */}
        <section id="atlas-buildings" className={`${styles.section} ${styles.sectionDivider}`}>
          <div className={styles.sectionHeader}>
            <div className={styles.headingGroup}>
              <span className={styles.kicker}>03 · 代表楼宇与专业资产研究档案</span>
              <h2 className={styles.sectionTitle}>
                {current.submarket} 在管楼宇（{current.buildings.length} 栋）
              </h2>
            </div>

            <div className={styles.segmented} role="group" aria-label="楼宇排序">
              {(
                [
                  ['area', '按面积排序'],
                  ['rent', '按租金排序'],
                  ['vacancy', '按空置率排序'],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  className={`${styles.segmentBtn} ${buildingSort === key ? styles.segmentBtnActive : ''}`}
                  onClick={() => setBuildingSort(key)}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {sortedBuildings.length === 0 ? (
            <div className={styles.noticeBox}>当前角色权限下该子市场暂无可见跟踪楼宇样本。</div>
          ) : (
            <div className={styles.tableWrap}>
              <table className={styles.dataTable}>
                <thead>
                  <tr>
                    <th>楼宇名称</th>
                    <th>等级</th>
                    <th>体量（㎡）</th>
                    <th>最新净有效租金</th>
                    <th>空置率</th>
                    <th>最近期间</th>
                    <th>资产研究入口</th>
                  </tr>
                </thead>
                <tbody>
                  {sortedBuildings.slice(0, 30).map(b => (
                    <tr key={b.id}>
                      <td>
                        <strong>{b.name}</strong>
                      </td>
                      <td>{b.grade || '—'}</td>
                      <td>{b.totalAreaSqm ? Math.round(b.totalAreaSqm).toLocaleString('zh-CN') : '—'}</td>
                      <td>{b.rent != null ? `${b.rent} 元` : '—'}</td>
                      <td>{b.vacancyRate != null ? `${b.vacancyRate}%` : '—'}</td>
                      <td>{b.latestPeriod || '—'}</td>
                      <td>
                        <div className={styles.actionCell}>
                          <Link href={`/research/buildings/${b.id}`} className={styles.subtleLink} style={{ padding: 0 }}>
                            查看资产档案 →
                          </Link>
                          <Link href={`/map?building=${b.id}`} className={styles.subtleLink} style={{ padding: 0 }}>
                            地图
                          </Link>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {/* 04 16-Submarket Full Comparison Table + Shared Provenance Appendix */}
        <section id="atlas-compare" className={`${styles.section} ${styles.sectionDivider}`}>
          <div className={styles.headingGroup}>
            <span className={styles.kicker}>04 · 全市 16 区横向对照</span>
            <h2 className={styles.sectionTitle}>写字楼核心区与产业园全量指标一览</h2>
          </div>

          <div className={styles.tableWrap}>
            <table className={styles.dataTable}>
              <thead>
                <tr>
                  <th>子市场</th>
                  <th>属性</th>
                  <th>在管楼宇</th>
                  <th>总面积</th>
                  <th>加权租金（元/㎡/月）</th>
                  <th>加权空置率</th>
                  <th>待入市项目</th>
                  <th>样本状态</th>
                </tr>
              </thead>
              <tbody>
                {payload.submarkets.map(entry => (
                  <tr
                    key={entry.submarket}
                    className={entry.submarket === current.submarket ? styles.rowSelected : undefined}
                    style={{ cursor: 'pointer' }}
                    onClick={() => setSelectedSubmarket(entry.submarket)}
                  >
                    <td>
                      <strong>{entry.submarket}</strong>
                    </td>
                    <td>{marketTypeLabel(entry.marketType)}</td>
                    <td>{entry.buildingCount}</td>
                    <td>{formatWanSqm(entry.totalStockSqm)}</td>
                    <td>{entry.avgRent != null ? entry.avgRent : '—'}</td>
                    <td>{entry.avgVacancyRate != null ? `${entry.avgVacancyRate}%` : '—'}</td>
                    <td>{entry.futureSupplyCount}</td>
                    <td>{entry.sampleStatus === 'sufficient' ? '正式样本' : entry.sampleStatus === 'sparse' ? '样本偏少' : '暂无样本'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <ReportProvenanceAppendix
            title="数据口径与 V2 证据包校验"
            subtitle={`已校验 16 个子市场证据快照 · ${payload.evidence.packageId.slice(0, 18)}…`}
            open={appendixOpen}
            openLabel="展开数据口径与证据核验"
            closeLabel="收起数据口径与证据核验"
            onToggle={() => setAppendixOpen(v => !v)}
          >
            <div style={{ fontSize: 13, color: 'var(--rs-ink-muted)', display: 'flex', flexDirection: 'column', gap: 6 }}>
              <div>• 统计口径：全部指标仅取自数据库已锁定且非草稿的正式季度记录，按楼宇建筑面积加权计算。</div>
              <div>• 产品隔离：写字楼（甲/乙级）与产业园分开统计同类基准；商办混合片区（望京-酒仙桥）在明细中同时标出写字楼与产业园栋数。</div>
              <div>
                • 证据包验真：{payload.evidence.version} · {payload.evidence.verified ? 'SHA-256 摘要校验通过' : '未验证'} · 共 {payload.evidence.itemCount} 组子市场证据条目。
              </div>
            </div>
          </ReportProvenanceAppendix>

          <footer className={styles.footer}>
            <div>
              <strong>北京 16 区办公市场深层研究图鉴</strong> · 高力国际北京办公楼市场数据平台
            </div>
          </footer>
        </section>
      </main>
    </div>
  );
}
