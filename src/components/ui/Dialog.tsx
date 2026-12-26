'use client';

import { useEffect, useLayoutEffect, useId, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";

import { useExitPresence } from "@/src/hooks/useExitPresence";
import { useBodyScrollLock } from "@/src/hooks/useBodyScrollLock";

import styles from "./Dialog.module.css";

import { IconButton } from "./IconButton";

type DialogSize = "sm" | "md" | "lg" | "xl";

type DialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: ReactNode;
  description?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  size?: DialogSize;
  closeLabel?: string;
  soft?: boolean;
  dismissible?: boolean;
  presentation?: "dialog" | "fullscreen" | "drawer";
  returnFocusTo?: HTMLElement;
  layer?: "primary" | "child" | "map";
  inactive?: boolean;
};

const sizeClass: Record<DialogSize, string> = {
  sm: "max-w-md",
  md: "max-w-xl",
  lg: "max-w-3xl",
  xl: "max-w-6xl",
};

const focusableSelector = [
  "a[href]", "summary", "iframe", "audio[controls]", "video[controls]",
  '[contenteditable]:not([contenteditable="false"])',
  "button:not([disabled])",
  "input:not([disabled])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  '[tabindex]:not([tabindex="-1"])',
].join(",");

function tabStops(panel: HTMLElement) {
  const candidates = Array.from(panel.querySelectorAll<HTMLElement>(focusableSelector)).filter(element => {
    if (element.matches(':disabled, input[type="hidden"]') || element.closest('[hidden], [inert]')) return false;
    if (element.hasAttribute('tabindex') && element.tabIndex < 0) return false;
    if (element.matches('summary') && !element.matches('details > summary:first-of-type') && !element.hasAttribute('tabindex')) return false;
    const visibility = getComputedStyle(element).visibility;
    if (visibility === 'hidden' || visibility === 'collapse') return false;
    for (let node: HTMLElement | null = element; node && node !== panel; node = node.parentElement) {
      if (getComputedStyle(node).display === 'none') return false;
      if (node.parentElement?.matches('details:not([open])') && !node.matches('summary:first-of-type')) return false;
    }
    return true;
  });
  const stops = candidates.filter(element => {
    if (!(element instanceof HTMLInputElement) || element.type !== 'radio' || !element.name) return true;
    const group = candidates.filter((other): other is HTMLInputElement => other instanceof HTMLInputElement
      && other.type === 'radio' && other.name === element.name && other.form === element.form);
    return element === (group.find(radio => radio.checked) ?? group[0]);
  });
  const order = (element: HTMLElement) => element.tabIndex > 0 ? element.tabIndex : Infinity;
  return stops.sort((a, b) => order(a) - order(b));
}

// Portals need a browser host, including when an initially open dialog hydrates.
const subscribeHost = () => () => {};
const browserHost = () => document.body;
const serverHost = () => null;

export function Dialog({
  open,
  onOpenChange,
  title,
  description,
  children,
  footer,
  size = "md",
  closeLabel = "关闭",
  soft = false,
  dismissible = true,
  presentation = "dialog",
  returnFocusTo,
  layer = "primary",
  inactive = false,
}: DialogProps) {
  const host = useSyncExternalStore(subscribeHost, browserHost, serverHost);
  const backdropRef = useRef<HTMLDivElement>(null);
  const present = useExitPresence(open, backdropRef);
  const panelRef = useRef<HTMLDivElement>(null);
  const exitFocus = useRef<HTMLElement | null>(null);
  const titleId = useId();
  const descriptionId = useId();
  const drawer = presentation === "drawer";

  useBodyScrollLock(open);
  const [viewport, setViewport] = useState<{ height: number; top: number } | null>(null);
  useEffect(() => {
    if (!open || presentation !== 'fullscreen') return;
    const update = () => setViewport(window.visualViewport ? { height: window.visualViewport.height, top: window.visualViewport.offsetTop } : null);
    update();
    window.visualViewport?.addEventListener('resize', update);
    window.visualViewport?.addEventListener('scroll', update);
    return () => {
      window.visualViewport?.removeEventListener('resize', update);
      window.visualViewport?.removeEventListener('scroll', update);
    };
  }, [open, presentation]);

  useLayoutEffect(() => {
    if (!open && exitFocus.current) {
      // React can refocus the closing panel during the mutation phase while it
      // remains mounted for its exit. Restore the trigger after that commit.
      const target = exitFocus.current;
      exitFocus.current = null;
      if (target.isConnected && (document.activeElement === document.body || panelRef.current?.contains(document.activeElement))) {
        target.focus({ preventScroll: true });
      }
    }
    if (!host || !present || !open || inactive) return;

    const previousFocus = returnFocusTo ?? document.activeElement as HTMLElement | null;

    // The visible modal must own the keyboard before its first paint. Deferring
    // to a frame leaves Escape on the underlying trigger during fast actions.
    const firstFocusable = panelRef.current && tabStops(panelRef.current)[0];
    (firstFocusable ?? panelRef.current)?.focus({ preventScroll: true });

    return () => {
      exitFocus.current = previousFocus;
      if (drawer) previousFocus?.focus({ preventScroll: true });
      else previousFocus?.focus();
    };
  }, [host, present, open, inactive, returnFocusTo, drawer]);

  if (!host || !present) return null;

  return createPortal(
    <div
      ref={backdropRef}
      data-state={open ? "open" : "closing"}
      data-presentation={presentation}
      className={`${styles.backdrop} fixed inset-0 flex bg-[var(--cd-color-overlay)] ${drawer ? 'items-stretch justify-end' : `items-center justify-center ${presentation === 'fullscreen' ? 'p-0' : 'p-4'}`}`}
      style={{
        zIndex: layer === 'map' ? 1100 : layer === 'child' ? 62 : drawer ? 50 : 'var(--cd-z-modal)',
        top: 'var(--simulation-height, 0px)',
        ...(presentation === 'fullscreen' && viewport ? {
          top: `max(${viewport.top}px, var(--simulation-height, 0px))`,
          bottom: 'auto',
          height: `calc(${viewport.height}px - max(0px, var(--simulation-height, 0px) - ${viewport.top}px))`,
        } : {}),
      }}
      inert={!open || inactive || undefined}
      aria-hidden={!open || inactive || undefined}
      onMouseDown={(event) => {
        if (open && dismissible && event.target === event.currentTarget) onOpenChange(false);
      }}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={description ? descriptionId : undefined}
        tabIndex={-1}
        data-presentation={presentation}
        className={`${styles.panel} flex w-full flex-col overflow-hidden shadow-[var(--cd-shadow-overlay)] outline-none ${drawer ? 'max-w-xl bg-[color-mix(in_srgb,var(--cd-color-surface)_65%,var(--cd-color-workspace))]' : `${soft ? 'bg-slate-50' : 'border border-[var(--cd-color-border)] bg-[var(--cd-color-surface)]'} ${presentation === 'fullscreen' ? 'h-full max-h-full rounded-none' : `max-h-[min(88dvh,760px,100%)] rounded-[var(--cd-radius-lg)] ${sizeClass[size]}`}`}`}
        onKeyDown={(event) => {
          if (event.defaultPrevented || !open || inactive || !event.currentTarget.contains(event.target as Node)) return;
          if (event.key === "Escape" && !event.nativeEvent.isComposing && dismissible) {
            event.preventDefault();
            onOpenChange(false);
            return;
          }
          if (event.key !== "Tab") return;

          const focusable = tabStops(event.currentTarget);
          if (focusable.length === 0) {
            event.preventDefault();
            panelRef.current?.focus();
            return;
          }

          const first = focusable[0];
          const last = focusable[focusable.length - 1];
          const outsideStops = !focusable.includes(document.activeElement as HTMLElement);
          if (event.shiftKey && (outsideStops || document.activeElement === first)) {
            event.preventDefault();
            last.focus();
          } else if (!event.shiftKey && (outsideStops || document.activeElement === last)) {
            event.preventDefault();
            first.focus();
          }
        }}
      >
        <div className={`flex shrink-0 items-start gap-4 border-b border-[var(--cd-color-border)] ${drawer ? 'pl-[max(16px,env(safe-area-inset-left))] pr-[max(16px,env(safe-area-inset-right))] pt-[max(20px,env(safe-area-inset-top))] pb-5 sm:px-7' : 'px-5 py-4'}`}>
          <div className="min-w-0 flex-1">
            <h2 id={titleId} className={`font-semibold text-[var(--cd-color-text-primary)] ${drawer ? 'text-[var(--cd-font-size-lg)] leading-tight [overflow-wrap:anywhere]' : 'text-[var(--cd-font-size-lg)]'}`}>
              {title}
            </h2>
            {description ? (
              <p id={descriptionId} className={`mt-1 text-[var(--cd-color-text-secondary)] ${drawer ? 'text-sm' : 'text-[var(--cd-font-size-sm)]'}`}>
                {description}
              </p>
            ) : null}
          </div>
          {dismissible && soft ? (
            <button type="button" onClick={() => onOpenChange(false)} className="-my-2 min-h-11 min-w-11 shrink-0 rounded-lg text-sm font-medium text-blue-800 hover:bg-blue-100">
              {closeLabel}
            </button>
          ) : dismissible ? (
            <IconButton
              label={closeLabel}
              className={presentation === "fullscreen" || drawer ? "min-h-11 min-w-11 shrink-0" : undefined}
              variant="ghost"
              size="sm"
              onClick={() => onOpenChange(false)}
            >
              <X aria-hidden="true" className="h-4 w-4" />
            </IconButton>
          ) : null}
        </div>
        <div className={`min-h-0 flex-1 overflow-y-auto overscroll-contain ${drawer ? 'pl-[max(16px,env(safe-area-inset-left))] pr-[max(16px,env(safe-area-inset-right))] pb-[max(20px,env(safe-area-inset-bottom))] sm:px-7' : 'px-5 py-4'}`}>{children}</div>
        {footer ? (
          <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-[var(--cd-color-border)] bg-[var(--cd-color-surface-alt)] px-5 pt-3 pb-[max(12px,env(safe-area-inset-bottom))]">
            {footer}
          </div>
        ) : null}
      </div>
    </div>,
    host,
  );
}
