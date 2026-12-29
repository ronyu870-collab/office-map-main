'use client';

import { useDraftEntry } from '@/src/hooks/useDraftTarget';
import { DEV_PLAN_MODULES, devPlanHref } from '@/src/lib/admin/dev-plans/model';
import { convertFeedbackToDevPlan } from '@/src/services/devPlanApi';

import { formDraft } from '@/src/lib/drafts/registry';
import { FormDraftPanel } from '@/src/components/drafts/FormDraftPanel';
import { useFileFormDraft } from '@/src/hooks/useFileFormDraft';
import { ImagePicker } from '@/src/components/FeedbackImagePicker';
import * as React from 'react';
import Image from 'next/image';
import { useSearchParams } from 'next/navigation';
import { Button, Dialog } from '@/src/components/ui';
import {
  ChevronDown,
  MessageSquare,
  Plus,
  RefreshCw,
  Search,
  Send,
  Trash2,
} from 'lucide-react';
import { formatBeijingTime } from '@/src/lib/time/beijingTime';
import { writeWorkspaceLocation } from '@/src/components/ui/useWorkspaceSearch';

import {
  adminReplyToFeedback,
  createAdminFeedback,
  deleteAdminFeedback,
  getAdminFeedbackIssues,
  updateAdminFeedbackPriority,
  updateAdminFeedbackStatus,
  type AdminFeedbackCategory,
  type AdminFeedbackComment,
  type AdminFeedbackIssue,
  type AdminFeedbackPriority,
  type AdminFeedbackStatus,
} from '@/src/services/feedbackAdminApi';
import { isLaterFeedbackActivity, mergeFeedbackReadAt } from '@/src/services/feedbackThread';
import { useFeedbackThread, type FeedbackThreadSelection } from '@/src/hooks/useFeedbackThread';
import { uploadIssueImage } from '@/src/services/adminApi';
import { logAction } from '@/src/utils/audit';

function mergeReceipt(issue: AdminFeedbackIssue, readAt: string | null): AdminFeedbackIssue {
  const lastReadAt = mergeFeedbackReadAt(issue.last_read_at, readAt);
  return { ...issue, last_read_at: lastReadAt, has_unread_user_activity: issue.source === 'user_feedback' && isLaterFeedbackActivity(issue.last_user_activity_at, lastReadAt) };
}

const STATUS_LABEL: Record<AdminFeedbackStatus, string> = {
  open: '待处理',
  in_progress: '处理中',
  resolved: '已解决',
  wontfix: '暂不处理',
  duplicate: '重复反馈',
};

const STATUS_CLASS: Record<AdminFeedbackStatus, string> = {
  open: 'bg-[var(--cd-color-surface-alt)] text-[var(--cd-color-text-secondary)] ring-[var(--cd-color-border)]',
  in_progress: 'bg-[var(--cd-color-brand-soft)] text-[var(--cd-color-brand)] ring-[var(--cd-color-brand)]/15',
  resolved: 'bg-emerald-50 text-emerald-700 ring-emerald-100',
  wontfix: 'bg-[var(--cd-color-surface-alt)] text-[var(--cd-color-text-muted)] ring-[var(--cd-color-border)]',
  duplicate: 'bg-violet-50 text-violet-700 ring-violet-100',
};

const CATEGORY_LABEL: Record<AdminFeedbackCategory, string> = {
  bug: '缺陷',
  feature: '需求',
  data: '数据',
  other: '其他',
};

const MODULE_OPTIONS = Object.entries(DEV_PLAN_MODULES).map(([value, label]) => ({ value, label }));

const MODULE_LABEL = Object.fromEntries(MODULE_OPTIONS.map((item) => [item.value, item.label]));

function formatTime(value: string | null) {
  if (!value) return '';
  return formatBeijingTime(value, {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

function StatusBadge({ status }: { status: AdminFeedbackStatus }) {
  return <span className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset ${STATUS_CLASS[status]}`}>{STATUS_LABEL[status]}</span>;
}

function NewIssueDialog({
  adminEmail,
  onClose,
  onCreated,
}: {
  adminEmail: string;
  onClose: () => void;
  onCreated: () => Promise<void>;
}) {
  const [title, setTitle] = React.useState('');
  const [description, setDescription] = React.useState('');
  const [category, setCategory] = React.useState<AdminFeedbackCategory>('bug');
  const [priority, setPriority] = React.useState<AdminFeedbackPriority>('medium');
  const [module, setModule] = React.useState('general');
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState('');

  const protection = useFileFormDraft({
    form: formDraft('issue'),
    value: { title, description, category, priority, module },
    dirty: !!(title || description || category !== 'bug' || priority !== 'medium' || module !== 'general'),
    onRecover: fields => {
      setTitle(fields.title); setDescription(fields.description); setCategory(fields.category);
      setPriority(fields.priority); setModule(fields.module);
    },
  });
  const formId = React.useId();
  const titleRef = React.useRef<HTMLInputElement>(null);
  const savingRef = React.useRef(false);
  React.useLayoutEffect(() => {
    if (!saving) titleRef.current?.focus({ preventScroll: true });
    else titleRef.current?.closest<HTMLElement>('[role="dialog"]')?.focus({ preventScroll: true });
  }, [saving]);

  const close = () => {
    if (savingRef.current) return;
    if (!protection.files.length && !title && !description && category === 'bug' && priority === 'medium' && module === 'general') {
      onClose();
      return;
    }
    void protection.waitLocal().then(() => {
      if (!savingRef.current) onClose();
    }, () => setError('当前内容未保存到本机，请保留页面重试。'));
  };
  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!title.trim() || savingRef.current || protection.offered || protection.busy || protection.progress.missing) return;
    savingRef.current = true;
    setSaving(true);
    setError('');
    try {
      const revision = await protection.prepare();
      const images = await Promise.all(protection.files.map(file =>
        uploadIssueImage(file, undefined, protection.items.find(row => row.file === file)?.slot, revision?.owner_id)));
      await createAdminFeedback({ ...(revision && { draft: revision }), title, description, category, priority, module, createdBy: adminEmail, images });
      await protection.complete(revision);
      logAction(adminEmail, 'FEEDBACK_ADMIN_CREATED', { category, priority, module });
      await onCreated();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : '创建失败');
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  return (
    <Dialog
      open
      onOpenChange={(next) => { if (!next) close(); }}
      dismissible={!saving}
      title="新建内部问题"
      description="仅用于内部跟踪，普通用户不可见。"
      footer={<>
        <Button variant="secondary" disabled={saving} onClick={close}>取消</Button>
        <Button type="submit" form={formId} disabled={!title.trim() || protection.offered || protection.busy || !!protection.progress.missing} loading={saving} loadingLabel="创建中…">创建</Button>
      </>}
    >
      <form id={formId} onSubmit={submit} aria-busy={saving}>
        <fieldset disabled={saving} className="min-w-0 space-y-4">
          <FormDraftPanel draft={protection} />
          <div>
            <label htmlFor={`${formId}-title`} className="mb-1.5 block text-xs font-medium text-[var(--cd-color-text-secondary)]">标题</label>
            <input ref={titleRef} id={`${formId}-title`} required value={title} onChange={(e) => setTitle(e.target.value)} maxLength={120} placeholder="一句话说明事项" className="h-10 w-full rounded-[var(--cd-radius-md)] border border-[var(--cd-color-border)] px-3 text-sm outline-none placeholder:text-[var(--cd-color-text-muted)] focus:border-[var(--cd-color-brand)]" />
          </div>
          <div>
            <label htmlFor={`${formId}-description`} className="mb-1.5 block text-xs font-medium text-[var(--cd-color-text-secondary)]">描述</label>
            <textarea id={`${formId}-description`} value={description} onChange={(e) => setDescription(e.target.value)} rows={5} maxLength={4000} className="w-full resize-y rounded-[var(--cd-radius-md)] border border-[var(--cd-color-border)] px-3 py-2 text-sm outline-none focus:border-[var(--cd-color-brand)]" />
          </div>
          <ImagePicker compact files={protection.files} onChange={protection.setFiles}
            disabled={saving || !!protection.progress.missing} />
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div><label className="mb-1 block text-xs font-medium text-[var(--cd-color-text-muted)]">分类</label><select aria-label="分类" value={category} onChange={(e) => setCategory(e.target.value as AdminFeedbackCategory)} className="h-9 w-full rounded-[var(--cd-radius-md)] border border-[var(--cd-color-border)] bg-[var(--cd-color-surface)] px-2 text-xs"><option value="bug">缺陷</option><option value="feature">需求</option><option value="data">数据</option><option value="other">其他</option></select></div>
            <div><label className="mb-1 block text-xs font-medium text-[var(--cd-color-text-muted)]">优先级</label><select aria-label="优先级" value={priority} onChange={(e) => setPriority(e.target.value as AdminFeedbackPriority)} className="h-9 w-full rounded-[var(--cd-radius-md)] border border-[var(--cd-color-border)] bg-[var(--cd-color-surface)] px-2 text-xs"><option value="high">紧急</option><option value="medium">普通</option><option value="low">低</option></select></div>
            <div><label className="mb-1 block text-xs font-medium text-[var(--cd-color-text-muted)]">模块</label><select aria-label="模块" value={module} onChange={(e) => setModule(e.target.value)} className="h-9 w-full rounded-[var(--cd-radius-md)] border border-[var(--cd-color-border)] bg-[var(--cd-color-surface)] px-2 text-xs">{MODULE_OPTIONS.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}</select></div>
          </div>
          {error ? <p role="alert" className="rounded-[var(--cd-radius-md)] bg-red-50 px-3 py-2 text-xs text-red-700">{error}</p> : null}
        </fieldset>
      </form>
    </Dialog>
  );
}

function TimelineItem({ comment }: { comment: AdminFeedbackComment }) {
  if (comment.kind === 'status_change') {
    const from = comment.metadata?.from as AdminFeedbackStatus | undefined;
    const to = comment.metadata?.to as AdminFeedbackStatus | undefined;
    return (
      <div className="relative pl-8">
        <span className="absolute left-[9px] top-2 h-2 w-2 rounded-full border-2 border-[var(--cd-color-surface)] bg-[var(--cd-color-border-strong)] ring-1 ring-[var(--cd-color-border)]" />
        <div className="py-0.5 text-xs leading-5 text-[var(--cd-color-text-muted)]">
          {comment.is_admin ? '管理员' : '用户'}将状态从「{from ? STATUS_LABEL[from] : '未知'}」更新为「{to ? STATUS_LABEL[to] : '未知'}」 · {formatTime(comment.created_at)}
        </div>
      </div>
    );
  }

  return (
    <div className="relative pl-8">
      <span className={`absolute left-[4px] top-0.5 flex h-5 w-5 items-center justify-center rounded-full text-xs font-semibold ring-4 ring-[var(--cd-color-surface)] ${comment.is_admin ? 'bg-[var(--cd-color-brand)] text-white' : 'bg-[var(--cd-color-surface-alt)] text-[var(--cd-color-text-secondary)] ring-1 ring-[var(--cd-color-border)]'}`}>
        {comment.is_admin ? '管' : '用'}
      </span>
      <div className="pb-1">
        <div className="flex items-center gap-2 text-xs">
          <span className={`font-medium ${comment.is_admin ? 'text-[var(--cd-color-brand)]' : 'text-[var(--cd-color-text-secondary)]'}`}>{comment.is_admin ? '管理员' : comment.created_by}</span>
          <span className="text-[var(--cd-color-text-muted)]">{formatTime(comment.created_at)}</span>
        </div>
        {comment.content ? <p className="mt-1.5 whitespace-pre-wrap break-words text-[13px] leading-5 text-[var(--cd-color-text-primary)]">{comment.content}</p> : null}
        {comment.images?.length ? (
          <div className="mt-2 flex flex-wrap gap-2">
            {comment.images.map((url, index) => <a key={url} href={url} target="_blank" rel="noreferrer"><Image unoptimized width={64} height={64} referrerPolicy="no-referrer" src={url} alt={`回复截图 ${index + 1}`} className="h-16 w-16 rounded-[var(--cd-radius-sm)] border border-[var(--cd-color-border)] object-cover" /></a>)}
          </div>
        ) : null}
      </div>
    </div>
  );
}

type IssueAction = 'reply' | 'status' | 'priority' | 'delete' | 'convert';
type IssueDraft = {
  editing?: boolean;
  pending?: IssueAction;
  error?: string;
  sentWhileAway?: boolean;
  planId?: string;
};
const EMPTY_DRAFT: IssueDraft = {};

type IssueOperation = (action: IssueAction, fallback: string, perform: (issue: AdminFeedbackIssue) => Promise<void>) => Promise<void>;

// A reply keeps its text, originals and submission cursor together even if the
// operator switches tickets during an upload or while awaiting the receipt.
function IssueReplyEditor({ selected, draft, visible, adminEmail, patchDraft, runAction, isCurrent,
  refreshDetail, actionMenuOpen, setActionMenuOpen }: {
  selected: AdminFeedbackIssue;
  draft: IssueDraft;
  visible: boolean;
  adminEmail: string;
  patchDraft: (id: string, patch: Partial<IssueDraft>) => void;
  runAction: IssueOperation;
  isCurrent: (id: string) => boolean;
  refreshDetail: (issue: AdminFeedbackIssue) => Promise<void>;
  actionMenuOpen: boolean;
  setActionMenuOpen: React.Dispatch<React.SetStateAction<boolean>>;
}) {
  const [reply, setReply] = React.useState('');
  const menuRef = React.useRef<HTMLButtonElement>(null);
  const replyId = React.useId();
  const { pending } = draft;
  const replying = pending === 'reply';
  const locked = replying || pending === 'delete';
  const startEditing = () => {
    if (!draft.editing || draft.sentWhileAway) patchDraft(selected.id, { editing: true, sentWhileAway: false });
  };
  const protection = useFileFormDraft({
    form: formDraft('issueReply', selected.id),
    enabled: !!draft.editing && !draft.sentWhileAway, value: { reply }, dirty: !!reply,
    onRecover: value => setReply(value.reply),
  });
  const replyImages = protection.files;
  const clearDraft = () => {
    setReply('');
    protection.setFiles([]);
    patchDraft(selected.id, { editing: false, sentWhileAway: false });
  };

  const replyDisabled = Boolean(!draft.editing || protection.offered || protection.busy || protection.progress.missing || pending || draft.sentWhileAway || (!reply.trim() && replyImages.length === 0));
  const submitReply = (nextStatus: AdminFeedbackStatus | null) => {
    if (replyDisabled) return;
    return runAction('reply', '回复失败', async issue => {
      const revision = await protection.prepare();
      const images = await Promise.all(replyImages.map(file =>
        uploadIssueImage(file, undefined, protection.items.find(row => row.file === file)?.slot, revision?.owner_id)));
      await adminReplyToFeedback({ ...(revision && { draft: revision }), issueId: issue.id, content: reply, images, nextStatus });
      await protection.complete(revision);
      logAction(adminEmail, 'FEEDBACK_ADMIN_REPLIED', { issue_id: issue.id, next_status: nextStatus, has_images: replyImages.length > 0 });
      if (nextStatus && nextStatus !== issue.status) {
        logAction(adminEmail, 'FEEDBACK_STATUS_CHANGED', { issue_id: issue.id, old_status: issue.status, new_status: nextStatus });
      }
      // A successful send can finish after the operator has moved to another issue.
      if (isCurrent(issue.id)) clearDraft();
      else patchDraft(issue.id, { sentWhileAway: true });
      await refreshDetail(issue);
    });
  };

  if (!visible) return null;
  return (
    <section className="mx-auto max-w-3xl border-t px-4 sm:px-6 pb-5 border-[var(--cd-color-border)] pt-5">
      <label htmlFor={replyId} className="block text-xs font-semibold text-[var(--cd-color-text-secondary)]">{selected.source === 'user_feedback' ? '回复用户' : '添加处理说明'}</label>
      <FormDraftPanel draft={protection} />
      {draft.sentWhileAway && <div role="status" className="mt-2 flex flex-wrap items-center gap-2 text-sm">
        <span>切换期间回复已发送。修改后可再次发送。</span>
        <Button variant="secondary" size="sm" disabled={!!pending} onClick={clearDraft}>清空已发送内容</Button>
      </div>}
      <textarea id={replyId} onFocus={() => { if (!draft.sentWhileAway) startEditing(); }} value={reply} disabled={locked} onChange={(e) => {
        if (!locked) { startEditing(); setReply(e.target.value); }
      }} rows={4} maxLength={2000} placeholder={selected.source === 'user_feedback' ? '输入回复，例如：问题已经定位，正在处理。' : '添加处理说明…'} className="mt-2.5 w-full resize-y rounded-[var(--cd-radius-md)] border border-[var(--cd-color-border)] bg-[var(--cd-color-surface)] px-3 py-2.5 text-[13px] leading-5 outline-none placeholder:text-[var(--cd-color-text-muted)] focus:border-[var(--cd-color-brand)]" />

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <ImagePicker files={replyImages} compact disabled={!!pending || !!protection.progress.missing}
          onChange={next => { startEditing(); protection.setFiles(next); }} />
        <div className="relative ml-auto flex items-center"
          onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setActionMenuOpen(false); }}
          onKeyDown={(event) => {
            if (event.key === 'Escape' && actionMenuOpen) { setActionMenuOpen(false); menuRef.current?.focus(); }
          }}>
          <button type="button" onClick={() => void submitReply(null)} disabled={replyDisabled} className="inline-flex h-9 items-center gap-1.5 rounded-l-[var(--cd-radius-md)] bg-[var(--cd-color-brand)] px-3.5 text-xs font-medium text-white disabled:opacity-45"><Send size={13} />{replying ? '发送中…' : '仅回复'}</button>
          <button type="button" ref={menuRef} aria-expanded={actionMenuOpen && !replyDisabled} onClick={() => setActionMenuOpen((value) => !value)} disabled={replyDisabled} className="flex h-9 w-8 items-center justify-center rounded-r-[var(--cd-radius-md)] border-l border-white/20 bg-[var(--cd-color-brand)] text-white disabled:opacity-45" aria-label="更多回复动作"><ChevronDown size={13} /></button>
          {actionMenuOpen && !replyDisabled ? (
            <div className="absolute bottom-11 right-0 z-10 min-w-[190px] overflow-hidden rounded-[var(--cd-radius-md)] border border-[var(--cd-color-border)] bg-[var(--cd-color-surface)] py-1 shadow-[var(--cd-shadow-popover)]">
              <button type="button" onClick={() => void submitReply('in_progress')} className="block w-full px-3 py-2 text-left text-xs text-[var(--cd-color-text-secondary)] hover:bg-[var(--cd-color-surface-alt)]">回复并开始处理</button>
              <button type="button" onClick={() => void submitReply('resolved')} className="block w-full px-3 py-2 text-left text-xs text-[var(--cd-color-text-secondary)] hover:bg-[var(--cd-color-surface-alt)]">回复并标记已解决</button>
            </div>
          ) : null}
        </div>
      </div>
    </section>
  );
}

export default function IssueManager({ adminEmail, issueId }: { adminEmail: string; issueId?: string | null }) {
  const params = useSearchParams();
  const requestedId = (issueId ?? params?.get('issueId') ?? (typeof window === 'undefined' ? null : new URLSearchParams(window.location.search).get('issueId')))?.trim();
  const [issues, setIssues] = React.useState<AdminFeedbackIssue[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState('');
  const [search, setSearch] = React.useState('');
  const [statusFilter, setStatusFilter] = React.useState<'all' | AdminFeedbackStatus>('all');
  const [sourceFilter, setSourceFilter] = React.useState<'all' | 'user_feedback' | 'admin'>('all');
  const [selectedId, setSelectedId] = React.useState<string | null>(null);
  const [handledLink, setHandledLink] = React.useState<string>();
  const locating = requestedId && handledLink !== requestedId;
  const selected = locating ? undefined : issues.find(issue => issue.id === selectedId);
  const thread = useFeedbackThread();
  const { comments, loading: commentsLoading, error: commentsError } = thread;
  const listGeneration = React.useRef(0);
  const [drafts, setDrafts] = React.useState(() => new Map<string, IssueDraft>());
  const activeRequests = React.useRef(new Set<string>());
  const draft = selectedId ? drafts.get(selectedId) ?? EMPTY_DRAFT : EMPTY_DRAFT;
  const { pending, error: detailError } = draft;
  const [newDialogOpen, setNewDialogOpen] = React.useState(false);
  const [actionMenuOpen, setActionMenuOpen] = React.useState(false);
  const detailRef = React.useRef<HTMLElement>(null);

  function patchDraft(id: string, patch: Partial<IssueDraft>) {
    setDrafts(current => {
      const next = new Map(current);
      next.set(id, { ...(current.get(id) ?? EMPTY_DRAFT), ...patch });
      return next;
    });
  }

  const fetchIssues = React.useCallback(() => {
    const generation = ++listGeneration.current;
    return getAdminFeedbackIssues().then(data => {
      if (generation !== listGeneration.current) return;
      setIssues(current => {
        const readByIssue = new Map(current.map(issue => [issue.id, issue.last_read_at]));
        return data.map(issue => mergeReceipt(issue, readByIssue.get(issue.id) ?? null));
      });
    }).catch(err => {
      if (generation === listGeneration.current) setError(err instanceof Error ? err.message : '需求反馈加载失败');
    }).finally(() => {
      if (generation === listGeneration.current) setLoading(false);
    });
  }, []);

  React.useEffect(() => {
    void fetchIssues();
    return () => { listGeneration.current += 1; };
  }, [fetchIssues]);

  function loadIssues() {
    setLoading(true);
    setError('');
    return fetchIssues();
  }

  const unreadCount = React.useMemo(() => issues.filter((issue) => issue.has_unread_user_activity).length, [issues]);

  const counts = React.useMemo(() => ({
    all: issues.length,
    open: issues.filter((issue) => issue.status === 'open').length,
    in_progress: issues.filter((issue) => issue.status === 'in_progress').length,
    resolved: issues.filter((issue) => issue.status === 'resolved').length,
  }), [issues]);

  const filtered = React.useMemo(() => {
    const keyword = search.trim().toLowerCase();
    return issues.filter((issue) => {
      if (statusFilter !== 'all' && issue.status !== statusFilter) return false;
      if (sourceFilter !== 'all' && issue.source !== sourceFilter) return false;
      if (!keyword) return true;
      return `${issue.title} ${issue.description} ${issue.created_by}`.toLowerCase().includes(keyword);
    });
  }, [issues, search, sourceFilter, statusFilter]);

  const loadThread = (issue: AdminFeedbackIssue, selection: FeedbackThreadSelection) => {
    return thread.load(selection, (readAt) => {
      const receipt = readAt ?? issue.last_user_activity_at;
      setIssues(current => current.map(item => item.id === issue.id ? mergeReceipt(item, receipt) : item));
    });
  };

  const inResults = Boolean(selected && filtered.some(issue => issue.id === selected.id));
  const clearFilters = () => {
    setSearch('');
    setStatusFilter('all');
    setSourceFilter('all');
  };

  const lastRequest = React.useRef(requestedId);
  const openIssue = (issue: AdminFeedbackIssue, fromLink = false) => {
    const url = new URL(window.location.href);
    if (!fromLink && url.pathname === '/admin' && url.searchParams.get('tab') === 'feedback') {
      url.searchParams.set('issueId', issue.id);
      writeWorkspaceLocation(url.pathname + url.search + url.hash, true);
    }
    setHandledLink(requestedId);
    if (thread.current()?.issueId === issue.id) return;
    if (detailRef.current) detailRef.current.scrollTop = 0;
    setSelectedId(issue.id);
    setActionMenuOpen(false);
    return loadThread(issue, thread.select(issue.id));
  };

  useDraftEntry('issue', () => {
    setNewDialogOpen(true);
    return true;
  });
  useDraftEntry('issueReply', target => {
    const issue = issues.find(row => String(row.id) === target.parts[0]);
    if (!issue) return false;
    clearFilters();
    void openIssue(issue);
    patchDraft(issue.id, { editing: true });
    return true;
  });
  // Consume a deep link once. A refresh must not jump back after a manual selection.
  const locate = React.useEffectEvent((id?: string) => {
    const changed = lastRequest.current !== id;
    lastRequest.current = id;
    if (!id) { setHandledLink(undefined); return; }
    // A notification can arrive while an older list is already open.
    if (changed && (error || !issues.some(item => item.id === id))) {
      void loadIssues();
      return;
    }
    const target = issues.find(item => item.id === id);
    if (target) {
      // Next echoes our own replaceState through searchParams. Only a new
      // external selection should reveal a row hidden by the current filters.
      if (thread.current()?.issueId === id) { setHandledLink(id); return; }
      clearFilters();
      void openIssue(target, true);
    } else {
      setHandledLink(undefined);
      thread.clear();
      setSelectedId(id);
      setActionMenuOpen(false);
    }
  });
  React.useEffect(() => {
    if (requestedId && (loading || !locating)) return;
    let active = true;
    queueMicrotask(() => { if (active) locate(requestedId); });
    return () => { active = false; };
  }, [requestedId, loading, error, locating, issues]);

  async function runAction(action: IssueAction, fallback: string, perform: (issue: AdminFeedbackIssue) => Promise<void>) {
    if (!selected || !inResults || thread.current()?.issueId !== selected.id || activeRequests.current.has(selected.id)) return;
    const id = selected.id;
    activeRequests.current.add(id);
    patchDraft(id, { pending: action, error: '' });
    setActionMenuOpen(false);
    try {
      await perform(selected);
    } catch (err) {
      patchDraft(id, { error: err instanceof Error ? err.message : fallback });
    } finally {
      activeRequests.current.delete(id);
      patchDraft(id, { pending: undefined });
    }
  }

  async function refreshDetail(issue: AdminFeedbackIssue) {
    const selection = thread.current();
    await Promise.all([loadIssues(), selection?.issueId === issue.id && loadThread(issue, selection)]);
  }

  const changeStatus = (status: AdminFeedbackStatus) => {
    if (status === selected?.status) return;
    return runAction('status', '状态更新失败', async issue => {
      await updateAdminFeedbackStatus(issue.id, status, issue.status);
      logAction(adminEmail, 'FEEDBACK_STATUS_CHANGED', { issue_id: issue.id, old_status: issue.status, new_status: status });
      await refreshDetail(issue);
    });
  };

  const changePriority = (priority: AdminFeedbackPriority) => {
    if (priority === selected?.priority) return;
    return runAction('priority', '优先级更新失败', async issue => {
      await updateAdminFeedbackPriority(issue.id, priority, issue.priority);
      await refreshDetail(issue);
    });
  };

  const removeIssue = () => {
    if (!selected || pending || !window.confirm(`确定删除「${selected.title}」及其沟通记录吗？此操作不可恢复。`)) return;
    return runAction('delete', '删除失败', async issue => {
      await deleteAdminFeedback(issue.id, issue);
      logAction(adminEmail, 'ADMIN_DATA_OPERATION', { operation: 'DELETE', table: 'admin_issues', target_id: issue.id });
      if (thread.current()?.issueId === issue.id) {
        const url = new URL(window.location.href);
        if (url.pathname === '/admin' && url.searchParams.get('tab') === 'feedback' && url.searchParams.get('issueId') === issue.id) {
          url.searchParams.delete('issueId');
          writeWorkspaceLocation(url.pathname + url.search + url.hash, true);
        }
        thread.clear();
        setSelectedId(null);
      }
      setIssues(current => current.filter(item => item.id !== issue.id));
      patchDraft(issue.id, { editing: false, sentWhileAway: false });
      await loadIssues();
    });
  };

  const convertToPlan = () => runAction('convert', '转入失败，请重试', async issue => {
    const plan = await convertFeedbackToDevPlan(issue.id);
    patchDraft(issue.id, { planId: plan.id });
  });

  return (
    <div className="mx-auto flex h-full min-h-[620px] max-w-[1380px] flex-col overflow-hidden rounded-[var(--cd-radius-lg)] border border-[var(--cd-color-border)] bg-[var(--cd-color-surface)] shadow-sm">
      <header className="flex flex-wrap items-center gap-3 border-b border-[var(--cd-color-border)] px-4 py-3.5 sm:px-5">
        <div className="mr-auto min-w-0">
          <div className="flex items-center gap-2">
            <h2 className="text-[15px] font-semibold text-[var(--cd-color-text-primary)]">用户反馈</h2>
            {unreadCount > 0 ? <span className="rounded-full bg-[var(--cd-color-brand)] px-2 py-0.5 text-xs font-semibold text-white">{unreadCount} 条新动态</span> : null}
          </div>
          <p className="mt-0.5 text-xs text-[var(--cd-color-text-secondary)]">集中处理用户反馈与内部问题</p>
        </div>
        <button type="button" onClick={() => void (selected && inResults ? refreshDetail(selected) : loadIssues())} disabled={loading} className="inline-flex h-9 items-center gap-1.5 rounded-[var(--cd-radius-md)] border border-[var(--cd-color-border)] px-3 text-xs text-[var(--cd-color-text-secondary)] hover:bg-[var(--cd-color-surface-alt)]"><RefreshCw size={13} className={loading ? 'animate-spin' : ''} />刷新</button>
        <button type="button" onClick={() => setNewDialogOpen(true)} className="inline-flex h-9 items-center gap-1.5 rounded-[var(--cd-radius-md)] bg-[var(--cd-color-brand)] px-3 text-xs font-medium text-white"><Plus size={14} />新建内部问题</button>
      </header>

      <div className="grid min-h-0 min-w-0 flex-1 grid-cols-[minmax(0,1fr)] grid-rows-[minmax(190px,36%)_minmax(0,1fr)] lg:grid-rows-1 lg:grid-cols-[380px_minmax(0,1fr)]">
        <aside className="flex min-h-0 min-w-0 flex-col border-b lg:border-b-0 lg:border-r border-[var(--cd-color-border)]">
          <div className="border-b border-[var(--cd-color-border)] p-3">
            <div className="flex gap-1 overflow-x-auto pb-2">
              {([
                ['all', '全部', counts.all],
                ['open', '待处理', counts.open],
                ['in_progress', '处理中', counts.in_progress],
                ['resolved', '已解决', counts.resolved],
              ] as const).map(([value, label, count]) => (
                <button key={value} type="button" onClick={() => setStatusFilter(value)} className={`shrink-0 rounded-full px-2.5 py-1.5 text-xs font-medium transition-colors ${statusFilter === value ? 'bg-[var(--cd-color-brand-soft)] text-[var(--cd-color-brand)]' : 'text-[var(--cd-color-text-muted)] hover:bg-[var(--cd-color-surface-alt)] hover:text-[var(--cd-color-text-primary)]'}`}>
                  {label} <span className="opacity-70">{count}</span>
                </button>
              ))}
            </div>
            <div className="flex gap-2">
              <label className="relative min-w-0 flex-1">
                <Search size={13} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--cd-color-text-muted)]" />
                <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="搜索反馈" className="h-9 w-full rounded-[var(--cd-radius-md)] border border-[var(--cd-color-border)] bg-[var(--cd-color-surface)] pl-8 pr-3 text-xs outline-none placeholder:text-[var(--cd-color-text-muted)] focus:border-[var(--cd-color-brand)]" />
              </label>
              <select value={sourceFilter} onChange={(e) => setSourceFilter(e.target.value as 'all' | 'user_feedback' | 'admin')} className="h-9 w-[100px] rounded-[var(--cd-radius-md)] border border-[var(--cd-color-border)] bg-[var(--cd-color-surface)] px-2 text-xs text-[var(--cd-color-text-secondary)]"><option value="all">全部来源</option><option value="user_feedback">用户反馈</option><option value="admin">内部问题</option></select>
              <select aria-label="其他状态筛选" value={statusFilter === 'wontfix' || statusFilter === 'duplicate' ? statusFilter : ''} onChange={(e) => { if (e.target.value) setStatusFilter(e.target.value as AdminFeedbackStatus); }} className="h-9 w-[92px] rounded-[var(--cd-radius-md)] border border-[var(--cd-color-border)] bg-[var(--cd-color-surface)] px-2 text-xs text-[var(--cd-color-text-secondary)]"><option value="">其他状态</option><option value="wontfix">暂不处理</option><option value="duplicate">重复反馈</option></select>
            </div>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto">
            {loading && issues.length === 0 ? (
              <div className="p-6 text-center text-sm text-[var(--cd-color-text-muted)]">正在加载…</div>
            ) : error ? (
              <div role="alert" className="m-3 rounded-[var(--cd-radius-md)] bg-red-50 p-3 text-xs text-red-700">{error}</div>
            ) : filtered.length === 0 ? (
              <div className="p-8 text-center text-sm text-[var(--cd-color-text-muted)]">暂无匹配反馈</div>
            ) : filtered.map((issue) => (
              <button key={issue.id} type="button" aria-pressed={selectedId === issue.id} onClick={() => void openIssue(issue)} className={`group flex w-full items-start gap-3 border-b border-[var(--cd-color-border)] px-4 py-3.5 text-left transition-colors hover:bg-[var(--cd-color-surface-alt)] ${selected?.id === issue.id ? 'bg-[var(--cd-color-brand-soft)]/55' : ''}`}>
                <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${issue.has_unread_user_activity ? 'bg-[var(--cd-color-brand)]' : 'bg-transparent'}`} />
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-2">
                    <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-[var(--cd-color-text-primary)]">{issue.title}</span>
                    <StatusBadge status={issue.status} />
                  </span>
                  <span className={`mt-1 block truncate text-xs ${issue.has_unread_user_activity ? 'font-medium text-[var(--cd-color-brand)]' : 'text-[var(--cd-color-text-muted)]'}`}>
                    {issue.has_unread_user_activity ? '用户有新动态' : issue.source === 'user_feedback' ? issue.created_by : '内部问题'} · {formatTime(issue.last_activity_at ?? issue.created_at)}
                  </span>
                </span>
              </button>
            ))}
          </div>
        </aside>

        <section ref={detailRef} aria-label="反馈详情" className="min-h-0 min-w-0 overflow-y-auto">
          {!selected ? (
            <div className="flex h-full min-h-32 flex-col items-center justify-center text-[var(--cd-color-text-muted)]">
              <MessageSquare size={26} strokeWidth={1.35} />
              <p role="status" className="mt-3 text-sm">{locating && error ? '加载失败，请刷新后重新定位工单。' : locating && loading ? '正在定位指定工单…' : selectedId ? '未找到指定工单，可能已被删除或无权查看。' : '选择一条反馈查看详情'}</p>
            </div>
          ) : !inResults ? (
            <div className="flex flex-col items-center gap-3 p-5 text-center text-sm">
              <p role="status" className="break-words">「{selected.title}」不在当前筛选结果中，已暂停操作。</p>
              <Button variant="secondary" onClick={clearFilters}>清除筛选并查看</Button>
            </div>
          ) : (
            <div key={selected.id} className="mx-auto max-w-3xl p-4 sm:p-6">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="break-words text-[18px] font-semibold leading-7 text-[var(--cd-color-text-primary)]">{selected.title}</h3>
                    <StatusBadge status={selected.status} />
                  </div>
                  <p className="mt-1 text-xs text-[var(--cd-color-text-secondary)]">{selected.source === 'user_feedback' ? `用户反馈 · ${selected.created_by}` : `内部问题 · ${selected.created_by}`} · {CATEGORY_LABEL[selected.category]} · {MODULE_LABEL[selected.module] ?? selected.module} · {formatTime(selected.created_at)}</p>
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    <label className="inline-flex items-center gap-1.5 text-xs text-[var(--cd-color-text-secondary)]">状态
                      <select disabled={!!pending} value={selected.status} onChange={(e) => void changeStatus(e.target.value as AdminFeedbackStatus)} className="h-8 rounded-[var(--cd-radius-sm)] border border-[var(--cd-color-border)] bg-[var(--cd-color-surface)] px-2 text-xs font-medium text-[var(--cd-color-text-secondary)]"><option value="open">待处理</option><option value="in_progress">处理中</option><option value="resolved">已解决</option><option value="wontfix">暂不处理</option><option value="duplicate">重复反馈</option></select>
                    </label>
                    <label className="inline-flex items-center gap-1.5 text-xs text-[var(--cd-color-text-secondary)]">优先级
                      <select disabled={!!pending} value={selected.priority} onChange={(e) => void changePriority(e.target.value as AdminFeedbackPriority)} className="h-8 rounded-[var(--cd-radius-sm)] border border-[var(--cd-color-border)] bg-[var(--cd-color-surface)] px-2 text-xs font-medium text-[var(--cd-color-text-secondary)]"><option value="high">紧急</option><option value="medium">普通</option><option value="low">低</option></select>
                    </label>
                  </div>
                </div>
                <button type="button" disabled={!!pending} onClick={() => void removeIssue()} className="inline-flex h-8 items-center gap-1 rounded-[var(--cd-radius-sm)] px-2 text-xs text-[var(--cd-color-text-secondary)] hover:bg-red-50 hover:text-red-600"><Trash2 size={12} />{pending === 'delete' ? '删除中…' : '删除'}</button>
              </div>

              {pending === 'status' || pending === 'priority' ? <p role="status" className="mt-2 text-xs">正在更新{pending === 'status' ? '状态' : '优先级'}…</p> : null}
              {detailError ? <p role="alert" className="sticky top-0 z-10 mt-3 rounded-[var(--cd-radius-md)] bg-red-50 px-3 py-2 text-sm text-red-700">{detailError}</p> : null}
              <section className="mt-5">
                <p className="mb-1.5 text-xs font-medium text-[var(--cd-color-text-muted)]">问题描述</p>
                <div className="mb-2 flex flex-wrap items-center gap-2">
                  {draft.planId ? (
                    <a className="inline-flex min-h-11 items-center text-sm font-medium text-[var(--cd-color-brand)] underline" href={devPlanHref(draft.planId)}>已转入开发计划，去查看</a>
                  ) : (
                    <Button variant="secondary" className="min-h-11" disabled={!!pending} loading={pending === 'convert'} loadingLabel="正在转入…" onClick={() => void convertToPlan()}>转为开发计划</Button>
                  )}
                </div>
                <p className="whitespace-pre-wrap break-words text-[13px] leading-6 text-[var(--cd-color-text-primary)]">{selected.description || '无详细描述'}</p>
                {selected.images?.length ? <div className="mt-3 flex flex-wrap gap-2">{selected.images.map((url, index) => <a key={url} href={url} target="_blank" rel="noreferrer"><Image unoptimized width={80} height={80} referrerPolicy="no-referrer" src={url} alt={`截图 ${index + 1}`} className="h-20 w-20 rounded-[var(--cd-radius-md)] border border-[var(--cd-color-border)] object-cover" /></a>)}</div> : null}
              </section>

              <section className="mt-6 border-t border-[var(--cd-color-border)] pt-5">
                <div className="flex items-center justify-between gap-3">
                  <h4 className="text-[12px] font-semibold text-[var(--cd-color-text-secondary)]">沟通记录</h4>
                  <span className="text-xs text-[var(--cd-color-text-secondary)]">回复与状态变化按时间保留</span>
                </div>
                {commentsError && <div role="alert" className="mt-3 flex flex-wrap items-center gap-2 text-xs text-red-700">
                  <span>{commentsError}</span><button type="button" className="min-h-9 underline" onClick={() => { const selection = thread.current(); if (selection) void loadThread(selected, selection); }}>重试沟通记录</button>
                </div>}
                {commentsLoading ? (
                  <div className="py-6 text-center text-sm text-[var(--cd-color-text-muted)]">正在加载…</div>
                ) : comments.length === 0 ? (
                  !commentsError && <div className="py-6 text-center text-sm text-[var(--cd-color-text-muted)]">暂无沟通记录</div>
                ) : (
                  <div className="relative mt-4 space-y-4 before:absolute before:bottom-2 before:left-[13px] before:top-2 before:w-px before:bg-[var(--cd-color-border)]">
                    {comments.map((comment) => <TimelineItem key={comment.id} comment={comment} />)}
                  </div>
                )}
              </section>


            </div>
          )}
          {issues.filter(issue => issue.id === selected?.id || drafts.get(issue.id)?.editing).map(issue =>
            <IssueReplyEditor key={issue.id} selected={issue} draft={drafts.get(issue.id) ?? EMPTY_DRAFT}
              visible={issue.id === selected?.id && inResults} adminEmail={adminEmail}
              runAction={runAction} patchDraft={patchDraft} refreshDetail={refreshDetail}
              isCurrent={id => thread.current()?.issueId === id}
              actionMenuOpen={actionMenuOpen} setActionMenuOpen={setActionMenuOpen} />)}
        </section>
      </div>

      {newDialogOpen && <NewIssueDialog adminEmail={adminEmail} onClose={() => setNewDialogOpen(false)} onCreated={loadIssues} />}
    </div>
  );
}
