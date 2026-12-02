'use client';

import * as React from 'react';
import { ArrowUp, Square } from 'lucide-react';
import { Button } from '@/src/components/ui/Button';
import { modelModeSchema, type ModelMode } from '@/src/lib/intelligence/agent/modelProtocol';
import styles from './HomeQuery.module.css';

export function createQueryDraft() {
  let key: string | null = null;
  const drafts = new Map<string | null, string>();
  const listeners = new Set<() => void>();
  const notify = () => listeners.forEach(listener => listener());
  return {
    value: () => drafts.get(key) ?? '',
    setValue(next: string) {
      if (next) drafts.set(key, next);
      else drafts.delete(key);
      notify();
    },
    switchTo(next: string | null) {
      if (key === next) return;
      key = next;
      notify();
    },
    clear() {
      drafts.clear();
      key = null;
      notify();
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  };
}
const modeLabels: Record<ModelMode, string> = { quick: '快速', professional: '专业', deep: '深度' };

type Props = { draftStore: ReturnType<typeof createQueryDraft>; modelModes?: ModelMode[]; modelMode: ModelMode | 'auto'; onModelModeChange: (mode: ModelMode | 'auto') => void; editorRef: React.RefObject<HTMLTextAreaElement | null>; composingRef: React.MutableRefObject<boolean>;
  enabled: boolean; busy: boolean; followUp: boolean; status: string; onFocus: () => void;
  onSubmit: () => void; onStop: () => void };
/** Draft keystrokes update only the editor, never the conversation/results. The
 * same textarea remains mounted across compact/focus/fullscreen transitions. */
export function HomeQueryComposer({ draftStore, modelModes, modelMode, onModelModeChange, editorRef, composingRef, enabled, busy, followUp, status, onFocus, onSubmit, onStop }: Props) {
  const draft = React.useSyncExternalStore(draftStore.subscribe, draftStore.value, draftStore.value);
  React.useLayoutEffect(() => {
    const node = editorRef.current;
    if (!node) return;
    node.style.height = 'auto';
    const compact = node.closest('[data-mode]')?.getAttribute('data-mode') === 'compact';
    node.style.height = `${Math.max(compact ? 28 : 44, Math.min(node.scrollHeight, 200))}px`;
  }, [draft, enabled, editorRef]);
  return <>
    <textarea ref={editorRef} id="home-query" aria-label="向 Colliers AI 提问" aria-describedby="home-query-status" disabled={!enabled}
      rows={1} maxLength={6000} value={draft} onChange={event => draftStore.setValue(event.target.value)}
      onFocus={onFocus} onPointerDown={onFocus}
      onCompositionStart={() => { composingRef.current = true; }} onCompositionEnd={() => { composingRef.current = false; }}
      placeholder={enabled ? (followUp ? '继续追问或换个问题…' : '输入楼宇或市场问题…') : '对话查询尚未开放'}
      onKeyDown={event => {
        if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing || composingRef.current || event.keyCode === 229) return;
        event.preventDefault(); onSubmit();
      }} />
    <div className={styles.composerFooter}>
      {enabled && !!modelModes?.length && <select className={styles.modelMode} aria-label="回答模式" value={modelMode}
        onChange={event => { const mode = modelModeSchema.safeParse(event.target.value); onModelModeChange(mode.success ? mode.data : 'auto'); }}>
        <option value="auto">自动</option>
        {modelModeSchema.options.filter(mode => modelModes.includes(mode)).map(mode => <option key={mode} value={mode}>{modeLabels[mode]}</option>)}
      </select>}
      {enabled && modelModes?.length === 0 && <span className={styles.basicQuery}>当前支持基础查数</span>}
      <p id="home-query-status" className={enabled ? styles.keyboardHint : undefined}>{enabled ? 'Enter 发送 · Shift+Enter 换行' : status}</p>
      <Button className={styles.sendButton} size="icon" variant={busy ? "secondary" : "primary"}
        aria-label={busy ? "停止等待" : "发送问题"} data-busy={busy}
        disabled={!busy && (!enabled || !draft.trim())} onClick={busy ? onStop : onSubmit}>
        <span className={styles.sendGlyph} aria-hidden="true"><ArrowUp size={20} strokeWidth={1.75} /><Square size={16} strokeWidth={1.75} /></span>
      </Button>
    </div>
  </>;
}
