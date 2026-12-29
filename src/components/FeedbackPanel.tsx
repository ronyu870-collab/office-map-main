'use client';

import { useDraftEntry } from '@/src/hooks/useDraftTarget';
import { formDraft } from '@/src/lib/drafts/registry';
import { FormDraftPanel } from '@/src/components/drafts/FormDraftPanel';
import { useFileFormDraft } from '@/src/hooks/useFileFormDraft';
import { ImagePicker } from '@/src/components/FeedbackImagePicker';
import * as React from 'react';
import Image from 'next/image';
import { Button, IconButton } from './ui';
import {
  ArrowRight,
  ChevronLeft,
  MessageSquareMore,
  RefreshCw,
  RotateCcw,
  Send,
  X,
} from 'lucide-react';

import {
  addFeedbackComment,
  createFeedback,
  getMyFeedback,
  reopenFeedback,
  uploadFeedbackImage,
  type FeedbackCategory,
  type FeedbackComment,
  type FeedbackIssue,
  type FeedbackStatus,
} from '@/src/services/feedbackApi';
import { isLaterFeedbackActivity, mergeFeedbackReadAt } from '@/src/services/feedbackThread';
import { useFeedbackThread, type FeedbackThreadSelection } from '@/src/hooks/useFeedbackThread';
import { logAction } from '@/src/utils/audit';
import { useImpersonation } from '@/src/contexts/ImpersonationContext';
import { getImpersonationSessionId, isImpersonationReadOnly } from '@/src/services/impersonationHeaders';

type FeedbackTab = 'submit' | 'mine';

interface FeedbackPanelProps {
  compactTrigger?: boolean;
  triggerClassName?: string;
  userId: string;
  userEmail: string;
  userName: string;
}

function mergeReceipt(issue: FeedbackIssue, readAt: string | null): FeedbackIssue {
  const lastReadAt = mergeFeedbackReadAt(issue.last_read_at, readAt);
  return { ...issue, last_read_at: lastReadAt, has_unread_admin_activity: isLaterFeedbackActivity(issue.last_admin_activity_at, lastReadAt) };
}

const CATEGORY_OPTIONS: Array<{ value: FeedbackCategory; label: string }> = [
  { value: 'bug', label: 'Bug' },
  { value: 'feature', label: '功能' },
  { value: 'data', label: '数据' },
  { value: 'other', label: '其他' },
];

const CATEGORY_LABEL: Record<FeedbackCategory, string> = {
  bug: '系统 Bug',
  feature: '功能需求',
  data: '数据问题',
  other: '其他建议',
};

const MODULE_OPTIONS = [
  { value: 'general', label: '首页 / 其他' },
  { value: 'map', label: '地图系统' },
  { value: 'update', label: '季度数据填报' },
  { value: 'lease', label: '租赁成交' },
  { value: 'oss', label: '研究资料库' },
];

const MODULE_LABEL = Object.fromEntries(MODULE_OPTIONS.map((item) => [item.value, item.label]));

const STATUS_LABEL: Record<FeedbackStatus, string> = {
  open: '待处理',
  in_progress: '处理中',
  resolved: '已解决',
  wontfix: '暂不处理',
  duplicate: '重复反馈',
};

const DESCRIPTION_LIMIT = 4000;

const STATUS_CLASS: Record<FeedbackStatus, string> = {
  open: 'bg-[var(--cd-color-surface-alt)] text-[var(--cd-color-text-secondary)] ring-[var(--cd-color-border)]',
  in_progress: 'bg-[var(--cd-color-brand-soft)] text-[var(--cd-color-brand)] ring-[var(--cd-color-brand)]/15',
  resolved: 'bg-emerald-50 text-emerald-700 ring-emerald-100',
  wontfix: 'bg-[var(--cd-color-surface-alt)] text-[var(--cd-color-text-muted)] ring-[var(--cd-color-border)]',
  duplicate: 'bg-violet-50 text-violet-700 ring-violet-100',
};

const BEIJING_TIME_ZONE = 'Asia/Shanghai';

function formatTime(value: string | null) {
  if (!value) return '';
  return new Intl.DateTimeFormat('zh-CN', {
    timeZone: BEIJING_TIME_ZONE,
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(new Date(value));
}

function StatusBadge({ status }: { status: FeedbackStatus }) {
  return (
    <span className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset ${STATUS_CLASS[status]}`}>
      {STATUS_LABEL[status]}
    </span>
  );
}

function FeedbackImage({ url, alt, readOnly, small }: { url: string; alt: string; readOnly: boolean; small?: boolean }) {
  // Older rows store full URL strings. A preview must never load an arbitrary
  // external endpoint supplied in a feedback record.
  if (readOnly) {
    const base = process.env.NEXT_PUBLIC_SUPABASE_URL?.replace(/\/$/, '');
    const prefix = base && base + '/storage/v1/object/public/issue-images/';
    if (!prefix || !URL.canParse(url) || !new URL(url).href.startsWith(prefix)) {
      return <span className="text-xs text-[var(--cd-color-text-muted)]">{alt}的地址无法核实，模拟时未加载。</span>;
    }
  }
  const size = small ? 'h-16 w-16 rounded-[var(--cd-radius-sm)]' : 'h-20 w-20 rounded-[var(--cd-radius-md)]';
  return <a href={url} target="_blank" rel="noreferrer">
    <Image unoptimized width={small ? 64 : 80} height={small ? 64 : 80} src={url} alt={alt} referrerPolicy="no-referrer" className={size + ' border border-[var(--cd-color-border)] object-cover'} />
  </a>;
}

function TimelineItem({ comment, readOnly }: { comment: FeedbackComment; readOnly: boolean }) {
  if (comment.kind === 'status_change') {
    const from = comment.metadata?.from as FeedbackStatus | undefined;
    const to = comment.metadata?.to as FeedbackStatus | undefined;
    return (
      <div className="relative pl-8">
        <span className="absolute left-[9px] top-2 h-2 w-2 rounded-full border-2 border-[var(--cd-color-surface)] bg-[var(--cd-color-border-strong)] ring-1 ring-[var(--cd-color-border)]" />
        <div className="py-0.5 text-xs leading-5 text-[var(--cd-color-text-muted)]">
          {comment.is_admin ? '管理员' : '你'}将状态从「{from ? STATUS_LABEL[from] : '未知'}」更新为「{to ? STATUS_LABEL[to] : '未知'}」 · {formatTime(comment.created_at)}
        </div>
      </div>
    );
  }

  return (
    <div className="relative pl-8">
      <span className={`absolute left-[4px] top-0.5 flex h-5 w-5 items-center justify-center rounded-full text-xs font-semibold ring-4 ring-[var(--cd-color-surface)] ${comment.is_admin ? 'bg-[var(--cd-color-brand)] text-white' : 'bg-[var(--cd-color-surface-alt)] text-[var(--cd-color-text-secondary)] ring-1 ring-[var(--cd-color-border)]'}`}>
        {comment.is_admin ? '管' : '我'}
      </span>
      <div className="pb-1">
        <div className="flex items-center gap-2 text-xs">
          <span className={`font-medium ${comment.is_admin ? 'text-[var(--cd-color-brand)]' : 'text-[var(--cd-color-text-secondary)]'}`}>{comment.is_admin ? '管理员' : '我'}</span>
          <span className="text-[var(--cd-color-text-muted)]">{formatTime(comment.created_at)}</span>
        </div>
        {comment.content ? <p className="mt-1.5 whitespace-pre-wrap break-words text-[13px] leading-5 text-[var(--cd-color-text-primary)]">{comment.content}</p> : null}
        {comment.images?.length ? (
          <div className="mt-2 flex flex-wrap gap-2">
            {comment.images.map((url, index) => <FeedbackImage key={url} url={url} small readOnly={readOnly}
              alt={'回复截图 ' + (index + 1)} />)}
          </div>
        ) : null}
      </div>
    </div>
  );
}

export function FeedbackPanel(props: FeedbackPanelProps) {
  const { isImpersonating, isReadOnly, targetUserId } = useImpersonation();
  const readOnly = isImpersonating || isReadOnly || isImpersonationReadOnly();
  const scope = JSON.stringify([props.userId, targetUserId, getImpersonationSessionId(), readOnly]);
  return <FeedbackPanelContent key={scope} {...props} readOnly={readOnly} />;
}

function FeedbackPanelContent({
  userId, userEmail, triggerClassName, compactTrigger = false, readOnly,
}: FeedbackPanelProps & { readOnly: boolean }) {
  const triggerRef = React.useRef<HTMLButtonElement>(null);
  const dialogRef = React.useRef<HTMLDivElement>(null);

  const [open, setOpen] = React.useState(false);
  const [tab, setTab] = React.useState<FeedbackTab>(readOnly ? 'mine' : 'submit');
  const [category, setCategory] = React.useState<FeedbackCategory>('bug');
  const [module, setModule] = React.useState('general');
  const [title, setTitle] = React.useState('');
  const [description, setDescription] = React.useState('');
  const [composing, setComposing] = React.useState(false);
  const [submitting, setSubmitting] = React.useState(false);
  const [submitError, setSubmitError] = React.useState('');

  const [issues, setIssues] = React.useState<FeedbackIssue[]>([]);
  const [issuesLoading, setIssuesLoading] = React.useState(false);
  const [issuesLoaded, setIssuesLoaded] = React.useState(false);
  const [issuesError, setIssuesError] = React.useState('');
  const [selectedIssue, setSelectedIssue] = React.useState<FeedbackIssue | null>(null);
  const thread = useFeedbackThread(readOnly);
  const { comments, loading: commentsLoading, error: commentsError, clear: clearThread } = thread;
  const listGeneration = React.useRef(0);
  const [reply, setReply] = React.useState('');
  const [replyActive, setReplyActive] = React.useState(false);
  const [replying, setReplying] = React.useState(false);
  const [reopenMessage, setReopenMessage] = React.useState('');
  const [reopening, setReopening] = React.useState(false);
  const [detailError, setDetailError] = React.useState('');

  const draft = useFileFormDraft({
    form: formDraft('feedback'), enabled: !readOnly && open && composing,
    value: { title, description, category, module },
    dirty: !!(title || description || category !== 'bug' || module !== 'general'),
    onRecover: fields => {
      setTitle(fields.title); setDescription(fields.description); setModule(fields.module);
      setCategory(fields.category); setSubmitError('');
    },
  });
  const { files, setFiles } = draft;
  const resolved = selectedIssue?.status === 'resolved';
  const followUp = useFileFormDraft({
    form: formDraft('feedbackReply', selectedIssue?.id ?? 'none', resolved ? 'reopen' : 'reply'),
    enabled: !readOnly && open && !!selectedIssue && replyActive,
    value: { reply: resolved ? reopenMessage : reply }, dirty: !!(resolved ? reopenMessage : reply),
    onRecover: value => {
      if (resolved) setReopenMessage(value.reply);
      else setReply(value.reply);
    },
  });
  const replyFiles = followUp.files;
  const blocked = followUp.offered || followUp.busy || !!followUp.progress.missing;
  const unreadCount = React.useMemo(
    () => issues.filter((issue) => issue.has_unread_admin_activity).length,
    [issues],
  );

  const loadIssues = React.useCallback(async () => {
    const generation = ++listGeneration.current;
    setIssuesLoading(true);
    setIssuesError('');
    try {
      const data = await getMyFeedback(userId, readOnly);
      if (generation !== listGeneration.current) return;
      setIssues(readOnly ? data : current => {
        const readByIssue = new Map(current.map(issue => [issue.id, issue.last_read_at]));
        return data.map(issue => mergeReceipt(issue, readByIssue.get(issue.id) ?? null));
      });
      setSelectedIssue(current => {
        if (!current) return current;
        const refreshed = data.find(issue => issue.id === current.id);
        if (readOnly) return refreshed ?? null;
        return refreshed ? mergeReceipt(refreshed, current.last_read_at) : current;
      });
      setIssuesLoaded(true);
    } catch (error) {
      if (generation === listGeneration.current) setIssuesError(error instanceof Error ? error.message : '反馈列表暂时无法加载。');
    } finally {
      if (generation === listGeneration.current) setIssuesLoading(false);
    }
  }, [readOnly, userId]);

  React.useEffect(() => {
    let active = true;
    queueMicrotask(() => { if (active) void loadIssues(); });
    return () => { active = false; listGeneration.current += 1; };
  }, [loadIssues]);

  const closing = React.useRef(false);
  const checkLocal = React.useRef<(() => Promise<void>) | undefined>(undefined);
  React.useLayoutEffect(() => {
    checkLocal.current = draft.cloud.identity || followUp.cloud.identity ? async () => {
      await Promise.all([draft.waitLocal(), followUp.waitLocal()]);
      if (draft.cloud.identity) {
        setTitle(''); setDescription(''); setModule('general'); setCategory('bug'); draft.setItems([]);
      }
      if (followUp.cloud.identity) followUp.setItems([]);
    } : undefined;
  });
  const closeDialog = React.useCallback(async () => {
    if (submitting || replying || reopening || closing.current) return;
    if (checkLocal.current) {
      closing.current = true;
      try { await checkLocal.current(); }
      catch {
        setSubmitError('未能保存到本机，请保留页面，核对后重试。');
        setDetailError('未能保存到本机，请保留页面，核对后重试。');
        return;
      } finally { closing.current = false; }
    }
    setComposing(false);
    clearThread();
    setOpen(false);
    setSelectedIssue(null);
    setDetailError('');
    setReply('');
    setReplyActive(false);
    setReopenMessage('');
    requestAnimationFrame(() => triggerRef.current?.focus());
  }, [clearThread, submitting, replying, reopening]);

  React.useEffect(() => {
    if (!open) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    // Focus the dialog instead of opening the close button's tooltip over
    // the issue status. A keyboard user can still Tab straight to Close.
    dialogRef.current?.focus({ preventScroll: true });
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented && !event.isComposing) {
        event.preventDefault();
        closeDialog();
        return;
      }
      if (event.key !== 'Tab' || !dialogRef.current) return;
      const focusable = Array.from(dialogRef.current.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [href], [tabindex]:not([tabindex="-1"])'));
      if (!focusable.length) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && (document.activeElement === first || document.activeElement === dialogRef.current)) {
        event.preventDefault();
        last.focus();
      }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [closeDialog, open]);

  const uploadFiles = async (selectedFiles: File[], items: typeof draft.items) => {
    const urls: string[] = [];
    for (const file of selectedFiles) urls.push(await uploadFeedbackImage(file, userId, items.find(row => row.file === file)?.slot));
    return urls;
  };

  const loadThread = (issue: FeedbackIssue, selection: FeedbackThreadSelection) => {
    if (readOnly) return thread.load(selection);
    return thread.load(selection, (receipt) => {
      setIssues(current => current.map(item => item.id === issue.id ? mergeReceipt(item, receipt) : item));
      setSelectedIssue(current => current?.id === issue.id ? mergeReceipt(current, receipt) : current);
    });
  };

  const openIssue = (issue: FeedbackIssue) => {
    const selection = thread.select(issue.id);
    setSelectedIssue(issue);
    setReply('');
    setReplyActive(false);
    setReopenMessage('');
    setDetailError('');
    // Only the current server snapshot can change the employee's unread dot.
    if (readOnly) void loadIssues();
    return loadThread(issue, selection);
  };

  useDraftEntry('feedback', () => {
    if (readOnly) return false;
    setTab('submit');
    setOpen(true);
    setComposing(true);
    return true;
  });
  useDraftEntry('feedbackReply', () => {
    if (readOnly) return false;
    setTab('mine');
    setOpen(true);
    if (!issuesLoaded && !issuesLoading) void loadIssues();
    return true;
  });
  useDraftEntry('feedbackReply', target => {
    if (readOnly) return false;
    const issue = issues.find(item => String(item.id) === target.parts[0]);
    if (!issue || !open || (issue.status === 'resolved' ? 'reopen' : 'reply') !== target.parts[1]) return false;
    void openIssue(issue);
    setReplyActive(true);
    return true;
  });
  const refreshSelected = async (issue: FeedbackIssue, selection: FeedbackThreadSelection) => {
    await Promise.all([loadIssues(), loadThread(issue, selection)]);
  };

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (readOnly || isImpersonationReadOnly() || draft.offered || draft.busy || draft.progress.missing || !title.trim() || !description.trim() || submitting) return;
    setSubmitting(true);
    setSubmitError('');
    try {
      const revision = await draft.prepare();
      const images = await uploadFiles(files, draft.items);
      const issue = await createFeedback({
        ...(revision && { draft: revision }),
        title,
        description,
        category,
        module,
        images,
        createdBy: userEmail,
        context: {
          pathname: window.location.pathname,
          viewport: `${window.innerWidth}x${window.innerHeight}`,
          user_agent: navigator.userAgent.slice(0, 300),
        },
      });
      await draft.complete(revision);
      logAction(userEmail, 'FEEDBACK_SUBMITTED', { issue_id: issue.id, category, module });
      setTitle('');
      setDescription('');
      setFiles([]);
      setComposing(false);
      setCategory('bug');
      setModule('general');
      await loadIssues();
      setTab('mine');
      await openIssue(issue);
    } catch (error) {
      setSubmitError(error instanceof Error ? error.message : '提交失败，内容已保留，请重试。');
    } finally {
      setSubmitting(false);
    }
  };

  const handleReply = async (event: React.FormEvent) => {
    event.preventDefault();
    const selection = thread.current();
    if (readOnly || isImpersonationReadOnly() || !selectedIssue || selection?.issueId !== selectedIssue.id || !replyActive || blocked || replying || (!reply.trim() && replyFiles.length === 0)) return;
    setReplying(true);
    setDetailError('');
    try {
      const revision = await followUp.prepare();
      const images = await uploadFiles(replyFiles, followUp.items);
      if (revision) await addFeedbackComment(selectedIssue.id, reply, images, userEmail, revision);
      else await addFeedbackComment(selectedIssue.id, reply, images, userEmail);
      await followUp.complete(revision);
      logAction(userEmail, 'FEEDBACK_USER_REPLIED', { issue_id: selectedIssue.id, has_images: images.length > 0 });
      if (thread.isCurrent(selection)) {
        setReply('');
        setReplyActive(false);
      }
      await refreshSelected(selectedIssue, selection);
    } catch (error) {
      if (thread.isCurrent(selection)) setDetailError(error instanceof Error ? error.message : '补充说明发送失败，请重试。');
    } finally {
      setReplying(false);
    }
  };

  const handleReopen = async () => {
    const selection = thread.current();
    if (readOnly || isImpersonationReadOnly() || !selectedIssue || selection?.issueId !== selectedIssue.id || blocked || reopening) return;
    setReopening(true);
    setDetailError('');
    try {
      const revision = reopenMessage ? await followUp.prepare() : null;
      await reopenFeedback(selectedIssue.id, reopenMessage, revision ?? undefined);
      await followUp.complete(revision);
      logAction(userEmail, 'FEEDBACK_REOPENED', { issue_id: selectedIssue.id });
      if (thread.isCurrent(selection)) setReopenMessage('');
      await refreshSelected(selectedIssue, selection);
    } catch (error) {
      if (thread.isCurrent(selection)) setDetailError(error instanceof Error ? error.message : '重新打开反馈失败，请重试。');
    } finally {
      setReopening(false);
    }
  };

  const issueHint = (issue: FeedbackIssue) => {
    if (issue.has_unread_admin_activity) return '管理员有新回复';
    if (issue.status === 'in_progress') return '正在处理中';
    if (issue.status === 'resolved') return '已完成处理';
    if (issue.status === 'wontfix') return '暂不处理';
    if (issue.status === 'duplicate') return '已标记为重复反馈';
    return '等待管理员处理';
  };

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        onClick={() => {
          if (readOnly) setTab('mine');
          else setTab(unreadCount > 0 ? 'mine' : 'submit');
          setOpen(true);
          if (readOnly || !issuesLoaded) void loadIssues();
        }}
        className={triggerClassName ?? "group mt-3 flex min-h-[52px] w-full items-center gap-3 rounded-[var(--cd-radius-lg)] border border-[var(--cd-color-border)] bg-[var(--cd-color-surface)] px-3.5 py-2.5 text-left transition-colors hover:bg-[var(--cd-color-surface-alt)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--cd-color-brand)]/20"}
        aria-haspopup="dialog"
      >
        {compactTrigger ? null : triggerClassName ? <MessageSquareMore size={22} strokeWidth={1.6} aria-hidden="true" /> : <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[var(--cd-radius-sm)] bg-[var(--cd-color-surface-alt)] text-[var(--cd-color-brand)]">
          <MessageSquareMore size={15} strokeWidth={1.5} />
        </span>}
        <span className={triggerClassName ? undefined : "min-w-0 flex-1 text-[13px] font-medium text-[var(--cd-color-text-primary)]"}>问题与建议</span>
        {unreadCount > 0 ? (
          <span className="flex h-5 min-w-5 items-center justify-center rounded-full bg-[var(--cd-color-brand)] px-1.5 text-xs font-semibold text-white" aria-label={`${unreadCount} 条新动态`}>
            {unreadCount > 99 ? '99+' : unreadCount}
          </span>
        ) : null}
        {!triggerClassName && <ArrowRight size={14} strokeWidth={1.75} className="shrink-0 text-[var(--cd-color-text-muted)] transition-colors group-hover:text-[var(--cd-color-brand)]" />}
      </button>

      {open ? (
        <div className="fixed inset-x-0 bottom-0 top-[var(--simulation-height,0px)] z-[var(--cd-z-modal)] flex items-end justify-center bg-[var(--cd-color-overlay)] sm:items-center sm:p-5" onMouseDown={(event) => { if (event.target === event.currentTarget) closeDialog(); }}>
          <div
            ref={dialogRef}
            tabIndex={-1}
            role="dialog"
            aria-modal="true"
            aria-labelledby="feedback-dialog-title"
            className="flex h-[92dvh] max-h-full w-full max-w-[660px] focus:outline-none flex-col overflow-hidden rounded-t-[var(--cd-radius-lg)] border border-[var(--cd-color-border)] bg-[var(--cd-color-surface)] shadow-[var(--cd-shadow-popover)] sm:h-auto sm:max-h-[min(100%,86dvh)] sm:rounded-[var(--cd-radius-lg)]"
          >
            <div className="flex shrink-0 items-center justify-between px-4 py-3.5 sm:px-5">
              <h2 id="feedback-dialog-title" className="text-[15px] font-semibold text-[var(--cd-color-text-primary)]">问题与建议</h2>
              <IconButton variant="ghost" size="sm" onClick={closeDialog} label="关闭反馈窗口">
                <X size={16} aria-hidden="true" />
              </IconButton>
            </div>

            {readOnly ? (
              <p className="mx-4 mb-3 text-[13px] leading-5 text-[var(--cd-color-text-secondary)] sm:mx-5">
                只读模拟：完整复现员工所见，不代提交且不清除员工红点
              </p>
            ) : <div className="mx-4 mb-3 flex shrink-0 rounded-[var(--cd-radius-md)] bg-[var(--cd-color-surface-alt)] p-1 sm:mx-5" role="tablist">
              {([['submit', '提交反馈'], ['mine', '我的反馈']] as const).map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  role="tab"
                  aria-selected={tab === value}
                  onClick={() => { clearThread(); setTab(value); setSelectedIssue(null); if (value === 'mine') void loadIssues(); }}
                  className={`flex min-h-8 max-sm:min-h-11 flex-1 items-center justify-center gap-1.5 rounded-[calc(var(--cd-radius-md)-2px)] px-3 text-xs font-medium transition-colors ${tab === value ? 'bg-[var(--cd-color-surface)] text-[var(--cd-color-text-primary)] shadow-sm' : 'text-[var(--cd-color-text-muted)] hover:text-[var(--cd-color-text-primary)]'}`}
                >
                  {label}
                  {value === 'mine' && unreadCount > 0 ? <span className="flex h-5 min-w-5 items-center justify-center rounded-full bg-[var(--cd-color-brand)] px-1 text-xs font-semibold text-white">{unreadCount > 99 ? '99+' : unreadCount}</span> : null}
                </button>
              ))}
            </div>}

            <div className="min-h-0 flex-1 overflow-y-auto border-t border-[var(--cd-color-border)] px-4 py-4 sm:px-5 sm:py-5">
              {!readOnly && tab === 'submit' ? (
                <form onSubmit={handleSubmit} className="space-y-4" onFocus={() => setComposing(true)}
                  onChange={() => setComposing(true)} onClick={() => setComposing(true)}>
                  <FormDraftPanel draft={draft} />
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
                    <div className="min-w-0 flex-1">
                      <label className="mb-1.5 block text-xs font-medium text-[var(--cd-color-text-muted)]">类型</label>
                      <div className="flex flex-wrap gap-1.5">
                        {CATEGORY_OPTIONS.map((option) => (
                          <button
                            key={option.value}
                            type="button"
                            disabled={submitting}
                            onClick={() => setCategory(option.value)}
                            className={`min-h-8 max-sm:min-h-11 rounded-[var(--cd-radius-sm)] px-3 text-xs font-medium transition-colors ${category === option.value ? 'bg-[var(--cd-color-brand-soft)] text-[var(--cd-color-brand)]' : 'bg-[var(--cd-color-surface-alt)] text-[var(--cd-color-text-secondary)] hover:text-[var(--cd-color-text-primary)]'}`}
                          >
                            {option.label}
                          </button>
                        ))}
                      </div>
                    </div>
                    <div className="w-full sm:w-[190px]">
                      <label htmlFor="feedback-module" className="mb-1.5 block text-xs font-medium text-[var(--cd-color-text-muted)]">相关模块</label>
                      <select id="feedback-module" value={module} onChange={(event) => setModule(event.target.value)} disabled={submitting} className="min-h-9 w-full rounded-[var(--cd-radius-md)] border border-[var(--cd-color-border)] bg-[var(--cd-color-surface)] px-2.5 text-xs text-[var(--cd-color-text-secondary)] outline-none focus:border-[var(--cd-color-brand)]">
                        {MODULE_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
                      </select>
                    </div>
                  </div>

                  <div>
                    <label htmlFor="feedback-title" className="mb-1.5 block text-[13px] font-medium text-[var(--cd-color-text-primary)]">发生了什么？</label>
                    <input id="feedback-title" value={title} maxLength={120} disabled={submitting} onChange={(event) => setTitle(event.target.value)} placeholder="例如：租赁成交草稿无法保存" className="min-h-11 w-full rounded-[var(--cd-radius-md)] border border-[var(--cd-color-border)] bg-[var(--cd-color-surface)] px-3 text-[13px] outline-none transition-colors placeholder:text-[var(--cd-color-text-muted)] focus:border-[var(--cd-color-brand)]" />
                  </div>

                  <div>
                    <div className="mb-1.5 flex items-center justify-between">
                      <label htmlFor="feedback-description" className="text-[13px] font-medium text-[var(--cd-color-text-primary)]">补充说明</label>
                      {description.length >= DESCRIPTION_LIMIT * 0.8 && <span className="text-xs tabular-nums text-[var(--cd-color-text-secondary)]">{description.length}/{DESCRIPTION_LIMIT}</span>}
                    </div>
                    <textarea id="feedback-description" value={description} maxLength={DESCRIPTION_LIMIT} rows={6} disabled={submitting} onChange={(event) => setDescription(event.target.value)} placeholder="描述问题、操作步骤，或你希望怎样改进。" className="w-full resize-y rounded-[var(--cd-radius-md)] border border-[var(--cd-color-border)] bg-[var(--cd-color-surface)] px-3 py-2.5 text-[13px] leading-5 outline-none transition-colors placeholder:text-[var(--cd-color-text-muted)] focus:border-[var(--cd-color-brand)]" />
                  </div>

                  <div>
                    <label className="mb-1.5 block text-xs font-medium text-[var(--cd-color-text-muted)]">截图（可选）</label>
                    <ImagePicker files={files} onChange={next => { setComposing(true); setFiles(next); }} disabled={submitting || !!draft.progress.missing} />
                  </div>

                  {submitError ? <p className="rounded-[var(--cd-radius-md)] bg-red-50 px-3 py-2 text-xs text-red-700">{submitError}</p> : null}

                  <div className="flex justify-end border-t border-[var(--cd-color-border)] pt-4">
                    <Button type="submit" loading={submitting} loadingLabel="提交中…" disabled={draft.offered || draft.busy || !!draft.progress.missing || !title.trim() || !description.trim()}>
                      <Send size={16} aria-hidden="true" />提交反馈
                    </Button>
                  </div>
                </form>
              ) : selectedIssue ? (
                <div>
                  <button type="button" onClick={() => { clearThread(); setSelectedIssue(null); }} className="mb-4 inline-flex min-h-8 items-center gap-1 rounded-[var(--cd-radius-sm)] px-1.5 text-xs text-[var(--cd-color-text-muted)] hover:bg-[var(--cd-color-surface-alt)]">
                    <ChevronLeft size={14} />返回
                  </button>

                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <h3 className="break-words text-[16px] font-semibold leading-6 text-[var(--cd-color-text-primary)]">{selectedIssue.title}</h3>
                      <p className="mt-1 text-xs text-[var(--cd-color-text-muted)]">{CATEGORY_LABEL[selectedIssue.category]} · {MODULE_LABEL[selectedIssue.module] ?? selectedIssue.module} · {formatTime(selectedIssue.created_at)}</p>
                    </div>
                    <StatusBadge status={selectedIssue.status} />
                  </div>

                  <section className="mt-5">
                    <p className="mb-1.5 text-xs font-medium text-[var(--cd-color-text-muted)]">提交内容</p>
                    <p className="whitespace-pre-wrap break-words text-[13px] leading-6 text-[var(--cd-color-text-primary)]">{selectedIssue.description}</p>
                    {selectedIssue.images?.length ? (
                      <div className="mt-3 flex flex-wrap gap-2">
                        {selectedIssue.images.map((url, index) => <FeedbackImage key={url} url={url} readOnly={readOnly}
                          alt={'反馈截图 ' + (index + 1)} />)}
                      </div>
                    ) : null}
                  </section>

                  <section className="mt-6 border-t border-[var(--cd-color-border)] pt-5">
                    <h4 className="text-xs font-semibold text-[var(--cd-color-text-secondary)]">沟通记录</h4>
                    {commentsError && <div role="alert" className="mt-3 flex flex-wrap items-center gap-2 text-xs text-red-700">
                      <span>{commentsError}</span><button type="button" className="min-h-9 underline" onClick={() => { const selection = thread.current(); if (selection) void loadThread(selectedIssue, selection); }}>重试沟通记录</button>
                    </div>}
                    {commentsLoading ? <p className="py-6 text-center text-xs text-[var(--cd-color-text-muted)]">正在加载…</p> : comments.length === 0 ? (!commentsError && <p className="py-6 text-center text-xs text-[var(--cd-color-text-muted)]">管理员暂未回复</p>) : (
                      <div className="relative mt-4 space-y-4 before:absolute before:bottom-2 before:left-[13px] before:top-2 before:w-px before:bg-[var(--cd-color-border)]">
                        {comments.map((comment) => <TimelineItem key={comment.id} comment={comment} readOnly={readOnly} />)}
                      </div>
                    )}
                  </section>

                  {!readOnly && <FormDraftPanel draft={followUp} />}
                  {readOnly ? null : selectedIssue.status === 'resolved' ? (
                    <section className="mt-6 border-t border-[var(--cd-color-border)] pt-5">
                      <label htmlFor="feedback-reopen" className="text-[13px] font-medium text-[var(--cd-color-text-primary)]">重新打开问题</label>
                      <textarea id="feedback-reopen" disabled={reopening} value={reopenMessage} onFocus={() => setReplyActive(true)} onChange={(event) => { setReplyActive(true); setReopenMessage(event.target.value); }} rows={2} maxLength={1000} placeholder="可选：说明目前仍存在的问题" className="mt-3 w-full resize-y rounded-[var(--cd-radius-md)] border border-[var(--cd-color-border)] bg-[var(--cd-color-surface)] px-3 py-2 text-[13px] outline-none placeholder:text-[var(--cd-color-text-muted)] focus:border-[var(--cd-color-brand)]" />
                      <div className="mt-2 flex justify-end">
                        <button type="button" onClick={() => void handleReopen()} disabled={reopening || blocked} className="inline-flex min-h-9 items-center gap-1.5 rounded-[var(--cd-radius-md)] border border-[var(--cd-color-border-strong)] bg-[var(--cd-color-surface)] px-3 text-xs font-medium text-[var(--cd-color-text-secondary)] hover:border-[var(--cd-color-brand)]/40 hover:text-[var(--cd-color-brand)] disabled:opacity-50">
                          <RotateCcw size={13} />{reopening ? '重新打开中…' : '问题仍未解决'}
                        </button>
                      </div>
                    </section>
                  ) : (
                    <form onSubmit={handleReply} className="mt-6 border-t border-[var(--cd-color-border)] pt-5">
                      <textarea value={reply} maxLength={2000} rows={3} disabled={replying} onFocus={() => setReplyActive(true)} onChange={(event) => { setReplyActive(true); setReply(event.target.value); }} placeholder="补充说明或回复管理员…" className="w-full resize-y rounded-[var(--cd-radius-md)] border border-[var(--cd-color-border)] bg-[var(--cd-color-surface)] px-3 py-2.5 text-[13px] leading-5 outline-none placeholder:text-[var(--cd-color-text-muted)] focus:border-[var(--cd-color-brand)]" />
                      <div className="mt-2.5 flex flex-col gap-2 sm:flex-row sm:items-end">
                        <div className="min-w-0 flex-1"><ImagePicker files={replyFiles} onChange={next => { setReplyActive(true); followUp.setFiles(next); }} disabled={replying || !!followUp.progress.missing} compact /></div>
                        <Button type="submit" loading={replying} loadingLabel="发送中…" disabled={!replyActive || blocked || (!reply.trim() && replyFiles.length === 0)}>
                          <Send size={16} aria-hidden="true" />补充说明
                        </Button>
                      </div>
                    </form>
                  )}

                  {detailError ? <p className="mt-3 rounded-[var(--cd-radius-md)] bg-red-50 px-3 py-2 text-xs text-red-700">{detailError}</p> : null}
                </div>
              ) : (
                <div>
                  <div className="mb-3 flex items-center justify-between gap-3">
                    <p className="text-xs text-[var(--cd-color-text-muted)]">{issues.length > 0 ? `${issues.length} 条反馈` : '你的反馈记录'}</p>
                    <button type="button" disabled={issuesLoading} onClick={() => void loadIssues()} className="inline-flex min-h-8 items-center gap-1.5 rounded-[var(--cd-radius-sm)] px-2 text-xs text-[var(--cd-color-text-muted)] hover:bg-[var(--cd-color-surface-alt)]">
                      <RefreshCw size={13} className={issuesLoading ? 'animate-spin' : ''} />刷新
                    </button>
                  </div>
                  {issuesLoading && !issuesLoaded ? (
                    <div className="space-y-2">{[0, 1, 2].map((item) => <div key={item} className="h-[72px] animate-pulse rounded-[var(--cd-radius-md)] bg-[var(--cd-color-surface-alt)]" />)}</div>
                  ) : issuesError ? (
                    <p className="rounded-[var(--cd-radius-md)] bg-red-50 px-3 py-3 text-center text-xs text-red-700">{issuesError}</p>
                  ) : issues.length === 0 ? (
                    <div className="rounded-[var(--cd-radius-md)] border border-dashed border-[var(--cd-color-border)] px-4 py-10 text-center">
                      <MessageSquareMore size={22} className="mx-auto text-[var(--cd-color-text-muted)]" />
                      <p className="mt-2 text-xs text-[var(--cd-color-text-muted)]">还没有提交过反馈</p>
                    </div>
                  ) : (
                    <div className="divide-y divide-[var(--cd-color-border)] overflow-hidden rounded-[var(--cd-radius-md)] border border-[var(--cd-color-border)]">
                      {issues.map((issue) => (
                        <button key={issue.id} type="button" onClick={() => void openIssue(issue)} className="group flex w-full items-center gap-3 px-3.5 py-3.5 text-left transition-colors hover:bg-[var(--cd-color-surface-alt)]">
                          <span className={`h-2 w-2 shrink-0 rounded-full ${issue.has_unread_admin_activity ? 'bg-[var(--cd-color-brand)]' : 'bg-transparent'}`} aria-label={issue.has_unread_admin_activity ? '有新回复' : undefined} />
                          <span className="min-w-0 flex-1">
                            <span className="flex items-center gap-2">
                              <span className="block min-w-0 flex-1 truncate text-[13px] font-medium text-[var(--cd-color-text-primary)]">{issue.title}</span>
                              <StatusBadge status={issue.status} />
                            </span>
                            <span className={`mt-1 block truncate text-xs ${issue.has_unread_admin_activity ? 'font-medium text-[var(--cd-color-brand)]' : 'text-[var(--cd-color-text-muted)]'}`}>{issueHint(issue)} · {formatTime(issue.last_activity_at ?? issue.created_at)}</span>
                          </span>
                          <ArrowRight size={13} className="shrink-0 text-[var(--cd-color-text-muted)] transition-transform group-hover:translate-x-0.5" />
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}
