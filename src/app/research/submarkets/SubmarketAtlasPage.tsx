'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { MarketReferencePhoto } from '@/src/components/ui/MarketReferencePhoto';
import { CatalogImage } from '@/src/components/ui/MediaLibraryImage';
import { useSearchParams } from 'next/navigation';
import { useAppSession } from '@/src/components/SessionProvider';
import { canReadQuarterlyResearch } from '@/src/config/quarterlyResearch';
import { PitchHandoffLink, usePitchHandoffEnabled } from '@/src/components/pitch-shared/PitchHandoffLink';
import {
  ReportProvenanceAppendix,
  ReportTocDrawer,
  ReportTopBar,
} from '@/src/components/research-studio/ReportChrome';
import { useImpersonation } from '@/src/contexts/ImpersonationContext';
import { withImpersonationHeaders } from '@/src/services/impersonationHeaders';
import {
  trackReportDisplayed,
  trackReportInteraction,
  type ReportDocumentDescriptor,
} from '@/src/lib/research-studio/contract';
import { useActiveReportScene } from '@/src/lib/research-studio/useActiveReportScene';
import { useDocumentTitle } from '@/src/hooks/useDocumentTitle';
import { truncateTitleSegment } from '@/src/lib/pageTitle';
import type {
  BeijingSubmarketAtlasPayload,
  SubmarketAtlasEntry,
} from '@/src/lib/research-studio/atlasTypes';
import { formatResearchGrade } from '@/src/lib/research-studio/researchGrade';
import styles from './atlas.module.css';

const ATLAS_SCENES = [
  { id: 'atlas-overview', shortLabel: '片区索引', fullLabel: '选择片区与比较指标' },
  { id: 'atlas-focus', shortLabel: '片区研究', fullLabel: '片区研究与经营指标' },
  { id: 'atlas-buildings', shortLabel: '跟踪楼宇', fullLabel: '片区楼宇目录' },
  { id: 'atlas-compare', shortLabel: '全市对照', fullLabel: '全市子市场数据对照' },
] as const;

const productLabels = { all: '全部', office: '写字楼', mixed: '商办混合', park: '产业园' } as const;
const metrics = {
  rent: { label: '净有效租金', unit: '元/㎡/月', field: 'avgRent' },
  vacancy: { label: '空置率', unit: '%', field: 'avgVacancyRate' },
  stock: { label: '披露面积', unit: '万㎡', field: 'totalStockSqm' },
} as const;
type ProductFilter = keyof typeof productLabels;
type AtlasMetric = keyof typeof metrics;

function area(value: number | null) {
  return value === null ? '—' : `${(value / 10000).toLocaleString('zh-CN', { maximumFractionDigits: 2 })} 万㎡`;
}

function marketValue(value: number | null, unit: string) {
  return value === null ? '—' : `${value.toLocaleString('zh-CN', { maximumFractionDigits: 2 })}${unit}`;
}

function missingMetric(entry: SubmarketAtlasEntry, metric: AtlasMetric) {
  const count = metric === 'rent' ? entry.rentSampleCount : metric === 'vacancy' ? entry.vacancySampleCount : 0;
  return count === 1 ? '样本不足' : '—';
}

export function SubmarketAtlasPage() {
  const { session, status } = useAppSession();
  const { targetRole, targetUserId, isImpersonating } = useImpersonation();
  const query = useSearchParams().get('submarket');
  const reader = [status, session?.user.id, session?.role, targetUserId, targetRole].join('|');
  return <AtlasReader key={reader} initialParam={query} canReadQuarterly={canReadQuarterlyResearch(session?.role, isImpersonating) && canReadQuarterlyResearch(targetRole || session?.role)} />;
}

function AtlasReader({ initialParam, canReadQuarterly }: { initialParam: string | null; canReadQuarterly: boolean }) {
  const { session, status } = useAppSession();
  const pitchEnabled = usePitchHandoffEnabled();

  const allowed =
    status === 'authenticated'
    && Boolean(session?.session.access_token)
    && !session?.user.app_metadata?.must_change_password;
  const token = allowed ? session?.session.access_token : undefined;

  const [payload, setPayload] = useState<BeijingSubmarketAtlasPayload | null>(null);
  const [error, setError] = useState<string>('');
  const [selection, setSelection] = useState({ query: initialParam, name: initialParam || 'CBD', filter: 'all' as ProductFilter });
  if (selection.query !== initialParam) {
    setSelection({ query: initialParam, name: initialParam || 'CBD', filter: 'all' });
  }
  const productFilter = selection.filter;
  const [metric, setMetric] = useState<AtlasMetric>('rent');
  const selectedSubmarket = selection.name;
  useDocumentTitle(selectedSubmarket ? [truncateTitleSegment(selectedSubmarket, 16), '市场图鉴'] : ['北京 16 区市场图鉴']);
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
        if (stopped) return;
        if (!data.payload) throw new Error('市场图鉴暂时无法加载，请重试。');
        setPayload(data.payload);
        setError('');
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
  }, [allowed, token]);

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

  const filtered = payload.submarkets.filter(s => productFilter === 'all' || s.marketType === productFilter);
  const current = filtered.find(s => s.submarket === selectedSubmarket) || filtered[0];
  const definition = metrics[metric];
  const benchmarkPeriod = payload.submarkets.find(s => s.latestPeriod)?.latestPeriod;
  const benchmark = current?.marketType === 'office' ? payload.officeBenchmark : current?.marketType === 'park' ? payload.parkBenchmark : null;
  const comparison = (value: number | null, reference: number | null | undefined, unit: string) => {
    if (value === null || reference == null) return '';
    const difference = Number((value - reference).toFixed(1));
    if (difference === 0) return ' · 与图鉴内同类持平';
    return ` · 较图鉴内同类${difference > 0 ? '高' : '低'} ${Math.abs(difference)} ${unit}`;
  };
  const ordered = [...filtered].sort((a, b) => (b[definition.field] ?? -Infinity) - (a[definition.field] ?? -Infinity));
  const sortedBuildings = [...(current?.buildings ?? [])].sort((a, b) => {
    const field = buildingSort === 'rent' ? 'rent' : buildingSort === 'vacancy' ? 'vacancyRate' : 'totalAreaSqm';
    return (b[field] ?? -Infinity) - (a[field] ?? -Infinity);
  });
  const selectMarket = (name: string, filter = productFilter) => {
    setSelection({ query: initialParam, name, filter });
    trackReportInteraction(descriptor, true, 'atlas-focus', 'anchor_jump', 'v2_atlas');
  };
  const quarterly = canReadQuarterly && <Link href="/quarterly-research/v2">季度研究</Link>;
  const hasProfileText = current && (current.overview || current.industries || current.transport ||
    current.policies.length > 0 || current.insights.length > 0 || (current.headline && current.headline !== current.positioning));
  const focus = current && <>
    <div className={styles.focusHeader}>
      <h2>{current.submarket}</h2>
      {current.positioning && <p className={styles.positioning}>{current.positioning}</p>}
    </div>
    <dl className={styles.focusMetrics}>
      <div><dt>净有效租金</dt><dd>{current.avgRent === null ? missingMetric(current, 'rent') : marketValue(current.avgRent, ' 元/㎡/月')}</dd><small>{current.rentSampleCount} 栋有租金记录{comparison(current.avgRent, benchmark?.avgRent, '元/㎡/月')}</small></div>
      <div><dt>空置率</dt><dd>{current.avgVacancyRate === null ? missingMetric(current, 'vacancy') : marketValue(current.avgVacancyRate, '%')}</dd><small>{current.vacancySampleCount} 栋有空置记录{comparison(current.avgVacancyRate, benchmark?.avgVacancyRate, '个百分点')}</small></div>
    </dl>
    {current.latestPeriod && <p className={styles.note}>{current.latestPeriod}</p>}
    <dl className={styles.facts}>
      <div><dt>跟踪楼宇</dt><dd>{current.buildingCount} 栋{current.marketType === 'mixed' && `（写字楼 ${current.officeCount} 栋，产业园 ${current.parkCount} 栋）`}</dd></div>
      <div><dt>已披露楼宇面积</dt><dd>{area(current.totalStockSqm)}</dd></div>
      <div><dt>待入市项目</dt><dd>{current.futureSupplyCount} 个{current.futureSupplyCount > 0 && <> · 已披露面积 <span className={styles.quantity}>{area(current.futureSupplySqm)}</span></>}</dd></div>
    </dl>
    {current.profilePublished && hasProfileText ? <div className={styles.copy}>
      {current.headline && current.headline !== current.positioning && <h3>{current.headline}</h3>}
      {current.overview && <p>{current.overview}</p>}
      {current.industries && <p><strong>产业与租户</strong>{current.industries}</p>}
      {current.transport && <p><strong>交通</strong>{current.transport}</p>}
      {current.policies.map(p => <p key={p.title}><strong>{p.title}</strong>{p.summary} <small>{[p.issuer, p.asOf].filter(Boolean).join(' · ')}</small></p>)}
      {current.insights.map(i => <p key={i.title}><strong>{i.title}</strong>{i.body} <small>{[i.author, i.asOf].filter(Boolean).join(' · ')}</small></p>)}
    </div> : null}
    <div className={styles.actions}>
      <a href="#atlas-buildings">查看片区楼宇 ↓</a>
      {pitchEnabled && <PitchHandoffLink source={{ kind: 'submarket', key: current.submarket }} label={`将 ${current.submarket} 加入 Pitch`} />}
      <Link href="/map">打开楼宇地图</Link>
    </div>
  </>;

  return <div className={styles.page}>
    <ReportTopBar title="北京子市场图鉴" homeHref="/research" homeLabel="报告中心" scenes={ATLAS_SCENES}
      activeScene={activeScene} onJumpScene={jumpToScene} drawerOpen={drawerOpen} onOpenDrawer={() => setDrawerOpen(true)}
      actions={<span className={styles.topLinks}><Link href="/map">楼宇地图</Link>{quarterly}</span>} />
    <ReportTocDrawer open={drawerOpen} title="图鉴目录" scenes={ATLAS_SCENES}
      extraItems={[{ id: 'scene-appendix', label: '数据来源与口径' }]} onJumpScene={jumpToScene} onClose={() => setDrawerOpen(false)}
      footerLinks={<div className={styles.actions}><Link href="/research">报告中心</Link><Link href="/map">楼宇地图</Link>{quarterly}</div>} />
    <main className={styles.main}>
      <header className={styles.cover}>
        <div className={styles.coverText}>
          <h1>北京子市场图鉴</h1>
          <span className={styles.coverMeta}>{payload.totalSubmarkets} 个跟踪片区<span>／</span>{payload.totalBuildings.toLocaleString('zh-CN')} 栋楼宇</span>
        </div>
        <CatalogImage query={{ module: 'research', category: 'cover-hero', slideUse: 'cover', submarket: selectedSubmarket, aspect: '16:9' }}
          fallbackSrc="/occupier-insights/office-cover.webp"  width={950} height={560} alt="北京办公建筑外立面" loading="eager" unoptimized className={styles.coverPhoto} />
      </header>

      <section className={styles.benchmarks} aria-label="图鉴内同类市场参考">
        <div className={styles.benchmarkHeading}><h2>图鉴内同类市场参考</h2>{benchmarkPeriod && <small>{benchmarkPeriod}</small>}</div>
        {([['写字楼', payload.officeBenchmark], ['产业园', payload.parkBenchmark]] as const).map(([name, benchmark]) => {
          return <div key={name}><strong>{name}</strong><span>净有效租金 <b>{marketValue(benchmark.avgRent, ' 元/㎡/月')}</b></span><span>空置率 <b>{marketValue(benchmark.avgVacancyRate, '%')}</b></span></div>;
        })}
      </section>
      <div className={styles.spread}>
        <section id="atlas-overview" className={styles.directory}>
          <div className={styles.sectionHead}><h2>片区索引</h2><label className={styles.control}>比较指标
            <select aria-label="比较指标" value={metric} onChange={e => setMetric(e.target.value as AtlasMetric)}>{Object.entries(metrics).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}</select>
          </label></div>
          <div className={styles.filters} role="group" aria-label="市场类型">
            {(Object.keys(productLabels) as ProductFilter[]).map(type => <button type="button" key={type} aria-pressed={productFilter === type}
              onClick={() => setSelection({ query: initialParam, name: selectedSubmarket, filter: type })}>{productLabels[type]}</button>)}
          </div>
          {filtered.length ? <>
            <label className={styles.mobileSelection}>选择片区
              <select value={current.submarket} onChange={e => selectMarket(e.target.value)}>
                {ordered.map(s => <option key={s.submarket} value={s.submarket}>{s.submarket} · {s[definition.field] == null ? missingMetric(s, metric) : metric === 'stock' ? area(s.totalStockSqm) : marketValue(s[definition.field], definition.unit)}</option>)}
              </select>
            </label>
            <div className={styles.indexGroups}>
              {(['office', 'mixed', 'park'] as const).map(type => {
                const group = ordered.filter(s => s.marketType === type);
                if (!group.length) return null;
                const max = Math.max(1, ...group.map(s => s[definition.field] ?? 0));
                return <div key={type} className={styles.indexGroup}>
                  <div className={styles.rowHead}><h3>{productLabels[type]}</h3><span>{definition.label}（{definition.unit}）</span></div>
                  {group.map(s => {
                    const value = s[definition.field];
                    const formatted = value === null ? missingMetric(s, metric) : (metric === 'stock' ? value / 10000 : value).toLocaleString('zh-CN', { maximumFractionDigits: 2 });
                    return <button type="button" key={s.submarket} aria-pressed={s === current} aria-controls="atlas-focus"
                      aria-label={`${s.submarket}，${definition.label} ${formatted}${value === null ? '' : ' ' + definition.unit}`} onClick={() => selectMarket(s.submarket)} className={styles.indexRow}>
                      <strong>{s.submarket}</strong><i aria-hidden="true">{value !== null && <i style={{ width: `${Math.max(0, value) / max * 100}%` }} />}</i>
                      <span>{formatted}</span>
                    </button>;
                  })}
                </div>;
              })}
            </div>
          </> : <p className={styles.note}>暂无跟踪片区</p>}
        </section>
        <section id="atlas-focus" aria-label="所选片区" className={styles.focus}>{focus}{current && <MarketReferencePhoto submarket={current.submarket} module="research" />}</section>
      </div>

      {current && <section id="atlas-buildings" className={styles.section}>
        <div className={styles.sectionHead}><h2>{current.submarket} 跟踪楼宇</h2>
          {sortedBuildings.length > 1 && <label className={styles.control}>排序<select value={buildingSort} onChange={e => setBuildingSort(e.target.value as typeof buildingSort)}>
            <option value="area">面积从高到低</option><option value="rent">租金从高到低</option><option value="vacancy">空置率从高到低</option>
          </select></label>}
        </div>
        {!sortedBuildings.length ? <p className={styles.note}>暂无楼宇记录</p> : <div className={styles.tableScroll} role="region" aria-label="跟踪楼宇表" tabIndex={0}><table>
          <thead><tr>{['楼宇名称','等级','已披露面积','净有效租金（元/㎡/月）','空置率','记录季度','地图'].map(t => <th key={t}>{t}</th>)}</tr></thead>
          <tbody>{sortedBuildings.map(b => <tr key={b.id}>
            <th scope="row"><Link aria-label={`查看资产档案：${b.name}`} href={`/research/buildings/${b.id}`}>{b.name} ↗</Link></th>
            <td>{formatResearchGrade(b.grade) || '—'}</td><td>{area(b.totalAreaSqm)}</td><td>{marketValue(b.rent, '')}</td><td>{marketValue(b.vacancyRate, '%')}</td><td>{b.latestPeriod || '—'}</td><td><Link href={`/map?building=${b.id}`}>定位</Link></td>
          </tr>)}</tbody>
        </table></div>}
      </section>}
      <section id="atlas-compare" className={styles.section}>
        <h2>全市子市场对照</h2>
        <div className={styles.tableScroll} role="region" aria-label="全市子市场对照表" tabIndex={0}><table>
          <thead><tr>{['子市场','业态','楼宇（栋）','已披露面积','净有效租金（元/㎡/月）','空置率','待入市项目','有效样本'].map(t => <th key={t}>{t}</th>)}</tr></thead>
          <tbody>{payload.submarkets.map(s => <tr key={s.submarket}><th scope="row"><button aria-label={`阅读${s.submarket}片区研究`} onClick={() => {
            selectMarket(s.submarket, 'all'); jumpToScene('atlas-focus');
          }}>{s.submarket}</button></th><td>{productLabels[s.marketType]}</td><td>{s.buildingCount}</td><td>{area(s.totalStockSqm)}</td><td>{s.avgRent === null ? missingMetric(s, 'rent') : marketValue(s.avgRent, '')}</td><td>{s.avgVacancyRate === null ? missingMetric(s, 'vacancy') : marketValue(s.avgVacancyRate, '%')}</td><td>{s.futureSupplyCount}</td><td>{s.sampleStatus === 'empty' ? '—' : s.sampleStatus === 'sparse' ? '偏少' : '充足'}</td></tr>)}</tbody>
        </table></div>
      </section>
      <ReportProvenanceAppendix title="数据来源与口径" subtitle="高力国际北京楼宇目录与正式季度经营记录"
        open={appendixOpen} openLabel="查看说明" closeLabel="收起说明" onToggle={() => setAppendixOpen(v => !v)}>
        <p>租金与空置率按正式季度楼宇记录计入，单项有至少 2 栋有效样本才列作片区代表值。参考值仅覆盖图鉴跟踪片区，写字楼与产业园分别统计。商办混合片区汇总其涵盖的业态。面积为有披露记录的合计。</p>
      </ReportProvenanceAppendix>
    </main>
  </div>;
}
