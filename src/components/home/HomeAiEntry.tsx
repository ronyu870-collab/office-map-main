'use client';

import * as React from 'react';
import { readMapQueryContext } from '@/src/lib/intelligence/query/buildingNavigation';
import { queryScopeKey, trustedQueryClient, type QueryClientScope } from '@/src/services/trustedQueryClient';
import { QueryClientError } from '@/src/services/queryClientErrors';
import { createQueryDraft, HomeQueryComposer } from './HomeQueryComposer';
import { QueryWelcome } from './HomeQueryExperience';
import { HomeQuestionEntry } from './HomeQuestionEntry';
import styles from './HomeQuery.module.css';
import workspace from './HomeQueryWorkspace.module.css';

const LegacyQuery = React.lazy(() => import('./HomeQuery').then(module => ({ default: module.HomeQuery })));
const noAction = () => {};
const requestIdPattern = /^[0-9a-f-]{36}$/;

type EntryState = { mode: 'pending' | 'closed' | 'modern' | 'legacy'; revision?: string; savedId?: string; unavailable?: boolean };

export function HomeAiEntry({ scope, displayName }: { scope: QueryClientScope; displayName?: string }) {
  const [entry, setEntry] = React.useState<EntryState>({ mode: 'pending' });
  const [restoreRequestId, setRestoreRequestId] = React.useState<string>();
  const mountLegacy = entry.mode === 'legacy' || (entry.mode === 'modern' && !!restoreRequestId);
  const storageKey = `trusted-query:last:${queryScopeKey(scope)}`;

  React.useEffect(() => {
    if (mountLegacy) return;
    let pending: AbortController | undefined;
    let revision: string | undefined;
    const refresh = async () => {
      pending?.abort();
      const controller = new AbortController();
      pending = controller;
      try {
        const access = await trustedQueryClient.capabilities(scope, controller.signal);
        if (controller.signal.aborted) return;
        const params = new URLSearchParams(window.location.search);
        const useLegacy = params.get('aiLegacy') === '1' || params.has('aiRequest') || Boolean(readMapQueryContext(params));
        const changed = revision !== undefined && revision !== access.permissionRevision;
        revision = access.permissionRevision;
        let savedId: string | undefined;
        try {
          if (!access.enabled || changed) sessionStorage.removeItem(storageKey);
          const value = sessionStorage.getItem(storageKey);
          if (value && requestIdPattern.test(value)) savedId = value;
        } catch { /* Session storage is optional. */ }
        const mode = !access.enabled ? 'closed' : access.newSessionV2 && !useLegacy ? 'modern' : 'legacy';
        setEntry({ mode, revision, savedId });
      } catch (error) {
        if (controller.signal.aborted) return;
        if (error instanceof QueryClientError && error.kind === 'identity') {
          try { sessionStorage.removeItem(storageKey); } catch { /* Session storage is optional. */ }
          setEntry({ mode: 'closed' });
        } else setEntry(previous => ({ ...previous, unavailable: true }));
      }
    };
    void refresh();
    const visible = () => { if (document.visibilityState === 'visible') void refresh(); };
    const timer = window.setInterval(visible, 30_000);
    window.addEventListener('online', visible);
    window.addEventListener('focus', visible);
    window.addEventListener('popstate', visible);
    document.addEventListener('visibilitychange', visible);
    return () => {
      pending?.abort();
      window.clearInterval(timer);
      window.removeEventListener('online', visible);
      window.removeEventListener('focus', visible);
      window.removeEventListener('popstate', visible);
      document.removeEventListener('visibilitychange', visible);
    };
  }, [mountLegacy, scope, storageKey]);

  if (mountLegacy) {
    return <React.Suspense fallback={<InactiveQuestion pending />}>
      <LegacyQuery scope={scope} displayName={displayName} restoreRequestId={restoreRequestId} />
    </React.Suspense>;
  }
  if (entry.mode !== 'modern') return <InactiveQuestion pending={entry.mode === 'pending' && !entry.unavailable} unavailable={entry.unavailable} />;
  return <ActiveQuestion key={entry.revision} scope={scope} displayName={displayName} unavailable={entry.unavailable}
    onRestore={entry.savedId ? () => setRestoreRequestId(entry.savedId) : undefined} />;
}

function ActiveQuestion({ scope, displayName, unavailable, onRestore }: {
  scope: QueryClientScope; displayName?: string; unavailable?: boolean; onRestore?: () => void;
}) {
  const [draftStore] = React.useState(createQueryDraft);
  const editor = React.useRef<HTMLTextAreaElement>(null);
  const composer = React.useRef<HTMLDivElement>(null);
  const composing = React.useRef(false);
  return <div className={workspace.anchor}>
    <div className={`${styles.conversation} ${workspace.surface}`} id="colliers-ai" data-mode="compact" data-empty="true" data-workspace-entry="true">
      <div className={workspace.body} id="query-workspace-body">
        <div className={workspace.main}>
          <div className={workspace.scroller}><div className={workspace.reading}><QueryWelcome displayName={displayName} /></div></div>
          <div className={workspace.inputDock}>
            {unavailable && <p className={styles.status} role="status">暂时无法核对查询资格，已保留当前内容。连接恢复后可继续。</p>}
            <div className={workspace.composerSlot}>
              <HomeQuestionEntry scope={scope} draftStore={draftStore} editorRef={editor} composerRef={composer} composingRef={composing} onRestore={onRestore} />
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>;
}

function InactiveQuestion({ pending, unavailable }: { pending?: boolean; unavailable?: boolean }) {
  const [draftStore] = React.useState(createQueryDraft);
  const editor = React.useRef<HTMLTextAreaElement>(null);
  const composing = React.useRef(false);
  return <div className={workspace.anchor}>
    <div className={`${styles.conversation} ${workspace.surface}`} data-mode="compact" aria-busy={pending || undefined}>
      <header className={workspace.toolbar}><div className={workspace.identity}><strong>Colliers <span>AI</span></strong></div></header>
      <div className={styles.composer}>
        <HomeQueryComposer draftStore={draftStore} modelMode="auto" onModelModeChange={noAction} editorRef={editor} composingRef={composing}
          enabled={false} busy={false} followUp={false} onFocus={noAction} onSubmit={noAction} onStop={noAction}
          status={unavailable ? '暂时无法核对查询资格，连接恢复后可继续。' : pending ? '正在确认访问权限…' : '目前请使用下方业务入口。'} />
      </div>
    </div>
  </div>;
}
