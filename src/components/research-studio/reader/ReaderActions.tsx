'use client';

import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Check, Copy, Link2 } from 'lucide-react';
import { readingHref, type ReadingKind, type ReadingState } from '@/src/lib/research-studio/readingState';
import styles from './reader.module.css';

export function CopyAction({ label, text, manualLabel, link = false }: {
  label: string; text: string; manualLabel: string; link?: boolean;
}) {
  const [result, setResult] = useState<{ text: string; mode: 'copied' | 'manual' } | null>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const active = result?.text === text ? result : null;
  useLayoutEffect(() => {
    if (active?.mode === 'manual') {
      input.current?.focus();
      input.current?.select();
    }
    if (active?.mode === 'copied') {
      const timer = setTimeout(() => setResult(null), 2200);
      return () => clearTimeout(timer);
    }
  }, [active]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setResult({ text, mode: 'copied' });
    } catch {
      setResult({ text, mode: 'manual' });
    }
  }

  const Icon = active?.mode === 'copied' ? Check : link ? Link2 : Copy;
  return (
    <div className={styles.copy}>
      <button type="button" className={styles.action} onClick={copy} aria-label={label}>
        <Icon size={18} aria-hidden="true" />
        <span aria-live="polite">{active?.mode === 'copied' ? '已复制' : label}</span>
      </button>
      {active?.mode === 'manual' && (
        <div className={styles.manual}>
          <label>{manualLabel}
            <textarea ref={input} rows={link ? 3 : 7} readOnly value={text} onFocus={event => event.currentTarget.select()} />
          </label>
          <button type="button" className={styles.action} onClick={() => setResult(null)}>收起</button>
        </div>
      )}
    </div>
  );
}

export type ReaderExtensions = { printAction?: ReactNode; pitchAction?: ReactNode };

export function ReaderActions({ kind, state, printAction, pitchAction }: ReaderExtensions & {
  kind: ReadingKind; state: ReadingState;
}) {
  const href = readingHref(kind, state);
  const link = typeof window === 'undefined' ? href : window.location.origin + href;
  return (
    <>
      <CopyAction label="复制阅读链接" text={link} manualLabel="请手动复制阅读链接" link />
      {kind !== 'history' && <>{printAction}{pitchAction}</>}
    </>
  );
}
