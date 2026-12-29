'use client';
import {createReadingContext,readingHeaders} from '@/src/utils/readingAuditContext';

import { useDraftTarget, useDraftEntry } from '@/src/hooks/useDraftTarget';
import { useFormDraft } from '@/src/hooks/useFormDraft';
import { formDraft } from '@/src/lib/drafts/registry';
import { FormDraftPanel } from '@/src/components/drafts/FormDraftPanel';
import { draftOriginal, useFileFormDraft } from '@/src/hooks/useFileFormDraft';
import * as React from 'react';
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
type UploadEntry = { operation?: string; transferred?: boolean; id: string; name: string; status: UploadStatus; progress: number; message?: string };
const uuid = (value?: string) => value && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value) ? value : undefined;
type UploadWork = { sent?: boolean; file: File; id: string; prefix: string; controller: AbortController; receipt?: string; transferred?: boolean };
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
  if (!value) return '—';
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return '—';
  return new Intl.DateTimeFormat('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit' }).format(parsed);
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

function uploadToOSS(host: string, formData: FormData, onProgress: (progress: number) => void, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    if (signal.aborted) { reject(new Error('上传已取消')); return; }
    const abort = () => xhr.abort();
    signal.addEventListener('abort', abort, { once: true });
    xhr.addEventListener('loadend', () => signal.removeEventListener('abort', abort), { once: true });
    xhr.open('POST', host);
    xhr.upload.addEventListener('progress', (event) => {
      if (event.lengthComputable) onProgress(Math.round((event.loaded / event.total) * 100));
    });
    xhr.addEventListener('load', () => {
      if (xhr.status >= 200 && xhr.status < 300) resolve();
      else reject(new Error(`云端存储上传失败（状态码 ${xhr.status}）`));
    });
    xhr.addEventListener('error', () => reject(new Error('云端存储上传网络错误')));
    xhr.addEventListener('abort', () => reject(new Error('上传已取消')));
    xhr.send(formData);
  });
}

export function OSSManager({ userEmail }: { userEmail: string }) {
  const { session, status } = useAppSession();
  const { targetUserId, targetRole } = useImpersonation();
  const token = session?.session.access_token;
  React.useEffect(() => { if (status === 'unauthenticated') clearResearchDirectories(); }, [status]);
  if (status !== 'authenticated' || !session || !token || session.user.app_metadata?.must_change_password) {
    return status === 'unauthenticated' ? <ErrorState title="登录状态已失效" /> : <LoadingState label="正在加载研究资料" />;
  }
  const userId = session.session.user.id;
  const scope = JSON.stringify([process.env.NEXT_PUBLIC_SUPABASE_URL, userId, session.user.id, session.role, targetUserId, targetRole]);
  return <OSSWorkspace key={scope} scope={scope} userId={userId} token={token} userEmail={session.user.email || userEmail} role={session.role} targetUserId={targetUserId} />;
}

function OSSWorkspace({ userEmail, scope, token, userId, role, targetUserId }: {
  userEmail: string; scope: string; token: string; userId: string; role: string; targetUserId: string | null;
}) {
  const [currentPrefix, setCurrentPrefix] = React.useState('');
  const [items, setItems] = React.useState<ResearchLibraryItem[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [loadError, setLoadError] = React.useState('');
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
  const [uploads, setUploads] = React.useState<UploadEntry[]>([]);
  const [uploading, setUploading] = React.useState(false);
  const [operationInProgress, setOperationInProgress] = React.useState(false);

  const [showCreateFolderModal, setShowCreateFolderModal] = React.useState(false);
  const [showRenameModal, setShowRenameModal] = React.useState(false);
  const [showDeleteModal, setShowDeleteModal] = React.useState(false);
  const [batchDeleteTargets, setBatchDeleteTargets] = React.useState<BatchDeleteTarget[] | null>(null);
  const [targetItem, setTargetItem] = React.useState<ResearchLibraryItem | null>(null);
  const [newName, setNewName] = React.useState('');
  const [folderName, setFolderName] = React.useState('');
  const currentPrefixRef = React.useRef('');
  const listRequest = React.useRef<DirectoryRequest | null>(null);
  const mounted = React.useRef(true);
  const fileInputRef = React.useRef<HTMLInputElement>(null);
  const uploadBatchActive = React.useRef(false);
  const [uploadWork] = React.useState(() => new Map<string, UploadWork>());
  React.useEffect(() => () => {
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
  const pendingUploads = uploads.filter(entry => ['queued', 'uploading', 'confirming', 'error'].includes(entry.status));
  // OSS policies and signatures stay in the transfer. The account-bound UUID
  // lets confirm-upload verify a lost response without retransmitting bytes.
  const queueState = (entries: UploadEntry[]) => ({
    prefix: queuePrefix, jobs: entries.map(({ id, status, progress, operation, transferred }) => ({
      id, status, progress: Math.floor(progress / 10) * 10, operation: uuid(operation), transferred: !!transferred,
    })),
  });
  const uploadDraft = useFileFormDraft({
    enabled: canManage && queueEnabled, form: formDraft('ossUpload', 'research'),
    value: queueState(pendingUploads),
    dirty: !!pendingUploads.length, paused: !pendingUploads.length && target?.form !== 'ossUpload',
    onRecover: ({ prefix, jobs }, originals) => {
      if (uploadBatchActive.current || typeof prefix !== 'string' || prefix.startsWith('/') || prefix.includes('..'))
        throw new Error('请核对目标文件夹。');
      armed.current = null;
      uploadWork.clear();
      setQueuePrefix(prefix);
      setUploads(jobs.flatMap(job => {
        const source = originals.find(file => file.slot === job.id);
        return source ? [{ ...job, name: source.name, status: 'error' as const, operation: uuid(job.operation),
          message: job.transferred ? '原传输待核实' : '已中断 · 上次 ' + job.progress + '%' }] : [];
      }));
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

  const denyDirectory = React.useCallback((message: string) => {
    clearResearchDirectories();
    listRequest.current?.controller.abort();
    listRequest.current = null;
    setItems([]);
    setSelectedItems(new Set());
    setBatchDeleteTargets(null);
    resetPaging();
    setLoading(false);
    setLoadError(message);
  }, [resetPaging]);

  const activeToken = React.useRef(token);
  React.useLayoutEffect(() => { activeToken.current = token; }, [token]);
  const listAuthorization = React.useCallback(async () => {
    const { data: { session }, error } = await supabase.auth.getSession();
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
    if (response.status === 401 || response.status === 403) return denyDirectory(result.message || '资料访问权限已失效');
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
    currentPrefixRef.current = prefix;
    setLoading(true);
    setLoadError('');
    resetPaging();
    setCurrentPrefix(prefix);
    setSelectedItems(new Set());
    setBatchDeleteTargets(null);
    try {
      const authorization = await listAuthorization();
      if (!isCurrent(request)) return;
      if (!authorization) return denyDirectory('登录身份已变化，请重试');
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
      setLoadError(error instanceof Error ? error.message : '资料列表加载失败');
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
      if (!authorization) return denyDirectory('登录身份已变化，请重试');
      await readPage(request, authorization, marker);
    } catch (error) {
      if (isCurrent(request)) setMoreError(error instanceof Error ? error.message : '更多资料加载失败');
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
          denyDirectory(result.message || '资料访问权限已失效');
        }
        if (!response.ok || result.status !== 'success' || typeof result.url !== 'string') {
          throw new Error(result.message || '资料访问失败');
        }
        popup.location.replace(result.url);
      } catch (error) {
        popup.close();
        setNotice({ tone: 'error', text: error instanceof Error ? error.message : '资料访问失败' });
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
  const renameValue = { source: targetItem?.name ?? '', name: newName };
  const validPath = (value: string) => typeof value === 'string' && !value.startsWith('/') &&
    !value.split('/').some(part => part === '..' || part === '.') && value.length <= 1024;
  const folder = useFormDraft({
    form: resumeFolder ? { ...folderKey(''), draftId: fromCenter.draft_id } : folderKey(currentPrefix),
    enabled: canManage && (showCreateFolderModal || resumeFolder), value: showCreateFolderModal ? folderValue : undefined,
    dirty: showCreateFolderModal && !!folderName,
    onRecover: item => {
      if (!validPath(item.prefix) || typeof item.name !== 'string' ||
        (resumeFolder ? fromCenter.draft_id !== folderKey(item.prefix).draftId : item.prefix !== currentPrefix)) throw Error('请核对原目录。');
      setResuming(false);
      if (item.prefix !== currentPrefix) void loadReports(item.prefix, true);
      setFolderName(item.name);
      setShowCreateFolderModal(true);
    },
  });
  const [resumeName, setResumeName] = React.useState<typeof renameValue>();
  const rename = useFormDraft({
    form: resumeMove ? { ...moveKey(''), draftId: fromCenter.draft_id } : moveKey(renameValue.source),
    enabled: canManage && (showRenameModal || resumeMove), value: showRenameModal ? renameValue : undefined,
    dirty: showRenameModal && newName !== targetItem?.name,
    onRecover: item => {
      if (!item.source || !validPath(item.source) || typeof item.name !== 'string' ||
        (resumeMove ? fromCenter.draft_id !== moveKey(item.source).draftId : item.source !== targetItem?.name))
        throw Error('请核对原文件。');
      if (resumeMove) {
        setResumeName(item);
        void loadReports(researchDirectoryParent(item.source), true);
      } else setNewName(item.name);
    },
  });
  useDraftEntry('ossRename', () => {
    if (!resumeName || loading || !canManage || currentPrefix !== researchDirectoryParent(resumeName.source)) return false;
    const file = items.find(item => item.type === 'file' && item.name === resumeName.source);
    if (!file) return false;
    setResuming(false);
    setTargetItem(file);
    setNewName(resumeName.name);
    setResumeName(undefined);
    setShowRenameModal(true);
    return true;
  });

  const openCreateFolder = () => {
    if (!canManage) return setNotice({ tone: 'warning', text: isImpersonating ? '用户模拟期间为只读模式。' : '只有管理员可以创建文件夹。' });
    setResuming(false);
    setResumeName(undefined);
    setFolderName('');
    setShowCreateFolderModal(true);
  };

  const createFolder = async () => {
    if (!canManage || operationInProgress || !folderName.trim()) return setNotice({ tone: 'warning', text: '请输入文件夹名称。' });
    setOperationInProgress(true);
    try {
      const revision = await folder.prepare(folderValue);
      const headers = await authHeaders();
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
      setNotice({ tone: 'error', text: error instanceof Error ? error.message : '创建失败' });
    } finally {
      setOperationInProgress(false);
    }
  };

  const updateUpload = (id: string, patch: Partial<UploadEntry>) => {
    if (mounted.current) setUploads(current => current.map(item => item.id === id ? { ...item, ...patch } : item));
  };

  const confirmTransfer = async (work: Pick<UploadWork, 'receipt' | 'transferred'>) => {
    const authorization = await listAuthorization();
    if (!mounted.current || !authorization) throw new Error('登录身份已变化，请重新核对文件版本。');
    const response = await fetch('/api/oss?action=confirm-upload', {
      method: 'POST', headers: { ...authorization.headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ operation_id: work.receipt }),
    });
    if (response.ok) return true;
    const error = await response.json().catch(() => ({}));
    if (!work.transferred && error.code === 'OBJECT_ABSENT') return false;
    throw new Error(error.message || '版本尚未确认，可重试确认。');
  };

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
          work.receipt = undefined;
        }
        pending.push(work);
      }
      if (pending.length) {
        const authorization = await listAuthorization();
        if (!authorization || !mounted.current) throw new Error('登录身份已变化，请重新选择要上传的文件。');
        const response = await fetch('/api/oss?action=prepare-upload', {
          method: 'POST', headers: { ...authorization.headers, 'Content-Type': 'application/json' },
          body: JSON.stringify({ version_evidence: 1, files: pending.map(({ file, prefix }) => ({ file_name: prefix + file.name, size: file.size })) }), cache: 'no-store',
        });
        const signature = await response.json().catch(() => ({}));
        if (!response.ok || signature.status !== 'success') throw new Error(response.status >= 500 ? '暂时无法开始上传，请重试。' : signature.message || '暂时无法开始上传。');
        if (uploadDraft.cloud.identity) {
          const registered = pendingUploads.map(entry => {
            const work = pending.find(row => row.id === entry.id);
            if (!work) return entry;
            const permit = signature.files?.find((item: { file_name: string }) => item.file_name === work.prefix + work.file.name);
            const operation = uuid(permit?.operation_id);
            if (!operation) throw new Error('无法核对上传编号，请重新尝试。');
            work.receipt = operation;
            updateUpload(entry.id, { operation, transferred: false });
            return { ...entry, operation, transferred: false };
          });
          // Record all issued operation identifiers before the first byte goes
          // to OSS, including when two transfers start concurrently.
          await uploadDraft.checkpoint(queueState(registered));
        }
        let next = 0;
        const uploadNext = async () => {
          while (next < pending.length && mounted.current) {
            const work = pending[next++];
            const { id, controller, file, prefix } = work;
            if (controller.signal.aborted) continue;
            try {
              const current = await listAuthorization();
              if (!current || !mounted.current) throw new Error('登录身份已变化，文件未上传。');
              if (controller.signal.aborted) continue;
              const key = prefix + file.name;
              const permit = signature.files?.find((item: { file_name: string }) => item.file_name === key);
              if (!permit) throw new Error('上传凭据缺失');
              const formData = new FormData();
              formData.append('key', key);
              formData.append('policy', permit.policy);
              formData.append('OSSAccessKeyId', signature.accessid);
              formData.append('signature', permit.signature);
              formData.append('x-oss-forbid-overwrite', 'true');
              formData.append('x-oss-meta-operation-id', permit.operation_id);
              formData.append('success_action_status', '200');
              formData.append('file', file);
              work.receipt = permit.operation_id;
              updateUpload(id, { status: 'uploading', operation: uuid(work.receipt), progress: 1, message: undefined });
              work.sent = true;
              await uploadToOSS(signature.host, formData, progress => updateUpload(id, { progress }), controller.signal);
              work.transferred = true;
              updateUpload(id, { status: 'confirming', transferred: true, progress: 100 });
              await confirmTransfer(work);
              succeeded++;
              updateUpload(id, { status: 'success', progress: 100 });
              uploadWork.delete(id);
            } catch (error) {
              if (controller.signal.aborted && work.sent && work.receipt && mounted.current) {
                updateUpload(id, { status: 'confirming', message: '正在核对停止前的上传结果' });
                try {
                  if (await confirmTransfer(work)) {
                    work.transferred = true;
                    succeeded++;
                    updateUpload(id, { status: 'success', progress: 100, message: '停止前已上传完成' });
                  } else updateUpload(id, { status: 'cancelled', message: '已停止传输' });
                } catch {
                  failed++;
                  updateUpload(id, { status: 'error', message: '传输已中断，请重试核对上传结果。' });
                }
                uploadWork.delete(id);
              } else if (!controller.signal.aborted) {
                failed++;
                updateUpload(id, { status: 'error', message: error instanceof Error ? error.message : '上传失败' });
              }
            }
          }
        };
        await Promise.all(Array.from({ length: Math.min(MAX_SIMULTANEOUS_UPLOADS, pending.length) }, uploadNext));
      }
      if (mounted.current) {
        const cancelled = jobs.length - succeeded - failed;
        setNotice(jobs.length + skipped > 1 ? { tone: failed || cancelled || skipped ? 'warning' : 'success', text: `成功 ${succeeded} 个，失败 ${failed} 个，未上传 ${cancelled + skipped} 个。` } : null);
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : '上传失败';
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
    if (!files.length || loading || loadError || truncated || uploadBatchActive.current || archiving || pendingUploads.length) return;
    if (!canManage) return setNotice({ tone: 'warning', text: isImpersonating ? '用户模拟期间为只读模式。' : '只有管理员可以上传文件。' });

    const namesInBatch = new Set<string>();
    const queue = files.map((file) => {
      const nameKey = file.name.trim().toLowerCase();
      const entry: UploadEntry = { id: crypto.randomUUID(), name: file.name, status: 'queued', progress: 0 };
      if (!isSupportedResearchFile(file.name)) {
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
    if (uploading || uploadDraft.offered || queuePrefix !== currentPrefix || loading || truncated || loadError) return;
    const file = uploadDraft.items.find(row => row.slot === entry.id)?.file;
    if (!file && entry.operation) {
      uploadBatchActive.current = true;
      setUploading(true);
      updateUpload(entry.id, { status: 'confirming' });
      void confirmTransfer({ receipt: entry.operation, transferred: entry.transferred }).then(confirmed => {
        if (!confirmed) throw new Error('文件尚未上传，请回到原设备继续。');
        updateUpload(entry.id, { status: 'success', progress: 100 });
        return refreshDirectory(queuePrefix);
      }).catch(error => updateUpload(entry.id, { status: 'error', message: error.message }))
        .finally(() => { uploadBatchActive.current = false; setUploading(false); });
      return;
    }
    if (!file) return;
    if (!entry.operation && isDuplicateUploadName(items, file.name)) {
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
      updateUpload(id, { status: 'confirming', message: '正在核对停止前的上传结果' });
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
    setNewName(item.name);
    setShowRenameModal(true);
  };

  const renameItem = async () => {
    if (!canManage || operationInProgress || !targetItem || !newName.trim() || newName.trim() === targetItem.name) return;
    const oldKey = targetItem.name;
    const newKey = newName.trim();
    const refreshMove = () => refreshDirectory(researchDirectoryParent(oldKey), [researchDirectoryParent(newKey)], oldKey.endsWith('/') ? [oldKey, newKey] : []);
    setOperationInProgress(true);
    try {
      const revision = await rename.prepare(renameValue);
      const headers = await authHeaders();
      const response = await fetch('/api/oss?action=move', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify({ oldKey, newKey }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok || result.status !== 'success') {
        if (result.stats?.copied || result.stats?.deleted) await refreshMove();
        throw new Error(result.message || '重命名失败');
      }
      await rename.complete(revision);
      setShowRenameModal(false);
      setNotice({ tone: 'success', text: result.message || '名称已更新。' });
      await refreshMove();
    } catch (error) {
      setNotice({ tone: 'error', text: error instanceof Error ? error.message : '重命名失败' });
    } finally {
      setOperationInProgress(false);
    }
  };

  const openDelete = (item: ResearchLibraryItem) => {
    if (!canManage) return setNotice({ tone: 'warning', text: '当前为只读模式。' });
    setTargetItem(item);
    setShowDeleteModal(true);
  };

  const deleteOne = async () => {
    if (!targetItem) return;
    const key = targetItem.name;
    const refreshDelete = () => refreshDirectory(researchDirectoryParent(key), [], key.endsWith('/') ? [key] : []);
    setOperationInProgress(true);
    try {
      const headers = await authHeaders();
      const response = await fetch(`/api/oss?action=delete&file=${encodeURIComponent(key)}`, { method: 'POST', headers });
      const result = await response.json().catch(() => ({}));
      if (!response.ok || result.status !== 'success') {
        if (result.stats?.deleted) await refreshDelete();
        throw new Error(result.message || '删除失败');
      }
      setShowDeleteModal(false);
      setNotice({ tone: 'success', text: result.message || '项目已删除。' });
      await refreshDelete();
    } catch (error) {
      setNotice({ tone: 'error', text: error instanceof Error ? error.message : '删除失败' });
    } finally {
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
    if (!canManage || operationInProgress || !targets.length) return;
    const attempted = targets.length;
    const refreshSelection = () => refreshDirectory(currentPrefix, [], targets
      .filter(({ item }) => item.type === 'folder')
      .map(({ item }) => item.name));
    setOperationInProgress(true);
    let success = 0;
    let failed = 0;
    let sent = false;
    try {
      const authorization = await listAuthorization();
      if (!authorization || !mounted.current) throw new Error('登录身份已变化，请重新选择要删除的项目。');
      const { headers } = authorization;
      for (const { item: { name } } of targets) {
        sent = true;
        const response = await fetch(`/api/oss?action=delete&batch=1&file=${encodeURIComponent(name)}`, { method: 'POST', headers });
        if (response.ok) success += 1; else failed += 1;
      }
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
      setNotice({ tone: failed ? 'warning' : 'success', text: `批量删除完成：成功 ${success} 个，失败 ${failed} 个。` });
      await refreshSelection();
    } catch (error) {
      setNotice({ tone: 'error', text: error instanceof Error ? error.message : '批量删除失败' });
      if (sent) await refreshSelection();
    } finally {
      setBatchDeleteTargets(null);
      setOperationInProgress(false);
    }
  };

  const breadcrumbParts = currentPrefix.split('/').filter(Boolean);

  return (
    <div className="flex h-full min-h-0 flex-col bg-[var(--cd-color-workspace)]">
      <div className="shrink-0 border-b border-slate-200/90 bg-[#f8fafc] px-3 py-3 sm:px-4">
        <div className="flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
          <nav aria-label="资料库路径" className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5 text-xs text-slate-500">
              <button type="button" onClick={() => void loadReports('')} className="font-semibold text-[var(--cd-color-brand)] transition hover:underline">全部资料</button>
              {breadcrumbParts.map((part, index) => {
                const prefix = `${breadcrumbParts.slice(0, index + 1).join('/')}/`;
                return <React.Fragment key={prefix}><span className="text-slate-300">/</span><button type="button" onClick={() => void loadReports(prefix)} className="max-w-40 truncate transition hover:text-[var(--cd-color-brand)]">{part}</button></React.Fragment>;
              })}
            </div>
          </nav>
          <div className="flex flex-wrap items-center gap-2">
            {currentPrefix ? <Button variant="secondary" size="sm" onClick={goUp}><ArrowUp size={14} />上一级</Button> : null}
            <Button variant="secondary" size="sm" onClick={() => void loadReports(currentPrefix, true)} disabled={loading}><RefreshCw size={14} />刷新</Button>
            {canManage ? <>
              <Button variant="secondary" size="sm" onClick={openCreateFolder}><FolderPlus size={14} />新建文件夹</Button>
              {!queueEnabled && <Button size="sm" variant="ghost" disabled={loading} onClick={() => setQueueEnabled(true)}>继续上传草稿</Button>}
              <input ref={fileInputRef} type="file" multiple accept=".pdf,.ppt,.pptx,.doc,.docx,.xls,.xlsx" className="hidden" onChange={(event) => void executeUpload(event)} />
              <Button size="sm" onClick={() => fileInputRef.current?.click()} loading={uploading} loadingLabel="上传中…" disabled={loading || Boolean(loadError) || truncated || uploadDraft.offered || archiving || !!pendingUploads.length}><Upload size={14} />上传文件</Button>
            </> : null}
          </div>
        </div>

        <div className="mt-2 grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 md:grid-cols-[minmax(220px,1fr)_160px_170px_auto]">
          <label className="relative block">
            <span className="sr-only">搜索当前目录资料</span>
            <Search aria-hidden="true" size={14} className="pointer-events-none absolute left-2.5 top-1/2 z-10 -translate-y-1/2 text-slate-400" />
            <Input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="搜索当前目录资料…" className="pl-8" />
          </label>
          <button type="button" aria-expanded={filtersOpen} aria-controls="library-filters" className="justify-self-start text-sm text-slate-600 md:hidden" onClick={() => setFiltersOpen(!filtersOpen)}>筛选与排序{typeFilter !== 'all' ? '（已筛选）' : ''}</button>
          <div id="library-filters" className={filtersOpen ? 'col-span-2 grid grid-cols-2 gap-2 md:contents' : 'hidden md:contents'}>
          <select aria-label="资料类型" value={typeFilter} onChange={(event) => setTypeFilter(event.target.value as LibraryTypeFilter)} className="h-[var(--cd-control-height-md)] rounded-[var(--cd-radius-md)] border border-[var(--cd-color-border)] bg-[var(--cd-color-surface)] px-2.5 text-xs text-[var(--cd-color-text-primary)] outline-none transition focus:border-[var(--cd-color-brand)] focus:ring-2 focus:ring-[var(--cd-color-focus)]">
            <option value="all">全部类型</option><option value="folder">文件夹</option><option value="pdf">PDF 文档</option><option value="presentation">演示文稿</option><option value="document">文字文档</option><option value="spreadsheet">电子表格</option><option value="other">其他文件</option>
          </select>
          <select aria-label="排序" value={sort} onChange={(event) => setSort(event.target.value as LibrarySort)} className="h-[var(--cd-control-height-md)] rounded-[var(--cd-radius-md)] border border-[var(--cd-color-border)] bg-[var(--cd-color-surface)] px-2.5 text-xs text-[var(--cd-color-text-primary)] outline-none transition focus:border-[var(--cd-color-brand)] focus:ring-2 focus:ring-[var(--cd-color-focus)]">
            <option value="modified-desc">最近修改优先</option><option value="modified-asc">最早修改优先</option><option value="name-asc">按名称升序</option><option value="size-desc">按文件大小</option>
          </select>
          </div>
          <div className="col-span-2 flex items-center justify-end gap-3 md:col-span-1">
            {filtersActive ? <button type="button" onClick={clearFilters} className="text-xs font-semibold text-[var(--cd-color-brand)] hover:underline">清除筛选</button> : null}
          </div>
        </div>
      </div>

      {notice ? <div className={`mx-3 mt-3 flex shrink-0 items-start justify-between gap-3 rounded-md border px-3 py-2 text-xs sm:mx-4 ${notice.tone === 'success' ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : notice.tone === 'warning' ? 'border-amber-200 bg-amber-50 text-amber-800' : 'border-rose-200 bg-rose-50 text-rose-800'}`}><span>{notice.text}</span><button type="button" onClick={() => setNotice(null)} aria-label="关闭状态"><X size={14} /></button></div> : null}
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
        }} disabled={uploading || archiving} className="text-xs text-slate-500 transition hover:text-slate-800">清除</button></div>
        <div className={`grid max-h-40 gap-1.5 overflow-y-auto ${uploads.length > 1 ? 'lg:grid-cols-2' : ''}`}>
          {uploads.map((entry) => <div key={entry.id} className="flex min-w-0 items-center gap-2 rounded-md border border-slate-100 bg-slate-50/50 px-2 py-1.5 text-xs">
            {entry.status === 'success' ? <CheckCircle2 size={13} className="shrink-0 text-emerald-600" /> : entry.status === 'error' || entry.status === 'unsupported' || entry.status === 'duplicate' ? <XCircle size={13} className="shrink-0 text-rose-500" /> : <Upload size={13} className="shrink-0 text-[var(--cd-color-brand)]" />}
            <div className="min-w-0 flex-1 sm:max-w-[calc(100%_-_7rem)] sm:flex-initial"><div className="truncate font-medium text-slate-700">{entry.name}</div><div className={entry.status === 'error' ? 'text-rose-700' : 'text-slate-500'}>{entry.status === 'uploading' ? `${entry.progress}% · 正在上传` : entry.message || UPLOAD_STATUS_LABELS[entry.status]}</div></div>
            {(entry.status === 'queued' || entry.status === 'uploading') && <button type="button" aria-label={'取消上传 ' + entry.name} className="min-h-8 px-2 text-xs text-slate-600" onClick={() => cancelUpload(entry.id)}>取消</button>}
            {entry.status === 'error' && <button type="button" aria-label={'重试 ' + entry.name} disabled={uploading || (!entry.operation && !uploadDraft.items.some(file => file.slot === entry.id && file.file)) || queuePrefix !== currentPrefix || uploadDraft.offered} className="min-h-8 px-2 text-xs text-[var(--cd-color-brand)] disabled:opacity-50" onClick={() => retryUpload(entry)}>{entry.transferred ? '重试确认' : '重试'}</button>}
            {entry.status === 'uploading' ? <div className="h-1 w-16 overflow-hidden rounded bg-slate-100"><div className="h-full bg-[var(--cd-color-brand)]" style={{ width: `${entry.progress}%` }} /></div> : null}
          </div>)}
        </div>
      </div> : null}

      <div className="min-h-0 flex-1 overflow-auto p-3 sm:p-4">
        {loading ? <LoadingState label="正在加载研究资料" /> : loadError ? <ErrorState title="资料库加载失败" description={loadError} action={<Button variant="secondary" size="sm" onClick={() => void loadReports(currentPrefix, true)}>重试</Button>} /> : visibleItems.length === 0 ? <EmptyState title={filtersActive ? '没有匹配的资料' : '当前目录为空'} description={filtersActive ? '请调整搜索词或文件类型筛选。' : '此目录暂时没有可浏览的研究资料。'} action={filtersActive ? <Button variant="secondary" size="sm" onClick={clearFilters}>清除筛选</Button> : undefined} /> : <>
          <div className="hidden overflow-hidden rounded-md border border-slate-200 bg-white md:block">
            <table className="w-full table-fixed text-left text-xs">
              <thead className="sticky top-0 z-10 border-b border-slate-200 bg-slate-50/95 text-xs font-semibold text-slate-500"><tr>{canManage ? <th className="w-10 px-3 py-2.5"><input type="checkbox" aria-label="全选" checked={allVisibleSelected} onChange={toggleAllVisible} /></th> : null}<th className="px-3 py-2.5">名称</th><th className="w-28 px-3 py-2.5">类型</th><th className="w-28 px-3 py-2.5">大小</th><th className="w-32 px-3 py-2.5">修改时间</th><th className="w-52 px-3 py-2.5 text-right">操作</th></tr></thead>
              <tbody className="divide-y divide-slate-100">{visibleItems.map((item) => <tr key={item.name} className="transition-colors hover:bg-slate-50/80">{canManage ? <td className="px-3 py-2.5"><input type="checkbox" aria-label={`选择 ${itemDisplayName(item)}`} checked={selectedItems.has(item.name)} onChange={() => toggleSelected(item.name)} /></td> : null}<td className="min-w-0 px-3 py-2.5"><button type="button" onClick={() => item.type === 'folder' ? void loadReports(item.name) : openLibraryFile(item, 'preview', 'name')} className="flex max-w-full items-center gap-2 font-medium text-slate-800 transition hover:text-[var(--cd-color-brand)]"><span className="shrink-0 text-slate-400">{item.type === 'folder' ? <Folder size={15} /> : <File size={15} />}</span><span className="truncate" title={itemDisplayName(item)}>{itemDisplayName(item)}</span></button></td><td className="px-3 py-2.5 text-slate-500">{typeLabel(item)}</td><td className="px-3 py-2.5 tabular-nums text-slate-500">{item.type === 'folder' ? '—' : item.size || '—'}</td><td className="px-3 py-2.5 text-slate-500">{formatDate(item.lastModified)}</td><td className="px-3 py-2.5 text-right"><div className="flex justify-end gap-1">{item.type === 'file' ? <Button variant="ghost" size="sm" onClick={() => openLibraryFile(item, 'download', 'download_button')}><Download size={13} />下载</Button> : null}{canManage && item.type === 'file' ? <Button variant="ghost" size="sm" onClick={() => openRename(item)}><Edit2 size={13} />重命名</Button> : null}{canManage ? <Button variant="ghost" size="sm" className="text-rose-600" onClick={() => openDelete(item)}><Trash2 size={13} />删除</Button> : null}</div></td></tr>)}</tbody>
            </table>
          </div>

          {canManage && <label className="flex min-h-11 items-center gap-2 text-sm md:hidden"><input type="checkbox" checked={allVisibleSelected} onChange={toggleAllVisible} />全选当前筛选结果</label>}
          <div className="divide-y divide-slate-100 overflow-hidden rounded-md border border-slate-200 bg-white md:hidden">{visibleItems.map((item) => <div key={item.name} className="p-3"><div className="flex items-start gap-2"><span className="mt-0.5 shrink-0 text-slate-400">{item.type === 'folder' ? <Folder size={16} /> : <File size={16} />}</span><button type="button" onClick={() => item.type === 'folder' ? void loadReports(item.name) : openLibraryFile(item, 'preview', 'name')} className="min-w-0 flex-1 text-left"><div className="break-words text-xs font-semibold text-slate-800">{itemDisplayName(item)}</div><div className="mt-1 text-xs text-slate-600">{typeLabel(item)} · {item.type === 'folder' ? '文件夹' : item.size || '—'} · {formatDate(item.lastModified)}</div></button>{canManage ? <input type="checkbox" aria-label={`选择 ${itemDisplayName(item)}`} checked={selectedItems.has(item.name)} onChange={() => toggleSelected(item.name)} /> : null}</div><div className="mt-2 flex flex-wrap justify-end gap-1">{item.type === 'file' ? <Button variant="secondary" size="sm" onClick={() => openLibraryFile(item, 'download', 'download_button')}><Download size={13} />下载</Button> : null}{canManage && item.type === 'file' ? <Button variant="secondary" size="sm" onClick={() => openRename(item)}><Edit2 size={13} />重命名</Button> : null}{canManage ? <Button variant="ghost" size="sm" className="text-rose-600" onClick={() => openDelete(item)}><Trash2 size={13} />删除</Button> : null}</div></div>)}</div>
        </>}
      </div>

      {canManage && selectedItems.size ? <div className="shrink-0 border-t border-slate-200 bg-[#f8fafc] px-3 py-2 sm:px-4"><div className="flex items-center justify-between gap-3"><span className="text-xs text-slate-600">已选择 {selectedItems.size} 项</span><Button variant="danger" size="sm" disabled={operationInProgress} onClick={openBatchDelete}><Trash2 size={13} />删除选中</Button></div></div> : null}

      <Modal isOpen={showCreateFolderModal} onClose={() => !operationInProgress && setShowCreateFolderModal(false)} title="新建文件夹"><FormDraftPanel draft={folder} /><label className="block text-xs font-medium text-slate-700">文件夹名称<Input disabled={operationInProgress} autoFocus value={folderName} onChange={(event) => setFolderName(event.target.value)} onKeyDown={(event) => event.key === 'Enter' && void createFolder()} className="mt-1.5" /></label><div className="mt-4 flex justify-end gap-2"><Button variant="secondary" size="sm" onClick={() => setShowCreateFolderModal(false)} disabled={operationInProgress}>取消</Button><Button size="sm" onClick={() => void createFolder()} disabled={operationInProgress || !folderName.trim()}>{operationInProgress ? '创建中…' : '创建'}</Button></div></Modal>

      <Modal isOpen={showRenameModal} onClose={() => !operationInProgress && setShowRenameModal(false)} title="重命名或移动"><FormDraftPanel draft={rename} /><label className="block text-xs font-medium text-slate-700">目标路径<Input disabled={operationInProgress} autoFocus value={newName} onChange={(event) => setNewName(event.target.value)} onKeyDown={(event) => event.key === 'Enter' && void renameItem()} className="mt-1.5 font-mono" /></label><p className="mt-2 text-xs text-slate-500">修改完整云端存储路径可移动文件；服务端移动逻辑保持不变。</p><div className="mt-4 flex justify-end gap-2"><Button variant="secondary" size="sm" onClick={() => setShowRenameModal(false)} disabled={operationInProgress}>取消</Button><Button size="sm" onClick={() => void renameItem()} disabled={operationInProgress || !newName.trim() || newName.trim() === targetItem?.name}>{operationInProgress ? '处理中…' : '确认'}</Button></div></Modal>

      <Modal isOpen={showDeleteModal} onClose={() => !operationInProgress && setShowDeleteModal(false)} title="确认删除" danger><div className="rounded-md border border-rose-200 bg-rose-50 p-3"><p className="text-xs text-rose-900">确定删除以下{targetItem?.type === 'folder' ? '文件夹' : '文件'}？</p><p className="mt-2 break-all font-mono text-xs font-semibold text-rose-700">{targetItem ? itemDisplayName(targetItem) : ''}</p>{targetItem?.type === 'folder' ? <p className="mt-2 text-xs font-medium text-rose-700">文件夹删除会递归删除其中所有对象，无法撤销。</p> : null}</div><div className="mt-4 flex justify-end gap-2"><Button variant="secondary" size="sm" onClick={() => setShowDeleteModal(false)} disabled={operationInProgress}>取消</Button><Button variant="danger" size="sm" onClick={() => void deleteOne()} disabled={operationInProgress}><Trash2 size={13} />{operationInProgress ? '删除中…' : '确认删除'}</Button></div></Modal>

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
