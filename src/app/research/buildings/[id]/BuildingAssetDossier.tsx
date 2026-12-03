'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import Image from 'next/image';
import { useImpersonation } from '@/src/contexts/ImpersonationContext';
import { loadStoredBuildingPhoto } from '@/src/services/buildingPhotosClient';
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
import { formatResearchGrade } from '@/src/lib/research-studio/researchGrade';
import styles from './dossier.module.css';

const DOSSIER_SCENES = [
  { id: 'asset-overview', shortLabel: '楼宇概况', fullLabel: '楼宇概况与本季经营' },
  { id: 'asset-trend', shortLabel: '经营走势', fullLabel: '季度经营与同区比较' },
  { id: 'asset-specs', shortLabel: '建筑资料', fullLabel: '楼宇目录与楼书参数' },
  { id: 'asset-media', shortLabel: '照片与楼书', fullLabel: '实景照片与业主资料' },
] as const;

function format(value: number | null, suffix = '') {
  return value === null ? null : value.toLocaleString('zh-CN', { maximumFractionDigits: 2 }) + suffix;
}

type Fact = readonly [string, string | null];
function Facts({ rows }: { rows: Fact[] }) {
  const visible = rows.filter(([, value]) => value !== null && value !== '');
  return visible.length ? <dl className={styles.facts}>{visible.map(([label, value]) =>
    <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl> : <p className={styles.note}>暂无已披露资料。</p>;
}

type Photo = BuildingAssetDossierPayload['photos'][number];

function PhotoReader({ buildingId, photo }: { buildingId: string; photo: Photo }) {
  const [attempt, setAttempt] = useState(0);
  const [mode, setMode] = useState<'preview' | 'original'>('preview');
  const [picture, setPicture] = useState<{ url: string; preview: boolean; credit: string | null; source: string | null; license: string | null } | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    let objectUrl = '';
    loadStoredBuildingPhoto(buildingId, photo.id, controller.signal, mode).then(access => {
      if (controller.signal.aborted) return;
      if (access.previewBlob) objectUrl = URL.createObjectURL(access.previewBlob);
      const url = objectUrl || access.url;
      if (!url) throw new Error('照片暂不可读');
      setPicture({ url, preview: access.is_preview, credit: access.attribution_text || access.source_name, source: access.source_url, license: access.license_url ?? null });
    }).catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => { controller.abort(); if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [buildingId, photo.id, mode, attempt]);
  return <figure className={styles.photo}>
    {failed ? <p role="status">照片暂时无法显示。 <button type="button" onClick={() => { setFailed(false); setPicture(null); setAttempt(n => n + 1); }}>重试</button></p>
      : picture ? <Image src={picture.url} alt={photo.caption} width={900} height={560} unoptimized onError={() => setFailed(true)} />
      : <p role="status">正在载入照片…</p>}
    <figcaption>{photo.caption}{picture?.credit && <small>{picture.source ? <a href={picture.source} target="_blank" rel="noreferrer">{picture.credit}</a> : picture.credit}</small>}
      {picture?.license && <a href={picture.license} target="_blank" rel="noreferrer">许可说明</a>}
      {picture && !failed && (picture.preview
        ? <button type="button" onClick={() => { setPicture(null); setMode('original'); }}>查看原图</button>
        : <a href={picture.url} target="_blank" rel="noreferrer">打开原图 ↗</a>)}</figcaption>
  </figure>;
}

export function BuildingAssetDossier({ buildingId }: { buildingId: string }) {
  const { session, status } = useAppSession();
  const { targetUserId, targetRole } = useImpersonation();
  const reader = [buildingId, status, session?.user.id, session?.role, session?.session.access_token, targetUserId, targetRole].join('|');
  return <DossierReader key={reader} buildingId={buildingId} />;
}

function DossierReader({ buildingId }: { buildingId: string }) {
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

  const [trendMetric, setTrendMetric] = useState<'rent' | 'vacancyRate'>('rent');
  const [photoIndex, setPhotoIndex] = useState(0);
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
        sourceLabel: '楼宇目录、正式季度记录与业主楼书',
        limitations: ['楼宇目录与业主楼书分列，建筑参数仅展示有记录的项目。'],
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
        if (stopped) return;
        if (!data.payload) throw new Error('资产档案暂时无法加载，请重试。');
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

  const { building, latestOperating: latest, peerComparison: peers, history, brochureSpecs: brochure, photos, materials } = payload;
  const atlasHref = `/research/submarkets?submarket=${encodeURIComponent(building.submarket)}`;
  const mapHref = `/map?building=${encodeURIComponent(building.id)}`;
  const pitch = pitchEnabled && <PitchHandoffLink source={{ kind: 'buildings', buildingIds: [building.id] }} label="加入 Pitch" />;
  const unit = trendMetric === 'rent' ? '元/㎡/月' : '%';
  const metricName = trendMetric === 'rent' ? '净有效租金' : '空置率';
  const series = history.slice(-8);
  const peak = Math.max(1, ...series.map(p => p[trendMetric] ?? 0));
  const peerRent = peers.submarketAvgRent;
  const peerVacancy = peers.submarketAvgVacancyRate;
  const diff = (value: number | null, suffix: string) => value === null ? '未披露' : `${value > 0 ? '+' : ''}${format(value, suffix)}`;
  const grade = formatResearchGrade(building.grade);
  const location = [building.district, building.submarket].filter(Boolean).join(' · ');
  const assetDetails = [grade, building.completionYear && `${building.completionYear} 年建成`].filter(Boolean).join(' · ');
  const address = building.address || brochure.address;
  const photo = photos[photoIndex];
  const materialGroups = new Map<string, typeof materials>();
  for (const material of materials) {
    const group = materialGroups.get(material.title);
    if (group) group.push(material);
    else materialGroups.set(material.title, [material]);
  }

  return <div className={styles.page}>
    <ReportTopBar title="楼宇资产档案" homeHref={atlasHref} homeLabel={`${building.submarket}图鉴`} scenes={DOSSIER_SCENES} activeScene={activeScene}
      onJumpScene={jumpToScene} drawerOpen={drawerOpen} onOpenDrawer={() => setDrawerOpen(true)}
      actions={<span className={styles.topLinks}><Link href="/research">报告中心</Link><Link href={mapHref}>楼宇地图</Link></span>} />
    <ReportTocDrawer open={drawerOpen} title={`${building.name} · 档案目录`} scenes={DOSSIER_SCENES}
      extraItems={[{ id: 'scene-appendix', label: '资料来源与统计口径' }]} onJumpScene={jumpToScene} onClose={() => setDrawerOpen(false)}
      footerLinks={<div className={styles.actions}><Link href={atlasHref}>片区研究</Link><Link href={mapHref}>楼宇地图</Link><Link href="/research">报告中心</Link></div>} />
    <main className={styles.main}>
      <section id="asset-overview" className={styles.masthead}>
        <div className={styles.identity}>
          <p className={styles.eyebrow}>{location || '楼宇资产档案'}</p>
          <div><h1>{building.name}</h1>{building.nameEn && <p className={styles.english}>{building.nameEn}</p>}</div>
          {(assetDetails || address) && <div className={styles.address}>{assetDetails && <strong>{assetDetails}</strong>}{address && <p>{address}</p>}</div>}
          <div className={styles.actions}>
            <Link href={mapHref}>在地图中查看 ↗</Link>
            <Link href={`/stacking-plan/${building.id}`}>楼层分布</Link>{pitch}
          </div>
        </div>
        <div className={styles.snapshot}>
          <div className={styles.snapshotTitle}><h2>本楼经营</h2>{latest.period && <span>{latest.period}</span>}</div>
          {latest.rent === null && latest.vacancyRate === null && latest.totalAreaSqm === null && latest.vacantAreaSqm === null
            ? <p>暂无正式季度经营记录。</p>
            : <>
              <div className={styles.bigMetrics}>
                {latest.rent !== null && <div><h3>净有效租金</h3><p><b>{format(latest.rent)}</b><span>元/㎡/月</span></p></div>}
                {latest.vacancyRate !== null && <div><h3>空置率</h3><p><b>{format(latest.vacancyRate)}</b><span>%</span></p></div>}
              </div>
              {(latest.totalAreaSqm !== null || latest.vacantAreaSqm !== null) && <div className={styles.areaLine}>
                {latest.totalAreaSqm !== null && <span>在管面积 <strong>{format(latest.totalAreaSqm, ' ㎡')}</strong></span>}
                {latest.vacantAreaSqm !== null && <span>空置面积 <strong>{format(latest.vacantAreaSqm, ' ㎡')}</strong></span>}
              </div>}
            </>}
        </div>
      </section>
      <section id="asset-trend" className={styles.section}>
        <div className={styles.sectionHead}><h2>经营走势</h2>{history.length > 0 && <small>{history.length === 1 ? history[0].period : `${history[0].period} 至 ${history[history.length - 1].period}`}</small>}</div>
        <div className={styles.analysis}>
          <div className={styles.history}>
            <div className={styles.figureHead}><h3>季度记录</h3><div className={styles.switches} role="group" aria-label="经营走势指标">
              <button type="button" aria-pressed={trendMetric === 'rent'} onClick={() => setTrendMetric('rent')}>租金</button>
              <button type="button" aria-pressed={trendMetric === 'vacancyRate'} onClick={() => setTrendMetric('vacancyRate')}>空置率</button>
            </div></div>
            {series.length ? <>
              <p className={styles.note}>{metricName}（{unit}）{history.length > series.length && ' · 最近 8 期'}</p>
              <ol className={styles.historyRows} aria-label={`季度${metricName}`}>{series.map(p => <li key={p.period}>
                <span>{p.period}</span><i aria-hidden="true">{p[trendMetric] !== null && <i style={{ width: `${Math.max(0, p[trendMetric]) / peak * 100}%` }} />}</i>
                <strong>{format(p[trendMetric]) ?? '未披露'}</strong>
              </li>)}</ol>
              <details className={styles.details}><summary>查看完整季度记录（{history.length} 期）</summary>
                <div className={styles.tableScroll}><table><thead><tr><th>季度</th><th>租金（元/㎡/月）</th><th>空置率</th><th>空置面积（㎡）</th></tr></thead>
                <tbody>{history.map(p => <tr key={p.period}><th scope="row">{p.period}</th><td>{format(p.rent) ?? '未披露'}</td><td>{format(p.vacancyRate, '%') ?? '未披露'}</td><td>{format(p.vacantAreaSqm) ?? '未披露'}</td></tr>)}</tbody></table></div>
              </details>
            </> : <p className={styles.note}>暂无已披露的季度记录。</p>}
          </div>
          <div className={styles.peers}>
            <h3>同片区比较</h3>
            {peerRent === null && peerVacancy === null ? <p className={styles.note}>暂无同季度、同类型楼宇可供比较。</p>
            : <><p className={styles.note}>{peers.submarket} · {peers.productLabel} · {peers.peerCount} 栋可比楼宇</p>
              <div className={styles.tableScroll}><table><thead><tr><th>指标</th><th>同类均值</th><th>本楼与均值之差</th></tr></thead><tbody>
                {peerRent !== null && <tr><th scope="row">净有效租金</th><td>{format(peerRent, ' 元/㎡/月')}</td><td>{diff(peers.rentDiffVsSubmarket, ' 元/㎡/月')}</td></tr>}
                {peerVacancy !== null && <tr><th scope="row">空置率</th><td>{format(peerVacancy, '%')}</td><td>{diff(peers.vacancyDiffVsSubmarketPct, ' 个百分点')}</td></tr>}
              </tbody></table></div></>}
          </div>
        </div>
      </section>
      <section id="asset-specs" className={styles.section}>
        <div className={styles.sectionHead}><h2>建筑资料</h2></div>
        <div className={styles.specColumns}>
          <article><h3>楼宇目录</h3><Facts rows={[
            ['片区', [building.district, building.submarket].filter(Boolean).join(' · ')], ['等级', grade], ['地址', building.address], ['建成年份', building.completionYear],
            ['可租面积', format(building.leasableAreaSqm, ' ㎡')], ['绿色认证', building.leed], ['曾用名', building.formerNames.join('、')],
          ]} /></article>
          <article><h3>业主楼书</h3>{!brochure.available ? <p className={styles.note}>尚未收录楼书参数。</p> : <Facts rows={[
            ['地址', brochure.address], ['竣工日期', brochure.completionDate], ['总建筑面积', format(brochure.gfaTotalSqm, ' ㎡')], ['办公建筑面积', format(brochure.gfaOfficeSqm, ' ㎡')],
            ['标准层面积', format(brochure.standardFloorAreaSqm, ' ㎡')], ['建筑高度', format(brochure.heightMeters, ' 米')], ['楼层', [format(brochure.floorsAbove, ' 层（地上）'), format(brochure.floorsBelow, ' 层（地下）')].filter(Boolean).join(' · ')],
            ['电梯', format(brochure.elevators, ' 部')], ['停车位', format(brochure.parkingSpaces, ' 个')], ['轨道交通', brochure.metro], ['物业管理', brochure.propertyManagement], ['交付标准', brochure.deliveryStandard],
            ['空调', brochure.hvac], ['电信', brochure.telecom], ['绿色认证', [brochure.leed, brochure.well, brochure.greenStandard].filter(Boolean).join(' · ')],
          ]} />}</article>
        </div>
      </section>
      <section id="asset-media" className={styles.section}>
        <div className={styles.sectionHead}><h2>照片与楼书</h2></div>
        <div className={styles.specColumns}>
          <article><h3>实景照片{photos.length > 0 && <small>{photos.length} 张</small>}</h3>
            {photo ? <><PhotoReader key={photo.id} buildingId={building.id} photo={photo} />
              {photos.length > 1 && <label className={styles.photoSelect}>选择照片<select value={photoIndex} onChange={e => setPhotoIndex(Number(e.target.value))}>
                {photos.map((p, i) => <option key={p.id} value={i}>{i + 1} · {p.caption}</option>)}</select></label>}</>
              : <p className={styles.note}>尚未收录可查看的照片。</p>}</article>
          <article><h3>业主资料{materials.length > 0 && <small>{materials.length} 份</small>}</h3>
            {materials.length ? <><ul className={styles.materials}>{Array.from(materialGroups, ([title, records]) => {
              const formats = [...new Set(records.map(record => record.kind).filter(kind => kind && kind !== '资料'))];
              const detail = [...formats, ...(records.length > 1 ? [`${records.length} 份同名资料`] : [])].join(' · ');
              return <li key={title}><strong>{title}</strong>{detail && <small>{detail}</small>}</li>;
            })}</ul>
              <Link href={`${mapHref}&section=brochure`} className={styles.actionLink}>在楼宇资料库中查看 ↗</Link></>
              : <p className={styles.note}>尚未收录可查看的楼书或招租资料。</p>}</article>
        </div>
      </section>
      <ReportProvenanceAppendix title="资料来源与统计口径" subtitle="楼宇目录、业主楼书与正式季度记录"
        open={appendixOpen} openLabel="查看说明" closeLabel="收起说明" onToggle={() => setAppendixOpen(v => !v)}>
        <p>经营指标取自正式季度记录。同片区比较采用同季度其他同类楼宇的经营数据。建筑参数按目录与业主楼书分别列出。</p>
        <p>本次记录 {payload.evidence.itemCount} 项 · {payload.evidence.verified ? '来源校验通过' : '来源待核验'} · {payload.evidence.digest}</p>
      </ReportProvenanceAppendix>
    </main>
  </div>;
}
