'use client';
import * as React from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown, X } from 'lucide-react';
import { WORKSPACE_MOTION, animateWorkspace, useSurfacePresence } from '../runtime/workspaceMotion';

/** Nonmodal, viewport-bounded disclosure shared by map statistics, legends and list options. */
export function MapDisclosure({ label, children, className = '', active = true, width: preferredWidth = 264, actionMenu = false, heading, dismissLabel = '关闭', fade = true }: { label: React.ReactNode; children: React.ReactNode; className?: string; active?: boolean; width?: number; actionMenu?: boolean; heading?: string; dismissLabel?: string; fade?: boolean }) {
  const root = React.useRef<HTMLDetailsElement>(null);
  const content = React.useRef<HTMLDivElement>(null);
  const lastFocused = React.useRef<HTMLElement | null>(null);
  const [requestedOpen, setOpen] = React.useState(false);
  const open = active && requestedOpen;
  const keyboardOpen = React.useRef(false);
  const presence = useSurfacePresence(open, children);
  React.useLayoutEffect(() => {
    if (!open) { lastFocused.current = null; return; }
    const previous = lastFocused.current;
    if (previous && !previous.isConnected && document.activeElement === document.body) {
      content.current?.querySelector<HTMLElement>('button:not([disabled]), a[href], input:not([disabled]), select:not([disabled])')?.focus({ preventScroll: true });
    }
  }, [open, children]);
  const interrupted = React.useRef<Keyframe | null>(null);
  React.useLayoutEffect(() => {
    const element = content.current;
    const start = interrupted.current; interrupted.current = null;
    const shown = { opacity: 1, transform: 'translateY(0)' };
    const offset = { opacity: fade ? 0 : 1, transform: 'translateY(-4px)' };
    const first = { ...(open ? offset : shown), ...start, ...(!fade && { opacity: 1 }) };
    const animation = animateWorkspace(element, [first, open ? shown : offset], open ? WORKSPACE_MOTION.state : WORKSPACE_MOTION.feedback, open ? 'none' : 'forwards');
    return () => {
      if (element && animation && (animation.playState === 'running' || animation.pending)) {
        const style = getComputedStyle(element);
        interrupted.current = { opacity: style.opacity, transform: style.transform };
      }
      animation?.cancel();
    };
  }, [open, fade]);
  const id = React.useId();
  const closeActionMenu = () => {
    if (root.current) root.current.open = false;
    setOpen(false); root.current?.querySelector('summary')?.focus({ preventScroll: true });
  };
  React.useEffect(() => {
    if (open && actionMenu) content.current?.querySelector<HTMLElement>('button:not([disabled]), a[href]')?.focus({ preventScroll: true });
  }, [open, actionMenu]);
  React.useLayoutEffect(() => {
    if (open && keyboardOpen.current && !actionMenu) content.current?.focus({ preventScroll: true });
    keyboardOpen.current = false;
  }, [open, actionMenu]);
  React.useLayoutEffect(() => { if (!active) { root.current?.removeAttribute('open'); setOpen(false); } }, [active]);
  React.useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const box = root.current?.querySelector('summary')?.getBoundingClientRect();
      const panel = content.current;
      if (!box || !panel) return;
      const viewport = window.visualViewport;
      const left = viewport?.offsetLeft ?? 0; const top = viewport?.offsetTop ?? 0;
      const width = viewport?.width ?? window.innerWidth; const height = viewport?.height ?? window.innerHeight;
      const gutter = 12, gap = 8;
      const panelWidth = Math.max(0, Math.min(preferredWidth, width - 2 * gutter));
      panel.style.width = `${panelWidth}px`;
      panel.style.left = `${Math.max(left + gutter, Math.min(box.left, left + width - panelWidth - gutter))}px`;
      const availableHeight = Math.max(0, height - 2 * gutter);
      const below = top + height - gutter - box.bottom - gap;
      const above = box.top - gap - top - gutter;
      const naturalHeight = panel.scrollHeight + panel.offsetHeight - panel.clientHeight;
      const flip = below < naturalHeight && above > below;
      const room = flip ? above : below;
      const panelHeight = Math.min(naturalHeight, room >= 120 ? room : availableHeight);
      panel.style.maxHeight = `${room >= 120 ? room : availableHeight}px`;
      const preferredTop = flip ? box.top - gap - panelHeight : box.bottom + gap;
      panel.style.top = `${Math.max(top + gutter, Math.min(preferredTop, top + height - panelHeight - gutter))}px`;
    };
    const isHidden = () => Boolean(root.current?.closest('[hidden], [inert], [aria-hidden="true"]'));
    const close = () => {
      const focused = content.current?.contains(document.activeElement);
      root.current?.removeAttribute('open');
      setOpen(false);
      if (focused && !isHidden()) root.current?.querySelector('summary')?.focus({ preventScroll: true });
    };
    const outside = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node) && !content.current?.contains(event.target as Node)) close(); };
    const escape = (event: KeyboardEvent) => {
      if (!root.current?.open || event.key !== 'Escape' || event.defaultPrevented) return;
      if (isHidden()) { close(); return; }
      if (document.querySelector('dialog[open], [aria-modal="true"], [data-building-metrics-edit], #__colliers_contact_modal_overlay')) return;
      event.preventDefault();
      event.stopPropagation();
      close();
      root.current.querySelector('summary')?.focus({ preventScroll: true });
    };
    place();
    let positionFrame: number | null = null;
    const queuePlace = () => {
      if (positionFrame !== null) return;
      positionFrame = window.requestAnimationFrame(() => { positionFrame = null; place(); });
    };
    const repositionOnScroll = (event: Event) => {
      if (event.target instanceof Node && content.current?.contains(event.target)) return;
      queuePlace();
    };
    window.addEventListener('resize', queuePlace); window.addEventListener('scroll', repositionOnScroll, true);
    window.visualViewport?.addEventListener('resize', queuePlace); window.visualViewport?.addEventListener('scroll', queuePlace);
    document.addEventListener('pointerdown', outside); window.addEventListener('keydown', escape, true);
    return () => {
      if (positionFrame !== null) window.cancelAnimationFrame(positionFrame);
      window.removeEventListener('resize', queuePlace); window.removeEventListener('scroll', repositionOnScroll, true);
      window.visualViewport?.removeEventListener('resize', queuePlace); window.visualViewport?.removeEventListener('scroll', queuePlace);
      document.removeEventListener('pointerdown', outside); window.removeEventListener('keydown', escape, true);
    };
  }, [open, children, preferredWidth]);
  return <details ref={root} className={`map-disclosure ${className}`} onToggle={event => {
    const next = event.currentTarget.open; setOpen(next);
    if (next) document.querySelectorAll<HTMLDetailsElement>('.map-disclosure[open]').forEach(el => { if (el !== root.current) el.open = false; });
  }}>
    <summary aria-controls={id} aria-expanded={open} onClick={event => {
      // Native toggle events are deferred/coalesced. Commit the active menu in
      // the click event so an immediate Escape cannot dismiss an older menu.
      event.preventDefault();
      if (!active) return;
      const next = !root.current?.open;
      keyboardOpen.current = next && event.detail === 0;
      if (root.current) root.current.open = next;
      if (next) document.querySelectorAll<HTMLDetailsElement>('.map-disclosure[open]').forEach(el => { if (el !== root.current) el.open = false; });
      setOpen(next);
    }}>{label}<ChevronDown size={14} aria-hidden="true" /></summary>
    {(open || (fade && presence.present)) ? createPortal(<div ref={content} id={id} className="map-disclosure-content" tabIndex={-1} role={heading ? 'region' : undefined} aria-labelledby={heading ? `${id}-heading` : undefined} onFocusCapture={event => { if (event.target instanceof HTMLElement) lastFocused.current = event.target; }} onClick={actionMenu ? event => {
      if ((event.target as HTMLElement).closest('button:not([disabled]), a[href]')) closeActionMenu();
    } : undefined} inert={!open || undefined} aria-hidden={!open || undefined}>{heading ? <div className="map-disclosure-heading"><h2 id={`${id}-heading`}>{heading}</h2><button type="button" className="workspace-icon" aria-label={dismissLabel} title={dismissLabel} onClick={closeActionMenu}><X size={16} aria-hidden="true" /></button></div> : null}{presence.children}</div>, document.body) : null}
  </details>;
}
