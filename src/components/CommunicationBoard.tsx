'use client';

import { useDraftEntry } from '@/src/hooks/useDraftTarget';
import { formDraft } from '@/src/lib/drafts/registry';
import { useFormDraft } from '@/src/hooks/useFormDraft';
import { FormDraftPanel } from '@/src/components/drafts/FormDraftPanel';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Maximize2, Minimize2, Reply } from 'lucide-react';
import { supabase } from '@/src/services/supabaseClient';
import { CommunicationComposer } from '@/src/components/CommunicationComposer';
import {
  getImpersonationSessionId, isImpersonationReadOnly, withImpersonationHeaders,
} from '@/src/services/impersonationHeaders';
import { useImpersonation } from '@/src/contexts/ImpersonationContext';
import { normalizeMarketSegments, segmentText, type MarketSegment } from '@/src/lib/communication/segments';
import { MaskedText } from '@/src/components/demo';

type Message = {
  id: number;
  user_email: string;
  user_name: string;
  content: string;
  created_at: string;
  rich_segments?: unknown;
  reply_to_id?: number | null;
  mention_everyone?: boolean;
};

interface CommunicationBoardProps {
  headerExtra?: React.ReactNode;
  messageId?: number;
  userEmail: string;
  userName: string;
}

const MAX_MESSAGES = 50;
const BEIJING_TIME_ZONE = 'Asia/Shanghai';
const HISTORY_STATE_KEY = '__colliersCommunicationFullscreen';

function formatMessageTime(value: string) {
  const date = new Date(value);
  const now = new Date();
  const dayFormatter = new Intl.DateTimeFormat('zh-CN', {
    timeZone: BEIJING_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  const yearFormatter = new Intl.DateTimeFormat('zh-CN', {
    timeZone: BEIJING_TIME_ZONE,
    year: 'numeric',
  });
  const isToday = dayFormatter.format(date) === dayFormatter.format(now);
  const isCurrentYear = yearFormatter.format(date) === yearFormatter.format(now);

  return isToday
    ? date.toLocaleTimeString('zh-CN', {
        timeZone: BEIJING_TIME_ZONE,
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      })
    : date.toLocaleString('zh-CN', {
        timeZone: BEIJING_TIME_ZONE,
        ...(isCurrentYear ? {} : { year: 'numeric' as const }),
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      });
}

type Parent = Pick<Message, 'id' | 'user_name' | 'content'>;
// The selected row can leave the live window while the reply is being written.
// Keep only its visible excerpt here. Drafts and sends still use just the ID.
function replyPreview({ id, user_name, content }: Parent): Parent {
  return { id, user_name, content: content.slice(0, 60) };
}

type BoardSnapshot = {
  messages: Message[];
  parents: Parent[];
  linkedMessage: Message | null;
  unreadMentions: number;
};

function mergeMessages(current: Message[], incoming: Message[]) {
  const rows = new Map(current.map(item => [item.id, item]));
  for (const message of incoming) rows.set(message.id, message);
  return Array.from(rows.values())
    .sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at) || a.id - b.id)
    .slice(-MAX_MESSAGES);
}

async function previewBoard(simulation: string | null, id?: number): Promise<BoardSnapshot> {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session?.access_token || !simulation || getImpersonationSessionId() !== simulation) {
    throw new Error('请先确认模拟身份');
  }
  const response = await fetch('/api/communication?view=board' + (id ? '&message=' + id : ''), {
    method: 'GET', cache: 'no-store',
    headers: withImpersonationHeaders({ Authorization: 'Bearer ' + session.access_token }),
  });
  if (!response.ok) throw new Error('市场交流暂时无法加载');
  const data = await response.json();
  if (!Array.isArray(data?.messages) || !Array.isArray(data.parents) || !Number.isSafeInteger(data.unreadMentions)
    || data.unreadMentions < 0 || simulation !== getImpersonationSessionId()) throw new Error('无法确认市场交流数据');
  return data;
}

export function CommunicationBoard(props: CommunicationBoardProps) {
  const { isImpersonating, isReadOnly, targetUserId } = useImpersonation();
  const readOnly = isImpersonating || isReadOnly || isImpersonationReadOnly();
  const simulation = getImpersonationSessionId();
  const scope = JSON.stringify([props.userEmail, targetUserId, simulation, readOnly]);
  return <ScopedBoard {...props} key={scope} readOnly={readOnly} simulation={simulation} />;
}

function ScopedBoard({ headerExtra, userEmail, userName, messageId, readOnly, simulation }:
  CommunicationBoardProps & { readOnly: boolean; simulation: string | null }) {
  const [messages, setMessages] = useState<Message[]>([]);
  const [parents, setParents] = useState<Parent[]>([]);
  const [linkedMessage, setLinkedMessage] = useState<Message | null>(null);
  const [targetId, setTargetId] = useState<number | null>(null);
  const [replyTarget, setReplyTarget] = useState<Parent | null>(null);
  const replyToId = replyTarget?.id ?? null;
  const [unreadMentions, setUnreadMentions] = useState<number>(0);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const [fullscreen, setFullscreen] = useState(false);
  const [hasNewMessages, setHasNewMessages] = useState(false);

  const dialogRef = useRef<HTMLDivElement>(null);
  const toggleButtonRef = useRef<HTMLButtonElement>(null);
  const messagesViewportRef = useRef<HTMLDivElement>(null);
  const draftSegmentsRef = useRef<MarketSegment[]>([]);
  const [editing, setEditing] = useState(false);
  const [segments, setSegments] = useState<MarketSegment[]>([]);
  const [restored, setRestored] = useState(0);
  // Keep one editor for the compact and full-screen views. Only the selected
  // reply ID is saved, never someone else's message or the member directory.
  useDraftEntry('communication', target => {
    if (readOnly || loading || target.parts[0] !== 'market') return false;
    setFullscreen(true);
    setEditing(true);
    return true;
  });
  const draft = useFormDraft({
    form: formDraft('communication', 'market'), enabled: editing && !readOnly,
    value: { segments, replyToId }, dirty: !!segments.length || replyToId !== null,
    onRecover: value => {
      const recovered = value.segments.length ? normalizeMarketSegments(value.segments, true) : [];
      if (!recovered) throw new Error('消息格式已变化，请从草稿历史核对原文。');
      draftSegmentsRef.current = recovered;
      setSegments(recovered); setRestored(n => n + 1);
      const target = messages.find(message => message.id === value.replyToId);
      setReplyTarget(target ? replyPreview(target) : null);
      setSendError(value.replyToId != null && !target ? '原消息已不在当前列表，请重新选择回复对象。'
        : recovered.length > 100 || segmentText(recovered).length > 2000 ? '已恢复完整内容，请精简后再发送。' : null);
    },
  });
  const fullscreenRef = useRef(false);
  const historyEntryRef = useRef(false);
  const wasFullscreenRef = useRef(false);
  const isNearBottomRef = useRef(true);
  const sendingRef = useRef(false);
  const mountedRef = useRef(true);
  const loadRequestIdRef = useRef(0);
  const previewTargetRef = useRef<number | null>(null);
  const animationFramesRef = useRef<Set<number>>(new Set());

  const scheduleFrame = useCallback((callback: () => void) => {
    const frameId = requestAnimationFrame(() => {
      animationFramesRef.current.delete(frameId);
      if (mountedRef.current) callback();
    });
    animationFramesRef.current.add(frameId);
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    const frames = animationFramesRef.current;
    return () => {
      mountedRef.current = false;
      loadRequestIdRef.current += 1;
      frames.forEach((frameId) => cancelAnimationFrame(frameId));
      frames.clear();
    };
  }, []);

  const scrollToBottom = useCallback((behavior: ScrollBehavior = 'smooth') => {
    // Keep initial/realtime updates inside the board; scrollIntoView also scrolls the homepage.
    const viewport = messagesViewportRef.current;
    viewport?.scrollTo?.({ top: viewport.scrollHeight, behavior });
    isNearBottomRef.current = true;
    setHasNewMessages(false);
  }, []);

  const loadMessages = useCallback(async (silent = false) => {
    const requestId = ++loadRequestIdRef.current;
    const current = () => mountedRef.current && requestId === loadRequestIdRef.current;
    if (!silent) setLoading(true);
    try {
      if (readOnly) {
        const target = previewTargetRef.current;
        const snapshot = await previewBoard(simulation, target ?? undefined);
        if (!current() || target !== previewTargetRef.current) return;
        setMessages(snapshot.messages);
        setParents(snapshot.parents);
        setLinkedMessage(snapshot.linkedMessage);
        setUnreadMentions(snapshot.unreadMentions);
      } else {
        const { data, error } = await supabase
          .from('messages')
          .select('*')
          .order('created_at', { ascending: false })
          .limit(MAX_MESSAGES);
        if (!current()) return;
        if (error) throw error;
        // A late initial response cannot displace a send or realtime insert.
        setMessages(previous => mergeMessages(previous, data ?? []));
      }
      setLoadError(false);
      if (!silent) scheduleFrame(() => scrollToBottom('auto'));
    } catch {
      if (current()) setLoadError(true);
    } finally {
      if (current()) setLoading(false);
    }
  }, [readOnly, scheduleFrame, scrollToBottom, simulation]);

  const refreshMentions = useCallback(async () => {
    if (readOnly || isImpersonationReadOnly()) return;
    const { data, error, count } = await supabase
      .from('message_notifications')
      .select('message_id', { count: 'exact', head: true })
      .is('read_at', null)
      .order('created_at', { ascending: false })
      .limit(100);
    if (!error && mountedRef.current) setUnreadMentions(count ?? (data ?? []).length);
  }, [readOnly]);

  // Only fetch missing direct parents, never the whole history. The simulation
  // RPC has already applied the target's visibility to each quoted message.
  useEffect(() => {
    if (readOnly || isImpersonationReadOnly()) return;
    const rows = linkedMessage ? [linkedMessage, ...messages] : messages;
    const ids = [...new Set(rows.flatMap(row => row.reply_to_id && !rows.some(item => item.id === row.reply_to_id)
      ? [row.reply_to_id] : []))];
    if (!ids.length) return;
    let cancelled = false;
    async function loadParents() {
      try {
        const { data, error } = await supabase.from('messages').select('id,user_name,content').in('id', ids);
        if (!cancelled && !error && data) setParents(data);
      } catch {
        // A missing or forbidden quote must not hide the reply or trigger another send.
      }
    }
    void loadParents();
    return () => { cancelled = true; };
  }, [linkedMessage, messages, readOnly]);

  useEffect(() => {
    let active = true;
    queueMicrotask(() => { if (active) void loadMessages(); });
    if (readOnly) {
      // The operator's realtime socket does not represent the employee.
      const refreshPreview = () => { if (!document.hidden) void loadMessages(true); };
      window.addEventListener('focus', refreshPreview);
      const timer = window.setInterval(refreshPreview, 60_000);
      return () => {
        active = false;
        window.removeEventListener('focus', refreshPreview);
        window.clearInterval(timer);
      };
    }
    void refreshMentions();
    const refresh = () => { void refreshMentions(); };
    window.addEventListener('colliers:inbox-read', refresh);

    const channel = supabase
      .channel('public:messages')
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'messages' }, (payload) => {
        if (!mountedRef.current) return;

        setLoadError(false);
        const incomingMessage = payload.new as Message & { is_hidden?: boolean };
        if (incomingMessage.is_hidden || isImpersonationReadOnly()) return;
        setMessages(previous => mergeMessages(previous, [incomingMessage]));

        void refreshMentions();
        window.dispatchEvent(new Event('colliers:mentions-changed'));
        scheduleFrame(() => {
          if (!fullscreenRef.current || isNearBottomRef.current) {
            scrollToBottom(fullscreenRef.current ? 'smooth' : 'auto');
          } else {
            setHasNewMessages(true);
          }
        });
      })
      .subscribe();

    return () => {
      active = false;
      window.removeEventListener('colliers:inbox-read', refresh);
      void supabase.removeChannel(channel);
    };
  }, [loadMessages, readOnly, refreshMentions, scheduleFrame, scrollToBottom]);

  useEffect(() => {
    const handlePopState = (event: PopStateEvent) => {
      const shouldBeFullscreen = Boolean(event.state?.[HISTORY_STATE_KEY]);
      historyEntryRef.current = shouldBeFullscreen;
      fullscreenRef.current = shouldBeFullscreen;
      setFullscreen(shouldBeFullscreen);
      if (!shouldBeFullscreen) {
        previewTargetRef.current = null;
        setTargetId(null);
        setLinkedMessage(null);
      }
    };

    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  const openFullscreen = useCallback(() => {
    if (fullscreenRef.current) return;

    fullscreenRef.current = true;
    const currentState = window.history.state && typeof window.history.state === 'object'
      ? window.history.state
      : {};
    window.history.pushState({ ...currentState, [HISTORY_STATE_KEY]: true }, '');
    historyEntryRef.current = true;
    setFullscreen(true);
  }, []);

  const closeFullscreen = useCallback(() => {
    fullscreenRef.current = false;
    setFullscreen(false);
    previewTargetRef.current = null;
    setTargetId(null);
    setLinkedMessage(null);
    setHasNewMessages(false);

    if (historyEntryRef.current) {
      historyEntryRef.current = false;
      window.history.back();
    }
  }, []);

  useEffect(() => {
    if (!fullscreen) {
      if (wasFullscreenRef.current) {
        wasFullscreenRef.current = false;
        scheduleFrame(() => toggleButtonRef.current?.focus());
      }
      return;
    }

    wasFullscreenRef.current = true;
    const previousBodyOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    scheduleFrame(() => {
      scrollToBottom('auto');
      if (!dialogRef.current?.contains(document.activeElement)) toggleButtonRef.current?.focus();
    });

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.isComposing || event.keyCode === 229) return;
      if (event.key === 'Escape' && !event.defaultPrevented) {
        event.preventDefault();
        closeFullscreen();
        return;
      }

      if (event.key !== 'Tab' || !dialogRef.current) return;

      const focusable = Array.from(
        dialogRef.current.querySelectorAll<HTMLElement>(
          'button:not([disabled]), [contenteditable="true"], input:not([disabled]), [href], [tabindex]:not([tabindex="-1"])',
        ),
      ).filter((element) => !element.hasAttribute('aria-hidden'));

      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];

      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.body.style.overflow = previousBodyOverflow;
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [closeFullscreen, fullscreen, scheduleFrame, scrollToBottom]);

  const handleViewportScroll = () => {
    const viewport = messagesViewportRef.current;
    if (!viewport) return;

    const distanceFromBottom = viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight;
    const nearBottom = distanceFromBottom < 72;
    isNearBottomRef.current = nearBottom;
    if (nearBottom) setHasNewMessages(false);
  };

  const handleSendMessage = async (segments: MarketSegment[]): Promise<boolean> => {
    const msgContent = segmentText(segments);
    if (readOnly || isImpersonationReadOnly() || !msgContent.trim() || sendingRef.current || draft.offered || draft.busy) return false;
    sendingRef.current = true;
    setSending(true);
    setSendError(null);

    try {
      const revision = await draft.prepare({ segments, replyToId });
      const { data: { session } } = await supabase.auth.getSession();
      if (!session?.access_token) throw new Error('登录状态已失效，请重新登录');
      if (!mountedRef.current || isImpersonationReadOnly()) return false;
      const result = await fetch('/api/communication', {
        method: 'POST',
        headers: withImpersonationHeaders({
          Authorization: `Bearer ${session.access_token}`,
          'Content-Type': 'application/json',
        }),
        cache: 'no-store',
        body: JSON.stringify({ segments, replyToId }),
      });
      if (!result.ok) {
        const body = await result.json().catch(() => ({}));
        throw new Error(typeof body.error === 'string' ? body.error : '发送失败');
      }
      const committed = await result.json().catch(() => null);
      await draft.complete(revision);
      if (mountedRef.current) {
        draftSegmentsRef.current = []; setSegments([]); setEditing(false);
        if (Number.isSafeInteger(committed?.id) && committed.id > 0) {
          const confirmed: Message = committed.message?.id === committed.id ? committed.message : {
            id: committed.id, user_email: userEmail, user_name: userName, created_at: new Date().toISOString(),
            content: msgContent, rich_segments: segments, reply_to_id: replyToId,
          };
          setMessages(previous => !committed.message && previous.some(row => row.id === confirmed.id)
            ? previous : mergeMessages(previous, [confirmed]));
          scheduleFrame(() => scrollToBottom());
        } else {
          void loadMessages(true);
        }
        setReplyTarget(null);
        void refreshMentions();
      }
      return true;
    } catch (error) {
      console.error('发送留言失败:', error);
      if (mountedRef.current) {
        setSendError(error instanceof Error && error.message !== '发送失败'
          ? `${error.message}，内容已保留。` : '发送失败，内容已保留，请重试。');
      }
      return false;
    } finally {
      sendingRef.current = false;
      if (mountedRef.current) setSending(false);
    }
  };

  const markVisibleMentionsRead = useCallback(async () => {
    if (readOnly || isImpersonationReadOnly()) return;
    const ids = messages.map(message => message.id);
    if (!ids.length) return;
    const { error } = await supabase
      .from('message_notifications')
      .update({ read_at: new Date().toISOString() })
      .is('read_at', null)
      .in('message_id', ids);
    if (!error) {
      void refreshMentions();
      window.dispatchEvent(new Event('colliers:mentions-changed'));
    }
  }, [messages, readOnly, refreshMentions]);

  useEffect(() => {
    if (!readOnly && fullscreen && !targetId && unreadMentions > 0) void markVisibleMentionsRead();
  }, [fullscreen, markVisibleMentionsRead, readOnly, targetId, unreadMentions]);

  // Consume the target only once. Closing and re-opening the same reminder must work.
  useEffect(() => {
    if (!messageId || loading || loadError || !new URLSearchParams(window.location.search).has('message')) return;
    let cancelled = false;
    async function reveal(id: number) {
      const recent = messages.some(item => item.id === id);
      let older: Message | null = null;
      if (!recent && readOnly) {
        const snapshot = await previewBoard(simulation, id);
        if (cancelled) return;
        older = snapshot.linkedMessage ?? snapshot.messages.find(item => item.id === id) ?? null;
        setParents(snapshot.parents);
      } else if (!recent) {
        const { data, error } = await supabase.from('messages').select('*').eq('id', id).maybeSingle();
        if (error) throw error;
        older = data;
      }
      if (cancelled) return;
      const url = new URL(window.location.href);
      url.searchParams.delete('message');
      window.history.replaceState(window.history.state, '', url);
      if (readOnly) previewTargetRef.current = id;
      setTargetId(id);
      setLinkedMessage(older);
      openFullscreen();
    }
    void reveal(messageId).catch(() => { if (!cancelled) setLoadError(true); });
    return () => { cancelled = true; };
  }, [loadError, loading, messageId, messages, openFullscreen, readOnly, simulation]);

  useEffect(() => {
    if (!fullscreen || !targetId) return;
    scheduleFrame(() => {
      messagesViewportRef.current?.querySelector('[data-target="true"]')?.scrollIntoView({ block: 'center' });
    });
  }, [fullscreen, scheduleFrame, targetId]);

  const visibleMessages = fullscreen ? messages : messages.slice(-7);
  const rows = fullscreen && linkedMessage ? [linkedMessage, ...visibleMessages] : visibleMessages;

  const [authors, setAuthors] = useState<Record<number, string>>({});
  // Resolve only visible signatures and their direct quotes. Never send an email list.
  const authorIds = [...new Set(rows.flatMap(row => [row.id, row.reply_to_id])
    .filter((id): id is number => !!id && !authors[id]))].join(',');
  useEffect(() => {
    if (!authorIds || readOnly) return;
    const controller = new AbortController();
    async function resolveAuthors() {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session || controller.signal.aborted || isImpersonationReadOnly()) return;
      const result = await fetch('/api/communication?view=authors&ids=' + authorIds, {
        headers: { Authorization: 'Bearer ' + session.access_token },
        cache: 'no-store', signal: controller.signal,
      });
      if (!result.ok) return;
      const { names } = await result.json();
      if (!controller.signal.aborted && names) setAuthors(previous => ({ ...previous, ...names }));
    }
    void resolveAuthors().catch(() => { /* Original signatures stay visible when offline. */ });
    return () => controller.abort();
  }, [authorIds, readOnly]);
  const author = (row: Parent) => authors[row.id] || row.user_name || '同事';

  const boardContent = (
    <>
      <div className="flex min-h-10 flex-none shrink-0 items-center justify-between border-b border-[var(--cd-color-border)] bg-[var(--cd-color-surface)] px-3.5 py-2">
        <div className="flex min-w-min flex-wrap items-center gap-x-2 gap-y-0.5">
          <div className="shrink-0">
            <h2 id={fullscreen ? 'communication-dialog-title' : undefined} className="whitespace-nowrap text-[13px] font-medium text-[var(--cd-color-text-primary)]">市场交流</h2>
            {fullscreen ? <div className="mt-0.5 text-xs text-[var(--cd-color-text-muted)]">最近 {MAX_MESSAGES} 条</div> : null}
          </div>
          {unreadMentions > 0 ? (
            <span className="whitespace-nowrap rounded-[var(--cd-radius-sm)] bg-[var(--cd-color-brand-soft)] px-1.5 py-1 text-xs font-medium text-[var(--cd-color-brand)]" aria-live="polite">
              {unreadMentions} 条提及
            </span>
          ) : null}
        </div>
        <div className="flex shrink-0 items-center justify-end gap-1">
          <button
            ref={toggleButtonRef}
            onClick={fullscreen ? closeFullscreen : openFullscreen}
            className="inline-flex min-h-9 min-w-9 items-center justify-center gap-1 rounded-[var(--cd-radius-sm)] px-1 text-xs text-[var(--cd-color-text-muted)] transition-colors hover:bg-[var(--cd-color-surface-alt)] hover:text-[var(--cd-color-text-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--cd-color-brand)]/25"
            title={fullscreen ? '退出市场交流' : `打开市场交流（最近 ${MAX_MESSAGES} 条）`}
            aria-label={fullscreen ? '退出市场交流' : `打开市场交流（最近 ${MAX_MESSAGES} 条）`}
            type="button"
          >
            {fullscreen ? <Minimize2 size={13} strokeWidth={1.5} /> : <Maximize2 size={13} strokeWidth={1.5} />}
            <span className={fullscreen ? undefined : 'max-[360px]:sr-only'}>{fullscreen ? '退出' : '查看交流'}</span>
          </button>
          {!fullscreen ? headerExtra : null}
        </div>
      </div>

      <div className="relative min-h-0 flex-1">
        <div
          ref={messagesViewportRef}
          onScroll={handleViewportScroll}
          className="h-full overflow-y-auto overscroll-contain bg-[var(--cd-color-surface)]"
        >
          {fullscreen && targetId && !rows.some(item => item.id === targetId) &&
            <p role="status" className="p-3 text-sm">这条消息已无法查看。</p>}
          {loading ? (
            <div className="px-4 py-8 text-center text-xs text-[var(--cd-color-text-muted)]">正在加载市场交流…</div>
          ) : loadError ? (
            <div className="px-4 py-7 text-center">
              <p className="text-xs text-[var(--cd-color-text-secondary)]">市场交流暂时无法加载</p>
              <button
                type="button"
                onClick={() => void loadMessages()}
                className="mt-2 min-h-9 rounded-[var(--cd-radius-sm)] px-2.5 text-xs font-medium text-[var(--cd-color-brand)] hover:bg-[var(--cd-color-brand-soft)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--cd-color-brand)]/25"
              >
                重试
              </button>
            </div>
          ) : rows.length === 0 ? (
            <div className="px-4 py-8 text-center text-xs leading-5 text-[var(--cd-color-text-muted)]">暂无市场交流</div>
          ) : rows.map((msg) => {
            const isMe = msg.user_email === userEmail;
            const segments = normalizeMarketSegments(msg.rich_segments);
            const parent = msg.reply_to_id ? messages.find(item => item.id === msg.reply_to_id)
              ?? (linkedMessage?.id === msg.reply_to_id ? linkedMessage : parents.find(item => item.id === msg.reply_to_id))
              : null;
            const compact = !msg.reply_to_id && msg.content.length <= 12 && !msg.content.includes('\n');
            const inline = compact && msg.content.length <= 6 && author(msg).length <= 14;
            const body = (
                <p className="min-w-0 whitespace-pre-wrap text-sm leading-relaxed [overflow-wrap:anywhere]">
                  {segments && segmentText(segments) === msg.content ? segments.map((part, index) => (
                    <span key={index} className={`${part.bold ? 'font-bold' : ''} ${part.mentionUserId || part.everyone ? 'rounded-[3px] bg-[var(--cd-color-brand-soft)] px-0.5' : ''}`}
                      style={part.color === 'blue' ? { color: '#003e7e' } : part.color === 'red' ? { color: '#c9362b' } : part.color === 'green' ? { color: '#16855b' } : part.mentionUserId || part.everyone ? { color: '#003e7e' } : undefined}>
                      {part.text}
                    </span>
                  )) : msg.content}
                </p>
            );
            return (
              <div key={msg.id} data-target={fullscreen && targetId === msg.id} className={`@container data-[target=true]:bg-[var(--cd-color-brand-soft)] border-b border-[var(--cd-color-border)] px-4 py-2 last:border-b-0 ${fullscreen && isMe ? 'bg-[var(--cd-color-brand-soft)]/35' : 'bg-[var(--cd-color-surface)]'}`}>
                <div className={`grid grid-cols-[fit-content(38%)_auto_minmax(0,1fr)_auto] items-center gap-x-2 ${inline ? '@max-[310px]:grid-cols-[minmax(0,1fr)_auto_auto]' : '@max-[480px]:grid-cols-[minmax(0,1fr)_auto_auto]'}`}>
                  <span className="truncate text-[13px] font-semibold text-[var(--cd-color-brand)]"><MaskedText>{author(msg)}</MaskedText></span>
                  <time dateTime={msg.created_at} className="whitespace-nowrap text-xs tabular-nums text-[var(--cd-color-text-secondary)]">{formatMessageTime(msg.created_at)}</time>
                  {compact && <div className={`min-w-0 border-slate-200 ${inline ? '@max-[310px]:col-span-full @max-[310px]:row-start-2 @min-[310px]:border-l @min-[310px]:pl-2' : '@max-[480px]:col-span-full @max-[480px]:row-start-2 @min-[480px]:border-l @min-[480px]:pl-3'}`}>{body}</div>}
                {!readOnly && (
                  <button type="button" onClick={() => {
                    setEditing(true); setReplyTarget(replyPreview(msg));
                    // Replies need their context and optional rich tools in the full editor.
                    if (!fullscreenRef.current) openFullscreen();
                  }}
                    className="col-start-[-2] row-start-1 ml-auto inline-flex min-h-7 shrink-0 items-center gap-1 pointer-coarse:min-h-10 rounded-[var(--cd-radius-sm)] px-1 text-xs text-[var(--cd-color-text-secondary)] hover:bg-[var(--cd-color-surface-alt)] hover:text-[var(--cd-color-brand)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--cd-color-brand)]/25">
                    <Reply size={14} aria-hidden="true" />回复
                  </button>
                )}
                </div>
                {parent ? <div className="my-1 truncate border-l-2 border-blue-300 bg-slate-50 px-2 py-1 text-xs text-slate-600">
                  回复 <MaskedText>{author(parent)}</MaskedText>：{parent.content.slice(0, 55)}
                </div> : msg.reply_to_id ? <div className="mt-1 text-xs text-[var(--cd-color-text-muted)]">回复较早消息</div> : null}
                {!compact && body}
              </div>
            );
          })}
        </div>

        {fullscreen && hasNewMessages ? (
          <button
            type="button"
            onClick={() => scrollToBottom('smooth')}
            className="absolute bottom-3 left-1/2 -translate-x-1/2 rounded-full border border-[var(--cd-color-border)] bg-[var(--cd-color-surface)] px-3 py-1.5 text-xs font-medium text-[var(--cd-color-brand)] shadow-[var(--cd-shadow-popover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--cd-color-brand)]/25"
          >
            有新消息
          </button>
        ) : null}
      </div>

      <div className={fullscreen
        ? "shrink-0 border-t border-[var(--cd-color-border)] bg-[var(--cd-color-surface)] px-4 pb-[calc(0.75rem+env(safe-area-inset-bottom))]"
        : "shrink-0 bg-[var(--cd-color-surface)] px-1"}>
        {readOnly ? (
          <p role="status" className="m-2 rounded-[var(--cd-radius-md)] bg-[var(--cd-color-surface-alt)] px-3 py-2 text-xs text-[var(--cd-color-text-secondary)]">
            只读模拟，不能代发，不会清除提及。
          </p>
        ) : (
          <CommunicationComposer
            onSend={handleSendMessage}
            draftRef={draftSegmentsRef}
            draftStatus={<FormDraftPanel draft={draft} />} restored={restored}
            onStart={() => setEditing(true)} onDraftChange={next => { setEditing(true); setSegments(next); }}
            blocked={draft.offered || draft.busy}
            compact={!fullscreen}
            sending={sending}
            sendError={sendError}
            reply={replyTarget ? { target: replyTarget, name: author(replyTarget) } : null}
            onClearReply={() => setReplyTarget(null)}
          />
        )}
      </div>
    </>
  );

  if (fullscreen) {
    return (
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="communication-dialog-title"
        className="fixed inset-x-0 top-[var(--simulation-height,0px)] z-[var(--cd-z-modal)] flex h-[100dvh] max-h-[calc(100dvh-var(--simulation-height,0px))] flex-col overflow-hidden bg-[var(--cd-color-surface)] pt-[env(safe-area-inset-top)]"
      >
        {boardContent}
      </div>
    );
  }

  return (
    <section className="relative flex h-full flex-col overflow-visible bg-[var(--cd-color-surface)]" aria-label="市场交流摘要">
      {boardContent}
    </section>
  );
}
