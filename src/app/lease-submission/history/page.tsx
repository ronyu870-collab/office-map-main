'use client';
import { formatLeaseStartMonth } from '../leaseEntryModel';
import { useDraftEntry } from '@/src/hooks/useDraftTarget';
import { observeBusinessReading } from '@/src/utils/businessReadingAudit';

import { authorizeCriticalExport } from '@/src/utils/criticalExport';

import { LeaseExpiryLink } from '@/src/components/lease/LeaseExpiryLink';
import { ExportReview } from '@/src/components/ExportReview';
import { PitchLeaseAction } from './PitchLeaseAction';
import { logAction } from '@/src/utils/audit';
import { brokerReturn, dealHistoryHref, mapBuildingHref } from '@/src/lib/broker/links';
import { DEFAULT_FILTERS, historyContextHref, leaseFilterParams, readHistoryContext, readSavedHistory, type FilterState, type SourceFilter } from './filters';
import { BrokerSearchLink } from '@/src/components/BrokerSearchLink';
import * as React from 'react';
import { formatLeaseRent } from '@/src/utils/formatLeaseRent';
import {
  Building2,
  ChevronLeft,
  ChevronRight,
  Database,
  RotateCcw,
  Search,
  SlidersHorizontal,
  X,
} from 'lucide-react';

import dynamic from 'next/dynamic';
import type { LeaseTransaction } from '@/src/types/lease-transaction';
import { leaseVersions, LeaseVersions, VoidLease, VoidedLeases } from '../components/LeaseAdminActions';
import { getSessionFast } from '@/src/services/Auth';
import { IMPERSONATION_REQUEST_HEADER, getImpersonationTargetUserId, withImpersonationHeaders } from '@/src/services/impersonationHeaders';
import { AppHeader, Button, LoadingState } from '@/src/components/ui';
import { useDocumentTitle } from '@/src/hooks/useDocumentTitle';

const LeaseForm=dynamic(()=>import('../components/LeaseTransactionForm').then(m=>m.LeaseTransactionForm),{ssr:false});
type LeaseReadRecord = {
  read_id: string;
  record_source: 'live' | 'history';
  building_id: string | null;
  building_match_scope: 'exact' | 'project' | 'reference' | 'unmapped';
  related_building_ids: string[];
  company: string | null;
  industry: string | null;
  sub_industry: string | null;
  demand_type: string | null;
  new_building: string | null;
  sub_market: string | null;
  district: string | null;
  area_sqm: number | null;
  face_rent: number | null;
  effective_rent: number | null;
  lease_term_months: number | null;
  transaction_year: number | null;
  transaction_quarter: string | null;
  lease_start_month: string | null;
  is_lease_start_unknown: boolean;
  transaction_period: string | null;
  transaction_time_precision: string | null;
  remarks: string | null;
  agency_company: string | null;
  agency_person: string | null;
  quality_status: string | null;
};

function auditRecord(row:LeaseReadRecord){
  observeBusinessReading('VIEW_LEASE_TRANSACTION','lease-submission',{target_table:'lease_read_model',target_id:row.read_id,read_id:row.read_id,record_source:row.record_source,building_id:row.building_id,observation:'detail_displayed'},'lease_history');
}

type LeaseReadScope = {
  canReadHistory: boolean;
  effectiveRole: string;
  effectiveSource: string;
  impersonating: boolean;
};

type CountRequest = {
  controller: AbortController;
  params: string;
  headers: Headers;
  scope: LeaseReadScope;
  key: string;
  minimumCount: number;
};

function scopeKey(scope: LeaseReadScope) {
  return JSON.stringify([scope.effectiveRole, scope.effectiveSource, scope.canReadHistory, scope.impersonating]);
}

const CURRENT_YEAR = Number(DEFAULT_FILTERS.yearTo);
const PAGE_SIZE = 50;
const EXPORT_LIMIT = 5000;
const EXPORT_PAGE = 100;

function fmtNumber(value: number | null, maximumFractionDigits = 2) {
  return value == null ? '—' : value.toLocaleString('zh-CN', { maximumFractionDigits });
}

function sourceLabel(source: SourceFilter | LeaseReadRecord['record_source']) {
  if (source === 'live') return '实时';
  if (source === 'history') return '历史';
  return '实时 + 历史';
}

function periodLabel(row: LeaseReadRecord) {
  const year = row.transaction_year ?? '—';
  const quarter = row.transaction_quarter || '';
  return quarter ? `${year} ${quarter}` : String(year);
}

function DetailItem({ label, value, numeric = false }: { label: string; value: React.ReactNode; numeric?: boolean }) {
  return (
    <div className="border-b border-[var(--cd-color-border)]/70 py-2 last:border-b-0">
      <div className="text-[13px] text-[var(--cd-color-text-secondary)]">{label}</div>
      <div className={`mt-1 text-[13px] font-medium text-[var(--cd-color-text-primary)] ${numeric ? 'tabular-nums' : ''}`}>{value || '—'}</div>
    </div>
  );
}

const touchTarget = 'max-sm:min-h-11 max-sm:min-w-11 pointer-coarse:min-h-11 pointer-coarse:min-w-11';
const touchHeight = 'max-sm:min-h-11 pointer-coarse:min-h-11';

function historyEndpoint(params: URLSearchParams | string) {
  const filters = new URLSearchParams(params);
  const endpoint = filters.has('company') || filters.has('building')
    ? '/api/lease-submission/fuzzy-search' : '/api/lease-transactions/read';
  return endpoint+'?'+filters;
}

export default function LeaseHistoryPage() {
  const [back, setBack] = React.useState<string>();
  const [preferenceKey, setPreferenceKey] = React.useState('');
  const [notice, setNotice] = React.useState('');
  const [exportReview, setExportReview] = React.useState(false);
  const [exportError, setExportError] = React.useState('');
  const [exportBusy, setExportBusy] = React.useState(false);
  const exportRequest = React.useRef<AbortController | null>(null);
  React.useEffect(() => () => exportRequest.current?.abort(), []);
  const [filters, setFilters] = React.useState<FilterState>(DEFAULT_FILTERS);
  const [appliedFilters, setAppliedFilters] = React.useState<FilterState>(DEFAULT_FILTERS);
  const [records, setRecords] = React.useState<LeaseReadRecord[]>([]);
  const [count, setCount] = React.useState<number | null>(null);
  const [countStatus, setCountStatus] = React.useState<'idle' | 'loading' | 'error'>('idle');
  const [page, setPage] = React.useState(0);
  const [emptyPage, setEmptyPage] = React.useState<number | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [advancedOpen, setAdvancedOpen] = React.useState(false);
  const [manager,setManager]=React.useState<{id:string;name:string}|null>(null);
  const [voided,setVoided]=React.useState(false);
  useDocumentTitle(voided ? ['已作废', '成交库'] : ['成交数据库']);
  const [voidRow,setVoidRow]=React.useState<Pick<LeaseReadRecord, 'read_id' | 'company'> | null>(null);
  const [editing,setEditing]=React.useState<LeaseTransaction|null>(null);
  const [editError,setEditError]=React.useState('');
  const [selectedRecord, setSelectedRecord] = React.useState<LeaseReadRecord | null>(null);
  const [canReadHistory, setCanReadHistory] = React.useState<boolean | null>(null);
  const knownCount = React.useRef<{ key: string; count: number; savedAt: number } | null>(null);
  const activeRead = React.useRef<AbortController | null>(null);
  const changedFiltersHere = React.useRef(false);
  const pendingCount = React.useRef<CountRequest | null>(null);

  const loadCount = React.useCallback(async (task: CountRequest) => {
    const { signal } = task.controller;
    if (signal.aborted) return;
    setCountStatus('loading');
    try {
      const response = await fetch(historyEndpoint(task.params), { headers: task.headers, signal });
      const body = await response.json().catch(() => ({}));
      if (signal.aborted) return;
      if (response.status === 401 || response.status === 403 ||
          (response.ok && body.access && scopeKey(body.access) !== scopeKey(task.scope))) {
        knownCount.current = null;
        pendingCount.current = null;
        setCanReadHistory(false);
        setSelectedRecord(null);
        setRecords([]);
        setCount(null);
        setCountStatus('idle');
        setError('读取权限已变化，请重新加载');
        return;
      }
      if (!response.ok || !body.access || !Number.isSafeInteger(body.count) || body.count < task.minimumCount) {
        throw new Error('成交总数暂不可用');
      }
      knownCount.current = { key: task.key, count: body.count, savedAt: Date.now() };
      pendingCount.current = null;
      setCount(body.count);
      setCountStatus('idle');
    } catch {
      if (!signal.aborted) setCountStatus('error');
    }
  }, []);

  const openAuditedRecord=(row:LeaseReadRecord)=>{auditRecord(row);setSelectedRecord(row);};

  const load = React.useCallback(async (requestedPage: number, queryFilters: FilterState, detail?: string | null) => {
    let pageIndex = requestedPage;
    activeRead.current?.abort();
    const controller = new AbortController();
    const { signal } = controller;
    activeRead.current = controller;
    pendingCount.current = null;
    setLoading(true);
    setError(null);
    setSelectedRecord(null);
    setCount(null);
    setCountStatus('idle');
    setPage(pageIndex);
    setEmptyPage(null);
    try {
      const session = await getSessionFast();
      if (signal.aborted) return;
      const token = session?.session?.access_token;
      if (!token) throw new Error('登录状态异常，请重新登录');

      const filters = leaseFilterParams(queryFilters);

      const headers = withImpersonationHeaders({ Authorization: `Bearer ${token}` });
      const params = new URLSearchParams({
        limit: String(PAGE_SIZE),
        offset: String(pageIndex * PAGE_SIZE),
        include_count: '0',
      });
      filters.forEach((value, key) => params.set(key, value));
      const readPage = async () => {
        const response = await fetch(historyEndpoint(params), { headers, signal });
        const body = await response.json().catch(() => ({}));
        if (signal.aborted) return;
        if (!response.ok || !body.access || !Array.isArray(body.records)) {
          if (response.status === 403) setCanReadHistory(false);
          throw new Error(body.error || '查询失败');
        }
        return body;
      };
      let body = await readPage();
      if (signal.aborted) return;
      // A saved page can disappear when the result set shrinks. Resolve it
      // once before displaying anything, counting or recording a page view.
      if (pageIndex > 0 && body.records.length === 0) {
        knownCount.current = null;
        pageIndex = 0;
        setPage(pageIndex);
        params.set('offset', '0');
        body = await readPage();
        if (signal.aborted) return;
        if (body.records.length) setEmptyPage(requestedPage + 1);
      }
      const scope: LeaseReadScope = body.access;
      setManager(session.role==='admin' && scope.effectiveRole==='admin' && !scope.impersonating && !getImpersonationTargetUserId()
        ? {id:session.user.id,name:session.displayName||'管理员'} : null);
      setCanReadHistory(body?.access?.canReadHistory === true);
      setRecords(body.records);
      observeBusinessReading('LEASE_HISTORY_QUERY','lease-submission',{filters:Object.fromEntries(filters),offset:pageIndex*PAGE_SIZE,record_count:body.records.length,scope:{canReadHistory:scope.canReadHistory},observation:'results_displayed'},'lease_history');
      if (detail) {
        const row=body.records.find((row:LeaseReadRecord)=>row.read_id===detail);
        if(row)observeBusinessReading('VIEW_LEASE_TRANSACTION','lease-submission',{target_table:'lease_read_model',target_id:row.read_id,read_id:row.read_id,record_source:row.record_source,building_id:row.building_id,observation:'detail_displayed'},'lease_history');
        setSelectedRecord(row ?? null);
      }
      const minimumCount = body.records.length === 0 ? 0 : pageIndex * PAGE_SIZE + body.records.length;
      const key = JSON.stringify([session.user.id, session.role, token, headers.get(IMPERSONATION_REQUEST_HEADER), scopeKey(scope), filters.toString()]);
      const previous = pageIndex > 0 && knownCount.current?.key === key ? knownCount.current : null;
      if (previous && previous.count >= minimumCount && Date.now() - previous.savedAt < 30_000) {
        setCount(previous.count);
      } else {
        const countParams = new URLSearchParams(filters);
        countParams.set('count_only', '1');
        const task = { controller, params: countParams.toString(), headers, scope, key, minimumCount };
        pendingCount.current = task;
        void loadCount(task);
      }
    } catch (loadError) {
      if (signal.aborted) return;
      setError(loadError instanceof Error ? loadError.message : '查询失败');
      setRecords([]);
    } finally {
      if (!signal.aborted) setLoading(false);
    }
  }, [loadCount]);

  React.useEffect(() => {
    let alive = true;
    const params = new URLSearchParams(window.location.search);
    const context = readHistoryContext(params);
    const returnPath = brokerReturn(params.get('back'));
    void getSessionFast().then(session => {
      if (!alive) return;
      setBack(returnPath);
      const target = withImpersonationHeaders().get(IMPERSONATION_REQUEST_HEADER) ?? '';
      const key = session ? `broker-deals:v1:${JSON.stringify([session.user.id, session.role, target])}` : '';
      const saved = key && !context ? readSavedHistory(window.sessionStorage, key + ':recent', session?.role === 'admin' && !target) : null;
      const starting = context ?? saved;
      const initial = starting?.filters ?? DEFAULT_FILTERS;
      setPreferenceKey(key);
      setFilters(initial);
      setAppliedFilters(initial);
      void load(starting?.page ?? 0, initial, starting?.detail);
    }).catch(() => {
      if (!alive) return;
      setBack(returnPath);
      void load(0, context?.filters ?? DEFAULT_FILTERS);
    });
    return () => { alive = false; activeRead.current?.abort(); };
  }, [load]);

  React.useEffect(() => {
    if (!selectedRecord) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setSelectedRecord(null);
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [selectedRecord]);

  React.useEffect(() => {
    if (!preferenceKey || loading || error) return;
    // An incoming link should not replace preferences unless the user runs a new query here.
    if (!changedFiltersHere.current && (back || readHistoryContext(new URLSearchParams(window.location.search)))) return;
    try { window.sessionStorage.setItem(preferenceKey + ':recent', historyContextHref(appliedFilters, page).split('?')[1]); }
    catch { /* Filtering still works without local storage. */ }
  }, [preferenceKey, appliedFilters, page, loading, error, back]);

  const totalPages = count === null ? null : Math.max(1, Math.ceil(count / PAGE_SIZE));
  const rangeStart = records.length ? page * PAGE_SIZE + 1 : 0;
  const rangeEnd = records.length ? page * PAGE_SIZE + records.length : 0;
  const visibleRange = records.length ? `${rangeStart.toLocaleString('zh-CN')}–${rangeEnd.toLocaleString('zh-CN')}` : '0';

  const activeFilters = React.useMemo(() => {
    const items: Array<{ key: keyof FilterState | 'years'; label: string }> = [];
    if (appliedFilters.company) items.push({ key: 'company', label: `${appliedFilters.exactCompany ? '同名企业' : '企业'} ${appliedFilters.company}` });
    if (appliedFilters.building) items.push({ key: 'building', label: `楼宇 ${appliedFilters.building}` });
    if (appliedFilters.source !== DEFAULT_FILTERS.source) items.push({ key: 'source', label: sourceLabel(appliedFilters.source) });
    if (appliedFilters.areaMin || appliedFilters.areaMax) {
      items.push({
        key: 'areaMin',
        label: `${appliedFilters.areaMin || '0'}–${appliedFilters.areaMax || '不限'} ㎡`,
      });
    }
    if (appliedFilters.yearFrom !== DEFAULT_FILTERS.yearFrom || appliedFilters.yearTo !== DEFAULT_FILTERS.yearTo) {
      items.push({ key: 'years', label: `${appliedFilters.yearFrom || '不限'}–${appliedFilters.yearTo || '不限'}` });
    }
    return items;
  }, [appliedFilters]);

  const updateFilter = <K extends keyof FilterState>(key: K, value: FilterState[K]) => {
    setFilters((current) => ({ ...current, [key]: value, ...(key === 'company' ? { exactCompany: false } : key === 'building' ? { buildingId: undefined } : {}) }));
  };

  const submitFilters = () => {
    changedFiltersHere.current = true;
    setAppliedFilters(filters);
    void load(0, filters);
  };

  const clearFilters = () => {
    changedFiltersHere.current = true;
    setFilters(DEFAULT_FILTERS);
    setAppliedFilters(DEFAULT_FILTERS);
    setAdvancedOpen(false);
    void load(0, DEFAULT_FILTERS);
  };

  const removeAppliedFilter = (key: keyof FilterState | 'years') => {
    changedFiltersHere.current = true;
    const next = { ...appliedFilters };
    if (key === 'years') {
      next.yearFrom = DEFAULT_FILTERS.yearFrom;
      next.yearTo = DEFAULT_FILTERS.yearTo;
    } else if (key === 'areaMin') {
      next.areaMin = '';
      next.areaMax = '';
    } else {
      next[key] = DEFAULT_FILTERS[key] as never;
      if (key === 'building') next.buildingId = undefined;
      if (key === 'company') next.exactCompany = false;
    }
    setFilters(next);
    setAppliedFilters(next);
    void load(0, next);
  };

  const currentContext = (detail?: string) => historyContextHref(appliedFilters, page, detail, back);
  const openBuildingHref = (row: LeaseReadRecord) => {
    if (row.building_match_scope !== 'exact' || !row.building_id) return null;
    return mapBuildingHref(row.building_id, { back: currentContext(row.read_id) });
  };
  const storeView = (slot: number) => {
    if (!preferenceKey) return;
    try {
      window.localStorage.setItem(preferenceKey + ':view:' + slot, historyContextHref(appliedFilters, 0).split('?')[1]);
      setNotice(`已保存到常用视图 ${slot}`);
    } catch { setNotice('此浏览器无法保存常用视图。'); }
  };
  const restoreView = (slot: number) => {
    const saved = preferenceKey && readSavedHistory(window.localStorage, preferenceKey + ':view:' + slot, canReadHistory === true);
    if (!saved) { setNotice(`常用视图 ${slot} 尚未保存。`); return; }
    changedFiltersHere.current = true;
    setNotice(`已载入常用视图 ${slot}`);
    setFilters(saved.filters);
    setAppliedFilters(saved.filters);
    void load(0, saved.filters);
  };

  const effectiveSource: SourceFilter = canReadHistory === true ? appliedFilters.source : 'live';
  const exportScope = [sourceLabel(effectiveSource), ...activeFilters.filter(item => item.key !== 'source' && item.key !== 'years').map(item => item.label),
    `年份 ${appliedFilters.yearFrom || '不限'}–${appliedFilters.yearTo || '不限'}`, count === null ? '数量待确认' : `共 ${count} 笔（所有结果页）`].join(' · ');
  const exportFiltered = async () => {
    if (exportRequest.current || !canReadHistory || count === null || count < 1 || count > EXPORT_LIMIT) return;
    const controller = new AbortController();
    exportRequest.current = controller;
    setExportBusy(true);
    setExportError('');
    try {
      const session = await getSessionFast();
      const token = session?.session.access_token;
      const headers = withImpersonationHeaders({ Authorization: `Bearer ${token}` });
      if (!token || session.role !== 'admin' || headers.has(IMPERSONATION_REQUEST_HEADER)) throw new Error('当前角色无法导出。');
      const records: LeaseReadRecord[] = [];
      const ids = new Set<string>();
      const base = leaseFilterParams(appliedFilters);
      for (let offset = 0; offset < count; offset += EXPORT_PAGE) {
        const params = new URLSearchParams(base);
        params.set('limit', String(EXPORT_PAGE));
        params.set('offset', String(offset));
        const response = await fetch(historyEndpoint(params), { headers, signal: controller.signal, cache: 'no-store' });
        const body = await response.json();
        if (!response.ok || body.access?.canReadHistory !== true || body.access?.impersonating ||
          body.count !== count || !Array.isArray(body.records) || body.records.length !== Math.min(EXPORT_PAGE, count - offset)) {
          throw new Error('成交范围或权限已变化，请刷新结果后重新导出。');
        }
        for (const row of body.records as LeaseReadRecord[]) {
          if (!row.read_id || ids.has(row.read_id)) throw new Error('分页结果已变化，请刷新后重试。');
          ids.add(row.read_id);
          records.push(row);
        }
      }
      const { createHistoryWorkbook } = await import('./exportWorkbook');
      const { workbookBlob } = await import('@/src/lib/excel');
      const book = await createHistoryWorkbook(records, exportScope);
      const [file, { default: saveAs }] = await Promise.all([workbookBlob(book), import('file-saver')]);
      controller.signal.throwIfAborted();
      const filename = '筛选成交.xlsx';
      await authorizeCriticalExport('EXPORT_LEASE_TRANSACTIONS', 'lease_history', records.length);
      controller.signal.throwIfAborted();
      saveAs(file, filename);
      logAction(session.user.email, 'EXPORT_LEASE_TRANSACTIONS', { record_count: records.length, file_name: filename, target_name: filename });
      setExportReview(false);
    } catch (cause) {
      if (!controller.signal.aborted) setExportError(cause instanceof Error ? cause.message : '导出未完成，请重试。');
    } finally {
      exportRequest.current = null;
      if (!controller.signal.aborted) setExportBusy(false);
    }
  };
  const canManage=manager && canReadHistory && !getImpersonationTargetUserId();
  useDraftEntry('leaseVoid', target => {
    const id = target.parts[0];
    if (!canManage || manager?.id !== target.owner_id || !/^[a-f\d-]{36}$/i.test(id)) return false;
    // This read verifies the original row even when it moved off the first page.
    // Only the reason editor opens. The actual void still needs a separate click.
    void leaseVersions(id).then(rows => {
      const row = rows.find(item => item.id === id && item.record_status === 'active');
      if (row) setVoidRow({ read_id: 'live:' + id, company: row.company ?? '' });
      else setEditError('这条成交已变化，请先查看最新版本。');
    }).catch(() => setEditError('暂时无法核对原成交，请刷新后重试。'));
    return true;
  });
  const refresh=()=>{
    knownCount.current=null;
    setSelectedRecord(null);setRecords([]);
    void load(page,appliedFilters);
  };
  async function editRecord(row:LeaseReadRecord){
    setEditError('');
    try {
      const id=row.read_id.slice(5);
      const active=(await leaseVersions(id)).find(r=>r.id===id&&r.record_status==='active');
      if(!active) throw new Error('记录已更新，请刷新列表。');
      setEditing(active);setSelectedRecord(null);
    } catch(cause) {setEditError(cause instanceof Error?cause.message:'无法打开记录。')}
  }
  const headerStatus = loading
    ? '正在读取'
    : error
      ? '读取异常'
      : `${appliedFilters.yearFrom || '不限'}–${appliedFilters.yearTo || '不限'} · ${sourceLabel(effectiveSource)}`;

  return (
    <div className="min-h-[calc(100dvh-var(--simulation-height,0px))] bg-[var(--cd-color-workspace)] text-[var(--cd-color-text-primary)]">
      <header className="sticky top-[var(--simulation-height,0px)] z-30 border-b border-[var(--cd-color-border)] bg-[var(--cd-color-surface)]/96 backdrop-blur-sm">
        <div className="mx-auto max-w-[1800px]">
          <AppHeader
            title="成交数据库"
            actions={<BrokerSearchLink />}
            leading={<Database className="h-[17px] w-[17px] text-[var(--cd-color-brand)]" aria-hidden="true" />}
            homeHref="/lease-submission"
            homeLabel="返回租赁成交"
            status={<span className={`text-[13px] ${error ? 'text-[var(--cd-color-danger)]' : 'text-[var(--cd-color-text-secondary)]'}`}>{headerStatus}</span>}
          />
        </div>
        {back && <a href={back} className="inline-flex min-h-11 items-center px-4 text-sm text-[var(--cd-color-brand)] underline">返回来源</a>}
      </header>

      <main className="mx-auto max-w-[1800px] px-3 py-3 sm:px-5 sm:py-4">
        {canManage && <div className="mb-2 mr-3 inline-flex flex-wrap items-center gap-3 text-sm">
          <Button variant="secondary" onClick={()=>setVoided(v=>!v)}>{voided?'返回当前生效':'已作废'}</Button>
          {editError&&<p role="alert" className="text-red-800">{editError}</p>}
        </div>}
        {canManage&&voided?<VoidedLeases onChange={refresh}/>:<>
        <div className="mb-2 inline-flex flex-wrap items-center gap-3 empty:hidden">
          <LeaseExpiryLink />
          {canReadHistory === true && !getImpersonationTargetUserId() && <>
          <Button type="button" variant="secondary" disabled={loading || Boolean(error) || !count || count > EXPORT_LIMIT}
            onClick={() => { setExportError(''); setExportReview(true); }}>导出筛选结果</Button>
          {!loading && !error && records.length > 0 && <PitchLeaseAction filters={appliedFilters} source={effectiveSource} />}
          {count !== null && count > EXPORT_LIMIT && <span className="text-sm">请缩小到 {EXPORT_LIMIT} 笔以内。</span>}
          </>}
        </div>
        {exportReview && <ExportReview title="核对成交导出" scope={exportScope}
          contents="包含成交明细和筛选范围。"
          confirmLabel="下载 Excel" busy={exportBusy} error={exportError} onClose={() => setExportReview(false)} onConfirm={() => { void exportFiltered(); }} />}

        {preferenceKey && <details className="mb-3 rounded-md border border-[var(--cd-color-border)] bg-[var(--cd-color-surface)] px-3 text-sm">
          <summary className="flex min-h-11 cursor-pointer items-center">常用视图</summary>
          <div className="flex flex-wrap items-center gap-2 pb-2">
            {[1, 2].map(slot => <div key={slot} className="flex items-center gap-1">
              <Button type="button" variant="secondary" onClick={() => restoreView(slot)}>视图 {slot}</Button>
              <Button type="button" variant="ghost" disabled={loading || Boolean(error)} onClick={() => storeView(slot)}>保存到 {slot}</Button>
            </div>)}
            <span role="status">{notice}</span>
          </div>
        </details>}

        <section className="overflow-hidden rounded-[var(--cd-radius-lg)] border border-[var(--cd-color-border)] bg-[var(--cd-color-surface)] shadow-[var(--cd-shadow-sm)]">
          <form
            onSubmit={(event) => {
              event.preventDefault();
              submitFilters();
            }}
            className="border-b border-[var(--cd-color-border)]"
          >
            <div className="flex flex-col gap-2.5 p-3 lg:flex-row lg:items-center">
              <div className="relative min-w-0 flex-1">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--cd-color-text-secondary)]" aria-hidden="true" />
                <input
                  value={filters.company}
                  onChange={(event) => updateFilter('company', event.target.value)}
                  placeholder="公司、区域或备注"
                  aria-label="搜索公司名称"
                  className="h-9 w-full rounded-[var(--cd-radius-md)] border border-[var(--cd-color-border)] bg-white pl-8 pr-3 text-[13px] outline-none transition-colors placeholder:text-[var(--cd-color-text-secondary)] focus:border-[var(--cd-color-brand)] focus:ring-2 focus:ring-[var(--cd-color-focus)]"
                />
              </div>
              <div className="relative min-w-0 flex-1">
                <Building2 className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--cd-color-text-secondary)]" aria-hidden="true" />
                <input
                  value={filters.building}
                  onChange={(event) => updateFilter('building', event.target.value)}
                  placeholder="楼宇或曾用名"
                  aria-label="搜索楼宇名称"
                  className="h-9 w-full rounded-[var(--cd-radius-md)] border border-[var(--cd-color-border)] bg-white pl-8 pr-3 text-[13px] outline-none transition-colors placeholder:text-[var(--cd-color-text-secondary)] focus:border-[var(--cd-color-brand)] focus:ring-2 focus:ring-[var(--cd-color-focus)]"
                />
              </div>

              {canReadHistory === true ? (
                <div className="flex shrink-0 rounded-[var(--cd-radius-md)] border border-[var(--cd-color-border)] bg-[var(--cd-color-surface-alt)] p-0.5">
                  {([
                    ['', '全部'],
                    ['live', '实时'],
                    ['history', '历史'],
                  ] as const).map(([value, label]) => (
                    <button
                      key={label}
                      type="button"
                      onClick={() => updateFilter('source', value)}
                      className={`h-7 rounded-[5px] px-3 text-[13px] font-medium transition-colors ${touchTarget} ${
                        filters.source === value
                          ? 'bg-white text-[var(--cd-color-text-primary)] shadow-[var(--cd-shadow-sm)]'
                          : 'text-[var(--cd-color-text-secondary)] hover:text-[var(--cd-color-text-primary)]'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              ) : canReadHistory === false ? (
                <div className="flex h-8 shrink-0 items-center rounded-[var(--cd-radius-md)] border border-[var(--cd-color-border)] bg-[var(--cd-color-surface-alt)] px-3 text-[13px] font-medium text-[var(--cd-color-text-secondary)]">
                  实时
                </div>
              ) : null}

              <Button type="button" variant="ghost" size="sm" className={touchTarget} onClick={() => setAdvancedOpen((open) => !open)} aria-expanded={advancedOpen}>
                <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
                筛选
              </Button>
              <Button type="submit" size="sm" disabled={loading} className={`min-w-[68px] ${touchHeight}`}>
                {loading ? '查询中' : '查询'}
              </Button>
            </div>

            {advancedOpen ? (
              <div className="grid gap-3 border-t border-[var(--cd-color-border)] bg-[var(--cd-color-surface-alt)]/60 px-3 py-3 sm:grid-cols-2 lg:grid-cols-4">
                <label className="block">
                  <span className="mb-1 block text-[13px] font-medium text-[var(--cd-color-text-secondary)]">起始年份</span>
                  <input
                    value={filters.yearFrom}
                    onChange={(event) => updateFilter('yearFrom', event.target.value)}
                    inputMode="numeric"
                    placeholder="2015"
                    className="h-8 w-full rounded-[var(--cd-radius-md)] border border-[var(--cd-color-border)] bg-white px-2.5 text-[13px] outline-none focus:border-[var(--cd-color-brand)] focus:ring-2 focus:ring-[var(--cd-color-focus)]"
                  />
                </label>
                <label className="block">
                  <span className="mb-1 block text-[13px] font-medium text-[var(--cd-color-text-secondary)]">结束年份</span>
                  <input
                    value={filters.yearTo}
                    onChange={(event) => updateFilter('yearTo', event.target.value)}
                    inputMode="numeric"
                    placeholder={String(CURRENT_YEAR)}
                    className="h-8 w-full rounded-[var(--cd-radius-md)] border border-[var(--cd-color-border)] bg-white px-2.5 text-[13px] outline-none focus:border-[var(--cd-color-brand)] focus:ring-2 focus:ring-[var(--cd-color-focus)]"
                  />
                </label>
                <label className="block">
                  <span className="mb-1 block text-[13px] font-medium text-[var(--cd-color-text-secondary)]">最小面积（㎡）</span>
                  <input
                    value={filters.areaMin}
                    onChange={(event) => updateFilter('areaMin', event.target.value)}
                    inputMode="decimal"
                    placeholder="不限"
                    className="h-8 w-full rounded-[var(--cd-radius-md)] border border-[var(--cd-color-border)] bg-white px-2.5 text-[13px] outline-none focus:border-[var(--cd-color-brand)] focus:ring-2 focus:ring-[var(--cd-color-focus)]"
                  />
                </label>
                <label className="block">
                  <span className="mb-1 block text-[13px] font-medium text-[var(--cd-color-text-secondary)]">最大面积（㎡）</span>
                  <input
                    value={filters.areaMax}
                    onChange={(event) => updateFilter('areaMax', event.target.value)}
                    inputMode="decimal"
                    placeholder="不限"
                    className="h-8 w-full rounded-[var(--cd-radius-md)] border border-[var(--cd-color-border)] bg-white px-2.5 text-[13px] outline-none focus:border-[var(--cd-color-brand)] focus:ring-2 focus:ring-[var(--cd-color-focus)]"
                  />
                </label>
              </div>
            ) : null}
          </form>

          {activeFilters.length > 0 ? (
            <div className="flex min-h-10 flex-wrap items-center gap-1.5 border-b border-[var(--cd-color-border)] px-3 py-2">
              {activeFilters.map((item) => (
                <button
                  key={`${item.key}-${item.label}`}
                  type="button"
                  onClick={() => removeAppliedFilter(item.key)}
                  className="inline-flex h-6 items-center gap-1 rounded-[var(--cd-radius-sm)] bg-[var(--cd-color-surface-alt)] px-2 text-[13px] text-[var(--cd-color-text-secondary)] transition-colors hover:text-[var(--cd-color-text-primary)]"
                  title="移除此筛选"
                >
                  {item.label}
                  <X className="h-2.5 w-2.5" aria-hidden="true" />
                </button>
              ))}
              <button
                type="button"
                onClick={clearFilters}
                className="ml-auto inline-flex h-6 items-center gap-1 px-1.5 text-[13px] text-[var(--cd-color-text-secondary)] transition-colors hover:text-[var(--cd-color-brand)]"
              >
                <RotateCcw className="h-3 w-3" aria-hidden="true" />
                清除
              </button>
            </div>
          ) : null}

          <div className="flex flex-col gap-1.5 border-b border-[var(--cd-color-border)] px-3.5 py-2 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex min-w-0 items-baseline gap-2">
              <h2 className="text-[13px] font-semibold text-[var(--cd-color-text-primary)]">成交记录</h2>
              {count !== null ? (
                <span className="text-[13px] tabular-nums text-[var(--cd-color-text-secondary)]">{count.toLocaleString('zh-CN')} 条</span>
              ) : !loading && !error && countStatus === 'loading' ? (
                <span className="text-[13px] text-[var(--cd-color-text-secondary)]">正在统计总数…</span>
              ) : !loading && !error && countStatus === 'error' ? (
                <Button size="sm" variant="ghost" onClick={() => { if (pendingCount.current) void loadCount(pendingCount.current); }}>重试总数</Button>
              ) : null}
            </div>
            <div className="text-[13px] tabular-nums text-[var(--cd-color-text-secondary)]">
              {!loading && !error && (count === null ? `当前 ${visibleRange}` : `${visibleRange} / ${count.toLocaleString('zh-CN')}`)}
            </div>
          </div>

          {emptyPage !== null && !loading && !error && (
            <p role="status" className="px-3.5 pt-2 text-[13px] text-[var(--cd-color-text-secondary)]">
              第 {emptyPage} 页已无记录，已保留筛选条件并返回第 1 页。
            </p>
          )}
          {loading ? (
            <div className="p-6"><LoadingState label="正在读取成交记录" rows={6} /></div>
          ) : error ? (
            <div className="flex min-h-44 flex-col items-center justify-center gap-3 p-5 text-center">
              <div className="text-[13px] font-medium text-[var(--cd-color-danger)]">成交数据暂时无法读取</div>
              <div className="max-w-lg text-[13px] leading-5 text-[var(--cd-color-text-secondary)]">{error}</div>
              <Button size="sm" variant="secondary" onClick={() => void load(page, appliedFilters)}>重新加载</Button>
            </div>
          ) : records.length === 0 ? (
            <div className="flex min-h-44 flex-col items-center justify-center p-5 text-center">
              <Database className="mb-3 h-7 w-7 text-[var(--cd-color-text-secondary)]" aria-hidden="true" />
              <div className="text-[13px] font-medium">没有符合条件的成交记录</div>
              <div className="mt-1 text-[13px] text-[var(--cd-color-text-secondary)]">可调整年份、面积、公司或楼宇条件。</div>
              <Button className="mt-2" size="sm" variant="secondary" onClick={clearFilters}>恢复默认条件</Button>
            </div>
          ) : (
            <div className="min-w-0">
              <table className="block w-full border-collapse text-[13px] md:table md:table-fixed">
                <colgroup className="hidden md:table-column-group">
                  <col className="w-[14%]" /><col className="w-[23%]" /><col className="w-[23%]" />
                  <col className="w-[14%]" /><col className="w-[11%]" /><col className="w-[15%]" />
                </colgroup>
                <thead className="hidden bg-[var(--cd-color-surface-alt)] text-[13px] text-[var(--cd-color-text-secondary)] md:table-header-group">
                  <tr>
                    {['成交时间', '公司', '楼宇 / 商圈', '行业', '面积', '表面租金'].map((label, index) => (
                      <th
                        key={label}
                        className={`border-b border-[var(--cd-color-border)] px-3.5 py-2.5 font-medium ${index >= 4 ? 'text-right' : 'text-left'}`}
                      >
                        {label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="block md:table-row-group">
                  {records.map((row) => (
                    <tr
                      key={row.read_id}
                      tabIndex={0}
                      role="button"
                      onClick={() => openAuditedRecord(row)}
                      onKeyDown={(event) => {
                        if (event.currentTarget!==event.target) return;
                        if (event.key === 'Enter' || event.key === ' ') {
                          event.preventDefault();
                          openAuditedRecord(row);
                        }
                      }}
                      className="grid cursor-pointer grid-cols-2 gap-x-3 gap-y-1.5 border-b border-[var(--cd-color-border)]/60 px-3.5 py-3 outline-none transition-colors last:border-b-0 hover:bg-[#f8fafc] focus-visible:bg-[var(--cd-color-brand-soft)] md:table-row"
                    >
                      <td className="order-2 min-w-0 text-right align-top md:px-3.5 md:py-2.5 md:text-left">
                        <div className="flex flex-wrap items-baseline justify-end gap-x-2 tabular-nums md:justify-start">
                          <span>{periodLabel(row)}</span>
                          {!effectiveSource && <span className="text-[var(--cd-color-text-secondary)]">{sourceLabel(row.record_source)}</span>}
                        </div>
                        <div className="text-[var(--cd-color-text-secondary)]">起租 {formatLeaseStartMonth(row.lease_start_month, row.is_lease_start_unknown)}</div>
                      </td>
                      <td className="order-1 min-w-0 align-top md:px-3.5 md:py-2.5">
                        <div className="[overflow-wrap:anywhere] font-semibold text-[var(--cd-color-text-primary)]">{row.company || '—'}</div>
                        {canManage && row.record_source==='live' && row.read_id.startsWith('live:') && <div className="flex flex-wrap gap-x-3 text-sm font-medium text-[#003e7e] [&_button]:min-h-9 max-md:[&_button]:min-h-11">
                          <button onClick={event=>{event.stopPropagation();void editRecord(row)}}>编辑</button>
                          <button className="text-red-800" onClick={event=>{event.stopPropagation();setVoidRow(row)}}>作废 / 删除</button>
                        </div>}
                      </td>
                      <td className="order-3 col-span-2 min-w-0 align-top md:px-3.5 md:py-2.5">
                        <div className="[overflow-wrap:anywhere] text-[var(--cd-color-text-primary)]">{row.new_building || '—'}</div>
                        {(row.sub_market || row.district) && <div className="text-[var(--cd-color-text-secondary)]">{row.sub_market || row.district}</div>}
                      </td>
                      <td className="order-6 col-span-2 min-w-0 align-top md:px-3.5 md:py-2.5">
                        <div className="[overflow-wrap:anywhere] text-[var(--cd-color-text-secondary)]">{row.industry || '—'}</div>
                      </td>
                      <td className="order-4 min-w-0 align-top tabular-nums md:px-3.5 md:py-2.5 md:text-right">
                        <span className="font-medium text-[var(--cd-color-text-primary)]">{fmtNumber(row.area_sqm, 0)}</span>
                        <span className="ml-1 text-[13px] text-[var(--cd-color-text-secondary)]">㎡</span>
                      </td>
                      <td className="order-5 min-w-0 [overflow-wrap:anywhere] text-right align-top tabular-nums md:px-3.5 md:py-2.5">
                        <div className="font-medium text-[var(--cd-color-text-primary)]"><span className="font-normal text-[var(--cd-color-text-secondary)] md:hidden">表面租金 </span>{formatLeaseRent(row.face_rent)}</div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <div className="flex min-h-12 items-center justify-between border-t border-[var(--cd-color-border)] bg-[var(--cd-color-surface-alt)]/35 px-3.5 py-2">
            <div className="text-[13px] text-[var(--cd-color-text-secondary)]">每页 {PAGE_SIZE} 条 · {totalPages === null ? `第 ${page + 1} 页` : `第 ${Math.min(page + 1, totalPages)} / ${totalPages} 页`}</div>
            <div className="flex items-center gap-1">
              <Button
                size="sm"
                variant="ghost"
                disabled={loading || page <= 0}
                onClick={() => void load(page - 1, appliedFilters)}
                aria-label="上一页"
              >
                <ChevronLeft className="h-4 w-4" aria-hidden="true" />
                上一页
              </Button>
              <Button
                size="sm"
                variant="ghost"
                disabled={loading || totalPages === null || page + 1 >= totalPages}
                onClick={() => void load(page + 1, appliedFilters)}
                aria-label="下一页"
              >
                下一页
                <ChevronRight className="h-4 w-4" aria-hidden="true" />
              </Button>
            </div>
          </div>
        </section>
        </>}
      </main>
      {canManage&&manager&&editing&&<LeaseForm isOpen mode="edit" userId={manager.id} userName={manager.name} initialData={editing} onClose={()=>setEditing(null)} onSubmitSuccess={refresh}/>}
      {canManage&&voidRow&&<VoidLease id={voidRow.read_id.slice(5)} name={voidRow.company||'成交记录'} onClose={()=>setVoidRow(null)} onChange={refresh}/>}

      {selectedRecord ? (
        <>
          <button
            type="button"
            aria-label="关闭成交详情"
            onClick={() => setSelectedRecord(null)}
            className="fixed inset-x-0 bottom-0 top-[var(--simulation-height,0px)] z-40 cursor-default bg-slate-950/15"
          />
          <aside
            role="dialog"
            aria-modal="true"
            aria-label="成交详情"
            className="fixed bottom-0 top-[var(--simulation-height,0px)] right-0 z-50 flex w-full max-w-[440px] flex-col border-l border-[var(--cd-color-border)] bg-[var(--cd-color-surface)] shadow-[var(--cd-shadow-drawer)]"
          >
            <div className="flex h-[var(--cd-header-height)] items-center justify-between border-b border-[var(--cd-color-border)] px-5">
              <div>
                <div className="text-[13px] font-semibold text-[var(--cd-color-text-primary)]">成交详情</div>
                <div className="mt-0.5 text-[13px] text-[var(--cd-color-text-secondary)]">{periodLabel(selectedRecord)} · {sourceLabel(selectedRecord.record_source)}</div>
              </div>
              <button
                type="button"
                onClick={() => setSelectedRecord(null)}
                aria-label="关闭"
                className="inline-flex size-11 items-center justify-center rounded-[var(--cd-radius-md)] text-[var(--cd-color-text-secondary)] transition-colors hover:bg-[var(--cd-color-surface-alt)] hover:text-[var(--cd-color-text-primary)]"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto">
              {canManage&&selectedRecord.record_source==='live'&&selectedRecord.read_id.startsWith('live:')&&<LeaseVersions key={selectedRecord.read_id} sourceId={selectedRecord.read_id.slice(5)}/>}
              <div className="border-b border-[var(--cd-color-border)] px-4 py-3">
                <div className="text-[17px] font-semibold tracking-[-0.02em]">{selectedRecord.company || '未标注公司'}</div>
                <div className="mt-1 flex flex-wrap items-baseline gap-x-2 text-[13px] text-[var(--cd-color-text-secondary)]">
                  <span>{selectedRecord.new_building || '未标注楼宇'}</span>
                  {selectedRecord.building_match_scope === 'unmapped' && <span>楼宇归属待确认</span>}
                  {selectedRecord.building_match_scope === 'project' && <span>仅到项目</span>}
                  {selectedRecord.building_match_scope === 'reference' && <span>历史楼宇</span>}
                </div>
                <div className="mt-3 grid grid-cols-2 gap-x-4 border-t border-[var(--cd-color-border)]">
                  <DetailItem label="成交面积" value={`${fmtNumber(selectedRecord.area_sqm, 0)} ㎡`} numeric />
                  <DetailItem label="起租时间" value={formatLeaseStartMonth(selectedRecord.lease_start_month, selectedRecord.is_lease_start_unknown)} />
                  <DetailItem label="租期" value={selectedRecord.lease_term_months == null ? '—' : `${fmtNumber(selectedRecord.lease_term_months, 0)} 个月`} numeric />
                  <DetailItem label="表面租金" value={formatLeaseRent(selectedRecord.face_rent)} numeric />
                  <DetailItem label="有效租金" value={formatLeaseRent(selectedRecord.effective_rent)} numeric />
                </div>
              </div>

              <div className="px-4 py-3">
                <div className="mb-1 text-[13px] font-semibold text-[var(--cd-color-text-primary)]">市场与需求</div>
                <DetailItem label="商圈 / 行政区" value={[selectedRecord.sub_market, selectedRecord.district].filter(Boolean).join(' · ') || '—'} />
                <DetailItem label="行业 / 子行业" value={[selectedRecord.industry, selectedRecord.sub_industry].filter(Boolean).join(' · ') || '—'} />
                <DetailItem label="需求类型" value={selectedRecord.demand_type || '—'} />
                <DetailItem label="成交时间精度" value={selectedRecord.transaction_time_precision || selectedRecord.transaction_period || '—'} />
                <DetailItem label="代理公司 / 人员" value={[selectedRecord.agency_company, selectedRecord.agency_person].filter(Boolean).join(' · ') || '—'} />
                <DetailItem label="数据质量" value={selectedRecord.quality_status || '—'} />
                <DetailItem label="备注" value={selectedRecord.remarks || '—'} />
              </div>
            </div>

            <div className="flex flex-wrap gap-3 border-t border-[var(--cd-color-border)] bg-[var(--cd-color-surface-alt)] px-5 py-2 text-sm text-[var(--cd-color-brand)]">
              {selectedRecord.company && <a className="inline-flex min-h-11 items-center underline" href={dealHistoryHref({ company: selectedRecord.company }, currentContext(selectedRecord.read_id))}>查看同名企业成交</a>}
              {openBuildingHref(selectedRecord) && <a className="inline-flex min-h-11 items-center underline" href={openBuildingHref(selectedRecord)!}>打开地图楼宇</a>}
              {selectedRecord.building_match_scope === 'exact' && selectedRecord.building_id && <a className="inline-flex min-h-11 items-center underline" href={dealHistoryHref({ id: selectedRecord.building_id, name: selectedRecord.new_building || '当前楼宇' }, currentContext(selectedRecord.read_id))}>查看楼宇成交</a>}
            </div>
          </aside>
        </>
      ) : null}

      <div className="sr-only" aria-live="polite">
        {loading ? '正在查询成交数据' : error ? '成交数据暂时无法读取' : count === null
          ? (countStatus === 'error' ? '成交记录已加载，总数暂不可用' : '成交记录已加载，正在统计总数')
          : `查询完成，共 ${count} 条记录`}
      </div>
    </div>
  );
}
