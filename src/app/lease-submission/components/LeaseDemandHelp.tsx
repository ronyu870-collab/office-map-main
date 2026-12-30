'use client';

import { createPortal } from 'react-dom';
import * as React from 'react';
import { CircleHelp } from 'lucide-react';

export function LeaseDemandHelp() {
  const id = React.useId();
  const trigger = React.useRef<HTMLButtonElement>(null);
  const panel = React.useRef<HTMLSpanElement>(null);
  const [open, setOpen] = React.useState(false);

  React.useLayoutEffect(() => {
    const button = trigger.current;
    const tip = panel.current;
    if (!open || !button || !tip) return;
    const viewport = window.visualViewport;
    const place = () => {
      const rect = button.getBoundingClientRect();
      const left = (viewport?.offsetLeft ?? 0) + 16;
      const top = (viewport?.offsetTop ?? 0) + 12;
      const right = left + (viewport?.width ?? window.innerWidth) - 32;
      const bottom = top + (viewport?.height ?? window.innerHeight) - 24;
      tip.style.maxWidth = Math.max(0, right - left) + 'px';
      tip.style.maxHeight = Math.max(0, bottom - top) + 'px';
      const { width, height } = tip.getBoundingClientRect();
      const y = rect.top - height - 6;
      tip.style.left = Math.max(left, Math.min(rect.left - 12, right - width)) + 'px';
      tip.style.top = Math.max(top, y >= top ? y : Math.min(rect.bottom + 6, bottom - height)) + 'px';
    };
    const outside = (event: Event) => {
      if (event.target instanceof Node && !button.contains(event.target) && !tip.contains(event.target)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
      button.focus();
    };
    place();
    document.addEventListener('keydown', escape, true);
    document.addEventListener('pointerdown', outside);
    document.addEventListener('focusin', outside);
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    viewport?.addEventListener('resize', place);
    viewport?.addEventListener('scroll', place);
    return () => {
      document.removeEventListener('keydown', escape, true);
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('focusin', outside);
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
      viewport?.removeEventListener('resize', place);
      viewport?.removeEventListener('scroll', place);
    };
  }, [open]);

  return <>
    <button ref={trigger} type="button" aria-label="新租定义" aria-expanded={open}
      aria-controls={open ? id : undefined} aria-describedby={open ? id : undefined}
      onClick={() => setOpen(value => !value)}
      className="-my-0.5 flex size-6 max-sm:-my-3 pointer-coarse:-my-3 items-center justify-center rounded text-slate-600 hover:bg-slate-200 max-sm:size-11 pointer-coarse:size-11">
      <CircleHelp size={16} aria-hidden="true" />
    </button>
    {open && createPortal(<span ref={panel} id={id} role="tooltip"
      className="fixed z-[65] w-max overflow-auto rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm leading-6 text-slate-800 shadow-lg">
      新租指企业此前的办公项目未出现在高力监测的甲乙级写字楼和产业园项目中。
    </span>, document.body)}
  </>;
}
