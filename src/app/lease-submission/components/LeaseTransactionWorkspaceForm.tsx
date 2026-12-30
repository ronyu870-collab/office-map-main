'use client';

import { displayValue, labels, type Field } from '../dealExtraction';
import { leaseMonthToDate, matchesLeasePeriod } from '../leaseEntryModel';
import { matchesLeaseRevision, unconfirmedLeaseRevision } from '../leaseRevisionReceipt';
import { cleanBuildingName, cleanDistrict } from '@/src/utils/dataCleaners';
import { LeaseDemandHelp } from './LeaseDemandHelp';
import { RequiredMark } from './RequiredMark';
import * as React from 'react';
import { useForm, useWatch, type Resolver } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { AlertTriangle, CheckCircle2, ChevronRight, Loader2, X } from 'lucide-react';

import { demandNames } from '@/src/lib/system-config/schema';
import { useSystemConfig } from '@/src/lib/system-config/client';
import { createLeaseTransactionSchema, leaseTransactionSchema, type LeaseTransactionFormData } from '../schemas/leaseTransactionSchema';
import { monthlyRent, dbGradeToFormGrade, currentLeasePeriod, getAvailableLeasePeriods, mapLeaseRecordToFormDefaults } from '../leaseEntryModel';
import { buildLeaseTransactionEditChanges, type LeaseFieldChange } from '../leaseTransactionChangeHistory';
import { useFormDraft } from '@/src/hooks/useFormDraft';
import { useDraftOwner } from '@/src/hooks/useCloudDraft';
import { DraftPicker, FormDraftPanel } from '@/src/components/drafts/FormDraftPanel';
import { formDraft } from '@/src/lib/drafts/registry';
import { leaseDraftDate, leaseDraftValues, parseLeaseDraft } from '../leaseDraftShape';
import { getLeaseResume, readLeasePaste, writeLeasePaste, setLeaseResume } from '../leaseResume';
import { LeasePasteEntry, type PasteReviewDraft } from './LeasePasteEntry';
import { FormField } from './FormField';
import { LeaseCompanyField, type LeaseCompanyDraft } from './LeaseCompanyField';
import { CompanyRegistryField, type RegistryMatchDraft } from './CompanyRegistryField';
import { SearchableSelect } from '@/src/components/ui/SearchableSelect';
import { SaveStatus, type SaveState } from '@/src/components/data-entry/SaveStatus';
import { ValidationMessage } from '@/src/components/data-entry/ValidationMessage';
import { DataEntryToolbar } from '@/src/components/data-entry/DataEntryToolbar';
import { checkFuzzyDuplicate, getAllBrokers, submitTransaction, updateTransaction } from '@/src/services/leaseTransactionSubmitService';
import {
  deleteLeaseTransactionDraft,
  getLeaseTransactionDraft,
  saveLeaseTransactionDraft,
  readLeaseRecovery,
  writeLeaseRecovery,
  type LeaseTransactionDraftSnapshot,
} from '@/src/services/leaseTransactionDraftService';
import { useBodyScrollLock } from '@/src/hooks/useBodyScrollLock';
import { buildingChoices, matchesBuildingChoice, uniqueNamedBuilding } from '@/src/lib/broker/buildingChoices';
import { useBuildings } from '@/src/hooks/useBuildings';
import { logAction } from '@/src/utils/audit';
import type { DuplicateCheckResult, LeaseTransaction } from '@/src/types/lease-transaction';
import { Button, Dialog } from '@/src/components/ui';

interface LeaseTransactionFormProps {
  isOpen: boolean;
  onClose: () => void;
  onSubmitSuccess: () => void;
  userId: string;
  userName: string;
  mode?: 'create' | 'edit';
  initialData?: LeaseTransaction;
}

interface SectionProps {
  action?: React.ReactNode;
  title: string;
  children: React.ReactNode;
}

function Section({ title, children, action }: SectionProps) {
  return (
    <section className="border-b border-[var(--cd-color-border)] bg-white px-3 py-3 sm:px-4">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-1"><h3 className="text-sm font-semibold text-[var(--cd-color-text-primary)]">{title}</h3>{action}</div>
      {children}
    </section>
  );
}

interface DuplicateDialogProps {
  current: LeaseTransactionFormData;
  duplicates: LeaseTransaction[];
  onCancel: () => void;
  onConfirm: () => void;
}

function DuplicateDialog({ current, duplicates, onCancel, onConfirm }: DuplicateDialogProps) {
  return (
    <Dialog
      open
      onOpenChange={(open) => { if (!open) onCancel(); }}
      title={<span className="flex items-center gap-2"><AlertTriangle size={16} className="text-amber-600" />发现疑似重复记录</span>}
      description="已有相似成交记录，请核对是否为同一笔交易。"
      size="lg"
      footer={<><Button variant="secondary" onClick={onCancel}>返回检查</Button><Button onClick={onConfirm}>仍要继续提交</Button></>}
    >
      <div className="max-h-[50vh] divide-y divide-slate-200 overflow-auto text-sm">
        {duplicates.map((item,index) => (
          <section key={item.id ?? index} className="py-3 first:pt-0">
            <p className="mb-2 font-medium text-amber-900">{item.reasons?.join(' · ')}</p>
            <table className="w-full table-fixed text-left [overflow-wrap:anywhere]">
              <thead><tr className="border-b border-slate-200 text-[var(--cd-color-brand)]">
                <th className="w-16 py-2"><span className="sr-only">字段</span></th>
                <th className="pr-2 font-semibold">本次填写</th><th className="font-semibold">已有相似成交</th>
              </tr></thead>
              <tbody>{[
                ['企业',current.company,item.company],
                ['楼宇',current.new_building,item.new_building],
                ['面积',current.area_sqm+' ㎡',item.area_sqm == null ? '—' : item.area_sqm+' ㎡'],
                ['年份',current.transaction_year,item.transaction_year],
                ['季度',current.transaction_quarter,item.transaction_quarter],
              ].map(([label,left,right]) => <tr key={label} className="align-top">
                <th className="pt-2 font-normal text-slate-600">{label}</th>
                <td className="pr-2 pt-2 tabular-nums">{left || '—'}</td><td className="pt-2 tabular-nums">{right || '—'}</td>
              </tr>)}</tbody>
            </table>
            <p className="mt-2 text-right text-xs text-slate-600">{[item.submitter_name,
              item.created_at && new Date(item.created_at).toLocaleDateString('zh-CN')].filter(Boolean).join(' · ')}</p>
          </section>
        ))}
      </div>
    </Dialog>
  );
}

interface EditConfirmationDialogProps {
  recordLabel: string;
  changes: LeaseFieldChange[];
  duplicateCheckUnavailable: boolean;
  onCancel: () => void;
  reason: string;
  setReason: (value: string) => void;
  onConfirm: (reason:string) => void;
}

const duplicateCheckNotice = '查重服务暂不可用，可直接核对后提交';

function EditConfirmationDialog({ recordLabel, changes, duplicateCheckUnavailable, onCancel, onConfirm, reason, setReason }: EditConfirmationDialogProps) {
  return (
    <Dialog
      open
      onOpenChange={(open) => { if (!open) onCancel(); }}
      title="确认保存修改？"
      size="lg"
      footer={<><Button variant="secondary" onClick={onCancel}>返回修改</Button><Button onClick={()=>onConfirm(reason.trim())}>保存修改</Button></>}
    >
      <p className="mb-3 text-sm text-zinc-500">{recordLabel}</p>
      {duplicateCheckUnavailable && <p role="status" className="mb-3 text-sm text-slate-700">{duplicateCheckNotice}</p>}
      <div className="max-h-[48vh] overflow-auto rounded-md border border-zinc-200 bg-white">
        <div className="grid grid-cols-[minmax(78px,.8fr)_minmax(0,1fr)_minmax(0,1fr)] border-b border-zinc-200 bg-zinc-50 px-3 py-2 text-sm font-semibold text-zinc-400">
          <span>字段</span><span>修改前</span><span>修改后</span>
        </div>
        {changes.map((change) => (
          <div key={change.key} className="grid grid-cols-[minmax(78px,.8fr)_minmax(0,1fr)_minmax(0,1fr)] border-b border-zinc-100 px-3 py-2.5 text-sm last:border-b-0">
            <span className="font-medium text-zinc-600">{change.label}</span>
            <span className="break-words pr-3 text-zinc-500">{change.beforeText}</span>
            <span className="break-words font-semibold text-zinc-900">{change.afterText}</span>
          </div>
        ))}
      </div>
      <label className="mt-3 block text-sm">修改原因（选填）<textarea className="mt-1 block w-full rounded-md border p-2" maxLength={2000} value={reason} onChange={e=>setReason(e.target.value)}/></label>
    </Dialog>
  );
}

type LeaseSaveState = SaveState | 'checking' | 'draftError' | 'localCopy' | 'cloudCopy' | 'restored' | 'unchanged';

function markModified(state: LeaseSaveState): LeaseSaveState {
  return state === 'saving' || state === 'checking' || state === 'submitting' || state === 'submitted' ? state : 'unsaved';
}

function LeaseSaveStatus({ state, savedAt }: { state: LeaseSaveState; savedAt: string | null }) {
  switch (state) {
    case 'idle':
    case 'draftError':
    case 'error':
      return null; // The actionable error is already displayed beside the form.
    case 'unchanged': return <SaveStatus state="idle" label="没有需要更新的内容" />;
    case 'restored': return <SaveStatus state="unsaved" label="已恢复本机未保存的修改" />;
    case 'checking': return <SaveStatus state="saving" label="正在检查重复记录" />;
    case 'saving': return <SaveStatus state="saving" label="正在保存云端草稿" />;
    case 'localCopy': return <SaveStatus state="saved" label="已恢复本机副本" savedAt={savedAt} />;
    case 'cloudCopy': return <SaveStatus state="saved" label="已恢复云端草稿" savedAt={savedAt} />;
    case 'saved': return <SaveStatus state="saved" label="草稿已保存到云端" savedAt={savedAt} />;
    default: return <SaveStatus state={state} />;
  }
}

const legacyEditSchema = createLeaseTransactionSchema(true);

function cleanDraft<T extends object>(source: T): T {
  const copy = { ...source } as T & Record<string, unknown>;
  for (const key of ['industry', 'sub_industry', 'isCustomSubIndustry', 'customSubIndustryText']) delete copy[key];
  return copy;
}

const DEFAULTS: Partial<LeaseTransactionFormData> = {
  lease_start_month: '',
  is_lease_start_unknown: false,
  is_manual_building: false,
  is_manual_old_building: false,
  is_face_rent_estimated: false,
  is_effective_rent_estimated: false,
  floor_info: '',
  floor: '',
};

function changedDraftFields(original: Record<string, unknown>, edited: Record<string, unknown>) {
  const normalized = (value: unknown) => value === '' || value == null || (typeof value === 'number' && !Number.isFinite(value)) ? null : value;
  return Object.keys(cleanDraft({ ...original, ...edited })).filter(key => normalized(original[key]) !== normalized(edited[key]));
}

type Task = { id: string; checkLegacy: boolean };
type MatchContext = { registry: RegistryMatchDraft | null; company: LeaseCompanyDraft | null; review: PasteReviewDraft | null };
type LeaseEditorState = MatchContext & LeaseTransactionDraftSnapshot & {
  pasteText: string; reason: string; basis: Record<string, unknown> | null; updatedAt: string | null;
};
function newTask(checkLegacy = false): Task {
  return { id: formDraft('leaseNew', crypto.randomUUID()).draftId, checkLegacy };
}

export function LeaseTransactionForm(props: LeaseTransactionFormProps) {
  return <LeaseTask key={JSON.stringify([props.userId, props.mode, props.initialData?.id])} {...props} />;
}

function LeaseTask(props: LeaseTransactionFormProps) {
  const [task, setTask] = React.useState<Task>(() => {
    const resume = getLeaseResume(props.userId);
    return resume && /^new:[0-9a-f-]{36}$/i.test(resume) ? { id: resume, checkLegacy: false } : newTask(true);
  });
  const owner = useDraftOwner(props.isOpen);
  return <LeaseTransactionWorkspace {...props} key={task.id} task={task} switchTask={setTask}
    cloudEnabled={!!owner && owner === props.userId} />;
}

function LeaseTransactionWorkspace({ isOpen, onClose, onSubmitSuccess, userId, userName, mode = 'create', initialData,
  task, switchTask, cloudEnabled }: LeaseTransactionFormProps & {
    task: Task; switchTask: (task: Task) => void; cloudEnabled: boolean;
  }) {
  const { buildings, isLoading: buildingsLoading } = useBuildings({ revalidateOnMount: true, scope: userId });
  const { industry_dictionary: industryConfig } = useSystemConfig();
  const demandOptions = industryConfig.demand_types?.filter(row => row.enabled).map(row => row.name) ?? [...demandNames];
  const [brokers, setBrokers] = React.useState<Array<{ user_id: string; name: string }>>([]);
  const [draftMenu, setDraftMenu] = React.useState(false);
  const [isOnBehalf, setIsOnBehalf] = React.useState(false);
  const [behalfUserId, setBehalfUserId] = React.useState('');
  const [manualBuilding, setManualBuilding] = React.useState(false);
  const [manualOldBuilding, setManualOldBuilding] = React.useState(false);
  const [buildingLocked, setBuildingLocked] = React.useState(false);
  const [oldBuildingLocked, setOldBuildingLocked] = React.useState(false);
  const [faceRentUnit, setFaceRentUnit] = React.useState<'monthly' | 'daily'>('monthly');
  const [effectiveRentUnit, setEffectiveRentUnit] = React.useState<'monthly' | 'daily'>('monthly');
  const [floorInfoUnknown, setFloorInfoUnknown] = React.useState(false);
  const [floorUnknown, setFloorUnknown] = React.useState(false);
  const [oldAddressUnknown, setOldAddressUnknown] = React.useState(false);
  const [oldSubmarketUnknown, setOldSubmarketUnknown] = React.useState(false);
  const [oldDistrictUnknown, setOldDistrictUnknown] = React.useState(false);
  const [oldGradeUnknown, setOldGradeUnknown] = React.useState(false);
  const [pasteText, setPasteText] = React.useState(() => mode === 'create' && task.checkLegacy ? readLeasePaste(userId) : '');
  const [reason, setReason] = React.useState('');
  const [registry, setRegistry] = React.useState<RegistryMatchDraft | null>(null);
  const [company, setCompany] = React.useState<LeaseCompanyDraft | null>(null);
  const [review, setReview] = React.useState<PasteReviewDraft | null>(null);
  const [restored, setRestored] = React.useState<MatchContext & { serial: number }>({
    registry: null, company: null, review: null, serial: 0,
  });
  const [basis, setBasis] = React.useState(() => initialData ? {
    updatedAt: initialData.updated_at ?? null, values: mapLeaseRecordToFormDefaults(initialData),
  } : null);
  const [legacy, setLegacy] = React.useState<LeaseTransactionDraftSnapshot | null>(null);
  const changePaste = (text: string) => {
    setPasteText(text);
    if (cloudEnabled) return;
    writeLeasePaste(userId, text);
    if (text) setLeaseResume(userId, 'create');
  };
  const [recentBuildings, setRecentBuildings] = React.useState<string[]>([]);
  const [duplicates, setDuplicates] = React.useState<LeaseTransaction[]>([]);
  const [showDuplicate, setShowDuplicate] = React.useState(false);
  const [duplicateCheckUnavailable, setDuplicateCheckUnavailable] = React.useState(false);
  const [pendingEdit, setPendingEdit] = React.useState<{
    data: LeaseTransactionFormData;
    payload: LeaseTransaction;
    changes: LeaseFieldChange[];
    signature: string;
  } | null>(null);
  const [, setForceSubmit] = React.useState(false);
  const forceSubmitRef = React.useRef(false);
  const [submitState, setSubmitState] = React.useState<LeaseSaveState>('idle');
  const [submitError, setSubmitErrorMessage] = React.useState<string | null>(null);
  const [submittedRecord, setSubmittedRecord] = React.useState<LeaseTransaction | null>(null);
  const [draftSavedAt, setDraftSavedAt] = React.useState<string | null>(null);
  const [draftHydrated, setDraftHydrated] = React.useState(mode !== 'create' || !task.checkLegacy);
  const [draftReadFailed, setDraftReadFailed] = React.useState(false);
  const [draftUiBaseline, setDraftUiBaseline] = React.useState('');
  const [restoredLocal, setRestoredLocal] = React.useState(false);
  const createInitializedRef = React.useRef(false);
  const editInitializedRef = React.useRef<string | null>(null);
  const draftLoadTokenRef = React.useRef(0);
  const savedDraftSignatureRef = React.useRef<string | null>(null);
  const operationRef = React.useRef<'saving' | 'submitting' | null>(null);
  const [showLeaveConfirmation, setShowLeaveConfirmation] = React.useState(false);
  // The parent keys each actor, operation and task separately. A closed and
  // reopened instance also needs its own lifetime for late async replies.
  const lifetime = React.useMemo(() => isOpen ? Symbol('lease') : null, [isOpen]);
  const openLifetime = React.useRef<symbol | null>(null);
  React.useLayoutEffect(() => {
    openLifetime.current = lifetime;
    return () => { openLifetime.current = null; operationRef.current = null; };
  }, [lifetime]);
  const current = () => !!lifetime && openLifetime.current === lifetime;

  const {
    register,
    control,
    handleSubmit,
    formState: { errors, isSubmitting, dirtyFields },
    reset,
    subscribe,
    setValue,
    getValues,
    setError,
    clearErrors,
  } = useForm<LeaseTransactionFormData>({
    resolver: zodResolver(mode === 'edit' && initialData && !initialData.lease_start_month && !initialData.is_lease_start_unknown
      ? legacyEditSchema : leaseTransactionSchema) as Resolver<LeaseTransactionFormData>,
    mode: 'onTouched',
    defaultValues: DEFAULTS,
  });

  const [demandType, selectedYear, selectedSubMarket, selectedBuilding, selectedOldBuilding,
    selectedBuildingGrade, selectedOldSubMarket, selectedOldBuildingGrade, selectedQuarter] = useWatch({
    control,
    name: ['demand_type', 'transaction_year', 'sub_market', 'new_building', 'old_address',
      'building_grade', 'old_sub_market', 'old_building_grade', 'transaction_quarter'],
  });
  const { years: availableYears, quarters: availableQuarters } = getAvailableLeasePeriods(new Date(), selectedYear);
  const buildingOptions = React.useMemo(() => buildingChoices(buildings ?? []), [buildings]);
  const submarkets = React.useMemo(() => Array.from(new Set((buildings ?? []).map((building) => building.submarket).filter((value): value is string => Boolean(value)))).sort(), [buildings]);
  const canApplySuggestion = (_field: 'sub_market', value: string) =>
    !buildingLocked && !selectedSubMarket && submarkets.includes(value);
  const supplement = React.useRef<HTMLDetailsElement>(null);
  const additional = useWatch({ control, name: ['lease_term_months', 'fit_out_months', 'rent_free_months', 'remarks'] });
  const hasAdditional = additional.some(value => typeof value === 'number' ? Number.isFinite(value) : !!value);
  const additionalError = !!(errors.lease_term_months || errors.fit_out_months || errors.rent_free_months || errors.remarks);
  React.useEffect(() => {
    if (supplement.current && (hasAdditional || additionalError)) supplement.current.open = true;
  }, [hasAdditional, additionalError]);
  const [startMonth, startUnknown] = useWatch({ control, name: ['lease_start_month', 'is_lease_start_unknown'] });
  const errorCount = Object.keys(errors).length;
  const dirtyCount = Object.keys(dirtyFields).length;

  const currentDraftUi = React.useMemo(() => ({
    isOnBehalf,
    behalfUserId,
    manualBuilding,
    manualOldBuilding,
    buildingLocked,
    oldBuildingLocked,
    faceRentUnit,
    effectiveRentUnit,
    floorInfoUnknown,
    floorUnknown,
    oldAddressUnknown,
    oldSubmarketUnknown,
    oldDistrictUnknown,
    oldGradeUnknown,
  }), [
    isOnBehalf,
    behalfUserId,
    manualBuilding,
    manualOldBuilding,
    buildingLocked,
    oldBuildingLocked,
    faceRentUnit,
    effectiveRentUnit,
    floorInfoUnknown,
    floorUnknown,
    oldAddressUnknown,
    oldSubmarketUnknown,
    oldDistrictUnknown,
    oldGradeUnknown,
  ]);
  const currentDraftUiSignature = React.useMemo(() => JSON.stringify(currentDraftUi), [currentDraftUi]);
  const currentDraftUiRef = React.useRef(currentDraftUi);
  React.useLayoutEffect(() => { currentDraftUiRef.current = currentDraftUi; }, [currentDraftUi]);
  useBodyScrollLock(isOpen);
  const busy = isSubmitting || submitState === 'checking' || submitState === 'saving' || submitState === 'submitting';
  const hasUnsavedChanges = React.useCallback(() => {
    if (submittedRecord) return false;
    if (pasteText.trim()) return true;
    if (mode === 'create' && savedDraftSignatureRef.current) {
      return JSON.stringify({ version: 1, values: getValues(), ui: currentDraftUiRef.current }) !== savedDraftSignatureRef.current;
    }
    return restoredLocal || dirtyCount > 0 || Boolean(draftUiBaseline && JSON.stringify(currentDraftUiRef.current) !== draftUiBaseline);
  }, [dirtyCount, draftUiBaseline, getValues, mode, submittedRecord, pasteText, restoredLocal]);
  const requestClose = React.useCallback(() => {
    if (busy || operationRef.current || showLeaveConfirmation || showDuplicate || pendingEdit) return;
    if (hasUnsavedChanges()) setShowLeaveConfirmation(true);
    else onClose();
  }, [busy, hasUnsavedChanges, onClose, pendingEdit, showDuplicate, showLeaveConfirmation, setShowLeaveConfirmation]);

  React.useEffect(() => {
    if (!isOpen) return;
    const beforeUnload = (event: BeforeUnloadEvent) => {
      if (!busy && !operationRef.current && !hasUnsavedChanges()) return;
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', beforeUnload);
    return () => window.removeEventListener('beforeunload', beforeUnload);
  }, [busy, hasUnsavedChanges, isOpen]);

  React.useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented) requestClose();
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen, requestClose]);

  const recentBuildingsKey = userId ? `lease-recent-buildings:${encodeURIComponent(userId)}` : null;
  React.useEffect(() => {
    if (!isOpen || !recentBuildingsKey) return;
    try {
      const stored: unknown = JSON.parse(window.localStorage.getItem(recentBuildingsKey) ?? '[]');
      // eslint-disable-next-line react-hooks/set-state-in-effect -- Synchronize browser storage when the account changes.
      setRecentBuildings(Array.isArray(stored)
        ? stored.filter((value): value is string => typeof value === 'string').slice(0, 5) : []);
    } catch { setRecentBuildings([]); }
  }, [isOpen, recentBuildingsKey]);


  React.useEffect(() => {
    if (!isOpen || mode !== 'create' || brokers.length) return;
    const request = new AbortController();
    void getAllBrokers({ signal: request.signal }).then(list => {
      if (!request.signal.aborted) setBrokers(list.filter(broker => broker.user_id !== userId && broker.name?.trim()));
    }).catch(() => {
      if (!request.signal.aborted) setBrokers([]);
    });
    return () => request.abort();
  }, [isOpen, mode, brokers.length, userId]);

  const initialUiSignature = React.useRef(currentDraftUiSignature);
  const initializeCreate = React.useCallback((readDraft: boolean) => {
    setRestoredLocal(false);
    savedDraftSignatureRef.current = null;
    setShowLeaveConfirmation(false);
    setSubmittedRecord(null);
    setSubmitErrorMessage(null);
    setSubmitState('idle');
    setForceSubmit(false);
    forceSubmitRef.current = false;
    setShowDuplicate(false);
    setDuplicates([]);
    setDuplicateCheckUnavailable(false);
    setPendingEdit(null);
    setDraftSavedAt(null);
    setDraftHydrated(!readDraft);
    setDraftReadFailed(false);
    setDraftUiBaseline(initialUiSignature.current);
    reset({ ...DEFAULTS, ...currentLeasePeriod() });
    setFaceRentUnit('monthly');
    setEffectiveRentUnit('monthly');
    setFloorInfoUnknown(false);
    setFloorUnknown(false);
    setOldAddressUnknown(false);
    setOldSubmarketUnknown(false);
    setOldDistrictUnknown(false);
    setOldGradeUnknown(false);
    setManualBuilding(false);
    setManualOldBuilding(false);
    setBuildingLocked(false);
    setOldBuildingLocked(false);
    setIsOnBehalf(false);
    setBehalfUserId('');
  }, [reset, setShowLeaveConfirmation, setSubmitErrorMessage, setSubmitState, setForceSubmit, setShowDuplicate, setPendingEdit]);

  const restoreUi = React.useCallback((ui: LeaseTransactionDraftSnapshot['ui']) => {
    setIsOnBehalf(ui.isOnBehalf);
    setBehalfUserId(ui.behalfUserId || '');
    setManualBuilding(ui.manualBuilding);
    setManualOldBuilding(ui.manualOldBuilding);
    setBuildingLocked(ui.buildingLocked);
    setOldBuildingLocked(ui.oldBuildingLocked);
    setFaceRentUnit(ui.faceRentUnit);
    setEffectiveRentUnit(ui.effectiveRentUnit);
    setFloorInfoUnknown(ui.floorInfoUnknown);
    setFloorUnknown(ui.floorUnknown);
    setOldAddressUnknown(ui.oldAddressUnknown);
    setOldSubmarketUnknown(ui.oldSubmarketUnknown);
    setOldDistrictUnknown(ui.oldDistrictUnknown);
    setOldGradeUnknown(ui.oldGradeUnknown);
  }, []);

  React.useEffect(() => {
    if (!isOpen) {
      createInitializedRef.current = false;
      editInitializedRef.current = null;
      savedDraftSignatureRef.current = null;
      // eslint-disable-next-line react-hooks/set-state-in-effect -- Clear the closed workspace before another deal opens.
      setShowLeaveConfirmation(false);
      setDraftHydrated(mode !== 'create');
      return;
    }

    if (mode === 'edit' && initialData) {
      const editKey = `${userId}:${initialData.id}`;
      // Option requests can finish after the user has started editing.
      if (editInitializedRef.current === editKey) return;
      editInitializedRef.current = editKey;
      savedDraftSignatureRef.current = null;
      setShowLeaveConfirmation(false);
      setSubmittedRecord(null);
      setSubmitErrorMessage(null);
      setSubmitState('idle');
      setForceSubmit(false);
      forceSubmitRef.current = false;
      setShowDuplicate(false);
      setDuplicateCheckUnavailable(false);
      setPendingEdit(null);
      setDraftHydrated(true);
      reset(mapLeaseRecordToFormDefaults(initialData));
      // Saved rent values use the monthly basis, including low monthly rents.
      setFaceRentUnit('monthly');
      setEffectiveRentUnit('monthly');
      setFloorInfoUnknown(initialData.floor_info === '未知');
      setFloorUnknown(initialData.floor === '未知');
      setOldAddressUnknown(initialData.old_address === '未知');
      setOldSubmarketUnknown(initialData.old_sub_market === '未知');
      setOldDistrictUnknown(initialData.old_district === '未知');
      setOldGradeUnknown(initialData.old_building_grade === '未知');
      const buildingMatch = (buildings ?? []).some((building) => building.name === initialData.new_building);
      setBuildingLocked(buildingMatch && !initialData.is_manual_building);
      setManualBuilding(Boolean(initialData.is_manual_building) || !buildingMatch);
      const oldMatch = initialData.old_address ? (buildings ?? []).some((building) => building.name === initialData.old_address) : false;
      setOldBuildingLocked(oldMatch && !initialData.is_manual_old_building);
      setManualOldBuilding(Boolean(initialData.is_manual_old_building) || Boolean(initialData.old_address && !oldMatch && initialData.old_address !== '未知'));
      const originalUi = {
        ...currentDraftUiRef.current,
        faceRentUnit: 'monthly' as const,
        effectiveRentUnit: 'monthly' as const,
        floorInfoUnknown: initialData.floor_info === '未知', floorUnknown: initialData.floor === '未知',
        oldAddressUnknown: initialData.old_address === '未知', oldSubmarketUnknown: initialData.old_sub_market === '未知',
        oldDistrictUnknown: initialData.old_district === '未知', oldGradeUnknown: initialData.old_building_grade === '未知',
        buildingLocked: buildingMatch && !initialData.is_manual_building,
        manualBuilding: Boolean(initialData.is_manual_building) || !buildingMatch,
        oldBuildingLocked: oldMatch && !initialData.is_manual_old_building,
        manualOldBuilding: Boolean(initialData.is_manual_old_building) || Boolean(initialData.old_address && !oldMatch && initialData.old_address !== '未知'),
      };
      setDraftUiBaseline(JSON.stringify(originalUi));
      const local = initialData.id ? readLeaseRecovery(userId, initialData.id) : null;
      setRestoredLocal(Boolean(local));
      if (local?.baseline) {
        const defaults = mapLeaseRecordToFormDefaults(initialData);
        // Replay only the operator's edits onto the fresh, authorized record.
        const changed = changedDraftFields(local.baseline, local.draft.values);
        reset({ ...defaults, ...Object.fromEntries(changed.map(field => [field, local.draft.values[field]])) });
        const changedUi = Object.entries(local.draft.ui).filter(([key, value]) => !local.uiBaseline || local.uiBaseline[key] !== value);
        restoreUi({ ...originalUi, ...Object.fromEntries(changedUi) });
        setSubmitState('restored');
      }
      return;
    }

    if (mode === 'create' && !createInitializedRef.current) {
      createInitializedRef.current = true;
      initializeCreate(task.checkLegacy);
    }
  }, [isOpen, mode, initialData, reset, buildings, userId, initializeCreate, restoreUi, task.checkLegacy]);

  React.useEffect(() => {
    if (!isOpen || mode !== 'create' || !userId || draftHydrated) return;
    const token = ++draftLoadTokenRef.current;

    void (async () => {
      let timeout: ReturnType<typeof setTimeout> | undefined;
      try {
        const local = readLeaseRecovery(userId);
        // Unsaved edits retain the cloud revision they were based on. A clean
        // copy yields to later saves and deletions from other windows.
        const record = local && !local.saved ? local : await Promise.race([
          getLeaseTransactionDraft(userId),
          new Promise<never>((_, reject) => { timeout = setTimeout(() => reject(new Error('旧草稿读取超时')), 900); }),
        ]).catch(error => {
          if (!local) throw error;
          return local;
        });
        if (token !== draftLoadTokenRef.current) return;

        if (record && cloudEnabled) {
          // Loading an old singleton never replaces an in-progress independent entry.
          setLegacy(record.draft);
          return;
        }
        if (record) {
          reset({ ...DEFAULTS, ...cleanDraft(record.draft.values) });
          const ui = cleanDraft(record.draft.ui);
          restoreUi(ui);
          setDraftSavedAt(record.updatedAt);
          setDraftUiBaseline(JSON.stringify(ui));
          const unsaved = Boolean(local && !local.saved);
          setRestoredLocal(unsaved);
          setSubmitState(unsaved ? 'restored' : record === local ? 'localCopy' : 'cloudCopy');
        } else {
          if (local) writeLeaseRecovery(userId, null);
          setSubmitState('idle');
          setDraftUiBaseline(JSON.stringify(currentDraftUiRef.current));
        }
      } catch (error) {
        if (token !== draftLoadTokenRef.current) return;
        console.error('Lease draft restore failed', error);
        setDraftReadFailed(true);
        setSubmitState('idle');
        setDraftUiBaseline(JSON.stringify(currentDraftUiRef.current));
      } finally {
        clearTimeout(timeout);
        if (token === draftLoadTokenRef.current) setDraftHydrated(true);
      }
    })();

    return () => { draftLoadTokenRef.current += 1; };
  }, [isOpen, mode, userId, draftHydrated, reset, restoreUi, cloudEnabled]);

  // useWatch reports every field, including controller writes and clearing a
  // numeric input. Normalise only transient NaN values before JSON transport.
  const watched = useWatch({ control, disabled: !cloudEnabled });
  const dirty = !!(dirtyCount || restoredLocal || pasteText || reason || registry || review ||
    company?.expandedCompany || (company?.highlighted ?? -1) >= 0 ||
    draftUiBaseline && currentDraftUiSignature !== draftUiBaseline);
  const valueFor = (values: Record<string, unknown>): LeaseEditorState => ({
    version: 1, values: Object.fromEntries(Object.entries(values).map(([key, value]) =>
      [key, typeof value === 'number' && !Number.isFinite(value) ? null : value])),
    ui: currentDraftUi, pasteText, reason, company, registry, review,
    basis: basis?.values ?? null, updatedAt: basis?.updatedAt ?? null,
  });
  const live = useFormDraft<LeaseEditorState>({
    enabled: cloudEnabled && isOpen && (mode === 'create' || !!initialData?.id),
    form: mode === 'edit' ? formDraft('leaseEdit', initialData?.id ?? 'none')
      : { ...formDraft('leaseNew'), draftId: task.id },
    dirty: !!draftUiBaseline && dirty,
    value: submittedRecord ? undefined : valueFor(watched),
    onRecover: raw => {
      const parsed = parseLeaseDraft(raw);
      const basis = raw.basis == null ? null : leaseDraftValues(raw.basis);
      if (!parsed || (raw.basis != null && !basis) || (raw.updatedAt != null && !leaseDraftDate(raw.updatedAt))
        || (mode === 'edit' && !basis) || (raw.pasteText != null && typeof raw.pasteText !== 'string')
        || (raw.reason != null && typeof raw.reason !== 'string')) throw new Error('无法读取此成交草稿。');
      // Older lookup hints are optional. Missing or malformed hints cannot
      // erase the typed company, paste text or the rest of the transaction.
      const { company, registry, review } = raw;
      const saved = { ...raw, ...parsed, basis,
        company: company && typeof company.open === 'boolean' && typeof company.expandedCompany === 'string'
          && Number.isSafeInteger(company.highlighted) ? company : null,
        registry: registry && typeof registry.query === 'string' && typeof registry.term === 'string'
          && [registry.keywords, registry.names].every(list => Array.isArray(list) && list.every(v => typeof v === 'string'))
          && Number.isSafeInteger(registry.highlighted) && (!registry.brandSelection ||
            (typeof registry.brandSelection.brand === 'string' && typeof registry.brandSelection.keyword === 'string')) ? registry : null,
        review: review && Array.isArray(review.selected) && Array.isArray(review.baseline)
          && review.baseline.every(pair => Array.isArray(pair) && pair.length === 2 && pair.every(v => typeof v === 'string'))
          && typeof review.filter === 'string' && typeof review.original === 'boolean'
          && Array.isArray(review.review?.notes) && review.review.notes.every(note => typeof note === 'string')
          && Array.isArray(review.review.values) && review.review.values.every(item => item && typeof item.field === 'string'
            && typeof item.display === 'string' && typeof item.sourceSnippet === 'string'
            && (item.candidates === undefined || (Array.isArray(item.candidates) && item.candidates.length <= 10
              && item.candidates.every(candidate => candidate && typeof candidate.id === 'string' && candidate.id.trim()
                && typeof candidate.name === 'string' && candidate.name.trim())
              && new Set(item.candidates.map(candidate => candidate.id)).size === item.candidates.length))
            && (item.uncertainReason == null || typeof item.uncertainReason === 'string')
            && ['string', 'number', 'boolean'].includes(typeof item.value)) ? review : null,
      };
      if (mode === 'edit' && initialData && saved.basis) {
        const current = mapLeaseRecordToFormDefaults(initialData);
        const changed = changedDraftFields(saved.basis, saved.values);
        reset({ ...current, ...Object.fromEntries(changed.map(key => [key, saved.values[key]])) });
        setBasis({ updatedAt: saved.updatedAt, values: cleanDraft(saved.basis) });
      } else reset({ ...DEFAULTS, ...cleanDraft(saved.values) });
      restoreUi(saved.ui);
      setPasteText(saved.pasteText ?? ''); setReason(saved.reason ?? '');
      setCompany(saved.company); setRegistry(saved.registry); setReview(saved.review);
      setRestored(previous => ({ serial: previous.serial + 1, company: saved.company, registry: saved.registry, review: saved.review }));
      setRestoredLocal(true);
      setSubmitState('restored'); setSubmitErrorMessage(null);
    },
  });
  const stale = mode === 'edit' && !!initialData && basis?.updatedAt !== (initialData.updated_at ?? null);
  const chooseTask = async (next: Task) => {
    await live.waitLocal();
    if (!current()) return;
    setLeaseResume(userId, next.id);
    switchTask(next);
  };
  const importLegacy = () => {
    if (!legacy) return;
    reset({ ...DEFAULTS, ...cleanDraft(legacy.values) });
    restoreUi(legacy.ui);
    setRestoredLocal(true);
    setSubmitState('restored');
    setLegacy(null);
  };
  React.useEffect(() => {
    if (cloudEnabled && isOpen && dirty && !submittedRecord) {
      setLeaseResume(userId, mode === 'create' ? task.id : initialData?.id ?? null);
    }
  }, [cloudEnabled, dirty, userId, mode, task.id, isOpen, submittedRecord, initialData?.id]);

  const persistRecovery = React.useCallback((updatedAt: string | null, saved = false) => {
    if (cloudEnabled) return;
    const draft: LeaseTransactionDraftSnapshot = { version: 1, values: getValues(), ui: currentDraftUiRef.current };
    const recordId = mode === 'edit' ? initialData?.id : undefined;
    if (mode === 'edit' && !recordId) return;
    const baseline = initialData && recordId ? mapLeaseRecordToFormDefaults(initialData) : undefined;
    const uiBaseline = recordId && draftUiBaseline ? JSON.parse(draftUiBaseline) : undefined;
    if (recordId && baseline && !changedDraftFields(baseline, draft.values).length && draftUiBaseline === JSON.stringify(draft.ui)) {
      writeLeaseRecovery(userId, null, recordId); setLeaseResume(userId, null); setRestoredLocal(false);
      return;
    }
    writeLeaseRecovery(userId, { draft, updatedAt, saved, baseline, uiBaseline }, recordId);
    setLeaseResume(userId, saved && !readLeasePaste(userId) ? null : recordId || 'create');
  }, [cloudEnabled, userId, getValues, initialData, mode, draftUiBaseline]);

  React.useLayoutEffect(() => {
    if (!isOpen || !draftHydrated || submittedRecord) return;
    return subscribe({ formState: { values: true }, callback: ({ name }) => {
      if (!name) return;
      persistRecovery(draftSavedAt);
      setSubmitState(markModified);
    } });
  }, [isOpen, mode, draftHydrated, subscribe, draftSavedAt, persistRecovery, submittedRecord]);

  const previousUi = React.useRef(currentDraftUiSignature);
  React.useEffect(() => {
    const changed = previousUi.current !== currentDraftUiSignature;
    previousUi.current = currentDraftUiSignature;
    if (!isOpen || !draftHydrated || !draftUiBaseline || submittedRecord || !changed) return;
    if (hasUnsavedChanges()) persistRecovery(draftSavedAt);
    else if (draftSavedAt) persistRecovery(draftSavedAt, true);
    else if (!cloudEnabled) { writeLeaseRecovery(userId, null, mode === 'edit' ? initialData?.id : undefined); setLeaseResume(userId, null); }
    if (currentDraftUiSignature === draftUiBaseline) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- Match the save status to the recovered browser draft.
    setSubmitState(markModified);
  }, [isOpen, mode, draftHydrated, draftUiBaseline, currentDraftUiSignature, hasUnsavedChanges, persistRecovery, draftSavedAt, userId, submittedRecord, initialData?.id, cloudEnabled]);

  const saveLegacyDraft = async (snapshot: LeaseTransactionDraftSnapshot) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        saveLeaseTransactionDraft(userId, userName, snapshot, draftSavedAt),
        new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('未收到草稿保存确认。')), 1500); }),
      ]);
    } finally { clearTimeout(timer); }
  };

  const saveDraft = async () => {
    if (mode !== 'create' || !draftHydrated || !userId || operationRef.current) return false;
    const snapshot: LeaseTransactionDraftSnapshot = {
      version: 1,
      values: getValues() as unknown as Record<string, unknown>,
      ui: currentDraftUi,
    };

    operationRef.current = 'saving';
    setSubmitErrorMessage(null);
    setSubmitState('saving');
    try {
      const savedAt = cloudEnabled
        ? (await live.prepare(valueFor(snapshot.values)))?.updated_at ?? null
        : await saveLegacyDraft(snapshot);
      if (!current()) return false;
      if (!savedAt) throw new Error('未收到云端确认。');
      setDraftSavedAt(savedAt);
      setDraftReadFailed(false);
      setDraftUiBaseline(JSON.stringify(snapshot.ui));
      savedDraftSignatureRef.current = JSON.stringify(snapshot);
      const savedCurrentInput = JSON.stringify({ version: 1, values: getValues(), ui: currentDraftUiRef.current }) === savedDraftSignatureRef.current;
      setRestoredLocal(false);
      persistRecovery(savedAt, savedCurrentInput);
      setSubmitState(savedCurrentInput ? 'saved' : 'unsaved');
      return savedCurrentInput;
    } catch (error) {
      if (!current()) return false;
      console.error('Lease draft save failed', error);
      const message = error instanceof Error ? error.message : '草稿保存失败';
      setSubmitState('draftError');
      setSubmitErrorMessage(message.startsWith('草稿保存失败') ? message : `草稿保存失败。${message}`);
      return false;
    } finally {
      if (current()) operationRef.current = null;
    }
  };

  const selectBuilding = (id: string, old = false) => {
    const building = (buildings ?? []).find(item => item.id === id);
    if (!building) return;
    const buildingName = building.name;
    if (!uniqueNamedBuilding(buildings ?? [], buildingName)) {
      setError(old ? 'old_address' : 'new_building', { message: '主档存在同名楼宇，无法安全关联。请核对楼座后使用手动录入。' });
      return;
    }
    if (old) {
      setValue('old_address', buildingName, { shouldDirty: true });
      setValue('old_sub_market', building.submarket || '', { shouldDirty: true });
      setValue('old_district', building.district || '', { shouldDirty: true });
      setValue('old_building_grade', dbGradeToFormGrade(building.grade), { shouldDirty: true });
      setValue('is_manual_old_building', false);
      setManualOldBuilding(false);
      setOldBuildingLocked(true);
      clearErrors(['old_address', 'old_sub_market', 'old_district', 'old_building_grade']);
    } else {
      setValue('new_building', buildingName, { shouldDirty: true });
      setValue('sub_market', building.submarket || '', { shouldDirty: true });
      setValue('district', building.district || '', { shouldDirty: true });
      setValue('building_grade', dbGradeToFormGrade(building.grade), { shouldDirty: true });
      setValue('is_manual_building', false);
      setManualBuilding(false);
      setBuildingLocked(true);
      clearErrors(['new_building', 'sub_market', 'district', 'building_grade']);
    }
  };

  const clearBuilding = (old = false) => {
    if (old) {
      setValue('old_address', '', { shouldDirty: true });
      setValue('old_sub_market', '', { shouldDirty: true });
      setValue('old_district', '', { shouldDirty: true });
      setValue('old_building_grade', '', { shouldDirty: true });
      setValue('is_manual_old_building', false);
      setManualOldBuilding(false);
      setOldBuildingLocked(false);
    } else {
      setValue('new_building', '', { shouldDirty: true });
      setValue('sub_market', '', { shouldDirty: true });
      setValue('district', '', { shouldDirty: true });
      setValue('building_grade', '', { shouldDirty: true });
      setValue('is_manual_building', false);
      setManualBuilding(false);
      setBuildingLocked(false);
    }
  };

  const enableManual = (old = false) => {
    clearBuilding(old);
    if (old) {
      setManualOldBuilding(true);
      setValue('is_manual_old_building', true, { shouldDirty: true });
    } else {
      setManualBuilding(true);
      setValue('is_manual_building', true, { shouldDirty: true });
    }
  };

  const validateRentRelationship = (data: LeaseTransactionFormData) => {
    const face = monthlyRent(data.face_rent, faceRentUnit);
    const effective = monthlyRent(data.effective_rent, effectiveRentUnit);
    let valid = true;
    if (face > 1000) {
      setError('face_rent', { type: 'validate', message: '表面租金不得超过 1000 元/㎡/月，请核对金额或单位。' });
      valid = false;
    }
    if (effective > 1000) {
      setError('effective_rent', { type: 'validate', message: '有效租金不得超过 1000 元/㎡/月，请核对金额或单位。' });
      valid = false;
    }
    if (effective > face) {
      setError('effective_rent', { type: 'validate', message: '有效租金不能高于表面租金，请核对。' });
      valid = false;
    }
    return valid;
  };

  const findDuplicates = async (data: LeaseTransactionFormData) => {
    try {
      setDuplicateCheckUnavailable(false);
      setSubmitErrorMessage(null);
      setSubmitState('checking');
      const result: DuplicateCheckResult = await checkFuzzyDuplicate(
        data.company.trim(),
        data.new_building.trim(),
        data.area_sqm,
        data.transaction_quarter,
        mode === 'edit' ? initialData?.family_id ?? initialData?.id : undefined,
        data.transaction_year,
      );
      if (!current()) return true;
      setDuplicateCheckUnavailable(result.unavailable === true);
      if (result.hasDuplicate && result.duplicates.length > 0) {
        setDuplicates(result.duplicates);
        setShowDuplicate(true);
        setSubmitState('unsaved');
        return true;
      }
      return false;
    } catch {
      if (!current()) return true;
      setDuplicateCheckUnavailable(true);
      return false;
    }
  };

  const persistRecentBuilding = (buildingName: string) => {
    if (!buildingName || !recentBuildingsKey) return;
    const next = [buildingName, ...recentBuildings.filter((value) => value !== buildingName)].slice(0, 5);
    setRecentBuildings(next);
    try { window.localStorage.setItem(recentBuildingsKey, JSON.stringify(next)); } catch { /* non-critical */ }
  };

  const buildPayload = (data: LeaseTransactionFormData, submitter: { user_id: string; name: string }): LeaseTransaction => {
    const isRelocation = data.demand_type === '搬迁';
    return {
      company: data.company?.trim() || '',
      suspected_company_fullname: data.suspected_company_fullname?.trim() || null,
      enterprise_type: data.enterprise_type || null,
      ...(mode === 'create' ? { industry: null, sub_industry: null } : {}),
      lease_start_month: leaseMonthToDate(data.lease_start_month),
      is_lease_start_unknown: !!data.is_lease_start_unknown,
      demand_type: data.demand_type || null,
      relocation_area_change: isRelocation ? data.relocation_area_change || null : null,
      new_building: data.new_building?.trim() || '',
      floor_info: data.floor_info?.trim() || null,
      floor: data.floor?.trim() || null,
      sub_market: data.sub_market?.trim() || null,
      district: data.district?.trim() || null,
      building_grade: data.building_grade || null,
      old_address: isRelocation ? data.old_address?.trim() || null : null,
      old_sub_market: isRelocation ? data.old_sub_market?.trim() || null : null,
      old_district: isRelocation ? data.old_district?.trim() || null : null,
      old_building_grade: isRelocation ? data.old_building_grade || null : null,
      area_sqm: data.area_sqm ?? null,
      face_rent: monthlyRent(data.face_rent, faceRentUnit),
      is_face_rent_estimated: data.is_face_rent_estimated === true,
      lease_term_months: data.lease_term_months ?? null,
      fit_out_months: data.fit_out_months ?? null,
      rent_free_months: data.rent_free_months ?? null,
      effective_rent: monthlyRent(data.effective_rent, effectiveRentUnit),
      is_effective_rent_estimated: data.is_effective_rent_estimated === true,
      transaction_date: data.transaction_date || null,
      transaction_year: data.transaction_year,
      transaction_quarter: data.transaction_quarter,
      remarks: data.remarks?.trim() || null,
      is_manual_building: data.is_manual_building,
      is_manual_old_building: data.is_manual_old_building,
      submitter_id: submitter.user_id,
      submitter_name: submitter.name,
    };
  };

  const submissionSignature = () => JSON.stringify([getValues(), currentDraftUiRef.current]);
  const unchangedSinceCheck = (signature: string) => {
    if (!current()) return false;
    if (signature === submissionSignature()) return true;
    setSubmitState('unsaved');
    setSubmitErrorMessage('核对期间内容有变化，请重新提交当前表单。');
    return false;
  };
  const persistTransaction = async (data: LeaseTransactionFormData, payload: LeaseTransaction, signature: string) => {
    if (operationRef.current || !unchangedSinceCheck(signature)) return;
    operationRef.current = 'submitting';
    setSubmitErrorMessage(null);
    setSubmitState('submitting');

    try {
      if (mode === 'edit' && !initialData?.id) {
        setSubmitState('error');
        setSubmitErrorMessage(unconfirmedLeaseRevision);
        return;
      }
      if (stale) throw new Error('正式成交已更新，请重新核对。');
      const revision = cloudEnabled ? await live.prepare(valueFor(getValues())) : null;
      if (!unchangedSinceCheck(signature)) return;
      const result = mode === 'edit' && initialData?.id
        ? await updateTransaction(initialData.id, initialData.transaction_date && !payload.transaction_date
          ? {...payload, transaction_date:''} : payload, userId, initialData.updated_at)
        : revision ? await submitTransaction(payload, revision)
        : await submitTransaction(payload, undefined, { draft_id: task.id, owner_id: userId });
      if (!current()) return;
      if (!result.success || !result.data) {
        setSubmitState('error');
        setSubmitErrorMessage(result.error || '提交失败，请重试。');
        return;
      }

      if (mode === 'edit') {
        if (!unchangedSinceCheck(signature)) return;
        const patch: Partial<LeaseTransaction> = {
          ...payload, new_building: cleanBuildingName(payload.new_building) ?? '', district: cleanDistrict(payload.district),
        };
        if (!initialData?.transaction_date && !payload.transaction_date) delete patch.transaction_date;
        delete patch.submitter_name;
        delete patch.modification_reason;
        if (!initialData?.id || !initialData.updated_at || !matchesLeaseRevision(result.data, {
          p_source_id: initialData.id, p_expected_updated_at: initialData.updated_at,
          p_patch: patch, p_reason: payload.modification_reason,
        }, initialData)) {
          setSubmitState('error');
          setSubmitErrorMessage(unconfirmedLeaseRevision);
          return;
        }
      }

      const recordId = result.data.id;
      if (cloudEnabled) {
        await live.complete(revision, mode === 'create').catch(() => undefined);
        if (!current()) return;
      }
      setLeaseResume(userId, null);
      if (cloudEnabled) {
        if (mode === 'edit') writeLeaseRecovery(userId, null, initialData?.id);
      } else {
        if (mode === 'create') changePaste('');
        writeLeaseRecovery(userId, null, mode === 'edit' ? initialData?.id : undefined);
      }
      if (mode === 'create' && !cloudEnabled) {
        // A committed transaction never waits for legacy draft cleanup.
        void Promise.resolve().then(() => deleteLeaseTransactionDraft(userId, draftSavedAt)).catch(() => undefined);
        setDraftSavedAt(null);
        setDraftUiBaseline('');
      }

      if (mode === 'create') void Promise.resolve().then(() => logAction(userId, 'SUBMIT_LEASE_TRANSACTION', {
        mode,
        recordId,
        company: data.company,
        building: data.new_building,
        area: data.area_sqm,
        district: data.district,
        year: data.transaction_year,
        quarter: data.transaction_quarter,
        target_table: 'lease_transactions',
        target_id: recordId,
        target_name: `${data.company} · ${data.new_building}`,
      })).catch(() => undefined);
      persistRecentBuilding(data.new_building);
      setSubmittedRecord(result.data);
      setSubmitState('submitted');
      setPendingEdit(null);
      setForceSubmit(false);
      forceSubmitRef.current = false;
      // A refresh error cannot revoke the confirmed business receipt.
      try { void Promise.resolve(onSubmitSuccess()).catch(() => undefined); } catch { /* the receipt remains visible */ }
    } catch (error) {
      if (!current()) return;
      console.error('Lease transaction submission failed', error);
      setSubmitState('error');
      setSubmitErrorMessage('提交失败，请重试。当前表单内容仍保留。');
    } finally {
      if (current()) operationRef.current = null;
    }
  };

  const submitValidated = async (data: LeaseTransactionFormData) => {
    if (live.offered || stale) { setSubmitErrorMessage('请先核对草稿与正式记录。'); return; }
    if (!demandOptions.includes(data.demand_type)) {
      setError('demand_type', { type: 'validate', message: '该需求类型已停用，请重新选择。' });
      return;
    }
    if (!validateRentRelationship(data)) return;
    if (mode === 'create' && isOnBehalf && !behalfUserId) {
      setSubmitErrorMessage('选择“代他人填报”后，必须选择被代报人。');
      return;
    }
    const submitter = mode === 'create' && isOnBehalf
      ? brokers.find(broker => broker.user_id === behalfUserId)
      : { user_id: userId, name: userName };
    if (!submitter) {
      setSubmitErrorMessage('尚未核实被代报人，请等待名单加载完成或重新选择。');
      return;
    }
    const signature = submissionSignature();
    const payload = buildPayload(data, submitter);
    if (!forceSubmitRef.current && await findDuplicates(data)) return;
    if (!unchangedSinceCheck(signature)) return;

    if (mode === 'edit' && initialData) {
      const changes = buildLeaseTransactionEditChanges(initialData, payload);
      if (changes.length === 0) {
        setSubmitErrorMessage(null);
        setSubmitState('unchanged');
        setForceSubmit(false);
        forceSubmitRef.current = false;
        return;
      }

      // Ownership is never editable. Preserve older unreported dates unless explicitly cleared.
      payload.submitter_id=initialData.submitter_id;
      payload.submitter_name=initialData.submitter_name;
      setPendingEdit({ data, payload, changes, signature });
      setSubmitState('idle');
      return;
    }

    await persistTransaction(data, payload, signature);
  };

  const invalidSubmit = (formErrors: typeof errors) => {
    const first = Object.entries(formErrors)[0];
    const fieldName = first?.[0];
    if (fieldName && ['lease_term_months', 'fit_out_months', 'rent_free_months', 'remarks'].includes(fieldName) && supplement.current) {
      supplement.current.open = true;
    }
    if (fieldName) window.requestAnimationFrame(() => document.getElementById(fieldName)?.focus());
    setSubmitState('error');
    setSubmitErrorMessage('存在未通过校验的字段。错误已显示在对应字段附近。');
  };

  const continueAdding = () => {
    // The business receipt has already been verified. Never ask a failed
    // draft store for permission, or reuse this receipt for the next deal.
    switchTask(newTask());
    window.requestAnimationFrame(() => document.getElementById('company')?.focus());
  };

  if (!isOpen) return null;

  if (submittedRecord) {
    return (
      <>
        <div className="fixed inset-0 z-[45] bg-slate-950/35" aria-hidden="true" />
        <aside className="fixed inset-y-0 right-0 z-[var(--cd-z-drawer)] flex w-full max-w-xl flex-col border-l border-[#d9e0e8] bg-[#eef2f6] shadow-2xl" aria-label="租赁成交填报结果">
          <div className="flex items-center justify-between border-b border-slate-200 bg-white px-3 py-1.5 sm:px-4">
            <h2 className="flex items-center gap-2 text-sm font-semibold text-slate-900"><CheckCircle2 size={17} className="text-emerald-700" aria-hidden="true" />{mode === 'edit' ? '修改已保存' : '成交已提交'}</h2>
            <button type="button" onClick={onClose} className="flex size-9 shrink-0 items-center justify-center rounded-[var(--cd-radius-md)] text-[var(--cd-color-text-secondary)] max-sm:size-11 pointer-coarse:size-11 transition hover:bg-[var(--cd-color-surface-alt)]" aria-label="返回记录列表"><X size={17} /></button>
          </div>
          <div className="flex flex-1 items-center justify-center p-4">
            <div className="w-full max-w-md rounded-lg bg-white p-5">
              <dl className="divide-y divide-slate-100 text-sm">
                <div className="grid grid-cols-[5rem_minmax(0,1fr)] gap-3 py-2"><dt className="text-slate-600">企业</dt><dd className="break-words font-medium text-slate-900">{submittedRecord.company}</dd></div>
                <div className="grid grid-cols-[5rem_minmax(0,1fr)] gap-3 py-2"><dt className="text-slate-600">楼宇</dt><dd className="break-words text-slate-900">{submittedRecord.new_building}</dd></div>
                <div className="grid grid-cols-[5rem_minmax(0,1fr)] gap-3 py-2"><dt className="text-slate-600">成交面积</dt><dd className="tabular-nums text-slate-900">{submittedRecord.area_sqm == null ? '—' : `${submittedRecord.area_sqm.toLocaleString('zh-CN')} ㎡`}</dd></div>
                <div className="grid grid-cols-[5rem_minmax(0,1fr)] gap-3 py-2"><dt className="text-slate-600">成交时间</dt><dd className="tabular-nums text-slate-900">{[submittedRecord.transaction_year, submittedRecord.transaction_quarter].filter(Boolean).join(' ') || '—'}</dd></div>
              </dl>
              {duplicateCheckUnavailable && <p role="status" className="mt-3 text-sm text-slate-700">本次查重服务暂不可用，可在记录列表核对。</p>}
              <div className="mt-4 flex flex-col gap-2 sm:flex-row sm:justify-end">
                {mode === 'create' && <Button variant="secondary" size="sm" onClick={continueAdding}>继续新增 <ChevronRight size={13} /></Button>}
                <Button size="sm" onClick={onClose}>返回记录列表</Button>
              </div>
            </div>
          </div>
        </aside>
      </>
    );
  }

  return (
    <>
      <div className="fixed inset-0 z-[45] bg-slate-950/35" onClick={requestClose} aria-hidden="true" />
      <aside className="fixed inset-y-0 right-0 z-[var(--cd-z-drawer)] flex w-full max-w-3xl flex-col border-l border-[#d9e0e8] bg-[#eef2f6] shadow-2xl" role="dialog" aria-modal="true" aria-labelledby="lease-entry-title" aria-busy={busy} inert={showLeaveConfirmation || showDuplicate || Boolean(pendingEdit)}>
        <div className="shrink-0 border-b border-slate-200 bg-white px-3 py-1.5 sm:px-4">
          <div className="flex items-center justify-between gap-3">
            <h2 id="lease-entry-title" className="shrink-0 text-[15px] font-semibold text-slate-900">{mode === 'edit' ? '编辑成交记录' : '新增成交记录'}</h2>
            <div className="flex min-h-9 min-w-0 items-center gap-2">
              {cloudEnabled && mode === 'create' && <button type="button" aria-expanded={draftMenu}
                className="flex min-h-9 items-center gap-1 text-[13px] font-medium text-[#003e7e] pointer-coarse:min-h-11"
                onClick={() => setDraftMenu(!draftMenu)}>草稿管理<ChevronRight size={14} className={draftMenu ? '-rotate-90' : 'rotate-90'} /></button>}
              {draftHydrated && !cloudEnabled && <LeaseSaveStatus state={submitState} savedAt={draftSavedAt} />}
              <button type="button" onClick={requestClose} disabled={busy} className="flex size-9 shrink-0 items-center justify-center rounded-[var(--cd-radius-md)] text-[var(--cd-color-text-secondary)] max-sm:size-11 pointer-coarse:size-11 transition hover:bg-[var(--cd-color-surface-alt)] disabled:opacity-50" aria-label="关闭填报"><X size={17} /></button></div>
          </div>
        </div>

        {cloudEnabled && <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 bg-white px-4 py-1 text-sm [&:not(:has(button,span,[role]))]:border-0 [&:not(:has(button,span,[role]))]:py-0">
          <FormDraftPanel draft={live}>
            {mode === 'create' && draftMenu && <>
              <Button type="button" size="sm" variant="secondary" disabled={busy}
                onClick={() => void chooseTask(newTask()).catch(() => setSubmitErrorMessage('本机保存失败，请先导出草稿。'))}>另开一笔</Button>
              <DraftPicker label="继续其他成交" prefix={formDraft('leaseNew')} disabled={busy}
                onSelect={id => chooseTask({ id, checkLegacy: false })} />
            </>}
          </FormDraftPanel>
          {legacy && (draftMenu || mode !== 'create') && <Button type="button" size="sm" variant="secondary" disabled={dirty || busy || live.offered}
            onClick={importLegacy}>载入旧版草稿</Button>}
          {stale && initialData && <div role="alert" className="w-full text-amber-900">
            这份草稿保存后，正式成交已更新。仅带入你改过的字段，请核对后再提交。
            <details><summary>查看当前成交</summary>
              <p>{initialData.company} · {initialData.new_building} · {initialData.area_sqm} ㎡ · {initialData.remarks || '无备注'}</p>
            </details>
            <Button size="sm" variant="secondary" onClick={() => setBasis({
              values: mapLeaseRecordToFormDefaults(initialData), updatedAt: initialData.updated_at ?? null,
            })}>按最新版本继续核对</Button>
          </div>}
        </div>}
        <form onSubmit={event => void handleSubmit(submitValidated, invalidSubmit)(event)} className="flex min-h-0 flex-1 flex-col" autoComplete="off">
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
            {submitError && <div className="sticky top-0 z-20 border-b border-slate-200 bg-white p-2.5"><ValidationMessage severity="error">{submitError}</ValidationMessage></div>}

            {!draftHydrated && <p role="status" className="border-b border-slate-200 bg-white px-4 py-3 text-sm text-slate-600">正在读取云端草稿…</p>}
            {draftReadFailed && (
              <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 bg-white px-4 py-3 text-sm text-rose-700">
                <p role="alert">草稿读取失败。可以继续填写，保存前请确认本次内容。</p>
                {!dirty && <Button type="button" size="sm" variant="secondary" disabled={busy} onClick={() => { setDraftReadFailed(false); setDraftHydrated(false); }}>重新读取草稿</Button>}
              </div>
            )}
            <fieldset disabled={(!draftHydrated && !cloudEnabled) || live.busy || isSubmitting || submitState === 'checking' || submitState === 'submitting'} className="min-w-0">
            {(mode === 'create' || cloudEnabled) && <LeasePasteEntry key={restored.serial} initialReview={restored.review}
              onReview={cloudEnabled ? setReview : undefined} text={pasteText} setText={changePaste} buildings={buildings ?? []} current={field => {
              if(field==='lease_start_month' && getValues('is_lease_start_unknown'))return '未知';
              const v=getValues(field);
              if(v==null||v===''||Number.isNaN(v))return '';
              return displayValue(field,v,field==='face_rent'?faceRentUnit:field==='effective_rent'?effectiveRentUnit:undefined);
            }} apply={items => {
              const selected=new Map(items.map(item=>[item.field,item]));
              const next=(field:Field)=>selected.get(field)?.value??getValues(field);
              if(items.some(i=>i.field.startsWith('old_')||i.field==='relocation_area_change')&&next('demand_type')!=='搬迁')
                return '原址信息仅适用于搬迁，请先核对需求类型。';
              if(selected.has('demand_type')&&next('demand_type')!=='搬迁'&&getValues('old_address'))
                return '已有原址信息，请先在表单核对需求类型。';
              if(['transaction_year','transaction_quarter','transaction_date'].some(f=>selected.has(f as Field))&&next('transaction_date')&&
                !matchesLeasePeriod(String(next('transaction_date')),Number(next('transaction_year')),String(next('transaction_quarter'))))
                return '成交日期与所选年份或季度不一致，请核对。';
              for(const old of [false,true]){
                const key=old?'old_address':'new_building';
                const proposal=selected.get(key);
                const building=proposal?.buildingId?buildings?.find(b=>b.id===proposal.buildingId):undefined;
                if(proposal?.buildingId&&(!building||building.name!==proposal.value||!uniqueNamedBuilding(buildings ?? [],building.name)))return '楼宇档案已更新，请重新识别。';
                const linked: [Field,string][]=[
                  [old?'old_sub_market':'sub_market',building?.submarket||''],
                  [old?'old_district':'district',building?.district||''],
                  [old?'old_building_grade':'building_grade',dbGradeToFormGrade(building?.grade)],
                ];
                for(const [field,official] of linked){
                  if(building&&selected.has(field)&&next(field)!==official)return labels[field]+'与楼宇档案不一致，请核对。';
                  if(!proposal&&selected.has(field)&&(old?oldBuildingLocked:buildingLocked)&&getValues(field)!==next(field))
                    return labels[field]+'由楼宇档案带出，请先核对楼宇。';
                }
              }
              const order:Field[]=['demand_type','new_building','old_address','transaction_year','transaction_quarter','transaction_date'];
              const rank=(f:Field)=>order.includes(f)?order.indexOf(f):order.length;
              for(const item of [...items].sort((a,b)=>rank(a.field)-rank(b.field))){
                const {field,value}=item;
                if(field==='old_address'||field==='new_building'){
                  const old=field==='old_address';
                  if (!item.buildingId && String(value).trim() === getValues(field)?.trim()) continue;
                  if(old){setOldAddressUnknown(false);setOldSubmarketUnknown(false);setOldDistrictUnknown(false);setOldGradeUnknown(false);}
                  if(item.buildingId){ selectBuilding(item.buildingId,old);continue; }
                  enableManual(old);
                }
                if(field==='lease_start_month')setValue('is_lease_start_unknown',false,{shouldDirty:true});
                if(field==='face_rent'&&item.unit)setFaceRentUnit(item.unit);
                if(field==='effective_rent'&&item.unit)setEffectiveRentUnit(item.unit);
                if(field==='floor')setFloorUnknown(false);
                if(field==='floor_info')setFloorInfoUnknown(false);
                if(field==='old_sub_market')setOldSubmarketUnknown(false);
                if(field==='old_district')setOldDistrictUnknown(false);
                if(field==='old_building_grade')setOldGradeUnknown(false);
                setValue(field,value,{shouldDirty:true,shouldValidate:true});
              }
              return undefined;
            }} />}
            <Section title="企业信息与需求类型" action={mode === 'create' && (
                <label className="flex cursor-pointer items-center gap-2 text-[13px] font-medium text-slate-700"><input type="checkbox" checked={isOnBehalf} onChange={(event) => { setIsOnBehalf(event.target.checked); if (!event.target.checked) setBehalfUserId(''); }} className="h-3.5 w-3.5 rounded border-slate-300 text-[#003e7e]" />代他人填报</label>
            )}>
                {isOnBehalf && <div className="mb-2 max-w-xs"><label htmlFor="behalf-user" className="mb-1 block text-sm font-medium text-zinc-600">被代报人<RequiredMark /></label><SearchableSelect id="behalf-user" value={behalfUserId} onChange={setBehalfUserId} options={brokers.map((broker) => ({ value: broker.user_id, label: broker.name }))} placeholder="选择被代报人" /></div>}
              <div className="grid grid-cols-2 gap-x-3 gap-y-2 md:grid-cols-3 [&>*:nth-child(2)]:max-md:col-span-full">
                <div className="min-w-0 col-span-2">
                  {mode === 'create' ? (
                    <LeaseCompanyField key={restored.serial} initial={restored.company} onMatch={cloudEnabled ? setCompany : undefined} control={control} enabled={draftHydrated || cloudEnabled}
                      canApplySuggestion={canApplySuggestion}
                      applySuggestion={(field, value) => {
                        if (canApplySuggestion(field, value) && !getValues(field)) setValue(field, value, { shouldDirty: true, shouldValidate: true });
                      }} />
                  ) : (
                    <FormField name="company" label="企业名称" type="text" placeholder="请输入企业名称" register={register} error={errors.company} required />
                  )}
                </div>
                <CompanyRegistryField key={restored.serial} initial={restored.registry} onMatch={cloudEnabled ? setRegistry : undefined} control={control} enabled={draftHydrated || cloudEnabled} />
                <FormField name="enterprise_type" label="企业类型" type="select" options={['央国企','外企','民企','其他']} register={register} control={control} error={errors.enterprise_type} required />
                <FormField name="demand_type" label="需求类型" labelAction={<LeaseDemandHelp />} type="select" options={demandOptions} register={register} control={control} error={errors.demand_type} required />
                {demandType === '搬迁' && <FormField name="relocation_area_change" label="搬迁面积变化" type="select" options={['缩减面积','扩大面积','面积不变','未知']} register={register} control={control} error={errors.relocation_area_change} required />}
              </div>
            </Section>

            <Section title="交易楼宇信息">
              <div className="grid grid-cols-1 gap-x-3 gap-y-2 min-[370px]:grid-cols-2 md:grid-cols-3 [&>*]:min-w-0">
                <div className="col-span-full md:col-span-1"><label className="mb-1 block text-sm font-medium text-zinc-600" htmlFor="new_building">交易楼宇<RequiredMark /></label>{buildingsLoading ? <div className="min-h-9 rounded-md border border-zinc-200 bg-zinc-50 px-2.5 py-2 text-sm text-zinc-400">正在加载楼宇列表…</div> : manualBuilding ? <input {...register('new_building')} id="new_building" className="min-h-9 w-full rounded-md border border-zinc-300 px-2.5 text-sm outline-none focus:border-[#003e7e]" placeholder="手动输入楼宇名称" /> : <SearchableSelect id="new_building" listPlacement="inline" value={uniqueNamedBuilding(buildings ?? [], selectedBuilding || '')?.id || ''} onChange={(value) => selectBuilding(value)} options={buildingOptions} matches={matchesBuildingChoice} locked={buildingLocked} onClear={() => clearBuilding()} placeholder="搜索楼宇名称…" />}{!manualBuilding ? <button type="button" onClick={() => enableManual()} className="mt-1 text-sm font-medium text-[#003e7e]">未匹配到？手动录入</button> : <button type="button" onClick={() => clearBuilding()} className="mt-1 text-sm font-medium text-[#003e7e]">返回实体选择</button>}{errors.new_building && <p className="mt-1 text-sm text-rose-600">{errors.new_building.message}</p>}</div>
                {recentBuildings.length > 0 && !manualBuilding && !buildingLocked && <div className="col-span-full md:col-span-2"><span className="mb-1 block text-sm font-medium text-zinc-600">最近使用</span><div className="flex flex-wrap gap-1">{recentBuildings.filter(name => uniqueNamedBuilding(buildings ?? [], name)).map((name) => <button key={name} type="button" onClick={() => { const match = uniqueNamedBuilding(buildings ?? [], name); if (match) selectBuilding(match.id); }} className="max-w-52 truncate rounded-[4px] border border-zinc-200 bg-zinc-50 px-2 py-1 text-sm text-zinc-600 hover:border-[#003e7e]/30 hover:text-[#003e7e]">{name}</button>)}</div></div>}
                <div><label className="mb-1 block text-sm font-medium text-zinc-600">子市场<RequiredMark /></label>{buildingLocked ? <input {...register('sub_market')} id="sub_market" readOnly className="min-h-9 w-full rounded-md border border-zinc-200 bg-zinc-50 px-2.5 text-sm text-zinc-600" /> : <SearchableSelect value={selectedSubMarket || ''} onChange={(value) => setValue('sub_market', value, { shouldDirty: true, shouldValidate: true })} options={submarkets} placeholder="请选择" />}{errors.sub_market && <p className="mt-1 text-sm text-rose-600">{errors.sub_market.message}</p>}</div>
                <div><label className="mb-1 block text-sm font-medium text-zinc-600">区域<RequiredMark /></label><input {...register('district')} id="district" readOnly={buildingLocked} className={`min-h-9 w-full rounded-md border px-2.5 text-sm outline-none focus:border-[#003e7e] ${buildingLocked ? 'border-zinc-200 bg-zinc-50 text-zinc-600' : 'border-zinc-300 bg-white'}`} placeholder="如：朝阳区" />{errors.district && <p className="mt-1 text-sm text-rose-600">{errors.district.message}</p>}</div>
                <div><label className="mb-1 block text-sm font-medium text-zinc-600">楼宇等级<RequiredMark /></label>{buildingLocked ? <input {...register('building_grade')} id="building_grade" readOnly className="min-h-9 w-full rounded-md border border-zinc-200 bg-zinc-50 px-2.5 text-sm text-zinc-600" /> : <SearchableSelect value={selectedBuildingGrade || ''} onChange={(value) => setValue('building_grade', value as LeaseTransactionFormData['building_grade'], { shouldDirty: true, shouldValidate: true })} options={['甲级','乙级','产业园','其他']} placeholder="请选择" />}{errors.building_grade && <p className="mt-1 text-sm text-rose-600">{errors.building_grade.message}</p>}</div>
                <div><label className="mb-1 block text-sm font-medium text-zinc-600">楼座<RequiredMark /></label><div className="flex gap-1.5"><input {...register('floor_info')} id="floor_info" disabled={floorInfoUnknown} className="min-h-9 min-w-0 flex-1 rounded-md border border-zinc-300 px-2.5 text-sm disabled:bg-zinc-100" placeholder={floorInfoUnknown ? '未知' : '如：A座'} /><label className="flex items-center gap-1 text-sm text-zinc-500"><input type="checkbox" checked={floorInfoUnknown} onChange={(event) => { setFloorInfoUnknown(event.target.checked); setValue('floor_info', event.target.checked ? '未知' : '', { shouldDirty: true, shouldValidate: true }); }} />未知</label></div>{errors.floor_info && <p className="mt-1 text-sm text-rose-600">{errors.floor_info.message}</p>}</div>
                <div><label className="mb-1 block text-sm font-medium text-zinc-600">楼层<RequiredMark /></label><div className="flex gap-1.5"><input {...register('floor')} id="floor" disabled={floorUnknown} className="min-h-9 min-w-0 flex-1 rounded-md border border-zinc-300 px-2.5 text-sm disabled:bg-zinc-100" placeholder={floorUnknown ? '未知' : '如：15'} /><label className="flex items-center gap-1 text-sm text-zinc-500"><input type="checkbox" checked={floorUnknown} onChange={(event) => { setFloorUnknown(event.target.checked); setValue('floor', event.target.checked ? '未知' : '', { shouldDirty: true, shouldValidate: true }); }} />未知</label></div>{errors.floor && <p className="mt-1 text-sm text-rose-600">{errors.floor.message}</p>}</div>
              </div>
            </Section>

            {demandType === '搬迁' && <Section title="原址信息"><div className="grid grid-cols-1 gap-x-3 gap-y-2 sm:grid-cols-2 md:grid-cols-4">
              <div><label className="mb-1 block text-sm font-medium text-zinc-600" htmlFor="old_address">原址楼宇<RequiredMark /></label>{oldAddressUnknown ? <input value="未知" readOnly className="min-h-9 w-full rounded-md border border-zinc-200 bg-zinc-50 px-2.5 text-sm" /> : manualOldBuilding ? <input {...register('old_address')} id="old_address" className="min-h-9 w-full rounded-md border border-zinc-300 px-2.5 text-sm" placeholder="手动输入原址楼宇" /> : <SearchableSelect id="old_address" listPlacement="inline" value={uniqueNamedBuilding(buildings ?? [], selectedOldBuilding || '')?.id || ''} onChange={(value) => selectBuilding(value, true)} options={buildingOptions} matches={matchesBuildingChoice} locked={oldBuildingLocked} onClear={() => clearBuilding(true)} placeholder="搜索原址楼宇…" />}<div className="mt-1 flex items-center justify-between gap-2"><button type="button" disabled={oldAddressUnknown} onClick={() => manualOldBuilding ? clearBuilding(true) : enableManual(true)} className="text-sm font-medium text-[#003e7e] disabled:text-zinc-300">{manualOldBuilding ? '返回实体选择' : '手动录入'}</button><label className="flex items-center gap-1 text-sm text-zinc-500"><input type="checkbox" checked={oldAddressUnknown} onChange={(event) => { const checked = event.target.checked; setOldAddressUnknown(checked); setValue('old_address', checked ? '未知' : '', { shouldDirty: true, shouldValidate: true }); if (checked && !getValues('old_district')) { setOldDistrictUnknown(true); setValue('old_district', '未知', { shouldDirty: true }); } }} />未知</label></div>{errors.old_address && <p className="mt-1 text-sm text-rose-600">{errors.old_address.message}</p>}</div>
              <div><label className="mb-1 block text-sm font-medium text-zinc-600">原址子市场<RequiredMark /></label>{oldSubmarketUnknown ? <input value="未知" readOnly className="min-h-9 w-full rounded-md border border-zinc-200 bg-zinc-50 px-2.5 text-sm" /> : oldBuildingLocked ? <input {...register('old_sub_market')} id="old_sub_market" readOnly className="min-h-9 w-full rounded-md border border-zinc-200 bg-zinc-50 px-2.5 text-sm" /> : <SearchableSelect value={selectedOldSubMarket || ''} onChange={(value) => setValue('old_sub_market', value, { shouldDirty: true, shouldValidate: true })} options={submarkets} placeholder="请选择" />}<label className="mt-1 flex items-center gap-1 text-sm text-zinc-500"><input type="checkbox" checked={oldSubmarketUnknown} onChange={(event) => { setOldSubmarketUnknown(event.target.checked); setValue('old_sub_market', event.target.checked ? '未知' : '', { shouldDirty: true, shouldValidate: true }); }} />未知</label>{errors.old_sub_market && <p className="mt-1 text-sm text-rose-600">{errors.old_sub_market.message}</p>}</div>
              <div><label className="mb-1 block text-sm font-medium text-zinc-600">原址区域<RequiredMark /></label><div className="flex gap-1.5"><input {...register('old_district')} id="old_district" disabled={oldDistrictUnknown} readOnly={oldBuildingLocked} className="min-h-9 min-w-0 flex-1 rounded-md border border-zinc-300 px-2.5 text-sm disabled:bg-zinc-100" placeholder="如：朝阳区" /><label className="flex items-center gap-1 text-sm text-zinc-500"><input type="checkbox" checked={oldDistrictUnknown} onChange={(event) => { setOldDistrictUnknown(event.target.checked); setValue('old_district', event.target.checked ? '未知' : '', { shouldDirty: true, shouldValidate: true }); }} />未知</label></div>{errors.old_district && <p className="mt-1 text-sm text-rose-600">{errors.old_district.message}</p>}</div>
              <div><label className="mb-1 block text-sm font-medium text-zinc-600">原址等级<RequiredMark /></label>{oldGradeUnknown ? <input value="未知" readOnly className="min-h-9 w-full rounded-md border border-zinc-200 bg-zinc-50 px-2.5 text-sm" /> : oldBuildingLocked ? <input {...register('old_building_grade')} id="old_building_grade" readOnly className="min-h-9 w-full rounded-md border border-zinc-200 bg-zinc-50 px-2.5 text-sm" /> : <SearchableSelect value={selectedOldBuildingGrade || ''} onChange={(value) => setValue('old_building_grade', value as LeaseTransactionFormData['old_building_grade'], { shouldDirty: true, shouldValidate: true })} options={['甲级','乙级','产业园','其他']} placeholder="请选择" />}<label className="mt-1 flex items-center gap-1 text-sm text-zinc-500"><input type="checkbox" checked={oldGradeUnknown} onChange={(event) => { setOldGradeUnknown(event.target.checked); setValue('old_building_grade', event.target.checked ? '未知' : '', { shouldDirty: true, shouldValidate: true }); }} />未知</label>{errors.old_building_grade && <p className="mt-1 text-sm text-rose-600">{errors.old_building_grade.message}</p>}</div>
            </div></Section>}

            <Section title="成交核心数据">
              <div className="grid grid-cols-1 gap-x-3 gap-y-2 sm:grid-cols-2 md:grid-cols-3">
                <FormField name="area_sqm" label="租赁面积 (㎡)" type="number" placeholder="如：500" register={register} error={errors.area_sqm} required />
                <div><div className="flex items-end gap-1.5"><div className="min-w-0 flex-1"><FormField name="face_rent" label={`表面租金 (元/㎡/${faceRentUnit === 'daily' ? '天' : '月'})`} type="number" placeholder={faceRentUnit === 'daily' ? '如：5' : '如：150'} register={register} error={errors.face_rent} required /></div><button type="button" onClick={() => setFaceRentUnit((unit) => unit === 'daily' ? 'monthly' : 'daily')} className="mb-[1px] min-h-9 rounded-md border border-zinc-200 bg-zinc-50 px-2 text-sm font-semibold text-zinc-600">{faceRentUnit === 'daily' ? '日' : '月'} ⇄</button></div><label className="mt-1 flex items-center gap-1 text-sm text-zinc-500"><input type="checkbox" {...register('is_face_rent_estimated')} />预估值</label></div>
                <div><div className="flex items-end gap-1.5"><div className="min-w-0 flex-1"><FormField name="effective_rent" label={`有效租金 (元/㎡/${effectiveRentUnit === 'daily' ? '天' : '月'})`} type="number" placeholder={effectiveRentUnit === 'daily' ? '如：4.5' : '如：135'} register={register} error={errors.effective_rent} required /></div><button type="button" onClick={() => setEffectiveRentUnit((unit) => unit === 'daily' ? 'monthly' : 'daily')} className="mb-[1px] min-h-9 rounded-md border border-zinc-200 bg-zinc-50 px-2 text-sm font-semibold text-zinc-600">{effectiveRentUnit === 'daily' ? '日' : '月'} ⇄</button></div><label className="mt-1 flex items-center gap-1 text-sm text-zinc-500"><input type="checkbox" {...register('is_effective_rent_estimated')} />预估值</label></div>
              </div>
            </Section>

            <Section title="成交与起租时间">
              <div className="grid grid-cols-1 gap-x-3 gap-y-2 min-[370px]:grid-cols-2 md:grid-cols-4 [&>*]:min-w-0">
                <label className="block text-sm font-medium text-zinc-700">成交日期
                  <input type="date" className="mt-1 block min-h-10 w-full min-w-0 rounded-md border border-slate-300 bg-white px-2" aria-invalid={!!errors.transaction_date} {...register('transaction_date')}/>
                  {errors.transaction_date && <span role="alert" className="text-sm text-rose-700">{errors.transaction_date.message}</span>}
                </label>
                <div><label className="mb-1 block text-sm font-medium text-zinc-600" htmlFor="transaction_year">成交年份<RequiredMark /></label><SearchableSelect id="transaction_year" aria-invalid={Boolean(errors.transaction_year)} aria-describedby={errors.transaction_year ? 'transaction_year-error' : undefined} value={String(selectedYear || '')} onChange={(value) => setValue('transaction_year', Number(value), { shouldDirty: true, shouldValidate: true })} options={availableYears.map((year) => ({ value: String(year), label: String(year) }))} placeholder="年份" />{errors.transaction_year && <p id="transaction_year-error" className="mt-1 text-sm text-rose-600">{errors.transaction_year.message}</p>}</div>
                <div><label className="mb-1 block text-sm font-medium text-zinc-600" htmlFor="transaction_quarter">成交季度<RequiredMark /></label><SearchableSelect id="transaction_quarter" aria-invalid={Boolean(errors.transaction_quarter)} aria-describedby={errors.transaction_quarter ? 'transaction_quarter-error' : undefined} value={selectedQuarter || ''} onChange={(value) => setValue('transaction_quarter', value, { shouldDirty: true, shouldValidate: true })} options={availableQuarters} placeholder="季度" disabled={!selectedYear} />{errors.transaction_quarter && <p id="transaction_quarter-error" className="mt-1 text-sm text-rose-600">{errors.transaction_quarter.message}</p>}</div>
                <LeaseStartField month={startMonth ?? ''} unknown={!!startUnknown} error={errors.lease_start_month?.message}
                  onChange={(month, unknown) => {
                    setValue('is_lease_start_unknown', unknown, { shouldDirty: true });
                    setValue('lease_start_month', month, { shouldDirty: true, shouldValidate: true });
                  }} />
              </div>
            </Section>
            <details ref={supplement} className="bg-white px-3 sm:px-4">
              <summary className="cursor-pointer py-3 text-sm font-semibold text-slate-800">
                补充信息 <span className="ml-1 text-xs font-normal text-slate-600">租期、免租期、装修期及备注</span>
              </summary>
              <div className="grid grid-cols-1 gap-x-3 gap-y-2 pb-3 min-[370px]:grid-cols-3">
                <FormField name="lease_term_months" label="租期 (月)" type="number" placeholder="如：36" register={register} error={errors.lease_term_months} />
                <FormField name="fit_out_months" label="装修期 (月)" type="number" placeholder="如：2" register={register} error={errors.fit_out_months} />
                <FormField name="rent_free_months" label="免租期 (月)" type="number" placeholder="如：1" register={register} error={errors.rent_free_months} />
                <div className="col-span-full"><FormField name="remarks" label="备注" type="textarea" placeholder="代理行、业主租赁策略变化、企业客户重要情况等" register={register} error={errors.remarks} /></div>
              </div>
            </details>

            </fieldset>
          </div>
          {duplicateCheckUnavailable && !pendingEdit && <p role="status" className="shrink-0 bg-white px-4 py-2 text-sm text-slate-700 sm:px-5">{duplicateCheckNotice}</p>}
          <DataEntryToolbar className="shrink-0 max-sm:[&_button]:min-h-11 max-sm:[&_button]:min-w-11 pointer-coarse:[&_button]:min-h-11 pointer-coarse:[&_button]:min-w-11" leading={errorCount ? <div className="text-sm font-semibold text-rose-700">{errorCount} 个字段需要检查</div> : <span className="text-xs text-slate-600">带 * 的字段为必填项</span>}>
            <Button type="button" variant="secondary" size="sm" onClick={requestClose} disabled={busy}>取消</Button>
            {mode === 'create' && <Button type="button" variant="secondary" size="sm" onClick={() => { void saveDraft(); }} disabled={!draftHydrated || busy}>{submitState === 'saving' && <Loader2 size={13} className="animate-spin" />}{submitState === 'draftError' ? '重试保存草稿' : '保存草稿'}</Button>}
            <Button type="submit" size="sm" disabled={busy || stale || live.offered || (!draftHydrated && !cloudEnabled)}>{(isSubmitting || submitState === 'submitting') && <Loader2 size={13} className="animate-spin" />}{submitError && submitState === 'error' && !errorCount ? '重试' : mode === 'edit' ? '更新记录' : '提交记录'}</Button>
          </DataEntryToolbar>
        </form>
      </aside>

      <Dialog
        open={showLeaveConfirmation}
        onOpenChange={(open) => { if (!busy && !operationRef.current) setShowLeaveConfirmation(open); }}
        title="未保存的修改"
        dismissible={!busy}
        footer={<>
          <Button className="min-h-11" variant="secondary" disabled={busy} onClick={() => setShowLeaveConfirmation(false)}>继续编辑</Button>
          {cloudEnabled ? <Button className="min-h-11" disabled={busy} onClick={async () => {
            try { await live.waitLocal(); setShowLeaveConfirmation(false); onClose(); }
            catch { setSubmitErrorMessage('本机保存失败，请先导出草稿。'); }
          }}>保留草稿并关闭</Button> : <Button className="min-h-11" variant="danger" disabled={busy} onClick={() => { if (operationRef.current) return;
            if (mode === 'create') changePaste('');
            writeLeaseRecovery(userId, null, mode === 'edit' ? initialData?.id : undefined);
            setLeaseResume(userId, null);
            setShowLeaveConfirmation(false);
            onClose(); }}>放弃修改并关闭</Button>}
          {mode === 'create' && !cloudEnabled && <Button className="min-h-11" disabled={busy || !draftHydrated} onClick={async () => { if (await saveDraft()) { setShowLeaveConfirmation(false); onClose(); } }}>保存草稿并关闭</Button>}
        </>}
      >
        <p className="text-sm text-[var(--cd-color-text-secondary)]">{cloudEnabled ? '关闭后保留草稿，正式成交记录保持原样。' : mode === 'create' ? '关闭会丢失尚未保存的修改，已保存的云端草稿仍会保留。' : '关闭会丢失本次修改，正式成交记录保持原样。'}</p>
        {submitError && <ValidationMessage severity="error">{submitError}</ValidationMessage>}
      </Dialog>
      {showDuplicate && <DuplicateDialog current={getValues()} duplicates={duplicates} onCancel={() => { setShowDuplicate(false); setForceSubmit(false); forceSubmitRef.current = false; setSubmitState('unsaved'); }} onConfirm={() => { setShowDuplicate(false); setForceSubmit(true); forceSubmitRef.current = true; void handleSubmit(submitValidated, (formErrors) => { setForceSubmit(false); forceSubmitRef.current = false; invalidSubmit(formErrors); })(); }} />}

      {pendingEdit && (
        <EditConfirmationDialog reason={reason} setReason={setReason}
          recordLabel={`${initialData?.company || '成交记录'} · ${initialData?.new_building || '未标记楼宇'}`}
          changes={pendingEdit.changes}
          duplicateCheckUnavailable={duplicateCheckUnavailable}
          onCancel={() => {
            setPendingEdit(null);
            setForceSubmit(false);
            forceSubmitRef.current = false;
            setSubmitState('unsaved');
          }}
          onConfirm={(reason) => {
            const pending = pendingEdit;
            const payload = reason ? { ...pending.payload, modification_reason: reason } : pending.payload;
            setPendingEdit(null);
            setForceSubmit(false);
            forceSubmitRef.current = false;
            void persistTransaction(pending.data, payload, pending.signature);
          }}
        />
      )}
    </>
  );
}

function supportsMonthInput() {
  const probe = document.createElement('input');
  probe.type = 'month';
  return probe.type === 'month';
}

function LeaseStartField({ month, unknown, error, onChange }: {
  month: string; unknown: boolean; error?: string;
  onChange: (month: string, unknown: boolean) => void;
}) {
  const [native] = React.useState(() => typeof document === 'undefined' || supportsMonthInput());
  const [year, part] = month.split('-');
  const currentYear = new Date().getFullYear();
  const years = Array.from({ length: 151 }, (_, i) => String(currentYear - 75 + i));
  if (year && !years.includes(year)) years.push(year);
  const style = 'min-h-9 min-w-0 flex-1 rounded-md border border-zinc-300 px-2 text-sm disabled:bg-zinc-100';
  return <div className="min-w-0">
    <label className="mb-1 block text-sm font-medium text-zinc-600" htmlFor="lease_start_month">起租时间<RequiredMark /></label>
    <div className="flex gap-1.5">
      {unknown ? <input id="lease_start_month" className={style} disabled value="未知" readOnly /> :
        native ? <input id="lease_start_month" className={style} type="month" value={month} aria-invalid={!!error}
          onChange={event => onChange(event.target.value, false)} /> :
        <>
          <select id="lease_start_month" aria-label="起租年份" className={style} value={year}
            onChange={event => onChange([event.target.value, part].join('-').replace(/^-$/, ''), false)}>
            <option value="">年</option>
            {years.map(value => <option key={value}>{value}</option>)}
          </select>
          <select aria-label="起租月份" className={style} value={part ?? ''}
            onChange={event => onChange([year, event.target.value].join('-').replace(/^-$/, ''), false)}>
            <option value="">月</option>
            {Array.from({ length: 12 }, (_, i) => <option key={i} value={String(i+1).padStart(2, '0')}>{i+1}月</option>)}
          </select>
        </>}
      <label className="flex items-center gap-1 text-sm text-zinc-500">
        <input type="checkbox" aria-label="起租时间未知" checked={unknown} onChange={event => onChange('', event.target.checked)} />未知
      </label>
    </div>
    {error && <p role="alert" className="mt-1 text-sm text-rose-600">{error}</p>}
  </div>;
}
