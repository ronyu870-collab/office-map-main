import { GripVertical, LockKeyhole } from 'lucide-react';
import { useRef, useState, type PointerEvent } from 'react';
import type { PresentationDeck } from '@/src/lib/pitch-v2/presentation';
import { SlideFrame } from './SlideFrame';
import styles from './pitch-v2.module.css';

type Drop = { id: string; after: boolean };

export function DeckOverview({ slides, lockedIds, activeId, onOpen, onMove, onCopy, onRemove, isSelectable }: {
  slides: PresentationDeck['slides'];
  lockedIds?: ReadonlySet<string>;
  activeId: string;
  onOpen: (id: string) => void;
  onMove: (source: string, target: string, after: boolean) => void;
  onCopy: (ids: ReadonlySet<string>) => void;
  onRemove: (ids: ReadonlySet<string>) => void;
  isSelectable?: (id: string) => boolean;
}) {
  const [selection, setSelection] = useState<Set<string>>(() => new Set());
  const [dragged, setDragged] = useState<string>();
  const [drop, setDrop] = useState<Drop>();
  const source = useRef<string>(undefined);
  const selectionId = (id: string) => (isSelectable?.(id) ?? true) && slides.some(page => page.id === id);
  const selected = new Set([...selection].filter(selectionId));
  const grid = useRef<HTMLOListElement>(null);

  function toggle(id: string) {
    const next = new Set(selected);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setSelection(next);
  }

  function start(id: string) {
    source.current = id;
    setDragged(id);
  }

  function clear() {
    source.current = undefined;
    setDragged(undefined);
    setDrop(undefined);
  }

  function target(tile: HTMLElement, clientX: number) {
    const id = tile.dataset.page;
    if (!id || id === source.current) return undefined;
    const { left, width } = tile.getBoundingClientRect();
    return { id, after: clientX >= left + width / 2 };
  }

  function finish(to?: Drop) {
    if (source.current && to) onMove(source.current, to.id, to.after);
    clear();
  }

  function touchTarget(event: PointerEvent<HTMLButtonElement>) {
    const tile = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>('[data-page]');
    return tile && grid.current?.contains(tile) ? target(tile, event.clientX) : undefined;
  }

  return <section className={styles.overview} aria-label="整套页面">
    {selected.size > 0 && <div className={styles.overviewActions} role="group" aria-label="批量操作">
      <button type="button" className={styles.button} onClick={() => { onCopy(selected); setSelection(new Set()); }}>批量复制</button>
      <button type="button" className={styles.button} disabled={selected.size >= slides.length}
        onClick={() => { onRemove(selected); setSelection(new Set()); }}>批量删除</button>
    </div>}
    <ol ref={grid} className={styles.overviewGrid}>
      {slides.map((page, index) => <li key={page.id} data-page={page.id} data-selected={selected.has(page.id)}
        data-active={page.id === activeId} data-dragging={dragged === page.id} data-drop={drop?.id === page.id ? (drop.after ? 'after' : 'before') : undefined}
        onDragOver={event => {
          if (!source.current) return;
          event.preventDefault();
          event.dataTransfer.dropEffect = 'move';
          setDrop(target(event.currentTarget, event.clientX));
        }}
        onDrop={event => {
          if (!source.current) return;
          event.preventDefault();
          finish(target(event.currentTarget, event.clientX));
        }}>
        <SlideFrame page={page} thumbnail />
        <div className={styles.overviewCaption}><span>{String(index+1).padStart(2,'0')}</span><strong>{page.title}</strong>
          {lockedIds?.has(page.id) && <LockKeyhole size={15} aria-label="已锁定" />}</div>
        <button type="button" className={styles.overviewPage} draggable aria-label={`第 ${index + 1} 页 ${page.title}`}
          aria-current={page.id === activeId ? 'page' : undefined}
          onClick={() => onOpen(page.id)} onDragStart={event => {
            event.dataTransfer.effectAllowed = 'move';
            event.dataTransfer.setData('text/plain', page.id);
            const tile = event.currentTarget.parentElement;
            if (tile && event.dataTransfer.setDragImage) {
              const bounds = tile.getBoundingClientRect();
              event.dataTransfer.setDragImage(tile, event.clientX - bounds.left, event.clientY - bounds.top);
            }
            start(page.id);
          }} onDragEnd={clear} />
        <label className={styles.overviewCheck}>
          <input type="checkbox" aria-label={`选择第 ${index + 1} 页`} checked={selected.has(page.id)}
            disabled={isSelectable?.(page.id) === false} onChange={() => toggle(page.id)} />
        </label>
        <button type="button" className={styles.overviewGrip} aria-label={`移动第 ${index + 1} 页`}
          aria-keyshortcuts="Alt+ArrowLeft Alt+ArrowRight" onKeyDown={event => {
            if (!event.altKey || !['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
            const after = event.key === 'ArrowRight';
            const goal = slides[index + (after ? 1 : -1)];
            if (goal) { event.preventDefault(); onMove(page.id, goal.id, after); }
          }} onPointerDown={event => {
            if (event.button !== 0) return;
            event.currentTarget.setPointerCapture?.(event.pointerId);
            start(page.id);
          }} onPointerMove={event => {
            if (source.current === page.id) setDrop(touchTarget(event));
          }} onPointerUp={event => {
            if (source.current === page.id) finish(touchTarget(event));
          }} onPointerCancel={clear} onLostPointerCapture={clear}>
          <GripVertical size={16} aria-hidden="true" />
        </button>
      </li>)}
    </ol>
  </section>;
}
