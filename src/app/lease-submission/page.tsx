'use client';
import { formatLeaseStartMonth } from './leaseEntryModel';

import { useDraftTarget } from '@/src/hooks/useDraftTarget';
import { useFormDraft } from '@/src/hooks/useFormDraft'
import { FormDraftPanel } from '@/src/components/drafts/FormDraftPanel'
import { formDraft } from '@/src/lib/drafts/registry'
import { LeaseExpiryLink } from '@/src/components/lease/LeaseExpiryLink';
import { BrokerSearchLink } from '@/src/components/BrokerSearchLink';
import * as React from 'react';
import { getLeaseResume, setLeaseResume } from './leaseResume';
import dynamic from 'next/dynamic';
import { formatLeaseRent } from '@/src/utils/formatLeaseRent';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Building2, Edit2, Gift, Plus, RotateCcw } from 'lucide-react';

import { getSessionFast } from '@/src/services/Auth';
import { getAllBrokers, getAllSubmissions, getMySubmissions, searchMySubmissions, getWeeklyProgress, readOwnLeaseForRecovery } from '@/src/services/leaseTransactionSubmitService';
import { logAction } from '@/src/utils/audit';
import { discardUnsentLeaseTransfer, getPendingLeaseTransfers, LeaseTransferError, prepareLeaseTransfer, submitLeaseTransfer } from '@/src/services/leaseTransferService';
import type { LeaseTransferRecord, PendingLeaseTransfer } from '@/src/services/leaseTransferService';
import { getImpersonationTargetUserId } from '@/src/services/impersonationHeaders';
import { useImpersonation } from '@/src/contexts/ImpersonationContext';
import { canViewLeaseTeamSubmissions, canWriteBusinessData, isUserAdmin } from '@/src/utils/accessControl';
import { retryAsync } from '@/src/utils/retryAsync';
import { MaskedCell } from '@/src/components/demo';
import { ValidationMessage } from '@/src/components/data-entry/ValidationMessage';
import { LeasePagination } from './components/LeasePagination';
import { useLeaseTableScroll } from './components/useLeaseTableScroll';
import { SubmissionDetailTable } from './components/SubmissionDetailTable';
import { ReadonlyCompanyRegistry } from './components/ReadonlyCompanyRegistry';
import { BuildingDealsDrawer } from './components/BuildingDealsDrawer';
import type { LeaseTransaction, WeeklyProgress } from '@/src/types/lease-transaction';
import { AppHeader, Badge, Button, Dialog, LoadingState } from '@/src/components/ui';
import { useDocumentTitle } from '@/src/hooks/useDocumentTitle';

const LeaseTransactionForm = dynamic(
  () => import('./components/LeaseTransactionForm').then((module) => module.LeaseTransactionForm),
  {
    ssr: false,
    loading: () => <div role="status" className="fixed inset-0 z-50 flex items-center justify-center bg-black/30"><LoadingState label="正在打开成交表单" rows={0} /></div>,
  },
);

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : '网络请求失败，请稍后重试';
}

function usePersonalRead<T>(read: (userId: string) => Promise<T>) {
  const [state, setState] = React.useState<{ userId: string; data: T | null; pending: boolean; error: string | null }>({
    userId: '', data: null, pending: true, error: null,
  });
  const generation = React.useRef(0);
  React.useEffect(() => () => { generation.current += 1; }, []);

  const load = React.useCallback(async (userId: string) => {
    if (!userId) return;
    const request = ++generation.current;
    setState(previous => ({ userId, data: previous.userId === userId ? previous.data : null, pending: true, error: null }));
    try {
      const data = await retryAsync(() => read(userId), { attempts: 3, baseDelayMs: 250, shouldRetry: () => request === generation.current });
      if (request === generation.current) setState({ userId, data, pending: false, error: null });
    } catch (error) {
      if (request === generation.current) setState(previous => ({ ...previous, pending: false, error: errorMessage(error) }));
    }
  }, [read]);

  return { ...state, load };
}

interface HistoryProps {
  items: LeaseTransaction[] | null;
  pending: boolean;
  userName: string;
  canWrite: boolean;
  onEdit: (record: LeaseTransaction) => void;
  onTransfer: (record: LeaseTransaction) => void;
}

function localSearchKey(text: string) {
  return text.toLowerCase().replace(/[\s()（）\[\]［］【】%_\\]/g,'')
    .replace(/北京市?|股份有限公司|有限责任公司|有限公司|集团|科技|发展|有限|公司|co\.|ltd\.?/g,'');
}

function MySubmissionTable({ items: recent, pending, userName, canWrite, onEdit, onTransfer }: HistoryProps) {
  const [draft,setDraft] = React.useState('');
  const [composing,setComposing] = React.useState(false);
  const [result,setResult] = React.useState<{query:string;rows:LeaseTransaction[] | null;source:typeof recent} | null>(null);
  const query = draft.trim();
  React.useEffect(() => {
    if (!query || composing) return;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const rows = await searchMySubmissions(query,controller.signal);
        if (!controller.signal.aborted) setResult({query,rows,source:recent});
      } catch {
        if (!controller.signal.aborted) setResult({query,rows:null,source:recent});
      }
    },220);
    return () => { window.clearTimeout(timer); controller.abort(); };
  },[query,composing,recent]);
  const match = result?.query===query && result.source===recent ? result : null;
  const items = React.useMemo(() => {
    if (!query) return recent;
    if (match?.rows) return match.rows;
    const terms = query.split(/\s+/).map(localSearchKey).filter(Boolean);
    return recent?.filter(row => {
      const key = localSearchKey([row.company,row.new_building,row.sub_market,row.district,row.remarks].join('|'));
      return terms.length>0 && terms.every(term=>key.includes(term));
    }) ?? null;
  },[recent,query,match]);
  const [page, setPage] = React.useState(1);
  const [pageSize, setPageSize] = React.useState(20);
  const { ref: scrollRef, requestScroll } = useLeaseTableScroll(page, pageSize, { visible: Boolean(items?.length) });
  const totalPages = Math.max(1, Math.ceil((items?.length ?? 0) / pageSize));
  const current = React.useMemo(() => items?.slice((page - 1) * pageSize, page * pageSize) ?? [], [items, page, pageSize]);

  // Clamp before committing the render so a shorter result never paints an empty last page.
  if (page > totalPages) setPage(totalPages);

  return (
    <section className="rounded-lg border border-[#d9e0e8] bg-white shadow-[0_1px_3px_rgba(23,32,51,0.04)]" aria-label="我的提交记录" aria-busy={pending}>
      <div className={`flex min-h-14 flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-3 sm:px-5 ${items?.length ? 'border-b border-slate-200/80' : ''}`}>
        <div>
          <h2 className="text-[13px] font-semibold text-slate-900">我的提交记录</h2>
          <p className="mt-0.5 text-xs text-slate-600">{userName || '用户'}{items ? ` · 共 ${items.length} 条成交记录` : ''}</p>
        </div>
        <input type="search" value={draft} maxLength={200} aria-label="搜索我的提交" placeholder="搜索企业、楼宇、区域或备注"
          onCompositionStart={() => setComposing(true)} onCompositionEnd={() => setComposing(false)}
          onChange={event => { setDraft(event.target.value); setPage(1); setResult(null); }}
          className="min-h-10 w-full rounded-md border border-slate-300 px-3 text-sm text-slate-900 placeholder:text-slate-500 focus:border-[var(--cd-color-brand)] focus:outline-none focus:ring-2 focus:ring-[var(--cd-color-focus)] sm:w-72" />
        <span role="status" className="text-xs text-slate-600 empty:hidden">{query
          ? !match ? '搜索中…' : !match.rows ? '搜索暂不可用，仅筛选近期记录' : !items?.length ? '没有匹配的成交' : ''
          : items?.length===0 ? '暂无提交记录' : ''}</span>
      </div>
      {!items ? (
        <div className="px-4 py-4 text-xs text-slate-500">{pending ? '正在加载提交记录…' : '暂时无法显示提交记录'}</div>
      ) : items.length > 0 && (
        <div ref={scrollRef} className="overflow-x-auto overflow-y-visible min-[1150px]:overflow-x-clip">
          <table className="w-full min-w-[900px] text-[13px]">
            <thead className="sticky top-[calc(var(--simulation-height,0px)+var(--cd-header-height)+1px)] z-10 bg-slate-50 text-xs text-slate-500">
              <tr>{['公司','楼宇','面积 (㎡)','净有效租金','成交年份','成交季度','起租时间','提交日期','操作'].map((label, index) => <th key={label} className={`border-b border-slate-200 px-3 py-2.5 font-semibold ${index >= 2 && index <= 3 ? 'text-right' : index >= 4 ? 'text-center' : 'text-left'}`}>{label}</th>)}</tr>
            </thead>
            <tbody>{current.map((item, index) => (
              <tr key={item.id ?? index} className="border-b border-slate-100 last:border-0 transition-colors hover:bg-slate-50/70">
                <td className="max-w-48 truncate px-3 py-2.5 font-medium text-slate-900"><MaskedCell masked>{item.company || '—'}</MaskedCell></td>
                <td className="max-w-48 truncate px-3 py-2.5 text-slate-600"><MaskedCell masked>{item.new_building || '—'}</MaskedCell></td>
                <td className="px-3 py-2.5 text-right tabular-nums text-slate-700">{item.area_sqm?.toLocaleString('zh-CN') ?? '—'}</td>
                <td className="px-3 py-2.5 text-right tabular-nums font-medium text-[#003e7e]">{formatLeaseRent(item.effective_rent)}</td>
                <td className="px-3 py-2.5 text-center tabular-nums text-slate-600">{item.transaction_year || '—'}</td>
                <td className="px-3 py-2.5 text-center text-slate-600">{item.transaction_quarter || '—'}</td>
                <td className="px-3 py-2.5 text-center text-slate-600">{formatLeaseStartMonth(item.lease_start_month, item.is_lease_start_unknown)}</td>
                <td className="px-3 py-2.5 text-center text-slate-400">{item.created_at ? new Date(item.created_at).toLocaleDateString('zh-CN') : '—'}</td>
                <td className="px-3 py-2.5 text-center">
                  {canWrite ? (
                    <div className="inline-flex gap-1.5">
                      <Button variant="ghost" size="sm" onClick={() => onEdit(item)}><Edit2 size={16} aria-hidden="true" />编辑</Button>
                      <Button variant="ghost" size="sm" onClick={() => onTransfer(item)}><Gift size={16} aria-hidden="true" />转交</Button>
                    </div>
                  ) : <span className="text-xs font-medium text-slate-400">只读</span>}
                </td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
      {!!items?.length && (
        <LeasePagination page={Math.min(page, totalPages)} total={totalPages} count={items.length}
          size={pageSize} fullscreen={false} avoidFloatingAction onPage={next => { if (next !== page) requestScroll(); setPage(next); }}
          onSize={size => { if (size !== pageSize) requestScroll(); setPageSize(size); setPage(1); }} />
      )}
    </section>
  );
}

export default function LeaseSubmissionPage() {
  const router = useRouter();
  const [ready, setReady] = React.useState(false);
  const [userId, setUserId] = React.useState('');
  const [userName, setUserName] = React.useState('');
  const [userRole, setUserRole] = React.useState('');
  const { data: progress, pending: progressPending, error: progressError, load: loadProgress } = usePersonalRead<WeeklyProgress>(getWeeklyProgress);
  const { data: submissions, pending: submissionsPending, error: submissionsError, load: loadSubmissions } = usePersonalRead<LeaseTransaction[]>(getMySubmissions);
  const [teamSubmissions, setTeamSubmissions] = React.useState<LeaseTransaction[]>([]);
  const [teamSelected,setTeamSelected] = React.useState(false);
  const [teamAccessEnabled, setTeamAccessEnabled] = React.useState(false);
  useDocumentTitle(teamAccessEnabled && teamSelected ? ['团队成交', '租赁'] : ['租赁成交']);
  const [teamLoading, setTeamLoading] = React.useState(false);
  const [teamError, setTeamError] = React.useState<string | null>(null);
  const [showForm, setShowForm] = React.useState(false);
  const [editingRecord, setEditingRecord] = React.useState<LeaseTransaction | null>(null);
  const [transferringRecord, setTransferringRecord] = React.useState<LeaseTransferRecord | null>(null);
  const [brokers, setBrokers] = React.useState<Array<{ user_id: string; name: string }>>([]);
  const [selectedBrokerId, setSelectedBrokerId] = React.useState('');
  const [transferring, setTransferring] = React.useState(false);
  const [transferError, setTransferError] = React.useState<string | null>(null);
  const [transferPending, setTransferPending] = React.useState<PendingLeaseTransfer | null>(null);
  const [pendingTransfers, setPendingTransfers] = React.useState<PendingLeaseTransfer[]>([]);
  const [transferNotice, setTransferNotice] = React.useState<string | null>(null);
  const [transferStorageError, setTransferStorageError] = React.useState<string | null>(null);
  const transferBusyRef = React.useRef(false);
  const transferDialogRef = React.useRef(0);
  const activeUserRef = React.useRef(userId);
  const { isImpersonating, targetUserId, isReadOnly } = useImpersonation();
  const readOnly = Boolean(isImpersonating || isReadOnly || targetUserId || getImpersonationTargetUserId());
  const [buildingSelection, setBuildingSelection] = React.useState<{ record: LeaseTransaction; trigger: HTMLButtonElement } | null>(null);
  const canWrite = canWriteBusinessData(userRole) && !readOnly;

  const targetDraft = useDraftTarget();
  const transferDraft = useFormDraft({
    form: formDraft('leaseTransfer', transferringRecord?.id ?? 'none'),
    enabled: canWrite && !!transferringRecord,
    value: { recipient: selectedBrokerId }, dirty: !!selectedBrokerId && !transferPending,
    paused: !!transferPending || !brokers.length,
    onRecover: item => {
      if (!brokers.some(broker => broker.user_id === item.recipient)) throw Error('接收人已不可用，请重新选择。');
      setSelectedBrokerId(item.recipient);
      setTransferError(null);
    },
  });

  const syncPendingTransfers = React.useCallback((uid: string) => {
    try {
      setPendingTransfers(getPendingLeaseTransfers(uid));
      setTransferStorageError(null);
    } catch (error) {
      setTransferStorageError(errorMessage(error));
    }
  }, []);

  React.useEffect(() => {
    activeUserRef.current = userId;
    let active = true;
    queueMicrotask(() => { if (active) syncPendingTransfers(userId); });
    const onStorage = () => syncPendingTransfers(userId);
    window.addEventListener('storage', onStorage);
    return () => {
      active = false;
      activeUserRef.current = '';
      window.removeEventListener('storage', onStorage);
    };
  }, [syncPendingTransfers, userId]);

  const loadCoreData = React.useCallback(async (uid: string) => {
    await Promise.all([loadProgress(uid), loadSubmissions(uid)]);
  }, [loadProgress, loadSubmissions]);

  const loadTeamData = React.useCallback(async (role: string) => {
    setTeamError(null);

    if (!canViewLeaseTeamSubmissions(role)) {
      setTeamLoading(false);
      setTeamAccessEnabled(false);
      setTeamSubmissions([]);
      return;
    }

    setTeamLoading(true);
    setTeamAccessEnabled(true);

    try {
      const nextTeamSubmissions = await retryAsync(() => getAllSubmissions(role), { attempts: 1 });
      setTeamSubmissions(nextTeamSubmissions);
    } catch (teamLoadError) {
      setTeamAccessEnabled(true);
      setTeamError(errorMessage(teamLoadError));
    } finally {
      setTeamLoading(false);
    }
  }, []);

  React.useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const session = await getSessionFast();
        if (cancelled) return;
        if (!session?.user?.id) { router.replace('/login'); return; }
        const uid = session.user.id;
        const role = session.role ?? '';
        setUserId(uid);
        setUserName(session.displayName ?? '');
        setUserRole(role);
        setReady(true);
        void loadTeamData(role);
        await loadCoreData(uid);
      } catch (error) {
        console.error('Lease workspace session load failed', error);
        if (!cancelled) router.replace('/login');
      }
    })();
    return () => { cancelled = true; };
  }, [loadCoreData, loadTeamData, router]);

  const resumed = React.useRef('');
  const [resumeError, setResumeError] = React.useState('');
  const [resumeAttempt, retryResume] = React.useReducer((count: number) => count + 1, 0);
  React.useEffect(() => {
    if (!ready || !userId || !canWrite || showForm || resumed.current === userId) return;
    if (targetDraft?.form === 'leaseTransfer') return;
    const target = getLeaseResume(userId);
    if (!target) return;
    const creating = target === 'create' || /^new:[0-9a-f-]{36}$/i.test(target);
    const record = creating ? null : submissions?.find(item => item.id === target)
      ?? (isUserAdmin(userRole) ? teamSubmissions.find(item => item.id === target) : null);
    if (creating || record) {
      let active = true;
      queueMicrotask(() => {
        if (!active) return;
        resumed.current = userId;
        setResumeError('');
        setEditingRecord(record ?? null);
        setShowForm(true);
      });
      return () => { active = false; };
    }
    if (!submissions || submissionsPending || (isUserAdmin(userRole) && (teamLoading || teamError))) return;
    const controller = new AbortController();
    void readOwnLeaseForRecovery(userId, target, controller.signal).then(older => {
      if (controller.signal.aborted) return;
      resumed.current = userId;
      if (older) { setEditingRecord(older); setShowForm(true); setResumeError(''); }
      else { setLeaseResume(userId, null); setResumeError('上次编辑的记录已移除或不再可编辑。'); }
    }).catch(() => {
      if (!controller.signal.aborted) setResumeError('暂时无法恢复上次编辑的成交记录。');
    });
    return () => controller.abort();
  }, [ready, userId, userRole, canWrite, showForm, submissions, submissionsPending, teamSubmissions, teamLoading, teamError, resumeAttempt, targetDraft]);

  const refreshData = React.useCallback(async () => {
    if (!userId) return;
    void loadTeamData(userRole);
    await loadCoreData(userId);
  }, [loadCoreData, loadTeamData, userId, userRole]);

  const openCreate = () => {
    if (!canWrite) return;
    setEditingRecord(null);
    setShowForm(true);
    void getSessionFast().then((session) => logAction(session?.user?.email || '未知用户', 'OPEN_LEASE_FORM', { mode: 'new' })).catch(() => {});
  };

  const openEdit = (record: LeaseTransaction) => {
    if (!canWrite) return;
    setEditingRecord(record);
    setShowForm(true);
    void getSessionFast().then((session) => logAction(session?.user?.email || '未知用户', 'OPEN_LEASE_FORM', { mode: 'edit', recordId: record.id })).catch(() => {});
  };

  const openTransfer = async (record: LeaseTransaction) => {
    if (!canWrite || transferBusyRef.current) return;
    const dialogGeneration = ++transferDialogRef.current;
    let pending: PendingLeaseTransfer | undefined;
    try { pending = getPendingLeaseTransfers(userId).find((item) => item.submissionId === record.id); }
    catch (error) { setTransferStorageError(errorMessage(error)); return; }
    setTransferringRecord(record);
    setTransferPending(pending ?? null);
    setSelectedBrokerId(pending?.targetUserId ?? '');
    setTransferError(null);
    const actor = userId;
    if (brokers.length === 0) {
      try { const rows = await getAllBrokers(); if (activeUserRef.current === actor && transferDialogRef.current === dialogGeneration) setBrokers(rows); }
      catch (error) { if (activeUserRef.current === actor && transferDialogRef.current === dialogGeneration) setTransferError(errorMessage(error)); }
    }
  };

  const resumeTransfer = React.useEffectEvent(openTransfer);
  React.useEffect(() => {
    if (!ready || targetDraft?.form !== 'leaseTransfer' || targetDraft.owner_id !== userId || !canWrite ||
        resumed.current === userId || transferringRecord || showForm || !submissions || submissionsPending) return;
    const id = targetDraft.parts[0];
    const controller = new AbortController();
    const found = submissions.find(row => row.id === id);
    void (found ? Promise.resolve(found) : readOwnLeaseForRecovery(userId, id, controller.signal)).then(record => {
      if (controller.signal.aborted) return;
      resumed.current = userId;
      if (record) void resumeTransfer(record);
      else setResumeError('原成交已不在可转交范围。');
    }).catch(() => { if (!controller.signal.aborted) setResumeError('暂时无法读取原成交。'); });
    return () => controller.abort();
  }, [ready, userId, targetDraft, canWrite, transferringRecord, showForm, submissions, submissionsPending, resumeAttempt]);

  const reopenPendingTransfer = (pending: PendingLeaseTransfer) => {
    if (!canWrite || transferBusyRef.current) return;
    transferDialogRef.current += 1;
    setTransferPending(pending);
    setTransferringRecord({ id: pending.submissionId, submitter_id: pending.expectedSubmitterId, updated_at: pending.expectedUpdatedAt });
    setSelectedBrokerId(pending.targetUserId);
    setTransferError(null);
  };

  const closeTransfer = () => {
    if (transferBusyRef.current) return;
    transferDialogRef.current += 1;
    if (transferPending) {
      try { discardUnsentLeaseTransfer(transferPending); } catch { /* Uncertain requests remain recoverable. */ }
    }
    setTransferringRecord(null);
    setTransferPending(null);
    syncPendingTransfers(userId);
  };

  const confirmTransfer = async () => {
    if (!canWrite || !transferringRecord || !selectedBrokerId || transferBusyRef.current) return;
    if (!transferPending && !brokers.some((broker) => broker.user_id === selectedBrokerId)) return;
    transferBusyRef.current = true;
    const actor = userId;
    setTransferring(true);
    setTransferError(null);
    try {
      const revision = !transferPending ? await transferDraft.prepare({ recipient: selectedBrokerId }) : null;
      if (activeUserRef.current !== actor) return;
      const pending = transferPending ?? (revision
        ? prepareLeaseTransfer(actor, transferringRecord, selectedBrokerId, { id: revision.id, version: revision.version })
        : prepareLeaseTransfer(actor, transferringRecord, selectedBrokerId));
      setTransferPending(pending);
      const receipt = await submitLeaseTransfer(pending);
      if (activeUserRef.current !== actor) return;
      if (pending.draft && transferDraft.cloud.identity?.owner_id === actor &&
        transferDraft.cloud.identity.draft_id === formDraft('leaseTransfer', receipt.submissionId).draftId) {
        // finish() checks the durable local queue, document ID and version.
        // A lost reply can be reconciled without archiving a later edit.
        await transferDraft.cloud.finish?.(pending.draft);
      }
      if (activeUserRef.current !== actor) return;
      setTransferringRecord(null);
      setTransferPending(null);
      setTransferNotice(receipt.replayed
        ? `已确认原转交给 ${receipt.targetUserName} 的操作已完成。当前归属以重新读取的记录为准。`
        : `已确认转交给 ${receipt.targetUserName}。`);
      // The receipt confirms the write. Readback errors have their own notices;
      // they must not invite a second transfer with a new request ID.
      try { await refreshData(); }
      catch { if (activeUserRef.current === actor) setTransferNotice(`已确认转交给 ${receipt.targetUserName}，列表刷新失败，请重新读取记录`); }
    } catch (error) {
      if (activeUserRef.current === actor) {
        setTransferError(errorMessage(error));
        if (error instanceof LeaseTransferError && error.certainty === 'rejected') {
          setTransferPending(null);
          setSelectedBrokerId('');
        }
      }
    } finally {
      transferBusyRef.current = false;
      if (activeUserRef.current === actor) {
        setTransferring(false);
        syncPendingTransfers(actor);
        try {
          const retained = getPendingLeaseTransfers(actor).find((item) => item.submissionId === transferringRecord.id);
          if (retained) { setTransferPending(retained); setSelectedBrokerId(retained.targetUserId); }
        } catch { /* Storage notice is rendered by syncPendingTransfers. */ }
      }
    }
  };

  if (!ready) {
    return (
      <div className="flex h-[calc(100dvh-var(--simulation-height,0px))] items-center justify-center bg-[var(--cd-color-workspace)] p-4"><LoadingState label="正在进入租赁成交填报" rows={0} /></div>
    );
  }

  const complete = Boolean(progress && progress.submittedCount >= progress.targetCount);
  const progressLabel = progress ? complete ? '本周已完成' : '本周进行中' : progressPending ? '周进度加载中' : '周进度暂不可用';
  const admin = isUserAdmin(userRole) && !readOnly;
  const monitoringLinkClass = 'items-center rounded-[var(--cd-radius-md)] px-2 text-[var(--cd-font-size-sm)] font-medium text-[var(--cd-color-text-secondary)] hover:bg-[var(--cd-color-surface-alt)] hover:text-[var(--cd-color-brand)] focus-visible:outline-2 focus-visible:outline-[var(--cd-color-brand)]';

  return (
    <div className="min-h-[calc(100dvh-var(--simulation-height,0px))] bg-[var(--cd-color-workspace)] text-[var(--cd-color-text-primary)]" inert={buildingSelection !== null}>
      <header className="sticky top-[var(--simulation-height,0px)] z-[var(--cd-z-sticky)] border-b border-[var(--cd-color-border)] bg-[var(--cd-color-surface)]">
        <AppHeader
          leading={<BrokerSearchLink />}
          className="max-sm:gap-1 max-sm:px-3"
          title={<span className="flex flex-wrap items-center gap-x-2 max-sm:flex-col max-sm:items-start max-sm:gap-0">
            <span>租赁成交填报</span>
            <Badge className="shrink-0 whitespace-nowrap" tone={complete ? 'success' : 'warning'}>{progressLabel}</Badge>
          </span>}
          homeHref="/"
          actions={(
            <>
              {admin && <Link href="/lease-submission/monitoring" className={`hidden min-h-8 sm:inline-flex ${monitoringLinkClass}`}>团队监控</Link>}
              <LeaseExpiryLink variant="compact" />
              {canWrite ? <Button type="button" size="sm" aria-label="新增成交" title="新增成交" className="max-sm:min-h-11 max-[384px]:min-w-11 max-[384px]:px-0" onClick={openCreate}><Plus size={13} aria-hidden="true" /><span className="max-[384px]:hidden">新增成交</span></Button> : <span className="text-[13px] font-medium text-slate-500">{isImpersonating ? '模拟只读' : '只读模式'}</span>}
            </>
          )}
        />
        {admin && <div className="flex justify-end px-3 sm:hidden"><Link href="/lease-submission/monitoring" className={`inline-flex min-h-11 ${monitoringLinkClass}`}>团队监控</Link></div>}
      </header>

      <main className="mx-auto max-w-[1800px] space-y-3 px-4 py-3 sm:py-6 min-[1280px]:px-6">
        <section className="overflow-hidden rounded-[var(--cd-radius-lg)] border border-[var(--cd-color-border)] bg-[var(--cd-color-surface)] sm:px-5" aria-label="租赁成交填报状态">
          <dl className="grid grid-cols-2 px-3 py-3 sm:max-w-md sm:px-0">
            <div className="min-w-0 pr-3">
              <dt className="text-[13px] font-medium">本周目标</dt>
              {progress ? (
                <dd className="mt-0.5">
                  <div className="flex flex-wrap items-baseline gap-x-1.5 text-xs text-[var(--cd-color-text-secondary)]">
                    <strong className="text-xl font-medium tabular-nums text-[var(--cd-color-brand)]">{progress.submittedCount}</strong>
                    <span>/ {progress.targetCount} 条</span>
                  </div>
                  <p className="text-xs text-[var(--cd-color-text-secondary)]">
                    {progressError ? '沿用上次数据' : complete ? '本周目标已完成' : `还需 ${Math.max(0, progress.targetCount - progress.submittedCount)} 条`}
                  </p>
                </dd>
              ) : <dd className="mt-1 text-xs text-[var(--cd-color-text-secondary)]">{progressPending ? '读取中…' : '暂不可用'}</dd>}
            </div>
            <div className="min-w-0 border-l border-[var(--cd-color-border)]/55 pl-3 sm:pl-5">
              <dt className="text-[13px] font-medium">我的记录</dt>
              {submissions ? (
                <dd className="mt-0.5">
                  <div className="flex flex-wrap items-baseline gap-x-1.5 text-xs text-[var(--cd-color-text-secondary)]">
                    <strong className="text-xl font-medium tabular-nums text-[var(--cd-color-text-primary)]">{submissions.length}</strong>
                    <span>条</span>
                  </div>
                  {submissionsError && <p className="text-xs text-[var(--cd-color-text-secondary)]">沿用上次数据</p>}
                </dd>
              ) : <dd className="mt-1 text-xs text-[var(--cd-color-text-secondary)]">{submissionsPending ? '读取中…' : '暂不可用'}</dd>}
            </div>
          </dl>
        </section>

        {isImpersonating && targetUserId === userId && <ReadonlyCompanyRegistry userId={userId} role={userRole} />}

        {resumeError && <p role="status" className="flex items-center gap-2 text-sm text-amber-800">{resumeError}
          {getLeaseResume(userId) && <button type="button" className="underline" onClick={retryResume}>重试恢复</button>}
        </p>}
        {(progressError || submissionsError) && <div className="grid gap-2 sm:grid-cols-2">{progressError && <div className="flex items-center gap-2"><ValidationMessage severity="error">本周进度：{progressError}</ValidationMessage><button onClick={() => { void loadProgress(userId); }} className="rounded-md border border-slate-200 bg-white p-2 text-slate-500" aria-label="重试加载本周进度"><RotateCcw size={13} /></button></div>}{submissionsError && <div className="flex items-center gap-2"><ValidationMessage severity="error">提交记录：{submissionsError}</ValidationMessage><button onClick={() => { void loadSubmissions(userId); }} className="rounded-md border border-slate-200 bg-white p-2 text-slate-500" aria-label="重试加载提交记录"><RotateCcw size={13} /></button></div>}</div>}

        {transferNotice && <ValidationMessage severity="info">{transferNotice}</ValidationMessage>}
        {transferStorageError && <ValidationMessage severity="error">{transferStorageError}</ValidationMessage>}
        {canWrite && pendingTransfers.length > 0 && <section className="rounded-lg border border-amber-200 bg-amber-50 p-3" aria-label="待确认转交">
          <p className="text-xs text-amber-900">有 {pendingTransfers.length} 笔转交需要确认。重试会核对原操作，不会重新转交。</p>
          <div className="mt-2 flex flex-wrap gap-2">{pendingTransfers.map((pending, index) => <Button key={pending.requestId} variant="secondary" size="sm" disabled={transferring} onClick={() => reopenPendingTransfer(pending)}>确认待处理转交 {index + 1}</Button>)}</div>
        </section>}

        {teamAccessEnabled && <div role="tablist" aria-label="成交记录" className="flex gap-6 border-b border-slate-200">
          {['我的提交','团队汇总'].map((label,index) => {
            const active = teamSelected===(index===1);
            return <button key={label} type="button" role="tab" id={'lease-tab-'+index}
              aria-selected={active} tabIndex={active ? 0 : -1} aria-controls={'lease-panel-'+index}
              onClick={() => setTeamSelected(index===1)}
              onKeyDown={event => {
                if (!['ArrowLeft','ArrowRight','Home','End'].includes(event.key)) return;
                event.preventDefault();
                const next = event.key==='Home' ? 0 : event.key==='End' ? 1 : 1-index;
                setTeamSelected(next===1);
                document.getElementById('lease-tab-'+next)?.focus();
              }}
              className={'min-h-11 border-b-2 px-1 text-sm font-semibold '+(active
                ? 'border-[var(--cd-color-brand)] text-[var(--cd-color-brand)]'
                : 'border-transparent text-slate-600 hover:text-slate-900')}>{label}</button>;
          })}
        </div>}
        <div id="lease-panel-0" role={teamAccessEnabled ? 'tabpanel' : undefined} aria-labelledby={teamAccessEnabled ? 'lease-tab-0' : undefined} hidden={teamAccessEnabled && teamSelected}>
        <MySubmissionTable items={submissions} pending={submissionsPending} userName={userName} canWrite={canWrite} onEdit={openEdit} onTransfer={openTransfer} />

        </div>
        {teamAccessEnabled && <div id="lease-panel-1" role="tabpanel" aria-labelledby="lease-tab-1" hidden={!teamSelected}><section aria-label="团队成交汇总">{teamError ? <div className="flex items-center gap-2"><ValidationMessage severity="error">团队成交：{teamError}</ValidationMessage><button onClick={() => { void loadTeamData(userRole); }} className="rounded-md border border-slate-200 bg-white p-2 text-slate-500" aria-label="重试加载团队成交"><RotateCcw size={13} /></button></div> : teamLoading && teamSubmissions.length === 0 ? <div className="rounded-lg border border-[#d9e0e8] bg-white p-10 text-center text-xs text-slate-400">正在加载团队成交数据…</div> : <SubmissionDetailTable avoidFloatingAction submissions={teamSubmissions} title="团队成交汇总" highlightUserId={userId} canManageTeamRecords={admin} onRecordsChanged={(id)=>{ if (id) setTeamSubmissions(rows=>rows.filter(r=>r.id!==id)); void refreshData(); }} onEdit={openEdit} onViewBuilding={(record, trigger) => setBuildingSelection({ record, trigger })} />}</section></div>}
      </main>

      {buildingSelection && <BuildingDealsDrawer record={buildingSelection.record} trigger={buildingSelection.trigger} onClose={() => setBuildingSelection(null)} />}

      {canWrite && showForm ? <LeaseTransactionForm isOpen={showForm} onClose={() => { setLeaseResume(userId, null); setShowForm(false); setEditingRecord(null); }} onSubmitSuccess={refreshData} userId={userId} userName={userName} mode={editingRecord ? 'edit' : 'create'} initialData={editingRecord || undefined} /> : null}

      {canWrite && transferringRecord && (
        <Dialog
          open
          onOpenChange={(open) => { if (!open) closeTransfer(); }}
          title={<span className="flex items-center gap-2"><Gift size={15} className="text-[var(--cd-color-success)]" />转交成交记录</span>}
          description="记录归属将转移给所选团队成员。"
          size="sm"
          dismissible={!transferring}
          footer={(
            <>
              <Button variant="secondary" onClick={closeTransfer} disabled={transferring}>{transferPending?.state === 'unknown' ? '稍后确认' : '取消'}</Button>
              <Button onClick={() => { void confirmTransfer(); }} disabled={!selectedBrokerId || transferring || Boolean(transferStorageError)}>{transferring && <RotateCcw size={12} className="animate-spin" />}{transferring ? '转交中…' : transferPending ? '重试确认原操作' : '确认转交'}</Button>
            </>
          )}
        >
              <div className="mb-3 rounded-md border border-slate-200 bg-slate-50 px-3 py-2.5 text-[13px] text-slate-600"><div className="font-semibold text-slate-900">{transferringRecord.company || '待确认成交记录'}</div><div className="mt-1 flex items-center gap-1"><Building2 size={11} /> {transferringRecord.new_building || '-'} · {transferringRecord.area_sqm?.toLocaleString('zh-CN') || '-'} ㎡</div></div>
              {transferPending?.state === 'unknown' && <div className="mb-3"><ValidationMessage severity="warning">原转交结果尚未确认，接收人已锁定。请确认原操作后再进行新的转交。</ValidationMessage></div>}
              {transferError && <div className="mb-3"><ValidationMessage severity="error">{transferError}</ValidationMessage></div>}
              {!transferPending && <FormDraftPanel draft={transferDraft} />}
              <label htmlFor="transfer-target" className="mb-1 block text-[13px] font-medium text-slate-600">选择接收人</label>
              <select id="transfer-target" value={selectedBrokerId} disabled={transferring || Boolean(transferPending)} onChange={(event) => setSelectedBrokerId(event.target.value)} className="min-h-9 w-full rounded-md border border-slate-300 bg-white px-2.5 text-xs outline-none focus:border-[#003e7e]"><option value="">请选择…</option>{transferPending && !brokers.some((broker) => broker.user_id === transferPending.targetUserId) && <option value={transferPending.targetUserId}>原操作接收人（待确认）</option>}{brokers.map((broker) => <option key={broker.user_id} value={broker.user_id}>{broker.name}</option>)}</select>
        </Dialog>
      )}
    </div>
  );
}

