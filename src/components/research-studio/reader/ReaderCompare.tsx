'use client';

import Link from 'next/link';
import { ArrowLeft, ArrowLeftRight, ArrowUpRight } from 'lucide-react';
import { useRef, useSyncExternalStore, type ReactNode, type RefObject } from 'react';
import { notifyResearchActivity } from '@/src/app/quarterly-research/readingInstrumentation';
import { readingHref } from '@/src/lib/research-studio/readingState';
import type { ReadingControl } from './useReadingState';
import type { ReaderPane } from './ReaderChrome';
import base from './reader.module.css';
import styles from './compare.module.css';

const desktop = '(min-width: 1024px)';
function subscribe(notify: () => void) {
  const query = window.matchMedia?.(desktop);
  query?.addEventListener?.('change', notify);
  return () => query?.removeEventListener?.('change', notify);
}
const wide = () => window.matchMedia?.(desktop).matches ?? true;
const narrow = () => false;

type Pane = Required<ReaderPane>;
type Options = {
  kind: 'occupier' | 'quarterly';
  reading: ReadingControl;
  title: string;
  back?: { href: string; label: string };
  backRef?: RefObject<HTMLAnchorElement | null>;
  controls?: ReactNode;
  otherTitle: string;
  otherHref: string;
  renderReading: (pane: Pane) => ReactNode;
  renderOther: (pane: Pane) => ReactNode;
};

function Independent({ label, href }: { label: string; href: string }) {
  return <a href={href} target="_blank" rel="noopener noreferrer" className={base.action}
    aria-label={'独立打开' + label}>独立打开<ArrowUpRight aria-hidden="true" size={17} /></a>;
}

function ComparePane({ label, note, visible, href, isDesktop, render }: {
  label: string; note?: string; visible: boolean; href: string; isDesktop: boolean; render: Options['renderReading'];
}) {
  const scrollRoot = useRef<HTMLDivElement>(null);
  return (
    <section className={styles.pane} hidden={!visible} aria-label={label}>
      {(isDesktop || note) && <header className={styles.paneBar}>
        <h2>{label}</h2>
        {note && <span className={styles.paneNote}>{note}</span>}
        {isDesktop && <Independent label={label} href={href} />}
      </header>}
      <div ref={scrollRoot} className={styles.scroller} onScroll={notifyResearchActivity}>
        {render({ visible, scrollRoot })}
      </div>
    </section>
  );
}

export function ReaderCompare({
  kind, reading, title, back, backRef, controls, otherTitle, otherHref, renderReading, renderOther,
}: Options) {
  const isDesktop = useSyncExternalStore(subscribe, wide, narrow);
  const { state, change } = reading;
  const both = isDesktop && (!state.view || state.view === 'both');
  const showReading = state.view !== 'other';
  const showOther = both || !showReading;
  const swapped = state.swap === '1';
  const firstTitle = kind === 'quarterly' ? '新版季报' : '新版专题';
  const modes = [
    { key: 'both', text: '并排对照', selected: both },
    { key: 'reading', text: firstTitle, selected: !both && showReading },
    { key: 'other', text: otherTitle, selected: !both && showOther },
  ];
  const firstHref = readingHref(kind, state);
  return (
    <main className={base.readerCompare + ' ' + styles.host}>
      <header className={styles.toolbar}>
        <div className={styles.title}>
          {back && <Link ref={backRef} href={back.href} aria-label={back.label} className={base.action}>
            <ArrowLeft size={18} aria-hidden="true" /><span>{back.label}</span>
          </Link>}
          <h1>{title}</h1>
        </div>
        {controls && <div className={styles.controls}>{controls}</div>}
        <div role="group" aria-label="对照视图" className={styles.modes}>
          {modes.filter(item => isDesktop || item.key !== 'both').map(mode => (
            <button key={mode.key} type="button" aria-pressed={mode.selected} className={base.action}
              onClick={() => change({ view: mode.key })}>{mode.text}</button>
          ))}
          {!isDesktop && <Independent label={showReading ? firstTitle : otherTitle} href={showReading ? firstHref : otherHref} />}
          {both && <button type="button" className={base.action} aria-pressed={swapped}
            onClick={() => change({ swap: swapped ? undefined : '1' })}>
            <ArrowLeftRight size={17} aria-hidden="true" />交换左右
          </button>}
        </div>
      </header>
      <div className={styles.panes} data-split={both} data-swapped={swapped}>
        <ComparePane label={firstTitle} visible={showReading} href={firstHref} isDesktop={isDesktop} render={renderReading} />
        <ComparePane label={otherTitle} visible={showOther} href={otherHref} isDesktop={isDesktop} render={renderOther}
          note={kind === 'occupier' ? '条形按各图上限缩放' : undefined} />
      </div>
    </main>
  );
}
