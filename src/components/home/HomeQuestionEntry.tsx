'use client';

import * as React from 'react';
import { ArrowUp } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { Button } from '@/src/components/ui/Button';
import type { QueryClientScope } from '@/src/services/trustedQueryClient';
import { createQuestionHandoff } from '@/src/features/colliers-ai/client/drafts';
import type { createQueryDraft } from './HomeQueryComposer';
import styles from './HomeQuery.module.css';

export function HomeQuestionEntry({ scope, draftStore, editorRef, composingRef, composerRef, onRestore }: {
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
        <span className={styles.entryMark} aria-hidden="true">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75">
            <path d="M12 3v3m0 12v3M3 12h3m12 0h3m-3.6-6.4-2.1 2.1m-6.6 6.6-2.1 2.1m0-10.8 2.1 2.1m6.6 6.6 2.1 2.1" />
          </svg>
        </span>
        <textarea ref={editorRef} id="home-query" aria-label="输入研究问题" rows={1} maxLength={6000}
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
          <ArrowUp size={16} strokeWidth={2} aria-hidden="true" />
        </button>
      </form>
    </div>
    {handoffFailed && <p className={styles.status} role="status">暂时无法带入问题，请重试。</p>}
    {onRestore && <div className={styles.entryFooter}>
      <Button className={styles.entryRestore} variant="ghost" onClick={onRestore}>恢复上次</Button>
    </div>}
  </>;
}
