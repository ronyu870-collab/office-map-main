'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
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
import type { BuildingAssetDossierPayload } from '@/src/lib/research-studio/atlasTypes';
import styles from './dossier.module.css';

const DOSSIER_SCENES = [
  { id: 'asset-overview', shortLabel: '01 资产快照', fullLabel: '01 资产识别与最新经营快照' },
  { id: 'asset-trend', shortLabel: '02 租空走势', fullLabel: '02 历史租金空置走势与同区位置' },
  { id: 'asset-specs', shortLabel: '03 建筑参数', fullLabel: '03 目录主档与楼书硬件参数' },
  { id: 'asset-media', shortLabel: '04 资料与图库', fullLabel: '04 已授权照片与招租资料目录' },
] as const;

function formatNum(value: number | null, suffix = ''): string {
  if (value === null || value === undefined) return '—';
  return `${Math.round(value).toLocaleString('zh-CN')}${suffix}`;
}

export function BuildingAssetDossier({ buildingId }: { buildingId: string }) {
  const { session, status } = useAppSession();
  const pitchEnabled = usePitchHandoffEnabled();

  const allowed =
    status === 'authenticated'
    && Boolean(session?.session.access_token)
    && !session?.user.app_metadata?.must_change_password;
  const token = allowed ? session?.session.access_token : undefined;

  const [payload, setPayload] = useState<BuildingAssetDossierPayload | null>(null);
  const [error, setError] = useState('');
  const [activeScene, setActiveScene] = useState<string>('asset-overview');
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [appendixOpen, setAppendixOpen] = useState(false);

  const sceneIds = useMemo(() => DOSSIER_SCENES.map(s => s.id), []);
  useActiveReportScene(sceneIds, setActiveScene, Boolean(payload));

  const descriptor: ReportDocumentDescriptor = useMemo(
    () => ({
      id: buildingId,
      edition: payload?.latestOperating.period || 'live',
      kind: 'building-dossier',
      moduleName: 'map',
      readingEntry: 'map_detail',
      title: payload ? `${payload.building.name} · 资产档案` : '办公资产研究档案',
      shortTitle: payload?.building.name || '资产档案',
      accessScope: 'authenticated',
      scenes: DOSSIER_SCENES,
      provenance: {
        status: 'reported',
        scopeStatement: '单栋跟踪楼宇正式季度指标与楼书档案',
        sourceLabel: 'buildings / building_metrics / building_brochure_data',
        limitations: ['目录字段与楼书字段分源列示，缺失项以“—”如实保留。'],
      },
      evidenceDigest: payload?.evidence.digest,
    }),
    [buildingId, payload],
  );

  const loggedRef = useRef(false);
  useEffect(() => {
    if (!allowed || !token) return;
    const controller = new AbortController();
    let stopped = false;

    async function load() {
      try {
        const res = await fetch(`/api/research/buildings/${encodeURIComponent(buildingId)}`, {
          headers: withImpersonationHeaders({ Authorization: `Bearer ${token}` }),
          signal: controller.signal,
          cache: 'no-store',
        });
        if (!res.ok) {
          throw new Error(
            res.status === 404
              ? '未找到该楼宇或不在当前账号可见范围内。'
              : res.status === 403
                ? '当前账号无权查看楼宇资产档案。'
                : '资产档案暂时无法加载，请重试。',
          );
        }
        const data = (await res.json()) as { payload?: BuildingAssetDossierPayload };
        if (stopped || !data.payload) return;
        setPayload(data.payload);
        setError('');
        if (!loggedRef.current) {
          loggedRef.current = true;
          trackReportDisplayed(
            {
              ...descriptor,
              edition: data.payload.latestOperating.period || 'live',
              title: `${data.payload.building.name} · 资产档案`,
              shortTitle: data.payload.building.name,
              evidenceDigest: data.payload.evidence.digest,
            },
            true,
            'v2_dossier',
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
  }, [allowed, token, buildingId]);

  const jumpToScene = (id: string) => {
    setActiveScene(id);
    setDrawerOpen(false);
    trackReportInteraction(descriptor, allowed && Boolean(payload), id, 'anchor_jump', 'v2_dossier');
    const el = document.getElementById(id);
    if (el && typeof el.scrollIntoView === 'function') {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  if (!allowed) {
    return (
      <main className={styles.statusPage}>
        <h1>办公资产研究档案</h1>
        <p>{status === 'loading' ? '正在确认登录状态…' : '请先登录平台账号查看楼宇资产研究档案。'}</p>
        <Link href={status === 'unauthenticated' ? '/login' : '/'} className={styles.statusLink}>
          {status === 'unauthenticated' ? '前往登录' : '返回首页'}
        </Link>
      </main>
    );
  }

  if (!payload) {
    return (
      <main className={styles.statusPage}>
        <h1>办公资产研究档案</h1>
        <p role="status">{error || '正在载入楼宇正式季度指标与楼书档案…'}</p>
        <Link href="/research/submarkets" className={styles.statusLink}>
          返回北京 16 区市场图鉴
        </Link>
      </main>
    );
  }

  const { building, latestOperating, peerComparison, history, brochureSpecs, photos, materials } = payload;

  // Dual-series SVG chart geometry for building history
  const chartW = 580;
  const chartH = 220;
  const padL = 46;
  const padR = 46;
  const padT = 24;
  const padB = 28;
  const rents = history.map(p => p.rent).filter((v): v is number => v !== null);
  const vacs = history.map(p => p.vacancyRate).filter((v): v is number => v !== null);
  const minRent = rents.length ? Math.floor((Math.min(...rents) - 15) / 10) * 10 : 100;
  const maxRent = rents.length ? Math.ceil((Math.max(...rents) + 15) / 10) * 10 : 350;
  const minVac = vacs.length ? Math.max(0, Math.floor((Math.min(...vacs) - 3) / 5) * 5) : 0;
  const maxVac = vacs.length ? Math.ceil((Math.max(...vacs) + 3) / 5) * 5 : 35;

  const xAt = (idx: number) =>
    history.length <= 1
      ? padL + (chartW - padL - padR) / 2
      : padL + (idx / (history.length - 1)) * (chartW - padL - padR);
  const yRent = (val: number) =>
    padT + ((maxRent - val) / (maxRent - minRent || 1)) * (chartH - padT - padB);
  const yVac = (val: number) =>
    padT + ((maxVac - val) / (maxVac - minVac || 1)) * (chartH - padT - padB);

  const rentPath = history
    .map((p, idx) => (p.rent !== null ? `${idx === 0 ? 'M' : 'L'}${xAt(idx).toFixed(1)} ${yRent(p.rent).toFixed(1)}` : ''))
    .filter(Boolean)
    .join(' ');
  const vacPath = history
    .map((p, idx) =>
      p.vacancyRate !== null ? `${idx === 0 ? 'M' : 'L'}${xAt(idx).toFixed(1)} ${yVac(p.vacancyRate).toFixed(1)}` : '',
    )
    .filter(Boolean)
    .join(' ');

  const maxPeerRent = Math.max(latestOperating.rent ?? 0, peerComparison.submarketAvgRent ?? 0, 1) * 1.15;
  const maxPeerVac = Math.max(latestOperating.vacancyRate ?? 0, peerComparison.submarketAvgVacancyRate ?? 0, 1) * 1.15;

  return (
    <div className={styles.page}>
      <ReportTopBar
        title={`${building.name} · 资产档案`}
        homeHref={`/research/submarkets?submarket=${encodeURIComponent(building.submarket)}`}
        homeLabel={`← ${building.submarket}图鉴`}
        scenes={DOSSIER_SCENES}
        activeScene={activeScene}
        onJumpScene={jumpToScene}
        drawerOpen={drawerOpen}
        onOpenDrawer={() => setDrawerOpen(true)}
        actions={
          <>
            {pitchEnabled && (
              <span className={styles.desktopOnly}>
                <PitchHandoffLink
                  source={{ kind: 'buildings', buildingIds: [building.id] }}
                  className={styles.subtleLink}
                  label="加入 Pitch"
                />
              </span>
            )}
            <Link href={`/map?building=${building.id}`} className={`${styles.subtleLink} ${styles.desktopOnly}`}>
              地图定位
            </Link>
          </>
        }
      />

      <ReportTocDrawer
        open={drawerOpen}
        title={`${building.name} · 档案目录`}
        scenes={DOSSIER_SCENES}
        extraItems={[{ id: 'scene-appendix', label: '附录：V2 证据包与数据边界' }]}
        onJumpScene={jumpToScene}
        onClose={() => setDrawerOpen(false)}
        footerLinks={
          <>
            <Link
              href={`/research/submarkets?submarket=${encodeURIComponent(building.submarket)}`}
              className={styles.subtleLink}
              style={{ padding: 0 }}
            >
              返回 {building.submarket} 子市场深研
            </Link>
            <Link href={`/map?building=${building.id}`} className={styles.subtleLink} style={{ padding: 0 }}>
              在地图中打开楼宇
            </Link>
            <Link href={`/stacking-plan/${building.id}`} className={styles.subtleLink} style={{ padding: 0 }}>
              打开 Stacking Plan
            </Link>
          </>
        }
      />

      <main className={styles.main}>
        {/* 01 Asset Identification & Snapshot */}
        <section id="asset-overview" className={styles.section}>
          <div className={styles.breadcrumb}>
            <Link href="/research/submarkets" className={styles.subtleLink} style={{ padding: 0 }}>
              北京 16 区图鉴
            </Link>
            <span>/</span>
            <Link
              href={`/research/submarkets?submarket=${encodeURIComponent(building.submarket)}`}
              className={styles.subtleLink}
              style={{ padding: 0 }}
            >
              {building.submarket}
            </Link>
            <span>/</span>
            <span>{building.name}</span>
          </div>

          <div className={styles.heroHeader}>
            <div className={styles.titleGroup}>
              <span className={styles.kickerBrand}>办公资产研究档案 · 锁定正式指标</span>
              <h1 className={styles.heroTitle}>{building.name}</h1>
              {building.nameEn && <span className={styles.kicker}>{building.nameEn}</span>}
              <div className={styles.tagRow}>
                <span className={styles.tagBrand}>{building.submarket}</span>
                {building.district && <span className={styles.tag}>{building.district}</span>}
                {building.grade && <span className={styles.tag}>{building.grade}</span>}
                {(building.leed || brochureSpecs.leed) && (
                  <span className={styles.tag}>{building.leed || brochureSpecs.leed}</span>
                )}
                {building.completionYear && <span className={styles.tag}>{building.completionYear} 年建成</span>}
              </div>
            </div>

            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
              {pitchEnabled && (
                <PitchHandoffLink
                  source={{ kind: 'buildings', buildingIds: [building.id] }}
                  className={styles.subtleLink}
                  label="将该楼宇加入 Pitch"
                />
              )}
              <Link href={`/stacking-plan/${building.id}`} className={styles.subtleLink}>
                Stacking Plan →
              </Link>
              <Link href={`/map?building=${building.id}`} className={styles.subtleLink}>
                在地图中定位 →
              </Link>
            </div>
          </div>

          <div className={styles.kpiStrip}>
            <div className={styles.kpiCell}>
              <span className={styles.kicker}>最新净有效租金</span>
              <span className={styles.kpiValue}>
                {latestOperating.rent != null ? `${latestOperating.rent} 元/㎡/月` : '—'}
              </span>
              <span className={styles.kicker}>
                {peerComparison.rentDiffVsSubmarket !== null
                  ? `较${peerComparison.productLabel}均值 ${peerComparison.rentDiffVsSubmarket > 0 ? '+' : ''}${peerComparison.rentDiffVsSubmarket} 元`
                  : '暂无同区对比差值'}
              </span>
            </div>

            <div className={styles.kpiCell}>
              <span className={styles.kicker}>最新空置率</span>
              <span className={styles.kpiValue}>
                {latestOperating.vacancyRate != null ? `${latestOperating.vacancyRate}%` : '—'}
              </span>
              <span className={styles.kicker}>
                {peerComparison.vacancyDiffVsSubmarketPct !== null
                  ? `较${peerComparison.productLabel}均值 ${peerComparison.vacancyDiffVsSubmarketPct > 0 ? '+' : ''}${peerComparison.vacancyDiffVsSubmarketPct}pct`
                  : '暂无同区对比差值'}
              </span>
            </div>

            <div className={styles.kpiCell}>
              <span className={styles.kicker}>在管总面积</span>
              <span className={styles.kpiValue}>{formatNum(latestOperating.totalAreaSqm, ' ㎡')}</span>
              <span className={styles.kicker}>
                {latestOperating.vacantAreaSqm != null
                  ? `空置面积约 ${formatNum(latestOperating.vacantAreaSqm, ' ㎡')}`
                  : '可租面积按目录口径'}
              </span>
            </div>

            <div className={styles.kpiCell}>
              <span className={styles.kicker}>最新正式锁定期间</span>
              <span className={styles.kpiValue}>{latestOperating.period || '—'}</span>
              <span className={styles.kicker}>历史正式季度共 {history.length} 期</span>
            </div>
          </div>
        </section>

        {/* 02 Historical Trend + Submarket Peer Benchmark */}
        <section id="asset-trend" className={`${styles.section} ${styles.sectionDivider}`}>
          <div>
            <span className={styles.kicker}>02 · 经营演变与市场相对位置</span>
            <h2 className={styles.sectionTitle}>锁定季度租金与空置率演进及同片区基准对照</h2>
          </div>

          <div className={styles.twoCol}>
            <div className={styles.panel}>
              <span className={styles.kicker}>历史正式季度走势（左轴：净有效租金 元/㎡/月 · 右轴：空置率 %）</span>
              {history.length >= 2 ? (
                <svg
                  viewBox={`0 0 ${chartW} ${chartH}`}
                  className={styles.chartSvg}
                  role="img"
                  aria-label={`${building.name} 历史租金与空置率走势图`}
                >
                  {[minRent, Math.round((minRent + maxRent) / 2), maxRent].map(t => (
                    <g key={`r-${t}`}>
                      <line x1={padL} y1={yRent(t)} x2={chartW - padR} y2={yRent(t)} stroke="#e7e4dc" />
                      <text x={padL - 8} y={yRent(t) + 4} textAnchor="end" fontSize="11" fill="#0a4a84">
                        {t}
                      </text>
                    </g>
                  ))}
                  {[minVac, Math.round((minVac + maxVac) / 2), maxVac].map(t => (
                    <text
                      key={`v-${t}`}
                      x={chartW - padR + 8}
                      y={yVac(t) + 4}
                      textAnchor="start"
                      fontSize="11"
                      fill="#a65233"
                    >
                      {t}%
                    </text>
                  ))}

                  {rentPath && <path d={rentPath} fill="none" stroke="#0a4a84" strokeWidth="2.4" />}
                  {vacPath && <path d={vacPath} fill="none" stroke="#a65233" strokeWidth="2.2" strokeDasharray="4 3" />}

                  {history.map((pt, idx) => (
                    <g key={pt.period}>
                      {pt.rent !== null && (
                        <circle cx={xAt(idx)} cy={yRent(pt.rent)} r="3.5" fill="#0a4a84" />
                      )}
                      {pt.vacancyRate !== null && (
                        <circle cx={xAt(idx)} cy={yVac(pt.vacancyRate)} r="3.5" fill="#a65233" />
                      )}
                      <text x={xAt(idx)} y={chartH - 6} textAnchor="middle" fontSize="11" fill="#5a636b">
                        {pt.period}
                      </text>
                    </g>
                  ))}
                </svg>
              ) : (
                <div className={styles.emptyNote}>
                  当前仅录入 {history.length} 期已锁定正式季度记录，暂不绘制多期折线。
                </div>
              )}
            </div>

            <div className={styles.panel}>
              <span className={styles.kickerBrand}>
                同片区相对位置 · {peerComparison.submarket}（{peerComparison.peerCount} 栋{peerComparison.productLabel}）
              </span>

              <div className={styles.peerMetric}>
                <div className={styles.peerRowTop}>
                  <span>本楼净有效租金</span>
                  <strong>{latestOperating.rent != null ? `${latestOperating.rent} 元` : '—'}</strong>
                </div>
                <div className={styles.barTrack}>
                  <div
                    className={styles.barBrand}
                    style={{ width: `${((latestOperating.rent ?? 0) / maxPeerRent) * 100}%` }}
                  />
                </div>
                <div className={styles.peerRowTop}>
                  <span className={styles.kicker}>{peerComparison.submarket} 同类均值</span>
                  <span>{peerComparison.submarketAvgRent != null ? `${peerComparison.submarketAvgRent} 元` : '—'}</span>
                </div>
                <div className={styles.barTrack}>
                  <div
                    className={styles.barMuted}
                    style={{ width: `${((peerComparison.submarketAvgRent ?? 0) / maxPeerRent) * 100}%` }}
                  />
                </div>
              </div>

              <div className={styles.peerMetric}>
                <div className={styles.peerRowTop}>
                  <span>本楼空置率</span>
                  <strong>{latestOperating.vacancyRate != null ? `${latestOperating.vacancyRate}%` : '—'}</strong>
                </div>
                <div className={styles.barTrack}>
                  <div
                    className={styles.barBrand}
                    style={{ width: `${((latestOperating.vacancyRate ?? 0) / maxPeerVac) * 100}%` }}
                  />
                </div>
                <div className={styles.peerRowTop}>
                  <span className={styles.kicker}>{peerComparison.submarket} 同类均值</span>
                  <span>
                    {peerComparison.submarketAvgVacancyRate != null ? `${peerComparison.submarketAvgVacancyRate}%` : '—'}
                  </span>
                </div>
                <div className={styles.barTrack}>
                  <div
                    className={styles.barMuted}
                    style={{ width: `${((peerComparison.submarketAvgVacancyRate ?? 0) / maxPeerVac) * 100}%` }}
                  />
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* 03 Architectural Specs Ledger (Catalog vs Brochure strictly separated) */}
        <section id="asset-specs" className={`${styles.section} ${styles.sectionDivider}`}>
          <div>
            <span className={styles.kicker}>03 · 硬件条件与楼书档案（单源列示，不跨源混写）</span>
            <h2 className={styles.sectionTitle}>目录主档与楼书技术参数对照</h2>
          </div>

          <div className={styles.equalTwoCol}>
            <div className={styles.panel}>
              <strong>目录主档字段（buildings）</strong>
              <div className={styles.specList}>
                <div className={styles.specRow}>
                  <span className={styles.specLabel}>行政区 / 子市场</span>
                  <span className={styles.specValue}>
                    {building.district || '—'} · {building.submarket}
                  </span>
                </div>
                <div className={styles.specRow}>
                  <span className={styles.specLabel}>资产等级</span>
                  <span className={styles.specValue}>{building.grade || '—'}</span>
                </div>
                <div className={styles.specRow}>
                  <span className={styles.specLabel}>目录地址</span>
                  <span className={styles.specValue}>{building.address || '—'}</span>
                </div>
                <div className={styles.specRow}>
                  <span className={styles.specLabel}>建成年份</span>
                  <span className={styles.specValue}>{building.completionYear || '—'}</span>
                </div>
                <div className={styles.specRow}>
                  <span className={styles.specLabel}>目录可租面积</span>
                  <span className={styles.specValue}>{formatNum(building.leasableAreaSqm, ' ㎡')}</span>
                </div>
                <div className={styles.specRow}>
                  <span className={styles.specLabel}>历史别名</span>
                  <span className={styles.specValue}>
                    {building.formerNames.length ? building.formerNames.join('、') : '—'}
                  </span>
                </div>
              </div>
            </div>

            <div className={styles.panel}>
              <strong>楼书提取参数（building_brochure_data）</strong>
              {brochureSpecs.available ? (
                <div className={styles.specList}>
                  <div className={styles.specRow}>
                    <span className={styles.specLabel}>总建面 / 办公建面</span>
                    <span className={styles.specValue}>
                      {formatNum(brochureSpecs.gfaTotalSqm, ' ㎡')} / {formatNum(brochureSpecs.gfaOfficeSqm, ' ㎡')}
                    </span>
                  </div>
                  <div className={styles.specRow}>
                    <span className={styles.specLabel}>标准层面积</span>
                    <span className={styles.specValue}>{formatNum(brochureSpecs.standardFloorAreaSqm, ' ㎡')}</span>
                  </div>
                  <div className={styles.specRow}>
                    <span className={styles.specLabel}>建筑高度 / 层数</span>
                    <span className={styles.specValue}>
                      {brochureSpecs.heightMeters != null ? `${brochureSpecs.heightMeters} m` : '—'} · 地上{' '}
                      {brochureSpecs.floorsAbove ?? '—'} 层 / 地下 {brochureSpecs.floorsBelow ?? '—'} 层
                    </span>
                  </div>
                  <div className={styles.specRow}>
                    <span className={styles.specLabel}>客梯 / 停车位</span>
                    <span className={styles.specValue}>
                      {brochureSpecs.elevators != null ? `${brochureSpecs.elevators} 部` : '—'} /{' '}
                      {formatNum(brochureSpecs.parkingSpaces, ' 个')}
                    </span>
                  </div>
                  <div className={styles.specRow}>
                    <span className={styles.specLabel}>轨交通达</span>
                    <span className={styles.specValue}>{brochureSpecs.metro || '—'}</span>
                  </div>
                  <div className={styles.specRow}>
                    <span className={styles.specLabel}>物业与绿色认证</span>
                    <span className={styles.specValue}>
                      {[brochureSpecs.propertyManagement, brochureSpecs.leed, brochureSpecs.well, brochureSpecs.greenStandard]
                        .filter(Boolean)
                        .join(' · ') || '—'}
                    </span>
                  </div>
                </div>
              ) : (
                <div className={styles.emptyNote}>该楼宇暂未入库结构化楼书提取参数，仅展示目录主档与锁定季度指标。</div>
              )}
            </div>
          </div>
        </section>

        {/* 04 Authorized Photos & Sales Materials */}
        <section id="asset-media" className={`${styles.section} ${styles.sectionDivider}`}>
          <div>
            <span className={styles.kicker}>04 · 已授权建筑照片与招租资料目录</span>
            <h2 className={styles.sectionTitle}>原始资料溯源入口</h2>
          </div>

          <div className={styles.equalTwoCol}>
            <div className={styles.panel}>
              <strong>已授权实景照片（{photos.length} 张）</strong>
              {photos.length > 0 ? (
                <div className={styles.mediaList}>
                  {photos.map(photo => (
                    <div key={photo.id} className={styles.mediaItem}>
                      <span>{photo.caption}</span>
                      <a href={photo.accessUrl} target="_blank" rel="noreferrer" className={styles.subtleLink} style={{ padding: 0 }}>
                        查看原图 →
                      </a>
                    </div>
                  ))}
                </div>
              ) : (
                <div className={styles.emptyNote}>暂未录入已授权实景照片，不使用占位图或外部网图。</div>
              )}
            </div>

            <div className={styles.panel}>
              <strong>招租楼书与销控资料（{materials.length} 份）</strong>
              {materials.length > 0 ? (
                <div className={styles.mediaList}>
                  {materials.map(mat => (
                    <div key={mat.id} className={styles.mediaItem}>
                      <span>{mat.title}</span>
                      <span className={styles.kicker}>{mat.kind}</span>
                    </div>
                  ))}
                </div>
              ) : (
                <div className={styles.emptyNote}>暂未录入状态就绪的招租资料。</div>
              )}
            </div>
          </div>

          <ReportProvenanceAppendix
            title="V2 证据包与资产口径说明"
            subtitle={`证据包 ${payload.evidence.packageId.slice(0, 18)}… · ${payload.evidence.verified ? '校验通过' : '未校验'}`}
            open={appendixOpen}
            openLabel="展开证据包核验信息"
            closeLabel="收起证据包核验信息"
            onToggle={() => setAppendixOpen(v => !v)}
          >
            <div style={{ fontSize: 13, color: 'var(--rs-ink-muted)', display: 'flex', flexDirection: 'column', gap: 6 }}>
              <div>• 全部经营数据仅取自已锁定非草稿季度记录，不混入草稿或未核验估算值。</div>
              <div>• 证据包版本：{payload.evidence.version} · 摘要：{payload.evidence.digest.slice(0, 24)}…</div>
            </div>
          </ReportProvenanceAppendix>

          <footer className={styles.footer}>
            <strong>{building.name} · 办公资产研究档案</strong> · 高力国际北京办公楼市场数据平台
          </footer>
        </section>
      </main>
    </div>
  );
}
