'use client';

import * as React from 'react';
import { ColliersAiClientError, fetchAiStatus } from '@/src/features/colliers-ai/client/http';
import type { HandoffIdentity } from '@/src/features/colliers-ai/client/drafts';
import { HomeQuestionEntry } from './HomeQuestionEntry';
import workspace from './HomeAiWorkspace.module.css';
import styles from './HomeAiEntry.module.css';

type EntryState = 'pending' | 'closed' | 'open' | 'unavailable';

export function HomeAiEntry({ scope }: { scope: HandoffIdentity }) {
  const [state, setState] = React.useState<EntryState>('pending');
  React.useEffect(() => {
    let pending: AbortController | undefined;
    const refresh = async () => {
      pending?.abort();
      const controller = new AbortController();
      pending = controller;
      try {
        const access = await fetchAiStatus(controller.signal);
        if (!controller.signal.aborted) setState(access.enabled === true ? 'open' : 'closed');
      } catch (error) {
        if (controller.signal.aborted) return;
        setState(error instanceof ColliersAiClientError && [401, 403].includes(error.status) ? 'closed' : 'unavailable');
      }
    };
    void refresh();
    const visible = () => { if (document.visibilityState === 'visible') void refresh(); };
    const timer = window.setInterval(visible, 30_000);
    window.addEventListener('online', visible);
    window.addEventListener('focus', visible);
    document.addEventListener('visibilitychange', visible);
    return () => {
      pending?.abort();
      window.clearInterval(timer);
      window.removeEventListener('online', visible);
      window.removeEventListener('focus', visible);
      document.removeEventListener('visibilitychange', visible);
    };
  }, [scope]);

  if (state === 'pending' || state === 'closed') return null;

  return <section className={workspace.hero} id="colliers-ai" aria-labelledby="home-question-title">
    <h2 id="home-question-title">今天想研究什么？</h2>
    <HomeQuestionEntry scope={scope} disabled={state !== 'open'} />
    {state === 'unavailable' && <p className={styles.status} role="status">连接暂时中断，恢复后可以继续提问。</p>}
  </section>;
}
