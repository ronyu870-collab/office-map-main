'use client';
import {createReadingContext,readingHeaders} from '@/src/utils/readingAuditContext';

import { useDraftTarget, useDraftEntry } from '@/src/hooks/useDraftTarget';
import { useFormDraft } from '@/src/hooks/useFormDraft';
import { formDraft } from '@/src/lib/drafts/registry';
import { FormDraftPanel } from '@/src/components/drafts/FormDraftPanel';
import { draftOriginal, useFileFormDraft } from '@/src/hooks/useFileFormDraft';
import * as React from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  ArrowUp,
  CheckCircle2,
  Download,
  Edit2,
  File,
  Folder,
  FolderPlus,
  RefreshCw,
  Search,
  Trash2,
  Upload,
  X,
  XCircle,
} from 'lucide-react';

import { getImpersonationRequestHeaders } from '@/src/services/impersonationHeaders';
import { supabase } from '@/src/services/supabaseClient';
import { useAppSession } from '@/src/components/SessionProvider';
import { useImpersonation } from '@/src/contexts/ImpersonationContext';
import { logAction } from '@/src/utils/audit';
import { isResearchLibraryManager } from '@/src/utils/adminAccess';
import { Button } from '@/src/components/ui/Button';
import { businessError } from '@/src/components/ui/businessError';
import { AdminEditProtection, useAdminDirtyGuard } from '@/src/components/admin/AdminEditProtection';
import { withRequestTimeout } from '@/src/lib/requestTimeout';
import { formatBeijingTime } from '@/src/lib/time/beijingTime';
import { Dialog } from '@/src/components/ui/Dialog';
import { Input } from '@/src/components/ui/Input';
import { EmptyState, ErrorState, LoadingState } from '@/src/components/ui/State';
import {
  classifyLibraryItem,
  filterAndSortLibraryItems,
  isDuplicateUploadName,
  isSupportedResearchFile,
  itemDisplayName,
  type LibrarySort,
  type LibraryTypeFilter,
  type ResearchLibraryItem,
} from '@/src/components/oss/libraryModel';
import { beginResearchDirectoryRead, clearResearchDirectories, invalidateResearchDirectories, researchDirectoryParent, subscribeResearchDirectoryChanges } from '@/src/components/oss/directorySnapshot';

type UploadStatus = 'queued' | 'confirming' | 'cancelled' | 'uploading' | 'success' | 'error' | 'duplicate' | 'unsupported';
type UploadEntry = { stopRequested?: boolean; operation?: string; transferred?: boolean; id: string; name: string; status: UploadStatus; progress: number; message?: string };
const uuid = (value?: string) => value && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value) ? value : undefined;
type UploadPermit = {
  host: string; accessid: string; expires_at: number;
  files: { file_name: string; operation_id: string; policy: string; signature: string }[];
};
type UploadWork = { sent?: boolean; file: File; id: string; prefix: string; controller: AbortController; receipt?: string; transferred?: boolean; retry?: UploadPermit };
type Notice = { tone: 'success' | 'error' | 'warning'; text: string } | null;
type BatchDeleteTarget = { item: ResearchLibraryItem; hidden: boolean };
type DirectoryRequest = {
  controller: AbortController;
  prefix: string;
  rows: ResearchLibraryItem[];
  marker: string | null;
  seenMarkers: Set<string>;
  paging: boolean;
  read: ReturnType<typeof beginResearchDirectoryRead> | null;
};

const MAX_SIMULTANEOUS_UPLOADS = 2;
const UPLOAD_RENEW_MS = 4 * 60_000;
const MAX_UPLOAD_FILES = 100;
const MAX_UPLOAD_BYTES = 100 * 1024 * 1024;

// Older drafts kept a single full path in name. The new picker stores
// the directory separately so a typed slash can never become a move.
type RenameDraft = { source: string; name: string; prefix?: string };

type MoveDirectory = {
  prefix: string;
  items: ResearchLibraryItem[];
  marker: string | null;
  loading?: boolean;
  error?: string;
};

function validPath(value: string) {
  return typeof value === 'string' && !value.startsWith('/') && !value.includes('//') && !value.includes('\\')
    && !value.split('/').some(part => part === '..' || part === '.') && value.length <= 1024
    && !Array.from(value).some(char => char.charCodeAt(0) < 32);
}

function validDirectory(value: string) {
  return validPath(value) && (value === '' || value.endsWith('/'));
}

function validName(name: string, prefix: string, folder = false) {
  return !!name && !['.', '..'].includes(name) && !/[\\/]/.test(name)
    && !Array.from(name).some(char => char.charCodeAt(0) < 32)
    && new TextEncoder().encode(prefix + name + (folder ? '/' : '')).length <= 1023;
}

const UPLOAD_STATUS_LABELS: Record<UploadStatus, string> = {
  queued: '等待上传',
  cancelled: '已取消',
  confirming: '正在确认版本',
  uploading: '正在上传',
  success: '上传完成',
  error: '上传失败',
  duplicate: '名称重复',
  unsupported: '格式不支持',
};

function Modal({
  isOpen,
  onClose,
  title,
  children,
  footer,
  danger = false,
}: {
  isOpen: boolean;
  onClose: () => void;
  title: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
  danger?: boolean;
}) {
  return (
    <Dialog
      open={isOpen}
      onOpenChange={(open) => { if (!open) onClose(); }}
      title={<span className={danger ? 'flex items-center gap-2 text-rose-700' : undefined}>{danger ? <AlertTriangle aria-hidden="true" size={16} /> : null}{title}</span>}
      size="sm"
      footer={footer}
    >
      {children}
    </Dialog>
  );
}

function formatDate(value?: string) {
  return formatBeijingTime(value, { year: 'numeric', month: '2-digit', day: '2-digit' });
}

function typeLabel(item: ResearchLibraryItem) {
  const type = classifyLibraryItem(item);
  return ({ folder: '文件夹', pdf: 'PDF 文档', presentation: '演示文稿', document: '文字文档', spreadsheet: '电子表格', other: '其他文件', all: '全部' } as const)[type];
}

async function authHeaders(): Promise<Record<string, string>> {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session?.access_token) throw new Error('登录状态已失效，请重新登录');
  return { Authorization: `Bearer ${session.access_token}`, ...getImpersonationRequestHeaders() };
}

function isLiveUploadPermit(permit?: UploadPermit): permit is UploadPermit {
  return !!permit && permit.expires_at > Date.now();
}

// Use request start, not response arrival, so clock skew and network delay
// cannot extend a server deadline. Older prepare responses used absolute time.
function localUploadDeadline(until: number, serverNow: number | undefined, requestedAt: number) {
  if (!Number.isFinite(until)) return 0;
  return serverNow === undefined ? until : requestedAt + (until - serverNow);
}

async function uploadToOSS(host: string, formData: FormData, onProgress: (progress: number) => void,
  signal: AbortSignal, renew: (signal: AbortSignal) => Promise<{transferUntil: number} | null>,
  expiresAt: number, onSend: () => void): Promise<void> {
  const lost = '上传位置无法继续保留，已停止传输，请刷新目录后重试。';
  // The initial policy expires two minutes before the path claim does.
  // Only a successful renewal may move the transfer deadline.
  let deadline = expiresAt;
  if (!(expiresAt > Date.now())) throw new Error('上传凭据已过期，请重试。');
  if (expiresAt <= Date.now() + 2 * UPLOAD_RENEW_MS) {
    const renewed = await renew(signal);
    if (!renewed || !(renewed.transferUntil > Date.now())) throw new Error(lost);
    deadline = renewed.transferUntil;
  }
  if (expiresAt <= Date.now()) throw new Error('上传凭据已过期，请重试。');
  if (signal.aborted) throw new Error('上传已取消');
  const xhr = new XMLHttpRequest();
  const abort = () => xhr.abort();
  const heartbeats = new AbortController();
  let active = true;
  let renewing = false;
  let timer: number | undefined;
  let watchdog: number | undefined;
  return new Promise<void>((resolve, reject) => {
    const stop = () => {
      if (!active) return;
      active = false;
      reject(new Error(lost));
      abort();
    };
    signal.addEventListener('abort', abort, { once: true });
    xhr.open('POST', host);
    const startedAt = Date.now();
    const armWatchdog = () => {
      window.clearTimeout(watchdog);
      watchdog = window.setTimeout(stop, deadline - Date.now());
      // XHR measures timeout from send(), including after a renewal. This
      // also bounds the native request when background JS timers are delayed.
      xhr.timeout = deadline - startedAt;
    };
    timer = window.setInterval(async () => {
      if (!active || renewing) return;
      if (Date.now() >= deadline) return stop();
      renewing = true;
      try {
        const renewed = await renew(heartbeats.signal);
        if (!active) return;
        if (!renewed || Date.now() >= deadline || !(renewed.transferUntil > Date.now())) return stop();
        deadline = renewed.transferUntil;
        armWatchdog();
      } catch {
        // A transient failure never shifts the last confirmed deadline.
      } finally { renewing = false; }
    }, UPLOAD_RENEW_MS);
    xhr.upload.addEventListener('progress', (event) => {
      if (Date.now() >= deadline) return stop();
      if (event.lengthComputable) onProgress(Math.round((event.loaded / event.total) * 100));
    });
    xhr.addEventListener('load', () => {
      if (Date.now() >= deadline) return stop();
      if (xhr.status >= 200 && xhr.status < 300) resolve();
      else if (xhr.status === 409) reject(new Error('目录已有同名文件，请更换名称。'));
      else reject(new Error('文件未上传成功，请检查网络后重试。'));
    });
    xhr.addEventListener('timeout', stop);
    xhr.addEventListener('error', () => reject(new Error('云端存储上传网络错误')));
    xhr.addEventListener('abort', () => reject(new Error('上传已取消')));
    armWatchdog();
    xhr.send(formData);
    onSend();
  }).finally(() => {
    active = false;
    heartbeats.abort();
    window.clearInterval(timer);
    window.clearTimeout(watchdog);
    signal.removeEventListener('abort', abort);
  });
}

function LoginLink() {
  return <Link href="/login" prefetch={false} className="inline-flex min-h-11 items-center px-3 text-sm text-[var(--cd-color-brand)] underline">回到登录</Link>;
}

export function OSSManager({ userEmail }: { userEmail: string }) {
  const { session, status } = useAppSession();
  const { targetUserId, targetRole } = useImpersonation();
  const token = session?.session.access_token;
  React.useEffect(() => { if (status === 'unauthenticated') clearResearchDirectories(); }, [status]);
  if (status !== 'authenticated' || !session || !token || session.user.app_metadata?.must_change_password) {
    return status === 'unauthenticated' ? <ErrorState title="登录状态已失效" action={<LoginLink />} /> : <LoadingState label="正在加载研究资料" />;
  }
  const userId = session.session.user.id;
  const scope = JSON.stringify([process.env.NEXT_PUBLIC_SUPABASE_URL, userId, session.user.id, session.role, targetUserId, targetRole]);
  return <AdminEditProtection>
    <OSSWorkspace key={scope} scope={scope} userId={userId} token={token} userEmail={session.user.email || userEmail} role={session.role} targetUserId={targetUserId} />
  </AdminEditProtection>;
}

function OSSWorkspace({ userEmail, scope, token, userId, role, targetUserId }: {
  userEmail: string; scope: string; token: string; userId: string; role: string; targetUserId: string | null;
}) {
  const [currentPrefix, setCurrentPrefix] = React.useState('');
  const [items, setItems] = React.useState<ResearchLibraryItem[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [loadError, setLoadError] = React.useState('');
  const [needsLogin, setNeedsLogin] = React.useState(false);
  const [truncated, setTruncated] = React.useState(false);
  const [nextMarker, setNextMarker] = React.useState<string | null>(null);
  const [loadingMore, setLoadingMore] = React.useState(false);
  const [moreError, setMoreError] = React.useState('');
  const [selectedItems, setSelectedItems] = React.useState<Set<string>>(new Set());
  const filterPreference = `broker-library:v1:${JSON.stringify([userId, role, targetUserId])}`;
  const [savedFilter] = React.useState(() => {
    try { return JSON.parse(window.sessionStorage.getItem(filterPreference) ?? '{}') as { query?: unknown; type?: unknown }; }
    catch { return {}; }
  });
  const [query, setQuery] = React.useState(() => typeof savedFilter?.query === 'string' ? savedFilter.query.slice(0, 200) : '');
  const [typeFilter, setTypeFilter] = React.useState<LibraryTypeFilter>(() =>
    typeof savedFilter?.type === 'string' && ['all', 'folder', 'pdf', 'presentation', 'document', 'spreadsheet', 'other'].includes(savedFilter.type) ? savedFilter.type as LibraryTypeFilter : 'all');
  React.useEffect(() => {
    if (currentPrefix) return;
    try { window.sessionStorage.setItem(filterPreference, JSON.stringify({ query: query.slice(0, 200), type: typeFilter })); }
    catch { /* Users can still filter without browser storage. */ }
  }, [currentPrefix, filterPreference, query, typeFilter]);
  const [filtersOpen, setFiltersOpen] = React.useState(false);
  const [sort, setSort] = React.useState<LibrarySort>('modified-desc');
  const [notice, setNotice] = React.useState<Notice>(null);
  const [uploads, showUploads] = React.useState<UploadEntry[]>([]);
  // The two workers can receive replacement permits in the same turn.
  // Checkpoint the latest queue, including cancellations, before either sends.
  const currentUploads = React.useRef<UploadEntry[]>([]);
  const setUploads = (next: UploadEntry[]) => {
    currentUploads.current = next;
    showUploads(next);
  };
  const [registering, setRegistering] = React.useState(false);
  const [uploading, setUploading] = React.useState(false);
  const [operationInProgress, setOperationInProgress] = React.useState(false);

  const [showCreateFolderModal, setShowCreateFolderModal] = React.useState(false);
  const [showRenameModal, setShowRenameModal] = React.useState(false);
  const [showDeleteModal, setShowDeleteModal] = React.useState(false);
  const [batchDeleteTargets, setBatchDeleteTargets] = React.useState<BatchDeleteTarget[] | null>(null);
  const [targetItem, setTargetItem] = React.useState<ResearchLibraryItem | null>(null);
  const [newName, setNewName] = React.useState('');
  const [folderName, setFolderName] = React.useState('');
  const [dialogError, setDialogError] = React.useState('');
  const [destination, setDestination] = React.useState<MoveDirectory | null>(null);
  const destinationRequest = React.useRef<AbortController | null>(null);
  const mutationLock = React.useRef(false);
  const currentPrefixRef = React.useRef('');
  const listRequest = React.useRef<DirectoryRequest | null>(null);
  const mounted = React.useRef(true);
  const fileInputRef = React.useRef<HTMLInputElement>(null);
  const uploadBatchActive = React.useRef(false);
  const [uploadWork] = React.useState(() => new Map<string, UploadWork>());
  const nameErrorId = React.useId();
  const sourcePrefix = targetItem ? researchDirectoryParent(targetItem.name) : '';
  const targetPrefix = destination?.prefix ?? sourcePrefix;
  const moving = sourcePrefix !== targetPrefix;
  const renameChanged = Boolean(targetItem && (moving || itemDisplayName(targetItem) !== newName.trim()));
  const validRename = validName(newName.trim(), targetPrefix);
  const duplicate = renameChanged && isDuplicateUploadName(
    (destination?.items ?? items).filter(item => item.name !== targetItem?.name), newName,
  );
  const renameError = dialogError || (duplicate ? '目标目录已有同名文件，请更换名称。'
    : newName.trim() && !validRename ? '请只填写文件名，不要包含斜杠或目录名称。' : '');
  const canRename = renameChanged && validRename && !duplicate && !operationInProgress && !destination?.loading && !destination?.error;
  const protectRename = useAdminDirtyGuard(showRenameModal && renameChanged, '名称或目录尚未保存，确定放弃修改吗？', operationInProgress);
  const protectFolder = useAdminDirtyGuard(showCreateFolderModal && !!folderName.trim(), '文件夹还未创建，确定放弃吗？', operationInProgress);
  const activeUploads = uploading && uploads.some(item => ['queued', 'uploading', 'confirming'].includes(item.status));
  useAdminDirtyGuard(activeUploads, '仍有文件正在上传或确认。离开会中断传输，确定离开吗？');

  React.useEffect(() => () => {
    destinationRequest.current?.abort();
    for (const work of uploadWork.values()) work.controller.abort();
    uploadWork.clear();
  }, [uploadWork]);

  const isImpersonating = targetUserId !== null;
  const canManage = isResearchLibraryManager(role) && !isImpersonating;
  const target = useDraftTarget();
  const [queueEnabled, setQueueEnabled] = React.useState(false);
  useDraftEntry('ossUpload', () => {
    if (!canManage) return false;
    setQueueEnabled(true);
    return true;
  });
  const [queuePrefix, setQueuePrefix] = React.useState('');
  const armed = React.useRef<number | null>(null);
  const finishing = React.useRef(false);
  const [archiving, setArchiving] = React.useState(false);
  const isPending = (entry: UploadEntry) => ['queued', 'uploading', 'confirming', 'error'].includes(entry.status);
  const pendingUploads = uploads.filter(isPending);
  // OSS policies and signatures stay in the transfer. The account-bound UUID
  // lets confirm-upload verify a lost response without retransmitting bytes.
  const queueState = (entries: UploadEntry[]) => ({
    prefix: queuePrefix, jobs: entries.map(({ id, status, progress, operation, transferred, stopRequested }) => ({
      id, status, progress: Math.floor(progress / 10) * 10, operation: uuid(operation), transferred: !!transferred, stopRequested: !!stopRequested,
    })),
  });
  const uploadDraft = useFileFormDraft({
    enabled: canManage && queueEnabled, form: formDraft('ossUpload', 'research'),
    value: queueState(pendingUploads),
    dirty: !!pendingUploads.length, paused: registering || (!pendingUploads.length && target?.form !== 'ossUpload'),
    onRecover: ({ prefix, jobs }, originals) => {
      if (uploadBatchActive.current || !validDirectory(prefix) || !Array.isArray(jobs) || jobs.length > MAX_UPLOAD_FILES
        || new Set(jobs.map(job => job.id)).size !== jobs.length || jobs.some(job =>
          !uuid(job.id) || (job.operation && !uuid(job.operation)) || ((job.transferred || job.stopRequested) && !job.operation)
          || !Number.isFinite(job.progress) || job.progress < 0 || job.progress > 100))
        throw new Error('请核对上传草稿和目标文件夹。');
      const recovered = jobs.map(job => {
        const source = originals.find(file => file.slot === job.id);
        if (!source || source.size > MAX_UPLOAD_BYTES || !validName(source.name, prefix) || !isSupportedResearchFile(source.name))
          throw new Error('请核对原文件后继续。');
        return { ...job, name: source.name, status: 'error' as const, operation: uuid(job.operation),
          message: job.stopRequested ? '停止前的结果待核实' : job.transferred ? '原传输待核实' : '已中断 · 上次 ' + job.progress + '%' };
      });
      armed.current = null;
      finishing.current = false;
      uploadWork.clear();
      setQueuePrefix(prefix);
      setUploads(recovered);
    },
  });
  const { items: queueFiles, setItems: setQueueFiles } = uploadDraft;
  React.useEffect(() => {
    const pending = new Set(pendingUploads.map(entry => entry.id));
    if (!pending.size || !queueFiles.some(file => !pending.has(file.slot))) return;
    setQueueFiles(current => current.filter(file => pending.has(file.slot)));
  }, [pendingUploads, queueFiles, setQueueFiles]);
  const visibleItems = React.useMemo(
    () => filterAndSortLibraryItems(items, { query, type: typeFilter, sort }),
    [items, query, typeFilter, sort],
  );
  const allVisibleSelected = visibleItems.length > 0 && visibleItems.every(item => selectedItems.has(item.name));
  const toggleAllVisible = () => setSelectedItems(current => {
    const next = new Set(current);
    const remove = visibleItems.every(item => current.has(item.name));
    for (const item of visibleItems) {
      if (remove) next.delete(item.name);
      else next.add(item.name);
    }
    return next;
  });
  const filtersActive = Boolean(query.trim()) || typeFilter !== 'all';
  const visibleDeleteTargets = batchDeleteTargets?.filter((target) => !target.hidden) ?? [];
  const hiddenDeleteCount = (batchDeleteTargets?.length ?? 0) - visibleDeleteTargets.length;

  const isCurrent = React.useCallback((request: DirectoryRequest) => (
    mounted.current && listRequest.current === request && !request.controller.signal.aborted
  ), []);

  const resetPaging = React.useCallback(() => {
    setTruncated(false);
    setNextMarker(null);
    setLoadingMore(false);
    setMoreError('');
  }, []);

  const denyDirectory = React.useCallback((message: string, expired = false) => {
    clearResearchDirectories();
    listRequest.current?.controller.abort();
    listRequest.current = null;
    setItems([]);
    setSelectedItems(new Set());
    setBatchDeleteTargets(null);
    resetPaging();
    setLoading(false);
    setLoadError(message);
    setNeedsLogin(expired);
  }, [resetPaging]);

  const activeToken = React.useRef(token);
  React.useLayoutEffect(() => { activeToken.current = token; }, [token]);
  const listAuthorization = React.useCallback(async (signal?: AbortSignal) => {
    // Lease updates have one outer timeout. Other lookups (notably the
    // directory refresh after abort) must also finish if the SDK hangs.
    const lookup = () => supabase.auth.getSession();
    const { data: { session }, error } = await (signal ? lookup() : withRequestTimeout(12_000, undefined, lookup));
    const impersonationHeaders = getImpersonationRequestHeaders();
    const expiresAt = (session?.expires_at ?? 0) * 1000;
    if (error || !session || session.access_token !== activeToken.current || session.user.id !== userId || expiresAt <= Date.now()
      || (impersonationHeaders['X-Colliers-Impersonate-User'] ?? null) !== targetUserId) return null;
    return { headers: { Authorization: `Bearer ${session.access_token}`, ...impersonationHeaders }, expiresAt };
  }, [targetUserId, userId]);

  const readPage = React.useCallback(async (request: DirectoryRequest, authorization: NonNullable<Awaited<ReturnType<typeof listAuthorization>>>, marker?: string) => {
    const params = new URLSearchParams({ action: 'get-list', prefix: request.prefix });
    if (marker) params.set('marker', marker);
    const response = await fetch(`/api/oss?${params}`, { headers: authorization.headers, cache: 'no-store', signal: request.controller.signal });
    const result = await response.json().catch(() => ({}));
    if (!isCurrent(request)) return;
    if (response.status === 401 || response.status === 403) return denyDirectory(result.message || '资料访问权限已失效', response.status === 401);
    if (!response.ok || result.status !== 'success') throw new Error(result.message || '资料列表加载失败');
    if (!Array.isArray(result.data)) throw new Error('资料列表响应不完整');
    const hasMore = Boolean(result.truncated);
    const next = hasMore && typeof result.nextMarker === 'string' && result.nextMarker && result.nextMarker.startsWith(request.prefix) ? result.nextMarker : null;
    if (marker && hasMore && (!next || request.seenMarkers.has(next))) throw new Error('目录分页未能继续，请重试或刷新目录');
    if (next) request.seenMarkers.add(next);
    request.marker = next;
    request.rows = marker
      ? [...new Map([...request.rows, ...result.data as ResearchLibraryItem[]].map(item => [item.name, item])).values()]
      : result.data;
    request.read?.remember(request.rows, hasMore, authorization.expiresAt);
    setItems(request.rows);
    setTruncated(hasMore);
    setNextMarker(next);
  }, [denyDirectory, isCurrent]);

  const loadReports = React.useCallback(async (prefix: string, force = false) => {
    if (!mounted.current) return;
    listRequest.current?.controller.abort();
    const request: DirectoryRequest = { controller: new AbortController(), prefix, rows: [], marker: null, seenMarkers: new Set(), paging: false, read: null };
    listRequest.current = request;
    if (currentPrefixRef.current !== prefix) {
      setQuery('');
      setTypeFilter('all');
      setFiltersOpen(false);
    }
    currentPrefixRef.current = prefix;
    setLoading(true);
    setLoadError('');
    setNeedsLogin(false);
    resetPaging();
    setCurrentPrefix(prefix);
    setSelectedItems(new Set());
    setBatchDeleteTargets(null);
    try {
      const authorization = await listAuthorization();
      if (!isCurrent(request)) return;
      if (!authorization) return denyDirectory('登录身份已变化，请重试', true);
      // The editing path always loads a fresh directory so upload checks never use a snapshot.
      request.read = canManage ? null : beginResearchDirectoryRead(JSON.stringify([scope, authorization.headers.Authorization]), prefix);
      if (force) request.read?.discard();
      if (!force && request.read?.cached) {
        request.rows = request.read.cached.items;
        setItems(request.rows);
        return;
      }
      await readPage(request, authorization);
    } catch (error) {
      if (!isCurrent(request)) return;
      setItems([]);
      setLoadError(businessError(error, '资料列表加载失败，请重试。'));
    } finally {
      if (isCurrent(request)) setLoading(false);
    }
  }, [canManage, denyDirectory, isCurrent, listAuthorization, readPage, resetPaging, scope]);

  const loadMore = async () => {
    const request = listRequest.current;
    if (!request?.marker || request.paging || !isCurrent(request)) return;
    const marker = request.marker;
    request.paging = true;
    setLoadingMore(true);
    setMoreError('');
    try {
      const authorization = await listAuthorization();
      if (!isCurrent(request)) return;
      if (!authorization) return denyDirectory('登录身份已变化，请重试', true);
      await readPage(request, authorization, marker);
    } catch (error) {
      if (isCurrent(request)) setMoreError(businessError(error, '更多资料加载失败，请重试。'));
    } finally {
      if (isCurrent(request)) {
        request.paging = false;
        setLoadingMore(false);
      }
    }
  };

  React.useEffect(() => {
    mounted.current = true;
    void loadReports(currentPrefixRef.current);
    const unsubscribe = subscribeResearchDirectoryChanges(() => { void loadReports(currentPrefixRef.current, true); });
    return () => {
      unsubscribe();
      mounted.current = false;
      listRequest.current?.controller.abort();
      listRequest.current = null;
    };
  }, [loadReports, token]);

  // A completed upload/edit refreshes its original directory only if the
  // user is still there; it must never navigate them back to an old folder.
  const refreshDirectory = (prefix: string, additional: string[] = [], subtrees: string[] = []) => {
    const affects = invalidateResearchDirectories([prefix, ...additional], subtrees);
    if (mounted.current && affects(currentPrefixRef.current)) return loadReports(currentPrefixRef.current, true);
  };

  const goUp = () => {
    const parts = currentPrefix.split('/').filter(Boolean);
    parts.pop();
    void loadReports(parts.length ? `${parts.join('/')}/` : '');
  };

  const clearFilters = () => {
    setQuery('');
    setTypeFilter('all');
  };

  const openLibraryFile = React.useCallback((item: ResearchLibraryItem, accessMethod: 'preview' | 'download', source: string) => {
    if (item.type !== 'file') return;

    const popup = window.open('about:blank', '_blank');
    if (!popup) {
      setNotice({ tone: 'warning', text: '浏览器拦截了新窗口，请允许弹窗后重试。' });
      return;
    }
    popup.opener = null;

    void (async () => {
      try {
        const headers = await authHeaders();
        const response = await fetch('/api/oss?action=access', {
          method: 'POST',
          headers: { ...headers, ...readingHeaders(createReadingContext('library')), 'Content-Type': 'application/json' },
          body: JSON.stringify({
            file_name: item.name,
            display_name: itemDisplayName(item),
            file_type: classifyLibraryItem(item),
            file_size_bytes: item.sizeBytes ?? null,
            access_method: accessMethod,
            source,
          }),
        });
        const result = await response.json().catch(() => ({}));
        if ((response.status === 401 || response.status === 403) && mounted.current) {
          denyDirectory(result.message || '资料访问权限已失效', response.status === 401);
        }
        if (!response.ok || result.status !== 'success' || typeof result.url !== 'string') {
          throw new Error(result.message || '资料访问失败');
        }
        popup.location.replace(result.url);
      } catch (error) {
        popup.close();
        setNotice({ tone: 'error', text: businessError(error, '暂时无法访问该文件，请重试。') });
      }
    })();
  }, [denyDirectory]);

  const toggleSelected = (name: string) => {
    setSelectedItems((current) => {
      const next = new Set(current);
      if (next.has(name)) next.delete(name); else next.add(name);
      return next;
    });
  };

  const [resuming, setResuming] = React.useState(true);
  const folderKey = (prefix: string) => formDraft('ossFolder', 'folder/' + prefix);
  const moveKey = (source: string) => formDraft('ossRename', 'file/' + source);
  const fromCenter = resuming && !showCreateFolderModal && !showRenameModal ? target : null;
  const resumeFolder = fromCenter?.form === 'ossFolder';
  const resumeMove = fromCenter?.form === 'ossRename';
  const folderValue = { prefix: currentPrefix, name: folderName };
  const renameValue: RenameDraft = { source: targetItem?.name ?? '', name: newName, prefix: targetPrefix };
  const folder = useFormDraft({
    form: resumeFolder ? { ...folderKey(''), draftId: fromCenter.draft_id } : folderKey(currentPrefix),
    enabled: canManage && (showCreateFolderModal || resumeFolder), value: showCreateFolderModal ? folderValue : undefined,
    dirty: showCreateFolderModal && !!folderName,
    onRecover: item => {
      if (!validDirectory(item.prefix) || typeof item.name !== 'string' ||
        (resumeFolder ? fromCenter.draft_id !== folderKey(item.prefix).draftId : item.prefix !== currentPrefix)) throw Error('请核对原目录。');
      setResuming(false);
      if (item.prefix !== currentPrefix) void loadReports(item.prefix, true);
      setDialogError('');
      setFolderName(item.name);
      setShowCreateFolderModal(true);
    },
  });
  const [resumeName, setResumeName] = React.useState<Required<RenameDraft>>();
  const restoreRename = (item: Required<RenameDraft>) => {
    destinationRequest.current?.abort();
    setDialogError('');
    setNewName(item.name);
    if (item.prefix === researchDirectoryParent(item.source)) setDestination(null);
    else void browseDestination(item.prefix);
  };
  const rename = useFormDraft({
    form: resumeMove ? { ...moveKey(''), draftId: fromCenter.draft_id } : moveKey(renameValue.source),
    enabled: canManage && (showRenameModal || resumeMove), value: showRenameModal ? renameValue : undefined,
    dirty: showRenameModal && renameChanged,
    onRecover: item => {
      if (!item.source || !validPath(item.source) || typeof item.name !== 'string' ||
        (resumeMove ? fromCenter.draft_id !== moveKey(item.source).draftId : item.source !== targetItem?.name))
        throw Error('请核对原文件。');
      const split = item.prefix === undefined ? item.name.lastIndexOf('/') + 1 : 0;
      const prefix = item.prefix ?? item.name.slice(0, split);
      if (!validDirectory(prefix)) throw Error('请核对目标目录。');
      const recovered = { source: item.source, prefix, name: item.name.slice(split) };
      if (resumeMove) {
        setResumeName(recovered);
        void loadReports(researchDirectoryParent(item.source), true);
      } else restoreRename(recovered);
    },
  });
  useDraftEntry('ossRename', () => {
    if (!resumeName || loading || !canManage || currentPrefix !== researchDirectoryParent(resumeName.source)) return false;
    const file = items.find(item => item.type === 'file' && item.name === resumeName.source);
    if (!file) return false;
    setResuming(false);
    setTargetItem(file);
    restoreRename(resumeName);
    setResumeName(undefined);
    setShowRenameModal(true);
    return true;
  });

  const openCreateFolder = () => {
    if (!canManage) return setNotice({ tone: 'warning', text: isImpersonating ? '用户模拟期间为只读模式。' : '只有管理员可以创建文件夹。' });
    setResuming(false);
    setResumeName(undefined);
    setFolderName('');
    setDialogError('');
    setShowCreateFolderModal(true);
  };

  const createFolder = async () => {
    if (!canManage || mutationLock.current || !folderName.trim()) return;
    if (!validName(folderName.trim(), currentPrefix, true)) return setDialogError('请填写有效的文件夹名称，不能包含斜杠。');
    if (items.some(item => item.type === 'folder' && itemDisplayName(item) === folderName.trim())) return setDialogError('已有同名文件夹，请更换名称。');
    mutationLock.current = true;
    setDialogError('');
    setOperationInProgress(true);
    try {
      const revision = await folder.prepare(folderValue);
      const authorization = await listAuthorization();
      if (!authorization || !mounted.current) throw new Error('登录身份已变化，请刷新目录后重试。');
      const { headers } = authorization;
      const response = await fetch('/api/oss?action=create-folder', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify({ folder: `${currentPrefix}${folderName.trim()}/` }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok || result.status !== 'success') throw new Error(result.message || '创建失败');
      await folder.complete(revision);
      setShowCreateFolderModal(false);
      setNotice({ tone: 'success', text: '文件夹已创建。' });
      await refreshDirectory(currentPrefix);
    } catch (error) {
      setDialogError(businessError(error, '文件夹创建失败，请重试。'));
    } finally {
      mutationLock.current = false;
      setOperationInProgress(false);
    }
  };

  const updateUpload = (id: string, patch: Partial<UploadEntry>) => {
    if (mounted.current) setUploads(currentUploads.current.map(item => item.id === id ? { ...item, ...patch } : item));
  };

  const updateUploadLease = (action: 'renew-upload' | 'release-upload', operationId: string,
    parent?: AbortSignal, unused = action === 'release-upload') =>
    withRequestTimeout(12_000, parent, async signal => {
      // Session lookup cannot itself be aborted. Never send a late heartbeat.
      const authorization = await listAuthorization(signal);
      signal.throwIfAborted();
      if (!authorization) return null;
      const requestedAt = Date.now();
      const response = await fetch('/api/oss?action=' + action, {
        method: 'POST', headers: { ...authorization.headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ operation_id: operationId, unused: unused || undefined }),
        keepalive: action === 'release-upload', signal,
      });
      if (response.status >= 500) throw new Error('暂时无法核对上传位置');
      if (!response.ok) return null;
      const result = await response.json();
      if (result.status !== 'success' || result.released === false) return null;
      return { transferUntil: localUploadDeadline(result.transfer_until, result.server_now, requestedAt) };
    });

  const confirmTransfer = async (work: Pick<UploadWork, 'receipt' | 'transferred'>) => {
    const authorization = await listAuthorization();
    if (!mounted.current || !authorization) throw new Error('登录身份已变化，请重新核对文件版本。');
    const response = await fetch('/api/oss?action=confirm-upload', {
      method: 'POST', headers: { ...authorization.headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ operation_id: work.receipt }),
    });
    const result = await response.json().catch(() => ({}));
    if (response.ok && result.status === 'success') return true;
    if (!work.transferred && result.code === 'OBJECT_ABSENT') return false;
    throw new Error(result.message || '版本尚未确认，可重试确认。');
  };

  const prepareUploads = React.useCallback(async (jobs: UploadWork[]): Promise<UploadPermit> => {
    const authorization = await listAuthorization();
    if (!authorization || !mounted.current) throw new Error('登录身份已变化，请重新选择要上传的文件。');
    const requestedAt = Date.now();
    const response = await fetch('/api/oss?action=prepare-upload', {
      method: 'POST', headers: { ...authorization.headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ version_evidence: 1, files: jobs.map(({file,prefix}) => ({file_name:prefix+file.name, size:file.size})) }),
      cache: 'no-store',
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok || result.status !== 'success') throw new Error(response.status >= 500 ? '暂时无法开始上传，请重试。' : result.message || '暂时无法开始上传。');
    return { ...result, expires_at: localUploadDeadline(result.expires_at, result.server_now, requestedAt) };
  }, [listAuthorization]);

  const runUploads = async (jobs: UploadWork[], skipped = 0) => {
    if (uploadBatchActive.current || !jobs.length) return;
    uploadBatchActive.current = true;
    setUploading(true);
    let succeeded = 0;
    let failed = 0;
    try {
      if (uploadDraft.cloud.identity && !uploadDraft.progress.missing) await uploadDraft.prepare();
      // An interrupted response may follow a successful upload. Verify its
      // original receipt before asking storage to accept any bytes again.
      const pending: UploadWork[] = [];
      for (const work of jobs) {
        if (work.controller.signal.aborted) continue;
        if (work.receipt) {
          updateUpload(work.id, { status: 'confirming', message: undefined });
          if (await confirmTransfer(work)) {
            succeeded++;
            updateUpload(work.id, { status: 'success', progress: 100 });
            uploadWork.delete(work.id);
            continue;
          }
          // Keep the receipt until another transfer actually starts. A late
          // upload can finish while a new signature is still blocked.
        }
        pending.push(work);
      }
      if (pending.length) {
        // Only retry a live permit after OBJECT_ABSENT was confirmed above.
        const retry = pending.length === 1 ? pending[0].retry : undefined;
        const initial = isLiveUploadPermit(retry) ? retry : await prepareUploads(pending);
        // Queued files hold claims too, including cancellations during signing.
        const queue = pending.map(work => {
          const key = work.prefix + work.file.name;
          const slot = { batch: initial, permit: initial.files?.find(item => item.file_name === key) };
          const release = () => {
            // abort() cannot prove a sent request will not land in OSS.
            if (slot.permit && work.receipt !== slot.permit.operation_id) {
              const unused = slot.permit.operation_id;
              slot.permit = undefined;
              updateUpload(work.id, { operation: uuid(work.receipt) });
              void updateUploadLease('release-upload', unused).catch(() => undefined);
            }
          };
          if (work.controller.signal.aborted) release();
          else work.controller.signal.addEventListener('abort', release, { once: true });
          return { work, key, slot, release };
        });
        let checkpointTail = Promise.resolve();
        const register = (slots: typeof queue) => {
          const checkpoint = checkpointTail.then(async () => {
            if (!uploadDraft.cloud.identity || !mounted.current) return;
            const operations = new Map<string, string>();
            for (const { work, slot } of slots) {
              if (work.controller.signal.aborted) continue;
              const operation = uuid(slot.permit?.operation_id);
              if (!operation) throw new Error('无法核对上传编号，请重新尝试。');
              operations.set(work.id, operation);
            }
            if (!operations.size) return;
            // Persist only the UUID. A reservation is not proof that send()
            // happened. Keep work.receipt unchanged until XHR actually starts.
            const registered = currentUploads.current.map(entry => operations.has(entry.id)
              ? { ...entry, operation: operations.get(entry.id), transferred: false } : entry);
            setRegistering(true);
            setUploads(registered);
            try { await uploadDraft.checkpoint(queueState(registered.filter(isPending))); }
            finally { if (mounted.current) setRegistering(false); }
          });
          checkpointTail = checkpoint.catch(() => undefined);
          return checkpoint;
        };
        let next = 0;
        const uploadNext = async () => {
          while (next < queue.length && mounted.current) {
            const job = queue[next++];
            const { work, key, slot, release } = job;
            const { id, controller, file } = work;
            if (controller.signal.aborted) continue;
            try {
              const current = await listAuthorization();
              if (!current || !mounted.current) throw new Error('登录身份已变化，文件未上传。');
              if (controller.signal.aborted) continue;
              // Long transfers can outlive a queued file's policy. Only
              // replace an unused permit, never one with an uncertain upload.
              if (slot.permit && work.receipt !== slot.permit.operation_id && slot.batch.expires_at && !isLiveUploadPermit(slot.batch)) {
                const expired = slot.permit.operation_id;
                slot.permit = undefined;
                updateUpload(id, { operation: uuid(work.receipt) });
                if (!await updateUploadLease('release-upload', expired)) throw new Error('上传位置已变化，请刷新目录。');
                if (controller.signal.aborted) continue;
                slot.batch = await prepareUploads([work]);
                slot.permit = slot.batch.files?.find(item => item.file_name === key);
                if (controller.signal.aborted) { release(); continue; }
                await register([job]);
                if (controller.signal.aborted || !mounted.current) continue;
              }
              const { batch, permit } = slot;
              if (!permit) throw new Error('上传凭据缺失');
              const formData = new FormData();
              formData.append('key', key);
              formData.append('policy', permit.policy);
              formData.append('OSSAccessKeyId', batch.accessid);
              formData.append('signature', permit.signature);
              formData.append('x-oss-forbid-overwrite', 'true');
              formData.append('x-oss-meta-operation-id', permit.operation_id);
              formData.append('success_action_status', '200');
              formData.append('file', file);
              await uploadToOSS(batch.host, formData, progress => updateUpload(id, { progress }), controller.signal,
                signal => updateUploadLease('renew-upload', permit.operation_id, signal, work.receipt !== permit.operation_id),
                batch.expires_at, () => {
                  work.sent = true;
                  work.receipt = permit.operation_id;
                  work.retry = { ...batch, files: [permit] };
                  updateUpload(id, { status: 'uploading', operation: uuid(work.receipt), progress: 1, message: undefined });
                });
              work.transferred = true;
              work.retry = undefined;
              updateUpload(id, { status: 'confirming', transferred: true, progress: 100 });
              await confirmTransfer(work);
              succeeded++;
              updateUpload(id, { status: 'success', progress: 100 });
              uploadWork.delete(id);
            } catch (error) {
              if (controller.signal.aborted && work.sent && work.receipt && mounted.current) {
                updateUpload(id, { status: 'confirming', stopRequested: true, message: '正在核对停止前的上传结果' });
                try {
                  if (await confirmTransfer(work)) {
                    work.transferred = true;
                    succeeded++;
                    updateUpload(id, { status: 'success', progress: 100, message: '停止前已上传完成' });
                  } else updateUpload(id, { status: 'cancelled', message: '已停止传输' });
                  uploadWork.delete(id);
                } catch {
                  failed++;
                  updateUpload(id, { status: 'error', stopRequested: true, message: '传输已中断，请重试核对上传结果。' });
                }
              } else if (!controller.signal.aborted) {
                release();
                failed++;
                updateUpload(id, { status: 'error', message: businessError(error, '上传失败，请检查网络后重试。') });
              }
            }
          }
        };
        try {
          await register(queue);
          await Promise.all(Array.from({ length: Math.min(MAX_SIMULTANEOUS_UPLOADS, pending.length) }, uploadNext));
        } finally {
          for (const { work, release } of queue) {
            work.controller.signal.removeEventListener('abort', release);
            release();
          }
        }
      }
      if (mounted.current) {
        const cancelled = jobs.length - succeeded - failed;
        setNotice(jobs.length + skipped > 1 ? { tone: failed || cancelled || skipped ? 'warning' : 'success', text: `成功 ${succeeded} 个，失败 ${failed} 个，未上传 ${cancelled + skipped} 个。` } : null);
      }
    } catch (error) {
      const message = businessError(error, '上传失败，请检查网络后重试。');
      if (mounted.current) {
        setNotice(null);
        for (const work of jobs) if (uploadWork.has(work.id) && !work.controller.signal.aborted)
          updateUpload(work.id, { status: 'error', message });
      }
    } finally {
      if (mounted.current) await refreshDirectory(jobs[0].prefix);
      uploadBatchActive.current = false;
      if (mounted.current) setUploading(false);
    }
  };

  const executeUpload = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? []);
    event.target.value = '';
    if (!files.length || loading || loadError || uploadBatchActive.current || uploadDraft.offered || archiving || pendingUploads.length) return;
    if (files.length > MAX_UPLOAD_FILES) {
      return setNotice({ tone: 'warning', text: `本次选择了 ${files.length} 个文件，每次最多上传 ${MAX_UPLOAD_FILES} 个，请分批选择。` });
    }
    setNotice(null);
    if (!canManage) return setNotice({ tone: 'warning', text: isImpersonating ? '用户模拟期间为只读模式。' : '只有管理员可以上传文件。' });

    const namesInBatch = new Set<string>();
    const queue = files.map((file) => {
      const nameKey = file.name.trim().toLowerCase();
      const entry: UploadEntry = { id: crypto.randomUUID(), name: file.name, status: 'queued', progress: 0 };
      if (!file.size || file.size > MAX_UPLOAD_BYTES) {
        entry.status = 'unsupported';
        entry.message = !file.size ? '文件为空，无法上传。' : '单个文件不能超过 100 MB。';
      } else if (!validName(file.name, currentPrefix)) {
        entry.status = 'unsupported';
        entry.message = '请缩短文件名并移除斜杠。';
      } else if (!isSupportedResearchFile(file.name)) {
        entry.status = 'unsupported';
        entry.message = '不支持此文件类型';
      } else if (isDuplicateUploadName(items, file.name)) {
        entry.status = 'duplicate';
        entry.message = '当前目录已存在同名文件';
      } else if (namesInBatch.has(nameKey)) {
        entry.status = 'duplicate';
        entry.message = '本次选择中已有同名文件';
      } else {
        namesInBatch.add(nameKey);
      }
      return { file, entry };
    });
    let originals;
    try { originals = queue.flatMap(({ file, entry }) => entry.status === 'queued' ? [draftOriginal(file, entry.id)] : []); }
    catch { setNotice({ tone: 'warning', text: '请检查文件名和大小。' }); return; }
    finishing.current = false;
    setQueueEnabled(originals.length > 0);
    setQueuePrefix(currentPrefix);
    uploadDraft.setItems(originals);
    setUploads(queue.map(({ entry }) => entry));
    uploadWork.clear();
    for (const { file, entry } of queue) {
      if (entry.status === 'queued') uploadWork.set(entry.id, { file, id: entry.id, prefix: currentPrefix, controller: new AbortController() });
    }
    armed.current = uploadWork.size ? queue.length - uploadWork.size : null;
  };

  const advanceQueue = React.useEffectEvent(() => {
    if (!queueEnabled || uploading || uploadBatchActive.current) return;
    if (armed.current !== null && uploadWork.size) {
      const skipped = armed.current;
      armed.current = null;
      void runUploads([...uploadWork.values()], skipped);
      return;
    }
    if (!pendingUploads.length && uploads.length && !finishing.current && !uploadDraft.offered) {
      finishing.current = true;
      setArchiving(true);
      void uploadDraft.currentRevision().then(revision => uploadDraft.complete(revision))
        .then(done => {
          if (!done) throw new Error('请核对队列草稿。');
          setQueueEnabled(false);
        })
        .catch(() => setNotice({ tone: 'warning', text: '请核对上传结果，队列草稿暂未归档。' }))
        .finally(() => setArchiving(false));
    }
    if (pendingUploads.length) finishing.current = false;
  });
  React.useEffect(() => {
    let live = true;
    queueMicrotask(() => { if (live) advanceQueue(); });
    return () => { live = false; };
  }, [queueEnabled, uploading, uploads, uploadDraft.offered]);

  function retryUpload(entry: UploadEntry) {
    if (!canManage || uploading || uploadBatchActive.current || uploadDraft.offered || queuePrefix !== currentPrefix || loading) return;
    const file = uploadDraft.items.find(row => row.slot === entry.id)?.file;
    const receipt = entry.operation ?? uploadWork.get(entry.id)?.receipt;
    // Stopping is a durable intent. A confirmation retry can never re-send
    // bytes, even after recovering the original on another device.
    if ((!file || entry.stopRequested) && receipt) {
      uploadBatchActive.current = true;
      setUploading(true);
      updateUpload(entry.id, { status: 'confirming' });
      void confirmTransfer({ receipt, transferred: entry.transferred }).then(confirmed => {
        if (!confirmed && !entry.stopRequested) throw new Error('文件尚未上传，请回到原设备继续。');
        uploadWork.delete(entry.id);
        updateUpload(entry.id, confirmed
          ? { status: 'success', progress: 100, message: entry.stopRequested ? '停止前已上传完成' : undefined }
          : { status: 'cancelled', message: '已停止传输' });
        return refreshDirectory(queuePrefix);
      }).catch(error => updateUpload(entry.id, { status: 'error', message: businessError(error, '请重试核对上传结果。') }))
        .finally(() => { uploadBatchActive.current = false; if (mounted.current) setUploading(false); });
      return;
    }
    if (!file || entry.stopRequested) return;
    if (!receipt && isDuplicateUploadName(items, file.name)) {
      updateUpload(entry.id, { message: '目录已有同名文件，请先核对，未覆盖原件。' }); return;
    }
    const work = uploadWork.get(entry.id) ?? { id: entry.id, file, prefix: queuePrefix,
      controller: new AbortController(), receipt: uuid(entry.operation), transferred: !!entry.transferred };
    uploadWork.set(entry.id, work);
    void runUploads([work]);
  }

  const cancelUpload = (id: string) => {
    const work = uploadWork.get(id);
    if (!work || work.transferred) return;
    work.controller.abort();
    if (work.sent && work.receipt) {
      updateUpload(id, { status: 'confirming', stopRequested: true, message: '正在核对停止前的上传结果' });
      return;
    }
    uploadWork.delete(id);
    updateUpload(id, { status: 'cancelled' });
  };

  const openRename = (item: ResearchLibraryItem) => {
    if (!canManage) return setNotice({ tone: 'warning', text: '当前为只读模式。' });
    setTargetItem(item);
    setResuming(false);
    setResumeName(undefined);
    setNewName(itemDisplayName(item));
    setDestination(null);
    setDialogError('');
    setShowRenameModal(true);
  };

  async function browseDestination(prefix: string, marker?: string) {
    if (mutationLock.current) return;
    destinationRequest.current?.abort();
    const request = new AbortController();
    destinationRequest.current = request;
    const previous = marker && destination?.prefix === prefix ? destination.items : [];
    setDestination({ prefix, items: previous, marker: marker ?? null, loading: true });
    setDialogError('');
    try {
      const authorization = await listAuthorization();
      if (!authorization) throw new Error('登录身份已变化，请关闭后重试。');
      const params = new URLSearchParams({ action: 'get-list', prefix });
      if (marker) params.set('marker', marker);
      const response = await fetch(`/api/oss?${params}`, {
        headers: authorization.headers, cache: 'no-store', signal: request.signal,
      });
      const result = await response.json();
      if (request.signal.aborted) return;
      if (!response.ok || result.status !== 'success' || !Array.isArray(result.data)) {
        throw new Error(result.message || '目录暂时无法读取。');
      }
      const next = result.truncated ? result.nextMarker : null;
      if (result.truncated && (typeof next !== 'string' || !next.startsWith(prefix) || next === marker)) {
        throw new Error('无法加载更多目录，请重新选择。');
      }
      const rows = [...new Map([...previous, ...result.data as ResearchLibraryItem[]].map(item => [item.name, item])).values()];
      setDestination({ prefix, items: rows, marker: next });
    } catch (error) {
      if (!request.signal.aborted) setDestination({
        prefix, items: previous, marker: marker ?? null, error: businessError(error, '目录暂时无法读取。'),
      });
    }
  }

  const closeRename = async () => {
    if (mutationLock.current || !await protectRename()) return;
    destinationRequest.current?.abort();
    setShowRenameModal(false);
  };

  const closeFolder = async () => {
    if (!mutationLock.current && await protectFolder()) setShowCreateFolderModal(false);
  };

  const renameItem = async () => {
    if (!canManage || mutationLock.current || !targetItem || !canRename) return;
    mutationLock.current = true;
    setDialogError('');
    const oldKey = targetItem.name;
    const newKey = targetPrefix + newName.trim();
    const refreshMove = () => refreshDirectory(researchDirectoryParent(oldKey), [researchDirectoryParent(newKey)], oldKey.endsWith('/') ? [oldKey, newKey] : []);
    setOperationInProgress(true);
    try {
      const revision = await rename.prepare(renameValue);
      const authorization = await listAuthorization();
      if (!authorization || !mounted.current) throw new Error('登录身份已变化，请刷新目录后重试。');
      const { headers } = authorization;
      const response = await fetch('/api/oss?action=move', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify({ oldKey, newKey }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok || result.status !== 'success') {
        if (result.stats?.copied || result.stats?.deleted) {
          setShowRenameModal(false);
          setNotice({ tone: 'warning', text: result.message || '已复制文件，但原文件仍在，请刷新目录后核对。' });
          await refreshMove();
          return;
        }
        throw new Error(result.message || result.error || '文件未能更新，请重试。');
      }
      await rename.complete(revision);
      setShowRenameModal(false);
      setNotice({ tone: 'success', text: result.message || '名称已更新。' });
      await refreshMove();
    } catch (error) {
      setDialogError(businessError(error, '文件未能更新，请重试。'));
    } finally {
      mutationLock.current = false;
      setOperationInProgress(false);
    }
  };

  const openDelete = (item: ResearchLibraryItem) => {
    if (!canManage) return setNotice({ tone: 'warning', text: '当前为只读模式。' });
    setTargetItem(item);
    setDialogError('');
    setShowDeleteModal(true);
  };

  const deleteOne = async () => {
    if (!canManage || !targetItem || mutationLock.current) return;
    mutationLock.current = true;
    setDialogError('');
    const key = targetItem.name;
    const refreshDelete = () => refreshDirectory(researchDirectoryParent(key), [], key.endsWith('/') ? [key] : []);
    setOperationInProgress(true);
    try {
      const authorization = await listAuthorization();
      if (!authorization || !mounted.current) throw new Error('登录身份已变化，请刷新目录后重试。');
      const { headers } = authorization;
      const response = await fetch(`/api/oss?action=delete&file=${encodeURIComponent(key)}`, { method: 'POST', headers });
      const result = await response.json().catch(() => ({}));
      if (!response.ok || result.status !== 'success') {
        if (result.stats?.success > 0) {
          setShowDeleteModal(false);
          setNotice({ tone: 'warning', text: result.message || `已删除 ${result.stats.success} 项，部分项目未能删除，请核对目录。` });
          await refreshDelete();
          return;
        }
        throw new Error(result.message || result.error || '删除失败，请重试。');
      }
      setShowDeleteModal(false);
      setNotice({ tone: 'success', text: result.message || '项目已删除。' });
      await refreshDelete();
    } catch (error) {
      setDialogError(businessError(error, '删除失败，请重试。'));
    } finally {
      mutationLock.current = false;
      setOperationInProgress(false);
    }
  };

  const openBatchDelete = () => {
    const visibleKeys = new Set(visibleItems.map((item) => item.name));
    const targets = items
      .filter((item) => selectedItems.has(item.name))
      .map((item) => ({ item, hidden: !visibleKeys.has(item.name) }));
    if (targets.length) setBatchDeleteTargets(targets);
  };

  const deleteSelected = async (targets: BatchDeleteTarget[]) => {
    if (!canManage || mutationLock.current || !targets.length) return;
    mutationLock.current = true;
    const attempted = targets.length;
    const refreshSelection = () => refreshDirectory(currentPrefix, [], targets
      .filter(({ item }) => item.type === 'folder')
      .map(({ item }) => item.name));
    setOperationInProgress(true);
    let success = 0;
    const failures: string[] = [];
    let sent = false;
    try {
      const authorization = await listAuthorization();
      if (!authorization || !mounted.current) throw new Error('登录身份已变化，请重新选择要删除的项目。');
      const { headers } = authorization;
      for (const { item } of targets) {
        sent = true;
        const response = await fetch(`/api/oss?action=delete&batch=1&file=${encodeURIComponent(item.name)}`, { method: 'POST', headers });
        const result = await response.json().catch(() => ({}));
        if (response.ok && result.status === 'success') success += 1;
        else failures.push(`${itemDisplayName(item)}（${result.message || '删除结果未确认'}）`);
        if (response.status === 401 || response.status === 403) break;
      }
      const failed = failures.length;
      if (success) {
        logAction(userEmail, 'OSS_BATCH_DELETE', {
          count: success,
          attempted,
          failed,
          audit_scope: 'aggregate',
          item_audit_authority: 'server',
        });
      }
      setSelectedItems(new Set());
      const stopped = attempted - success - failed;
      setNotice({ tone: failed ? 'warning' : 'success',
        text: `已删除 ${success} 项，失败 ${failed} 项。${stopped ? `权限已变化，另有 ${stopped} 项未处理。` : ''}${failures.join('、')}` });
      await refreshSelection();
    } catch (error) {
      setNotice({ tone: 'error', text: businessError(error, `已确认删除 ${success} 项，其他结果请刷新目录后核对。`) });
      if (sent) await refreshSelection();
    } finally {
      setBatchDeleteTargets(null);
      mutationLock.current = false;
      setOperationInProgress(false);
    }
  };

  const breadcrumbParts = currentPrefix.split('/').filter(Boolean);
  const destinationFolders = destination?.items.filter(item => item.type === 'folder') ?? [];

  return (
    <div className="flex h-full min-h-0 min-w-0 flex-col overflow-y-auto bg-[var(--cd-color-workspace)] lg:overflow-hidden">
      <div className="shrink-0 border-b border-slate-200/90 bg-[#f8fafc] px-3 py-3 sm:px-4">
        <div className="flex flex-col gap-2 xl:flex-row xl:items-center xl:justify-between">
          <nav aria-label="资料库路径" className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5 text-xs text-slate-500">
              <button type="button" onClick={() => void loadReports('')} className="min-h-11 font-semibold text-[var(--cd-color-brand)] transition hover:underline lg:min-h-8 pointer-coarse:min-h-11">全部资料</button>
              {breadcrumbParts.map((part, index) => {
                const prefix = `${breadcrumbParts.slice(0, index + 1).join('/')}/`;
                return <React.Fragment key={prefix}><span className="text-slate-300">/</span><button type="button" onClick={() => void loadReports(prefix)} className="min-h-11 min-w-11 max-w-40 truncate transition hover:text-[var(--cd-color-brand)] lg:min-h-8 pointer-coarse:min-h-11">{part}</button></React.Fragment>;
              })}
            </div>
          </nav>
          <div className="flex flex-wrap items-center gap-2 max-[359px]:[&_button]:px-2">
            {currentPrefix ? <Button variant="secondary" size="sm" onClick={goUp}><ArrowUp size={14} />上一级</Button> : null}
            <Button variant="secondary" size="sm" onClick={() => void loadReports(currentPrefix, true)} disabled={loading}><RefreshCw size={14} />刷新</Button>
            {canManage ? <>
              <Button variant="secondary" size="sm" onClick={openCreateFolder}><FolderPlus size={14} />新建文件夹</Button>
              {!queueEnabled && <Button size="sm" variant="ghost" disabled={loading} onClick={() => setQueueEnabled(true)}>继续上传草稿</Button>}
              <input ref={fileInputRef} type="file" multiple accept=".pdf,.ppt,.pptx,.doc,.docx,.xls,.xlsx" className="hidden" onChange={(event) => void executeUpload(event)} />
              <Button size="sm" onClick={() => fileInputRef.current?.click()} loading={uploading} loadingLabel="上传中…" disabled={loading || Boolean(loadError) || uploadDraft.offered || archiving || !!pendingUploads.length} title="每次最多 100 个文件，单个文件不超过 100 MB"><Upload size={14} />上传文件</Button>
            </> : null}
          </div>
        </div>

        <div className="mt-2 grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 md:grid-cols-[minmax(220px,1fr)_160px_170px_auto]">
          <label className="relative block">
            <span className="sr-only">搜索当前目录资料</span>
            <Search aria-hidden="true" size={14} className="pointer-events-none absolute left-2.5 top-1/2 z-10 -translate-y-1/2 text-slate-400" />
            <Input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="搜索当前目录资料…" className="pl-8" />
          </label>
          <button type="button" aria-expanded={filtersOpen} aria-controls="library-filters" className="min-h-11 justify-self-start text-sm text-slate-600 md:hidden" onClick={() => setFiltersOpen(!filtersOpen)}>筛选与排序{typeFilter !== 'all' ? '（已筛选）' : ''}</button>
          <div id="library-filters" className={filtersOpen ? 'col-span-2 grid grid-cols-2 gap-2 md:contents' : 'hidden md:contents'}>
          <select aria-label="资料类型" value={typeFilter} onChange={(event) => setTypeFilter(event.target.value as LibraryTypeFilter)} className="h-[var(--cd-control-height-md)] min-w-0 max-md:min-h-11 pointer-coarse:min-h-11 rounded-[var(--cd-radius-md)] border border-[var(--cd-color-border)] bg-[var(--cd-color-surface)] px-2.5 text-xs text-[var(--cd-color-text-primary)] outline-none transition focus:border-[var(--cd-color-brand)] focus:ring-2 focus:ring-[var(--cd-color-focus)]">
            <option value="all">全部类型</option><option value="folder">文件夹</option><option value="pdf">PDF 文档</option><option value="presentation">演示文稿</option><option value="document">文字文档</option><option value="spreadsheet">电子表格</option><option value="other">其他文件</option>
          </select>
          <select aria-label="排序" value={sort} onChange={(event) => setSort(event.target.value as LibrarySort)} className="h-[var(--cd-control-height-md)] min-w-0 max-md:min-h-11 pointer-coarse:min-h-11 rounded-[var(--cd-radius-md)] border border-[var(--cd-color-border)] bg-[var(--cd-color-surface)] px-2.5 text-xs text-[var(--cd-color-text-primary)] outline-none transition focus:border-[var(--cd-color-brand)] focus:ring-2 focus:ring-[var(--cd-color-focus)]">
            <option value="modified-desc">最近修改优先</option><option value="modified-asc">最早修改优先</option><option value="name-asc">按名称升序</option><option value="size-desc">按文件大小</option>
          </select>
          </div>
          <div className="col-span-2 flex items-center justify-end gap-3 md:col-span-1">
            {filtersActive ? <button type="button" onClick={clearFilters} className="min-h-11 text-xs font-semibold text-[var(--cd-color-brand)] hover:underline lg:min-h-8 pointer-coarse:min-h-11">清除筛选</button> : null}
          </div>
        </div>
      </div>

      {notice ? <div role={notice.tone === 'success' ? 'status' : 'alert'} className={`mx-3 mt-3 flex max-h-40 shrink-0 items-start justify-between gap-3 overflow-auto rounded-md border px-3 py-2 text-sm [overflow-wrap:anywhere] sm:mx-4 ${notice.tone === 'success' ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : notice.tone === 'warning' ? 'border-amber-200 bg-amber-50 text-amber-800' : 'border-rose-200 bg-rose-50 text-rose-800'}`}><span>{notice.text}</span><button type="button" onClick={() => setNotice(null)} className="flex min-h-11 min-w-11 items-center justify-center" aria-label="关闭状态"><X size={14} /></button></div> : null}
      {truncated ? <div className="mx-3 mt-3 flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800 sm:mx-4">
        <span>当前仅显示部分资料，搜索与全选限于已加载的项目。</span>
        {nextMarker ? <Button variant="secondary" size="sm" onClick={() => void loadMore()} disabled={loadingMore}>{loadingMore ? '加载中…' : '加载更多'}</Button> : null}
        {moreError ? <span role="status">{moreError}</span> : null}
      </div> : null}

      <FormDraftPanel draft={uploadDraft} />
      {resumeFolder && <FormDraftPanel draft={folder} />}
      {resumeMove && <FormDraftPanel draft={rename} />}
      {resumeName && !loading && <p role="status">请在原目录核对文件，未显示时可加载更多。不会自动移动文件。</p>}
      {queueEnabled && pendingUploads.length > 0 && queuePrefix !== currentPrefix &&
        <Button variant="ghost" onClick={() => void loadReports(queuePrefix, true)}>返回上传目录 {queuePrefix || '根目录'}</Button>}
      {uploads.length ? <div className="mx-3 mt-3 shrink-0 rounded-md border border-slate-200 bg-white p-3 shadow-[0_1px_3px_rgba(23,32,51,0.03)] sm:mx-4">
        <div className="mb-2 flex items-center justify-between"><span className="text-xs font-semibold text-slate-700">上传状态</span><button type="button" onClick={() => {
          setUploads([]); uploadWork.clear(); uploadDraft.setItems([]); setQueueEnabled(false);
        }} disabled={uploading || archiving} className="min-h-11 min-w-11 text-xs text-slate-600 transition hover:text-slate-800">清除</button></div>
        <div className={`grid max-h-40 gap-1.5 overflow-y-auto ${uploads.length > 1 ? 'lg:grid-cols-2' : ''}`}>
          {uploads.map((entry) => <div key={entry.id} className="flex min-w-0 items-center gap-2 rounded-md border border-slate-100 bg-slate-50/50 px-2 py-1.5 text-xs">
            {entry.status === 'success' ? <CheckCircle2 size={13} className="shrink-0 text-emerald-600" /> : entry.status === 'error' || entry.status === 'unsupported' || entry.status === 'duplicate' ? <XCircle size={13} className="shrink-0 text-rose-500" /> : <Upload size={13} className="shrink-0 text-[var(--cd-color-brand)]" />}
            <div className="min-w-0 flex-1 sm:max-w-[calc(100%_-_7rem)] sm:flex-initial"><div className="truncate font-medium text-slate-700">{entry.name}</div><div className={entry.status === 'error' ? 'text-rose-700' : 'text-slate-500'}>{entry.status === 'uploading' ? `${entry.progress}% · 正在上传` : entry.message || UPLOAD_STATUS_LABELS[entry.status]}</div></div>
            {(entry.status === 'queued' || entry.status === 'uploading') && <button type="button" aria-label={'取消上传 ' + entry.name} className="min-h-11 min-w-11 px-2 text-xs text-slate-600" onClick={() => cancelUpload(entry.id)}>取消</button>}
            {entry.status === 'error' && <button type="button" aria-label={'重试 ' + entry.name} disabled={uploading || loading || (!entry.operation && !uploadDraft.items.some(file => file.slot === entry.id && file.file)) || queuePrefix !== currentPrefix || uploadDraft.offered} className="min-h-11 min-w-11 px-2 text-xs text-[var(--cd-color-brand)] disabled:opacity-50" onClick={() => retryUpload(entry)}>{entry.transferred || entry.stopRequested ? '重试确认' : '重试'}</button>}
            {entry.status === 'uploading' ? <div className="h-1 w-16 overflow-hidden rounded bg-slate-100"><div className="h-full bg-[var(--cd-color-brand)]" style={{ width: `${entry.progress}%` }} /></div> : null}
          </div>)}
        </div>
      </div> : null}

      <div className="shrink-0 p-3 sm:p-4 lg:min-h-0 lg:flex-1 lg:overflow-auto">
        {loading ? <LoadingState label="正在加载研究资料" /> : loadError ? <ErrorState title="资料库加载失败" description={loadError} action={<>
          <Button variant="secondary" size="sm" onClick={() => void loadReports(currentPrefix, true)}>重试</Button>
          {needsLogin && <LoginLink />}
        </>} /> : visibleItems.length === 0 ? <EmptyState title={filtersActive ? '没有匹配的资料' : '当前目录为空'} description={filtersActive ? '请调整搜索词或文件类型筛选。' : '此目录暂时没有可浏览的研究资料。'} action={filtersActive ? <Button variant="secondary" size="sm" onClick={clearFilters}>清除筛选</Button> : undefined} /> : <>
          <div className="hidden overflow-hidden rounded-md border border-slate-200 bg-white lg:block">
            <table className="w-full table-fixed text-left text-xs">
              <thead className="sticky top-0 z-10 border-b border-slate-200 bg-slate-50/95 text-xs font-semibold text-slate-500"><tr>{canManage ? <th className="w-10 px-3 py-2.5"><input type="checkbox" aria-label="全选" checked={allVisibleSelected} onChange={toggleAllVisible} /></th> : null}<th className="px-3 py-2.5">名称</th><th className="w-28 px-3 py-2.5">类型</th><th className="w-28 px-3 py-2.5 text-right">大小</th><th className="w-32 px-3 py-2.5">修改时间</th><th className="w-64 px-3 py-2.5 text-right">操作</th></tr></thead>
              <tbody className="divide-y divide-slate-100">{visibleItems.map((item) => <tr key={item.name} className="transition-colors hover:bg-slate-50/80">{canManage ? <td className="px-3 py-2.5"><input type="checkbox" aria-label={`选择 ${itemDisplayName(item)}`} checked={selectedItems.has(item.name)} onChange={() => toggleSelected(item.name)} /></td> : null}<td className="min-w-0 px-3 py-2.5"><button type="button" onClick={() => item.type === 'folder' ? void loadReports(item.name) : openLibraryFile(item, 'preview', 'name')} className="flex max-w-full items-center gap-2 font-medium text-slate-800 transition hover:text-[var(--cd-color-brand)]"><span className="shrink-0 text-slate-400">{item.type === 'folder' ? <Folder size={15} /> : <File size={15} />}</span><span className="truncate" title={itemDisplayName(item)}>{itemDisplayName(item)}</span></button></td><td className="px-3 py-2.5 text-slate-500">{typeLabel(item)}</td><td className="px-3 py-2.5 text-right tabular-nums text-slate-600">{item.type === 'folder' ? '—' : item.size || '—'}</td><td className="px-3 py-2.5 text-slate-500">{formatDate(item.lastModified)}</td><td className="px-3 py-2.5 text-right"><div className="flex justify-end gap-1">{item.type === 'file' ? <Button variant="ghost" size="sm" onClick={() => openLibraryFile(item, 'download', 'download_button')}><Download size={13} />下载</Button> : null}{canManage && item.type === 'file' ? <Button variant="ghost" size="sm" onClick={() => openRename(item)}><Edit2 size={13} />重命名</Button> : null}{canManage ? <Button variant="ghost" size="sm" className="text-rose-600" onClick={() => openDelete(item)}><Trash2 size={13} />删除</Button> : null}</div></td></tr>)}</tbody>
            </table>
          </div>

          {canManage && <label className="flex min-h-11 items-center gap-2 text-sm lg:hidden"><input type="checkbox" checked={allVisibleSelected} onChange={toggleAllVisible} />全选当前筛选结果</label>}
          <div className="divide-y divide-slate-100 overflow-hidden rounded-md border border-slate-200 bg-white lg:hidden">{visibleItems.map((item) => <div key={item.name} className="p-3"><div className="flex items-start gap-2"><span className="mt-0.5 shrink-0 text-slate-400">{item.type === 'folder' ? <Folder size={16} /> : <File size={16} />}</span><button type="button" onClick={() => item.type === 'folder' ? void loadReports(item.name) : openLibraryFile(item, 'preview', 'name')} className="min-h-11 min-w-0 flex-1 text-left"><div className="text-sm font-semibold text-slate-800 [overflow-wrap:anywhere]">{itemDisplayName(item)}</div><div className="mt-1 text-xs text-slate-600">{typeLabel(item)} · {item.type === 'folder' ? '文件夹' : item.size || '—'} · {formatDate(item.lastModified)}</div></button>{canManage ? <label className="flex min-h-11 min-w-11 items-center justify-center"><input type="checkbox" aria-label={`选择 ${itemDisplayName(item)}`} checked={selectedItems.has(item.name)} onChange={() => toggleSelected(item.name)} /></label> : null}</div><div className="mt-2 flex flex-wrap justify-end gap-1">{item.type === 'file' ? <Button variant="secondary" size="sm" onClick={() => openLibraryFile(item, 'download', 'download_button')}><Download size={13} />下载</Button> : null}{canManage && item.type === 'file' ? <Button variant="secondary" size="sm" onClick={() => openRename(item)}><Edit2 size={13} />重命名</Button> : null}{canManage ? <Button variant="ghost" size="sm" className="text-rose-600" onClick={() => openDelete(item)}><Trash2 size={13} />删除</Button> : null}</div></div>)}</div>
        </>}
      </div>

      {canManage && selectedItems.size ? <div className="sticky bottom-0 shrink-0 border-t border-slate-200 bg-[#f8fafc] px-3 py-2 sm:px-4"><div className="flex flex-wrap items-center justify-between gap-2"><span className="text-xs text-slate-600">已选择 {selectedItems.size} 项</span><Button variant="ghost" size="sm" disabled={operationInProgress} onClick={() => setSelectedItems(new Set())}>取消选择</Button><Button variant="danger" size="sm" disabled={operationInProgress} onClick={openBatchDelete}><Trash2 size={13} />删除选中</Button></div></div> : null}

      <Modal isOpen={showCreateFolderModal} onClose={() => void closeFolder()} title="新建文件夹" footer={<>
        <Button variant="secondary" size="sm" onClick={() => void closeFolder()} disabled={operationInProgress}>取消</Button>
        <Button size="sm" onClick={() => void createFolder()} disabled={operationInProgress || !folderName.trim()}>{operationInProgress ? '创建中…' : '创建'}</Button>
      </>}>
        <FormDraftPanel draft={folder} />
        <label className="block text-sm text-slate-700">文件夹名称
          <Input autoFocus value={folderName} onChange={event => { setFolderName(event.target.value); setDialogError(''); }}
            onKeyDown={event => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) void createFolder(); }}
            invalid={!!dialogError} aria-describedby={dialogError ? nameErrorId : undefined}
            disabled={operationInProgress} className="mt-1.5" />
        </label>
        {dialogError && <p id={nameErrorId} role="alert" className="mt-2 text-sm text-rose-800">{dialogError}</p>}
      </Modal>

      <Modal isOpen={showRenameModal} onClose={() => void closeRename()} title={moving ? '移动文件' : '重命名文件'} footer={<>
        <Button variant="secondary" size="sm" onClick={() => void closeRename()} disabled={operationInProgress}>取消</Button>
        <Button size="sm" onClick={() => void renameItem()} disabled={!canRename}>
          {operationInProgress ? '处理中…' : moving ? '确认移动' : '确认重命名'}
        </Button>
      </>}>
        <FormDraftPanel draft={rename} />
        <label className="block text-sm text-slate-700">文件名
          <Input autoFocus value={newName} disabled={operationInProgress}
            onChange={event => { setNewName(event.target.value); setDialogError(''); }}
            onKeyDown={event => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) void renameItem(); }}
            invalid={!!renameError} aria-describedby={renameError ? nameErrorId : undefined} className="mt-1.5" />
        </label>
        {renameError && <p id={nameErrorId} role="alert" className="mt-2 text-sm text-rose-800">{renameError}</p>}
        <div className="mt-3 flex flex-wrap items-center justify-between gap-1 text-sm">
          <span className="min-w-0 [overflow-wrap:anywhere]">保存到 {targetPrefix.split('/').filter(Boolean).join(' › ') || '全部资料'}</span>
          <Button size="sm" variant="ghost" disabled={operationInProgress} aria-expanded={!!destination}
            onClick={() => {
              destinationRequest.current?.abort();
              setDestination(destination ? null : { prefix: sourcePrefix, items, marker: nextMarker });
              setDialogError('');
            }}>{destination ? '留在原目录' : '移动到其他目录'}</Button>
        </div>
        {destination && <div aria-label="选择目标目录" role="group" className="mt-2 grid gap-1 rounded-md border border-slate-200 px-2 py-1">
          {targetPrefix && <Button variant="ghost" size="sm" disabled={operationInProgress || destination.loading}
            onClick={() => void browseDestination(researchDirectoryParent(targetPrefix))}><ArrowUp size={16} />上一级目录</Button>}
          {destinationFolders.map(folder => <Button variant="ghost" size="sm" className="min-w-0 justify-start" key={folder.name}
            disabled={operationInProgress || destination.loading} onClick={() => void browseDestination(folder.name)}>
            <Folder size={16} className="shrink-0" /><span className="truncate">{itemDisplayName(folder)}</span>
          </Button>)}
          {destination.loading ? <p role="status" className="p-2 text-sm">正在读取目录…</p>
            : destination.error ? <div role="alert" className="p-2 text-sm text-rose-800">
              {destination.error}<Button variant="ghost" size="sm" onClick={() => void browseDestination(targetPrefix, destination.marker ?? undefined)}>重试</Button>
            </div>
              : destination.marker ? <Button variant="ghost" size="sm" disabled={operationInProgress}
                onClick={() => void browseDestination(targetPrefix, destination.marker ?? undefined)}>加载更多目录</Button>
                : !destinationFolders.length && <span className="p-2 text-sm text-slate-600">没有下级目录</span>}
        </div>}
      </Modal>

      <Modal isOpen={showDeleteModal} onClose={() => !operationInProgress && setShowDeleteModal(false)} title="确认删除" danger footer={<>
        <Button variant="secondary" size="sm" onClick={() => setShowDeleteModal(false)} disabled={operationInProgress}>取消</Button>
        <Button variant="danger" size="sm" onClick={() => void deleteOne()} disabled={operationInProgress}>
          <Trash2 size={13} />{operationInProgress ? '删除中…' : '确认删除'}
        </Button>
      </>}>
        <p className="text-sm text-slate-800">确定删除{targetItem?.type === 'folder' ? '文件夹及全部子内容' : '文件'}？删除后无法撤销。</p>
        <p className="mt-2 text-sm font-semibold text-slate-800 [overflow-wrap:anywhere]">{targetItem ? itemDisplayName(targetItem) : ''}</p>
        {dialogError && <p role="alert" className="mt-2 text-sm text-rose-800">{dialogError}</p>}
      </Modal>

      {batchDeleteTargets && (
        <Modal
          isOpen
          onClose={() => !operationInProgress && setBatchDeleteTargets(null)}
          title="批量删除确认"
          danger
          footer={<>
            <Button variant="secondary" size="sm" disabled={operationInProgress} onClick={() => setBatchDeleteTargets(null)}>取消</Button>
            {hiddenDeleteCount > 0 && visibleDeleteTargets.length > 0 && (
              <Button variant="secondary" size="sm" disabled={operationInProgress} onClick={() => void deleteSelected(visibleDeleteTargets)}>
                仅删除当前可见的 {visibleDeleteTargets.length} 项
              </Button>
            )}
            <Button variant="danger" size="sm" disabled={operationInProgress} onClick={() => void deleteSelected(batchDeleteTargets)}>
              {operationInProgress ? '删除中…' : `确认删除 ${batchDeleteTargets.length} 项${hiddenDeleteCount ? '（含隐藏项）' : ''}`}
            </Button>
          </>}
        >
          <div className="space-y-3 text-[var(--cd-font-size-sm)]">
            <p className="text-[var(--cd-color-text-secondary)]">已选中 {batchDeleteTargets.length} 项。删除后无法撤销。</p>
            {hiddenDeleteCount > 0 && (
              <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 font-semibold text-amber-900">
                其中包含 {hiddenDeleteCount} 项在当前筛选下已隐藏的项目
              </p>
            )}
            <ul className="divide-y divide-[var(--cd-color-border)] rounded-md border border-[var(--cd-color-border)]" aria-label="待删除项目">
              {batchDeleteTargets.map(({ item, hidden }) => (
                <li key={item.name} className="space-y-0.5 px-3 py-2 [overflow-wrap:anywhere]">
                  <p className="font-semibold text-[var(--cd-color-text-primary)]">{itemDisplayName(item)}</p>
                  <p className="text-[var(--cd-color-text-secondary)]">{item.name}</p>
                  {item.type === 'folder' && <p className="text-rose-700">文件夹（递归删除全部子内容）</p>}
                  {hidden && <p className="text-amber-900">筛选已隐藏</p>}
                </li>
              ))}
            </ul>
          </div>
        </Modal>
      )}
    </div>
  );
}
