'use client';

import Link from 'next/link';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { useAppSession } from '@/src/components/SessionProvider';
import { useWorkspaceOrigin } from '@/src/components/WorkspaceTrail';
import { useImpersonation } from '@/src/contexts/ImpersonationContext';
import { withImpersonationHeaders } from '@/src/services/impersonationHeaders';
import { canReadQuarterlyResearch, type ResearchEdition } from '@/src/config/quarterlyResearch';
import type { IllustrativeHistory, OfficialReport } from '@/src/lib/quarterly-research/reading/types';
import styles from '@/src/components/research-studio/reader/reader.module.css';

export type QuarterlyAccessContext = { token: string; edition: ResearchEdition; revoke: () => void };
type AccessProps = {
  edition: ResearchEdition;
  children: (access: QuarterlyAccessContext) => ReactNode;
};

function Status({ children }: { children: ReactNode }) {
  return <main className={styles.reader}><div className={styles.status}>
    <h1>北京写字楼季度研究</h1>{children}
  </div></main>;
}

export function QuarterlyAccess({ edition, children }: AccessProps) {
  const { session, status } = useAppSession();
  const { isImpersonating, targetUserId } = useImpersonation();
  const origin = useWorkspaceOrigin();
  if (status !== 'authenticated' || !session?.user.id || !session.session?.access_token
    || !canReadQuarterlyResearch(session.role, isImpersonating) || session.user.app_metadata?.must_change_password) {
    return <Status>
      <p role="status">{status === 'loading' ? '正在确认登录状态…' : '当前账号无权阅读本期季报。'}</p>
      {status !== 'loading' && (status === 'unauthenticated'
        ? <Link className={styles.action} href="/login">前往登录</Link>
        : <Link className={styles.action} href={origin.href}>{origin.label}</Link>)}
    </Status>;
  }
  // 身份、登录会话或期次变化必须在渲染时移除整棵子树，不能等下一次网络响应。
  const scope = JSON.stringify([session.user.id, session.sessionId, session.role, targetUserId, edition]);
  return <AccessScope key={scope} token={session.session.access_token} edition={edition}>{children}</AccessScope>;
}

function AccessScope({ token, edition, children }: AccessProps & { token: string }) {
  const [blocked, setBlocked] = useState<'hidden' | 'revoked' | null>(null);
  const revoke = useCallback(() => setBlocked('revoked'), []);
  useEffect(() => {
    function hide() { flushSync(() => setBlocked(value => value ?? 'hidden')); }
    function show(event: PageTransitionEvent) {
      if (event.persisted) setBlocked(value => value === 'hidden' ? null : value);
    }
    window.addEventListener('pagehide', hide);
    window.addEventListener('pageshow', show);
    return () => {
      window.removeEventListener('pagehide', hide);
      window.removeEventListener('pageshow', show);
    };
  }, []);
  if (blocked) return <Status>
    <p role="status">{blocked === 'hidden' ? '正在确认访问权限…' : '本期季报已下架或访问权限已变化。'}</p>
    {blocked === 'revoked' && <button type="button" className={styles.action}
      onClick={() => setBlocked(null)}>重新加载</button>}
  </Status>;
  return children({ token, edition, revoke });
}

type Payload = { quarterly: OfficialReport; history: IllustrativeHistory; classic: string };
const paths = {
  quarterly: '/api/quarterly-research/v3',
  history: '/api/quarterly-research/v3/history',
  classic: '/api/quarterly-research',
};

export function QuarterlyData<K extends keyof Payload>({ kind, access, children }: {
  kind: K;
  access: QuarterlyAccessContext;
  children: (payload: Payload[K], offline: boolean) => ReactNode;
}) {
  const { token, edition, revoke } = access;
  const tokenRef = useRef(token);
  useLayoutEffect(() => { tokenRef.current = token; }, [token]);
  const [attempt, setAttempt] = useState(0);
  const [loaded, setLoaded] = useState<Payload[K] | null>(null);
  const [failed, setFailed] = useState(false);
  const [offline, setOffline] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const endpoint = paths[kind] + '?edition=' + edition;
    const send = (method: 'GET' | 'HEAD', current: string) => fetch(endpoint, {
      method, cache: 'no-store', signal,
      headers: withImpersonationHeaders({ Authorization: 'Bearer ' + current }),
    });
    let review = 0;
    let lastAuthorizedReview = 0;
    async function request(method: 'GET' | 'HEAD', sequence?: number) {
      // 同一身份、期次和接口只有已成功的较新授权能覆盖旧拒绝。在途或失败的复核不算授权。
      const superseded = () => signal.aborted || (sequence !== undefined && sequence < lastAuthorizedReview);
      const used = tokenRef.current;
      let response = await send(method, used);
      if (superseded()) return response;
      if ([401, 403].includes(response.status) && tokenRef.current !== used) {
        response = await send(method, tokenRef.current);
        if (superseded()) return response;
      }
      if ([401, 403, 404].includes(response.status)) {
        controller.abort();
        revoke();
      } else if (response.ok && sequence !== undefined) {
        lastAuthorizedReview = sequence;
      }
      return response;
    }

    async function load() {
      try {
        const response = await request('GET');
        if (signal.aborted) return;
        if (!response.ok) throw new Error();
        const payload = kind === 'classic' ? await response.text() : (await response.json()).payload;
        if (signal.aborted) return;
        if (!payload || (kind !== 'classic' && (payload.edition !== edition ||
          (kind === 'history' ? !payload.reported || !payload.illustrative : !payload.cityComparison)))) {
          throw new Error();
        }
        setLoaded(payload);
      } catch {
        if (!signal.aborted) setFailed(true);
      }
    }

    async function revalidate() {
      if (signal.aborted || document.visibilityState === 'hidden') return;
      const current = ++review;
      try {
        const response = await request('HEAD', current);
        if (!signal.aborted && current === review) setOffline(!response.ok);
      } catch {
        if (!signal.aborted && current === review) setOffline(true);
      }
    }
    void load();
    const interval = window.setInterval(revalidate, 60_000);
    document.addEventListener('visibilitychange', revalidate);
    window.addEventListener('online', revalidate);
    return () => {
      controller.abort();
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', revalidate);
      window.removeEventListener('online', revalidate);
    };
  }, [kind, edition, attempt, revoke]);

  if (!loaded) return (
    <div className={styles.reader} data-embedded="true">
      <div className={styles.status}>
        <p role="status">{failed ? '报告暂时无法加载，请重试。' : '正在加载报告…'}</p>
        {failed && <button type="button" className={styles.action}
          onClick={() => { setFailed(false); setAttempt(value => value + 1); }}>重新加载</button>}
      </div>
    </div>
  );
  return children(loaded, offline);
}

export function OfflineNotice({ offline }: { offline: boolean }) {
  return offline ? <p role="status" className={styles.group}>连接暂时中断，恢复后会重新确认访问权限。</p> : null;
}
