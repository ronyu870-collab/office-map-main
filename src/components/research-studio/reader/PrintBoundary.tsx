'use client';

import { Printer } from 'lucide-react';
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import base from './reader.module.css';
import styles from './printBoundary.module.css';

/** 排版树随已授权的正文一起生成，平时不进入阅读页和屏幕阅读器的检索范围。 */
export function PrintBoundary({ children, embedded = false }: { children: ReactNode; embedded?: boolean }) {
  const [paper] = useState(() => {
    if (typeof document === 'undefined') return null;
    const node = document.createElement('article');
    node.className = styles.publication;
    node.lang = 'zh-CN';
    return node;
  });
  const requested = useRef(false);
  useLayoutEffect(() => {
    if (!paper) return;
    const media = window.matchMedia?.('print');
    let position: [number, number] | undefined;
    function show() {
      // 对照页按按钮指定的版本打印，不接管相邻旧版的打印。
      if (!paper || paper.isConnected || (embedded && !requested.current)) return;
      position = [window.scrollX, window.scrollY];
      document.body.appendChild(paper);
    }
    function hide() {
      requested.current = false;
      paper?.remove();
      if (position && (window.scrollX !== position[0] || window.scrollY !== position[1])) {
        window.scrollTo({ left: position[0], top: position[1], behavior: 'instant' });
      }
      position = undefined;
    }
    function sync() { if (media?.matches) show(); else hide(); }
    window.addEventListener('beforeprint', show);
    window.addEventListener('afterprint', hide);
    media?.addEventListener?.('change', sync);
    if (media?.matches) show();
    return () => {
      window.removeEventListener('beforeprint', show);
      window.removeEventListener('afterprint', hide);
      media?.removeEventListener?.('change', sync);
      hide();
    };
  }, [embedded, paper]);

  return <>
    <button type="button" className={base.action} aria-label="打印完整报告"
      onClick={() => { requested.current = true; window.print(); }}>
      <Printer size={18} aria-hidden="true" /><span>打印<span className={styles.longLabel}>完整报告</span></span>
    </button>
    {paper && createPortal(children, paper)}
  </>;
}

export function PrintPage({ label, title, opening, children }: {
  label: string; title: string; opening?: boolean; children: ReactNode;
}) {
  const Heading = opening ? 'h1' : 'h2';
  return <section className={styles.sheet}>
    <div className={styles.running}><strong>高力国际</strong><span>{label}</span></div>
    <Heading>{title}</Heading>
    {children}
  </section>;
}

export function PrintTable({ title, columns, rows, className }: {
  title: string; columns: readonly string[]; rows: readonly (readonly ReactNode[])[]; className?: string;
}) {
  return <table className={className}>
    <caption>{title}</caption>
    <thead><tr>{columns.map(column => {
      const unit = column.indexOf('（');
      return <th scope="col" key={column}>{unit < 0 ? column : <>{column.slice(0, unit)}<span>{column.slice(unit)}</span></>}</th>;
    })}</tr></thead>
    <tbody>{rows.map(([first, ...rest], i) => <tr key={i}>
      <th scope="row">{first}</th>{rest.map((value, j) => <td key={j}>{value ?? '—'}</td>)}
    </tr>)}</tbody>
  </table>;
}
