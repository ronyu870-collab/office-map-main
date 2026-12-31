'use client';

import { readDraftTarget } from '@/src/lib/drafts/resume';
import { useDraftEntry, useDraftTarget } from '@/src/hooks/useDraftTarget';
import { formDraft } from '@/src/lib/drafts/registry';
import { useDraftOwner } from '@/src/hooks/useCloudDraft';
import { containsSensitiveText } from '@/src/lib/drafts/security';
import { useFormDraft } from '@/src/hooks/useFormDraft';
import { FormDraftPanel } from '@/src/components/drafts/FormDraftPanel';
import { draftOriginal, useFileFormDraft } from '@/src/hooks/useFileFormDraft';
import { useChat } from '@ai-sdk/react';
import { generateId, isTextUIPart, type UIMessage } from 'ai';
import { ArrowLeft, ArrowUp, AtSign, Check, FileText, PanelLeft, Paperclip, Pencil, Plus, Search, Square, Trash2, X } from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useEffectEvent, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type FormEvent, type ReactNode, type RefObject } from 'react';
import { useAppSession } from '@/src/components/SessionProvider';
import { getImpersonationSessionId } from '@/src/services/impersonationHeaders';
import type { HistoryScope } from './http';
import { useImpersonation } from '@/src/contexts/ImpersonationContext';
import { explainPermission } from '@/src/lib/permissions';
import { usePermissionContext } from '@/src/lib/system-config/client';
import { getUserRoleLabel } from '@/src/types/auth';
import { getSessionIdFromAccessToken } from '@/src/utils/authSession';
import { runAbortable } from '@/src/lib/requestTimeout';
import { visionReadinessMessage, type VisionReadiness } from '@/src/lib/intelligence/control/visionReadiness';
import { useDocumentTitle } from '@/src/hooks/useDocumentTitle';
import { truncateTitleSegment } from '@/src/lib/pageTitle';
import {
  ColliersAiClientError, createConversation, createConversationChat, deleteConversationById, errorCode,
  fetchAiStatus, fetchMapSelection, fetchConversationDetail, fetchConversations, friendlyError, parseBriefImage, renameConversationById, retryMessageIdFromConflict,
} from './api';
import { cleanConversationTitle } from '../conversation-title';
import { aiConversationId } from '../conversation-link';
import { WorkspaceState } from './ColliersAiErrorBoundary';
import { buildingIntentQuestions, type BuildingSelection } from '@/src/lib/business-core/entities/buildingNavigation';
import { aiDraftForm, findMapSlot, selectionSlot, questionFields, restoreQuestion, isNewDraftSlot, openWorkspaceDrafts, readQuestionHandoffSlot, removeQuestionHandoff, writeDrafts,
  type DraftSlot, type Drafts, type HandoffIdentity } from './drafts';
import { MessageContent, toolProgress } from './MessageContent';
import { activeMentionQuery, appendImageBriefPrompt, applyMention, collectMentionCandidates, filterMentionCandidates, formatBriefMaterialPrompt } from './composerHelpers';
import { followUps } from './followUps';
import { EMPTY_DRAFT, STARTER_PROMPTS, STARTER_PROMPT_LABELS, type ConversationSummary } from './types';
import styles from './workspace.module.css';

type Access = 'loading' | 'login' | 'forbidden' | 'disabled' | 'available' | 'unavailable';
const TIME = new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const SHANGHAI_DATE = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' });
const HISTORY_GROUPS = ['今天', '昨天', '近 7 天', '更早'] as const;
const shanghaiDay = (date: Date) => Date.parse(SHANGHAI_DATE.format(date)) / 86_400_000;
const MAP_LABELS = { profile: '楼宇概况', compare: '楼宇对比', rent_trend: '租金趋势', peers: '同类楼宇' };
const WIDE = '(min-width: 60rem)';
const RECONCILE_DELAY_MS = 1200;
const BRIEF_IMPORT_ACCEPT = '.xlsx,.xls,.csv,.pdf,.txt,.md,.png,.jpg,.jpeg,.webp,.gif';
const BRIEF_IMAGE_MAX_BYTES = 4 * 1024 * 1024;
const BRIEF_IMAGE_EXTENSION = /\.(?:png|jpe?g|webp|gif)$/i;
const BRIEF_IMAGE_MIME = /^image\/(?:png|jpeg|webp|gif)$/i;
const isImageFile = (file: File) => file.type.startsWith('image/') || BRIEF_IMAGE_EXTENSION.test(file.name);
const subscribeWide = (change: () => void) => {
  const query = window.matchMedia(WIDE);
  query.addEventListener('change', change);
  return () => query.removeEventListener('change', change);
};
const isWide = () => window.matchMedia(WIDE).matches;
const serverIsWide = () => false;

export function ColliersAiWorkspace() {
  const { status, session } = useAppSession();
  const { isImpersonating, isStopping, targetUserId, targetDisplayName } = useImpersonation();
  const permissions = usePermissionContext(session?.role);
  const loginId = session && (getSessionIdFromAccessToken(session.session.access_token) ?? session.sessionId);
  const draftScope = status === 'authenticated' && session && loginId
    ? JSON.stringify([session.session.user.id, session.user.id, loginId]) : null;
  const scope = JSON.stringify([status, draftScope, session?.role, targetUserId]);
  const actorId = session?.session?.user.id;
  const effectiveId = session?.user.id;
  const identity = useMemo(() => status === 'authenticated' && actorId && effectiveId
    ? { actorId, effectiveId } : null, [status, actorId, effectiveId]);
  if (status === 'loading' || isStopping) return <WorkspaceState title="正在检查访问权限" loading />;
  if (isImpersonating) {
    const roleLabel = getUserRoleLabel(session?.role);
    const check = explainPermission(permissions, 'ai_chat');
    if (check.allowed) {
      const sessionId = getImpersonationSessionId();
      if (!sessionId || !targetUserId || targetUserId !== effectiveId || status !== 'authenticated') {
        return <WorkspaceState title="模拟只读预览" description="正在核对模拟身份，暂不读取会话。" />;
      }
      return <HistoryReader key={scope + sessionId} owner={targetUserId} sessionId={sessionId} />;
    }
    return (
      <WorkspaceState
        title="当前模拟用户暂未开通 Colliers AI"
        description={`${targetDisplayName || '该用户'}（${roleLabel}）当前不可使用 Colliers AI（${check.reason}）。退出模拟后可在管理后台调整角色规则。`}
      />
    );
  }
  return <AccessGate key={scope} draftScope={draftScope} identity={identity} />;
}

// Never mount the normal chat, model discovery, composer, handoff or draft
// recovery hooks for a simulated account. Changing scope unmounts both reads.
function HistoryReader({ owner, sessionId }: HistoryScope) {
  const [items, setItems] = useState<ConversationSummary[]>([]);
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [attempt, setAttempt] = useState(0);
  const [current, setCurrent] = useState<string>();
  const [sidebar, setSidebar] = useState(true);
  const [drawer, setDrawer] = useState(false);
  const wide = useSyncExternalStore(subscribeWide, isWide, serverIsWide);
  const drawerElement = useRef<HTMLDialogElement>(null);
  const active = items.find(item => item.id === current);
  useEffect(() => {
    const controller = new AbortController();
    const wanted = aiConversationId(new URLSearchParams(window.location.search).get('conversation'));
    void fetchConversations(controller.signal, { owner, sessionId }).then(list => {
      if (controller.signal.aborted) return;
      setItems(list);
      setCurrent(list.find(item => item.id === wanted)?.id ?? list[0]?.id);
      setState('ready');
    }).catch(() => { if (!controller.signal.aborted) setState('error'); });
    return () => controller.abort();
  }, [owner, sessionId, attempt]);
  function retry() {
    setState('loading');
    setAttempt(value => value + 1);
  }
  const history = <ConversationList items={items} current={current} state={state} busy={null}
    onOpen={id => { setCurrent(id); setDrawer(false); }} onRetry={retry}
    onClose={() => wide ? setSidebar(false) : setDrawer(false)} />;
  return <main className={styles.workspace}>
    {wide && sidebar && <aside className={styles.sidebar} aria-label="会话历史">{history}</aside>}
    {!wide && drawer && <HistoryDrawer dialogRef={drawerElement} onClose={() => setDrawer(false)}>{history}</HistoryDrawer>}
    <div className={styles.workspaceBody}>
      <header className={styles.header}>
        {(!wide || !sidebar) && <div className={styles.brandGroup}>
          <button type="button" className={styles.iconButton} aria-label="会话历史" aria-expanded={drawer}
            onClick={() => wide ? setSidebar(true) : setDrawer(true)}><PanelLeft aria-hidden /></button>
          <Brand />
        </div>}
        <h1 className={styles.threadTitle}>{active?.title || '会话历史'}</h1>
        <div className={styles.headerActions}><Link className={styles.control} href="/" prefetch={false}>
          <ArrowLeft aria-hidden />返回主页</Link></div>
      </header>
      <div className={styles.thread}>
        {active ? <HistoryTranscript key={active.id} id={active.id} owner={owner} sessionId={sessionId} />
          : <div className={styles.scroll}><div className={styles.reading} role="status">
            {state === 'loading' ? '正在读取会话…' : state === 'ready' ? '这位员工暂无历史会话。'
              : <button type="button" className={styles.control} onClick={retry}>会话读取失败，重新加载</button>}
          </div></div>}
        <div className={styles.footer}><p className={styles.historyNotice}>只读模拟 · 仅查看历史会话，不调用模型。</p></div>
      </div>
    </div>
  </main>;
}

function HistoryTranscript({ id, owner, sessionId }: HistoryScope & { id: string }) {
  const [messages, setMessages] = useState<UIMessage[]>();
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const scroll = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const controller = new AbortController();
    void fetchConversationDetail(id, controller.signal, { owner, sessionId }).then(result => {
      if (result.conversation.id !== id) throw new Error('INVALID_CONVERSATION');
      if (!controller.signal.aborted) setMessages(result.messages);
    }).catch(reason => { if (!controller.signal.aborted) setError(friendlyError(reason)); });
    return () => controller.abort();
  }, [id, owner, sessionId, attempt]);
  useLayoutEffect(() => {
    if (messages && scroll.current) scroll.current.scrollTop = scroll.current.scrollHeight;
  }, [messages]);
  return <div className={styles.scroll} ref={scroll}>
    <div className={styles.reading + ' ' + styles.transcript}>
      {error ? <div role="alert">{error} <button type="button" onClick={() => {
        setError(''); setAttempt(value => value + 1);
      }}>重新读取</button></div> : !messages ? <p role="status">正在读取会话…</p>
        : !messages.length ? <p className={styles.muted}>会话中暂无已保存的消息。</p>
          : messages.map(message => <MessageContent key={message.id} readOnly message={message} conversationId={id}
            streaming={false} onAccessError={() => false} revokedDocuments={new Set()} revokeDocument={() => {}} />)}
    </div>
  </div>;
}

function AccessGate({ draftScope, identity }: { draftScope: string | null; identity: HandoffIdentity | null }) {
  const [access, setAccess] = useState<Access>('loading');
  const [attempt, setAttempt] = useState(0);
  const [modelAvailable, setModelAvailable] = useState(false);
  const [briefImageStatus, setBriefImageStatus] = useState<VisionReadiness>('unknown');
  const [checkingModel, setCheckingModel] = useState(false);
  const checkSession = useCallback((error: unknown, workspaceAccess = false) => {
    const code = errorCode(error);
    if (code === 'UNAUTHENTICATED') setAccess('login');
    else if (code === 'FEATURE_DISABLED') setAccess('disabled');
    else if (workspaceAccess && code === 'FORBIDDEN') setAccess('forbidden');
    else return false;
    return true;
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    void fetchAiStatus(controller.signal).then(result => {
      if (controller.signal.aborted) return;
      setAccess(result.enabled ? 'available' : 'disabled');
      setModelAvailable(result.model.available);
      setBriefImageStatus(result.briefImageStatus ?? (result.briefImageAvailable ? 'ready' : 'not-configured'));
    }).catch(error => {
      if (controller.signal.aborted) return;
      if (!checkSession(error, true)) setAccess(current => current === 'available' ? current : 'unavailable');
    }).finally(() => { if (!controller.signal.aborted) setCheckingModel(false); });
    return () => controller.abort();
  }, [attempt, checkSession]);

  switch (access) {
    case 'loading': return <WorkspaceState title="正在检查访问权限" loading />;
    case 'login': return <WorkspaceState title="请登录后使用 Colliers AI" action={<Link href="/login">前往登录</Link>} />;
    case 'forbidden': return <WorkspaceState title="暂未开通 AI 助手权限" description="请联系管理员核对账号及业务数据权限。" />;
    case 'disabled': return <WorkspaceState title="AI 助手暂未开放" description="当前账号暂时无法使用 Colliers AI。"
      action={<button type="button" onClick={() => { setAccess('loading'); setAttempt(value => value + 1); }}>重新检查</button>} />;
    case 'unavailable': return <WorkspaceState title="暂时无法检查访问权限" action={<button onClick={() => {
      setAccess('loading');
      setAttempt(value => value + 1);
    }}>重新检查</button>} />;
    case 'available': return <Workspace onAccessError={checkSession} draftScope={draftScope} identity={identity} modelAvailable={modelAvailable}
      briefImageStatus={briefImageStatus} checkingModel={checkingModel}
      onCheckModel={() => { setCheckingModel(true); setAttempt(value => value + 1); }} />;
  }
}

type ActiveConversation = ReturnType<typeof createConversationChat> & { reference: ConversationSummary };
type Notice = { message: string; stopped?: boolean };
type UnconfirmedTurn = { conversationId: string; assistant: UIMessage; stopped: boolean };
type WorkspaceOperation = 'chat' | 'history' | 'rename';
type BriefImagePreview = { file: File; url: string; slotKey: string; clientRequestId: string };

function Workspace({ onAccessError, draftScope, identity, modelAvailable, briefImageStatus, checkingModel, onCheckModel }: {
  onAccessError: (error: unknown, workspaceAccess?: boolean) => boolean; draftScope: string | null; modelAvailable: boolean;
  identity: HandoffIdentity | null; briefImageStatus: VisionReadiness; checkingModel: boolean; onCheckModel: () => void;
}) {
  const wide = useSyncExternalStore(subscribeWide, isWide, serverIsWide);
  const [sidebar, setSidebar] = useState(true);
  const [drawer, setDrawer] = useState(false);
  const [items, setItems] = useState<ConversationSummary[]>([]);
  const [listState, setListState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [listAttempt, setListAttempt] = useState(0);
  const [active, setActive] = useState<ActiveConversation | null>(null);
  useDocumentTitle(active?.reference.title ? [truncateTitleSegment(active.reference.title, 14), 'AI'] : ['Colliers AI']);
  const [entry] = useState(() => {
    const { search } = window.location;
    const initialDrafts = openWorkspaceDrafts(draftScope, search);
    const params = new URLSearchParams(search);
    const requestedConversation = params.get('new') === '1' ? undefined : aiConversationId(params.get('conversation'));
    if (requestedConversation) initialDrafts.selected = requestedConversation;
    const handoffId = params.get('handoff');
    const handoff = params.get('new') === '1' ? readQuestionHandoffSlot(handoffId, identity) : null;
    if (handoff) {
      initialDrafts.slots.new = handoff;
      initialDrafts.selected = 'new';
    }
    // A saved map selection may also be shown when simply revisiting /ai.
    // Only an explicit new query from the map starts editing on arrival.
    const fromMap = params.get('new') === '1' && initialDrafts.selected?.startsWith('map:');
    return { initialDrafts, handoffId, requestedConversation, fromMap, autoSubmit: !!handoff };
  });
  const [drafts, setDrafts] = useState(entry.initialDrafts);
  const pendingAutoSubmit = useRef(entry.autoSubmit);
  const savedDrafts = useRef(drafts);
  const restoreSlot = useRef(drafts.selected);
  const restoreOperation = useRef<AbortController | null>(null);
  const excludedDrafts = useRef(new Set<string>());
  const [unavailableHistory, setUnavailableHistory] = useState<ReadonlySet<string>>(() => new Set());
  const [busy, setBusy] = useState<WorkspaceOperation | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [unconfirmed, setUnconfirmed] = useState<UnconfirmedTurn | null>(null);
  const mentionListId = useId();
  const [mention, setMention] = useState<{ slotKey: string; start: number; caret: number; query: string; index?: number } | null>(null);
  const [readingKey, setReadingKey] = useState<string | null>(null);
  const importingBrief = readingKey !== null;
  const [imagePreview, setImagePreview] = useState<BriefImagePreview | null>(null);
  const [recognizingImage, setRecognizingImage] = useState(false);
  const imageImport = useRef<{ preview: BriefImagePreview; controller?: AbortController } | null>(null);
  const releaseImagePreview = useCallback(() => {
    const current = imageImport.current;
    if (!current) return;
    imageImport.current = null;
    current.controller?.abort();
    URL.revokeObjectURL(current.preview.url);
  }, []);
  const operation = useRef<AbortController | null>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const briefInput = useRef<HTMLInputElement>(null);
  const currentDraftKey = useRef<string>('new');
  const activeMessageCount = useRef<number>(0);
  const historyButton = useRef<HTMLButtonElement>(null);
  const sidebarButton = useRef<HTMLButtonElement>(null);
  const focusHistory = useRef(false);
  const drawerElement = useRef<HTMLDialogElement>(null);
  const composing = useRef(false);
  const draftKey = active?.reference.id ?? (drafts.selected && isNewDraftSlot(drafts.selected) ? drafts.selected : 'new');
  const draft: DraftSlot = drafts.slots[draftKey] ?? EMPTY_DRAFT;
  const sourceKey = draft.pending?.sourceKey ?? draftKey;
  const [editing, setEditing] = useState<string | null>(() => entry.autoSubmit ? 'new'
    : entry.fromMap ? drafts.selected ?? null : null);
  const [modified, setModified] = useState<string | null>(null);
  const editable = !!identity && identity.actorId === identity.effectiveId;
  const owner = useDraftOwner(editable);
  const [submitSlot, setSubmitSlot] = useState<string>();
  useDraftEntry(['aiQuestion', 'aiImport'], target => {
    if (!editable || listState !== 'ready' || busy || modified || entry.autoSubmit) return false;
    if (target.parts[1] === 'rename') {
      if (!items.some(item => item.id === target.parts[0])) return false;
      if (wide) setSidebar(true);
      else setDrawer(true);
      return true;
    }
    const match = (key: string) => aiDraftForm(key, drafts.slots[key]?.origin, target.form === 'aiImport').draftId === target.draft_id;
    const key = match(sourceKey) ? sourceKey : Object.keys(drafts.slots).find(id => isNewDraftSlot(id) && match(id));
    if (!key || (key !== sourceKey && active)) return false;
    if (key !== sourceKey) selectDraft(key);
    setEditing(key);
    return true;
  });
  const requested = useDraftTarget();
  const chooseMapDraft = useEffectEvent((key?: string) => {
    if (editing || modified || active || busy || sourceKey !== 'new') return;
    if (key) { selectDraft(key); setEditing(key); }
    else setNotice({ message: '无法核对原地图选区，请从原设备或原选区重试。' });
  });
  useEffect(() => {
    if (!editable || entry.autoSubmit || listState !== 'ready' || active || editing || modified || busy || sourceKey !== 'new' ||
      !requested || (requested.form !== 'aiQuestion' && requested.form !== 'aiImport') || requested.parts[1] !== 'map' ||
      requested.owner_id !== owner || readDraftTarget(owner)?.draft_id !== requested.draft_id) return;
    const controller = new AbortController();
    void findMapSlot(requested, controller.signal).then(key => {
      if (!controller.signal.aborted) chooseMapDraft(key);
    }).catch(() => { if (!controller.signal.aborted) chooseMapDraft(); });
    return () => controller.abort();
  }, [requested, owner, editable, entry.autoSubmit, listState, active, editing, modified, busy, sourceKey]);
  const question = useFormDraft({
    form: aiDraftForm(sourceKey, draft.origin), enabled: editable && editing === sourceKey,
    value: questionFields(draft), matchLoaded: true, paused: busy === 'chat',
    dirty: modified === sourceKey,
    prefilled: editing === sourceKey && !!draft.buildingSelection && sourceKey.startsWith('map:'),
    onRecover: value => {
      const restored = restoreQuestion(value);
      if (restored.pending?.conversationId && active && restored.pending.conversationId !== active.reference.id)
        throw new Error('请在原会话核对这次提问。');
      updateDraft(draftKey, { ...restored, origin: draft.origin });
      setNotice(null); setMention(null);
    },
  });
  type ImportStage = 'waiting' | 'reading' | 'recognizing' | 'failed' | 'ready';
  type ImportJob = { slot: string; phase: ImportStage; requestId: string; summary?: string };
  const [transfer, setTransfer] = useState<{ key: string; jobs: ImportJob[] }>();
  const imports = transfer?.key === sourceKey ? transfer.jobs : [];
  const attached = (job: ImportJob) => job.phase === 'ready' && !!job.summary && draft.text.includes(job.summary);
  const original = useFileFormDraft({
    form: aiDraftForm(sourceKey, draft.origin, true), enabled: editable && (editing === sourceKey || !!imports.length),
    // Before the local privacy check finishes, retain only the fact that a
    // check was pending. Neither the original nor its name is safe to upload yet.
    value: { jobs: imports, checking: readingKey === sourceKey },
    prefilled: readingKey === sourceKey, dirty: !!imports.length, matchLoaded: true,
    onRecover: (value, sources) => {
      const jobs = sources.map(({ slot }): ImportJob => {
        const recorded = value.jobs?.find(item => item.slot === slot);
        if (recorded) return { ...recorded, phase: recorded.phase === 'ready' ? 'ready' : 'waiting' };
        const legacy = value as { requestId?: string };
        return { slot, requestId: legacy.requestId ?? crypto.randomUUID(), phase: 'waiting' };
      });
      setTransfer({ key: sourceKey, jobs });
      setNotice({ message: value.checking && !jobs.length
        ? '上次导入在检查文件时中断，原件尚未保存。请重新选择文件。'
        : '已找回导入记录。请核对原件，再决定是否继续解析。', stopped: true });
    },
  });
  function markImport(requestId: string, phase: ImportStage, summary?: string) {
    setTransfer(previous => previous?.key === sourceKey ? { ...previous,
      jobs: previous.jobs.map(job => job.requestId === requestId ? { ...job, phase, summary } : job) } : previous);
  }
  function stageOriginal(file: File, phase: ImportStage, requestId: string) {
    if (original.offered) throw new Error('请先核对上一次导入的原件。');
    const item = original.items.find(entry => entry.file === file) ?? draftOriginal(file);
    const job = imports.find(entry => entry.slot === item.slot);
    const identifier = job?.requestId ?? requestId;
    setEditing(sourceKey);
    if (!job) original.setItems(before => [...before, item]);
    setTransfer({ key: sourceKey, jobs: [...imports.filter(entry => entry.slot !== item.slot),
      { slot: item.slot, phase, requestId: identifier }] });
    return identifier;
  }
  const preview = imagePreview?.slotKey === draftKey ? imagePreview : null;
  const visionNote = briefImageStatus === 'ready' || briefImageStatus === 'not-configured'
    ? '' : visionReadinessMessage[briefImageStatus];
  const imageStatus = busy || listState === 'loading' ? '请等当前会话操作完成后再识别。'
    : importingBrief ? '请等需求文件解析完成后再识别。'
      : checkingModel ? '正在检查截图识别是否可用…'
        : visionNote;
  const imageUnavailable = briefImageStatus !== 'ready' || !!imageStatus;
  useLayoutEffect(() => () => releaseImagePreview(), [draftKey, releaseImagePreview]);
  useEffect(() => {
    currentDraftKey.current = draftKey;
    activeMessageCount.current = active?.chat.messages.length ?? 0;
  }, [draftKey, active]);
  const selection = draft.buildingSelection;
  const [mapPreview, setMapPreview] = useState<{ selection: BuildingSelection; names?: string[]; error?: string } | null>(null);
  useEffect(() => {
    if (!selection) return;
    const controller = new AbortController();
    void fetchMapSelection(selection, controller.signal).then(rows => {
      if (!controller.signal.aborted) setMapPreview({ selection, names: rows.map(row => row.name) });
    }).catch(error => {
      if (!controller.signal.aborted && !onAccessError(error)) setMapPreview({ selection, error: friendlyError(error) });
    });
    return () => controller.abort();
  }, [selection, onAccessError]);
  const selectedNames = mapPreview?.selection === selection ? mapPreview?.names : undefined;
  // During the local document check there is no safe original to recover.
  // OCR is separate: sending the typed question can cancel that recognition.
  const canSubmit = (!selection || !!selectedNames) && readingKey !== sourceKey && !busy &&
    listState !== 'loading' && modelAvailable && !checkingModel;
  const canSend = canSubmit && !!draft.text.trim() && !question.offered && !question.busy;
  const updateTitle = useCallback((id: string, title?: string) => {
    if (!title) return;
    setItems(items => items.map(item => item.id === id ? { ...item, title } : item));
    setActive(active => active?.reference.id === id ? { ...active, reference: { ...active.reference, title } } : active);
  }, []);

  useEffect(() => {
    if (!wide || !focusHistory.current) return;
    focusHistory.current = false;
    (sidebar ? sidebarButton : historyButton).current?.focus();
  }, [wide, sidebar]);

  useEffect(() => {
    writeDrafts(draftScope, savedDrafts.current, excludedDrafts.current);
    const url = new URL(window.location.href);
    if (entry.handoffId !== null) removeQuestionHandoff(entry.handoffId, identity);
    if (url.searchParams.get('new') !== '1' && !url.searchParams.has('handoff')) return;
    if (url.searchParams.get('new') === '1') url.searchParams.delete('conversation');
    for (const key of ['new', 'handoff', 'aiIntent', 'aiBuilding']) url.searchParams.delete(key);
    window.history.replaceState(null, '', url);
  }, [draftScope, entry.handoffId, identity]);

  const markUnreadable = useCallback((id: string, error: unknown) => {
    setUnavailableHistory(current => new Set([...current, id]));
    const code = errorCode(error);
    if (code === 'NOT_FOUND' || code === 'FORBIDDEN') {
      excludedDrafts.current.add(id);
      writeDrafts(draftScope, savedDrafts.current, excludedDrafts.current);
      setItems(current => current.filter(item => item.id !== id));
      setActive(current => current?.reference.id === id ? null : current);
    }
  }, [draftScope]);

  function markReadable(id: string) {
    setUnavailableHistory(current => new Set([...current].filter(key => key !== id)));
    excludedDrafts.current.delete(id);
  }

  useEffect(() => {
    const controller = new AbortController();
    void fetchConversations(controller.signal).then(async conversations => {
      if (controller.signal.aborted) return;
      setItems(conversations);
      const id = restoreSlot.current;
      const listed = id && conversations.some(item => item.id === id);
      if (listed) {
        const restoring = new AbortController();
        restoreOperation.current = restoring;
        try {
          const restored = await fetchConversationDetail(id, restoring.signal);
          if (restoring.signal.aborted || restoreSlot.current !== id) return;
          setActive({ reference: restored.conversation, ...createConversationChat(id, restored.messages, restored.confirmedMessageIds) });
          updateTitle(id, restored.conversation.title);
        } catch (error) {
          if (restoring.signal.aborted || restoreSlot.current !== id || onAccessError(error)) return;
          markUnreadable(id, error);
          setNotice({ message: `${friendlyError(error)} 原草稿仍保留。` });
        } finally {
          if (restoreOperation.current === restoring) restoreOperation.current = null;
        }
      } else if (id && id === entry.requestedConversation) {
        setNotice({ message: friendlyError(new ColliersAiClientError('', 404)) });
      }
      if (controller.signal.aborted) return;
      for (const id of Object.keys(savedDrafts.current.slots)) {
        if (!isNewDraftSlot(id) && !conversations.some(item => item.id === id)) excludedDrafts.current.add(id);
      }
      writeDrafts(draftScope, savedDrafts.current, excludedDrafts.current);
      restoreSlot.current = undefined;
      setListState('ready');
    }).catch(error => {
      if (!controller.signal.aborted && !onAccessError(error, true)) setListState('error');
    });
    return () => { controller.abort(); restoreOperation.current?.abort(); };
  }, [draftScope, entry.requestedConversation, listAttempt, markUnreadable, onAccessError, updateTitle]);
  useEffect(() => () => {
    const current = operation.current;
    operation.current = null;
    current?.abort();
  }, []);

  function saveDrafts(next: Drafts) {
    savedDrafts.current = next;
    setDrafts(next);
    writeDrafts(draftScope, next, excludedDrafts.current);
  }

  function selectDraft(selected: string) {
    if (selected !== draftKey) {
      setEditing(null); setModified(null); setTransfer(undefined);
    }
    setSubmitSlot(undefined);
    pendingAutoSubmit.current = false;
    saveDrafts({ ...savedDrafts.current, selected });
  }

  function updateDraft(key: string, value: DraftSlot, moveFrom?: string) {
    if (key === draftKey && !operation.current) {
      setEditing(value.pending?.sourceKey ?? key); setModified(value.pending?.sourceKey ?? key);
    }
    pendingAutoSubmit.current = false;
    const slots = { ...savedDrafts.current.slots };
    if (moveFrom) delete slots[moveFrom];
    if (value.text || value.buildingSelection) slots[key] = value;
    else delete slots[key];
    saveDrafts({ slots, selected: key });
  }

  function forgetConversation(id: string) {
    excludedDrafts.current.add(id);
    writeDrafts(draftScope, savedDrafts.current, excludedDrafts.current);
    setItems(current => current.filter(item => item.id !== id));
    setActive(current => current?.reference.id === id ? null : current);
    setUnconfirmed(current => current?.conversationId === id ? null : current);
  }

  function closeDrawer() {
    if (busy === 'rename') return;
    drawerElement.current?.close();
    setDrawer(false);
    historyButton.current?.focus();
  }

  function startNew() {
    clearImagePreview();
    restoreSlot.current = undefined;
    if (restoreOperation.current) {
      restoreOperation.current.abort();
      restoreOperation.current = null;
      setListState('ready');
    }
    setActive(null);
    setUnconfirmed(null);
    selectDraft('new');
    setNotice(null);
    if (!wide) closeDrawer();
  }

  function begin(kind: WorkspaceOperation) {
    if (operation.current || listState === 'loading') return null;
    if (kind === 'chat' || kind === 'history') clearImagePreview();
    const controller = new AbortController();
    operation.current = controller;
    setBusy(kind);
    setNotice(null);
    return controller;
  }

  function end(controller: AbortController) {
    if (operation.current !== controller) return;
    operation.current = null;
    setBusy(null);
  }

  async function changeHistory(id: string, remove = false) {
    const controller = begin('history');
    if (!controller) return;
    try {
      if (remove) {
        await deleteConversationById(id, controller.signal);
        if (!controller.signal.aborted) forgetConversation(id);
      } else {
        const restored = await fetchConversationDetail(id, controller.signal);
        if (!controller.signal.aborted) {
          markReadable(id);
          setUnconfirmed(null);
          setActive({ reference: restored.conversation, ...createConversationChat(id, restored.messages, restored.confirmedMessageIds) });
          updateTitle(id, restored.conversation.title);
          selectDraft(id);
        }
      }
    } catch (error) {
      if (controller.signal.aborted || onAccessError(error)) return;
      const code = errorCode(error);
      if (!remove) markUnreadable(id, error);
      else if (code === 'FORBIDDEN' || code === 'NOT_FOUND') forgetConversation(id);
      setNotice({ message: friendlyError(error) });
    } finally {
      if (!controller.signal.aborted) {
        if (!wide) closeDrawer();
        end(controller);
      }
    }
  }

  async function renameHistory(id: string, title: string) {
    const controller = begin('rename');
    if (!controller) return false;
    try {
      const renamed = await renameConversationById(id, title, controller.signal);
      controller.signal.throwIfAborted();
      updateTitle(id, renamed.title);
      return true;
    } catch (error) {
      if (controller.signal.aborted || onAccessError(error)) return false;
      throw error;
    } finally {
      end(controller);
    }
  }

  async function submit(overrideText?: string) {
    const isFollowUp = overrideText !== undefined;
    const text = (overrideText ?? draft.text).trim();
    if (!canSubmit || !text || (!isFollowUp && (question.offered || question.busy)) || composing.current || (isFollowUp && (!active || draft.pending))) return;
    if (owner && !isFollowUp && !question.cloud.identity) {
      setEditing(sourceKey);
      setSubmitSlot(sourceKey);
      return;
    }
    const controller = begin('chat');
    if (!controller) return;
    if (!draft.pending) setUnconfirmed(null);
    pendingAutoSubmit.current = false;
    const { signal } = controller;
    let thread = active;
    let pending = draft.pending;
    let revision: Awaited<ReturnType<typeof question.prepare>> = null;
    let importRevision: Awaited<ReturnType<typeof original.prepare>> = null;
    async function confirmed(id: string) {
      await question.complete(revision);
      if (importRevision) await original.complete(importRevision);
      if (operation.current !== controller) return;
      setModified(null); setEditing(null); setTransfer(undefined);
      updateDraft(id, { text: '', buildingSelection: selection });
    }
    async function reconcile(target: ActiveConversation, messageId: string) {
      const id = target.reference.id;
      const restored = await fetchConversationDetail(id, signal).catch(error => {
        if (!signal.aborted && ['NOT_FOUND', 'FORBIDDEN'].includes(errorCode(error) ?? '')) markUnreadable(id, error);
        throw error;
      });
      signal.throwIfAborted();
      markReadable(id);
      const stored = restored.messages.some(message => message.role === 'user' && message.id === messageId);
      if (stored && !restored.confirmedMessageIds?.includes(messageId)) {
        throw new ColliersAiClientError('本轮提交尚未确认。', 409, 'CONFLICT');
      }
      target.restore(restored.messages, restored.confirmedMessageIds);
      updateTitle(id, restored.conversation.title);
      return stored;
    }
    async function sendTurn(target: ActiveConversation, questionId: string) {
      signal.throwIfAborted();
      if (!isFollowUp) {
        pending = { id: questionId, conversationId: target.reference.id, sourceKey };
        updateDraft(target.reference.id, { ...draft, pending });
        if (question.cloud.identity) revision = await question.prepare(questionFields({ ...draft, pending }));
        signal.throwIfAborted();
      }
      const confirmation = await target.send({ id: questionId, role: 'user', parts: [{ type: 'text', text }] }, selection);
      if (!confirmation) {
        signal.throwIfAborted();
        const error = target.chat.error;
        if (error instanceof ColliersAiClientError || errorCode(error)) throw error;
        throw new ColliersAiClientError('未收到回答保存确认。', 503, 'DISCONNECTED');
      }
      if (operation.current === controller) {
        setUnconfirmed(null);
        updateTitle(target.reference.id, confirmation.title);
      }
    }
    async function sendOrRecover(target: ActiveConversation, questionId: string) {
      try { await sendTurn(target, questionId); }
      catch (error) {
        signal.throwIfAborted();
        const partial = target.takeUnconfirmedAssistant();
        if (partial && operation.current === controller) {
          setUnconfirmed({ conversationId: target.reference.id, assistant: partial, stopped: false });
        }
        if (operation.current !== controller || retryMessageIdFromConflict(error)
          || !['CONFLICT', 'DISCONNECTED', 'TIMEOUT', 'TURN_CONFIRMATION_PENDING'].includes(errorCode(error) ?? '')) throw error;
        let failure = error;
        for (let attempt = 0; attempt < 2; attempt++) {
          signal.throwIfAborted();
          if (operation.current !== controller) throw failure;
          try {
            if (await reconcile(target, questionId)) {
              if (operation.current === controller) setUnconfirmed(null);
              return;
            }
          } catch (recoveryError) {
            if (!['CONFLICT', 'DISCONNECTED', 'TIMEOUT'].includes(errorCode(recoveryError) ?? '')) throw recoveryError;
            failure = recoveryError;
          }
          if (attempt === 0) {
            let timer: ReturnType<typeof setTimeout> | undefined;
            try {
              await runAbortable(signal, () => new Promise<void>(resolve => { timer = setTimeout(resolve, RECONCILE_DELAY_MS); }));
            } finally {
              clearTimeout(timer);
            }
          }
        }
        throw failure;
      }
    }
    try {
      if (!isFollowUp && question.cloud.identity) {
        revision = await question.prepare(questionFields(draft));
        if (imports.length && imports.every(attached)) importRevision = await original.prepare();
        signal.throwIfAborted();
      }
      if (!thread && draft.pending?.conversationId) {
        const restored = await fetchConversationDetail(draft.pending.conversationId, signal);
        signal.throwIfAborted();
        thread = { reference: restored.conversation, ...createConversationChat(restored.conversation.id, restored.messages, restored.confirmedMessageIds) };
        setActive(thread);
        updateDraft(thread.reference.id, draft, draftKey);
      }
      if (!thread) {
        const reference = await createConversation(signal);
        signal.throwIfAborted();
        thread = { reference, ...createConversationChat(reference.id) };
        setItems(current => [reference, ...current]);
        setActive(thread);
        updateDraft(reference.id, draft, draftKey);
      } else if (draft.pending) {
        // A disconnect can happen after the server saves the answer. Recover the saved turn before trying again.
        if (await reconcile(thread, draft.pending.id)) {
          if (operation.current === controller) setUnconfirmed(null);
          await confirmed(thread.reference.id);
          return;
        }
      }
      const id = thread.reference.id;
      const chat = thread.chat;
      const stop = () => { void chat.stop(); };
      signal.addEventListener('abort', stop, { once: true });
      const replayId = draft.pending?.id;
      const questionId = replayId ?? generateId();
      try {
        try { await sendOrRecover(thread, questionId); }
        catch (error) {
          const replacement = replayId && retryMessageIdFromConflict(error);
          if (!replacement || replacement === questionId) throw error;
          await sendOrRecover(thread, replacement);
        }
        if (!isFollowUp && operation.current === controller) await confirmed(id);
      } finally {
        signal.removeEventListener('abort', stop);
      }
    } catch (error) {
      // Cleanup aborts can arrive after this workspace has been replaced by a different identity.
      if (operation.current !== controller || onAccessError(error)) return;
      const code = errorCode(error);
      if (thread && (code === 'FORBIDDEN' || code === 'NOT_FOUND')) {
        forgetConversation(thread.reference.id);
        selectDraft('new');
        setNotice({ message: `${friendlyError(error)} 原草稿可在下方查看。` });
      } else {
        if (thread) {
          const partial = thread.takeUnconfirmedAssistant();
          if (partial) setUnconfirmed({ conversationId: thread.reference.id, assistant: partial, stopped: code === 'ABORTED' });
        }
        setNotice({ message: code === 'CONFLICT' && pending
          ? '还没确认问题是否发出，请重试。' : friendlyError(error), stopped: code === 'ABORTED' });
      }
    } finally {
      end(controller);
    }
  }

  const submitHandoff = useEffectEvent(() => {
    if (checkingModel) return;
    if (owner && (!question.cloud.identity || (!question.cloud.cloud && !question.cloud.checkedEmpty
      && !question.cloud.pending && question.cloud.phase === 'idle'))) return;
    if (submitSlot) {
      setSubmitSlot(undefined);
      if (submitSlot === sourceKey && !question.offered && !busy) void submit();
      return;
    }
    if (!pendingAutoSubmit.current) return;
    if (!modelAvailable) {
      pendingAutoSubmit.current = false;
      return;
    }
    if (listState === 'ready' && !busy && !operation.current && draftKey === 'new' && !composing.current) {
      pendingAutoSubmit.current = false;
      void submit();
    }
  });
  useEffect(() => {
    let live = true;
    queueMicrotask(() => { if (live) submitHandoff(); });
    return () => { live = false; };
  }, [listState, modelAvailable, checkingModel, busy, submitSlot, question.cloud.identity,
    question.cloud.cloud, question.cloud.checkedEmpty, question.cloud.pending, question.cloud.phase]);

  const showHistory = wide ? sidebar : drawer;
  const activeUnconfirmed = active && unconfirmed?.conversationId === active.reference.id ? unconfirmed : null;
  const hasConfirmedTurn = !!active && active.chat.messages.some(message => message.role === 'user' && active.isConfirmed(message.id));
  const empty = busy !== 'chat' && !active?.chat.messages.length && !activeUnconfirmed;
  function toggleSidebar() {
    focusHistory.current = true;
    setSidebar(value => !value);
  }
  const history = <ConversationList items={items} current={active?.reference.id} state={listState} busy={busy}
    onNew={startNew} onOpen={id => void changeHistory(id)} onDelete={id => void changeHistory(id, true)}
    onRename={renameHistory}
    onRetry={() => { setListState('loading'); setListAttempt(value => value + 1); }}
    closeRef={wide ? sidebarButton : undefined} onClose={wide ? toggleSidebar : closeDrawer} />;
  const orphanDrafts = Object.entries(drafts.slots).filter(([key, value]) => !isNewDraftSlot(key) && value.text
    && (unavailableHistory.has(key) || key !== active?.reference.id && !items.some(item => item.id === key)));
  const onExample = (text: string) => {
    updateDraft(draftKey, { ...draft, text, pending: text.trim() === draft.text.trim() ? draft.pending : undefined });
    setNotice(null);
    input.current?.focus();
  };

  function appendExpiryFollowUp(question: string) {
    const latest = savedDrafts.current.slots[draftKey] ?? EMPTY_DRAFT;
    const hasDraft = latest.text.length > 0;
    const text = hasDraft ? `${latest.text}\n\n${question}` : question;
    if (text.length > 8000) {
      setNotice({ message: '原草稿已保留。请缩短草稿后再追加追问。', stopped: true });
      return;
    }
    updateDraft(draftKey, { ...latest, text });
    setMention(null);
    setNotice(hasDraft ? { message: '已保留原草稿，并在末尾追加追问。', stopped: true } : null);
    input.current?.focus();
  }

  function changeMapIntent(intent: BuildingSelection['intent']) {
    if (!selection) return;
    const buildingSelection = { ids: selection.ids, intent };
    const next = selectionSlot(buildingSelection);
    const saved = savedDrafts.current.slots[next];
    input.current?.focus();
    if (next !== sourceKey) {
      setTransfer(undefined);
      setModified(null);
    }
    setEditing(next);
    setMention(null);
    updateDraft(next, saved ?? { text: buildingIntentQuestions[intent], buildingSelection });
  }

  const activeMention = mention && mention.slotKey === draftKey ? mention : null;
  const mentionCandidates = collectMentionCandidates(active?.chat.messages ?? [], selectedNames);
  const mentionMatches = activeMention ? filterMentionCandidates(mentionCandidates, activeMention.query) : [];

  const selectedMention = activeMention?.index ?? -1;
  function mentionFits(text: string) {
    if (text.length <= 8000) return true;
    setMention(null);
    setNotice({ message: '引用后会超过 8000 字，原问题已保留。请缩短问题后重试。', stopped: true });
    return false;
  }

  function syncMention(text: string, caret: number | null) {
    if (composing.current || caret === null) { setMention(null); return; }
    const activeQuery = activeMentionQuery(text, caret);
    setMention(activeQuery ? { ...activeQuery, slotKey: draftKey, caret } : null);
  }

  function pickMention(label: string) {
    if (!activeMention) return;
    const latestSlot = savedDrafts.current.slots[draftKey] ?? EMPTY_DRAFT;
    const liveCaret = input.current?.selectionStart ?? activeMention.caret;
    const verified = activeMentionQuery(latestSlot.text, liveCaret);
    if (!verified) { setMention(null); return; }
    const applied = applyMention(latestSlot.text, verified.start, liveCaret, label);
    if (!mentionFits(applied.text)) return;
    updateDraft(draftKey, { ...latestSlot, text: applied.text, pending: undefined });
    setMention(null);
    requestAnimationFrame(() => {
      const element = input.current;
      if (!element || currentDraftKey.current !== draftKey) return;
      element.focus();
      element.setSelectionRange(applied.caret, applied.caret);
    });
  }

  function triggerMention() {
    const element = input.current;
    const latestSlot = savedDrafts.current.slots[draftKey] ?? EMPTY_DRAFT;
    const caret = element?.selectionStart ?? latestSlot.text.length;
    const end = element?.selectionEnd ?? caret;
    const needsSpace = caret > 0 && /[\p{L}\p{N}_.-]/u.test(latestSlot.text[caret - 1]);
    const insert = needsSpace ? ' @' : '@';
    const nextText = `${latestSlot.text.slice(0, caret)}${insert}${latestSlot.text.slice(end)}`;
    if (!mentionFits(nextText)) return;
    const nextCaret = caret + insert.length;
    updateDraft(draftKey, { ...latestSlot, text: nextText, pending: undefined });
    setMention({ slotKey: draftKey, start: nextCaret - 1, caret: nextCaret, query: '' });
    requestAnimationFrame(() => {
      const node = input.current;
      if (!node || currentDraftKey.current !== draftKey) return;
      node.focus();
      node.setSelectionRange(nextCaret, nextCaret);
    });
  }

  function clearImagePreview() {
    releaseImagePreview();
    setImagePreview(null);
    setRecognizingImage(false);
  }

  function previewBriefImage(file: File, requestId = crypto.randomUUID() as string) {
    setEditing(sourceKey);
    clearImagePreview();
    setNotice(null);
    setMention(null);
    if (!file.size || file.size > BRIEF_IMAGE_MAX_BYTES) {
      setNotice({ message: file.size ? '截图不能超过 4 MB，请裁剪或压缩后重试。' : '请选择非空的截图文件。', stopped: true });
      return;
    }
    if (!BRIEF_IMAGE_EXTENSION.test(file.name) && !BRIEF_IMAGE_MIME.test(file.type)) {
      setNotice({ message: '请选择 PNG、JPEG、WebP 或 GIF 图片。', stopped: true });
      return;
    }
    const preview = { file, clientRequestId: requestId, url: URL.createObjectURL(file), slotKey: draftKey };
    imageImport.current = { preview };
    setImagePreview(preview);
  }

  async function confirmBriefImage() {
    const current = imageImport.current;
    if (!current || current.controller || current.preview.slotKey !== draftKey || imageUnavailable || operation.current) return;
    const controller = new AbortController();
    current.controller = controller;
    setRecognizingImage(true);
    setNotice(null);
    try {
      const { file, clientRequestId } = current.preview;
      markImport(clientRequestId, 'recognizing');
      const result = await parseBriefImage(file, clientRequestId, controller.signal);
      if (imageImport.current !== current || controller.signal.aborted) return;
      clearImagePreview();
      markImport(clientRequestId, 'failed');
      if (result.status !== 'recognized' || !result.prompt.trim()) {
        setNotice({ message: result.status !== 'recognized' ? result.message : '截图中未识别到可用的选址需求或租赁报价。', stopped: true });
        input.current?.focus();
        return;
      }
      const latestSlot = savedDrafts.current.slots[draftKey] ?? EMPTY_DRAFT;
      const text = appendImageBriefPrompt(latestSlot.text, result.prompt);
      if (text === null) {
        setNotice({ message: '追加截图内容会超过 8000 字，原草稿已保留。请缩短草稿后重试。', stopped: true });
        return;
      }
      updateDraft(draftKey, { ...latestSlot, text, pending: undefined });
      markImport(clientRequestId, 'ready', result.prompt);
      setNotice({ message: '已从截图整理需求草稿，请核对面积、预算和报价口径后再发送', stopped: true });
      input.current?.focus();
    } catch (error) {
      if (imageImport.current !== current || controller.signal.aborted || onAccessError(error)) return;
      markImport(current.preview.clientRequestId, 'failed');
      const code = errorCode(error);
      const message = error instanceof ColliersAiClientError && (code === 'INVALID_INPUT' || code === 'CONFLICT') ? error.message
        : code === 'DISCONNECTED' || code === 'TIMEOUT' ? '未收到截图识别结果，可再次确认同一张截图。重复确认不会再次计费。'
          : friendlyError(error);
      setNotice({ message, stopped: true });
      if (code === 'VISION_NOT_CONFIGURED') onCheckModel();
    } finally {
      if (imageImport.current === current) {
        current.controller = undefined;
        setRecognizingImage(false);
      }
    }
  }

  async function importBriefFile(file: File | undefined) {
    if (!file || importingBrief || busy === 'chat') return;
    if (isImageFile(file)) {
      previewBriefImage(file);
      return;
    }
    clearImagePreview();
    const targetSlotKey = draftKey;
    let importId: string | undefined;
    const initialMsgCount = activeMessageCount.current;
    if (original.offered) {
      setNotice({ message: '请先核对上一次导入的原件。', stopped: true });
      return;
    }
    setEditing(sourceKey);
    setReadingKey(sourceKey);
    setNotice(null);
    try {
      const [{ readPitchBriefDocument }, { cleanPitchText }, { hasBriefMaterial }] = await Promise.all([
        import('@/src/lib/pitch-v2/brief-files'), import('@/src/lib/pitch-v2/intake'), import('@/src/lib/pitch-v2/brief-material'),
      ]);
      const label = cleanPitchText(file.name);
      const doc = await readPitchBriefDocument(file);
      const { material } = doc;
      if (!hasBriefMaterial(material)) throw new Error('未识别到选址条件');
      // Guard against async race: do not overwrite or steal focus if user switched conversations, deleted the slot, or started/sent a turn.
      if (currentDraftKey.current !== targetSlotKey || operation.current || activeMessageCount.current !== initialMsgCount) return;
      const latestSlot = savedDrafts.current.slots[targetSlotKey] ?? EMPTY_DRAFT;
      const safeLabel = !label.privateMaterial && !label.redactedContact && !label.redaction.count && !containsSensitiveText(file.name);
      const safe = safeLabel && !doc.redactedContact && !doc.truncated && !doc.redaction.count
        && !material.review?.includes('private-boundary') && !containsSensitiveText(doc.text);
      if (safe) importId = stageOriginal(file, 'reading', crypto.randomUUID());
      const summary = formatBriefMaterialPrompt(safeLabel ? file.name : '已脱敏资料', material);
      const merged = latestSlot.text.trim() ? `${latestSlot.text.trim()}\n${summary}` : summary;
      if (merged.length > 8000) throw new Error('追加后超过 8000 字，原问题和文件已保留，请缩短问题后重试。');
      updateDraft(targetSlotKey, { ...latestSlot, text: merged, pending: undefined });
      if (importId) markImport(importId, 'ready', summary);
      if (material.review?.includes('private-boundary')) {
        setNotice({ message: '已导入需求要点，并自动跳过文件中的内部备注段落。', stopped: true });
      } else if (!safe) setNotice({ message: '仅导入已核对的需求要点，未保存含敏感信息或未完整解析的原件。', stopped: true });
      input.current?.focus();
    } catch (error) {
      if (currentDraftKey.current === targetSlotKey) {
        if (importId) markImport(importId, 'failed');
        setNotice({ message: error instanceof Error && error.message ? `需求导入失败：${error.message}` : '未能解析需求文件，请检查格式后重试。', stopped: true });
      }
    } finally {
      setReadingKey(null);
    }
  }

  function submitForm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setMention(null);
    if (canSend) void submit();
  }

  return (
    <main className={styles.workspace}>
      {wide && sidebar && <aside id="ai-history" className={styles.sidebar} aria-label="会话历史">{history}</aside>}
      {!wide && drawer && <HistoryDrawer dialogRef={drawerElement} onClose={closeDrawer}>{history}</HistoryDrawer>}
      <div className={styles.workspaceBody}>
        <header className={styles.header}>
          {(!wide || !sidebar) && <div className={styles.brandGroup}>
            <button type="button" className={styles.iconButton} ref={historyButton} aria-label="会话历史" aria-expanded={showHistory}
              aria-controls={showHistory ? 'ai-history' : undefined} onClick={() => wide ? toggleSidebar() : setDrawer(true)}><PanelLeft aria-hidden /></button>
            <Brand />
          </div>}
          {active?.reference.title && <h1 className={styles.threadTitle} title={active.reference.title}>{active.reference.title}</h1>}
          <div className={styles.headerActions}>
            {active && hasConfirmedTurn && busy !== 'chat' && (
              <Link href={`/research/ai/${encodeURIComponent(active.reference.id)}`} target="_blank" rel="noopener noreferrer" prefetch={false}
                className={`${styles.control} ${styles.reportLink}`}><FileText aria-hidden />网页研报</Link>
            )}
            <Link href="/" className={`${styles.control} ${styles.backLink}`}><ArrowLeft aria-hidden />返回主页</Link>
          </div>
        </header>
        <div className={styles.thread} data-empty-start={empty || undefined}>
          {!empty && (active
            ? <Transcript key={active.reference.id} active={active} streaming={busy === 'chat'} onAccessError={onAccessError}
              mapBuildingCount={selection?.ids.length} onFollowUp={canSubmit && !notice && !draft.pending ? question => void submit(question) : undefined}
              onAskFollowUp={!busy && !draft.pending ? appendExpiryFollowUp : undefined}
              unconfirmed={activeUnconfirmed}
              onDismissUnconfirmed={() => setUnconfirmed(null)}
              onRetryUnconfirmed={canSubmit && draft.pending ? () => void submit() : undefined} />
            : <div className={styles.scroll}><p className={`${styles.reading} ${styles.muted}`} role="status">正在创建会话…</p></div>)}
          <div className={styles.footer}>
            <div className={styles.reading}>
              {empty && <div className={styles.welcome}>
                <h2>{selection ? '分析地图所选楼宇' : '今天想研究什么？'}</h2>
                {selection && <p className={styles.muted} role="status">
                  {selectedNames?.join('、') ?? (mapPreview?.selection === selection && mapPreview?.error || '正在核对所选楼宇…')}
                </p>}
              </div>}
              {notice && <div className={styles.notice} role={notice.stopped ? 'status' : 'alert'}>
                <span>{notice.message}</span>
                {!notice.stopped && <button type="button" disabled={!!busy} onClick={startNew}>新建会话</button>}
              </div>}
              {!modelAvailable && <div className={styles.notice} role="status">
                <span>AI 助手暂时无法回答。</span>
                <button type="button" disabled={checkingModel} onClick={onCheckModel}>{checkingModel ? '正在检查…' : '重新检查'}</button>
              </div>}
              {draft.pending && !notice && !busy && <p className={styles.muted} role="status">上次发送还没确认，请重试。</p>}
              {listState !== 'loading' && orphanDrafts.length > 0 && <details className={styles.orphanDrafts}>
                <summary>无法打开的会话草稿（{orphanDrafts.length}）</summary>
                <div className={styles.orphanDraftList}>
                  {orphanDrafts.map(([key, value]) => <textarea key={key} aria-label="原会话草稿" value={value.text} readOnly rows={2} />)}
                </div>
              </details>}
              {!empty && selection && <p className={styles.scopeSummary} role="status">地图选区 · {selectedNames?.join('、') ?? '正在核对所选楼宇…'}</p>}
              <FormDraftPanel draft={question} />
              <FormDraftPanel draft={original} allowDialog={!question.showRecovery} />
              {!preview && imports.map(job => {
                const item = original.items.find(row => row.slot === job.slot);
                if (!item) return null;
                const included = attached(job);
                return <p key={job.slot} className={styles.muted}>
                  {item.name} · {included ? '已解析，请核对后发送' :
                    job.phase === 'reading' && importingBrief ? '正在解析' : '等待继续解析'}
                  {!!item.file && !importingBrief && !included &&
                    <button type="button" className={styles.control} disabled={!!busy} onClick={() => {
                      const file = item.file!;
                      if (isImageFile(file)) previewBriefImage(file, job.requestId);
                      else void importBriefFile(file);
                    }}>继续解析</button>}
                  <button type="button" className={styles.control} disabled={!!busy || importingBrief}
                    aria-label={'移除原件 ' + item.name} onClick={() => {
                      original.setItems(before => before.filter(row => row.slot !== job.slot));
                      setTransfer({ key: sourceKey, jobs: imports.filter(row => row.slot !== job.slot) });
                    }}>移除原件</button>
                </p>;
              })}
              <form className={styles.composer} onSubmit={submitForm} aria-label="提问">
                {activeMention && mentionMatches.length > 0 && (
                  <div id={mentionListId} className={styles.mentionMenu} role="listbox" aria-label="快捷引用商圈或楼宇">
                    {mentionMatches.map((item, index) => (
                      <button key={`${item.kind}:${item.label}`} type="button" role="option"
                        id={mentionListId + '-' + index} aria-selected={index === selectedMention}
                        className={styles.mentionOption}
                        onPointerDown={event => event.preventDefault()}
                        onClick={() => pickMention(item.label)}>
                        <span>{item.label}</span>
                        <span className={styles.mentionKind}>{item.kind === 'building' ? '楼宇' : '商圈'}</span>
                      </button>
                    ))}
                  </div>
                )}
                <textarea ref={input} rows={2} aria-label="输入问题" placeholder="描述选址需求、租赁条件或市场问题" maxLength={8000}
                  aria-autocomplete="list" aria-controls={mentionMatches.length ? mentionListId : undefined}
                  aria-activedescendant={mentionMatches[selectedMention] ? mentionListId + '-' + selectedMention : undefined}
                  onFocus={() => setEditing(sourceKey)} readOnly={busy === 'chat'} value={draft.text} onChange={event => {
                    const text = event.target.value;
                    updateDraft(draftKey, { ...draft, text,
                      pending: text.trim() === draft.text.trim() ? draft.pending : undefined });
                    syncMention(text, event.target.selectionStart);
                    setNotice(null);
                  }} onPaste={event => {
                    const file = Array.from(event.clipboardData.files ?? []).find(isImageFile)
                      ?? Array.from(event.clipboardData.items ?? []).find(item => item.kind === 'file' && item.type.startsWith('image/'))?.getAsFile();
                    if (!file) return;
                    event.preventDefault();
                    previewBriefImage(file);
                  }} onClick={event => syncMention(event.currentTarget.value, event.currentTarget.selectionStart)}
                  onKeyUp={event => {
                    // Text changes sync in onChange. Escape and Enter must not reopen a dismissed list.
                    const moved = !mentionMatches.length || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey;
                    if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)
                      || (moved && ['ArrowUp', 'ArrowDown'].includes(event.key))) {
                      syncMention(event.currentTarget.value, event.currentTarget.selectionStart);
                    }
                  }}
                  onCompositionStart={() => { composing.current = true; pendingAutoSubmit.current = false; setMention(null); }}
                  onCompositionEnd={event => { composing.current = false; syncMention(event.currentTarget.value, event.currentTarget.selectionStart); }}
                  onKeyDown={event => {
                    if (event.nativeEvent.isComposing || composing.current || event.keyCode === 229) return;
                    // Holding Enter to accept an option must not send the newly filled question.
                    if (event.key === 'Enter' && event.repeat && !event.shiftKey) {
                      event.preventDefault();
                      return;
                    }
                    if (activeMention && event.key === 'Escape') {
                      event.preventDefault();
                      setMention(null);
                      return;
                    }
                    if (activeMention && mentionMatches.length && !event.shiftKey && !event.ctrlKey && !event.altKey && !event.metaKey) {
                      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                        event.preventDefault();
                        const count = mentionMatches.length;
                        const index = event.key === 'ArrowDown' ? (selectedMention + 1) % count
                          : selectedMention <= 0 ? count - 1 : selectedMention - 1;
                        setMention({ ...activeMention, index });
                        return;
                      }
                      if (event.key === 'Enter' && mentionMatches[selectedMention]) {
                        event.preventDefault();
                        pickMention(mentionMatches[selectedMention].label);
                        return;
                      }
                    }
                    if (event.key !== 'Enter' || event.shiftKey) return;
                    event.preventDefault();
                    setMention(null);
                    if (canSend) void submit();
                  }} />
                {preview && <div className={styles.imagePreview} role="region" aria-label="截图识别确认">
                  {/* A local blob preview should never go through the image optimizer. */}
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={preview.url} alt="" width={56} height={56} />
                  <div className={styles.imagePreviewDetails}>
                    <p><strong>{preview.file.name}</strong> <span>{Math.ceil(preview.file.size / 1024).toLocaleString('zh-CN')} KB</span></p>
                    {imports.some(item => item.requestId === preview.clientRequestId)
                      ? <p>原图已加入个人草稿，识别前请核对遮挡范围。</p>
                      : <p>原图仅用于本次识别，不会保存。发送前请确认已遮挡客户名、手机号及内部底价。
                        {original.cloud.identity && <button type="button" className={styles.control} onClick={() => {
                          try { stageOriginal(preview.file, 'waiting', preview.clientRequestId); }
                          catch { setNotice({ message: '无法保存截图，请先核对已有草稿。', stopped: true }); }
                        }}>将已遮挡的截图存入个人草稿</button>}</p>}
                    {(imageStatus || recognizingImage) && <p role="status">{imageStatus || '正在识别截图…'}</p>}
                  </div>
                  <div className={styles.imagePreviewActions}>
                    <button type="button" onClick={() => { clearImagePreview(); input.current?.focus(); }}>取消</button>
                    <button type="button" className={styles.imageConfirm} disabled={imageUnavailable || recognizingImage}
                      onClick={() => void confirmBriefImage()}>确认识别并填入草稿</button>
                  </div>
                </div>}
                {!preview && !checkingModel && visionNote &&
                  <p role="status" className={styles.visionNote}>{visionNote}</p>}
                <div className={styles.composerActions}>
                  <div className={styles.composerToolbar}>
                    <button type="button" className={styles.toolTrigger} disabled={busy === 'chat'}
                      onPointerDown={event => event.preventDefault()} onClick={triggerMention}>
                      <AtSign aria-hidden />引用
                    </button>
                    <input ref={briefInput} type="file" accept={BRIEF_IMPORT_ACCEPT} aria-label="导入需求文件"
                      className={styles.srOnly} onChange={event => {
                        const file = event.currentTarget.files?.[0];
                        event.currentTarget.value = '';
                        void importBriefFile(file);
                      }} />
                    <button type="button" className={styles.toolTrigger} disabled={busy === 'chat' || importingBrief}
                      onClick={() => briefInput.current?.click()}>
                      <Paperclip aria-hidden />{importingBrief ? '正在解析…' : '导入需求'}
                    </button>
                  </div>
                  <div className={styles.composerSubmit}>
                    {draft.buildingSelection && <button type="button" disabled={!!busy} onClick={() => { updateDraft(draftKey, { text: draft.text === buildingIntentQuestions[draft.buildingSelection!.intent] ? '' : draft.text }); input.current?.focus(); }}>移除选区</button>}
                    {busy === 'chat' ? <button key="stop" type="button" className={styles.primary} aria-label="停止" title="停止生成" onClick={() => operation.current?.abort()}><Square aria-hidden /></button>
                      : <button key="submit" type="submit" className={styles.primary} disabled={!canSend} aria-label={draft.pending ? '重试' : '发送'} title={draft.pending ? '重试' : '发送'}>{draft.pending ? '重试' : <ArrowUp aria-hidden />}</button>}
                  </div>
                </div>
              </form>
              {empty && (selection ? <ExampleCards label="地图选区的研究问题" onSelect={changeMapIntent}
                items={(['profile', 'compare', 'rent_trend', 'peers'] as const)
                  .filter(intent => intent !== selection.intent && (intent !== 'rent_trend' || selection.ids.length === 1)
                    && (intent !== 'compare' || selection.ids.length > 1))
                  .map(intent => ({ value: intent, label: MAP_LABELS[intent], text: buildingIntentQuestions[intent] }))} />
                : <ExampleCards label="查询示例" onSelect={onExample}
                  items={STARTER_PROMPTS.map((text, index) => ({ value: text, label: STARTER_PROMPT_LABELS[index], text }))} />)}
            </div>
          </div>
        </div>
      </div>
    </main>
  );
}

function HistoryDrawer({ children, dialogRef, onClose }: { children: ReactNode; dialogRef: RefObject<HTMLDialogElement | null>; onClose: () => void }) {
  useEffect(() => {
    const dialog = dialogRef.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, [dialogRef]);
  return <dialog ref={dialogRef} id="ai-history" className={styles.drawer} aria-label="会话历史"
    onCancel={event => { event.preventDefault(); onClose(); }}>{children}</dialog>;
}

function Brand() {
  return <span className={styles.brand}><strong>Colliers</strong> AI</span>;
}

function ConversationList({ items, current, state, busy, onNew, onOpen, onDelete, onRename, onRetry, onClose, closeRef }: {
  items: ConversationSummary[]; current?: string; state: 'loading' | 'ready' | 'error'; busy: WorkspaceOperation | null;
  onNew?: () => void; onOpen: (id: string) => void; onDelete?: (id: string) => void; onRetry: () => void; onClose: () => void;
  onRename?: (id: string, title: string) => Promise<boolean>;
  closeRef?: RefObject<HTMLButtonElement | null>;
}) {
  const [search, setSearch] = useState('');
  const [editing, setEditing] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<string | null>(null);
  useDraftEntry('aiQuestion', target => {
    const [id, kind] = target.parts;
    if (kind !== 'rename' || busy || editing || confirm || !items.some(item => item.id === id)) return false;
    setEditing(id);
    return true;
  });
  const searchInput = useRef<HTMLInputElement>(null);
  const renameTrigger = useRef<HTMLButtonElement>(null);
  const returnFromRename = useRef(false);
  const confirmTrigger = useRef<HTMLButtonElement | null>(null);
  useLayoutEffect(() => {
    if (editing || !returnFromRename.current) return;
    returnFromRename.current = false;
    (renameTrigger.current?.isConnected ? renameTrigger.current : searchInput.current)?.focus();
  }, [editing]);
  function closeRename(restoreFocus: boolean) {
    returnFromRename.current = restoreFocus;
    setEditing(null);
  }

  const today = shanghaiDay(new Date());
  const query = search.trim().replace(/\s+/g, ' ').toLowerCase();
  const groups = HISTORY_GROUPS.map((): { item: ConversationSummary; label: string }[] => []);
  for (const item of items) {
    const date = new Date(item.createdAt);
    const age = today - shanghaiDay(date);
    const group = age <= 0 ? 0 : age === 1 ? 1 : age < 7 ? 2 : 3;
    const time = TIME.format(date);
    const label = item.title || `${time} 新对话`;
    if (item.id === editing || [label, HISTORY_GROUPS[group], `${SHANGHAI_DATE.format(date)} ${time}`]
      .some(value => value.toLowerCase().includes(query))) groups[group].push({ item, label });
  }
  return (
    <div className={styles.history}>
      <div className={styles.historyHeader}>
        <Brand />
        <button type="button" ref={closeRef} className={styles.iconButton} aria-label="关闭会话历史" title="收起会话历史"
          disabled={busy === 'rename'} onClick={onClose}><PanelLeft aria-hidden /></button>
      </div>
      {onNew && <button type="button" className={styles.newChat} disabled={!!busy} onClick={onNew}><Plus aria-hidden />新建对话</button>}
      <div className={styles.historySearch}>
        <Search aria-hidden />
        <input ref={searchInput} type="search" aria-label="搜索历史会话" placeholder="搜索历史会话"
          value={search} onChange={event => { setSearch(event.target.value); setConfirm(null); }} />
      </div>
      {state === 'loading' && <p className={styles.muted} role="status">正在加载会话</p>}
      {busy === 'history' && <p className={styles.muted} role="status">正在处理会话…</p>}
      {busy === 'rename' && <p className={styles.muted} role="status">正在保存标题…</p>}
      {state === 'error' && <div role="alert"><p>会话列表暂时无法加载。</p><button type="button" disabled={!!busy} onClick={onRetry}>重新加载列表</button></div>}
      {state === 'ready' && groups.every(group => group.length === 0) &&
        <p className={styles.muted} role="status">{query ? '未找到匹配会话' : '暂无历史会话'}</p>}
      <div className={styles.historyList}>
        {groups.map((group, index) => group.length > 0 && <section key={HISTORY_GROUPS[index]}>
          <h2>{HISTORY_GROUPS[index]}</h2>
          <ul>
            {group.map(({ item, label }) => {
              const isCurrent = item.id === current;
              const isEditing = editing === item.id;
              return <li key={item.id} data-conversation-id={item.id}>
                <div className={styles.historyRow} hidden={isEditing} data-current={isCurrent || undefined} data-confirm={confirm === item.id || undefined}>
                  <button type="button" className={styles.openChat} title={label} aria-current={isCurrent ? 'true' : undefined}
                    disabled={!!busy || state === 'loading'} onClick={() => onOpen(item.id)}><span>{label}</span></button>
                  {onRename && onDelete && <div className={styles.historyActions}>
                    <button type="button" className={styles.iconButton} aria-label={`重命名 ${label} 的会话`} title="重命名"
                      disabled={!!busy || state === 'loading'} onClick={event => {
                        renameTrigger.current = event.currentTarget;
                        setConfirm(null);
                        setEditing(item.id);
                      }}><Pencil aria-hidden /></button>
                    <button type="button" className={styles.iconButton} aria-label={`删除 ${label} 的会话`} title="删除"
                      aria-expanded={confirm === item.id} disabled={!!busy || state === 'loading'} onClick={event => {
                        confirmTrigger.current = event.currentTarget;
                        setConfirm(confirm === item.id ? null : item.id);
                      }}><Trash2 aria-hidden /></button>
                  </div>}
                </div>
                {onRename && isEditing && <ConversationTitleEditor id={item.id} title={label} busy={!!busy}
                  onSave={title => onRename(item.id, title)} onClose={closeRename} />}
                {onDelete && confirm === item.id && <div className={styles.confirm}>
                  <p>删除后无法恢复。</p>
                  <div className={styles.actions}>
                    <button type="button" disabled={!!busy} onClick={() => {
                      setConfirm(null);
                      confirmTrigger.current?.focus();
                    }}>取消</button>
                    <button type="button" disabled={!!busy} onClick={() => { setConfirm(null); onDelete(item.id); }}>确认删除</button>
                  </div>
                </div>}
              </li>;
            })}
          </ul>
        </section>)}
      </div>
    </div>
  );
}

function ConversationTitleEditor({ id, title, busy, onSave, onClose }: {
  id: string; title: string; busy: boolean; onSave: (title: string) => Promise<boolean>; onClose: (restoreFocus: boolean) => void;
}) {
  const [draft, setDraft] = useState(title);
  const [error, setError] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const composing = useRef(false);
  const saving = useRef(false);
  const protection = useFormDraft({
    form: formDraft('aiQuestion', id, 'rename'), value: { title: draft }, dirty: draft !== title,
    onRecover: value => setDraft(value.title),
  });
  useLayoutEffect(() => {
    input.current?.focus();
    input.current?.select();
  }, []);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || saving.current || composing.current) return;
    const cleaned = cleanConversationTitle(draft);
    if (!cleaned) {
      setError('请输入 1–60 字的标题。');
      input.current?.focus();
      return;
    }
    saving.current = true;
    setError('');
    const form = event.currentTarget;
    try {
      const revision = await protection.prepare({ title: draft });
      if (await onSave(cleaned)) {
        await protection.complete(revision);
        if (input.current) onClose(form.contains(document.activeElement));
      }
    } catch (error) {
      if (input.current) setError(friendlyError(error));
    } finally {
      saving.current = false;
    }
  }

  return <div>
    <FormDraftPanel draft={protection} />
    <form className={styles.historyEditor} onSubmit={event => void save(event)}
      onBlur={event => { if (!protection.cloud.identity && !saving.current && !event.currentTarget.contains(event.relatedTarget)) onClose(false); }}
      onKeyDown={event => {
        if (composing.current || event.nativeEvent.isComposing || event.keyCode === 229) return;
        if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          if (!saving.current) onClose(true);
        }
      }}>
      <input ref={input} type="text" aria-label="会话标题" value={draft} readOnly={busy} aria-invalid={!!error}
        onChange={event => { setDraft(event.target.value); setError(''); }}
        onCompositionStart={() => { composing.current = true; }} onCompositionEnd={() => { composing.current = false; }} />
      <button type="submit" className={styles.iconButton} aria-label="保存标题" title="保存标题" disabled={busy}
        onPointerDown={event => event.preventDefault()}><Check aria-hidden /></button>
      <button type="button" className={styles.iconButton} aria-label="取消重命名" title="取消重命名" disabled={busy}
        onPointerDown={event => event.preventDefault()} onClick={() => onClose(true)}><X aria-hidden /></button>
    </form>
    {error && <p className={styles.renameError} role="alert">{error}</p>}
  </div>;
}

function ExampleCards<Value extends string>({ label, items, onSelect }: {
  label: string; items: { value: Value; label: string; text: string }[]; onSelect: (value: Value) => void;
}) {
  return <section className={styles.examples} aria-label={label}>
    <ul>{items.map(item => <li key={item.value}><button type="button" onClick={() => onSelect(item.value)}>
      <strong>{item.label}</strong>{' '}<span>{item.text}</span>
    </button></li>)}</ul>
  </section>;
}

function Transcript({ active, streaming, onAccessError, mapBuildingCount, onFollowUp, onAskFollowUp, unconfirmed, onDismissUnconfirmed, onRetryUnconfirmed }: {
  active: ActiveConversation; streaming: boolean; onAccessError: (error: unknown, workspaceAccess?: boolean) => boolean;
  mapBuildingCount?: number;
  onFollowUp?: (question: string) => void;
  onAskFollowUp?: (question: string) => void;
  unconfirmed?: UnconfirmedTurn | null;
  onDismissUnconfirmed?: () => void;
  onRetryUnconfirmed?: () => void;
}) {
  const { messages, status } = useChat({ chat: active.chat });
  const [revokedDocuments, setRevokedDocuments] = useState<ReadonlySet<string>>(() => new Set());
  const revokeDocument = (id: string) => setRevokedDocuments(current => new Set([...current, id]));
  const scroll = useRef<HTMLDivElement>(null);
  const pinned = useRef(true);
  useEffect(() => {
    const element = scroll.current;
    if (element && pinned.current) element.scrollTop = element.scrollHeight;
  }, [messages, streaming, unconfirmed]);

  const recent = messages.at(-1);
  const recentHasLiveText = streaming && recent?.role === 'assistant'
    && recent.parts.some(part => isTextUIPart(part) && part.text.trim().length > 0);
  const showUnconfirmed = !!unconfirmed && !recentHasLiveText;
  const suggestions = onFollowUp && !streaming && !unconfirmed && status === 'ready' ? followUps(recent, revokedDocuments, mapBuildingCount) : [];
  return <div className={styles.scroll} ref={scroll} onScroll={event => {
    const { scrollHeight, scrollTop, clientHeight } = event.currentTarget;
    pinned.current = scrollHeight - scrollTop - clientHeight < 70;
  }}>
    <div className={`${styles.reading} ${styles.transcript}`}>
      {messages.map((message, index) => <MessageContent key={message.id} message={message} conversationId={active.reference.id}
        suggestions={recent?.id === message.id && suggestions.length > 0 && <div className={styles.followUps} role="group" aria-label="下一步追问">
        {suggestions.map(question => <button key={question} type="button" onClick={() => onFollowUp?.(question)}>{question}</button>)}
      </div>}
        confirmed={active.isConfirmed(messages[index - 1]?.id)}
        streaming={streaming && recent?.id === message.id} onAccessError={onAccessError}
        revokedDocuments={revokedDocuments} revokeDocument={revokeDocument} onAskFollowUp={onAskFollowUp} />)}
      {showUnconfirmed && <section className={styles.unconfirmedTurn} aria-label="未保存的回答内容">
        <div className={styles.unconfirmedBar}>
          <span>{streaming
            ? '正在核实保存状态 · 已生成内容暂留在此，不会丢失'
            : unconfirmed.stopped ? '已停止生成 · 尚未收到保存确认，以下已生成内容暂留在当前页面' : '尚未收到保存确认 · 以下已生成内容暂留在当前页面'}</span>
          {!streaming && <div className={styles.actions}>
            {onRetryUnconfirmed && <button type="button" onClick={onRetryUnconfirmed}>核实并重试</button>}
            {onDismissUnconfirmed && <button type="button" onClick={onDismissUnconfirmed}>移除暂存内容</button>}
          </div>}
        </div>
        <MessageContent message={unconfirmed.assistant} conversationId={active.reference.id}
          confirmed={false} unconfirmed streaming={false} onAccessError={onAccessError}
          revokedDocuments={revokedDocuments} revokeDocument={revokeDocument} />
      </section>}
      {streaming && <div className={styles.progressWrap}>
        <progress aria-label="查数进度" />
        <p role="status">{recent ? toolProgress(recent) : '正在提交问题…'}</p>
      </div>}
    </div>
  </div>;
}
