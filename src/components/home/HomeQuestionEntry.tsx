'use client';

import * as React from 'react';
import { ArrowUp, Sparkle } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { createQuestionHandoff, type HandoffIdentity } from '@/src/features/colliers-ai/client/drafts';
import { createQuestionDraft } from './questionDraft';
import styles from './HomeAiEntry.module.css';

export function HomeQuestionEntry({ scope, disabled }: { scope: HandoffIdentity; disabled: boolean }) {
  const [draftStore] = React.useState(createQuestionDraft);
  const composingRef = React.useRef(false);
  const router = useRouter();
  const draft = React.useSyncExternalStore(draftStore.subscribe, draftStore.value, draftStore.value);
  const [navigating, startNavigation] = React.useTransition();
  const [handoffFailed, setHandoffFailed] = React.useState(false);

  function edit(question: string) {
    setHandoffFailed(false);
    draftStore.setValue(question);
  }

  function submit() {
    if (disabled || !draft.trim() || composingRef.current || navigating) return;
    const href = createQuestionHandoff(draft, scope);
    if (!href) { setHandoffFailed(true); return; }
    setHandoffFailed(false);
    startNavigation(() => router.push(href));
  }

  return <>
    <div className={styles.entryComposer}>
      <form onSubmit={event => { event.preventDefault(); submit(); }}>
        <label className={styles.entryMark} htmlFor="home-query">
          <Sparkle size={20} strokeWidth={1.6} aria-hidden="true" />Colliers AI
        </label>
        <textarea disabled={disabled} id="home-query" aria-label="输入研究问题" rows={1} maxLength={6000}
          placeholder="找房源、算租金、写邮件或查成交"
          value={draft} onChange={event => edit(event.target.value)}
          onCompositionStart={() => { composingRef.current = true; }}
          onCompositionEnd={() => { composingRef.current = false; }}
          onKeyDown={event => {
            if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing || composingRef.current || event.keyCode === 229) return;
            event.preventDefault();
            submit();
          }} />
        <button type="submit" className={styles.entrySend} aria-label="发送问题" disabled={disabled || !draft.trim() || navigating}>
          <ArrowUp size={21} strokeWidth={2} aria-hidden="true" />
        </button>
      </form>
    </div>
    {handoffFailed && <p className={styles.status} role="status">暂时无法带入问题，请重试。</p>}
  </>;
}
