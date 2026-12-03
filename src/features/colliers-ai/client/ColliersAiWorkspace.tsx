'use client';

import { useChat } from '@ai-sdk/react';
import { generateId } from 'ai';
import { ArrowLeft, ArrowUp, ChevronDown, PanelLeft, Plus, Square, Trash2 } from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useEffectEvent, useRef, useState, useSyncExternalStore, type FormEvent, type ReactNode, type RefObject } from 'react';
import { useAppSession } from '@/src/components/SessionProvider';
import { useImpersonation } from '@/src/contexts/ImpersonationContext';
import { getSessionIdFromAccessToken } from '@/src/utils/authSession';
import {
  ColliersAiClientError, createConversation, createConversationChat, deleteConversationById, errorCode,
  fetchAiStatus, fetchMapSelection, fetchConversationDetail, fetchConversations, friendlyError, retryMessageIdFromConflict,
} from './api';
import { WorkspaceState } from './ColliersAiErrorBoundary';
import { buildingIntentQuestions, type BuildingSelection } from '@/src/lib/intelligence/query/buildingNavigation';
import { clearDrafts, isNewDraftSlot, openWorkspaceDrafts, readQuestionHandoff, removeQuestionHandoff, writeDrafts,
  type DraftSlot, type Drafts, type HandoffIdentity } from './drafts';
import { MessageContent, toolProgress } from './MessageContent';
import { EMPTY_DRAFT, promptClassifications, STARTER_PROMPTS, STARTER_PROMPT_LABELS, type ConversationSummary } from './types';
import styles from './workspace.module.css';

type Access = 'loading' | 'login' | 'forbidden' | 'disabled' | 'available' | 'unavailable';
const TIME = new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const SHANGHAI_DATE = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' });
const HISTORY_GROUPS = ['今天', '昨天', '近 7 天', '更早'] as const;
const shanghaiDay = (date: Date) => Date.parse(SHANGHAI_DATE.format(date)) / 86_400_000;
const MAP_LABELS = { profile: '楼宇概况', compare: '楼宇对比', rent_trend: '租金趋势', peers: '同类楼宇' };
const WIDE = '(min-width: 60rem)';
const subscribeWide = (change: () => void) => {
  const query = window.matchMedia(WIDE);
  query.addEventListener('change', change);
  return () => query.removeEventListener('change', change);
};
const isWide = () => window.matchMedia(WIDE).matches;
const serverIsWide = () => false;

export function ColliersAiWorkspace() {
  const { status, session } = useAppSession();
  const { isImpersonating, isStopping, targetUserId } = useImpersonation();
  const loginId = session && (getSessionIdFromAccessToken(session.session.access_token) ?? session.sessionId);
  const draftScope = status === 'authenticated' && session && loginId
    ? JSON.stringify([session.session.user.id, session.user.id, loginId]) : null;
  const previous = useRef<string | null>(null);
  const scope = JSON.stringify([status, draftScope, session?.role, targetUserId]);
  useEffect(() => {
    if (status === 'loading') return;
    if (status === 'unauthenticated' || isImpersonating || previous.current && previous.current !== scope) clearDrafts();
    previous.current = scope;
  }, [scope, status, isImpersonating]);
  if (status === 'loading' || isStopping) return <WorkspaceState title="正在检查访问权限" loading />;
  if (isImpersonating) return <WorkspaceState title="当前处于身份模拟模式" description="退出模拟后，可使用自己的账号访问 Colliers AI。" />;
  const identity = status === 'authenticated' && session
    ? { actorId: session.session.user.id, effectiveId: session.user.id } : null;
  return <AccessGate key={scope} draftScope={draftScope} identity={identity} />;
}

function AccessGate({ draftScope, identity }: { draftScope: string | null; identity: HandoffIdentity | null }) {
  const [access, setAccess] = useState<Access>('loading');
  const [attempt, setAttempt] = useState(0);
  const [modelAvailable, setModelAvailable] = useState(false);
  const [checkingModel, setCheckingModel] = useState(false);
  const checkSession = useCallback((error: unknown, workspaceAccess = false) => {
    const code = errorCode(error);
    if (code === 'UNAUTHENTICATED') setAccess('login');
    else if (code === 'FEATURE_DISABLED') setAccess('disabled');
    else if (workspaceAccess && code === 'FORBIDDEN') setAccess('forbidden');
    else return false;
    if (code !== 'FEATURE_DISABLED') clearDrafts(draftScope ?? undefined);
    return true;
  }, [draftScope]);
  useEffect(() => {
    const controller = new AbortController();
    void fetchAiStatus(controller.signal).then(result => {
      if (controller.signal.aborted) return;
      setAccess(result.enabled ? 'available' : 'disabled');
      setModelAvailable(result.model.available);
    }).catch(error => {
      if (controller.signal.aborted) return;
      if (!checkSession(error, true)) setAccess(current => current === 'available' ? current : 'unavailable');
    }).finally(() => { if (!controller.signal.aborted) setCheckingModel(false); });
    return () => controller.abort();
  }, [attempt, checkSession]);
  useEffect(() => {
    if (access === 'login' || access === 'forbidden') clearDrafts(draftScope ?? undefined);
  }, [access, draftScope]);

  switch (access) {
    case 'loading': return <WorkspaceState title="正在检查访问权限" loading />;
    case 'login': return <WorkspaceState title="请登录后使用 Colliers AI" action={<Link href="/login">前往登录</Link>} />;
    case 'forbidden': return <WorkspaceState title="当前账号暂无访问权限" description="Colliers AI 需要单独授权。" />;
    case 'disabled': return <WorkspaceState homeQuery title="Colliers AI 尚未开放"
      description="可以继续使用旧版查询。同一次登录中保留内部草稿。"
      action={<button type="button" onClick={() => { setAccess('loading'); setAttempt(value => value + 1); }}>重新检查</button>} />;
    case 'unavailable': return <WorkspaceState title="暂时无法检查访问权限" action={<button onClick={() => {
      setAccess('loading');
      setAttempt(value => value + 1);
    }}>重新检查</button>} />;
    case 'available': return <Workspace onAccessError={checkSession} draftScope={draftScope} identity={identity} modelAvailable={modelAvailable}
      checkingModel={checkingModel} onCheckModel={() => { setCheckingModel(true); setAttempt(value => value + 1); }} />;
  }
}

type ActiveConversation = ReturnType<typeof createConversationChat> & { reference: ConversationSummary };
type Notice = { message: string; stopped?: boolean };

function Workspace({ onAccessError, draftScope, identity, modelAvailable, checkingModel, onCheckModel }: {
  onAccessError: (error: unknown, workspaceAccess?: boolean) => boolean; draftScope: string | null; modelAvailable: boolean;
  identity: HandoffIdentity | null; checkingModel: boolean; onCheckModel: () => void;
}) {
  const wide = useSyncExternalStore(subscribeWide, isWide, serverIsWide);
  const [sidebar, setSidebar] = useState(true);
  const [drawer, setDrawer] = useState(false);
  const [items, setItems] = useState<ConversationSummary[]>([]);
  const [listState, setListState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [listAttempt, setListAttempt] = useState(0);
  const [active, setActive] = useState<ActiveConversation | null>(null);
  const [entry] = useState(() => {
    const { search } = window.location;
    const initialDrafts = openWorkspaceDrafts(draftScope, search);
    const params = new URLSearchParams(search);
    const handoffId = params.get('handoff');
    const text = params.get('new') === '1' ? readQuestionHandoff(handoffId, identity) : null;
    if (text) {
      initialDrafts.slots.new = { text, classification: 'internal' };
      initialDrafts.selected = 'new';
    }
    return { initialDrafts, handoffId, autoSubmit: !!text };
  });
  const [drafts, setDrafts] = useState(entry.initialDrafts);
  const pendingAutoSubmit = useRef(entry.autoSubmit);
  const savedDrafts = useRef(drafts);
  const restoreSlot = useRef(drafts.selected);
  const restoreOperation = useRef<AbortController | null>(null);
  const excludedDrafts = useRef(new Set<string>());
  const [unavailableHistory, setUnavailableHistory] = useState<ReadonlySet<string>>(() => new Set());
  const [busy, setBusy] = useState<'chat' | 'history' | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const operation = useRef<AbortController | null>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const historyButton = useRef<HTMLButtonElement>(null);
  const sidebarButton = useRef<HTMLButtonElement>(null);
  const focusHistory = useRef(false);
  const drawerElement = useRef<HTMLDialogElement>(null);
  const composing = useRef(false);
  const draftKey = active?.reference.id ?? (drafts.selected && isNewDraftSlot(drafts.selected) ? drafts.selected : 'new');
  const draft: DraftSlot = drafts.slots[draftKey] ?? EMPTY_DRAFT;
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
    if (entry.handoffId !== null) removeQuestionHandoff(entry.handoffId);
    if (url.searchParams.get('new') !== '1' && !url.searchParams.has('handoff')) return;
    for (const key of ['new', 'handoff', 'aiIntent', 'aiBuilding']) url.searchParams.delete(key);
    window.history.replaceState(null, '', url);
  }, [draftScope, entry.handoffId]);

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
      if (id && !isNewDraftSlot(id) && conversations.some(item => item.id === id)) {
        const restoring = new AbortController();
        restoreOperation.current = restoring;
        try {
          const restored = await fetchConversationDetail(id, restoring.signal);
          if (restoring.signal.aborted || restoreSlot.current !== id) return;
          setActive({ reference: restored.conversation, ...createConversationChat(id, restored.messages) });
          updateTitle(id, restored.conversation.title);
        } catch (error) {
          if (restoring.signal.aborted || restoreSlot.current !== id || onAccessError(error)) return;
          markUnreadable(id, error);
          setNotice({ message: `${friendlyError(error)} 原草稿仍保留。` });
        } finally {
          if (restoreOperation.current === restoring) restoreOperation.current = null;
        }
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
  }, [draftScope, listAttempt, markUnreadable, onAccessError, updateTitle]);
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
    pendingAutoSubmit.current = false;
    saveDrafts({ ...savedDrafts.current, selected });
  }

  function updateDraft(key: string, value: DraftSlot, moveFrom?: string) {
    pendingAutoSubmit.current = false;
    const slots = { ...savedDrafts.current.slots };
    if (moveFrom) delete slots[moveFrom];
    if (value.text || value.buildingSelection || value.classification !== 'internal') slots[key] = value;
    else delete slots[key];
    saveDrafts({ slots, selected: key });
  }

  function forgetConversation(id: string) {
    excludedDrafts.current.add(id);
    writeDrafts(draftScope, savedDrafts.current, excludedDrafts.current);
    setItems(current => current.filter(item => item.id !== id));
    setActive(current => current?.reference.id === id ? null : current);
  }

  function closeDrawer() {
    drawerElement.current?.close();
    setDrawer(false);
    historyButton.current?.focus();
  }

  function startNew() {
    restoreSlot.current = undefined;
    if (restoreOperation.current) {
      restoreOperation.current.abort();
      restoreOperation.current = null;
      setListState('ready');
    }
    setActive(null);
    selectDraft('new');
    setNotice(null);
    if (!wide) closeDrawer();
  }

  function begin(kind: 'chat' | 'history') {
    if (operation.current || listState === 'loading') return null;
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
          setActive({ reference: restored.conversation, ...createConversationChat(id, restored.messages) });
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

  async function submit() {
    const text = draft.text.trim();
    if (!text || !modelAvailable || checkingModel || composing.current) return;
    const controller = begin('chat');
    if (!controller) return;
    pendingAutoSubmit.current = false;
    const { signal } = controller;
    let thread = active;
    let pending = draft.pending;
    async function reconcile(target: ActiveConversation, messageId: string) {
      const id = target.reference.id;
      const restored = await fetchConversationDetail(id, signal).catch(error => {
        if (!signal.aborted) markUnreadable(id, error);
        throw error;
      });
      signal.throwIfAborted();
      markReadable(id);
      const stored = restored.messages.some(message => message.role === 'user' && message.id === messageId);
      if (stored && !restored.confirmedMessageIds?.includes(messageId)) {
        throw new ColliersAiClientError('本轮提交尚未确认。', 409, 'CONFLICT');
      }
      target.restore(restored.messages);
      updateTitle(id, restored.conversation.title);
      return stored;
    }
    async function sendTurn(target: ActiveConversation, questionId: string) {
      signal.throwIfAborted();
      pending = { id: questionId };
      updateDraft(target.reference.id, { ...draft, pending });
      const confirmation = await target.send({ id: questionId, role: 'user', parts: [{ type: 'text', text }] }, draft.classification, draft.buildingSelection);
      if (!confirmation) {
        signal.throwIfAborted();
        throw target.chat.error ?? new TypeError('Network stream ended before persistence receipt');
      }
      if (operation.current === controller) updateTitle(target.reference.id, confirmation.title);
    }
    async function sendOrRecover(target: ActiveConversation, questionId: string) {
      try { await sendTurn(target, questionId); }
      catch (error) {
        if (errorCode(error) !== 'CONFLICT' || retryMessageIdFromConflict(error) || !await reconcile(target, questionId)) throw error;
      }
    }
    try {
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
          updateDraft(thread.reference.id, { classification: draft.classification, text: '', buildingSelection: selection });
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
        if (operation.current === controller) updateDraft(id, { classification: draft.classification, text: '', buildingSelection: selection });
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
        setNotice({ message: code === 'CONFLICT' && pending
          ? '本轮提交尚未确认，可重试核实原请求。' : friendlyError(error), stopped: code === 'ABORTED' });
      }
    } finally {
      end(controller);
    }
  }

  const submitHandoff = useEffectEvent(() => {
    if (!pendingAutoSubmit.current || checkingModel) return;
    if (!modelAvailable) {
      pendingAutoSubmit.current = false;
      return;
    }
    if (listState === 'ready' && !busy && !operation.current && draftKey === 'new' && !composing.current) {
      pendingAutoSubmit.current = false;
      void submit();
    }
  });
  useEffect(() => { submitHandoff(); }, [listState, modelAvailable, checkingModel, busy]);

  const showHistory = wide ? sidebar : drawer;
  const empty = busy !== 'chat' && !active?.chat.messages.length;
  function toggleSidebar() {
    focusHistory.current = true;
    setSidebar(value => !value);
  }
  const history = <ConversationList items={items} current={active?.reference.id} state={listState} busy={busy}
    onNew={startNew} onOpen={id => void changeHistory(id)} onDelete={id => void changeHistory(id, true)}
    onRetry={() => { setListState('loading'); setListAttempt(value => value + 1); }}
    closeRef={wide ? sidebarButton : undefined} onClose={wide ? toggleSidebar : closeDrawer} />;
  const orphanDrafts = Object.entries(drafts.slots).filter(([key, value]) => !isNewDraftSlot(key) && value.text
    && (unavailableHistory.has(key) || key !== active?.reference.id && !items.some(item => item.id === key)));
  const onExample = (text: string) => {
    updateDraft(draftKey, { ...draft, text, pending: text.trim() === draft.text.trim() ? draft.pending : undefined });
    setNotice(null);
    input.current?.focus();
  };
  const canSend = (!selection || !!selectedNames) && !!draft.text.trim() && !busy && listState !== 'loading' && modelAvailable && !checkingModel;

  function changeMapIntent(intent: BuildingSelection['intent']) {
    if (!selection) return;
    updateDraft(draftKey, { classification: draft.classification, text: buildingIntentQuestions[intent],
      buildingSelection: { ids: selection.ids, intent } });
    input.current?.focus();
  }

  function submitForm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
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
            {(wide || empty || !active?.reference.title) && <Brand />}
          </div>}
          {!empty && active?.reference.title && <h1 className={styles.threadTitle} title={active.reference.title}>{active.reference.title}</h1>}
          <Link href="/" className={`${styles.control} ${styles.backLink}`}><ArrowLeft aria-hidden />返回主页</Link>
        </header>
        <div className={styles.thread} data-empty-start={empty || undefined}>
          {!empty && (active
            ? <Transcript key={active.reference.id} active={active} busy={busy === 'chat'} onAccessError={onAccessError} />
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
                <span>当前模型服务暂不可用。</span>
                <button type="button" disabled={checkingModel} onClick={onCheckModel}>{checkingModel ? '正在检查…' : '重新检查'}</button>
              </div>}
              {draft.pending && !notice && !busy && <p className={styles.muted} role="status">上一轮等待确认，可重试核实。</p>}
              {listState !== 'loading' && orphanDrafts.length > 0 && <details className={styles.orphanDrafts}>
                <summary>无法打开的会话草稿（{orphanDrafts.length}）</summary>
                <div className={styles.orphanDraftList}>
                  {orphanDrafts.map(([key, value]) => <textarea key={key} aria-label="原会话草稿" value={value.text} readOnly rows={2} />)}
                </div>
              </details>}
              {!empty && selection && <p className={styles.scopeSummary} role="status">地图选区 · {selectedNames?.join('、') ?? '正在核对所选楼宇…'}</p>}
              <form className={styles.composer} onSubmit={submitForm} aria-label="提问">
                <textarea ref={input} rows={2} aria-label="输入问题" placeholder="输入查询问题" maxLength={8000}
                  readOnly={busy === 'chat'} value={draft.text} onChange={event => {
                    const text = event.target.value;
                    updateDraft(draftKey, { ...draft, text,
                      pending: text.trim() === draft.text.trim() ? draft.pending : undefined });
                    setNotice(null);
                  }} onCompositionStart={() => { composing.current = true; pendingAutoSubmit.current = false; }} onCompositionEnd={() => { composing.current = false; }}
                  onKeyDown={event => {
                    if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing || composing.current || event.keyCode === 229) return;
                    event.preventDefault();
                    if (canSend) void submit();
                  }} />
                <div className={styles.composerActions}>
                  {draft.buildingSelection && <button type="button" disabled={!!busy} onClick={() => { updateDraft(draftKey, { classification: draft.classification, text: draft.text === buildingIntentQuestions[draft.buildingSelection!.intent] ? '' : draft.text }); input.current?.focus(); }}>移除选区</button>}
                  <div className={styles.classification} data-level={draft.classification}>
                    <select aria-label="提问数据分级" title="提问数据分级" value={draft.classification} disabled={busy === 'chat'} onChange={event => {
                      const selected = promptClassifications.find(item => item.value === event.target.value);
                      if (selected && draft.classification !== selected.value) {
                        updateDraft(draftKey, { ...draft, classification: selected.value, pending: undefined });
                        setNotice(null);
                      }
                    }}>
                      {promptClassifications.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}
                    </select>
                    <ChevronDown aria-hidden />
                  </div>
                  {busy === 'chat' ? <button key="stop" type="button" className={styles.primary} aria-label="停止" title="停止生成" onClick={() => operation.current?.abort()}><Square aria-hidden /></button>
                    : <button key="submit" type="submit" className={styles.primary} disabled={!canSend} aria-label={draft.pending ? '重试' : '发送'} title={draft.pending ? '重试' : '发送'}><ArrowUp aria-hidden /></button>}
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

function ConversationList({ items, current, state, busy, onNew, onOpen, onDelete, onRetry, onClose, closeRef }: {
  items: ConversationSummary[]; current?: string; state: 'loading' | 'ready' | 'error'; busy: 'chat' | 'history' | null;
  onNew: () => void; onOpen: (id: string) => void; onDelete: (id: string) => void; onRetry: () => void; onClose: () => void;
  closeRef?: RefObject<HTMLButtonElement | null>;
}) {
  const [confirm, setConfirm] = useState<string | null>(null);
  const confirmTrigger = useRef<HTMLButtonElement | null>(null);
  const today = shanghaiDay(new Date());
  const groups = HISTORY_GROUPS.map((): ConversationSummary[] => []);
  for (const item of items) {
    const age = today - shanghaiDay(new Date(item.createdAt));
    groups[age <= 0 ? 0 : age === 1 ? 1 : age < 7 ? 2 : 3].push(item);
  }
  return (
    <div className={styles.history}>
      <div className={styles.historyHeader}>
        <Brand />
        <button type="button" ref={closeRef} className={styles.iconButton} aria-label="关闭会话历史" title="收起会话历史" onClick={onClose}><PanelLeft aria-hidden /></button>
      </div>
      <button type="button" className={styles.newChat} disabled={!!busy} onClick={onNew}><Plus aria-hidden />新建对话</button>
      {state === 'loading' && <p className={styles.muted} role="status">正在加载会话</p>}
      {busy === 'history' && <p className={styles.muted} role="status">正在处理会话…</p>}
      {state === 'error' && <div role="alert"><p>会话列表暂时无法加载。</p><button type="button" disabled={!!busy} onClick={onRetry}>重新加载列表</button></div>}
      {state === 'ready' && items.length === 0 && <p className={styles.muted}>暂无历史会话</p>}
      <div className={styles.historyList}>
        {groups.map((group, index) => group.length > 0 && <section key={HISTORY_GROUPS[index]}>
          <h2>{HISTORY_GROUPS[index]}</h2>
          <ul>
            {group.map(item => {
              const label = item.title || `${TIME.format(new Date(item.createdAt))} 新对话`;
              return <li key={item.id} data-conversation-id={item.id}>
                <div className={styles.historyRow} data-confirm={confirm === item.id || undefined}>
                  <button type="button" title={label} aria-current={item.id === current ? 'true' : undefined}
                    disabled={!!busy || state === 'loading'} onClick={() => onOpen(item.id)}><span>{label}</span></button>
                  <button type="button" className={`${styles.iconButton} ${styles.deleteChat}`} aria-label={`删除 ${label} 的会话`}
                    aria-expanded={confirm === item.id} disabled={!!busy} onClick={event => {
                      confirmTrigger.current = event.currentTarget;
                      setConfirm(confirm === item.id ? null : item.id);
                    }}><Trash2 aria-hidden /></button>
                </div>
                {confirm === item.id && <div className={styles.confirm}>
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

function ExampleCards<Value extends string>({ label, items, onSelect }: {
  label: string; items: { value: Value; label: string; text: string }[]; onSelect: (value: Value) => void;
}) {
  return <section className={styles.examples} aria-label={label}>
    <ul>{items.map(item => <li key={item.value}><button type="button" onClick={() => onSelect(item.value)}>
      <strong>{item.label}</strong>{' '}<span>{item.text}</span>
    </button></li>)}</ul>
  </section>;
}

function Transcript({ active, busy, onAccessError }: {
  active: ActiveConversation; busy: boolean; onAccessError: (error: unknown, workspaceAccess?: boolean) => boolean;
}) {
  const { messages } = useChat({ chat: active.chat });
  const [revokedDocuments, setRevokedDocuments] = useState<ReadonlySet<string>>(() => new Set());
  const revokeDocument = (id: string) => setRevokedDocuments(current => new Set([...current, id]));
  const scroll = useRef<HTMLDivElement>(null);
  const pinned = useRef(true);
  useEffect(() => {
    const element = scroll.current;
    if (element && pinned.current) element.scrollTop = element.scrollHeight;
  }, [messages, busy]);

  const recent = messages.at(-1);
  return <div className={styles.scroll} ref={scroll} onScroll={event => {
    const { scrollHeight, scrollTop, clientHeight } = event.currentTarget;
    pinned.current = scrollHeight - scrollTop - clientHeight < 70;
  }}>
    <div className={`${styles.reading} ${styles.transcript}`}>
      {messages.map(message => <MessageContent key={message.id} message={message} conversationId={active.reference.id}
        streaming={busy && recent?.id === message.id} onAccessError={onAccessError}
        revokedDocuments={revokedDocuments} revokeDocument={revokeDocument} />)}
      {busy && <p className={styles.muted} role="status">{recent ? toolProgress(recent) : '正在提交问题…'}</p>}
    </div>
  </div>;
}
