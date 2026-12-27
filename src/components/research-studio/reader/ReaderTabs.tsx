'use client';

import { useId, useRef, type KeyboardEvent, type ReactNode } from 'react';
import styles from './reader.module.css';

export function ReaderTabs<T extends string>({ label, tabs, value, onChange }: {
  label: string;
  tabs: readonly { id: T; label: string; content: ReactNode }[];
  value: T;
  onChange: (value: T) => void;
}) {
  const prefix = useId();
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);
  const current = Math.max(0, tabs.findIndex(tab => tab.id === value));
  function move(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const keys = new Map([
      ['Home', 0], ['End', tabs.length - 1],
      ['ArrowLeft', index - 1], ['ArrowUp', index - 1],
      ['ArrowRight', index + 1], ['ArrowDown', index + 1],
    ]);
    const next = keys.get(event.key);
    if (next === undefined || event.altKey || event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    const target = (next + tabs.length) % tabs.length;
    buttons.current[target]?.focus();
    onChange(tabs[target].id);
  }
  return (
    <div className={styles.tabs}>
      <div role="tablist" aria-label={label} aria-orientation="horizontal" className={styles.tabList}>
        {tabs.map((tab, i) => (
          <button type="button" key={tab.id} role="tab" id={prefix + '-tab-' + i}
            ref={node => { buttons.current[i] = node; }}
            tabIndex={current === i ? 0 : -1} aria-selected={current === i}
            aria-controls={prefix + '-panel-' + i} onKeyDown={event => move(event, i)}
            onClick={() => onChange(tab.id)}>{tab.label}</button>
        ))}
      </div>
      {tabs.map((tab, i) => (
        <div key={tab.id} role="tabpanel" id={prefix + '-panel-' + i}
          aria-labelledby={prefix + '-tab-' + i} tabIndex={0} hidden={current !== i}>
          {current === i && tab.content}
        </div>
      ))}
    </div>
  );
}
