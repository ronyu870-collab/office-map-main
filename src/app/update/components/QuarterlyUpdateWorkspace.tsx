'use client';

import { useDraftEntry } from '@/src/hooks/useDraftTarget';
import { FormDraftPanel } from '@/src/components/drafts/FormDraftPanel';
import { formDraft } from '@/src/lib/drafts/registry';
import { useFormDraft } from '@/src/hooks/useFormDraft';
import { PreviousQuarterButton } from '../backfill/Backfill';
import { baselineComparator, type BaselineBuilding } from '@/src/lib/buildings/baselineSort';
import { evaluatePermission } from '@/src/lib/permissions';
import { AdminQuarterlyEditor, AdminScope, categoryForGrade, draftFields, formalDraft } from './AdminQuarterlyEditor';
import { usePermissionContext, useSystemConfig } from '@/src/lib/system-config/client';
import { QuarterlyBatchEditor } from './QuarterlyBatchEditor';
import { BATCH_COLUMNS, cellNoteKey, planQuarterlyBatch } from '../quarterlyBatch';
import * as React from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { AlertTriangle, CheckCircle2, ChevronDown, ChevronLeft, ChevronRight, History, RotateCcw, Save } from 'lucide-react';

import { diagnoseQuarterlyRole, quarterlyLoginPath } from '@/src/services/quarterlyLogin';
import { getSessionFast, type AuthSessionResult } from '@/src/services/Auth';
import { supabase } from '@/src/services/supabaseClient';
import { IMPERSONATION_REQUEST_HEADER, withImpersonationHeaders } from '@/src/services/impersonationHeaders';
import { logAction } from '@/src/utils/audit';
import { canWriteBusinessData } from '@/src/utils/accessControl';
import { changedMasterAreas, formatArea, resolveStockArea, validArea } from '../quarterlyArea';
import { readSubmissionAreas } from '../readAssignedBuildings';
import { useAssignedBuildings } from './useAssignedBuildings';
import { useImpersonation } from '@/src/contexts/ImpersonationContext';
import { handleDataFetchError } from '@/src/utils/errorHandler';
import { retryAsync } from '@/src/utils/retryAsync';
import { DataEntryToolbar } from '@/src/components/data-entry/DataEntryToolbar';
import { SaveStatus } from '@/src/components/data-entry/SaveStatus';
import { ValidationMessage } from '@/src/components/data-entry/ValidationMessage';
import { AppHeader, Badge, Button, Dialog, EmptyState, ErrorState, LoadingState } from '@/src/components/ui';
import { useDocumentTitle } from '@/src/hooks/useDocumentTitle';
import {
  buildQuarterlySubmissionPayload,
  getQuarterlyRowIssues,
  isQuarterlyRowComplete,
  type QuarterlyDraftRow,
} from '../quarterlyDataEntry';

import { quarterlyPresentation } from '../quarterlyPresentation';
import {
  MobileThreeQuarterComparison,
  THREE_QUARTER_COL_COUNT,
  ThreeQuarterCells,
  ThreeQuarterColumnHeaders,
  ThreeQuarterGroupHeaders,
  type ComparisonMetric,
  indexMetricsByPeriod,
  previousThreePeriods,
} from './ThreeQuarterComparison';

import { editReturnPath, readEditPeriod } from '../quarterlyEditLinks';
import { QuarterlyDraftStore, packDraft, unpackDraft, recoverQuarterlyPayload, hasConfirmedDraftPeriod, type DraftPayload, type DraftStorage } from '../quarterlyDraftStore';
import { inspectAccountRecovery } from '../quarterlyRecoveryCleanup';
import { legacyReferencePreferenceKey, readLegacyReferencePreference, writeLegacyReferencePreference, type LegacyReferenceDisposition } from '../quarterlyLegacyReferencePreference';
import { readQuarterlyPages } from '../quarterlyReadPages';
import { isMasterAreaChanged } from '@/src/lib/quarterly/masterAreaError';
import { QuarterlySubmissionAttempt, type QuarterlyBatch, type SubmissionReceipt } from '../quarterlySubmissionAttempt';
import { assessSubmissionPeriodLag, formatShanghaiDateTime } from '../quarterlyPeriodStatus';


function hasDraftContent(row: QuarterlyDraftRow) {
  return Object.entries(row).some(([field, value]) => !field.startsWith('__') && value !== '' && value != null);
}

const TAB_LABELS = {
  GradeA: '甲级',
  GradeB: '乙级',
  BP: '产业园',
};
type DraftTab = keyof typeof TAB_LABELS;
const DRAFT_TABS: readonly DraftTab[] = ['GradeA', 'GradeB', 'BP'];

function projectKey(building: { id: string; _isFutureSupply?: boolean; _assignmentId?: string }) {
  return building._isFutureSupply ? `future:${building._assignmentId ?? building.id}` : `building:${building.id}`;
}

function observeDraftStores(stores: Record<DraftTab, QuarterlyDraftStore>) {
  const read = () => ({
    GradeA: stores.GradeA.getSnapshot(), GradeB: stores.GradeB.getSnapshot(), BP: stores.BP.getSnapshot(),
  });
  let latest = read();
  return {
    subscribe(listener: () => void) {
      const removers = DRAFT_TABS.map(tab => stores[tab].subscribe(listener));
      return () => removers.forEach(remove => remove());
    },
    getSnapshot() {
      const next = read();
      if (DRAFT_TABS.some(tab => latest[tab] !== next[tab])) latest = next;
      return latest;
    },
  };
}

const historyColumns = [
  ['asking_rent', '报价'], ['management_fee', '物业费'], ['face_rent', '表面租金'],
  ['rent_free_period', '免租期'], ['vacant_area', '空置面积'], ['notes', '备注'], ['created_at', '记录时间'],
] as const;

async function readPreviewProvenance(userId: string, year: number, quarter: number, signal: AbortSignal): Promise<Record<string, string>[]> {
  const session = await getSessionFast();
  signal.throwIfAborted();
  if (!session?.session.access_token) throw new Error('提交来源暂不可用。');
  const response = await fetch(`/api/update/preview-provenance?year=${year}&quarter=${quarter}`, {
    headers: withImpersonationHeaders({ Authorization: `Bearer ${session.session.access_token}`, [IMPERSONATION_REQUEST_HEADER]: userId }),
    cache: 'no-store',
    signal,
  });
  if (!response.ok) throw new Error('提交来源暂不可用。');
  const rows: Record<string, string>[] = await response.json();
  if (!Array.isArray(rows)) throw new Error('提交来源暂不可用。');
  return rows;
}

interface QuarterlyEntryColumn {
  key: string;
  label: string;
  field?: string;
  reference?: string;
  step?: string;
  unit?: string;
}

// Desktop columns read left to right; mobile presents the same sequence top to bottom.
const QUARTERLY_ENTRY_COLUMNS: readonly QuarterlyEntryColumn[] = [
  { key: 'qQuote', label: '报价', field: 'qQuote', reference: 'asking_rent', step: '1' },
  { key: 'qProp', label: '物业费', field: 'qProp', reference: 'management_fee', step: '1' },
  { key: 'qFace', label: '表面租金', field: 'qFace', reference: 'face_rent', step: '0.01' },
  { key: 'qFree', label: '免租期', field: 'qFree', reference: 'rent_free_period', step: '0.1', unit: '个月' },
  { key: 'net', label: '净有效租金', reference: 'net_effective_rent' },
  { key: 'rentDelta', label: '租金变化' },
  { key: 'qVacArea', label: '空置面积', field: 'qVacArea', reference: 'vacant_area', step: '1', unit: '㎡' },
  { key: 'areaDelta', label: '面积变化' },
  { key: 'vacancy', label: '空置率', reference: 'vacancy_rate' },
  { key: 'qRemark', label: '备注', field: 'qRemark' },
];

function QuarterlyStateShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-screen flex-col bg-[var(--cd-color-canvas)]">
      <header className="shrink-0 border-b border-[var(--cd-color-border)] bg-[var(--cd-color-surface)]">
        <AppHeader title="季度数据填报" homeHref="/" />
      </header>
      <main className="flex flex-1 items-center justify-center p-4">
        <div className="w-full max-w-xl">{children}</div>
      </main>
    </div>
  );
}

function getVal(item: Record<string, unknown> | null | undefined, keys: string[]) {
  if (!item) return '';
  for (const key of keys) {
    if (item[key] !== undefined) return item[key];
  }
  const itemKeys = Object.keys(item);
  for (const key of keys) {
    const normalized = key.replace(/\s+/g, '').toLowerCase();
    const match = itemKeys.find((itemKey) => itemKey.replace(/\s+/g, '').toLowerCase() === normalized);
    if (match) return item[match];
  }
  return '';
}

function safeNum(value: unknown) {
  if (value === '' || value === undefined || value === null) return 0;
  if (String(value).includes('%')) return parseFloat(String(value)) / 100;
  return parseFloat(String(value)) || 0;
}

interface CompletionNotice {
  total: number;
  regular: number;
  future: number;
  year: number;
  quarter: number;
  reused?: boolean;
  submittedAt?: string;
}

interface RowFieldProps {
  value: string | number | null | undefined;
  onChange: (value: string) => void;
  field: string;
  readOnly: boolean;
  issue?: string;
  type?: 'number' | 'text';
  step?: string;
  multiline?: boolean;
  appearance?: 'compact' | 'mobile';
  issueSeverity?: 'error' | 'warning';
  describedBy?: string;
  labelledBy?: string;
  onKeyDown?: React.KeyboardEventHandler<HTMLInputElement | HTMLTextAreaElement>;
}

function RowField({ value, onChange, field, readOnly, issue, type = 'text', step, multiline, onKeyDown, appearance = 'compact', issueSeverity, describedBy, labelledBy }: RowFieldProps) {
  const mobile = appearance === 'mobile';
  const size = mobile ? 'min-h-11 rounded-md px-3 py-2 text-base leading-6' : 'rounded-[4px] px-1.5 py-1 text-[13px] leading-5';
  const tone = mobile
    ? (issueSeverity === 'error' ? 'border-rose-300 bg-rose-50/40' : 'border-slate-300 bg-white')
    : (issue ? 'border-amber-400 bg-amber-50/60' : 'border-zinc-300 bg-white');
  const focus = mobile ? 'focus:ring-2 focus:ring-[#003e7e]/10' : 'focus:ring-1 focus:ring-[#003e7e]/20';
  const className = `data-entry-cell w-full min-w-0 border ${size} outline-none transition focus:border-[#003e7e] ${focus} ${tone} ${readOnly ? 'cursor-not-allowed bg-zinc-100 text-zinc-400' : 'text-zinc-800'}`;
  if (multiline) {
    return (
      <textarea
        rows={1}
        value={value ?? ''}
        onChange={(event) => onChange(event.target.value)}
        readOnly={readOnly}
        data-quarterly-field={field}
        aria-invalid={Boolean(issue)}
        aria-describedby={describedBy}
        aria-labelledby={labelledBy}
        title={issue}
        onKeyDown={onKeyDown as React.KeyboardEventHandler<HTMLTextAreaElement>}
        className={`${className} resize-none text-left`}
      />
    );
  }
  return (
    <input
      type={type}
      step={step}
      value={value ?? ''}
      onChange={(event) => onChange(event.target.value)}
      readOnly={readOnly}
      data-quarterly-field={field}
      aria-invalid={Boolean(issue)}
      aria-describedby={describedBy}
      aria-labelledby={labelledBy}
      title={issue}
      onKeyDown={onKeyDown as React.KeyboardEventHandler<HTMLInputElement>}
      className={`${className} text-right tabular-nums`}
    />
  );
}

type PriorMetric = ComparisonMetric & { building_id: string; record_year: number; record_quarter: number };
type MetricsByBuilding = Record<string, PriorMetric[]>;
type FutureAssignment = { id: string; future_supply_id: string };
type FutureSupply = BaselineBuilding & { owner: string | null; district: string | null; total_area: number | null };
type QuarterlyProject = BaselineBuilding & Record<string, unknown> & {
  total_area?: number | null;
  _category: DraftTab;
  _referenceData?: PriorMetric | null;
  _comparisonMetrics?: ReturnType<typeof indexMetricsByPeriod>;
  _differentPreviousArea?: number | null;
  写字楼名称?: string;
} & ({ _isFutureSupply: true; _assignmentId: string } | { _isFutureSupply?: false; _assignmentId?: undefined });
type FormalSubmission = Record<string, unknown> & {
  id: string;
  building_id?: string | null;
  future_supply_id?: string | null;
  submission_source?: string | null;
  created_at?: string;
  actual_operator_name?: string | null;
} & Partial<Record<(typeof historyColumns)[number][0], string | number | null>>;
const EMPTY_SUBMISSIONS: FormalSubmission[] = [];

async function readBuildingMetricsMap(ids: string[]): Promise<MetricsByBuilding> {
  const uniqueIds = [...new Set(ids)];
  const metricsReads: Promise<PriorMetric[]>[] = [];
  for (let start = 0; start < uniqueIds.length; start += 100) {
    const batchIds = uniqueIds.slice(start, start + 100);
    metricsReads.push(retryAsync(() => readQuarterlyPages<PriorMetric>((from, to) => supabase
      .from('building_metrics')
      .select('building_id,record_year,record_quarter,is_draft,asking_rent,management_fee,face_rent,rent_free_period,net_effective_rent,vacancy_rate,vacant_area,total_area')
      .in('building_id', batchIds)
      .not('is_draft', 'is', true)
      .order('record_year', { ascending: false })
      .order('record_quarter', { ascending: false }).order('building_id').range(from, to)),
    { attempts: 3, baseDelayMs: 250 }));
  }
  const grouped: MetricsByBuilding = {};
  for (const rows of await Promise.all(metricsReads)) {
    for (const row of rows) (grouped[row.building_id] ||= []).push(row);
  }
  return grouped;
}

export function QuarterlyUpdateWorkspace() {
  const orders = useSystemConfig().submarket_order;
  const router = useRouter();
  const searchParams = useSearchParams();
  const { isImpersonating, targetUserId } = useImpersonation();
  const previewAsUserId = isImpersonating ? null : searchParams.get('as');
  const requestedScope = JSON.stringify([isImpersonating, isImpersonating ? targetUserId : previewAsUserId]);

  const [currentUser, setCurrentUser] = React.useState<AuthSessionResult['user'] | null>(null);
  const operatorUserId = React.useRef<string | null>(null);
  const isDraftOperator = React.useCallback((id: string) => operatorUserId.current === id, []);
  const [userRole, setUserRole] = React.useState('viewer');
  const permissions = usePermissionContext(userRole);
  const [matchName, setMatchName] = React.useState('');
  const [draftUserName, setDraftUserName] = React.useState('');
  const [draftUserId, setDraftUserId] = React.useState('');
  const isPreview = isImpersonating || previewAsUserId !== null;
  const [previewUserName, setPreviewUserName] = React.useState('');
  const [marketSelection, setMarketSelection] = React.useState<{scope: string; name: string} | null>(null);
  const [tabSelection, setTabSelection] = React.useState<{ tab: DraftTab; targetKey: string }>();
  const [mobileSelection, setMobileSelection] = React.useState<Record<string, string>>({});
  const mobileScrollRef = React.useRef<HTMLDivElement>(null);
  const [futureSupplyAssignments, setFutureSupplyAssignments] = React.useState<FutureAssignment[]>([]);
  const [futureSupplyData, setFutureSupplyData] = React.useState<Record<string, FutureSupply>>({});
  const [assignedBuildingIds, setAssignedBuildingIds] = React.useState<string[] | null>(null);
  const [metricsMap, setMetricsMap] = React.useState<MetricsByBuilding>({});
  const [metricsRefreshKey, setMetricsRefreshKey] = React.useState(0);
  const [referenceStatus, setReferenceStatus] = React.useState<'loading' | 'ready' | 'unavailable'>('loading');
  const admin = userRole === 'admin' && !isPreview && !isImpersonating && previewAsUserId === null
    && evaluatePermission(permissions,'manage') && evaluatePermission(permissions,'business_write');
  const canCompareHistory = userRole === 'admin' && !isPreview && !isImpersonating && previewAsUserId === null;
  const [showThreeQuarters, setShowThreeQuarters] = React.useState(false);
  const expandedThreeQuarters = canCompareHistory && showThreeQuarters;
  const desktopScrollRef = React.useRef<HTMLDivElement>(null);
  const desktopColCount = expandedThreeQuarters ? 22 - 7 + THREE_QUARTER_COL_COUNT : 22;
  const noTasks = assignedBuildingIds?.length === 0 && futureSupplyAssignments.length === 0;
  const allMode = admin && searchParams.get('mode') === 'all';
  const referencePending = referenceStatus === 'loading';
  const [loginExpired, setLoginExpired] = React.useState(false);
  const [assignmentsError, setAssignmentsError] = React.useState<string | null>(null);
  const [assignmentsRetryKey, setAssignmentsRetryKey] = React.useState(0);
  const [showIncompleteDialog, setShowIncompleteDialog] = React.useState(false);
  const [areaReview, setAreaReview] = React.useState<{ scope: string; before: Map<string, number>; checkCompleteness: boolean } | null>(null);
  const [submitting, setSubmitting] = React.useState(false);
  const [submitError, setSubmitError] = React.useState<string | null>(null);
  const [completionNotice, setCompletionNotice] = React.useState<CompletionNotice | null>(null);
  const [showPeriodLag, setShowPeriodLag] = React.useState(false);
  const [periodReady, setPeriodReady] = React.useState(false);
  const [resolvedScope, setResolvedScope] = React.useState<string | null>(null);
  const scopeReady = resolvedScope === requestedScope;
  const [formalResult, setFormalResult] = React.useState<{
    scope: string; rows: FormalSubmission[]; error: string | null;
  } | null>(null);
  const [provenanceResult, setProvenanceResult] = React.useState<{
    scope: string; sources: Record<string, string>; error: string | null;
  } | null>(null);
  const [formalRefresh, setFormalRefresh] = React.useState(0);
  const [showRecovery, setShowRecovery] = React.useState(false);
  const [batch, setBatch] = React.useState<{ scope: string; row: number; column: number; text: string; projectKeys: string[] } | null>(null);
  const [note, setNote] = React.useState<{ scope: string; project: string; field: string } | null>(null);
  const [pasteUndo, setPasteUndo] = React.useState<{
    scope: string;
    cells: { kind: 'regular' | 'future'; id: string; legacyId?: string; field: string; value: string; before: QuarterlyDraftRow[string] }[];
  } | null>(null);
  const [validationScope, setValidationScope] = React.useState('');
  const [batchStatus, setBatchStatus] = React.useState<{ scope: string; text: string }>();
  const submissionLock = React.useRef<object | null>(null);
  const tabSwitchLock = React.useRef(false);
  const [stores] = React.useState(() => new Map<string, QuarterlyDraftStore>());
  // A lost reply must retain its request ID even when browser storage rejects
  // every write and the operator switches categories before retrying.
  const [attempts] = React.useState(() => new Map<string, QuarterlySubmissionAttempt>());
  const queuedDraftSaves = React.useRef(new Map<QuarterlyDraftStore, 'verify' | 'save'>());
  const activeDraftRetries = React.useRef(new Set<QuarterlyDraftStore>());
  const overrideActions = React.useRef<HTMLDivElement>(null);

  const now = React.useMemo(() => new Date(), []);
  const [submitYear, setSubmitYear] = React.useState(now.getFullYear());
  const [submitQuarter, setSubmitQuarter] = React.useState(Math.ceil((now.getMonth() + 1) / 3));
  useDocumentTitle(
    periodReady ? `${submitYear} Q${submitQuarter} 季度填报` : '季度填报',
    { enabled: !allMode },
  );
  // Hide the preceding result as soon as the account, period or refresh changes,
  // even before the new requests start. A provenance outage never owns the write.
  const assignmentKey = JSON.stringify([requestedScope, assignmentsRetryKey]);
  const formalReadScope = JSON.stringify([draftUserId, submitYear, submitQuarter, assignmentKey, userRole, formalRefresh]);
  const activeFormal = scopeReady && periodReady && formalResult?.scope === formalReadScope ? formalResult : null;
  const activeProvenance = scopeReady && periodReady && provenanceResult?.scope === formalReadScope ? provenanceResult : null;
  const formalRows = activeFormal?.rows ?? EMPTY_SUBMISSIONS;
  const formalError = activeFormal?.error;
  const formalLoading = !activeFormal;
  const formalWriteBlocked = formalLoading || Boolean(formalError);
  const formalProvenance = activeProvenance?.sources ?? {};
  const provenanceError = activeProvenance?.error;
  const sourcePeriod = readEditPeriod(searchParams);
  const directRequest = searchParams.get('mode') === 'all' && (searchParams.get('buildingId') !== null
    || searchParams.get('year') !== null || searchParams.get('quarter') !== null);
  const periodMismatch = directRequest && (sourcePeriod?.year !== submitYear || sourcePeriod?.quarter !== submitQuarter);
  const lastQuarter = submitQuarter === 1 ? 4 : submitQuarter - 1;
  const lastYear = submitQuarter === 1 ? submitYear - 1 : submitYear;

  // Fetch only assigned projects after ownership resolves. Changing accounts or
  // preview targets must never expose a previous scope's fallback records.
  const buildingReadScope = React.useMemo(() => assignedBuildingIds === null ? null : JSON.stringify([
    currentUser?.id ?? '', draftUserId, userRole, isPreview, isImpersonating,
    [...assignedBuildingIds].sort(),
  ]), [assignedBuildingIds, currentUser?.id, draftUserId, userRole, isPreview, isImpersonating]);
  const { buildings, error: buildingsError, mutate } = useAssignedBuildings(assignedBuildingIds, buildingReadScope);
  const [lastBuildings, setLastBuildings] = React.useState<{
    scope: string; rows: NonNullable<typeof buildings>;
  } | null>(null);
  if (buildingReadScope !== null && buildings !== undefined) {
    if (lastBuildings?.scope !== buildingReadScope || lastBuildings.rows !== buildings) {
      setLastBuildings({ scope: buildingReadScope, rows: buildings });
    }
  } else if (lastBuildings && lastBuildings.scope !== buildingReadScope) {
    setLastBuildings(null);
  }
  const protectedBuildings = buildings ?? (lastBuildings?.scope === buildingReadScope ? lastBuildings.rows : undefined);

  const comparisonPeriods = React.useMemo(
    () => previousThreePeriods(submitYear, submitQuarter),
    [submitYear, submitQuarter],
  );

  const myBuildings = React.useMemo(() => {
    if (!protectedBuildings || assignedBuildingIds === null) return [];
    const idSet = new Set(assignedBuildingIds);
    const result = protectedBuildings
      .filter(building => idSet.has(building.id))
      .map<QuarterlyProject>(building => {
        const copy: QuarterlyProject = { ...building, _category: categoryForGrade(building.grade) };
        const history = (metricsMap[building.id] ?? []).filter(metric => metric?.is_draft !== true);
        const reference = history.find(metric => (
          metric.record_year === lastYear && metric.record_quarter === lastQuarter
        )) ?? null;
        copy._referenceData = reference;
        copy._comparisonMetrics = indexMetricsByPeriod(history, comparisonPeriods);
        if (reference) {
          copy['上季度租金报价'] = reference.asking_rent;
          copy['上季度物业费'] = reference.management_fee;
          copy['上季度表面租金'] = reference.face_rent;
          copy['上季度免租期'] = reference.rent_free_period;
          copy['上季度净有效租金'] = reference.net_effective_rent;
          copy['上季度空置面积'] = reference.vacant_area;
          copy['上季度空置率'] = reference.vacancy_rate;
        }
        copy['写字楼名称'] = building.name;
        copy['子市场'] = building.submarket;
        copy['业主'] = building.owner ?? building.landlord ?? '';
        copy['物业'] = building.property_management ?? '';
        const area = resolveStockArea(building.total_area, history, lastYear, lastQuarter);
        copy['总面积'] = area.totalArea;
        copy._differentPreviousArea = area.differentPreviousArea;
        return copy;
      });

    for (const assignment of futureSupplyAssignments) {
      const supply = futureSupplyData[assignment.future_supply_id];
      if (!supply) continue;
      result.push({
        ...supply,
        _isFutureSupply: true,
        _assignmentId: assignment.id,
        _category: categoryForGrade(supply.grade),
        name: supply.name,
        total_area: supply.total_area || 0,
      });
    }
    return result.sort(baselineComparator(orders));
  }, [orders, protectedBuildings, assignedBuildingIds, metricsMap, futureSupplyAssignments, futureSupplyData, lastYear, lastQuarter, comparisonPeriods]);

  // A reconnect can refresh the display cache while a draft is open. Keep
  // the first visible master until the user reviews a change for that row.
  const openedAreas = React.useRef(new Map<string, number>());
  React.useEffect(() => {
    if (!scopeReady || !periodReady || referencePending || allMode) return;
    for (const row of myBuildings) {
      if (!row._isFutureSupply && !openedAreas.current.has(row.id)) {
        openedAreas.current.set(row.id, validArea(row.total_area));
      }
    }
  }, [myBuildings, scopeReady, periodReady, referencePending, allMode]);

  const targetId = searchParams.get('buildingId');
  const targetKind = searchParams.get('kind');
  const target = !allMode && scopeReady && targetId ? myBuildings.find(building =>
    (targetKind === 'future' ? building._isFutureSupply : !building._isFutureSupply)
    && (building.id === targetId || (targetKind === 'future' && building._assignmentId === targetId))) : undefined;
  const targetKey = target ? `${draftUserId}:${submitYear}:Q${submitQuarter}:${projectKey(target)}` : '';
  const currentTab: DraftTab = tabSelection?.targetKey === targetKey ? tabSelection.tab
    : target?._category ?? tabSelection?.tab ?? 'GradeA';
  const chooseDraftTab = (requested: { parts: string[] }) => {
    const [year, quarter, key] = requested.parts;
    const tab = DRAFT_TABS.find(tab => tab === key);
    if (submissionLock.current || !tab || allMode || !periodReady || !scopeReady || year !== String(submitYear) || quarter !== 'Q' + submitQuarter) return false;
    setMarketSelection(null);
    setTabSelection({ tab, targetKey });
    return true;
  };
  useDraftEntry('quarter', chooseDraftTab);
  useDraftEntry('quarterPaste', requested => {
    const key = requested.parts[2];
    const rows = myBuildings.filter(item => item._category === key);
    if (!rows.length || !chooseDraftTab(requested)) return false;
    setBatch({ scope: draftUserId + ':' + submitYear + ':' + submitQuarter + ':' + key,
      row: 0, column: 0, text: '', projectKeys: rows.map(projectKey) });
    return true;
  });
  const targetRow = target?._category === currentTab ? projectKey(target) : undefined;
  const targetRowRef = React.useRef<HTMLTableRowElement>(null);
  React.useEffect(() => {
    if (targetRow) targetRowRef.current?.scrollIntoView?.({ block: 'center', inline: 'nearest' });
  }, [targetRow]);

  // Reset visible state in the same render as a scope switch. The attempt
  // stores are deliberately retained, each keyed to its original owner.
  const [previousAssignmentKey, setPreviousAssignmentKey] = React.useState(assignmentKey);
  if (assignmentKey !== previousAssignmentKey) {
    setPreviousAssignmentKey(assignmentKey);
    setLoginExpired(false);
    setAssignmentsError(null);
    setSubmitting(false);
    setPeriodReady(false);
    setResolvedScope(null);
    setDraftUserId('');
    setDraftUserName('');
    setPreviewUserName('');
    setAssignedBuildingIds(null);
    setMetricsMap({});
    setReferenceStatus('loading');
    setFutureSupplyAssignments([]);
    setFutureSupplyData({});
    setFormalResult(null);
    setProvenanceResult(null);
    setCompletionNotice(null);
    setShowPeriodLag(false);
    setSubmitError(null);
    setShowRecovery(false);
    setAreaReview(null);
    setShowIncompleteDialog(false);
  }

  React.useEffect(() => {
    let cancelled = false;
    submissionLock.current = null;
    openedAreas.current.clear();
    void (async () => {
      try {
        const session = await getSessionFast();
        if (cancelled) return;
        if (!session?.user) {
          router.replace('/login');
          return;
        }
        const user = session.user;
        const realUserId = session.session.user.id;
        if (isImpersonating ? !targetUserId || user.id !== targetUserId || realUserId === user.id : realUserId !== user.id) {
          setAssignmentsError('模拟身份已变化，请重新加载或退出模拟后重试。');
          return;
        }
        operatorUserId.current = realUserId;
        setCurrentUser(user);
        const name = (user.user_metadata?.full_name as string) || user.email?.split('@')[0] || '未知用户';
        setMatchName(name);
        setDraftUserName(name);
        setDraftUserId(user.id);

        // The verified projection carries the current role. The employee's
        // user_roles row also holds private login data and stays inaccessible.
        const { data: roleRow, error: roleError } = isImpersonating
          ? { data: { role: session.role }, error: null }
          : await supabase.from('user_roles').select('role').eq('user_id', user.id).maybeSingle();
        if (cancelled) return;
        if (roleError || !roleRow) {
          const reason = await diagnoseQuarterlyRole(roleError?.code);
          if (cancelled) return;
          setLoginExpired(reason === 'expired');
          setAssignmentsError({
            expired: '当前登录已失效。请用原账号重新登录，继续填报。本机草稿会保留。',
            missing: '未找到当前账号的填报角色，请联系管理员核对账号权限。',
            simulation: '模拟身份已变化，请退出模拟后重试。',
            unavailable: '暂时无法核对账号权限，请检查网络后重新加载。',
          }[reason]);
          return;
        }
        const role = roleRow?.role ?? '';
        if (!['viewer', 'editor', 'admin'].includes(role)) {
          router.replace('/');
          return;
        }
        setUserRole(role);

        let assignmentUserId = user.id;
        if (isImpersonating) {
          setPreviewUserName(session.displayName || name);
        } else if (previewAsUserId !== null && (!previewAsUserId || role !== 'admin')) {
          setPreviewUserName(name);
        } else if (previewAsUserId && role === 'admin') {
          assignmentUserId = previewAsUserId;
          setDraftUserId(previewAsUserId);
          const { data: previewUser, error: previewError } = await supabase
            .from('user_roles')
            .select('chinese_name, full_name, email')
            .eq('user_id', previewAsUserId)
            .single();
          if (previewError) {
            if (!cancelled) setAssignmentsError('无法读取预览账号，请返回后台核对人员和预览权限。');
            return;
          }
          if (cancelled) return;
          setPreviewUserName(previewUser?.chinese_name || previewUser?.full_name || previewAsUserId);
          const previewDraftName = previewUser?.full_name || previewUser?.email?.split('@')[0] || '';
          if (previewDraftName) setDraftUserName(previewDraftName);
        }

        // Period/supply reads do not depend on building assignments or historical metrics.
        const periodReadyPromise = (async () => {
          try {
            const { data: settings, error: settingsError } = await supabase
              .from('app_settings')
              .select('key,value')
              .in('key', ['current_submission_year', 'current_submission_quarter']);
            const yearValue = settings?.find((row) => row.key === 'current_submission_year')?.value;
            const quarterValue = settings?.find((row) => row.key === 'current_submission_quarter')?.value;
            if (settingsError) throw settingsError;
            const effectiveYear = Number(yearValue);
            const effectiveQuarter = Number(quarterValue);
            if (!Number.isInteger(effectiveYear) || effectiveYear < 2020 || ![1, 2, 3, 4].includes(effectiveQuarter)) throw new Error('无法确认当前填报季度，请重试。');
            if (cancelled) return;
            setSubmitYear(effectiveYear);
            setSubmitQuarter(effectiveQuarter);

            const supplyAssignments = await readQuarterlyPages<FutureAssignment>((from, to) => supabase
              .from('future_supply_assignments')
              .select('id,future_supply_id,record_year,record_quarter')
              .eq('user_id', assignmentUserId)
              .eq('record_year', effectiveYear)
              .eq('record_quarter', effectiveQuarter).order('id').range(from, to));
            if (!cancelled) {
              setFutureSupplyAssignments(supplyAssignments ?? []);
              setFutureSupplyData({});
              if (supplyAssignments?.length) {
                const idsToLoad = supplyAssignments.map((assignment) => assignment.future_supply_id);
                const supplies: FutureSupply[] = [];
                for (let start = 0; start < idsToLoad.length; start += 100) {
                  supplies.push(...await readQuarterlyPages<FutureSupply>((from, to) => supabase
                    .from('future_supplies')
                    .select('id,name,submarket,grade,owner,total_area,district')
                    .in('id', idsToLoad.slice(start, start + 100))
                    .eq('is_entered_market', false).eq('quarterly_reporting_enabled', true).order('id').range(from, to)));
                }
                if (cancelled) return;
                const supplyMap: Record<string, FutureSupply> = {};
                for (const supply of supplies ?? []) supplyMap[supply.id] = supply;
                setFutureSupplyData(supplyMap);
              }
            }
            return !cancelled;
          } catch (error) {
            if (!cancelled) setAssignmentsError('季度或未来供应任务读取失败，请重试，避免遗漏项目。');
            console.warn('[QuarterlyUpdate] period or future supply unavailable', error);
            return false;
          }
        })();

        const assignments = await retryAsync(async () => {
          return readQuarterlyPages<{ building_id: string }>((from, to) => supabase.from('building_assignments').select('building_id').eq('user_id', assignmentUserId).order('building_id').range(from, to));
        }, { attempts: 3, baseDelayMs: 250 });
        if (cancelled) return;
        const ids = assignments.map(assignment => assignment.building_id);
        setAssignedBuildingIds(ids);

        // The authorized draft can load as soon as the period and assignments
        // are known. Keep writes locked until the historical area used for
        // validation has settled, as it was before separating these reads.
        void (async () => {
          try {
            const grouped = await readBuildingMetricsMap(ids);
            if (!cancelled) {
              setMetricsMap(grouped);
              setReferenceStatus('ready');
            }
          } catch (error) {
            if (!cancelled) setReferenceStatus('unavailable');
            console.warn('[QuarterlyUpdate] building_metrics unavailable; continuing without prior-quarter reference', error);
          }
        })();

        if (await periodReadyPromise && !cancelled) {
          setResolvedScope(requestedScope);
          setPeriodReady(true);
        }
      } catch (error) {
        console.error('[QuarterlyUpdate] assignment load failed', error);
        if (!cancelled) {
          setAssignmentsError('暂时无法读取楼宇分配，请稍后重新加载。');
          setAssignedBuildingIds((previous) => previous ?? []);
        }
      }
    })();

    return () => { cancelled = true; };
  }, [assignmentsRetryKey, isImpersonating, previewAsUserId, requestedScope, router, targetUserId]);

  // Silently refresh historical reference metrics after a previous-quarter
  // backfill submits, preserving mounted current-quarter drafts and edit state.
  React.useEffect(() => {
    if (!metricsRefreshKey || !assignedBuildingIds?.length) return;
    let cancelled = false;
    void (async () => {
      try {
        const grouped = await readBuildingMetricsMap(assignedBuildingIds);
        if (!cancelled) {
          setMetricsMap(grouped);
          setReferenceStatus('ready');
        }
      } catch (error) {
        console.warn('[QuarterlyUpdate] silent historical metrics refresh failed', error);
      }
    })();
    return () => { cancelled = true; };
  }, [metricsRefreshKey, assignedBuildingIds]);

  React.useEffect(() => {
    const auth = supabase.auth;
    if (!auth?.onAuthStateChange) return;
    const { data: { subscription } } = auth.onAuthStateChange((event, session) => {
      if (event === 'SIGNED_OUT' || (operatorUserId.current && session?.user?.id && session.user.id !== operatorUserId.current)) {
        // Keep scoped recovery copies, but stop exposing the previous account's form.
        operatorUserId.current = null;
        setResolvedScope(null);
        setPeriodReady(false);
        setCurrentUser(null);
        setDraftUserId('');
        setAssignedBuildingIds(null);
        setFormalResult(null);
        setProvenanceResult(null);
        setAssignmentsRetryKey((value) => value + 1);
      }
    });
    return () => subscription.unsubscribe();
  }, []);

  const storage = React.useMemo((): DraftStorage | null => {
    try { return typeof window !== 'undefined' ? window.localStorage : null; } catch { return null; }
  }, []);
  const clientAckKey = draftUserId ? `quarterly-client-ack:20261008-v2:${encodeURIComponent(draftUserId)}` : '';
  const [acknowledgedEditorKey, setAcknowledgedEditorKey] = React.useState('');
  const storedAcknowledgement = React.useMemo(() => {
    try { return Boolean(clientAckKey && storage?.getItem(clientAckKey) === 'saved-closed-legacy-pages'); } catch { return false; }
  }, [clientAckKey, storage]);
  const editingAcknowledged = Boolean(clientAckKey && (storedAcknowledgement || acknowledgedEditorKey === clientAckKey));

  const draftStores = React.useMemo(() => {
    function get(tab: DraftTab) {
      const identity = { userId: draftUserId, year: submitYear, quarter: submitQuarter, tab };
      const key = JSON.stringify([identity, isPreview, isImpersonating, userRole, draftUserName]);
      const existing = stores.get(key);
      if (existing) return existing;
      const store = new QuarterlyDraftStore(identity, {
        read: async () => {
          const { data, error } = await supabase.from('update_drafts')
            .select('draft_data,updated_at,revision,record_year,record_quarter')
            .eq('user_id', identity.userId).eq('tab', identity.tab).maybeSingle();
          if (error) throw error;
          return data ? { payload: unpackDraft(data.draft_data), revision: Number(data.revision), updatedAt: data.updated_at, year: data.record_year, quarter: data.record_quarter, periodConfirmed: hasConfirmedDraftPeriod(data.draft_data, Number(data.revision), data.record_year, data.record_quarter) } : null;
        },
        save: async (payload, expectedRevision) => {
          if (!identity.userId || !canWriteBusinessData(userRole) || isPreview || isImpersonating) throw new Error('business_write_forbidden');
          const { data, error } = await supabase.rpc('save_quarterly_draft_v2', {
            p_user_id: identity.userId, p_user_name: draftUserName,
            p_year: identity.year, p_quarter: identity.quarter, p_tab: identity.tab,
            p_draft_data: packDraft(payload), p_expected_revision: expectedRevision,
          });
          if (error) throw error;
          const ack = Array.isArray(data) ? data[0] : data;
          return { revision: Number(ack?.revision), updatedAt: ack?.updated_at };
        },
      }, isPreview || isImpersonating || !draftUserId ? null : storage);
      stores.set(key, store);
      return store;
    }
    return { GradeA: get('GradeA'), GradeB: get('GradeB'), BP: get('BP') };
  }, [draftUserId, draftUserName, isImpersonating, isPreview, storage, stores, submitQuarter, submitYear, userRole]);
  const draftStore = draftStores[currentTab];
  const activeSubmissionScope = React.useRef<object | null>(null);
  React.useLayoutEffect(() => {
    activeSubmissionScope.current = scopeReady && periodReady ? {} : null;
    return () => { activeSubmissionScope.current = null; };
  }, [draftStore, requestedScope, scopeReady, periodReady]);
  const observedDrafts = React.useMemo(() => observeDraftStores(draftStores), [draftStores]);
  const draftSnapshots = React.useSyncExternalStore(observedDrafts.subscribe, observedDrafts.getSnapshot, observedDrafts.getSnapshot);
  const draftSnapshot = draftSnapshots[currentTab];
  const legacyReference = draftSnapshot.quarantined ? null : draftSnapshot.historical;
  const referencePreferenceKey = legacyReference ? legacyReferencePreferenceKey(draftStore.identity, legacyReference) : null;
  // Ignoring a reference is a display choice, independent of the old-tab editing acknowledgement.
  const canRememberReferenceChoice = scopeReady && periodReady && currentUser?.id === draftUserId && canWriteBusinessData(userRole) && !isPreview && !isImpersonating;
  const referenceDisplayKey = referencePreferenceKey ? JSON.stringify([referencePreferenceKey, canRememberReferenceChoice]) : null;
  const [referenceChoices, setReferenceChoices] = React.useState<Record<string, LegacyReferenceDisposition>>({});
  const [referenceChoiceStorageFailed, setReferenceChoiceStorageFailed] = React.useState<Record<string, boolean>>({});
  const savedReferenceChoice = React.useMemo(() => canRememberReferenceChoice
    ? readLegacyReferencePreference(storage, referencePreferenceKey) : null, [canRememberReferenceChoice, referencePreferenceKey, storage]);
  const referenceChoice = referenceDisplayKey ? referenceChoices[referenceDisplayKey] ?? savedReferenceChoice : null;
  const rememberReferenceChoice = (disposition: LegacyReferenceDisposition) => {
    if (!scopeReady || !referenceDisplayKey || draftSnapshot.quarantined || submitting) return;
    setReferenceChoices((choices) => ({ ...choices, [referenceDisplayKey]: disposition }));
    const storageFailed = canRememberReferenceChoice && !writeLegacyReferencePreference(storage, referencePreferenceKey, disposition);
    setReferenceChoiceStorageFailed((failures) => ({ ...failures, [referenceDisplayKey]: storageFailed }));
    setShowRecovery(false);
  };
  const draftData = draftSnapshot.payload.regular;
  const futureSupplyDrafts = draftSnapshot.payload.future;
  const needsEditingConfirmation = !editingAcknowledged && canWriteBusinessData(userRole) && !isPreview && !isImpersonating;
  const confirmEditing = () => {
    if (!clientAckKey || referencePending || !window.confirm('如有其他填报页面，请先保存并关闭。确认开始填写？')) return;
    try { storage?.setItem(clientAckKey, 'saved-closed-legacy-pages'); } catch { /* Keep the confirmation for this page. */ }
    setAcknowledgedEditorKey(clientAckKey);
  };
  const saveState = submitting ? 'submitting' : draftSnapshot.error ? 'error' : draftSnapshot.saving ? 'saving' : draftSnapshot.dirty ? (draftSnapshot.locallyPersisted ? 'staged' : 'unsaved') : draftSnapshot.loaded && draftSnapshot.updatedAt ? 'saved' : 'idle';

  React.useEffect(() => {
    if (periodMismatch || allMode || !draftUserId || !periodReady || !scopeReady) return;
    void draftStore.load();
    return () => draftStore.cancelLoad();
  }, [periodMismatch, allMode, draftStore, draftUserId, periodReady, scopeReady]);

  const overrideCandidates = React.useMemo(() => {
    if (allMode || isPreview || isImpersonating || !periodReady || !scopeReady || !canWriteBusinessData(userRole)) return [];
    const projects = new Map(myBuildings.map(project => [`${project._isFutureSupply ? 'future' : 'regular'}:${project.id}`, project]));
    return formalRows.flatMap(row => {
      if (row.submission_source !== 'admin_override' || typeof row.id !== 'string') return [];
      const kind = row.building_id ? 'regular' as const : 'future' as const;
      const id = row.building_id ?? row.future_supply_id;
      if (!id) return [];
      const project = projects.get(`${kind}:${id}`);
      if (!project) return [];
      return [{ id, kind, row, tab: project._category, legacyId: project._assignmentId, name: project.name ?? project['写字楼名称'] }];
    });
  }, [allMode, formalRows, isImpersonating, isPreview, myBuildings, periodReady, scopeReady, userRole]);
  const overrideTabs = React.useMemo(() => Array.from(new Set(overrideCandidates.map(change => change.tab))), [overrideCandidates]);
  React.useEffect(() => {
    if (periodMismatch || !draftUserId) return;
    const background = overrideTabs.filter(tab => tab !== currentTab && !draftStores[tab].getSnapshot().loaded);
    for (const tab of background) void draftStores[tab].load();
    return () => { for (const tab of background) draftStores[tab].cancelLoad(); };
  }, [currentTab, draftStores, draftUserId, overrideTabs, periodMismatch]);
  const staleOverrides = overrideCandidates.flatMap(change => {
    const { loaded, error, conflict, remoteMissing, payload } = draftSnapshots[change.tab];
    if (conflict || remoteMissing || (!loaded && (!error || change.tab !== currentTab))) return [];
    const { kind, id, row, legacyId } = change;
    // The formal record remains authoritative when the old backup is invalid
    // or offline. Require a per-record decision before starting a blank row.
    const before: QuarterlyDraftRow | undefined = payload[kind][id] ?? (legacyId ? payload[kind][legacyId] : undefined)
      ?? (!loaded ? {} : undefined);
    if (!before || payload.acknowledgedOverrideIds?.[id] === row.id) return [];
    const after = formalDraft(row);
    const diffs = draftFields.filter(column => String(before[column.field] ?? '') !== String(after[column.field] ?? ''));
    return [{ ...change, before, after, diffs }];
  });
  const conflictPending = staleOverrides.length > 0;
  const waitingOverrideTabs = overrideTabs.filter(tab => !draftSnapshots[tab].loaded && !draftSnapshots[tab].error);
  const overrideScanPending = waitingOverrideTabs.includes(currentTab) || (conflictPending && waitingOverrideTabs.length > 0);
  const showOverrideDialog = conflictPending && !overrideScanPending;
  const otherPendingDrafts = DRAFT_TABS.filter(tab => tab !== currentTab && draftSnapshots[tab].dirty);
  const otherDraftSaveErrors = otherPendingDrafts.filter(tab => draftSnapshots[tab].error);
  const resolveOverride = (change: typeof staleOverrides[number], sync: boolean) => {
    const store = draftStores[change.tab];
    if (!store.acknowledgeOverride(change.kind, change.id, change.row.id, sync ? change.after : undefined, change.legacyId)) {
      setSubmitError('本机无法保存原草稿，请先导出备份。');
      return;
    }
    if (!queuedDraftSaves.current.has(store)) queuedDraftSaves.current.set(store, 'save');
    setSubmitError(null);
    window.requestAnimationFrame(() => overrideActions.current?.querySelector('button')?.focus());
  };
  const manualSave = React.useCallback(async () => {
    if (periodMismatch || allMode || conflictPending || overrideScanPending || formalWriteBlocked || !scopeReady || referencePending) return false;
    if (!periodReady || !isDraftOperator(draftUserId) || !editingAcknowledged || isPreview || isImpersonating || !canWriteBusinessData(userRole)) return false;
    return draftStore.flush();
  }, [periodMismatch, allMode, conflictPending, overrideScanPending, formalWriteBlocked, draftStore, draftUserId, editingAcknowledged, isDraftOperator, isImpersonating, isPreview, periodReady, referencePending, scopeReady, userRole]);

  const reconnectScope = React.useRef<typeof draftStores | null>(null);
  React.useEffect(() => {
    if (!scopeReady || !periodReady || periodMismatch || allMode || referencePending || conflictPending
      || overrideScanPending || !editingAcknowledged || !draftUserId || isPreview || isImpersonating || !canWriteBusinessData(userRole)) return;
    const scopeStores = Object.values(draftStores);
    if (formalWriteBlocked) {
      // Reconnect may restart verification, but only the verified effect can flush.
      const verifyOnReconnect = () => {
        if (!isDraftOperator(draftUserId) || navigator.onLine === false) return;
        if (!scopeStores.some(store => (store === draftStore || queuedDraftSaves.current.has(store))
          && (store.getSnapshot().dirty || store.getSnapshot().error))) return;
        reconnectScope.current = draftStores;
        if (formalError) setFormalRefresh(value => value + 1);
      };
      window.addEventListener('online', verifyOnReconnect);
      return () => window.removeEventListener('online', verifyOnReconnect);
    }
    const nextAttempt = new Map<QuarterlyDraftStore, number>();
    let ticks = 0;
    let stopped = false;
    const canRetry = () => !stopped && isDraftOperator(draftUserId) && !submissionLock.current && navigator.onLine !== false;
    const retry = async (online = false) => {
      if (!canRetry()) return;
      await Promise.all(scopeStores.map(async store => {
        const snapshot = store.getSnapshot();
        const queued = queuedDraftSaves.current.get(store);
        if (store !== draftStore && (!queued || (!snapshot.loaded && queued !== 'verify'))) return;
        if (!snapshot.dirty && !snapshot.error) queuedDraftSaves.current.delete(store);
        if (activeDraftRetries.current.has(store)) return;
        if (snapshot.quarantined || snapshot.saving || snapshot.conflict || snapshot.remoteMissing || (!snapshot.dirty && !snapshot.error)) return;
        if (!online && Date.now() < (nextAttempt.get(store) ?? 0)) return;
        activeDraftRetries.current.add(store);
        try {
          if (queued === 'verify') {
            // A draft can change remotely while its category is waiting.
            await store.load();
            if (!canRetry()) return;
            const verified = store.getSnapshot();
            if (!verified.loaded || verified.error || verified.quarantined || verified.conflict || verified.remoteMissing) return;
            if (verified.dirty) queuedDraftSaves.current.set(store, 'save');
            nextAttempt.delete(store);
            // Let the override scan observe the verified snapshot before writing.
            return;
          }
          if (canRetry()) await store.flush();
        } finally {
          const current = store.getSnapshot();
          if (!current.dirty && !current.error) queuedDraftSaves.current.delete(store);
          const delay = current.retryCount ? Math.min(60_000, 2_000 * 2 ** Math.min(current.retryCount - 1, 5)) : 2_000;
          if (queued !== 'verify' || current.error) nextAttempt.set(store, Date.now() + delay);
          activeDraftRetries.current.delete(store);
        }
      }));
    };
    if (reconnectScope.current === draftStores) {
      reconnectScope.current = null;
      void retry(true);
    }
    // Stable cadence: typing must not keep postponing autosave indefinitely.
    const timer = window.setInterval(() => { if (++ticks >= 2) void retry(); }, 1_000);
    const online = () => { void retry(true); };
    window.addEventListener('online', online);
    return () => { stopped = true; window.clearInterval(timer); window.removeEventListener('online', online); };
  }, [allMode, conflictPending, draftStore, draftStores, draftUserId, editingAcknowledged, formalError, formalWriteBlocked, isDraftOperator, isImpersonating, isPreview, overrideScanPending, periodMismatch, periodReady, referencePending, scopeReady, userRole]);

  const accountHasPendingWork = React.useCallback((userId: string | null) =>
    Array.from(stores.values()).some(store => store.identity.userId === userId &&
      (store.getSnapshot().dirty || store.getSnapshot().saving || attempts.get(store.key)?.hasPending())),
  [attempts, stores]);
  React.useEffect(() => {
    const hasUnsaved = () => accountHasPendingWork(operatorUserId.current);
    const beforeUnload = (event: BeforeUnloadEvent) => { if (hasUnsaved() || submissionLock.current) { event.preventDefault(); event.returnValue = ''; } };
    const guardLink = (event: MouseEvent) => {
      if (!(event.target instanceof Element)) return;
      const link = event.target.closest('a[href]');
      if (link && (hasUnsaved() || submissionLock.current) && !window.confirm('仍有未确认的保存或提交。请先核验提交或导出备份，离开后可能无法恢复。确定离开？')) { event.preventDefault(); event.stopPropagation(); }
    };
    window.addEventListener('beforeunload', beforeUnload);
    document.addEventListener('click', guardLink, true);
    return () => { window.removeEventListener('beforeunload', beforeUnload); document.removeEventListener('click', guardLink, true); };
  }, [accountHasPendingWork]);

  const switchTab = async (nextTab: DraftTab) => {
    if (nextTab === currentTab || tabSwitchLock.current || submissionLock.current) return;
    tabSwitchLock.current = true;
    try {
      // Read-only navigation must not require a write the user cannot perform.
      // Each category keeps its scoped controller and durable recovery copy.
      const canSave = periodReady && scopeReady && isDraftOperator(draftUserId) && editingAcknowledged
        && !isPreview && !isImpersonating && canWriteBusinessData(userRole) && !draftSnapshot.quarantined;
      const safeToSaveOnSwitch = canSave && !referencePending && !conflictPending && !overrideScanPending && !formalWriteBlocked;
      const outgoingDraft = draftStore.getSnapshot();
      const scope = activeSubmissionScope.current;
      if (safeToSaveOnSwitch && (outgoingDraft.dirty || outgoingDraft.saving) && !await manualSave()) return;
      if (scope !== activeSubmissionScope.current || submissionLock.current) return;
      if (canSave && formalWriteBlocked && outgoingDraft.dirty) queuedDraftSaves.current.set(draftStore, 'verify');
      setValidationScope('');
      setMarketSelection(null);
      setTabSelection({ tab: nextTab, targetKey });
      setCompletionNotice(null);
      setSubmitError(null);
    } finally { tabSwitchLock.current = false; }
  };

  const updateRegularField = (building: typeof filteredBuildings[number], field: string, value: string) => {
    if (readOnly || submissionLock.current) return;
    const fallback = field === 'qOwner' ? getVal(building, ['业主', 'Landlord'])
      : field === 'qPropMan' ? getVal(building, ['物业', '物业公司', 'Property Management']) : '';
    draftStore.edit('regular', building.id, field, value, undefined, String(fallback || ''));
    setCompletionNotice(null);
  };
  const updateFutureField = (futureSupplyId: string, legacyAssignmentId: string, field: string, value: string) => {
    if (readOnly || submissionLock.current) return;
    draftStore.edit('future', futureSupplyId, field, value, legacyAssignmentId);
    setCompletionNotice(null);
  };

  React.useEffect(() => {
    if (!draftUserId || !periodReady || !scopeReady) return;
    let cancelled = false;
    const controller = new AbortController();
    void (async () => {
      try {
        const [regular, future] = await Promise.all([
          readQuarterlyPages<FormalSubmission>((from, to) => supabase.from('quarterly_submissions').select('*').eq('user_id', draftUserId).eq('record_year', submitYear).eq('record_quarter', submitQuarter).order('created_at', { ascending: false }).order('id', { ascending: false }).range(from, to)),
          readQuarterlyPages<FormalSubmission>((from, to) => supabase.from('future_supply_submissions').select('*').eq('user_id', draftUserId).eq('record_year', submitYear).eq('record_quarter', submitQuarter).order('created_at', { ascending: false }).order('id', { ascending: false }).range(from, to)),
        ]);
        const seen = new Set<string>();
        const latest = [...regular, ...future].filter((row) => {
          const key = row.building_id ? `regular:${row.building_id}` : `future:${row.future_supply_id}`;
          if (seen.has(key)) return false;
          seen.add(key); return true;
        });
        if (!cancelled) setFormalResult({ scope: formalReadScope, rows: latest, error: null });
      } catch {
        if (!cancelled) setFormalResult({ scope: formalReadScope, rows: [], error: '提交记录加载失败，请重试。' });
      }
    })();
    const provenance = isPreview && operatorUserId.current !== draftUserId
      ? readPreviewProvenance(draftUserId, submitYear, submitQuarter, controller.signal)
      : readQuarterlyPages<Record<string, string>>((from, to) => supabase.from('quarterly_submission_provenance')
        .select('submission_id,entity_kind,source').eq('user_id', draftUserId).eq('record_year', submitYear).eq('record_quarter', submitQuarter).order('submission_id').range(from, to));
    void provenance
      .then(rows => {
        if (!cancelled) setProvenanceResult({
          scope: formalReadScope,
          sources: Object.fromEntries(rows.map(row => [row.entity_kind + ':' + row.submission_id, row.source])),
          error: null,
        });
      })
      .catch(() => {
        if (!cancelled) setProvenanceResult({ scope: formalReadScope, sources: {}, error: '提交来源暂不可用。' });
      });
    return () => { cancelled = true; controller.abort(); };
  }, [draftUserId, formalReadScope, isPreview, periodReady, scopeReady, submitQuarter, submitYear]);

  const canExportRecovery = scopeReady && periodReady && Boolean(draftUserId) && !isImpersonating;
  const exportRecovery = () => {
    if (!canExportRecovery) return;
    const localVersions: Record<string, unknown> = {};
    if (!isPreview && !isImpersonating) {
      try {
        const prefix = `quarterly-draft:v1:${encodeURIComponent(draftUserId)}:`;
        for (const key of Object.keys(window.localStorage)) if (key.startsWith(prefix)) {
          const raw = window.localStorage.getItem(key);
          try { localVersions[key] = raw ? JSON.parse(raw) : null; } catch { localVersions[key] = raw; }
        }
      } catch { /* Export the in-memory version even if storage is blocked. */ }
    }
    const content = { account: draftUserId, year: submitYear, quarter: submitQuarter, category: currentTab, local: draftStore.getSnapshot(), categoryDrafts: draftSnapshots, formal: categoryFormalRows, localVersions };
    const url = URL.createObjectURL(new Blob([JSON.stringify(content, null, 2)], { type: 'application/json' }));
    const link = document.createElement('a'); link.href = url; link.download = `quarterly-recovery-${submitYear}-Q${submitQuarter}-${currentTab}.json`; link.click(); URL.revokeObjectURL(url);
  };

  const handleGridKeyDown = (event: React.KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    if (event.key !== 'Enter' || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 || event.shiftKey || event.currentTarget.tagName === 'TEXTAREA') return;
    const cells = Array.from(document.querySelectorAll<HTMLElement>('[data-quarterly-field]:not([readonly])'));
    const index = cells.indexOf(event.currentTarget);
    const nextCell = index >= 0 ? cells[index + 1] : undefined;
    if (nextCell) {
      event.preventDefault();
      nextCell.focus();
      if (nextCell instanceof HTMLInputElement) nextCell.select();
    }
  };

  const filteredBuildings = myBuildings.filter(building => building._category === currentTab);
  const mobileScope = `${draftUserId}:${submitYear}:${submitQuarter}:${currentTab}`;
  const marketName = (building: QuarterlyProject) => String(building.submarket ?? '').trim() || '未分类';
  const markets = [...new Set(filteredBuildings.map(marketName))];
  const selectedMarket = marketSelection?.scope === mobileScope && markets.includes(marketSelection.name) ? marketSelection.name : '';
  // Only the visible grid and its paste coordinates are narrowed. Submission stays category-wide.
  const visibleBuildings = selectedMarket ? filteredBuildings.filter(b => marketName(b) === selectedMarket) : filteredBuildings;
  const categoryProjects = new Map(filteredBuildings.map(building => [
    `${building._isFutureSupply ? 'future' : 'regular'}:${building.id}`, building,
  ]));
  const formalKey = (row: Record<string, unknown>) => row.building_id ? `regular:${row.building_id}` : `future:${row.future_supply_id}`;
  const categoryFormalRows = formalRows.filter(row => categoryProjects.has(formalKey(row)));
  const historicalPayload: DraftPayload = { regular: {}, future: {} };
  const historicalProjects = legacyReference ? filteredBuildings.flatMap(building => {
    const kind = building._isFutureSupply ? 'future' : 'regular';
    const rows = legacyReference.payload[kind];
    const row = rows[building.id] ?? (building._isFutureSupply ? rows[building._assignmentId] : undefined);
    if (!row) return [];
    const restored = { ...row };
    delete restored.__ownerBeforeEdit;
    delete restored.__pmBeforeEdit;
    historicalPayload[kind][building.id] = restored;
    return [{ building, row }];
  }) : [];
  const mobileSelectionScope = JSON.stringify([mobileScope, targetKey]);
  const selectedIndex = visibleBuildings.findIndex((building) => projectKey(building) === (mobileSelection[mobileSelectionScope] ?? targetRow));
  const mobileIndex = Math.max(0, selectedIndex);
  const mobileBuilding = visibleBuildings[mobileIndex];
  const mobileKey = mobileBuilding ? projectKey(mobileBuilding) : '';
  const notedBuilding = note?.scope === mobileScope ? visibleBuildings.find(building => projectKey(building) === note.project) : undefined;
  const selectMobileProject = (index: number) => {
    const building = visibleBuildings[index];
    if (building) setMobileSelection((selection) => ({ ...selection, [mobileSelectionScope]: projectKey(building) }));
  };
  React.useEffect(() => {
    if (mobileScrollRef.current) mobileScrollRef.current.scrollTop = 0;
  }, [mobileScope, mobileKey]);
  const rowState = (building: QuarterlyProject) => building._isFutureSupply
    ? futureSupplyDrafts[building.id] || futureSupplyDrafts[building._assignmentId] || {}
    : draftData[building.id] || {};
  const rowNeedsReference = (building: QuarterlyProject) => referencePending && !building._isFutureSupply;
  const totalAreaFor = (building: QuarterlyProject) => building._isFutureSupply
    ? safeNum(building.total_area)
    : referencePending ? 0 : safeNum(getVal(building, ['总面积', 'Total Area']));
  const areaLabel = (building: QuarterlyProject, mobile = false) => {
    if (rowNeedsReference(building)) return '确认中';
    const total = totalAreaFor(building);
    if (!total) return '未知';
    if (!building._differentPreviousArea) return formatArea(total) + (mobile ? ' ㎡' : '');
    return <>
      <span className="whitespace-nowrap text-zinc-800">主档 {formatArea(total)} ㎡</span>
      <span className="block whitespace-nowrap text-[13px] text-amber-800">上季 {formatArea(building._differentPreviousArea)} ㎡</span>
    </>;
  };
  const reviewRows = areaReview?.scope === mobileScope
    ? filteredBuildings.filter(building => !building._isFutureSupply && areaReview.before.has(building.id)) : [];
  const rowIssuesFor = (building: QuarterlyProject) => rowNeedsReference(building)
    ? [] : getQuarterlyRowIssues(rowState(building), totalAreaFor(building));

  const filledDraftCount = filteredBuildings.filter((building) =>
    hasDraftContent(rowState(building)),
  ).length;
  const submittedCount = categoryFormalRows.length;
  const exceptionCount = filteredBuildings.filter(building => rowIssuesFor(building).length > 0).length;
  const incompleteBuildings = filteredBuildings.filter(building => !isQuarterlyRowComplete(rowState(building)));
  const attemptState = React.useMemo(() => {
    if (!draftUserId || isPreview || isImpersonating || !canWriteBusinessData(userRole)) return { attempt: null, error: null };
    try {
      let attempt = attempts.get(draftStore.key);
      if (!attempt) {
        attempt = new QuarterlySubmissionAttempt(draftStore.identity, storage);
        attempts.set(draftStore.key, attempt);
      }
      return { attempt, error: null };
    } catch (error) { return { attempt: null, error: error instanceof Error ? error.message : '提交恢复副本读取失败' }; }
  }, [attempts, draftStore, draftUserId, isImpersonating, isPreview, storage, userRole]);

  const hasPendingSubmission = Boolean(attemptState.attempt?.hasPending());
  const readOnly = !canWriteBusinessData(userRole) || isPreview || isImpersonating || periodMismatch || conflictPending || overrideScanPending || !periodReady || referencePending || !editingAcknowledged || submitting || !scopeReady || Boolean(draftSnapshot.quarantined && hasPendingSubmission);
  const periodLag = React.useMemo(() => assessSubmissionPeriodLag(submitYear, submitQuarter, now), [now, submitQuarter, submitYear]);
  const [acknowledged, setAcknowledged] = React.useState<DraftPayload>();
  const backup = React.useMemo(() => ({ payload: draftSnapshot.payload }), [draftSnapshot.payload]);
  const protectedDraft = useFormDraft({
    form: formDraft('quarter', submitYear, 'Q' + submitQuarter, currentTab),
    enabled: canRememberReferenceChoice && !periodMismatch && !allMode && !noTasks && editingAcknowledged,
    dirty: draftSnapshot.dirty && acknowledged !== draftSnapshot.payload,
    value: submitting ? undefined : backup,
    matchLoaded: draftSnapshot.loaded && !draftSnapshot.dirty,
    onRecover: restored => {
      if (readOnly || draftSnapshot.conflict || draftSnapshot.remoteMissing || !draftSnapshot.loaded)
        throw new Error('请先核对当前季度版本。');
      const payload = recoverQuarterlyPayload(restored.payload);
      if (!draftStore.replaceFromFormal(payload)) throw new Error('原有版本未能暂存，请先导出备份。');
    },
  });
  const hasUnsentDraft = !formalLoading && !formalError && filledDraftCount > 0 && submittedCount === 0;
  const showFormalRestoreBanner = draftSnapshot.loaded && !formalLoading && !formalError && submittedCount > 0 && filledDraftCount === 0 && !draftSnapshot.conflict && !draftSnapshot.remoteMissing && !draftSnapshot.quarantined;

  const projectLabel = (building?: QuarterlyProject) => !building ? '未命名项目' : String(building._isFutureSupply ? building.name : getVal(building, ['写字楼名称', 'name']) || '未命名项目');
  const previousPeriod = `${lastYear} Q${lastQuarter}`;
  const referencePeriod = (reference: { record_year: number | string; record_quarter: number | string }) => `${reference.record_year} Q${reference.record_quarter}`;
  const sharedReferencePeriod = referenceStatus === 'ready' && filteredBuildings.length > 0
    && filteredBuildings.every(building => !building._isFutureSupply && building._referenceData && referencePeriod(building._referenceData) === previousPeriod)
    ? previousPeriod : null;
  const referenceLabel = (reference: { record_year: number | string; record_quarter: number | string } | null | undefined) => {
    if (!reference) return referenceStatus === 'ready' ? '无上季数据' : null;
    return sharedReferencePeriod ? null : `参考 ${referencePeriod(reference)}`;
  };
  const applyBatch = (changes: ReturnType<typeof planQuarterlyBatch>) => {
    if (readOnly || submissionLock.current || batch?.scope !== mobileScope) return '当前范围不可写，请重新打开批量填写。';
    if (batch.projectKeys.length !== visibleBuildings.length || visibleBuildings.some((building, index) => batch.projectKeys[index] !== projectKey(building))) {
      return '项目分配或顺序已变化，请重新打开批量填写。';
    }
    const candidates = new Map<number, Record<string, unknown>>();
    const changed = new Map<number, Set<string>>();
    for (const cell of changes) {
      const building = visibleBuildings[cell.row];
      if (!building) return '项目范围已变化，请重新打开批量填写。';
      candidates.set(cell.row, { ...(candidates.get(cell.row) ?? rowState(building)), [cell.field]: cell.value });
      const fields = changed.get(cell.row) ?? new Set<string>();
      fields.add(cell.field);
      changed.set(cell.row, fields);
    }
    for (const [index, values] of candidates) {
      const building = visibleBuildings[index];
      const problem = getQuarterlyRowIssues(values as ReturnType<typeof rowState>, totalAreaFor(building))
        .find(issue => issue.severity === 'error' && issue.field && changed.get(index)?.has(issue.field));
      if (problem) return `${projectLabel(building)}：${problem.message}`;
    }
    const cells = changes.map(cell => {
      const building = visibleBuildings[cell.row];
      return { kind: building._isFutureSupply ? 'future' as const : 'regular' as const, id: building.id, legacyId: building._assignmentId, field: cell.field, value: cell.value, before: rowState(building)[cell.field] };
    });
    draftStore.editCells(cells);
    setPasteUndo({ scope: mobileScope, cells });
    setCompletionNotice(null);
    setBatchStatus({ scope: mobileScope, text: `已写入草稿 ${changes.length} 格` });
  };
  const undoPaste = () => {
    if (readOnly || submissionLock.current || pasteUndo?.scope !== mobileScope) return;
    const { payload } = draftStore.getSnapshot();
    const changed = pasteUndo.cells.some(cell =>
      !categoryProjects.has(`${cell.kind}:${cell.id}`) || payload[cell.kind][cell.id]?.[cell.field] !== cell.value);
    if (!changed) draftStore.editCells(pasteUndo.cells.map(cell => ({ ...cell, value: cell.before })));
    setBatchStatus({ scope: mobileScope, text: changed ? '粘贴范围已有改动，已保留当前草稿。' : '已撤销本次粘贴' });
    setPasteUndo(null);
  };
  const handleGridPaste = (event: React.ClipboardEvent<HTMLTableElement>) => {
    if (readOnly) return;
    const target = event.target;
    if (!(target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement)) return;
    const text = event.clipboardData.getData('text/plain');
    const row = Number(target.closest('tr')?.dataset.batchRow);
    const column = BATCH_COLUMNS.findIndex(item => item.field === target.dataset.quarterlyField);
    if (!/[\t\r\n]/.test(text) || !Number.isInteger(row) || column < 0) return;
    event.preventDefault();
    setBatch({ scope: mobileScope, row, column, text, projectKeys: visibleBuildings.map(projectKey) });
  };

  const canRetrySubmission = !periodMismatch && !formalWriteBlocked && !conflictPending && !overrideScanPending && scopeReady && periodReady && currentUser?.id === draftUserId
    && canWriteBusinessData(userRole) && !isPreview && !isImpersonating;
  const validationErrors = filteredBuildings.flatMap((building, index) =>
    rowIssuesFor(building).flatMap(issue => issue.severity === 'error' && issue.field
      ? [{ index, areaLimit: !building._isFutureSupply && issue.code === 'vacant_area_exceeds_total', field: issue.field, reason: issue.message, name: projectLabel(building) }] : []));
  const revealErrors = () => {
    if (hasPendingSubmission || !validationErrors.length) return false;
    setValidationScope(mobileScope);
    setSubmitError(null);
    setCompletionNotice(null);
    setShowIncompleteDialog(false);
    return true;
  };
  const focusIssue = (index: number, field: string) => {
    setMarketSelection(null);
    setMobileSelection(previous => ({ ...previous, [mobileSelectionScope]: projectKey(filteredBuildings[index]) }));
    window.requestAnimationFrame(() => {
      const root = window.innerWidth < 768 ? mobileScrollRef.current : document.querySelector(`tr[data-batch-row="${index}"]`);
      const input = root?.querySelector<HTMLElement>(`[data-quarterly-field="${field}"]`);
      input?.focus();
      input?.scrollIntoView?.({ block: 'center', inline: 'nearest' });
    });
  };

  const prepareSubmission = async (): Promise<QuarterlyBatch> => {
    // Give the legacy draft a short chance to acknowledge. A confirmed
    // conflict remains blocking, an unavailable backup does not own the write.
    if (!draftStore.getSnapshot().quarantined) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        await Promise.race([manualSave().catch(() => false), new Promise<void>(resolve => {
          timer = setTimeout(resolve, 260);
        })]);
      } finally { clearTimeout(timer); }
    }
    const latest = draftStore.getSnapshot();
    if (latest.conflict || latest.remoteMissing) throw new Error('请先核对其他窗口修改过的草稿。');
    if (!currentUser || currentUser.id !== draftUserId || !isDraftOperator(draftUserId)) throw new Error('当前登录身份已变化，请重新打开任务。');
    const regularRows: Record<string, unknown>[] = [];
    const futureRows: Record<string, unknown>[] = [];
    const snapshot = draftStore.getSnapshot().payload;
    for (const building of filteredBuildings) {
      const draft = building._isFutureSupply ? snapshot.future[building.id] || snapshot.future[building._assignmentId] || {} : snapshot.regular[building.id] || {};
      if (!hasDraftContent(draft)) continue;
      const displayedDraft = building._isFutureSupply ? draft : { ...draft, qOwner: draft.qOwner ?? String(getVal(building, ['业主', 'Landlord']) || ''), qPropMan: draft.qPropMan ?? String(getVal(building, ['物业', '物业公司', 'Property Management']) || '') };
      const payload = buildQuarterlySubmissionPayload(displayedDraft, { userId: currentUser.id, userName: matchName, year: submitYear, quarter: submitQuarter, totalArea: totalAreaFor(building) });
      Object.assign(payload, {
        owner_edited: draft.__ownerBeforeEdit != null,
        property_management_edited: draft.__pmBeforeEdit != null,
      });
      const override = categoryFormalRows.find(r => r.submission_source === 'admin_override' && (building._isFutureSupply ? r.future_supply_id : r.building_id) === building.id);
      if (override) {
        const acknowledged = snapshot.acknowledgedOverrideIds?.[building.id];
        if (!acknowledged || acknowledged !== override.id) throw new Error('请先核对管理员修改后再提交。');
        Object.assign(payload,{seen_override_id:acknowledged});
      }
      if (building._isFutureSupply) futureRows.push({ ...payload, future_supply_id: building.id });
      else regularRows.push({ ...payload, building_id: building.id });
    }
    if (!regularRows.length && !futureRows.length) throw new Error('当前分类尚未填写数据。历史草稿仅供参考，不会自动提交。');
    return { p_user_id: currentUser.id, p_user_name: matchName, p_year: submitYear, p_quarter: submitQuarter, p_tab: currentTab, p_regular_rows: regularRows, p_future_rows: futureRows };
  };

  const verifyMasterAreas = async (regularRows: QuarterlyBatch['p_regular_rows'], checkCompleteness = false) => {
    const ids = new Set(regularRows.map(row => String(row.building_id)));
    if (!ids.size) return true;
    const submitted = filteredBuildings.filter(b => !b._isFutureSupply && ids.has(b.id));
    const scope = activeSubmissionScope.current;
    const latest = await readSubmissionAreas([...ids]);
    if (!scope || scope !== activeSubmissionScope.current) return false;
    if (!currentUser || currentUser.id !== draftUserId || !isDraftOperator(draftUserId)) throw new Error('当前登录身份已变化，请重新打开任务。');
    const changes = changedMasterAreas(submitted, latest, openedAreas.current);
    if (!changes.length) return true;

    const areas = new Map(latest.map(row => [row.id, validArea(row.total_area)]));
    const before = new Map<string, number>();
    for (const row of changes) {
      const opened = openedAreas.current.get(row.id);
      const previous = opened !== undefined && opened !== areas.get(row.id) ? opened : row.total_area;
      before.set(row.id, resolveStockArea(previous, metricsMap[row.id] ?? [], lastYear, lastQuarter).totalArea);
      openedAreas.current.set(row.id, areas.get(row.id)!);
    }
    await mutate(rows => (rows ?? protectedBuildings)?.map(row => areas.has(row.id)
      ? { ...row, total_area: areas.get(row.id) } : row), { revalidate: false });
    if (scope !== activeSubmissionScope.current || !isDraftOperator(draftUserId)) return false;
    setAreaReview({ scope: mobileScope, before, checkCompleteness });
    return false;
  };

  const executeSubmit = async () => {
    const retryPending = hasPendingSubmission && canRetrySubmission;
    const scope = activeSubmissionScope.current;
    if (!scope || submissionLock.current || formalWriteBlocked || (readOnly && !retryPending) || revealErrors()) return;
    submissionLock.current = scope;
    setShowIncompleteDialog(false);
    setSubmitting(true);
    setSubmitError(null);
    setCompletionNotice(null);
    const current = () => scope === activeSubmissionScope.current && isDraftOperator(draftUserId);
    let sentRows: QuarterlyBatch['p_regular_rows'] = [];
    try {
      if (!currentUser?.id || currentUser.id !== draftUserId) throw new Error('当前登录身份已变化，请重新打开任务。');
      if (!attemptState.attempt) throw new Error(attemptState.error ?? '提交恢复不可用');
      const batch = retryPending ? null : await prepareSubmission();
      if (!current()) return;
      // Verify before persisting a new request. A lost receipt must keep its
      // original idempotency key and frozen payload.
      if (batch && !await verifyMasterAreas(batch.p_regular_rows)) return;
      const revision = !retryPending && protectedDraft.cloud.identity
        ? await protectedDraft.prepare({ payload: draftStore.getSnapshot().payload }) : null;
      if (!current()) return;
      let submitted = batch ?? attemptState.attempt.getPendingBatch();
      let auditRequestId: string | undefined;
      const { receipt, reused } = await attemptState.attempt.submitWithOutcome(batch, async (pendingBatch, requestId) => {
        if (!current()) throw new Error('当前登录身份已变化，请重新打开任务。');
        auditRequestId = requestId;
        // A second window may have left a different request pending.
        submitted = pendingBatch;
        sentRows = pendingBatch.p_regular_rows;
        const { data, error } = await supabase.rpc('submit_quarterly_batch_v2', { ...pendingBatch, p_request_id: requestId });
        if (error) throw error;
        return (Array.isArray(data) ? data[0] : data) as SubmissionReceipt;
      }, revision);
      // The old account keeps its durable receipt, including across a logout.
      // Never publish it, archive work or attribute an action to a new account.
      if (!current()) return;
      if (submitted) {
        const regularCleared = draftStore.acknowledgeMasterEdits('regular', submitted.p_regular_rows);
        const futureCleared = draftStore.acknowledgeMasterEdits('future', submitted.p_future_rows);
        if (regularCleared || futureCleared) {
          // Both sets of markers are cleared before a single revision-checked save.
          // Keep the receipt independent of network latency and retry unsynced edits on reconnect.
          if (!queuedDraftSaves.current.has(draftStore)) queuedDraftSaves.current.set(draftStore, 'save');
          void manualSave();
        }
      }
      // The durable attempt owns a frozen copy, never the caller's reference.
      // Another window can leave a different batch pending under this scope.
      const binding = attemptState.attempt.confirmedDraft();
      const confirmed = revision ?? protectedDraft.cloud.snapshot?.().cloud;
      const matched = batch && submitted && JSON.stringify(submitted) === JSON.stringify(batch);
      const exactRetry = binding && confirmed && binding.id === confirmed.id && binding.version === confirmed.version;
      if (confirmed && (revision && matched || retryPending && exactRetry) &&
          !protectedDraft.cloud.snapshot?.().pending && !confirmed.conflict_count && confirmed.status === 'active') {
        setAcknowledged(draftStore.getSnapshot().payload);
        await protectedDraft.complete(confirmed);
        if (!current()) return;
      }
      if (batch && !matched) {
        setSubmitError('已核实此前的提交。本次修改仍保留，请核对后提交。');
        setFormalRefresh(value => value + 1);
        return;
      }
      const total = receipt.regular_count + receipt.future_count;
      logAction(currentUser.email, 'SUBMIT_QUARTERLY_DATA', {
        count: total,
        regular: receipt.regular_count,
        future: receipt.future_count,
        tab: currentTab,
        year: submitYear,
        quarter: submitQuarter,
        record_count: total,
        reused_receipt: reused,
        request_id: auditRequestId,
        target_name: `${submitYear} Q${submitQuarter} · ${currentTab} 季度填报`,
      });
      setCompletionNotice({
        total,
        regular: receipt.regular_count,
        future: receipt.future_count,
        year: submitYear,
        quarter: submitQuarter,
        reused,
        submittedAt: receipt.submitted_at,
      });
      if (!reused) setFormalRefresh((value) => value + 1);
    } catch (error) {
      if (!current()) return;
      if ((error as {message?:string})?.message === 'submission_request_payload_mismatch') {
        setSubmitError('原提交与本机记录不一致。已保留草稿，请先核对提交记录，再决定是否重新提交。');
        setFormalRefresh(value => value + 1);
        return;
      }
      if (isMasterAreaChanged(error)) {
        try {
          if (await verifyMasterAreas(sentRows) && current()) {
            setSubmitError('提交时主档面积发生变化，草稿已保留。请核对当前面积和空置率后重新提交。');
          }
        } catch {
          if (current()) setSubmitError('主档面积已变化，暂时无法读取最新面积。草稿已保留，请重试复核。');
        }
        return;
      }
      if ((error as {message?:string})?.message === 'quarterly_override_conflict') {
        setFormalRefresh(value=>value+1);
        setSubmitError('管理员已更新本楼数据，请核对新版后重新提交。');
        return;
      }
      const message = error instanceof Error ? error.message : String((error as { message?: string })?.message ?? '未知错误');
      setSubmitError(attemptState.attempt?.hasPending() ? `提交未确认：${message}。草稿已保留；重试会核验原请求，避免重复写入。` : `提交未完成：${message}。草稿已保留，请修正后重新提交。`);
    } finally {
      if (submissionLock.current === scope) {
        submissionLock.current = null;
        setSubmitting(false);
      }
    }
  };

  const submitData = async () => {
    if (readOnly || formalWriteBlocked || submissionLock.current) return;
    // The old denominator can prevent even building the payload. Check
    // only these stock rows before treating an upper bound as final.
    if (!hasPendingSubmission && validationErrors.length && validationErrors.every(issue => issue.areaLimit)) {
      const scope = activeSubmissionScope.current;
      if (!scope) return;
      submissionLock.current = scope;
      setSubmitting(true);
      setSubmitError(null);
      setCompletionNotice(null);
      try {
        const rows = validationErrors.map(({ index }) => ({ building_id: filteredBuildings[index].id }));
        setValidationScope(mobileScope);
        if (await verifyMasterAreas(rows, true)) revealErrors();
      } catch {
        if (scope === activeSubmissionScope.current && isDraftOperator(draftUserId))
          setSubmitError('无法核实最新主档面积，请检查网络后重试。草稿已保留。');
      } finally {
        if (submissionLock.current === scope) {
          submissionLock.current = null;
          setSubmitting(false);
        }
      }
      return;
    }
    if (revealErrors()) return;
    setValidationScope('');
    if (incompleteBuildings.length > 0 && !hasPendingSubmission) { setShowIncompleteDialog(true); return; }
    await executeSubmit();
  };

  const restoreLegacyDraft = () => {
    const original = draftStore.getSnapshot().historical;
    if (readOnly || !original || !historicalProjects.length || !window.confirm(`原草稿标记为 ${original.year} Q${original.quarter}，其来源仍待核实。载入后请逐项核对；不会自动提交，已有本地内容将另存恢复版本。继续？`)) return;
    if (!draftStore.replaceFromFormal(historicalPayload)) setSubmitError('恢复版本无法保存；请先导出当前草稿。');
    else rememberReferenceChoice('restored');
  };

  const restoreFormalRows = () => {
    if (readOnly || draftSnapshot.conflict || draftSnapshot.remoteMissing || !draftSnapshot.loaded) return;
    if (!window.confirm('将本分类正式提交记录载入编辑区。已有本地内容会另存恢复版本；请核对后再保存。继续？')) return;
    const payload: DraftPayload = { regular: { ...draftData }, future: { ...futureSupplyDrafts } };
    for (const building of filteredBuildings) {
      const row = categoryFormalRows.find((item) => building._isFutureSupply ? item.future_supply_id === building.id : item.building_id === building.id);
      if (!row) continue;
      const draft = formalDraft(row);
      payload[building._isFutureSupply ? 'future' : 'regular'][building.id] = draft;
    }
    if (!draftStore.replaceFromFormal(payload)) setSubmitError('本机恢复版本无法保存。请先导出草稿，再尝试载入正式记录。');
  };

  if (buildingsError) {
    const info = handleDataFetchError(buildingsError);
    return (
      <QuarterlyStateShell>
        <ErrorState
          title="楼宇数据加载失败"
          description={info.message}
          action={(
            <div className="flex flex-wrap justify-center gap-2">
              {info.retryable ? <Button onClick={() => mutate()}>{info.userAction}</Button> : null}
              <Link href="/" className="inline-flex h-[var(--cd-control-height-md)] items-center rounded-[var(--cd-radius-md)] border border-[var(--cd-color-border)] bg-[var(--cd-color-surface)] px-3.5 text-[var(--cd-font-size-md)] font-medium text-[var(--cd-color-text-primary)] transition-colors hover:bg-[var(--cd-color-surface-alt)]">主页</Link>
            </div>
          )}
        />
      </QuarterlyStateShell>
    );
  }

  if (assignmentsError) {
    return (
      <QuarterlyStateShell>
        <ErrorState
          title={loginExpired ? '请重新登录后继续填报' : '填报任务加载失败'}
          description={assignmentsError}
          action={(
            <div className="flex flex-wrap justify-center gap-2">
              {loginExpired
                ? <Button onClick={() => router.replace(quarterlyLoginPath)}>重新登录</Button>
                : <Button onClick={() => { setAssignedBuildingIds(null); setAssignmentsRetryKey((value) => value + 1); }}>重新加载</Button>}
              <Link href="/" className="inline-flex h-[var(--cd-control-height-md)] items-center rounded-[var(--cd-radius-md)] border border-[var(--cd-color-border)] bg-[var(--cd-color-surface)] px-3.5 text-[var(--cd-font-size-md)] font-medium text-[var(--cd-color-text-primary)] transition-colors hover:bg-[var(--cd-color-surface-alt)]">主页</Link>
            </div>
          )}
        />
      </QuarterlyStateShell>
    );
  }

  if (!periodReady || !scopeReady || protectedBuildings === undefined || assignedBuildingIds === null) {
    return <QuarterlyStateShell><LoadingState rows={0} label="正在加载季度填报任务" /></QuarterlyStateShell>;
  }

  if (userRole==='admin' && !isPreview && !isImpersonating && !permissions.active && (noTasks || searchParams.get('mode')==='all'))
    return <QuarterlyStateShell><LoadingState rows={0} label="正在核对管理员权限"/></QuarterlyStateShell>;
  if (periodMismatch) return <QuarterlyStateShell>
    <div role="alert" className="mx-auto max-w-xl space-y-3 border-l-4 border-amber-600 bg-amber-50 p-5 text-amber-950">
      <h2 className="text-lg font-semibold">季度不一致，已停止直改</h2>
      <p>{sourcePeriod ? `来源季度为 ${sourcePeriod.year} Q${sourcePeriod.quarter}` : '链接缺少有效来源季度'}，当前开放季度为 {submitYear} Q{submitQuarter}。</p>
      <a className="inline-block py-2 font-medium text-[#003e7e] underline" href={editReturnPath(searchParams)}>返回填报管理</a>
    </div>
  </QuarterlyStateShell>;
  if (allMode) return <AdminQuarterlyEditor key={JSON.stringify([draftUserId, submitYear, submitQuarter, searchParams.get('buildingId')])} year={submitYear} quarter={submitQuarter}
    actorId={draftUserId} target={searchParams.get('buildingId')} returnTo={editReturnPath(searchParams)} lag={periodLag.isLagging}/>;
  const refreshAfterImport = () => {
    setFormalRefresh(value => value + 1);
    void mutate();
  };
  if (admin && noTasks) {
    return (
      <div className="flex min-h-dvh flex-col bg-[#f4f6f9]">
        <header className="shrink-0 bg-white shadow-[0_1px_0_rgba(15,23,42,0.06)]">
          <AppHeader
            title={<span className="flex flex-wrap items-center gap-2"><span>季度数据填报</span><Badge tone="brand">{submitYear} Q{submitQuarter}</Badge></span>}
            homeHref="/"
          />
          <AdminScope year={submitYear} quarter={submitQuarter} actorId={draftUserId} onImported={refreshAfterImport} />
        </header>
        <main className="flex flex-1 items-center justify-center p-4">
          <div className="w-full max-w-lg">
            <EmptyState
              title="当前没有指派给您的楼宇"
              description="您名下暂未分配本季度需要亲自填报的项目。可点击下方切换至「全部楼宇」核对或代改他人数据，也可直接导出本季总表。"
              action={(
                <div className="flex flex-wrap justify-center gap-2">
                  <a
                    href="/update?mode=all"
                    className="inline-flex h-[var(--cd-control-height-md)] items-center rounded-[var(--cd-radius-md)] bg-[#003e7e] px-4 text-sm font-medium text-white transition-colors hover:bg-[#003266]"
                  >
                    查看全部楼宇 →
                  </a>
                  <a
                    href="/admin?section=submissions"
                    className="inline-flex h-[var(--cd-control-height-md)] items-center rounded-[var(--cd-radius-md)] border border-[var(--cd-color-border)] bg-white px-4 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50"
                  >
                    进入填报管理
                  </a>
                </div>
              )}
            />
          </div>
        </main>
      </div>
    );
  }
  if (noTasks) {
    return (
      <QuarterlyStateShell>
        <EmptyState title="暂无填报任务" description={isPreview ? `${previewUserName} 当前没有分配到本季度的填报任务。` : '目前没有分配给您的填报任务，请联系管理员。'} />
      </QuarterlyStateShell>
    );
  }

  function mobileDetails(building: QuarterlyProject) {
    const draft = rowState(building);
    const issues = rowIssuesFor(building);
    const reference = building._referenceData;
    return {
      building, draft, issues, reference,
      name: building._isFutureSupply ? building.name : getVal(building, ['写字楼名称', 'name']) || '-',
      presentation: quarterlyPresentation(draft, totalAreaFor(building), reference, building._isFutureSupply === true),
      issueFor: (field: string) => issues.find(issue => issue.field === field && issue.severity === 'error')
        ?? issues.find(issue => issue.field === field),
      missing: issues.filter(issue => issue.severity === 'warning').length,
      hasError: issues.some(issue => issue.severity === 'error'),
    };
  }
  const mobile = mobileBuilding ? mobileDetails(mobileBuilding) : null;
  const updateMobileField = (field: string, value: string) => {
    if (!mobileBuilding) return;
    if (mobileBuilding._isFutureSupply) updateFutureField(mobileBuilding.id, mobileBuilding._assignmentId, field, value);
    else updateRegularField(mobileBuilding, field, value);
  };

  return (
    <div className="relative flex h-dvh min-h-0 flex-col overflow-hidden bg-[#f3f5f7] text-zinc-900">
      <header className="shrink-0 border-b border-zinc-200 bg-white">
        <AppHeader
          className="max-sm:gap-1 max-sm:px-3"
          title={<span className="flex flex-wrap items-center gap-x-2 gap-y-0">
            <span className="whitespace-nowrap"><span className="sm:hidden">季度填报</span><span className="hidden sm:inline">季度数据填报</span></span>
            {periodLag.isLagging ? (
              <button type="button" aria-haspopup="dialog" onClick={() => setShowPeriodLag(true)} className="inline-flex min-h-8 shrink-0 items-center rounded-md bg-amber-50 px-2 text-[13px] font-semibold text-amber-900 hover:bg-amber-100">
                {submitYear} Q{submitQuarter} · 待切换
              </button>
            ) : <Badge tone="brand">{submitYear} Q{submitQuarter}</Badge>}
          </span>}
          status={<span className="text-[13px] text-[var(--cd-color-text-secondary)]">{isPreview ? `${userRole === 'admin' || isImpersonating ? '管理员预览' : '只读预览'} · ${previewUserName}` : `${matchName} · ${TAB_LABELS[currentTab]}`}</span>}
          homeHref="/"
          actions={(!protectedDraft.cloud.identity || saveState === 'error' || submitting) && saveState !== 'idle' && <SaveStatus state={saveState} onRetry={() => { if (draftSnapshot.quarantined) void draftStore.load(); else void manualSave(); }} />}
        />
        <FormDraftPanel draft={protectedDraft} allowDialog={!readOnly && draftSnapshot.loaded && !draftSnapshot.conflict && !draftSnapshot.remoteMissing} />
        {admin && <AdminScope year={submitYear} quarter={submitQuarter} actorId={draftUserId} onImported={refreshAfterImport} />}
        {isPreview && <div className="border-t border-amber-200 bg-amber-50 px-4 py-1.5 text-[13px] text-amber-700">{userRole === 'admin' || isImpersonating ? '管理员预览模式' : '只读预览'}：正在查看 {previewUserName} 的分配与草稿，不允许写入。</div>}
      </header>
      <Dialog open={periodLag.isLagging && showPeriodLag} onOpenChange={setShowPeriodLag} title="填报季度待切换"
        footer={<>{admin && <Link href="/admin?section=submissions">进入填报管理 →</Link>}<Button onClick={() => setShowPeriodLag(false)}>知道了</Button></>}>
        <p className="text-sm leading-relaxed text-zinc-700">当前已进入 {periodLag.calendarYear} Q{periodLag.calendarQuarter} 填报窗口，系统仍在 {submitYear} Q{submitQuarter}。请联系管理员切换后再填报。</p>
      </Dialog>

      <Dialog open={showOverrideDialog} onOpenChange={() => {}} dismissible={false} size="lg"
        title={staleOverrides.length > 1 ? `管理员已更新 ${staleOverrides.length} 栋楼的数据` : '管理员已更新本楼数据，是否同步新版'}
        footer={canExportRecovery ? <Button variant="ghost" onClick={exportRecovery}>导出草稿备份</Button> : undefined}>
        <div ref={overrideActions}>
        {staleOverrides.map(change => <section key={`${change.kind}:${change.id}`} aria-label={change.name}
          className="space-y-2 border-b border-slate-200 py-4 text-sm first:pt-0 last:border-b-0">
          <h3 className="break-words text-base font-semibold text-slate-900">{change.name} · {TAB_LABELS[change.tab]}</h3>
          <p className="break-words text-slate-700">{[change.row.actual_operator_name, formatShanghaiDateTime(change.row.created_at)].filter(Boolean).join(' · ')}</p>
          <p className="font-medium text-slate-700">{change.diffs.length ? '原草稿 → 管理员新版' : '填报字段一致，请确认已核对本次修改。'}</p>
          {change.diffs.map(({ field, label }) => <p key={field} className="break-words">{label}　{String(change.before[field] ?? '') || '—'} → {String(change.after[field] ?? '') || '—'}</p>)}
          <div className="flex flex-wrap gap-2 pt-1">
            <Button variant="secondary" onClick={() => resolveOverride(change, false)}>保留草稿核对</Button>
            <Button onClick={() => resolveOverride(change, true)}>同步管理员新版</Button>
          </div>
        </section>)}
        </div>
        {submitError && <p role="alert">{submitError}</p>}
      </Dialog>
      {!readOnly && batch?.scope === mobileScope && <QuarterlyBatchEditor
        form={formDraft('quarterPaste', submitYear, 'Q' + submitQuarter, currentTab)}
        initial={batch} rows={visibleBuildings.map(building => ({ name: projectLabel(building), values: BATCH_COLUMNS.map(({ field }) => String(rowState(building)[field] ?? '')) }))}
        onClose={() => setBatch(null)} onApply={applyBatch} />}
      {note && notedBuilding && <Dialog open onOpenChange={open => { if (!open) setNote(null); }} title="单元格备注"
        description={readOnly ? '当前为只读模式。' : '备注随季度草稿保存，并在正式提交时一同记录。'}
        footer={<Button onClick={() => setNote(null)}>完成</Button>}>
        <div className="grid gap-3 text-sm">
          <label>项目<select className="mt-1 block min-h-11 w-full rounded-md border px-2" value={note.project} onChange={event => setNote({ ...note, project: event.target.value })}>
            {visibleBuildings.map((building) => <option key={projectKey(building)} value={projectKey(building)}>{projectLabel(building)}</option>)}
          </select></label>
          <label>字段<select className="mt-1 block min-h-11 w-full rounded-md border px-2" value={note.field} onChange={event => setNote({ ...note, field: event.target.value })}>
            {BATCH_COLUMNS.slice(0, -1).map(({ label, field }) => <option key={field} value={field}>{label}</option>)}
          </select></label>
          <label>备注内容<textarea rows={4} className="mt-1 block w-full rounded-md border p-2" readOnly={readOnly}
            value={String(rowState(notedBuilding)[cellNoteKey(note.field)] ?? '')} onChange={event => {
              if (readOnly) return;
              if (notedBuilding._isFutureSupply) updateFutureField(notedBuilding.id, notedBuilding._assignmentId, cellNoteKey(note.field), event.target.value);
              else updateRegularField(notedBuilding, cellNoteKey(note.field), event.target.value);
            }} /></label>
        </div>
      </Dialog>}

      <div className="flex shrink-0 flex-wrap items-center gap-x-2 gap-y-1 border-b border-zinc-200 bg-white px-3 py-1.5 sm:px-5">
        <div className="flex items-center gap-1">
          {DRAFT_TABS.map((tab) => (
            <button
              key={tab}
              type="button"
              onClick={() => { void switchTab(tab); }}
              disabled={submitting}
              aria-pressed={currentTab === tab}
              className={`min-h-9 whitespace-nowrap rounded-md px-2.5 text-[13px] font-semibold transition sm:px-3 ${currentTab === tab ? 'bg-slate-100 text-[#003e7e]' : 'text-zinc-600 hover:bg-zinc-50'}`}
            >
              {TAB_LABELS[tab]}
            </button>
          ))}
        </div>
        {markets.length > 0 && <details key={mobileScope} aria-label="按子市场筛选" className="relative shrink-0"
          onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false; }}
          onKeyDown={event => {
            if (event.key === 'Escape') {
              event.currentTarget.open = false;
              event.currentTarget.querySelector('summary')?.focus();
            }
          }}>
          <summary className="flex min-h-9 max-w-44 cursor-pointer list-none items-center gap-2 rounded-md border border-slate-300 bg-white px-2 text-[13px] text-slate-700">
            <span className="truncate">{selectedMarket || '全部子市场'}</span><ChevronDown size={14} aria-hidden="true" />
          </summary>
          <div className="absolute left-0 top-full z-30 mt-1 max-h-[45dvh] w-44 overflow-y-auto rounded-md border border-slate-200 bg-white p-1 shadow-md">
            {['', ...markets].map(name => <button key={name} type="button" aria-pressed={name === selectedMarket}
              className="block min-h-11 w-full rounded px-2 text-left text-sm hover:bg-slate-50 aria-pressed:bg-slate-100 aria-pressed:text-[#003e7e]"
              onClick={event => {
                setMarketSelection(name ? { scope: mobileScope, name } : null);
                const menu = event.currentTarget.closest('details');
                if (menu) { menu.open = false; menu.querySelector('summary')?.focus(); }
              }}>{name || '全部子市场'}</button>)}
          </div>
        </details>}
        {selectedMarket && <span className="text-xs text-slate-600">显示 {visibleBuildings.length} 栋 · 提交范围为本等级全部项目</span>}
        <div className="ml-auto flex shrink-0 items-center gap-1">
          {exceptionCount > 0 && <span className="mr-2 hidden whitespace-nowrap text-[13px] tabular-nums text-zinc-600 md:inline">待检查 {exceptionCount}</span>}
          {canCompareHistory && (
            <>
              <button
                type="button"
                aria-expanded={expandedThreeQuarters}
                onClick={() => {
                  if (desktopScrollRef.current) desktopScrollRef.current.scrollLeft = 0;
                  setShowThreeQuarters((value) => !value);
                }}
                className={`inline-flex min-h-9 shrink-0 items-center gap-1 rounded px-2 text-[13px] font-medium transition ${
                  expandedThreeQuarters
                    ? 'bg-[#eef5fc] text-[#003e7e]'
                    : 'text-zinc-700 hover:bg-zinc-50'
                }`}
              >
                {expandedThreeQuarters ? <ChevronDown size={14} aria-hidden="true" /> : <ChevronRight size={14} aria-hidden="true" />}
                前三季度对比
              </button>
              {expandedThreeQuarters && (
                <button
                  type="button"
                  onClick={() => {
                    if (desktopScrollRef.current) desktopScrollRef.current.scrollLeft = desktopScrollRef.current.scrollWidth;
                  }}
                  className="hidden min-h-9 shrink-0 items-center rounded px-2 text-[13px] font-medium text-[#003e7e] hover:bg-zinc-50 md:inline-flex"
                >
                  定位本季填报列
                </button>
              )}
            </>
          )}
          {visibleBuildings.length > 0 && (!readOnly || visibleBuildings.some(building => BATCH_COLUMNS.some(({ field }) => rowState(building)[cellNoteKey(field)]))) && <details className="relative shrink-0"
            onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false; }}
            onKeyDown={event => { if (event.key === 'Escape' && event.currentTarget.open) { event.currentTarget.open = false; event.currentTarget.querySelector('summary')?.focus(); } }}>
            <summary className="min-h-9 cursor-pointer rounded px-1.5 py-2 text-[13px] font-medium text-zinc-700 sm:px-2">填写工具</summary>
            <div onClick={event => { if ((event.target as Element).closest('button')) event.currentTarget.closest('details')?.removeAttribute('open'); }} className="absolute right-0 top-full z-30 flex w-max max-w-[80vw] flex-col items-stretch rounded-md border border-zinc-200 bg-white p-1.5 shadow-md">
              {!readOnly && <Button type="button" variant="ghost" onClick={() => setBatch({ scope: mobileScope, row: mobileIndex, column: 0, text: '', projectKeys: visibleBuildings.map(projectKey) })}>批量填写 / 复制</Button>}
              <Button type="button" variant="ghost" onClick={() => setNote({ scope: mobileScope, project: mobileKey, field: 'qQuote' })}>单元格备注</Button>
            </div>
          </details>}
          {!readOnly && (
            <PreviousQuarterButton
              key={mobileScope}
              active={{ year: submitYear, quarter: submitQuarter }}
              grade={currentTab}
              account={draftUserId}
              onSubmitted={() => setMetricsRefreshKey((value) => value + 1)}
            />
          )}
          <button type="button" className="inline-flex min-h-9 shrink-0 items-center gap-1 rounded px-1.5 text-[13px] text-zinc-600 hover:bg-zinc-50 focus-visible:outline-2 focus-visible:outline-[#003e7e] sm:px-2" onClick={() => setShowRecovery(true)} aria-haspopup="dialog">
            <History size={14} aria-hidden="true" className="hidden sm:block" />历史记录
          </button>
        </div>
      </div>

      {(!readOnly && pasteUndo?.scope === mobileScope || batchStatus?.scope === mobileScope) && <div className="flex shrink-0 flex-wrap items-center gap-2 bg-slate-50 px-3">
        {!readOnly && pasteUndo?.scope === mobileScope && <Button type="button" variant="ghost" onClick={undoPaste}>撤销本次粘贴</Button>}
        {batchStatus?.scope === mobileScope && <span className="text-sm" role="status">{batchStatus.text}</span>}
      </div>}
      {referenceStatus !== 'ready' && <p role="status" className="shrink-0 border-b border-zinc-200 bg-white px-3 py-2 text-[13px] text-zinc-600 sm:px-5">
        {referencePending ? '正在读取历史参考，暂时只读。' : '历史参考暂不可用，按已有楼宇资料显示。'}
      </p>}
      {overrideScanPending && !showOverrideDialog && <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-zinc-200 bg-white px-3 py-2 text-sm text-slate-700 sm:px-5">
        <p role="status">正在核对管理员修改…</p>
      </div>}
      {formalError && !isPreview && !isImpersonating && canWriteBusinessData(userRole) && <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-zinc-200 bg-white px-3 py-2 text-sm text-amber-900 sm:px-5">
        <p role="alert">本季度提交记录暂不可用，核对管理员修改后可保存或提交。</p>
        <Button variant="secondary" onClick={() => setFormalRefresh(value => value + 1)}>重试读取提交记录</Button>
      </div>}
      {otherPendingDrafts.length > 0 && !isPreview && !isImpersonating && canWriteBusinessData(userRole) && <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-zinc-200 bg-white px-3 py-2 text-sm text-amber-900 sm:px-5">
        <p role="status">{otherPendingDrafts.map(tab => TAB_LABELS[tab]).join('、')}草稿待同步。</p>
        {otherDraftSaveErrors.map(tab => <Button variant="secondary" key={tab} onClick={() => { void switchTab(tab); }}>查看{TAB_LABELS[tab]}草稿</Button>)}
      </div>}

      {(draftSnapshot.error || (draftSnapshot.localError && !isPreview && !isImpersonating) || attemptState.error || hasPendingSubmission) && <section className="shrink-0 border-b border-zinc-200 bg-white px-3 py-2 text-[13px]" aria-label="填报提示">
        {draftSnapshot.error && <div role="alert" className="mt-1 text-rose-700">{draftSnapshot.error}</div>}
        {!draftSnapshot.loaded && draftSnapshot.error && !draftSnapshot.quarantined && <Button variant="secondary"
          onClick={() => { void draftStore.load(); }}>重试读取草稿</Button>}
        {draftSnapshot.localError && !isPreview && !isImpersonating && <div role="alert" className="mt-1 text-rose-700">{draftSnapshot.localError}</div>}
        {attemptState.error && <div role="alert" className="mt-1 text-rose-700">{attemptState.error}</div>}
        {hasPendingSubmission && <div className="mt-1 flex flex-wrap items-center gap-2 text-amber-800">
          <span role="alert">有一笔提交尚未确认。核验会沿用原提交的面积和内容。</span>
          {canRetrySubmission && <button type="button" className="min-h-8 rounded border border-amber-300 px-2 font-semibold disabled:opacity-50" disabled={submitting} onClick={() => { void executeSubmit(); }}>核验原提交</button>}
        </div>}
      </section>}

      <Dialog open={showRecovery} onOpenChange={setShowRecovery} title="历史记录" size="xl" footer={<>{canExportRecovery && <Button variant="secondary" onClick={exportRecovery}>导出备份</Button>}<Button onClick={() => setShowRecovery(false)}>返回填写</Button></>}>
        <section className="text-[13px]" aria-label="季度记录与恢复">
        {submitError && <p role="alert" className="mb-2 text-rose-700">{submitError}</p>}
        {legacyReference && !referenceChoice && <div className="mt-2 rounded border border-zinc-200 bg-zinc-50 p-2 text-zinc-700" role="status" aria-label="原草稿参考提示">
          <strong>历史草稿</strong> · {historicalProjects.length} 个项目
          <p className="mt-1">恢复前请核对季度。</p>
          <div className="mt-1 text-[13px]">{historicalProjects.slice(0, 3).map(({ building, row }) => <div key={projectKey(building)}>{projectLabel(building)}：报价 {row.qQuote ?? '未填'}，表面租金 {row.qFace ?? '未填'}，空置面积 {row.qVacArea ?? '未填'}</div>)}</div>
          <div className="mt-2 flex flex-wrap items-center gap-3">{!readOnly && <button type="button" className="min-h-9 rounded border border-zinc-300 bg-white px-3 py-1 font-semibold" disabled={!historicalProjects.length} onClick={restoreLegacyDraft}>载入草稿</button>}<button type="button" className="min-h-9 px-2 text-zinc-500" disabled={!referenceDisplayKey || submitting} onClick={() => rememberReferenceChoice('ignored')}>{canRememberReferenceChoice ? '暂不恢复' : '收起提示'}</button></div>
        </div>}
        <div className="mt-2">
          {referenceChoice && referenceDisplayKey && referenceChoiceStorageFailed[referenceDisplayKey] && <p role="status" className="mb-2 text-amber-800">仅在本页收起，浏览器未能记住选择</p>}
          <p className="mb-2">{submitYear} Q{submitQuarter} · {TAB_LABELS[currentTab]}</p>{provenanceError && <p role="alert" className="mb-2 text-amber-800">{provenanceError}</p>}
          {formalLoading && <p role="status" className="mb-2 text-zinc-500">正在加载记录…</p>}
          {formalError && <div role="alert" className="mb-2 text-rose-700">{formalError} <button type="button" className="underline" onClick={() => setFormalRefresh((value) => value + 1)}>重试</button></div>}
          {!readOnly && <button type="button" className="mb-2 min-h-9 rounded border px-3 py-1" disabled={!draftSnapshot.loaded || Boolean(draftSnapshot.conflict || draftSnapshot.remoteMissing) || !categoryFormalRows.length} onClick={restoreFormalRows}>载入已提交数据</button>}
          <div className="md:overflow-x-auto">
            <table className="block w-full text-left text-[13px] md:table md:min-w-[700px]">
              <caption className="block text-left font-semibold md:table-caption">本季度提交记录{!formalLoading && !formalError && ` · ${categoryFormalRows.length} 个项目`}</caption>
              <thead className="hidden md:table-header-group"><tr>{['项目', ...historyColumns.map(([, label]) => label), '来源'].map(label => <th key={label} className="p-1">{label}</th>)}</tr></thead>
              <tbody className="block md:table-row-group">{categoryFormalRows.map(row => (
                <tr key={formalKey(row)} className="grid grid-cols-2 gap-x-3 border-b py-2 md:table-row">
                  <td className="col-span-2 p-1 font-semibold">{projectLabel(categoryProjects.get(formalKey(row)))}</td>
                  {historyColumns.map(([field, label]) => (
                    <td key={field} className={`break-words p-1 ${field === 'notes' || field === 'created_at' ? 'col-span-2' : ''}`}>
                      <span className="mr-2 text-slate-500 md:hidden">{label}</span>{row[field] ?? '未填'}
                    </td>
                  ))}
                  <td className="col-span-2 p-1"><span className="mr-2 text-slate-500 md:hidden">来源</span>{formalProvenance[`${row.building_id ? 'regular' : 'future'}:${row.id}`] === 'user_confirmed_submission' ? '顾问提交' : '—'}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
          {draftSnapshot.quarantined && <details open className="mt-3"><summary>草稿无法读取</summary><pre className="whitespace-pre-wrap text-[13px]">{JSON.stringify(draftSnapshot.quarantined.raw, null, 2)}</pre></details>}
          {draftSnapshot.historical && <details className="mt-3"><summary>原有草稿 {draftSnapshot.historical.year} Q{draftSnapshot.historical.quarter}（季度待核对）</summary><p className="my-1 break-words text-zinc-500">保存于 <time dateTime={draftSnapshot.historical.updatedAt}>{new Date(draftSnapshot.historical.updatedAt).toLocaleString('zh-CN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Shanghai' })}</time></p>{referenceChoice && !readOnly && <button type="button" className="my-1 min-h-9 rounded border px-3 py-1" disabled={!historicalProjects.length} onClick={restoreLegacyDraft}>载入草稿</button>}{referenceChoice && canRememberReferenceChoice && <button type="button" className="ml-3 min-h-9 px-2 text-zinc-500" disabled={submitting || Boolean(draftSnapshot.quarantined)} onClick={() => rememberReferenceChoice('ignored')}>暂不恢复</button>}<pre className="whitespace-pre-wrap break-all text-[13px]">{JSON.stringify(packDraft(historicalPayload), null, 2)}</pre></details>}
          {!readOnly && <button type="button" className="mt-2 underline" disabled={draftSnapshot.dirty || draftSnapshot.saving || Boolean(draftSnapshot.conflict || draftSnapshot.remoteMissing)} onClick={() => {
            if (window.confirm('清除此分类已保存的本机备份？') && !draftStore.clearAcknowledgedLocalCopy())
              setSubmitError('本机备份已变化或无法确认，未执行清除。');
          }}>清除此分类的本机备份</button>}
          {!readOnly && <button type="button" className="ml-3 mt-2 underline" onClick={() => {
            if (accountHasPendingWork(draftUserId)) { setSubmitError('仍有未同步修改或未确认提交，请先核对，不能清除恢复副本。'); return; }
            try {
              const inspection = inspectAccountRecovery(window.localStorage, draftUserId);
              if (inspection.status === 'invalid') { setSubmitError('无法确认本机恢复副本状态，未执行清除。请先导出并检查异常副本。'); return; }
              if (inspection.status === 'pending') { setSubmitError('有其他季度/分类的未同步修改或未确认提交，请先导出并处理，不能清除。'); return; }
              const keys = inspection.keys;
              if (!window.confirm('清除此账号的全部本机备份？清除后无法恢复，建议先导出。')) return;
              // A different window can create a pending request while confirmation is open.
              const confirmed = inspectAccountRecovery(window.localStorage, draftUserId);
              if (confirmed.status !== 'safe') { setSubmitError('本机恢复副本状态已变化，未执行清除；请重新检查并导出。'); return; }
              keys.filter((key) => confirmed.keys.includes(key)).forEach((key) => window.localStorage.removeItem(key));
            } catch { setSubmitError('无法确认本机恢复副本状态，未执行清除。'); }
          }}>清除此账号的全部本机备份</button>}
        </div>
        </section>
      </Dialog>

      <main className="min-h-0 flex-1 overflow-hidden p-2 sm:p-3">
        <div className="flex h-full min-h-0 flex-col overflow-hidden rounded-md border border-zinc-200 bg-slate-50">
          {validationScope === mobileScope && validationErrors.length > 0 && <div role="alert" className="max-h-[25dvh] shrink-0 overflow-auto border-b border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800">
            <p>提交前请修正 {validationErrors.length} 处错误</p>
            <ul>{validationErrors.map(({ index, name, field, reason }) => <li key={`${index}:${field}`}>
              <button type="button" className="min-h-11 text-left underline" onClick={() => focusIssue(index, field)}>
                {name} → {QUARTERLY_ENTRY_COLUMNS.find(column => column.field === field)?.label} → {reason}
              </button>
            </li>)}</ul>
          </div>}
          {showFormalRestoreBanner && (
            <div role="status" aria-label="本季度已提交数据提示" className="flex shrink-0 flex-wrap items-center justify-between gap-x-3 border-b border-[#003e7e]/15 bg-slate-100 px-3 text-[13px] text-[#003e7e]">
              <span className="inline-flex items-center gap-1.5 py-2 font-medium tabular-nums"><CheckCircle2 size={14} aria-hidden="true" />本季已提交 {submittedCount}/{filteredBuildings.length}</span>
              <button type="button" onClick={readOnly ? () => setShowRecovery(true) : restoreFormalRows} className="min-h-9 font-semibold underline underline-offset-2 hover:text-[#002855]">
                {readOnly ? '查看提交记录' : '载入已提交数据'}
              </button>
            </div>
          )}
          {!showRecovery && submitError && (
            <div className="shrink-0 border-b border-zinc-200 px-3 py-2">
              <div className="flex flex-wrap items-center gap-2">
                <ValidationMessage severity="error">{submitError}</ValidationMessage>
                {!hasPendingSubmission && !readOnly && !formalWriteBlocked && <button onClick={() => { void submitData(); }} className="rounded-md border border-rose-200 bg-white px-2.5 py-1.5 text-[13px] font-semibold text-rose-700">重试提交</button>}
              </div>
            </div>
          )}

          <div ref={desktopScrollRef} className="hidden min-h-0 flex-1 overflow-auto md:block">
            <table onPaste={handleGridPaste} className={`w-full border-collapse text-[13px] ${expandedThreeQuarters ? 'min-w-[3180px]' : 'min-w-[1760px]'}`}>
              <thead className="sticky top-0 z-20 bg-white">
                <tr className="border-b border-zinc-200 text-[13px] text-zinc-500">
                  <th colSpan={5} className="border-r border-zinc-200 bg-zinc-50 px-2 py-1.5 text-left">项目概况</th>
                  {expandedThreeQuarters ? (
                    <ThreeQuarterGroupHeaders periods={comparisonPeriods} />
                  ) : (
                    <th colSpan={7} className="border-r border-zinc-200 bg-slate-50 px-2 py-1.5 text-left text-slate-600">历史参考{sharedReferencePeriod && ` · ${sharedReferencePeriod}`}</th>
                  )}
                  <th colSpan={10} className="bg-slate-100 px-2 py-1.5 text-left text-amber-800">本季度填报</th>
                </tr>
                <tr className="border-b border-zinc-200 bg-white text-zinc-600">
                  {['序号','项目','子市场','业主 / 物业','总面积'].map((label, index) => (
                    <th key={`${label}-${index}`} className={`whitespace-nowrap border-r border-zinc-100 px-2 py-2 font-semibold ${index === 1 ? 'sticky left-0 z-30 bg-white text-left' : index === 0 ? 'text-center' : index === 2 || index === 3 ? 'text-left' : 'text-right'}`}>{label}</th>
                  ))}
                  {expandedThreeQuarters ? (
                    <ThreeQuarterColumnHeaders periods={comparisonPeriods} />
                  ) : (
                    ['报价','物业费','表面租金','免租期','净有效租金','空置面积','空置率'].map((label, index) => (
                      <th key={`hist-${label}-${index}`} className="whitespace-nowrap border-r border-zinc-100 px-2 py-2 text-right font-semibold">{label}</th>
                    ))
                  )}
                  {QUARTERLY_ENTRY_COLUMNS.map((column, index) => (
                    <th key={`curr-${column.key}`} className={`whitespace-nowrap border-r border-zinc-100 bg-slate-50 px-2 py-2 font-semibold ${index === QUARTERLY_ENTRY_COLUMNS.length - 1 ? 'text-left' : 'text-right'}`}>{column.label}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {visibleBuildings.length === 0 ? (
                  <tr><td colSpan={desktopColCount} className="p-10 text-center text-sm text-zinc-400">当前分类没有需要填报的项目。</td></tr>
                ) : visibleBuildings.map((building, index) => {
                  const draft = rowState(building);
                  const totalArea = totalAreaFor(building);
                  const issues = rowIssuesFor(building);
                  const issueFor = (field: string) => issues.find(issue => issue.field === field && issue.severity === 'error')?.message ?? issues.find(issue => issue.field === field)?.message;
                  const isFuture = building._isFutureSupply === true;
                  const referenceNote = isFuture ? null : referenceLabel(building._referenceData);
                  const name = isFuture ? building.name : getVal(building, ['写字楼名称', 'Project Name CN', 'name']) || '-';
                  const submarket = isFuture ? building.submarket || '-' : getVal(building, ['子市场', 'SUBMARKET']) || '-';
                  const presentation = quarterlyPresentation(draft, totalArea, building._referenceData, isFuture);
                  const change = (field: string, value: string) => isFuture ? updateFutureField(building.id, building._assignmentId, field, value) : updateRegularField(building, field, value);
                  const defaultOwner = isFuture ? '' : String(getVal(building, ['业主', 'Landlord']) || '');
                  const defaultPm = isFuture ? '' : String(getVal(building, ['物业', '物业公司', 'Property Management']) || '');

                  return (
                    <tr data-batch-row={index} key={`${isFuture ? 'future' : 'building'}-${building.id}`}
                      ref={projectKey(building) === targetRow ? targetRowRef : undefined}
                      aria-current={projectKey(building) === targetRow || undefined}
                      className={`border-b border-zinc-100 hover:bg-zinc-50/70 ${isFuture ? 'bg-amber-50/40' : ''} aria-current:outline-2 aria-current:-outline-offset-2 aria-current:outline-sky-700`}>
                      <td className="px-2 py-1.5 text-center text-zinc-400">{index + 1}</td>
                      <td className={`sticky left-0 z-10 min-w-44 border-r border-zinc-200 px-2 py-1.5 font-semibold ${isFuture ? 'bg-amber-50 text-amber-800' : 'bg-white text-[#003e7e]'}`}><div className="truncate" title={String(name)}>{String(name)}</div>{referenceNote && <span className="block font-normal text-zinc-600">{referenceNote}</span>}{issues.length > 0 && <span className="mt-0.5 inline-flex items-center gap-1 text-[13px] font-medium text-amber-700"><AlertTriangle size={10} /> 待检查</span>}</td>
                      <td className="px-2 py-1.5 text-zinc-600">{String(submarket)}</td>
                      <td className="min-w-40 px-1 py-1"><div className="grid grid-cols-2 gap-1"><RowField value={draft.qOwner ?? defaultOwner} onChange={(value) => change('qOwner', value)} field="qOwner" readOnly={readOnly} multiline /><RowField value={draft.qPropMan ?? defaultPm} onChange={(value) => change('qPropMan', value)} field="qPropMan" readOnly={readOnly} multiline /></div></td>
                      <td className="px-2 py-1.5 text-right tabular-nums text-zinc-600">{areaLabel(building)}</td>
                      {expandedThreeQuarters ? (
                        <ThreeQuarterCells
                          periods={comparisonPeriods}
                          metricsByPeriod={building._comparisonMetrics}
                          isFuture={isFuture}
                        />
                      ) : (
                        Object.entries(presentation.historical).map(([field, value]) => <td key={field} className="bg-slate-50/70 px-2 py-1.5 text-right tabular-nums text-zinc-500">{value}</td>)
                      )}
                      <td className="bg-slate-50 px-1 py-1"><RowField value={draft.qQuote} onChange={(value) => change('qQuote', value)} field="qQuote" readOnly={readOnly} issue={issueFor('qQuote')} type="number" step="1" onKeyDown={handleGridKeyDown} /></td>
                      <td className="bg-slate-50 px-1 py-1"><RowField value={draft.qProp} onChange={(value) => change('qProp', value)} field="qProp" readOnly={readOnly} issue={issueFor('qProp')} type="number" step="1" onKeyDown={handleGridKeyDown} /></td>
                      <td className="bg-slate-50 px-1 py-1"><RowField value={draft.qFace} onChange={(value) => change('qFace', value)} field="qFace" readOnly={readOnly} issue={issueFor('qFace')} type="number" step="0.01" onKeyDown={handleGridKeyDown} /></td>
                      <td className="bg-slate-50 px-1 py-1"><RowField value={draft.qFree} onChange={(value) => change('qFree', value)} field="qFree" readOnly={readOnly} issue={issueFor('qFree')} type="number" step="0.1" onKeyDown={handleGridKeyDown} /></td>
                      <td className="bg-slate-100 px-2 py-1.5 text-right font-semibold tabular-nums text-amber-800">{presentation.current.net}</td>
                      <td className="bg-slate-100 px-2 py-1.5 text-right tabular-nums">{presentation.current.rentDelta}</td>
                      <td className="bg-slate-50 px-1 py-1"><RowField value={draft.qVacArea} onChange={(value) => change('qVacArea', value)} field="qVacArea" readOnly={readOnly} issue={issueFor('qVacArea')} type="number" step="1" onKeyDown={handleGridKeyDown} /></td>
                      <td className="bg-slate-100 px-2 py-1.5 text-right tabular-nums">{presentation.current.areaDelta}</td>
                      <td className="bg-slate-100 px-2 py-1.5 text-right font-semibold tabular-nums text-[#003e7e]">{presentation.current.vacancy}</td>
                      <td className="min-w-40 bg-slate-50 px-1 py-1"><RowField value={draft.qRemark} onChange={(value) => change('qRemark', value)} field="qRemark" readOnly={readOnly} multiline /></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="flex min-h-0 flex-1 flex-col md:hidden">
            {mobileBuilding && <nav className="shrink-0 border-b border-slate-200 bg-white px-3 pt-2" aria-label="手机项目切换">
              <div className="relative">
                <label htmlFor="mobile-project-picker" className="sr-only">选择项目</label>
                <select id="mobile-project-picker" value={mobileKey} onChange={(event) => {
                  const index = visibleBuildings.findIndex((building) => projectKey(building) === event.target.value);
                  selectMobileProject(index);
                }} className="min-h-11 w-full min-w-0 appearance-none truncate rounded-md border border-slate-200 bg-white py-2 pl-3 pr-9 text-base font-semibold text-[#003e7e] outline-none focus:border-[#003e7e] focus:ring-2 focus:ring-[#003e7e]/10">
                  {visibleBuildings.map(building => <option key={projectKey(building)} value={projectKey(building)}>{String(building._isFutureSupply ? building.name : getVal(building, ['写字楼名称', 'name']) || '-')}</option>)}
                </select>
                <ChevronDown size={16} aria-hidden="true" className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-slate-500" />
              </div>
              <div className="flex items-center justify-between">
                <button type="button" onClick={() => selectMobileProject(mobileIndex - 1)} disabled={mobileIndex === 0} className="inline-flex min-h-11 items-center gap-1 pr-3 text-[13px] font-medium text-[#003e7e] disabled:text-slate-300"><ChevronLeft size={14} aria-hidden="true" />上一个</button>
                <span className="text-[13px] tabular-nums text-slate-500" aria-label="项目序号">{mobileIndex + 1} / {visibleBuildings.length}</span>
                <button type="button" onClick={() => selectMobileProject(mobileIndex + 1)} disabled={mobileIndex === visibleBuildings.length - 1} className="inline-flex min-h-11 items-center gap-1 pl-3 text-[13px] font-medium text-[#003e7e] disabled:text-slate-300">下一个<ChevronRight size={14} aria-hidden="true" /></button>
              </div>
            </nav>}
            <div ref={mobileScrollRef} className="min-h-0 flex-1 overflow-y-auto" aria-label="手机项目填写区">
            {visibleBuildings.length === 0 && <p className="p-10 text-center text-sm text-zinc-400">当前分类没有需要填报的项目。</p>}
            {mobile && (
              <section key={projectKey(mobile.building)} className="px-3 py-3" aria-label={`${String(mobile.name)}填报`}>
                <p className="mb-2 text-[13px] leading-4 text-slate-500">{String(mobile.building.submarket || '')}</p>
                <div className="grid grid-cols-2 gap-3">
                  <label><span className="mb-1 block text-[13px] font-medium text-slate-500">业主</span><RowField value={mobile.draft.qOwner ?? (mobile.building._isFutureSupply ? '' : String(getVal(mobile.building, ['业主', 'Landlord']) || ''))} onChange={(value) => updateMobileField('qOwner', value)} field="qOwner" readOnly={readOnly} multiline appearance="mobile" /></label>
                  <label><span className="mb-1 block text-[13px] font-medium text-slate-500">物业</span><RowField value={mobile.draft.qPropMan ?? (mobile.building._isFutureSupply ? '' : String(getVal(mobile.building, ['物业', '物业公司', 'Property Management']) || ''))} onChange={(value) => updateMobileField('qPropMan', value)} field="qPropMan" readOnly={readOnly} multiline appearance="mobile" /></label>
                </div>
                <div className="my-2 flex items-center justify-between text-[13px] leading-5 text-slate-500"><span>总面积</span><span className="text-right tabular-nums">{areaLabel(mobile.building, true)}</span></div>
                {expandedThreeQuarters && !mobile.building._isFutureSupply && (
                  <MobileThreeQuarterComparison
                    periods={comparisonPeriods}
                    metricsByPeriod={mobile.building._comparisonMetrics}
                    name={String(mobile.name)}
                  />
                )}
                <table className="w-full table-fixed border-collapse text-[13px]" aria-label={`${String(mobile.name)}季度指标对照`}>
                  <caption className="sr-only">指标按电脑端表格顺序排列，历史参考在左，本季填写在右。</caption>
                  <colgroup><col className="w-[30%]" /><col className="w-[27%]" /><col className="w-[43%]" /></colgroup>
                  <thead>
                    <tr className="border-y border-slate-200 text-left">
                      <th scope="col" className="py-2 text-[13px] font-medium text-slate-500">指标</th>
                      <th scope="col" className="bg-slate-50 px-2 py-2 text-right font-normal"><span className="block text-[13px] leading-4 text-slate-500">历史参考</span><span className="block text-[13px] leading-4 tabular-nums text-slate-600">{rowNeedsReference(mobile.building) ? '加载中' : mobile.reference ? `${mobile.reference.record_year} Q${mobile.reference.record_quarter}` : referenceStatus === 'unavailable' && !mobile.building._isFutureSupply ? '暂不可用' : mobile.building._isFutureSupply ? '—' : '无上季数据'}</span></th>
                      <th scope="col" className="pl-3 py-2 text-right"><span className="block text-[13px] font-medium leading-4 text-[#003e7e]">本季填写</span><span className="block text-[13px] font-medium leading-4 tabular-nums text-[#003e7e]">{submitYear} Q{submitQuarter}</span></th>
                    </tr>
                  </thead>
                  <tbody>
                    {QUARTERLY_ENTRY_COLUMNS.map((column) => {
                      const labelId = `mobile-label-${mobile.building.id}-${column.key}`;
                      const historyId = `mobile-history-${mobile.building.id}-${column.key}`;
                      const historical = column.reference
                        ? mobile.presentation.historical[column.reference as keyof typeof mobile.presentation.historical]
                        : '—';
                      const historicalWithUnit = historical !== '—' && column.unit ? `${historical} ${column.unit}` : historical;
                      const issue = column.field ? mobile.issueFor(column.field) : undefined;
                      const errorId = issue?.severity === 'error' ? labelId + '-error' : undefined;
                      return (
                        <tr key={column.key} className="h-12 border-b border-slate-100" aria-label={`${column.label}对照`}>
                          <th scope="row" id={labelId} className="pr-1 text-left text-[13px] font-medium leading-4 text-slate-700">{column.label}{column.field && column.key !== 'qRemark' ? <> <span className="text-slate-400">*</span></> : null}</th>
                          {column.key === 'qRemark' ? <td colSpan={2} className="py-2 pl-2"><RowField value={mobile.draft.qRemark} onChange={(value) => updateMobileField('qRemark', value)} field="qRemark" readOnly={readOnly} multiline appearance="mobile" labelledBy={labelId} /></td> : <>
                            <td className="bg-slate-50/70 px-2 py-0.5 text-right align-middle"><p id={historyId} className="text-[13px] leading-4 tabular-nums text-slate-500" aria-label={`${column.label}历史参考：${historicalWithUnit}`}><span className="sr-only">历史</span>{historicalWithUnit}</p></td>
                            <td className="py-0.5 pl-3 text-right align-middle">{column.field ? <RowField value={mobile.draft[column.field]} onChange={(value) => updateMobileField(column.field!, value)} field={column.field} readOnly={readOnly} issue={issue?.message} issueSeverity={issue?.severity === 'error' ? 'error' : 'warning'} type="number" step={column.step} appearance="mobile" describedBy={errorId ? `${historyId} ${errorId}` : historyId} labelledBy={labelId} /> : <output className="inline-flex min-h-11 items-center justify-end text-sm font-semibold tabular-nums text-[#003e7e]" aria-labelledby={labelId}>{mobile.presentation.current[column.key as keyof typeof mobile.presentation.current]}{column.key === 'areaDelta' && mobile.presentation.current.areaDelta !== '—' ? ' ㎡' : ''}</output>}
                              {errorId && <p id={errorId} role="alert" className="mt-1 text-left text-rose-700">{issue?.message}</p>}
                            </td>
                          </>}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                {mobile.hasError ? null : mobile.missing > 0 ? <p className="mt-2 text-[13px] leading-4 text-slate-500">还有 {mobile.missing} 项待填写</p> : mobile.issues.length > 0 ? <div className="mt-3"><ValidationMessage severity="info">{mobile.issues[0].message}</ValidationMessage></div> : null}
              </section>
            )}
            </div>
          </div>

          <div className="relative z-20 shrink-0">
            {completionNotice && (
              <div className={`absolute right-2 bottom-full left-2 mb-2 flex items-start gap-2 rounded-lg border p-3 text-[13px] leading-5 shadow-md sm:left-auto sm:max-w-96 ${completionNotice.reused ? 'border-amber-200 bg-amber-50 text-amber-900' : 'border-emerald-200 bg-emerald-50 text-emerald-900'}`}>
                {completionNotice.reused ? <AlertTriangle size={16} aria-hidden="true" className="mt-0.5 shrink-0" /> : <CheckCircle2 size={16} aria-hidden="true" className="mt-0.5 shrink-0" />}
                <div role="status" className="min-w-0 flex-1">
                  <strong>{completionNotice.reused ? '未重复写入' : '提交成功'}</strong>
                  <p>{completionNotice.reused
                    ? `${completionNotice.year} Q${completionNotice.quarter} 内容与 ${formatShanghaiDateTime(completionNotice.submittedAt)} 的提交一致。`
                    : `${completionNotice.year} Q${completionNotice.quarter} · ${completionNotice.total} 条（普通楼宇 ${completionNotice.regular} / 未来供应 ${completionNotice.future}）`}</p>
                </div>
                <button type="button" onClick={() => setCompletionNotice(null)} className="min-h-9 shrink-0 px-1 font-semibold underline underline-offset-2">知道了</button>
              </div>
            )}
            <DataEntryToolbar
              leading={!showFormalRestoreBanner && filteredBuildings.length > 0 && (
                <span className={`whitespace-nowrap text-[13px] font-medium tabular-nums ${hasUnsentDraft ? 'text-amber-800' : submittedCount > 0 && !draftSnapshot.dirty ? 'text-emerald-700' : 'text-zinc-600'}`}>
                  {formalLoading ? '读取提交记录…' : formalError ? '提交记录暂不可用' : hasUnsentDraft
                    ? `草稿 ${filledDraftCount}/${filteredBuildings.length} · 待提交`
                    : `已提交 ${submittedCount}/${filteredBuildings.length}${submittedCount > 0 && draftSnapshot.dirty ? ' · 有新修改' : ''}`}
                </span>
              )}
            >
              {!readOnly && !draftSnapshot.quarantined && <button type="button" onClick={() => { void manualSave(); }} disabled={formalWriteBlocked || saveState === 'saving' || submitting} className="inline-flex min-h-9 items-center gap-1.5 whitespace-nowrap rounded-md border border-zinc-200 bg-white px-2.5 text-[13px] font-semibold text-zinc-700 hover:bg-zinc-50 disabled:opacity-50 sm:px-3"><Save size={13} aria-hidden="true" className="hidden sm:block" /> 保存草稿</button>}
              {!readOnly && !hasPendingSubmission && <button type="button" onClick={() => { void submitData(); }} disabled={formalWriteBlocked || submitting} className="inline-flex min-h-9 items-center gap-1.5 whitespace-nowrap rounded-md bg-[#003e7e] px-2.5 text-[13px] font-semibold text-white hover:bg-[#003566] disabled:opacity-50 sm:px-3.5">{submitting ? <RotateCcw size={13} className="animate-spin" /> : null}{submitting ? '提交中…' : '提交当前分类'}</button>}
              {needsEditingConfirmation && !referencePending && <Button onClick={confirmEditing}>开始填写</Button>}
              {readOnly && (!needsEditingConfirmation || referencePending) && <span className="text-[13px] font-medium text-zinc-600">{userRole === 'viewer' ? '只读模式' : isImpersonating ? '模拟模式' : isPreview ? '预览模式' : referencePending ? '等待历史参考' : '暂时无法编辑'}</span>}
            </DataEntryToolbar>
          </div>
        </div>
      </main>

      <Dialog
        open={!conflictPending && !overrideScanPending && Boolean(draftSnapshot.conflict || draftSnapshot.remoteMissing)}
        onOpenChange={() => {}}
        title="草稿版本冲突"
        description="其他页面更新了草稿。请核对两份修改后选择要继续使用的版本。"
        footer={<>
          {canExportRecovery && <Button variant="secondary" onClick={exportRecovery}>导出两份版本</Button>}
          {needsEditingConfirmation && <Button onClick={confirmEditing} disabled={referencePending}>开始填写</Button>}
          {!readOnly && <Button variant="secondary" onClick={() => { void draftStore.resolveConflict('remote'); }}>使用云端版本</Button>}
          {!readOnly && <Button onClick={() => { void draftStore.resolveConflict('local'); }}>保留本地版本待保存</Button>}
        </>}
      >
        <div className="grid max-h-72 gap-3 overflow-auto sm:grid-cols-2">
          <div><strong>本地修改</strong><pre className="whitespace-pre-wrap text-[13px]">{JSON.stringify(packDraft(draftSnapshot.payload), null, 2)}</pre></div>
          <div><strong>云端草稿</strong><pre className="whitespace-pre-wrap text-[13px]">{draftSnapshot.conflict ? JSON.stringify(packDraft(draftSnapshot.conflict.payload), null, 2) : '草稿已被删除'}</pre></div>
        </div>
      </Dialog>

      <Dialog
        open={reviewRows.length > 0}
        onOpenChange={open => { if (!open) setAreaReview(null); }}
        title="主档面积已变化"
        description="本次尚未提交。请核对更新后的总面积和空置率，已填内容保留。"
        footer={<>
          <Button variant="secondary" onClick={() => setAreaReview(null)}>返回核对</Button>
          <Button disabled={readOnly || formalWriteBlocked || validationErrors.length > 0}
            onClick={() => {
              setAreaReview(null);
              if (areaReview?.checkCompleteness) void submitData();
              else void executeSubmit();
            }}>{areaReview?.checkCompleteness && incompleteBuildings.length ? '确认并继续' : '确认并提交'}</Button>
        </>}
      >
        <ul className="max-h-64 divide-y divide-slate-200 overflow-y-auto text-sm leading-6">
          {reviewRows.map(building => {
            const area = totalAreaFor(building);
            const issue = rowIssuesFor(building).find(item => item.severity === 'error');
            return <li key={building.id} className="py-2">
              <strong>{projectLabel(building)}</strong>
              <p className="tabular-nums">{formatArea(areaReview?.before.get(building.id))} → {formatArea(area)} ㎡
                {!validArea(building.total_area) && (area ? '（采用历史面积）' : '（暂无有效面积）')}
                {' · 空置率 '}{quarterlyPresentation(rowState(building), area, null).current.vacancy}</p>
              {issue && <p className="text-rose-700">{issue.message}</p>}
            </li>;
          })}
        </ul>
      </Dialog>

      <Dialog
        open={showIncompleteDialog}
        onOpenChange={setShowIncompleteDialog}
        title="存在未填完的项目"
        description="报价、物业费、表面租金、免租期、空置面积用于完整填报；可提交尚未填齐的记录。无效数字和超出范围的数值需先修正。净有效租金按36个月租约计算，免租期需在0至36个月内。"
        footer={(
          <>
            <Button variant="secondary" onClick={() => setShowIncompleteDialog(false)}>去补充</Button>
            <Button disabled={formalWriteBlocked} onClick={() => { void executeSubmit(); }}>提交已填数据</Button>
          </>
        )}
      >
        <div className="max-h-44 overflow-y-auto rounded-[var(--cd-radius-md)] border border-[var(--cd-color-border)] bg-[var(--cd-color-surface-alt)] p-2 text-[var(--cd-font-size-sm)] text-[var(--cd-color-text-secondary)]">
          {incompleteBuildings.slice(0, 8).map((building, index) => <div key={building.id} className="py-1">{index + 1}. {String(getVal(building, ['写字楼名称', 'name']) || building.name || '-')}</div>)}
          {incompleteBuildings.length > 8 && <div className="py-1 text-[var(--cd-color-text-muted)]">另有 {incompleteBuildings.length - 8} 个项目…</div>}
        </div>
      </Dialog>
    </div>
  );
}



