'use client';

import { useDraftEntry } from '@/src/hooks/useDraftTarget';
import { useFormDraft } from '@/src/hooks/useFormDraft';
import { FormDraftPanel } from '@/src/components/drafts/FormDraftPanel';
import { questionFields, restoreQuestion, type PendingTurn } from '@/src/features/colliers-ai/client/drafts';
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
  const [editing, setEditing] = React.useState(false);
  const [pending, setPending] = React.useState<PendingTurn>();
  useDraftEntry('aiQuestion', target => {
    if (target.draft_id !== draftStore.form.draftId || disabled || simulatedReadOnly || scope.actorId !== scope.effectiveId) return false;
    setEditing(true);
    return true;
  });
  const protection = useFormDraft({
    form: draftStore.form, value: questionFields({ text: draft, pending }), dirty: !!draft,
    enabled: editing && !disabled && !simulatedReadOnly && scope.actorId === scope.effectiveId,
    onRecover: value => {
      const restored = restoreQuestion(value);
      if (restored.pending && restored.pending.sourceKey !== 'new') throw new Error('请在原会话核对问题。');
      setPending(restored.pending); draftStore.setValue(restored.text); setHandoffFailed(false);
    },
  });

  function edit(question: string) {
    setEditing(true);
    setHandoffFailed(false);
    if (question.trim() !== draft.trim()) setPending(undefined);
    draftStore.setValue(question);
  }

  function submit() {
    if (disabled || simulatedReadOnly || protection.offered || protection.busy || !hasDraft || composingRef.current || navigating) return;
    const href = createQuestionHandoff(draft, scope, pending);
    if (!href) { setHandoffFailed(true); return; }
    setHandoffFailed(false);
    if (!protection.cloud.identity) startNavigation(() => router.push(href));
    else startNavigation(async () => {
      try { await protection.prepare(questionFields({ text: draft, pending })); router.push(href); }
      catch { setHandoffFailed(true); }
    });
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
        <textarea disabled={disabled || navigating} id="home-query" aria-label="输入研究问题" rows={1} maxLength={6000}
          placeholder={simulatedReadOnly ? '模拟只读预览：该角色可在主页直接使用 Colliers AI（不消耗额度）' : '输入楼宇对比、净有效租金测算、楼书条款核对或市场成交查询'}
          value={draft} onFocus={() => setEditing(true)} onChange={event => edit(event.target.value)}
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
    <FormDraftPanel draft={protection} />
    {handoffFailed && <p className={styles.status} role="status">暂时无法带入问题，请重试。</p>}
  </>;
}
