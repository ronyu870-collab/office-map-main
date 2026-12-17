'use client';

import { useWorkspaceOrigin } from '@/src/components/WorkspaceTrail';
import Link from 'next/link';
import { flushSync } from 'react-dom';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useAppSession } from '@/src/components/SessionProvider';
import { PitchHandoffLink, usePitchHandoffEnabled } from '@/src/components/pitch-shared/PitchHandoffLink';
import { useImpersonation } from '@/src/contexts/ImpersonationContext';
import { withImpersonationHeaders } from '@/src/services/impersonationHeaders';
import { canReadQuarterlyResearch, isResearchEdition, LATEST_RESEARCH_EDITION, researchEditions, type ResearchEdition } from '@/src/config/quarterlyResearch';
import { observeBusinessReading } from '@/src/utils/businessReadingAudit';
import styles from './research.module.css';
import { cleanResearchFilters, researchView } from '@/src/lib/quarterly-research/readingView';
import { notifyReadingChange, useReadingSearch } from './useReadingParam';
import { instrumentResearchHtml, notifyResearchActivity } from './readingInstrumentation';
import { useDocumentTitle } from '@/src/hooks/useDocumentTitle';
import { formatEditionLabel } from '@/src/lib/pageTitle';

const sectionPattern = /^[a-zA-Z0-9_-]{1,64}$/;
const isSection = (value: unknown): value is string => typeof value === 'string' && sectionPattern.test(value);
const accessChanged = '访问状态已变化，请重新登录或重试。';
const temporarilyUnavailable = '报告暂时无法加载，请重试。';
const disconnected = '当前离线或暂时无法连接，恢复连接后会重新核对访问权限。';
const denied = (response: Response) => response.status === 401 || response.status === 403;

function readEdition(): ResearchEdition {
  const edition = typeof window === 'undefined' ? null : new URLSearchParams(window.location.search).get('edition');
  return isResearchEdition(edition) ? edition : LATEST_RESEARCH_EDITION;
}

export function useLegacyResearchFrame(token: string, edition: ResearchEdition) {
  const [attempt, setAttempt] = useState(0);
  const [frame, setFrame] = useState<{ html: string; edition: ResearchEdition } | null>(null);
  const [failure, setFailure] = useState<{ key: string; message: string } | null>(null);
  const [connectionFailure, setConnectionFailure] = useState<string>();
  const [blocked, setBlocked] = useState<'revoked' | 'hidden' | null>(null);
  const activeRequest = useRef<AbortController>(null);
  const revoke = useCallback(() => {
    activeRequest.current?.abort();
    setFrame(null);
    setBlocked('revoked');
  }, []);
  const retry = useCallback(() => {
    setBlocked(null);
    setAttempt(value => value + 1);
  }, []);

  useEffect(() => {
    const onPageHide = () => {
      activeRequest.current?.abort();
      flushSync(() => {
        setFrame(null);
        setBlocked(value => value ?? 'hidden');
      });
    };
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) setBlocked(value => value === 'hidden' ? null : value);
    };
    window.addEventListener('pagehide', onPageHide);
    window.addEventListener('pageshow', onPageShow);
    return () => {
      window.removeEventListener('pagehide', onPageHide);
      window.removeEventListener('pageshow', onPageShow);
    };
  }, []);

  const tokenRef = useRef(token);
  useLayoutEffect(() => { tokenRef.current = token; }, [token]);
  const requestKey = `${edition}:${attempt}`;
  const error = blocked === 'revoked' ? accessChanged : failure?.key === requestKey ? failure.message : '';

  useEffect(() => {
    if (blocked) return;
    const controller = new AbortController();
    activeRequest.current = controller;
    const { signal } = controller;
    const endpoint = `/api/quarterly-research?edition=${edition}`;
    let checking = false;
    async function request(method?: 'HEAD') {
      const usedToken = tokenRef.current;
      const send = (accessToken: string) => fetch(endpoint, {
        ...(method ? { method } : {}),
        headers: withImpersonationHeaders({ Authorization: `Bearer ${accessToken}` }),
        signal, cache: 'no-store',
      });
      const response = await send(usedToken);
      if (denied(response) && usedToken !== tokenRef.current && !signal.aborted) return send(tokenRef.current);
      return response;
    }
    async function load() {
      try {
        const response = await request();
        if (signal.aborted) return;
        if (denied(response)) { revoke(); return; }
        if (!response.ok) throw new Error(temporarilyUnavailable);
        const html = await response.text();
        if (signal.aborted) return;
        setFrame({ html: instrumentResearchHtml(html), edition });
        setFailure(null);
        setConnectionFailure(undefined);
      } catch {
        if (!signal.aborted) setFailure({ key: requestKey, message: temporarilyUnavailable });
      }
    }
    async function revalidate() {
      if (signal.aborted || checking || document.visibilityState === 'hidden') return;
      checking = true;
      try {
        const response = await request('HEAD');
        if (signal.aborted) return;
        if (denied(response)) { revoke(); return; }
        setConnectionFailure(response.ok ? undefined : requestKey);
      } catch {
        if (!signal.aborted) setConnectionFailure(requestKey);
      } finally {
        checking = false;
      }
    }
    void load();
    const interval = window.setInterval(() => { void revalidate(); }, 60_000);
    const onReturn = () => { void revalidate(); };
    document.addEventListener('visibilitychange', onReturn);
    window.addEventListener('online', onReturn);
    return () => {
      controller.abort();
      activeRequest.current = null;
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', onReturn);
      window.removeEventListener('online', onReturn);
    };
  }, [blocked, edition, requestKey, revoke]);

  return {
    frame: !blocked && !error && frame?.edition === edition ? frame : null,
    error,
    offline: connectionFailure === requestKey,
    blocked: blocked !== null,
    revoke,
    retry,
  };
}

export function QuarterlyResearch() {
  const origin = useWorkspaceOrigin();
  const { session, status } = useAppSession();
  const { isImpersonating } = useImpersonation();
  const allowed = status === 'authenticated' && canReadQuarterlyResearch(session?.role, isImpersonating)
    && !session?.user.app_metadata?.must_change_password;
  if (!allowed || !session?.session.access_token) return <main className={styles.status}>
    <h1>季度研究</h1>
    <p>{status === 'loading' ? '正在确认登录状态…' : '此报告仅限管理员访问。'}</p>
    <Link href={status === 'unauthenticated' ? '/login' : origin.href}>{status === 'unauthenticated' ? '前往登录' : origin.label}</Link>
  </main>;
  return <ResearchReader key={session.user.id} token={session.session.access_token} />;
}

function ResearchReader({ token }: { token: string }) {
  const origin = useWorkspaceOrigin();
  const pitchEnabled = usePitchHandoffEnabled();
  const returnLink = useRef<HTMLAnchorElement>(null);
  const readingSearch = useReadingSearch();
  const citation = researchView('classic', readingSearch);
  const [edition, setEdition] = useState(readEdition);
  const formattedEdition = formatEditionLabel(edition);
  useDocumentTitle(formattedEdition ? `${formattedEdition} 季度研究（经典版）` : '北京写字楼季度研究（经典版）');
  const iframe = useRef<HTMLIFrameElement>(null);
  const { frame, error, offline, blocked, retry } = useLegacyResearchFrame(token, edition);
  const available = Boolean(frame);
  useLayoutEffect(() => {
    const url = new URL(window.location.href);
    if (url.searchParams.get('edition') === edition) return;
    url.searchParams.set('edition', edition);
    window.history.replaceState(window.history.state, '', url);
  }, [edition]);

  const sendSection = useCallback((defaultSection?: string) => {
    const section = new URLSearchParams(window.location.search).get('section') ?? defaultSection;
    const filters = cleanResearchFilters(new URLSearchParams(new URLSearchParams(window.location.search).get('view') || ''));
    if (isSection(section)) iframe.current?.contentWindow?.postMessage({ type: 'research-section', section,
      ...(Object.keys(filters).length ? {filters} : {}) }, window.location.origin);
  }, []);
  const selectEdition = useCallback((next: ResearchEdition) => {
    if (next === edition) return;
    const url = new URL(window.location.href);
    url.searchParams.set('edition', next);
    url.searchParams.delete('section');
    url.searchParams.delete('view');
    window.history.pushState(window.history.state, '', url);
    setEdition(next);
    if (error === accessChanged) retry();
    notifyReadingChange();
  }, [edition, error, retry]);

  useLayoutEffect(() => {
    const onPopState = () => {
      const next = readEdition();
      if (next === edition) sendSection('cover');
      else {
        setEdition(next);
        if (error === accessChanged) retry();
      }
    };
    const message = (event: MessageEvent) => {
      const source = iframe.current?.contentWindow;
      if (!available || !source || event.source !== source) return;
      const data = event.data;
      if (data?.type === 'research-activity') notifyResearchActivity();
      if (data?.type === 'research-edition' && isResearchEdition(data.edition)) selectEdition(data.edition);
      if (data?.type === 'research-home') returnLink.current?.click();
      if (data?.type === 'research-reading' && isSection(data.section) && isSection(data.control)) {
        observeBusinessReading('VIEW_RESEARCH_SECTION', 'quarterly-research', {
          target_table: 'research_reports', target_id: edition, edition, section: data.section,
          control: data.control, observation: 'chapter_requested',
        }, 'quarterly_research');
      }
      if (isSection(data?.section) && (data.type === 'research-section' || data.type === 'research-reading' && data.control === 'chapter')) {
        const url = new URL(window.location.href);
        url.searchParams.set('edition', edition);
        url.searchParams.set('section', data.section);
        if (typeof data.view === 'string' && data.view.length <= 2048) {
          const values = new URLSearchParams(cleanResearchFilters(new URLSearchParams(data.view))).toString();
          if (values) url.searchParams.set('view', values); else url.searchParams.delete('view');
        }
        if (url.href !== window.location.href) {
          window.history.replaceState(window.history.state, '', url);
          notifyReadingChange();
        }
      }
    };
    window.addEventListener('popstate', onPopState);
    window.addEventListener('message', message);
    return () => {
      window.removeEventListener('popstate', onPopState);
      window.removeEventListener('message', message);
    };
  }, [available, edition, error, retry, selectEdition, sendSection]);

  return <main className={styles.host}>
    <header className={styles.toolbar}>
      <Link ref={returnLink} href={origin.href} className={styles.previewLink}>{origin.label}</Link>
      <label>报告季度 <select value={edition} onChange={event => {
        if (isResearchEdition(event.target.value)) selectEdition(event.target.value);
      }}>
        {researchEditions.map(value => <option key={value} value={value}>{value.replace('Q', ' Q')}</option>)}
      </select></label>
      <div className={styles.toolbarSecondary}>
        {!blocked && <nav className={styles.versions} aria-label="报告版本">
          <span aria-current="page">老版本</span>
          <Link href={`/quarterly-research/v2?edition=${edition}`}>新版</Link>
          <Link href={`/quarterly-research/compare?edition=${edition}`}>并排对照</Link>
        </nav>}
        <div className={styles.toolbarActions}>
          {available && <button type="button" className={styles.previewLink} onClick={() =>
            iframe.current?.contentWindow?.postMessage({type:'research-print'}, window.location.origin)} aria-label="打印当前视图">打印</button>}
          {available && pitchEnabled && <PitchHandoffLink source={{ kind: 'quarterly-research', edition, view: citation }}
            className={styles.pitchLink} label="引用当前图表到 Pitch" />}
        </div>
      </div>
    </header>
    {available && offline && <p className={styles.connection} role="status">{disconnected}</p>}
    {frame ? <iframe ref={iframe} className={styles.frame} title={`${edition} 北京写字楼交互研究`} srcDoc={frame.html}
      onLoad={() => {
        sendSection('cover');
        observeBusinessReading('VIEW_RESEARCH_REPORT', 'quarterly-research', {
          target_table: 'research_reports', target_id: edition, edition, observation: 'report_displayed',
        }, 'quarterly_research');
      }} sandbox="allow-scripts allow-same-origin allow-modals" />
      : <div className={styles.status}><h1>季度研究</h1><p role="status">{error || '正在载入报告…'}</p>
        {error && <button type="button" onClick={retry}>重新加载</button>}<Link href={origin.href}>{origin.label}</Link>
      </div>}
  </main>;
}
