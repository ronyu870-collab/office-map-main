'use client';

import * as React from 'react';
import Link from 'next/link';
import { AppHeader, Input, LoadingState } from '@/src/components/ui';
import { useImpersonation } from '@/src/contexts/ImpersonationContext';
import { useAppSession } from '@/src/components/SessionProvider';
import { getBuildings } from '@/src/services/apiClient';
import { fetchFutureSupplyPayload } from '@/src/services/mapDataClient';
import { searchLeaseCompanies } from '@/src/services/leaseCompanyLookupClient';
import { canAccessModule } from '@/src/utils/accessControl';
import { buildingChoices, normalizeBuildingQuery } from '@/src/lib/broker/buildingChoices';
import { hasMapCoordinates } from '@/src/lib/map-coordinates';
import { dealHistoryHref, mapBuildingHref } from '@/src/lib/broker/links';
import type { LeaseCompanySuggestion } from '../lease-submission/leaseCompanyLookup';
import { useDocumentTitle } from '@/src/hooks/useDocumentTitle';
import { truncateTitleSegment } from '@/src/lib/pageTitle';

const action = 'inline-flex min-h-11 items-center text-sm text-[var(--cd-color-brand)] hover:underline';
const pageSize = 20;

function searchHref(input: string, limit: number, at?: string) {
  if (!input) return '/search';
  const params = new URLSearchParams({ q: input });
  if (limit > pageSize) params.set('shown', String(limit));
  if (at) params.set('at', at);
  return `/search?${params}`;
}

function initialSearch() {
  const params = new URLSearchParams(typeof window === 'undefined' ? '' : window.location.search);
  const input = params.get('q')?.slice(0, 200) ?? '';
  const shown = Number(params.get('shown'));
  const limit = input && Number.isSafeInteger(shown) && shown > 0 && shown % pageSize === 0 ? shown : pageSize;
  return { input, limit, at: params.get('at') };
}

async function stockChoices() {
  const rows = await getBuildings({ select: 'id,name,former_names,district,submarket,grade,location_lng,location_lat' });
  const missing = new Set(rows.filter(row => !hasMapCoordinates({ location_lng: row.lng, location_lat: row.lat })).map(row => row.id));
  return buildingChoices(rows).map(item => ({ ...item, located: !missing.has(item.value), supplyType: '' }));
}

async function futureChoices() {
  const rows = await fetchFutureSupplyPayload();
  const byId = new Map(rows.map(row => [row.id, row]));
  return buildingChoices(rows).map(item => {
    const row = byId.get(item.value);
    return { ...item, located: hasMapCoordinates(row), supplyType: ['未来供应', row?.type].filter(Boolean).join(' · ') };
  });
}

type Choices = Awaited<ReturnType<typeof stockChoices>>;

function useCatalog(load: () => Promise<Choices>) {
  const [rows, setRows] = React.useState<Choices | null>();
  const [attempt, setAttempt] = React.useState(0);
  React.useEffect(() => {
    let active = true;
    void load().then(
      data => { if (active) setRows(data); },
      () => { if (active) setRows(null); },
    );
    return () => { active = false; };
  }, [load, attempt]);
  return { rows, retry: () => { setRows(undefined); setAttempt(value => value + 1); } };
}

function matchRank(keywords: string[], query: string) {
  const [name, ...aliases] = keywords;
  if (name === query) return 0;
  if (aliases.includes(query)) return 1;
  if (keywords.some(value => value.startsWith(query))) return 2;
  if (keywords.some(value => value.includes(query))) return 3;
  return Infinity;
}

function CatalogStatus({ label, catalog, matched }: { label: string; catalog: ReturnType<typeof useCatalog>; matched: boolean }) {
  if (catalog.rows === undefined) return <p role="status">正在读取{label}…</p>;
  if (catalog.rows === null) return <p role="status">{label}读取失败。<button type="button" className={action} onClick={catalog.retry}>重试{label}</button></p>;
  return matched ? null : <p>没有匹配的{label}。</p>;
}

export default function BrokerSearchPage() {
  const { session, status } = useAppSession();
  const { targetUserId, targetRole } = useImpersonation();
  if (status === 'unauthenticated') return <div className="p-5"><Link href="/login">登录后使用统一搜索</Link></div>;
  if (status !== 'authenticated' || !session || session.user.app_metadata?.must_change_password) return <LoadingState label="正在确认访问权限" />;
  if (!canAccessModule('map', session.role)) return <div className="p-5">当前账号无法访问搜索。</div>;
  return <SearchWorkspace key={JSON.stringify([session.user.id, session.role, targetUserId, targetRole])} companyAccess={canAccessModule('lease-submission', targetRole ?? session.role)} />;
}

function SearchWorkspace({ companyAccess }: { companyAccess: boolean }) {
  const [{ input, limit: requested, at }, setSearch] = React.useState(initialSearch);
  const restored = React.useRef(false);
  const returnLink = React.useRef<HTMLAnchorElement>(null);
  const [composing, setComposing] = React.useState(false);
  const stock = useCatalog(stockChoices);
  const future = useCatalog(futureChoices);
  const [companyAttempt, setCompanyAttempt] = React.useState(0);
  const [companyRead, setCompanyRead] = React.useState<{ query: string; results: LeaseCompanySuggestion[] | null }>();
  const query = composing ? '' : input.trim();
  useDocumentTitle(query ? [truncateTitleSegment(query, 12), '搜索'] : ['统一搜索']);
  React.useEffect(() => {
    if (!query || !companyAccess) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void searchLeaseCompanies(query, controller.signal).then(
        data => { if (!controller.signal.aborted) setCompanyRead({ query, results: data.suggestions }); },
        () => { if (!controller.signal.aborted) setCompanyRead({ query, results: null }); },
      );
    }, 280);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [companyAccess, query, companyAttempt]);
  const matches = React.useMemo(() => {
    const key = normalizeBuildingQuery(query);
    if (!key) return [];
    return [
      ...(stock.rows ?? []).map(item => ({ item, future: false })),
      ...(future.rows ?? []).map(item => ({ item, future: true })),
    ].map(row => ({
      ...row, resultKey: (row.future ? 'future:' : 'stock:') + row.item.value,
      rank: matchRank(row.item.keywords, key),
    }))
      .filter(row => Number.isFinite(row.rank))
      .sort((a, b) => a.rank - b.rank || a.item.label.localeCompare(b.item.label, 'zh-CN'));
  }, [query, stock.rows, future.rows]);
  const companies = companyRead?.query === query ? companyRead.results : undefined;
  const targetIndex = at ? matches.findIndex(row => row.resultKey === at) : -1;
  const limit = Math.max(requested, Math.ceil((targetIndex + 1) / pageSize) * pageSize);
  const back = searchHref(input, limit);

  // Either catalog may change the ranking. Wait for both, and never interrupt a new search.
  React.useEffect(() => {
    if (restored.current || !returnLink.current || stock.rows === undefined || future.rows === undefined) return;
    restored.current = true;
    if (document.activeElement !== document.body) return;
    returnLink.current.focus({ preventScroll: true });
    returnLink.current.scrollIntoView?.({ block: 'center' });
  }, [stock.rows, future.rows]);

  const updateInput = (value: string) => {
    setSearch({ input: value, limit: pageSize, at: null });
    if (value.trim() !== input.trim()) setCompanyRead(undefined);
    window.history.replaceState(null, '', searchHref(value, pageSize));
  };

  const contentWidth = companyAccess ? 'max-w-7xl' : 'max-w-4xl';

  return <div className="min-h-dvh bg-[var(--cd-color-canvas)]">
    <header className="border-b border-[var(--cd-color-border)] bg-[var(--cd-color-surface)]"><AppHeader title="统一搜索" homeHref="/" className={`mx-auto w-full ${contentWidth}`} /></header>
    <main className={`mx-auto w-full px-4 py-3 sm:px-5 lg:py-4 ${contentWidth}`}>
      <div className="grid max-w-3xl items-center gap-1 sm:grid-cols-[auto_minmax(0,1fr)] sm:gap-3">
        <label htmlFor="broker-search" className="text-sm font-medium">楼宇、项目或企业</label>
        <Input id="broker-search" value={input} maxLength={200} placeholder="输入名称或曾用名" onChange={event => updateInput(event.target.value)} onCompositionStart={() => setComposing(true)} onCompositionEnd={() => setComposing(false)} />
      </div>
      {query && <div className={`mt-3 grid gap-4 lg:gap-6 ${companyAccess ? 'lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]' : ''}`}>
        <section className="min-w-0" aria-label="楼宇与项目">
          <h2 className="text-sm font-semibold">楼宇与项目</h2>
          <div className="text-sm text-[var(--cd-color-text-secondary)]">
            <CatalogStatus label="存量楼宇" catalog={stock} matched={matches.some(row => !row.future)} />
            <CatalogStatus label="未来供应" catalog={future} matched={matches.some(row => row.future)} />
          </div>
          <ul className="divide-y divide-[var(--cd-color-border)]">
            {matches.slice(0, limit).map(({ item, future, resultKey: key }) => {
              const resultBack = searchHref(input, limit, key);
              return (
                <li key={key} className="flex flex-wrap items-center gap-x-4 text-sm focus-within:bg-[var(--cd-color-brand-soft)]">
                  <Link ref={key === at ? returnLink : undefined} prefetch={false} href={mapBuildingHref(item.value, { future, back: resultBack })}
                    className="min-w-0 flex-[1_1_14rem] break-words py-2 hover:underline focus:underline">
                    <span className="block font-semibold">{item.label}<span className="sr-only"> 地图详情</span></span>
                    <span className="text-[var(--cd-color-text-secondary)]">
                      {[item.supplyType, item.detail, !item.located && '暂无地图坐标', item.aliases.length > 0 && `曾用名：${item.aliases.join('、')}`].filter(Boolean).join(' · ')}
                    </span>
                  </Link>
                  {!future && <div className="flex gap-3 text-[var(--cd-color-text-secondary)]">
                    {companyAccess && <Link prefetch={false} className="inline-flex min-h-11 items-center hover:underline" href={dealHistoryHref({ id: item.value, name: item.label }, resultBack)}>成交</Link>}
                    <Link prefetch={false} className="inline-flex min-h-11 items-center hover:underline" href={mapBuildingHref(item.value, { section: 'brochure', back: resultBack })}>楼书与资料</Link>
                  </div>}
                </li>
              );
            })}
          </ul>
          {matches.length > limit && <button type="button" className={action} onClick={() => {
            setSearch({ input, limit: limit + pageSize, at: null });
            window.history.replaceState(null, '', searchHref(input, limit + pageSize));
          }}>查看更多（剩余 {matches.length - limit} 项）</button>}
        </section>
        {companyAccess && <section className="min-w-0" aria-label="企业">
          <h2 className="text-sm font-semibold">成交库企业</h2>
          {companies === undefined ? <p role="status" className="py-2 text-sm">正在查询企业…</p> : companies === null ? <p role="status" className="text-sm">企业查询失败。<button type="button" className={action} onClick={() => { setCompanyRead(undefined); setCompanyAttempt(value => value + 1); }}>重试企业</button></p> :
            companies.length ? <ul className="divide-y divide-[var(--cd-color-border)]">{companies.map(item => <li key={item.company}>
              <Link prefetch={false} className={action} href={dealHistoryHref({ company: item.company }, back)}>{item.company} · 查看成交</Link>
              {item.matchedFullName && <p className="px-2 pb-2 text-sm">历史填报名称线索：{item.matchedFullName}</p>}
            </li>)}</ul> : <p className="py-2 text-sm">可查看的成交库中没有匹配企业。</p>}
        </section>}
      </div>}
    </main>
  </div>;
}
