'use client';

import { useId, type ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';
import type { ReadingControl } from './useReadingState';
import styles from './reader.module.css';

export function ReaderAppendix({ reading, title, children, embedded = false }: {
  reading: ReadingControl; title: string; children: ReactNode; embedded?: boolean;
}) {
  const contentId = useId();
  const open = reading.state.appendix === '1';
  return (
    <section className={styles.chapter} id={embedded ? 'reading-scene-appendix' : 'scene-appendix'}
      data-reader-section="scene-appendix" aria-label={title}>
      <h2 tabIndex={-1}>
        <button type="button" className={styles.appendixToggle} aria-expanded={open} aria-controls={contentId}
          onClick={() => reading.change({ appendix: open ? undefined : '1', section: open ? undefined : 'scene-appendix' })}>
          {title}<ChevronDown size={22} aria-hidden="true" />
        </button>
      </h2>
      <div id={contentId} hidden={!open} className={styles.appendix}>
        {open && children}
      </div>
    </section>
  );
}
