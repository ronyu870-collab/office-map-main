'use client';

import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { bindImpersonationView } from '@/src/services/impersonationState';
import { ShareReadOnlyContext } from './ShareReadOnlyContext';
import { SWRConfig } from 'swr';
import { clearImpersonationCache, clearSessionCache } from '@/src/services/Auth';
import { useAppSession } from '@/src/components/SessionProvider';
import { readImpersonationState, isImpersonationReadOnly, isImpersonationTransition, type ImpersonationState } from '@/src/services/impersonationHeaders';
import {
  assertSimulationStorage, bindingForExit, cancelSimulation, changeSimulation, prepareSimulation, simulationMarker, currentSimulation, endSimulation, forgetSimulation,
  operatorSession, rememberSimulation, simulationDirectory, simulationKey,
  SimulationRequestError, withSimulationLock, type SimulationEmployee,
} from '@/src/services/impersonationSession';
import { adminReturnUrl, rememberAdminLocation, navigateSimulation } from '@/src/services/impersonationReturn';
import { getSessionIdFromAccessToken } from '@/src/utils/authSession';

interface ImpersonationContextValue {
  isImpersonating: boolean;
  isReadOnly: boolean;
  targetUserId: string | null;
  targetEmail: string | null;
  targetDisplayName: string | null;
  targetRole: string | null;
  impersonationSessionId: string | null;
  startedAt: number | null;
  isStopping: boolean;
  isSwitching: boolean;
  startImpersonation: (userId: string, operatorUserId: string, signal: AbortSignal) => Promise<void>;
  switchImpersonation: (userId: string) => Promise<void>;
  listEmployees: (signal: AbortSignal) => Promise<SimulationEmployee[]>;
  stopImpersonation: () => Promise<void>;
}

const ImpersonationContext = createContext<ImpersonationContextValue>({
  isImpersonating: false, isReadOnly: false, targetUserId: null, targetEmail: null,
  targetDisplayName: null, targetRole: null, impersonationSessionId: null, startedAt: null,
  isStopping: false, isSwitching: false,
  startImpersonation: async () => {}, switchImpersonation: async () => {},
  listEmployees: async () => [], stopImpersonation: async () => {},
});

export function useImpersonation() {
  return useContext(ImpersonationContext);
}

// Wait until hydration to inspect the browser marker. The server and the
// first client render must show the same loading shell.
const subscribeHost = () => () => {};
const browserHost = () => true;
const serverHost = () => false;
const networkError = '暂时无法核验模拟身份，已暂停访问。网络恢复后请重试。';
const messageFor = (error: unknown) => error instanceof SimulationRequestError ? error.message : networkError;
type Phase = 'idle' | 'checking' | 'active' | 'paused' | 'leaving';

export function ImpersonationProvider({ children }: { children: React.ReactNode }) {
  const { session, status, refreshSession } = useAppSession();
  const hydrated = React.useSyncExternalStore(subscribeHost, browserHost, serverHost);
  const [state, setState] = useState<ImpersonationState | null>(() => status === 'loading' ? null : readImpersonationState());
  const [phase, setPhase] = useState<Phase>(() => status !== 'loading' && isImpersonationReadOnly() ? 'checking' : 'idle');
  React.useLayoutEffect(() => bindImpersonationView(state), [state]);
  const [error, setError] = useState('');
  const [isStopping, setIsStopping] = useState(false);
  const [isSwitching, setIsSwitching] = useState(false);
  const [loginExpired, setLoginExpired] = useState(false);
  const [confirmedLogin, setConfirmedLogin] = useState<string | null>(null);
  const version = useRef(0);
  const checking = useRef<AbortController | null>(null);
  const operator = session?.session?.user.id;
  const login = getSessionIdFromAccessToken(session?.session?.access_token);
  const credential = session?.session;
  // Session storage and the tab marker can both be lost. Never mount a
  // recovered administrator over an active server-side projection.
  const checkingLogin = !!login && login !== confirmedLogin && status === 'authenticated'
    && session && (session.role === 'admin' || !session.sessionId) && session.user.id === operator && !session.user.app_metadata?.must_change_password;
  const cancelValidation = useCallback(() => {
    version.current++;
    checking.current?.abort();
  }, []);
  const finish = useCallback((loginId: string, broadcast: boolean) => {
    cancelValidation();
    setPhase('leaving');
    forgetSimulation(loginId, broadcast);
    clearImpersonationCache();
    navigateSimulation(adminReturnUrl(loginId));
  }, [cancelValidation]);

  // No page data is mounted from an unverified stored role. On failure the
  // operator stays behind this read-only screen, with a path to retry or end.
  const validate = useCallback(async (mode: 'load' | 'refresh' | 'sync' | 'retry' | 'remote-exit' | 'probe') => {
    if (isImpersonationTransition() && mode === 'refresh') return;
    const expected = readImpersonationState();
    if (!expected && !isImpersonationReadOnly() && mode === 'load') return;
    const ticket = ++version.current;
    checking.current?.abort();
    const controller = new AbortController();
    checking.current = controller;
    if (mode !== 'refresh') setPhase('checking');
    setLoginExpired(false);
    try {
      const actor = await operatorSession(operator, login ?? undefined);
      if (ticket !== version.current) return;
      let binding = mode === 'load' || mode === 'refresh' || expected?.operationId ? expected : null;
      if (mode === 'probe') {
        binding = await bindingForExit(actor, controller.signal);
        if (ticket !== version.current) return;
        if (!binding) {
          setConfirmedLogin(login);
          setPhase('idle');
          return;
        }
      }
      const result = await currentSimulation(actor, binding, controller.signal);
      if (ticket !== version.current) return;
      if (!result) {
        if (mode === 'remote-exit' && login) return finish(login, false);
        throw new SimulationRequestError('本次模拟已结束，请退出模拟返回后台。', 409);
      }
      if (mode !== 'refresh' || result.sessionId !== expected?.sessionId || result.targetRole !== expected?.targetRole
        || result.targetDisplayName !== expected?.targetDisplayName || result.targetEmail !== expected?.targetEmail) {
        setPhase('checking');
        rememberSimulation(result, mode === 'retry' || mode === 'probe' || mode === 'sync');
        clearSessionCache();
        setState(result);
        const resolved = await refreshSession();
        if (ticket !== version.current) return;
        if (resolved?.user.id !== result.targetUserId || resolved.role !== result.targetRole) throw new Error(networkError);
      }
      setError('');
      setPhase('active');
    } catch (failure) {
      if (ticket !== version.current || controller.signal.aborted) return;
      setLoginExpired(failure instanceof SimulationRequestError && failure.status === 401);
      setError(messageFor(failure));
      setPhase('paused');
    }
  }, [operator, login, refreshSession, finish]);

  useEffect(() => {
    if (status === 'loading') return;
    // Re-read after the current login has settled. Discard the previous
    // validation before a remount, sign-out or account change can publish it.
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled) return;
      const stored = readImpersonationState();
      if (stored || isImpersonationReadOnly()) {
        setState(stored);
        void validate('load');
      } else if (checkingLogin) {
        void validate('probe');
      } else {
        setState(null);
        setPhase('idle');
      }
    });
    return () => { cancelled = true; cancelValidation(); };
  }, [status, validate, checkingLogin, cancelValidation]);

  useEffect(() => {
    if (!login || !credential) return;
    const onStorage = (event: StorageEvent) => {
      if (event.key !== simulationKey(login) || event.newValue === event.oldValue) return;
      // Switches in another tab must hide the previous tree before any fetch.
      const marker = simulationMarker(credential, event.newValue);
      if (event.newValue && !event.oldValue && !readImpersonationState() && window.location.pathname === '/admin') {
        try { rememberAdminLocation(login); } catch { /* preserve the read-only gate even without a return point */ }
      }
      try { rememberSimulation(marker, false); } catch { /* stay behind the gate */ }
      setState(marker);
      clearSessionCache();
      void validate(event.newValue ? 'sync' : 'remote-exit');
    };
    const onRestore = (event: PageTransitionEvent) => {
      if (event.persisted) window.location.reload();
    };
    window.addEventListener('storage', onStorage);
    window.addEventListener('pageshow', onRestore);
    return () => {
      window.removeEventListener('storage', onStorage);
      window.removeEventListener('pageshow', onRestore);
    };
  }, [login, credential, validate]);

  const transition = useCallback(async (target: string, operatorId: string, signal: AbortSignal, previous: ImpersonationState | null) => {
    await withSimulationLock(async () => {
      const actor = await operatorSession(operatorId, previous?.loginId);
      const marker = await prepareSimulation(actor, target, previous, signal);
      signal.throwIfAborted();
      if ((readImpersonationState()?.sessionId ?? null) !== (previous?.sessionId ?? null)) {
        throw new Error('模拟会话已变化，请刷新后重试。');
      }
      assertSimulationStorage();
      if (!previous) rememberAdminLocation(marker.loginId, target);
      cancelValidation();
      try {
        // Persist before dispatch: reloading or losing the response cannot
        // discard the sequence needed to fence a late start or switch.
        rememberSimulation(marker);
        const next = await changeSimulation(actor, marker, previous, signal);
        cancelValidation();
        rememberSimulation(next);
        clearSessionCache();
        setState(next);
        setPhase('leaving');
        navigateSimulation('/?impersonate=' + encodeURIComponent(next.targetUserId));
      } catch (failure) {
        cancelValidation();
        // A lost reply can mean the server already committed. Do not return
        // to the admin workspace until the server confirms what happened.
        if (!(failure instanceof SimulationRequestError) || failure.status >= 500 || failure.status === 409) {
          // A different tab may still be showing the owner. Publish an
          // opaque pending marker, never an unconfirmed employee snapshot.
          try { rememberSimulation(marker); } catch { /* UI remains locked */ }
          clearSessionCache();
          setState(marker);
          setPhase('paused');
          setError(messageFor(failure));
        } else if (previous) {
          rememberSimulation(previous);
        } else {
          forgetSimulation(marker.loginId);
        }
        throw failure;
      }
    });
  }, [cancelValidation]);

  const startImpersonation = useCallback((userId: string, operatorId: string, signal: AbortSignal) =>
    transition(userId, operatorId, signal, null), [transition]);

  const switchImpersonation = useCallback(async (userId: string) => {
    if (!state || userId === state.targetUserId || phase !== 'active') return;
    setIsSwitching(true);
    try { await transition(userId, state.adminUserId, new AbortController().signal, state); }
    finally { setIsSwitching(false); }
  }, [state, phase, transition]);

  const stopImpersonation = useCallback(async () => {
    try {
      await withSimulationLock(async () => {
        cancelValidation();
        setIsStopping(true);
        try {
          const actor = await operatorSession(state?.adminUserId ?? operator, state?.loginId || login || undefined);
          if (state?.operationId) {
            await cancelSimulation(actor, state);
          } else {
            const live = state?.sessionId ? state : await bindingForExit(actor);
            if (live) await endSimulation(actor, live);
          }
          finish(getSessionIdFromAccessToken(actor.access_token)!, true);
        } finally { setIsStopping(false); }
      });
    } catch (failure) {
      setError(messageFor(failure));
      setPhase('paused');
    }
  }, [state, finish, operator, login, cancelValidation]);

  const returnToLogin = useCallback(async () => {
    // A network failure is never evidence of a sign-out. Only discard a
    // stale marker after the SDK explicitly confirms the credential is gone.
    try { await operatorSession(); }
    catch (failure) {
      if (failure instanceof SimulationRequestError && failure.status === 401) {
        forgetSimulation('', false);
        clearSessionCache();
        navigateSimulation('/login');
        return;
      }
      setError(messageFor(failure));
      return;
    }
    void validate('retry');
  }, [validate]);

  useEffect(() => {
    if (phase !== 'active' || !state) return;
    const refresh = () => { if (!document.hidden) void validate('refresh'); };
    const timer = window.setInterval(refresh, 60_000);
    const expiry = window.setTimeout(() => { void stopImpersonation(); }, Math.max(0, state.expiresAt - Date.now()));
    document.addEventListener('visibilitychange', refresh);
    return () => {
      window.clearInterval(timer);
      window.clearTimeout(expiry);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [phase, state, validate, stopImpersonation]);

  const active = Boolean(checkingLogin || state || phase !== 'idle' || (operator && session?.user.id !== operator)
    || (hydrated && readImpersonationState()));
  const value: ImpersonationContextValue = {
    isImpersonating: active, isReadOnly: active, isStopping, isSwitching,
    targetUserId: state?.targetUserId ?? null, targetEmail: state?.targetEmail ?? null,
    targetDisplayName: state?.targetDisplayName ?? null, targetRole: state?.targetRole ?? null,
    impersonationSessionId: state?.sessionId ?? null, startedAt: state?.startedAt ?? null,
    startImpersonation, switchImpersonation, stopImpersonation,
    listEmployees: signal => state ? simulationDirectory(state, signal) : Promise.resolve([]),
  };
  const blocked = active && (phase !== 'active' || !state?.sessionId || session?.user.id !== state.targetUserId
    || session.role !== state.targetRole || state.adminUserId !== operator);
  return (
    <ImpersonationContext.Provider value={value}>
      <ShareReadOnlyContext.Provider value={active || status === 'loading'}>
      {blocked ? (
        <main className="grid min-h-dvh place-items-center bg-[var(--cd-color-canvas)] p-6">
          <div className="max-w-sm space-y-4 text-sm text-[var(--cd-color-text-primary)]">
            <h1 className="text-base font-medium">只读模拟{state?.targetDisplayName ? ' · ' + state.targetDisplayName : ''}</h1>
            {phase === 'paused' ? <>
              <p role="alert">{error}</p>
              <div className="flex gap-3">
                <button className="min-h-11 rounded-md bg-[var(--cd-color-brand)] px-4 text-white" onClick={() => void validate(checkingLogin && !state ? 'probe' : 'retry')} disabled={isStopping}>重新核验</button>
                {loginExpired && !credential
                  ? <button type="button" className="min-h-11 rounded-md border border-[var(--cd-color-border)] px-4" onClick={returnToLogin}>重新登录</button>
                  : <button type="button" className="min-h-11 rounded-md border border-[var(--cd-color-border)] px-4" disabled={isStopping} onClick={stopImpersonation}>退出模拟</button>}
              </div>
            </> : <p role="status">{phase === 'leaving' ? '正在切换视图…' : '正在核验模拟身份…'}</p>}
          </div>
        </main>
      ) : state?.sessionId ? (
        <SWRConfig key={state.sessionId} value={{ provider: () => new Map() }}>{children}</SWRConfig>
      ) : children}
      </ShareReadOnlyContext.Provider>
    </ImpersonationContext.Provider>
  );
}
