'use client';

import * as React from 'react';
import { ArrowUpRight, Sparkle } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { createQuestionHandoff, type HandoffIdentity } from '@/src/features/colliers-ai/client/drafts';
import { HomeIntentLink } from './HomeIntentLink';
import { createQuestionDraft } from './questionDraft';
import styles from './HomeAiEntry.module.css';

export function HomeQuestionEntry({ scope, disabled, simulatedReadOnly = false }: { scope: HandoffIdentity; disabled: boolean; simulatedReadOnly?: boolean }) {
  const [draftStore] = React.useState(createQuestionDraft);
  const composingRef = React.useRef(false);
  const router = useRouter();
  const draft = React.useSyncExternalStore(draftStore.subscribe, draftStore.value, draftStore.value);
  const [navigating, startNavigation] = React.useTransition();
  const [handoffFailed, setHandoffFailed] = React.useState(false);
  const hasDraft = Boolean(draft.trim());

  function edit(question: string) {
    setHandoffFailed(false);
    draftStore.setValue(question);
  }

  function submit() {
    if (disabled || !hasDraft || composingRef.current || navigating) return;
    const href = createQuestionHandoff(draft, scope);
    if (!href) { setHandoffFailed(true); return; }
    setHandoffFailed(false);
    startNavigation(() => router.push(href));
  }

  return <>
    <div className={styles.entryComposer}>
      <form onSubmit={event => { event.preventDefault(); submit(); }}>
        <div className={styles.entryMarkWrap}>
          {disabled ? (
            <span className={`${styles.entryMark} ${styles.entryMarkDisabled}`}>
              <Sparkle size={16} strokeWidth={1.8} aria-hidden="true" />
              <span>Colliers AI</span>
            </span>
          ) : (
            <HomeIntentLink
              href="/ai"
              mayPrefetch
              className={`${styles.entryMark} ${styles.entryMarkLink}`}
              aria-label="进入 Colliers AI 工作台"
              title="进入 Colliers AI 工作台"
            >
              <Sparkle size={16} strokeWidth={1.8} aria-hidden="true" />
              <span>Colliers AI</span>
              <ArrowUpRight size={13} strokeWidth={2} className={styles.entryMarkArrow} aria-hidden="true" />
            </HomeIntentLink>
          )}
        </div>
        <textarea disabled={disabled} id="home-query" aria-label="输入研究问题" rows={1} maxLength={6000}
          placeholder={simulatedReadOnly ? '模拟只读预览：该角色可在主页直接使用 Colliers AI（不消耗额度）' : '输入楼宇对比、净有效租金测算、楼书条款核对或市场成交查询'}
          value={draft} onChange={event => edit(event.target.value)}
          onCompositionStart={() => { composingRef.current = true; }}
          onCompositionEnd={() => { composingRef.current = false; }}
          onKeyDown={event => {
            if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing || composingRef.current || event.keyCode === 229) return;
            event.preventDefault();
            submit();
          }} />
        {hasDraft ? (
          <button type="submit" className={styles.entrySend} aria-label="发送问题" disabled={disabled || navigating}>
            开始分析
          </button>
        ) : disabled || navigating ? (
          <button type="button" className={styles.entrySend} disabled>
            进入工作台
          </button>
        ) : (
          <HomeIntentLink href="/ai" mayPrefetch className={styles.entryOpen} aria-label="进入工作台">
            进入工作台
          </HomeIntentLink>
        )}
      </form>
    </div>
    {handoffFailed && <p className={styles.status} role="status">暂时无法带入问题，请重试。</p>}
  </>;
}
