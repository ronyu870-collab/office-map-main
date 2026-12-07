'use client';

import * as React from 'react';
import dynamic from 'next/dynamic';
import { useRouter } from 'next/navigation';
import { ArrowUp, ArrowUpRight, ArrowDown, ChevronDown, ChevronRight, CircleHelp, History, Maximize2, Minimize2, PanelRight, Pencil, Plus, X } from 'lucide-react';
import { Button } from '@/src/components/ui/Button';
import { IconButton } from '@/src/components/ui/IconButton';
import type { ModelMode } from '@/src/lib/intelligence/agent/modelProtocol';
import { trustedQueryClient, queryScopeKey, type QueryAccess, type QueryClientScope, type QueryReply } from '@/src/services/trustedQueryClient';
import { queryActionSchema, queryCandidateIdSchema, type QueryCandidateId, type QueryAction, type QueryConversation } from '@/src/lib/intelligence/query/conversationProtocol';
import { HomeQueryDetailProvider, HomeQueryDetailPanel, useQueryDetail } from './HomeQueryDetailPanel';
import { HomeQueryComposer, createQueryDraft } from './HomeQueryComposer';
import { HomeQueryBoundary, type QueryRecoveryActions } from './HomeQueryBoundary';
import { HomeQueryResponse } from './HomeQueryResponse';
import { resultSummary, type QueryResultView } from '@/src/lib/intelligence/query/presentation';
import { responseNarrative, withoutLegacyFailure } from '@/src/lib/intelligence/query/responsePresentation';
import { QueryWelcome, AssistantHeading, QueryWorkingIndicator, queryStarters } from './HomeQueryExperience';
import { deliveryActionMessage, QueryClientError, queryFailureMessage, queryServiceMessage } from '@/src/services/queryClientErrors';
import { newAiConversationHref, readMapQueryContext, type BuildingSelection } from '@/src/lib/intelligence/query/buildingNavigation';
import { createQuestionHandoff } from '@/src/features/colliers-ai/client/drafts';
import { STARTER_PROMPTS, STARTER_PROMPT_LABELS } from '@/src/features/colliers-ai/client/types';
import type { HistoryOpened } from '@/src/lib/intelligence/query/historyProtocol';
import { useQueryPresentationReceipt } from './useQueryPresentationReceipt';
import { useQueryWorkspace, useQueryScroll } from './useQueryWorkspace';
import { panelControls, useQueryPanelLayout } from './useQueryPanelLayout';
import { HomeQueryHelp } from './HomeQueryHelp';
import styles from './HomeQuery.module.css';
import workspaceStyles from './HomeQueryWorkspace.module.css';

const HomeQueryHistory = dynamic(() => import('./HomeQueryHistory').then(module => module.HomeQueryHistory), {
  loading: () => <p role="status">正在打开历史记录…</p>,
});
const HomeQueryResearchPanel = dynamic(() => import('./HomeQueryResearchPanel').then(module => module.HomeQueryResearchPanel), {
  loading: () => <p role="status">正在打开研究资料…</p>,
});
// First mounting a heavy answer module must not suspend send/stop feedback in
// the shared workspace. An explicit loading component adds a local boundary.
const HomeQueryMarkdown = dynamic(() => import('./HomeQueryMarkdown').then(module => module.HomeQueryMarkdown), { loading: () => null });
const HomeQueryAssistantActions = dynamic(() => import('./HomeQueryAssistantActions').then(module => module.HomeQueryAssistantActions), { loading: () => null });
type Attempt = { idempotencyKey: string; question: string; requestId?: string; receiptConfirmed?: boolean; transport?: 'query' | 'agent' | 'stream'; mode?: ModelMode; candidateId?: QueryCandidateId; conversation?: QueryConversation; buildingSelection?: BuildingSelection; replayRequestId?: string };
type Turn = { attempt: Attempt; reply: QueryReply | null; message: string; confirmedFailure?: boolean };
const failureConfirmed = (reply: QueryReply) => reply.status === 'failed' || reply.status === 'cancelled';
const confirmsReceipt = (reply: QueryReply) => ['already_received', 'received', 'running', 'ready', 'assistant', 'clarification'].includes(reply.status)
  || reply.historySaved === true;
const excludedRetry = (reply: QueryReply | null) => reply?.reason === 'scope_limit' || reply?.reason === 'history_reopen';
const logReturnHome = () => console.info('AI_WORKSPACE_EXIT', { reason: 'returned_home' });
const CLOSED: QueryAccess = { enabled: false, examples: [] };

/** A different verified identity must never inherit even in-memory questions. */
export function HomeQuery({ scope, displayName }: { scope: QueryClientScope; displayName?: string }) {
  const key = queryScopeKey(scope);
  const previousKey = React.useRef(key);
  React.useEffect(() => {
    if (previousKey.current !== key) {
      try { sessionStorage.removeItem(`trusted-query:last:${previousKey.current}`); } catch { /* Storage is optional. */ }
      console.info('AI_WORKSPACE_EXIT', { reason: 'identity_changed' });
      previousKey.current = key;
    }
  }, [key]);
  return <HomeQueryDetailProvider key={key}><HomeQuerySession scope={scope} displayName={displayName} /></HomeQueryDetailProvider>;
}
function HomeQuerySession({ scope, displayName }: { scope: QueryClientScope; displayName?: string }) {
  const detail = useQueryDetail();
  const [access, setAccess] = React.useState<QueryAccess>(CLOSED);
  const [modeChoice, setModeChoice] = React.useState<ModelMode | 'auto'>('auto');
  const selectedMode = modeChoice !== 'auto' && access.modelModes?.includes(modeChoice) ? modeChoice : 'auto';
  const [accessError, setAccessError] = React.useState(false);
  const [draftStore] = React.useState(createQueryDraft);
  const setDraft = draftStore.setValue;
  const [reply, setReply] = React.useState<QueryReply | null>(null);
  const [message, setMessage] = React.useState('');
  const [streamDraft, setStreamDraft] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [historyWork, setHistoryWork] = React.useState(false);
  const [confirmedFailure, setConfirmedFailure] = React.useState(false);
  const [terminalFailure, setTerminalFailure] = React.useState(false);
  const [collapsed, setCollapsed] = React.useState(false);
  const [lastSubmittedTurn, setAttempt] = React.useState<Attempt | null>(null);
  const attempt = lastSubmittedTurn;
  const [helpOpen, setHelpOpen] = React.useState(false);
  const [history, setHistory] = React.useState<Turn[]>([]);
  const [savedId, setSavedId] = React.useState<string | null>(null);
  const [conversationId, setConversationId] = React.useState(() => crypto.randomUUID());
  const [lastSuccessfulTurn, setLastSuccessfulTurn] = React.useState<string | undefined>(undefined);
  const [pendingClarification, setPendingClarification] = React.useState<string>();
  const [resumedContext, setResumedContext] = React.useState<QueryConversation | null>(null);
  const [resumedAgent, setResumedAgent] = React.useState<boolean | null>(null);
  const [recoveryContextMissing, setRecoveryContextMissing] = React.useState(false);
  const [historyOpen, setHistoryOpen] = React.useState(false);
  const [compactHistoryOpen, setCompactHistoryOpen] = React.useState(false);
  const [historyMounted, setHistoryMounted] = React.useState(false);
  const [researchOpen, setResearchOpen] = React.useState(false);
  const [researchMounted, setResearchMounted] = React.useState(false);
  const [historyRefresh, setHistoryRefresh] = React.useState(0);
  const [historyContextEpoch, setHistoryContextEpoch] = React.useState(0);
  const [historyCursor, setHistoryCursor] = React.useState<string>();
  const [historyLoading, setHistoryLoading] = React.useState(false);
  const [historyError, setHistoryError] = React.useState('');
  const earlierRequest = React.useRef<AbortController | null>(null);
  const [buildingSelection, setBuildingSelection] = React.useState<BuildingSelection | null>(null);
  const [legacyComposer, setLegacyComposer] = React.useState(false);
  const navigationConsumed = React.useRef<string | null>(null);
  const input = React.useRef<HTMLTextAreaElement>(null);
  const composing = React.useRef(false), alive = React.useRef(true);
  const { anchor: workspaceAnchorRef, surface: workspaceSurfaceRef, scroller: workspaceScrollRef,
    composer: workspaceComposerRef, composerSlot: workspaceComposerSlotRef, toggle: workspaceToggleRef, mode, expanded, floating, transitioning,
    focus: focusWorkspace, expand: expandWorkspace, collapse: exitWorkspace,
    clearComposition: clearWorkspaceComposition, isComposing: isWorkspaceComposing } = useQueryWorkspace(composing, logReturnHome);
  const preparePanelsForDrawer = React.useCallback(() => {
    const active = document.activeElement;
    // Resizing must not turn a panel into a modal over an active editor/IME.
    if (workspaceComposerRef.current?.contains(active)) {
      setHistoryOpen(false); setCompactHistoryOpen(false); setResearchOpen(false);
      return;
    }
    // Decide from the original focus before the drawer's layout effect moves
    // it. Otherwise a transient history modal would steal research's focus.
    if (historyOpen && researchOpen) {
      const historyHasFocus = workspaceSurfaceRef.current?.querySelector('#query-workspace-history')?.contains(active);
      if (historyHasFocus) setResearchOpen(false);
      else { setHistoryOpen(false); setCompactHistoryOpen(false); }
    }
  }, [historyOpen, researchOpen, workspaceComposerRef, workspaceSurfaceRef]);
  const panelLayout = useQueryPanelLayout(workspaceSurfaceRef, mode, preparePanelsForDrawer);
  const detailId = detail?.active?.id;
  const onDetailOpen = detail?.onOpen;
  React.useEffect(() => onDetailOpen?.(() => {
    setHistoryOpen(false); setCompactHistoryOpen(false); setResearchOpen(false); setHelpOpen(false);
    if (!expanded) focusWorkspace();
  }), [onDetailOpen, expanded, focusWorkspace]);
  const scroll = useQueryScroll(workspaceScrollRef,
    `${attempt?.idempotencyKey ?? ''}:${busy}:${message}:${streamDraft.length}:${reply?.status ?? ''}:${reply?.result?.resultId ?? ''}`,
    transitioning);
  const revealNextAnswer = scroll.revealNextAnswer;
  const historyToggle = React.useRef<HTMLButtonElement>(null);
  const researchToggle = React.useRef<HTMLButtonElement>(null);
  const helpToggle = React.useRef<HTMLButtonElement>(null);
  const historyPanel = React.useRef<HTMLDivElement>(null);
  const researchPanel = React.useRef<HTMLDivElement>(null);
  const helpPanel = React.useRef<HTMLDivElement>(null);
  const panelReturnFocus = React.useRef<HTMLElement | null>(null);
  React.useEffect(() => {
    if (!expanded || !historyOpen || !researchOpen || panelLayout === 'both') return;
    const fitPanels = () => {
      // Preserve the focused editor (including an active IME). Otherwise keep
      // the explicitly opened research panel and its current reading context.
      const historyHasFocus = workspaceSurfaceRef.current?.querySelector('#query-workspace-history')?.contains(document.activeElement);
      if (historyHasFocus) setResearchOpen(false);
      else { setHistoryOpen(false); setCompactHistoryOpen(false); }
    };
    fitPanels();
  }, [expanded, historyOpen, researchOpen, panelLayout, workspaceSurfaceRef]);
  const current = React.useRef<AbortController | null>(null);
  const refreshAccess = React.useRef<(() => Promise<void>) | null>(null);
  const generation = React.useRef(0), revision = React.useRef<string | undefined>(undefined);
  useQueryPresentationReceipt(scope, reply, access.enabled && reply?.status === 'clarification' ? { surface: 'clarification' } : null);
  const detailClose = React.useRef(detail?.close);
  React.useEffect(() => { detailClose.current = detail?.close; }, [detail?.close]);
  const storageKey = `trusted-query:last:${queryScopeKey(scope)}`;
  const clearSaved = React.useCallback(() => {
    setSavedId(null);
    try { sessionStorage.removeItem(storageKey); } catch { /* Storage is optional. */ }
  }, [storageKey]);
  const switchDraft = React.useCallback((id: string | null) => {
    composing.current = false;
    draftStore.switchTo(id);
  }, [draftStore]);
  const resetConversation = React.useCallback((reason?: 'access_revoked' | 'identity_changed') => {
    const clearDraft = !!reason;
    generation.current++; current.current?.abort(); current.current = null;
    if (clearDraft) setModeChoice('auto');
    earlierRequest.current?.abort(); earlierRequest.current = null;
    setHistoryContextEpoch(value => value + 1);
    setHistoryCursor(undefined); setHistoryLoading(false); setHistoryError(''); setHelpOpen(false);
    setLastSuccessfulTurn(undefined); setPendingClarification(undefined); setConversationId(crypto.randomUUID());
    setRecoveryContextMissing(false); switchDraft(null);
    setResumedContext(null); setResumedAgent(null); setBuildingSelection(null); setResearchOpen(false);
    setBusy(false); setHistoryWork(false); setConfirmedFailure(false); setTerminalFailure(false); setReply(null); setAttempt(null); setHistory([]); setCollapsed(false); setMessage(''); setStreamDraft('');
    if (clearDraft) {
      console.info('AI_WORKSPACE_EXIT', { reason });
      detailClose.current?.();
      draftStore.clear(); clearWorkspaceComposition(); exitWorkspace();
      setHistoryOpen(false); setCompactHistoryOpen(false); setHistoryMounted(false); setResearchMounted(false);
    }
    clearSaved();
  }, [clearSaved, exitWorkspace, clearWorkspaceComposition, draftStore, switchDraft]);

  React.useEffect(() => {
    alive.current = true; generation.current++;
    let previous: AbortController | null = null;
    let initialId: string | null = null, first = true, wasEnabled = false;
    try { const id = sessionStorage.getItem(storageKey); if (id && /^[0-9a-f-]{36}$/.test(id)) initialId = id; } catch { /* Never persist query text or results. */ }
    const refresh = async () => {
      previous?.abort(); const controller = new AbortController(); previous = controller;
      try {
        const value = await trustedQueryClient.capabilities(scope, controller.signal);
        if (controller.signal.aborted || !alive.current) return;
        const changed = revision.current && value.permissionRevision && value.permissionRevision !== revision.current;
        if (value.permissionRevision) revision.current = value.permissionRevision;
        setAccess(value); setAccessError(false);
        if (first && value.enabled && !changed) setSavedId(initialId);
        first = false;
        if ((!value.enabled && (wasEnabled || initialId)) || changed) {
          resetConversation('access_revoked');
          if (!value.enabled) revision.current = undefined;
          initialId = null;
          if (changed) setMessage('查询权限已变化，旧结果已收起，请重新查询。');
        }
        wasEnabled = value.enabled;
      } catch (error) {
        if (controller.signal.aborted || !alive.current) return;
        if (error instanceof QueryClientError && error.kind === 'identity') {
          first = false; wasEnabled = false; initialId = null;
          revision.current = undefined;
          setAccess(CLOSED); setAccessError(false); resetConversation('identity_changed');
        } else {
          setAccessError(true);
        }
      }
    };
    refreshAccess.current = refresh;
    void refresh();
    const focus = () => { if (document.visibilityState === 'visible') void refresh(); };
    window.addEventListener('online', focus);
    window.addEventListener('focus', focus); document.addEventListener('visibilitychange', focus);
    const timer = window.setInterval(focus, 30000);
    return () => { refreshAccess.current = null; alive.current = false; previous?.abort(); current.current?.abort(); current.current = null; earlierRequest.current?.abort(); window.clearInterval(timer); window.removeEventListener('focus', focus); window.removeEventListener('online', focus); document.removeEventListener('visibilitychange', focus); };
  }, [scope, storageKey, resetConversation]);


  const run = React.useCallback(async (next: Attempt, recovering = false, historical?: Turn, replace = false) => {
    if (current.current || !access.enabled || composing.current || (recovering && !next.requestId)) return;
    earlierRequest.current?.abort(); earlierRequest.current = null; setHistoryLoading(false);
    const controller = new AbortController(); current.current = controller;
    const ticket = ++generation.current;
    if (!historical && !recovering && next.idempotencyKey !== attempt?.idempotencyKey) {
      if (attempt && !replace) setHistory(items => [...items, { attempt, reply, message, confirmedFailure }]);
      // An interrupted new query must not restore the previous question's ID.
      clearSaved();
    }
    const agentAvailable = access.agentEnabled === true && !!next.conversation && !next.buildingSelection && !next.replayRequestId
      && (resumedAgent ?? !next.conversation.resumeToken);
    const transport = next.transport ?? (agentAvailable ? access.agentStreamEnabled ? 'stream' : 'agent' : 'query');
    next = { ...next, transport };
    if (!historical && !recovering && next.conversation) switchDraft(next.conversation.id);
    setBusy(true); setHistoryWork(!!historical);
    const progress = recovering ? '正在核对权限并恢复结果…' : '正在处理你的问题…';
    const updateHistory = (updated: Turn) => setHistory(items => items.map(item =>
      item.attempt.idempotencyKey === next.idempotencyKey || item.attempt.idempotencyKey === historical?.attempt.idempotencyKey ? updated : item));
    if (historical) updateHistory({ ...historical, attempt: next, confirmedFailure: false });
    else {
      setTerminalFailure(false); setConfirmedFailure(false); setCollapsed(false); setStreamDraft('');
      setMessage(progress); setReply(null); setAttempt(next);
      if (!recovering) setBuildingSelection(null);
    }
    let observedRequestId = next.requestId, receiptConfirmed = next.receiptConfirmed;
    let recoveryTimeout: QueryClientError | undefined;
    const requestState = () => ({ ...next, requestId: observedRequestId, receiptConfirmed });
    const rememberRequest = (requestId: string, confirmed = false, snapshot?: Attempt) => {
      observedRequestId = requestId;
      receiptConfirmed ||= confirmed;
      if (historical) {
        updateHistory({ ...historical, attempt: requestState(), confirmedFailure: false });
        return;
      }
      setAttempt(snapshot ?? requestState()); setSavedId(requestId);
      try { sessionStorage.setItem(storageKey, requestId); } catch { /* Only an opaque request identifier is stored. */ }
    };
    try {
      const payload = { idempotencyKey: next.idempotencyKey, question: next.question, ...(next.conversation ? { conversation: next.conversation } : {}), ...(next.candidateId ? { candidateId: next.candidateId } : {}), ...(next.buildingSelection ? { buildingSelection: next.buildingSelection } : {}), ...(next.replayRequestId ? { replayRequestId: next.replayRequestId } : {}) };
      const useStream = transport === 'stream';
      let result = recovering && next.requestId ? await trustedQueryClient.recover(scope, next.requestId, controller.signal)
        : useStream
          ? await trustedQueryClient.submitAgentStream(scope, { ...payload, ...(next.mode ? { mode: next.mode } : {}) } as typeof payload & { conversation: QueryConversation },
            controller.signal, event => {
              if (!alive.current || ticket !== generation.current || controller.signal.aborted) return;
              if (event.type === 'run_started') rememberRequest(event.requestId, true);
              if (historical) return;
              if (event.type === 'run_started') setMessage('正在确认查询范围…');
              else if (event.type === 'tool_started') {
                setStreamDraft(''); setMessage(queryProgress(next.question, event.name));
              } else if (event.type === 'tool_completed') setMessage(event.status === 'ready'
                ? '正在把数据与结论对应起来…' : '正在核对哪些内容可以回答…');
              else if (event.type === 'message_delta') {
                setStreamDraft(current => (current + event.delta).slice(0, 12000));
                setMessage('正在生成回答…');
              }
            }).catch(async error => {
              if (!(error instanceof QueryClientError)
                || !alive.current || ticket !== generation.current || controller.signal.aborted) throw error;
              const timedOut = error.failureCode === 'provider_timeout' || error.failureCode === 'run_timeout';
              if (!timedOut && error.failureCode !== 'stream_interrupted') throw error;
              const requestId = observedRequestId ?? error.requestId;
              if (!requestId || error.requestId && error.requestId !== requestId) throw error;
              rememberRequest(requestId, true);
              if (!historical) { setStreamDraft(''); setMessage('正在核对权限并恢复结果…'); }
              try {
                const recovered = await trustedQueryClient.recover(scope, requestId, controller.signal);
                recovering = true;
                if (timedOut) recoveryTimeout = error;
                return recovered;
              } catch (recoveryError) {
                const accessError = recoveryError instanceof QueryClientError && (recoveryError.kind === 'identity'
                  || recoveryError.deliveryFailure === 'access_denied' || recoveryError.failureCode === 'access_denied');
                if (timedOut && !accessError) throw error;
                recovering = true;
                throw recoveryError;
              }
            })
          : transport === 'agent' ? await trustedQueryClient.submitAgent(scope, { ...payload, ...(next.mode ? { mode: next.mode } : {}) }, controller.signal)
            : await trustedQueryClient.submit(scope, payload, controller.signal);
      if (!alive.current || ticket !== generation.current || controller.signal.aborted) return;
      if (!recovering && result.status === 'already_received' && result.requestId) {
        if (receiptConfirmed && observedRequestId && result.requestId !== observedRequestId) throw new QueryClientError('protocol', '恢复编号与原请求不一致。');
        rememberRequest(result.requestId, true);
        if (!historical) setMessage('请求已接收，正在检查状态…');
        recovering = true;
        result = await trustedQueryClient.recover(scope, result.requestId, controller.signal);
        if (!alive.current || ticket !== generation.current || controller.signal.aborted) return;
      }
      // A failed archive check permits a later explicit submission with a new key.
      const confirmed = recovering && failureConfirmed(result);
      observedRequestId = result.requestId ?? observedRequestId;
      receiptConfirmed ||= confirmsReceipt(result) || confirmed;
      const completed = ['ready', 'assistant', 'clarification'].includes(result.status);
      let responseConversation = result.conversation ?? next.conversation;
      const recoveredParent = result.requestId;
      let recoveredAgent = result.isNativeAgent ?? null;
      if (recovering && !historical && completed && !responseConversation && result.requestId) {
        try {
          const { trustedQueryHistoryClient } = await import('@/src/services/trustedQueryHistoryClient');
          const opened = await trustedQueryHistoryClient.open(scope, { requestId: result.requestId }, controller.signal);
          if (opened.conversation.parentRequestId === result.requestId) {
            responseConversation = opened.conversation;
            recoveredAgent = opened.selected.reply.isNativeAgent === true;
          }
        } catch { /* The independently authorized result remains readable. */ }
        if (!alive.current || ticket !== generation.current || controller.signal.aborted) return;
      }
      const updated = { ...requestState(), conversation: responseConversation };
      const historyExpired = result.status === 'failed' && result.reason === 'history_reopen';
      const terminal = excludedRetry(result) || confirmed;
      const recoveredAnswer = completed && (result.status !== 'ready' || !!result.result);
      const feedback = recoveryTimeout && !recoveredAnswer && result.status !== 'denied'
        ? queryFailureMessage(recoveryTimeout) : turnMessage(result, confirmed, !!next.question);
      if (result.status === 'denied') void refreshAccess.current?.();
      setHistoryRefresh(value => value + 1);
      if (historical) {
        updateHistory({ attempt: updated, reply: result, message: feedback, confirmedFailure: confirmed });
        return;
      }
      setAttempt(updated); setTerminalFailure(terminal); setConfirmedFailure(confirmed);
      if (historyExpired) {
        setResumedContext(null); setResumedAgent(null); setLastSuccessfulTurn(undefined);
        setPendingClarification(undefined); setConversationId(crypto.randomUUID()); switchDraft(null);
      }
      if (excludedRetry(result) || confirmed && !next.question || result.status === 'assistant' || result.status === 'clarification') clearSaved();
      else if (updated.requestId) rememberRequest(updated.requestId, false, updated);
      if (!recovering && result.status === 'ready' && result.result) revealNextAnswer();
      setStreamDraft(''); setReply(result);
      const hasContext = completed && recoveredParent && responseConversation
        && (responseConversation.id === next.conversation?.id || recovering && !next.conversation);
      setRecoveryContextMissing(recovering && !next.conversation && completed && !hasContext);
      if (hasContext && responseConversation && recoveredParent) {
        if (!next.conversation) switchDraft(responseConversation.id);
        setConversationId(responseConversation.id);
        if (result.status === 'clarification' && result.reason !== 'assistant_help' || result.status === 'assistant' && !!result.options?.length) {
          setPendingClarification(recoveredParent);
        } else if (result.agent?.executionStatus !== 'limited') {
          setLastSuccessfulTurn(recoveredParent);
          setPendingClarification(undefined);
        }
        setResumedContext(responseConversation.resumeToken && responseConversation.parentRequestId === recoveredParent ? responseConversation : null);
        if (recovering && !next.conversation) setResumedAgent(recoveredAgent);
      }
      setMessage(feedback);
    } catch (error) {
      if (!alive.current || ticket !== generation.current || controller.signal.aborted) return;
      if (error instanceof QueryClientError) {
        if (error.kind === 'identity' && error.deliveryFailure !== 'access_denied') {
          setAccess(CLOSED); setAccessError(false); resetConversation('identity_changed');
          setMessage(recovering ? deliveryActionMessage(error, 'recover') : queryFailureMessage(error));
          return;
        }
        if (error.deliveryFailure === 'access_denied' || error.failureCode === 'access_denied') void refreshAccess.current?.();
        if (error.requestId && (!observedRequestId || observedRequestId === error.requestId)) rememberRequest(error.requestId);
      }
      const feedback = recovering ? deliveryActionMessage(error, 'recover') : queryFailureMessage(error);
      if (historical) updateHistory({ attempt: requestState(), reply: null, message: feedback });
      else { setStreamDraft(''); setMessage(feedback); }
    } finally {
      if (current.current === controller) current.current = null;
      if (alive.current && ticket === generation.current) { setBusy(false); setHistoryWork(false); }
    }
  }, [access.enabled, access.agentEnabled, access.agentStreamEnabled, resumedAgent, attempt, reply, message, confirmedFailure, clearSaved, resetConversation, scope, storageKey, switchDraft, revealNextAnswer]);
  function stopWaiting() {
    generation.current++; current.current?.abort(); current.current = null; setBusy(false); setStreamDraft('');
    if (!historyWork) setMessage('已停止等待，回答可能仍在生成。可以检查状态并恢复结果。');
    setHistoryWork(false);
  }
  const edit = React.useCallback((question: string) => {
    setLegacyComposer(true);
    setDraft(question);
    if (!expanded) focusWorkspace();
    input.current?.focus({ preventScroll: true });
  }, [expanded, focusWorkspace, setDraft]);
  function newAttempt(question: string, parent = pendingClarification ?? lastSuccessfulTurn): Attempt {
    return { idempotencyKey: crypto.randomUUID(), question, ...(selectedMode !== 'auto' ? { mode: selectedMode } : {}),
      ...(buildingSelection ? { buildingSelection } : {}),
      conversation: { id: conversationId, ...(parent ? { parentRequestId: parent } : {}),
        ...(resumedContext?.parentRequestId === parent && resumedContext?.resumeToken ? { resumeToken: resumedContext.resumeToken } : {}) } };
  }
  function submitDraft() {
    const draft = draftStore.value();
    if (!draft.trim() || busy || current.current || !access.enabled || composing.current || recoveryContextMissing) return;
    const submitted = draft;
    scroll.followNext();
    // Clear only this synchronous submit, never a later draft on response arrival.
    setDraft('');
    void run(newAttempt(submitted)); input.current?.focus();
  }
  function followUp(action: QueryAction, turn: Turn) {
    const source = turn.reply?.conversation ?? turn.attempt.conversation;
    if (!turn.reply?.requestId || source?.id !== conversationId) return;
    const next = newAttempt(action.question, turn.reply.requestId);
    const candidateId = queryCandidateIdSchema.safeParse(action.id).data;
    if (candidateId) next.candidateId = candidateId;
    if (turn.attempt.conversation?.parentRequestId === turn.reply.requestId && turn.attempt.conversation.resumeToken) {
      next.conversation = { id: conversationId, parentRequestId: turn.reply.requestId, resumeToken: turn.attempt.conversation.resumeToken };
    }
    scroll.followNext(); void run(next);
  }
  function reexecute() {
    if (!attempt?.requestId || busy) return;
    const id = crypto.randomUUID();
    setConversationId(id); setLastSuccessfulTurn(undefined); setPendingClarification(undefined); setResumedContext(null); setResumedAgent(null); setHistoryCursor(undefined);
    // The server reauthorizes the archived executed plan. In particular, a
    // relative question such as "去年同期" must not shift its dates a second time.
    void run({ idempotencyKey: crypto.randomUUID(), question: attempt.question,
      conversation: { id }, replayRequestId: attempt.requestId });
  }
  const openHistory = React.useCallback((opened: HistoryOpened) => {
    generation.current++; current.current?.abort(); current.current = null;
    earlierRequest.current?.abort(); earlierRequest.current = null;
    const selected = opened.selected;
    setBusy(false); setHistoryWork(false); setConfirmedFailure(false); setTerminalFailure(false); setCollapsed(false); setHistoryLoading(false); setHistoryError('');
    setHistory((opened.timeline ?? []).filter(turn => turn.requestId !== selected.requestId).map(turn => historyTurn(turn, opened.conversation)));
    setHistoryCursor(opened.timeline && opened.hasMore ? opened.nextCursor : undefined);
    switchDraft(opened.conversation.id); setRecoveryContextMissing(false);
    setConversationId(opened.conversation.id); setLastSuccessfulTurn(opened.conversation.parentRequestId);
    setPendingClarification(selected.reply.status === 'clarification' && selected.reply.reason !== 'assistant_help' || !!selected.reply.options?.length && selected.reply.status === 'assistant'
      ? selected.requestId : undefined); setResumedContext(opened.conversation);
    setResumedAgent(selected.reply.isNativeAgent === true);
    setAttempt({ idempotencyKey: crypto.randomUUID(), question: selected.question, requestId: selected.requestId, receiptConfirmed: true, conversation: opened.conversation });
    setReply(selected.reply); setMessage(['ready', 'assistant'].includes(selected.reply.status) || selected.reply.reason === 'assistant_help' ? '' : selected.reply.message ?? selected.reply.error ?? '已打开历史工作记录。');
    setBuildingSelection(null); setSavedId(selected.requestId);
    try { sessionStorage.setItem(storageKey, selected.requestId); } catch { /* Only an opaque request reference is stored. */ }
  }, [storageKey, switchDraft]);
  async function loadEarlier() {
    if (!historyCursor || historyLoading || busy) return;
    const controller = new AbortController(); earlierRequest.current?.abort(); earlierRequest.current = controller;
    const ticket = generation.current;
    setHistoryLoading(true); setHistoryError('');
    try {
      const { trustedQueryHistoryClient } = await import('@/src/services/trustedQueryHistoryClient');
      const opened = await trustedQueryHistoryClient.open(scope, { conversationId, cursor: historyCursor, includeTimeline: true }, controller.signal);
      if (controller.signal.aborted || ticket !== generation.current || !alive.current) return;
      scroll.preserveBeforePrepend();
      // Paging never replaces the selected turn, resume token or unsent input.
      setHistory(previous => {
        const existing = new Set([...previous.map(turn => turn.attempt.requestId), attempt?.requestId]);
        const earlier = (opened.timeline ?? []).filter(turn => !existing.has(turn.requestId));
        return [...earlier.map(turn => historyTurn(turn, opened.conversation)), ...previous];
      });
      setHistoryCursor(opened.hasMore ? opened.nextCursor : undefined);
    } catch (error) {
      if (!controller.signal.aborted && ticket === generation.current && alive.current) setHistoryError(error instanceof Error ? error.message : '更早问答暂时无法读取，请重试。');
    } finally {
      if (earlierRequest.current === controller) { earlierRequest.current = null; if (alive.current) setHistoryLoading(false); }
    }
  }
  React.useEffect(() => {
    if (!access.enabled) return;
    const search = window.location.search;
    if (navigationConsumed.current === search) return;
    navigationConsumed.current = search;
    const params = new URLSearchParams(search);
    const incoming = params.has('aiRequest') ? null : readMapQueryContext(params);
    const legacyRequested = params.get('aiLegacy') === '1';
    if (incoming && access.newSessionV2 && access.v2ModelAvailable && !legacyRequested) {
      window.location.replace(newAiConversationHref(incoming.selection));
      return;
    }
    // Consume this external URL once, after the server-confirmed capability check.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (legacyRequested || incoming) setLegacyComposer(true);
    if (incoming) { setBuildingSelection(incoming.selection); setDraft(incoming.question); input.current?.focus(); return; }
    const requestId = params.get('aiRequest');
    if (legacyRequested && access.newSessionV2 && !params.has('aiRequest')) {
      setHistoryMounted(true);
      setHistoryOpen(true);
      setCompactHistoryOpen(true);
    }
    if (!requestId || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(requestId) || current.current) return;
    setLegacyComposer(true);
    const controller = new AbortController(), ticket = ++generation.current;
    current.current = controller; setBusy(true); setMessage('正在核对权限并恢复地图关联的原始记录…');
    void import('@/src/services/trustedQueryHistoryClient').then(module => module.trustedQueryHistoryClient.open(scope, { requestId, includeTimeline: true }, controller.signal))
      .then(opened => {
        if (alive.current && ticket === generation.current && !controller.signal.aborted) openHistory(opened);
      }).catch(() => {
        if (!alive.current || ticket !== generation.current || controller.signal.aborted) return;
        // Older deployments may not have conversation metadata yet. The original
        // same-session recovery independently checks ownership/ACLs; it never reruns.
        current.current = null;
        void run({ idempotencyKey: crypto.randomUUID(), question: '', requestId }, true);
      }).finally(() => {
        if (current.current === controller) current.current = null;
        if (alive.current && ticket === generation.current) { setBusy(false); setHistoryWork(false); }
      });
  }, [access.enabled, access.newSessionV2, access.v2ModelAvailable, run, openHistory, scope, setDraft]);
  const activeTurn: Turn | null = attempt ? { attempt, reply, message, confirmedFailure } : null;
  const activeBusy = busy && !historyWork;
  function recoveryActions(turn: Turn, historical?: Turn) {
    const { attempt: original } = turn;
    const onRecover = original.requestId && !(turn.confirmedFailure && !original.question) ? () => void run(original, true, historical) : undefined;
    const onRetry = original.question ? () => {
      if (original.receiptConfirmed && original.requestId && !turn.confirmedFailure) { onRecover?.(); return; }
      const next = turn.confirmedFailure ? { ...original, idempotencyKey: crypto.randomUUID(), requestId: undefined, receiptConfirmed: false } : original;
      void run(next, false, historical, turn.confirmedFailure);
    } : undefined;
    return { busy, onRecover, onRetry };
  }
  const activeContext = !!attempt && !!reply?.requestId && (reply.conversation ?? attempt.conversation)?.id === conversationId;
  const ready = reply?.status === 'ready' && !!reply.result;
  const assistantHelp = reply?.status === 'clarification' && reply.reason === 'assistant_help';
  const needsConditions = reply?.status === 'clarification' && !assistantHelp;
  const examples = [...new Set(access.examples)];
  const starters = queryStarters(examples);
  const emptyConversation = !attempt && !history.length;
  const offerNewWorkspace = access.enabled && access.newSessionV2 && emptyConversation && !legacyComposer && !busy;
  const latestResult = React.useMemo(() => ready ? reply?.result : history.findLast(turn => turn.reply?.status === 'ready')?.reply?.result, [ready, reply, history]);
  const presentation = expanded ? 'expanded' : 'compact';
  const historyShown = !detailId && historyOpen && (expanded || compactHistoryOpen);
  const researchShown = !detailId && researchOpen && expanded;
  const modalPanel = helpOpen ? 'help' : expanded && panelLayout === 'drawer' ? (historyShown ? 'history' : researchShown ? 'research' : null) : null;
  React.useLayoutEffect(() => {
    if (!modalPanel) {
      const focusStaysInPanel = (historyShown && historyPanel.current?.contains(document.activeElement))
        || (researchShown && researchPanel.current?.contains(document.activeElement));
      if (!focusStaysInPanel) panelReturnFocus.current?.focus({ preventScroll: true });
      panelReturnFocus.current = null;
      return;
    }
    const panel = modalPanel === 'history' ? historyPanel.current : modalPanel === 'research' ? researchPanel.current : helpPanel.current;
    panelReturnFocus.current = (modalPanel === 'history' ? historyToggle : modalPanel === 'research' ? researchToggle : helpToggle).current;
    if (panel && !panel.contains(document.activeElement)) (panelControls(panel)[0] ?? panel).focus({ preventScroll: true });
  }, [modalPanel, historyShown, researchShown]);
  function closeHistory() {
    setHistoryOpen(false); setCompactHistoryOpen(false); historyToggle.current?.focus({ preventScroll: true });
  }
  function closeResearch() { setResearchOpen(false); researchToggle.current?.focus({ preventScroll: true }); }
  function toggleHistory() {
    detail?.close();
    if (composing.current) return;
    setHistoryMounted(true); setHistoryOpen(!historyShown);
    if (!expanded) { setCompactHistoryOpen(!historyShown); focusWorkspace(); }
    if (panelLayout !== 'both') setResearchOpen(false);
  }
  const currentHistory = (opened: HistoryOpened) => {
    scroll.followNext(); openHistory(opened);
    if (panelLayout === 'drawer') closeHistory();
  };
  const startNew = () => {
    if (access.newSessionV2) { window.location.assign(newAiConversationHref()); return; }
    detail?.close(); panelReturnFocus.current = input.current; resetConversation(); setHistoryOpen(false); setCompactHistoryOpen(false); scroll.followNext(); input.current?.focus({ preventScroll: true }); };
  const closeHelp = () => { setHelpOpen(false); };
  const returnHome = () => { detail?.close(); if (!exitWorkspace()) return; logReturnHome(); setHelpOpen(false); setHistoryOpen(false); setCompactHistoryOpen(false); };
  function panelKeyDown(event: React.KeyboardEvent<HTMLDivElement>) {
    if (event.defaultPrevented || event.nativeEvent.isComposing || event.keyCode === 229 || isWorkspaceComposing()) return;
    if (event.key === 'Escape' && (helpOpen || (panelLayout === 'drawer' && (historyShown || researchShown)))) {
      event.preventDefault(); event.stopPropagation();
      if (helpOpen) closeHelp(); else if (historyShown) closeHistory(); else closeResearch();
      return;
    }
    if (event.key !== 'Tab' || !modalPanel) return;
    const panel = modalPanel === 'history' ? historyPanel.current : modalPanel === 'research' ? researchPanel.current : helpPanel.current;
    if (!panel) return;
    const controls = panelControls(panel), index = controls.indexOf(document.activeElement as HTMLElement);
    event.preventDefault(); event.stopPropagation();
    const next = index < 0 ? (event.shiftKey ? controls.length - 1 : 0) : (index + (event.shiftKey ? -1 : 1) + controls.length) % controls.length;
    (controls[next] ?? panel).focus();
  }
  function viewResearchSources() {
    if (!latestResult) return;
    const ticket = generation.current, resultId = latestResult.resultId;
    if (panelLayout === 'drawer') setResearchOpen(false);
    setCollapsed(false);
    const disclosure = workspaceSurfaceRef.current?.querySelector<HTMLButtonElement>(`[data-query-result-disclosure="${resultId}"]`);
    if (disclosure?.getAttribute('aria-expanded') === 'false') disclosure.click();
    window.requestAnimationFrame(() => {
      if (!alive.current || ticket !== generation.current) return;
      const sourceAction = workspaceSurfaceRef.current?.querySelector<HTMLButtonElement>(`[data-result-id="${resultId}"] [data-query-all-sources]`);
      const disclosure = sourceAction?.closest('details'); if (disclosure) disclosure.open = true;
      sourceAction?.click();
    });
  }
  const preserveEditorFocus = (event: React.PointerEvent<HTMLButtonElement>) => {
    const active = document.activeElement;
    if (composing.current || ((active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement)
      && workspaceSurfaceRef.current?.contains(active))) event.preventDefault();
  };
  return <div ref={workspaceAnchorRef} className={workspaceStyles.anchor}>
  <div className={workspaceStyles.backdrop} data-open={expanded} hidden={!floating} aria-hidden="true" />
  <div ref={workspaceSurfaceRef} className={`${styles.conversation} ${workspaceStyles.surface}`} id="colliers-ai"
    data-mode={mode} data-floating={floating} data-transitioning={transitioning} data-empty={emptyConversation} data-workspace-entry={offerNewWorkspace || undefined}
    data-panels={panelLayout} onKeyDown={panelKeyDown}
    role={floating ? 'dialog' : undefined} aria-modal={floating ? true : undefined}
    aria-label={floating ? 'Colliers AI 工作空间' : undefined} tabIndex={-1}>
    <HomeQueryBoundary surface="workspace" onReset={() => {
      composing.current = false; clearWorkspaceComposition(); detail?.close();
      setHelpOpen(false); setHistoryOpen(false); setCompactHistoryOpen(false); setResearchOpen(false);
    }}>
    <header className={workspaceStyles.toolbar} inert={!!modalPanel || (!!detailId && panelLayout === 'drawer')}>
      <div className={workspaceStyles.identity}><strong>Colliers <span>AI</span></strong>{expanded && attempt?.question && <span className={workspaceStyles.conversationTitle} title={attempt.question}>{attempt.question}</span>}</div>
      {access.enabled && <div className={workspaceStyles.toolbarActions}>
        {offerNewWorkspace ? <a href="/ai" className={workspaceStyles.entryLink}>进入工作台<ArrowUpRight size={16} aria-hidden="true" /></a> : <>
        {(expanded || attempt || history.length > 0) && <Button className={workspaceStyles.newConversation} variant="ghost" disabled={busy} aria-label="新对话" title="新对话" onClick={startNew}><Plus size={16} aria-hidden="true" /><span>新对话</span></Button>}
        <IconButton ref={historyToggle} variant="ghost" label="历史记录" aria-expanded={historyShown} aria-controls="query-workspace-history" onClick={toggleHistory}><History size={16} aria-hidden="true" /></IconButton>
        {latestResult && <IconButton ref={researchToggle} variant="ghost" label="研究资料" aria-expanded={researchShown} aria-controls="query-workspace-research" onClick={() => {
          detail?.close(); setResearchMounted(true); setResearchOpen(!researchShown);
          if (!expanded) focusWorkspace();
          if (panelLayout !== 'both') setHistoryOpen(false);
        }}><PanelRight size={16} aria-hidden="true" /></IconButton>}
        <IconButton ref={helpToggle} variant="ghost" label="能力与范围" aria-expanded={helpOpen} aria-controls="query-workspace-help" onClick={() => { if (composing.current) return; detail?.close(); setHelpOpen(true); if (!expanded) focusWorkspace(); }}><CircleHelp size={16} aria-hidden="true" /></IconButton>
        {expanded && <IconButton className={workspaceStyles.fullscreenToggle} variant="ghost" label={mode === 'expanded' ? '退出全屏 Colliers AI 工作空间' : '全屏 Colliers AI 工作空间'}
          aria-pressed={mode === 'expanded'} aria-controls="query-workspace-body" onPointerDown={preserveEditorFocus}
          onClick={() => mode === 'expanded' ? focusWorkspace() : expandWorkspace()}>
          {mode === 'expanded' ? <Minimize2 size={16} aria-hidden="true" /> : <Maximize2 size={16} aria-hidden="true" />}
        </IconButton>}
        <IconButton ref={workspaceToggleRef} variant="ghost" label={expanded ? '收起 Colliers AI 工作空间' : '展开 Colliers AI 工作空间'} title={expanded ? '返回主页' : '展开 Colliers AI 工作空间'} aria-expanded={expanded} aria-controls="query-workspace-body"
          onPointerDown={preserveEditorFocus}
          onClick={() => expanded ? returnHome() : expandWorkspace()}>
          {expanded ? <><X size={16} aria-hidden="true" /><span>回首页</span></> : <Maximize2 size={16} aria-hidden="true" />}
        </IconButton>
        </>}
      </div>}
    </header>
    <div id="query-workspace-body" className={workspaceStyles.body}>
    {modalPanel && modalPanel !== 'help' && <button type="button" tabIndex={-1} className={workspaceStyles.panelBackdrop} aria-label="关闭侧栏" onClick={() => historyShown ? closeHistory() : closeResearch()} />}
    <div ref={historyPanel} id="query-workspace-history" className={workspaceStyles.history} hidden={!access.enabled || !historyShown} inert={!access.enabled || !historyShown || helpOpen}
      role={modalPanel === 'history' ? 'dialog' : undefined} aria-modal={modalPanel === 'history' ? true : undefined} aria-label={modalPanel === 'history' ? '历史记录侧栏' : undefined} tabIndex={-1}>
      {access.enabled && historyMounted && <HomeQueryHistory key={`${queryScopeKey(scope)}:${access.permissionRevision ?? ''}`} scope={scope} permissionRevision={access.permissionRevision} refreshKey={historyRefresh}
        contextEpoch={historyContextEpoch} activeConversationId={conversationId} activeRequestId={attempt?.requestId} busy={busy} onOpen={currentHistory} onClose={closeHistory} onNew={startNew} onHome={returnHome} />}
    </div>
    <div className={workspaceStyles.main} inert={!!modalPanel || (!!detailId && panelLayout === 'drawer')}>
    <div ref={workspaceScrollRef} className={workspaceStyles.scroller} role="region" aria-label="对话记录" tabIndex={0}
      onScroll={scroll.onScroll}>
    <div className={workspaceStyles.reading}>
    {access.enabled && !attempt && !history.length && <QueryWelcome displayName={displayName} />}
    {!offerNewWorkspace && access.enabled && emptyConversation && expanded && <StarterQuestions starters={starters} onSelect={edit} />}
    {access.enabled && <div className={styles.transcript}>
      {historyCursor && <div className={styles.historyPaging}><Button variant="ghost" disabled={historyLoading || busy} onClick={() => void loadEarlier()}>{historyLoading ? '正在加载更早问答…' : '加载更早问答'}</Button></div>}
      {historyError && <p role="alert" className={styles.historyError}>{historyError}</p>}
      {history.map(turn => <HomeQueryBoundary key={turn.attempt.idempotencyKey} surface="turn" requestId={turn.attempt.requestId}
        resetKey={turn.reply} {...recoveryActions(turn, turn)}><PreviousTurn turn={turn} recovery={recoveryActions(turn, turn)} scope={scope} internalExport={access.internalExport === true} onEdit={edit}
        presentation={presentation} onExpand={expandWorkspace}
        canFollowUp={!busy && (turn.reply?.conversation ?? turn.attempt.conversation)?.id === conversationId} onFollowUp={action => followUp(action, turn)} /></HomeQueryBoundary>)}
      {attempt && activeTurn && <article key={attempt.idempotencyKey} className={styles.turn} aria-label="本次问答" data-query-turn={attempt.idempotencyKey}>
        <div className={styles.questionRow}><p className={styles.question}><span className="sr-only">你的问题：</span>{attempt.question || '已恢复的查询'}{!busy && <button type="button" className={styles.editQuestion} onClick={() => edit(attempt.question)} aria-label="编辑问题" title="编辑问题"><Pencil size={14} aria-hidden="true" /></button>}</p></div>
        <div className={styles.assistantResponse}>
        <HomeQueryBoundary surface="turn" requestId={attempt.requestId} resetKey={reply} {...recoveryActions(activeTurn)}>
        <AssistantHeading label={needsConditions ? '需要补充条件' : terminalFailure ? '查询未完成' : undefined} />
      <div role="status" aria-live="polite" className={ready || reply?.status === 'assistant' || assistantHelp ? 'sr-only' : styles.status} data-state={activeBusy ? 'working' : needsConditions ? 'clarification' : terminalFailure ? 'error' : 'status'}>
        {activeBusy && <QueryWorkingIndicator />}{message}
      </div>
      {activeBusy && streamDraft && <HomeQueryMarkdown text={streamDraft} streaming aria-label="正在生成的部分回答" />}
      {(reply?.status === 'assistant' || ready || assistantHelp) && <HomeQueryResponse {...recoveryActions(activeTurn)} question={attempt?.question} message={reply?.message} answerSelection={reply?.answerSelection} result={ready ? reply?.result : undefined} executionStatus={reply?.agent?.executionStatus} delivery={reply ?? undefined} requestId={reply?.requestId} scope={scope} internalExport={access.internalExport === true} presentation={presentation} onExpand={expandWorkspace} collapsed={collapsed} onReveal={() => setCollapsed(false)} responseActions={ready && attempt ? <>
        <Button variant="ghost" onClick={reexecute} disabled={!attempt.question || !attempt.requestId || busy}>重新查询</Button>
        {longResult(reply?.result) && <Button variant="ghost" aria-expanded={!collapsed} onClick={() => setCollapsed(value => !value)}>收起本次结果</Button>}
      </> : undefined} />}
      {(reply?.status === 'assistant' || assistantHelp) && reply?.requestId && <HomeQueryAssistantActions scope={scope} requestId={reply.requestId} conversationId={reply.conversation?.id ?? conversationId} message={reply.message ?? ''} internalExport={access.internalExport === true} />}
      {activeTurn && activeContext && (needsConditions || reply?.status === 'assistant') && <QueryActions label="请选择查询口径" actions={reply?.options} disabled={busy} onSelect={action => followUp(action, activeTurn)} />}
      {ready && reply?.historySaved === false && <p role="status" className={styles.saveStatus}>本次结果已留存，历史列表暂不可用。</p>}
      {activeTurn && activeContext && ready && !collapsed && <QueryActions label="继续分析" actions={suggestions(reply)} disabled={busy} onSelect={action => followUp(action, activeTurn)} />}
      <TurnRecoveryActions turn={activeTurn} {...recoveryActions(activeTurn)} />
        </HomeQueryBoundary>
        </div>
      </article>}
      {!attempt && message && <p role="status" aria-live="polite" className={styles.status}>{message}</p>}
      {!offerNewWorkspace && !attempt && savedId && !busy && <Button variant="ghost" onClick={() => void run({ idempotencyKey: crypto.randomUUID(), question: '', requestId: savedId }, true)}>检查状态并恢复结果</Button>}
    </div>}
    </div>
    </div>
    <div className={workspaceStyles.inputDock}>
    {recoveryContextMissing && <div className={styles.status} role="status">
      原结果已恢复，暂时无法接续原对话。请重试恢复，或开始新对话。
      {activeTurn && <Button variant="ghost" disabled={busy} onClick={recoveryActions(activeTurn).onRecover}>重试恢复对话</Button>}
    </div>}
    {access.enabled && accessError && <p role="status" className={styles.status}>暂时无法核对查询资格，已保留当前内容。连接恢复后可继续。</p>}
    {scroll.unseen && <div className={workspaceStyles.jump}><Button variant="secondary" onClick={scroll.toLatest}><ArrowDown size={14} aria-hidden="true" />回到最新消息</Button></div>}
    <div ref={workspaceComposerSlotRef} className={workspaceStyles.composerSlot}>
    {offerNewWorkspace ? <WorkspaceEntry scope={scope} draftStore={draftStore} editorRef={input} composingRef={composing}
      composerRef={workspaceComposerRef}
      onRestore={savedId ? () => void run({ idempotencyKey: crypto.randomUUID(), question: '', requestId: savedId }, true) : undefined}
    /> : <div ref={workspaceComposerRef} className={`${styles.composer} ${access.enabled ? styles.enabled : ''}`}>
      {buildingSelection && <div className={styles.selectionContext}><span>来自地图 · 已选择 {buildingSelection.ids.length} 栋楼宇</span><Button variant="ghost" onClick={() => setBuildingSelection(null)}>移除项目范围</Button></div>}
      <HomeQueryComposer draftStore={draftStore} modelModes={access.modelModes} modelMode={selectedMode} onModelModeChange={setModeChoice} editorRef={input} composingRef={composing} enabled={access.enabled && !recoveryContextMissing} busy={busy} followUp={!!attempt}
        onFocus={() => { if (access.enabled && !access.newSessionV2) setLegacyComposer(true); if (access.enabled && mode === 'compact') focusWorkspace(); }} onSubmit={submitDraft} onStop={stopWaiting}
        status={accessError ? '暂时无法核对查询资格，连接恢复后可继续。' : message || '目前请使用下方业务入口。'} />
    </div>}
    </div>
    {!offerNewWorkspace && access.enabled && emptyConversation && !expanded && <StarterQuestions starters={starters} onSelect={edit} />}
    </div>
    </div>
    <div ref={researchPanel} id="query-workspace-research" className={workspaceStyles.research} hidden={!access.enabled || !researchShown || !latestResult} inert={!access.enabled || !researchShown || !latestResult || helpOpen}
      role={modalPanel === 'research' ? 'dialog' : undefined} aria-modal={modalPanel === 'research' ? true : undefined} aria-label={modalPanel === 'research' ? '研究资料侧栏' : undefined} tabIndex={-1}>
      {access.enabled && researchMounted && latestResult && <HomeQueryResearchPanel result={latestResult} onClose={closeResearch} onViewSources={viewResearchSources} />}
    </div>
    <HomeQueryDetailPanel drawer={panelLayout === 'drawer'} />
    {helpOpen && <button type="button" tabIndex={-1} className={workspaceStyles.helpBackdrop} aria-label="关闭帮助" onClick={closeHelp} />}
    <div ref={helpPanel} id="query-workspace-help" className={workspaceStyles.help} hidden={!access.enabled || !helpOpen} inert={!access.enabled || !helpOpen}
      role="dialog" aria-modal="true" aria-labelledby="query-help-heading" tabIndex={-1}>
      <HomeQueryHelp examples={helpOpen ? examples.filter(question => !starters.some(item => item.question === question)) : []} onClose={closeHelp} onSelect={question => { panelReturnFocus.current = input.current; setHelpOpen(false); edit(question); }} />
    </div>
    </div>
    </HomeQueryBoundary>
  </div>
  </div>;
}

function WorkspaceEntry({ scope, draftStore, editorRef, composingRef, composerRef, onRestore }: {
  scope: QueryClientScope; draftStore: ReturnType<typeof createQueryDraft>;
  editorRef: React.RefObject<HTMLTextAreaElement | null>; composingRef: React.RefObject<boolean>;
  composerRef: React.RefObject<HTMLDivElement | null>; onRestore?: () => void;
}) {
  const router = useRouter();
  const draft = React.useSyncExternalStore(draftStore.subscribe, draftStore.value, draftStore.value);
  const [navigating, startNavigation] = React.useTransition();
  const [handoffFailed, setHandoffFailed] = React.useState(false);

  function edit(question: string) {
    setHandoffFailed(false);
    draftStore.setValue(question);
  }

  function submit() {
    if (!draft.trim() || composingRef.current || navigating) return;
    const href = createQuestionHandoff(draft, scope);
    if (!href) { setHandoffFailed(true); return; }
    setHandoffFailed(false);
    startNavigation(() => router.push(href));
  }

  return <>
    <div ref={composerRef} className={styles.entryComposer}>
      <form onSubmit={event => { event.preventDefault(); submit(); }}>
        <textarea ref={editorRef} id="home-query" aria-label="输入研究问题" rows={2} maxLength={6000}
          placeholder="输入想研究的北京写字楼租金、空置率、楼宇排行或成交问题"
          value={draft} onChange={event => edit(event.target.value)}
          onCompositionStart={() => { composingRef.current = true; }}
          onCompositionEnd={() => { composingRef.current = false; }}
          onKeyDown={event => {
            if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing || composingRef.current || event.keyCode === 229) return;
            event.preventDefault();
            submit();
          }} />
        <button type="submit" className={styles.entrySend} aria-label="发送问题" disabled={!draft.trim() || navigating}>
          <ArrowUp size={20} aria-hidden="true" />
        </button>
      </form>
    </div>
    {handoffFailed && <p className={styles.status} role="status">暂时无法带入问题，请重试。</p>}
    <div className={styles.entryFooter}>
      <div className={styles.entryExamples} role="region" aria-label="示例问题">
        {STARTER_PROMPTS.slice(0, 3).map((question, index) =>
          <button type="button" key={question} aria-label={`${STARTER_PROMPT_LABELS[index]}：${question}`}
            onClick={() => { edit(question); editorRef.current?.focus(); }}>{STARTER_PROMPT_LABELS[index]}</button>
        )}
      </div>
      {onRestore && <Button className={styles.entryRestore} variant="ghost" onClick={onRestore}>恢复上次</Button>}
    </div>
  </>;
}

const PreviousTurn = React.memo(function PreviousTurn({ turn, scope, internalExport, onEdit, canFollowUp, onFollowUp, presentation, onExpand, recovery }: { turn: Turn; recovery: QueryRecoveryActions; scope: QueryClientScope; internalExport: boolean; onEdit: (question: string) => void; canFollowUp: boolean; onFollowUp: (action: QueryAction) => void; presentation: 'compact' | 'expanded'; onExpand: () => void }) {
  const [open, setOpen] = React.useState(false);
  const [mounted, setMounted] = React.useState(false);
  const resultPanelId = React.useId();
  const result = turn.reply?.status === 'ready' ? turn.reply.result : undefined;
  const help = turn.reply?.reason === 'assistant_help';
  const text = ['assistant', 'clarification'].includes(turn.reply?.status ?? '') ? turn.reply?.message ?? turn.message : turn.message;
  const longText = text.length > 240;
  const actions = turn.reply?.options ?? suggestions(turn.reply);
  const controls = <>
    {turn.reply?.requestId && !help && <QueryActions label={turn.reply.status === 'clarification' ? '请选择查询口径' : '基于这条回答继续分析'}
      actions={actions} disabled={!canFollowUp} onSelect={onFollowUp} />}
  </>;
  return <article className={styles.previousTurn} aria-label="此前问答" data-query-turn={turn.attempt.idempotencyKey}>
    <div className={styles.questionRow}><p className={styles.question}><span className="sr-only">你的问题：</span>{turn.attempt.question || '已恢复的查询'}<button type="button" className={styles.editQuestion} onClick={() => onEdit(turn.attempt.question)} aria-label="编辑这个问题" title="编辑这个问题"><Pencil size={14} aria-hidden="true" /></button></p></div>
    <div className={styles.assistantResponse}>
      <AssistantHeading label={!help && turn.reply?.status === 'clarification' ? '需要补充条件' : undefined} />
      {result ? <>
        {!open && <HomeQueryMarkdown text={responseNarrative(withoutLegacyFailure(turn.reply?.message), result)
          .split('\n\n')[0] || withoutLegacyFailure(turn.reply?.answerSelection?.notice) || resultSummary(result)[0]} navigation={false} />}
        <Button className={styles.resultDisclosure} variant="ghost" aria-expanded={open} aria-controls={resultPanelId} data-query-result-disclosure={result.resultId}
          onClick={() => { setOpen(value => !value); setMounted(true); }}>{open ? <ChevronDown size={16} aria-hidden="true" /> : <ChevronRight size={16} aria-hidden="true" />}{open ? '收起数据与来源' : '展开数据与来源'}</Button>
        <div id={resultPanelId} hidden={!open}>
          {mounted && <HomeQueryResponse {...recovery} question={turn.attempt.question} message={turn.reply?.message} answerSelection={turn.reply?.answerSelection} result={result} executionStatus={turn.reply?.agent?.executionStatus} delivery={turn.reply ?? undefined} requestId={turn.reply?.requestId} scope={scope} internalExport={internalExport} presentation={presentation} onExpand={onExpand} collapsed={!open} />}
          {open && controls}
        </div>
      </> : <>
        {longText && <>
          {!open && <p className={styles.previousSummary}>已保存的文字回答</p>}
          <Button className={styles.resultDisclosure} variant="ghost" aria-expanded={open} aria-controls={resultPanelId}
            onClick={() => { setOpen(value => !value); setMounted(true); }}>{open ? <ChevronDown size={16} aria-hidden="true" /> : <ChevronRight size={16} aria-hidden="true" />}{open ? '收起完整回答' : '展开完整回答'}</Button>
        </>}
        <div id={resultPanelId} hidden={longText && !open}>
          {(!longText || mounted) && <HomeQueryMarkdown text={text} navigation />}
          {(turn.reply?.status === 'assistant' || help) && turn.reply?.requestId && turn.attempt.conversation && <HomeQueryAssistantActions scope={scope} requestId={turn.reply.requestId} conversationId={turn.attempt.conversation.id} message={turn.reply.message ?? ''} internalExport={internalExport} />}
          <div className={styles.turnActions}>{controls}</div>
          <TurnRecoveryActions turn={turn} {...recovery} />
        </div>
      </>}
    </div>
  </article>;
});
function TurnRecoveryActions({ turn, busy, onRetry, onRecover }: QueryRecoveryActions & { turn: Turn }) {
  const status = turn.reply?.status;
  if (busy || (!onRetry && !onRecover) || excludedRetry(turn.reply) || status === 'ready' && turn.reply?.result
    || status === 'clarification' || status === 'assistant') return null;
  return <div className={`${styles.actions} ${styles.turnActions}`}>
    {onRetry && <Button variant="secondary" onClick={onRetry}>重试本次请求</Button>}
    {onRecover && <Button variant="ghost" onClick={onRecover}>检查状态并恢复结果</Button>}
  </div>;
}
function turnMessage(result: QueryReply, confirmed: boolean, hasQuestion: boolean) {
  if (result.status === 'ready' && result.result) return '研究结果已生成。';
  if (result.status === 'assistant' || result.reason === 'assistant_help') return '';
  if (result.reason === 'history_reopen') return '此历史上下文已过期，请重新打开历史记录后继续分析。也可以开始一个新问题。';
  if (result.reason === 'scope_limit') return result.error ?? '本次查询范围超过交互容量，请减少子市场、季度或指标后重新提问。';
  if (confirmed) return hasQuestion ? '原请求已结束，没有可恢复的结果。选择“重试本次请求”可重新提交。'
    : '本次请求未生成可恢复的结果，请修改问题后重新提交。';
  if (result.status === 'clarification') return result.message ?? '请补充完整查询条件。';
  if (result.status === 'running' || result.status === 'received') return '请求已接收，服务端仍在处理。可检查状态并恢复原结果；不会重新查数。';
  if (['already_received', 'succeeded', 'changed'].includes(result.status)) return '请求已接收，可检查状态并恢复原结果；不会重新查数。';
  if (result.failureCode || result.status === 'unavailable') return queryServiceMessage(result.error, result.failureCode);
  return result.error ?? '本次请求没有可恢复的结果，请检查权限或修改条件后重新查询。';
}
function historyTurn(snapshot: HistoryOpened['selected'], conversation: QueryConversation): Turn {
  return { attempt: { idempotencyKey: crypto.randomUUID(), requestId: snapshot.requestId, receiptConfirmed: true, question: snapshot.question, conversation: snapshot.reply.conversation ?? conversation },
    reply: snapshot.reply, message: snapshot.reply.message ?? snapshot.reply.error ?? '' };
}
function longResult(result?: QueryResultView): boolean {
  return !!result && ((result.table?.rows?.length ?? 0) > 5 || (result.table?.columns?.length ?? 0) > 6 || result.parameters?.researchTask != null);
}
function queryProgress(question: string, tool: string) {
  if (/导出|下载|文件|Excel|CSV/i.test(question) && /export|deliverable/.test(tool)) return '正在按当前范围整理文件…';
  if (/选址|推荐|地铁|步行/.test(question) && /screen|building|query_plan|dossier/.test(tool)) return '正在筛选候选楼宇并核对可用指标…';
  if (/共同|最新|最近一期/.test(question) && /季度|比较|对比/.test(question)) return '正在核对各区域都适用的正式季度…';
  if (/比较|对比|差异|排名/.test(question)) return '正在按同一口径核对比较对象…';
  if (/profile|dossier|search_buildings/.test(tool)) return '正在核对楼宇名称与档案来源…';
  if (/coverage|review/.test(tool)) return '正在核对样本、期间和来源…';
  if (/quarter|verified_real_estate|query_plan/.test(tool)) return '正在读取这个范围的正式数据…';
  return '正在核对回答所需的资料…';
}
function suggestions(reply: QueryReply | null): QueryAction[] {
  const parsed = queryActionSchema.array().max(6).safeParse(reply?.result?.parameters?.suggestions);
  return parsed.success ? parsed.data : [];
}
function StarterQuestions({ starters, onSelect }: { starters: { question: string; label: string }[]; onSelect: (question: string) => void }) {
  if (!starters.length) return null;
  return <section className={styles.starters} aria-label="示例问题">
    <div className={styles.suggestions}>{starters.map(({ question, label }) => <ExampleQuestion key={question} variant="ghost" question={question} label={label} onSelect={onSelect} />)}</div>
  </section>;
}
function ExampleQuestion({ question, label, variant, onSelect }: { question: string; label?: string; variant: 'ghost' | 'secondary'; onSelect: (question: string) => void }) {
  return <Button variant={variant} aria-label={label && label !== question ? `${label}：${question}` : question} title={label ? question : undefined} onClick={() => onSelect(question)}><span>{label ?? question}</span><ArrowUpRight size={14} aria-hidden="true" /></Button>;
}
function QueryActions({ actions, label, disabled, onSelect }: { actions?: QueryAction[]; label: string; disabled: boolean; onSelect: (action: QueryAction) => void }) {
  if (!actions?.length) return null;
  return <section className={styles.followUps} aria-label={label}><div className={styles.actions}>
    {actions.map(action => <Button key={action.id} variant="secondary" disabled={disabled} onClick={() => onSelect(action)}>{action.label}</Button>)}
  </div></section>;
}
