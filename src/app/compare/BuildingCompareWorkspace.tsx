'use client';
import { observeBusinessReading } from '@/src/utils/businessReadingAudit';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import Image from 'next/image';
import { z } from 'zod';
import { MarketReferencePhoto } from '@/src/components/ui/MarketReferencePhoto';
import { photoSummaries, type BuildingPhotoSummary } from '@/src/lib/building-photos/model';
import { loadStoredBuildingPhoto } from '@/src/services/buildingPhotosClient';
import { Check, ChevronDown, ChevronRight, Download, Search, SlidersHorizontal, X } from 'lucide-react';

import { useIsDemo } from '@/src/components/demo';
import { PageErrorBoundary } from '@/src/components/ErrorBoundary/PageErrorBoundary';
import { useAppSession } from '@/src/components/SessionProvider';
import { useDocumentTitle } from '@/src/hooks/useDocumentTitle';
import { truncateTitleSegment } from '@/src/lib/pageTitle';
import { useImpersonation } from '@/src/contexts/ImpersonationContext';
import type { CompareReadIdentity } from '@/src/services/mapDataClient';
import { MAX_COMPARE_COMPETITORS } from '@/src/lib/compareReadContract';
import { CompareHeader } from './CompareHeader';
import { useComparePayload } from './useComparePayload';

import { GROUPS, FIELD_MAP, type Field } from '@/src/lib/comparisonFields';
import { BROKER_ID } from '@/src/lib/broker/links';
const OPERATOR_LABELS = {
  contains: '包含', equals: '等于', gt: '大于', gte: '大于等于', lt: '小于', lte: '小于等于',
  between: '区间', before: '不晚于', after: '不早于', yes: '有', no: '无',
};
type Operator = keyof typeof OPERATOR_LABELS;

const filterSchema = z.object({
  id: z.string(), key: z.string(), value: z.string(), valueTo: z.string().optional(),
  operator: z.custom<Operator>(value => typeof value === 'string' && Object.hasOwn(OPERATOR_LABELS, value)),
});
type Row = {
  id: string;
  name: string;
  grade: string;
  submarket: string;
  district: string;
  brochure: Record<string, unknown>;
  metrics: Record<string, number | null>;
  metricPeriod: string | null;
  photos?: BuildingPhotoSummary[];
};

const FIELDS = GROUPS.flatMap(group => group.fields);
const GRADE: Record<string, string> = { P: '超甲级', A: '甲级', B: '乙级', BP: '产业园' };

function numeric(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function normalizeMetric(key: string, value: unknown): number | null {
  const parsed = numeric(value);
  if (parsed === null) return null;
  // building_metrics stores vacancy_rate as a 0-1 ratio; the comparison UI uses 0-100 percent.
  return key === 'vacancy_rate' ? parsed * 100 : parsed;
}

function defaultOperator(field: Field): Operator {
  if (field.kind === 'boolean') return 'yes';
  if (field.kind === 'date') return 'after';
  if (field.kind === 'number' || field.kind === 'percent') return 'gte';
  return 'contains';
}

function shapeRows(payload: ReturnType<typeof useComparePayload>['value']): Row[] {
  if (!payload) return [];
  const brochures = new Map<string, Record<string, unknown>>();
  for (const raw of payload.brochures) {
    const record = raw as Record<string, unknown>;
    const id = typeof record.building_id === 'string' ? record.building_id : '';
    if (id && !brochures.has(id)) brochures.set(id, record);
  }

  return payload.buildings.map((item: Record<string, unknown>) => {
    const latest = Array.isArray(item.building_metrics) ? item.building_metrics[0] as Record<string, unknown> | undefined : undefined;
    const metrics: Record<string, number | null> = {};
    if (latest) {
      for (const key of ['total_area', 'asking_rent', 'management_fee', 'face_rent', 'rent_free_period', 'net_effective_rent', 'vacancy_rate', 'vacant_area']) {
        metrics[key] = normalizeMetric(key, latest[key]);
      }
    }
    return {
      id: String(item.id), name: String(item.name || '未命名楼宇'), grade: String(item.grade || ''),
      submarket: String(item.submarket || ''), district: String(item.district || ''), brochure: brochures.get(String(item.id)) ?? {}, metrics,
      photos: Array.isArray(item.photos) ? photoSummaries(item.photos) : undefined,
      metricPeriod: latest?.record_year && latest?.record_quarter ? `${latest.record_year} Q${latest.record_quarter}` : null,
    };
  });
}

const preferenceSchema = z.object({
  competitors: z.array(z.string()).max(MAX_COMPARE_COMPETITORS).nullable(),
  filters: z.array(filterSchema.refine(filter => FIELD_MAP.has(filter.key))),
  onlyDiff: z.boolean(),
  hideEmpty: z.boolean(),
});
type Preferences = z.infer<typeof preferenceSchema>;
type Filter = z.infer<typeof filterSchema>;
const defaultPreferences: Preferences = { competitors: null, filters: [], onlyDiff: false, hideEmpty: false };

function readPreferences(key: string): Preferences | undefined {
  try {
    return preferenceSchema.safeParse(JSON.parse(sessionStorage.getItem(key) ?? 'null')).data;
  } catch {
    return undefined;
  }
}

function limitCompetitors(ids: string[], targetId: string) {
  return [...new Set(ids)].filter(id => id && id !== targetId).slice(0, MAX_COMPARE_COMPETITORS);
}

function loadPreferences(key: string, targetId: string, urlCompetitors: string | null, carry?: string[]) {
  const saved = readPreferences(key);
  return {
    ...defaultPreferences,
    ...saved,
    competitors: urlCompetitors !== null ? limitCompetitors(urlCompetitors.split(','), targetId)
      : saved ? saved.competitors : carry ? limitCompetitors(carry, targetId) : null,
  };
}

function filterLabel(filter: Filter) {
  const field = FIELD_MAP.get(filter.key)!;
  const label = `${field.label} ${OPERATOR_LABELS[filter.operator]}`;
  if (field.kind === 'boolean') return label;
  const value = filter.operator === 'between' ? `${filter.value}–${filter.valueTo}` : filter.value;
  return `${label} ${value}${field.unit ? ` ${field.unit}` : ''}`;
}

function suggestCompetitors(rows: Row[], target?: Row) {
  return target ? rows.filter(row => row !== target && (
    row.submarket === target.submarket || row.grade === target.grade
  )).slice(0, 3).map(row => row.id) : [];
}

function CompareBuildingPhoto({ row, photo }: { row: Row; photo: BuildingPhotoSummary }) {
  const [picture, setPicture] = useState<{ url: string; source?: string | null; credit?: string | null; license?: string | null }>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    let objectUrl: string | undefined;
    void loadStoredBuildingPhoto(row.id, photo.id, controller.signal, 'preview').then(access => {
      if (controller.signal.aborted) return;
      if (access.previewBlob) objectUrl = URL.createObjectURL(access.previewBlob);
      const url = objectUrl ?? access.url;
      if (url) setPicture({ url, source: access.source_url, credit: access.attribution_text || access.source_name,
        license: access.license_url });
      else setFailed(true);
    }).catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => {
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [row.id, photo.id]);
  if (failed) return <MarketReferencePhoto submarket={row.submarket} grade={row.grade} compact />;
  if (!picture) return null;
  return <figure className="mt-2">
    <Image src={picture.url} alt={photo.caption} width={320} height={180} unoptimized loading="lazy"
      className="aspect-video w-full rounded-md object-cover" onError={() => setFailed(true)} />
    <figcaption className="mt-1 flex flex-wrap gap-x-2 text-xs font-normal">
      <span>{photo.caption}</span>
      {picture.source ? <a href={picture.source} target="_blank" rel="noopener noreferrer">{picture.credit || '照片来源'}</a> : picture.credit}
      {picture.license && <a href={picture.license} target="_blank" rel="noopener noreferrer">许可</a>}
    </figcaption>
  </figure>;
}

function Workspace({ token, userId, role, targetUserId, scope, allowPitch }: CompareReadIdentity & { scope: string; allowPitch: boolean }) {
  const params = useSearchParams();
  const targetId = params.get('buildingId') || '';
  const urlCompetitors = params.get('competitors');
  const returnTo = params.get('returnTo');
  const backHref = params.get('back');
  const preferenceKey = `building-compare:v1:${JSON.stringify([scope, targetId])}`;
  const [entry, setEntry] = useState(() => ({
    targetId, urlCompetitors, preferences: loadPreferences(preferenceKey, targetId, urlCompetitors),
  }));
  const { competitors, filters, onlyDiff, hideEmpty } = entry.preferences;
  const updatePreferences = (update: (previous: Preferences) => Preferences) => {
    setEntry(previous => ({ ...previous, preferences: update(previous.preferences) }));
  };
  const [query, setQuery] = useState('');
  const [fieldKey, setFieldKey] = useState('elevator_vip');
  const [operator, setOperator] = useState<Operator>('gte');
  const [value, setValue] = useState('1');
  const [valueTo, setValueTo] = useState('');
  const [rangeError, setRangeError] = useState('');
  const [exportState, setExportState] = useState<'idle' | 'busy' | 'error'>('idle');
  const [selectionNotice, setSelectionNotice] = useState('');
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [retry, setRetry] = useState(0);
  const [denial, setDenial] = useState<{ token: string; message: string } | null>(null);
  const authorizationError = denial?.token === token ? denial.message : null;
  const setAuthorizationError = useCallback((message: string) => setDenial({ token, message }), [token]);
  const [mobileSelectionOpen, setMobileSelectionOpen] = useState(false);
  const selectionPanelId = React.useId();
  const rangeErrorId = React.useId();
  const selectionToggleRef = React.useRef<HTMLButtonElement>(null);

  const identity = { token, userId, role, targetUserId };
  const catalog = useComparePayload(identity, 'catalog', retry, setAuthorizationError);
  const rows = useMemo(() => shapeRows(catalog.value).sort((a, b) => a.name.localeCompare(b.name, 'zh-CN')), [catalog.value]);
  const rowsById = useMemo(() => new Map(rows.map((row) => [row.id, row])), [rows]);
  const target = rowsById.get(targetId);
  const defaultCompetitors = useMemo(() => suggestCompetitors(rows, target), [rows, target]);
  const selected = useMemo(() => new Set([
    ...(target ? [target.id] : []),
    ...(competitors ?? defaultCompetitors).filter(id => rowsById.has(id)),
  ]), [competitors, defaultCompetitors, rowsById, target]);

  if (entry.targetId !== targetId || entry.urlCompetitors !== urlCompetitors) {
    const previousTarget = rowsById.get(entry.targetId);
    const previousIds = (competitors ?? suggestCompetitors(rows, previousTarget)).filter(id => rowsById.has(id));
    if (previousTarget) previousIds.push(previousTarget.id);
    setEntry({
      targetId, urlCompetitors,
      preferences: entry.targetId !== targetId ? loadPreferences(preferenceKey, targetId, urlCompetitors, previousIds)
        : { ...entry.preferences, competitors: urlCompetitors === null ? competitors : limitCompetitors(urlCompetitors.split(','), targetId) },
    });
    setSelectionNotice('');
  }

  useEffect(() => {
    try {
      const saved = { competitors: competitors ?? (catalog.value ? defaultCompetitors : null), filters, onlyDiff, hideEmpty };
      sessionStorage.setItem(preferenceKey, JSON.stringify(saved));
    } catch { /* Explicit links and in-page changes still work without storage. */ }
  }, [preferenceKey, competitors, catalog.value, defaultCompetitors, filters, onlyDiff, hideEmpty]);

  const field = FIELD_MAP.get(fieldKey) || FIELDS[0];
  const valueFor = (row: Row, item: Field): unknown => {
    if (item.key === 'name_cn') return row.brochure.name_cn || row.name;
    if (item.source === 'metric') return row.metrics[item.key];
    if (item.source === 'building') return row[item.key as keyof Pick<Row, 'id' | 'name' | 'grade' | 'submarket' | 'district'>];
    return row.brochure[item.key];
  };

  const matches = (row: Row, filter: Filter): boolean => {
    const item = FIELD_MAP.get(filter.key);
    if (!item) return true;
    const raw = valueFor(row, item);
    if (raw === null || raw === undefined || raw === '') return false;
    if (filter.operator === 'yes') return raw === true || raw === 'true';
    if (filter.operator === 'no') return raw === false || raw === 'false';
    if (item.kind === 'number' || item.kind === 'percent') {
      const n = Number(raw), from = Number(filter.value), to = Number(filter.valueTo);
      if (!Number.isFinite(n) || !Number.isFinite(from)) return false;
      if (filter.operator === 'gt') return n > from;
      if (filter.operator === 'gte') return n >= from;
      if (filter.operator === 'lt') return n < from;
      if (filter.operator === 'lte') return n <= from;
      if (filter.operator === 'equals') return n === from;
      return Number.isFinite(to) && n >= from && n <= to;
    }
    if (item.kind === 'date') {
      const date = String(raw).slice(0, 10);
      if (filter.operator === 'before') return date <= filter.value;
      if (filter.operator === 'after') return date >= filter.value;
      if (filter.operator === 'equals') return date === filter.value;
      return Boolean(filter.valueTo) && date >= filter.value && date <= (filter.valueTo || '');
    }
    const actual = String(raw).toLocaleLowerCase();
    const expected = filter.value.toLocaleLowerCase();
    return filter.operator === 'equals' ? actual === expected : actual.includes(expected);
  };

  const orderedRows = useMemo(() => target ? [target, ...rows.filter((row) => row !== target)] : rows, [rows, target]);
  const selectionIds = useMemo(() => orderedRows.filter(row => selected.has(row.id)).map(row => row.id).sort().join(','), [orderedRows, selected]);
  const detail = useComparePayload(identity, selectionIds ? `selected:${selectionIds}` : '', retry, setAuthorizationError);
  const advanced = useComparePayload(identity, filters.length ? 'all' : '', retry, setAuthorizationError);
  const detailById = useMemo(() => new Map(shapeRows(detail.value).map(row => [row.id, row])), [detail.value]);
  const advancedById = useMemo(() => new Map(shapeRows(advanced.value).map(row => [row.id, row])), [advanced.value]);
  const error = catalog.error ?? detail.error;
  const refreshing = catalog.refreshing || detail.refreshing || advanced.refreshing;
  const loading = catalog.loading;
  const normalizedQuery = query.trim().toLocaleLowerCase();
  const candidates = orderedRows.filter((row) => row.name.toLocaleLowerCase().includes(normalizedQuery)
    && (filters.length === 0 || (advancedById.has(row.id) && filters.every(filter => matches(advancedById.get(row.id)!, filter)))));
  const selectedRows = useMemo(() => orderedRows.filter((row) => selected.has(row.id)).map(row => {
    const detail = detailById.get(row.id);
    return detail ? { ...row, brochure: detail.brochure, metrics: detail.metrics, metricPeriod: detail.metricPeriod, photos: detail.photos } : row;
  }), [orderedRows, selected, detailById]);
  const missingDetails = selectedRows.some(row => !detailById.has(row.id));
  const lastReading=useRef('');
  useEffect(()=>{
    if(loading || detail.loading || missingDetails || error || authorizationError || !selectionIds)return;
    const key=JSON.stringify([scope,selectionIds,targetId]);if(lastReading.current===key)return;
    const timer=window.setTimeout(()=>{lastReading.current=key;observeBusinessReading('VIEW_BUILDING_COMPARISON','compare',{target_table:'buildings',target_id:targetId ?? undefined,building_ids:selectionIds.split(',').slice(0,30),building_count:selectionIds.split(',').length,observation:'comparison_displayed'},'compare');},300);
    return()=>window.clearTimeout(timer);
  },[selectionIds,targetId,loading,detail.loading,missingDetails,error,authorizationError,scope]);
  const competitorCount = selectedRows.length - (target ? 1 : 0);
  const canCompareDifferences = selectedRows.length > 1;
  const compareTargetName = target?.name ?? params.get('name') ?? undefined;
  useDocumentTitle(compareTargetName ? [truncateTitleSegment(compareTargetName, 20), '楼宇对比'] : ['楼宇对比']);

  if (authorizationError) return <div className="flex h-dvh min-h-0 flex-col bg-[var(--cd-color-workspace)]">
    <CompareHeader returnTo={returnTo} backHref={backHref} />
    <div role="alert" className="m-4 rounded border border-red-200 bg-red-50 p-3 text-sm text-red-700">
      {authorizationError} <button type="button" className="min-h-11 px-3 font-semibold underline" onClick={() => {
        setRetry(current => current + 1);
        setDenial(null);
      }}>重试</button>
    </div>
  </div>;

  const toggle = (id: string) => {
    if (id === targetId) return;
    const current = [...selected].filter(id => id !== targetId);
    if (!selected.has(id) && current.length >= MAX_COMPARE_COMPETITORS) {
      setSelectionNotice(`最多选择 ${MAX_COMPARE_COMPETITORS} 个竞品，请先取消一个已选竞品。`);
      return;
    }
    const next = selected.has(id) ? current.filter(item => item !== id) : [...current, id];
    setSelectionNotice('');
    updatePreferences(previous => ({ ...previous, competitors: next }));
    if (urlCompetitors !== null) {
      const url = new URL(window.location.href);
      url.searchParams.set('competitors', next.join(','));
      window.history.replaceState(window.history.state, '', url);
    }
  };

  const addFilter = () => {
    const from = value.trim(), to = valueTo.trim();
    if (field.kind !== 'boolean' && !from) return;
    if (operator === 'between') {
      if (!to) return;
      const isDate = field.kind === 'date';
      if (isDate ? from > to : Number(from) > Number(to)) {
        setRangeError(isDate ? '起始日期不能晚于结束日期' : '下限不能大于上限');
        return;
      }
    }
    const next = { id: crypto.randomUUID(), key: field.key, operator, value: from, valueTo: operator === 'between' ? to : undefined };
    updatePreferences(previous => ({ ...previous, filters: [...previous.filters, next] }));
    setRangeError('');
    setValue('');
    setValueTo('');
  };

  const visible = (item: Field) => {
    if (item.source !== 'building' && missingDetails) return true;
    const values = selectedRows.map(row => valueFor(row, item));
    const present = values.filter(v => v !== null && v !== undefined && v !== '');
    if (hideEmpty && present.length === 0) return false;
    return !onlyDiff || !canCompareDifferences || new Set(values.map(v => v === null || v === undefined || v === '' ? '' : String(v))).size > 1;
  };
  const visibleGroups = GROUPS.map(group => ({ ...group, fields: group.fields.filter(visible) })).filter(group => group.fields.length);
  const periods = [...new Set(selectedRows.flatMap(row => row.metricPeriod ? [row.metricPeriod] : []))].sort();
  const allPeriodsKnown = !missingDetails && selectedRows.every(row => row.metricPeriod);
  const commonPeriod = allPeriodsKnown && periods.length === 1 ? periods[0] : null;
  const showColumnPeriods = !commonPeriod && periods.length > 0;
  const caseProjectId = params.get('caseProject');
  const pitchProject = caseProjectId && BROKER_ID.test(caseProjectId) ? caseProjectId : undefined;
  const focusedFields = [...new Set([...filters.map(filter => filter.key),
    ...visibleGroups.filter(group => !collapsed.has(group.label)).flatMap(group => group.fields.map(field => field.key))])];
  const hasVisibleMetrics = visibleGroups.some(group => !collapsed.has(group.label));

  const format = (raw: unknown, item: Field) => {
    if (raw === null || raw === undefined || raw === '') return '—';
    if (item.key === 'grade') return GRADE[String(raw)] || String(raw);
    if (item.kind === 'boolean') return raw === true || raw === 'true' ? '是' : raw === false || raw === 'false' ? '否' : String(raw);
    if (item.kind === 'percent') return `${Number(raw).toLocaleString('zh-CN', { maximumFractionDigits: 1 })}%`;
    if (item.kind === 'number') return Number(raw).toLocaleString('zh-CN', { maximumFractionDigits: 2 });
    return String(raw);
  };

  const exportComparison = async () => {
    setExportState('busy');
    try {
      const { exportCompareExcel } = await import('@/src/lib/compare/exportCompareExcel');
      await exportCompareExcel(selectedRows.map(row => ({
        name: row.name, metricPeriod: row.metricPeriod,
        values: Object.fromEntries(FIELDS.map(field => [field.key, field.key === 'grade'
          ? GRADE[row.grade] || row.grade : valueFor(row, field)])),
      })));
      setExportState('idle');
    } catch {
      setExportState('error');
    }
  };

  const operatorOptions: Operator[] = field.kind === 'boolean' ? ['yes', 'no']
    : field.kind === 'number' || field.kind === 'percent' ? ['gt', 'gte', 'lt', 'lte', 'equals', 'between']
      : field.kind === 'date' ? ['after', 'before', 'equals', 'between'] : ['contains', 'equals'];

  return <div className="flex h-screen h-[100dvh] min-h-0 flex-col bg-[var(--cd-color-workspace)]">
    <CompareHeader returnTo={returnTo} backHref={backHref} targetName={compareTargetName}
      competitorCount={competitorCount} pitchProject={pitchProject} caseSubset={pitchProject && params.get('caseSubset') === '1' ? true : undefined}
      pitchSource={allowPitch && !missingDetails && !detail.loading && selectedRows.length ? {
        kind: 'buildings', buildingIds: selectedRows.map(row => row.id), comparison: {
          targetId: target?.id, fields: focusedFields,
          periods: selectedRows.map(row => row.metricPeriod?.replace(' ', '-') ?? null),
        },
      } : undefined}
      pitchPeriod={allPeriodsKnown ? periods.at(-1)?.replace(' ', '-') : undefined} />

    <div className="shrink-0 border-b border-[var(--cd-color-border)] bg-[var(--cd-color-surface-alt)] px-4 lg:hidden">
      <button ref={selectionToggleRef} type="button" aria-expanded={mobileSelectionOpen} aria-controls={selectionPanelId} onClick={() => setMobileSelectionOpen((open) => !open)} className="flex min-h-11 w-full items-center gap-2 text-left text-sm font-medium text-[var(--cd-color-brand)]">
        <SlidersHorizontal size={16} aria-hidden="true" />{mobileSelectionOpen ? '收起选择与筛选' : '选择项目与筛选'}
        {filters.length > 0 ? <span className="text-sm font-normal text-[var(--cd-color-text-secondary)]">{filters.length} 项筛选</span> : null}
        <ChevronDown size={16} aria-hidden="true" className={`ml-auto shrink-0 ${mobileSelectionOpen ? 'rotate-180' : ''}`} />
      </button>
    </div>
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden lg:flex-row">
      <aside id={selectionPanelId} aria-label="项目选择与筛选" className={`${mobileSelectionOpen ? 'flex' : 'hidden'} max-h-[60dvh] w-full shrink-0 flex-col overflow-y-auto border-b border-[var(--cd-color-border)] bg-[var(--cd-color-surface-alt)] lg:flex lg:max-h-none lg:w-[clamp(16rem,17vw,22rem)] lg:overflow-hidden lg:border-b-0 lg:border-r`}>
        <div className="shrink-0 border-b border-[var(--cd-color-border)] px-4 py-4 xl:px-6">
          <h2 className="mb-3 hidden text-sm font-semibold text-[var(--cd-color-text-primary)] lg:block">选择对比项目</h2>
          <div className="relative"><Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--cd-color-text-secondary)]" /><input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="搜索项目名称" aria-label="搜索对比项目" className="min-h-11 w-full rounded border border-[var(--cd-color-border)] py-1.5 pl-8 pr-2 text-base lg:min-h-0 lg:text-sm outline-none focus:border-[#003e7e]" /></div>
          <div className="mt-3 border-t border-[var(--cd-color-border)] pt-3">
            <p className="mb-2 text-sm font-medium text-[var(--cd-color-text-primary)]">按指标筛选</p>
            <select aria-label="筛选指标" value={fieldKey} onChange={(e) => { const next = FIELD_MAP.get(e.target.value); setFieldKey(e.target.value); if (next) setOperator(defaultOperator(next)); setRangeError(''); setValue(''); setValueTo(''); }} className="mb-2 w-full rounded border border-[var(--cd-color-border)] bg-[var(--cd-color-surface-alt)] px-2 py-1.5 min-h-11 text-base lg:min-h-0 lg:text-sm">
              {GROUPS.map((group) => <optgroup key={group.label} label={group.label}>{group.fields.map((item) => <option key={item.key} value={item.key}>{item.label}{item.unit ? ` (${item.unit})` : ''}</option>)}</optgroup>)}
            </select>
            <div className="grid grid-cols-[92px_1fr] gap-2">
              <select aria-label="筛选关系" value={operator} onChange={(e) => { setOperator(e.target.value as Operator); setRangeError(''); }} className="rounded border border-[var(--cd-color-border)] bg-[var(--cd-color-surface-alt)] px-1.5 py-1.5 min-h-11 text-base lg:min-h-0 lg:text-sm">{operatorOptions.map(key => <option key={key} value={key}>{OPERATOR_LABELS[key]}</option>)}</select>
              {field.kind !== 'boolean' ? <input type={field.kind === 'date' ? 'date' : field.kind === 'number' || field.kind === 'percent' ? 'number' : 'text'} aria-label="筛选数值或关键词" value={value} aria-invalid={Boolean(rangeError)} aria-describedby={rangeError ? rangeErrorId : undefined} onChange={(e) => { setRangeError(''); setValue(e.target.value); }} placeholder={field.kind === 'text' ? '输入关键词' : '数值'} className="min-w-0 rounded border border-[var(--cd-color-border)] px-2 py-1.5 min-h-11 text-base lg:min-h-0 lg:text-sm outline-none focus:border-[#003e7e]" /> : <div />}
            </div>
            {operator === 'between' ? <input type={field.kind === 'date' ? 'date' : 'number'} aria-label="筛选上限" value={valueTo} aria-invalid={Boolean(rangeError)} aria-describedby={rangeError ? rangeErrorId : undefined} onChange={(e) => { setRangeError(''); setValueTo(e.target.value); }} placeholder="上限" className="mt-2 min-h-11 w-full rounded border border-[var(--cd-color-border)] px-2 py-1.5 text-base lg:min-h-0 lg:text-sm" /> : null}
            <button type="button" onClick={addFilter} disabled={field.kind !== 'boolean' && (!value || (operator === 'between' && !valueTo))} className="mt-2 min-h-11 w-full rounded bg-[var(--cd-color-brand)] px-2 py-1.5 text-sm lg:min-h-0 font-medium text-white hover:bg-[#002d5c] disabled:cursor-not-allowed disabled:bg-zinc-300">添加条件</button>
            {rangeError ? <p id={rangeErrorId} role="alert" className="mt-2 text-sm text-red-700">{rangeError}</p> : null}
            {filters.length ? <div className="mt-2 flex flex-wrap gap-1">{filters.map(filter => <span key={filter.id} className="inline-flex items-center gap-1 rounded bg-[var(--cd-color-brand-soft)] px-2 text-sm text-[var(--cd-color-brand)]">{filterLabel(filter)}<button type="button" className="inline-flex min-h-11 min-w-11 items-center justify-center lg:min-h-7 lg:min-w-7" onClick={() => updatePreferences(previous => ({ ...previous, filters: previous.filters.filter(item => item.id !== filter.id) }))} aria-label="删除筛选条件"><X size={12} /></button></span>)}</div> : null}
          </div>
        </div>
        <p role="status" aria-label="竞品选择提示" className={selectionNotice ? "sticky top-0 z-10 shrink-0 bg-[var(--cd-color-surface-alt)] px-4 py-2 text-sm text-amber-800" : "sr-only"}>{selectionNotice}</p>
        <div className="p-2 lg:min-h-0 lg:flex-1 lg:overflow-auto xl:px-3.5">
          {filters.length > 0 && advanced.loading ? <p role="status" className="p-4 text-center text-sm text-[var(--cd-color-text-secondary)]">正在读取筛选所需的楼宇数据…</p> : null}
          {advanced.error ? <p role="alert" className="p-4 text-sm text-red-700">{advanced.error} <button type="button" className="min-h-11 px-2 underline" onClick={() => setRetry(current => current + 1)}>重试筛选</button></p> : null}
          {candidates.map((row) => { const checked = selected.has(row.id); const target = row.id === targetId; return <button key={row.id} type="button" aria-pressed={checked} disabled={target} onClick={() => toggle(row.id)} className={`mb-1 flex min-h-11 w-full items-start gap-2 rounded px-2.5 py-2 text-left ${checked ? 'bg-[var(--cd-color-brand-soft)]' : 'hover:bg-[var(--cd-color-workspace)]'}`}>
            <span className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded border ${checked ? 'border-[#003e7e] bg-[var(--cd-color-brand)] text-white' : 'border-zinc-300'}`}>{checked ? <Check size={11} /> : null}</span>
            <span className="min-w-0 flex-1">
              <span className={`block truncate text-sm font-medium ${target ? 'text-[var(--cd-color-brand)]' : 'text-[var(--cd-color-text-primary)]'}`}>{row.name}</span>
              <span className="block truncate text-sm text-[var(--cd-color-text-secondary)]">{GRADE[row.grade] || row.grade || '未分级'}{row.submarket ? ` · ${row.submarket}` : ''}</span>
            </span>
            {target ? <span className="shrink-0 text-xs text-[var(--cd-color-brand)]">基准</span> : null}
          </button>; })}
          {!loading && !error && !advanced.loading && !advanced.error && !candidates.length ? <p className="p-4 text-center text-sm text-[var(--cd-color-text-secondary)]">没有匹配项目</p> : null}
        </div>
        <div className="shrink-0 border-t border-[var(--cd-color-border)] p-3 lg:hidden"><button type="button" onClick={() => { setMobileSelectionOpen(false); selectionToggleRef.current?.focus(); }} className="min-h-11 w-full rounded-md bg-[var(--cd-color-brand)] px-3 text-sm font-medium text-white">查看对比结果</button></div>
      </aside>

      <main aria-label="楼宇比较结果" className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-[var(--cd-color-surface)]">
        <div className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-0 border-b border-[var(--cd-color-border)] px-4 text-sm text-[var(--cd-color-text-secondary)] lg:px-6 lg:py-3">
          <label className="flex min-h-11 cursor-pointer items-center gap-1.5 has-[:disabled]:cursor-default lg:min-h-0"><input type="checkbox" disabled={!canCompareDifferences} checked={canCompareDifferences && onlyDiff} onChange={(e) => updatePreferences(previous => ({ ...previous, onlyDiff: e.target.checked }))} className="accent-[#003e7e]" />仅看差异</label>
          <label className="flex min-h-11 cursor-pointer items-center gap-1.5 lg:min-h-0"><input type="checkbox" checked={hideEmpty} onChange={(e) => updatePreferences(previous => ({ ...previous, hideEmpty: e.target.checked }))} className="accent-[#003e7e]" />隐藏空指标</label>
          {commonPeriod ? <span className="ml-auto py-1 tabular-nums">数据期 {commonPeriod}</span> : null}
          <button type="button" onClick={exportComparison}
            disabled={!selectedRows.length || missingDetails || loading || detail.loading || !!error || exportState === 'busy'}
            className="my-1 inline-flex min-h-11 items-center gap-2 rounded-lg bg-[var(--cd-color-brand-soft)] px-3 font-medium text-[var(--cd-color-brand)] hover:underline disabled:opacity-60 lg:my-0 lg:min-h-9">
            <Download size={16} aria-hidden="true" />{exportState === 'busy' ? '正在导出…' : '导出对比表 Excel'}
          </button>
          {exportState === 'error' ? <span role="alert">导出失败，请重试</span> : null}
          {refreshing ? <span role="status" className="basis-full pb-2 lg:pb-0 lg:pt-2">当前显示上次结果，联网时自动更新</span> : null}
          {missingDetails && detail.loading && !error ? <span role="status" className="basis-full pb-2 lg:pb-0 lg:pt-2">正在读取所选楼宇详情…</span> : null}
        </div>
        <div className="min-h-0 flex-1 overflow-auto">
          {loading ? <div className="flex justify-center py-20"><div className="h-6 w-6 animate-spin rounded-full border-2 border-[#003e7e] border-t-transparent" /></div> : error ? <div role="alert" className="m-4 rounded border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error} <button type="button" className="min-h-11 px-3 font-semibold underline" onClick={() => setRetry(current => current + 1)}>重试</button></div> : !selectedRows.length ? <div className="p-12 text-center text-sm text-[var(--cd-color-text-secondary)]">请选择至少一个项目</div> : <>
            {!hasVisibleMetrics ? <div className="flex flex-wrap items-center gap-x-3 px-4 py-3 text-sm text-zinc-600">
              <span>当前没有可见指标</span>
              <button type="button" className="min-h-11 font-medium text-[var(--cd-color-brand)] underline lg:min-h-8" onClick={() => {
                updatePreferences(previous => ({ ...previous, onlyDiff: false, hideEmpty: false }));
                setCollapsed(new Set());
              }}>恢复全部指标</button>
            </div> : null}
            <table
              className="w-full table-fixed border-separate border-spacing-0 text-sm [--compare-metric-width:7.5rem] [--compare-project-width:max(7.5rem,calc((100vw-7.5rem)/2))] sm:[--compare-project-width:10rem] lg:[--compare-metric-width:11.25rem] lg:[--compare-project-width:12rem] xl:[--compare-metric-width:13rem]"
              style={{ minWidth: `calc(var(--compare-metric-width) + ${selectedRows.length} * var(--compare-project-width))` }}
            >
              <thead className="sticky top-0 z-20">
                <tr>
                  <th scope="col" className="sticky left-0 z-10 w-[var(--compare-metric-width)] border-b border-[var(--cd-color-border)] bg-[var(--cd-color-surface-alt)] px-4 py-3 text-left font-semibold text-[var(--cd-color-text-secondary)] lg:px-6">对比指标</th>
                  {selectedRows.map(row => {
                    const isTarget = row.id === targetId;
                    return (
                      <th key={row.id} scope="col" className={`border-b border-[var(--cd-color-border)] px-4 py-3 text-left align-top lg:px-6 lg:py-4 ${isTarget ? 'bg-[var(--cd-color-brand-soft)]' : 'bg-[var(--cd-color-surface-alt)]'}`}>
                        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                          <span className={`font-semibold [overflow-wrap:anywhere] ${isTarget ? 'text-[var(--cd-color-brand)]' : 'text-[var(--cd-color-text-primary)]'}`}>{row.name}</span>
                          {isTarget ? <span className="rounded-full bg-[var(--cd-color-surface)] px-2 py-0.5 text-xs font-normal text-[var(--cd-color-brand)]">基准</span> : null}
                        </div>
                        <div className="mt-1 font-normal text-[var(--cd-color-text-secondary)] [overflow-wrap:anywhere]">{GRADE[row.grade] || row.grade || '未分级'}{row.submarket ? ` · ${row.submarket}` : ''}</div>
                        {row.photos?.[0] ? <CompareBuildingPhoto key={row.photos[0].id} row={row} photo={row.photos[0]} />
                          : row.photos && <MarketReferencePhoto submarket={row.submarket} grade={row.grade} compact />}
                        {showColumnPeriods && detailById.has(row.id) ? <p className="mt-1 font-normal tabular-nums text-[var(--cd-color-text-secondary)]">数据期 {row.metricPeriod ?? '—'}</p> : null}
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody>
                {visibleGroups.map(group => {
                  const closed = collapsed.has(group.label);
                  return (
                    <React.Fragment key={group.label}>
                      <tr className="bg-[var(--cd-color-workspace)]">
                        <td colSpan={selectedRows.length + 1} className="px-4 font-semibold text-[var(--cd-color-brand)] lg:px-6">
                          <button type="button" aria-expanded={!closed} aria-label={`${closed ? '展开' : '收起'}${group.label}`}
                            className="sticky left-4 inline-flex min-h-11 items-center gap-1 py-2 text-left lg:left-6 lg:min-h-0"
                            onClick={() => setCollapsed(current => {
                              const next = new Set(current);
                              if (next.has(group.label)) next.delete(group.label);
                              else next.add(group.label);
                              return next;
                            })}>
                            {closed ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
                            {group.label}<span className="ml-1 font-normal text-[var(--cd-color-text-secondary)]">{group.fields.length} 项</span>
                          </button>
                        </td>
                      </tr>
                      {!closed ? group.fields.map(item => {
                        const isNumeric = item.kind === 'number' || item.kind === 'percent';
                        return (
                          <tr key={item.key} className="hover:bg-[var(--cd-color-surface-alt)]">
                            <th scope="row" className="sticky left-0 z-10 border-b border-[var(--cd-color-border)] bg-[var(--cd-color-surface-alt)] px-4 py-2.5 text-left font-medium text-[var(--cd-color-text-primary)] [overflow-wrap:anywhere] lg:px-6">
                              {item.label}{item.unit ? <span className="block whitespace-nowrap font-normal text-[var(--cd-color-text-secondary)] sm:ml-1 sm:inline">({item.unit})</span> : null}
                            </th>
                            {selectedRows.map(row => {
                              const raw = valueFor(row, item);
                              const missing = raw === null || raw === undefined || raw === '';
                              const content = item.source !== 'building' && !detailById.has(row.id)
                                ? detail.loading ? '加载中…' : '项目已不可用'
                                : format(raw, item);
                              return <td key={row.id} className={`border-b border-[var(--cd-color-border)] px-4 py-2.5 [overflow-wrap:anywhere] lg:px-6 ${isNumeric ? 'text-right tabular-nums' : ''} ${row.id === targetId ? 'bg-[var(--cd-color-surface-alt)]' : ''} ${missing ? 'text-[var(--cd-color-text-secondary)]' : 'text-[var(--cd-color-text-primary)]'}`}>{content}</td>;
                            })}
                          </tr>
                        );
                      }) : null}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </>}
        </div>
      </main>
    </div>
  </div>;
}

export default function BuildingCompareWorkspace() {
  const { status, session } = useAppSession();
  const { targetUserId, targetRole } = useImpersonation();
  const params = useSearchParams();
  const isDemo = useIsDemo();
  if (!session?.session.access_token || status !== 'authenticated' || session.user.app_metadata?.must_change_password) {
    return <div className="flex h-dvh min-h-0 flex-col bg-[var(--cd-color-workspace)]"><CompareHeader returnTo={params.get('returnTo')} backHref={params.get('back')} />
      {status === 'unauthenticated' ? <p role="alert" className="p-4 text-sm text-zinc-700">未登录，无法读取楼宇对比数据</p> : null}
    </div>;
  }
  const scope = JSON.stringify([session.user.id, session.role, targetUserId, targetRole]);
  return <PageErrorBoundary pageName="楼宇对比"><Workspace key={scope} scope={scope} allowPitch={!isDemo && !targetUserId} token={session.session.access_token} userId={session.user.id} role={session.role} targetUserId={targetUserId} /></PageErrorBoundary>;
}
