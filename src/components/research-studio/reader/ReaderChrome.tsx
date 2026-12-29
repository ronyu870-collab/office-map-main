'use client';

import Link from 'next/link';
import { ArrowLeft, List } from 'lucide-react';
import {
  createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState,
  type ReactNode, type RefObject,
} from 'react';
import { Dialog } from '@/src/components/ui/Dialog';
import { parseReadingState, type ReadingKind, type ReadingState } from '@/src/lib/research-studio/readingState';
import { ReaderActions, type ReaderExtensions } from './ReaderActions';
import type { ReadingControl } from './useReadingState';
import styles from './reader.module.css';

export type Chapter = { id: string; label: string };
export type ReaderPane = {
  scrollRoot?: RefObject<HTMLDivElement | null>;
  visible?: boolean;
};
type Props = ReaderPane & ReaderExtensions & {
  kind: Extract<ReadingKind, 'occupier' | 'quarterly' | 'history'>;
  title: string;
  sections: readonly Chapter[];
  reading: ReadingControl;
  back?: { href: string; label: string };
  controls?: ReactNode;
  children: ReactNode;
  onJump?: (id: string) => void;
};

const Navigation = createContext<{ embedded: boolean; jump: (id: string, choice?: ReadingState) => void }>({
  embedded: false, jump: () => {},
});

export function ReaderChapter({ id, title, opening, children }: {
  id: string; title: ReactNode; opening?: boolean; children: ReactNode;
}) {
  const { embedded } = useContext(Navigation);
  const anchor = embedded ? 'reading-' + id : id;
  const Heading = opening ? (embedded ? 'h3' : 'h1') : 'h2';
  return (
    <section data-reader-section={id} id={anchor} aria-labelledby={anchor + '-heading'} className={styles.chapter}>
      <Heading id={anchor + '-heading'} tabIndex={-1}>{title}</Heading>
      {children}
    </section>
  );
}

export function ReaderJump({ id, choice, children }: { id: string; choice?: ReadingState; children: ReactNode }) {
  const { jump } = useContext(Navigation);
  return <button type="button" className={styles.action} onClick={() => jump(id, choice)}>{children}</button>;
}

export function ReaderChrome({
  kind, title, sections, back, controls, reading, children, visible = true, scrollRoot,
  onJump, pitchAction, printAction,
}: Props) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLElement>(null);
  const restored = useRef(false);
  const restoring = useRef(false);
  const jumpPosition = useRef<number | null>(null);
  const pendingFocus = useRef<{ id: string; chart?: string } | null>(null);
  const embedded = !!scrollRoot;
  const Host = embedded ? 'article' : 'main';
  const { state, change } = reading;
  const current = state.section ?? sections[0]?.id;

  const locate = useCallback((id: string, focus: boolean, chart?: string) => {
    const target = root.current?.querySelector<HTMLElement>('[data-reader-section="' + id + '"]');
    if (!target) return;
    const node = (chart && target.querySelector<HTMLElement>('[data-reading-chart="' + chart + '"]')) || target;
    if (focus) {
      const heading = node.querySelector<HTMLElement>('h1,h2,h3,h4') ?? target.querySelector<HTMLElement>('h1,h2,h3,h4');
      heading?.focus({ preventScroll: true });
    }
    const scroller = scrollRoot ? scrollRoot.current : null;
    const bar = root.current?.querySelector('header')?.offsetHeight ?? 0;
    const box = node.getBoundingClientRect();
    const distance = box.top - (scroller?.getBoundingClientRect().top ?? 0) - bar - 12;
    // 只滚动本栏。单页也按自身工具栏高度定位，避免与站点的滚动内边距叠加。
    if (scroller) scroller.scrollBy?.({ top: distance, behavior: 'instant' });
    else if (box.height > 0) window.scrollBy({ top: distance, behavior: 'instant' });
    else node.scrollIntoView?.({ block: 'start' });
    // 短末章可能无法顶到工具栏下方。仅在读者实际滚动后再切换章节。
    jumpPosition.current = scroller?.scrollTop ?? window.scrollY;
  }, [scrollRoot]);

  const active = useRef(visible);
  const restore = useCallback(() => {
    restoring.current = false;
    if (!active.current) { restored.current = false; return; }
    const { section, chart, unit } = parseReadingState(kind, window.location.href);
    const target = unit === 'vacancy' || unit === 'absorption' ? 'regional' : unit ?? chart;
    if (section) locate(section, false, target);
    else if (scrollRoot?.current) {
      scrollRoot.current.scrollTo?.({ top: 0, behavior: 'instant' });
      jumpPosition.current = 0;
    }
    restored.current = true;
  }, [kind, locate, scrollRoot]);

  useLayoutEffect(() => {
    active.current = visible;
    // 普通切栏保留各自的阅读位置，首次直达附录则等首屏内容展开后定位。
    if (!visible || restored.current || restoring.current) return;
    const frame = requestAnimationFrame(restore);
    return () => cancelAnimationFrame(frame);
  }, [restore, visible]);

  useLayoutEffect(() => {
    let frame = 0;
    function followLink() {
      restored.current = false;
      restoring.current = true;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(restore);
    }
    // 后退可能同时改变可见栏。在地址订阅者重新渲染前记录请求，切换可见栏不解绑。
    window.addEventListener('popstate', followLink, true);
    window.addEventListener('hashchange', followLink, true);
    return () => {
      cancelAnimationFrame(frame);
      restoring.current = false;
      window.removeEventListener('popstate', followLink, true);
      window.removeEventListener('hashchange', followLink, true);
    };
  }, [restore]);

  useLayoutEffect(() => {
    if (open || !pendingFocus.current) return;
    locate(pendingFocus.current.id, true, pendingFocus.current.chart);
    pendingFocus.current = null;
  });

  useEffect(() => {
    if (!visible) return;
    const scroller = scrollRoot?.current;
    const source = scroller ?? window;
    let frame = 0;
    function update() {
      frame = 0;
      if (!root.current || restoring.current) return;
      if (jumpPosition.current === (scroller?.scrollTop ?? window.scrollY)) return;
      jumpPosition.current = null;
      const top = (scroller?.getBoundingClientRect().top ?? 0) + (root.current.querySelector('header')?.offsetHeight ?? 0) + 48;
      const reached = Array.from(root.current.querySelectorAll<HTMLElement>('[data-reader-section]'))
        .filter(node => {
          const box = node.getBoundingClientRect();
          return box.height > 0 && box.top <= top;
        }).at(-1)?.dataset.readerSection;
      if (reached && reached !== current && (reached !== 'scene-appendix' || state.appendix === '1')) {
        change({ section: reached, chart: undefined });
      }
    }
    const scroll = () => { if (!frame) frame = requestAnimationFrame(update); };
    source.addEventListener('scroll', scroll, { passive: true });
    return () => {
      source.removeEventListener('scroll', scroll);
      cancelAnimationFrame(frame);
    };
  }, [change, current, scrollRoot, state.appendix, visible]);

  function jump(id: string, choice?: ReadingState) {
    pendingFocus.current = { id, chart: choice?.chart };
    change({ section: id, chart: undefined, ...choice, ...(id === 'scene-appendix' ? { appendix: '1' } : {}) }, true);
    if (!open && current === id) {
      locate(id, true, choice?.chart);
      pendingFocus.current = null;
    }
    setOpen(false);
    onJump?.(id);
  }

  const contents = (
    <nav aria-label="章节导航" className={styles.contents}>
      {sections.map(item => <button type="button" key={item.id}
        aria-current={(current === 'checklist' ? 'oi-playbook' : current) === item.id ? 'location' : undefined}
        onClick={() => jump(item.id)}>{item.label}</button>)}
    </nav>
  );
  return (
    <Navigation.Provider value={{ embedded, jump }}>
      <Host ref={root} className={styles.reader} data-embedded={embedded || undefined}>
        <header className={styles.bar}>
          <div className={styles.barInner}>
            {back && !embedded && <Link href={back.href} className={styles.action} aria-label={back.label}>
              <ArrowLeft aria-hidden="true" size={18} /><span>{back.label}</span>
            </Link>}
            <span className={styles.publication}>{title}</span>
            {controls}
            <button type="button" className={styles.action} onClick={() => setOpen(true)}
              aria-haspopup="dialog" aria-expanded={open}><List size={18} aria-hidden="true" />目录</button>
            <ReaderActions kind={kind} state={state} printAction={printAction} pitchAction={pitchAction} />
          </div>
        </header>
        <div className={styles.body}>{children}</div>
        <Dialog presentation="drawer" open={open} onOpenChange={setOpen} title="阅读目录" closeLabel="关闭目录">
          <div className={styles.reader} data-drawer="true">{contents}</div>
        </Dialog>
      </Host>
    </Navigation.Provider>
  );
}
